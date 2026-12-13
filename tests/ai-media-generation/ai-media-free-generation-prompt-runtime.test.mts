import { userFacingErrorsFixture, aiMediaPublicErrorsFixture } from "../helpers/user-facing-errors-fixture.mts";
import * as inspirationImagePolicy from "../../lib/studioInspirationImagePolicy.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

import type { NormalizedAiGenerationProfile } from "../../lib/aiGenerationProfile.ts";
import * as freePrompts from "../../lib/aiMediaFreeGenerationPrompt.ts";
import * as globalConstraints from "../../lib/aiMediaGlobalConstraints.ts";
import * as contracts from "../../lib/aiMediaGenerationContracts.ts";
import { buildAiMediaBusinessDnaPayload } from "../../lib/aiMediaBusinessDna.ts";
import { getAiMediaVideoSegmentCount, getAiMediaVideoSegmentDurations } from "../../lib/aiMediaVideoTimeline.ts";
import {
  assertAiMediaVideoProviderContract,
  buildAiMediaVideoProviderContract,
} from "../../lib/aiMediaVideoProviderContract.ts";
import type { AiVideoProviderGenerationArgs } from "../../lib/aiVideoProviderTypes.ts";
import type { AiMediaPromptBuilderArgs } from "../../lib/aiMediaPromptShared.ts";
import { AiJsonResponseNormalizationError, normalizeAiJsonResponseBeforeValidation, type AiJsonResponseNormalizer } from "../../lib/aiJsonResponseNormalization.ts";
import { assertAiJsonMatchesSchema } from "../../lib/aiJsonSchemaValidation.ts";
import * as aiGatewayResponse from "../../lib/aiGatewayResponse.ts";
import type { AiGenerateJsonOptions } from "../../lib/aiGatewayClient.ts";
import * as businessDnaTiming from "../../lib/businessDnaAnalysisTiming.ts";
import * as boosterFallbackTiming from "../../lib/boosterAiFallbackTiming.ts";
import * as siteGenerationFallbackTiming from "../../lib/siteGenerationFallbackTiming.ts";

const profile = {
  business: {
    companyName: "Atelier Test", professionLabel: "METIER_ADN_NON_SOLLICITE", services: [],
    customerTypologies: [], strengths: [], interventionZones: [],
  },
  memory: { targetAudiences: [], differentiators: [], recentNewsItems: [] },
  preferences: { language: "fr", premiumEnabled: false, customInstructions: "INSTRUCTION_GUIDEE_RESIDUELLE" },
} as unknown as NormalizedAiGenerationProfile;

const freeGeneratorSource = readFileSync(new URL("../../app/dashboard/_components/MediaFreeGenerator.tsx", import.meta.url), "utf8");
const freeGeneratorStyles = readFileSync(new URL("../../app/dashboard/_components/MediaFreeGenerator.module.css", import.meta.url), "utf8");

// These planner/visual-isolation fixtures exercise the supplied external narrator.
// IA narration is native in the direct pipeline and has its own runtime coverage.
function providedNarratorFixture() {
  const timestamp = Date.now();
  return { narrationVoiceMode: "provided" as const, narrationVoiceConsent: true,
    narrationVoiceSample: { mimeType: "audio/wav" as const, name: "offline-narrator.wav", durationSeconds: 6, sizeBytes: 192_044,
      path: "_studio-voice-references/" + new Date(timestamp).toISOString().slice(0, 10) + "/offline-test__" + timestamp + "__00000000-0000-4000-8000-000000000001.wav" } };
}

function request(overrides: Record<string, unknown> = {}) {
  const externalNarrator = overrides.kind === "video" && overrides.withNarration === true && overrides.teamVideoSpeechMode !== "characters" &&
    (typeof overrides.spokenScript !== "string" || Boolean(overrides.spokenScript.trim()));
  return contracts.normalizeAiMediaGenerationRequest({
    ...(externalNarrator ? providedNarratorFixture() : {}),
    requestId: "free-prompt-runtime-0001", source: "studio", operation: "generate",
    creationMode: "free", kind: "image", freePrompt: "Un monde dessiné à la main, avec des baleines dans les nuages.",
    format: "story", ...overrides,
  });
}

function args(overrides: Record<string, unknown> = {}): AiMediaPromptBuilderArgs {
  return { request: request(overrides), profile, brandColors: ["#abcdef"], hasLogo: true };
}

test("free Studio generated image text defaults to Turkish while preserving requested language and exact words", () => {
  const pro = { ...profile, preferences: { ...profile.preferences, language: "tr" as const } };
  const render = (options: Record<string, unknown>) => freePrompts.buildAiMediaFreeImagePrompt({ ...args(options), profile: pro });
  const freePrompt = "Une affiche avec une courte accroche pour notre atelier de réparation.";
  assert.match(render({ freePrompt }), /en turc \(tr\)/);
  assert.doesNotMatch(render({ freePrompt: freePrompt + " Rédige en anglais." }), /en turc \(tr\)/);
  assert.doesNotMatch(render({ freePrompt: "Fransızca yaz. Tamir atölyemiz için bir afiş." }), /en turc \(tr\)/);
  const exact = render({ imageTextPosition: "bottom", withText: true, freePrompt, textMode: "exact", exactText: "Bienvenue chez nous" });
  assert.match(exact, /Bienvenue chez nous/);
  assert.doesNotMatch(exact, /en turc \(tr\)|pertinente en tr,/);
});

test("explicit image Texts controls select the single exact copy rendered directly by the image model",()=>{
  const freePrompt="Une affiche : inscris ANCIEN_TITRE_DU_BRIEF.";
  for(const enabled of [false,true]){
    const input=args({freePrompt,publicationSubject:freePrompt,imageTextPosition:"bottom",textMode:enabled?"exact":"none",withText:enabled,exactText:"Été — 39,90 € CONFIDENTIEL_LOCAL"});
    const prompt=freePrompts.buildAiMediaFreeImagePrompt({...input,hasLogo:false});
    assert.ok(prompt.includes(freePrompt),"the complete visual brief is retained");
    assert.match(prompt,/CONTRAT TEXTES PRIORITAIRE/);
    assert.match(prompt,/Le fournisseur produit le résultat ENTIER/);
    if(enabled) {
      assert.equal(prompt.split("Été — 39,90 € CONFIDENTIEL_LOCAL").length-1,1);
      assert.match(prompt,/TEXTE À AFFICHER UNE SEULE FOIS/);
    } else {
      assert.match(prompt,/AUCUN TEXTE VISIBLE/);
      assert.doesNotMatch(prompt,/CONFIDENTIEL_LOCAL/);
    }
    assert.doesNotMatch(prompt,/COMPOSITION LOCALE|mots ajoutés après génération|fournisseur crée le fond visuel sans ajouter de texte éditorial|écrire une accroche originale/);
  }
});

