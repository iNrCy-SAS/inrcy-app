import * as pendingVideo from "../../lib/aiMediaPendingVideo.ts";
import * as nativeQa from "../../lib/aiMediaNativeDialogueQa.ts";
import * as videoProviderTypes from "../../lib/aiVideoProviderTypes.ts";
import { loadNarrationPreparationRuntime } from "./narration-preparation-runtime.mjs";
import * as characterVoices from "../../lib/aiMediaCharacterVoices.ts";
import * as characterAiVoice from "../../lib/aiMediaCharacterAiVoice.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import sharp from "sharp";
import * as catalog from "../../lib/aiMediaModelCatalog.ts";
import * as pricing from "../../lib/aiMediaCreditsPricing.ts";
import * as contracts from "../../lib/aiMediaGenerationContracts.ts";
import * as imageRequest from "../../lib/aiMediaImageProviderRequest.ts";
import * as freePrompt from "../../lib/aiMediaFreeGenerationPrompt.ts";
import * as freeVoiceoverPolicy from "../../lib/aiMediaFreeVoiceoverPolicy.ts";
import * as sensitive from "../../lib/aiMediaSensitiveText.ts";
import * as agentVideoFallback from "../../lib/inrAgentVideoFallback.ts";
import * as imageFallback from "../../lib/aiMediaImageFallback.ts";
import * as videoFallback from "../../lib/aiMediaVideoFallback.ts";
import * as technicalFallback from "../../lib/aiMediaTechnicalFallback.ts";
import * as publicErrors from "../../lib/aiMediaGenerationPublicErrors.ts";
import * as spokenScript from "../../lib/aiMediaSpokenScript.ts";
import * as pronunciation from "../../lib/aiMediaPronunciation.ts";
import * as globalConstraints from "../../lib/aiMediaGlobalConstraints.ts";
import * as localLogoComposition from "../../lib/aiMediaLocalLogoCompositionPrompt.ts";
import * as directVideo from "../../lib/aiMediaDirectVideoPipeline.ts";
import * as heygenRoute from "../../lib/aiMediaHeygenRoute.ts";
import * as videoTimeline from "../../lib/aiMediaVideoTimeline.ts";
import * as videoContract from "../../lib/aiMediaVideoProviderContract.ts";

type RecordValue = Record<string, unknown>;
function compile(file: string, modules: Map<string, unknown>, quiet = false) {
  const filename = path.join(process.cwd(), file);
  const javascript = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const nativeRequire = createRequire(import.meta.url);
  const runtimeModule = { exports: {} };
  vm.runInThisContext(`(function(exports,require,module,console){${javascript}\n})`)(runtimeModule.exports, (id: string) => {
    if (modules.has(id)) return modules.get(id);
    if (id.startsWith("node:")) return nativeRequire(id);
    throw new Error(`unexpected_test_dependency:${id}`);
  }, runtimeModule, quiet ? { info() {}, warn() {}, error() {} } : console);
  return runtimeModule.exports as Record<string, (...args: never[]) => unknown>;
}

function realCapabilityGate() {
  return compile("lib/aiMediaImageProviderGateway.ts", new Map<string, unknown>([
    ["server-only", {}], ["./aiMediaCharacterVoices.ts", characterVoices], ["@/lib/aiMediaCharacterVoices", characterVoices], ["sharp", {}], ["ai", {}], ["@/lib/aiGatewayAccountGuard", {}],
    ["./aiMediaModelCatalog.ts", catalog], ["./aiMediaCreditsPricing.ts", pricing],
    ["./aiMediaBuffer.ts", {}], ["./aiMediaSensitiveText.ts", sensitive], ["./aiMediaGenerationPublicErrors.ts", publicErrors],
  ])).assertAiMediaGatewayImageInputs;
}

