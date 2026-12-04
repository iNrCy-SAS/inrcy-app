import * as pendingVideo from "../../lib/aiMediaPendingVideo.ts";
import * as nativeQa from "../../lib/aiMediaNativeDialogueQa.ts";
import * as videoProviderTypes from "../../lib/aiVideoProviderTypes.ts";
import { loadNarrationPreparationRuntime } from "./narration-preparation-runtime.mjs";
import * as characterVoices from "../../lib/aiMediaCharacterVoices.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import sharp from "sharp";
import * as videoLayout from "../../lib/aiMediaVideoLayout.ts";
import * as textIntegrity from "../../lib/aiMediaTextIntegrity.ts";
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
import type { composeAiMediaBrandedImage } from "../../lib/aiMediaBrandRenderer.ts";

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

const nativeLogoEngines = ["openai", "gemini", "flux", "grok", "recraft"] as const;
function assertNativeLogo(h: ReturnType<typeof serverHarness>) {
  assert.equal(h.providerCalls[0].officialLogo, null, "The saved asset is separate from all provider inputs");
  const metadata = h.saved[0].metadata as { gateway: RecordValue; provenance: RecordValue };
  assert.equal(metadata.gateway.official_logo_included, false);
  assert.equal(metadata.gateway.local_logo_composition_applied, true);
  assert.equal(metadata.gateway.logo_application_method, "local_composition");
  assert.equal(metadata.provenance.logo_application_method, "local_composition");
  assert.equal(metadata.provenance.official_logo_source, "account_profile");
  assert.equal(metadata.provenance.official_logo_sha256, createHash("sha256").update(h.logo!).digest("hex"));
  assert.equal(metadata.provenance.official_logo_reference_sha256, undefined);
  assert.equal(metadata.provenance.exact_logo_applied, true, "The official asset has been composed successfully");
  assert.equal(metadata.provenance.local_logo_composition_applied, true);
  assert.equal(metadata.provenance.image_logo_layout, undefined);
  assert.equal(metadata.provenance.logo_version_applied, "test");
  assert.equal(h.promptCalls[0].hasLogo, false);
  assert.equal(h.promptCalls[0].logoComposedLocally, true);
  assert.match(String(h.providerCalls[0].prompt), /Ne pas dessiner, imiter, réinterpréter ni inventer de logo/);
  const logoCall = h.composerCalls.at(-1)!;
  assert.equal(logoCall.logo, h.logo); assert.equal(logoCall.requireLogo, true); assert.equal(logoCall.withText, false);
  assert.deepEqual((h.saved[0].media as RecordValue).buffer, Buffer.from("locally-branded-output"));
  assert.equal(h.counts.provider, 1); assert.equal(h.counts.fallback, 0); assert.equal(h.counts.saved, 1);
}

for (const engine of nativeLogoEngines) {
  for (const withText of [false, true]) {
    test(`${engine}: the profile logo is a separate final layer ${withText ? "after exact copy" : "after image generation"}`, async () => {
      await withCredentials(async () => {
        const h = serverHarness();
        await h.generate(request(engine, { withText, textMode: withText ? "ai" : "none" }));
        assertNativeLogo(h);
        assert.deepEqual(h.providerCalls[0].identityReferences, []);
        assert.equal(h.composerCalls.length, withText ? 2 : 1);
        if (withText) {
          assert.equal(h.composerCalls[0].logo, null);
          assert.equal(h.composerCalls[0].requireLogo, false);
          assert.equal(h.composerCalls[0].logoMode, "none");
          assert.equal(h.composerCalls[0].withText, true);
        }
        const metadata = h.saved[0].metadata as { gateway: RecordValue };
        assert.equal(metadata.gateway.engine, engine);
        assert.equal(metadata.gateway.reference_images_count, 0);
      });
    });
  }
}

