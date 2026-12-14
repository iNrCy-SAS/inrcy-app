import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
import { sanitizeInrAgentAutomationSettings } from "../../lib/inrAgentSettings.ts";
import { buildInrAgentEditorialPlan } from "../../lib/inrAgentEditorialPlanning.ts";
import type { InrAgentPublicationMediaChoice } from "../../lib/inrAgentPublicationMediaMix.ts";

const load = runtimeModules({
  "@/lib/supabaseAdmin": { supabaseAdmin: {} },
  "@/lib/boosterPublishGeneration": {},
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
const { prepareInrAgentEditorialIdea } = load<typeof import("../../lib/inrAgentPublicationEditorialService.ts")>("lib/inrAgentPublicationEditorialService.ts");
const { normalizeEditorialPlan } = load<typeof import("../../lib/inrAgentPublicationPreparationPolicy.ts")>("lib/inrAgentPublicationPreparationPolicy.ts");
const { analyzeInrAgentEditorialPlanChange } = load<typeof import("../../lib/inrAgentEditorialPlanServer.ts")>("lib/inrAgentEditorialPlanServer.ts");

const now = new Date("2031-02-01T00:00:00.000Z"), timezone = "Europe/Paris";
const settings = (choice: InrAgentPublicationMediaChoice) => sanitizeInrAgentAutomationSettings("publish", {
  enabled: true, frequency: "daily", allowedChannels: ["facebook", "youtube", "dailymotion"], allowedThemes: ["conseils"],
  metadata: { publicationIdeas: ["Offre du mois"] },
  publicationMediaMix: { singleImage: 0, carousel3: 0, carousel5: 0, video8s: 0, imageBank: 0,
    librarySingle: 0, libraryVideo: 0, [choice]: 100 },
});
const plan = (choice: InrAgentPublicationMediaChoice) => buildInrAgentEditorialPlan({ automation: settings(choice), now, timezone });

test("original imports preserve eligible channels and use the medium as subject for immediate and planned posts", async () => {
  for (const mediaChoice of ["librarySingle", "libraryVideo"] as const) {
    const automation = settings(mediaChoice);
    const slots = plan(mediaChoice);
    assert.ok(slots.length > 0);
    for (const slot of slots) {
      assert.equal(slot.mediaChoice, mediaChoice);
      assert.equal(slot.videoDurationSeconds, undefined);
      assert.deepEqual(slot.channels, mediaChoice === "librarySingle" ? ["facebook", "inr_search"] : automation.allowedChannels);
      const stale = { ...slot, videoDurationSeconds: 8, focus: { source: "professional_idea", subject: "Offre du mois" } };
      const normalized = normalizeEditorialPlan(stale);
      assert.equal(normalized?.mediaChoice, mediaChoice);
      assert.equal(normalized?.videoDurationSeconds, undefined);
      assert.equal(normalized?.focus, undefined);
      assert.equal(normalizeEditorialPlan({ ...stale, mediaKind: mediaChoice === "librarySingle" ? "video" : "image" }), null);
    }
    for (const editorialTarget of [null, { id: "action", payload: {}, metadata: {}, plan: slots[0] }]) {
      const result = await prepareInrAgentEditorialIdea({
        context: { accountId: "tenant", actorAuthUserId: "owner", isCron: !!editorialTarget },
        editorialTarget, mediaChoice, automation, storedAgentTone: "professional",
        business: null, profile: null, recentPublications: [], earlierEditorialAngles: [],
      });
      assert.ok(result.ok);
      assert.equal(result.agentTheme, automation.allowedThemes[0]);
      assert.equal(result.runtimeFocus, null);
      assert.equal(result.idea, "");
      assert.equal(result.reservedInstantIdea, false);
    }
  }
});

test("replanning imported media does not estimate any lost or required generation credits", async () => {
  async function change(before: InrAgentPublicationMediaChoice, after: InrAgentPublicationMediaChoice) {
    const first = plan(before)[0];
    const query = {
      select() { return this; }, eq() { return this; }, gte() { return this; }, order() { return this; },
      async limit() { return { data: [{
        id: "action", status: "prepared", scheduled_for: first.scheduledFor,
        metadata: { editorialPlan: true, editorialState: "ready" }, payload: { editorialPlan: { ...first, state: "ready" } },
      }], error: null }; },
    };
    return analyzeInrAgentEditorialPlanChange({
      supabase: { from: () => query }, userId: "tenant", currentAutomation: settings(before), nextAutomation: settings(after),
      currentTimezone: timezone, nextTimezone: timezone, now,
    });
  }
  for (const [from, to] of [["librarySingle", "libraryVideo"], ["libraryVideo", "librarySingle"]] as const) {
    const impact = await change(from, to);
    assert.equal(impact.affectedPublications, 1);
    assert.equal(impact.generatedPublications, 1);
    assert.deepEqual([impact.lostImages, impact.lostVideos, impact.requiredImages, impact.requiredVideos, impact.requiredVideoSeconds], [0, 0, 0, 0, 0]);
  }
  const generated = await change("libraryVideo", "video8s");
  assert.equal(generated.requiredVideos, plan("video8s").length);
  assert.equal(generated.requiredVideoSeconds, generated.requiredVideos * 8);
  assert.equal((await change("video8s", "librarySingle")).lostVideos, 1);
});