function serverHarness(providerFailure: boolean | Error = false, options: { video?: boolean; pending?: boolean; providerFailures?: Array<Error | null>; logo?: Buffer | null; logoLayout?: RecordValue; composerFailure?: boolean | Error; composer?: (args: RecordValue) => Promise<Buffer>; providerImage?: Buffer; phone?: string; normalizedCanvas?: { width: number; height: number } } = {}) {
  const counts = { creative: 0, headline: 0, provider: 0, fallback: 0, branded: 0, saved: 0 };
  const providerCalls: RecordValue[] = [];
  const composerCalls: RecordValue[] = [];
  const contactCalls: RecordValue[] = [];
  const saved: RecordValue[] = [];
  const promptCalls: RecordValue[] = [];
  const videoCompositions: RecordValue[] = [], nativeScenes: RecordValue[] = [], nativeVoicePreflights: RecordValue[] = [];
  let forbiddenFinishingCalls = 0;
  const plan = { companyName: "Atelier Test", headline: "Une création soignée", subline: "Objet original", cta: "",
    scenes: [{ eyebrow: "Atelier Test", title: "Une création soignée", body: "Objet original", visualBrief: "Objet sur une table", layout: "editorial" }] };
  const profile = { business: { companyName: "Atelier Test", phone: options.phone || "" }, preferences: {} };
  const logo = options.logo === undefined ? Buffer.from("synthetic-official-logo") : options.logo;
  const unused = ["./aiMediaDirectVideoPipeline.ts", "./aiMediaDirectAvatarDialogue.ts", "./aiMediaHeygenRoute.ts", "./aiMediaNativeVideoScene.ts", "@/lib/aiMediaBusinessDna", "@/lib/aiMediaImageContactComposer", "@/lib/aiMediaGeneratedVideo", "@/lib/aiMediaVideoLayout",
    "@/lib/aiMediaVideoProviderContract", "@/lib/aiMediaVideoLocalQa", "@/lib/aiMediaReferenceTeam", "@/lib/aiMediaNarration", "@/lib/aiMediaNarrationAudio",
    "@/lib/aiMediaNativeDialogueQaGoogle", "@/lib/aiMediaDialogue", "@/lib/aiMediaGenerationSoundtracks", "@/lib/aiVideoProvider",
    "@/lib/aiVideoReliability", "@/lib/aiVideoProviderTypes", "@/lib/aiMediaGenerationQuotaPolicy", "@/lib/aiMediaVideoTimeline", "@/lib/aiMediaVideoTemporaryImages"];
  const modules = new Map<string, unknown>(unused.map(id => [id, {}]));
  const image = async (args: RecordValue) => {
    counts.provider += 1; providerCalls.push(args);
    const plannedFailure = options.providerFailures?.[counts.provider - 1];
    if (plannedFailure) throw plannedFailure;
    if (providerFailure) throw providerFailure instanceof Error ? providerFailure : new Error("selected_provider_failed");
    const engine = args.imageEngine as catalog.AiMediaImageEngine;
    const references = args.identityReferences as Buffer[];
    return { kind: "image", provider: "vercel-ai-gateway", engine, upstreamProvider: catalog.getAiMediaImageModel(engine).provider,
      model: catalog.getAiMediaImageModel(engine).modelId, buffer: options.providerImage || Buffer.from("provider-output"), mediaType: "image/jpeg",
      referenceImagesCount: references.length + Number(Boolean(args.officialLogo)), identityReferenceImagesCount: 0, genericReferenceImagesCount: references.length,
      officialLogoIncluded: Boolean(args.officialLogo), warnings: [], usage: null };
  };
  const overrides: Array<[string, unknown]> = [
    ["./aiMediaLocalLogoCompositionPrompt.ts", localLogoComposition],
    ["./aiMediaPendingVideo.ts", pendingVideo],
    ["@/lib/aiMediaNativeDialogueQa", nativeQa],
    ["@/lib/aiVideoProviderTypes", videoProviderTypes],
    ["./aiMediaGlobalConstraints.ts", globalConstraints],
    ["./aiMediaSpokenScript.ts", spokenScript],
    ["./aiMediaPronunciation.ts", pronunciation],
    ["./inrAgentVideoFallback.ts", agentVideoFallback],
    ["./aiMediaImageFallback.ts", imageFallback], ["./aiMediaVideoFallback.ts", videoFallback], ["./aiMediaTechnicalFallback.ts", technicalFallback],
    ["./aiMediaGenerationPublicErrors.ts", publicErrors],
    ["server-only", {}], ["./aiMediaCharacterVoices.ts", characterVoices], ["@/lib/aiMediaCharacterVoices", characterVoices], ["sharp", {}],
    ["@/lib/aiGenerationProfile", { buildNormalizedAiGenerationProfile: () => profile }],
    ["@/lib/aiMediaBrandKit", { loadAiMediaBrandKit: async () => ({ colors: ["#112233", "#445566", "#778899"], hasOfficialPalette: true, logo, logoVersion: "test" }) }],
    ["@/lib/aiMediaFreeDnaContextServer", { loadAiMediaFreeDnaContext: async () => ({ coordonnees: { telephone: "01 23 45 67 89" }, liens: { site_web: "https://atelier.example/" }, informations_demandees: [] }) }],
    ["@/lib/aiMediaBrandRenderer", { composeAiMediaBrandedImage: async (args: RecordValue) => { counts.branded += 1; composerCalls.push(args); if (options.composer) return options.composer(args); if (options.composerFailure) throw options.composerFailure instanceof Error ? options.composerFailure : new Error("ai_media_required_logo_not_composed"); if (options.logoLayout) (args.onLogoLayout as ((layout: RecordValue) => void) | undefined)?.(options.logoLayout); return Buffer.from("locally-branded-output"); } }],
    ["@/lib/aiMediaImageContactComposer", { composeAiMediaContactImage: async (args: RecordValue) => { contactCalls.push(args); return Buffer.from("locally-contacted-output"); } }],
    ["@/lib/aiMediaCreativePlan", { buildAiMediaCreativePlan: () => plan }],
    ["@/lib/aiMediaCastingVariation", { chooseAiMediaCastingVariation: () => null }],
    ["@/lib/aiMediaCopywriter", { writeAiMediaHeadline: async () => { counts.headline += 1; return plan; } }],
    ["@/lib/aiMediaFreeGenerationPlan", { buildAiMediaFreeBasePlan: () => plan, prepareAiMediaFreeCreativePlan: async () => { counts.creative += 1; return plan; } }],
    ["@/lib/aiMediaFreeGenerationPrompt", freePrompt],
    ["@/lib/aiMediaFreeVoiceoverPolicy", freeVoiceoverPolicy],
    ["@/lib/aiGatewayAccountGuard", { AiGatewayAccountLimitError: class extends Error {}, AiGatewayGuardUnavailableError: class extends Error {} }],
    ["@/lib/aiGeneratedMediaRegistry", { getExistingGeneratedAiMedia: async () => null, saveGeneratedAiMedia: async (args: RecordValue) => { counts.saved += 1; saved.push(args); return { id: "test-media", media_type: "image" }; } }],
    ["@/lib/boosterGenerationContext", { getBoosterGenerationContext: async () => ({ profile: {}, business: {}, recentPublications: [], cacheSource: "test" }) }],
    ["@/lib/aiMediaGenerationContracts", contracts],
    ["@/lib/aiMediaModelCatalog", catalog],
    ["@/lib/aiMediaGateway", { generateAiMediaImage: image, generateAiMediaImageWithGoogle: async (args: RecordValue) => {
      if (args.imageEngine === "gemini") return image(args);
      counts.fallback += 1; throw new Error("unexpected_google_fallback");
    } }],
    ["@/lib/aiMediaImageProviderRequest", imageRequest],
    ["./aiMediaImageProviderGateway.ts", { assertAiMediaGatewayImageInputs: realCapabilityGate() }],
    ["@/lib/aiMediaIdentityReferences", { AiMediaIdentityReferenceValidationError: class extends Error {}, prepareAiMediaIdentityReferences: async (images: contracts.AiMediaInspirationImage[]) => ({ providerImages: images, buffers: images.map(() => Buffer.from("sanitized-image")) }) }],
    ["@/lib/aiMediaGenerationPrompt", { AI_MEDIA_PROMPT_VERSION: "test-version", buildAiMediaPrompt: (args: RecordValue) => { promptCalls.push(args); return "Compiled requested image prompt"; }, getAiMediaPromptOutputSpec: () => ({ kind: "image" }) }],
    ["@/lib/aiMediaNormalizer", { normalizeGeneratedAiImage: async (buffer: Buffer, canvas: { width: number; height: number }) => ({ kind: "image", buffer, mimeType: "image/jpeg", extension: "jpg", width: options.normalizedCanvas?.width || canvas.width, height: options.normalizedCanvas?.height || canvas.height, durationSeconds: null }) }],
    ["@/lib/aiMediaSensitiveText", sensitive],
    ["@/lib/aiMediaVisibleContact", { isAiMediaProfilePhoneDisplayRequested: () => Boolean(options.phone), cleanAiMediaProfilePhone: () => options.phone || "" }],
    ["@/lib/aiMediaCreditQuoteServer", { quoteAiMediaRequest: (_account: string, request: contracts.AiMediaGenerationRequest) => pricing.quoteAiMediaCredits({ ...request, inspirationImagesCount: request.inspirationImages.length }) }],
  ];
  for (const [id, moduleValue] of overrides) modules.set(id, moduleValue);
  modules.set("@/lib/aiMediaNarrationPreparation", loadNarrationPreparationRuntime(modules));
  if (options.video) {
    const forbiddenFinish = () => { forbiddenFinishingCalls++; throw new Error("local_video_finishing_forbidden"); };
    const video = { kind: "video", buffer: Buffer.from("native-provider-video"), mimeType: "video/mp4", extension: "mp4", width: 720, height: 1280, durationSeconds: 8 };
    modules.set("sharp", sharp);
    modules.set("./aiMediaHeygenRoute.ts", heygenRoute);
    modules.set("./aiMediaDirectVideoPipeline.ts", directVideo);
    modules.set("./aiMediaDirectAvatarDialogue.ts", { prepareAiMediaDirectAvatarDialogue: async () => plan });
    modules.set("./aiMediaNativeVideoScene.ts", { prepareAiMediaNativeVideoScene: async (args: RecordValue, buffers: Buffer[]) => { nativeScenes.push({ args, buffers }); return Buffer.from("native-complete-scene"); } });
    modules.set("./aiMediaCharacterAiVoice.ts", characterAiVoice);
    modules.set("./aiMediaNarrationVoicePreflight.ts", {
      preflightAiMediaNarrationVoice: forbiddenFinish,
      preflightAiMediaNativeNarrationVoice: async (args: RecordValue) => { nativeVoicePreflights.push(args); return { accountId: args.accountId, path: (args.sample as RecordValue).path, buffer: Buffer.from("owned-native-voice"), durationSeconds: 6 }; },
    });
    modules.set("@/lib/aiMediaVideoTimeline", videoTimeline);
    modules.set("@/lib/aiMediaVideoTemporaryImages", { preflightAiMediaVideoTemporaryImages: async () => {} });
    modules.set("@/lib/aiMediaGenerationQuotaPolicy", { getAiMediaVideoMaxDuration: () => 30 });
    modules.set("@/lib/aiMediaVideoProviderContract", videoContract);
    modules.set("@/lib/aiMediaBusinessDna", { buildAiMediaVideoDnaBrief: () => "Account business direction" });
    modules.set("@/lib/aiMediaDialogue", { resolveAiMediaDialogueSequence: () => ["Bonjour."] });
    modules.set("@/lib/aiMediaGenerationPrompt", { AI_MEDIA_PROMPT_VERSION: "test-version", buildAiMediaPrompt: () => "Compiled requested video prompt",
      getAiMediaPromptOutputSpec: () => ({ kind: "video" }), getAiMediaRenderDirection: () => "Natural studio composition" });
    modules.set("@/lib/aiMediaFreeGenerationPrompt", { ...freePrompt, buildAiMediaFreeVideoBusinessDnaDirection: () => "Account visual direction" });
    modules.set("@/lib/aiMediaBrandRenderer", { renderAiMediaVideoOverlay: forbiddenFinish });
    modules.set("@/lib/aiMediaGenerationSoundtracks", { loadAiMediaSoundtrack: forbiddenFinish });
    modules.set("@/lib/aiMediaNarrationPreparation", { prepareAiMediaNarration: forbiddenFinish });
    modules.set("@/lib/aiVideoProvider", { preflightKlingAiVideoAccess: async () => {}, generateOriginalAiVideoClips: async (args: RecordValue) => {
      counts.provider++;providerCalls.push(args);
      if (options.pending) throw new pendingVideo.AiVideoProviderPending({ provider: "heygen-direct", model: "heygen-avatar-iv", videoId: "accepted-native-video", temporaryVoiceIds: [], temporaryAvatarGroupIds: [], temporaryAssetIds: [], estimatedCostMicroUsd: 400000 });
      if (providerFailure) throw providerFailure instanceof Error ? providerFailure : new Error("selected_provider_failed");
      return { provider: "native-video-provider", model: "native-video-model", warnings: [], estimatedCostMicroUsd: 400000,
        clips: [{ buffer: video.buffer, mediaType: "video/mp4", durationSeconds: 8, requestId: "single-native-id", warnings: [] }] };
    } });
    modules.set("@/lib/aiMediaGeneratedVideo", { composeOriginalAiVideo: async (args: RecordValue) => { videoCompositions.push(args);return video; } });
  }
  const runtime = compile("lib/aiMediaGenerationServer.ts", modules, true) as unknown as { generateAndSaveAiMedia: (args: RecordValue) => Promise<unknown> };
  return { counts, providerCalls, composerCalls, contactCalls, promptCalls, saved, logo, videoCompositions, nativeScenes, nativeVoicePreflights, forbiddenFinishingCalls: () => forbiddenFinishingCalls, generate: (request: contracts.AiMediaGenerationRequest, execution: RecordValue = {}) => runtime.generateAndSaveAiMedia({ accountId: "test-account", authUserId: "test-actor", jobId: "test-job", supabase: {}, request, ...execution }) };
}

