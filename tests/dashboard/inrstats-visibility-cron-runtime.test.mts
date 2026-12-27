import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { canReuseGmbOverview } from "../../lib/inrstats/gmbVisibility.ts";

type Row = Record<string, unknown>;
function harness(t: TestContext, options: { authorized?: boolean; ids?: string[]; active?: string[]; scheduleError?: boolean; response?: (request: Request) => Promise<Response> } = {}) {
  const ids = options.ids ?? ["account-a"];
  const calls: Request[] = [];
  const updates: Array<{ userId: string; nextCaptureAt: string }> = [];
  let claims = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    calls.push(request);
    if (request.signal.aborted) throw new DOMException("Request aborted", "AbortError");
    return options.response?.(request) ?? Response.json({ visibilityIndex: { recorded: true, reason: "recorded" } });
  });
  const load = runtimeModules({
    "next/server": { NextResponse: { json: Response.json } },
    "@/lib/cronAuth": {
      isAuthorizedCronRequest: () => options.authorized !== false,
      getAppOriginFromRequest: () => "https://protected-deployment.invalid",
      buildInternalCronHeaders: (id: string) => ({ "x-inr-agent-user-id": id, "x-cron-secret": "synthetic-cron-secret" }),
    },
    "@/lib/accountSubscriptionAccess": { getActiveSubscriptionAccountIds: async () => new Set(options.active ?? ids) },
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      rpc: async (name: string, params: Row) => { assert.equal(name, "claim_inrstats_visibility_accounts"); assert.deepEqual(params, { p_limit: 6 }); claims++; return { data: ids.map(user_id => ({ user_id })), error: null }; },
      from: (table: string) => {
        assert.equal(table, "inrstats_visibility_tracking");
        return { update: (row: { next_capture_at: string }) => ({ eq: async (key: string, userId: string) => { assert.equal(key, "user_id"); updates.push({ userId, nextCaptureAt: row.next_capture_at }); return { error: options.scheduleError ? { message: "private db error" } : null }; } }) };
      },
    } },
  });
  const route = load<{ GET(request: Request): Promise<Response> }>("app/api/cron/inrstats-visibility/route.ts");
  return { calls, updates, claims: () => claims, run: () => route.GET(new Request("https://protected-deployment.invalid/api/cron/inrstats-visibility")) };
}

test("visibility cron keeps its trusted per-account headers and only captures active subscriptions", async t => {
  const h = harness(t, { ids: ["account-a", "inactive", "account-b"], active: ["account-a", "account-b"] });
  const response = await h.run();
  assert.deepEqual(await response.json(), { ok: true, recorded: 2, failed: 0, skipped: 1 });
  assert.deepEqual(h.calls.map(request => request.headers.get("x-inr-agent-user-id")).sort(), ["account-a", "account-b"]);
  for (const request of h.calls) {
    assert.equal(request.headers.get("x-cron-secret"), "synthetic-cron-secret");
    assert.equal(new URL(request.url).pathname, "/api/stats/dashboard-bulk");
    assert.equal(new URL(request.url).search, "?days=30");
    assert.equal(request.cache, "no-store");
  }
  assert.equal(h.updates[0].userId, "inactive");
  assert.ok(Date.parse(h.updates[0].nextCaptureAt) - Date.now() > 86_000_000);
});

test("visibility captures remain bounded to three simultaneous account requests", async t => {
  let inFlight = 0, maxInFlight = 0;
  const h = harness(t, { ids: ["a", "b", "c", "d", "e", "f"], response: async () => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise<void>(resolve => setImmediate(resolve));
    inFlight--;
    return Response.json({ visibilityIndex: { recorded: true } });
  } });
  assert.equal((await (await h.run()).json()).recorded, 6);
  assert.equal(maxInFlight, 3);
});

test("unauthorized cron requests cannot claim accounts or enter the internal handler", async t => {
  const h = harness(t, { authorized: false });
  assert.equal((await h.run()).status, 401);
  assert.equal(h.claims(), 0);
  assert.equal(h.calls.length, 0);
});

test("historical or provider-deferred observations stay unrecorded and produce actionable safe reason counts", async t => {
  const warning = t.mock.method(console, "warn", () => undefined);
  const h = harness(t, { ids: ["historical", "provider"], response: async request => Response.json({ visibilityIndex: { recorded: false, reason: request.headers.get("x-inr-agent-user-id") === "historical" ? "historical_request" : "visibility_provider_unavailable" } }) });
  assert.deepEqual(await (await h.run()).json(), { ok: false, recorded: 0, failed: 2, skipped: 0 });
  assert.equal(h.updates.length, 2);
  assert.ok(h.updates.every(row => Date.parse(row.nextCaptureAt) - Date.now() > 3_500_000));
  assert.deepEqual(warning.mock.calls[0].arguments[1], { recorded: 0, failed: 2, skipped: 0, failureReasons: { historical_request: 1, visibility_provider_unavailable: 1 } });
});

