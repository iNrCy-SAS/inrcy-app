import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { jsPDF } from "jspdf";
import ts from "typescript";
import { planExecutiveInsightCards } from "../../lib/inrstats/statsReportPdfLayout.ts";

function reportRuntime() {
  const handlers: Record<string, unknown> = {
    "node:fs": { readFileSync },
    "node:path": { join },
    "jspdf": { jsPDF },
    "@/lib/inrstats/statsReportPdfLayout": { planExecutiveInsightCards },
    "@/lib/aiGatewayClient": { hasAiGenerationCredentials: () => false },
  };
  const src = readFileSync("app/api/agent/actions/send-stats-report/route.ts", "utf8")
    + "\nexport { generateAiInsights, buildStatsEmail, createStatsPdf, sanitizeStatsInsightsForEdition };";
  const { outputText } = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const result = {};
  new Function("exports", "require", outputText)(result, (name: string) => handlers[name] ?? {});
  return result as {
    generateAiInsights(report: object, profile: object, accountId: string): Promise<{globalSummary: string, recommendations: string[], channelNotes: Record<string, string>}>;
    buildStatsEmail(args: object): { text: string, html: string, subject: string };
    createStatsPdf(report: object, insights: object, options: { automatic: boolean }): Buffer;
  };
}

test("Turkish iNr’Stats keeps the fallback, attachment and delivery message in the generation language", async () => {
  const runtime = reportRuntime();
  const report = {
    edition: "standard", periodDays: 30, language: "tr", proName: "İpek <Öz>", companyName: "Iğdır İĞŞış Çözüm",
    generatedAt: "2026-03-19T10:20:30Z", mail: null, badge: null,
    channels: [{ key: "facebook", label: "Facebook", opportunities: 20, capturedMonth: 3, estimatedValue: 400, connected: true, statsConnected: true }],
    totals: { connectedChannels: 1, statsConnectedChannels: 1, opportunities: 20, capturedLeadsMonth: 3, estimatedValue: 400 },
  };
  const insights = await runtime.generateAiInsights(report, { preferences: { language: "tr" } }, "test");
  assert.match(insights.globalSummary, /son 30 günde 1 kanalı/);
  assert.match(insights.channelNotes.facebook, /Talep/);
  assert.match(insights.recommendations[0], /paylaşın/);
  const email = runtime.buildStatsEmail({ report, insights, automatic: true, filename: "rapor.pdf" });
  assert.match(email.subject, /raporunuz/);
  assert.match(email.text, /Merhaba İpek/);
  assert.match(email.html, /lang="tr"/);
  assert.match(email.html, /İpek &lt;Öz&gt;/);
  assert.doesNotMatch(email.html, /Bonjour|Votre bilan|<Öz>/);
  const pdf = runtime.createStatsPdf(report, insights, { automatic: true }).toString("latin1");
  assert.match(pdf, /^%PDF/);
  assert.match(pdf, /\/ToUnicode/);
  for (const letter of "ıİğĞşŞ") {
    const hex = letter.charCodeAt(0).toString(16).padStart(4, "0");
    assert.match(pdf.toLowerCase(), new RegExp("<" + hex + ">"), letter);
  }
  const fr = await runtime.generateAiInsights({ ...report, language: "fr" }, { preferences: { language: "fr" } }, "test");
  assert.match(fr.globalSummary, /Sur les 30 derniers jours/);
});
