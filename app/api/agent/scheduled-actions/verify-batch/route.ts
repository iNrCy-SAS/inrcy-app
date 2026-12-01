import { NextResponse } from "next/server";
import { requireUser } from "@/lib/requireUser";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getDashboardEditionForAuthUser, premiumRequiredApiResponse } from "@/lib/dashboardEditionServer";
import { isManualBoosterPublicationSchedule, isStandardAgentActionDescriptor } from "@/lib/standardAgentPolicy";
import { rowToInrAgentScheduledAction } from "@/lib/inrAgentScheduledActions";
import { canonicalScheduleBatchValue } from "@/lib/publicationScheduleBatchProof";
import { assertScheduledBatchContext, inspectScheduledBatchReceipt, scheduledBatchDigest, ScheduledBatchProofError } from "@/lib/publicationScheduleBatchServer";
export const runtime = "nodejs";
type Row = Record<string, unknown>;
const record = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};

async function sourceDraftProof(id: unknown, accountId: string) {
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new ScheduledBatchProofError();
  const result = await supabaseAdmin.from("app_events").select("id,payload")
    .eq("id", id).eq("user_id", accountId).eq("module", "booster").eq("type", "publish_draft").maybeSingle();
  if (result.error) throw new ScheduledBatchProofError("La vérification du brouillon est indisponible.", 503, "SCHEDULE_BATCH_UNAVAILABLE");
  if (!result.data) throw new ScheduledBatchProofError("Le brouillon source a changé ou n’est plus disponible. Vérifiez le planning avant de reprendre.");
  return { sourceDraftId: id, sourceDraftHash: scheduledBatchDigest(canonicalScheduleBatchValue(result.data.payload)) };
}

export async function POST(request: Request) {
  const { errorResponse, activeUserId, authUserId } = await requireUser();
  if (errorResponse) return errorResponse;
  if (request.headers.get("X-Inrcy-Expected-Account-Id") && request.headers.get("X-Inrcy-Expected-Account-Id") !== activeUserId) return NextResponse.json({ error: "Le compte actif a changé.", code: "ACTIVE_ACCOUNT_CHANGED" }, { status: 409 });
  try {
    const body = record(await request.json());
    if (!body.manifest && "sourceDraftId" in body) return NextResponse.json(await sourceDraftProof(body.sourceDraftId, activeUserId));
    const manifest = assertScheduledBatchContext(body.manifest, activeUserId, authUserId);
    if (manifest.sourceDraftId) {
      const current = await sourceDraftProof(manifest.sourceDraftId, activeUserId);
      if (current.sourceDraftHash !== manifest.sourceDraftHash) throw new ScheduledBatchProofError("Le brouillon source a été modifié. Vérifiez le planning avant de reprendre ce lot.");
    }
    const receipts = Array.isArray(body.receipts) ? body.receipts.map(record) : [];
    if (receipts.length > 20 || receipts.some(r => !manifest.groups.some(g => g.key === r.key))) throw new ScheduledBatchProofError();
    const edition = await getDashboardEditionForAuthUser(authUserId);
    const { data, error } = await supabaseAdmin.from("inr_agent_scheduled_actions")
      .select("id,user_id,automation_key,action_type,target_tool,source,title,summary,scheduled_at,timezone,channels,payload,status,attempt_count,last_error,executed_at,created_at,updated_at")
      .eq("user_id", activeUserId).in("id", manifest.groups.map(g => g.targetId));
    if (error) return NextResponse.json({ error: "La vérification du lot est indisponible. Aucune nouvelle programmation créée." }, { status: 503 });
    const rows = new Map<unknown, Row>((data || []).map((r: Row) => [r.id, r] as const));
    const groups: Row[] = []; let pending = false;
    for (const group of manifest.groups) {
      const row = rows.get(group.targetId) as Row | undefined;
      if (row && (edition === "basic" ? !isManualBoosterPublicationSchedule(row) : edition === "standard" && !isStandardAgentActionDescriptor(row))) return premiumRequiredApiResponse();
      const state = inspectScheduledBatchReceipt({ row: row || null, manifest, group, accountId: activeUserId, updatedAt: receipts.find(r => r.key === group.key)?.updatedAt });
      if (state === "pending") pending = true;
      if (state === "committed" && row) groups.push({ ...group, saved: true, result: rowToInrAgentScheduledAction(row) });
    }
    return NextResponse.json({ manifest, groups, pending, notCommitted: !pending && groups.length === 0 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof ScheduledBatchProofError ? error.message : "La vérification du lot est indisponible.", code: error instanceof ScheduledBatchProofError ? error.code : "SCHEDULE_BATCH_UNAVAILABLE" }, { status: error instanceof ScheduledBatchProofError ? error.status : 503 });
  }
}
