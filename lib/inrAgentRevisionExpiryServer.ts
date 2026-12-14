import "server-only";
import { resolveInrAgentPublicationRevisionPlan } from "@/lib/inrAgentPublicationRevision";
import { preparedInrAgentPublicationChannels, selectedInrAgentPublicationChannels } from "@/lib/inrAgentPublicationChannelSelection";

type Row = Record<string, any>;

/** Expired revised content needs new dates; it was not refused by its owner. */
export async function markExpiredPublicationRevisions(args: { supabase: any; nowIso: string; dryRun: boolean }) {
  const result = await args.supabase.from("inr_agent_actions")
    .select("id,user_id,status,payload,scheduled_for,target_channels,updated_at")
    .eq("automation_key", "publish").eq("action_type", "publication").eq("target_tool", "booster")
    .eq("status", "pending_validation").contains("payload", { publicationRevisionReview: { required: true } })
    .not("payload", "cs", JSON.stringify({ publicationRevisionReview: { needsReschedule: true } }))
    .order("scheduled_for", { ascending: true }).limit(200);
  if (result.error) throw result.error;
  let count = 0;
  for (const row of (result.data || []) as Row[]) {
    const prepared = preparedInrAgentPublicationChannels(row.payload, row.target_channels || []);
    const snapchatAccess = prepared.includes("snapchat") && await (await import("@/lib/premiumSocialAccess")).hasSnapchatAccess(row.user_id);
    const channels = selectedInrAgentPublicationChannels(row.payload, prepared, snapchatAccess);
    const plan = resolveInrAgentPublicationRevisionPlan({ payload: row.payload, scheduledFor: row.scheduled_for, channels, now: Date.parse(args.nowIso) });
    if (plan.valid) continue;
    if (args.dryRun) { count += 1; continue; }
    const payload = { ...row.payload, publicationRevisionReview: {
      ...row.payload.publicationRevisionReview, needsReschedule: true, expiredAt: args.nowIso,
    } };
    const saved = await args.supabase.from("inr_agent_actions").update({ payload,
      last_error: "La date d’au moins un canal est dépassée. Choisissez de nouvelles dates avant de valider.", updated_at: args.nowIso })
      .eq("id", row.id).eq("user_id", row.user_id).eq("status", "pending_validation")
      .eq("updated_at", row.updated_at).select("id").maybeSingle();
    if (saved.error) throw saved.error;
    if (saved.data) count += 1;
  }
  return count;
}

/** Only explicitly retired revision jobs are recoverable; ordinary channel pauses remain untouched. */
export async function recoverInterruptedPublicationRevisions(args: { supabase: any; dryRun: boolean }) {
  const result = await args.supabase.rpc("inrcy_recover_publication_revisions", { p_limit: 100, p_dry_run: args.dryRun });
  if (result.error) throw result.error;
  return Number(result.data?.recovered || 0);
}
