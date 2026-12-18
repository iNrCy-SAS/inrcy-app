import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { normalizeCampaignRecipients } from "../../lib/crmRecipients.ts";
import { getMailCampaignDeliveryConfig } from "../../lib/mailCampaignPacing.ts";

type Row = Record<string, unknown>;
const userId = "campaign-owner", accountId = "connected-mailbox", campaignId = "new-campaign";
const code = ts.transpileModule(readFileSync(new URL("../../app/api/crm/campaigns/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function harness(options: { paused?: boolean; rateLimited?: boolean; legacyMaximum?: string; suppressed?: string[] } = {}) {
  const config = getMailCampaignDeliveryConfig({} as NodeJS.ProcessEnv);
  const inserted: Row[] = [], recipientBatches: Row[][] = [], rateLimits: Row[] = [], completions: Row[] = [];
  let dispatchChecks = 0, integrationReads = 0, duplicateChecks = 0;
  const supabase = {
    from(table: string) {
      if (table === "integrations") {
        integrationReads++;
        const filters: Row = {};
        const query = {
          select: () => query,
          eq: (key: string, value: unknown) => { filters[key] = value; return query; },
          maybeSingle: async () => {
            assert.equal(filters.user_id, userId);
            assert.equal(filters.id, accountId);
            assert.equal(filters.category, "mail");
            assert.equal(filters.status, "connected");
            return { data: { id: accountId, provider: "gmail", account_email: "sender@example.test", settings: {} }, error: null };
          },
        };
        return query;
      }
      if (table === "mail_campaigns") return {
        insert(payload: Row) {
          inserted.push(payload);
          return { select: () => ({ single: async () => ({ data: { id: campaignId, status: payload.status }, error: null }) }) };
        },
      };
      if (table === "mail_campaign_recipients") return {
        async upsert(rows: Row[], settings: Row) {
          assert.ok(rows.length <= 500, "Database inserts remain bounded independently of campaign size");
          assert.equal(settings.onConflict, "dispatch_key");
          assert.equal(settings.ignoreDuplicates, true);
          assert.ok(rows.every(row => row.user_id === userId && row.campaign_id === campaignId && row.status === "queued"));
          recipientBatches.push(rows);
          return { error: null };
        },
      };
      throw new Error("Unexpected campaign table " + table);
    },
  };
  const dependencies: Record<string, unknown> = {
    "next/server": { NextResponse: { json: Response.json } },
    "@/lib/crmCampaigns": { evaluateCampaignDispatchState: async ({ config: received }: { config: unknown }) => {
      assert.deepEqual(received, config); dispatchChecks++;
      return options.paused
        ? { state: "paused", reason: "Mailbox daily budget reached", pauseReason: "daily_limit", resumeAt: "2026-12-19T00:00:00Z", availableNow: 0 }
        : { state: "ready", reason: null, pauseReason: null, resumeAt: null, availableNow: 5 };
    } },
    "@/lib/mailCampaignPacing": { getMailCampaignDeliveryConfig: () => config },
    "@/lib/mailCampaignReport": { estimateCampaignDurationMs: () => 60_000 },
    "@/lib/mailboxReputation": { resolveMailboxReputationPolicy: async () => ({ config, blocked: false, mode: "safe", healthStatus: "healthy", domainAudit: null }) },
    "@/lib/inrsend/commercialMailAccess": { commercialMailDenied: async () => null },
    "@/lib/requireUser": { requireUser: async () => ({ supabase, user: { id: userId }, activeUserId: userId, authUserId: userId, errorResponse: null }) },
    "@/lib/cronAuth": { isAuthorizedCronRequest: () => false, getCronUserIdFromRequest: () => "" },
    "@/lib/crmRecipients": { normalizeCampaignRecipients },
    "@/lib/mailSuppression": { fetchSuppressedEmailsByUser: async () => new Map((options.suppressed || []).map(email => [email, { reason: "opt_out" }])) },
    "@/lib/mailEncoding": { normalizeMailSubject: (value: string) => value },
    "@/lib/connectionVersions": { mailConnectionKind: () => "gmail", getConnectionDisplayStatus: () => "connected" },
    "@/lib/rateLimit": { enforceRateLimit: async (value: Row) => { rateLimits.push(value); return options.rateLimited ? Response.json({ error: "Rate limited" }, { status: 429 }) : null; } },
    "@/lib/inrsend/historyFiles": { inferInrSendFileRole: () => "other", saveInrSendHistoryFiles: async () => {} },
    "@/lib/mailAttachmentRefs": { parseMailAttachmentRefs: () => [] },
    "@/lib/mailBody": { prepareRichMailBody: (text: string, html: string) => ({ text, html }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: supabase },
    "@/lib/scheduledCampaignDedupe": { findSimilarUpcomingScheduledCampaign: async () => { duplicateChecks++; return { duplicate: false }; } },
    "@/lib/executionIdempotency": {
      cleanExecutionIdempotencyKey: (value: unknown) => String(value || ""),
      acquireExecutionIdempotencyLock: async () => ({ state: "acquired", lock: { id: "execution-lock" } }),
      completeExecutionIdempotencyLock: async (value: Row) => completions.push(value),
      failExecutionIdempotencyLock: async () => { assert.fail("A valid campaign must not fail its idempotency lock"); },
    },
    "@/lib/observability/withApi": { withApi: (handler: unknown) => handler },
    "@/lib/userFacingErrors": { getSimpleFrenchErrorMessage: (_error: unknown, fallback: string) => fallback },
  };
  const runtimeModule = { exports: {} as { POST: (request: Request) => Promise<Response> } };
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, {
    Date, Response, URL, Map, Set, process: { env: { CRM_CAMPAIGN_MAX_RECIPIENTS: options.legacyMaximum ?? "300" } },
    fetch: () => { throw new Error("Creating a campaign must not send a provider email"); },
  })((name: string) => { assert.ok(Object.hasOwn(dependencies, name), name); return dependencies[name]; }, runtimeModule, runtimeModule.exports);
  return {
    inserted, recipientBatches, config, rateLimits, completions,
    dispatchChecks: () => dispatchChecks, integrationReads: () => integrationReads, duplicateChecks: () => duplicateChecks,
    create: (recipients: unknown[]) => runtimeModule.exports.POST(new Request("https://app.test/api/crm/campaigns", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId, subject: "Actualités", text: "Notre nouvelle campagne", recipients, idempotencyKey: "valid-campaign" }) })),
  };
}

