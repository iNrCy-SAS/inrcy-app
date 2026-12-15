import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (relativePath: string) =>
  readFileSync(resolve(ROOT, relativePath), "utf8");

const client = read("app/dashboard/agent/AgentClient.tsx");
const agentTypes = read("app/dashboard/agent/_lib/agent.types.ts");
const scheduleHelpers = read("app/dashboard/agent/_lib/agent.schedule.ts");
const scheduledMediaSource = `${client}\n${scheduleHelpers}`;
const api = read("app/api/agent/actions/route.ts");

test("iNrAgent appends scheduled images without replacing the selected image", () => {
  assert.match(
    agentTypes,
    /type PublishMediaMutation = "append" \| "replace" \| "remove"/,
  );
  assert.match(
    scheduledMediaSource,
    /mutation === "append"[\s\S]*?channelImages\.length >= maxImages[\s\S]*?nextImages = \[\.\.\.channelImages, media\]/,
  );
  assert.match(
    scheduledMediaSource,
    /item\.media_type === "image" && publishMediaPreview\?\.kind !== "video" \? "append" : "replace"/,
  );
  assert.match(
    scheduledMediaSource,
    /uploadPublishMedia\([\s\S]*?publishMediaPreview\?\.kind === "video" \? "replace" : "append"/,
  );
});

test("image adaptation replaces only the active image and video replaces the gallery", () => {
  assert.match(
    scheduledMediaSource,
    /result\.action === "retouch" \|\| result\.action === "modify"/,
  );
  assert.match(
    scheduledMediaSource,
    /returnedMediaIndex = Number\(result\.context\.mediaIndex\)/,
  );
  assert.match(
    scheduledMediaSource,
    /savePublishMediaPatch\([\s\S]*?"replace",[\s\S]*?mediaIndex: returnedMediaIndex/,
  );
  assert.match(
    scheduledMediaSource,
    /transformedVariants,[\s\S]*?},[\s\S]*?"replace",[\s\S]*?\);/,
  );
  assert.match(
    scheduledMediaSource,
    /mediaKind === "video"[\s\S]*?imagesByChannel\[displayKey\] = \[\]/,
  );
});

test("the image gallery is capped at five in the UI and API", () => {
  assert.match(scheduledMediaSource, /publishImageLimitReached/);
  assert.match(scheduledMediaSource, /i18nT\("maximum_de_value_images_atteint_af483c3f"/);
  assert.match(api, /mediaOperation: "append" \| "replace" \| "remove"/);
  assert.match(
    api,
    /const mediaApplication = planPublicationMediaApplication\(/,
  );
  const application = read("lib/publicationMediaApplication.ts");
  assert.match(application, /images\.length >= limit/);
  assert.match(application, /code = "image_limit"/);
  assert.match(api, /code === "premium_required" \? 403 : 409/);
});

test("removing an image removes only the active index", () => {
  assert.match(
    scheduledMediaSource,
    /currentImages\.filter\(\(_, index\) => index !== removeIndex\)/,
  );
  assert.match(
    api,
    /currentImages\.filter\(\(_, index\) => index !== removeIndex\)/,
  );
  assert.match(scheduledMediaSource, /mediaIndex: publishMediaActiveIndex/);
});
