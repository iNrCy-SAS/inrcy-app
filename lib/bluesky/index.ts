import "server-only";
import type { PremiumSocialPublishInput, PremiumSocialPublishResult, PremiumSocialStats } from "@/lib/premiumSocialTypes";
import { fetchPublicMediaResponse } from "@/lib/publicMediaDownload";
import { blueskyFetch } from "./oauth";
import { assertOwnedPost, BSKY_APPVIEW, readStats } from "./protocol";
import { deleteRecord, publishRecord } from "./publisher";
import { assertBlueskyAllowed, connectedDid, withBlueskySession } from "./store";

export { getBlueskyConnection } from "./store";

export async function publishBluesky(input: PremiumSocialPublishInput): Promise<PremiumSocialPublishResult> {
  return withBlueskySession(input.accountId, (session, guard) => publishRecord(input, {
    session, getMedia: fetchPublicMediaResponse,
    beforeWrite: async () => {
      await assertBlueskyAllowed(input.accountId);
      await guard.assertOwned();
    },
  }));
}

export async function getBlueskyStats(accountId: string, externalId: string): Promise<PremiumSocialStats> {
  const did = await connectedDid(accountId);
  assertOwnedPost(did, externalId);
  const url = new URL("/xrpc/app.bsky.feed.getPosts", BSKY_APPVIEW);
  url.searchParams.set("uris", externalId);
  const response = await blueskyFetch(url);
  if (!response.ok) throw new Error("bluesky_stats_unavailable");
  const { posts } = await response.json();
  return readStats(posts?.[0] ?? {}, externalId);
}

export async function deleteBlueskyPost(accountId: string, externalId: string): Promise<void> {
  await withBlueskySession(accountId, async (session, guard) => {
    await assertBlueskyAllowed(accountId);
    await guard.assertOwned();
    await deleteRecord(session, externalId);
  });
}