test("a Booster topic remains editorial context and permits original optional copy instead of printing the subject", () => {
  const topic = "Pourquoi entretenir sa terrasse avant l'été ?";
  for (const imageEngine of ["openai", "gemini", "flux", "grok", "recraft"]) {
    const input = args({ freePrompt: topic, publicationSubject: topic, imageEngine, format: "square" });
    assert.equal(input.request.publicationSubject, topic);
    const prompt = freePrompts.buildAiMediaFreeImagePrompt(input);
    assert.match(prompt, /CONTEXTE ÉDITORIAL, PAS TEXTE À AFFICHER/);
    assert.match(prompt, /ne pas le recopier dans l'image/);
    assert.match(prompt, /accroche originale, courte, pertinente et distincte du sujet/);
    assert.match(prompt, /il reste facultatif/);
    assert.equal(prompt.split(topic).length - 1, 1, "the inherited subject is not duplicated as literal copy");
    assert.ok(prompt.length < 9_000);
  }
});

test("exact lettering stays available while standalone subjects are not automatically printable text", () => {
  const topic = "Nos nouveaux services";
  const brief = "Une affiche avec le titre exact « Un jardin qui respire » et le prix 49 €.";
  const prompt = freePrompts.buildAiMediaFreeImagePrompt(args({ freePrompt: brief, publicationSubject: topic }));
  assert.ok(prompt.includes(brief));
  assert.ok(prompt.includes(topic));
  assert.match(prompt, /demande explicite du professionnel d'afficher un texte exact reste prioritaire/);
  assert.match(prompt, /uniquement les textes explicitement demandés à l[’']affichage/);
  const standalone = freePrompts.buildAiMediaFreeImagePrompt(args({ freePrompt: "Une journée dans notre atelier" }));
  assert.match(standalone, /une phrase décrivant le sujet, même entre guillemets/);
  assert.match(standalone, /Ne jamais recopier le brief ou son sujet sur l'image par défaut/);
  assert.doesNotMatch(standalone, /SUJET DE PUBLICATION TRANSMIS/);
});

test("publication subject is bounded, image-only and never restores a hidden guided control", () => {
  assert.throws(() => request({ publicationSubject: "x".repeat(2_001) }), /sujet de publication/);
  assert.throws(() => request({ publicationSubject: { text: "Sujet" } }), /sujet de publication/);
  assert.equal(request({ publicationSubject: "  Sujet de test  " }).publicationSubject, "Sujet de test");
  assert.equal(request({ publicationSubject: "  " }).publicationSubject, undefined);
  assert.equal(request({ kind: "video", videoEngine: "omni", durationSeconds: 8, publicationSubject: "Sujet image" }).publicationSubject, undefined);
});

function transpileModule(relative: string, modules: Map<string, unknown>) {
  const output = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), "utf8"), {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const record = { exports: {} as Record<string, unknown> };
  const nativeRequire = createRequire(import.meta.url);
  new Function("module", "exports", "require", output)(record, record.exports, (specifier: string) => {
    if (specifier === "@/lib/userFacingErrors") return userFacingErrorsFixture;
    if (specifier === "@/lib/aiMediaGenerationPublicErrorI18n") return aiMediaPublicErrorsFixture;
    if (specifier.startsWith("node:")) return nativeRequire(specifier);
    if (specifier === "./aiMediaGlobalConstraints.ts") return globalConstraints;
    if (specifier === "@/lib/studioInspirationImagePolicy") return inspirationImagePolicy;
    assert.ok(modules.has(specifier), `Dépendance inattendue : ${specifier}`);
    return modules.get(specifier);
  });
  return record.exports;
}

function loadPlan(response: unknown, generate?: (input: AiGenerateJsonOptions) => Promise<unknown>) {
  const calls: Array<{ system: string; input: string; responseSchema: { schema: Record<string, unknown> }; normalizeResponseBeforeValidation?: AiJsonResponseNormalizer }> = [];
  const exports = transpileModule("../../lib/aiMediaFreeGenerationPlan.ts", new Map<string, unknown>([
    ["server-only", {}],
    ["@/lib/aiGatewayClient", { aiGenerateJSON: async (input: typeof calls[number]) => {
      calls.push(input);
      if (generate) return generate(input as AiGenerateJsonOptions);
      return normalizeAiJsonResponseBeforeValidation(response as Record<string, unknown>, input.normalizeResponseBeforeValidation);
    } }],
    ["@/lib/aiEnginePreference", { getAiEngineOption: () => ({ model: "test-planner" }) }],
    ["@/lib/aiMediaGenerationContracts", contracts],
    ["@/lib/aiMediaVideoTimeline", { getAiMediaVideoSegmentCount, getAiMediaVideoSegmentDurations }],
    ["@/lib/aiMediaBusinessDna", { buildAiMediaBusinessDnaPayload }],
    ["@/lib/aiMediaFreeGenerationPrompt", freePrompts],
  ]));
  return { calls, ...exports } as {
    calls: typeof calls;
    buildAiMediaFreeBasePlan: typeof import("../../lib/aiMediaFreeGenerationPlan.ts").buildAiMediaFreeBasePlan;
    prepareAiMediaFreeCreativePlan: typeof import("../../lib/aiMediaFreeGenerationPlan.ts").prepareAiMediaFreeCreativePlan;
    writeAiMediaFreeNarration: typeof import("../../lib/aiMediaFreeGenerationPlan.ts").writeAiMediaFreeNarration;
  };
}

test("the creative director has a neutral role while explicit customer brands remain in the brief", async () => {
  const runtime = loadPlan({ direction: "Une équipe nettoie des bureaux lumineux.", scenes: ["Une personne nettoie une table."] });
  const brief = "Une équipe nettoie des bureaux. Afficher le nom exact « iNrCy » sur le panneau demandé.";
  await runtime.prepareAiMediaFreeCreativePlan({
    accountId: "neutral-director-test", profile,
    request: request({ kind: "video", videoEngine: "omni", durationSeconds: 8, freePrompt: brief, withNarration: false }),
  });
  assert.equal(runtime.calls.length, 1);
  assert.doesNotMatch(runtime.calls[0].system, /inrcy|inr.?studio/i);
  assert.equal(JSON.parse(runtime.calls[0].input).brief, brief);
});

test("Studio free images use an automatic profile logo only with checked ADN, respecting explicit exceptions", () => {
  for (const useBusinessDna of [false, true]) {
    assert.equal(freePrompts.usesAiMediaAutomaticImageLogo(request({ freePrompt: "Une équipe nettoie des bureaux lumineux.", useBusinessDna }), "Atelier Test"), useBusinessDna);
    for (const freePrompt of [
      "Une photo sans logo.", "Une photo sans notre logo.", "Une photo sans identité de marque.",
      "Une affiche avec le logo de mon client.", "Une affiche avec le logo de Carrefour.",
      "Créer un nouveau logo.", "Créer un logo pour ma boutique.",
    ]) assert.equal(freePrompts.usesAiMediaAutomaticImageLogo(request({ freePrompt, useBusinessDna }), "Atelier Test"), false, freePrompt);
    assert.equal(freePrompts.usesAiMediaAutomaticImageLogo(request({ freePrompt: "Ne crée pas un nouveau logo, utilise celui du profil.", useBusinessDna }), "Atelier Test"), useBusinessDna);
    assert.equal(freePrompts.getAiMediaFreeBrandPolicy("Ne crée pas un nouveau logo, utilise celui du profil.", "Atelier Test", useBusinessDna).useLogo, true, "an explicit profile-logo request remains separate from automatic ADN branding");
  }
  assert.equal(freePrompts.usesAiMediaAutomaticImageLogo(request({ kind: "video", videoEngine: "omni", durationSeconds: 8 })), false);
  const image = request();
  assert.equal(freePrompts.usesAiMediaAutomaticImageLogo({ ...image, operation: "modify" }), false);
  assert.equal(freePrompts.usesAiMediaAutomaticImageLogo({ ...image, creationMode: "guided", logoMode: "none" }), false);
  assert.equal(freePrompts.usesAiMediaAutomaticImageLogo({ ...image, source: "booster" }), false);
  for (const object of ["portrait", "numéro"]) {
    const brief = `Ne crée pas un nouveau ${object}, utilise celui du profil.`;
    assert.deepEqual(freePrompts.getAiMediaFreeBrandPolicy(brief, "Atelier Test", false), { useCompanyContext: false, useLogo: false, useBrandColors: false });
    assert.equal(freePrompts.usesAiMediaAutomaticImageLogo(request({ freePrompt: brief, useBusinessDna: false }), "Atelier Test"), false);
  }
});

/** Execute the real Gateway fallback orchestration with in-memory provider responses. */
function loadDialogueGateway(responses: unknown[]) {
  const calls: Array<{ model: string; deadlineAt: number; timeoutMs: number; input: string; maxOutputTokens: number }> = [];
  const engines = { getAiEngineOption: (engine: string) => ({ model: `${engine}/test`, jsonMode: "strict", shortLabel: engine }) };
  const config = {
    cleanAiGatewayEnv: (value: unknown) => String(value || "").trim(),
    normalizeGatewayModelId: (value: unknown) => String(value || "").trim(),
    getAiGatewayCredential: () => "test-only-credential",
    normalizeAiGatewayBaseUrl: () => "https://example.invalid/v1",
  };
  const fallback = transpileModule("../../lib/aiGenerationFallback.ts", new Map<string, unknown>([
    ["server-only", {}], ["@/lib/aiEnginePreference", engines], ["@/lib/aiGatewayConfig", config],
  ]));
  const client = transpileModule("../../lib/aiGatewayClient.ts", new Map<string, unknown>([
    ["server-only", {}],
    ["./aiGatewayReasoning.ts", { resolveAiMediaEditorialReasoning: () => undefined }],
    ["./businessDnaAnalysisTiming.ts", businessDnaTiming],
    ["./boosterAiFallbackTiming.ts", boosterFallbackTiming],
    ["./siteGenerationFallbackTiming.ts", siteGenerationFallbackTiming],
    ["@/lib/aiGatewayConfig", config],
    ["@/lib/aiEnginePreference", engines],
    ["@/lib/aiGatewayPolicy", {
      getAiFeaturePolicy: () => ({ maxOutputTokens: 2_000, maxTimeoutMs: 30_000, maxInputChars: 72_000, maxImages: 5, maxImageDataChars: 1_000_000, defaultOperationMaxDurationMs: 31_000 }),
      assertAllowedAiGatewayModel: () => undefined,
      reserveAiOperationBudget: () => undefined,
      AiOperationDeadlineExceededError: Error,
    }],
    ["@/lib/aiGatewayAccountGuard", {
      reserveAiGatewayAccountAttempt: async () => null,
      rollbackAiGatewayAccountAttempt: async () => undefined,
      commitAiGatewayAccountAttempt: async () => undefined,
      recordAiGatewayAccountFailure: async () => undefined,
    }],
    ["@/lib/aiGatewayEconomics", {
      estimateInputTokensWithImages: () => 20,
      estimateAiGatewayCostMicroUsd: () => 0,
      resolveAiGatewayGuardPricing: () => ({ source: "test" }),
    }],
    ["@/lib/aiGatewayResponse", aiGatewayResponse],
    ["@/lib/aiJsonSchemaValidation", { assertAiJsonMatchesSchema }],
    ["@/lib/aiJsonResponseNormalization", { normalizeAiJsonResponseBeforeValidation }],
    ["@/lib/aiGatewayOperationTelemetry", { recordAiGatewayOperationCall: () => undefined }],
    ["@/lib/aiGenerationFallback", {
      ...fallback,
      getOpenAiDirectFallbackCredential: () => "",
      resolveGatewayFallbackRouting: () => ({ model: "google/test", engine: "google", jsonMode: "strict" }),
    }],
    ["@/lib/aiModelCapabilities", { resolveModelTemperature: () => undefined }],
    ["@/lib/observability/fetch", { fetchWithRetry: async (_url: string, init: { body: string; deadlineAt: number; timeoutMs: number }) => {
      const { model, input, max_output_tokens } = JSON.parse(init.body);
      const response = responses[calls.length];
      calls.push({ model, deadlineAt: init.deadlineAt, timeoutMs: init.timeoutMs, input: input[1].content[0].text, maxOutputTokens: max_output_tokens });
      assert.ok(response, "Aucun appel supplémentaire n'est autorisé après les réponses prévues.");
      return Response.json({ output_text: JSON.stringify(response), usage: { input_tokens: 20, output_tokens: 40, total_tokens: 60 } });
    } }],
  ]));
  return { calls, generate: client.aiGenerateJSON as (input: AiGenerateJsonOptions) => Promise<unknown> };
}

test("les prompts libres préservent le brief complet et le format sans importer les réglages guidés", () => {
  const freePrompt = `${"Une composition imaginaire. ".repeat(100)}Texte exact : « Fin de l'offre : 39,90 € ».`;
  const input = args({ freePrompt });
  input.request.aiInstruction = "CONSIGNE_GUIDEE_INTERDITE";
  input.request.exactText = "TEXTE_GUIDE_INTERDIT";
  for (const build of [freePrompts.buildAiMediaFreeImagePrompt, freePrompts.buildAiMediaFreeSceneFramePrompt]) {
    const prompt = build(input);
    assert.ok(prompt.includes(freePrompt));
    assert.ok(prompt.includes("9:16"));
    assert.doesNotMatch(prompt, /CONSIGNE_GUIDEE_INTERDITE|TEXTE_GUIDE_INTERDIT|METIER_ADN_NON_SOLLICITE/);
    assert.match(prompt, /GLOBAL MEDIA RULES[\s\S]*INSTRUCTIONS:[\s\S]*INSTRUCTION_GUIDEE_RESIDUELLE/);
    assert.doesNotMatch(prompt, /#abcdef/);
  }
});

test("une scène humaine et une affiche sans rendu précisé reçoivent le défaut photographique sur chaque moteur image", () => {
  for (const imageEngine of ["openai", "gemini", "flux", "grok", "recraft"]) {
    for (const freePrompt of [
      "Deux formatrices accompagnent des adultes dans une salle de formation numérique.",
      'Une affiche pour notre formation numérique avec des apprenants dans une salle équipée et le titre « Se former ensemble ».',
      "Une affiche avec des formatrices dans une salle réelle, sans dessin animé ni personnages illustrés.",
    ]) {
      const input = args({ freePrompt, imageEngine });
      // An old guided choice must not silently restore an illustrated medium.
      input.request.imageStyle = "illustration";
      const prompt = freePrompts.buildAiMediaFreeImagePrompt(input);
      assert.ok(prompt.includes(freePrompt), imageEngine);
      assert.match(prompt, /sans style artistique explicitement demandé[\s\S]*?scènes du monde réel en photographie réaliste/);
      assert.match(prompt, /Une affiche, un flyer[\s\S]*?ne demandent pas à eux seuls des personnages dessinés/);
      assert.match(prompt, /intégrer une scène photographique à cette composition/);
      assert.doesNotMatch(prompt, /illustration éditoriale originale|véritable dessin animé 2D/);
    }
  }
});

test("le défaut photo reste conditionnel et conserve les demandes artistiques et références explicites", () => {
  for (const freePrompt of [
    "Une illustration dessinée à la main représentant deux personnes dans une salle de formation.",
    "Un dessin animé 2D avec des formatrices, sans aucun photoréalisme.",
    "Une affiche avec des personnages en 3D, dans le style de l’image de référence.",
  ]) {
    const input = args({ freePrompt, inspirationImages: [{ data: "A".repeat(64), mimeType: "image/png", role: "inspiration", usage: "inspiration" }] });
    const prompt = freePrompts.buildAiMediaFreeImagePrompt(input);
    assert.ok(prompt.includes(freePrompt));
    assert.match(prompt, /préférence par défaut ne remplace jamais[\s\S]*?style explicitement demandé dans le brief ; respecter alors ce choix/);
    assert.match(prompt, /Une référence illustrée, un logo[\s\S]*?ne constitue pas une demande de style animé/);
    assert.match(prompt, /Pour suivre le rendu artistique d'une référence, le brief doit le demander explicitement/);
    assert.match(prompt, /Image 1 — rôle inspiration, usage inspiration/);
    assert.doesNotMatch(prompt, /photographie obligatoire|aucune illustration autorisée/);
  }
});

test("l'ADN et le logo sont activés uniquement par une demande compatible", () => {
  assert.deepEqual(freePrompts.getAiMediaFreeBrandPolicy("Une galaxie dessinée à la main", "Atelier Test"), {
    useCompanyContext: false, useLogo: false, useBrandColors: false,
  });
  const brief = "Un flyer pour Atelier Test avec le logo de mon entreprise et notre charte.";
  const prompt = freePrompts.buildAiMediaFreeImagePrompt(args({ freePrompt: brief }));
  assert.match(prompt, /METIER_ADN_NON_SOLLICITE/);
  assert.match(prompt, /#abcdef/);
  assert.match(prompt, /logo officiel/);
  for (const exclusion of ["Une affiche pour mon entreprise sans notre logo.", "Pour notre entreprise, ne mets pas le logo."]) {
    assert.equal(freePrompts.getAiMediaFreeBrandPolicy(exclusion).useLogo, false, exclusion);
  }
});

test("l’option ADN conserve le brief Libre et ajoute une identité par défaut sans règles guidées", () => {
  const freePrompt = "Une galaxie dessinée à la main, avec une baleine bleue, sans texte ni publicité.";
  for (const build of [freePrompts.buildAiMediaFreeImagePrompt, freePrompts.buildAiMediaFreeSceneFramePrompt, freePrompts.buildAiMediaFreeVideoPrompt]) {
    const original = build(args({ freePrompt }));
    assert.equal(build(args({ freePrompt, useBusinessDna: false })), original);
    const prompt = build(args({ freePrompt, useBusinessDna: true }));
    assert.ok(prompt.includes(freePrompt));
    assert.match(prompt, /METIER_ADN_NON_SOLLICITE/);
    assert.match(prompt, /demande créative reste prioritaire/);
    assert.doesNotMatch(prompt, /configuration_ia/);
    assert.match(prompt, /GLOBAL MEDIA RULES[\s\S]*INSTRUCTIONS:[\s\S]*INSTRUCTION_GUIDEE_RESIDUELLE/);
    assert.match(prompt, /#abcdef/);
    assert.match(prompt, /logo officiel/);
  }
  assert.deepEqual(freePrompts.getAiMediaFreeBrandPolicy(freePrompt, "Atelier Test", true), {
    useCompanyContext: true, useLogo: true, useBrandColors: true,
  });
  assert.equal(freePrompts.getAiMediaFreeBrandPolicy("Un nouveau logo pour une autre marque", "Atelier Test", true).useLogo, false);
  assert.equal(freePrompts.getAiMediaFreeBrandPolicy("Une affiche sans logo, sans charte", "Atelier Test", true).useLogo, false);
  assert.equal(freePrompts.getAiMediaFreeBrandPolicy("Une affiche sans logo, sans charte", "Atelier Test", true).useBrandColors, false);
  const branded = freePrompts.buildAiMediaFreeImagePrompt(args({ freePrompt: "Une affiche avec le logo et notre charte.", useBusinessDna: true }));
  assert.match(branded, /logo officiel/);
  assert.match(branded, /#abcdef/);
});

test("décocher l’ADN préserve la prise en compte des faits explicitement demandés dans le prompt", () => {
  const freePrompt = "Une affiche pour mon entreprise avec notre charte et le logo de mon entreprise.";
  const original = freePrompts.buildAiMediaFreeImagePrompt(args({ freePrompt }));
  assert.equal(freePrompts.buildAiMediaFreeImagePrompt(args({ freePrompt, useBusinessDna: false })), original);
  assert.match(original, /METIER_ADN_NON_SOLLICITE|logo officiel/);
});

test("la vidéo libre respecte la durée, les menus de référence et l'absence ou présence de voix off", () => {
  for (const withNarration of [false, true]) {
    const input = args({
      kind: "video", durationSeconds: 20, sceneMode: "single", withNarration, withMusic: false,
      inspirationImages: [{ data: "A".repeat(64), mimeType: "image/png", role: "product", usage: "required" }],
    });
    const prompt = freePrompts.buildAiMediaFreeVideoPrompt(input);
    assert.match(prompt, /20 secondes/);
    assert.match(prompt, /9:16/);
    assert.match(prompt, /une action continue/);
    assert.match(prompt, /rôle product, usage obligatoire/);
    assert.match(prompt, /Aucune musique/);
    assert.match(prompt, withNarration ? /voix off est produite séparément/ : /Aucune voix off/);
  }
});

test("Libre conserve le scénario choisi dans le sélecteur partagé du bandeau", () => {
  assert.match(freeGeneratorSource, /useState<MediaGenerationVideoSceneMode>\(initialWorkingPanel\?\.sceneMode \?\? "single"\)/);
  assert.match(freeGeneratorSource, /onDurationSceneChange=\{\(seconds, mode\) => \{ setDuration\(seconds\); setSceneMode\(mode\); \}\}/);
  assert.match(freeGeneratorSource, /<MediaGenerationActions>[\s\S]*?\{engineControls\}/);
  assert.doesNotMatch(freeGeneratorSource, /<MediaVideoDurationSelect|className=\{styles\.sceneOptions\}/);
  assert.match(freeGeneratorSource, /getMediaVideoDurationChoices\(maxDuration\)/);
  assert.match(freeGeneratorSource, /canGenerateAiMediaVideoDuration\(selectedVideoEngine, duration, videoResolution, sceneMode\)/);
  assert.doesNotMatch(freeGeneratorSource, /setDuration\(\(current\)/);
  assert.doesNotMatch(freeGeneratorSource, /const DURATIONS = \[8, 16, 24\]/);
  assert.match(freeGeneratorSource, /sceneMode: kind === "video" \? sceneMode : undefined/);
  assert.match(freeGeneratorStyles, /\.workspace \.formatFieldset\s*\{\s*grid-column:\s*1 \/ -1/);
  assert.doesNotMatch(freeGeneratorSource, /ai_generator_free_scene_(?:single|multi)_hint/);
});

test("Libre utilise une scène continue par défaut ; Multiscène conserve des plans indépendants", () => {
  for (const durationSeconds of [16, 20] as const) {
    const single = request({ kind: "video", durationSeconds });
    assert.equal(single.sceneMode, "single");
    assert.equal(single.connectScenes, true);
    assert.match(freePrompts.buildAiMediaFreeVideoPrompt({ request: single, profile, brandColors: [], hasLogo: false }), /une action continue dans un même décor/);

    const multi = request({ kind: "video", durationSeconds, sceneMode: "multi" });
    assert.equal(multi.sceneMode, "multi");
    assert.equal(multi.connectScenes, false);
    assert.match(freePrompts.buildAiMediaFreeVideoPrompt({ request: multi, profile, brandColors: [], hasLogo: false }), /exactement deux plans distincts/);
  }
  const short = request({ kind: "video", durationSeconds: 8, sceneMode: "multi" });
  assert.equal(short.sceneMode, "multi");
  assert.equal(short.connectScenes, false);
});

test("le réalisateur Libre distingue une scène continue de plusieurs plans", async () => {
  for (const sceneMode of ["single", "multi"] as const) {
    const runtime = loadPlan({ direction: "Deux étapes dans un atelier.", scenes: ["Le geste commence.", "Le geste se poursuit."] });
    const input = request({ kind: "video", durationSeconds: 16, sceneMode });
    await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: input, profile });
    assert.equal(JSON.parse(runtime.calls[0]!.input).scene_mode, sceneMode);
    assert.match(runtime.calls[0]!.system, sceneMode === "single" ? /UNE SEULE scène continue/ : /plans demandé/);
  }
});

test("one required portrait keeps one distinct identity per frame through the real planner first frame and both available-engine shots", async () => {
  const input = request({
    kind: "video", videoEngine: "grok", videoResolution: "720p", durationSeconds: 20, sceneMode: "multi",
    identityConsent: true, teamVideoProviderConsent: "grok",
    freePrompt: "La personne de la photo découvre un jardin. Premier plan : elle observe les fleurs. Deuxième plan : elle marche sur une allée, toujours seule.",
    withNarration: true,
    inspirationImages: [{ data: "A".repeat(64), mimeType: "image/png", role: "character", usage: "required", characterIndex: 1 }],
  });
  const original = JSON.stringify(input);
  const runtime = loadPlan({ direction: "Une personne visite le jardin en deux plans.", scenes: ["Elle observe les fleurs.", "Elle marche seule dans l’allée."] });
  const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "offline-cast-test", request: input, profile });
  const cast = freePrompts.buildAiMediaFreeVideoCastContract(input);
  assert.match(cast, /Each distinct identity at most once per frame/);
  assert.match(cast, /shot count is not cast size/);
  assert.equal(runtime.calls.length, 1, "The cast contract adds no model call or retry.");
  assert.ok(runtime.calls[0].system.includes(cast));
  assert.equal(JSON.parse(runtime.calls[0].input).brief, input.freePrompt);
  assert.equal(plan.scenes.length, 2);
  const providerContract = buildAiMediaVideoProviderContract({ request: input, durationSeconds: 10, brandColors: [] });
  const provider = { request: input, plan, providerContract, contentLanguage: "fr" } as AiVideoProviderGenerationArgs;
  for (const prompt of [
    freePrompts.buildAiMediaFreeVideoPrompt({ request: input, profile }),
    freePrompts.buildAiMediaFreeSceneFramePrompt({ request: input, profile }),
    ...[0, 1].map(index => freePrompts.buildAiMediaFreeVideoScenePrompt(provider, index, 10)),
  ]) {
    assert.ok(prompt.includes(cast), "The same cast rule reaches every real generation boundary.");
    assert.ok(prompt.length < 20_000);
  }
  assert.equal(JSON.stringify(input), original, "No photo, brief, speech or scene choice is rewritten.");
});

test("the video cast rule preserves group photos and repeated reference identities without overriding explicit creative copies", () => {
  for (const referenceCount of [1, 2]) {
    const input = request({ kind: "video", videoEngine: "grok", durationSeconds: 8, identityConsent: true, teamVideoProviderConsent: "grok",
      freePrompt: "La photo de groupe montre des collègues. Garder chacun distinct, sans créer un double de la même personne.",
      inspirationImages: Array.from({ length: referenceCount }, (_, index) => ({ data: "A".repeat(64), mimeType: "image/png", role: "character", usage: "required", characterIndex: index + 1 })),
    });
    const cast = freePrompts.buildAiMediaFreeVideoCastContract(input);
    assert.match(cast, /Dedupe the same person across files; preserve distinct people in group photos/);
    assert.match(cast, /File\/shot count is not cast size/);
    assert.match(cast, /unless explicitly duplicated in the user's brief/);
    assert.doesNotMatch(cast, /exactly (?:one|1) person|two people|2 people/i);
  }
  for (const role of ["inspiration", "environment", "product"]) {
    assert.equal(freePrompts.buildAiMediaFreeVideoCastContract(request({ kind: "video", inspirationImages: [{ data: "A".repeat(64), mimeType: "image/png", role, usage: "required" }] })), "");
  }
  assert.equal(freePrompts.buildAiMediaFreeVideoCastContract(request({ identityConsent: true, inspirationImages: [{ data: "A".repeat(64), mimeType: "image/png", role: "character", usage: "required", characterIndex: 1 }] })), "", "Image creation retains its existing composition rules.");
});

test("le contrat vidéo libre garde les 500 caractères sans style guidé ni perte des références", () => {
  const input = request({ kind: "video", durationSeconds: 16, freePrompt: "x".repeat(500), withNarration: true });
  const contract = buildAiMediaVideoProviderContract({ request: input, durationSeconds: 8, brandColors: ["#abcdef"] });
  assert.equal(contract.instruction, input.freePrompt);
  assert.equal(contract.subject, "");
  assert.match(contract.parameters, /mode=free/);
  assert.match(contract.parameters, /film=16s/);
  assert.match(contract.parameters, /voiceover=separate/);
  assert.doesNotMatch(contract.parameters, /look=|faithful|photo|#abcdef/);
  assert.doesNotThrow(() => assertAiMediaVideoProviderContract(contract));
});

test("le plan image Libre ne déclenche aucun rédacteur guidé ni appel texte supplémentaire", async () => {
  const runtime = loadPlan({});
  const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: request(), profile });
  assert.equal(runtime.calls.length, 0);
  assert.equal(plan.headline, "");
  assert.equal(plan.cta, "");
  assert.equal(plan.companyName, "");
  assert.equal(plan.scenes.length, 1);
  assert.equal(plan.scenes[0]!.title, "");
});

test("le réalisateur vidéo libre reçoit le brief entier et restaure les valeurs littérales omises", async () => {
  const runtime = loadPlan({ direction: "Deux scènes dessinées, dans les nuages.", scenes: ["Une baleine apparaît.", "Elle traverse les nuages."] });
  const input = request({ kind: "video", durationSeconds: 16, freePrompt: 'Montrer une affiche "21 jours gratuits" puis un prix de 39,90 € dans un univers dessiné.' });
  const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: input, profile });
  assert.equal(runtime.calls.length, 1);
  const parsed = JSON.parse(runtime.calls[0]!.input);
  assert.equal(parsed.brief, input.freePrompt);
  assert.equal(parsed.company, null);
  assert.equal(parsed.count, 2);
  assert.equal(parsed.duration, 16);
  assert.match(plan.subline, /21 jours gratuits/);
  assert.match(plan.subline, /39,90 €/);
  assert.deepEqual(plan.scenes.map((scene) => scene.visualBrief), ["Une baleine apparaît.", "Elle traverse les nuages."]);
  assert.equal(plan.cta, "");
});

test("l’ADN choisi atteint le réalisateur et la voix off comme contexte facultatif, sans copie commerciale guidée", async () => {
  for (const useBusinessDna of [false, true]) {
    const input = request({ kind: "video", durationSeconds: 8, withNarration: true, useBusinessDna });
    const director = loadPlan({ direction: "Une baleine traverse les nuages.", scenes: ["La baleine avance lentement."] });
    const plan = await director.prepareAiMediaFreeCreativePlan({ accountId: "test", request: input, profile });
    const narration = loadPlan({ script: "Une baleine traverse les nuages.", language: "fr" });
    await narration.writeAiMediaFreeNarration({ accountId: "test", request: input, profile, plan });
    for (const call of [...director.calls, ...narration.calls]) {
      const parsed = JSON.parse(call.input);
      assert.equal(parsed.brief, input.freePrompt);
      if (useBusinessDna) {
        assert.ok(parsed.company);
        assert.match(JSON.stringify(parsed.company), /METIER_ADN_NON_SOLLICITE/);
        assert.match(call.system, /prioritaire/);
        assert.doesNotMatch(call.input, /configuration_ia|INSTRUCTION_GUIDEE_RESIDUELLE/);
      } else {
        assert.equal(parsed.company, null);
      }
    }
    assert.equal(plan.headline, "");
    assert.equal(plan.cta, "");
    assert.equal(plan.companyName, "");
  }
});

test("un découpage vidéo incomplet est refusé avant les appels média", async () => {
  for (const result of [{ direction: "Court film", scenes: [] }, { direction: "Court film", scenes: ["Un seul plan"] }, { direction: "", scenes: ["Premier plan", "Second plan"] }]) {
    const runtime = loadPlan(result);
    await assert.rejects(runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: request({ kind: "video", durationSeconds: 16 }), profile }), result.direction ? contracts.AiMediaRequestValidationError : AiJsonResponseNormalizationError);
  }
});

test("la voix off Libre respecte le texte exact et refuse de le tronquer pour tenir dans la durée", async () => {
  const runtime = loadPlan({});
  const input = request({ kind: "video", durationSeconds: 8, withNarration: true, freePrompt: 'Une baleine bleue dans le ciel. Voix off : « Découvrez un monde merveilleux. »' });
  const result = await runtime.writeAiMediaFreeNarration({ accountId: "test", request: input, profile, plan: runtime.buildAiMediaFreeBasePlan(input) });
  assert.equal(result?.script, "Découvrez un monde merveilleux.");
  assert.equal(runtime.calls.length, 0);
  const exactCopy = "mot ".repeat(30) + ".";
  const longer = request({ kind: "video", durationSeconds: 8, withNarration: true, freePrompt: `Voix off : « ${exactCopy} »` });
  const retained = await runtime.writeAiMediaFreeNarration({ accountId: "test", request: longer, profile, plan: runtime.buildAiMediaFreeBasePlan(longer) });
  assert.equal(retained?.script, exactCopy); assert.equal(runtime.calls.length, 0);
});

test("sans option voix off, Libre ne lance aucune génération de narration", async () => {
  const runtime = loadPlan({ script: "Ceci ne doit pas être utilisé.", language: "fr" });
  const input = request({ kind: "video", withNarration: false });
  assert.equal(await runtime.writeAiMediaFreeNarration({ accountId: "test", request: input, profile, plan: runtime.buildAiMediaFreeBasePlan(input) }), null);
  assert.equal(runtime.calls.length, 0);
});

test("generated narration exceeding the duration uses the existing bounded text fallback without changing the brief", async () => {
  const gateway = loadDialogueGateway([
    { script: "mot ".repeat(30).trim(), language: "fr" },
    { script: "Découvrez un monde merveilleux dans les nuages.", language: "fr" },
  ]);
  const runtime = loadPlan(null, gateway.generate);
  const input = request({ kind: "video", durationSeconds: 8, withNarration: true });
  const narration = await runtime.writeAiMediaFreeNarration({ accountId: "test", request: input, profile, plan: runtime.buildAiMediaFreeBasePlan(input) });
  assert.equal(narration?.script, "Découvrez un monde merveilleux dans les nuages.");
  assert.equal(gateway.calls.length, 2); assert.equal(runtime.calls.length, 1);
  assert.equal(gateway.calls[0].deadlineAt, gateway.calls[1].deadlineAt);
  assert.equal(JSON.parse(runtime.calls[0].input).brief, input.freePrompt);
  assert.ok(gateway.calls.every((call) => call.maxOutputTokens === 1_600));
  const firstAttempt = JSON.parse(gateway.calls[0].input);
  const retry = JSON.parse(gateway.calls[1].input);
  assert.equal(firstAttempt.rewrite, undefined);
  assert.equal(retry.brief, input.freePrompt);
  assert.equal(retry.max_words, 14);
  assert.equal(retry.rewrite.word_count, 30);
  assert.equal(retry.rewrite.draft, "mot ".repeat(30).trim());
  assert.match(retry.rewrite.instruction, /1 à 14 mots/);
  assert.ok(narration!.wordCount <= retry.max_words);
});

test("a shorter TTS budget reaches every narration attempt and its rewrite feedback", async () => {
  const gateway = loadDialogueGateway([
    { script: "Le drainage lymphatique est une technique de massage douce qui accompagne la circulation.", language: "fr" },
    { script: "Un massage doux accompagne la circulation.", language: "fr" },
  ]);
  const runtime = loadPlan(null, gateway.generate);
  const input = request({ kind: "video", durationSeconds: 8, withNarration: true, freePrompt: "Une femme explique une technique de massage." });
  const narration = await runtime.writeAiMediaFreeNarration({ accountId: "test", request: input, profile, plan: runtime.buildAiMediaFreeBasePlan(input), maximumSpeechUnits: 6 });
  assert.equal(narration?.script, "Un massage doux accompagne la circulation.");
  assert.equal(narration?.wordCount, 6);
  assert.equal(gateway.calls.length, 2);
  assert.ok(gateway.calls.every((call) => JSON.parse(call.input).max_words === 6));
  assert.match(JSON.parse(gateway.calls[1].input).rewrite.instruction, /1 à 6 mots/);
});

test("exhausted generated narration is an application failure, never an accusation that the short user prompt is too long", async () => {
  const invalid = { script: "mot ".repeat(30).trim(), language: "fr" };
  const gateway = loadDialogueGateway([invalid, invalid]); const runtime = loadPlan(null, gateway.generate);
  const input = request({ kind: "video", durationSeconds: 8, withNarration: true, freePrompt: "Une baleine dans le ciel." });
  await assert.rejects(runtime.writeAiMediaFreeNarration({ accountId: "test", request: input, profile, plan: runtime.buildAiMediaFreeBasePlan(input) }), (error: Error) => {
    assert.equal(error.message, "ai_media_generated_narration_invalid");
    assert.ok(!(error instanceof contracts.AiMediaRequestValidationError)); return true;
  });
  assert.equal(gateway.calls.length, 2);
});

test("le prompt Omni libre exploite ses plans distincts et la continuité sans gabarit guidé", () => {
  const input = request({ kind: "video", durationSeconds: 16, withNarration: true, narrationVoiceVariant: "Sulafat" });
  const nativeNarrationLines = ["La baleine découvre les nuages.", "Le soleil lui répond avec douceur."];
  const providerContract = buildAiMediaVideoProviderContract({ request: input, durationSeconds: 8, brandColors: [], nativeNarrationLines });
  const provider = {
    request: input, providerContract, nativeNarrationLines, contentLanguage: "fr",
    plan: { headline: "", companyName: "", cta: "", subline: "DIRECTION_LIBRE_UNIQUE", scenes: [
      { visualBrief: "ETAPE_UNIQUE_UN" }, { visualBrief: "ETAPE_UNIQUE_DEUX" },
    ] },
  } as unknown as AiVideoProviderGenerationArgs;
  const prompt = freePrompts.buildAiMediaFreeVideoScenePrompt(provider, 1, 8, { continuationFrame: true, firstFrameTag: true });
  assert.match(prompt, /DIRECTION_LIBRE_UNIQUE/);
  assert.match(prompt, /ETAPE_UNIQUE_DEUX/);
  assert.doesNotMatch(prompt, /ETAPE_UNIQUE_UN/);
  assert.match(prompt, /<FIRST_FRAME>@Image1/);
  assert.match(prompt, /No native voices or dialogue/);
  assert.match(prompt, /VISUAL SPEECH:/);
  assert.doesNotMatch(prompt, /NATIVE VOICEOVER|La baleine découvre les nuages|Le soleil lui répond avec douceur/);
  assert.ok(prompt.length <= 3_200);
  assert.throws(() => freePrompts.buildAiMediaFreeVideoScenePrompt({ ...provider, plan: { ...provider.plan, subline: "x".repeat(4_000) } }, 0, 8), /too_long/);
});

test("le script de voix off Libre est réparti sans perte et ne contamine pas le moteur visuel", () => {
  const lines = freePrompts.splitAiMediaFreeNarrationByScene("Bonjour à tous. Voici notre atelier. Nous façonnons des pièces avec soin.", 2);
  assert.equal(lines.length, 2);
  assert.throws(() => freePrompts.splitAiMediaFreeNarrationByScene("Bonjour à tous.", 3), contracts.AiMediaRequestValidationError);
  const longScript = Array.from({ length: 50 }, (_, index) => `mot${index}`).join(" ");
  const longLines = freePrompts.splitAiMediaFreeNarrationByScene(longScript, 2, [15, 15]);
  assert.equal(longLines.join(" "), longScript);
  assert.ok(longLines.every((line) => line.split(" ").length <= 28));
  assert.equal(freePrompts.splitAiMediaFreeNarrationByScene(longScript, 2, [4, 4]).join(" "), longScript);
  assert.equal(lines.filter(Boolean).join(" "), "Bonjour à tous. Voici notre atelier. Nous façonnons des pièces avec soin.");
  assert.equal(lines[1], "");
  const twoActs = freePrompts.splitAiMediaFreeNarrationByScene(
    "Dans notre atelier, chaque tasse naît d'un geste patient et précis. Nous choisissons l'argile avec soin avant de la façonner lentement.",
    2,
  );
  assert.equal(twoActs.length, 2);
  assert.match(twoActs[0]!, /précis\.$/);
  assert.match(twoActs[1]!, /^Nous choisissons/);
  const input = request({ kind: "video", durationSeconds: 20, withNarration: true });
  const providerContract = buildAiMediaVideoProviderContract({ request: input, durationSeconds: 8, brandColors: [], nativeNarrationLines: lines });
  const provider = { request: input, providerContract, nativeNarrationLines: lines, plan: {
    subline: "Un atelier artisanal.", scenes: [{ visualBrief: "Entrée" }, { visualBrief: "L'établi" }],
  } } as unknown as AiVideoProviderGenerationArgs;
  assert.match(providerContract.parameters, /voiceover=separate/);
  assert.doesNotMatch(providerContract.parameters, /narration_sha256=/);
  for (const nativeNarrationLines of [lines, ["Texte modifié", ""]]) {
    const prompt = freePrompts.buildAiMediaFreeVideoScenePrompt({ ...provider, nativeNarrationLines }, 0, 8);
    assert.match(prompt, /No native voices or dialogue/);
    assert.doesNotMatch(prompt, /NATIVE VOICEOVER|Bonjour à tous|Texte modifié/);
    assert.match(prompt, /Un atelier artisanal/);
  }
});

test("le réalisateur Libre prépare des personnages parlants sans rédacteur ou réplique commerciale guidés", async () => {
  const runtime = loadPlan({ direction: "Film d'animation dans les nuages.", scenes: [
    { visualBrief: "La baleine sourit et parle.", spokenLine: "Les nuages ont un goût de vanille !" },
    { visualBrief: "Le soleil lui répond en souriant.", spokenLine: "Alors partageons ce délicieux voyage ensemble !" },
  ] });
  const input = request({ kind: "video", durationSeconds: 16, teamVideoSpeechMode: "characters", freePrompt: "Une baleine et un soleil discutent du goût des nuages, dans un dessin animé." });
  const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: input, profile });
  assert.equal(JSON.parse(runtime.calls[0]!.input).native_dialogue, true);
  assert.doesNotMatch(runtime.calls[0]!.system, /Aucun dialogue natif/);
  assert.equal(plan.scenes[0]!.spokenLine, "Les nuages ont un goût de vanille !");
  assert.equal(plan.scenes[1]!.spokenLine, "Alors partageons ce délicieux voyage ensemble !");
  const providerContract = buildAiMediaVideoProviderContract({ request: input, durationSeconds: 8, brandColors: [] });
  const provider = { request: input, providerContract, plan } as AiVideoProviderGenerationArgs;
  const prompt = freePrompts.buildAiMediaFreeVideoScenePrompt(provider, 1, 8);
  assert.match(prompt, /NATIVE DIALOGUE/);
  assert.match(prompt, /Alors partageons ce délicieux voyage ensemble/);
  assert.doesNotMatch(prompt, /Les nuages ont un goût de vanille|No native voices|voiceover is added|Votre projet/);
  assert.match(providerContract.parameters, /characters=native-dialogue;voiceover=none/);
  assert.match(freePrompts.buildAiMediaFreeVideoPrompt({ request: input, profile }), /personnages parlent/);
  const speech = await runtime.writeAiMediaFreeNarration({ accountId: "test", request: { ...input, withNarration: true }, profile, plan });
  assert.equal(speech, null);
  assert.equal(runtime.calls.length, 1);
});

test("un ancien dialogue Libre conserve une citation même courte et située après 2 000 caractères", async () => {
  const runtime = loadPlan({ direction: "Un astronaute dans un dessin animé.", scenes: [
    { visualBrief: "L'astronaute dit bonjour.", spokenLine: "Une réplique inventée par erreur." },
    { visualBrief: "Il salue la planète en silence.", spokenLine: "Autre réplique non demandée." },
  ] });
  const freePrompt = `${"Des étoiles brillent au loin. ".repeat(80)} L'astronaute dit : « Bonjour ! »`;
  const input = { ...request({ kind: "video", durationSeconds: 16, teamVideoSpeechMode: "characters" }), freePrompt };
  assert.throws(() => request({ kind: "video", durationSeconds: 16, teamVideoSpeechMode: "characters", freePrompt }), contracts.AiMediaRequestValidationError);
  const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: input, profile });
  assert.deepEqual(plan.scenes.map((scene) => scene.spokenLine), ["Bonjour !", ""]);
  assert.deepEqual(freePrompts.resolveAiMediaFreeDialogueSequence({ request: input, plan }), ["Bonjour !", ""]);
  const providerContract = buildAiMediaVideoProviderContract({ request: input, durationSeconds: 8, brandColors: [] });
  const provider = { request: input, providerContract, plan } as AiVideoProviderGenerationArgs;
  assert.match(freePrompts.buildAiMediaFreeVideoScenePrompt(provider, 0, 8), /Bonjour !/);
  assert.match(freePrompts.buildAiMediaFreeVideoScenePrompt(provider, 1, 8), /no speech in this shot/);
});