function request(engine: catalog.AiMediaImageEngine, options: RecordValue = {}) {
  return contracts.normalizeAiMediaGenerationRequest({ requestId: "image-engines-server-test", source: "studio", kind: "image", operation: "generate",
    creationMode: "guided", inputMode: "essential", subjectSource: "custom", idea: "Un objet artisanal original sur une table.", format: "landscape",
    imageEngine: engine, textMode: "none", withText: false, logoMode: "visible", modificationSourceWidth: 840, modificationSourceHeight: 1200, ...options });
}
const ref = () => ({ mimeType: "image/png", data: "A".repeat(88), role: "product", usage: "required" }) as contracts.AiMediaInspirationImage;
async function withCredentials(run: () => Promise<void>) {
  const original = process.env.AI_GATEWAY_API_KEY; process.env.AI_GATEWAY_API_KEY = "synthetic-test";
  try { await run(); } finally { if (original === undefined) delete process.env.AI_GATEWAY_API_KEY; else process.env.AI_GATEWAY_API_KEY = original; }
}

const nativeLogoEngines = ["openai", "gemini", "flux", "grok"] as const;

function nativeVideoRequest(engine: contracts.AiMediaVideoEngine, options: RecordValue = {}) {
  return contracts.normalizeAiMediaGenerationRequest({ requestId: "native-video-server-test", source: "studio", kind: "video", operation: "generate",
    creationMode: "free", inputMode: "essential", subjectSource: "custom", freePrompt: "Un produit artisanal dans son atelier. Intégrer le logo officiel.",
    idea: "Un produit artisanal dans son atelier.", format: "story", videoEngine: engine, videoResolution: catalog.getAiMediaVideoModel(engine).defaultResolution,
    durationSeconds: 8, teamVideoMode: "cinematic", teamVideoSpeechMode: "voiceover", withNarration: true, withMusic: true, identityConsent: true,
    withSubtitles: true, withText: true, textMode: "exact", exactText: "Un savoir-faire français", useBusinessDna: true, logoMode: "visible",
    inspirationImages: [{ mimeType: "image/png", data: "A".repeat(88), role: "product", usage: "required" }], ...options });
}