for (const count of [500, 1000]) test(`a campaign queues ${count} recipients despite the legacy 300-recipient environment setting`, async () => {
  const h = harness();
  const recipients = Array.from({ length: count }, (_, index) => ({ email: `contact-${index}@example.test` }));
  const response = await h.create(recipients), result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.queued, count);
  assert.equal(result.queuedForBackgroundDispatch, true);
  assert.equal(h.inserted[0].total_count, count);
  assert.equal(h.inserted[0].queued_count, count);
  assert.equal(h.recipientBatches.flat().length, count);
  assert.deepEqual(h.recipientBatches.map(batch => batch.length), count === 1000 ? [500, 500] : [500]);
  assert.equal(new Set(h.recipientBatches.flat().map(row => row.dispatch_key)).size, count);
  assert.equal(h.dispatchChecks(), 1);
  assert.equal(h.duplicateChecks(), 1);
  assert.equal(h.completions.length, 1);
  assert.equal(result.batchSize, h.config.batchSize);
  assert.equal(result.hourlyLimit, h.config.hourlyLimit);
  assert.equal(result.dailyLimit, h.config.dailyLimit);
  assert.equal(result.dailyLimit, 400);
  assert.equal(h.rateLimits[0].limit, 10);
});

test("large campaigns still exclude duplicates, invalid addresses and unsubscribed recipients", async () => {
  const h = harness({ legacyMaximum: "10", suppressed: ["contact-0@example.test"] });
  const recipients = Array.from({ length: 501 }, (_, index) => `contact-${index}@example.test`);
  const response = await h.create([...recipients, "CONTACT-1@example.test", "adresse-invalide"]), result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.queued, 500);
  assert.equal(result.blockedDuplicates, 1);
  assert.equal(result.ignoredInvalid, 1);
  assert.equal(result.blockedOptOut, 1);
  assert.ok(h.recipientBatches.flat().every(row => row.email !== "contact-0@example.test"));
});

test("a larger campaign still enters the existing mailbox pause with a resume date", async () => {
  const h = harness({ paused: true });
  const response = await h.create(Array.from({ length: 1000 }, (_, index) => `contact-${index}@example.test`)), result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.queued, 1000);
  assert.equal(result.campaignStatus, "paused");
  assert.equal(result.resumeAt, "2026-12-19T00:00:00Z");
  assert.equal(h.inserted[0].pause_reason, "daily_limit");
  assert.equal(h.inserted[0].resume_at, result.resumeAt);
});

test("recipient validation and campaign-creation rate limits still run before any database insert", async () => {
  for (const [options, expected, recipients] of [[{}, 400, ["invalid"]], [{ rateLimited: true }, 429, ["valid@example.test"]]] as const) {
    const h = harness(options), response = await h.create([...recipients]);
    assert.equal(response.status, expected);
    assert.equal(h.inserted.length, 0);
    assert.equal(h.integrationReads(), 0);
  }
});
