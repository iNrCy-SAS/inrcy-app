import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { rowToInrAgentAction } from "@/lib/inrAgentActions";
import { canReviewCorrectedEditorialPreparation } from "@/lib/inrAgentEditorialManualReview";
import { filterInrAgentPublicationChannels, preparedInrAgentPublicationChannels } from "@/lib/inrAgentPublicationChannelSelection";
import { PublicationRefusalRestoreError } from "@/lib/inrAgentPublicationRefusalServer";
import { asRecord, normalizePublishChannels } from "./actionPublishDraft.foundations";
import { editorialChannelIssue } from "@/lib/inrAgentEditorialChannelRequirements";

/** No generation, credit reservation, scheduling or approval. Only an explicit, versioned transition to manual review. */
export async function restoreEditorialPreparation(args: {
  accountId: string; actionId: string; expectedUpdatedAt: unknown; select: string; allowIncompleteReview?: boolean;
}) {
  const { actionId, accountId, expectedUpdatedAt, select } = args;
  const changed = () => new PublicationRefusalRestoreError("La publication a changé ou ne peut plus être reprise.", 409);
  const unavailable = () => new PublicationRefusalRestoreError("Vérification de la publication indisponible.", 503);
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) throw changed();
  const { data, error } = await supabaseAdmin.from("inr_agent_actions").select(select + ",metadata")
    .eq("user_id", accountId).eq("id", actionId).maybeSingle();
  if (error) throw unavailable();
  if (!data) throw new PublicationRefusalRestoreError("Publication introuvable.", 404);
  const row = data as unknown as Parameters<typeof rowToInrAgentAction>[0];
  const action = rowToInrAgentAction(row);
  const metadata = row.metadata;
  const payload = row.payload;
  const plan = asRecord(payload?.editorialPlan);
  if (!payload || !plan || metadata?.editorialPlan !== true || metadata.editorialState !== "failed"
    || metadata.editorialNextRetryAt || metadata.editorialGeneratedAt || metadata.adminAutomaticPublish
    || row.validation_required !== true || row.execution_policy !== "manual_validation"
    || expectedUpdatedAt !== action.updatedAt || !canReviewCorrectedEditorialPreparation(action, Date.now())
    || (metadata.editorialLastErrorAt && !(Date.parse(String(asRecord(payload.lastManualEdit)?.editedAt))
      > Date.parse(String(metadata.editorialLastErrorAt))))) throw changed();

  const channels = normalizePublishChannels(action.targetChannels);
  const prepared = preparedInrAgentPublicationChannels(payload, action.targetChannels);
  if (!channels.length || channels.length !== action.targetChannels.length || prepared.length !== channels.length
    || !channels.every(channel => prepared.includes(channel))
    || filterInrAgentPublicationChannels(payload, channels, true).length !== channels.length) throw changed();
  const issues = channels.map(channel => ({ channel, issue: editorialChannelIssue(payload, channel, accountId) }))
    .filter(item => item.issue);
  if (issues.length && (!args.allowIncompleteReview || issues.some(item => item.issue === "invalid"))) {
    return { incomplete: issues.map(item => item.channel) };
  }

  // The same server-owned checks used to prepare a new channel include its connection, edition and account rights.
  const { GET: connectedChannels } = await import("@/app/api/booster/connected-channels/route");
  const response = await connectedChannels();
  if (!response.ok) throw unavailable();
  const connections = await response.json();
  if (channels.some(channel => connections?.channels?.[channel] !== true)) {
    throw new PublicationRefusalRestoreError("Vérifiez les canaux connectés avant la reprise.", 403, "INR_AGENT_CHANNEL_UNAVAILABLE");
  }
  const { data: jobs, error: jobError } = await supabaseAdmin.from("inr_agent_scheduled_actions").select("id")
    .eq("user_id", accountId).or("payload->>sourceActionId.eq." + actionId + ",payload->publishPayload->>inrAgentActionId.eq." + actionId).limit(1);
  if (jobError) throw unavailable();
  if (jobs?.length) throw changed();

  // "ready" ends the automated preparation cycle. A partially repaired draft is
  // editable, but must pass the per-channel checks again before any scheduling.
  const now = new Date().toISOString();
  const nextPayload = { ...payload };
  delete nextPayload.editorialPreparation;
  const { data: saved, error: writeError } = await supabaseAdmin.from("inr_agent_actions").update({
    status: "pending_validation", last_error: null, updated_at: now, prepared_at: now,
    payload: { ...nextPayload, editorialPlan: { ...plan, state: "ready", ...(issues.length ? { manualReview: true } : {}) } },
    metadata: { ...metadata, editorialState: "ready", editorialPreparedChannels: action.targetChannels,
      adminAutomaticPublishManualReview: true,
      editorialManuallyPreparedAt: now, editorialNextRetryAt: null, editorialRetryable: null, editorialRetryReason: null,
      editorialLastError: null, editorialLastErrorCode: null, editorialLastErrorAt: null, editorialLastErrorStatus: null },
  }).eq("user_id", accountId).eq("id", actionId).eq("updated_at", expectedUpdatedAt).eq("status", "failed")
    .eq("execution_policy", "manual_validation").eq("validation_required", true)
    .is("validated_at", null).is("completed_at", null).is("refused_at", null)
    .contains("metadata", { editorialPlan: true, editorialState: "failed" })
    .eq("scheduled_for", action.scheduledFor).gt("scheduled_for", now).select(select).maybeSingle();
  if (writeError) throw unavailable();
  if (!saved) throw changed();
  return { action: rowToInrAgentAction(saved as unknown as Parameters<typeof rowToInrAgentAction>[0]) };
}