test("new Studio videos send native text, subtitle, music and logo choices to every selected engine without local finishing", async () => {
  for (const model of catalog.AI_MEDIA_AVAILABLE_VIDEO_MODELS) {
    const h = serverHarness(false, { video: true });
    const input = nativeVideoRequest(model.id), before = structuredClone(input);
    await h.generate(input);
    assert.deepEqual(input, before, model.id);
    assert.equal(h.providerCalls.length, 1, model.id); assert.equal(h.forbiddenFinishingCalls(), 0, model.id);
    const forwarded = h.providerCalls[0]; const sent = forwarded.request as contracts.AiMediaGenerationRequest;
    assert.equal(forwarded.nativeStudioComposition, true); assert.equal(sent.withText, true); assert.equal(sent.withSubtitles, true);
    assert.equal(sent.withMusic, true); assert.equal(sent.withNarration, true); assert.equal(sent.exactText, input.exactText);
    assert.equal(sent.videoEngine, model.id);
    if (model.maxReferenceImages === 1) {
      assert.equal(h.nativeScenes.length, 1); assert.equal(forwarded.nativeScenePrepared, true); assert.equal(forwarded.officialLogo, null);
      assert.equal((h.nativeScenes[0].args as RecordValue).officialLogo, h.logo);
      assert.deepEqual((h.nativeScenes[0].args as RecordValue).request, input);
      assert.equal(sent.inspirationImages.length, 1); assert.equal(Buffer.from(sent.inspirationImages[0].data, "base64").toString(), "native-complete-scene");
    } else {
      assert.equal(forwarded.officialLogo, h.logo); assert.deepEqual(sent.inspirationImages.slice(0, -1), input.inspirationImages);
      assert.equal(sent.inspirationImages.at(-1)?.role, "inspiration"); assert.equal(sent.inspirationImages.at(-1)?.usage, "required");
      assert.equal(sent.inspirationImages.at(-1)?.data, h.logo?.toString("base64"));
    }
    const composition = h.videoCompositions[0]; assert.ok(composition);
    assert.equal(composition.soundtrack, null); assert.equal(composition.narration, null); assert.equal(composition.subtitles, undefined);
    assert.equal(composition.nativeAudioMode, "dialogue"); assert.equal(composition.preserveComposition, undefined);
    assert.equal((h.saved[0].metadata as { provenance: RecordValue }).provenance.inspiration_image_count, input.inspirationImages.length);
    assert.equal((h.saved[0].metadata as { provenance: RecordValue }).provenance.exact_logo_applied, false);
  }
});

test("native capacity failures occur before paid preparation and preserve every user media and commercial input", async () => {
  const h = serverHarness(false, { video: true });
  const input = nativeVideoRequest("kling", { inspirationImages: Array.from({ length: 5 }, () => ref()) });
  let billable = 0;
  await assert.rejects(h.generate(input, { onBillableWorkStarted: async () => { billable++; } }), /logo officiel compris/);
  assert.equal(billable, 0); assert.equal(h.counts.headline, 0); assert.equal(h.counts.creative, 0); assert.equal(h.counts.provider, 0);
});

test("HeyGen character videos keep user references and voices separate from the logo and never schedule optional local finishing", async () => {
  const h = serverHarness(false, { video: true, pending: true });
  const input = nativeVideoRequest("heygen-avatar", { teamVideoSpeechMode: "characters", withNarration: false, withMusic: false,
    inspirationImages: [{ ...ref(), role: "character", characterIndex: 1 }] });
  const checkpoints: RecordValue[] = [];
  await assert.rejects(h.generate(input, { onCompositionReady: async (value: RecordValue) => { checkpoints.push(value); } }), /ai_media_provider_pending/);
  assert.equal(h.providerCalls[0].officialLogo, h.logo);
  assert.deepEqual((h.providerCalls[0].request as contracts.AiMediaGenerationRequest).inspirationImages, input.inspirationImages);
  assert.equal(checkpoints.length, 1); assert.equal((checkpoints[0].metadata as RecordValue).video_finishing_requested, false);
  const composition = checkpoints[0].input as RecordValue;
  assert.equal(composition.subtitles, undefined); assert.equal(composition.narration, null); assert.equal(composition.soundtrack, null);
  assert.equal(composition.nativeAudioMode, "dialogue"); assert.equal(h.forbiddenFinishingCalls(), 0);
});

test("a guided Studio montage creates one complete AI scene and asks the selected real video engine to animate it", async () => {
  const h = serverHarness(false, { video: true });
  const input = nativeVideoRequest("omni", { creationMode: "guided", teamVideoMode: "montage", identityMode: "auto", withText: false });
  await h.generate(input);
  assert.equal(h.nativeScenes.length, 1); assert.equal(h.providerCalls.length, 1); assert.equal(h.forbiddenFinishingCalls(), 0);
  assert.equal(h.providerCalls[0].nativeScenePrepared, true);
  assert.equal((h.providerCalls[0].request as contracts.AiMediaGenerationRequest).videoEngine, "omni");
});

