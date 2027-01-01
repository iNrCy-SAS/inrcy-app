import "server-only";

import { normalizeBoosterPublicationChannels } from "@/lib/boosterPublicationPolicy";
import type { PublicationTextChannel, PublicationTextIssue } from "@/lib/boosterPublicationTextLimits";
import { filterInrAgentPublicationChannels } from "@/lib/inrAgentPublicationChannelSelection";
import { isMetaStoryOnlySelection } from "@/lib/metaPublicationTargets";
import { scheduledPublicationChannels } from "@/lib/inrAgentScheduledPublication";
import type { loadScheduleCtaDefaults, scheduledPublicationTextIssues } from "@/lib/inrAgentScheduleTextValidation";
import { asRecord } from "@/lib/tsSafe";

export type ScheduledPublicationPreflightError = {
  code: "INR_AGENT_SCHEDULE_IMAGE_FORMAT" | "INR_AGENT_SCHEDULE_IMAGE_UNAVAILABLE" | "INR_AGENT_SCHEDULE_TEXT_TOO_LONG";
  error: string;
  channels: string[];
  issues: Awaited<ReturnType<typeof scheduledPublicationTextIssues>>;
};

function publicationTextChannels(payload: Record<string, unknown>, selected: readonly string[]) {
  return selected.filter((channel): channel is PublicationTextChannel => {
    if (channel !== "instagram") return channel === "x" || channel === "pinterest" || channel === "tiktok";
    if (isMetaStoryOnlySelection(payload.instagramPublicationSettings)) return false;
    // A targeted retry can request just the missing Story of a combined post.
    const targets = Array.isArray(payload.publicationTargets)
      ? payload.publicationTargets.map(asRecord).filter(target => target.channel === "instagram") : [];
    return !targets.length || !targets.every(target => target.placement === "story");
  });
}

/** Use the final dispatch payload, never other channels retained for later edits. */
export async function scheduledPublicationPreflight(
  accountId: string,
  publishPayload: Record<string, unknown>,
  selectedChannels: readonly string[],
  loadDefaults?: () => ReturnType<typeof loadScheduleCtaDefaults>,
): Promise<ScheduledPublicationPreflightError | null> {
  const selected = [...new Set(selectedChannels)];
  const failures = asRecord(publishPayload.clientPreflightFailuresByChannel);
  const channels = selected.filter(channel => asRecord(failures[channel]).retryable === false);
  const format = channels.some(channel => asRecord(failures[channel]).code === "agent_image_format_requires_generation");
  const textChannels = publicationTextChannels(publishPayload, selected);
  const issues = textChannels.length
    ? await (await import("@/lib/inrAgentScheduleTextValidation")).scheduledPublicationTextIssues(accountId, publishPayload, textChannels, loadDefaults)
    : [];
  if (!channels.length && !issues.length) return null;

  const messages = issues.map(({ channel, field, length, limit }) => {
    const label = channel === "x" ? "le texte X"
      : channel === "instagram" ? "la légende Instagram"
      : channel === "tiktok" ? (field === "title" ? "le titre photo TikTok" : "la légende TikTok")
      : field === "title" ? "le titre Pinterest" : "la description Pinterest";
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

export type ScheduledPublicationWarning =
  | { channel: string; reason: "image_format" | "image_unavailable" | "image_retry" | "check_unavailable" }
  | { channel: string; reason: PublicationTextIssue["field"]; length: number; limit: number };

/** One reader per planning request. No stored payload or dispatch decision is changed. */
export function createScheduledPublicationWarningReader(accountId: string, actorAuthUserId: string) {
  let defaults: ReturnType<typeof loadScheduleCtaDefaults> | undefined;
  const loadDefaults = () => defaults ??= import("@/lib/inrAgentScheduleTextValidation")
    .then(module => module.loadScheduleCtaDefaults(accountId));
  let snapchatAccess: Promise<boolean> | undefined;
  let reported = false;
  return async (row: { status?: unknown; channels?: unknown; payload?: unknown }): Promise<ScheduledPublicationWarning[]> => {
    if (row.status !== "scheduled") return [];
    const publish = asRecord(asRecord(row.payload).publishPayload);
    if (!Object.keys(publish).length) return [];
    const candidates = scheduledPublicationChannels({ id: "", channels: row.channels, payload: row.payload });
    const snapchat = candidates.includes("snapchat") && await (snapchatAccess ??= import("@/lib/premiumSocialAccess")
      .then(module => module.hasSnapchatAccess(accountId, actorAuthUserId))
      .catch(() => {
        console.warn("[inr-agent] planning Snapchat access check unavailable");
        return false;
      }));
    const selected = filterInrAgentPublicationChannels(row.payload, candidates, snapchat);
    const { channels } = normalizeBoosterPublicationChannels(selected);
    if (!channels.length) return [];

    const warnings: ScheduledPublicationWarning[] = [];
    const failures = asRecord(publish.clientPreflightFailuresByChannel);
    for (const channel of channels) {
      const failure = asRecord(failures[channel]);
      if (failure.retryable === true) warnings.push({ channel, reason: "image_retry" });
      if (failure.retryable === false) warnings.push({
        channel, reason: failure.code === "agent_image_format_requires_generation" ? "image_format" : "image_unavailable",
      });
    }
    try {
      const review = await scheduledPublicationPreflight(accountId, publish, channels, loadDefaults);
      for (const { channel, field, length, limit } of review?.issues ?? []) {
        warnings.push({ channel, reason: field, length, limit });
      }
    } catch {
      if (!reported) console.warn("[inr-agent] planning text check unavailable");
      reported = true;
      for (const channel of publicationTextChannels(publish, channels)) {
        warnings.push({ channel, reason: "check_unavailable" });
      }
    }
    return warnings;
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
