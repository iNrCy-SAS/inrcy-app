import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as policy from "../../lib/channelReconnectPolicy.ts";
import * as safe from "../../lib/tsSafe.ts";
import type * as Crypto from "../../lib/oauthCrypto.ts";
import type * as Insights from "../../lib/facebookInsights.ts";
import type * as Assets from "../../lib/metaBusinessAssets.ts";
import type * as Diagnostics from "../../lib/channelPublishDiagnostics.ts";

const source = readFileSync(new URL("../../lib/stats/buildOverview.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("overview.ts", source, ts.ScriptTarget.Latest, true);
const builder = ast.statements.find(ts.isFunctionDeclaration);
assert.ok(builder); assert.equal(builder.name?.text, "buildStatsOverview"); assert.ok(builder.body);
const refusal = builder.body.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "recordProviderRefusal");
const facebook = builder.body.statements.find(node => ts.isTryStatement(node) && node.tryBlock.getText(ast).includes("const fbRow = bestIntegrationAny("));
assert.ok(refusal); assert.ok(facebook);
// Execute the complete production Facebook try/catch and its real refusal
// function, without running unrelated analytics or replacing error handling.
const runtimeBody = ts.transpileModule(`return (async()=>{${refusal.getText(ast)}\n${facebook.getText(ast)}\nreturn sourcesStatus.facebook;})();`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function load<T>(file: string, modules: Record<string, unknown>, fetcher: typeof fetch, env: Record<string, string> = {}): T {
  const compiled = ts.transpileModule(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const exports = {};
  new Function("exports", "require", "fetch", "process", compiled)(exports,
    (id: string) => { if (id === "server-only") return {}; assert.ok(Object.hasOwn(modules, id), `Unexpected dependency ${id}`); return modules[id]; }, fetcher, { env });
  return exports as T;
}

function fixture(options: { legacy?: boolean; refusedCurrent?: boolean; providerUnavailable?: boolean; cryptoFailure?: "missing" | "invalid" } = {}) {
  const calls: string[] = [], decrypted: string[] = [], updates: Record<string, unknown>[] = [];
  const pageId = "1530000000000001", userId = "fixture-account";
  const currentUser = "fixture-new-business-user", oldUser = "fixture-revoked-standard-user", freshPage = "fixture-fresh-page";
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input)); assert.equal(url.origin, "https://graph.facebook.fixture");
    const token = url.searchParams.get("access_token") || ""; calls.push(token);
    if (options.providerUnavailable || token === currentUser && options.refusedCurrent || token === oldUser && !options.legacy) {
      return Response.json({ error: { code: options.providerUnavailable ? 2 : 190, error_subcode: 460,
        message: options.providerUnavailable ? "Temporary Meta failure" : "Error validating access token: The session has been invalidated for security reasons." } }, { status: options.providerUnavailable ? 503 : 401 });
    }
    assert.ok([currentUser, oldUser, freshPage].includes(token));
    if (url.pathname.endsWith("/insights")) return Response.json({ data: [{ name: url.searchParams.get("metric"), values: [{ end_time: "2026-12-09", value: 7 }] }] });
    if (url.pathname.endsWith("/published_posts")) return Response.json({ data: [] });
    if (url.pathname.endsWith("/me/accounts")) return Response.json({ data: [{ id: pageId, access_token: freshPage }] });
    return Response.json({ id: pageId, access_token: freshPage });
  };
  const encryption = load<typeof Crypto>("lib/oauthCrypto.ts", { crypto }, fetcher, { INRCY_CREDENTIALS_SECRET: Buffer.alloc(32, 7).toString("base64") });
  const currentCipher = encryption.encryptToken(currentUser), oldCipher = encryption.encryptToken(oldUser);
  const oauth = options.cryptoFailure ? load<typeof Crypto>("lib/oauthCrypto.ts", { crypto }, fetcher,
    options.cryptoFailure === "missing" ? {} : { INRCY_CREDENTIALS_SECRET: Buffer.alloc(12).toString("base64") }) : encryption;
  const metadata: Record<string, unknown> = { standard_user_access_token_enc: oldCipher, business_user_access_token_enc: currentCipher,
    ...(!options.legacy ? { user_access_token_enc: currentCipher } : {}), connection_version_updated_at: "2026-12-09T10:00:00Z" };
  let stored = { id: "facebook-integration", meta: metadata, updated_at: "2026-12-09T10:00:00Z" };
  const fbRow = { status: "connected", resource_id: pageId, access_token_enc: encryption.encryptToken(freshPage), meta: metadata };
  function query() {
    let writing = false; const filters: Array<[string, unknown]> = []; let payload: Record<string, unknown> = {};
    return {
      select() { return this; }, order() { return this; }, limit() { return this; },
      eq(key: string, value: unknown) { filters.push([key, value]); return this; }, is(key: string, value: unknown) { filters.push([key, value]); return this; },
      update(value: Record<string, unknown>) { writing = true; payload = value; return this; },
      async maybeSingle() {
        assert.ok(filters.some(([key, value]) => key === "user_id" && value === userId));
        if (!writing) return { data: structuredClone(stored), error: null };
        assert.ok(filters.some(([key, value]) => key === "meta" && value === JSON.stringify(stored.meta)));
        updates.push(payload); stored = { ...stored, ...payload }; return { data: { id: stored.id }, error: null };
      },
    };
  }
  const diagnostics = load<typeof Diagnostics>("lib/channelPublishDiagnostics.ts", {
    "@/lib/observability/logger": { log: { warn() {} } }, "@/lib/supabaseAdmin": { supabaseAdmin: { from: () => query() } },
    "@/lib/userFacingErrors": {}, "@/lib/publicationErrorFrench": {}, "@/lib/channelReconnectPolicy": policy, "@/lib/googleBusinessPostTransport": {},
  }, fetcher);
  const insights = load<typeof Insights>("lib/facebookInsights.ts", { "@/lib/metaGraphApi": { META_GRAPH_API_BASE_URL: "https://graph.facebook.fixture/v25.0" } }, fetcher);
  const assets = load<typeof Assets>("lib/metaBusinessAssets.ts", { "@/lib/observability/fetch": {}, "@/lib/tsSafe": safe, "@/lib/metaGraphApi": {} }, fetcher);
  const sourcesStatus = { facebook: { connected: true, metrics: null } };
  const deps = { userId, attemptStartedAt: "2026-12-10T12:00:00Z", sourcesStatus, providerReconnectRequired: new Set(),
    bestIntegrationAny: () => fbRow, hasFacebookStoredToken: () => true, hasActiveStoredIntegration: () => true,
    channelStates: { facebook: { connected: true } }, isStatsActiveConnection: () => true, includeAll: false, includeSet: new Set(["facebook"]),
    dateWindow: { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2026-12-10T00:00:00Z") },
    asRecord: safe.asRecord, extractFacebookUserTokens: assets.extractFacebookUserTokens,
    tryDecryptToken: (value: string) => { decrypted.push(value); return oauth.tryDecryptToken(value); }, isOAuthConfigurationError: oauth.isOAuthConfigurationError,
    fbFetchDailyInsights: insights.fbFetchDailyInsights, markPublishChannelReconnectRequired: diagnostics.markPublishChannelReconnectRequired,
    console: { error() {} },
  };
  return { calls, decrypted, updates, currentCipher, oldCipher, currentUser, oldUser, freshPage, get metadata() { return stored.meta; },
    run: () => new Function(...Object.keys(deps), runtimeBody)(...Object.values(deps)) as Promise<{ connected: boolean; metrics: Insights.FacebookDailyMetrics & { needs_reconnect?: boolean } }> };
}

test("Business reconnection uses the current user token and never lets a revoked standard token re-poison the renewed Page", async () => {
  const h = fixture(), result = await h.run();
  assert.equal(result.connected, true); assert.equal(result.metrics.totals.page_media_view, 7);
  assert.deepEqual(h.decrypted, [h.currentCipher]); assert.ok(h.calls.includes(h.currentUser) && h.calls.includes(h.freshPage));
  assert.equal(h.calls.includes(h.oldUser), false); assert.deepEqual(h.updates, []); assert.equal(h.metadata.needs_reconnect, undefined);
});

test("a refusal of the current credential never silently falls back to an old authorization", async () => {
  const h = fixture({ refusedCurrent: true }), result = await h.run();
  assert.equal(result.metrics.needs_reconnect, true); assert.equal(h.metadata.needs_reconnect, true);
  assert.equal(h.updates.length, 1); assert.deepEqual(h.decrypted, [h.currentCipher]); assert.equal(h.calls.includes(h.oldUser), false);
});

test("historical Facebook rows without a current-token field retain their existing legacy priority", async () => {
  const h = fixture({ legacy: true }), result = await h.run();
  assert.equal(result.connected, true); assert.equal(result.metrics.totals.page_media_view, 7);
  assert.deepEqual(h.decrypted, [h.oldCipher]); assert.ok(h.calls.includes(h.oldUser)); assert.deepEqual(h.updates, []);
});

test("missing or malformed local encryption configuration propagates without any provider request or reconnect marker", async () => {
  for (const cryptoFailure of ["missing", "invalid"] as const) {
    const h = fixture({ cryptoFailure }); await assert.rejects(h.run(), error => safe.asRecord(error).code === "OAUTH_CONFIGURATION_INVALID");
    assert.deepEqual(h.calls, []); assert.deepEqual(h.updates, []); assert.equal(h.metadata.needs_reconnect, undefined);
    assert.deepEqual(h.decrypted, [h.currentCipher]);
  }
});

test("a temporary Meta outage leaves the current connection intact and does not retry an old token", async () => {
  const h = fixture({ providerUnavailable: true }); await h.run();
  assert.deepEqual(h.updates, []); assert.equal(h.calls.includes(h.oldUser), false); assert.deepEqual(h.decrypted, [h.currentCipher]);
});
