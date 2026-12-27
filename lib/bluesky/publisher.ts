import type { OAuthSession } from "@atproto/oauth-client-node";
import type { PremiumSocialPublishInput, PremiumSocialPublishResult } from "../premiumSocialTypes.ts";
import { prepareMedia } from "./media.ts";
import {
  assertOwnedPost, linkText, postFacets, postKey, postLanguage, postResult, POST_COLLECTION,
} from "./protocol.ts";

export interface PublishContext {
  session: Pick<OAuthSession, "sub" | "fetchHandler">;
  getMedia: (url: string) => Promise<Response>;
  beforeWrite: () => Promise<void>;
}

function jsonPost(body: unknown): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

async function parseResponse(response: Response, error: string) {
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401) throw new Error("bluesky_reconnect_required");
    if (response.status === 429) throw new Error("bluesky_rate_limited");
    throw new Error(error);
  }
  return response.json();
}

async function uploadMedia(input: PremiumSocialPublishInput, ctx: PublishContext) {
  const kind = input.mediaKind;
  if (kind === "none") return;
  const images = [];
  for (const [index, raw] of input.mediaUrls.entries()) {
    const url = URL.parse(raw);
    if (!url || url.protocol !== "https:" || url.username || url.password) throw new Error("bluesky_media_url");
    const { bytes, mime, aspectRatio } = await prepareMedia(await ctx.getMedia(url.href), kind);
    await ctx.beforeWrite();
    const res = await ctx.session.fetchHandler("/xrpc/com.atproto.repo.uploadBlob", {
      method: "POST", headers: { "Content-Type": mime }, body: bytes,
    });
    const { blob } = await parseResponse(res, "bluesky_media_rejected");
    if (blob?.$type !== "blob" || !blob.ref?.$link || blob.mimeType !== mime || blob.size !== bytes.length) {
      throw new Error("bluesky_invalid_blob");
    }
    const alt = Array.from(input.altTexts?.[index]?.trim() ?? "").slice(0, 1000).join("");
    if (kind === "video") return { $type: "app.bsky.embed.video", video: blob, ...(alt ? { alt } : {}) };
    images.push({ image: blob, alt, aspectRatio });
  }
  return { $type: "app.bsky.embed.images", images };
}

export async function publishRecord(input: PremiumSocialPublishInput, ctx: PublishContext): Promise<PremiumSocialPublishResult> {
  const text = linkText(input);
  const facets = postFacets(text);
  const language = postLanguage(input.language);
  const { session } = ctx;
  const repo = session.sub;
  const rkey = postKey(input.accountId, repo, input.idempotencyKey);
  const expected = postResult(repo, rkey);
  const target = { repo, collection: POST_COLLECTION, rkey };
  const existing = async () => {
    const response = await session.fetchHandler(`/xrpc/com.atproto.repo.getRecord?${new URLSearchParams(target)}`);
    if (!response.ok) {
      if ((response.status === 400 || response.status === 404) && (await response.json()).error === "RecordNotFound") return false;
      await parseResponse(response, "bluesky_verification_failed");
    }
    const result = await response.json();
    if (result.uri !== expected.externalId || result.value?.text !== text) throw new Error("bluesky_post_mismatch");
    return true;
  };

  if (input.idempotencyKey && await existing()) return expected;
  const embed = await uploadMedia(input, ctx);
  const record = {
    $type: POST_COLLECTION, text, createdAt: new Date().toISOString(),
    ...(language ? { langs: [language] } : {}),
    ...(facets.length ? { facets } : {}),
    ...(embed ? { embed } : {}),
  };
  await ctx.beforeWrite();
  let rejected = false;
  try {
    const response = await session.fetchHandler("/xrpc/com.atproto.repo.createRecord", jsonPost({ ...target, record }));
    rejected = response.status >= 400 && response.status < 500 && response.status !== 408;
    const result = await parseResponse(response, "bluesky_post_failed");
    if (result.uri !== expected.externalId || !result.cid) throw new Error("bluesky_post_mismatch");
    return expected;
  } catch (error) {
    // A lost response must never cause a second create. Resolve by the stable record URI.
    if (await existing().catch(() => false)) return expected;
    if (!rejected) {
      throw Object.assign(new Error("Bluesky n’a pas confirmé la publication. Vérifiez le canal avant de réessayer."), {
        code: "bluesky_publication_unconfirmed", retryable: false, requestMayHaveSucceeded: true,
      });
    }
    throw error;
  }
}

export async function deleteRecord(session: PublishContext["session"], externalId: string) {
  const rkey = assertOwnedPost(session.sub, externalId);
  const response = await session.fetchHandler("/xrpc/com.atproto.repo.deleteRecord",
    jsonPost({ repo: session.sub, collection: POST_COLLECTION, rkey }));
  if (!response.ok) await parseResponse(response, "bluesky_delete_failed");
}
