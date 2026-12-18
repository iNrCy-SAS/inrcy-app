import * as socialScope from "../../lib/inrAssistantPremiumSocial.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as setup from "../../app/dashboard/dashboard.channel-setup.ts";
import * as access from "../../lib/bubbleAccess.ts";
import * as edition from "../../lib/dashboardEdition.ts";
import * as completion from "../../lib/dashboardCompletion.ts";
import * as directory from "../../lib/inrDirectorySettings.ts";
import * as safe from "../../lib/tsSafe.ts";
import * as catalog from "../../lib/activityCatalog.ts";
import * as sectors from "../../lib/activitySectors.ts";
import * as identity from "../../lib/professionalBusinessIdentity.ts";

type Row = Record<string, unknown>;
type ChannelResult = Row & { disconnected: string[]; unknown: string[]; channels: Array<Row & { missingPrerequisites: string[] }> };
type ChannelRuntime = { createInrAssistantChannelTools(options: unknown): { readChannelStatus: { execute(input: unknown): Promise<ChannelResult> } } };
function harness(options: { xChannelAccess?: boolean; premiumSocialAccess?: boolean; pilot?: boolean; edition?: edition.DashboardEdition; failed?: string; foreign?: boolean; otherActor?: boolean; accountConnectedPinterest?: boolean } = {}) {
  const calls: { table: string; account: string }[] = [];
  const rows: Record<string, unknown> = {
    profiles: { first_name: "Camille", last_name: "Pro", phone: "private-phone", contact_email: "private@example.test", company_legal_name: "Atelier", hq_zip: "75001", hq_city: "Paris" },
    business_profiles: { sector: "Graphiste" },
    pro_tools_configs: { settings: { site_web: { url: "https://atelier.example" }, inrSearch: { enabled: true, slug: "atelier" }, inrDirectory: { enabled: false }, pinterest: options.accountConnectedPinterest ? {} : { defaultBoardId: "private-board" } } },
    app_bubble_access: [],
    integrations: [...["gmb", "facebook", "instagram", "threads", "linkedin", "tiktok", "youtube_shorts", "pinterest"].map(key => ({ provider: key === "gmb" ? "google" : key === "youtube_shorts" ? "youtube" : key, source: key, product: key, status: "connected", resource_id: "private-resource", access_token_enc: "PRIVATE_TOKEN", refresh_token_enc: "PRIVATE_REFRESH", meta: key === "gmb" ? { account: "private-account" } : {} })), { category: "mail", provider: "gmail", status: "connected", settings: {}, account_email: "private-mail@example.test" }],
  };
  const db = { from(table: string) {
    let account = "";
    const finish = () => { calls.push({ table, account }); assert.equal(account, "active"); return { data: rows[table], error: options.failed === table ? { message: "PRIVATE outage" } : null }; };
    const query = { select() { return query; }, eq(_key: string, value: string) { account = value; return query; }, order() { return query; }, limit() { return query; }, maybeSingle: async () => finish(), then(resolve: (value: unknown) => unknown) { return Promise.resolve(finish()).then(resolve); } };
    return query;
  } };
  const deps: Record<string, unknown> = {
    "@/lib/bluesky": { getBlueskyConnection: async (accountId: string) => {
      assert.equal(accountId, "active");
      return { connected: true, configured: true, label: "private-handle", url: "https://bsky.app/profile/private-handle.bsky.social" };
    } },
    "@/lib/premiumSocialAccess": { hasPremiumSocialAccess: async (accountId: string, channels: readonly unknown[], actorUserId?: string) => {
      assert.equal(accountId, "active");
      assert.deepEqual([...channels], []);
      assert.equal(actorUserId, "active");
      return options.premiumSocialAccess === true;
    } },
    "./inrAssistantPremiumSocial.ts": socialScope, "server-only": {}, ai: { tool: (value: unknown) => value, jsonSchema: (value: unknown) => value },
    "@/lib/inrDirectorySettings": directory, "@/lib/tsSafe": safe,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/xChannelAccess": { hasXChannelAccess: async () => options.xChannelAccess !== false },
    "@/lib/inrSearchEligibility": { getNativeChannelPublicationEligibility: async (accountId: string) => {
      assert.equal(accountId, "active");
      if (options.failed === "app_bubble_access") throw new Error("PRIVATE outage");
      const enabled = access.buildBubbleAccessMap(rows.app_bubble_access as access.AppBubbleAccessRow[]);
      return Object.fromEntries(nativeActivation.NATIVE_CHANNEL_KEYS.map(key => [key, { allowed: enabled[key] && (key !== "inr_directory" || enabled.inrbadge) }]));
    } },
    "@/lib/tiktokSettings": { normalizeTiktokSettings: () => ({}) },
    "@/lib/tiktokOAuth": { buildTiktokProfileUrl: () => null },
    "@/lib/youtubeShortsOAuth": { applyYoutubeShortsIntegrationState: (_settings: unknown, row: Row) => ({ connected: Boolean(row.access_token_enc && row.resource_id) }) },
    "@/lib/publicationChannelAvailability": { hasUsableRefreshCredential: (present: boolean) => present },
    "@/lib/pinterestOAuth": { getPinterestApiEnvironment: () => "production" },
    "@/lib/observability/logger": { log: { error() {}, warn() {} } },
    "@/lib/googleStatsConnectionPolicy": { isGoogleStatsSiteBindingConnected: () => false },
    "@/lib/instagramAuthMode": { resolveInstagramAuthMode: () => "facebook_login" },
    "@/lib/metaChannelRolloutServer": { isMetaChannelPilotEnabledForAccount: async () => options.pilot !== false },
    "./metaChannelRolloutServer": { isMetaChannelPilotEnabledForActorAndAccount: async () => options.pilot !== false },
    "./bubbleAccess.ts": access, "./dashboardEdition.ts": edition, "./dashboardCompletion.ts": completion,
    "../app/dashboard/dashboard.channel-setup.ts": setup,
    "./requireUser": { requireUser: async () => ({ activeUserId: options.foreign ? "other" : "active", authUserId: options.otherActor ? "changed" : "active", errorResponse: null }) },
    "./activityCatalog": catalog, "./activitySectors": sectors,
    "./professionalBusinessIdentity.ts": identity, "./inrDirectorySettings.ts": directory,
  };
  function load<T = Row>(file: string): T {
    const compiled = ts.transpileModule(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const moduleRecord = { exports: {} as Row };
    vm.runInNewContext(`(function(require,module,exports){${compiled}\n})`, { URL, setTimeout, clearTimeout, process: { env: { NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED: process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED } } })(
      (name: string) => { assert.ok(name in deps, `Unexpected import ${name}`); return deps[name]; }, moduleRecord, moduleRecord.exports,
    );
    return moduleRecord.exports as T;
  }
  deps["./socialChannelRelease.ts"] = load("lib/socialChannelRelease.ts");
  deps["./inrDirectoryCatalog.ts"] = load("lib/inrDirectoryCatalog.ts");
  const nativeActivation = load<typeof import("../../lib/nativeChannelActivation.ts")>("lib/nativeChannelActivation.ts");
  deps["@/lib/nativeChannelActivation"] = nativeActivation;
  deps["./channelPublicUrl.ts"] = load("lib/channelPublicUrl.ts");
  deps["@/lib/connectionVersions"] = load("lib/connectionVersions.ts");
  deps["@/lib/googleBusinessVerificationStore"] = load("lib/googleBusinessVerificationStore.ts");
  deps["./channelConnectionState"] = load("lib/channelConnectionState.ts");
  const runtime = load<ChannelRuntime>("lib/inrAssistantChannelTools.ts");
  const tool = runtime.createInrAssistantChannelTools({ supabase: db, accountId: "active", actorUserId: "active", edition: options.edition ?? "premium" }).readChannelStatus;
  return { read: () => tool.execute({}), tool, rows, calls };
}

test("Every plan sees Bluesky while other additional channels retain their Premium and release gates", async () => {
  const old = process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
  try {
    for (const enabled of [false, true]) {
      process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = String(enabled);
      for (const edition of ["basic", "standard", "premium"] as const) {
        for (const premiumSocialAccess of [false, true]) {
          const result = await harness({ edition, premiumSocialAccess }).read();
          const entitled = edition === "premium" && premiumSocialAccess;
          assert.equal(result.catalogTotal, entitled && enabled ? 16 : 15);
          assert.equal(result.visibleTotal, result.catalogTotal);
          assert.ok(result.channels.some(channel => channel.key === "bluesky"));
          assert.equal(result.channels.some(channel => channel.key === "dailymotion"), entitled && enabled);
          assert.equal(result.channels.some(channel => channel.key === "snapchat"), false);
          if (!entitled) assert.doesNotMatch(JSON.stringify(result), /snapchat|dailymotion/i);
        }
      }
      const legacy = await harness({ edition: "premium", premiumSocialAccess: true, pilot: false }).read();
      assert.equal(legacy.catalogTotal, enabled ? 16 : 15);
      assert.equal(legacy.visibleTotal, enabled ? 15 : 14);
    }
  } finally {
    if (old === undefined) delete process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = old;
  }
});

test("A connected Bluesky account is counted in Basic and Standard without disclosing its handle", async () => {
  for (const edition of ["basic", "standard"] as const) {
    const h = harness({ edition, premiumSocialAccess: false, xChannelAccess: false });
    (h.rows.integrations as Row[]).push({ provider: "bluesky", source: "bluesky", product: "bluesky", status: "connected", resource_id: "private-resource", meta: {} });
    const result = await h.read();
    assert.equal(result.channels.find(channel => channel.key === "bluesky")?.status, "connected");
    assert.equal(result.disconnected.includes("bluesky"), false);
    assert.doesNotMatch(JSON.stringify(result), /private-handle|private-resource/);
  }
});

test("a new standard registration cannot be prompted to connect X or Snapchat", async () => {
  const result = await harness({ edition: "standard", xChannelAccess: false }).read();
  assert.equal(result.catalogTotal, 14);
  assert.ok(result.channels.some(c => c.key === "bluesky"));
  assert.equal(result.channels.some(c => c.key === "x" || c.key === "snapchat"), false);
});

test("Premium channel access closes when the authenticated actor changes inside the same account", async () => {
  const result = await harness({ otherActor: true, edition: "premium", premiumSocialAccess: true }).read();
  assert.equal(result.status, "unavailable");
  assert.equal(result.channels, undefined);
});

test("12/15 is derived from real canonical state and names the actual three missing channels", async () => {
  const h = harness(); const result = await h.read();
  assert.equal(result.ok, true); assert.equal(result.visibleTotal, 15); assert.equal(result.connectedCount, 12);
  assert.deepEqual([...result.disconnected].sort(), ["bluesky", "inr_directory", "x"]);
  assert.equal(result.liveVerified, false); assert.equal(result.catalogTotal, setup.getDashboardChannelSetup(true).length);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|private@example|private-mail|private-resource|private-board/);
  assert.ok(h.calls.every(call => call.account === "active"));
});

