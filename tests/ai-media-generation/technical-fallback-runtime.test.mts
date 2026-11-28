import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { normalizeAiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
import { buildAiMediaImageProviderRequest } from "../../lib/aiMediaImageProviderRequest.ts";
import { generateAiMediaImageWithTechnicalFallback, getAiMediaImageFallbackEngine } from "../../lib/aiMediaImageFallback.ts";
import { generateAiMediaVideoWithTechnicalFallback, getAiMediaVideoFallbackEngine, readAiMediaVideoTechnicalFallbackEngine } from "../../lib/aiMediaVideoFallback.ts";
import { getAiMediaTechnicalFallbackStatus } from "../../lib/aiMediaTechnicalFallback.ts";
import { getAiMediaGenerationPublicError, isAiMediaContentPolicyRejection } from "../../lib/aiMediaGenerationPublicErrors.ts";
import { buildAiMediaVideoProviderContract, hashAiMediaCanonicalPrompt } from "../../lib/aiMediaVideoProviderContract.ts";
import { quoteAiMediaCredits, estimateAiMediaVideoSupplierCostMicroUsd } from "../../lib/aiMediaCreditsPricing.ts";
import { AiVideoProviderBillableFailure, type AiVideoProviderGenerationArgs, type AiVideoProviderResult } from "../../lib/aiVideoProviderTypes.ts";
import type { AiMediaImageEngine, AiMediaVideoEngine } from "../../lib/aiMediaModelCatalog.ts";
import type { AiMediaGatewayResult } from "../../lib/aiMediaGateway.ts";

const unavailable = () => Object.assign(new Error("Provider temporarily unavailable"), { statusCode: 503 });
const imageResult: AiMediaGatewayResult = { kind: "image", provider: "vercel-ai-gateway", model: "offline-image", buffer: Buffer.from("offline"), mediaType: "image/png",
  referenceImagesCount: 0, identityReferenceImagesCount: 0, genericReferenceImagesCount: 0, officialLogoIncluded: false, warnings: [], usage: null };
const videoResult: AiVideoProviderResult = { provider: "offline-video", model: "offline-video", clips: [], estimatedCostMicroUsd: 0, warnings: [] };
function image(engine: AiMediaImageEngine = "openai") {
  const request = normalizeAiMediaGenerationRequest({ requestId: "image-fallback-test", source: "studio", kind: "image", operation: "generate",
    creationMode: "free", imageEngine: engine, freePrompt: "Le produit sur son établi, sans changer sa forme.", format: "story", withText: false, logoMode: "none" });
  const input = buildAiMediaImageProviderRequest({ accountId: "account", prompt: request.freePrompt!, operation: request.operation, imageEngine: engine,
    identityMode: "auto", format: request.format, identityReferences: [], referenceRoles: [], size: "864x1536" });
  return { request, input };
}
function video(engine: AiMediaVideoEngine = "veo", options = {}) {
  const request = normalizeAiMediaGenerationRequest({ requestId: "video-fallback-test", source: "studio", kind: "video", operation: "generate", creationMode: "free",
    videoEngine: engine, videoResolution: "720p", durationSeconds: 8, sceneMode: "single", freePrompt: "Un produit tourne lentement sur son établi.", format: "landscape",
    withNarration: false, withMusic: false, ...options });
  return { accountId: "account", jobId: "same-job", request, plan: { headline: "", subline: "", companyName: "", cta: "", scenes: [{ eyebrow: "", title: "", body: "", spokenLine: "", spokenReply: "", layout: "hero", visualBrief: "Un produit sur son établi." }] },
    canonicalPrompt: request.freePrompt!, canonicalPromptSha256: hashAiMediaCanonicalPrompt(request.freePrompt!),
    providerContract: buildAiMediaVideoProviderContract({ request, durationSeconds: 8, brandColors: [] }), brandColors: [], profession: "artisan", creativeBrief: "" } as AiVideoProviderGenerationArgs;
}

test("only certified technical rejections permit fallback; nested policy, uncertainty and account errors never do", () => {
  for (const statusCode of [429, 500, 502, 503]) assert.equal(getAiMediaTechnicalFallbackStatus(Object.assign(new Error("Rejected temporarily"), { statusCode })), statusCode);
  const blocked = [new Error("unknown failure"), Object.assign(new Error("fetch failed"), { statusCode: 503 }), Object.assign(new Error("ai_image_gateway_uncertain_failure"), { statusCode: 503 }),
    Object.assign(new Error("provider unavailable"), { statusCode: 503, uncertain: true }),
    ...[{ currentClipAssetObserved: true }, { completedClips: 1 }, { committedCostMicroUsd: 1 }].map(diagnostics =>
      Object.assign(new Error("provider unavailable"), { statusCode: 503, diagnostics })),
    Object.assign(new Error("billing commit failed"), { statusCode: 503, billable: true }), Object.assign(new Error("AiGatewayGuardUnavailableError"), { statusCode: 503 }),
    Object.assign(new Error("credentials missing"), { statusCode: 503 }), new AiVideoProviderBillableFailure({ provider: "test", model: "test", stage: "download" }),
    Object.assign(new Error("safety_filtered"), { statusCode: 503 }), new Error("wrapped", { cause: new AggregateError([unavailable(), new Error("moderation_blocked")]) })];
  for (const error of blocked) assert.equal(getAiMediaTechnicalFallbackStatus(error), 0, error.message);
  const aggregate = new Error("all providers unavailable", { cause: new AggregateError([unavailable(), new Error("content_policy_violation")]) });
  assert.equal(isAiMediaContentPolicyRejection(aggregate), true);
  assert.equal(getAiMediaGenerationPublicError(aggregate).code, "AI_MEDIA_CONTENT_POLICY_REJECTED");
});

test("an explicit image engine can fail over once without changing its prompt, source, logo or dimensions", async () => {
  const original = image("openai"), source = Buffer.from("original-product"), logo = Buffer.from("official-logo");
  const input = buildAiMediaImageProviderRequest({ ...original.input, operation: "modify", identityReferences: [source], referenceRoles: [{ role: "product", usage: "required" }], officialLogo: logo });
  const calls: typeof input[] = [];
  const result = await generateAiMediaImageWithTechnicalFallback({ ...original, input, generate: async request => {
    calls.push(request); if (calls.length === 1) throw unavailable(); return imageResult;
  } });
  assert.deepEqual(calls.map(value => value.imageEngine), ["openai", "gemini"]);
  for (const key of ["prompt", "operation", "identityMode", "size", "format", "identityReferences", "referenceRoles", "officialLogo"] as const) assert.equal(calls[1][key], input[key]);
  assert.ok(result.warnings.includes("ai_media_image_technical_fallback:openai:gemini"));
  assert.equal(original.request.imageEngine, "openai");
});

test("image fallback respects the accepted credits and all reference capacities; portraits never change processors", () => {
  const expected = { openai: "gemini", gemini: "openai", flux: "grok", grok: null, recraft: "grok" };
  for (const engine of Object.keys(expected) as AiMediaImageEngine[]) {
    const args = image(engine), candidate = getAiMediaImageFallbackEngine(args.request, args.input);
    assert.equal(candidate, expected[engine]);
    if (candidate) assert.ok(quoteAiMediaCredits({ ...args.request, imageEngine: candidate }).totalCredits <= quoteAiMediaCredits(args.request).totalCredits);
  }
  const args = image("flux"), references = [1, 2, 3].map(value => Buffer.from(String(value)));
  assert.equal(getAiMediaImageFallbackEngine(args.request, { ...args.input, identityReferences: references, officialLogo: Buffer.from("logo") }), null);
  assert.equal(getAiMediaImageFallbackEngine(args.request, { ...args.input, identityMode: "professional" }), null);
  assert.equal(getAiMediaImageFallbackEngine(args.request, { ...args.input, referenceRoles: [{ role: "character", usage: "required" }] }), null);
});

test("a secondary image moderation refusal is terminal and never hidden behind the first outage", async () => {
  const refusal = Object.assign(new Error("AI_MEDIA_CONTENT_POLICY_REJECTED"), { statusCode: 422 });
  let calls = 0;
  await assert.rejects(generateAiMediaImageWithTechnicalFallback({ ...image(), generate: async () => { if (++calls === 1) throw unavailable(); throw refusal; } }), error => error === refusal);
  assert.equal(calls, 2);
});

test("an image already returned upstream remains billable when its cost commit fails and cannot fund a fallback", async () => {
  const source = ts.createSourceFile("gateway.ts", readFileSync(new URL("../../lib/aiMediaGateway.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "withEconomicGuard");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let rolledBack = 0;
  const withGuard = new Function("configuredCost", "reserveAiGatewayAccountAttempt", "commitAiGatewayAccountAttempt", "rollbackAiGatewayAccountAttempt", "recordAiGatewayAccountFailure", `${code}; return withEconomicGuard;`)(
    () => 65_000, async () => ({}), async () => { throw unavailable(); }, async () => { rolledBack++; }, async () => {},
  ) as (args: { accountId: string; model: string; referenceImagesCount: number; operation: () => Promise<AiMediaGatewayResult> }) => Promise<unknown>;
  await assert.rejects(withGuard({ accountId: "account", model: "original", referenceImagesCount: 0, operation: async () => imageResult }), error =>
    Boolean(error && typeof error === "object" && "billable" in error && error.billable === true && getAiMediaTechnicalFallbackStatus(error) === 0));
  assert.equal(rolledBack, 0);
});

test("video fallback retains the direct Free brief, reviewed contract, resolution and clip layout with no new job", async () => {
  for (const engine of ["veo", "veo-lite", "omni", "grok", "wan-flash", "kling", "kling-flash"] as const) {
    const args = video(engine), candidate = getAiMediaVideoFallbackEngine(args);
    // Wan Flash needs a photo before it can be considered; the normalized test
    // request may be restored by the contract layer rather than selecting one.
    if (!candidate) continue;
    const calls: AiVideoProviderGenerationArgs[] = [];
    const result = await generateAiMediaVideoWithTechnicalFallback(args, async input => { calls.push(input); if (calls.length === 1) throw unavailable(); return videoResult; });
    assert.equal(calls.length, 2); assert.equal(calls[1].request.videoEngine, candidate);
    for (const key of ["canonicalPrompt", "canonicalPromptSha256", "providerContract", "jobId", "plan"] as const) assert.equal(calls[1][key], args[key]);
    for (const key of ["format", "durationSeconds", "videoResolution", "sceneMode", "freePrompt", "inspirationImages", "withNarration", "withSubtitles"] as const) assert.equal(calls[1].request[key], args.request[key]);
    const initial = { ...args.request, inspirationImagesCount: args.request.inspirationImages.length };
    const alternate = { ...initial, videoEngine: candidate };
    assert.ok(quoteAiMediaCredits(alternate).totalCredits <= quoteAiMediaCredits(initial).totalCredits);
    assert.ok(estimateAiMediaVideoSupplierCostMicroUsd(alternate) <= estimateAiMediaVideoSupplierCostMicroUsd(initial));
    assert.equal(readAiMediaVideoTechnicalFallbackEngine(result), candidate);
  }
});

test("no video fallback increases the cheapest quote, drops identity consent, changes speakers or reroutes a policy refusal", async () => {
  assert.equal(getAiMediaVideoFallbackEngine(video("grok-lite", { withNarration: true })), null);
  for (const patch of [{ identityMode: "professional" }, { teamVideoSpeechMode: "characters" }, { narrationVoiceMode: "provided" }, { teamVideoProviderConsent: "veo" }]) {
    const args = video(); Object.assign(args.request, patch); assert.equal(getAiMediaVideoFallbackEngine(args), null);
  }
  for (const error of [new Error("moderation_blocked"), Object.assign(new Error("network failure"), { statusCode: 503 })]) {
    let calls = 0;
    await assert.rejects(generateAiMediaVideoWithTechnicalFallback(video(), async () => { calls++; throw error; }), value => value === error);
    assert.equal(calls, 1);
  }
});
