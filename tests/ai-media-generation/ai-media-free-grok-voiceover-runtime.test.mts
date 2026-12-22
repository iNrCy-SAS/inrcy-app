import * as directVideo from "../../lib/aiMediaDirectVideoPipeline.ts";
import * as heygenRoute from "../../lib/aiMediaHeygenRoute.ts";
import * as imageLogoPolicy from "../../lib/aiMediaImageLogoPolicy.ts";
import * as imageProviderRequest from "../../lib/aiMediaImageProviderRequest.ts";
import * as pendingVideo from "../../lib/aiMediaPendingVideo.ts";
import * as nativeQa from "../../lib/aiMediaNativeDialogueQa.ts";
import * as speechBudget from "../../lib/aiMediaVideoSpeechBudget.ts";
import { AiVideoProviderBillableFailure } from "../../lib/aiVideoProviderTypes.ts";
import * as characterVoices from "../../lib/aiMediaCharacterVoices.ts";
import * as characterAiVoices from "../../lib/aiMediaCharacterAiVoice.ts";
import * as videoProviderContract from "../../lib/aiMediaVideoProviderContract.ts";
import { loadNarrationPreparationRuntime } from "./narration-preparation-runtime.mjs";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

import * as contracts from "../../lib/aiMediaGenerationContracts.ts";
import { AI_MEDIA_AVAILABLE_VIDEO_MODELS, getAiMediaVideoModel, getAiMediaImageModel } from "../../lib/aiMediaModelCatalog.ts";
import { needsControlledAiMediaFreeFirstFrame, usesSeparateAiMediaFreeVoiceover } from "../../lib/aiMediaFreeVoiceoverPolicy.ts";
import * as sensitive from "../../lib/aiMediaSensitiveText.ts";
import * as agentVideoFallback from "../../lib/inrAgentVideoFallback.ts";
import * as agentVisualBrief from "../../lib/inrAgentVisualBrief.ts";
import * as imageFallback from "../../lib/aiMediaImageFallback.ts";
import * as videoFallback from "../../lib/aiMediaVideoFallback.ts";
import * as technicalFallback from "../../lib/aiMediaTechnicalFallback.ts";
import * as publicErrors from "../../lib/aiMediaGenerationPublicErrors.ts";
import * as spokenScript from "../../lib/aiMediaSpokenScript.ts";
import * as pronunciation from "../../lib/aiMediaPronunciation.ts";
import { classifyVeoFailure } from "../../lib/aiVideoReliability.ts";
import { getAiVideoProviderRecoverableStatus } from "../../lib/aiVideoProviderTypes.ts";
import { buildAiMediaFreeVideoBusinessDnaDirection, getAiMediaFreeBrandPolicy, getAiMediaFreeLogoPlacement, getAiMediaFreeVideoPromptMaxCharacters, resolveAiMediaFreeSpeechLanguage, usesAiMediaAutomaticImageLogo } from "../../lib/aiMediaFreeGenerationPrompt.ts";
import * as localLogoComposition from "../../lib/aiMediaLocalLogoCompositionPrompt.ts";
import * as globalConstraints from "../../lib/aiMediaGlobalConstraints.ts";
import { getAiMediaVideoSegmentDurations } from "../../lib/aiMediaVideoTimeline.ts";

type Row = Record<string, unknown>;
// Direct-server fixtures retain pre-existing HeyGen behavior. Its selection
// availability is unchanged; new Wan3 requests alone are retired in this release.
const EXECUTION_MODELS = [...AI_MEDIA_AVAILABLE_VIDEO_MODELS, getAiMediaVideoModel("heygen")];

const comparisonFlag = "AI_MEDIA_NATIVE_FINAL_FRAME_COMPARISON_ENABLED";
function enabledComparisonTest(name: string, action: () => Promise<void> | void) {
  test(name, async () => {
    const previous = process.env[comparisonFlag]; process.env[comparisonFlag] = "1";
    try { await action(); } finally { if (previous === undefined) delete process.env[comparisonFlag]; else process.env[comparisonFlag] = previous; }
  });
}

const script = "Dans cet atelier, chaque vase prend doucement forme entre les mains de la céramiste.";
const canonicalPrompt = "Canonical professional request with its original narration choice.";
const narration = { script, language: "fr", wordCount: script.split(/\s+/u).length, source: "ai",
  sha256: createHash("sha256").update(script).digest("hex") };
const audio = { buffer: Buffer.from("synthetic-tts"), mimeType: "audio/wav", extension: "wav", model: "test-tts", voice: "Puck" };
const soundtrack = { id: "test-instrumental", name: "Instrumental test", absolutePath: "unused-test-soundtrack.wav",
  fileName: "instrumental.wav", durationSeconds: 8, license: "test", sha256: "test-soundtrack-sha256", sizeBytes: 32 };

function request(engine: contracts.AiMediaVideoEngine, overrides: Row = {}) {
  return contracts.normalizeAiMediaGenerationRequest({ requestId: "separate-free-voiceover-test", source: "studio", operation: "generate",
    creationMode: "free", kind: "video", format: "story", videoEngine: engine, videoResolution: "720p", durationSeconds: 15,
    sceneMode: "single", teamVideoSpeechMode: "voiceover", withNarration: true, narrationVoice: "male", narrationVoiceVariant: "Puck",
    inspirationImages: engine === "wan27"
      ? [{ mimeType: "image/png", data: "A".repeat(88), role: "product", usage: "inspiration" }] : [],
    withMusic: false, freePrompt: `Une céramiste façonne un vase. Voix off exacte : « ${script} »`, ...overrides });
}

