import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as attribution from "../../lib/signupAttribution.ts";

const compile = (path: string) => ts.transpileModule(readFileSync(path, "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const transport = compile("lib/metaConversionsApi.ts");
const worker = compile("lib/metaConversionOutbox.ts");
type Worker = typeof import("../../lib/metaConversionOutbox.ts");
const userId = "synthetic-account";
const localId = "inrcy-professional-qualified-" + userId;
const hash = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

function fixture(acknowledged: number | number[] = 1) {
  const now = Date.now();
  const match = {
    form_source: "wordpress-elementor",
    marketing_consent: true,
    meta_consent_source: "complianz_marketing",
    meta_consent_recorded_at: new Date(now - 120_000).toISOString(),
    meta_match_expires_at: new Date(now + 600_000).toISOString(),
    meta_client_user_agent: "Example/1.0",
    meta_fbc: "fb.1.123.click",
    meta_fbp: "fb.1.123.cookie",
    utm_source: "do-not-export",
    event_source_url: "https://example.invalid/?secret=hidden",
  };
  const row = {
    id: "event", user_id: userId, event_name: "ProfessionalQualified", event_id: localId,
    source: "activity_complete", occurred_at: new Date(now - 60_000).toISOString(),
    value_cents: 500, currency: "EUR", attempt_count: 1, max_attempts: 10, lock_token: "lease",
  };
  const outcomes: Array<{ status: string; last_error_code: string | null }> = [];
  const requests: Array<Record<string, unknown>> = [];
  const identityReads: string[] = [];
  const db = {
    auth: { admin: { getUserById: async (id: string) => {
      identityReads.push(id);
      assert.equal(row.event_name, "Subscribe");
      assert.equal(id, userId);
      return { data: { user: { email: "subscriber@example.invalid" } } };
    } } },
    rpc: async (name: string) => {
      assert.equal(name, "claim_meta_conversion_events");
      return { data: [row] };
    },
    from: (table: string) => {
      if (table === "profiles") {
        identityReads.push(table);
        assert.equal(row.event_name, "Subscribe");
      } else {
        assert.ok(["signup_attributions", "meta_conversion_events"].includes(table));
      }
      const q = {
        eq: () => q,
        select: () => q,
        update: (patch: typeof outcomes[number]) => {
          if (table === "meta_conversion_events") outcomes.push(patch);
          return q;
        },
        not: () => q,
        lte: async () => ({ error: null }),
        maybeSingle: async () => ({ data: table === "signup_attributions" ? match : table === "profiles" ? null : { id: row.id } }),
      };
      return q;
    },
  };
  const deps: Record<string, unknown> = {
    "server-only": {}, "node:crypto": crypto,
    "@/lib/signupAttribution": attribution,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/metaGraphApi": { buildMetaGraphUrl: () => "https://example.invalid/events" },
  };
  function load(code: string) {
    const exports = {};
    new Function("exports", "require", "process", "fetch", code)(
      exports,
      (name: string) => { assert.ok(Object.hasOwn(deps, name)); return deps[name]; },
      { env: { META_PIXEL_ID: "pixel", META_CONVERSIONS_API_ACCESS_TOKEN: "synthetic",
        NEXT_PUBLIC_APP_URL: "https://app.example.invalid/?debug=hidden" } },
      async (_url: string, init: RequestInit) => {
        requests.push(...JSON.parse(String(init.body)).data);
        return Response.json({ events_received: Array.isArray(acknowledged) ? acknowledged.shift() : acknowledged });
      },
    );
    return exports;
  }
  deps["@/lib/metaConversionsApi"] = load(transport);
  const api = load(worker) as Worker;
  const deliver = () => api.processMetaConversionEvents({ limit: 1 });
  return { api, match, row, outcomes, requests, identityReads, deliver };
}

test("professional qualification sends only matching keys and the activity URL with an opaque stable event ID", async () => {
  const f = fixture();
  assert.equal(f.api.buildMetaConversionEventId("ProfessionalQualified", userId), localId);
  assert.notEqual(f.api.buildMetaConversionEventId("Subscribe", userId), localId);
  assert.equal((await f.deliver()).sent, 1);
  assert.equal(f.outcomes[0].status, "sent");
  assert.deepEqual(f.requests, [{
    event_name: "ProfessionalQualified",
    event_id: hash(localId),
    event_time: Math.floor(Date.parse(f.row.occurred_at) / 1000),
    action_source: "website",
    event_source_url: "https://app.example.invalid/dashboard/personnalisation",
    user_data: { external_id: [hash(userId)], fbp: f.match.meta_fbp, fbc: f.match.meta_fbc,
      client_user_agent: f.match.meta_client_user_agent },
  }]);
  // Simulate a reclaimed lease after a lost acknowledgement.
  f.row.lock_token = "new-lease";
  await f.deliver();
  assert.deepEqual(f.requests[1], f.requests[0]);
  f.match.marketing_consent = false;
  assert.equal((await f.deliver()).skipped, 1);
  assert.equal(f.requests.length, 2);
});

test("a successful HTTP response without an accepted event remains retryable", async () => {
  const f = fixture(0);
  const result = await f.deliver();
  assert.equal(result.sent, 0);
  assert.equal(result.retrying, 1);
  assert.equal(f.outcomes[0].status, "retry_wait");
});

test("qualification stops at dispatch when provenance, consent, match or time is invalid", async () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const stale = new Date(Date.now() - 8 * 86_400_000).toISOString();
  for (const patch of [
    { marketing_consent: false }, { marketing_consent: "false" }, { meta_consent_recorded_at: null },
    { meta_consent_recorded_at: future }, { meta_consent_source: "unknown" }, { meta_match_expires_at: null },
    { meta_match_expires_at: stale }, { meta_client_user_agent: " " }, { form_source: "wordpress-basique" },
  ]) {
    const f = fixture();
    Object.assign(f.match, patch);
    assert.equal((await f.deliver()).skipped, 1, JSON.stringify(patch));
    assert.equal(f.requests.length, 0);
  }
  for (const patch of [
    { source: "signup" }, { event_id: "wrong" }, { occurred_at: "invalid" },
    { occurred_at: future }, { occurred_at: stale },
  ]) {
    const f = fixture();
    Object.assign(f.row, patch);
    assert.equal((await f.deliver()).skipped, 1, JSON.stringify(patch));
    assert.equal(f.requests.length, 0);
  }
});

function subscriptionFixture(acknowledged: number | number[] = 1) {
  const f = fixture(acknowledged);
  f.row.event_name = "Subscribe";
  f.row.event_id = f.api.buildMetaConversionEventId("Subscribe", userId);
  f.row.source = "stripe_reconciliation";
  return f;
}

test("reconciled subscriptions require Complianz consent already recorded when the payment happened", async () => {
  for (const patch of [
    { meta_consent_source: "unknown" }, { meta_consent_recorded_at: null },
    { meta_consent_recorded_at: "invalid" },
    { meta_consent_recorded_at: new Date(Date.now() - 10_000).toISOString() },
  ]) {
    const f = subscriptionFixture();
    Object.assign(f.match, patch);
    assert.equal((await f.deliver()).skipped, 1, JSON.stringify(patch));
    assert.equal(f.outcomes[0].last_error_code, "subscription_consent_invalid");
    assert.deepEqual(f.identityReads, []);
    assert.deepEqual(f.requests, []);
  }
});

test("reconciled subscriptions reject stale or future payments and nonpositive values before reading identity", async () => {
  const now = Date.now();
  for (const [patch, code] of [
    [{ occurred_at: new Date(now - 7 * 86_400_000 - 1_000).toISOString() }, "subscription_time_invalid"],
    [{ occurred_at: new Date(now + 60_000).toISOString() }, "subscription_time_invalid"],
    [{ occurred_at: "invalid" }, "subscription_time_invalid"],
    [{ value_cents: 0 }, "subscription_value_invalid"],
    [{ value_cents: -1 }, "subscription_value_invalid"],
  ] as const) {
    const f = subscriptionFixture();
    f.match.meta_consent_recorded_at = new Date(now - 8 * 86_400_000).toISOString();
    Object.assign(f.row, patch);
    assert.equal((await f.deliver()).skipped, 1, JSON.stringify(patch));
    assert.equal(f.outcomes[0].last_error_code, code);
    assert.deepEqual(f.identityReads, []);
    assert.deepEqual(f.requests, []);
  }
});

test("Subscribe retries use the original payment time and ID until Meta acknowledges exactly one event", async () => {
  const f = subscriptionFixture([0, 2, 1]);
  for (const attempt of [1, 2, 3]) {
    f.row.attempt_count = attempt;
    f.row.lock_token = "lease-" + attempt;
    const result = await f.deliver();
    const accepted = attempt === 3;
    assert.equal(result.sent, accepted ? 1 : 0);
    assert.equal(result.retrying, accepted ? 0 : 1);
    const outcome = f.outcomes[attempt - 1];
    assert.equal(outcome.status, accepted ? "sent" : "retry_wait");
    assert.equal(outcome.last_error_code, accepted ? null : "subscription_not_acknowledged");
  }
  assert.equal(f.requests.length, 3);
  const first = f.requests[0];
  assert.equal(first.event_name, "Subscribe");
  assert.equal(first.event_id, hash(f.row.event_id));
  assert.ok(!JSON.stringify(first).includes(userId));
  assert.equal(first.event_time, Math.floor(Date.parse(f.row.occurred_at) / 1000));
  assert.equal(first.event_source_url, "https://app.example.invalid/dashboard?panel=abonnement");
  assert.equal((first.custom_data as Record<string, unknown>).value, f.row.value_cents / 100);
  assert.deepEqual(f.requests[1], first);
  assert.deepEqual(f.requests[2], first);
});

test("the historical webhook keeps its original deduplication key on retry", async () => {
  const f = subscriptionFixture();
  f.row.source = "stripe_webhook_invoice.paid";
  f.row.attempt_count = 2;
  assert.equal((await f.deliver()).sent, 1);
  assert.equal(f.requests[0].event_id, f.row.event_id);
});

test("reconciled subscriptions recheck consent on retry after an unsuccessful delivery", async () => {
  const f = subscriptionFixture([0, 1]);
  assert.equal((await f.deliver()).retrying, 1);
  const reads = f.identityReads.length;
  f.match.marketing_consent = false;
  f.row.attempt_count++;
  f.row.lock_token = "new-lease";
  assert.equal((await f.deliver()).skipped, 1);
  assert.equal(f.requests.length, 1);
  assert.equal(f.identityReads.length, reads);
});
