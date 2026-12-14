import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { rowToInrAgentAction, type InrAgentAction } from "@/lib/inrAgentActions";
import { canReviseInrAgentPublication } from "@/lib/inrAgentPublicationRevision";
import { preparedInrAgentPublicationChannels, selectedInrAgentPublicationChannels } from "@/lib/inrAgentPublicationChannelSelection";

const record = (value: unknown): Record<string, any> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {};

export class InrAgentPublicationRevisionConflict extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

/** Approval invalidation and replacement are one transaction, using the dispatcher's row locks. */
export async function saveInrAgentPublicationRevision(args: {
  accountId: string; action: InrAgentAction; payload: Record<string, unknown>;
  previewText?: string; imageAssets?: unknown[]; requireFutureSchedule?: boolean;
}) {
  const { action, accountId } = args;
  if (!canReviseInrAgentPublication(action) || !action.updatedAt) {
    throw new InrAgentPublicationRevisionConflict("La diffusion a commencé ou la publication a changé. Actualisez avant de la modifier.");
  }
  const prepared = preparedInrAgentPublicationChannels(action.payload, action.targetChannels);
  const snapchatAccess = prepared.includes("snapchat") && await (await import("@/lib/premiumSocialAccess")).hasSnapchatAccess(accountId);
  const selectedChannels = selectedInrAgentPublicationChannels(action.payload, prepared, snapchatAccess);
  const result = await supabaseAdmin.rpc("inrcy_save_publication_revision", {
    p_user_id: accountId, p_action_id: action.id, p_expected_updated_at: action.updatedAt,
    p_payload: args.payload, p_selected_channels: selectedChannels,
    p_has_preview: args.previewText !== undefined, p_preview_text: args.previewText ?? null,
    p_has_images: args.imageAssets !== undefined, p_image_assets: args.imageAssets ?? null,
    p_require_future: args.requireFutureSchedule === true,
  });
  if (result.error) {
    throw new InrAgentPublicationRevisionConflict("L’enregistrement atomique de la publication est indisponible. Aucun ancien envoi n’a été relancé ; actualisez avant de réessayer.", 503);
  }
  const body = record(result.data);
  if (body.outcome !== "saved" || !body.action) {
    throw new InrAgentPublicationRevisionConflict(body.outcome === "publication_started"
      ? "La diffusion a commencé ou est terminée. Aucun contenu n’a été remplacé."
      : "La publication a changé. Actualisez avant de modifier sa programmation.");
  }
  return rowToInrAgentAction(body.action);
}