test("HTTP failures and arbitrary provider text are classified without leaking the response or a private error message", async t => {
  const warning = t.mock.method(console, "warn", () => undefined);
  const h = harness(t, { ids: ["denied", "private"], response: async request => request.headers.get("x-inr-agent-user-id") === "denied" ? Response.json({ error: "private response" }, { status: 401 }) : Response.json({ visibilityIndex: { recorded: false, reason: "private provider error with credentials" } }) });
  assert.equal((await (await h.run()).json()).failed, 2);
  assert.deepEqual(warning.mock.calls[0].arguments[1], { recorded: 0, failed: 2, skipped: 0, failureReasons: { capture_http_401: 1, capture_not_recorded: 1 } });
});

test("the original 100-second HTTP deadline is retained and aborted reads remain unrecorded", async t => {
  t.mock.method(AbortSignal, "timeout", (milliseconds: number) => { assert.equal(milliseconds, 100_000); return AbortSignal.abort(); });
  t.mock.method(console, "warn", () => undefined);
  const h = harness(t);
  assert.deepEqual(await (await h.run()).json(), { ok: false, recorded: 0, failed: 1, skipped: 0 });
  assert.equal(h.updates.length, 1);
});

function captureHarness() {
  let writes = 0;
  const counts = { select() { return counts; }, eq() { return counts; }, gte() { return counts; }, lt() { return counts; }, in() { return counts; }, then(resolve: (result: unknown) => unknown) { return Promise.resolve(resolve({ count: 0, error: null })); } };
  const account = { select() { return account; }, eq() { return account; }, maybeSingle: async () => ({ data: { created_at: "2026-01-01T00:00:00Z" }, error: null }) };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      from(table: string) { return table === "inrstats_visibility_tracking" ? { upsert: async () => ({ error: null }) } : table === "inrcy_accounts" ? account : counts; },
      rpc: async () => { writes++; return { data: 14, error: null }; },
    } },
    "@/lib/inrstats/visibilityIndexRewards": { reconcileVisibilityRewards: async () => undefined },
  });
  const store = load<{ captureVisibilityIndex: (args: unknown) => Promise<{ recorded: boolean; reason: string; channel?: string }> }>("lib/inrstats/visibilityIndexStore.ts");
  return { store, writes: () => writes };
}

test("a connected provider failure still prevents a fabricated snapshot and identifies only the safe channel key", async t => {
  const warning = t.mock.method(console, "warn", () => undefined);
  const { store, writes } = captureHarness();
  const result = await store.captureVisibilityIndex({
    userId: "account-test", now: new Date("2026-10-30T12:00:00Z"), activity: {},
    channelStates: { inr_search: { connected: false }, mails: { connected: false } },
    bulk: { period: 30, overviews: {}, meta: { snapshotDate: "2026-10-29" }, blocks: { facebook: { connection: { statsConnected: true, requiresUpdate: false }, error: "private provider details" } } },
  });
  assert.deepEqual(result, { recorded: false, reason: "visibility_provider_unavailable", channel: "facebook" });
  assert.equal(writes(), 0);
  assert.deepEqual(warning.mock.calls[0].arguments[1], { reason: "visibility_provider_unavailable", channel: "facebook" });
});

test("TikTok fallback and partially fetched videos never count as a new visibility observation", async t => {
  t.mock.method(console, "warn", () => undefined);
  const { store, writes } = captureHarness();
  const capture = (meta: Row, metrics: Row) => store.captureVisibilityIndex({
    userId: "account-test", now: new Date("2026-12-27T12:00:00Z"), activity: {},
    channelStates: { inr_search: { connected: false }, mails: { connected: false } },
    bulk: { period: 30, overviews: {}, meta: { snapshotDate: "2026-12-26" }, blocks: { tiktok: {
      connection: { statsConnected: true, requiresUpdate: false }, capturedLeads: { month: 0 }, snapshotDate: "2026-12-26",
      overview: { meta, sources: { tiktok: { metrics } } },
    } } },
  });
  assert.deepEqual(await capture({ preservedCube: "tiktok", preservedReason: "technical_refresh_failure" }, { totals: { views: 1 } }),
    { recorded: false, reason: "visibility_provider_snapshot_stale", channel: "tiktok" });
  assert.deepEqual(await capture({}, { totals: { views: 0 }, raw: { videoList: { error: "timeout" } } }),
    { recorded: false, reason: "visibility_provider_unavailable", channel: "tiktok" });
  assert.equal(writes(), 0);
  assert.deepEqual(await capture({}, { totals: { views: 0 }, raw: { videoList: { error: null } } }),
    { recorded: true, reason: "recorded" });
  assert.equal(writes(), 1);
});