function harness(failure?: "tts" | "audio-preflight" | "voice-preflight" | "seed" | "video" | "composition", withOfficialIdentity = false, options: { overlayPreparation?: Promise<void>; overlayFailure?: boolean; compositionFailures?: Array<string | null>; qaAdvisories?: string[]; narrationLanguage?: string; videoError?: Error; fallbackVideoError?: Error; primaryVideoFailureOnly?: boolean; nativeQaStatus?: "passed" | "rejected" | "unavailable" | "inconclusive"; nativeQaStatuses?: Array<"passed" | "rejected" | "unavailable">; nativeQaAudit?: (args: Row) => Promise<nativeQa.AiMediaNativeDialogueQaResult>; nativeQaError?: Error; nativeVoiceover?: boolean; nativeVideoProvider?: string; finalFrameLayout?: "passed" | "rejected" | "unavailable"; profile?: Row; dnaContext?: Row; realProviderContract?: boolean; providerRequestId?: string | null; providerObservation?: Row; plan?:Row } = {}) {
  const events: string[] = [], videoCalls: Row[] = [], ttsCalls: Row[] = [], narrationCalls: Row[] = [], soundtrackCalls: Row[] = [], composeCalls: Row[] = [], saved: Row[] = [], contractCalls: Row[] = [], seedCalls: Row[] = [], googleFallbackCalls: Row[] = [];
  const voicePreflightCalls: Row[] = [], localFallbackCalls: Row[] = [], nativeQaCalls: Row[] = [];
  const warnings: unknown[][] = [], overlayCalls: Row[] = [], transparentCalls: Row[] = [], promptCalls: Row[] = [];
  const forbiddenLocalFallback = async (args: Row) => { localFallbackCalls.push(args); throw new Error("unexpected_local_fallback"); };
  const profile = options.profile || { business: { companyName: "Atelier", professionLabel: "Céramiste", sectorLabel: "Artisanat", phone: "" }, preferences: { language: "fr" }, memory: {} };
  const plan = options.plan || { companyName: "Atelier", headline: "", cta: "", subline: "Une céramiste façonne un vase.",
    scenes: [{ eyebrow: "", title: "", body: "", visualBrief: "Une céramiste façonne un vase.", spokenLine: "Bonjour, je façonne un vase.", layout: "editorial" }] };
  const normalized = { kind: "video", buffer: Buffer.from("synthetic-composed-video"), mimeType: "video/mp4", extension: "mp4", width: 720, height: 1280, durationSeconds: 15 };
  const freeNarration = async (args: { request: contracts.AiMediaGenerationRequest }) => {
    narrationCalls.push(args);
    if (!args.request.withNarration || args.request.teamVideoSpeechMode === "characters") return null;
    events.push("copy"); return options.narrationLanguage ? { ...narration, language: options.narrationLanguage } : narration;
  };
  const modules = new Map<string, unknown>();
  for (const name of ["aiMediaImageContactComposer", "aiMediaCopywriter", "aiMediaGateway", "aiMediaImageProviderRequest", "aiMediaReferenceTeam",
    "aiMediaGenerationSoundtracks", "aiMediaNormalizer", "aiVideoReliability"]) modules.set(`@/lib/${name}`, {});
  const entries: Array<[string, unknown]> = [
    ["./aiMediaPendingVideo.ts", pendingVideo],
    ["./aiMediaDirectVideoPipeline.ts", directVideo],
    ["./aiMediaHeygenRoute.ts", heygenRoute],
    ["./aiMediaImageLogoPolicy.ts", imageLogoPolicy],
    ["./aiMediaCharacterAiVoice.ts", characterAiVoices],
    ["@/lib/aiMediaImageProviderRequest", imageProviderRequest],
    ["./aiMediaDirectAvatarDialogue.ts", { prepareAiMediaDirectAvatarDialogue: async (args: { request: contracts.AiMediaGenerationRequest }) => directVideo.buildAiMediaDirectVideoPlan(args.request) }],
    ["@/lib/aiMediaNativeDialogueQa", nativeQa],
    ["./aiMediaVideoSpeechBudget.ts", speechBudget],
    ["./aiMediaGlobalConstraints.ts", globalConstraints],
    ["./aiMediaSpokenScript.ts", spokenScript],
    ["./aiMediaPronunciation.ts", pronunciation],
    ["./aiMediaLocalLogoCompositionPrompt.ts", localLogoComposition],
    ["./inrAgentVideoFallback.ts", agentVideoFallback],
    ["./inrAgentVisualBrief.ts", agentVisualBrief],
    ["./aiMediaImageFallback.ts", imageFallback], ["./aiMediaVideoFallback.ts", videoFallback], ["./aiMediaTechnicalFallback.ts", technicalFallback],
    ["./aiMediaGenerationPublicErrors.ts", publicErrors],
    ["server-only", {}], ["./aiMediaCharacterVoices.ts", characterVoices], ["@/lib/aiMediaCharacterVoices", characterVoices], ["sharp", (input:Row) => { transparentCalls.push(input); return { png() { return this; }, toBuffer: async () => Buffer.from("transparent-overlay") }; } ],
    ["@/lib/aiGenerationProfile", { buildNormalizedAiGenerationProfile: () => profile }],
    ["@/lib/aiMediaBusinessDna", { buildAiMediaVideoDnaBrief: () => "" }],
    ["@/lib/aiMediaBrandKit", { loadAiMediaBrandKit: async () => ({ logo: withOfficialIdentity ? Buffer.from("official-test-logo") : null, colors: ["#123456", "#654321", "#abcdef"], hasOfficialPalette: withOfficialIdentity }) }],
    ["@/lib/aiMediaFreeDnaContextServer", { loadAiMediaFreeDnaContext: async () => options.dnaContext || ({ coordonnees: {}, liens: {}, informations_demandees: [] }) }],
    ["@/lib/aiMediaBrandRenderer", { renderAiMediaVideoOverlay: async (input:Row) => { overlayCalls.push(input); await options.overlayPreparation; if(options.overlayFailure)throw new Error("synthetic private logo renderer failure"); return Buffer.from("overlay"); } }],
    ["@/lib/aiMediaCreativePlan", { buildAiMediaCreativePlan: () => plan }],
    ["@/lib/aiMediaCopywriter", { writeAiMediaHeadline: async () => { events.push("headline"); return plan; } }],
    ["@/lib/aiMediaCastingVariation", { chooseAiMediaCastingVariation: () => null }],
    ["@/lib/aiMediaFreeGenerationPlan", { buildAiMediaFreeBasePlan: () => plan, prepareAiMediaFreeCreativePlan: async () => plan, writeAiMediaFreeNarration: freeNarration }],
    ["@/lib/aiMediaFreeGenerationPrompt", { AI_MEDIA_FREE_PROMPT_VERSION: "test-free-version", getAiMediaFreeImageSize: () => "1024x1536",
      buildAiMediaFreeVideoBusinessDnaDirection, getAiMediaFreeBrandPolicy, getAiMediaFreeLogoPlacement, resolveAiMediaFreeSpeechLanguage, usesAiMediaAutomaticImageLogo, splitAiMediaFreeNarrationByScene: () => [script],
      buildAiMediaFreeSceneFramePrompt: () => "One controlled full-frame initial instant, no storyboard.",
      resolveAiMediaFreeDialogueSequence: () => ["Bonjour, je façonne un vase."] }],
    ["@/lib/aiMediaFreeVoiceoverPolicy", { needsControlledAiMediaFreeFirstFrame, usesSeparateAiMediaFreeVoiceover: options.nativeVoiceover ? () => false : usesSeparateAiMediaFreeVoiceover }],
    ["@/lib/aiMediaGenerationSoundtracks", { loadAiMediaSoundtrack: async (prompt: string, args: Row) => {
      soundtrackCalls.push({ prompt, ...args }); return soundtrack;
    } }],
    ["@/lib/aiGatewayAccountGuard", { AiGatewayAccountLimitError: class extends Error {}, AiGatewayGuardUnavailableError: class extends Error {} }],
    ["@/lib/aiGeneratedMediaRegistry", { getExistingGeneratedAiMedia: async () => null, saveGeneratedAiMedia: async (args: Row) => {
      events.push("save"); saved.push(args); return { id: "test-media", media_type: "video" };
    } }],
    ["@/lib/boosterGenerationContext", { getBoosterGenerationContext: async () => ({ profile: {}, business: {}, recentPublications: [], cacheSource: "test" }) }],
    ["@/lib/aiMediaGenerationContracts", contracts], ["./aiMediaImageProviderGateway.ts", {}],
    ["@/lib/aiMediaModelCatalog", { getAiMediaImageModel }],
    ["@/lib/aiMediaGateway", { generateAiMediaImage: async (args: Row) => {
      events.push("seed"); seedCalls.push(args); if (failure === "seed") throw new Error("synthetic-seed-unavailable");
      return { buffer: Buffer.from("synthetic-seed-image"), model: "test-image", provider: "test", warnings: [], referenceImagesCount: 0 };
    }, generateAiMediaImageWithGoogle: async (args: Row) => { googleFallbackCalls.push(args); throw new Error("synthetic-seed-fallback-unavailable"); } }],
    ["@/lib/aiMediaReferenceTeam", { createAiMediaFallbackVideo: forbiddenLocalFallback, createBrandMotionFrame: forbiddenLocalFallback,
      createReferenceIdentityMontage: forbiddenLocalFallback, createReferenceTeamFallbackVideo: forbiddenLocalFallback,
      createReferenceTeamMontage: forbiddenLocalFallback, prepareReferenceTeamCompositionForAnimation: async () => {
      events.push("seed-normalize"); return { data: "synthetic-normalized-seed", mimeType: "image/png" };
    } }],
    ["@/lib/aiMediaCharacterVoiceStorage", { preflightAiMediaCharacterVoices: async (args: Row) => {
      voicePreflightCalls.push(args); if (failure === "voice-preflight") throw new Error("voice_reference_unavailable");
    } }],
    ["@/lib/aiMediaGeneratedVideo", { AiMediaNarrationTooLongError: class extends Error {}, prepareAiMediaNarrationAudioForVideo: async (args: { audio: Row }) => {
      events.push("audio-preflight"); if (failure === "audio-preflight") throw new Error("synthetic-audio-unusable");
      return { audio: args.audio, silenceCompacted: false };
    }, composeOriginalAiVideo: async (args: Row) => { events.push("compose"); composeCalls.push(args);
      const compositionFailure = options.compositionFailures?.[composeCalls.length - 1];
      if (compositionFailure) throw new Error(compositionFailure);
      if (failure === "composition") throw new Error("ai_narration_too_long_for_natural_pace"); return normalized; } }],
    ["@/lib/aiMediaNormalizer", {normalizeGeneratedAiImage:async(buffer:Buffer,canvas:Row)=>({kind:"image",buffer,mimeType:"image/jpeg",extension:"jpg",width:canvas.width,height:canvas.height,durationSeconds:null})}],
    ["@/lib/aiMediaVideoLayout", { AI_MEDIA_VIDEO_TEXT_LAYOUT: "test-full-frame" }],
    ["@/lib/aiMediaVideoLocalQa", { inspectAiMediaVideoBufferLocally: async () => ({ version: 1, status: options.qaAdvisories?.length ? "advisory" : "ok", blocking: false, advisories: options.qaAdvisories || [] }) }],
    ["@/lib/aiMediaVideoProviderContract", { buildAiMediaVideoProviderContract: (args: Parameters<typeof videoProviderContract.buildAiMediaVideoProviderContract>[0]) => {
      contractCalls.push(args); return options.realProviderContract ? videoProviderContract.buildAiMediaVideoProviderContract(args) : { version: "test" };
    } }],
    ["@/lib/aiMediaIdentityReferences", { AiMediaIdentityReferenceValidationError: class extends Error {}, prepareAiMediaIdentityReferences: async (images: contracts.AiMediaInspirationImage[]) => ({ providerImages: images, buffers: images.map(() => Buffer.from("sanitized-reference")) }) }],
    ["@/lib/aiMediaNarration", { writeAiMediaNarration: freeNarration }],
    ["@/lib/aiMediaNarrationAudio", { generateAiMediaNarrationAudio: async (args: Row) => {
      events.push("tts"); ttsCalls.push(args); if (failure === "tts") throw new Error("synthetic-tts-unavailable"); return audio;
    } }],
    ["./aiMediaNarrationVoiceClone.ts", { AI_MEDIA_CLONED_NARRATION_TIMEOUT_MS: 240_000, generateAiMediaClonedNarrationAudio: async (args: Row) => {
      events.push("clone"); ttsCalls.push(args); if (failure === "tts") throw new Error("synthetic-clone-unavailable"); return { ...audio, voice: "provided" };
    } }],
    ["@/lib/aiMediaNativeDialogueQaGoogle", { auditAiMediaNativeDialogueWithGoogle: async (args: Row) => {
      nativeQaCalls.push(args);
      events.push("native-qa");
      if (options.nativeQaError) throw options.nativeQaError;
      if (options.nativeQaAudit) return options.nativeQaAudit(args);
      const status = options.nativeQaStatuses?.[Math.min(nativeQaCalls.length - 1, options.nativeQaStatuses.length - 1)] || options.nativeQaStatus || "passed";
      const qaStatus = status === "inconclusive" ? "unavailable" : status;
      return { version: 1, status: qaStatus, clips: options.finalFrameLayout ? [{ sceneIndex: 0, status: "passed", finalFrameLayout: options.finalFrameLayout, issues: [] }] : status === "passed" ? [] : [{ sceneIndex: 0, status: qaStatus,
        issues: status === "rejected" ? ["spoken_critical_value_mismatch"] : [status === "inconclusive" ? "transcription_inconclusive" : "transcription_unavailable"] }] };
    } }],
    ["@/lib/aiMediaDialogue", { resolveAiMediaDialogueSequence: () => ["Bonjour, je façonne un vase."] }],
    ["@/lib/aiMediaGenerationPrompt", { AI_MEDIA_PROMPT_VERSION: "test-guided-version", buildAiMediaPrompt: (args: { request: contracts.AiMediaGenerationRequest }) => {
      promptCalls.push(args);
      if (args.request.teamVideoSpeechMode === "characters") assert.equal(args.request.withNarration, false);
      if(args.request.kind==="image")return `Native scene with exact copy: ${args.request.exactText || ""}. ${args.request.freePrompt || args.request.idea || ""}. ${args.request.aiInstruction || ""}`;
      return canonicalPrompt;
    }, getAiMediaRenderDirection: () => "photoreal scene", getAiMediaPromptOutputSpec: () => ({ kind: "video" }) }],
    ["@/lib/aiMediaSensitiveText", sensitive], ["@/lib/aiMediaVisibleContact", { isAiMediaProfilePhoneDisplayRequested: () => false, cleanAiMediaProfilePhone: () => "" }],
    ["@/lib/aiVideoProvider", { preflightKlingAiVideoAccess: async () => { events.push("kling-preflight"); }, generateOriginalAiVideoClips: async (args: Row) => {
      events.push("video"); videoCalls.push(args);
      if (failure === "video" && (!options.primaryVideoFailureOnly || videoCalls.length === 1)) throw (videoCalls.length === 1 ? options.videoError : options.fallbackVideoError) || new Error(videoCalls.length === 1 ? "selected_video_unavailable" : "fallback_video_unavailable");
      return { provider: options.nativeVideoProvider || "vercel-ai-gateway", model: "test-grok", warnings: [], estimatedCostMicroUsd: 0,
        clips: [{ buffer: Buffer.from("synthetic-native-video"), mediaType: "video/mp4",
          requestId: options.providerRequestId === null ? undefined : options.providerRequestId || "test-provider-request",
          observation: options.providerObservation, durationSeconds: 15, sourceStartSeconds: 0 }] };
    } }],
    ["@/lib/aiVideoProviderTypes", { AiVideoProviderBillableFailure, isAiVideoProviderBillableFailure: () => false, getAiVideoProviderRecoverableStatus }],
    ["@/lib/aiVideoReliability", { classifyVeoFailure }],
    ["@/lib/aiMediaGenerationQuotaPolicy", { getAiMediaVideoMaxDuration: () => 30 }],
    ["@/lib/aiMediaCreditQuoteServer", { quoteAiMediaRequest: (_id: string, original: contracts.AiMediaGenerationRequest) => ({ withNarration: original.withNarration }) }],
    ["@/lib/aiMediaVideoTimeline", { getAiMediaVideoSegmentDurations }],
    ["@/lib/aiMediaVideoTemporaryImages", { preflightAiMediaVideoTemporaryImages: async () => {} }],
  ];
  for (const [name, value] of entries) modules.set(name, value);
  modules.set("@/lib/aiMediaNarrationPreparation", loadNarrationPreparationRuntime(modules));
  const filename = path.resolve("lib/aiMediaGenerationServer.ts");
  const source = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const moduleRecord = { exports: {} as { generateAndSaveAiMedia: (args: Row) => Promise<Row> } };
  const nativeRequire = createRequire(import.meta.url);
  new Function("module", "exports", "require", "console", source)(moduleRecord, moduleRecord.exports, (name: string) => {
    if (modules.has(name)) return modules.get(name);
    if (name.startsWith("node:")) return nativeRequire(name);
    throw new Error(`unexpected_test_dependency:${name}`);
  }, { info() {}, warn(...values: unknown[]) { warnings.push(values); }, error() {} });
  return { warnings, overlayCalls, transparentCalls, promptCalls, nativeQaCalls, events, videoCalls, ttsCalls, narrationCalls, soundtrackCalls, composeCalls, saved, contractCalls, seedCalls, googleFallbackCalls, voicePreflightCalls, localFallbackCalls,
    generate: (original: contracts.AiMediaGenerationRequest, execution: Row = {}) => moduleRecord.exports.generateAndSaveAiMedia({ request: original, accountId: "test-account", authUserId: "test-actor", jobId: "test-job", supabase: {}, ...execution }) };
}

