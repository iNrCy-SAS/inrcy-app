import "server-only";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  acquireExecutionIdempotencyLock, completeExecutionIdempotencyLockOrThrow, failExecutionIdempotencyLock,
} from "@/lib/executionIdempotency";
import type { PremiumSocialPublishInput, PremiumSocialPublishResult, PremiumSocialStats } from "@/lib/premiumSocialTypes";
import { assertPremium, withSession, type Session } from "./connection";
import { withVideo } from "./media";
import {
  DailymotionError, isDailymotionId, parseReference, uploadVideo, verifyOwner, videoMetadata, videoStats, videoStatus,
} from "./protocol";

export { getDailymotionConnection } from "./connection";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const unconfirmed = () => new DailymotionError("dailymotion_publication_unconfirmed", 409);
const videoUrl = (id: string) => "https://www.dailymotion.com/video/" + id;

export async function publishDailymotion(input: PremiumSocialPublishInput): Promise<PremiumSocialPublishResult> {
  const { accountId } = input;
  const metadata = videoMetadata(input);
  const target = await withSession(accountId, async ({ profile, connectionId }) => ({ profile, connectionId }));
  return withVideo<PremiumSocialPublishResult>(input.mediaUrls[0], async (file, mediaHash) => {
    const fingerprint = digest(JSON.stringify([target.profile, metadata, mediaHash]));
    const reservation = await acquireExecutionIdempotencyLock({
      supabase: supabaseAdmin, scope: "dailymotion.publish", userId: accountId,
      idempotencyKey: digest(input.idempotencyKey?.trim() || fingerprint),
    });
    if (reservation.state === "completed") {
      const saved = reservation.lock.result;
      if (saved?.fingerprint !== fingerprint) throw new DailymotionError("dailymotion_request_changed", 409);
      if (typeof saved.externalId !== "string") throw unconfirmed();
      const id = parseReference(target.profile, saved.externalId);
      return { externalId: saved.externalId, status: saved.status === "published" ? "published" : "processing", url: videoUrl(id) };
    }
    if (reservation.state !== "acquired" || !reservation.lock) throw new DailymotionError("dailymotion_publication_locked", 409);
    const receipt = { supabase: supabaseAdmin, lockId: reservation.lock.id };
    let attempted = false;
    try {
      const url = await withSession(accountId, session => uploadVideo(session.request, file), target.connectionId);
      return await withSession<PremiumSocialPublishResult>(accountId, async session => {
        if (session.profile !== target.profile) throw new DailymotionError("dailymotion_connection_changed", 409);
        // Persist an irreversible claim BEFORE the only publicly visible POST.
        // If the server loses the response, a retry cannot create a duplicate.
        await completeExecutionIdempotencyLockOrThrow({ ...receipt, result: { fingerprint } });
        await assertPremium(accountId);
        await session.assertOwned();
        attempted = true;
        const video = await session.request("/user/" + target.profile + "/videos?fields=id,owner,published,private,status",
          new URLSearchParams({ ...metadata, url }));
        if (!isDailymotionId(video.id)) throw unconfirmed();
        // An ID from our profile-specific create is a receipt even while
        // encoding. Recheck actual owner for every subsequent read or delete.
        if (video.owner != null) verifyOwner(video, target.profile, video.id);
        const externalId = "dailymotion:" + target.profile + ":" + video.id;
        const status = videoStatus(video) === "published" ? "published" : "processing";
        await completeExecutionIdempotencyLockOrThrow({ ...receipt, result: { fingerprint, externalId, status } });
        return { externalId, status, url: videoUrl(video.id) };
      }, target.connectionId);
    } catch (error) {
      // Only a definitive rejection can release a claim after POST. A broken
      // receipt, owner mismatch or timeout requires manual verification.
      if (!attempted || (error instanceof DailymotionError && error.code !== "dailymotion_owner_mismatch" &&
          [400, 401, 403, 404, 413, 422, 429].includes(error.status))) {
        await failExecutionIdempotencyLock({ ...receipt, error: "dailymotion_not_posted" });
        throw error;
      }
      throw unconfirmed();
    }
  });
}

async function ownedVideo(session: Session, externalId: string, fields: string) {
  const id = parseReference(session.profile, externalId);
  const video = await session.request("/video/" + id + "?fields=id,owner," + fields);
  verifyOwner(video, session.profile, id);
  return { video, id };
}

export function getDailymotionPostStatus(accountId: string, externalId: string) {
  return withSession(accountId, async session => {
    const { video } = await ownedVideo(session, externalId, "published,private,status");
    return videoStatus(video);
  });
}

export function getDailymotionStats(accountId: string, externalId: string): Promise<PremiumSocialStats> {
  return withSession(accountId, async session => {
    const { video } = await ownedVideo(session, externalId, "likes_total");
    return videoStats(video);
  });
}

export function deleteDailymotionPost(accountId: string, externalId: string): Promise<void> {
  return withSession(accountId, async session => {
    const { id } = await ownedVideo(session, externalId, "status");
    await assertPremium(accountId);
    await session.assertOwned();
    await session.request("/video/" + id, undefined, "DELETE");
  });
}
