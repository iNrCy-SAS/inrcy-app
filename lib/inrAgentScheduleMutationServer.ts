import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

type Row = Record<string, any>;
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};

export class InrAgentScheduleMutationError extends Error {
  constructor(message: string, readonly status = 409, readonly code = "INR_AGENT_SCHEDULE_CHANGED") { super(message); }
}

export function hasLinkedAgentPublicationSource(row: Row) {
  const payload = record(row.payload), publish = record(payload.publishPayload);
  return row.action_type === "publication" && row.target_tool === "booster"
    && Boolean(payload.sourceActionId || publish.inrAgentActionId);
}

function mutationError(outcome: unknown) {
  if (outcome === "date_invalid") return new InrAgentScheduleMutationError("Choisissez une date et une heure futures.", 400, "INR_AGENT_SCHEDULE_DATE_INVALID");
  if (outcome === "not_found") return new InrAgentScheduleMutationError("Publication introuvable.", 404, "INR_AGENT_SCHEDULE_NOT_FOUND");
  if (outcome === "publication_started") return new InrAgentScheduleMutationError("La diffusion a commencé ou est terminée. Cette programmation ne peut plus être modifiée.", 409, "INR_AGENT_PUBLICATION_STARTED");
  return new InrAgentScheduleMutationError("La publication a changé. Actualisez avant de modifier sa programmation.");
}

/** Date, content revision and parent summary are saved under the same row locks. */
export async function patchScheduledPublicationAtomically(args: { accountId: string; currentRow: Row; updates: Row }) {
  const result = await supabaseAdmin.rpc("inrcy_patch_scheduled_publication", {
    p_user_id: args.accountId, p_scheduled_action_id: args.currentRow.id,
    p_expected_updated_at: args.currentRow.updated_at, p_patch: args.updates,
  });
  if (result.error) return { data: null, error: { ...result.error, status: 503, message: "La mise à jour atomique de la programmation est indisponible. Réessayez sans recréer de publication." } };
  const body = record(result.data);
  if (body.outcome !== "saved" || !body.scheduledAction) {
    const error = mutationError(body.outcome);
    return { data: null, error: { code: error.code, message: error.message, status: error.status } };
  }
  return { data: record(body.scheduledAction), error: null };
}

export async function rescheduleAgentPublication(args: { accountId: string; actionId: string; expectedUpdatedAt: unknown; scheduledFor: string }) {
  if (typeof args.expectedUpdatedAt !== "string" || !args.expectedUpdatedAt) throw mutationError("stale");
  const result = await supabaseAdmin.rpc("inrcy_reschedule_agent_publication", {
    p_user_id: args.accountId, p_action_id: args.actionId,
    p_expected_updated_at: args.expectedUpdatedAt, p_scheduled_for: args.scheduledFor,
  });
  if (result.error) throw new InrAgentScheduleMutationError("La mise à jour atomique du planning est indisponible. Réessayez après actualisation.", 503, "INR_AGENT_SCHEDULE_UNAVAILABLE");
  const body = record(result.data);
  if (body.outcome !== "saved" || !body.action) throw mutationError(body.outcome);
  return record(body.action);
}
