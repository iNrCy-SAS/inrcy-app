import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { userFacingErrorsFixture as copy } from "../helpers/user-facing-errors-fixture.mts";
import { isFacebookPageQuotaError, isMetaAuthorizationError, facebookPageQuotaDelay, normalizeMetaPublicationRestrictionResult } from "../../lib/metaGraphErrorClassification.ts";
import { isBoosterPublishFailureRetryable } from "../../lib/boosterPublicationPolicy.ts";

const limited = { error: { code: 80001, type: "OAuthException", message: "(#80001) private-provider-message" } };
const rejection = (delay = "1200") => Response.json(limited, { status: 400, headers: { "Retry-After": delay } });
const clock = () => {
  const values = new Map<string, number>();
  let unavailable = false;
  const load = runtimeModules({
    "@/lib/env": { requireEnv: () => "fake" },
    "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => false },
    "@upstash/redis": { Redis: class {
      async ttl(key: string) { if (unavailable) throw new Error("offline"); return values.get(key) ?? -2; }
      async set(key: string, value: string, options: { ex: number; nx: boolean }) {
        if (unavailable) throw new Error("offline");
        assert.equal(value, "1");
        assert.equal(options.nx, true);
        if (!values.has(key)) values.set(key, options.ex);
      }
    } },
    "@/lib/observability/logger": { log: { warn() {} } },
    "@/lib/metaGraphApi": { buildMetaGraphUrl: (path: string) => "https://graph.test/" + path },
  });
  return { values, offline: () => { unavailable = true; },
    quota: load<typeof import("../../lib/facebookPageQuota.ts")>("lib/facebookPageQuota.ts"),
    facebook: load<typeof import("../../lib/facebookPublish.ts")>("lib/facebookPublish.ts") };
};

test("Facebook quota is a scoped, expiring advisory and never a login failure or an automatic retry", async () => {
  const { quota, values, offline } = clock();
  const first = quota.facebookPageQuota("workspace-one", "page-one");
  assert.equal(await first.remaining(), 0);
  assert.equal(isFacebookPageQuotaError(limited.error), true);
  assert.equal(isFacebookPageQuotaError({ code: 190 }), false);
  assert.equal(isMetaAuthorizationError({ code: 80001, type: "OAuthException", message: "invalid token" }), false);
  assert.equal(facebookPageQuotaDelay(rejection("5")), 900);
  assert.equal(facebookPageQuotaDelay(rejection("bad")), 900);
  assert.equal(facebookPageQuotaDelay(rejection("9999999")), 86_400);
  const failure = quota.facebookQuotaRejection(rejection(), limited);
  assert.equal(failure?.code, "facebook_page_rate_limited");
  assert.equal(failure?.retryAfterSeconds, 1200);
  assert.equal(failure?.safeTextFallback, false);
  assert.equal(isBoosterPublishFailureRetryable({ ok: false, code: failure?.code }), false);
  assert.equal(quota.facebookQuotaRejection(Response.json(limited, { status: 503 }), limited), null);
  assert.equal(quota.facebookQuotaRejection(rejection(), { ...limited, id: "possibly-published" }), null);
  const legacy = normalizeMetaPublicationRestrictionResult({ ok: false, raw_error: limited.error.message }, "facebook");
  assert.equal(legacy.code, failure?.code);
  assert.equal(legacy.retryable, false);
  assert.equal(normalizeMetaPublicationRestrictionResult({ ok: true, raw_error: limited.error.message }, "facebook").ok, true);
  assert.equal(normalizeMetaPublicationRestrictionResult({ ok: false, raw_error: limited.error.message }, "instagram").code, undefined);
  assert.equal(normalizeMetaPublicationRestrictionResult({ ok: false, diagnostics: { channel: "instagram", ...limited } }, "facebook").code, undefined);
  assert.equal(normalizeMetaPublicationRestrictionResult({
    ok: false, code: "provider_status_unknown", raw_error: limited.error.message,
  }, "facebook").code, "provider_status_unknown");
  await first.remember(failure?.retryAfterSeconds);
  assert.equal(await first.remaining(), 1200);
  assert.equal(await quota.facebookPageQuota("workspace-two", "page-one").remaining(), 0);
  assert.equal(await quota.facebookPageQuota("workspace-one", "page-two").remaining(), 0);
  assert.doesNotMatch([...values.keys()].join(""), /workspace-one|page-one/);
  values.clear();
  assert.equal(await first.remaining(), 0);
  offline();
  await first.remember();
  assert.equal(await first.remaining(), 0);
});