const gmbMetrics = (status: string) => ({
  location: "locations/current", error: "private provider message", needs_reconnect: false,
  verification_status: status, business_eligibility: status,
});

test("a verified Google business hold defers the entire observation without concealing another outage or delaying a healthy capture", async t => {
  const warning = t.mock.method(console, "warn", () => undefined);
  const { store, writes } = captureHarness();
  const connection = { statsConnected: true, requiresUpdate: false };
  const capture = (metrics: Row, status: string, other: Row = {}) => store.captureVisibilityIndex({
    userId: "account-test", now: new Date("2026-10-30T12:00:00Z"), activity: {},
    channelStates: { inr_search: { connected: false }, mails: { connected: false }, gmb: { resource_id: "locations/current", verification_status: status } },
    bulk: { period: 30, overviews: {}, meta: { snapshotDate: "2026-10-29" }, blocks: {
      gmb: { connection, capturedLeads: { month: 0 }, error: metrics.error, overview: { sources: { gmb: { metrics } } } },
      ...other,
    } },
  });
  for (const verificationStatus of ["pending", "required", "restricted"]) {
    assert.deepEqual(await capture(gmbMetrics(verificationStatus), verificationStatus),
      { recorded: false, reason: "visibility_gmb_verification", channel: "gmb", verificationStatus });
  }
  assert.equal(warning.mock.callCount(), 0);
  const required = gmbMetrics("required");
  for (const metrics of [gmbMetrics("unknown"), { ...required, location: "locations/old" },
    { ...required, needs_reconnect: true }, { error: "request timed out" }]) {
    assert.deepEqual(await capture(metrics, "required"), { recorded: false, reason: "visibility_provider_unavailable", channel: "gmb" });
  }
  assert.equal((await capture(required, "verified")).reason, "visibility_provider_unavailable");
  assert.deepEqual(await capture(required, "required", { pinterest: { connection, error: "private analytics failure" } }),
    { recorded: false, reason: "visibility_provider_unavailable", channel: "pinterest" });
  assert.equal(warning.mock.callCount(), 6);
  assert.equal(writes(), 0);
  assert.deepEqual(await capture({ totals: { views: 10 } }, "verified"), { recorded: true, reason: "recorded" });
  assert.equal(writes(), 1);
});

test("the Google error cache follows the selected business and expires before retries without invalidating healthy metrics", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  const previous = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const state = { resource_id: "locations/current", verification_status: "required" } as const;
  assert.equal(canReuseGmbOverview({ totals: {} }, state, previous(600), now), true);
  assert.equal(canReuseGmbOverview(gmbMetrics("required"), state, previous(60), now), true);
  assert.equal(canReuseGmbOverview(gmbMetrics("required"), state, previous(300), now), false);
  assert.equal(canReuseGmbOverview(gmbMetrics("required"), { ...state, verification_status: "verified" }, previous(1), now), false);
  assert.equal(canReuseGmbOverview(gmbMetrics("required"), { ...state, verification_status: "unknown" }, previous(60), now), false);
  assert.equal(canReuseGmbOverview({ error: "quota" }, state, previous(5), now), true);
  assert.equal(canReuseGmbOverview({ error: "quota" }, state, previous(60), now), false);
  assert.equal(canReuseGmbOverview({ error: "timeout" }, state, null, now), false);
});

const requiredHold = { recorded: false, reason: "visibility_gmb_verification", channel: "gmb", verificationStatus: "required" };

test("cron separates Google verification from failures, confirms the delay and keeps its one-hour retry for real errors", async t => {
  const warning = t.mock.method(console, "warn", () => undefined);
  const before = Date.now();
  const h = harness(t, { ids: ["a", "b", "c"], response: async request => {
    const id = request.headers.get("x-inr-agent-user-id");
    const visibilityIndex = id === "a" ? requiredHold : id === "b" ? { ...requiredHold, channel: "pinterest" }
      : { ...requiredHold, verificationStatus: "invalid" };
    return Response.json({ visibilityIndex });
  } });
  const summary = { recorded: 0, failed: 2, skipped: 0, deferred: 1, verification: { required: 1 } };
  assert.deepEqual(await (await h.run()).json(), { ok: false, ...summary });
  assert.deepEqual(warning.mock.calls[0].arguments[1], { ...summary, failureReasons: { visibility_gmb_verification: 2 } });
  assert.equal(h.updates.length, 3);
  for (const update of h.updates) {
    const scheduledAt = Date.parse(update.nextCaptureAt) - (update.userId === "a" ? 5 : 1) * 3_600_000;
    assert.ok(scheduledAt >= before && scheduledAt <= Date.now());
  }
});

