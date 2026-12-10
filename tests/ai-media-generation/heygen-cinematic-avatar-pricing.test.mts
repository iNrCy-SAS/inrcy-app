import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import * as catalog from "../../lib/aiMediaModelCatalog.ts";
import * as pricing from "../../lib/aiMediaCreditsPricing.ts";
import type * as QuoteServer from "../../lib/aiMediaCreditQuoteServer.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const server = runtimeModules()<typeof QuoteServer>("lib/aiMediaCreditQuoteServer.ts");
const accountId = "legacy-account";
const legacy: pricing.AiMediaCreditsQuoteInput = {
  kind: "video", source: "studio", operation: "generate", creationMode: "free", videoEngine: "heygen-avatar",
  format: "story", durationSeconds: 8, videoResolution: "720p", teamVideoSpeechMode: "characters", withNarration: false,
  inspirationImagesCount: 1, inspirationImages: [{ role: "character", usage: "required", characterIndex: 1 }],
  spokenScript: "Bonjour, bienvenue chez nous.",
};
const cinematic = (overrides: Partial<pricing.AiMediaCreditsQuoteInput> = {}): pricing.AiMediaCreditsQuoteInput => ({
  ...legacy, heygenVideoMode: "cinematic", ...overrides,
});

test("the explicit Cinematic descriptor is 720p and 5–15 seconds without replacing legacy engines or tariffs", () => {
  const previous = catalog.getAiMediaVideoModel("heygen-avatar");
  assert.equal(catalog.AI_MEDIA_VIDEO_MODELS.length, 13);
  assert.equal(previous.modelId, "heygen-avatar-iv");
  assert.deepEqual(previous.creditsByResolution, { "720p": 8, "1080p": 16 });
  assert.deepEqual(previous.pricingUsdPerSecond, { "720p": 0.08, "1080p": 0.16 });
  assert.equal(catalog.getAiMediaVideoModelForCharacterVoice("heygen-avatar"), previous);
  const model = catalog.getAiMediaVideoModelForCharacterVoice("heygen-avatar", true, { heygenVideoMode: "cinematic" });
  assert.equal(model.modelId, "heygen_video_1"); assert.equal(model.label, "HeyGen Avatar Cinematic");
  assert.deepEqual(model.resolutions, ["720p"]); assert.equal(model.defaultResolution, "720p");
  assert.deepEqual(model.durationsSeconds, Array.from({ length: 11 }, (_, i) => i + 5));
  assert.equal(model.maxDurationSeconds, 15);
  assert.equal(catalog.getAiMediaVideoCreditRate("heygen-avatar", "720p", { heygenVideoMode: "cinematic" }), 8);
  for (const engine of catalog.AI_MEDIA_VIDEO_MODELS.filter(model => model.id !== "heygen-avatar")) {
    assert.equal(catalog.getAiMediaVideoModelForCharacterVoice(engine.id, false, { heygenVideoMode: "cinematic" }), engine);
  }
});

test("omitting the new mode preserves existing signed quotes byte-for-byte, including image and Avatar IV 1080p", () => {
  const cases: Array<[pricing.AiMediaCreditsQuoteInput, number, string]> = [
    [legacy, 71, "f7abef1a4a1e5d85e26a1b52e6cd81cb8d90dffd7c95e02c54cd8f91df2aaa96"],
    [{ ...legacy, videoResolution: "1080p" }, 135, "75dc3d46a2278a6f7c6b538555e0360cd8857634447af50601755be20bc13b56"],
    [{ kind: "image", imageEngine: "openai", format: "square", inspirationImagesCount: 3 }, 13, "238fadbaf37d4074cceb68164ad41f515ec6d2c41a744aabbf10b460f8a5cb42"],
  ];
  for (const [input, credits, hash] of cases) {
    const quote = server.createAiMediaServerQuote(accountId, input);
    assert.equal(quote.totalCredits, credits); assert.equal(quote.quoteId, hash);
    assert.equal(Object.hasOwn(quote, "heygenVideoMode"), false);
    assert.deepEqual(server.createAiMediaServerQuote(accountId, { ...input, heygenVideoMode: undefined }), quote);
  }
});

test("every new duration and allowed format uses the selected length at eight credits per second plus seven", () => {
  for (let durationSeconds = 5; durationSeconds <= 15; durationSeconds++) for (const format of ["story", "landscape"]) {
    for (const creationMode of ["free", "guided"]) for (const sceneMode of durationSeconds < 8 ? ["single"] : ["single", "multi"]) {
      const input = cinematic({ durationSeconds, format, creationMode, sceneMode, hasProvidedCharacterVoice: true });
      const before = structuredClone(input), quote = server.createAiMediaServerQuote(accountId, input);
      assert.equal(quote.totalCredits, durationSeconds * 8 + 7);
      assert.deepEqual(quote.breakdown.map(item => [item.key, item.credits]), [["video", durationSeconds * 8], ["preparation", 7]]);
      assert.equal(quote.billableDurationSeconds, durationSeconds);
      assert.equal(quote.resolution, "720p"); assert.equal(quote.heygenVideoMode, "cinematic");
      assert.match(quote.breakdown[0].label, /HeyGen Avatar Cinematic/); assert.doesNotMatch(quote.breakdown[0].label, /audio estimées/);
      assert.deepEqual(input, before);
    }
  }
});

