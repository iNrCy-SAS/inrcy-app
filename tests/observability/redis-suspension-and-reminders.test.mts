import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const suspension = new Error("ERR This database has been suspended because of the defined budget limit. SET private-data");
const stubs = {
  "@/lib/env": {
    requireEnv: () => "test",
    optionalEnv: (key: string, fallback: string) => key === "NEXT_PUBLIC_APP_URL" ? "https://example.test"
      : ["KV_REST_API_URL", "KV_REST_API_TOKEN", "CRON_SECRET"].includes(key) ? "test" : fallback,
  },
  "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => false },
  "next/server": { NextResponse: Response },
};

test("an SDK timeout cannot bypass rate limits or use a paid feature without a check", async () => {
  let timeout = true;
  const load = runtimeModules({
    ...stubs,
    "@upstash/redis": { Redis: class {} },
    "@upstash/ratelimit": { Ratelimit: class {
      static slidingWindow() { return {}; }
      async limit() { return { success: true, reason: timeout ? "timeout" : undefined }; }
    } },
  });
  const { enforceRateLimit } = load<typeof import("../../lib/rateLimit.ts")>("lib/rateLimit.ts");
  const request = { name: "test-outage", identifier: "id", limit: 1, window: "1 m" as const };
  const refused = await enforceRateLimit({ ...request, failClosed: true });
  assert.equal(refused?.status, 503);
  assert.equal((await refused?.json()).code, "rate_limiter_unavailable");
  assert.equal(await enforceRateLimit(request), null);
  assert.equal((await enforceRateLimit(request))?.status, 429);
  timeout = false;
  assert.equal(await enforceRateLimit({ ...request, failClosed: true }), null);
});

test("one watch read per run, no blind recreation on outage, only expired channels are renewed", async () => {
  let down = true;
  let reads = 0;
  const renewed: string[] = [];
  const current = { channelId: "channel", resourceId: "resource", expirationMs: Date.now() + 172800000 };
  const load = runtimeModules({
    ...stubs,
    "@upstash/redis": { Redis: class {
      async mget(...keys: string[]) {
        reads++;
        assert.equal(new Set(keys).size, 3);
        if (down) throw suspension;
        return [current, JSON.stringify(current), null];
      }
      async set() { if (down) throw suspension; return "OK"; }
    } },
    "@/lib/visioBookingGoogle": {
      getVisioSharedCalendarId: () => "shared",
      getVisioPublicCalendarId: () => "public",
      getVisioTeamMembers: () => [{ calendarId: "shared" }, { calendarId: "third" }],
      createVisioGoogleCalendarWatch: async ({ calendarId }: { calendarId: string }) => {
        renewed.push(calendarId);
        return { resourceId: "new", expiration: current.expirationMs };
      },
    },
  });
  const watches = load<typeof import("../../lib/visioCalendarWatch.ts")>("lib/visioCalendarWatch.ts");
  const failed = await watches.ensureVisioCalendarWatches();
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.errors, [{ calendarId: "system", code: "kv_budget_exceeded" }]);
  assert.equal(renewed.length, 0);
  await assert.rejects(watches.claimVisioCalendarWebhookSync(), { message: "kv_budget_exceeded" });
  down = false;
  const restored = await watches.ensureVisioCalendarWatches();
  assert.equal(restored.active, 2);
  assert.equal(restored.created, 1);
  assert.deepEqual(renewed, ["third"]);
  assert.equal(reads, 2);
});

test("Google handshake stays cheap and an unclaimed notification receives a retryable response", async () => {
  let scheduled = 0;
  let claims = 0;
  const load = runtimeModules({
    "next/server": { NextResponse: Response, after: () => { scheduled++; } },
    "@/lib/inrCalendarGoogleSync": {},
    "@/lib/visioBookingGoogle": {},
    "@/lib/visioCalendarWatch": {
      calendarIdFromVisioWatchToken: () => "calendar",
      isWatchedVisioCalendar: () => true,
      claimVisioCalendarWebhookSync: async () => { claims++; throw suspension; },
    },
  });
  const { POST } = load<typeof import("../../app/api/webhooks/google-calendar/route.ts")>("app/api/webhooks/google-calendar/route.ts");
  const request = (state: string) => new Request("https://example.test", { headers: {
    "x-goog-channel-id": "valid", "x-goog-resource-state": state,
  } });
  assert.equal((await POST(request("sync"))).status, 202);
  assert.equal(claims, 0);
  const retry = await POST(request("exists"));
  assert.equal(retry.status, 503);
  assert.equal(retry.headers.get("retry-after"), "60");
  assert.doesNotMatch(await retry.text(), /private-data/);
  assert.equal(scheduled, 0);
});