test("un dialogue IA absent ou trop long est une sortie fournisseur invalide, pas une demande utilisateur invalide", async () => {
  for (const spokenLine of ["", " \n\t ", "a".repeat(4_001), 123]) {
    const scenes = [{ visualBrief: "La baleine parle.", spokenLine }];
    const runtime = loadPlan({ direction: "Court film animé.", scenes });
    await assert.rejects(runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: request({ kind: "video", durationSeconds: 8, teamVideoSpeechMode: "characters" }), profile }), (error: unknown) => {
      assert.ok(error instanceof AiJsonResponseNormalizationError);
      assert.equal(error.code, "ai_gateway_invalid_output");
      assert.ok(!(error instanceof contracts.AiMediaRequestValidationError));
      return true;
    });
  }
});

test("dialogue budgets follow actual duration and non-space languages without a fixed 90-character ceiling", async () => {
  const spokenLine = "Bienvenue dans notre atelier où nous fabriquons chaque jour vos meubles sur mesure avec passion et beaucoup de soin.";
  assert.ok(spokenLine.length > 90);
  assert.doesNotThrow(() => freePrompts.validateAiMediaFreeDialogueLine(spokenLine, 30, "fr"));
  assert.doesNotThrow(() => freePrompts.validateAiMediaFreeDialogueLine(spokenLine, 8, "fr"));
  assert.doesNotThrow(() => freePrompts.validateAiMediaFreeDialogueLine("让".repeat(42), 8, "zh"));
  assert.doesNotThrow(() => freePrompts.validateAiMediaFreeDialogueLine("让".repeat(43), 8, "zh"));
  assert.throws(() => freePrompts.validateAiMediaFreeDialogueLine("让".repeat(4_001), 8, "zh"), contracts.AiMediaRequestValidationError);
  const runtime = loadPlan({ direction: "Le personnage visite son atelier.", scenes: [{ visualBrief: "Un artisan s'adresse à la caméra.", spokenLine }] });
  const input = request({ kind: "video", videoEngine: "grok", durationSeconds: 15, sceneMode: "single", teamVideoSpeechMode: "characters", freePrompt: `L'artisan dit « ${spokenLine} ».` });
  const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: input, profile });
  assert.equal(plan.scenes[0].spokenLine, spokenLine);
  const payload = JSON.parse(runtime.calls[0].input);
  assert.equal(payload.dialogue_budgets[0].duration_seconds, 15);
  assert.equal(payload.dialogue_budgets[0].maxUnits, 28);
  assert.equal(freePrompts.getAiMediaFreeSpeechBudget(30, "fr", spokenLine).maxUnits, 58, "the standalone thirty-second speech budget remains unchanged");
  assertAiJsonMatchesSchema({ direction: "Le personnage visite son atelier.", scenes: [{ visualBrief: "Un artisan s'adresse à la caméra.", spokenLine }] }, runtime.calls[0].responseSchema.schema);
});

