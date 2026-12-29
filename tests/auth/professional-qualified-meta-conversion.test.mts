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

function fixture(acknowledged = 1) {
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
  const db = {
    rpc: async (name: string) => {
      assert.equal(name, "claim_meta_conversion_events");
      return { data: [row] };
    },
    from: (table: string) => {
      assert.ok(["signup_attributions", "meta_conversion_events"].includes(table));
      const q = {
        eq: () => q,
        select: () => q,
        update: (patch: typeof outcomes[number]) => {
          if (table === "meta_conversion_events") outcomes.push(patch);
          return q;
        },
        not: () => q,
        lte: async () => ({ error: null }),
        maybeSingle: async () => ({ data: table === "signup_attributions" ? match : { id: row.id } }),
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
        return Response.json({ events_received: acknowledged });
      },
    );
    return exports;
  }
  deps["@/lib/metaConversionsApi"] = load(transport);
  const api = load(worker) as Worker;
  const deliver = () => api.processMetaConversionEvents({ limit: 1 });
  return { api, match, row, outcomes, requests, deliver };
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
