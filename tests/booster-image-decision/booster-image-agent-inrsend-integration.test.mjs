import { readAgentScheduleSource } from "../inragent/schedule-sources.mjs";
import test from "node:test";
import { inrAgentChannelMediaSelection } from "../../lib/inrAgentChannelMedia.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assertUiCopy } from "../helpers/ui-copy-contract.mjs";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("iNrAgent immediate and scheduled publications use the shared intelligent image matrix", async () => {
  const [execute, schedule, helper] = await Promise.all([
    read("app/api/agent/actions/execute/route.ts"),
    readAgentScheduleSource(),
    read("lib/boosterImageServerPreparation.ts"),
  ]);

  for (const source of [execute, schedule]) {
    assert.match(source, /prepareInrAgentPublicationImages/);
    assert.match(source, /imagesByChannel: preparedImages\.imagesByChannel/);
    assert.match(source, /imageSettingsByChannel: preparedImages\.imageSettingsByChannel/);
  }
  assert.match(helper, /getBoosterImageDecision/);
  assert.match(await read("lib/inrAgentMediaPreparation.ts"), /prepareBoosterImagesByChannelOnServer/);
  assert.match(helper, /getBoosterImageSequenceTargetRatio/);
  assert.match(helper, /canUseAutomaticCover/);
  assert.match(helper, /"booster_intelligent_matrix_v1"/);
  assert.match(helper, /"booster_workspace_exact_settings_v1"/);
});

test("iNrSend edit restarts from the preserved original without cumulative crop", async () => {
  const [client, publishRoute, publishFoundations, details] = await Promise.all([
    read("app/dashboard/mails/_hooks/useMailboxPublicationMedia.ts"),
    read("app/api/booster/publish-now/route.ts"),
    read("app/api/booster/publish-now/publishNow.foundations.ts"),
    read("app/dashboard/mails/_components/MailboxDetailsModal.tsx"),
  ]);

  assert.match(client, /const initialTransform = originalUrl\s*\? \{ \.\.\.defaultTransform \}/);
  assert.match(publishRoute, /originalSourceUrlByKey/);
  assert.match(publishFoundations, /mappedOriginalUrl/);
  assert.match(details, /\? i18nT\("originale_5ab39fc4"\)\s*:\s*i18nT\("personnalisee_babc3417"\)/);
  assert.match(details, /const i18nT = useTranslations\("mails"\)/);
  assertUiCopy("mails", "originale_5ab39fc4", "Originale");
  assertUiCopy("mails", "personnalisee_babc3417", "Personnalisée");
});

test("iNrAgent scheduled publication keeps Pinterest image parity and includes video pins", async () => {
  const schedule = await readAgentScheduleSource();
  assert.match(schedule, /\| "pinterest"\s*\| "x";/);
  assert.match(schedule, /pinterest: "pinterest"/);
  assert.match(schedule, /const \{ mode, video, images: hasChannelImagePayload \} = channelMedia\(channel\)/);
  assert.match(schedule, /if \(mode === "video" \|\| videoPolicy\.requiresVideo\) return video/);
  const select = payload => inrAgentChannelMediaSelection({ payload, hasImages: true, hasVideo: true, ghostThreads: false })("pinterest");
  assert.deepEqual(select({ mediaModeByChannel: { pinterest: "images" } }), { mode: "images", video: false, images: true });
  assert.deepEqual(select({ mediaModeByChannel: { pinterest: "video" } }), { mode: "video", video: true, images: false });
  assert.equal(select({ mediaModeByChannel: { pinterest: "video" }, videoByChannel: { pinterest: null } }).video, false);
  assert.doesNotMatch(schedule, /channel !== "pinterest"/);
});