test("a Redis incident is reported even without monitoring email, deduplicated and reset on recovery", async () => {
  const previous = process.env.VERCEL_CRON_SECRET;
  process.env.VERCEL_CRON_SECRET = "test";
  try {
    const events: string[] = [];
    let ok = false;
    const load = runtimeModules({
      ...stubs,
      "@upstash/redis": { Redis: class { constructor() { throw new Error("Unexpected Redis call"); } } },
      "@/lib/observability/logger": { log: { error() {}, info() {} } },
      "@/lib/observability/withApi": { withApi: (handler: unknown) => handler },
      "@/lib/observability/sentry": { captureApiException: (_req: Request, error: Error) => events.push(error.message) },
      "@/lib/health/checks": { runDeepHealthChecks: async () => ({ ok, checks: { kv: { ok, error: ok ? null : "kv_budget_exceeded" } } }) },
      "@/lib/txMailer": {},
      "@/lib/txSmtpCircuit": {},
    });
    const { GET } = load<{ GET(req: Request): Promise<Response> }>("app/api/cron/health/route.ts");
    const check = () => GET(new Request("https://example.test", { headers: { authorization: "Bearer test" } }));
    const first = await check();
    assert.equal(first.status, 503);
    assert.equal((await first.json()).alert_status, "not_configured");
    assert.equal((await check()).status, 503);
    assert.deepEqual(events, ["kv_budget_exceeded"]);
    ok = true;
    assert.equal((await check()).status, 200);
    ok = false;
    assert.equal((await check()).status, 503);
    assert.equal(events.length, 2);
  } finally {
    if (previous === undefined) delete process.env.VERCEL_CRON_SECRET;
    else process.env.VERCEL_CRON_SECRET = previous;
  }
});

const healthStubs = {
  ...stubs,
  "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => true },
  "@/lib/stripeRest": { stripeGet: async () => ({}) },
  "@/lib/health/smtpRetryPolicy": {},
  "@/lib/txSmtpCircuit": {},
  "@/lib/txResend": {},
  "@/lib/mediaPipelineCertification": { buildMediaPipelineCertificationSnapshot: () => ({
    stage: "full_cutover", errors: [], warnings: [], fullCutoverEnabled: true,
  }) },
};

test("the media check detects requeued publications by original creation time even when zero workers are failed", async () => {
  const filters: unknown[] = [];
  const tableProbes: string[] = [];
  const previous = process.env.TX_SMTP_HOST;
  delete process.env.TX_SMTP_HOST;
  try {
    const load = runtimeModules({
      ...healthStubs,
      "@/lib/supabaseAdmin": { supabaseAdmin: {
        storage: { getBucket: async () => ({ data: { public: false } }) },
        from(table: string) {
          const query = {
            status: 200,
            count: table === "app_events" ? 2 : 0,
            select(_fields: string, options?: { head?: boolean; count?: string }) {
              if (!options?.count && options?.head) tableProbes.push(table);
              return query;
            },
            limit() { return query; }, gte() { return query; },
            eq(...args: unknown[]) { if (table === "app_events") filters.push(args); return query; },
            in(...args: unknown[]) { filters.push(args); return query; },
            lt(key: string, value: string) {
              if (table === "app_events") filters.push([key, Date.parse(value)]);
              return query;
            },
          };
          return query;
        },
      } },
    });
    const before = Date.now() - 1_800_000;
    const { runDeepHealthChecks } = load<typeof import("../../lib/health/checks.ts")>("lib/health/checks.ts");
    const result = (await runDeepHealthChecks()).checks.media_pipeline;
    assert.deepEqual(tableProbes.sort(), [
      "media_processing_jobs", "media_variants", "pro_media_library", "profiles",
      "publication_workspace_media", "publication_workspaces",
    ]);
    assert.equal(result.ok, true);
    assert.equal(result.details?.failed_jobs_24h, 0);
    assert.equal(result.details?.delayed_publication_preparations, 2);
    assert.match(result.warning || "", /2 publication.*30 min/);
    assert.deepEqual(filters.slice(0, 3), [
      ["type", "publish_async_job"], ["payload->>stage", "media_preparation"],
      ["payload->>status", ["queued", "preparing"]],
    ]);
    const [key, cutoff] = filters[3] as [string, number];
    assert.equal(key, "created_at");
    assert.ok(cutoff >= before && cutoff <= Date.now() - 1_800_000);
  } finally {
    if (previous !== undefined) process.env.TX_SMTP_HOST = previous;
  }
});