test("native team precomposition preserves verified Google consent and signs the actual full-scene provenance", async () => {
  for (const [engine, creationMode] of [["veo", "guided"], ["omni", "guided"]] as const) {
    const h = serverHarness(false, { video: true });
    const input = nativeVideoRequest(engine, { creationMode, withMusic: false, identityMode: "reference_team",
      teamVideoMode: "cinematic", teamVideoSpeechMode: "characters", withNarration: false,
      identityConsent: true, teamVideoProviderConsent: engine, teamVideoVeoConsent: true,
      inspirationImages: [1, 2].map(characterIndex => ({ ...ref(), role: "character", characterIndex, voiceMode: "ai",
        aiVoiceGender: characterIndex === 1 ? "male" : "female", aiVoiceVariant: characterIndex === 1 ? "Charon" : "Kore" })) });
    await h.generate(input);
    const provider = h.providerCalls[0];
    assert.equal(h.nativeScenes.length, 1); assert.equal(provider.identityTeamPrecomposed, true);
    assert.equal(provider.identityTeamMemberCount, 2); assert.equal(provider.directVideo, false);
    assert.equal(provider.identityTeamGoogleEgressConsent, true);
    assert.match(String(provider.nativeCharacterVoiceDirection), /Character 1.*male.*Character 2.*female/);
    assert.equal((provider.request as contracts.AiMediaGenerationRequest).inspirationImages.length, 1);
    assert.match((provider.providerContract as videoContract.AiMediaVideoProviderContract).references, /single sanitized master composition/);
    videoContract.assertAiMediaVideoProviderContract(provider.providerContract as videoContract.AiMediaVideoProviderContract);
    assert.doesNotThrow(() => videoProviderTypes.assertAiVideoReferenceTeamGoogleEgress(provider as Parameters<typeof videoProviderTypes.assertAiVideoReferenceTeamGoogleEgress>[0]));
  }
});

test("HeyGen photo avatars reject native music before a paid request instead of silently adding a soundtrack", async () => {
  const h = serverHarness(false, { video: true });
  const input = nativeVideoRequest("heygen-avatar", { teamVideoSpeechMode: "characters", withNarration: false,
    inspirationImages: [{ ...ref(), role: "character", characterIndex: 1 }] });
  let billable = 0;
  await assert.rejects(h.generate(input, { onBillableWorkStarted: async () => { billable++; } }), /ne peut pas intégrer de musique/);
  assert.equal(billable, 0); assert.equal(h.counts.provider, 0); assert.equal(h.forbiddenFinishingCalls(), 0);
});

test("HeyGen exact dialogue cannot silently omit another selected character before any paid work", async () => {
  for (const count of [2, 3]) {
    const h = serverHarness(false, { video: true }); let billable = 0;
    const input = nativeVideoRequest("heygen-avatar", { teamVideoSpeechMode: "characters", withNarration: false, withMusic: false,
      identityMode: "reference_team", identityConsent: true, teamVideoProviderConsent: "heygen-avatar",
      inspirationImages: Array.from({ length: count }, (_, index) => ({ ...ref(), role: "character", characterIndex: index + 1 })),
      exactDialogue: [{ speaker: "character", characterIndex: 1, text: "Bonjour." }] });
    await assert.rejects(h.generate(input, { onBillableWorkStarted: async () => { billable++; } }), /Ajoutez une réplique pour chaque personnage/);
    assert.equal(billable, 0); assert.equal(h.counts.provider, 0); assert.equal(h.counts.headline, 0); assert.equal(h.counts.creative, 0);
    assert.equal(h.nativeScenes.length, 0); assert.equal(h.saved.length, 0);
  }
});

test("HeyGen preserves selected characters when each has an exact turn or an offscreen scene can include all references", async () => {
  for (const secondTurn of [{ speaker: "character", characterIndex: 2, text: "Bienvenue." }, { speaker: "ai_voice", text: "Bienvenue." }]) {
    const h = serverHarness(false, { video: true });
    const input = nativeVideoRequest("heygen-avatar", { teamVideoSpeechMode: "characters", withNarration: false, withMusic: false,
      identityMode: "reference_team", identityConsent: true, teamVideoProviderConsent: "heygen-avatar",
      inspirationImages: [1, 2].map(characterIndex => ({ ...ref(), role: "character", characterIndex })),
      exactDialogue: [{ speaker: "character", characterIndex: 1, text: "Bonjour." }, secondTurn] });
    const before = structuredClone(input);
    await h.generate(input);
    assert.equal(h.counts.provider, 1); assert.deepEqual(input, before);
    assert.deepEqual((h.providerCalls[0].request as contracts.AiMediaGenerationRequest).inspirationImages, input.inspirationImages);
    assert.deepEqual((h.providerCalls[0].request as contracts.AiMediaGenerationRequest).exactDialogue, input.exactDialogue);
    assert.equal(h.forbiddenFinishingCalls(), 0);
  }
});

test("Studio refuses an exact catalogue recording before billing rather than loading or replacing it", async () => {
  const h = serverHarness(false, { video: true }); let billable = 0;
  await assert.rejects(h.generate(nativeVideoRequest("grok-lite", { soundtrackId: "jazz-velours" }), {
    onBillableWorkStarted: async () => { billable++; },
  }), /piste musicale exacte/);
  assert.equal(billable, 0); assert.equal(h.counts.provider, 0); assert.equal(h.forbiddenFinishingCalls(), 0);
});

