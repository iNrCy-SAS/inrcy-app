import * as characterVoices from "../../lib/aiMediaCharacterVoices.ts";
import * as characterAiVoices from "../../lib/aiMediaCharacterAiVoice.ts";
import assert from "node:assert/strict";
import { getAiMediaTechnicalFallbackStatus } from "../../lib/aiMediaTechnicalFallback.ts";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import ts from "typescript";
import * as colorDirection from "../../lib/aiMediaColorDirection.ts";
import * as providerContract from "../../lib/aiMediaVideoProviderContract.ts";
import * as freePrompts from "../../lib/aiMediaFreeGenerationPrompt.ts";
import * as directVideoPrompts from "../../lib/aiMediaDirectVideoPipeline.ts";
import * as promptShared from "../../lib/aiMediaPromptShared.ts";
import * as mediaModelCatalog from "../../lib/aiMediaModelCatalog.ts";
import * as publicErrors from "../../lib/aiMediaGenerationPublicErrors.ts";

import {
  aiMediaDialogueSignature,
  getAiMediaDialogueFallbackPair,
  isQualityAiMediaDialogueLine,
  selectAiMediaDialogueLine,
  resolveAiMediaDialogueSequence,
} from "../../lib/aiMediaDialogue.ts";
import { getAiMediaVideoSegmentDurations } from "../../lib/aiMediaVideoTimeline.ts";
import {
  AI_VIDEO_BILLABLE_FAILURE_CODE,
  AiVideoProviderBillableFailure,
  isAiVideoProviderBillableFailure,
} from "../../lib/aiVideoProviderTypes.ts";

const ROOT = process.cwd();
const read = (relativePath: string) =>
  readFileSync(path.join(ROOT, relativePath), "utf8");

function loadVeoPromptRuntime() {
  const source = read("lib/aiVideoProviderGoogleVeo.ts");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: "aiVideoProviderGoogleVeo.ts",
  }).outputText;
  const commonJsModule = { exports: {} as Record<string, unknown> };
  const nativeRequire = createRequire(import.meta.url);
  const noOp = () => undefined;
  const stubs = new Map<string, unknown>([
    ["./aiMediaCharacterAiVoice.ts", characterAiVoices],
    ["server-only", {}], ["./aiMediaCharacterVoices.ts", characterVoices], ["@/lib/aiMediaCharacterVoices", characterVoices],
    ["./aiMediaVideoContinuity.ts", {}],
    ["./aiMediaGenerationPublicErrors.ts", publicErrors],
    [
      "@google/genai",
      {
        GoogleGenAI: class GoogleGenAI {},
        VideoGenerationReferenceType: { ASSET: "ASSET" },
      },
    ],
    [
      "@/lib/aiGatewayAccountGuard",
      {
        commitAiGatewayAccountAttempt: noOp,
        recordAiGatewayAccountFailure: noOp,
        reserveAiGatewayAccountAttempt: noOp,
        rollbackAiGatewayAccountAttempt: noOp,
      },
    ],
    ["@/lib/aiMediaVideoTimeline", { getAiMediaVideoSegmentDurations }],
    ["@/lib/aiMediaColorDirection", colorDirection],
    ["@/lib/aiMediaVideoProviderContract", providerContract],
    ["@/lib/aiMediaFreeGenerationPrompt", freePrompts],
    ["./aiMediaDirectVideoPipeline.ts", directVideoPrompts],
    ["@/lib/aiMediaPromptShared", promptShared],
    [
      "@/lib/aiVideoReliability",
      {
        DEFAULT_VEO_MODEL: "veo-test",
        classifyVeoFailure: () => ({
          details: "",
          kind: "unavailable",
          modelFallbackEligible: false,
          retryable: false,
        }),
        nextVeoInspirationMode: noOp,
        resolveVeoModelCandidates: () => ["veo-test"],
        selectVeoInspirationMode: () => "none",
        supportsVeoReferenceImages: () => true,
      },
    ],
    ["@/lib/aiVideoProviderTypes", { assertAiVideoReferenceTeamGoogleEgress: noOp }],
    [
      "@/lib/aiMediaDialogue",
      { aiMediaDialogueSignature, selectAiMediaDialogueLine, resolveAiMediaDialogueSequence },
    ],
    [
      "@/lib/aiMediaSensitiveText",
      { redactAiMediaSensitiveText: (value: unknown) => String(value ?? "") },
    ],
  ]);
  const localRequire = (specifier: string) => {
    if (stubs.has(specifier)) return stubs.get(specifier);
    if (specifier.startsWith("node:")) return nativeRequire(specifier);
    throw new Error(`unexpected_test_dependency:${specifier}`);
  };
  const factory = vm.runInThisContext(
    `(function (exports, require, module, __filename, __dirname) {${transpiled}\n})`,
    { filename: "aiVideoProviderGoogleVeo.runtime.cjs" },
  ) as (
    exports: Record<string, unknown>,
    require: (specifier: string) => unknown,
    module: { exports: Record<string, unknown> },
    filename: string,
    dirname: string,
  ) => void;
  factory(
    commonJsModule.exports,
    localRequire,
    commonJsModule,
    path.join(ROOT, "lib/aiVideoProviderGoogleVeo.ts"),
    path.join(ROOT, "lib"),
  );
  return {
    buildGoogleVideoScenePrompt:
      commonJsModule.exports.buildGoogleVideoScenePrompt as (
        args: Record<string, unknown>,
        index: number,
        durationSeconds: 8,
        options?: { continuation?: boolean; continuationFrame?: boolean; firstFrameTag?: boolean },
      ) => string,
    promptForInspirationMode:
      commonJsModule.exports.promptForInspirationMode as (
        prompt: string,
        mode: "references" | "source" | "none",
      ) => string,
  };
}