test("quoted and generated voiceovers share the explicitly requested language over the profile default", async () => {
  const line = "Discover our workshop and meet the people behind every creation.";
  const runtime = loadPlan({ script: line, language: "fr" });
  const quoted = request({ kind: "video", videoEngine: "veo", durationSeconds: 8, withNarration: true, freePrompt: `Une visite, voix off en anglais. Narration exacte : « ${line} »` });
  const exact = await runtime.writeAiMediaFreeNarration({ accountId: "test", request: quoted, profile, plan: runtime.buildAiMediaFreeBasePlan(quoted) });
  assert.equal(exact?.language, "en");
  assert.equal(exact?.script, line);
  assert.equal(runtime.calls.length, 0);
  const generated = { ...quoted, freePrompt: "Une visite avec une voix off en anglais." };
  assert.equal((await runtime.writeAiMediaFreeNarration({ accountId: "test", request: generated, profile, plan: runtime.buildAiMediaFreeBasePlan(generated) }))?.language, "en");
  assert.equal(freePrompts.resolveAiMediaFreeSpeechLanguage("Narration exacte", line, "fr"), "en");
  assert.equal(freePrompts.resolveAiMediaFreeSpeechLanguage("Film", "Bonjour", "fr"), "fr");
});

test("les citations trop longues ou trop nombreuses restent rejetées avant tout appel IA", async () => {
  for (const freePrompt of [Array.from({length:13},()=>"Il dit « A ».").join(" "), `Il dit « ${"a".repeat(4_001)} ».`]) {
    const runtime = loadPlan({});
    await assert.rejects(async () => runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: request({ kind: "video", durationSeconds: 8, teamVideoSpeechMode: "characters", freePrompt }), profile }), contracts.AiMediaRequestValidationError);
    assert.equal(runtime.calls.length, 0);
  }
});