test("a quota during upload stops the carousel, text fallback, and vertical video stages", async (t) => {
  const { facebook } = clock();
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => { urls.push(url); return rejection(); });
  const params = { pageId: "page", pageAccessToken: "private-page-token", message: "demo", description: "demo", videoUrl: "https://example.test/video" };
  const photos = await facebook.facebookPublishToPage({ ...params, imageUrls: Array(6).fill("data:image/png;base64,QQ==") });
  assert.equal(urls.length, 2);
  assert.ok(urls.every(url => url.endsWith("/photos")));
  const feed = await facebook.facebookPublishToPage(params);
  const video = await facebook.facebookPublishVideoToPage(params);
  const reel = await facebook.facebookPublishVerticalVideoToPage({ ...params, placement: "reel" });
  assert.equal(urls.length, 5);
  for (const result of [photos, feed, video, reel]) {
    assert.equal(result.ok, false);
    assert.equal(result.code, "facebook_page_rate_limited");
    assert.equal(result.retryAfterSeconds, 1200);
    assert.doesNotMatch(JSON.stringify(result), /private-|80001/);
  }
});

test("iNrSend stops a rejected Facebook update before creating a replacement and returns a localized 429", async () => {
  const { quota } = clock();
  const source = readFileSync(new URL("../../lib/inrsend/publicationChannelActions.ts", import.meta.url), "utf8");
  const code = source.slice(source.indexOf("async function updateFacebookPost("), source.indexOf("function areImageListsEqual("));
  const compiled = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const run = (response: Response) => new Function("fetch", "buildMetaGraphUrl", "facebookQuotaRejection", "FacebookPageQuotaError", compiled + "\nreturn updateFacebookPost('post','token','demo');")(
    async () => response, () => "https://graph.test/post", quota.facebookQuotaRejection, quota.FacebookPageQuotaError,
  );
  await assert.rejects(run(rejection()), (error: unknown) => error instanceof quota.FacebookPageQuotaError && error.retryAfterSeconds === 1200);
  await assert.rejects(run(Response.json({}, { status: 503 })));
  assert.equal(await run(Response.json({ success: true })), true);
  const response = quota.facebookQuotaResponse(1200);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "1200");
  assert.match(await copy.getLocalizedApiError(response, "fr"), /Facebook.*15 minutes/);
  assert.match(await copy.getLocalizedApiError(response, "en"), /Facebook.*15 minutes/);
  assert.doesNotMatch(await response.text(), /private-|80001/);
});

test("after a confirmed refusal only fresh windows can compete for one successor, ambiguous receipts stay sealed", async () => {
  const { guardPublishedPublicationEdit } = runtimeModules()<typeof import("../../lib/inrsend/publicationEditGuard.ts")>("lib/inrsend/publicationEditGuard.ts");
  const { quota } = clock();
  const version = "a".repeat(64);
  const locks = new Map<string, { id: string; result: Record<string, unknown> | null }>();
  const acquisitions: string[] = [];
  let effects = 0, authorized = true;
  const run = (operationKey: string, title = "edit") => guardPublishedPublicationEdit({
    body: { expectedState: version, title, operationKey }, currentScope: async () => authorized,
    readVersion: async () => version, facebookPageQuota: true,
    acquire: async key => {
      acquisitions.push(key);
      const current = locks.get(key);
      if (current) return { state: current.result ? "completed" : "running", lock: current };
      const lock = { id: key, result: null };
      locks.set(key, lock);
      return { state: "acquired", lock };
    },
    seal: async (id, result) => { locks.set(id, { id, result }); },
    mutate: async () => {
      if (++effects === 1) return quota.facebookQuotaResponse(1200);
      throw new Error("transport lost after possible acceptance");
    },
  });
  assert.equal((await run("old-window")).status, 429);
  const blocked = await run("another-window");
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("Retry-After")) > 0);
  assert.equal(effects, 1);
  const receipt = locks.get(version)?.result;
  assert.ok(receipt && Number(receipt.retryAt) > Date.now());
  receipt.retryAt = Date.now() - 1;
  assert.equal((await run("old-window")).status, 428);
  authorized = false;
  assert.equal((await run("another-window")).status, 409);
  authorized = true;
  const responses = await Promise.all([run("fresh-window-a"), run("fresh-window-b", "different")]);
  assert.deepEqual(responses.map(r => r.status), [409, 409]);
  assert.equal(effects, 2);
  assert.equal(new Set(acquisitions).size, 2, "one successor for both new requests");
  assert.equal((await run("fresh-window-c")).status, 409);
  assert.equal(effects, 2, "no retry after uncertain provider delivery");
});