test("Studio exact copy reaches its native provider without a local text layer, replacement audio or another render", async () => {
  const exactText = "Pack été — 39,90 €\nJusqu’au 30 juin";
  const input = request("grok-lite", { durationSeconds: 8, teamVideoSpeechMode: "voiceover", withNarration: true,
    textMode: "exact", exactText, videoTextPosition: "top" });
  const env = harness(undefined, false, { nativeVoiceover: true,overlayFailure:true }), checkpoints: Row[] = [];
  await env.generate(input, { onCompositionReady: async (value: Row) => { checkpoints.push(value); } });
  assert.equal(env.videoCalls.length, 1); assert.equal(env.ttsCalls.length, 0); assert.equal(env.composeCalls.length, 1);
  assert.equal(env.overlayCalls.length,0);assert.equal((env.videoCalls[0].request as Row).exactText,exactText);
  assert.equal((env.videoCalls[0].request as Row).videoTextPosition,"top");
  assert.deepEqual(env.composeCalls[0].overlays,[Buffer.from("transparent-overlay")]);assert.equal(env.composeCalls[0].nativeAudioMode,"dialogue");
  assert.notEqual((checkpoints[0].metadata as Row).video_text_overlay_required,true);assert.equal(env.saved.length,1);
});

test("Studio pending HeyGen keeps native exact words without requesting local text finishing", async () => {
  const pending = new pendingVideo.AiVideoProviderPending({ provider: "heygen-direct", model: "heygen-avatar-iv", videoId: "accepted-text-video", temporaryVoiceIds: [], temporaryAvatarGroupIds: [], temporaryAssetIds: [], estimatedCostMicroUsd: 640000 });
  const env = harness("video", false, { videoError: pending }), checkpoints: Row[] = [];
  const input = request("heygen-avatar", { durationSeconds: 10, teamVideoSpeechMode: "characters", withNarration: false,
    textMode: "exact", exactText: "MCD — 39,90 €", videoTextPosition: "bottom" });
  await assert.rejects(env.generate(input, { onCompositionReady: async (value: Row) => { checkpoints.push(value); } }), error => error === pending);
  assert.equal(checkpoints.length,1);assert.equal(checkpoints[0].providerReceiptOnly,true);
  assert.deepEqual((checkpoints[0].input as Row).overlays,[Buffer.alloc(0)],"the accepted supplier receipt stores only an empty scene placeholder");
  assert.notEqual((checkpoints[0].metadata as Row).video_text_overlay_required,true);
  assert.equal((checkpoints[0].metadata as Row).video_finishing_requested,false);
  assert.equal((env.videoCalls[0].request as Row).exactText,input.exactText);
  assert.equal(env.overlayCalls.length,0);assert.equal((checkpoints[0].input as Row).nativeAudioMode,"dialogue");assert.equal(env.videoCalls.length,1);
});

test("new Studio speaking-photo HeyGen forwards all visuals natively while retaining the original music and captions finishing", async () => {
  for (const creationMode of ["free", "guided"] as const) {
    const voice = narratorReference();
    const pending = new pendingVideo.AiVideoProviderPending({ provider: "heygen-direct", model: "heygen-avatar-iv", videoId: "accepted-photo-native-visuals",
      temporaryVoiceIds: [], temporaryAvatarGroupIds: [], temporaryAssetIds: [], estimatedCostMicroUsd: 640000 });
    const env = harness("video", true, { videoError: pending, overlayFailure: true }), checkpoints: Row[] = [];
    const input = request("heygen-avatar", { creationMode, durationSeconds: 8, teamVideoMode: "cinematic", teamVideoSpeechMode: "characters",
      identityConsent: true, teamVideoProviderConsent: "heygen-avatar", withNarration: false, withMusic: true, soundtrackId: "jazz-velours", withSubtitles: true,
      spokenScript: "Bonjour, je façonne un vase.", textMode: "exact", exactText: "Atelier — savoir-faire français", withText: true,
      useBusinessDna: true, logoMode: "visible", inspirationImages: [
        { mimeType: "image/png", data: "A".repeat(88), role: "character", usage: "required", characterIndex: 1,
          voiceMode: "provided", voiceSample: voice.sample },
        { mimeType: "image/png", data: "B".repeat(88), role: "environment", usage: "required" },
        { mimeType: "image/png", data: "C".repeat(88), role: "product", usage: "required" },
      ] });
    const before = structuredClone(input);
    await assert.rejects(env.generate(input, { onCompositionReady: async (value: Row) => { checkpoints.push(value); } }), error => error === pending);
    assert.deepEqual(input, before); assert.equal(env.videoCalls.length, 1);
    const sent = env.videoCalls[0];
    assert.equal(sent.nativeHeygenVisualComposition, true); assert.deepEqual(sent.officialLogo, Buffer.from("official-test-logo"));
    assert.deepEqual((sent.request as Row).inspirationImages, input.inspirationImages);
    assert.equal((sent.request as Row).exactText, input.exactText); assert.equal((sent.request as Row).withMusic, true);
    assert.equal(env.overlayCalls.length, 0, "no duplicate local logo or lettering is rendered");
    assert.equal(env.ttsCalls.length, 0, "character speech keeps its original native voice");
    assert.equal(env.voicePreflightCalls.length, 1); assert.deepEqual(env.voicePreflightCalls[0].images, input.inspirationImages);
    assert.equal(env.soundtrackCalls.length, 1); assert.equal(env.soundtrackCalls[0].soundtrackId, "jazz-velours");
    assert.equal(checkpoints.length, 2, "the original audio/caption finishing remains durable");
    assert.equal(checkpoints[0].providerReceiptOnly, true); assert.equal((checkpoints[0].metadata as Row).video_finishing_requested, true);
    assert.deepEqual((checkpoints[0].input as Row).overlays,[Buffer.alloc(0)],"the provider ID is durable with an empty placeholder before optional audio/caption finishing");
    const finishing = checkpoints[1].input as Row;
    assert.equal(finishing.soundtrack, soundtrack); assert.equal(finishing.narration, null); assert.equal(finishing.nativeAudioMode, "dialogue");
    assert.deepEqual(finishing.overlays, [Buffer.from("transparent-overlay")]);
    assert.deepEqual(finishing.subtitles, creationMode === "free" ? { script: "Bonjour, je façonne un vase.", source: "native" } : undefined,
      "caption availability keeps the original Free/guided contract");
    assert.notEqual((checkpoints[1].metadata as Row).video_text_overlay_required, true);
  }
});

test("new HeyGen photo visuals alone need no local finishing while non-Studio jobs retain their base policy", async () => {
  const picture = { mimeType: "image/png", data: "A".repeat(88), role: "character", usage: "required", characterIndex: 1 };
  const pending = new pendingVideo.AiVideoProviderPending({ provider: "heygen-direct", model: "heygen-avatar-iv", videoId: "accepted-photo-no-visual-finishing",
    temporaryVoiceIds: [], temporaryAvatarGroupIds: [], temporaryAssetIds: [], estimatedCostMicroUsd: 640000 });
  const env = harness("video", true, { videoError: pending }), checkpoints: Row[] = [];
  const input = request("heygen-avatar", { durationSeconds: 8, teamVideoSpeechMode: "characters", withNarration: false, withMusic: false, withSubtitles: false,
    identityConsent: true, teamVideoProviderConsent: "heygen-avatar", useBusinessDna: true, logoMode: "visible",
    textMode: "exact", withText: true, exactText: "Notre atelier", inspirationImages: [picture] });
  await assert.rejects(env.generate(input, { onCompositionReady: async (value: Row) => { checkpoints.push(value); } }), error => error === pending);
  assert.equal(checkpoints.length, 1); assert.equal((checkpoints[0].metadata as Row).video_finishing_requested, false);
  assert.equal(env.overlayCalls.length, 0); assert.equal(env.soundtrackCalls.length, 0); assert.equal(env.ttsCalls.length, 0);
  for (const patch of [
    { source: "booster", creationMode: "guided", videoEngine: "heygen-avatar", teamVideoSpeechMode: "characters" },
    { source: "booster", creationMode: "guided", videoEngine: "kling", teamVideoSpeechMode: "characters" },
    { source: "booster", creationMode: "guided", videoEngine: "heygen-avatar", teamVideoSpeechMode: "voiceover" },
  ]) {
    const old = harness(undefined, true);
    await old.generate(request(patch.videoEngine as contracts.AiMediaVideoEngine, { ...patch, durationSeconds: 8, withNarration: false, withMusic: false,
      withSubtitles: false, useBusinessDna: true, logoMode: "visible", textMode: "exact", withText: true, exactText: "Notre atelier",
      identityConsent: true, teamVideoProviderConsent: patch.videoEngine, inspirationImages: [picture] }));
    assert.equal(old.videoCalls[0].nativeHeygenVisualComposition, undefined); assert.equal(old.videoCalls[0].officialLogo, undefined);
    assert.ok(old.overlayCalls.length > 0, "unrelated base routes retain their existing visual finishing");
  }
});