test("Supabase HEAD probes distinguish empty tables from bodyless 404s and missing counts", async () => {
  let absent = "";
  const supabaseAdmin = createClient("https://example.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path.startsWith("/storage/v1/bucket/")) return Response.json({ public: false });
        assert.equal(init?.method, "HEAD");
        if (path === `/rest/v1/${absent}`) return new Response(null, { status: 404 });
        return new Response(null, {
          status: path.endsWith("/profiles") ? 206 : 200,
          headers: { "content-range": "*/0" },
        });
      },
    },
  });
  const previous = process.env.TX_SMTP_HOST;
  delete process.env.TX_SMTP_HOST;
  try {
    const load = runtimeModules({
      ...healthStubs,
      "@/lib/supabaseAdmin": { supabaseAdmin },
    });
    const { runDeepHealthChecks } = load<typeof import("../../lib/health/checks.ts")>("lib/health/checks.ts");
    const healthy = (await runDeepHealthChecks()).checks;
    assert.equal(healthy.supabase.ok, true);
    assert.equal(healthy.media_pipeline.ok, true);
    absent = "profiles";
    assert.equal((await runDeepHealthChecks()).checks.supabase.ok, false);
    absent = "media_variants";
    assert.equal((await runDeepHealthChecks()).checks.media_pipeline.ok, false);
    absent = "app_events";
    assert.equal((await runDeepHealthChecks()).checks.media_pipeline.ok, false);
  } finally {
    if (previous !== undefined) process.env.TX_SMTP_HOST = previous;
  }
});

test("domain rejects remain pending and are scoped by recipient, user, operation and reminder", async () => {
  let unavailable = false;
  const keys = new Map<string, unknown>();
  const load = runtimeModules({
    ...stubs,
    "@/lib/txSmtpCircuit": { isTxSmtpAuthenticationFailure: () => false, isTxSmtpCircuitOpenError: () => false },
    "@upstash/redis": { Redis: class {
      async exists(key: string) { if (unavailable) throw suspension; return Number(keys.has(key)); }
      async set(key: string, _value: string, config: unknown) { keys.set(key, config); }
    } },
  });
  const { billingRecipientBackoff } = load<typeof import("../../lib/billingRecipientBackoff.ts")>("lib/billingRecipientBackoff.ts");
  const { createBillingMailFailureTracker, isRecipientDomainFailure } =
    load<typeof import("../../lib/billingMailFailures.ts")>("lib/billingMailFailures.ts");
  const recipient = "client+tag@bad.invalid";
  const smtp = { code: "EENVELOPE", command: "RCPT TO", responseCode: 450, response: "450 4.1.2 <" + recipient + ">: Domain not found" };
  assert.equal(isRecipientDomainFailure(smtp), true);
  assert.equal(isRecipientDomainFailure({ ...smtp, command: "MAIL FROM" }), false);
  assert.equal(isRecipientDomainFailure({ ...smtp, response: "450 4.2.0 Busy" }), false);
  const reports: unknown[] = [];
  const tracker = createBillingMailFailureTracker(error => reports.push(error));
  const operation = "trial_reminder";
  tracker.record(smtp, { operation, userId: "owner" });
  const hint = billingRecipientBackoff("owner", operation, 97, recipient);
  assert.equal(await hint.active(), false);
  await hint.remember();
  assert.equal(await hint.active(), true);
  assert.deepEqual([...keys.values()], [{ ex: 43200, nx: true }]);
  assert.doesNotMatch([...keys.keys()].join(), /owner|client|bad\.invalid/);
  assert.equal(await billingRecipientBackoff("owner", operation, 97, "fixed@example.test").active(), false);
  assert.equal(await billingRecipientBackoff("owner", operation, 99, recipient).active(), false);
  assert.equal(await billingRecipientBackoff("other", operation, 97, recipient).active(), false);
  assert.equal(await billingRecipientBackoff("owner", "annual_renewal_reminder", 97, recipient).active(), false);
  tracker.deferRecipient();
  assert.deepEqual(tracker.summary(), { mail_failures: 2, mail_deferred: 1, smtp_auth_blocked: false, degraded: true });
  assert.equal(reports.length, 1);
  assert.match(String(reports[0]), /billing_recipient_domain_unavailable/);
  unavailable = true;
  assert.equal(await hint.active(), false);
});

