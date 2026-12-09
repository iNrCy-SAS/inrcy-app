import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_MEDIA_VIDEO_MODELS,
  AI_MEDIA_IMAGE_MODELS,
  AI_MEDIA_IMAGE_REFERENCE_MAX_PIXELS,
  AI_MEDIA_FLUX_OUTPUT_MAX_PIXELS,
  getAiMediaImageDimensions,
  getAiMediaImageModel,
  isAiMediaImageModelCompatible,
  getAiMediaVideoDurations,
  getAiMediaVideoNativeDurations,
  getAiMediaVideoModel,
  normalizeAiMediaVideoEngine,
} from "../../lib/aiMediaModelCatalog.ts";
import { quoteAiMediaCredits, estimateAiMediaVideoSupplierCostMicroUsd, estimateAiMediaImageSupplierCostMicroUsd } from "../../lib/aiMediaCreditsPricing.ts";
import { getAiMediaVideoSegmentDurations, canGenerateAiMediaVideoDuration, getAiMediaVideoDurationSceneOptions } from "../../lib/aiMediaVideoTimeline.ts";

test("Studio retains historical choices and adds direct Kling with distinct capabilities", () => {
  assert.equal(AI_MEDIA_VIDEO_MODELS.length, 13);
  assert.equal(new Set(AI_MEDIA_VIDEO_MODELS.map((model) => model.provider)).size, 6);
  assert.equal(getAiMediaVideoModel("kling").transport, "kling-direct");
  assert.equal(getAiMediaVideoModel("kling").maxDurationSeconds, 30);
  assert.equal(getAiMediaVideoModel("kling-flash").transport, "kling-direct");
  assert.deepEqual(getAiMediaVideoModel("kling-flash").resolutions, ["720p"]);
  assert.equal(getAiMediaVideoModel("kling-flash").maxDurationSeconds, 20);
  assert.equal(getAiMediaVideoModel("veo-lite").maxReferenceImages, 1);
  assert.equal(getAiMediaVideoModel("minimax-h3").defaultResolution, "768p");
  assert.equal(getAiMediaVideoModel("wan-flash").supportsTextToVideo, false);
  assert.equal(normalizeAiMediaVideoEngine("google-gemini-omni"), "omni");
  assert.equal(normalizeAiMediaVideoEngine("spacexai/unreviewed-model"), null);
});

test("Omni 1.2 migration preserves Studio limits, credit quotes and the conservative supplier allowance", () => {
  const model = getAiMediaVideoModel("omni");
  assert.equal(model.modelId, "gemini-omni-1.2-flash");
  assert.deepEqual(model.resolutions, ["720p"]);
  assert.equal(model.maxReferenceImages, 5);
  assert.equal(model.maxDurationSeconds, 20);
  assert.deepEqual(getAiMediaVideoNativeDurations("omni"), [4, 5, 6, 7, 8, 9, 10]);
  const input = { kind: "video", videoEngine: "omni", durationSeconds: 8 };
  assert.equal(quoteAiMediaCredits(input).totalCredits, 80);
  assert.equal(estimateAiMediaVideoSupplierCostMicroUsd(input), 800_000);
});