test("the server signs an explicit mode and never reuses a presenter quote with the same commercial amount", () => {
  const presenter = server.createAiMediaServerQuote(accountId, legacy);
  const quote = server.createAiMediaServerQuote(accountId, cinematic());
  assert.equal(quote.totalCredits, presenter.totalCredits); assert.notEqual(quote.quoteId, presenter.quoteId);
  const { quoteId, ...body } = quote;
  const expected = createHash("sha256").update(JSON.stringify({ accountId, ...body, heygenVideoMode: "cinematic" })).digest("hex");
  assert.equal(quoteId, expected);
  assert.notEqual(quoteId, server.createAiMediaServerQuote("other-account", cinematic()).quoteId);
});

test("required automatic casts are accepted only in the new native scene mode and all originals stay in the quote input", () => {
  const inspirationImages = [{ role: "character", usage: "required", characterIndex: 2 }, { role: "environment", usage: "required" },
    { role: "character", usage: "required", characterIndex: 1 }, { role: "product", usage: "required" }, { role: "character", usage: "required", characterIndex: 3 }];
  const input = cinematic({ inspirationImages, inspirationImagesCount: 5, durationSeconds: 10 });
  const before = structuredClone(input);
  assert.equal(server.createAiMediaServerQuote(accountId, input).totalCredits, 87);
  assert.throws(() => server.createAiMediaServerQuote(accountId, { ...input, heygenVideoMode: undefined }), /HeyGen/);
  assert.deepEqual(input, before);
});

test("the supplier reserve is bounded independently of customer credits and includes every created character look", () => {
  for (let looks = 1; looks <= 3; looks++) for (const durationSeconds of [5, 10, 15]) {
    const inspirationImages = Array.from({ length: looks }, (_, i) => ({ role: "character", usage: "required", characterIndex: i + 1 }));
    inspirationImages.push({ role: "environment", usage: "required", characterIndex: 0 });
    const input = cinematic({ inspirationImages, inspirationImagesCount: inspirationImages.length, durationSeconds });
    assert.equal(pricing.estimateAiMediaVideoSupplierCostMicroUsd(input), looks * 2_000_000 + durationSeconds * 160_000);
    assert.equal(pricing.quoteAiMediaCredits(input).totalCredits, durationSeconds * 8 + 7);
    assert.ok(pricing.estimateAiMediaVideoSupplierCostMicroUsd(input) <= 8_400_000);
  }
  assert.equal(pricing.estimateAiMediaVideoSupplierCostMicroUsd(legacy), 640_000);
  assert.equal(pricing.estimateAiMediaVideoSupplierCostMicroUsd({ ...legacy, videoResolution: "1080p" }), 1_280_000);
});

test("unsupported new settings or an offscreen voice fail in the same real helper before a usable quote", () => {
  const invalid: Partial<pricing.AiMediaCreditsQuoteInput>[] = [
    { durationSeconds: 4 }, { durationSeconds: 16 }, { durationSeconds: 5.5 },
    { durationSeconds: 5, sceneMode: "multi" }, { durationSeconds: 6, sceneMode: "multi" }, { durationSeconds: 7, sceneMode: "multi" },
    { format: "square" }, { format: "portrait" }, { videoResolution: "1080p" }, { videoResolution: "768p" },
    { inspirationImages: [], inspirationImagesCount: 0 }, { inspirationImagesCount: 6 },
    { inspirationImages: Array.from({ length: 4 }, () => ({ role: "character" })), inspirationImagesCount: 4 },
    { withNarration: true }, { withCharacterVoiceover: true },
    { exactDialogue: [{ speaker: "ai_voice", text: "Narrateur." }] },
    { exactDialogue: [{ speaker: "provided_voice", text: "Narrateur réel." }] },
    { kind: "image" }, { videoEngine: "omni" }, { videoEngine: undefined },
  ];
  for (const patch of invalid) {
    const input = cinematic(patch);
    for (const quote of [() => server.createAiMediaServerQuote(accountId, input), () => pricing.quoteAiMediaCredits(input)]) {
      assert.throws(quote, error => {
        assert.ok(error instanceof TypeError); assert.equal((error as TypeError & { code: string }).code, "AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED"); return true;
      });
    }
  }
});