for(const model of AI_MEDIA_AVAILABLE_VIDEO_MODELS)test(`${model.id}: Studio native logo and exact words retain music, selected speech and captions with one commercial start`,async()=>{
  const env=harness(undefined,true,{nativeVoiceover:true,overlayFailure:true,realProviderContract:true}),checkpoints:Row[]=[];
  const exactText="Offre été — 39,90 €",inspirationImages=[{mimeType:"image/png",data:"A".repeat(88),role:"product",usage:"required"}];
  const input=request(model.id,{durationSeconds:8,videoResolution:model.resolutions[0],useBusinessDna:true,
    withMusic:true,soundtrackId:"jazz-velours",withSubtitles:true,spokenScript:script,
    withText:true,textMode:"exact",exactText,videoTextPosition:"top",inspirationImages});
  const before=structuredClone(input);let billingStarts=0;
  await env.generate(input,{onBillableWorkStarted:async()=>{billingStarts++;},onCompositionReady:async(value:Row)=>{checkpoints.push(value);}});
  assert.deepEqual(input,before);assert.equal(billingStarts,1);assert.equal(env.videoCalls.length,1);assert.equal(env.saved.length,1);
  assert.equal(env.overlayCalls.length,0);assert.equal(env.ttsCalls.length,0);assert.equal(env.nativeQaCalls.length,0);
  assert.equal(env.localFallbackCalls.length,0);assert.equal(env.googleFallbackCalls.length,0);
  const call=env.videoCalls[0],sent=call.request as contracts.AiMediaGenerationRequest;
  assert.equal(sent.videoEngine,model.id);assert.equal(sent.exactText,exactText);assert.equal(sent.videoTextPosition,"top");
  assert.equal(sent.narrationVoice,input.narrationVoice);assert.equal(sent.narrationVoiceVariant,input.narrationVoiceVariant);
  assert.deepEqual(call.nativeNarrationLines,[script]);assert.deepEqual(call.officialLogo,Buffer.from("official-test-logo"));
  const compose=env.composeCalls[0];assert.equal(compose.nativeAudioMode,"dialogue");assert.equal(compose.narration,null);
  assert.equal(compose.soundtrack,soundtrack);assert.deepEqual(compose.subtitles,{script,source:"native"});
  assert.deepEqual(compose.overlays,[Buffer.from("transparent-overlay")]);
  assert.equal(env.soundtrackCalls[0].soundtrackId,"jazz-velours");assert.equal(checkpoints.length,1);
  const checkpoint=checkpoints[0].input as Row;assert.equal(checkpoint.soundtrack,soundtrack);assert.deepEqual(checkpoint.subtitles,compose.subtitles);
  assert.equal(checkpoint.nativeAudioMode,"dialogue");assert.deepEqual(checkpoint.overlays,compose.overlays);
  assert.notEqual((checkpoints[0].metadata as Row).video_text_overlay_required,true);
  const provenance=(env.saved[0].metadata as Row).provenance as Row;
  assert.equal(provenance.native_studio_visual_composition,true);assert.equal(provenance.exact_logo_applied,false);
  assert.equal(provenance.logo_application_method,"native_provider");
  const needsFrame=model.id!=="kling"&&model.id!=="kling-flash";
  assert.equal(env.seedCalls.length,Number(needsFrame));
  if(needsFrame){
    const seed=env.seedCalls[0];assert.equal(seed.imageEngine,"openai");assert.deepEqual(seed.officialLogo,Buffer.from("official-test-logo"));
    assert.deepEqual(seed.identityReferences,[Buffer.from("sanitized-reference")]);
    assert.deepEqual(seed.referenceRoles,input.inspirationImages.map(({role,usage,characterIndex})=>({role,usage,characterIndex})));
    assert.match(String(seed.prompt),/Offre été — 39,90 €/);assert.equal((env.promptCalls[0].request as Row).withNarration,false);
    if(model.id==="wan27"){
      assert.deepEqual(sent.inspirationImages,input.inspirationImages);assert.deepEqual(call.nativeStudioFirstFrame,{data:Buffer.from("synthetic-seed-image").toString("base64"),mimeType:"image/jpeg"});
    }else{
      assert.equal(sent.inspirationImages.length,1);assert.equal(sent.inspirationImages[0].data,Buffer.from("synthetic-seed-image").toString("base64"));
    }
  }else assert.deepEqual(sent.inspirationImages,input.inspirationImages);
});

test("Studio scene preparation failure cannot buy a video or silently replace its chosen engine",async()=>{
  const env=harness("seed",true),input=request("omni",{durationSeconds:8,useBusinessDna:true,withNarration:false});
  await assert.rejects(env.generate(input),/synthetic-seed-unavailable/);
  assert.equal(env.seedCalls.length,1);assert.equal(env.videoCalls.length,0);assert.equal(env.googleFallbackCalls.length,0);assert.equal(env.saved.length,0);
});

test("Studio branded Omni scene retains both original AI character genders and styles after the visual frame is prepared",async()=>{
  const env=harness(undefined,true),input=request("omni",{durationSeconds:8,useBusinessDna:true,teamVideoSpeechMode:"characters",withNarration:false,
    identityMode:"reference_team",identityConsent:true,teamVideoProviderConsent:"omni",teamVideoVeoConsent:true,
    inspirationImages:[{mimeType:"image/png",data:"A".repeat(88),role:"character",usage:"required",characterIndex:1,voiceMode:"ai",aiVoiceGender:"male",aiVoiceVariant:"Charon"},
      {mimeType:"image/png",data:"B".repeat(88),role:"character",usage:"required",characterIndex:2,voiceMode:"ai",aiVoiceGender:"female",aiVoiceVariant:"Kore"}]});
  const before=structuredClone(input);await env.generate(input);assert.deepEqual(input,before);
  assert.equal(env.seedCalls.length,1);assert.equal(env.videoCalls.length,1);assert.equal(env.ttsCalls.length,0);
  assert.equal((env.videoCalls[0].request as contracts.AiMediaGenerationRequest).inspirationImages.length,1);
  const direction=String(env.videoCalls[0].originalCharacterVoiceDirection);
  assert.match(direction,/Character 1 within the complete scene \(original reference 1\): male, calm, clear and informative/);
  assert.match(direction,/Character 2 within the complete scene \(original reference 2\): female, confident, composed and professional/);
  assert.doesNotMatch(direction,/Character [12]\/Image [12]/,"the original per-photo labels cannot identify two separate files after scene composition");
  assert.equal(env.composeCalls[0].nativeAudioMode,"dialogue");assert.equal(env.overlayCalls.length,0);
});

test("guided Studio scene preparation keeps Alice and Bob named in their original references, first-shot copy and explicit Texts choice",async()=>{
  const plan={companyName:"Atelier",headline:"Notre savoir-faire",subline:"Une journée à l’atelier",cta:"",scenes:[
    {eyebrow:"",title:"PREMIER PLAN",body:"Le geste précis.",visualBrief:"Bob et Alice près de l’établi.",spokenLine:"Bonjour.",layout:"editorial"},
    {eyebrow:"",title:"SECOND PLAN À GARDER POUR LA SUITE",body:"Une autre scène.",visualBrief:"Le produit terminé.",spokenLine:"Merci.",layout:"editorial"},
  ]};
  for(const withText of [true,false]){
    const env=harness(undefined,true,{plan,realProviderContract:true}),input=request("omni",{creationMode:"guided",inputMode:"essential",durationSeconds:16,sceneMode:"multi",
      subjectSource:"custom",idea:"Bob et Alice présentent notre atelier.",aiInstruction:"Placer le logo officiel en bas à gauche.",
      withNarration:false,teamVideoMode:"cinematic",teamVideoSpeechMode:"characters",withText,textMode:withText?"ai":"none",videoTextPosition:"top",logoMode:"visible",
      identityMode:"reference_team",identityConsent:true,teamVideoProviderConsent:"omni",teamVideoVeoConsent:true,
      inspirationImages:[{mimeType:"image/png",data:"A".repeat(88),role:"environment",usage:"required"},
        {mimeType:"image/png",data:"B".repeat(88),role:"character",usage:"required",characterIndex:2,characterName:"Bob",voiceMode:"ai",aiVoiceGender:"male",aiVoiceVariant:"Charon"},
        {mimeType:"image/png",data:"C".repeat(88),role:"product",usage:"required"},
        {mimeType:"image/png",data:"D".repeat(88),role:"character",usage:"required",characterIndex:1,characterName:"Alice",voiceMode:"ai",aiVoiceGender:"female",aiVoiceVariant:"Kore"}]});
    const before=structuredClone(input);await env.generate(input);assert.deepEqual(input,before);
    assert.equal(env.seedCalls.length,1);assert.equal(env.videoCalls.length,1);assert.equal(env.overlayCalls.length,0);
    const promptInput=env.promptCalls.filter(call=>(call.request as Row).kind==="image").at(-1)!;assert.ok(promptInput);
    const frameRequest=promptInput.request as Row;
    assert.equal(frameRequest.withText,withText);assert.equal(frameRequest.textMode,withText?"ai":"none");assert.equal(frameRequest.imageTextPosition,input.videoTextPosition||"bottom");
    assert.equal(frameRequest.withNarration,false);assert.equal(frameRequest.withMusic,false);assert.equal(frameRequest.withSubtitles,false);
    assert.deepEqual((promptInput.copy as Row).scenes,[plan.scenes[0]],"the first visual frame cannot combine copy from a later guided scene");
    assert.deepEqual(env.seedCalls[0].officialLogo,Buffer.from("official-test-logo"));
    assert.deepEqual(env.seedCalls[0].identityReferences,Array.from({length:4},()=>Buffer.from("sanitized-reference")));
    assert.deepEqual(env.seedCalls[0].referenceRoles,input.inspirationImages.map(({role,usage,characterIndex})=>({role,usage,characterIndex})));
    const cast=String(env.videoCalls[0].originalSceneReferenceDirection);
    assert.match(cast,/original reference 2: character 2, name="Bob"/);assert.match(cast,/original reference 4: character 1, name="Alice"/);
    assert.match(cast,/reference order from left to right/);assert.match(cast,/never visible labels/);
    assert.ok(String(env.seedCalls[0].prompt).includes(cast));assert.match(String(env.seedCalls[0].prompt),/logo officiel en bas à gauche/);
    assert.equal((env.videoCalls[0].request as contracts.AiMediaGenerationRequest).inspirationImages.length,1);
  }
});

test("permitted raw-provider fallbacks keep the physical logo and a fresh scene contract with one commercial start, while uncertain or bound-voice jobs never retry",async()=>{
  for(const engine of ["kling","wan27"] as const){
    const primary=Object.assign(new Error("selected_video_unavailable"),{statusCode:503});
    const makeRequest=()=>request(engine,{durationSeconds:8,useBusinessDna:true,withNarration:false,withMusic:true,soundtrackId:"jazz-velours",
      withText:true,textMode:"exact",exactText:"Notre atelier — 39,90 €",inspirationImages:[{mimeType:"image/png",data:"A".repeat(88),role:"product",usage:"required"}]});
    const env=harness("video",true,{videoError:primary,primaryVideoFailureOnly:true,realProviderContract:true}),input=makeRequest();
    const before=structuredClone(input);let billingStarts=0;
    await env.generate(input,{onBillableWorkStarted:async()=>{billingStarts++;}});assert.deepEqual(input,before);
    assert.equal(billingStarts,1);assert.equal(env.videoCalls.length,2);assert.equal(env.seedCalls.length,1);assert.equal(env.saved.length,1);
    assert.equal(env.overlayCalls.length,0);assert.equal(env.ttsCalls.length,0);assert.equal(env.localFallbackCalls.length,0);
    assert.deepEqual(env.seedCalls[0].officialLogo,Buffer.from("official-test-logo"));
    assert.deepEqual(env.seedCalls[0].identityReferences,[Buffer.from("sanitized-reference")]);
    const first=env.videoCalls[0],fallback=env.videoCalls[1],fallbackRequest=fallback.request as contracts.AiMediaGenerationRequest;
    assert.equal((first.request as Row).videoEngine,engine);assert.notEqual(fallbackRequest.videoEngine,engine);
    assert.deepEqual(fallbackRequest.inspirationImages,[{data:Buffer.from("synthetic-seed-image").toString("base64"),mimeType:"image/jpeg",role:"inspiration",usage:"required"}]);
    assert.equal(fallbackRequest.exactText,input.exactText);assert.equal(fallbackRequest.withMusic,true);assert.equal(fallbackRequest.soundtrackId,"jazz-velours");
    assert.deepEqual(fallback.officialLogo,Buffer.from("official-test-logo"));assert.equal(env.contractCalls.length,2);
    assert.deepEqual(env.contractCalls[1].request,fallbackRequest);assert.notEqual((first.providerContract as Row).sha256,(fallback.providerContract as Row).sha256);
    assert.deepEqual(env.events.filter(event=>event==="seed"||event==="video"),engine==="kling"?["video","seed","video"]:["seed","video","video"]);
    assert.equal(env.composeCalls[0].soundtrack,soundtrack);assert.equal(env.composeCalls[0].nativeAudioMode,"mute");
    for(const error of [Object.assign(new Error("fetch failed after submission"),{statusCode:503}),
      new AiVideoProviderBillableFailure({provider:"kling-direct",model:"test",stage:"provider_submission",details:"uncertain"})]){
      const stopped=harness("video",true,{videoError:error,primaryVideoFailureOnly:true});
      await assert.rejects(stopped.generate(makeRequest()),caught=>caught===error);
      assert.equal(stopped.videoCalls.length,1);assert.equal(stopped.seedCalls.length,engine==="wan27"?1:0);assert.equal(stopped.saved.length,0);
    }
  }
  const boundFailure=Object.assign(new Error("selected_video_unavailable"),{statusCode:503}),voice=narratorReference();
  const bound=harness("video",true,{videoError:boundFailure,primaryVideoFailureOnly:true});
  const input=request("kling",{durationSeconds:8,useBusinessDna:true,withNarration:false,teamVideoSpeechMode:"characters",spokenScript:"Bonjour.",
    identityConsent:true,inspirationImages:[{mimeType:"image/png",data:"A".repeat(88),role:"character",usage:"required",characterIndex:1,voiceMode:"provided",voiceSample:voice.sample}]});
  await assert.rejects(bound.generate(input),caught=>caught===boundFailure);assert.equal(bound.videoCalls.length,1);assert.equal(bound.seedCalls.length,0);assert.equal(bound.saved.length,0);
});

