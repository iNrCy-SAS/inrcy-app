import assert from "node:assert/strict";
import test from "node:test";
import { buildInrAgentEditorialPlan } from "../../lib/inrAgentEditorialPlanning.ts";
import {
  automationSettingsToDbRow,
  sanitizeInrAgentAutomationSettings,
  type InrAgentAutomationSettings,
} from "../../lib/inrAgentSettings.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const load = runtimeModules({
  "@/lib/supabaseAdmin": {},
  "@/lib/boosterGenerationContext": {},
  "@/lib/inrAgentPublicationIdeaLifecycle": {},
  "@/lib/inrAgentPublicationOptionAccessServer": {},
  "@/lib/inrAgentAdminPublishServer": {},
  "@/lib/inrAgentValidationEmailDelivery": {},
  "@/lib/notificationWriter": {},
  "@/lib/inrAgentEditorialGenerationLease": {},
  "@/lib/dashboardEditionServer": {},
  "@/lib/cronAuth": {},
  "@/lib/userFacingErrors": {},
});
const { analyzeInrAgentEditorialPlanChange, inrAgentAutomationFromEditorialRow } =
  load<typeof import("../../lib/inrAgentEditorialPlanServer.ts")>("lib/inrAgentEditorialPlanServer.ts");

const now = new Date("2031-02-01T00:00:00Z");
const timezone = "Europe/Paris";
const single = { singleImage: 100, carousel3: 0, carousel5: 0, video8s: 0, imageBank: 0, librarySingle: 0, libraryVideo: 0 };

function settings(changes: Partial<InrAgentAutomationSettings> = {}) {
  return sanitizeInrAgentAutomationSettings("publish", {
    enabled: true, frequency: "daily", planningHorizonDays: 7, allowedChannels: ["facebook"],
    publicationMediaMix: single, ...changes,
  });
}

function plan(automation: InrAgentAutomationSettings) {
  return buildInrAgentEditorialPlan({ automation, timezone, now });
}

function prepared(automation: InrAgentAutomationSettings) {
  return plan(automation).map(slot => ({
    id: slot.slotKey, status: "prepared", scheduled_for: slot.scheduledFor,
    metadata: { editorialPlan: true }, payload: { editorialPlan: { ...slot, state: "ready" } },
  }));
}

function preview(
  currentAutomation: InrAgentAutomationSettings,
  nextAutomation: InrAgentAutomationSettings,
  confirmPublicationSettings = false,
  rows = prepared(currentAutomation),
) {
  const query = {
    select() { return this; }, eq() { return this; }, gte() { return this; }, order() { return this; },
    async limit() { return { data: rows, error: null }; },
  };
  return analyzeInrAgentEditorialPlanChange({
    supabase: { from: () => query }, userId: "tenant", currentAutomation, nextAutomation,
    currentTimezone: timezone, nextTimezone: timezone, confirmPublicationSettings, now,
  });
}

test("a horizon-only edit previews added or removed days without charging for the overlap", async () => {
  const week = settings(), month = settings({ planningHorizonDays: 30 });
  const longer = await preview(week, month);
  assert.equal(longer.requiresConfirmation, true);
  assert.equal(longer.affectedPublications, 0);
  assert.equal(longer.requiredImages, 23);
  const shorter = await preview(month, week);
  assert.equal(shorter.requiresConfirmation, true);
  assert.equal(shorter.affectedPublications, 23);
  assert.equal(shorter.lostImages, 23);
  assert.equal(shorter.requiredImages, 0);
});

test("a publication form edit protects the last scheduled slot even with no regeneration", async () => {
  const current = settings();
  const next = settings({ validationMode: "admin_automatic_publish" });
  assert.equal((await preview(current, next)).requiresConfirmation, false);
  const rows = prepared(current);
  const result = await preview(current, next, true, rows);
  assert.equal(result.requiresConfirmation, true);
  assert.equal(result.protectedUntil, new Date(Date.parse(rows.at(-1)!.scheduled_for) + 1_000).toISOString());
  assert.equal(result.affectedPublications, 0);
  assert.equal(result.requiredImages + result.requiredVideos + result.lostImages + result.lostVideos, 0);
});

test("a first publication form save previews the next plan and its quotas without making up a cutover", async () => {
  const current = settings({ enabled: false });
  const next = settings({ publicationMediaMix: { ...single, singleImage: 0, video8s: 100 } });
  assert.equal((await preview(current, next)).requiresConfirmation, false);
  const ignored = prepared(next);
  ignored[0].metadata.editorialPlan = false;
  for (const row of ignored.slice(1)) row.status = "cancelled";
  const result = await preview(current, next, true, ignored);
  assert.equal(result.requiresConfirmation, true);
  assert.equal(result.protectedUntil, null);
  assert.equal(result.affectedPublications, 0);
  assert.equal(result.requiredVideos, 7);
  assert.equal(result.requiredVideoSeconds, 56);
  const paused = await preview(current, current, true);
  assert.equal(paused.requiresConfirmation, true);
  assert.equal(paused.protectedUntil, null);
  assert.equal(paused.requiredImages + paused.requiredVideos, 0);
});

test("explicit reference revisions survive persistence and only invalidate generated media", async () => {
  const mix = { singleImage: 20, carousel3: 10, carousel5: 10, video8s: 10, imageBank: 20, librarySingle: 20, libraryVideo: 10 };
  const base = settings({ planningHorizonDays: 30, publicationMediaMix: mix });
  const legacy = settings({ ...base, metadata: { mediaGenerationReferences: {
    version: 1, authorized: true, items: [{ id: "00000000-0000-0000-0000-000000000001", role: "product", usage: "required" }],
  } } });
  assert.deepEqual(plan(legacy), plan(base), "pre-existing references alone preserve every historical signature");
  const revised = settings({ ...legacy, metadata: { ...legacy.metadata, editorialMediaReferencesRevision: "ab".repeat(12) } });
  const reloaded = inrAgentAutomationFromEditorialRow(automationSettingsToDbRow("tenant", "publish", revised));
  assert.deepEqual(plan(reloaded), plan(revised));
  const before = plan(legacy), after = plan(reloaded);
  assert.deepEqual(new Set(before.map(slot => slot.mediaChoice)), new Set(Object.keys(mix)));
  const generated = before.filter(slot => !["libraryVideo", "librarySingle", "imageBank"].includes(slot.mediaChoice!));
  for (const [index, slot] of before.entries()) {
    if (generated.includes(slot)) assert.notEqual(after[index].criteriaSignature, slot.criteriaSignature);
    else assert.deepEqual(after[index], slot);
  }
  const result = await preview(legacy, reloaded, true);
  assert.equal(result.affectedPublications, generated.length);
  assert.equal(result.requiredImages, generated.reduce((total, slot) => total + slot.imageCount, 0));
  assert.equal(result.requiredVideoSeconds, generated.filter(slot => slot.mediaKind === "video").length * 8);
  assert.equal(result.lostImages, result.requiredImages);
  assert.equal(result.lostVideos, result.requiredVideos);
  assert.equal((await preview(reloaded, revised, true)).affectedPublications, 0);
});

test("a changed reference cannot requeue validated, refused or manually scheduled publications", async () => {
  const current = settings();
  const next = settings({ metadata: { editorialMediaReferencesRevision: "12".repeat(12) } });
  const rows = prepared(current);
  rows[0].status = "validated";
  rows[1].status = "refused";
  rows[2].status = "scheduled";
  const result = await preview(current, next, true, rows);
  assert.equal(result.affectedPublications, 4);
  assert.equal(result.generatedPublications, 4);
  assert.equal(result.requiredImages, 4);
});
