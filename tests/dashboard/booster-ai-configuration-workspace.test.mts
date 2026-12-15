import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

const publishModal = read("app/dashboard/booster/publier/PublishModal.tsx");
const overlay = read("app/dashboard/personnalisation/PersonalizationOverlay.tsx");
const workspace = read("app/dashboard/personnalisation/PersonalizationWorkspace.tsx");

test("Booster and every composer use the same full-screen personalization workspace", () => {
  for (const file of [
    "booster/publier/PublishModal.tsx", "mails/MailboxClient.tsx", "fideliser/page.tsx",
    "propulser/page.tsx", "e-reputation/EReputationReviewsClient.tsx",
  ]) {
    const host = read("app/dashboard/" + file);
    assert.match(host, /<PersonalizationOverlay[\s\S]*?onClose=\{\(\) => setPersonalizationOpen\(false\)\}/, file);
    assert.doesNotMatch(host, /PublishAiConfigurationDrawer|AiConfigurationIcon/, file);
  }
  assert.match(read("app/dashboard/personnalisation/page.tsx"), /<PersonalizationWorkspace/);
  assert.match(overlay, /<PersonalizationWorkspace onClose=\{onClose\}/);
  assert.match(overlay, /startSection = "communication"/);
  assert.match(overlay, /createPortal\(/);
  assert.match(overlay, /role="dialog"/);
  assert.match(overlay, /aria-modal="true"/);
  assert.match(overlay, /position: "fixed"/);
  assert.match(overlay, /window\.visualViewport\?\.height/);
  assert.match(overlay, /height: viewportHeight/);
  assert.match(overlay, /overflowY: "auto"/);
  assert.match(workspace, /<DashboardWorkspaceHeader/);
  assert.match(workspace, /<AiConfigurationContent[\s\S]*?workspaceMode/);
  assert.match(workspace, /<AiMemoryContent[\s\S]*?workspaceMode/);
});

test("the full-screen workspace explicitly returns to the mounted Booster context", () => {
  assert.match(publishModal, /returnLabel=\{i18nT\("retour_dans_booster_publier"\)\}/);
  assert.match(publishModal, /inrcy:open-personalization/);
  assert.match(workspace, /if \(onClose\) void confirmExit\(\)/);
  assert.match(workspace, /onConfirmExit: onClose/);
  assert.match(workspace, /onUnsavedChange=\{setCompanyDirty\}/);
  assert.match(workspace, /onUnsavedChange=\{setCommunicationDirty\}/);
  assert.match(workspace, /shouldBlock: companyDirty \|\| communicationDirty \|\| voiceBusy/);
  assert.match(workspace, /if \(!onClose\) \{[\s\S]*window\.history\.replaceState/);
  assert.match(workspace, /exclusiveBack: Boolean\(onClose\)/);
});

test("personalization restores focus and keeps the editor underneath stationary", () => {
  assert.match(overlay, /previousFocusRef\.current\?\.focus/);
  assert.match(overlay, /document\.body\.style\.overflow = previousOverflow/);
  assert.match(overlay, /#inrcy-dialog-title, #business-dna-schedule-title/);
  assert.match(workspace, /event\.key !== "Escape"/);
  assert.match(workspace, /event\.stopPropagation\(\)/);
  assert.match(overlay, /event\.key !== "Tab"/);
  assert.match(overlay, /getFocusableElements\(workspace\)/);
});

test("the preferred engine is scoped to the same account and a late read cannot override a new preference", () => {
  assert.match(publishModal, /readAccountCacheValue\(AI_CONFIGURATION_STORAGE_KEY, accountId\)/);
  assert.doesNotMatch(publishModal, /localStorage\.getItem\(AI_CONFIGURATION_STORAGE_KEY/);
  assert.match(publishModal, /!updatedWhileLoading && data\?\.ai_preferred_engine/);
  assert.match(publishModal, /updatedWhileLoading = true;[\s\S]*applyIfActive\(detail\.aiPreferredEngine\)/);
});

test("every Booster catalogue exposes the explicit return label", () => {
  for (const locale of [
    "fr-FR",
    "en-GB",
    "es-ES",
    "it-IT",
    "de-DE",
    "nl-NL",
    "pt-PT",
    "th-TH",
    "zh-CN",
    "tr-TR",
  ]) {
    const catalogue = JSON.parse(read(`messages/${locale}/booster.json`));
    assert.equal(
      typeof catalogue.retour_dans_booster_publier,
      "string",
      `${locale}.retour_dans_booster_publier`,
    );
    assert.ok(catalogue.retour_dans_booster_publier.trim().length > 0);
  }
});
