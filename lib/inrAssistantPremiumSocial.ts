import { isChannelReleased } from "./socialChannelRelease.ts";
/** Décision du serveur pour l’établissement actif, jamais déduite du nom de l’offre. */
export type AssistantSocialScope = { edition?: string; snapchatAccess?: boolean; xChannelAccess?: boolean; premiumSocialAccess?: boolean };
export function assistantSocialEditionEligible(edition: unknown): boolean {
  return edition === "premium" || edition === "founder";
}

export function assistantHasSocialAccess(scope: AssistantSocialScope): boolean {
  return assistantSocialEditionEligible(scope.edition) && scope.premiumSocialAccess === true;
}

export function assistantChannelAllowed(scope: AssistantSocialScope, channel: unknown): boolean {
  const key = typeof channel === "string" ? channel.trim().toLowerCase() : "";
  if (!isChannelReleased(key, scope.snapchatAccess)) return false;
  if (["x", "twitter", "twitter_x", "x_twitter"].includes(key)) return scope.xChannelAccess === true || assistantHasSocialAccess(scope);
  return !["bluesky", "snapchat", "dailymotion"].includes(key) || assistantHasSocialAccess(scope);
}

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};

/** N'ouvrir ni modifier un brouillon mixte après rétrogradation, même par identifiant ou ancienne confirmation. */
export function assistantPublicationAllowed(scope: AssistantSocialScope, record: Row): boolean {
  const payload = row(record.payload);
  return [record, payload, row(payload.publishPayload), row(record.publishPayload)].every(source =>
    [[source.channel, source.channel_key], source.channels, source.selectedChannels, source.targetChannels, source.target_channels, Object.keys(row(source.postsByChannel)), Object.keys(row(source.postByChannel)), Object.keys(row(source.results))]
      .every(keys => !Array.isArray(keys) || keys.every(key => assistantChannelAllowed(scope, key))));
}
