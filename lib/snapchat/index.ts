import "server-only";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  acquireExecutionIdempotencyLock, completeExecutionIdempotencyLockOrThrow, failExecutionIdempotencyLock,
} from "@/lib/executionIdempotency";
import type { PremiumSocialPublishInput, PremiumSocialPublishResult, PremiumSocialStats } from "@/lib/premiumSocialTypes";
import { getSession, withLiveSession } from "./connection";
import { prepareSnapMedia } from "./media";
import { assertSnapchatReleased, describeSnap, parseReference, publicationReference, SnapError, spotlightStats, spotlightStatus, uploadMedia } from "./protocol";

export { getSnapchatConnection } from "./connection";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export async function publishSnapchat(input: PremiumSocialPublishInput): Promise<PremiumSocialPublishResult> {
  assertSnapchatReleased();
  const { accountId } = input;
  const post = describeSnap(input);
  const status = post.format === "spotlight" ? "processing" : "published";
  const session = await getSession(accountId);
  const file = await prepareSnapMedia(input.mediaUrls[0], post.video, post.overlay);
  const fingerprint = digest(JSON.stringify([session.profile, post.format, post.extras, digest(file)]));
  const key = digest(input.idempotencyKey?.trim() || fingerprint);

  const reservation = await acquireExecutionIdempotencyLock({
    supabase: supabaseAdmin, scope: "snapchat.publish", userId: accountId, idempotencyKey: key,
  });
  if (reservation.state === "completed") {
    const result = reservation.lock.result;
    if (result?.fingerprint !== fingerprint) throw new SnapError("snapchat_request_changed", 409);
    if (typeof result.externalId !== "string") throw new SnapError("snapchat_publication_unconfirmed", 409);
    parseReference(session.profile, result.externalId);
    return { externalId: result.externalId, status, url: session.url };
  }
  if (reservation.state !== "acquired" || !reservation.lock)
    throw new SnapError("snapchat_publication_locked", 409);
  const receipt = { supabase: supabaseAdmin, lockId: reservation.lock.id };
  let attempted = false;
  try {
    const mediaId = await uploadMedia(session.request, session.profile, file, post.video);
    return await withLiveSession<PremiumSocialPublishResult>(accountId, session.connectionId, async current => {
      // Seal before the only public POST. A timed-out response must never authorise
      // another external post just because the original processing lease expires.
      await completeExecutionIdempotencyLockOrThrow({ ...receipt, result: { fingerprint } });
      const endpoint = post.format === "spotlight" ? "spotlights" : "stories";
      attempted = true;
      const response = await current.request("/v1/public_profiles/" + current.profile + "/" + endpoint, {
        media_id: mediaId, ...post.extras,
      });
      const externalId = publicationReference(current.profile, post.format, response);
      await completeExecutionIdempotencyLockOrThrow({ ...receipt, result: { fingerprint, externalId } });
      return { externalId, status, url: current.url };
    });
  } catch (error) {
    // The private upload is retryable. Only explicit provider denials can release
    // the receipt after POST, never a network failure or missing response ID.
    if (!attempted || (error instanceof SnapError && [401, 403, 422, 429].includes(error.status))) {
      await failExecutionIdempotencyLock({ ...receipt, error: "snapchat_not_posted" });
      throw error;
    }
    throw new SnapError("snapchat_publication_unconfirmed", 409);
  }
}

/** A Spotlight submission is not proof that Snap has finished moderation. */
export async function getSnapchatPostStatus(accountId: string, externalId: string) {
  const session = await getSession(accountId);
  const { kind, id } = parseReference(session.profile, externalId);
  if (kind !== "spotlight") throw new SnapError("snapchat_invalid_reference");
  const response = await session.request("/v1/public_profiles/" + session.profile + "/spotlights/" + id);
  return spotlightStatus(response, session.profile, id);
}

export async function getSnapchatStats(accountId: string, externalId: string): Promise<PremiumSocialStats> {
  const session = await getSession(accountId);
  const { kind, id } = parseReference(session.profile, externalId);
  // A Story receipt must not be used to attribute the entire day's Story metrics to one post.
  if (kind === "receipt") return {};
  const stats = await session.request("/v1/public_profiles/" + session.profile + "/spotlights/" + id + "/stats?granularity=LIFETIME");
  return spotlightStats(stats, id);
}

export async function deleteSnapchatPost(accountId: string, externalId: string): Promise<void> {
  const session = await getSession(accountId);
  const { kind, id } = parseReference(session.profile, externalId);
  if (kind !== "spotlight") throw new SnapError("snapchat_story_delete_unsupported", 409);
  await withLiveSession(accountId, session.connectionId, async current => {
    await current.request("/v1/public_profiles/" + current.profile + "/spotlights/" + id, undefined, "DELETE");
  });
}
