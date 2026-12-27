import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as safe from "../../lib/tsSafe.ts";
import * as creator from "../../lib/tiktokCreatorInfo.ts";
import { isBoosterPublishFailureRetryable } from "../../lib/boosterPublicationPolicy.ts";

type Row = Record<string, unknown>;
function evaluate<T>(file: string, modules: Row, bindings: Row = {}): T {
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {};
  const overrides = { fetch: () => assert.fail("Unexpected provider request"), ...bindings };
  new Function("exports", "require", "process", ...Object.keys(overrides), code)(exports, (name: string) => {
    assert.ok(Object.hasOwn(modules, name), "Unexpected dependency " + name);
    return modules[name];
  }, { env: { NODE_ENV: "production", MICROSOFT_CLIENT_ID: "fixture", MICROSOFT_CLIENT_SECRET: "fixture" } },
  ...Object.values(overrides));
  return exports as T;
}

const lock = evaluate<typeof import("../../lib/integrationTokenRefreshLock.ts")>("lib/integrationTokenRefreshLock.ts", {
  "node:crypto": crypto, "server-only": {}, "@upstash/redis": {},
  "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => false },
});
const lockCodes = ["refresh_guard_unavailable", "refresh_in_progress", "refresh_lock_lost"] as const;

test("creator-info answers 503 without stale privacy settings or reconnect on a refresh outage", async () => {
  let token: string | Error = "";
  let queries = 0;
  const handler = evaluate<{ GET(): Promise<Response> }>("app/api/integrations/tiktok/creator-info/route.ts", {
    "next/server": { NextResponse: Response }, "@/lib/tsSafe": safe, "@/lib/tiktokCreatorInfo": creator,
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: "fixture" }) },
    "@/lib/supabaseAdmin": {}, "@/lib/integrationTokenRefreshLock": lock,
    "@/lib/tiktokRouteStorage": {
      readTiktokIntegration: async () => ({}), isTiktokIntegrationActive: () => true,
      readTiktokSettingsWithOAuth: async () => ({ tiktok: {} }),
    },
    "@/lib/tiktokTokenRefresh": { getOrganicTiktokAccessToken: async () => {
      if (token instanceof Error) throw token;
      return token;
    } },
    "@/lib/tiktokOAuth": { fetchTiktokCreatorInfo: async () => { queries++; return { privacy_level_options: ["SELF_ONLY"] }; } },
  });
  for (const code of lockCodes) {
    token = new lock.IntegrationTokenRefreshLockError(code);
    const response = await handler.GET();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("Retry-After"), "30");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), {
      ok: false, code: "TIKTOK_TEMPORARILY_UNAVAILABLE", error: token.message, retryable: true, reason: code,
    });
  }
  token = new Error("unrelated");
  await assert.rejects(handler.GET(), /unrelated/);
  token = "";
  assert.equal((await handler.GET()).status, 401);
  assert.equal(queries, 0);
  token = "fresh";
  assert.deepEqual((await (await handler.GET()).json()).creatorInfo.privacyLevelOptions, ["SELF_ONLY"]);
  assert.equal(queries, 1);
});

test("X publishing preserves the lock failure before contacting the provider", async () => {
  const query = {
    select() { return this; }, eq() { return this; }, order() { return this; },
    limit() { return { data: [{ id: "fixture", status: "connected", access_token_enc: "old",
      refresh_token_enc: "refresh", expires_at: "2001-01-01T00:00:00Z" }] }; },
  };
  const api = evaluate<typeof import("../../lib/xOAuth.ts")>("lib/xOAuth.ts", {
    crypto, "server-only": {}, "@/lib/integrationTokenRefreshLock": lock,
    "@/lib/integrationTokenRefreshPersistence": {}, "@/lib/tsSafe": safe,
    "@/lib/oauthCrypto": { tryDecryptToken: (value: string) => value }, "@/lib/observability/logger": {},
    "@/lib/supabaseAdmin": { supabaseAdmin: { from: () => query } },
  });
  await assert.rejects(api.getXAccessToken({ userId: "fixture", throwOnRefreshLockError: true }),
    { name: "IntegrationTokenRefreshLockError", code: "refresh_guard_unavailable" });
  const state = await api.getXAccessToken({ userId: "fixture" });
  assert.equal(state.accessToken, null);
  assert.ok(state.error);
});