test("trial domain retry delays grow across early markers, with a separate final reminder and no personal data", async t => {
  const hour = 3600_000;
  let now = Date.UTC(2026, 11, 1, 9);
  t.mock.method(Date, "now", () => now);
  const endAt = new Date(now + 7 * 24 * hour);
  type State = { attempts: number; retryAt: number };
  const records = new Map<string, State>();
  const expiries: number[] = [];
  let unavailable = false;
  const load = runtimeModules({
    ...stubs,
    "@upstash/redis": { Redis: class {
      async get(key: string) { if (unavailable) throw suspension; return records.get(key) ?? null; }
      async set(key: string, value: State, config: { ex: number }) {
        if (unavailable) throw suspension;
        records.set(key, value);
        expiries.push(now + config.ex * 1000);
      }
      async del(key: string) { if (unavailable) throw suspension; records.delete(key); }
      async exists(key: string) { return Number(records.has(key)); }
    } },
  });
  const { billingRecipientBackoff } = load<typeof import("../../lib/billingRecipientBackoff.ts")>("lib/billingRecipientBackoff.ts");
  const recipient = "synthetic@bad.invalid";
  const trial = (marker = 93, to = recipient, end = endAt, user = "owner") =>
    billingRecipientBackoff(user, "trial_reminder", marker, to, { endAt: end, isFinal: marker === 99 });
  for (const [index, hours] of [12, 36, 72].entries()) {
    const attempt = trial();
    assert.equal(await attempt.active(), false);
    await attempt.remember("temporary");
    const retryAt = now + hours * hour;
    assert.deepEqual([...records.values()], [{ attempts: index + 1, retryAt }]);
    assert.doesNotMatch(JSON.stringify([...records]), /synthetic|bad\.invalid|owner|trial_reminder/);
    assert.equal(await trial(97, " SYNTHETIC@bad.invalid ").active(), true);
    assert.equal(await trial(99).active(), false);
    assert.equal(await trial(97, "fixed@example.test").active(), false);
    assert.equal(await trial(97, recipient, new Date(endAt.getTime() + hour)).active(), false);
    assert.equal(await trial(97, recipient, endAt, "other").active(), false);
    assert.equal(await billingRecipientBackoff("owner", "annual_renewal_reminder", 93, recipient).active(), false);
    now = retryAt - 1;
    assert.equal(await trial(97).active(), true);
    now = retryAt;
  }
  const recovered = trial(97);
  assert.equal(await recovered.active(), false);
  await recovered.clearAfterDelivery();
  assert.equal(records.size, 0);
  await trial(97).remember("permanent");
  assert.deepEqual([...records.values()], [{ attempts: 1, retryAt: endAt.getTime() }]);
  assert.deepEqual(expiries, Array(4).fill(endAt.getTime()));
  assert.equal(await trial(97).active(), true);
  assert.equal(await trial(99).active(), false);
  assert.equal(await trial(97, "fixed@example.test").active(), false);
  unavailable = true;
  assert.equal(await trial(97).active(), false);
  await trial(97).remember("temporary");
  await trial(97).clearAfterDelivery();
});