test("a Google-only hold is reported at info level and never counted as a successful snapshot", async t => {
  const warning = t.mock.method(console, "warn", () => undefined);
  const info = t.mock.method(console, "info", () => undefined);
  const h = harness(t, { response: async () => Response.json({ visibilityIndex: requiredHold }) });
  const summary = { recorded: 0, failed: 0, skipped: 0, deferred: 1, verification: { required: 1 } };
  assert.deepEqual(await (await h.run()).json(), { ok: true, ...summary });
  assert.deepEqual(info.mock.calls[0].arguments[1], summary);
  assert.equal(warning.mock.callCount(), 0);
});

test("a failed verification reschedule remains a visible failure", async t => {
  const warning = t.mock.method(console, "warn", () => undefined);
  const h = harness(t, { scheduleError: true, response: async () => Response.json({ visibilityIndex: requiredHold }) });
  assert.deepEqual(await (await h.run()).json(), { ok: false, recorded: 0, failed: 1, skipped: 0 });
  assert.deepEqual(warning.mock.calls[0].arguments[1], { recorded: 0, failed: 1, skipped: 0, failureReasons: { visibility_reschedule_failed: 1 } });
});

test("official captures follow the account's 15, 16 or 17 visible rows, even before connection", async t => {
  const saved = [process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED, process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED];
  t.after(() => {
    if (saved[0] === undefined) delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = saved[0];
    if (saved[1] === undefined) delete process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = saved[1];
  });
  const submitted: string[][] = [];
  const counts = {
    select() { return counts; }, eq() { return counts; }, gte() { return counts; },
    lt() { return counts; }, in() { return counts; },
    then(resolve: (result: unknown) => unknown) { return Promise.resolve(resolve({ count: 0, error: null })); },
  };
  const account = { select() { return account; }, eq() { return account; }, maybeSingle: async () => ({ data: { created_at: "2026-01-01T00:00:00Z" }, error: null }) };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      from(table: string) { return table === "inrstats_visibility_tracking" ? { upsert: async () => ({ error: null }) } : table === "inrcy_accounts" ? account : counts; },
      rpc: async (name: string, args: { p_rows: { channel_key: string }[] }) => {
        assert.equal(name, "record_inrstats_visibility_snapshot");
        submitted.push(args.p_rows.map(row => row.channel_key));
        return { data: args.p_rows.length, error: null };
      },
    } },
    "@/lib/inrstats/visibilityIndexRewards": { reconcileVisibilityRewards: async () => undefined },
  });
  const store = load<{ captureVisibilityIndex: (args: unknown) => Promise<{ recorded: boolean }> }>("lib/inrstats/visibilityIndexStore.ts");
  for (const [premium, snap, daily, admin] of [[false,false,false,false],[false,true,true,false],[true,false,false,false],[true,false,false,true],[true,true,false,false],[true,false,true,false],[true,true,true,false]] as const) {
    process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = String(snap);
    process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = String(daily);
    const size = 15 + Number(premium && (snap || admin)) + Number(premium && daily);
    const result = await store.captureVisibilityIndex({
      userId: "account-test", snapchatAccess: admin, now: new Date("2026-10-30T12:00:00Z"), activity: {},
      channelStates: {
        inr_search: { connected: false }, mails: { connected: false },
        // Even old cached entitlements cannot reactivate a suspended provider.
        snapchat: { premiumSocialAccess: premium }, bluesky: { premiumSocialAccess: premium },
        dailymotion: { premiumSocialAccess: premium },
      },
      bulk: { period: 30, overviews: {}, meta: { snapshotDate: "2026-10-29" }, blocks: {} },
    });
    assert.equal(result.recorded, true);
    const keys = submitted.at(-1)!;
    assert.equal(new Set(keys).size, size);
    assert.equal(keys.includes("all"), true);
    assert.equal(keys.includes("snapchat"), premium && (snap || admin));
    assert.equal(keys.includes("bluesky"), true);
    assert.equal(keys.includes("dailymotion"), premium && daily);
  }
});