function loadVideoProviderRouter(configuredProvider = "auto") {
  const source = read("lib/aiVideoProvider.ts");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: "aiVideoProvider.ts",
  }).outputText;
  const calls: Array<{
    durationSeconds: number;
    provider: string;
    videoEngine: "omni" | "veo" | "veo-lite";
  }> = [];
  const provider = (
    id: string,
    model: string,
  ) => ({
    id,
    model,
    generate: async (args: {
      request: {
        durationSeconds: number;
        videoEngine: "omni" | "veo" | "veo-lite";
      };
    }) => {
      calls.push({
        durationSeconds: args.request.durationSeconds,
        provider: id,
        videoEngine: args.request.videoEngine,
      });
      return { clips: [], model, provider: id, warnings: [] };
    },
  });
  const stubs = new Map<string, unknown>([
    ["server-only", {}], ["./aiMediaCharacterVoices.ts", characterVoices], ["@/lib/aiMediaCharacterVoices", characterVoices],
    [
      "@/lib/aiVideoProviderGoogleOmni",
      { googleOmniVideoProvider: provider("google-gemini-omni", "omni-test") },
    ],
    [
      "@/lib/aiVideoProviderGoogleVeo",
      { googleVeoVideoProvider: { id: "legacy-google-veo", model: "preview-must-not-be-used", generate: () => assert.fail("Studio must not invoke the legacy Gemini Veo transport") } },
    ],
    ["@/lib/aiVideoProviderTypes", {}],
    ["./aiMediaModelCatalog.ts", mediaModelCatalog],
    ["./aiVideoProviderGateway.ts", { createGatewayAiVideoProvider: (engine: mediaModelCatalog.AiMediaVideoEngine) => {
      const model = mediaModelCatalog.getAiMediaVideoModel(engine);
      assert.equal(model.transport, "gateway");
      return provider(`vercel-ai-gateway:${model.provider}`, model.modelId);
    } }],
  ]);
  const localRequire = (specifier: string) => {
    if (stubs.has(specifier)) return stubs.get(specifier);
    throw new Error(`unexpected_test_dependency:${specifier}`);
  };
  const routerCommonJsModule = { exports: {} as Record<string, unknown> };
  const factory = vm.runInThisContext(
    `(function (exports, require, module, __filename, __dirname, process) {${transpiled}\n})`,
    { filename: "aiVideoProvider.runtime.cjs" },
  ) as (
    exports: Record<string, unknown>,
    require: (specifier: string) => unknown,
    commonJsModule: { exports: Record<string, unknown> },
    filename: string,
    dirname: string,
    process: { env: { AI_MEDIA_VIDEO_PROVIDER: string } },
  ) => void;
  factory(
    routerCommonJsModule.exports,
    localRequire,
    routerCommonJsModule,
    path.join(ROOT, "lib/aiVideoProvider.ts"),
    path.join(ROOT, "lib"),
    { env: { AI_MEDIA_VIDEO_PROVIDER: configuredProvider } },
  );
  return {
    calls,
    generate: routerCommonJsModule.exports.generateOriginalAiVideoClips as (
      args: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>,
    identity: routerCommonJsModule.exports.getAiVideoProviderIdentity as (engine?: mediaModelCatalog.AiMediaVideoEngine) => { provider: string; model: string },
  };
}

