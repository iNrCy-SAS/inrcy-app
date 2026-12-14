import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const publishModal = readFileSync("app/dashboard/booster/publier/PublishModal.tsx", "utf8");
const creationPanel = readFileSync("app/dashboard/booster/publier/components/PublishCreationModePanel.tsx", "utf8");
const channelSelector = readFileSync("app/dashboard/booster/publier/components/PublishChannelSelector.tsx", "utf8");
const mailboxClient = readFileSync("app/dashboard/mails/MailboxClient.tsx", "utf8");

test("manual mode keeps real image and video file inputs mounted", () => {
  assert.match(publishModal, /creationMode !== "ai"/);
  assert.match(publishModal, /ref=\{fileInputRef\}[\s\S]*accept=\{BOOSTER_IMAGE_ACCEPT\}/);
  assert.match(publishModal, /ref=\{videoInputRef\}[\s\S]*accept=\{BOOSTER_VIDEO_ACCEPT\}/);
});

test("explicit per-channel media removal wins for TikTok, YouTube and Dailymotion", () => {
  const noneIndex = publishModal.indexOf('if (explicit === "none") return "none"');
  const videoOnlyIndex = publishModal.indexOf('if (channel === "youtube_shorts" || channel === "dailymotion") return hasVideo ? "video" : "none"');
  const tiktokIndex = publishModal.indexOf('if (channel === "tiktok")');
  assert.ok(noneIndex >= 0);
  assert.ok(noneIndex < videoOnlyIndex);
  assert.ok(noneIndex < tiktokIndex);
});

test("creation mode helper is concise", () => {
  assert.match(creationPanel, /descriptionKey: "wizard_automatic_help"/);
  assert.match(creationPanel, /descriptionKey: "wizard_manual_help"/);
  const messages = JSON.parse(readFileSync("messages/fr-FR/booster.json", "utf8"));
  assert.match(messages.wizard_automatic_help, /iNrCy génère/);
  assert.doesNotMatch(creationPanel, /travail propre au mode actuel/);
});

test("Booster eagerly warms channel logos", () => {
  const identity = readFileSync("app/dashboard/booster/publier/components/publishChannelIdentity.ts", "utf8");
  const dashboardLayer = readFileSync("app/dashboard/_components/DashboardBoosterModalLayer.tsx", "utf8");
  assert.match(identity, /Object\.values\(PUBLISH_CHANNEL_IDENTITY\)/);
  assert.match(identity, /const image = new Image\(\)/);
  assert.match(dashboardLayer, /useEffect\(\(\) => \{ prewarmPublishChannelIcons\(\); \}, \[\]\)/);
  assert.match(channelSelector, /prewarmPublishChannelIcons\(\)/);
  assert.match(channelSelector, /loading="eager"/);
  assert.match(channelSelector, /fetchPriority="high"/);
});

test("iNrSend releases delete loading before background history refresh", () => {
  const successIndex = mailboxClient.indexOf('i18nT("publication_value_supprimee_3fa97962"');
  const releaseIndex = mailboxClient.indexOf("setDetailsActionBusy(false);", successIndex);
  const refreshIndex = mailboxClient.indexOf("void loadHistory();", successIndex);
  assert.ok(successIndex >= 0);
  assert.ok(releaseIndex > successIndex);
  assert.ok(refreshIndex > releaseIndex);
});
