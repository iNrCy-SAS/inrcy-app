import { normalizeBoosterPublishChannel } from "./inrAgentPublishChannels.ts";
import { isChannelReleased } from "./socialChannelRelease.ts";

type Payload = Record<string, unknown>;
const record = (value: unknown): Payload => value && typeof value === "object" && !Array.isArray(value) ? value as Payload : {};
function channel(value: unknown) {
  return normalizeBoosterPublishChannel(value === "siteWeb" ? "site_web" : value === "inrSearch" ? "inr_search" : value);
}
function channels(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.map(channel).filter((item): item is NonNullable<ReturnType<typeof channel>> => Boolean(item)))] : [];
}

function storagePath(value: unknown) {
  const media = record(value);
  const path = media.storagePath ?? media.storage_path ?? media.path;
  return typeof path === "string" ? path.trim() : "";
}

/** Reuse the preflight of the original video across channel edits, scheduling
 * and cron delivery. A different file is subject to the normal publish checks. */
export function inrAgentPublicationVideoPolicy(payload: unknown) {
  const action = record(payload);
  const retained = record(action.retainedPublicationPayload);
  const nested = record(action.publishPayload);
  const requiresVideo = (action.mediaChoice ?? retained.mediaChoice) === "libraryVideo";
  const exclusions = action.videoChannelExclusions ?? retained.videoChannelExclusions ?? nested.videoChannelExclusions;
  const source = action.videoChannelExclusionSource ?? retained.videoChannelExclusionSource ?? nested.videoChannelExclusionSource;
  const excluded = new Set(channels(Array.isArray(exclusions) ? exclusions.map(value => record(value).channel) : []));
  const overrides = { ...record(nested.videoByChannel), ...record(action.videoByChannel) };
  const modes = { ...record(nested.mediaModeByChannel), ...record(action.mediaModeByChannel) };
  const originalPath = storagePath(source);
  const main = Object.hasOwn(action, "video") ? action.video : Object.hasOwn(nested, "video") ? nested.video
    : action.videoAsset ?? action.mediaAsset ?? action.media;
  function blocked(value: unknown) {
    const key = channel(value);
    if (!key || (!requiresVideo && !excluded.has(key))) return false;
    const video = record(Object.hasOwn(overrides, key) ? overrides[key] : main);
    const path = storagePath(video);
    const kind = video.kind ?? video.mediaType ?? video.media_type;
    if (!path || (kind && kind !== "video") || (modes[key] && modes[key] !== "video")) return true;
    // Neither a client-supplied ID nor a new signed URL makes this a new file.
    return excluded.has(key) && (!originalPath || originalPath === path);
  }
  return { blocked, requiresVideo, source, exclusions, disabledChannels: [...excluded].filter(blocked) };
}

/** Selection changes diffusion only: all generated text and media remain in the payload. */
export function filterInrAgentPublicationChannels<T extends string>(payload: unknown, candidates: readonly T[], snapchatAccess = false): T[] {
  const selection = record(record(payload).publicationChannelSelection);
  const excluded = new Set(selection.version === 1 ? [...channels(selection.excludedChannels), ...channels(selection.pendingChannels), ...channels(selection.unvalidatedChannels)] : []);
  const videoPolicy = inrAgentPublicationVideoPolicy(payload);
  return candidates.filter(candidate => {
    const key = channel(candidate) || candidate;
    return isChannelReleased(key, snapchatAccess) && !excluded.has(key) && !videoPolicy.blocked(key);
  });
}

export function pendingInrAgentPublicationChannels(payload: unknown, snapchatAccess = false): string[] {
  const selection = record(record(payload).publicationChannelSelection);
  const videoPolicy = inrAgentPublicationVideoPolicy(payload);
  return selection.version === 1 ? channels(selection.pendingChannels).filter(value => isChannelReleased(value, snapchatAccess) && !videoPolicy.blocked(value)) : [];
}

export function unvalidatedInrAgentPublicationChannels(payload: unknown, snapchatAccess = false): string[] {
  const selection = record(record(payload).publicationChannelSelection);
  const excluded = new Set(channels(selection.excludedChannels));
  const videoPolicy = inrAgentPublicationVideoPolicy(payload);
  return selection.version === 1 ? channels(selection.unvalidatedChannels).filter(value => isChannelReleased(value, snapchatAccess) && !excluded.has(value) && !videoPolicy.blocked(value)) : [];
}

/** Checked channels include empty drafts; dispatch includes only ready, approved channels. */
export function selectedInrAgentPublicationChannels(payload: unknown, prepared: readonly string[], snapchatAccess = false): string[] {
  const selection = record(record(payload).publicationChannelSelection);
  const excluded = new Set(selection.version === 1 ? channels(selection.excludedChannels) : []);
  const videoPolicy = inrAgentPublicationVideoPolicy(payload);
  return channels([...prepared, ...pendingInrAgentPublicationChannels(payload, snapchatAccess)]).filter(value => isChannelReleased(value, snapchatAccess) && !excluded.has(value) && !videoPolicy.blocked(value));
}