test("Studio native branding preserves a supplied narrator, its selected music and exact captions without another voice or video",async()=>{
  const env=harness(undefined,true,{overlayFailure:true}),voice=narratorReference(),checkpoints:Row[]=[];
  const input=request("grok-lite",{durationSeconds:8,useBusinessDna:true,withText:true,textMode:"exact",exactText:"Notre atelier",
    withMusic:true,soundtrackId:"jazz-velours",withSubtitles:true,spokenScript:script,
    narrationVoiceMode:"provided",narrationVoiceSample:voice.sample,narrationVoiceConsent:true});
  const before=structuredClone(input);let billingStarts=0;
  await env.generate(input,{preparedNarrationVoice:voice.prepared,onBillableWorkStarted:async()=>{billingStarts++;},onCompositionReady:async(value:Row)=>{checkpoints.push(value);}});
  assert.deepEqual(input,before);assert.equal(billingStarts,1);assert.equal(env.seedCalls.length,1);assert.equal(env.videoCalls.length,1);
  assert.equal(env.ttsCalls.length,1);assert.equal(env.ttsCalls[0].reference,voice.prepared);
  assert.ok(env.events.indexOf("audio-preflight")<env.events.indexOf("seed"));assert.ok(env.events.indexOf("seed")<env.events.indexOf("video"));
  assert.equal(env.overlayCalls.length,0);assert.equal(env.saved.length,1);assert.equal(env.composeCalls[0].nativeAudioMode,"mute");
  assert.equal((env.composeCalls[0].narration as Row).voice,"provided");assert.equal(env.composeCalls[0].soundtrack,soundtrack);
  assert.deepEqual(env.composeCalls[0].subtitles,{script});assert.deepEqual((checkpoints[0].input as Row).subtitles,{script});
  assert.deepEqual(env.composeCalls[0].overlays,[Buffer.from("transparent-overlay")]);
});

for (const engine of ["grok-lite","wan27","kling"] as const) for (const nativeMode of ["characters","voiceover"] as const) {
  test(engine+" delivers native "+nativeMode+" without buying a speech audit, replacing audio or resubmitting", async () => {
    const env=harness(undefined,false,{nativeVoiceover:nativeMode==="voiceover",nativeQaError:new Error("QA must never run")});
    const original=request(engine,{teamVideoSpeechMode:nativeMode,withNarration:nativeMode==="voiceover",
      freePrompt:"Deux personnes présentent leur entreprise dans un jardin."});
    let billingStarts=0; const checkpoints:Row[]=[];
    await env.generate(original,{onBillableWorkStarted:async()=>{billingStarts++;},onCompositionReady:async(value:Row)=>{checkpoints.push(value);}});
    assert.equal(env.videoCalls.length,1);assert.equal(billingStarts,1);assert.equal(env.nativeQaCalls.length,0);
    assert.equal(env.ttsCalls.length,0);assert.equal(env.localFallbackCalls.length,0);
    assert.equal(env.saved.length,1);assert.equal(env.composeCalls.length,1);assert.equal(checkpoints.length,1);
    assert.equal(env.composeCalls[0].nativeAudioMode,"dialogue");assert.equal(env.composeCalls[0].narration,null);
    assert.deepEqual((env.composeCalls[0].clips as Row[])[0].buffer,Buffer.from("synthetic-native-video"));
    const gateway=(env.saved[0].metadata as Row).gateway as Row;
    assert.equal((gateway.quality_assurance as Row).policy,"provider_output");
    assert.ok(!(gateway.warnings as string[]).includes("native_speech_review_recommended"));
  });
}
for (const engine of ["wan27", "heygen"] as const) {
  for (const characterCount of [1, 2]) test(`${engine}: real Free server preserves ${characterCount} original character references and their own supplied voices without precomposition or fallback`, async () => {
    const now = Date.now();
    const voiceSample = { path: `_studio-voice-references/${new Date(now).toISOString().slice(0, 10)}/test-account__${now}__${randomUUID()}.wav`,
      name: "voice-of-first-character.wav", mimeType: "audio/wav", durationSeconds: 5, sizeBytes: 160_044 };
    const secondVoiceSample = { ...voiceSample, path: voiceSample.path.replace(/[0-9a-f-]{36}\.wav$/, `${randomUUID()}.wav`),
      name: "voice-of-second-character.wav" };
    const original = request(engine, { durationSeconds: 8, videoResolution: engine === "heygen" ? "768p" : "720p",
      inputMode: "essential", teamVideoSpeechMode: "characters", withNarration: false,
      spokenScript: characterCount === 2 ? "Bonjour, je façonne un vase. Et moi, je le décore." : "Bonjour, je façonne un vase.",
      identityConsent: true, identityReferenceSetId: randomUUID(), teamVideoProviderConsent: engine,
      freePrompt: characterCount === 2
        ? "Le premier personnage dit : « Bonjour, je façonne un vase. » La seconde répond : « Et moi, je le décore. » Chacun parle avec sa propre voix."
        : "Le premier personnage dit : « Bonjour, je façonne un vase. »",
      inspirationImages: Array.from({ length: characterCount }, (_, index) => ({ mimeType: "image/png", data: (index ? "B" : "A").repeat(88),
        role: "character", usage: "required", characterIndex: index + 1, voiceMode: "provided",
        voiceSample: index ? secondVoiceSample : voiceSample,
      })),
    });
    const before = structuredClone(original);
    for (const failure of [undefined, "video"] as const) {
      const env = harness(failure);
      if (failure) await assert.rejects(env.generate(original), /selected_video_unavailable/);
      else await env.generate(original);
      assert.deepEqual(original, before, "the server never rewrites the professional's original image/voice input");
      assert.equal(env.voicePreflightCalls.length, 1);
      assert.equal(env.voicePreflightCalls[0].videoEngine, engine);
      assert.equal(env.voicePreflightCalls[0].accountId, "test-account");
      assert.deepEqual(env.voicePreflightCalls[0].images, original.inspirationImages);
      assert.equal(env.videoCalls.length, 1, "a provider failure never tries another engine or regenerates the clip");
      const sent = env.videoCalls[0].request as contracts.AiMediaGenerationRequest;
      assert.equal(sent.videoEngine, engine); assert.equal(sent.teamVideoSpeechMode, "characters"); assert.equal(sent.withNarration, false);
      assert.deepEqual(sent.inspirationImages, original.inspirationImages, "each original photo keeps its own unchanged voice sample");
      assert.equal(env.videoCalls[0].identityTeamPrecomposed, undefined);
      if (characterCount === 2) {
        assert.equal(env.videoCalls[0].identityTeamMemberCount, 2);
        assert.equal(env.videoCalls[0].identityTeamProviderEgressConsent, engine);
        assert.deepEqual(sent.inspirationImages.map((image) => image.voiceMode), ["provided", "provided"]);
        assert.deepEqual(sent.inspirationImages.map((image) => image.voiceSample?.durationSeconds), [5, 5]);
        assert.notEqual(sent.inspirationImages[0].voiceSample?.path, sent.inspirationImages[1].voiceSample?.path);
      }
      assert.equal(env.seedCalls.length, 0); assert.equal(env.googleFallbackCalls.length, 0);
      assert.equal(env.events.includes("seed-normalize"), false);
      assert.equal(env.ttsCalls.length, 0); assert.equal(env.narrationCalls.length, 0); assert.equal(env.localFallbackCalls.length, 0);
      assert.equal(env.saved.length, failure ? 0 : 1); assert.equal(env.composeCalls.length, failure ? 0 : 1);
      if (!failure) {
        assert.equal(env.composeCalls[0].nativeAudioMode, "dialogue"); assert.equal(env.composeCalls[0].narration, null);
      }
    }
    const unavailable = harness("voice-preflight");
    await assert.rejects(unavailable.generate(original), /voice_reference_unavailable/);
    assert.equal(unavailable.voicePreflightCalls[0].videoEngine, engine);
    assert.equal(unavailable.videoCalls.length, 0); assert.equal(unavailable.seedCalls.length, 0); assert.equal(unavailable.ttsCalls.length, 0);
    assert.equal(unavailable.saved.length, 0); assert.equal(unavailable.localFallbackCalls.length, 0);
  });
}

test("a definite Veo rejection uses at most one compatible alternate and keeps its terminal error and requested resolution", async () => {
  for (const videoResolution of ["1080p", "720p"] as const) {
    const primary = Object.assign(new Error("selected_video_unavailable"), { statusCode: 503 });
    const fallback = new Error("fallback_video_unavailable");
    const env = harness("video", false, { videoError: primary, fallbackVideoError: fallback });
    await assert.rejects(env.generate(request("veo", { durationSeconds: 8, withNarration: false, videoResolution })), error => error === fallback);
    assert.equal(env.videoCalls.length, 2);
    assert.ok(env.videoCalls.every((call) => (call.request as Row).videoResolution === videoResolution));
  }
});

test("uncertain Veo submissions retain the exact error and never start an alternate paid film", async () => {
  for (const error of [
    Object.assign(new Error("ai_video_gateway_timeout"), { statusCode: 0 }),
    Object.assign(new Error("fetch failed after submission"), { statusCode: 503 }),
    Object.assign(new Error("AbortError"), { statusCode: 503 }),
    new Error("selected_video_unavailable"),
  ]) {
    const env = harness("video", false, { videoError: error });
    await assert.rejects(env.generate(request("veo", { durationSeconds: 8, withNarration: false })), caught => caught === error);
    assert.equal(env.videoCalls.length, 1);
    assert.equal(env.composeCalls.length, 0); assert.equal(env.saved.length, 0);
  }
});

test("supplier billing failures stop the real Free server before fallback, audio QA, composition or persistence", async () => {
  for (const engine of ["heygen", "grok-lite", "veo"] as const) {
    const billing = new Error("Video generation requires a minimum balance of $10. Your current balance is insufficient.");
    const env = harness("video", false, { videoError: billing });
    await assert.rejects(env.generate(request(engine, { durationSeconds: 8, videoResolution: engine === "heygen" ? "768p" : "720p", withNarration: false })), error => error === billing);
    assert.equal(env.videoCalls.length, 1, `${engine}: no alternate engine after supplier billing failure`);
    assert.equal((env.videoCalls[0].request as Row).videoEngine, engine);
    assert.equal(env.events.includes("native-qa"), false);
    assert.equal(env.composeCalls.length, 0);
    assert.equal(env.saved.length, 0);
    assert.equal(env.localFallbackCalls.length, 0);
    assert.equal(publicErrors.getAiMediaGenerationPublicError(billing).code, "AI_MEDIA_PROVIDER_BALANCE_INSUFFICIENT");
  }
});