test("pilot and commercial rights match the cockpit instead of inventing absent or paid channels", async () => {
  const h = harness({ pilot: false, edition: "standard" }); const result = await h.read();
  assert.equal(result.visibleTotal, 14); assert.equal(result.connectedCount, 10);
  assert.equal(result.channels.some((channel: Row) => channel.key === "threads"), false);
  assert.equal(result.channels.find((channel: Row) => channel.key === "mails")!.cause, "premium_required");
});

test("account access and reconnection stay distinct from optional ADN completeness", async () => {
  const h = harness();
  h.rows.app_bubble_access = [{ bubble_key: "facebook", enabled: false }];
  (h.rows.profiles as Row).phone = "";
  (h.rows.profiles as Row).contact_email = "";
  const settings = (h.rows.pro_tools_configs as { settings: Row }).settings;
  settings.inrBadge = { enabled: true, activationVersion: 1 };
  settings.site_web = { url: "" };
  (h.rows.integrations as Row[]).find(row => row.source === "linkedin")!.meta = { needs_reconnect: true };
  const result = await h.read();
  assert.equal(result.channels.find((channel: Row) => channel.key === "facebook")!.cause, "account_access_disabled");
  assert.equal(result.channels.find((channel: Row) => channel.key === "linkedin")!.status, "needs_update");
  const badge = result.channels.find((channel: Row) => channel.key === "inrbadge")!;
  assert.equal(badge.status, "connected");
  assert.equal(badge.cause, "public_profile_published");
  assert.deepEqual([...badge.missingPrerequisites], []);
  assert.deepEqual(JSON.parse(JSON.stringify(badge.nextAction)), { label: "Ouvrir iNr’Badge", href: "/dashboard?panel=inrbadge" });
});