test("Studio validates its owned narration reference natively before refusing an unsupported engine without a paid request", async () => {
  const h = serverHarness(false, { video: true }); let billable = 0;
  const time = Date.now(), sample = { path: `_studio-voice-references/${new Date(time).toISOString().slice(0, 10)}/test-account__${time}__11111111-1111-4111-8111-111111111111.wav`,
    name: "narrator.wav", mimeType: "audio/wav", durationSeconds: 6, sizeBytes: 192044 };
  const input = nativeVideoRequest("grok-lite", { withMusic: false, narrationVoiceMode: "provided", narrationVoiceSample: sample,
    narrationVoiceConsent: true, spokenScript: "Bonjour, bienvenue dans notre atelier." });
  await assert.rejects(h.generate(input, { onBillableWorkStarted: async () => { billable++; } }), /ne peut pas intégrer ce vocal/);
  assert.equal(h.nativeVoicePreflights.length, 1); assert.equal(h.nativeVoicePreflights[0].accountId, "test-account");
  assert.deepEqual(h.nativeVoicePreflights[0].sample, sample); assert.equal(h.nativeVoicePreflights[0].consent, true);
  assert.equal(billable, 0); assert.equal(h.counts.provider, 0); assert.equal(h.forbiddenFinishingCalls(), 0);
});
function assertNativeLogo(h: ReturnType<typeof serverHarness>, expectedReferences = 0) {
  assert.equal(h.providerCalls[0].officialLogo, h.logo, "The trusted saved asset is a separate native provider input");
  const metadata = h.saved[0].metadata as { gateway: RecordValue; provenance: RecordValue };
  assert.equal(metadata.gateway.official_logo_included, true);
  assert.equal(metadata.gateway.reference_images_count, expectedReferences + 1);
  assert.equal(metadata.gateway.local_logo_composition_applied, false);
  assert.equal(metadata.gateway.native_logo_reference_supplied, true);
  assert.equal(metadata.gateway.logo_application_method, "native_provider");
  assert.equal(metadata.provenance.logo_application_method, "native_provider");
  assert.equal(metadata.provenance.official_logo_source, "account_profile");
  assert.equal(metadata.provenance.official_logo_sha256, createHash("sha256").update(h.logo!).digest("hex"));
  assert.equal(metadata.provenance.local_logo_composition_applied, false);
  assert.equal(metadata.provenance.native_logo_reference_supplied, true);
  assert.equal(metadata.provenance.exact_logo_applied, false, "Native model rendering is not a verified exact local copy");
  assert.equal(metadata.provenance.logo_version_applied, "test");
  assert.equal(h.promptCalls[0].hasLogo, true);
  assert.equal(h.promptCalls[0].logoComposedLocally, false);
  assert.equal(h.promptCalls[0].deferVisibleElementsToComposer, false);
  assert.doesNotMatch(String(h.providerCalls[0].prompt), /ZONE RÉSERVÉE AU LOGO FINAL|seront composées séparément/);
  assert.equal(h.composerCalls.length, 0); assert.equal(h.contactCalls.length, 0);
  assert.deepEqual((h.saved[0].media as RecordValue).buffer, Buffer.from("provider-output"));
  assert.equal(h.counts.provider, 1); assert.equal(h.counts.fallback, 0); assert.equal(h.counts.saved, 1);
}

for (const engine of nativeLogoEngines) {
  for (const withText of [false, true]) {
    test(engine + ": logo and requested text are native provider elements; local composers are never invoked " + withText, async () => {
      await withCredentials(async () => {
        const h = serverHarness(false, { composerFailure: true });
        await h.generate(request(engine, { withText, textMode: withText ? "ai" : "none" }));
        assertNativeLogo(h);
        assert.deepEqual(h.providerCalls[0].identityReferences, []);
        assert.equal((h.saved[0].metadata as { gateway: RecordValue }).gateway.deterministic_image_composition_applied, false);
      });
    });
  }
}

test("checked ADN sends the existing profile logo to AI without mutating the free request", async () => {
  await withCredentials(async () => {
    for (const engine of nativeLogoEngines) {
      const h = serverHarness();
      const input = request(engine, { creationMode: "free", useBusinessDna: true, freePrompt: "Une équipe de nettoyage dans un bureau lumineux." });
      const original = structuredClone(input); await h.generate(input);
      assert.deepEqual(input, original); assert.equal(input.logoMode, "none"); assertNativeLogo(h);
      const provenance = (h.saved[0].metadata as { provenance: RecordValue }).provenance;
      assert.equal(provenance.business_dna_requested, true); assert.equal(provenance.business_dna_used, true);
    }
  });
});

test("five uploaded references plus the separate logo preserve user quotas, exact roles and commercial credits", async () => {
  await withCredentials(async () => {
    for (const engine of ["openai", "gemini", "flux"] as const) {
      const h = serverHarness(); let billable = 0;
      const input = request(engine, { creationMode: "free", useBusinessDna: true,
        freePrompt: "Présente tous les produits avec mon logo officiel.", inspirationImages: Array.from({ length: 5 }, ref) });
      const original=structuredClone(input);
      await h.generate(input, { onBillableWorkStarted: () => { billable++; } }); assertNativeLogo(h, 5);
      assert.deepEqual(input,original);
      assert.equal((h.providerCalls[0].identityReferences as Buffer[]).length,5);
      assert.deepEqual(h.providerCalls[0].referenceRoles, input.inspirationImages.map(({role,usage,characterIndex})=>({role,usage,characterIndex})));
      const model=catalog.getAiMediaImageModel(engine);
      assert.equal(model.maxReferenceImages,5); assert.equal(model.maxProviderReferenceImages,6);
      const quote=pricing.quoteAiMediaCredits({...input,inspirationImagesCount:5});
      assert.equal(quote.totalCredits,model.baseCredits+5*model.referenceInputCredits);
      assert.throws(()=>pricing.quoteAiMediaCredits({...input,inspirationImagesCount:6}),/reference_count_invalid/);
      if(model.supplierBaseCostMicroUsd!==null) assert.equal(pricing.estimateAiMediaImageSupplierCostMicroUsd({engine,referenceImagesCount:6,format:input.format}),model.supplierBaseCostMicroUsd+6*model.supplierReferenceCostMicroUsd);
      assert.equal(billable,1);
    }
  });
});

test("Grok keeps all references and fails before billing if its native total cannot also fit the official logo",async()=>{
  await withCredentials(async()=>{
    const h=serverHarness();let billable=0;
    await assert.rejects(h.generate(request("grok",{creationMode:"free",useBusinessDna:true,freePrompt:"Tous les produits et mon logo officiel.",inspirationImages:Array.from({length:3},ref)}),{onBillableWorkStarted:()=>{billable++;}}),/3 fichiers en entrée, logo officiel compris/);
    assert.equal(billable,0); assert.equal(h.counts.creative,0); assert.equal(h.counts.provider,0); assert.equal(h.counts.saved,0);
    const supported=serverHarness();await supported.generate(request("grok",{creationMode:"free",useBusinessDna:true,freePrompt:"Deux produits avec mon logo officiel.",inspirationImages:Array.from({length:2},ref)}));assertNativeLogo(supported,2);
  });
});

