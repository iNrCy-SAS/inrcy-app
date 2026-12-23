import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import * as modelCatalog from "../../lib/aiMediaModelCatalog.ts";
import * as characterVoices from "../../lib/aiMediaCharacterVoices.ts";
import * as characterAiVoices from "../../lib/aiMediaCharacterAiVoice.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import ts from "typescript";

import * as dialogue from "../../lib/aiMediaDialogue.ts";
import * as colorDirection from "../../lib/aiMediaColorDirection.ts";
import * as providerContract from "../../lib/aiMediaVideoProviderContract.ts";
import * as freePrompts from "../../lib/aiMediaFreeGenerationPrompt.ts";
import * as promptShared from "../../lib/aiMediaPromptShared.ts";
import * as reliability from "../../lib/aiVideoReliability.ts";
import * as providerTypes from "../../lib/aiVideoProviderTypes.ts";
import * as publicErrors from "../../lib/aiMediaGenerationPublicErrors.ts";
import { getAiMediaVideoSegmentDurations } from "../../lib/aiMediaVideoTimeline.ts";
import { buildInrAgentMediaGenerationRequest } from "../../lib/inrAgentMediaRequest.ts";
import { resolveInrAgentMediaMix } from "../../lib/inrAgentMediaMix.ts";
import { projectInrAgentVisualRequest, inrAgentVisualPlan } from "../../lib/inrAgentVisualBrief.ts";

function loadPromptRuntime() {
  const filename = path.join(process.cwd(), "lib/aiVideoProviderGoogleVeo.ts");
  const nativeRequire = createRequire(import.meta.url);
  const output = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const stubs = new Map<string, unknown>([
    ["./aiMediaCharacterAiVoice.ts", characterAiVoices],
    ["server-only", {}], ["./aiMediaCharacterVoices.ts", characterVoices], ["@/lib/aiMediaCharacterVoices", characterVoices],
    ["@google/genai", { GoogleGenAI: class { constructor() { throw new Error("unexpected_network_client"); } } }],
    ["@/lib/aiGatewayAccountGuard", {}],
    ["@/lib/aiMediaVideoTimeline", { getAiMediaVideoSegmentDurations }],
    ["@/lib/aiVideoReliability", reliability],
    ["@/lib/aiVideoProviderTypes", providerTypes],
    ["@/lib/aiMediaDialogue", dialogue],
    ["@/lib/aiMediaColorDirection", colorDirection],
    ["@/lib/aiMediaVideoProviderContract", providerContract],
    ["@/lib/aiMediaFreeGenerationPrompt", freePrompts],
    ["@/lib/aiMediaPromptShared", promptShared],
    ["./aiMediaVideoContinuity.ts", {}],
    ["./aiMediaGenerationPublicErrors.ts", publicErrors],
    ["@/lib/aiMediaSensitiveText", {}],
  ]);
  const commonJsModule = { exports: {} as Record<string, unknown> };
  const factory = vm.runInThisContext(
    `(function(exports,require,module,__filename,__dirname){${output}\n})`,
    { filename: "ai-video-prompt-budget.runtime.cjs" },
  );
  factory(commonJsModule.exports, (specifier: string) => {
    if (stubs.has(specifier)) return stubs.get(specifier);
    if (specifier.startsWith("node:")) return nativeRequire(specifier);
    throw new Error(`unexpected_test_dependency:${specifier}`);
  }, commonJsModule, filename, path.dirname(filename));
  return commonJsModule.exports as {
    buildGoogleVideoScenePrompt: typeof import("../../lib/aiVideoProviderGoogleVeo.ts").buildGoogleVideoScenePrompt;
    buildGoogleVideoInstructionContract: typeof import("../../lib/aiVideoProviderGoogleVeo.ts").buildGoogleVideoInstructionContract;
    buildGoogleVideoFramingDirection: typeof import("../../lib/aiVideoProviderGoogleVeo.ts").buildGoogleVideoFramingDirection;
    buildGoogleVideoContinuityContract: typeof import("../../lib/aiVideoProviderGoogleVeo.ts").buildGoogleVideoContinuityContract;
    buildGoogleVideoParameterContract: typeof import("../../lib/aiVideoProviderGoogleVeo.ts").buildGoogleVideoParameterContract;
    resolveGoogleVideoAspectRatio: typeof import("../../lib/aiVideoProviderGoogleVeo.ts").resolveGoogleVideoAspectRatio;
    promptForInspirationMode: typeof import("../../lib/aiVideoProviderGoogleVeo.ts").promptForInspirationMode;
    buildGoogleVideoSafetyFallbackPrompt: typeof import("../../lib/aiVideoProviderGoogleVeo.ts").buildGoogleVideoSafetyFallbackPrompt;
  };
}

const runtime = loadPromptRuntime();

test("every selectable Studio video path receives visual Textes controls once without changing its audio choices", () => {
  for (const engine of modelCatalog.AI_MEDIA_AVAILABLE_VIDEO_MODELS.map(model => model.id)) {
    for (const mode of ["guided", "free", "direct"] as const) {
      if (mode === "guided" && engine === "wan-flash") continue; // Its distinct compact wire builder is exercised in Gateway tests.
      const args = longBrief("fr", "auto", "story", "voiceover");
      const visibleText = "ATELIER 58 € — 03 21 00 00 00";
      Object.assign(args.request, { source: "studio", videoEngine: engine, creationMode: mode === "guided" ? "guided" : "free",
        idea: "Un artisan présente son atelier.", aiInstruction: "Garder le décor réel.", freePrompt: "Un artisan présente son atelier.",
        withText: true, textMode: "exact", exactText: visibleText, videoTextPosition: "top" });
      args.directVideo = mode === "direct";
      args.plan.scenes = [{ ...args.plan.scenes[0], visualBrief: "Un artisan présente son atelier." }];
      args.providerContract = providerContract.buildAiMediaVideoProviderContract({ request: args.request, durationSeconds: 8, brandColors: [] });
      const before = structuredClone(args.request);
      const prompt = mode === "guided" ? runtime.buildGoogleVideoScenePrompt(args, 0, 8, { maximumPromptChars: 10_000 })
        : engine === "wan-flash" ? freePrompts.buildAiMediaFreeWanFlashPrompt(args, 0, 8)
          : freePrompts.buildAiMediaFreeVideoScenePrompt(args, 0, 8);
      assert.equal(prompt.split(visibleText).length, 2, engine + ":" + mode + " visual copy is transmitted once");
      assert.match(prompt, /NATIVE VISUALS:/);
      assert.doesNotMatch(prompt, /NO VISUAL TEXT|text overlay is added separately|logos or technical annotations; overlays are added separately/);
      assert.deepEqual(args.request, before, "Visual routing does not rewrite voice, music, subtitle or draft selections");
      assert.ok(prompt.length <= freePrompts.getAiMediaFreeVideoPromptMaxCharacters(engine), engine + ":" + mode + ":" + prompt.length);
    }
  }
  const legacy = longBrief("fr", "auto", "landscape", "voiceover");
  legacy.request.source = "booster";
  assert.match(runtime.buildGoogleVideoScenePrompt(legacy, 0, 8), /NO VISUAL TEXT:/);
});