test("le routeur respecte Veo ou Omni pour les vidéos de 8 et 16 secondes", async () => {
  for (const configuredProvider of ["auto", "google-veo-fast", "google-veo", "veo", "veo-fast", "gemini"]) {
    const { calls, generate, identity } = loadVideoProviderRouter(configuredProvider);
    for (const durationSeconds of [8, 16]) {
      for (const videoEngine of ["veo", "veo-lite", "omni"] as const) {
        await generate({ request: { durationSeconds, videoEngine } });
      }
    }
    assert.deepEqual(calls, [8, 16].flatMap(durationSeconds => [
      { durationSeconds, provider: "vercel-ai-gateway:google", videoEngine: "veo" },
      { durationSeconds, provider: "vercel-ai-gateway:google", videoEngine: "veo-lite" },
      { durationSeconds, provider: "google-gemini-omni", videoEngine: "omni" },
    ]));
    assert.deepEqual(identity("veo"), { provider: "vercel-ai-gateway:google", model: "google/veo-3.1-fast-generate-001" });
    assert.deepEqual(identity("veo-lite"), { provider: "vercel-ai-gateway:google", model: "google/veo-3.1-lite-generate-001" });
    if (configuredProvider !== "auto") {
      assert.deepEqual(identity(), identity("veo"), "Legacy environment aliases use the same active Fast Gateway transport.");
    }
  }
  assert.deepEqual(getAiMediaVideoSegmentDurations(16), [8, 8]);
  assert.throws(() => getAiMediaVideoSegmentDurations(24), /duration_unsupported/);
});