test("Veo definite rejection can deliver one compatible fallback without a still-image substitute or another credit reservation", async () => {
  const error = Object.assign(new Error("definite upstream rejection"), { statusCode: 503 });
  const env = harness("video", false, { primaryVideoFailureOnly: true, videoError: error });
  await env.generate(request("veo", { durationSeconds: 8, withSubtitles: true, spokenScript: script }));
  assert.deepEqual(env.videoCalls.map(call => (call.request as Row).videoEngine), ["veo", "omni"]);
  assert.equal(env.videoCalls[1].canonicalPrompt, env.videoCalls[0].canonicalPrompt);
  assert.equal(env.videoCalls[1].providerContract, env.videoCalls[0].providerContract);
  assert.equal(env.localFallbackCalls.length, 0);
  assert.equal(env.seedCalls.length, 0);
  assert.equal(env.saved.length, 1);
});

test("direct Grok Lite forwards the absolute deadline and original two-clip request without preparing a still frame", async () => {
  const env = harness(), deadline = Date.now() + 760_000;
  const input = request("grok-lite", { durationSeconds: 30, videoResolution: "1080p", sceneMode: "multi", withNarration: false });
  await env.generate(input, { deadlineAt: deadline });
  assert.equal(env.videoCalls.length, 1);
  assert.equal(env.videoCalls[0].deadlineAt, deadline - 45_000);
  assert.equal(env.videoCalls[0].directVideo, true);
  assert.equal((env.videoCalls[0].plan as {scenes: unknown[]}).scenes.length, 2);
  assert.equal((env.videoCalls[0].request as Row).durationSeconds, 30);
  assert.equal(env.seedCalls.length, 0);
  assert.equal(env.composeCalls.length, 1);
});

test("native Auto IA reaches each compatible engine without a scene planner, narration copywriter, TTS or synthetic image", async () => {
  for (const { id: engine, resolutions, supportsTextToVideo } of EXECUTION_MODELS) {
    const env = harness();
    const input = request(engine, { durationSeconds: 8, videoResolution: resolutions[0], withSubtitles: true,
      ...(supportsTextToVideo ? {} : { inspirationImages: [{ mimeType: "image/png", data: "A".repeat(88), role: "product", usage: "required" }] }) });
    const before = structuredClone(input);
    await env.generate(input);
    assert.deepEqual(input, before, engine);
    assert.equal(env.videoCalls.length, 1, engine);
    assert.equal(env.ttsCalls.length, 0, engine);
    assert.equal(env.narrationCalls.length, 0, engine);
    assert.equal(env.seedCalls.length, 0, engine);
    assert.equal(env.localFallbackCalls.length, 0, engine);
    assert.equal(env.videoCalls[0].directVideo, true, engine);
    assert.equal(env.videoCalls[0].canonicalPrompt, input.freePrompt, engine);
    assert.equal(env.videoCalls[0].canonicalPromptSha256, createHash("sha256").update(input.freePrompt!).digest("hex"), engine);
    assert.equal((env.videoCalls[0].request as Row).withNarration, true, engine);
    assert.equal((env.videoCalls[0].request as Row).withSubtitles, true, "unknown Auto words remain the native provider's caption responsibility");
    assert.equal(env.composeCalls[0].subtitles, undefined, "local captions cannot invent an Auto transcript");
    assert.equal(env.composeCalls[0].nativeAudioMode, "dialogue", engine);
    assert.equal(env.composeCalls[0].narration, null, engine);
    const metadata = env.saved[0].metadata as Row;
    assert.equal(((metadata.gateway as Row).narration as Row).script_source, "provider_auto", engine);
  }
});

test("native exact narration keeps its words and selected speaker settings without synthesizing another voice", async () => {
  for (const engine of ["grok-lite", "wan27", "kling", "veo"] as const) {
    const env = harness();
    const input = request(engine, { durationSeconds: 8, spokenScript: script, narrationVoice: "female", narrationVoiceVariant: "Kore", withSubtitles: true });
    await env.generate(input);
    assert.equal(env.ttsCalls.length, 0, engine);
    assert.deepEqual(env.videoCalls[0].nativeNarrationLines, [script], engine);
    assert.equal((env.videoCalls[0].request as Row).narrationVoice, "female", engine);
    assert.equal((env.videoCalls[0].request as Row).withSubtitles, false, engine);
    assert.equal(env.composeCalls[0].nativeAudioMode, "dialogue", engine);
    assert.deepEqual(env.composeCalls[0].subtitles, { script, source: "native" }, engine);
    assert.equal(env.composeCalls[0].narration, null, engine);
    assert.equal(input.withSubtitles, true, "the user's checked setting remains unchanged");
  }
});

