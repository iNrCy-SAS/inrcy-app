import assert from "node:assert/strict";
import test from "node:test";
import { automationSettingsToDbRow, sanitizeInrAgentAutomationSettings, type InrAgentFrequency } from "../../lib/inrAgentSettings.ts";
import { normalizeInrAgentWeeklyScheduleSlots } from "../../lib/inrAgentDailySchedule.ts";
import { effectiveInrAgentMonthDays, inrAgentMonthlyScheduleTimesForDate, normalizeInrAgentMonthScheduleSlots } from "../../lib/inrAgentMonthSchedule.ts";
import { buildInrAgentEditorialPlan, getInrAgentEditorialPlanSignatures } from "../../lib/inrAgentEditorialPlanning.ts";
import { getInrAgentPublicationOptionAccess, isInrAgentPublicationSettingAllowed, requestedInrAgentAdminOptions } from "../../lib/inrAgentAdminPublishPolicy.ts";

const publish = (frequency: InrAgentFrequency = "weekly", count: 1 | 2 | 3 = 1, metadata: Record<string, unknown> = {}) => sanitizeInrAgentAutomationSettings("publish", {
  enabled: true, frequency, dayOfWeek: 1, time: "09:00", publicationsPerDay: count,
  allowedChannels: ["facebook"], allowedThemes: ["conseils"], metadata,
});

test("the daily count defaults to one, persists without a schema change, and cannot activate other modules", () => {
  const legacy = sanitizeInrAgentAutomationSettings("publish", { metadata: {} });
  assert.equal(legacy.publicationsPerDay, 1);
  for (const count of [2, 3] as const) {
    const restored = sanitizeInrAgentAutomationSettings("publish", { metadata: { publicationsPerDay: count } });
    assert.equal(restored.publicationsPerDay, count);
    assert.equal(automationSettingsToDbRow("account", "publish", restored).metadata.publicationsPerDay, count);
  }
  for (const count of [0, -1, 4, "3", null, {}, Infinity])
    assert.equal(sanitizeInrAgentAutomationSettings("publish", { metadata: { publicationsPerDay: count } }).publicationsPerDay, 1);
  for (const key of ["grow", "loyalty", "stats"] as const)
    assert.equal(sanitizeInrAgentAutomationSettings(key, { metadata: { publicationsPerDay: 3 } }).metadata.publicationsPerDay, undefined);
});

test("a publishing day receives exactly N distinct hours while frequency still selects distinct days", () => {
  const raw = [{ dayOfWeek: 1, time: "08:00" }, { dayOfWeek: 1, time: "08:00" }, { dayOfWeek: 1, time: "12:30" },
    { dayOfWeek: 4, time: "10:00" }, { dayOfWeek: 4, time: "18:00" }, { dayOfWeek: 6, time: "22:00" }];
  for (const count of [1, 2, 3] as const) {
    const slots = normalizeInrAgentWeeklyScheduleSlots(raw, "twice_weekly", 1, "09:00", count);
    assert.deepEqual([...new Set(slots.map(slot => slot.dayOfWeek))], [1, 4]);
    assert.equal(slots.length, 2 * count);
    for (const day of [1, 4]) assert.equal(new Set(slots.filter(slot => slot.dayOfWeek === day).map(slot => slot.time)).size, count);
  }
  const one = normalizeInrAgentWeeklyScheduleSlots(raw, "weekly", 1, "09:00", 1);
  assert.deepEqual(one, [{ dayOfWeek: 1, time: "08:00" }], "extra times never bypass the effective one-publication limit");
});

test("monthly hours are grouped by requested date and keep February dates distinct", () => {
  const slots = normalizeInrAgentMonthScheduleSlots([{ day: 30, time: "08:00" }, { day: 30, time: "12:00" }, { day: 31, time: "10:00" }, { day: 31, time: "18:00" }], "biweekly", "09:00", 2);
  assert.deepEqual(effectiveInrAgentMonthDays(2027, 2, [30, 31]), [27, 28]);
  assert.deepEqual(inrAgentMonthlyScheduleTimesForDate({ year: 2027, month: 2, day: 27 }, slots), ["08:00", "12:00"]);
  assert.deepEqual(inrAgentMonthlyScheduleTimesForDate({ year: 2027, month: 2, day: 28 }, slots), ["10:00", "18:00"]);
  assert.equal(normalizeInrAgentMonthScheduleSlots(slots, "biweekly", "09:00", 1).length, 2);
});