test("Recraft rejects an official logo before any paid work instead of dropping it, switching engine or compositing locally",async()=>{
  await withCredentials(async()=>{
    for(const controls of [{creationMode:"free",useBusinessDna:true,freePrompt:"Une affiche pour notre atelier."},{creationMode:"free",useBusinessDna:false,freePrompt:"Ajoute mon logo officiel."},{creationMode:"guided",logoMode:"visible"}]){
      const h=serverHarness();let billable=0;
      await assert.rejects(h.generate(request("recraft",controls),{onBillableWorkStarted:()=>{billable++;}}),/Recraft.*ne peut pas intégrer le fichier de votre logo/);
      assert.equal(billable,0);assert.equal(h.counts.creative,0);assert.equal(h.counts.provider,0);assert.equal(h.counts.saved,0);assert.equal(h.counts.branded,0);
    }
    const invalid=request("recraft");invalid.inspirationImages=[ref()];const h=serverHarness();
    await assert.rejects(h.generate(invalid),/reference_count_unsupported/);assert.equal(h.counts.provider,0);
  });
});

test("Recraft still creates unbranded original images and text without reference inputs",async()=>{
  await withCredentials(async()=>{
    for(const freePrompt of ["Une illustration originale.","Une création sans logo et sans charte.","Crée un nouveau logo pour mon entreprise."]){
      const h=serverHarness();await h.generate(request("recraft",{creationMode:"free",useBusinessDna:false,freePrompt,textMode:"exact",withText:true,exactText:"Bienvenue",imageTextPosition:"center"}));
      assert.equal(h.counts.provider,1);assert.equal(h.counts.saved,1);assert.equal(h.providerCalls[0].officialLogo,null);assert.equal(h.composerCalls.length,0);
    }
  });
});

test("Modify sends its source canvas and the separate official logo to the selected provider and keeps source dimensions",async()=>{
  await withCredentials(async()=>{
    for(const engine of nativeLogoEngines){
      const h=serverHarness();await h.generate(request(engine,{operation:"modify",aiInstruction:"Remplace le faux logo par le logo du profil en haut au centre, conserve le reste.",inspirationImages:[{...ref(),role:"inspiration",usage:"inspiration"}]}));
      assertNativeLogo(h,1);assert.equal(h.providerCalls[0].operation,"modify");assert.deepEqual(h.providerCalls[0].identityReferences,[Buffer.from("sanitized-image")]);
      assert.equal(h.providerCalls[0].size,"848x1200");assert.equal((h.saved[0].media as RecordValue).width,840);assert.equal((h.saved[0].media as RecordValue).height,1200);assert.equal(h.counts.headline,0);
    }
  });
});

test("Textes ON/OFF and exact French text placement reach AI unchanged without local lettering or contact layers",async()=>{
  await withCredentials(async()=>{
    for(const engine of [...nativeLogoEngines,"recraft"] as const)for(const enabled of [false,true]){
      const h=serverHarness(false,{composerFailure:true,phone:"01 23 45 67 89"});
      const exactText="Été — 39,90 € · 01 23 45 67 89";
      const input=request(engine,{creationMode:"free",useBusinessDna:false,freePrompt:"Un décor avec ANCIEN_TITRE_DU_BRIEF.",imageTextPosition:"center",textMode:enabled?"exact":"none",withText:enabled,exactText});
      await h.generate(input);const forwarded=h.promptCalls[0].request as contracts.AiMediaGenerationRequest;
      assert.equal(forwarded.withText,enabled);assert.equal(forwarded.textMode,enabled?"exact":"none");assert.equal(forwarded.exactText,enabled?exactText:"");assert.equal(forwarded.imageTextPosition,"center");
      assert.equal(h.promptCalls[0].deferVisibleElementsToComposer,false);assert.equal(h.composerCalls.length,0);assert.equal(h.contactCalls.length,0);
      assert.equal((h.saved[0].metadata as {gateway:RecordValue}).gateway.image_text_application_method,enabled?"native_provider":"none");
    }
  });
});

test("a busy generated image survives unchanged even when every former local image composer would fail",async()=>{
  const providerImage=await sharp({create:{width:1080,height:1080,channels:3,background:"#eeeeee"}}).png().toBuffer();
  const logo=await sharp({create:{width:100,height:60,channels:3,background:"#dd0000"}}).png().toBuffer();
  await withCredentials(async()=>{
    for(const agentImageLogoFallback of [false,true]){
      const h=serverHarness(false,{logo,providerImage,composerFailure:new Error("AI_MEDIA_LOGO_NO_SAFE_PLACEMENT")});
      await h.generate(request("gemini",{creationMode:"free",useBusinessDna:true,format:"square",freePrompt:"Une affiche avec mon logo sur le décor.",inspirationImages:Array.from({length:5},ref),imageTextPosition:"bottom",textMode:"exact",withText:true,exactText:"Offre d’été : 39,90 €"}),{agentImageLogoFallback});
      assert.deepEqual((h.saved[0].media as {buffer:Buffer}).buffer,providerImage);assert.equal(h.composerCalls.length,0);assert.equal(h.contactCalls.length,0);
      assert.equal(h.providerCalls[0].officialLogo,logo);assert.equal((h.providerCalls[0].identityReferences as Buffer[]).length,5);assert.equal(h.counts.saved,1);assert.equal(h.counts.provider,1);
    }
  });
});

test("explicit exclusions, source-logo preservation and another owner's logo never inject the profile asset", async () => {
  await withCredentials(async () => {
    for (const useBusinessDna of [false, true]) {
      for (const freePrompt of ["Une photographie sans notre logo.", "Une photographie sans logos.", "Retire le logo.", "Supprime les logos.", "Enlève le logo.",
        "Une affiche avec le logo de mon client.", "Une affiche avec le logo joint de mon client.", "Conserve le logo de la photo et change le décor."]) {
        const h = serverHarness();
        await h.generate(request("gemini", { creationMode: "free", useBusinessDna, freePrompt, inspirationImages: [ref()] }));
        assert.equal(h.providerCalls[0].officialLogo, null, freePrompt);
        assert.equal((h.providerCalls[0].identityReferences as Buffer[]).length, 1);
        assert.equal(h.composerCalls.length, 0);
        const metadata = h.saved[0].metadata as { provenance: RecordValue; gateway: RecordValue };
        assert.equal(metadata.provenance.exact_logo_applied, false);
        assert.equal(metadata.provenance.official_logo_reference_sha256, undefined);
        assert.equal(metadata.gateway.official_logo_included, false);
      }
    }
  });
});