test("le schéma des voix exige des paroles générées mais autorise le silence après une citation", async () => {
  const response = { direction: "Court film animé.", scenes: [{ visualBrief: "La baleine parle.", spokenLine: "  Bonjour,   petit nuage !  " }] };
  const runtime = loadPlan(response);
  const input = request({ kind: "video", durationSeconds: 8, teamVideoSpeechMode: "characters" });
  const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: input, profile });
  assert.equal(plan.scenes[0]!.spokenLine, "Bonjour, petit nuage !");
  assert.throws(() => assertAiJsonMatchesSchema({ ...response, scenes: [{ ...response.scenes[0], spokenLine: "" }] }, runtime.calls[0]!.responseSchema.schema));

  const exact = loadPlan({ direction: "Court film animé.", scenes: [
    { visualBrief: "La baleine parle.", spokenLine: "Une phrase fournisseur incorrecte. ".repeat(6) },
    { visualBrief: "Le nuage sourit.", spokenLine: "Une réplique non demandée." },
  ] });
  const exactInput = request({ kind: "video", durationSeconds: 16, teamVideoSpeechMode: "characters", freePrompt: 'La baleine dit « Bonjour ! » puis sourit.' });
  const exactPlan = await exact.prepareAiMediaFreeCreativePlan({ accountId: "test", request: exactInput, profile });
  assert.deepEqual(exactPlan.scenes.map((scene) => scene.spokenLine), ["Bonjour !", ""]);
  assert.doesNotThrow(() => assertAiJsonMatchesSchema({ direction: exactPlan.subline, scenes: exactPlan.scenes.map(({ visualBrief, spokenLine }) => ({ visualBrief, spokenLine })) }, exact.calls[0]!.responseSchema.schema));
});

