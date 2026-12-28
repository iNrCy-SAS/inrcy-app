import "server-only";

import { normalizeBoosterPublicationChannels } from "@/lib/boosterPublicationPolicy";
import { filterInrAgentPublicationChannels } from "@/lib/inrAgentPublicationChannelSelection";
import { scheduledPublicationChannels } from "@/lib/inrAgentScheduledPublication";
import type { scheduledPublicationTextIssues } from "@/lib/inrAgentScheduleTextValidation";
import { asRecord } from "@/lib/tsSafe";

export type ScheduledPublicationPreflightError = {
  code: "INR_AGENT_SCHEDULE_IMAGE_FORMAT" | "INR_AGENT_SCHEDULE_IMAGE_UNAVAILABLE" | "INR_AGENT_SCHEDULE_TEXT_TOO_LONG";
  error: string;
  channels: string[];
  issues: Awaited<ReturnType<typeof scheduledPublicationTextIssues>>;
};

/** Use the final dispatch payload, never other channels retained for later edits. */
export async function scheduledPublicationPreflight(
  accountId: string,
  publishPayload: Record<string, unknown>,
  selectedChannels: readonly string[],
): Promise<ScheduledPublicationPreflightError | null> {
  const selected = [...new Set(selectedChannels)];
  const failures = asRecord(publishPayload.clientPreflightFailuresByChannel);
  const channels = selected.filter(channel => asRecord(failures[channel]).retryable === false);
  const format = channels.some(channel => asRecord(failures[channel]).code === "agent_image_format_requires_generation");
  const textChannels = selected.filter(channel => channel === "x" || channel === "pinterest");
  const issues = textChannels.length
    ? await (await import("@/lib/inrAgentScheduleTextValidation")).scheduledPublicationTextIssues(accountId, publishPayload, textChannels)
    : [];
  if (!channels.length && !issues.length) return null;

  const messages = issues.map(({ channel, field, length, limit }) => {
    const label = channel === "x" ? "le texte X" : field === "title" ? "le titre Pinterest" : "la description Pinterest";
    return `Raccourcissez ${label} (${length}/${limit}) ou décochez ce canal avant de programmer.`;
  });
  if (channels.length) {
    messages.unshift(format
      ? "Choisissez une image adaptée à chaque emplacement (4:5 pour le fil, 9:16 pour une Story ou un Reel) ou décochez les canaux concernés."
      : "Remplacez les images indisponibles ou décochez les canaux concernés avant de programmer la publication.");
  }
  return {
    code: format ? "INR_AGENT_SCHEDULE_IMAGE_FORMAT"
      : channels.length ? "INR_AGENT_SCHEDULE_IMAGE_UNAVAILABLE" : "INR_AGENT_SCHEDULE_TEXT_TOO_LONG",
    error: messages.join(" "), channels, issues,
  };
}

/** Called after receipt and version checks, before taking ownership of any media. */
export async function scheduledPublicationWriteRefusal(
  accountId: string,
  actorAuthUserId: string,
  row: { channels?: unknown; payload?: unknown },
): Promise<Response | null> {
  const publishPayload = asRecord(asRecord(row.payload).publishPayload);
  const candidates = scheduledPublicationChannels({ id: "", channels: row.channels, payload: row.payload });
  try {
    const snapchatAccess = candidates.includes("snapchat") &&
      await (await import("@/lib/premiumSocialAccess")).hasSnapchatAccess(accountId, actorAuthUserId);
    const selected = filterInrAgentPublicationChannels(row.payload, candidates, snapchatAccess);
    const { channels, invalidChannels } = normalizeBoosterPublicationChannels(selected);
    if (!channels.length || invalidChannels.length || !Object.keys(publishPayload).length) {
      return Response.json({
        code: "INR_AGENT_CHANNEL_REVIEW_REQUIRED", scheduleRejectedBeforeMutation: true,
        error: "Vérifiez les canaux sélectionnés et leurs contenus avant de programmer la publication.",
      }, { status: 400 });
    }
    const refusal = await scheduledPublicationPreflight(accountId, publishPayload, channels);
    return refusal ? Response.json({ ...refusal, scheduleRejectedBeforeMutation: true }, { status: 400 }) : null;
  } catch {
    console.error("[inr-agent] schedule preflight unavailable");
    return Response.json({
      code: "INR_AGENT_SCHEDULE_UNAVAILABLE",
      error: "La vérification de la publication est indisponible. Réessayez dans quelques instants.",
    }, { status: 503 });
  }
}