test("Wan 2.7 R2V exposes the verified reference-only model and leaves speech quality to verification", () => {
  const model = getAiMediaVideoModel("wan27");
  assert.equal(model.modelId, "alibaba/wan-v2.7-r2v");
  assert.equal(model.transport, "gateway");
  assert.equal(model.maxReferenceImages, 5);
  assert.equal(model.supportsTextToVideo, false);
  assert.equal(model.supportsImageToVideo, true);
  assert.equal(model.nativeAudio, true);
  assert.equal(model.frenchDialogue, "to-verify");
  assert.deepEqual(model.resolutions, ["720p", "1080p"]);
  assert.equal(normalizeAiMediaVideoEngine(" WAN27 "), "wan27");
  assert.deepEqual(getAiMediaVideoNativeDurations("wan27"), [2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(getAiMediaVideoDurations("wan27"), Array.from({ length: 17 }, (_, index) => index + 4));
  assert.deepEqual(getAiMediaVideoDurations("wan27", "1080p", "multi"), Array.from({ length: 13 }, (_, index) => index + 8));
  assert.deepEqual(getAiMediaVideoSegmentDurations(10, "wan27"), [10]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(20, "wan27"), [10, 10]);
  assert.equal(canGenerateAiMediaVideoDuration("wan27", 4, "720p", "multi"), false);
  assert.equal(canGenerateAiMediaVideoDuration("wan27", 21), false);
});

test("Wan 2.7 quotes original references without first-frame image preparation at both resolutions", () => {
  const input = { kind: "video", videoEngine: "wan27", durationSeconds: 8, inspirationImagesCount: 5, inputMode: "essential" };
  const quote = quoteAiMediaCredits(input);
  assert.equal(quote.totalCredits, 80);
  assert.deepEqual(quote.breakdown.map((item) => [item.key, item.credits]), [["video", 80]]);
  assert.equal(quoteAiMediaCredits({ ...input, videoResolution: "1080p" }).totalCredits, 120);
  assert.equal(estimateAiMediaVideoSupplierCostMicroUsd(input), 800_000);
  assert.equal(estimateAiMediaVideoSupplierCostMicroUsd({ ...input, videoResolution: "1080p" }), 1_200_000);
  const free = quoteAiMediaCredits({ ...input, creationMode: "free", identityMode: "reference_team" });
  assert.deepEqual(free.breakdown.map((item) => [item.key, item.credits]), [["video", 80], ["preparation", 7]]);
  assert.equal(quoteAiMediaCredits({ ...input, videoEngine: " WAN27 ", creationMode: "free" }).totalCredits, 87);
  for (const sceneMode of ["single", "multi"]) {
    assert.equal(quoteAiMediaCredits({ ...input, durationSeconds: 20, sceneMode }).totalCredits, 200);
    assert.equal(estimateAiMediaVideoSupplierCostMicroUsd({ ...input, durationSeconds: 20, sceneMode }), 2_000_000);
  }
  assert.throws(() => quoteAiMediaCredits({ ...input, inspirationImagesCount: 0 }), /reference_required/);
  assert.throws(() => quoteAiMediaCredits({ ...input, inspirationImagesCount: 6 }), /reference_count_invalid/);
  assert.throws(() => quoteAiMediaCredits({ ...input, videoResolution: "768p" }), /resolution_invalid/);
});

test("duration-first choices respect four seconds minimum, two clips maximum and Google resolution restrictions", () => {
  assert.deepEqual(getAiMediaVideoDurations("omni"), Array.from({ length: 17 }, (_, index) => index + 4));
  assert.deepEqual(getAiMediaVideoDurations("veo-lite", "1080p"), [8, 16]);
  assert.equal(getAiMediaVideoDurations("grok-lite")[0], 4);
  assert.equal(getAiMediaVideoDurations("wan3").at(-1), 30);
  assert.throws(() => getAiMediaVideoDurations("minimax-h3", "1080p"), /resolution_invalid/);
});

test("one wallet prices different models at the same duration without equating credits and supplier USD", () => {
  const quotes = ["omni", "veo-lite", "minimax-h3", "wan3", "grok-lite", "grok"].map((videoEngine) =>
    quoteAiMediaCredits({ kind: "video", videoEngine, durationSeconds: 8 }));
  assert.deepEqual(quotes.map((quote) => quote.totalCredits), [80, 40, 64, 80, 24, 112]);
  assert.equal(quoteAiMediaCredits({ kind: "video", videoEngine: "veo", durationSeconds: 8 }).totalCredits, 120);
  assert.equal(estimateAiMediaVideoSupplierCostMicroUsd({ kind: "video", videoEngine: "veo", durationSeconds: 8 }), 1_200_000);
  assert.equal(quoteAiMediaCredits({ kind: "video", videoEngine: "veo", durationSeconds: 8, videoResolution: "1080p" }).totalCredits, 120);
  assert.equal(estimateAiMediaVideoSupplierCostMicroUsd({ kind: "video", videoEngine: "veo", durationSeconds: 8, videoResolution: "1080p" }), 1_200_000);
});

test("higher resolution costs and fractional supplier tariffs round the final video item up", () => {
  assert.equal(quoteAiMediaCredits({ kind: "video", videoEngine: "grok-lite", durationSeconds: 5, videoResolution: "1080p" }).totalCredits, 70);
  assert.equal(quoteAiMediaCredits({ kind: "video", videoEngine: "wan-flash", durationSeconds: 5, videoResolution: "1080p", inspirationImagesCount: 1 }).totalCredits, 38);
  assert.throws(() => quoteAiMediaCredits({ kind: "video", videoEngine: "veo-lite", durationSeconds: 4, videoResolution: "1080p" }), /duration_invalid/);
});

test("narration adds a fixed TTS charge only when it is a separate voice-over", () => {
  const input = { kind: "video", videoEngine: "grok-lite", durationSeconds: 5, withNarration: true };
  assert.equal(quoteAiMediaCredits(input).totalCredits, 17);
  assert.equal(quoteAiMediaCredits({ ...input, creationMode: "free" }).totalCredits, 22);
  assert.equal(quoteAiMediaCredits({ ...input, teamVideoSpeechMode: "characters" }).totalCredits, 15);
});

test("image generation and retouching quote their references while invalid client values fail closed", () => {
  assert.equal(quoteAiMediaCredits({ kind: "image", imageEngine: "gemini", inspirationImagesCount: 3 }).totalCredits, 13);
  assert.equal(quoteAiMediaCredits({ kind: "image", operation: "modify", inspirationImagesCount: 1 }).totalCredits, 9);
  for (const input of [
    { kind: "video", videoEngine: "unknown", durationSeconds: 5 },
    { kind: "video", videoEngine: "wan-flash", durationSeconds: 5 },
    { kind: "video", videoEngine: "grok-lite", durationSeconds: 5, inspirationImagesCount: 2 },
    { kind: "video", videoEngine: "veo-lite", durationSeconds: 8, inspirationImagesCount: 2 },
    { kind: "video", videoEngine: "grok", durationSeconds: 0 },
    { kind: "image", inspirationImagesCount: -1 },
    { kind: "image", imageEngine: "unknown" },
  ]) assert.throws(() => quoteAiMediaCredits(input));
});

test("Google films reject a third clip and Grok includes each input photo", () => {
  assert.equal(quoteAiMediaCredits({ kind: "video", videoEngine: "omni", durationSeconds: 20 }).totalCredits, 200);
  assert.throws(() => quoteAiMediaCredits({ kind: "video", videoEngine: "omni", durationSeconds: 24 }), /duration_invalid/);
  assert.equal(quoteAiMediaCredits({ kind: "video", videoEngine: "grok-lite", durationSeconds: 5, inspirationImagesCount: 1 }).totalCredits, 16);
  assert.equal(estimateAiMediaVideoSupplierCostMicroUsd({ kind: "video", videoEngine: "grok-lite", durationSeconds: 5, inspirationImagesCount: 1 }), 160_000);
});

test("every accepted duration resolves to one or two real provider clips without silently changing the film duration", () => {
  for (const model of AI_MEDIA_VIDEO_MODELS) for (const resolution of model.resolutions) {
    for (const mode of ["single", "multi"] as const) for (let duration = 1; duration <= 31; duration += 1) {
      const allowed = getAiMediaVideoDurations(model.id, resolution, mode).includes(duration);
      assert.equal(canGenerateAiMediaVideoDuration(model.id, duration, resolution, mode), allowed);
      if (!allowed) continue;
      const segments = getAiMediaVideoSegmentDurations(duration, model.id, resolution, mode);
      assert.ok(segments.length <= 2);
      assert.equal(segments.reduce((sum, value) => sum + value, 0), duration);
      assert.ok(segments.every((value) => value >= 4 && model.durationsSeconds.includes(value)));
      if (mode === "multi") assert.equal(segments.length, 2);
    }
  }
  assert.deepEqual(getAiMediaVideoSegmentDurations(11, "omni"), [6, 5]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(30, "grok-lite"), [15, 15]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(30, "wan3"), [30]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(30, "wan3", "720p", "multi"), [15, 15]);
  assert.equal(canGenerateAiMediaVideoDuration("veo", 15), false);
  assert.equal(canGenerateAiMediaVideoDuration("omni", 7, "720p", "multi"), false);
});

test("Grok quotations include every transmitted photo for independent and connected two-clip films", () => {
  const film = { kind: "video", videoEngine: "grok-lite", durationSeconds: 30 };
  assert.equal(quoteAiMediaCredits(film).totalCredits, 91);
  assert.equal(estimateAiMediaVideoSupplierCostMicroUsd(film), 910_000);
  assert.equal(quoteAiMediaCredits({ ...film, sceneMode: "multi" }).totalCredits, 90);
  assert.equal(quoteAiMediaCredits({ ...film, inspirationImagesCount: 1 }).totalCredits, 92);
  assert.equal(quoteAiMediaCredits({ ...film, inspirationImagesCount: 3, inputMode: "essential", sceneMode: "multi" }).totalCredits, 105);
  assert.equal(quoteAiMediaCredits({ ...film, sceneMode: "multi" }).sceneMode, "multi");
});

test("approved team portraits are priced as one composed video reference and retain image quote costs", () => {
  const group = { kind: "video", videoEngine: "grok-lite", durationSeconds: 5, inspirationImagesCount: 3, identityMode: "reference_team" };
  assert.equal(quoteAiMediaCredits(group).totalCredits, 29);
  assert.deepEqual(quoteAiMediaCredits(group).breakdown.map((item) => item.credits), [15, 13, 1]);
  assert.equal(estimateAiMediaVideoSupplierCostMicroUsd(group), 160_000);
  assert.equal(quoteAiMediaCredits({ ...group, kind: "image" }).totalCredits, 13);
  assert.equal(quoteAiMediaCredits({ ...group, identityMode: "auto", inputMode: "essential" }).totalCredits, 29);
});

test("Free video prices original references with a fixed preparation and finishing fee", () => {
  const freeVideo = { kind: "video", videoEngine: "grok-lite", durationSeconds: 5, creationMode: "free", inputMode: "essential" };
  const noReferences = quoteAiMediaCredits(freeVideo);
  assert.equal(noReferences.totalCredits, 22);
  assert.deepEqual(noReferences.breakdown.map((item) => [item.key, item.credits]), [["video", 15], ["preparation", 7]]);
  assert.equal(noReferences.breakdown[1].label, "Préparation et finition");
  const withReferences = quoteAiMediaCredits({ ...freeVideo, inspirationImagesCount: 1 });
  assert.equal(withReferences.totalCredits, 23);
  assert.deepEqual(withReferences.breakdown.map((item) => [item.key, item.credits]), [["video", 15], ["preparation", 7], ["references", 1]]);
  assert.throws(() => quoteAiMediaCredits({ ...freeVideo, inspirationImagesCount: 3 }), /references_unsupported/);
  assert.equal(quoteAiMediaCredits({ ...freeVideo, kind: "image" }).totalCredits, 7);
  assert.equal(quoteAiMediaCredits({ ...freeVideo, creationMode: "guided" }).totalCredits, 15);
  assert.equal(estimateAiMediaVideoSupplierCostMicroUsd(freeVideo), 150_000);
});

test("raster image models price actual input counts and refuse unsupported edits or references", () => {
  assert.deepEqual(AI_MEDIA_IMAGE_MODELS.map((model) => model.id), ["openai", "gemini", "flux", "grok", "recraft"]);
  assert.equal(getAiMediaImageModel("flux").modelId, "bfl/flux-2-pro");
  assert.equal(getAiMediaImageModel("grok").maxReferenceImages, 3);
  assert.deepEqual(AI_MEDIA_IMAGE_MODELS.map((model) => quoteAiMediaCredits({ kind: "image", imageEngine: model.id }).totalCredits), [7, 7, 5, 2, 4]);
  assert.equal(quoteAiMediaCredits({ kind: "image", imageEngine: "flux", operation: "modify", inspirationImagesCount: 5 }).totalCredits, 15);
  const editQuote = quoteAiMediaCredits({ kind: "image", imageEngine: "flux", operation: "modify", format: "portrait", inspirationImagesCount: 1 });
  assert.equal(editQuote.imageDimensions, null);
  assert.equal(editQuote.imageFormat, "portrait");
  assert.equal(editQuote.totalCredits, 7);
  assert.equal(quoteAiMediaCredits({ kind: "image", imageEngine: "grok", operation: "modify", inspirationImagesCount: 3 }).totalCredits, 5);
  for (const input of [
    { imageEngine: "recraft", inspirationImagesCount: 1 },
    { imageEngine: "recraft", operation: "modify", inspirationImagesCount: 1 },
    { imageEngine: "grok", inspirationImagesCount: 4 },
    { imageEngine: "flux", operation: "modify", inspirationImagesCount: 0 },
    { imageEngine: "flux", operation: "unpriced-operation" },
    { imageEngine: "flux", format: "unpriced-canvas" },
  ]) assert.throws(() => quoteAiMediaCredits({ kind: "image", ...input }));
  assert.equal(isAiMediaImageModelCompatible({ engine: "recraft", operation: "generate" }), true);
  assert.equal(isAiMediaImageModelCompatible({ engine: "recraft", operation: "modify", inspirationImagesCount: 1 }), false);
});

test("the native logo and user references share one compatibility contract without changing public prices", () => {
  for (const model of AI_MEDIA_IMAGE_MODELS) for (const officialLogoIncluded of [false, true]) for (let count = 0; count <= 5; count++) {
    const compatible = isAiMediaImageModelCompatible({ engine: model.id, operation: "generate", inspirationImagesCount: count, officialLogoIncluded });
    const input = { kind: "image", imageEngine: model.id, inspirationImagesCount: count, officialLogoIncluded };
    if (!compatible) assert.throws(() => quoteAiMediaCredits(input), /references_unsupported/);
    else {
      const quote = quoteAiMediaCredits(input);
      assert.equal(quote.totalCredits, model.baseCredits + count * model.referenceInputCredits, "profile logo is not charged as a customer upload");
      assert.equal(quote.engine, model.id, "selected engine never changes silently");
      if (model.supplierBaseCostMicroUsd !== null) assert.doesNotThrow(() => estimateAiMediaImageSupplierCostMicroUsd({ engine: model.id, referenceImagesCount: count + Number(officialLogoIncluded) }));
    }
  }
  const withThreePhotosAndLogo = AI_MEDIA_IMAGE_MODELS.filter(model => isAiMediaImageModelCompatible({ engine: model.id, inspirationImagesCount: 3, officialLogoIncluded: true })).map(model => model.id);
  assert.deepEqual(withThreePhotosAndLogo, ["openai", "gemini", "flux"], "three photos plus logo retain working native choices");
  assert.equal(isAiMediaImageModelCompatible({ engine: "grok", inspirationImagesCount: 3, officialLogoIncluded: false }), true);
  assert.equal(isAiMediaImageModelCompatible({ engine: "recraft", inspirationImagesCount: 0, officialLogoIncluded: false }), true);
});

test("Flux quotes bind bounded format canvases while every format retains the conservative five-credit base", () => {
  const expected = { square: [1024, 1024], portrait: [1024, 1280], story: [864, 1536], landscape: [1536, 864] } as const;
  for (const [format, [width, height]] of Object.entries(expected)) {
    const dimensions = getAiMediaImageDimensions("flux", format)!;
    assert.deepEqual(dimensions, { width, height });
    assert.equal(width % 16, 0); assert.equal(height % 16, 0);
    assert.ok(width * height <= AI_MEDIA_FLUX_OUTPUT_MAX_PIXELS);
    const quote = quoteAiMediaCredits({ kind: "image", imageEngine: "flux", format, inspirationImagesCount: 2 });
    assert.equal(quote.totalCredits, 9); assert.equal(quote.imageFormat, format);
    assert.deepEqual(quote.imageDimensions, dimensions);
  }
  assert.equal(AI_MEDIA_IMAGE_REFERENCE_MAX_PIXELS, 1_000_000);
  assert.deepEqual(getAiMediaImageDimensions("recraft", "story"), { width: 768, height: 1344 });
});

test("supplier reservations stay distinct from image credit sale units and reject unknown cost paths", () => {
  assert.equal(estimateAiMediaImageSupplierCostMicroUsd({ engine: "flux", referenceImagesCount: 5, format: "story" }), 120_000);
  assert.equal(estimateAiMediaImageSupplierCostMicroUsd({ engine: "grok", referenceImagesCount: 3 }), 26_000);
  assert.equal(estimateAiMediaImageSupplierCostMicroUsd({ engine: "recraft" }), 35_000);
  assert.throws(() => estimateAiMediaImageSupplierCostMicroUsd({ engine: "recraft", referenceImagesCount: 1 }));
  assert.throws(() => estimateAiMediaImageSupplierCostMicroUsd({ engine: "openai" }), /supplier_rate_missing/);
});

test("the duration-and-scenes dropdown labels only one native clip or two real native clips", () => {
  const compact = (engine: Parameters<typeof getAiMediaVideoDurationSceneOptions>[0], resolution?: Parameters<typeof getAiMediaVideoDurationSceneOptions>[1]) =>
    getAiMediaVideoDurationSceneOptions(engine, resolution).map((option) => `${option.durationSeconds}:${option.sceneCount}`);
  const omni = compact("omni");
  assert.ok(omni.includes("15:2") && omni.includes("20:2"));
  assert.ok(!omni.includes("15:1") && !omni.includes("20:1"));
  assert.ok(omni.includes("8:1") && omni.includes("8:2"));
  const veo = compact("veo", "720p");
  assert.ok(veo.includes("10:2") && !veo.includes("10:1"));
  assert.ok(veo.includes("8:1") && veo.includes("8:2"));
  assert.deepEqual(compact("veo", "1080p"), ["8:1", "16:2"]);
  const wan = compact("wan3");
  assert.ok(wan.includes("30:1") && wan.includes("30:2"));
  for (const model of AI_MEDIA_VIDEO_MODELS) for (const resolution of model.resolutions) {
    const options = getAiMediaVideoDurationSceneOptions(model.id, resolution);
    assert.equal(new Set(options.map((option) => `${option.durationSeconds}:${option.sceneMode}`)).size, options.length);
    for (const option of options) {
      const segments = getAiMediaVideoSegmentDurations(option.durationSeconds, model.id, resolution, option.sceneMode);
      assert.equal(segments.length, option.sceneCount);
      assert.ok(option.durationSeconds >= 4 && option.durationSeconds <= 30);
      assert.ok(segments.every((duration) => duration >= 4));
    }
  }
});
