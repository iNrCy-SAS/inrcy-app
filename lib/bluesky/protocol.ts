import { createHash, randomBytes } from "node:crypto";
import { validatePremiumSocialPost } from "../premiumSocialPolicy.ts";
import type { PremiumSocialPublishInput, PremiumSocialStats } from "../premiumSocialTypes.ts";

export const POST_COLLECTION = "app.bsky.feed.post";
export const BSKY_APPVIEW = "https://public.api.bsky.app";
export const BSKY_ISSUER = "https://bsky.social";
const SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function normalizeHandle(raw: string | null): string {
  const handle = (raw ?? "").trim().toLowerCase().replace(/^@/, "");
  if (!raw?.trim()) return "";
  if (handle.length > 253 || !/^[a-z]/.test(handle.split(".").at(-1) || "")
    || !handle.includes(".") || !handle.split(".").every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label))) {
    throw new Error("bluesky_invalid_handle");
  }
  return handle;
}

/** Only Bluesky-hosted accounts are supported. A custom handle never becomes a network destination. */
export function trustedBlueskyEndpoint(input: string | URL | Request): URL {
  const url = new URL(input instanceof Request ? input.url : input);
  const known = [BSKY_APPVIEW, BSKY_ISSUER, "https://plc.directory"].includes(url.origin)
    || /^[a-z0-9.-]+\.host\.bsky\.network$/.test(url.hostname);
  if (!known || url.protocol !== "https:" || url.port || url.username || url.password) {
    throw new Error("bluesky_untrusted_endpoint");
  }
  return url;
}

export function linkText(input: PremiumSocialPublishInput) {
  const link = input.link?.trim();
  let text = input.text.trim();
  if (link) {
    const target = URL.parse(link);
    if (!target || !/^https?:$/.test(target.protocol) || target.username || target.password || /\s/.test(link)) {
      throw new Error("bluesky_invalid_link");
    }
    if (!text.includes(link)) text = [text, link].filter(Boolean).join("\n\n");
  }
  const error = validatePremiumSocialPost("bluesky", { ...input, text, link });
  if (error) throw new Error(error);
  if (!["none", "image", "video"].includes(input.mediaKind)) throw new Error("invalid_media");
  return text;
}

/** AT Protocol facet offsets count UTF-8 bytes, not JS code units. */
export function postFacets(text: string) {
  const matches = text.matchAll(/https?:\/\/[^\s<>"\u0000-\u001f]+|(?:^|(?<=\s))#[\p{L}\p{M}\p{N}_]+/giu);
  return Array.from(matches).flatMap(match => {
    const start = match.index ?? 0;
    let value = match[0].replace(/[.,;:!?…’»]+$/u, "");
    if (value.endsWith(")") && !value.includes("(")) value = value.slice(0, -1);
    const isTag = value.startsWith("#");
    if (isTag && (Buffer.byteLength(value.slice(1)) > 640 || [...SEGMENTER.segment(value.slice(1))].length > 64)) return [];
    if (!isTag && !URL.canParse(value)) return [];
    const byteStart = Buffer.byteLength(text.slice(0, start));
    return [{
      index: { byteStart, byteEnd: byteStart + Buffer.byteLength(value) },
      features: [isTag
        ? { $type: "app.bsky.richtext.facet#tag", tag: value.slice(1) }
        : { $type: "app.bsky.richtext.facet#link", uri: value }],
    }];
  });
}

export function postLanguage(language?: string): string | undefined {
  if (!language) return;
  try { return Intl.getCanonicalLocales(language.trim().replace("_", "-"))[0]?.split("-")[0]; }
  catch { return; }
}

const TID_ALPHABET = "234567abcdefghijklmnopqrstuvwxyz";

/** Retries of the same operation must address the same record, even on another worker. */
export function postKey(accountId: string, did: string, idempotencyKey?: string) {
  const entropy = idempotencyKey?.trim()
    ? createHash("sha256").update(JSON.stringify([accountId, did, idempotencyKey])).digest()
    : randomBytes(12);
  return "3" + Array.from(entropy.subarray(0, 12), byte => TID_ALPHABET[byte & 31]).join("");
}

export function assertOwnedPost(did: string, externalId: string) {
  const prefix = "at://" + did + "/" + POST_COLLECTION + "/";
  const key = externalId.slice(prefix.length);
  if (!did || !externalId.startsWith(prefix) || !/^[2-7a-j][2-7a-z]{12}$/.test(key)) {
    throw new Error("bluesky_post_mismatch");
  }
  return key;
}

export function postResult(did: string, key: string) {
  return {
    externalId: "at://" + did + "/" + POST_COLLECTION + "/" + key,
    url: "https://bsky.app/profile/" + did + "/post/" + key,
    status: "published" as const,
  };
}

export function readStats(post: Record<string, unknown>, externalId: string) {
  if (post.uri !== externalId) throw new Error("bluesky_post_unavailable");
  const stats: PremiumSocialStats = {};
  for (const [source, target] of [
    ["replyCount", "replies"], ["repostCount", "shares"], ["likeCount", "likes"], ["quoteCount", "quotes"],
  ] as const) {
    const value = post[source];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) stats[target] = value;
  }
  return stats;
}