test("Kling Flash exact character captions are composed once locally only when enabled while preserving all native voices", async () => {
  const exactDialogue = [
    { speaker: "character", characterIndex: 1, text: "Bonjour, bienvenue." },
    { speaker: "character", characterIndex: 2, text: "Ensemble, avançons." },
  ];
  const inspirationImages = [
    { mimeType: "image/png", data: "A".repeat(88), role: "character", usage: "required", characterIndex: 1,
      voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Charon" },
    { mimeType: "image/png", data: "B".repeat(88), role: "character", usage: "required", characterIndex: 2,
      voiceMode: "ai", aiVoiceGender: "female", aiVoiceVariant: "Kore" },
    ...["C", "D", "E"].map(value => ({ mimeType: "image/png", data: value.repeat(88), role: "environment", usage: "inspiration" })),
  ];
  for (const withSubtitles of [true, false]) {
    const env = harness(undefined, false, { nativeVideoProvider: "kling-direct" }), checkpoints: Row[] = [];
    const input = request("kling-flash", { durationSeconds: 4, teamVideoSpeechMode: "characters", withNarration: false,
      identityConsent: true, teamVideoProviderConsent: "kling-flash", exactDialogue, inspirationImages, withSubtitles });
    const original = structuredClone(input);
    await env.generate(input, { onCompositionReady: async (value: Row) => { checkpoints.push(value); } });
    assert.deepEqual(input, original);
    assert.equal(env.videoCalls.length, 1);
    const sent = env.videoCalls[0].request as contracts.AiMediaGenerationRequest;
    assert.equal(sent.withSubtitles, false, "the provider cannot also burn the locally owned captions");
    assert.deepEqual(sent.exactDialogue, input.exactDialogue);
    assert.deepEqual(sent.inspirationImages, input.inspirationImages);
    assert.equal((env.contractCalls[0].request as Row).withSubtitles, false);
    const providerPrompt = directVideo.buildAiMediaDirectVideoScenePrompt({ request: sent,
      plan: env.videoCalls[0].plan as ReturnType<typeof directVideo.buildAiMediaDirectVideoPlan> }, 0, 4);
    assert.match(providerPrompt, /Subtitles: disabled, including speech captions requested in the brief/);
    const expected = withSubtitles ? { script: exactDialogue.map(turn => turn.text).join("\n"), source: "native" } : undefined;
    assert.deepEqual(env.composeCalls[0].subtitles, expected);
    assert.deepEqual((checkpoints[0].input as Row).subtitles, expected, "the same captions survive a local finishing retry");
    assert.equal(env.composeCalls[0].narration, null);
    assert.equal(env.composeCalls[0].nativeAudioMode, "dialogue");
    assert.equal(env.composeCalls[0].durationSeconds, 4);
    assert.deepEqual((env.composeCalls[0].clips as Row[])[0].buffer, Buffer.from("synthetic-native-video"));
    assert.equal(env.ttsCalls.length, 0);
    assert.equal(env.nativeQaCalls.length, 0);
    assert.equal(env.localFallbackCalls.length, 0);
    assert.equal(env.saved.length, 1);
  }
});

function narratorReference() {
  const now = Date.now();
  const sample = { path: `_studio-voice-references/${new Date(now).toISOString().slice(0, 10)}/test-account__${now}__11111111-1111-4111-8111-111111111111.wav`,
    durationSeconds: 6, sizeBytes: 192_044, name: "voice.wav", mimeType: "audio/wav" };
  return { sample, prepared: { accountId: "test-account", path: sample.path, buffer: Buffer.from("owned-reference"), durationSeconds: 6 } };
}

test("provided offscreen narration is prepared before video; its exact local captions never duplicate native captions", async () => {
  for (const withSubtitles of [false, true]) {
    const env = harness(), voice = narratorReference();
    const input = request("grok-lite", { durationSeconds: 10, withSubtitles, spokenScript: script,
      narrationVoiceMode: "provided", narrationVoiceSample: voice.sample, narrationVoiceConsent: true });
    const before = structuredClone(input);
    await env.generate(input, { preparedNarrationVoice: voice.prepared });
    assert.deepEqual(input, before);
    assert.equal((env.videoCalls[0].request as Row).withSubtitles, false);
    assert.equal((env.videoCalls[0].request as Row).withNarration, false);
    assert.deepEqual(env.composeCalls[0].subtitles, withSubtitles ? { script } : undefined);
    assert.equal((env.composeCalls[0].narration as Row).voice, "provided");
    assert.equal(env.composeCalls[0].nativeAudioMode, "mute");
    assert.ok(env.events.indexOf("audio-preflight") < env.events.indexOf("video"));
    assert.equal(env.seedCalls.length,0);
  }
});

for (const failure of ["tts", "audio-preflight"] as const) test("required provided narration " + failure + " failure stops before buying video", async () => {
  const env = harness(failure), voice = narratorReference();
  const input = request("grok-lite", { durationSeconds: 8, narrationVoiceMode: "provided", narrationVoiceSample: voice.sample, narrationVoiceConsent: true });
  await assert.rejects(env.generate(input, { preparedNarrationVoice: voice.prepared }), /ai_media_narration_unavailable/);
  assert.equal(env.videoCalls.length, 0);
  assert.equal(env.seedCalls.length, 0);
  assert.equal(env.saved.length, 0);
});

test("composition checkpoints contain reusable native clips and audio policy without exposing the raw brief", async () => {
  const env = harness(), checkpoints: Row[] = [], input = request("grok-lite");
  await env.generate(input, { onCompositionReady: async (checkpoint: Row) => {
    checkpoints.push(checkpoint);
    assert.ok(!env.events.includes("compose"));
  } });
  assert.equal(checkpoints.length, 1);
  assert.equal((checkpoints[0].input as Row).narration, null);
  assert.equal((checkpoints[0].input as Row).nativeAudioMode, "dialogue");
  assert.ok(!("signal" in (checkpoints[0].input as Row)));
  assert.ok(!JSON.stringify(checkpoints[0].metadata).includes(input.freePrompt!));
});

test("the actual server persists only observed upstream IDs and sanitized private observations in both finishing and saved metadata", async () => {
  for (const withProviderId of [true, false]) {
    const observation = { applicationRequestId: "separate-free-voiceover-test", responseReceived: true, resultReceived: true,
      ...(withProviderId ? { gatewayGenerationId: "gen_OBS1234567890", providerTaskId: "wan_task_1234567890" } : {}) };
    const env = harness(undefined, false, { providerRequestId: withProviderId ? "wan_task_1234567890" : null,
      providerObservation: { ...observation, headers: { authorization: "Bearer PRIVATE_AUTH_TOKEN" },
        prompt: "PRIVATE_PROMPT", audio: "PRIVATE_AUDIO", url: "https://private.invalid/?signature=SECRET" } });
    const checkpoints: Row[] = [];
    await env.generate(request("grok-lite", { withNarration: false }), { onCompositionReady: async (value: Row) => { checkpoints.push(value); } });
    const gateway = (env.saved[0].metadata as Row).gateway as Row;
    for (const metadata of [checkpoints[0].metadata as Row, gateway]) {
      assert.deepEqual(metadata.provider_request_ids, withProviderId ? ["wan_task_1234567890"] : []);
      assert.deepEqual(metadata.provider_observations, [observation]);
      assert.doesNotMatch(JSON.stringify(metadata), /PRIVATE_|SECRET|https?:|authorization|signature/);
    }
    assert.equal(env.videoCalls.length, 1);
  }
});

test("non-Studio guided branding keeps its existing local logo without an extra paid frame", async () => {
  for (const { id: engine, resolutions } of AI_MEDIA_AVAILABLE_VIDEO_MODELS) {
    const env = harness(undefined, true);
    const input = request(engine, { source:"booster",creationMode:"guided",logoMode:"discreet",withText:false,durationSeconds:8,videoResolution:resolutions[0],withNarration:false });
    const before = structuredClone(input);
    await env.generate(input);
    assert.deepEqual(input, before);
    assert.equal(env.videoCalls.length, 1, engine);
    assert.equal(env.seedCalls.length, 0, engine);
    assert.equal(env.ttsCalls.length, 0, engine);
    assert.ok(env.overlayCalls.some(call=>Buffer.isBuffer(call.logo)&&call.logo.equals(Buffer.from("official-test-logo"))));
    assert.equal((env.saved[0].metadata as {provenance: Row}).provenance.exact_logo_applied, true);
  }
});

test("short Veo Lite silent and Grok Lite exact briefs fit the unchanged provider budget with one relevant rich ADN projection", async (t) => {
  const instruction = "Conserver les objets utiles et représenter les références fidèlement.";
  const prohibition = "Ne jamais montrer de personne non demandée ni inventer de tarif ou de coordonnées.";
  const profile = {
    business: { companyName: "Atelier Démo", professionLabel: "Studio créatif", sectorLabel: "Communication",
      description: "Un studio créatif et une équipe professionnelle. ".repeat(32),
      services: Array.from({ length: 16 }, (_, index) => `Service créatif ${index + 1} pour les professionnels`),
      interventionZones: ["France"], strengths: ["Création soignée"], customerTypologies: ["Professionnels"] },
    preferences: { language: "fr", customInstructions: instruction, forbiddenInstructions: prohibition, premiumEnabled: true },
    memory: { mission: "Des créations utiles. ".repeat(20), specialties: ["Création visuelle"],
      targetAudiences: ["Professionnels"], customerNeeds: ["Communication créative"], differentiators: ["Identités distinctes"],
      values: ["Soin"], brandPersonality: ["Calme"], commitments: ["Respect des références"], recentNewsItems: [] },
  };
  const dnaContext = { localisation_editoriale: { zone: "France", sens: "Une activité de création au service des professionnels. ".repeat(10) },
    coordonnees: { telephone: "01 23 45 67 89", email: "contact@example.test", adresse: "10 rue Exemple" },
    liens: Object.fromEntries(["site_web", "facebook", "instagram", "linkedin"].map(key => [key, `https://example.test/${key}/${"archives/".repeat(18)}`])),
    informations_demandees: Array.from({ length: 10 }, (_, index) => `mission : Historique interne ${index + 1}. ${"Une longue présentation documentaire de l’entreprise. ".repeat(8)}`) };
  const cases = [
    { engine: "veo-lite", prompt: "Animez doucement le décor de référence avec un lent mouvement de caméra vers l’avant et une lumière chaleureuse. Conservez les objets, sans personnage ni parole. Courte séquence calme pour vérifier le mouvement et le texte à l’écran.", speech: undefined },
    { engine: "grok-lite", prompt: "Animez les lueurs du visuel numérique de référence avec un mouvement lent vers l’avant. Gardez une ambiance technologique bleue et violette, sans personnage. Ajoutez de petites particules lumineuses et une profondeur douce.", speech: "Bonjour, créons ensemble avec iNrCy." },
  ] as const;
  assert.equal(cases[0].prompt.length, 233);
  assert.equal(cases[1].prompt.length, 223);
  assert.ok(JSON.stringify(dnaContext).length > 3_200, "the former complete context alone exceeded the engine budget");
  for (const { engine, prompt, speech } of cases) for (const useBusinessDna of [true, false]) {
    const env = harness(undefined, true, { profile, dnaContext, realProviderContract: true });
    const input = request(engine, { durationSeconds: 4, freePrompt: prompt, useBusinessDna,
      withNarration: Boolean(speech), withSubtitles: false, ...(speech ? { exactDialogue: [{ speaker: "ai_voice", text: speech }] }
        : { textMode: "exact", exactText: "Été créatif — 15 €", videoTextPosition: "top" }),
      inspirationImages: [{ mimeType: "image/png", data: "A".repeat(88), role: "environment", usage: "required" }] });
    const original = structuredClone(input);
    await env.generate(input);
    const call = env.videoCalls[0];
    const compiled = directVideo.buildAiMediaDirectVideoScenePrompt({ request: call.request as contracts.AiMediaGenerationRequest,
      plan: call.plan as ReturnType<typeof directVideo.buildAiMediaDirectVideoPlan>,
      providerContract: call.providerContract as videoProviderContract.AiMediaVideoProviderContract,
      businessDnaDirection: call.businessDnaDirection as string | undefined, nativeNarrationLines: call.nativeNarrationLines as string[] | undefined }, 0, 4);
    assert.ok(compiled.length <= getAiMediaFreeVideoPromptMaxCharacters(engine), `${engine}/${useBusinessDna}: ${compiled.length}`);
    t.diagnostic(`${engine}/ADN ${useBusinessDna ? "ON" : "OFF"}: ${compiled.length}/3200 characters`);
    assert.ok(compiled.includes(prompt));
    assert.ok(compiled.includes(instruction));
    assert.ok(compiled.includes(prohibition), "global rules remain complete even with ADN unchecked");
    if (speech) assert.ok(compiled.includes(speech));
    assert.equal((compiled.match(/RELEVANT BUSINESS FACTS:/g) || []).length, Number(useBusinessDna));
    assert.equal((compiled.match(/Atelier Démo/g) || []).length, Number(useBusinessDna), "identity is included once rather than duplicated in raw contexts");
    assert.doesNotMatch(compiled, /01 23 45 67 89|contact@example\.test|https:\/\/example\.test/, "unrequested contacts and links consume no prompt budget");
    assert.deepEqual(input, original);
    assert.equal(env.videoCalls.length, 1);
    assert.equal(env.seedCalls.length,Number(useBusinessDna),"only the requested profile logo requires its native first-frame preparation");
    if(useBusinessDna){assert.deepEqual(env.seedCalls[0].officialLogo,Buffer.from("official-test-logo"));assert.equal(env.seedCalls[0].imageEngine,"openai");}
    assert.equal(env.ttsCalls.length, 0);
    assert.equal(env.events.includes("headline"), false);
    assert.equal(env.narrationCalls.length, Number(Boolean(speech)), "only the existing exact speech adapter is used");
  }
});

test("native speech errors cannot be replaced with a static clip, another engine, or a dropped voice", async () => {
  const failure = new Error("selected_video_unavailable");
  const env = harness("video", false, { videoError: failure });
  await assert.rejects(env.generate(request("grok-lite")), error => error === failure);
  assert.equal(env.videoCalls.length, 1);
  assert.equal(env.localFallbackCalls.length, 0);
  assert.equal(env.seedCalls.length, 0);
  assert.equal(env.saved.length, 0);
});

test("silent direct video preserves optional music and always mutes unrequested native speech", async () => {
  for (const { id: engine, resolutions } of EXECUTION_MODELS) for (const withMusic of [false, true]) {
    const env = harness();
    const input = request(engine, { durationSeconds: 8, videoResolution: resolutions[0], withNarration: false, withMusic });
    await env.generate(input);
    assert.equal(env.ttsCalls.length, 0, engine);
    assert.equal(env.narrationCalls.length, 0, engine);
    assert.equal(env.seedCalls.length, 0, engine);
    assert.equal(env.composeCalls[0].narration, null, engine);
    assert.equal(env.composeCalls[0].nativeAudioMode, "mute", engine);
    assert.equal(env.composeCalls[0].soundtrack, withMusic ? soundtrack : null, engine);
    assert.equal(env.saved.length, 1, engine);
  }
});

test("guided Agent montage without narration removes unrequested provider speech and preserves its optional music", async () => {
  for (const withMusic of [true, false]) {
    const env = harness(), checkpoints: Row[] = [];
    const input = request("kling-flash", { source: "booster", creationMode: "guided", inputMode: "essential",
      durationSeconds: 8, subjectSource: "custom", idea: "Préparer un accueil soigné des voyageurs.",
      teamVideoMode: "montage", teamVideoSpeechMode: "voiceover", withNarration: false,
      withText: false, textMode: "none", withMusic, logoMode: "none" });
    await env.generate(input, { onCompositionReady: async (value: Row) => { checkpoints.push(value); } });
    assert.equal(env.videoCalls.length, 1);
    assert.equal(env.ttsCalls.length, 0);
    assert.equal(env.nativeQaCalls.length, 0);
    assert.equal(env.composeCalls[0].nativeAudioMode, "mute", "no narration must not retain an alleged ambience track containing foreign speech");
    assert.equal(env.composeCalls[0].narration, null);
    assert.equal(env.composeCalls[0].soundtrack, withMusic ? soundtrack : null);
    assert.equal((checkpoints[0].input as Row).nativeAudioMode, "mute", "a resumed composition must use the same speech policy");
    assert.equal((checkpoints[0].input as Row).soundtrack, withMusic ? soundtrack : null);
    assert.equal(((env.saved[0].metadata as Row).provenance as Row).with_narration, false);
  }
});

test("a guided silent montage keeps native speech muted through its minimal composition fallback", async () => {
  const env = harness(undefined, false, { compositionFailures: ["synthetic_optional_composition_failure", null] });
  const input = request("kling-flash", { source: "booster", creationMode: "guided", inputMode: "legacy",
    durationSeconds: 8, subjectSource: "custom", idea: "Préparer un accueil soigné des voyageurs.",
    teamVideoMode: "montage", teamVideoSpeechMode: "voiceover", withNarration: false,
    withText: false, textMode: "none", withMusic: false, logoMode: "none" });
  await env.generate(input);
  assert.equal(env.videoCalls.length, 1, "reuse the paid render instead of buying another video");
  assert.equal(env.composeCalls.length, 2);
  assert.ok(env.composeCalls.every(call => call.nativeAudioMode === "mute"));
  assert.ok(env.composeCalls.every(call => call.narration === null));
  assert.equal(env.saved.length, 1);
});

test("guided requested character dialogue remains audible without a replacement TTS", async () => {
  const env = harness();
  await env.generate(request("kling-flash", { source: "booster", creationMode: "guided", inputMode: "essential",
    durationSeconds: 8, subjectSource: "custom", idea: "Une céramiste présente son atelier.",
    teamVideoMode: "cinematic", teamVideoSpeechMode: "characters", withNarration: false,
    withText: false, textMode: "none", withMusic: true, logoMode: "none" }));
  assert.equal(env.composeCalls[0].nativeAudioMode, "dialogue");
  assert.equal(env.composeCalls[0].soundtrack, soundtrack);
  assert.equal(env.composeCalls[0].narration, null);
  assert.equal(env.ttsCalls.length, 0);
  assert.equal(env.videoCalls.length, 1);
});

test("original product and character references keep their roles, bytes and account consent in direct Free", async () => {
  for (const role of ["product", "character"] as const) {
    const env = harness();
    const input = request("grok-lite", { identityConsent: true, identityReferenceSetId: "test-identity-reference",
      inspirationImages: [{ mimeType: "image/png", data: "A".repeat(88), role, usage: "required", ...(role === "character" ? { characterIndex: 1 } : {}) }] });
    const before = structuredClone(input);
    await env.generate(input);
    assert.deepEqual(input, before);
    assert.equal(env.seedCalls.length, 0);
    const sent = env.videoCalls[0].request as contracts.AiMediaGenerationRequest;
    assert.deepEqual(sent.inspirationImages, input.inspirationImages);
    assert.equal(sent.identityMode, input.identityMode);
    assert.equal(sent.identityConsent, input.identityConsent);
    assert.equal(env.videoCalls[0].identityTeamPrecomposed, undefined);
  }
});

test("guided Studio voiceover validates audio before rendering and never requires a visible headline for a film without titles", async () => {
  const env = harness();
  await env.generate(request("grok", { creationMode: "guided", inputMode: "essential", subjectSource: "custom",
    idea: "Une céramiste façonne un vase.", textMode: "none", withText: false, logoMode: "none" }));
  assert.equal(env.ttsCalls.length, 1);
  assert.equal(env.events.includes("headline"), false);
  assert.ok(env.events.indexOf("audio-preflight") >= 0 && env.events.indexOf("audio-preflight") < env.events.indexOf("video"));
  assert.equal((env.videoCalls[0].request as contracts.AiMediaGenerationRequest).withNarration, true);
  assert.equal(env.seedCalls.length, 0);
  assert.equal(env.saved.length, 1);
  assert.equal(env.composeCalls[0].nativeAudioMode, "mute");
  assert.equal(env.composeCalls[0].narration, audio, "the prepared French TTS remains the sole spoken track");
  assert.equal((((env.saved[0].metadata as Row).gateway as Row).narration as Row).language, "fr");
});

enabledComparisonTest("enabling legacy comparison cannot add a paid review to a native film",async()=>{
  const env=harness(undefined,false,{nativeVideoProvider:"vercel-ai-gateway:google",nativeQaError:new Error("QA must never run")});
  await env.generate(request("veo",{durationSeconds:8,teamVideoSpeechMode:"characters",withNarration:false,freePrompt:"Une femme présente un jardin."}));
  assert.equal(env.nativeQaCalls.length,0);assert.equal(env.videoCalls.length,1);assert.equal(env.saved.length,1);assert.equal(env.ttsCalls.length,0);
});

test("accepted HeyGen character dialogue checkpoints native captions without generating a second voice", async () => {
  const pending=new pendingVideo.AiVideoProviderPending({provider:"heygen-direct",model:"heygen-avatar-iv",videoId:"accepted-caption-video",temporaryVoiceIds:[],temporaryAvatarGroupIds:[],temporaryAssetIds:[],estimatedCostMicroUsd:640000});
  const env=harness("video",false,{videoError:pending}),checkpoints:Row[]=[];
  const input=request("heygen-avatar",{durationSeconds:8,teamVideoSpeechMode:"characters",withNarration:false,withSubtitles:true,spokenScript:"Bonjour, je façonne un vase.",freePrompt:"Une céramiste présente son atelier."});
  await assert.rejects(env.generate(input,{onCompositionReady:async(value:Row)=>{checkpoints.push(value);}}),error=>error===pending);
  assert.equal(checkpoints.length,2);assert.equal(checkpoints[0].providerReceiptOnly,true);assert.deepEqual((checkpoints.at(-1)!.input as Row).subtitles,{script:"Bonjour, je façonne un vase.",source:"native"});
  assert.equal((checkpoints[0].input as Row).narration,null);assert.equal((checkpoints[0].input as Row).nativeAudioMode,"dialogue");
  assert.equal((checkpoints[0].metadata as Row).video_finishing_requested,true);assert.equal(env.ttsCalls.length,0);assert.equal(env.nativeQaCalls.length,0);assert.equal(env.videoCalls.length,1);
});

test("non-Studio guided HeyGen retains its explicit local logo choice", async () => {
  const pending=new pendingVideo.AiVideoProviderPending({provider:"heygen-direct",model:"heygen-avatar-iv",videoId:"accepted-logo-video",temporaryVoiceIds:[],temporaryAvatarGroupIds:[],temporaryAssetIds:[],estimatedCostMicroUsd:640000});
  for (const useLogo of [true,false]) {
    const env=harness("video",true,{videoError:pending}),checkpoints:Row[]=[];
    const input=request("heygen-avatar",{source:"booster",creationMode:"guided",durationSeconds:8,teamVideoSpeechMode:"characters",withNarration:false,withSubtitles:false,withText:false,logoMode:useLogo?"discreet":"none"});
    await assert.rejects(env.generate(input,{onCompositionReady:async(value:Row)=>{checkpoints.push(value);}}),error=>error===pending);
    assert.equal(input.logoMode,useLogo?"discreet":"none");assert.equal((checkpoints[0].metadata as Row).video_finishing_requested,useLogo);
    assert.equal(env.videoCalls.length,1);assert.equal(env.ttsCalls.length,0);
  }
});

test("non-Studio HeyGen acceptance is durable before a deferred failed overlay and retains the same supplier ID",async()=>{
  const overlay=Promise.withResolvers<void>();
  const pending=new pendingVideo.AiVideoProviderPending({provider:"heygen-direct",model:"heygen-avatar-iv",videoId:"accepted-before-overlay",temporaryVoiceIds:[],temporaryAvatarGroupIds:[],temporaryAssetIds:[],estimatedCostMicroUsd:640000});
  const env=harness("video",true,{videoError:pending,overlayPreparation:overlay.promise}),checkpoints:Row[]=[];
  const input=request("heygen-avatar",{source:"booster",creationMode:"guided",inputMode:"essential",durationSeconds:8,teamVideoMode:"cinematic",teamVideoSpeechMode:"characters",withNarration:false,withText:false,logoMode:"discreet"});
  const rejection=assert.rejects(env.generate(input,{onCompositionReady:async(value:Row)=>{checkpoints.push(value);}}),error=>error===pending);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(checkpoints.length,1,"the accepted ID must already be durable while finishing is unresolved");
  assert.equal(checkpoints[0].providerReceiptOnly,true);assert.equal((checkpoints[0].pendingProvider as Row).videoId,"accepted-before-overlay");
  assert.equal((checkpoints[0].input as Row).nativeAudioMode,"dialogue");
  overlay.reject(new Error("synthetic overlay preparation unavailable"));
  await rejection;
  assert.equal(checkpoints.length,2);assert.equal(env.videoCalls.length,1);assert.equal(env.ttsCalls.length,0);assert.equal(env.nativeQaCalls.length,0);
  assert.equal((checkpoints[1].pendingProvider as Row).videoId,"accepted-before-overlay");
  assert.deepEqual((checkpoints[1].metadata as Row).warnings,["branding_overlay_unavailable_video_continued"]);
  assert.equal((checkpoints[1].input as Row).nativeAudioMode,"dialogue");
  assert.equal(env.overlayCalls.length,1,"a failing ADN logo is not retried by minimal overlays");
});

test("even a failing caller checkpoint callback cannot replace the accepted provider task with a generic error",async()=>{
  const pending=new pendingVideo.AiVideoProviderPending({provider:"heygen-direct",model:"heygen-avatar-iv",videoId:"accepted-callback-error",temporaryVoiceIds:[],temporaryAvatarGroupIds:[],temporaryAssetIds:[],estimatedCostMicroUsd:640000});
  const env=harness("video",false,{videoError:pending});
  await assert.rejects(env.generate(request("heygen-avatar",{durationSeconds:8,teamVideoSpeechMode:"characters",withNarration:false,withSubtitles:true}),
    {onCompositionReady:async()=>{throw new Error("synthetic persistence outage");}}),error=>error===pending);
  assert.equal(env.videoCalls.length,1);assert.equal(env.ttsCalls.length,0);
});

test("non-Studio Wan dialogue survives a failed optional ADN PNG with one provider and its original audio",async()=>{
 const env=harness(undefined,true,{overlayFailure:true});
 const input=request("wan27",{source:"booster",creationMode:"guided",durationSeconds:8,logoMode:"discreet",withText:false,teamVideoMode:"cinematic",teamVideoSpeechMode:"characters",withNarration:false});
 await env.generate(input);
 assert.equal(env.videoCalls.length,1);assert.equal(env.seedCalls.length,0);assert.equal(env.nativeQaCalls.length,0);assert.equal(env.ttsCalls.length,0);
 assert.equal(env.overlayCalls.length,1);assert.equal(env.composeCalls.length,1);assert.equal(env.saved.length,1);
 assert.equal(env.composeCalls[0].nativeAudioMode,"dialogue");
 assert.deepEqual(env.composeCalls[0].overlays,[Buffer.from("transparent-overlay")]);
 assert.equal(((env.transparentCalls[0].create as Row).background as Row).alpha,0);
 assert.ok(JSON.stringify(env.saved[0].metadata).includes("branding_overlay_unavailable_video_continued"));
 assert.doesNotMatch(JSON.stringify(env.saved[0].metadata),/synthetic private logo renderer failure/);
});

test("non-Studio essential guided branding retains its empty-PNG fallback without dropping native speech",async()=>{
 const env=harness(undefined,true,{overlayFailure:true});
 const input=request("wan27",{source:"booster",creationMode:"guided",inputMode:"essential",subjectSource:"custom",idea:"Une équipe présente un jardin.",
  durationSeconds:8,teamVideoSpeechMode:"characters",withNarration:false,textMode:"ai",withText:true,logoMode:"discreet"});
 await env.generate(input);
 assert.equal(env.videoCalls.length,1);assert.equal(env.overlayCalls.length,1);assert.equal(env.composeCalls.length,1);assert.equal(env.saved.length,1);
 assert.equal(env.composeCalls[0].nativeAudioMode,"dialogue");assert.equal(env.ttsCalls.length,0);assert.equal(env.nativeQaCalls.length,0);
 assert.deepEqual(env.composeCalls[0].overlays,[Buffer.from("transparent-overlay")]);
 assert.ok(JSON.stringify(env.saved[0].metadata).includes("branding_overlay_unavailable_video_continued"));
});

test("supplier accounting is recorded only after the accepted ID checkpoint and cannot delay its durable acknowledgment", async () => {
  const phases: string[] = [];
  const pending = new pendingVideo.AiVideoProviderPending({ provider: "heygen-direct", model: "heygen-video-1", videoId: "accepted-ledger-order",
    temporaryVoiceIds: [], temporaryAvatarGroupIds: [], temporaryAssetIds: [], estimatedCostMicroUsd: 640000 },
    async () => { phases.push("supplier-ledger"); throw new Error("synthetic-ledger-outage"); });
  const env = harness("video", false, { videoError: pending });
  await assert.rejects(env.generate(request("heygen-avatar", { durationSeconds: 8 }),
    { onCompositionReady: async (value: Row) => { assert.equal(value.providerReceiptOnly, true); phases.push("durable-id"); } }), error => error === pending);
  assert.deepEqual(phases, ["durable-id", "supplier-ledger"]);
  assert.equal(env.videoCalls.length, 1);
});
