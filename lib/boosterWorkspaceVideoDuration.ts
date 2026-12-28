import type { BoosterPublicationChannelKey } from "./boosterPublicationPolicy.ts";
import {
  getVideoPublicationPolicy,
  validateVideoDurationForChannel,
} from "./videoPublicationPolicy.ts";

type Channel = BoosterPublicationChannelKey;

/** Only a missing browser measurement can wait for the workspace probe. */
export function getWorkspaceVideoDurationReviewChannels(input: {
  channels: Channel[];
  failures: Partial<Record<Channel, Record<string, unknown>>>;
  mediaModes: Record<string, unknown>;
  strictMediaCutover: boolean;
  workspaceId: string;
}): Channel[] {
  if (!input.strictMediaCutover || !input.workspaceId.trim()) return [];
  return input.channels.filter((channel) => {
    const failure = input.failures[channel];
    if (
      channel === "tiktok" ||
      input.mediaModes[channel] !== "video" ||
      failure?.source !== "client_preflight" ||
      // Older clients may have displayed a definitive refusal to the user.
      failure.code !== "video_duration_pending"
    ) return false;
    const policy = getVideoPublicationPolicy(channel);
    return policy.minDurationSeconds !== null || policy.maxDurationSeconds !== null;
  });
}

/** Account limits and the prepared file are still checked before dispatch. */
export function getWorkspaceVideoDurationFailure(
  channel: Channel,
  trustedDuration: number | null,
) {
  const validation = validateVideoDurationForChannel({
    channel,
    durationSeconds: trustedDuration,
  });
  return validation.ok ? null : {
    code: validation.reason,
    error: validation.message,
    source: "server_preflight",
    retryable: false,
  };
}
