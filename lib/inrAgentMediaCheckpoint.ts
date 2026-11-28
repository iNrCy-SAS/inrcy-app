import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  startPendingAiMediaVideoAnchor, persistAiMediaCompositionCheckpoint, hasAiMediaCompositionCheckpoint,
  releaseAiMediaCompositionCheckpoint, finishAiMediaCompositionCheckpoint, recoverNextAiMediaCompositionCheckpoint,
} from "./aiMediaCompositionRecovery.ts";

type Scope = { accountId: string; jobId: string; authUserId: string };
type Persistence = Parameters<typeof persistAiMediaCompositionCheckpoint>[0];
type ReadyInput = Pick<Persistence, "input" | "metadata" | "pendingProvider" | "providerReceiptOnly">;

/** One accepted render, one private receipt and the same shared recovery lease. */
export function createInrAgentMediaCheckpoint(scope: Scope) {
  let checkpoint: Awaited<ReturnType<typeof persistAiMediaCompositionCheckpoint>> | null = null;
  let attempted = false;
  let pending: Persistence | null = null;
  let ready = false;
  const persist = async (input: ReadyInput) => {
    attempted = true;
    const persistence = { ...scope, ...input, ...(checkpoint ? { checkpoint } : {}) };
    if (input.pendingProvider) pending = persistence;
    try {
      checkpoint = await persistAiMediaCompositionCheckpoint(persistence);
      ready = true;
    } catch {
      // A receipt write is retried below before returning an accepted render.
      // Synchronous generation can still persist its own completed output.
      console.warn("[inr-agent] media checkpoint persistence deferred", { jobId: scope.jobId });
    }
  };
  return {
    async start() { checkpoint = await startPendingAiMediaVideoAnchor(scope); },
    onCompositionReady: persist,
    async preservePending() {
      for (let attempt = 0; !ready && pending && attempt < 3; attempt++) await persist(pending);
      if (!ready) ready = await hasAiMediaCompositionCheckpoint({ ...scope, readyOnly: true }).catch(() => false);
      if (ready && checkpoint) await releaseAiMediaCompositionCheckpoint(checkpoint).catch(() => undefined);
      return ready;
    },
    async hasRecoverableComposition() {
      if (!attempted) return false;
      // A lost checkpoint acknowledgement is not proof that paid assets are absent.
      return ready || await hasAiMediaCompositionCheckpoint(scope).catch(() => true);
    },
    async release() {
      if (checkpoint) await releaseAiMediaCompositionCheckpoint(checkpoint).catch(() => undefined);
    },
    async finish() {
      if (checkpoint) await finishAiMediaCompositionCheckpoint(checkpoint).catch(() => undefined);
    },
  };
}

/** Poll/download only the existing provider ID. This never submits a generation. */
export async function recoverInrAgentMediaCheckpoint(scope: { accountId: string; jobId: string }) {
  if (!await hasAiMediaCompositionCheckpoint(scope)) {
    // An accepted receipt may have survived only in private storage. Terminal
    // checkpoints retain that provenance even without a job-metadata receipt.
    const { data, error } = await supabaseAdmin.from("ai_media_composition_checkpoints").select("manifest_path")
      .eq("account_id", scope.accountId).eq("job_id", scope.jobId).maybeSingle();
    if (error) throw new Error("inr_agent_ai_media_checkpoint_read_unavailable", { cause: error });
    return { status: data?.manifest_path ? "failed" as const : "absent" as const };
  }
  const result = await recoverNextAiMediaCompositionCheckpoint(scope);
  if (result.status === "completed") return { status: "completed" as const, mediaId: result.mediaId };
  if (result.status === "failed") return { status: "failed" as const };
  return { status: "pending" as const };
}