test("preparing one complete native scene preserves each original character's AI voice style", () => {
  for (const mode of ["guided", "free", "direct"] as const) {
    const args = longBrief("fr", "auto", "story", "characters");
    args.request.idea = "Deux adultes dans leur atelier.";
    args.request.aiInstruction = args.request.idea;
    args.request.freePrompt = args.request.idea;
    args.request.creationMode = mode === "guided" ? "guided" : "free";
    args.request.videoEngine = "omni";
    args.request.inspirationImages = [
      { data: "AA==", mimeType: "image/jpeg", role: "character", characterIndex: 1, voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Puck" },
      { data: "AA==", mimeType: "image/jpeg", role: "character", characterIndex: 2, voiceMode: "ai", aiVoiceGender: "female", aiVoiceVariant: "Sulafat" },
    ];
    args.originalCharacterVoiceDirection = characterAiVoices.buildAiMediaCharacterAiVoiceDirection(args.request);
    args.request.inspirationImages = [{ data: "AA==", mimeType: "image/jpeg", role: "character", usage: "required" }];
    args.directVideo = mode === "direct";
    args.providerContract = providerContract.buildAiMediaVideoProviderContract({ request: args.request, durationSeconds: 8, brandColors: [] });
    const prompt = mode === "guided" ? runtime.buildGoogleVideoScenePrompt(args, 0, 8)
      : freePrompts.buildAiMediaFreeVideoScenePrompt(args, 0, 8);
    assert.match(prompt, /Character 1\/Image 1: male, upbeat, positive and energetic/);
    assert.match(prompt, /Character 2\/Image 2: female, warm, gentle and welcoming/);
    assert.equal(prompt.split("CHARACTER AI VOICES:").length, 2);
  }
});

test("a composed Studio scene retains Alice and Bob's original name bindings even without speech", () => {
  const mapping = 'COMPLETE SCENE CAST: left-to-right original reference order unless the brief specifies positions; [{"characterIndex":1,"name":"Alice","sourceReference":1},{"characterIndex":2,"name":"Bob","sourceReference":2}]. These names identify people inside the single complete scene, not extra image files. Never draw these labels.';
  for (const mode of ["guided", "free", "direct"] as const) {
    const args = longBrief("fr", "auto", "story", "voiceover");
    Object.assign(args.request, { creationMode: mode === "guided" ? "guided" : "free", videoEngine: "omni",
      idea: "Alice tend un vase à Bob.", aiInstruction: "Bob remercie Alice par un sourire.", freePrompt: "Alice tend un vase à Bob.",
      withNarration: false, withMusic: true, withSubtitles: false });
    args.request.inspirationImages = [{ data: "AA==", mimeType: "image/jpeg", role: "character", usage: "required" }];
    args.originalSceneReferenceDirection = mapping;
    args.originalCharacterVoiceDirection = undefined;
    args.directVideo = mode === "direct";
    args.providerContract = providerContract.buildAiMediaVideoProviderContract({ request: args.request, durationSeconds: 8, brandColors: [] });
    const before = structuredClone(args.request);
    const prompt = mode === "guided" ? runtime.buildGoogleVideoScenePrompt(args, 0, 8)
      : freePrompts.buildAiMediaFreeVideoScenePrompt(args, 0, 8);
    assert.ok(prompt.includes(mapping), mode + " keeps names mapped to their actual source identities");
    assert.equal(prompt.split("COMPLETE SCENE CAST:").length, 2);
    assert.doesNotMatch(prompt, /CHARACTER AI VOICES:/, "Visual name mapping does not introduce or change voices");
    assert.deepEqual(args.request, before, "The user's brief and saved references are not rewritten");
    assert.ok(prompt.length <= 3_200);
  }
});

test("character AI gender and style reach guided and free native video prompts, including compact Wan", () => {
  for (const engine of ["omni", "veo", "grok", "grok-lite", "wan-flash", "wan27", "kling-flash", "kling"] as const) {
    for (const creationMode of ["guided", "free"] as const) {
      const args = longBrief("fr", "reference_team", "story", "characters");
      args.request.videoEngine = engine; args.request.creationMode = creationMode;
      args.request.freePrompt = "Deux personnes présentent leur atelier.";
      args.request.idea = "Deux personnes présentent leur atelier."; args.request.aiInstruction = "";
      args.plan.scenes = [{ ...args.plan.scenes[0], visualBrief: "Deux personnes dans un atelier.", spokenLine: "Bonjour." }];
      args.request.inspirationImages = [
        { data: "AA==", mimeType: "image/jpeg", role: "character", usage: "required", characterIndex: 1, voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Puck" },
        { data: "AA==", mimeType: "image/jpeg", role: "environment", usage: "required" },
        { data: "AA==", mimeType: "image/jpeg", role: "character", usage: "required", characterIndex: 2, voiceMode: "ai", aiVoiceGender: "female", aiVoiceVariant: "Sulafat" },
      ];
      args.providerContract = providerContract.buildAiMediaVideoProviderContract({ request: args.request, durationSeconds: 8, brandColors: [] });
      const prompt = creationMode === "free" ? engine === "wan-flash"
        ? freePrompts.buildAiMediaFreeWanFlashPrompt(args, 0, 8)
        : freePrompts.buildAiMediaFreeVideoScenePrompt(args, 0, 8)
        : runtime.buildGoogleVideoScenePrompt(args, 0, 8);
      assert.match(prompt, /Character 1\/Image 1: male, upbeat, positive and energetic/, engine + ":" + creationMode);
      assert.match(prompt, /Character 2\/Image 3: female, warm, gentle and welcoming/, engine + ":" + creationMode);
      assert.doesNotMatch(prompt, /Puck|Sulafat/);
    }
  }
});

test("generated cast voice choices stay in native dialogue and do not alter voiceover", () => {
  const args = longBrief("fr", "auto", "story", "characters");
  args.request.characterVoiceGender = "male"; args.request.characterVoiceVariant = "Orus";
  const prompt = runtime.buildGoogleVideoScenePrompt(args, 0, 8);
  assert.match(prompt, /Generated speaking characters: male, assertive, direct and professional/);
  args.request.teamVideoSpeechMode = "voiceover";
  assert.doesNotMatch(runtime.buildGoogleVideoScenePrompt(args, 0, 8), /CHARACTER AI VOICES|Generated speaking characters/);
});

test("a guided Kling clip retains a long account rule and full subject within its own engine budget", () => {
  const args = longBrief("fr", "auto", "story", "voiceover");
  args.request.videoEngine = "kling-flash";
  args.request.idea = Array.from({ length: 28 }, (_, index) => "Étape " + (index + 1) + " de la prestation et de son déroulement en atelier.").join(" ");
  args.request.aiInstruction = args.request.idea;
  const rule = "Conserver les détails et l'identité de la marque. ".repeat(20).trim();
  args.providerContract = providerContract.buildAiMediaVideoProviderContract({ request: args.request, globalMediaConstraints: rule, durationSeconds: 8, brandColors: args.brandColors });
  const prompt = runtime.buildGoogleVideoScenePrompt(args, 0, 8, { maximumPromptChars: 10_000 });
  assert.ok(prompt.length > 3_200 && prompt.length <= 10_000);
  assert.ok(prompt.includes(rule)); assert.ok(prompt.includes(runtime.buildGoogleVideoInstructionContract(args.request.idea)));
  assert.throws(() => runtime.buildGoogleVideoScenePrompt(args, 0, 8), /contract_too_long/);
});

test("a divination cabinet keeps its actual profession in guided video without becoming a healthcare practice", () => {
  const scenePrompt = (profession: string, idea: string) => {
    const args = longBrief("fr", "auto", "landscape", "voiceover");
    args.profession = profession;
    args.request.subjectSource = "profile";
    args.request.creationMode = "guided";
    args.request.idea = idea;
    args.request.aiInstruction = "Montrer un échange calme entre deux personnes adultes dans le lieu décrit.";
    args.request.inspirationImages = [];
    args.creativeBrief = idea;
    args.plan = { ...args.plan, companyName: "Cabinet exemple", headline: "La consultation", cta: "Découvrez la pratique", scenes: [{ ...args.plan.scenes[0], title: "La consultation", body: "Un échange professionnel.", visualBrief: idea, spokenLine: "" }] };
    return runtime.buildGoogleVideoScenePrompt(args, 0, 8);
  };
  for (const profession of ["Voyant / Voyante", "Médium", "Tarologue", "Cartomancien / Cartomancienne", "Astrologue", "Numérologue", "Chiromancien / Chiromancienne", "Radiesthésiste divinatoire", "Cabinet de voyance"]) {
    const idea = "Présentation d’un cabinet de voyance, avec une table et un jeu de cartes.";
    const prompt = scenePrompt(profession, idea);
    assert.ok(prompt.includes(idea));
    assert.doesNotMatch(prompt, /Professional healthcare context|adult patient|qualified adult professional/, profession);
  }
  for (const [profession, idea] of [
    ["Dentiste", "Présentation d’un cabinet dentaire et de son praticien."],
    ["Médecin généraliste", "Présentation d’un cabinet médical et de son praticien."],
    ["Cabinet médical proposant aussi des ateliers d’astrologie", "Présentation du cabinet médical."],
    ["Médecin généraliste", "Présentation du cabinet avec un livre d’astrologie sur une étagère."],
    ["Voyant / Voyante", "Montrer un cabinet médical dans une clinique."],
    ["Médium", "Montrer un cabinet dentaire et son praticien."],
  ]) assert.match(scenePrompt(profession, idea), /Professional healthcare context/, `${profession}: ${idea}`);
});

test("frozen eight-second Agent slots use the visual subject rather than the 2441-character editorial plan", () => {
  const idea = ("Préparer une publication.\n\nFOCUS ÉDITORIAL PLANIFIÉ — PRIORITÉ ABSOLUE : traite le sujet « pose de panneaux solaires » et non une autre prestation. " +
    "Précisions pour la rédaction. ".repeat(90)).slice(0, 2441);
  for (const engine of ["grok-lite", "veo-lite", "veo"] as const) {
    const referenced = engine !== "grok-lite";
    const original = buildInrAgentMediaGenerationRequest({
      requestId: "inragent-frozen-" + engine, kind: "video", theme: "services", idea,
      mediaMix: resolveInrAgentMediaMix({ kind: "video", theme: "services", seed: "frozen", studioMediaPreferencePercent: 0 }),
      videoDurationSeconds: 8, outputFormat: "story",
      engineSelection: { version: 2, videoEngine: engine, videoResolution: "720p", imageEngine: null,
        reason: referenced ? "reference_video" : "compatible_catalogue" },
      ...(referenced ? { identityConsent: true, identityReferenceSetId: "11111111-1111-4111-8111-111111111111",
        inspirationImages: [{ role: "product" as const, usage: "required" as const, mimeType: "image/png" as const, data: "A".repeat(88) }] } : {}),
    });
    const request = projectInrAgentVisualRequest(original, {});
    const base = longBrief("fr", "auto", "story", "voiceover");
    const plan = inrAgentVisualPlan({ ...base.plan, scenes: [base.plan.scenes[0]] });
    const contract = providerContract.buildAiMediaVideoProviderContract({ request, durationSeconds: 8,
      brandColors: base.brandColors, globalMediaConstraints: "Never show any identifiable customer." });
    const prompt = runtime.buildGoogleVideoScenePrompt({ ...base, request, plan, providerContract: contract }, 0, 8);
    assert.ok(prompt.length <= 3200, engine);
    assert.match(prompt, /pose de panneaux solaires/);
    assert.doesNotMatch(prompt, /FOCUS ÉDITORIAL|Précisions pour la rédaction/);
    for (const field of [contract.parameters, contract.references, contract.globalMediaConstraints!]) assert.ok(prompt.includes(field));
    assert.equal(request.inspirationImages.length, Number(referenced));
    assert.equal(original.idea.length, 2000);
  }
});

test("real Agent requests fit the video prompt budget in every format and creative mix", () => {
  const shortIdea="Une consultation de voyance dans un cadre accueillant et professionnel.";
  const longIdea=(shortIdea+Array.from({length:30},(_,i)=>` Étape ${i+1} : montrer une consultation calme, les cartes sur la table, une lumière chaleureuse et des gestes naturels.`).join("")).slice(0,2000);
  for(const idea of [shortIdea,longIdea]) for (let variant=0;variant<24;variant++) for(const format of ["square","portrait","story","landscape"] as const) {
    const request=buildInrAgentMediaGenerationRequest({requestId:`agent-budget-${variant}-${format}`,kind:"video",theme:"services",idea,
      mediaMix:resolveInrAgentMediaMix({kind:"video",theme:"services",seed:`agent-budget-${variant}`,studioMediaPreferencePercent:0}),videoDurationSeconds:8,outputFormat:format});
    const base=longBrief("fr","auto",format,"voiceover");
    const args={...base,request,plan:{...base.plan,scenes:[{...base.plan.scenes[0],title:"Le conseil",body:"Un moment d'écoute.",visualBrief:"Une adulte consulte son jeu de cartes, gestes naturels et mesurés."}]}};
    args.providerContract=providerContract.buildAiMediaVideoProviderContract({request,durationSeconds:8,brandColors:args.brandColors});
    const prompt=runtime.buildGoogleVideoScenePrompt(args,0,8);
    assert.ok(prompt.length<=3200,`${variant}/${format}: ${prompt.length}`);
    assert.ok(prompt.includes(runtime.buildGoogleVideoInstructionContract(request.idea)));
    assert.match(prompt,/no native speech|No native voices|No speaking/i);
  }
});
const languages = ["fr", "en", "es", "it", "de", "nl", "pt", "th", "zh"] as const;
const identities = ["auto", "professional", "brand_avatar", "reference_team"] as const;
const formats = ["square", "portrait", "story", "landscape"] as const;
const speechModes = ["characters", "voiceover"] as const;

test("le fournisseur choisit une source adaptée au cadre final", () => {
  assert.equal(runtime.resolveGoogleVideoAspectRatio("square"), "16:9");
  assert.equal(runtime.resolveGoogleVideoAspectRatio("landscape"), "16:9");
  assert.equal(runtime.resolveGoogleVideoAspectRatio("portrait"), "9:16");
  assert.equal(runtime.resolveGoogleVideoAspectRatio("story"), "9:16");
});

function longBrief(language: string, identity: typeof identities[number], format: typeof formats[number], speech: typeof speechModes[number]) {
  return {
    accountId: "prompt-budget-test",
    request: {
      requestId: "prompt-budget-request", kind: "video", subjectSource: "custom", source: "studio",
      idea: "Réalisons une belle composition florale avec des roses rouges et des orchidées blanches dans notre grand atelier. ".repeat(8),
      aiInstruction: "Gardez toutes les fleurs et les mêmes personnes dans cet atelier, sans couper ni changer le décor. ".repeat(8),
      generationMode: "ai_free", peopleCriterion: "auto", settingCriterion: "auto", focusCriterion: "auto",
      withText: false, textKeywords: [], withMusic: false, withNarration: false, narrationVoice: null,
      textMode: "none", exactText: "", visualDirection: "auto", imagePurpose: "auto",
      format, typology: "behind_scenes", visualStyle: "colorful", imageStyle: "illustration",
      shotType: "close", peopleMode: "team", creativity: "faithful", useBrandColors: true,
      logoMode: "discreet", videoEngine: "omni", identityMode: identity, videoCharacterMode: identity,
      identityConsent: identity !== "auto", teamVideoMode: "cinematic", teamVideoSpeechMode: speech,
      durationSeconds: 16, sceneMode: "multi", connectScenes: false,
      inspirationImages: [{ data: "AA==", mimeType: "image/jpeg", role: "inspiration", usage: "inspiration" }],
    },
    plan: {
      companyName: "Notre Atelier", headline: "Le travail des fleurs", cta: "Venez nous découvrir",
      scenes: [0, 1].map((index) => ({
        title: "Le détail du bouquet", body: "Les fleurs s’assemblent dans un bouquet précis.",
        visualBrief: "Le personnage place une rose blanche avec précision et ajuste les orchidées environnantes dans le vase transparent. ".repeat(5),
        spokenLine: dialogue.getAiMediaDialogueFallbackPair(language, index)[0],
      })),
    },
    brandColors: ["#123456", "#abcdef", "#345678", "#fedcba", "#543210"],
    profession: "Une boutique artisanale experte dans les bouquets floraux et les décorations pour les professionnels et particuliers",
    creativeBrief: "Notre atelier floral accompagne les projets avec créativité.",
    contentLanguage: language, identityTeamMemberCount: 3,
  } as unknown as providerTypes.AiVideoProviderGenerationArgs;
}

for (const language of languages) {
  test(`${language}: 64 combinaisons longues restent sous 3 200 caractères sans perdre les sections obligatoires`, () => {
    let combinations = 0;
    for (const identity of identities) for (const format of formats) for (const speech of speechModes) {
      const args = longBrief(language, identity, format, speech);
      for (const stateful of [false, true]) {
        const label = `${language}/${identity}/${format}/${speech}/${stateful ? "stateful" : "frame"}`;
        const prompt = runtime.buildGoogleVideoScenePrompt(args, 1, 8, stateful
          ? { continuation: true }
          : { continuationFrame: true, firstFrameTag: true });
        combinations += 1;
        assert.ok(prompt.length <= 3_200, `${label}: ${prompt.length} caractères`);
        for (const section of ["SUBJECT:", "USER:", "REFERENCE:", "ACT:", "NATIVE VISUALS:", "PARAMS:", "ORIGINALITY:", "PEOPLE:", "CONTINUITY:"]) {
          assert.ok(prompt.includes(section), `${label}: ${section} conservée`);
        }
        assert.match(prompt, /look=colorful\/illustration\/close\/team\/faithful/);
        assert.match(prompt, /FRAME close\/full heads/);
        assert.doesNotMatch(prompt, /medium-wide/);
        assert.doesNotMatch(prompt, /#[0-9a-f]{6}/i, `${label}: aucun code technique transmis`);
        assert.match(prompt, /swatches, color charts, hex codes or technical annotations/);
        assert.match(prompt, /Never draw PARAMS/);
        assert.match(prompt, /No unrequested text, numbers, UI/);
        const colorNames = colorDirection.describeAiMediaBrandColors(args.brandColors);
        for (const name of colorNames) assert.ok(prompt.includes(name), `${label}: couleur ${name} conservée`);
        if (speech === "characters") {
          const expectedLine = dialogue.resolveAiMediaDialogueSequence({
            scenes: args.plan.scenes, headline: args.plan.headline, language,
          })[1]!;
          assert.ok(prompt.includes(expectedLine), `${label}: dialogue exact, sans troncature`);
          assert.match(prompt, /No repeat\/old line/);
        } else {
          assert.match(prompt, /VOICE-OVER:/);
          assert.match(prompt, /no native speech/);
        }
        assert.match(prompt, stateful ? /<PREVIOUS_VIDEO>/ : /<FIRST_FRAME>@Image1/);
      }
    }
    assert.equal(combinations, 64);
  });
}

test("le cadrage visuel et le contrat de continuité respectent le plan choisi", () => {
  for (const [shotType, expected] of [
    ["auto", "medium-wide"], ["close", "close"], ["medium", "medium"], ["wide", "wide"],
  ] as const) {
    const args = longBrief("fr", "professional", "square", "voiceover");
    args.request.shotType = shotType;
    const direction = runtime.buildGoogleVideoFramingDirection(args.request);
    const continuity = runtime.buildGoogleVideoContinuityContract(args);
    assert.ok(direction.includes(`Stable ${expected} shot`));
    assert.ok(continuity.includes(`FRAME ${expected}/`));
    if (shotType !== "auto") assert.doesNotMatch(direction, /Stable medium-wide/);
  }
});

test("les trois noms de couleurs longs restent intégraux avec les paramètres les plus longs", () => {
  const args = longBrief("de", "reference_team", "landscape", "characters");
  args.brandColors = ["#80ff00", "#77aaaa", "#00aaff"];
  args.request.visualStyle = "local";
  args.request.shotType = "medium";
  const names = colorDirection.describeAiMediaBrandColors(args.brandColors);
  assert.equal(names.length, 3);
  assert.ok(names.some((name) => name.includes("lime green")));
  assert.ok(names.some((name) => name.includes("sky blue")));
  for (const imageStyle of ["illustration", "graphic"] as const) {
    args.request.imageStyle = imageStyle;
    const parameters = runtime.buildGoogleVideoParameterContract(args.request, 8, args.brandColors.join(", "));
    assert.ok(parameters.length <= 340);
    assert.ok(parameters.endsWith(`pal=${names.join("/")}`));
    const prompt = runtime.buildGoogleVideoScenePrompt(args, 1, 8, { continuationFrame: true, firstFrameTag: true });
    assert.ok(prompt.length <= 3_200);
    for (const name of names) assert.ok(prompt.includes(name));
    assert.match(prompt, /No unrequested text, numbers, UI/);
    assert.doesNotMatch(prompt, /#[0-9a-f]{3,8}\b/i);
  }
});

test("chaque option Studio vidéo reste structurée dans le contrat fournisseur sans troncature", () => {
  const args = longBrief("fr", "professional", "landscape", "voiceover");
  const request = args.request as unknown as Record<string, unknown>;
  const colors = args.brandColors.join(", ");
  const assertOption = (
    field: string,
    value: unknown,
    expected: string,
    companion: Record<string, unknown> = {},
  ) => {
    const previous = new Map<string, unknown>();
    for (const [key, next] of Object.entries({ [field]: value, ...companion })) {
      previous.set(key, request[key]);
      request[key] = next;
    }
    const contract = runtime.buildGoogleVideoParameterContract(
      args.request,
      8,
      colors,
    );
    assert.ok(contract.length <= 340, `${field}=${String(value)}: contrat trop long`);
    assert.ok(
      contract.includes(expected),
      `${field}=${String(value)}: valeur absente de ${contract}`,
    );
    assert.match(contract, /;pal=(?:subject-led|[a-z][a-z /-]*)$/i, `${field}=${String(value)}: fin du contrat tronquée`);
    for (const [key, oldValue] of previous) request[key] = oldValue;
  };

  for (const value of ["ai_free", "ai_criteria", "inspiration"])
    assertOption("generationMode", value, `mode=${value}`);
  for (const value of ["auto", "none", "one", "two", "three", "group"])
    assertOption("peopleCriterion", value, `crit=${value}/${request.settingCriterion}/${request.focusCriterion}`);
  for (const value of ["auto", "interior", "exterior", "studio", "neutral"])
    assertOption("settingCriterion", value, `crit=${request.peopleCriterion}/${value}/${request.focusCriterion}`);
  for (const value of ["auto", "people", "product", "environment"])
    assertOption("focusCriterion", value, `crit=${request.peopleCriterion}/${request.settingCriterion}/${value}`);
  for (const value of ["square", "portrait", "story", "landscape"])
    assertOption("format", value, `fmt=${value}`);
  for (const value of ["company", "service", "advice", "showcase", "offer", "event", "behind_scenes", "recruitment"])
    assertOption("typology", value, `type=${value}`);
  for (const value of ["auto", "clean", "premium", "warm", "dynamic", "bold"])
    assertOption("visualDirection", value, `dir=${value}`);
  for (const value of ["brand", "clean", "premium", "warm", "dynamic", "expert", "local", "colorful"])
    assertOption("visualStyle", value, `look=${value}/${request.imageStyle}/${request.shotType}/${request.peopleMode}/${request.creativity}`);
  for (const value of ["photo", "illustration", "three_d", "graphic"])
    assertOption("imageStyle", value, `look=${request.visualStyle}/${value}/${request.shotType}/${request.peopleMode}/${request.creativity}`);
  for (const value of ["auto", "close", "medium", "wide"])
    assertOption("shotType", value, `look=${request.visualStyle}/${request.imageStyle}/${value}/${request.peopleMode}/${request.creativity}`);
  for (const value of ["auto", "none", "solo", "team"])
    assertOption("peopleMode", value, `look=${request.visualStyle}/${request.imageStyle}/${request.shotType}/${value}/${request.creativity}`);
  for (const value of ["faithful", "bold"])
    assertOption("creativity", value, `look=${request.visualStyle}/${request.imageStyle}/${request.shotType}/${request.peopleMode}/${value}`);
  for (const [sceneMode, linked] of [["single", true], ["multi", false]] as const)
    assertOption("sceneMode", sceneMode, `story=${sceneMode}/${linked ? "linked" : "unlinked"}`, { connectScenes: linked });
  for (const value of ["none", "ai", "exact"])
    assertOption("textMode", value, `text=${value}`);
  for (const value of ["discreet", "visible", "none"])
    assertOption("logoMode", value, `logo=${value}`);
  for (const value of [8, 16, 24])
    assertOption("durationSeconds", value, `film=${value}s`);

  assertOption("teamVideoSpeechMode", "characters", "audio=characters/music", { withMusic: true });
  assertOption("teamVideoSpeechMode", "voiceover", "audio=voiceover-male-Orus/no-music", {
    withNarration: true,
    narrationVoice: "male",
    narrationVoiceVariant: "Orus",
    withMusic: false,
  });
  assertOption("teamVideoSpeechMode", "voiceover", "audio=silent/no-music", {
    withNarration: false,
    withMusic: false,
  });
  assertOption("useBrandColors", false, "pal=subject-led");
  assertOption("useBrandColors", true, `pal=${colorDirection.describeAiMediaBrandColors(args.brandColors).join("/")}`);
});

test("la palette réelle guide les matières et la lumière sans fournir de codes à imprimer", () => {
  const args = longBrief("fr", "brand_avatar", "square", "characters");
  args.brandColors = ["#f9b7f3", "#f870e5", "#b7e5fe"];
  const expectedColors = colorDirection.describeAiMediaBrandColors(args.brandColors);
  for (const index of [0, 1, 2]) {
    const prompt = runtime.buildGoogleVideoScenePrompt(args, index, 8, index > 0
      ? { continuationFrame: true, firstFrameTag: true }
      : {});
    assert.ok(prompt.includes(`pal=${expectedColors.join("/")}`));
    assert.doesNotMatch(prompt, /#[0-9a-f]{3,8}\b/i);
    assert.match(prompt, /swatches, color charts, hex codes or technical annotations/);
    assert.match(prompt, /Never draw PARAMS/);
    assert.match(prompt, /same design\/features|preserve its visible cast\/design/);
    assert.ok(prompt.length <= 3_200);
  }
  args.request.useBrandColors = false;
  const withoutBrandColors = runtime.buildGoogleVideoParameterContract(args.request, 8, args.brandColors.join(", "));
  assert.match(withoutBrandColors, /pal=subject-led/);
  assert.doesNotMatch(withoutBrandColors, /#[0-9a-f]{3,8}\b/i);
});

test("le prompt réellement envoyé à Veo et Omni conserve tout le contrat Studio structuré", () => {
  const args = longBrief("fr", "auto", "story", "voiceover");
  Object.assign(args.request, {
    generationMode: "ai_criteria",
    peopleCriterion: "two",
    settingCriterion: "studio",
    focusCriterion: "product",
    visualDirection: "bold",
    typology: "offer",
    visualStyle: "premium",
    imageStyle: "graphic",
    shotType: "medium",
    peopleMode: "team",
    creativity: "bold",
    sceneMode: "multi",
    connectScenes: true,
    textMode: "exact",
    exactText: "Offre septembre",
    withText: true,
    withNarration: true,
    narrationVoice: "male",
    narrationVoiceVariant: "Orus",
    withMusic: true,
    logoMode: "visible",
    inspirationImages: [],
  });
  const criteriaPrompt = runtime.buildGoogleVideoScenePrompt(args, 0, 8);
  assert.ok(criteriaPrompt.length <= 3_200);
  for (const expected of [
    "film=16s",
    "fmt=story",
    "type=offer",
    "mode=ai_criteria",
    "crit=two/studio/product",
    "dir=bold",
    "look=premium/graphic/medium/team/bold",
    "story=multi/linked",
    "text=exact",
    "audio=voiceover-male-Orus/music",
    "logo=visible",
  ]) {
    assert.ok(criteriaPrompt.includes(expected), `contrat fournisseur manquant: ${expected}`);
  }

  Object.assign(args.request, {
    generationMode: "inspiration",
    identityMode: "auto",
    teamVideoMode: "montage",
    inspirationImages: [
      { data: "AA==", mimeType: "image/jpeg", role: "character", usage: "required", characterIndex: 1 },
      { data: "AA==", mimeType: "image/jpeg", role: "environment", usage: "required" },
      { data: "AA==", mimeType: "image/jpeg", role: "product", usage: "inspiration" },
    ],
  });
  const inspirationPrompt = runtime.buildGoogleVideoScenePrompt(args, 0, 8);
  assert.ok(inspirationPrompt.length <= 3_200);
  assert.match(inspirationPrompt, /mode=inspiration/);
  assert.match(inspirationPrompt, /#1:character\/required\/character-1/);
  assert.match(inspirationPrompt, /#2:environment\/required/);
  assert.match(inspirationPrompt, /#3:product\/inspiration/);

  const omniSource = readFileSync(path.join(process.cwd(), "lib/aiVideoProviderGoogleOmni.ts"), "utf8");
  assert.match(omniSource, /buildGoogleVideoScenePrompt\([\s\S]*?args,[\s\S]*?index,[\s\S]*?durationSeconds/);
});

test("la consigne libre conserve chaque exigence distincte, y compris celles placées au milieu", () => {
  const args = longBrief("fr", "professional", "landscape", "voiceover");
  const requirements = [
    "Commencer par une vue large de l’atelier éclairé par la fenêtre.",
    "Conserver la veste bleu nuit du personnage principal dans chaque plan.",
    "Placer le coffret en bois au centre de l’établi avant le geste principal.",
    "EXIGENCE CENTRALE : la main gauche ouvre le coffret pendant que la main droite tient le ruban rouge.",
    "Ne jamais remplacer le ruban rouge par un accessoire générique.",
    "Montrer ensuite le produit fini sous le même angle de caméra.",
    "Garder le mur en briques et la lampe cuivre identiques entre les scènes.",
    "Terminer sur le coffret fermé, le ruban noué et les deux mains sorties du cadre.",
  ];
  args.request.aiInstruction = requirements.join(" ");

  const prompt = runtime.buildGoogleVideoScenePrompt(args, 1, 8, {
    continuationFrame: true,
    firstFrameTag: true,
  });

  assert.ok(prompt.length <= 3_200, `${prompt.length} caractères`);
  for (const requirement of requirements) {
    assert.ok(
      prompt.includes(requirement),
      `exigence absente du prompt fournisseur: ${requirement}`,
    );
  }
  assert.equal(
    runtime.buildGoogleVideoInstructionContract(`${requirements[0]} ${requirements[0]}`),
    requirements[0],
  );
});

test("une consigne irréductible qui dépasse le fournisseur échoue avant une génération partielle", () => {
  const args = longBrief("fr", "professional", "story", "characters");
  args.request.aiInstruction = Array.from(
    { length: 28 },
    (_, index) =>
      `Exigence ${index + 1} : conserver l’objet numéroté ${index + 1}, sa matière propre et son emplacement exact pendant toute la scène.`,
  ).join(" ");

  assert.throws(
    () => runtime.buildGoogleVideoScenePrompt(args, 1, 8, {
      continuationFrame: true,
      firstFrameTag: true,
    }),
    /ai_video_instruction_contract_too_long/,
  );
});

test("le sujet inclus dans la consigne longue n'est transmis qu'une fois sans perdre aucun détail", () => {
  const args = longBrief("fr", "professional", "story", "characters");
  const subject = Array.from({ length: 12 }, (_, index) =>
    `À l'étape ${index + 1}, la fleuriste place la fleur ${index + 1} dans le vase transparent et vérifie son équilibre.`
  ).join(" ");
  const instruction = `${subject} La caméra reste à hauteur du vase et suit le geste jusqu'au résultat final.`;
  args.request.idea = subject;
  args.request.aiInstruction = instruction;
  const prompt = runtime.buildGoogleVideoScenePrompt(args, 1, 8, {
    continuationFrame: true, firstFrameTag: true,
  });
  assert.ok(prompt.length <= 3_200);
  assert.ok(prompt.includes(instruction), "la consigne utilisateur entière reste présente");
  assert.equal(prompt.split(subject).length - 1, 1, "le sujet n'est pas dupliqué");
  assert.match(prompt, /NATIVE VISUALS:.*Never draw PARAMS/u);
  assert.match(prompt, /PEOPLE: mature adults 25\+ only; no minors/u);
  assert.match(prompt, /CONTINUITY:/u);
  const sourceVariant = runtime.promptForInspirationMode(prompt, "source");
  assert.ok(sourceVariant.length <= 3_200);
  assert.ok(sourceVariant.includes(instruction));
});

test("une profession longue ne remplace pas la fin d’un sujet explicitement demandé", () => {
  const args = longBrief("fr", "reference_team", "square", "characters");
  const idea = "Trois collègues construisent une stratégie digitale, puis se saluent";
  args.request.idea = idea;
  for (const profession of ["Fleuriste", "Agence de communication et accompagnement professionnel de proximité. ".repeat(10)]) {
    args.profession = profession;
    for (const options of [{}, { continuation: true }, { continuationFrame: true, firstFrameTag: true }]) {
      const prompt = runtime.buildGoogleVideoScenePrompt(args, 1, 8, options);
      assert.ok(prompt.includes(`SUBJECT: ${idea}. Keep entities/actions/relations`));
      assert.ok(prompt.length <= 3_200);
    }
  }
});

test("une longue idée ET une consigne distincte conservent toutes leurs exigences", () => {
  const args = longBrief("fr", "auto", "landscape", "voiceover");
  const subjects = [
    "Une fleuriste prépare un bouquet de roses rouges dans son atelier.",
    "Un client apporte un vase transparent et le pose sur une table ronde.",
    "La fleuriste place trois orchidées blanches entre les roses rouges.",
    "Elle noue un ruban jaune autour du vase, puis le tend au client.",
    "Le client repart avec ce vase et toutes les fleurs, sans sac ni boîte.",
  ];
  const instructions = [
    "La caméra reste à hauteur de la table pendant toute la scène.",
    "La fenêtre située à gauche éclaire les mains et le vase.",
    "Le ruban reste jaune, aucune orchidée ne change de couleur.",
  ];
  args.request.idea = subjects.join(" ");
  args.request.aiInstruction = instructions.join(" ");
  const prompt = runtime.buildGoogleVideoScenePrompt(args, 0, 8);
  for (const sentence of [...subjects, ...instructions]) assert.ok(prompt.includes(sentence), sentence);
  assert.ok(prompt.length <= 3_200);
  for (const variant of [runtime.promptForInspirationMode(prompt, "source"), runtime.buildGoogleVideoSafetyFallbackPrompt(prompt)]) {
    for (const sentence of [...subjects, ...instructions]) assert.ok(variant.includes(sentence), sentence);
    assert.ok(variant.includes("PARAMS:"));
    assert.ok(variant.length <= 3_200);
  }
});

test("source et safety conservent la politique produit/décor et ne perdent aucune référence requise", () => {
  const args = longBrief("fr", "auto", "landscape", "voiceover");
  args.request.idea = "La fleuriste dispose un bouquet dans son atelier.";
  args.request.aiInstruction = "Conserver les couleurs du bouquet.";
  for (const role of ["product", "environment"] as const) {
    for (const usage of ["required", "inspiration"] as const) {
      args.request.inspirationImages = [{ data: "AA==", mimeType: "image/jpeg", role, usage }];
      const prompt = runtime.buildGoogleVideoScenePrompt(args, 0, 8);
      const reference = prompt.match(/REFERENCE:([\s\S]*?)(?=\sACT:)/)![1]!.trim();
      const source = runtime.promptForInspirationMode(prompt, "source");
      assert.ok(source.includes(reference));
      assert.ok(source.includes(`#1:${role}/${usage}`));
      if (usage === "required") {
        assert.throws(() => runtime.buildGoogleVideoSafetyFallbackPrompt(prompt), /ai_video_required_reference_unavailable/);
        assert.throws(() => runtime.promptForInspirationMode(prompt, "none"), /ai_video_required_reference_unavailable/);
      } else {
        assert.ok(runtime.buildGoogleVideoSafetyFallbackPrompt(prompt).includes(reference));
      }
    }
  }
  args.request.inspirationImages = [
    { data: "AA==", mimeType: "image/jpeg", role: "product", usage: "inspiration" },
    { data: "AA==", mimeType: "image/jpeg", role: "environment", usage: "required" },
  ];
  const prompt = runtime.buildGoogleVideoScenePrompt(args, 0, 8);
  assert.throws(() => runtime.promptForInspirationMode(prompt, "source"), /ai_video_required_reference_unavailable/);
});

test("une variante safety hors budget refuse la requête sans tronquer USER ni PARAMS", () => {
  const prompt = `SUBJECT: ${"a".repeat(2_840)}. USER: conserver le vase jusqu’à la fin. REFERENCE: none ACT: fleuriste. PARAMS: film=24s;pal=red. PEOPLE: mature adults 25+ only.`;
  assert.ok(prompt.length <= 3_200);
  const tooTight = prompt.replace("a".repeat(2_840), "a".repeat(3_025));
  assert.ok(tooTight.length <= 3_200);
  assert.throws(() => runtime.buildGoogleVideoSafetyFallbackPrompt(tooTight), /ai_video_veo_safety_prompt_budget_exceeded/);
});

function guidedSingleShotBudgetArgs() {
  const args = longBrief("fr", "professional", "landscape", "voiceover");
  Object.assign(args.request, {
    creationMode: "guided", videoEngine: "grok-lite", durationSeconds: 8, sceneMode: "single",
    idea: ("Flora, artisane adulte, conserve son visage et ses vêtements dans le même atelier. " + Array.from({ length: 16 }, (_, index) => "Étape " + (index + 1) + " : montrer une composition florale précise avec le même vase et une fleur distinctive numérotée verbalement " + (index + 1) + ".").join(" ")).slice(0, 1830),
    aiInstruction: "Conserver exactement le mot demandé « AZUR », la bague dorée et le ruban jaune. Ne jamais montrer de feu, de fumées, ni remplacer les trois orchidées blanches. Caméra fixe, gestes naturels, lumière de fenêtre à gauche.",
    inspirationImages: [{ data: "AA==", mimeType: "image/jpeg", role: "character", usage: "required", characterIndex: 1 }],
  });
  args.plan.scenes = [args.plan.scenes[0]];
  args.providerContract = providerContract.buildAiMediaVideoProviderContract({ request: args.request, durationSeconds: 8, brandColors: args.brandColors });
  args.canonicalPrompt = "Complete guided video requested by the professional.";
  args.canonicalPromptSha256 = providerContract.hashAiMediaCanonicalPrompt(args.canonicalPrompt);
  return args;
}

test("the 3463-character guided eight-second template fits 3200 without losing any user or reference contract", () => {
  const args = guidedSingleShotBudgetArgs();
  const before = structuredClone(args);
  const prompt = runtime.buildGoogleVideoScenePrompt(args, 0, 8);
  assert.ok(prompt.length <= 3200, String(prompt.length));
  for (const immutable of [
    runtime.buildGoogleVideoInstructionContract(args.request.idea),
    runtime.buildGoogleVideoInstructionContract(args.request.aiInstruction),
    args.providerContract.parameters, args.providerContract.references,
  ]) assert.ok(prompt.includes(immutable), "full immutable field is retained");
  for (const prohibition of ["no swaps", "never show/recite USER", "no still/freeze/slideshow/pan-zoom/reset/cut", "No unrequested text, numbers, UI, logos, watermarks", "Never draw PARAMS", "no minors"]) assert.ok(prompt.includes(prohibition), prohibition);
  assert.ok(prompt.includes("same face/hair/build each act"));
  assert.ok(prompt.includes("no merge/omit/duplicate/swap"));
  assert.ok(prompt.includes("no native speech/vocals/lyrics/music"));
  const order = ["SUBJECT:", "USER:", "REFERENCE:", "ACT:", "NATIVE VISUALS:", "ambience only", "PARAMS:"];
  for (let index = 1; index < order.length; index++) {
    assert.ok(prompt.indexOf(order[index - 1]) >= 0 && prompt.indexOf(order[index - 1]) < prompt.indexOf(order[index]), order[index]);
  }
  assert.deepEqual(args, before);
});

test("the final dense template still refuses a genuinely irreducible combined user contract", () => {
  const args = guidedSingleShotBudgetArgs();
  args.request.aiInstruction = Array.from({ length: 12 }, (_, index) => "Obligation " + (index + 1) + " : garder la fleur " + (index + 1) + " au même emplacement et sans en changer la matière ni la couleur.").join(" ");
  args.providerContract = providerContract.buildAiMediaVideoProviderContract({ request: args.request, durationSeconds: 8, brandColors: args.brandColors });
  assert.throws(() => runtime.buildGoogleVideoScenePrompt(args, 0, 8), /ai_video_instruction_contract_too_long/);
});

test("guided Gateway engines use their existing final budget while Grok retains its 3200 ceiling", () => {
  const load = runtimeModules({
    "server-only": {},
    ai: { createDownload: () => () => assert.fail("unexpected download"), experimental_generateVideo: () => assert.fail("unexpected paid generation") },
    "./aiSdkSafeWarnings.ts": { installSafeAiSdkWarningLogger() {} },
    "@/lib/aiGatewayAccountGuard": {},
    "./aiMediaVideoContinuity.ts": {}, "./aiMediaVideoTemporaryImages.ts": {},
    "@/lib/aiVideoProviderGoogleVeo": runtime,
  });
  const gateway = load<typeof import("../../lib/aiVideoProviderGateway.ts")>("lib/aiVideoProviderGateway.ts");
  const rule = "Conserver chaque détail et toutes les identités autorisées, sans ajouter ni supprimer de produit. ".repeat(5).trim();
  for (const engine of ["wan27", "wan3", "heygen", "grok-lite"] as const) {
    const args = guidedSingleShotBudgetArgs(); args.request.videoEngine = engine;
    args.request.videoResolution = modelCatalog.getAiMediaVideoModel(engine).defaultResolution;
    args.providerContract = providerContract.buildAiMediaVideoProviderContract({ request: args.request, durationSeconds: 8, brandColors: args.brandColors, globalMediaConstraints: rule });
    if (engine === "grok-lite") {
      assert.throws(() => gateway.buildGatewayAiVideoRequest(args), /ai_video_instruction_contract_too_long/);
      continue;
    }
    const request = gateway.buildGatewayAiVideoRequest(args);
    const text = typeof request.prompt === "string" ? request.prompt : (request.prompt as { text: string }).text;
    assert.ok(text.length > 3200);
    const limit = engine === "wan27" ? 5000 : engine === "wan3" ? 20000 : 32000;
    assert.ok(text.length <= limit);
    if (engine === "wan27") assert.ok(text.includes(freePrompts.buildAiMediaVideoCharacterReferenceDirection(args.request)), "full Wan reference suffix remains inside the final budget");
    for (const [name, invariant] of Object.entries({ rule, subject: args.providerContract.subject, instruction: args.providerContract.instruction, references: args.providerContract.references, parameters: args.providerContract.parameters })) assert.ok(text.includes(invariant), engine + ": immutable " + name + " retained (" + invariant.length + " chars)");
  }
});

test("guided Wan 2.7 reserves the complete reference suffix before fitting optional scaffolding", () => {
  const load = runtimeModules({ "server-only": {}, ai: { createDownload: () => () => assert.fail("unexpected download") }, "./aiSdkSafeWarnings.ts": { installSafeAiSdkWarningLogger() {} }, "@/lib/aiGatewayAccountGuard": {}, "./aiMediaVideoContinuity.ts": {}, "./aiMediaVideoTemporaryImages.ts": {}, "@/lib/aiVideoProviderGoogleVeo": runtime });
  const gateway = load<typeof import("../../lib/aiVideoProviderGateway.ts")>("lib/aiVideoProviderGateway.ts");
  for (const repeat of [10, 11, 12]) {
    const args = guidedSingleShotBudgetArgs(); args.request.videoEngine = "wan27";
    args.request.videoResolution = modelCatalog.getAiMediaVideoModel("wan27").defaultResolution;
    const rule = "Conserver chaque détail et toutes les identités autorisées, sans ajouter ni supprimer de produit. ".repeat(repeat).trim();
    args.providerContract = providerContract.buildAiMediaVideoProviderContract({ request: args.request, durationSeconds: 8, brandColors: args.brandColors, globalMediaConstraints: rule });
    const request = gateway.buildGatewayAiVideoRequest(args);
    const text = typeof request.prompt === "string" ? request.prompt : (request.prompt as { text: string }).text;
    assert.ok(text.length <= 5000); assert.ok(text.includes(rule));
    assert.ok(text.includes(freePrompts.buildAiMediaVideoCharacterReferenceDirection(args.request)));
    assert.ok(text.includes(args.providerContract.subject)); assert.ok(text.includes(args.providerContract.instruction));
  }
});
