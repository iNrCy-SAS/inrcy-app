import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";

type Capabilities = typeof import("../../lib/inrAgentLibraryVideoCapabilities.ts");
type TokenRefresh = typeof import("../../lib/integrationTokenRefreshPersistence.ts")["persistIntegrationTokenRefresh"];

function fixture(overrides: { limit?: unknown; tiktokFails?: boolean; youtubeFails?: boolean; expired?: boolean; stale?: boolean } = {}) {
  const calls: string[] = [];
  const supabaseAdmin = {};
  const read = (provider: string) => async (db: unknown, userId: string) => {
    assert.equal(db, supabaseAdmin);
    assert.equal(userId, "account");
    calls.push(provider);
    return { access_token_enc: "old", refresh_token_enc: "refresh", status: "connected",
      expires_at: overrides.expired ? "2000-01-01T00:00:00Z" : null, meta: { long_uploads_status: "allowed" } };
  };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin },
    "@/lib/oauthCrypto": { tryDecryptToken: (s: string) => s, encryptToken: (s: string) => "encrypted-" + s },
    "@/lib/tiktokRouteStorage": { readTiktokIntegration: read("tiktok"), isTiktokIntegrationActive: () => true },
    "@/lib/tiktokTokenRefresh": { getOrganicTiktokAccessToken: async () => "tiktok-token" },
    "@/lib/tiktokOAuth": { fetchTiktokCreatorInfo: async (token: string) => {
      assert.equal(token, "tiktok-token");
      if (overrides.tiktokFails) throw new Error("offline");
      return { max_video_post_duration_sec: "limit" in overrides ? overrides.limit : "90" };
    } },
    "@/lib/youtubeShortsOAuth": {
      readYoutubeShortsIntegration: read("youtube"), isYoutubeShortsIntegrationActive: () => true,
      refreshYoutubeShortsAccessToken: async (token: string) => {
        assert.equal(token, "refresh");
        calls.push("refresh");
        return { access_token: "new", expires_in: 3600 };
      },
      fetchYoutubeMineChannel: async (token: string) => {
        calls.push("channel-" + token);
        if (overrides.youtubeFails) throw new Error("offline");
        return { longUploadsStatus: "Allowed" };
      },
    },
    "@/lib/integrationTokenRefreshPersistence": {
      persistIntegrationTokenRefresh: async ({ userId, provider, source, product, patch, snapshot }: Parameters<TokenRefresh>[0]) => {
        assert.deepEqual([userId, provider, source, product], ["account", "youtube", "youtube_shorts", "youtube_shorts"]);
        assert.equal(patch.access_token_enc, "encrypted-new");
        assert.equal(snapshot.access_token_enc, "old");
        assert.ok(!("meta" in patch));
        calls.push("persist");
        if (overrides.stale) throw new Error("connection_changed");
      },
    },
  });
  const { loadInrAgentLibraryVideoCapabilities } = load<Capabilities>("lib/inrAgentLibraryVideoCapabilities.ts");
  return { calls, check: (channels: string[], duration: number) => loadInrAgentLibraryVideoCapabilities("account", channels, duration) };
}

test("video imports only check requested accounts, and YouTube only above 15 minutes", async () => {
  const { calls, check } = fixture();
  assert.deepEqual(await check(["facebook"], 901), {});
  assert.deepEqual(await check(["youtube_shorts"], 900), {});
  assert.deepEqual(calls, []);
  assert.deepEqual(await check(["tiktok", "tiktok", "youtube_shorts"], 60), { tiktokAccountLimitVerified: true, tiktokMaxDurationSeconds: 90 });
  assert.deepEqual(calls, ["tiktok"]);
  assert.deepEqual(await check(["youtube"], 900.1), { youtubeLongUploadsStatus: "allowed" });
  assert.deepEqual(calls, ["tiktok", "youtube", "channel-old"]);
});

test("video checks isolate provider failures and do not infer missing TikTok permissions", async () => {
  const channels = ["tiktok", "youtube_shorts"];
  const denied = { tiktokMaxDurationSeconds: null, tiktokAccountLimitVerified: false };
  assert.deepEqual(await fixture({ tiktokFails: true }).check(channels, 910), { ...denied, youtubeLongUploadsStatus: "allowed" });
  assert.deepEqual(await fixture({ youtubeFails: true }).check(channels, 910), {
    tiktokMaxDurationSeconds: 90, tiktokAccountLimitVerified: true, youtubeLongUploadsStatus: "unknown",
  });
  for (const limit of [undefined, null, false, true, 0, -1, "bad", Infinity]) {
    assert.deepEqual(await fixture({ limit }).check(["tiktok"], 30), denied);
  }
});

test("long imports keep a refreshed YouTube credential only on the same connection", async () => {
  const { calls, check } = fixture({ expired: true });
  assert.deepEqual(await check(["youtube_shorts"], 901), { youtubeLongUploadsStatus: "allowed" });
  assert.deepEqual(calls, ["youtube", "refresh", "persist", "channel-new"]);
  const stale = fixture({ expired: true, stale: true });
  assert.deepEqual(await stale.check(["youtube"], 901), { youtubeLongUploadsStatus: "unknown" });
  assert.deepEqual(stale.calls, ["youtube", "refresh", "persist"]);
});