/** Keep the complete inventory, including suspended channels, for future review and edits. */
export function preparedInrAgentPublicationChannels(payload: unknown, targetChannels: readonly string[]): string[] {
  const source = record(payload);
  const selection = record(source.publicationChannelSelection);
  const nested = record(source.publishPayload);
  return channels([
    ...targetChannels,
    ...(selection.version === 1 && Array.isArray(selection.availableChannels) ? selection.availableChannels : []),
    ...channels(source.selectedChannels), ...channels(source.channels), ...channels(source.boosterChannels),
    ...channels(nested.channels), ...channels(nested.selectedChannels),
  ]);
}

export function withInrAgentPublicationChannelSelection(
  payload: Payload,
  availableChannels: readonly string[],
  selectedChannels: unknown,
): Payload {
  const available = channels(availableChannels);
  if (!Array.isArray(selectedChannels) || selectedChannels.length > 20 || !available.length
    || selectedChannels.some(value => !channel(value))) {
    throw new TypeError("Invalid prepared publication channel selection");
  }
  const selected = new Set(channels(selectedChannels));
  return {
    ...payload,
    publicationChannelSelection: {
      version: 1,
      availableChannels: available,
      excludedChannels: available.filter(value => !selected.has(value)),
      ...(channels(selectedChannels).some(value => !available.includes(value)) ? { pendingChannels: channels(selectedChannels).filter(value => !available.includes(value)) } : {}),
      ...(Array.isArray(record(payload.publicationChannelSelection).unvalidatedChannels) ? { unvalidatedChannels: channels(record(payload.publicationChannelSelection).unvalidatedChannels) } : {}),
    },
  };
}

/** TikTok review is configured by the account. Dailymotion always needs a per-video audience. */
export function inrAgentManualReviewPublicationChannels(metadata: unknown): string[] {
  const requested = record(metadata).manualReviewChannels;
  return Array.isArray(requested) && requested.includes("tiktok") ? ["tiktok"] : [];
}

/** The channel confirmation RPC saves this action-bound proof with the professional's choices. */
export function hasConfirmedInrAgentTiktokReview(payload: unknown, actionId?: string | null): boolean {
  const source = record(payload);
  const settings = record(source.tiktokPublicationSettings);
  const selection = record(source.publicationChannelSelection);
  return Boolean(actionId && settings.inrAgentReviewActionId === actionId
    && settings.musicUsageConfirmed === true
    && typeof settings.privacyLevel === "string" && settings.privacyLevel.trim()
    && ["none", "self", "branded", "both"].includes(String(settings.commercialContent))
    && selection.version === 1 && channels(selection.availableChannels).includes("tiktok")
    && filterInrAgentPublicationChannels(source, ["tiktok"]).length > 0);
}

/** Mark prepared channels for review without losing their checked state or assets. */
export function withInrAgentPublicationChannelReview(
  payload: Payload,
  preparedChannels: readonly string[],
  manualReviewChannels: readonly string[],
  actionId: string,
  snapchatAccess = false,
): Payload {
  // Empty channels cannot be reclassified as provider review or silently approved.
  if (pendingInrAgentPublicationChannels(payload, snapchatAccess).length) return payload;
  const available = preparedInrAgentPublicationChannels(payload, preparedChannels);
  const selected = selectedInrAgentPublicationChannels(payload, available, snapchatAccess);
  const held = channels(manualReviewChannels).filter(value => value === "tiktok" && available.includes(value) && selected.includes(value)
    && !hasConfirmedInrAgentTiktokReview(payload, actionId));
  if (selected.includes("dailymotion") && typeof (payload.dailymotionForKids ?? record(payload.publishPayload).dailymotionForKids) !== "boolean") {
    held.push("dailymotion");
  }
  if (!held.length) return payload;
  // A temporary suspension must never clear pending work or turn a previous exclusion into approval.
  const saved = record(payload.publicationChannelSelection);
  const selection: Payload = saved.version === 1 ? saved : {};
  const reviewed = { ...payload, publicationChannelSelection: {
    ...selection, version: 1, availableChannels: available,
    excludedChannels: channels(selection.excludedChannels),
    unvalidatedChannels: channels([...channels(selection.unvalidatedChannels), ...held]),
  } };
  return JSON.stringify(reviewed.publicationChannelSelection) === JSON.stringify(payload.publicationChannelSelection) ? payload : reviewed;
}

/** Pending/empty channels and any other channel review must still block scheduling. */
export function canDeferInrAgentProviderReview(payload: unknown, manualReviewChannels: readonly string[], snapchatAccess = false): boolean {
  const unvalidated = unvalidatedInrAgentPublicationChannels(payload, snapchatAccess);
  return pendingInrAgentPublicationChannels(payload, snapchatAccess).length === 0 && unvalidated.length > 0
    && unvalidated.every(value => value === "dailymotion" || (value === "tiktok" && manualReviewChannels.includes("tiktok")));
}