test("canonical Pinterest account without a selected board does not falsely count connected", async () => {
  const result = await harness({ accountConnectedPinterest: true }).read();
  assert.equal(result.connectedCount, 11);
  assert.equal(result.channels.find((channel: Row) => channel.key === "pinterest")!.cause, "resource_selection_required");
});

test("native Badge remains active regardless of missing profile fields", async () => {
  const h = harness();
  const profile = h.rows.profiles as Row;
  profile.phone = ""; profile.first_name = ""; profile.hq_city = ""; profile.hq_zip = "";
  const settings = (h.rows.pro_tools_configs as { settings: Row }).settings;
  settings.inrBadge = { enabled: true, activationVersion: 1 };
  const result = await h.read();
  const badge = result.channels.find((channel: Row) => channel.key === "inrbadge")!;
  assert.equal(badge.status, "connected");
  assert.equal(badge.cause, "public_profile_published");
  assert.deepEqual([...badge.missingPrerequisites], []);
});

test("an unavailable source yields unknowns and no exact count instead of false disconnections", async () => {
  for (const failed of ["integrations", "app_bubble_access", "profiles"]) {
    const result = await harness({ failed }).read();
    assert.equal(result.ok, false); assert.equal(result.connectedCount, null); assert.ok(result.unknown.length > 0);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  }
});

test("forged account input and active-account changes stop before any account query", async () => {
  const h = harness(); await assert.rejects(h.tool.execute({ accountId: "other" }), /invalide/); assert.equal(h.calls.length, 0);
  const switched = harness({ foreign: true }); assert.equal((await switched.read()).ok, false); assert.equal(switched.calls.length, 0);
});