test("unchecked ADN does not add hidden logo, palette, business context or a provider reference", async () => {
  await withCredentials(async () => {
    for (const engine of [...nativeLogoEngines, "recraft"] as const) {
      const h = serverHarness();
      await h.generate(request(engine, { creationMode: "free", useBusinessDna: false, useBrandColors: true, logoMode: "visible",
        freePrompt: "Une équipe de nettoyage au travail dans un bureau lumineux." }));
      assert.equal(h.providerCalls[0].officialLogo, null); assert.equal(h.composerCalls.length, 0);
      assert.equal(h.promptCalls[0].hasLogo, false); assert.equal(h.promptCalls[0].logoComposedLocally, false);
      assert.deepEqual(h.promptCalls[0].brandColors, []); assert.equal(h.promptCalls[0].businessDnaContext, undefined);
      assert.equal((h.saved[0].metadata as { provenance: RecordValue }).provenance.business_dna_requested, false);
    }
  });
});

test("a missing optional account logo is not invented and an explicit missing asset fails before billable work", async () => {
  await withCredentials(async () => {
    const optional = serverHarness(false, { logo: null });
    await optional.generate(request("gemini", { creationMode: "free", useBusinessDna: true, freePrompt: "Une photographie d’un jardin fleuri." }));
    assert.equal(optional.providerCalls[0].officialLogo, null);
    assert.match(String(optional.providerCalls[0].prompt), /Aucun fichier de logo officiel.*ne pas en inventer/);
    for (const input of [
      request("gemini", { creationMode: "free", freePrompt: "Une affiche avec le logo du profil." }),
      request("gemini", { operation: "modify", aiInstruction: "Remplace le logo par mon logo enregistré dans le Profil.", inspirationImages: [{ ...ref(), role: "inspiration", usage: "inspiration" }] }),
    ]) {
      const h = serverHarness(false, { logo: null }); let billable = 0;
      await assert.rejects(h.generate(input, { onBillableWorkStarted: () => { billable++; } }), /logo enregistré.*Profil.*absent ou illisible/);
      assert.equal(billable, 0); assert.equal(h.counts.creative, 0); assert.equal(h.counts.provider, 0); assert.equal(h.counts.saved, 0);
    }
  });
});

test("Modify preserves source marks or removes them without attaching an unrelated profile logo", async () => {
  await withCredentials(async () => {
    for (const aiInstruction of ["Éclaircis la photographie.", "Retire mon logo.", "Conserve mon logo et change le fond.", "Ne remplace pas mon logo.", "Ajoute le logo du profil de mon client.", "Crée un nouveau logo pour mon entreprise."]) {
      const h = serverHarness();
      await h.generate(request("gemini", { operation: "modify", aiInstruction, inspirationImages: [{ ...ref(), role: "inspiration", usage: "inspiration" }] }));
      assert.equal(h.providerCalls[0].officialLogo, null, aiInstruction); assert.equal(h.composerCalls.length, 0);
    }
  });
});

test("a provider safety refusal never changes supplier or saves another image", async () => {
  await withCredentials(async () => {
    const error = new Error("Your request was rejected by the safety system.");
    const h = serverHarness(error); const input = request("openai", { logoMode: "none" }); input.imageEngine = undefined;
    await assert.rejects(h.generate(input), value => value === error);
    assert.equal(h.counts.provider, 1); assert.equal(h.counts.fallback, 0); assert.equal(h.counts.saved, 0);
  });
});

test("the real image server keeps its immutable creation/edit contract through one technical fallback and records the actual engine", async () => {
  await withCredentials(async () => {
    for (const operation of ["generate", "modify"] as const) {
      const h = serverHarness(false, { providerFailures: [Object.assign(new Error("Upstream unavailable"), { statusCode: 503 }), null] });
      const input = request("openai", { operation, inspirationImages: operation === "modify" ? [{ ...ref(), role: "inspiration", usage: "inspiration" }] : [], aiInstruction: operation === "modify" ? "Éclaircir le produit sans le changer." : "Un vase sur un établi." });
      const original = structuredClone(input);
      await h.generate(input);
      assert.deepEqual(h.providerCalls.map(call => call.imageEngine), ["openai", "gemini"]);
      for (const key of ["prompt", "operation", "identityMode", "identityReferences", "referenceRoles", "officialLogo", "size", "format"])
        assert.equal(h.providerCalls[1][key], h.providerCalls[0][key], key);
      assert.deepEqual(input, original);
      assert.equal(h.counts.saved, 1);
      const gateway = (h.saved[0].metadata as RecordValue).gateway as RecordValue;
      assert.equal(gateway.engine, "gemini");
      assert.ok((gateway.warnings as string[]).includes("ai_media_image_technical_fallback:openai:gemini"));
    }
  });
});

test("the real image server stops on a secondary moderation refusal without persisting a replacement", async () => {
  await withCredentials(async () => {
    const refusal = new Error("AI_MEDIA_CONTENT_POLICY_REJECTED");
    const h = serverHarness(false, { providerFailures: [Object.assign(new Error("Upstream unavailable"), { statusCode: 503 }), refusal] });
    await assert.rejects(h.generate(request("openai")), error => error === refusal);
    assert.equal(h.providerCalls.length, 2);
    assert.equal(h.counts.saved, 0);
  });
});

test("the server locks cancellation once before the first billable plan or image request", async () => {
  await withCredentials(async () => {
    for (const creationMode of ["guided", "free"] as const) {
      const h = serverHarness(); let locks = 0;
      await h.generate(request("grok", { creationMode, freePrompt: creationMode === "free" ? "Photographie d'une tasse sans logo." : undefined }), {
        onBillableWorkStarted: () => { locks++; assert.equal(h.counts.creative, 0); assert.equal(h.counts.headline, 0); assert.equal(h.counts.provider, 0); },
      });
      assert.equal(locks, 1); assert.equal(h.counts.provider, 1); assert.equal(h.counts.saved, 1);
    }
    const h = serverHarness(); const controller = new AbortController();
    await assert.rejects(h.generate(request("grok", { creationMode: "free", freePrompt: "Photographie d'une tasse." }), {
      signal: controller.signal, onBillableWorkStarted: () => controller.abort(new DOMException("Preparation cancelled", "AbortError")),
    }), { name: "AbortError" });
    assert.equal(h.counts.creative, 0); assert.equal(h.counts.provider, 0); assert.equal(h.counts.saved, 0);
  });
});