test("une voix IA vide est récupérée par le secours Gateway dans la même deadline", async () => {
  const gateway = loadDialogueGateway([
    { direction: "Court film animé.", scenes: [{ visualBrief: "La baleine parle.", spokenLine: "" }] },
    { direction: "Court film animé.", scenes: [{ visualBrief: "La baleine parle.", spokenLine: "Bonjour, petit nuage !" }] },
  ]);
  const runtime = loadPlan(null, gateway.generate);
  const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: request({ kind: "video", durationSeconds: 8, teamVideoSpeechMode: "characters" }), profile });
  assert.equal(plan.scenes[0]!.spokenLine, "Bonjour, petit nuage !");
  assert.equal(runtime.calls.length, 1);
  assert.equal(gateway.calls.length, 2);
  assert.notEqual(gateway.calls[0]!.model, gateway.calls[1]!.model);
  assert.equal(gateway.calls[0]!.deadlineAt, gateway.calls[1]!.deadlineAt);
  assert.ok(gateway.calls.every((call) => call.timeoutMs <= 30_000));
  const feedback = JSON.parse(gateway.calls[1].input).rewrite_dialogue;
  assert.equal(feedback.length, 1);
  assert.equal(feedback[0].reason, "empty");
  assert.equal(feedback[0].scene, 1);
  assert.equal(feedback[0].draft, "");
  assert.match(feedback[0].instruction, /paroles manquantes dans spokenLine/);
  assert.ok(gateway.calls.every((call) => call.maxOutputTokens === 2_000), "Uses the preparation budget within the Gateway policy cap.");
});