test("repeat SMTP domain alerts share a period without delaying the final reminder or hiding a new failure", async t => {
  const now = Date.UTC(2026, 11, 1, 9);
  t.mock.method(Date, "now", () => now);
  const endAt = new Date(now + 7 * 86400_000);
  const records = new Map<string, number>();
  let unavailable = false;
  const load = runtimeModules({
    ...stubs,
    "@/lib/txSmtpCircuit": { isTxSmtpAuthenticationFailure: () => false, isTxSmtpCircuitOpenError: () => false },
    "@upstash/redis": { Redis: class {
      async set(key: string, value: string, config: { nx: boolean; ex: number }) {
        if (unavailable) throw suspension;
        if (value !== "1" || !config.nx) throw Error("non-atomic alert");
        if (records.has(key)) return null;
        records.set(key, config.ex);
        return "OK";
      }
      async get() { return null; }
      async del(...keys: string[]) { for (const key of keys) records.delete(key); }
    } },
  });
  const { billingRecipientBackoff } = load<typeof import("../../lib/billingRecipientBackoff.ts")>("lib/billingRecipientBackoff.ts");
  const { createBillingMailFailureTracker } = load<typeof import("../../lib/billingMailFailures.ts")>("lib/billingMailFailures.ts");
  const address = "private@bad.invalid";
  const trial = (marker = 93, recipient = address, user = "owner", end = endAt) =>
    billingRecipientBackoff(user, "trial_reminder", marker, recipient, { endAt: end, isFinal: marker === 99 });
  const annual = (marker: number) => billingRecipientBackoff("owner", "annual_renewal_reminder", marker, address);
  const alerts: unknown[] = [];
  const tracker = createBillingMailFailureTracker((error, context) => alerts.push({ error, context }));
  const refusal = { code: "EENVELOPE", command: "RCPT TO", responseCode: 450, response: "450 4.1.2 " + address };
  for (const reminder of [trial(), trial(97, " PRIVATE@bad.invalid "), trial(99)]) {
    assert.equal(await reminder.active(), false);
    tracker.record(refusal, { operation: "trial_reminder", userId: "owner" }, await reminder.wasDomainAlertReported("temporary"));
  }
  assert.equal(alerts.length, 1);
  assert.deepEqual(tracker.summary(), { mail_failures: 3, mail_deferred: 0, mail_recipient_repeats: 2, smtp_auth_blocked: false, degraded: true });
  assert.deepEqual([...records.values()], [7 * 86400]);
  assert.equal(await trial(97).wasDomainAlertReported("permanent"), false);
  assert.equal(await trial(97, "fixed@example.test").wasDomainAlertReported("temporary"), false);
  assert.equal(await trial(97, address, "another").wasDomainAlertReported("temporary"), false);
  assert.equal(await trial(97, address, "owner", new Date(+endAt + 1000)).wasDomainAlertReported("temporary"), false);
  assert.equal(await annual(2026120870).wasDomainAlertReported("temporary"), false);
  assert.equal(await annual(2026120899).wasDomainAlertReported("temporary"), true);
  assert.equal(await annual(2027120899).wasDomainAlertReported("temporary"), false);
  assert.doesNotMatch(JSON.stringify([...records, ...alerts]), /private|bad\.invalid|owner|fixed|another|example\.test/);
  await trial(99).clearAfterDelivery();
  assert.equal(await trial().wasDomainAlertReported("temporary"), false);
  assert.equal(await trial().wasDomainAlertReported("permanent"), false);
  unavailable = true;
  assert.equal(await trial().wasDomainAlertReported("temporary"), false);
  tracker.record({ code: "ETIMEDOUT" }, { operation: "trial_reminder" }, true);
  assert.equal(alerts.length, 2, "a technical error must always reach the reporter");
});

test("domain alerts retain the exact SMTP class without a recipient or account identifier", () => {
  const load = runtimeModules({
    "@/lib/txSmtpCircuit": { isTxSmtpAuthenticationFailure: () => false, isTxSmtpCircuitOpenError: () => false },
  });
  const { createBillingMailFailureTracker, recipientDomainFailureKind } =
    load<typeof import("../../lib/billingMailFailures.ts")>("lib/billingMailFailures.ts");
  const alerts: unknown[] = [];
  const tracker = createBillingMailFailureTracker((error, context) => alerts.push({ error, message: String(error), context }));
  for (const [responseCode, smtp, kind] of [[450, "4.1.2", "temporary"], [550, "5.1.2", "permanent"]] as const) {
    const error = { code: "EENVELOPE", command: "RCPT TO", responseCode, response: responseCode + " " + smtp + " <private@example.test>" };
    assert.equal(recipientDomainFailureKind(error), kind);
    assert.equal(recipientDomainFailureKind({ ...error, command: "DATA" }), null);
    assert.equal(recipientDomainFailureKind({ ...error, response: "550 5.1.1 Mailbox unavailable" }), null);
    tracker.record(error, { operation: "trial_reminder", userId: "private-account" });
    tracker.deferRecipient();
  }
  const serialized = JSON.stringify(alerts);
  assert.match(serialized, /SMTP_450_4_1_2/);
  assert.match(serialized, /SMTP_550_5_1_2/);
  assert.doesNotMatch(serialized, /private|example|userId/);
  assert.deepEqual(tracker.summary(), { mail_failures: 4, mail_deferred: 2, smtp_auth_blocked: false, degraded: true });
});

test("email addresses embedded in SMTP diagnostics are removed before Sentry serialization", () => {
  const { filterSentryEvent } = runtimeModules()<typeof import("../../lib/observability/sentryEventFilter.ts")>("lib/observability/sentryEventFilter.ts");
  const message = "450 4.1.2 <client+tag@bad.invalid> Domain not found";
  const event = filterSentryEvent({ message, exception: { values: [{ value: message }] } });
  assert.match(JSON.stringify(event), /450 4.1.2/);
  assert.doesNotMatch(JSON.stringify(event), /client|bad\.invalid/);
});