test("Omni chaîne les frames sur demande et borne le temps de génération du film", () => {
  const omni = read("lib/aiVideoProviderGoogleOmni.ts");

  assert.match(omni, /const generationDeadline = Date\.now\(\) \+ Math\.min\(600_000, timeoutMs \* durations\.length\)/);
  assert.match(omni, /timeoutMs: Math\.min\(timeoutMs, remainingMs\)/);
  assert.match(
    omni,
    /const continuationMode =\s*connectScenes && statefulContinuationEnabled\(\)/,
  );
  assert.match(
    omni,
    /const concurrency = connectScenes \? 1 : Math\.min\(configuredConcurrency, durations\.length\)/,
  );
  assert.match(
    omni,
    /const isContinuation = continuationMode && index > 0/,
  );
  assert.match(
    omni,
    /inspirationImages:\s*index === 0 \|\| !connectScenes\s*\? args\.request\.inspirationImages\s*: \[\]/,
    "les actes indépendants gardent leurs références; les actes connectés héritent de la frame réelle",
  );
  assert.match(omni, /extractAiMediaVideoContinuityFrame\(\{ \.\.\.previousClip/);
  assert.match(omni, /args\.preserveIdentityReferences \|\| args\.continuityFrame/);
  assert.match(
    omni,
    /if \(continuationMode\) previousInteractionId = clip\.requestId/,
    "sans opt-in, aucun previous_interaction_id n’est mémorisé",
  );
  assert.match(omni, /durations\.length === 1 &&\s*!continuationMode/);
  assert.match(omni, /ai_video_omni_film_model_mixed/);
});

test("un film long verrouille son provider et son modèle après tout coût facturable", () => {
  const veo = read("lib/aiVideoProviderGoogleVeo.ts");
  const omni = read("lib/aiVideoProviderGoogleOmni.ts");
  const server = read("lib/aiMediaGenerationServer.ts");

  assert.match(veo, /const filmModels = durations\.length > 1 \? \[primaryModel\] : models/);
  assert.match(veo, /ai_video_veo_film_model_mixed/);
  assert.match(omni, /ai_video_omni_film_model_mixed/);
  assert.match(veo, /new AiVideoProviderBillableFailure/);
  assert.match(omni, /new AiVideoProviderBillableFailure/);

  assert.match(server, /generateAiMediaVideoWithTechnicalFallback\(providerArgs, generateOriginalAiVideoClips\)/);

  const error = new AiVideoProviderBillableFailure({
    provider: "google-gemini",
    model: "veo-test",
    stage: "film_incomplete",
    details: "download failed",
  });
  assert.equal(error.code, AI_VIDEO_BILLABLE_FAILURE_CODE);
  assert.equal(isAiVideoProviderBillableFailure(error), true);
  assert.equal(getAiMediaTechnicalFallbackStatus(error), 0);
  assert.equal(isAiVideoProviderBillableFailure(new Error("ordinary")), false);
});

test("l’opt-in Omni enchaîne res1 vers res2 et n’envoie les images qu’au premier tour", () => {
  const omni = read("lib/aiVideoProviderGoogleOmni.ts");

  assert.match(
    omni,
    /process\.env\.AI_MEDIA_OMNI_STATEFUL_CONTINUATION_ENABLED/,
  );
  assert.match(
    omni,
    /\["1", "true", "on", "yes"\]\.includes\([\s\S]*?AI_MEDIA_OMNI_STATEFUL_CONTINUATION_ENABLED/,
  );
  assert.match(omni, /previousInteractionId\?: string/);
  assert.match(
    omni,
    /args\.previousInteractionId[\s\S]*?previous_interaction_id: args\.previousInteractionId/,
  );
  assert.match(omni, /const requestId = compact\(interaction\.id, 220\)/);
  assert.match(omni, /const isContinuation = continuationMode && index > 0/);
  assert.match(omni, /ai_video_omni_continuation_context_missing/);

  const state = omni.indexOf("let previousInteractionId: string | undefined");
  const generation = omni.indexOf("const clip = await generateClip", state);
  const previousIdInput = omni.indexOf("previousInteractionId,", generation);
  const stateHandoff = omni.indexOf(
    "previousInteractionId = clip.requestId",
    previousIdInput,
  );
  const loopEnd = omni.indexOf("const workers = await Promise.allSettled", stateHandoff);

  assert.ok(state >= 0, "l’état de continuation existe");
  assert.ok(generation > state, "chaque tour génère depuis l’état courant");
  assert.ok(
    previousIdInput > generation,
    "le tour suivant reçoit l’identifiant du tour précédent",
  );
  assert.ok(
    stateHandoff > previousIdInput && stateHandoff < loopEnd,
    "res1 devient le parent de res2",
  );
  assert.match(
    omni,
    /const concurrency = connectScenes \? 1 : Math\.min\(configuredConcurrency, durations\.length\)/,
  );
  assert.match(
    omni,
    /inspirationImages:\s*index === 0 \|\| !connectScenes\s*\? args\.request\.inspirationImages\s*: \[\]/,
  );
  assert.match(
    omni,
    /if \(\s*durations\.length === 1 &&\s*!continuationMode &&\s*durationSeconds === 8 &&\s*veoFallbackEnabled\(\) &&\s*mayUseVeoFallback\(effectiveError, args\.signal\)[\s\S]*?createGatewayAiVideoProvider\("veo"\)\.generate/,
  );
  assert.equal(
    (omni.match(/createGatewayAiVideoProvider\("veo"\)\.generate/g) || []).length,
    1,
    "le seul fallback Veo est gardé derrière !continuationMode",
  );
  assert.doesNotMatch(omni, /googleVeoVideoProvider\.generate/, "No fallback can re-enter the retired Gemini preview transport.");
  assert.match(
    omni,
    /stopped = true;\s*if \(!firstError \|\| isAiMediaContentPolicyRejection\(effectiveError\)\) firstError = effectiveError/,
    "une continuation en échec conserve le refus de modération comme erreur prioritaire",
  );
});

test("la sortie Omni cumulée est découpée en deux fenêtres logiques", () => {
  const omni = read("lib/aiVideoProviderGoogleOmni.ts");
  const offsets = (duration: 8 | 16 | 20) => {
    let cursor = 0;
    return getAiMediaVideoSegmentDurations(duration).map((clipDuration) => {
      const start = cursor;
      cursor += clipDuration;
      return start;
    });
  };

  assert.deepEqual(offsets(8), [0]);
  assert.deepEqual(offsets(16), [0, 8]);
  assert.deepEqual(offsets(20), [0, 10]);
  assert.match(
    omni,
    /const finalClip = completedClips\[completedClips\.length - 1\]!/,
  );
  assert.match(
    omni,
    /if \(finalDurationSeconds >= totalDurationSeconds - 0\.35\)/,
  );
  assert.match(
    omni,
    /let sourceStartSeconds = 0;[\s\S]*?\.\.\.finalClip,[\s\S]*?durationSeconds: durations\[index\],[\s\S]*?sourceStartSeconds,[\s\S]*?requestId: clip\.requestId/,
  );
  assert.match(omni, /sourceStartSeconds \+= durations\[index\]/);
  assert.match(omni, /omni_cumulative_continuation_output/);
  assert.match(omni, /omni_delta_continuation_output/);
  assert.match(omni, /ai_video_omni_continuation_duration_invalid/);
});

test("le montage applique le même offset aux images et au son de chaque acte", () => {
  const composer = read("lib/aiMediaGeneratedVideo.ts");

  assert.match(composer, /sourceStartSeconds\?: number/);
  assert.match(
    composer,
    /clipSourceStarts: args\.clips\.map\(\s*\(clip\) => clip\.sourceStartSeconds \|\| 0/,
  );
  assert.match(
    composer,
    /trim=start=\$\{sourceStartSeconds\}:duration=\$\{clipSeconds\}/,
  );
  assert.match(
    composer,
    /atrim=start=\$\{sourceStartSeconds\}:duration=\$\{clipSeconds\}/,
  );
  assert.match(
    composer,
    /probe\.durationSeconds <\s*\(args\.clips\[index\]\.sourceStartSeconds \|\| 0\) \+\s*args\.clips\[index\]\.durationSeconds -\s*0\.35/,
  );
});

test("le prompt de prolongation impose une vraie suite sans coupe, reset ni répétition", () => {
  const veo = read("lib/aiVideoProviderGoogleVeo.ts");

  assert.match(veo, /\[# Sources <PREVIOUS_VIDEO>@Video1\]/);
  assert.match(veo, /Continue prior frame/);
  assert.match(veo, /same scene\/motion/);
  assert.match(veo, /LOCK faces\/hair\/clothes\/voices\/place\/light\/palette\/lens\/camera/);
  assert.match(veo, /no intro\/reset\/recap\/cut/);
  assert.match(veo, /one continuous take/);
  assert.match(veo, /OPENING: requested action moves at frame 1/);
  assert.match(veo, /MIDDLE: new proof step; no opening replay/);
  assert.match(veo, /FINAL: same task reaches requested result/);
  assert.match(veo, /Animate from 0\.0s throughout/);
  assert.match(veo, /No repeat\/old line\/narrator\/music/);
  assert.match(veo, /Then silent\/closed mouth/);
});

test("le prompt reference_team de 16 secondes conserve ses contraintes critiques sous 3 200 caractères", () => {
  const { buildGoogleVideoScenePrompt, promptForInspirationMode } =
    loadVeoPromptRuntime();
  const dialogues = [0, 1].map((index) =>
    getAiMediaDialogueFallbackPair("fr", index),
  );
  const plan = {
    headline: "Une communication digitale qui transforme les projets",
    subline: "Une équipe experte vous accompagne à chaque étape",
    companyName: "Studio professionnel",
    cta: "Construisons la suite ensemble",
    scenes: dialogues.map(([spokenLine, spokenReply], index) => ({
      eyebrow: `Acte ${index + 1}`,
      title: `Une étape professionnelle distincte ${index + 1}`,
      body: "L’équipe agit ensemble dans un studio de communication digitale.",
      spokenLine,
      spokenReply,
      visualBrief:
        `Action distincte ${index + 1} : les trois collègues se déplacent, travaillent et interagissent naturellement dans le même studio.`,
      layout: "editorial",
    })),
  };
  const generationArgs = {
      accountId: "continuation-contract-account",
      request: {
        requestId: "continuation-contract-request",
        kind: "video",
        subjectSource: "profile",
        idea: "Présenter une équipe qui construit une stratégie de communication digitale concrète.",
        aiInstruction:
          "Poursuivre exactement l’action en cours avec les mêmes collègues et montrer une nouvelle étape du travail.",
        withText: false,
        textKeywords: [],
        withMusic: false,
        withNarration: false,
        narrationVoice: null,
        format: "square",
        typology: "service",
        visualStyle: "expert",
        imageStyle: "photo",
        shotType: "medium",
        peopleMode: "team",
        creativity: "faithful",
        useBrandColors: true,
        logoMode: "discreet",
        videoEngine: "omni",
        identityMode: "reference_team",
        videoCharacterMode: "reference_team",
        identityConsent: true,
        teamVideoMode: "cinematic",
        teamVideoSpeechMode: "characters",
        teamVideoVeoConsent: true,
        identityReferenceSetId: "reference-set-contract",
        durationSeconds: 16,
        sceneMode: "multi",
        connectScenes: false,
        inspirationImages: [{ mimeType: "image/jpeg", data: "AA==" }],
        source: "studio",
      },
      plan,
      creativeBrief:
        "Agence de communication digitale experte, locale et attentive, avec une méthode structurée et des résultats visuels concrets.",
      brandColors: ["#13b8ff", "#ec3e9d"],
      profession: "Agence de communication digitale",
      contentLanguage: "fr",
      identityTeamPrecomposed: true,
      identityTeamMemberCount: 3,
      identityTeamGoogleEgressConsent: true,
    };
  const prompt = buildGoogleVideoScenePrompt(
    generationArgs,
    1,
    8,
    { continuation: true },
  );

  assert.ok(prompt.length <= 3_200, `prompt trop long: ${prompt.length}`);
  assert.match(prompt, /\[# Sources <PREVIOUS_VIDEO>@Video1\]/);
  assert.match(
    prompt,
    /REFERENCE: files=#1:character\/required;.*group=3 adults, each once; identities locked/,
  );
  assert.match(prompt, /lip-syncs once 0\.2–5\.5s: “[^”]{12,}”/);
  assert.match(prompt, /No repeat\/old line/);
  assert.match(prompt, /Continue prior frame/);
  assert.match(prompt, /PEOPLE: mature adults 25\+ only; no minors/);

  for (const language of ["fr", "en", "es", "it", "de", "nl", "pt", "th", "zh"]) {
    for (const identityMode of ["professional", "reference_team", "brand_avatar", "auto"]) {
      const framePrompt = buildGoogleVideoScenePrompt({
        ...generationArgs,
        contentLanguage: language,
        request: { ...generationArgs.request, identityMode, videoCharacterMode: identityMode },
        plan: { ...plan, scenes: plan.scenes.map((scene, index) => ({
          ...scene, spokenLine: getAiMediaDialogueFallbackPair(language, index)[0],
        })) },
      }, 1, 8, { continuationFrame: true, firstFrameTag: true });
      assert.ok(framePrompt.length <= 3_200, `${language}/${identityMode}: prompt trop long`);
      assert.match(framePrompt, /\[# Sources <FIRST_FRAME>@Image1\]/);
      assert.match(framePrompt, /REFERENCE: prior generated frame/);
      assert.match(framePrompt, /SUBJECT:/);
      assert.match(framePrompt, /USER:/);
      assert.match(framePrompt, /DIALOGUE:/);
      assert.match(framePrompt, /PARAMS:/);
      assert.match(framePrompt, /CONTINUITY:/);
      assert.doesNotMatch(framePrompt, /<PREVIOUS_VIDEO>/);
    }
  }

  const actPrompts = [0, 1].map((index) =>
    buildGoogleVideoScenePrompt(
      generationArgs,
      index,
      8,
      index === 0 ? {} : { continuation: true },
    ),
  );
  for (const [index, actPrompt] of actPrompts.entries()) {
    assert.match(
      actPrompt,
      /SUBJECT: Présenter une équipe qui construit une stratégie de communication/,
      `acte ${index + 1}: le sujet choisi doit survivre aux contraintes critiques`,
    );
    assert.match(
      actPrompt,
      /USER: Poursuivre/,
      `acte ${index + 1}: la consigne ponctuelle doit survivre aux contraintes critiques`,
    );
    assert.match(actPrompt, /travail/);
    assert.match(actPrompt, /Animate from 0\.0s throughout/);
    assert.match(actPrompt, /NO VISUAL TEXT: blank surfaces/);
    assert.match(
      actPrompt,
      /PARAMS: film=16s;fmt=square;type=service;mode=ai_free/,
    );
    assert.match(actPrompt, /look=expert\/photo\/medium\/team\/faithful/);
    assert.match(actPrompt, /story=multi\/unlinked/);
    assert.ok(
      actPrompt.includes(
        `pal=${colorDirection
          .describeAiMediaBrandColors(["#13b8ff", "#ec3e9d"])
          .join("/")}`,
      ),
    );
    assert.doesNotMatch(actPrompt, /#[0-9a-f]{6}/i);
    assert.match(actPrompt, /FRAME medium\/full heads/);
  }

  const parallelActPrompts = [0, 1].map((index) =>
    buildGoogleVideoScenePrompt(generationArgs, index, 8),
  );
  const continuityContracts = parallelActPrompts.map(
    (actPrompt) => actPrompt.match(/CONTINUITY: ([\s\S]*?)\./)?.[1],
  );
  assert.equal(new Set(continuityContracts).size, 1);
  assert.match(continuityContracts[0] || "", /CAST same 3 approved adults, each once/);
  assert.match(continuityContracts[0] || "", /LOCK faces\/hair\/clothes\/voices\/place\/light\/palette\/lens\/camera/);
  assert.match(continuityContracts[0] || "", /PATH /);
  assert.match(continuityContracts[0] || "", /FRAME medium\/full heads/);
  const expectedParallelRoles = [
    /ACT: OPENING: requested action moves at frame 1/,
    /ACT: FINAL: same task reaches requested result/,
  ];
  for (const [index, actPrompt] of parallelActPrompts.entries()) {
    assert.match(
      actPrompt,
      expectedParallelRoles[index]!,
      `acte parallèle ${index + 1}: le rôle narratif doit rester distinct`,
    );
    assert.match(
      actPrompt,
      new RegExp(`ACT:.*Action distincte ${index + 1}`),
      `acte parallèle ${index + 1}: l'action propre à l'acte ne doit pas être tronquée`,
    );
  }
  assert.equal(new Set(parallelActPrompts).size, 2);

  const genericReferencePrompt = actPrompts[0]!.replace(
    /REFERENCE:[\s\S]*?(?=\sACT:)/,
    "REFERENCE: generic mood/composition inspiration. ",
  );
  const sourcePrompt = promptForInspirationMode(
    genericReferencePrompt,
    "source",
  );
  assert.ok(sourcePrompt.length <= 3_200);
  assert.match(
    sourcePrompt,
    /REFERENCE: supplied image is animation source/,
  );
  assert.match(sourcePrompt, /real motion at 0\.0s/);
  assert.match(sourcePrompt, /PARAMS:/);
  assert.match(sourcePrompt, /CONTINUITY:/);
  assert.equal((sourcePrompt.match(/REFERENCE:/g) || []).length, 1);

  const strictSourcePrompt = promptForInspirationMode(
    actPrompts[0]!,
    "source",
  );
  assert.equal(
    strictSourcePrompt,
    actPrompts[0],
    "le mode source ne doit jamais effacer le verrou d'identité d'équipe",
  );
});

test("les dialogues de 16 secondes sont assez longs, significatifs et tous uniques", () => {
  for (const language of ["fr", "en", "es", "it", "de", "nl", "pt", "th", "zh"]) {
    const lines = [0, 1].flatMap((sceneIndex) =>
      getAiMediaDialogueFallbackPair(language, sceneIndex),
    );
    const signatures = lines.map(aiMediaDialogueSignature);

    assert.equal(
      new Set(signatures).size,
      lines.length,
      `${language}: chaque prise de parole doit être différente`,
    );
    for (const line of lines) {
      assert.equal(
        isQualityAiMediaDialogueLine(line, language),
        true,
        `${language}: dialogue trop court, générique ou trop long: ${line}`,
      );
    }
  }

  const first = getAiMediaDialogueFallbackPair("fr", 0)[0];
  const used = new Set([aiMediaDialogueSignature(first)]);
  const replacement = selectAiMediaDialogueLine({
    value: "On s’y met ?",
    language: "fr",
    sceneIndex: 0,
    speaker: "lead",
    usedSignatures: used,
  });
  assert.notEqual(aiMediaDialogueSignature(replacement), aiMediaDialogueSignature(first));
  assert.equal(isQualityAiMediaDialogueLine(replacement, "fr", used), true);

  const veo = read("lib/aiVideoProviderGoogleVeo.ts");
  assert.match(veo, /const firstLine = resolveAiMediaDialogueSequence/);
  const dialogue = read("lib/aiMediaDialogue.ts");
  assert.match(dialogue, /usedSignatures: used/);
  assert.match(dialogue, /used\.add\(aiMediaDialogueSignature\(line\)\)/);
});

test("le secours dialogue d’un film 16 s suit ouverture puis conclusion", () => {
  const opening = selectAiMediaDialogueLine({
    value: "On s’y met ?",
    language: "fr",
    sceneIndex: 0,
    sceneCount: 2,
    speaker: "lead",
  });
  const conclusion = selectAiMediaDialogueLine({
    value: "C’est prêt",
    language: "fr",
    sceneIndex: 1,
    sceneCount: 2,
    speaker: "lead",
  });
  assert.equal(opening, getAiMediaDialogueFallbackPair("fr", 0)[0]);
  assert.equal(conclusion, getAiMediaDialogueFallbackPair("fr", 2)[0]);

  const copywriter = read("lib/aiMediaCopywriter.ts");
  assert.match(copywriter, /role_narratif:/);
  assert.match(copywriter, /\? "ouverture"/);
  assert.match(copywriter, /\? "conclusion"/);
  assert.match(copywriter, /: "preuve"/);
});