test("daily, weekly and monthly plans produce each configured local hour once, deterministically", () => {
  const now = new Date("2027-01-03T00:00:00Z");
  for (const frequency of ["daily", "weekly", "twice_weekly", "three_times_weekly", "five_times_weekly", "monthly", "biweekly", "three_times_monthly"] as const) {
    const base = publish(frequency, 1);
    const baseline = buildInrAgentEditorialPlan({ automation: base, timezone: "Europe/Paris", now, horizonDays: 30 });
    for (const count of [2, 3] as const) {
      const automation = publish(frequency, count);
      const args = { automation, timezone: "Europe/Paris", now, horizonDays: 30 };
      const plan = buildInrAgentEditorialPlan(args);
      assert.equal(plan.length, baseline.length * count, `${frequency}/${count}`);
      assert.equal(new Set(plan.map(slot => slot.slotKey)).size, plan.length);
      assert.deepEqual(buildInrAgentEditorialPlan(args), plan, "rebuilding cannot create duplicate keys or shift media");
      assert.notEqual(getInrAgentEditorialPlanSignatures(args).scheduleSignature, getInrAgentEditorialPlanSignatures({ ...args, automation: base }).scheduleSignature);
    }
  }
});

test("count one preserves legacy signatures; extra ignored hours do not change its effective plan", () => {
  const automation = publish("weekly", 1, { scheduleSlots: [{ dayOfWeek: 2, time: "11:00" }] });
  const expected = [true, "weekly", [{ dayOfWeek: 2, time: "11:00" }], [], [], "Europe/Paris"].map(value => JSON.stringify(value)).join("|");
  assert.equal(getInrAgentEditorialPlanSignatures({ automation, timezone: "Europe/Paris" }).scheduleSignature, expected);
  const extra = publish("weekly", 1, { scheduleSlots: [{ dayOfWeek: 2, time: "11:00" }, { dayOfWeek: 2, time: "16:00" }] });
  assert.equal(getInrAgentEditorialPlanSignatures({ automation: extra, timezone: "Europe/Paris" }).scheduleSignature, expected);
});

test("spring gaps and autumn ambiguity never shift or duplicate another configured local hour", () => {
  const automation = publish("weekly", 3, { scheduleSlots: [{ dayOfWeek: 0, time: "02:30" }, { dayOfWeek: 0, time: "09:00" }, { dayOfWeek: 0, time: "18:00" }] });
  for (const date of ["2027-03-28T00:00:00Z", "2027-10-31T00:00:00Z"]) {
    const plan = buildInrAgentEditorialPlan({ automation, timezone: "Europe/Paris", now: new Date(date), horizonDays: 7 });
    const today = plan.filter(slot => slot.scheduledFor.slice(0, 10) === date.slice(0, 10));
    assert.equal(today.length, 2);
    assert.equal(new Set(today.map(slot => slot.scheduledFor)).size, 2);
    assert.deepEqual(today.map(slot => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date(slot.scheduledFor))), ["09:00", "18:00"]);
  }
});

test("Premium grants two daily publications and only an explicit paid maximum can grant three", () => {
  for (const count of [2, 3] as const) for (const storage of [{ publicationsPerDay: count }, { metadata: { publicationsPerDay: count } }]) {
    const automation = { frequency: "weekly", validationMode: "notify_before_validation", ...storage };
    assert.equal(requestedInrAgentAdminOptions({ automations: { publish: automation } }).highFrequency, false, 'the daily count is independent from publishing-day frequency');
    assert.equal(requestedInrAgentAdminOptions({ automations: { grow: automation } }).invalidModule, true);
    for (const edition of ["basic", "standard", "premium"] as const)
      assert.equal(isInrAgentPublicationSettingAllowed(automation, getInrAgentPublicationOptionAccess(edition, false)), edition === "premium" && count === 2);
    assert.equal(isInrAgentPublicationSettingAllowed(automation, getInrAgentPublicationOptionAccess("basic", true)), count === 2);
    assert.equal(isInrAgentPublicationSettingAllowed(automation, { highFrequency: true, automaticPublish: true }), count === 2, 'old clients cannot infer the paid option');
    assert.equal(isInrAgentPublicationSettingAllowed(automation, { highFrequency: true, automaticPublish: true, maxPublicationsPerDay: 3 }), true);
  }
});