test("a fallback receives every missing or oversized automatic line", async () => {
  const gateway = loadDialogueGateway([
    { direction: "Une visite de l'atelier.", scenes: [
      { visualBrief: "La guide salue.", spokenLine: "" },
      { visualBrief: "La guide présente une pièce.", spokenLine: "a".repeat(4_001) },
    ] },
    { direction: "Une visite de l'atelier.", scenes: [
      { visualBrief: "La guide salue.", spokenLine: "Bienvenue dans notre atelier !" },
      { visualBrief: "La guide présente une pièce.", spokenLine: "Chaque pièce est façonnée avec soin." },
    ] },
  ]);
  const runtime = loadPlan(null, gateway.generate);
  const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: request({ kind: "video", durationSeconds: 16, teamVideoSpeechMode: "characters" }), profile });
  assert.equal(plan.scenes.length, 2);
  assert.deepEqual(JSON.parse(gateway.calls[1].input).rewrite_dialogue.map((entry: { scene: number; reason: string }) => [entry.scene, entry.reason]), [[1, "empty"], [2, "budget"]]);
  assert.equal(gateway.calls.length, 2);
  assert.equal(gateway.calls[0].deadlineAt, gateway.calls[1].deadlineAt);
});

test("deux réponses IA invalides épuisent les secours sans boucle ni erreur de demande utilisateur", async () => {
  const badResponse = { direction: "Court film animé.", scenes: [{ visualBrief: "La baleine parle.", spokenLine: "" }] };
  const gateway = loadDialogueGateway([badResponse, badResponse]);
  const runtime = loadPlan(null, gateway.generate);
  await assert.rejects(runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: request({ kind: "video", durationSeconds: 8, teamVideoSpeechMode: "characters" }), profile }), AiJsonResponseNormalizationError);
  assert.equal(runtime.calls.length, 1);
  assert.equal(gateway.calls.length, 2);
});

