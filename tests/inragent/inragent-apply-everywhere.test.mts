import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (relativePath: string) =>
  readFileSync(resolve(ROOT, relativePath), "utf8");

const client = read("app/dashboard/agent/AgentClient.tsx");
const api = read("app/api/agent/actions/route.ts");
const scheduleHelpers = read("app/dashboard/agent/_lib/agent.schedule.ts");

test("media and content editors expose an explicit apply-everywhere choice", () => {
  assert.match(client, /"apply_media_everywhere"/);
  assert.match(client, /applyCurrentPublishMediaEverywhere/);
  assert.match(client, /mutation: "append" \| "replace" = publishMediaPreview\?\.kind === "image" \? "append" : "replace"/);
  assert.match(client, /savePublishMediaPatch\(currentPublishMediaRecord, mutation, \{[\s\S]*?applyToAllChannels: true/);
  assert.match(client, /applyCurrentPublishMediaEverywhere\("replace"\)/);
  assert.match(client, /visiblePublishMediaApplyFeedback\.message/);
  assert.match(client, /publishMediaApplyDisabledReason \|\| i18nT\("media_apply_publication_scope"\)/);
  assert.match(client, /i18nT\("apply_content_everywhere"\)/);
  assert.match(client, /savePublishText\(\{ applyToAllChannels: true \}\)/);
  assert.match(client, /applyToAllChannels: options\.applyToAllChannels === true/);

  const fr = JSON.parse(read("messages/fr-FR/agent.json")) as Record<string, string>;
  assert.equal(fr.apply_media_everywhere, "Ajouter cette image aux canaux");
  assert.equal(fr.replace_media_everywhere, "Remplacer l’image n° {position} sur les canaux");
  assert.equal(fr.apply_content_everywhere, "Appliquer ce contenu partout");
});

test("the API keeps local editing by default and expands only on explicit request", () => {
  const textBranch = api.slice(
    api.indexOf('if (editType === "publish_channel_text")'),
    api.indexOf('if (editType === "publish_channel_media")'),
  );
  const mediaBranch = api.slice(api.indexOf('if (editType === "publish_channel_media")'));

  for (const branch of [textBranch, mediaBranch]) {
    assert.match(branch, /const applyToAllChannels = requestBody\?\.applyToAllChannels === true/);
    assert.match(
      branch,
      /const targetChannels = applyToAllChannels[\s\S]*?: \[channel\]/,
    );
    assert.match(branch, /scope: applyToAllChannels \? "publication" : "channel"/);
  }
  assert.match(textBranch, /for \(const targetChannel of targetChannels\)/);
  assert.match(mediaBranch, /const appliedChannels = mediaApplication\.appliedChannels/);
  assert.match(mediaBranch, /for \(const targetChannel of appliedChannels\)/);
  const foundations = read("app/api/agent/actions/actionPublishDraft.foundations.ts");
  assert.match(foundations, /function publishChannelRequiresVideo\([^)]*\)\s*\{\s*return channel === "youtube_shorts" \|\| channel === "dailymotion"/);
  assert.match(mediaBranch, /planPublicationMediaApplication/);
  assert.match(mediaBranch, /video_required/);
  assert.match(mediaBranch, /mediaApplication/);
});

test("scheduled edits support the same explicit publication scope", () => {
  assert.match(
    scheduleHelpers,
    /updateScheduledEditPublishMedia\([\s\S]*?applyToChannels: ChannelKey\[\] = \[\]/,
  );
  assert.match(
    scheduleHelpers,
    /updateScheduledEditPublishText\([\s\S]*?applyToChannels: ChannelKey\[\] = \[\]/,
  );
  assert.match(scheduleHelpers, /const targetChannels = Array\.from\(new Set\(applyToChannels\)\)/);
  assert.match(scheduleHelpers, /payload:\s*compactInrAgentScheduledPayload\(\{/);
});

test("all supported locales contain the new editor labels", () => {
  for (const locale of [
    "fr-FR",
    "en-GB",
    "de-DE",
    "es-ES",
    "it-IT",
    "nl-NL",
    "pt-PT",
    "th-TH",
    "zh-CN",
    "tr-TR",
  ]) {
    const messages = JSON.parse(read(`messages/${locale}/agent.json`)) as Record<string, string>;
    for (const key of [
      "apply_media_everywhere",
      "apply_media_everywhere_help",
      "replace_media_everywhere",
      "replace_media_everywhere_help",
      "replace_video_everywhere",
      "replace_video_everywhere_help",
      "media_apply_saving",
      "media_apply_locked",
      "media_apply_missing",
      "media_apply_single_channel",
      "media_apply_publication_scope",
      "media_apply_success",
      "media_apply_pending_success",
      "media_apply_skipped",
      "media_apply_unchanged",
      "media_apply_no_compatible_channel",
      "media_apply_skip_image_limit",
      "media_apply_skip_video_required",
      "media_apply_skip_media_type_conflict",
      "media_apply_skip_media_slot_missing",
      "media_apply_skip_premium_required",
      "publish_media_applied_everywhere",
      "apply_content_everywhere",
      "apply_content_everywhere_help",
      "publish_content_applied_everywhere",
    ]) {
      assert.ok(messages[key]?.trim(), `${locale}.${key}`);
    }
  }
});