test("checked ADN composes the existing profile logo on every image engine without changing the free request", async () => {
  await withCredentials(async () => {
    for (const engine of nativeLogoEngines) {
      const h = serverHarness();
      const input = request(engine, { creationMode: "free", useBusinessDna: true,
        freePrompt: "Une équipe de nettoyage au travail dans un bureau lumineux." });
      const original = structuredClone(input);
      await h.generate(input);
      assert.deepEqual(input, original);
      assert.equal(input.logoMode, "none", "The inactive guided control does not suppress an ADN logo");
      assertNativeLogo(h);
      assert.equal(h.composerCalls.length, 1);
      assert.match(String(h.providerCalls[0].prompt), /ZONE RÉSERVÉE AU LOGO FINAL/);
      const provenance = (h.saved[0].metadata as { provenance: RecordValue }).provenance;
      assert.equal(provenance.business_dna_requested, true);
      assert.equal(provenance.business_dna_used, true);
      const context = h.promptCalls[0].businessDnaContext as { coordonnees: RecordValue; liens: RecordValue };
      assert.equal(context.coordonnees.telephone, "01 23 45 67 89");
      assert.equal(context.liens.site_web, "https://atelier.example/");
    }
  });
});

test("explicit logo placement reserves space and reaches the final compositor without sending the asset to the provider", async () => {
  await withCredentials(async () => {
    for (const engine of nativeLogoEngines) {
      const h = serverHarness();
      await h.generate(request(engine, { creationMode: "free", useBusinessDna: false, format: "square",
        freePrompt: "Une affiche avec le logo du profil en bas à gauche. N’invente pas un nouveau logo." }));
      assertNativeLogo(h);
      assert.equal(h.composerCalls.length, 1);
      assert.deepEqual(h.composerCalls[0].logoPlacement, { horizontal: "left", vertical: "bottom" });
      assert.match(String(h.providerCalls[0].prompt), /ZONE RÉSERVÉE AU LOGO FINAL/);
      assert.equal(h.promptCalls[0].request && (h.promptCalls[0].request as contracts.AiMediaGenerationRequest).freePrompt?.includes("en bas à gauche"), true);
      assert.equal((h.saved[0].metadata as { provenance: RecordValue }).provenance.business_dna_used, undefined);
    }
  });
});

test("five user references retain all provider slots and quoted credits while the profile logo is composed separately", async () => {
  await withCredentials(async () => {
    for (const engine of ["openai", "gemini", "flux", "grok"] as const) {
      const maximum = catalog.getAiMediaImageModel(engine).maxReferenceImages;
        const h = serverHarness(); let billable = 0;
        const photoCount = Math.min(5, maximum);
        const input = request(engine, { creationMode: "free", useBusinessDna: true,
          freePrompt: "Une photographie présentant tous les produits fournis.",
          inspirationImages: Array.from({ length: photoCount }, ref) });
          await h.generate(input, { onBillableWorkStarted: () => { billable++; } }); assertNativeLogo(h);
          assert.equal((h.providerCalls[0].identityReferences as Buffer[]).length, photoCount);
          const metadata = h.saved[0].metadata as { gateway: RecordValue; provenance: RecordValue };
          assert.equal(metadata.gateway.reference_images_count, photoCount);
          assert.equal(metadata.provenance.inspiration_image_count, photoCount);
          const quote = pricing.quoteAiMediaCredits({ ...input, inspirationImagesCount: photoCount });
          assert.equal(quote.totalCredits, catalog.getAiMediaImageModel(engine).baseCredits + photoCount * catalog.getAiMediaImageModel(engine).referenceInputCredits);
          const model = catalog.getAiMediaImageModel(engine);
          if (model.supplierBaseCostMicroUsd !== null && model.supplierReferenceCostMicroUsd !== null)
            assert.equal(pricing.estimateAiMediaImageSupplierCostMicroUsd({ engine, referenceImagesCount: photoCount, format: input.format }), model.supplierBaseCostMicroUsd + photoCount * model.supplierReferenceCostMicroUsd);
          assert.equal(billable, 1);
          assert.equal(h.composerCalls.length, 1);
    }
  });
});