test("a valid automatic line beyond the speaking estimate is retained with no extra model call", async () => {
  const goodLine="Bonjour, petit nuage !",longLine="Nous explorons ensemble ce merveilleux ciel pour découvrir les secrets de chaque petit nuage blanc.";
  const response={direction:"Une baleine explore les nuages.",scenes:[{visualBrief:"La baleine salue le nuage.",spokenLine:goodLine},{visualBrief:"Le nuage répond.",spokenLine:longLine}]};
  const gateway=loadDialogueGateway([response]);const runtime=loadPlan(null,gateway.generate);
  const input=request({kind:"video",durationSeconds:16,teamVideoSpeechMode:"characters"});
  const plan=await runtime.prepareAiMediaFreeCreativePlan({accountId:"test",request:input,profile});
  assert.deepEqual(plan.scenes.map(scene=>scene.spokenLine),[goodLine,longLine]);
  assert.equal(gateway.calls.length,1);assert.equal(runtime.calls.length,1);assert.equal(JSON.parse(gateway.calls[0].input).rewrite_dialogue,undefined);
});

test("only text beyond the protocol character limit requests a bounded rewrite in every language", async () => {
  for (const [spokenLine, freePrompt, units, unit] of [
    ["a".repeat(4_001), "Un personnage parle dans les nuages.", 1, "mots"],
    ["让".repeat(4_001), "Un personnage parle en chinois dans les nuages.", 4_001, "caractères prononcés"],
  ] as const) {
    const invalid = { direction: "Court film animé.", scenes: [{ visualBrief: "Le personnage parle.", spokenLine }] };
    const gateway = loadDialogueGateway([invalid, invalid]);
    const runtime = loadPlan(null, gateway.generate);
    await assert.rejects(runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: request({ kind: "video", durationSeconds: 8, teamVideoSpeechMode: "characters", freePrompt }), profile }), AiJsonResponseNormalizationError);
    assert.equal(runtime.calls.length, 1);
    assert.equal(gateway.calls.length, 2, "No outer retry is added when both allowed model attempts fail.");
    const feedback = JSON.parse(gateway.calls[1].input).rewrite_dialogue[0];
    assert.equal(feedback.units, units);
    assert.equal(feedback.unit, unit);
    assert.equal(feedback.draft, spokenLine.slice(0, 620));
  }
});

test("planner requires silent staging for both voiceover and silent video without changing the user's brief", async () => {
  for (const withNarration of [true, false]) {
    const runtime = loadPlan({ direction: "Une femme présente son agence par des gestes.", scenes: ["Elle montre les bureaux en silence."] });
    const input = request({ kind: "video", durationSeconds: 8, withNarration, teamVideoSpeechMode: "voiceover", freePrompt: "Une femme explique les services de son agence." });
    const plan = await runtime.prepareAiMediaFreeCreativePlan({ accountId: "test", request: input, profile });
    assert.equal(runtime.calls.length, 1);
    assert.match(runtime.calls[0].system, /direction et visualBrief.*mise en scène silencieuse/u);
    assert.match(runtime.calls[0].system, /gestes.*regards/u);
    assert.match(runtime.calls[0].system, /sans articulation.*lèvres/u);
    assert.equal(JSON.parse(runtime.calls[0].input).brief, input.freePrompt);
    assert.equal(JSON.parse(runtime.calls[0].input).native_dialogue, false);
    assert.equal(plan.scenes[0].spokenLine, "");
  }
});
