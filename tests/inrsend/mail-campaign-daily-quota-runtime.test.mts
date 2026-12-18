import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { getMailCampaignDeliveryConfig } from "../../lib/mailCampaignPacing.ts";

type Row = Record<string, unknown>;
function nativeFunctions<T>(file: string, names: string[], context: Row): T {
  const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true);
  const functions = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text));
  assert.equal(functions.length, names.length);
  const body = functions.map(node => node.getText(ast).replace(/^export\s+/, "")).join("\n");
  const compiled = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  return new Function(...Object.keys(context), compiled + "\nreturn {" + names.join(",") + "};")(...Object.values(context)) as T;
}

const base = getMailCampaignDeliveryConfig({} as NodeJS.ProcessEnv);
const { buildAdaptiveMailboxConfig } = nativeFunctions<{ buildAdaptiveMailboxConfig: typeof import("../../lib/mailboxReputation.ts").buildAdaptiveMailboxConfig }>(
  "lib/mailboxReputation.ts", ["clampConfig", "buildAdaptiveMailboxConfig"], { getMailCampaignDeliveryConfig: () => base },
);

test("established healthy Gmail, Microsoft and IMAP mailboxes share the 400 daily ceiling", () => {
  for (const provider of ["gmail", "microsoft", "imap"] as const) {
    const policy = buildAdaptiveMailboxConfig({ provider, base, healthStatus: "healthy", acceptedCount: 100 });
    assert.equal(policy.mode, "normal");
    assert.equal(policy.config.dailyLimit, 400);
    assert.deepEqual(policy.config, provider === "imap"
      ? { ...base, batchSize: 4, sendDelayMs: 12_000, batchPauseMs: 90_000, hourlyLimit: 100 }
      : base, "Only IMAP's former daily ceiling changes, preserving its existing slower cadence");
    const lower = buildAdaptiveMailboxConfig({ provider, base: { ...base, dailyLimit: 275 }, healthStatus: "healthy", acceptedCount: 100 });
    assert.equal(lower.config.dailyLimit, 275);
  }
});

test("warming, cautious and DNS-warning mailboxes retain their lower daily quotas", () => {
  for (const provider of ["gmail", "microsoft", "imap"] as const) {
    const warming = buildAdaptiveMailboxConfig({ provider, base, healthStatus: "warming", acceptedCount: 10 });
    assert.equal(warming.config.dailyLimit, 200);
    assert.equal(warming.config.hourlyLimit, 90);
    assert.equal(warming.config.batchSize, 3);
    const watch = buildAdaptiveMailboxConfig({ provider, base, healthStatus: "watch", acceptedCount: 100 });
    assert.equal(watch.config.dailyLimit, 150);
    assert.equal(watch.config.hourlyLimit, 60);
    assert.equal(watch.config.sendDelayMs, 20_000);
    assert.equal(watch.config.batchPauseMs, 180_000);
    const dns = buildAdaptiveMailboxConfig({ provider, base, healthStatus: "healthy", acceptedCount: 100,
      domainAudit: { email: "sender@example.test", domain: "example.test", customDomain: true, spf: "warning", dkim: "pass", dmarc: "warning", checkedAt: "2026-12-18T12:00:00Z", warnings: [] },
    });
    assert.equal(dns.config.dailyLimit, 180);
    assert.equal(dns.config.hourlyLimit, 75);
    assert.equal(dns.config.sendDelayMs, 15_000);
    assert.equal(dns.config.batchPauseMs, 120_000);
  }
});

test("the native dispatch state spreads 1000 recipients over 400, 400 and 200 without lifting hourly or batch limits", async () => {
  let now = Date.parse("2026-12-18T12:00:00Z");
  const sent: { campaignId: string; at: number }[] = [];
  const campaignIds = ["newsletter-a", "newsletter-b"];
  const clock = class extends Date { static now() { return now; } };
  const { evaluateCampaignDispatchState } = nativeFunctions<{ evaluateCampaignDispatchState: typeof import("../../lib/crmCampaigns.ts").evaluateCampaignDispatchState }>(
    "lib/crmCampaigns.ts", ["buildWaitingTurnMessage", "buildQuotaPauseMessage", "quotaResumeAt", "evaluateCampaignDispatchState"], {
      Date: clock,
      getMailCampaignDeliveryConfig: () => base,
      providerBatchLimit: () => 5,
      countOtherProcessingCampaigns: async () => 0,
      listRecentlyUpdatedCampaignIds: async (owner: string, integration: string) => {
        assert.equal(owner, "owner"); assert.equal(integration, "mailbox"); return campaignIds;
      },
      countSentRecipientsSince: async ({ campaignIds: selected, sinceIso }: { campaignIds: string[]; sinceIso: string }) =>
        sent.filter(row => selected.includes(row.campaignId) && row.at >= Date.parse(sinceIso)).length,
      findEarliestSentAtSince: async ({ campaignIds: selected, sinceIso }: { campaignIds: string[]; sinceIso: string }) => {
        const times = sent.filter(row => selected.includes(row.campaignId) && row.at >= Date.parse(sinceIso)).map(row => row.at);
        return times.length ? new Date(Math.min(...times)).toISOString() : null;
      },
    },
  );
  const windows: number[] = [];
  let remaining = 1000, hourlyPauses = 0, dailyPauses = 0;
  while (remaining > 0) {
    let acceptedInWindow = 0;
    for (let turn = 0; turn < 1000 && remaining > 0; turn++) {
      const state = await evaluateCampaignDispatchState({ userId: "owner", integrationId: "mailbox", config: base });
      assert.equal(state.dailyLimit, 400);
      assert.equal(state.hourlyLimit, 150);
      if (state.state === "paused") {
        assert.ok(state.resumeAt);
        assert.ok(Date.parse(state.resumeAt) > now);
        if (state.pauseReason === "daily_quota") {
          assert.equal(state.sentLastDay, 400);
          assert.equal(state.availableNow, 0);
          assert.equal(acceptedInWindow, 400);
          dailyPauses++;
          // A later cron may run after this first eligible retry. Wait until all
          // prior-window acceptances age out, then evaluate the real quota again.
          now = sent.at(-1)!.at + 24 * 60 * 60_000 + 10_000;
          break;
        }
        assert.equal(state.pauseReason, "hourly_quota");
        assert.equal(state.sentLastHour, 150);
        hourlyPauses++;
        now = Date.parse(state.resumeAt);
        continue;
      }
      assert.equal(state.state, "ready");
      assert.ok(state.availableNow > 0 && state.availableNow <= 5);
      const amount = Math.min(remaining, state.availableNow);
      for (let index = 0; index < amount; index++) sent.push({ campaignId: campaignIds[sent.length % 2], at: now + index * base.sendDelayMs });
      remaining -= amount;
      acceptedInWindow += amount;
      now += amount * base.sendDelayMs + base.batchPauseMs;
    }
    assert.ok(acceptedInWindow > 0);
    windows.push(acceptedInWindow);
  }
  assert.deepEqual(windows, [400, 400, 200]);
  assert.equal(dailyPauses, 2);
  assert.ok(hourlyPauses >= 4);
  assert.equal(sent.length, 1000);
  assert.equal(new Set(sent.map(row => row.campaignId)).size, 2, "The mailbox quota includes multiple campaigns together");
});