test("only the unsubmitted channel is retryable, and uncertain Bluesky submissions stay blocked", async () => {
  const path = "app/api/booster/publish-now/route.ts";
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const findCatch = (node: ts.Node): ts.CatchClause | undefined =>
    ts.isCatchClause(node) && node.block.statements.some(s => s.getText(source).startsWith("const socialUnconfirmed ="))
      ? node : ts.forEachChild(node, findCatch);
  const block = findCatch(source);
  assert.ok(block);
  const deliveries: Row[] = [];
  const results: Record<string, Row> = { facebook: { ok: true, external_id: "already-delivered" } };
  const bindings = {
    results, userId: "fixture", publicationId: "pub", publicationAttemptStartedAt: "",
    guardedDispatch: null, checkingRefreshGuard: true, NextResponse: Response, asyncFailureContext: {},
    IntegrationTokenRefreshLockError: lock.IntegrationTokenRefreshLockError, PUBLICATION_CHANNEL_LABELS: { tiktok: "TikTok", x: "X", bluesky: "Bluesky" },
    setDelivery: async (channel: string, change: Row) => deliveries.push({ channel, ...change }),
    logPublishChannelFailure: () => {}, asRecord: safe.asRecord, isGoogleBusinessPostOutcomeUnknown: () => false,
    getPublishChannelUserMessage: () => "check status", markPublishChannelReconnectRequired: async ({ error }: { error: Error }) => {
      assert.equal(error instanceof lock.IntegrationTokenRefreshLockError, false);
    },
  };
  const code = ts.transpileModule("return (async () => { for (const ch of [target]) { try { throw failure; } " +
    block.getText(source) + " } })()", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const run = new Function("target", "failure", ...Object.keys(bindings), code);
  for (const channel of ["x", "bluesky", "tiktok"]) {
    await run(channel, new lock.IntegrationTokenRefreshLockError("refresh_guard_unavailable"), ...Object.values(bindings));
    const entry = results[channel];
    assert.equal(entry.ok, false);
    assert.equal(entry.stage, "before_publish");
    assert.equal(entry.code, "refresh_guard_unavailable");
    assert.equal(entry.requestMayHaveSucceeded, false);
    assert.equal(entry.retryable, true);
    assert.equal(isBoosterPublishFailureRetryable({ ...entry, ok: false }), true);
  }
  assert.deepEqual(deliveries.map(row => [row.channel, row.status]), [["x", "failed"], ["bluesky", "failed"], ["tiktok", "failed"]]);
  await run("bluesky", Object.assign(new Error("unconfirmed"), { code: "bluesky_publication_unconfirmed" }), ...Object.values(bindings));
  assert.equal(results.bluesky.code, "provider_status_unknown");
  assert.equal(results.bluesky.retryable, false);
  assert.equal(results.bluesky.outcome_unknown, true);
  assert.deepEqual(results.facebook, { ok: true, external_id: "already-delivered" });

  let deferred = 0;
  const guardedDispatch = { resumingUpload: false, defer: async () => { deferred++; return 301_000; } };
  const runGuarded = (channel: string, failure: Error, overrides: Row = {}) =>
    run(channel, failure, ...Object.values({ ...bindings, guardedDispatch, ...overrides }));
  const before = deliveries.length;
  for (const channel of ["x", "bluesky", "tiktok"]) {
    for (const code of lockCodes) {
      const response = await runGuarded(channel, new lock.IntegrationTokenRefreshLockError(code));
      assert.equal(response.status, 202);
      assert.equal(response.headers.get("Retry-After"), "301");
      const body = await response.json();
      assert.equal(body.publication_id, "pub");
      assert.equal(body.queued, true);
      assert.deepEqual(Object.keys(body.results), [channel]);
      assert.equal(body.results[channel].pending, true);
    }
  }
  const lockError = new lock.IntegrationTokenRefreshLockError("refresh_guard_unavailable");
  assert.equal((await runGuarded("x", lockError, { guardedDispatch: { defer: async () => null } })).status, 409);
  assert.equal(deliveries.length, before);
  await runGuarded("x", lockError, { checkingRefreshGuard: false });
  assert.equal(results.x.retryable, false);
  await runGuarded("tiktok", lockError, { guardedDispatch: { ...guardedDispatch, resumingUpload: true } });
  assert.equal(results.tiktok.outcome_unknown, true);
  await runGuarded("bluesky", Object.assign(new Error("unconfirmed"), { code: "bluesky_publication_unconfirmed" }));
  assert.equal(results.bluesky.retryable, false);
  assert.equal(deferred, 9);
});

test("Microsoft lock outages do not pause or disconnect a mailbox, real failures still count", async () => {
  const updates: Array<{ status?: string; settings: Row }> = [];
  let failure: Error | null = null;
  let attempts = 0;
  const settings: Row = { scopes_raw: "Mail.Read", mailbox_feedback_scan_failure_count: 3,
    mailbox_feedback_scan_paused_until: new Date(Date.now() + 3_600_000).toISOString(),
    mailbox_feedback_scan_last_error_code: "refresh_guard_unavailable" };
  const account = { id: "inbox", user_id: "owner", provider: "microsoft", settings,
    access_token_enc: "old", refresh_token_enc: "refresh", expires_at: "2001-01-01T00:00:00Z" };
  const query = {
    count: 1, select() { return this; }, eq() { return this; }, in() { return this; }, order() { return this; },
    range() { return { data: [account] }; }, update(change: { settings: Row }) { updates.push(change); return this; },
  };
  const scanner = evaluate<typeof import("../../lib/mailBounceScanner.ts")>("lib/mailBounceScanner.ts", {
    "@/lib/integrationTokenRefreshLock": lock, "@/lib/supabaseAdmin": { supabaseAdmin: { from: () => query } },
    "@/lib/oauthCrypto": { tryDecryptToken: (value: string) => value }, "@/lib/imapCrypto": {}, "@/lib/imapClient": {},
    "@/lib/mailBounceParser": {}, "@/lib/mailProviderWebhook": {},
    "@/lib/microsoftMailTokenRefresh": { refreshMicrosoftMailToken: async () => {
      attempts++;
      if (failure) throw failure;
      return "new";
    } },
  }, { fetch: async () => Response.json({ value: [] }), console: { info() {}, warn() {} } });
  for (const code of lockCodes) {
    failure = new lock.IntegrationTokenRefreshLockError(code);
    const summary = await scanner.scanConnectedMailboxesForFeedback();
    assert.equal(summary.refreshDeferred, 1);
    assert.equal(summary.skipped, 1);
    assert.equal(summary.errors, 0);
  }
  assert.equal(attempts, 3);
  assert.equal(updates.length, 0);
  failure = new Error("network");
  assert.equal((await scanner.scanConnectedMailboxesForFeedback()).errors, 1);
  assert.equal(updates[0].settings.mailbox_feedback_scan_failure_count, 1);
  assert.equal(updates[0].settings.mailbox_feedback_scan_paused_until, null);
  failure = null;
  assert.equal((await scanner.scanConnectedMailboxesForFeedback()).skipped, 0);
  assert.deepEqual(updates[1].settings, { scopes_raw: "Mail.Read" });
  settings.mailbox_feedback_scan_last_error_code = "mailbox_scan_failed";
  assert.equal((await scanner.scanConnectedMailboxesForFeedback()).skipped, 1);
  assert.equal(attempts, 5);
  delete settings.mailbox_feedback_scan_paused_until;
  failure = new Error("invalid credentials");
  await scanner.scanConnectedMailboxesForFeedback();
  assert.equal(updates[2].status, "disconnected");
});
