import type { BoosterVideoChannelKey } from "./boosterVideoSettings.ts";
import { getGoogleBusinessVideoPreparationDecision } from "./googleBusinessMediaPolicy.ts";
import { VIDEO_CHANNEL_LABELS, validateVideoPublicationForChannel } from "./videoPublicationPolicy.ts";

export type InrAgentVideoChannelExclusion = {
  channel: BoosterVideoChannelKey;
  code: string;
  message: string;
};

type VideoInput = Omit<Parameters<typeof validateVideoPublicationForChannel>[0],
  "channel" | "enforceAccountCapabilities" | "requireCodecProof">;

// Only the server probe is authoritative. Never return the private playback URL
// or copy probe objects into the action, which can later reach the browser.
export function filterInrAgentLibraryVideoChannels(
  candidates: readonly BoosterVideoChannelKey[],
  source: VideoInput,
) {
  const channels: BoosterVideoChannelKey[] = [];
  const exclusions: InrAgentVideoChannelExclusion[] = [];
  for (const channel of new Set(candidates)) {
    const label = VIDEO_CHANNEL_LABELS[channel];
    if (![source.durationSeconds, source.sizeBytes, source.width, source.height]
      .every(value => typeof value === "number" && Number.isFinite(value) && value > 0)) {
      exclusions.push({ channel, code: "video_probe_incomplete", message: `${label} exclu. Les caractéristiques de la vidéo sont incomplètes.` });
      continue;
    }
    if (channel === "gmb") {
      const decision = getGoogleBusinessVideoPreparationDecision(source);
      if (decision.action === "block") {
        exclusions.push({ channel, code: decision.errorCode, message: decision.errorMessage });
        continue;
      }
      // Booster can normalize resolution and codecs for Google without trimming.
      if (decision.action === "prepare") {
        channels.push(channel);
        continue;
      }
    }
    const result = validateVideoPublicationForChannel({
      ...source, channel, requireCodecProof: true, enforceAccountCapabilities: true,
      tiktokAccountLimitVerified: source.tiktokAccountLimitVerified === true &&
        Number(source.tiktokMaxDurationSeconds) > 0 && Number.isFinite(Number(source.tiktokMaxDurationSeconds)),
    });
    if (!result.ok) {
      exclusions.push({ channel, code: result.reason, message: result.message.includes(label) ? result.message : `${label} exclu. ${result.message}` });
    } else if (["x", "bluesky", "snapchat"].includes(channel) && String(source.type).split(";")[0].trim().toLowerCase() !== "video/mp4") {
      exclusions.push({ channel, code: "video_format_invalid", message: `${label} exige une vidéo MP4.` });
    } else {
      channels.push(channel);
    }
  }
  return { channels, exclusions };
}
