import * as pendingVideo from "../../lib/aiMediaPendingVideo.ts";
import * as nativeQa from "../../lib/aiMediaNativeDialogueQa.ts";
import * as videoProviderTypes from "../../lib/aiVideoProviderTypes.ts";
import { loadNarrationPreparationRuntime } from "./narration-preparation-runtime.mjs";
import * as characterVoices from "../../lib/aiMediaCharacterVoices.ts";
import * as characterAiVoices from "../../lib/aiMediaCharacterAiVoice.ts";
import assert from "node:assert/strict";
import * as imageLogoPolicy from "../../lib/aiMediaImageLogoPolicy.ts";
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
import * as agentVisualBrief from "../../lib/inrAgentVisualBrief.ts";
import * as imageFallback from "../../lib/aiMediaImageFallback.ts";
import * as videoFallback from "../../lib/aiMediaVideoFallback.ts";
import * as technicalFallback from "../../lib/aiMediaTechnicalFallback.ts";
import * as publicErrors from "../../lib/aiMediaGenerationPublicErrors.ts";
import * as spokenScript from "../../lib/aiMediaSpokenScript.ts";
import * as pronunciation from "../../lib/aiMediaPronunciation.ts";
import * as globalConstraints from "../../lib/aiMediaGlobalConstraints.ts";
import * as localLogoComposition from "../../lib/aiMediaLocalLogoCompositionPrompt.ts";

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

function serverHarness(providerFailure: boolean | Error = false, options: { providerFailures?: Array<Error | null>; logo?: Buffer | null; logoLayout?: RecordValue; composerFailure?: boolean | Error; composer?: (args: RecordValue) => Promise<Buffer>; providerImage?: Buffer; phone?: string; normalizedCanvas?: { width: number; height: number } } = {}) {
  const counts = { creative: 0, headline: 0, provider: 0, fallback: 0, branded: 0, saved: 0 };
  const providerCalls: RecordValue[] = [];
  const composerCalls: RecordValue[] = [];
  const contactCalls: RecordValue[] = [];
  const saved: RecordValue[] = [];
  const promptCalls: RecordValue[] = [];
  const plan = { companyName: "Atelier Test", headline: "Une création soignée", subline: "Objet original", cta: "",
    scenes: [{ eyebrow: "Atelier Test", title: "Une création soignée", body: "Objet original", visualBrief: "Objet sur une table", layout: "editorial" }] };
  const profile = { business: { companyName: "Atelier Test", phone: options.phone || "" }, preferences: {} };
  const logo = options.logo === undefined ? Buffer.from("synthetic-official-logo") : options.logo;
  const unused = ["./aiMediaDirectVideoPipeline.ts", "./aiMediaDirectAvatarDialogue.ts", "@/lib/aiMediaBusinessDna", "@/lib/aiMediaImageContactComposer", "@/lib/aiMediaGeneratedVideo", "@/lib/aiMediaVideoLayout",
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
    ["./aiMediaImageLogoPolicy.ts", imageLogoPolicy],
    ["./aiMediaCharacterAiVoice.ts", characterAiVoices],
    ["./aiMediaLocalLogoCompositionPrompt.ts", localLogoComposition],
    ["./aiMediaPendingVideo.ts", pendingVideo],
    ["@/lib/aiMediaNativeDialogueQa", nativeQa],
    ["@/lib/aiVideoProviderTypes", videoProviderTypes],
    ["./aiMediaGlobalConstraints.ts", globalConstraints],
    ["./aiMediaSpokenScript.ts", spokenScript],
    ["./aiMediaPronunciation.ts", pronunciation],
    ["./inrAgentVideoFallback.ts", agentVideoFallback],
    ["./inrAgentVisualBrief.ts", agentVisualBrief],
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
  const runtime = compile("lib/aiMediaGenerationServer.ts", modules, true) as unknown as { generateAndSaveAiMedia: (args: RecordValue) => Promise<unknown> };
  return { counts, providerCalls, composerCalls, contactCalls, promptCalls, saved, logo, generate: (request: contracts.AiMediaGenerationRequest, execution: RecordValue = {}) => runtime.generateAndSaveAiMedia({ accountId: "test-account", authUserId: "test-actor", jobId: "test-job", supabase: {}, request, ...execution }) };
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