test("Recraft composes the account logo locally while continuing to reject actual user reference images before billing", async () => {
  await withCredentials(async () => {
    for (const controls of [
      { creationMode: "free", useBusinessDna: true, freePrompt: "Une affiche pour notre atelier." },
      { creationMode: "free", useBusinessDna: false, freePrompt: "Ajoute mon logo officiel à cette illustration." },
      { creationMode: "guided", logoMode: "visible" },
    ]) {
      const h = serverHarness(); let billable = 0;
      await h.generate(request("recraft", controls), { onBillableWorkStarted: () => { billable++; } });
      assertNativeLogo(h); assert.equal(billable, 1);
    }
    const h = serverHarness(); let billable = 0;
    assert.throws(() => request("recraft", { inspirationImages: [ref()] }), /ne prend pas en charge/);
    const invalid = request("recraft"); invalid.inspirationImages = [ref()];
    await assert.rejects(h.generate(invalid, { onBillableWorkStarted: () => { billable++; } }), /reference_count_unsupported/);
    assert.equal(billable, 0); assert.equal(h.counts.provider, 0); assert.equal(h.counts.creative, 0); assert.equal(h.counts.saved, 0);
  });
});

test("Recraft still creates images when no account logo is used", async () => {
  await withCredentials(async () => {
    for (const controls of [
      { creationMode: "free", useBusinessDna: false, freePrompt: "Une illustration originale." },
      { creationMode: "free", useBusinessDna: true, freePrompt: "Une création sans logo et sans charte." },
      { creationMode: "free", useBusinessDna: true, freePrompt: "Crée un nouveau logo pour mon entreprise." },
    ]) {
      const h = serverHarness(); await h.generate(request("recraft", controls));
      assert.equal(h.counts.provider, 1); assert.equal(h.counts.saved, 1);
      assert.equal(h.providerCalls[0].officialLogo, null); assert.equal(h.composerCalls.length, 0);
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

test("Modify sends only its source canvas to the selected provider and composes the official asset afterward", async () => {
  await withCredentials(async () => {
    for (const engine of ["openai", "gemini", "flux", "grok"] as const) {
      const h = serverHarness();
      await h.generate(request(engine, { operation: "modify", aiInstruction: "Remplace le faux logo par le logo du profil en haut au centre, conserve le reste.",
        inspirationImages: [{ ...ref(), role: "inspiration", usage: "inspiration" }] }));
      assertNativeLogo(h);
      assert.equal(h.providerCalls[0].operation, "modify");
      assert.deepEqual(h.providerCalls[0].identityReferences, [Buffer.from("sanitized-image")]);
      assert.equal(h.providerCalls[0].size, "848x1200");
      assert.equal((h.saved[0].media as RecordValue).width, 840);
      assert.equal((h.saved[0].media as RecordValue).height, 1200);
      assert.equal(h.composerCalls.length, 1); assert.equal(h.counts.headline, 0);
      assert.equal(h.composerCalls[0].width, 840); assert.equal(h.composerCalls[0].height, 1200);
      assert.equal(h.composerCalls[0].imageLogoReservation, undefined);
      assert.match(String(h.providerCalls[0].prompt), /Retirer l'ancien logo ou le faux logo/);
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

test("exact phone composition precedes the separate official logo without changing the delivered canvas", async () => {
  await withCredentials(async () => {
    for (const engine of nativeLogoEngines) {
      const h = serverHarness(false, { phone: "06 31 26 08 12", normalizedCanvas: { width: 840, height: 1200 } });
      await h.generate(request(engine, { format: "portrait", withText: true, textMode: "ai", aiInstruction: "Ajoute mon téléphone et mon logo en bas à droite." }));
      assertNativeLogo(h);
      assert.equal(h.contactCalls.length, 1); assert.equal(h.composerCalls.length, 1);
      assert.equal(h.contactCalls[0].phone, "06 31 26 08 12");
      assert.equal(h.contactCalls[0].officialLogo, null); assert.equal(h.contactCalls[0].requireLogo, false); assert.equal(h.contactCalls[0].logoMode, "none");
      assert.equal(h.contactCalls[0].width, 840); assert.equal(h.contactCalls[0].height, 1200);
      const metadata = h.saved[0].metadata as { provenance: RecordValue; gateway: RecordValue };
      assert.equal(metadata.provenance.exact_contact_composition_applied, true);
      assert.equal(metadata.gateway.profile_phone_applied, true);
      assert.deepEqual(h.composerCalls[0].input, Buffer.from("locally-contacted-output"));
    }
  });
});

test("an independent exact-copy composition failure cannot trigger another image provider or save a false success", async () => {
  await withCredentials(async () => {
    const h = serverHarness(false, { composerFailure: true });
    await assert.rejects(h.generate(request("gemini", { withText: true, textMode: "ai", aiInstruction: "Ajoute une accroche et mon logo." })), /ai_image_exact_copy_composition_failed/);
    assert.equal(h.providerCalls[0].officialLogo, null);
    assert.equal(h.composerCalls[0].logo, null);
    assert.equal(h.counts.provider, 1); assert.equal(h.counts.fallback, 0); assert.equal(h.counts.saved, 0);
  });
});

test("a failed final logo composition never saves an unbranded success or retries a paid provider", async () => {
  await withCredentials(async () => {
    const h = serverHarness(false, { composerFailure: true });
    await assert.rejects(h.generate(request("gemini", { creationMode: "free", useBusinessDna: true, freePrompt: "Une affiche pour notre atelier." })), /ai_image_logo_composition_failed/);
    assert.equal(h.counts.provider, 1); assert.equal(h.counts.fallback, 0); assert.equal(h.counts.saved, 0);
    assert.equal(h.composerCalls[0].requireLogo, true);
  });
});

test("the actual image server composes official logo pixels after five untouched user references without changing output dimensions", async () => {
  const renderer = compile("lib/aiMediaBrandRenderer.ts", new Map<string, unknown>([
    ["server-only", {}], ["sharp", sharp], ["@/lib/aiMediaVideoLayout", videoLayout], ["@/lib/aiMediaTextIntegrity", textIntegrity],
  ])) as unknown as typeof import("../../lib/aiMediaBrandRenderer.ts");
  const logo = await sharp({ create: { width: 100, height: 60, channels: 3, background: "#dd0000" } }).png().toBuffer();
  const providerImage = await sharp({ create: { width: 1080, height: 1080, channels: 3, background: "#eeeeee" } }).png().toBuffer();
  await withCredentials(async () => {
    const h = serverHarness(false, { logo, providerImage,
      composer: args => renderer.composeAiMediaBrandedImage(args as Parameters<typeof renderer.composeAiMediaBrandedImage>[0]) });
    await h.generate(request("gemini", { creationMode: "free", useBusinessDna: true, format: "square",
      freePrompt: "Une affiche avec le logo du profil en bas à gauche.", inspirationImages: Array.from({ length: 5 }, ref) }));
    assert.equal(h.providerCalls.length, 1); assert.equal(h.providerCalls[0].officialLogo, null);
    assert.equal((h.providerCalls[0].identityReferences as Buffer[]).length, 5);
    const output = (h.saved[0].media as { buffer: Buffer }).buffer;
    const pixels = await sharp(output).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(pixels.info.width, 1080); assert.equal(pixels.info.height, 1080);
    const at = (x: number, y: number) => [...pixels.data.subarray((y * 1080 + x) * 3, (y * 1080 + x) * 3 + 3)];
    const finalLogo = at(75, 1000), untouchedBackground = at(1000, 75);
    assert.ok(finalLogo[0] > 190 && finalLogo[1] < 30 && finalLogo[2] < 30, String(finalLogo));
    assert.ok(untouchedBackground.every(channel => channel > 230), String(untouchedBackground));
    const metadata = h.saved[0].metadata as { provenance: RecordValue };
    assert.equal(metadata.provenance.exact_logo_applied, true);
    assert.equal(metadata.provenance.inspiration_image_count, 5);
  });
});

test("every image engine composes explicitly enabled exact text locally and explicit OFF suppresses hidden prompt lettering",async()=>{
  await withCredentials(async()=>{
    for(const engine of nativeLogoEngines)for(const enabled of [false,true]){
      const h=serverHarness();const exactText="Été — 39,90 € · 01 23 45 67 89";
      const input=request(engine,{creationMode:"free",useBusinessDna:false,freePrompt:"Un décor avec ANCIEN_TITRE_DU_BRIEF.",
        imageTextPosition:"center",textMode:enabled?"exact":"none",withText:enabled,exactText});
      await h.generate(input);
      assert.equal(h.providerCalls.length,1);assert.equal(h.providerCalls[0].officialLogo,null);
      assert.match(String(h.providerCalls[0].prompt),/PRIORITÉ AUX RÉGLAGES TEXTES/);
      assert.doesNotMatch(String(h.providerCalls[0].prompt),/Été — 39,90/);
      assert.equal(h.promptCalls[0].deferVisibleElementsToComposer,true);
      assert.equal(h.composerCalls.length,enabled?1:0);
      if(enabled){assert.equal(h.composerCalls[0].exactText,exactText);assert.equal(h.composerCalls[0].imageTextPosition,"center");assert.equal(h.composerCalls[0].withText,true);}
      const metadata=h.saved[0].metadata as {gateway:RecordValue};assert.equal(metadata.gateway.deterministic_image_composition_applied,enabled);
    }
  });
});

test("the actual image server preserves five references and official logo pixels alongside positioned exact French text",async()=>{
  const renderer=compile("lib/aiMediaBrandRenderer.ts",new Map<string,unknown>([
    ["server-only",{}],["sharp",sharp],["@/lib/aiMediaVideoLayout",videoLayout],["@/lib/aiMediaTextIntegrity",textIntegrity],
  ])) as unknown as typeof import("../../lib/aiMediaBrandRenderer.ts");
  const logo=await sharp({create:{width:100,height:60,channels:3,background:"#dd0000"}}).png().toBuffer();
  const providerImage=await sharp({create:{width:1080,height:1080,channels:3,background:"#eeeeee"}}).png().toBuffer();
  await withCredentials(async()=>{
    const h=serverHarness(false,{logo,providerImage,composer:args=>renderer.composeAiMediaBrandedImage(args as Parameters<typeof renderer.composeAiMediaBrandedImage>[0])});
    await h.generate(request("gemini",{creationMode:"free",useBusinessDna:true,format:"square",freePrompt:"Une affiche avec le logo du profil en bas à gauche et ANCIEN_TITRE.",
      inspirationImages:Array.from({length:5},ref),imageTextPosition:"bottom",textMode:"exact",withText:true,exactText:"Offre d’été : 39,90 €\n01 23 45 67 89"}));
    assert.equal((h.providerCalls[0].identityReferences as Buffer[]).length,5);assert.equal(h.providerCalls[0].officialLogo,null);
    assert.equal(h.composerCalls.length,2);assert.equal(h.composerCalls[0].withText,true);assert.equal(h.composerCalls[1].withText,false);
    const pixels=await sharp((h.saved[0].media as {buffer:Buffer}).buffer).removeAlpha().raw().toBuffer({resolveWithObject:true});
    assert.equal(pixels.info.width,1080);assert.equal(pixels.info.height,1080);
    const at=(x:number,y:number)=>[...pixels.data.subarray((y*1080+x)*3,(y*1080+x)*3+3)];
    const actualLogo=at(75,1000);assert.ok(actualLogo[0]>190&&actualLogo[1]<30&&actualLogo[2]<30,String(actualLogo));
    const textPanel=at(410,1000);assert.ok(textPanel.every(value=>value<100),String(textPanel));
    assert.ok(at(1000,75).every(value=>value>230),"unrelated background stays intact");
    const metadata=h.saved[0].metadata as {gateway:RecordValue;provenance:RecordValue};
    assert.equal(metadata.gateway.deterministic_image_composition_applied,true);assert.equal(metadata.provenance.exact_logo_applied,true);
    assert.equal(metadata.gateway.image_text_position,"bottom");
  });
});

test("explicit image Texts ON or OFF never adds a profile phone outside the typed exact words while legacy contact composition is retained",async()=>{
  await withCredentials(async()=>{
    for(const enabled of [false,true]){
      const h=serverHarness(false,{phone:"01 23 45 67 89"});
      const exactText="Été — 39,90 € · 01 23 45 67 89";
      await h.generate(request("gemini",{creationMode:"free",useBusinessDna:false,freePrompt:"Une affiche : ajoute mon téléphone du profil et ANCIEN_TITRE.",
        imageTextPosition:"bottom",textMode:enabled?"exact":"none",withText:enabled,exactText}));
      assert.equal(h.contactCalls.length,0);assert.equal(h.composerCalls.length,enabled?1:0);
      if(enabled){assert.equal(h.composerCalls[0].exactText,exactText);assert.equal(h.composerCalls[0].contactPhone,undefined);}
      const metadata=h.saved[0].metadata as {gateway:RecordValue;provenance:RecordValue};
      assert.equal(metadata.gateway.profile_phone_applied,false);assert.equal(metadata.provenance.profile_phone_display_applied,false);
    }
    const legacy=serverHarness(false,{phone:"01 23 45 67 89"});await legacy.generate(request("gemini",{textMode:"ai",withText:true,aiInstruction:"Ajoute mon téléphone."}));
    assert.equal(legacy.contactCalls.length,1);assert.equal((legacy.saved[0].metadata as {gateway:RecordValue}).gateway.profile_phone_applied,true);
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

test("only the internal Agent option repairs a busy generated image with the real local logo composer and no extra provider", async () => {
  const renderer = compile("lib/aiMediaBrandRenderer.ts", new Map<string, unknown>([
    ["server-only", {}], ["sharp", sharp], ["@/lib/aiMediaVideoLayout", videoLayout], ["@/lib/aiMediaTextIntegrity", textIntegrity],
  ])) as unknown as { composeAiMediaBrandedImage: typeof composeAiMediaBrandedImage };
  const providerImage = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><defs><pattern id="busy" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="white"/><rect width="8" height="8" fill="black"/><rect x="8" y="8" width="8" height="8" fill="black"/></pattern></defs><rect width="1000" height="800" fill="url(#busy)"/></svg>')).png().toBuffer();
  const logo = await sharp({ create: { width: 600, height: 140, channels: 4, background: "#ed1f8a" } }).png().toBuffer();
  await withCredentials(async () => {
    for (const agent of [false, true]) {
      const h = serverHarness(false, { logo, providerImage, normalizedCanvas: { width: 1000, height: 800 },
        composer: value => renderer.composeAiMediaBrandedImage(value as Parameters<typeof composeAiMediaBrandedImage>[0]) });
      if (agent) {
        await h.generate(request("gemini", { source: "booster" }), { preserveOutputComposition: true, agentImageLogoFallback: true });
        const metadata = h.saved[0].metadata as { gateway: RecordValue; provenance: RecordValue };
        assert.equal(metadata.gateway.image_logo_fallback, "reserved-band");
        assert.equal(metadata.provenance.image_logo_fallback, "reserved-band");
        assert.equal(metadata.provenance.exact_logo_applied, true);
        const output = await sharp((h.saved[0].media as RecordValue).buffer as Buffer).metadata();
        assert.equal(output.width, 1000); assert.equal(output.height, 800); assert.equal(h.counts.saved, 1);
      } else {
        await assert.rejects(h.generate(request("gemini")), (error: unknown) => error instanceof Error && error.message === "ai_image_logo_composition_failed" && error.cause instanceof Error && error.cause.message === "ai_media_logo_no_safe_placement");
        assert.equal(h.composerCalls[0].logoFallback, undefined); assert.equal(h.counts.saved, 0);
      }
      assert.equal(h.counts.provider, 1); assert.equal(h.counts.fallback, 0); assert.equal(h.counts.branded, 1);
      assert.equal(h.providerCalls[0].officialLogo, null, "the separate logo is never added as another provider reference");
    }
  });
});