function instagram(mode: "invalid" | "mixed" | "outage" | "direct") {
  const calls: string[] = [], events: string[] = [];
  const query = {
    select() { return this; }, order() { return this; },
    eq(key: string, value: string) { if (key === "user_id") assert.equal(value, "current-workspace"); return this; },
    async limit() { return { data: [{ status: "connected", access_token_enc: mode === "mixed" ? "working" : "expired",
      meta: { standard_user_access_token_enc: "expired", auth_mode: mode === "direct" ? "instagram_login" : "facebook_login" } }], error: null }; },
  };
  const log = (event: string) => events.push(event);
  const load = runtimeModules({
    "next/server": { NextResponse: Response },
    "@/lib/supabaseServer": { createSupabaseServer: async () => ({ from: () => query, auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) } }) },
    "@/lib/multicompte/server": { resolveActiveInrcyAccountId: async () => "current-workspace" },
    "@/lib/oauthCrypto": { tryDecryptToken: (token: string) => token },
    "@/lib/metaChannelRolloutServer": { isMetaChannelPilotEnabledForActorAndAccount: async () => true },
    "@/lib/observability/logger": { log: { warn: log, info: log, error: log } },
    "@/lib/observability/fetch": { fetchWithRetry: async (url: string) => {
      const parsed = new URL(url);
      const token = parsed.searchParams.get("access_token");
      calls.push(token + parsed.pathname);
      if (token === "working") return Response.json({ data: parsed.pathname.endsWith("/me/accounts")
        ? [{ id: "page", access_token: "private-page-token", instagram_business_account: { id: "profile", username: "test" } }] : [] });
      return Response.json({ error: { code: 190, error_subcode: 460, message: "private-provider-message" } }, { status: mode === "outage" ? 503 : 400 });
    } },
  });
  return { calls, events, route: load<typeof import("../../app/api/integrations/instagram/accounts/route.ts")>("app/api/integrations/instagram/accounts/route.ts") };
}

test("Instagram only asks for a new Facebook login when all candidate sessions were rejected", async () => {
  const expired = instagram("invalid");
  const response = await expired.route.GET();
  assert.equal(response.status, 409);
  assert.match(response.headers.get("Cache-Control") || "", /no-store/);
  assert.match(await copy.getLocalizedApiError(response, "en"), /reconnect Instagram through Facebook/);
  const body = await response.json();
  assert.equal(body.code, "instagram_facebook_session_invalid");
  assert.equal(body.can_reauthorize, true);
  assert.equal(body.can_retry, false);
  assert.doesNotMatch(JSON.stringify(body), /private-|190|460/);
  assert.equal(expired.calls.length, 1);
  assert.deepEqual(expired.events, ["instagram_account_discovery_reconnect_required"]);
  const mixed = instagram("mixed");
  const ok = await mixed.route.GET();
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).accounts[0].ig_id, "profile");
  assert.equal(mixed.calls.filter(call => call.startsWith("expired")).length, 1);
  const direct = instagram("direct");
  assert.equal((await direct.route.GET()).status, 409);
  assert.equal(direct.calls.length, 0);
  const outage = instagram("outage");
  assert.equal((await outage.route.GET()).status, 502);
  assert.ok(outage.events.includes("instagram_account_discovery_empty"));
});
