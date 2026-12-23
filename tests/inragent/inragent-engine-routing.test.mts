import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_MEDIA_AVAILABLE_VIDEO_MODELS, AI_MEDIA_IMAGE_MODELS, getAiMediaVideoModel,
  type AiMediaVideoEngine,
} from "../../lib/aiMediaModelCatalog.ts";
import { canGenerateAiMediaVideoDuration } from "../../lib/aiMediaVideoTimeline.ts";
import { estimateAiMediaVideoSupplierCostMicroUsd, quoteAiMediaCredits } from "../../lib/aiMediaCreditsPricing.ts";
import { configuredInrAgentMediaEngines, getInrAgentAutomaticVideoUpgrade, readInrAgentMediaEngineSelection, selectInrAgentMediaEngine } from "../../lib/inrAgentMediaEngines.ts";
import { buildInrAgentMediaGenerationRequest } from "../../lib/inrAgentMediaRequest.ts";
import { resolveInrAgentMediaMix } from "../../lib/inrAgentMediaMix.ts";
import type { AiMediaInspirationImage } from "../../lib/aiMediaGenerationContracts.ts";
import { emptyInrAgentMediaReferences } from "../../lib/inrAgentMediaReferences.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const all = { images: AI_MEDIA_IMAGE_MODELS.map(model => model.id), videos: AI_MEDIA_AVAILABLE_VIDEO_MODELS.map(model => model.id) };
const product = { mimeType: "image/jpeg", data: Buffer.alloc(60, 1).toString("base64"), role: "product", usage: "required" } as const;
const characters: AiMediaInspirationImage[] = [1, 2].map(index => ({ ...product, role: "character", characterIndex: index as 1 | 2 }));
const request = (kind: "image" | "video", selection: NonNullable<ReturnType<typeof selectInrAgentMediaEngine>>, references: AiMediaInspirationImage[] = [], consent?: string) => {
  const mix = { ...resolveInrAgentMediaMix({ kind, theme: "services", studioMediaPreferencePercent: 0, seed: "routing", maxVideoDurationSeconds: 8 }),
    withNarration: kind === "video", narrationVoice: kind === "video" ? "female" as const : null, durationSeconds: kind === "video" ? 8 as const : null, connectScenes: false };
  return buildInrAgentMediaGenerationRequest({ kind, requestId: "routing-reference-test", idea: "Présenter le produit et son usage", theme: "services", mediaMix: mix,
    outputFormat: kind === "image" ? "portrait" : "story", videoDurationSeconds: kind === "video" ? 8 : undefined,
    inspirationImages: references, identityConsent: Boolean(consent), animationProviderConsent: consent, identityReferenceSetId: "routing-reference-set", engineSelection: selection });
};

test("configuration exposes only available engine identifiers and never credentials", () => {
  const env = { AI_GATEWAY_API_KEY: " synthetic-gateway-secret ", GEMINI_API_KEY: " synthetic-google-secret ", KLING_API_KEY: " synthetic-kling-secret ", HEYGEN_API_KEY: " synthetic-heygen-secret " };
  assert.deepEqual(configuredInrAgentMediaEngines(env), all);
  assert.deepEqual(configuredInrAgentMediaEngines({}), { images: [], videos: [] });
  assert.deepEqual(configuredInrAgentMediaEngines({ VERCEL_OIDC_TOKEN: " synthetic-oidc " }), configuredInrAgentMediaEngines({ AI_GATEWAY_API_KEY: " synthetic-gateway " }));
  assert.deepEqual(configuredInrAgentMediaEngines({ GOOGLE_GENERATIVE_AI_API_KEY: " synthetic-google " }), configuredInrAgentMediaEngines({ GEMINI_API_KEY: " synthetic-google " }));
  assert.doesNotMatch(JSON.stringify(configuredInrAgentMediaEngines(env)), /secret|synthetic|KEY|TOKEN/);
  for (const engine of ["heygen", "wan3", "minimax-h3"] as AiMediaVideoEngine[]) assert.equal(all.videos.includes(engine), false);
});

test("every eligible image engine can be selected and its real request preserves the requested format", () => {
  for (const model of AI_MEDIA_IMAGE_MODELS) {
    const selection = selectInrAgentMediaEngine({ kind: "image", seed: "single-engine", format: "portrait", references: [], available: { images: [model.id], videos: [] } });
    assert.ok(selection, model.id);
    assert.equal(selection.imageEngine, model.id);
    const normalized = request("image", selection);
    assert.equal(normalized.imageEngine, model.id);
    assert.equal(normalized.format, "portrait");
    assert.equal(normalized.withText, false);
  }
});

test("stable random selection varies across slots while keeping every replay unchanged", () => {
  const imageEngines = new Set<string>(), videoEngines = new Set<string>();
  for (let index = 0; index < 200; index++) {
    const seed = `account:slot-${index}:part-0`;
    for (const kind of ["image", "video"] as const) {
      const args = { kind, seed, format: kind === "image" ? "portrait" as const : "story" as const, references: [], durationSeconds: 8, withNarration: true, available: all };
      const first = selectInrAgentMediaEngine(args);
      assert.ok(first);
      assert.deepEqual(selectInrAgentMediaEngine(args), first);
      (kind === "image" ? imageEngines : videoEngines).add(first.imageEngine || first.videoEngine!);
    }
  }
  assert.equal(imageEngines.size, AI_MEDIA_IMAGE_MODELS.length);
  assert.ok(videoEngines.size >= 4, "Compatible video selection must vary by slot");
});

test("200 automatic slots prefer native 1080p only within each original credit and supplier quote", () => {
  const cost = (value: ReturnType<typeof request>) => {
    const input = { ...value, inspirationImagesCount: value.inspirationImages.length };
    return { credits: quoteAiMediaCredits(input).totalCredits, supplier: estimateAiMediaVideoSupplierCostMicroUsd(input) };
  };
  let upgrades = 0, retainedLite = 0;
  for (let index = 0; index < 200; index++) {
    const seed = "account:slot-" + index + ":part-0";
    const selection = selectInrAgentMediaEngine({ kind: "video", seed, format: "story", durationSeconds: 8,
      withNarration: true, references: [], available: all });
    assert.ok(selection?.videoEngine);
    const original = request("video", selection);
    const options = { selection, request: original, available: all.videos,
      buildRequest: (choice: typeof selection) => request("video", choice),
      quoteCredits: (value: typeof original) => cost(value).credits };
    const upgrade = getInrAgentAutomaticVideoUpgrade(options);
    assert.deepEqual(getInrAgentAutomaticVideoUpgrade(options), upgrade);
    const next = upgrade?.request || original;
    const before = cost(original), after = cost(next);
    assert.equal(original.videoResolution, "720p");
    assert.ok(after.credits <= before.credits && after.supplier <= before.supplier, seed);
    if (selection.videoEngine === "veo-lite" || selection.videoEngine === "grok-lite") {
      assert.equal(upgrade, null, "A low-priced clip must not fund a more expensive route");
      retainedLite++;
    } else {
      assert.deepEqual(next, { ...original, videoEngine: "veo", videoResolution: "1080p" });
      assert.deepEqual(after, { credits: 82, supplier: 800_000 }, "The guided voiceover is billed separately from native audio");
      upgrades++;
    }
  }
  assert.deepEqual({ upgrades, retainedLite }, { upgrades: 138, retainedLite: 62 });
});

test("1080p rejects uncertain costs, inadmissible scenes, changed provider consent and reference transfers", () => {
  const selection = selectInrAgentMediaEngine({ kind: "video", seed: "quality", durationSeconds: 8, format: "story",
    references: [], available: { images: [], videos: ["grok"] } });
  assert.ok(selection);
  const original = request("video", selection);
  const options = { selection, request: original, available: all.videos,
    buildRequest: (choice: typeof selection) => request("video", choice),
    quoteCredits: (value: typeof original) => quoteAiMediaCredits({ ...value, inspirationImagesCount: value.inspirationImages.length }).totalCredits };
  const changes: Partial<typeof original>[] = [
    { durationSeconds: 6 }, { durationSeconds: 16 }, { sceneMode: "multi" }, { connectScenes: true },
    { format: "square" }, { format: "portrait" }, { teamVideoSpeechMode: "characters" }, { narrationVoiceMode: "provided" },
    { teamVideoProviderConsent: "grok" }, { teamVideoVeoConsent: true }, { inspirationImages: [product] },
  ];
  for (const change of changes) {
    assert.equal(getInrAgentAutomaticVideoUpgrade({ ...options, request: { ...original, ...change } }), null);
  }
  assert.equal(getInrAgentAutomaticVideoUpgrade({ ...options, available: ["grok"] }), null);
  assert.equal(getInrAgentAutomaticVideoUpgrade({ ...options, quoteCredits: () => { throw new Error("unavailable"); } }), null);
  assert.equal(getInrAgentAutomaticVideoUpgrade({ ...options, quoteCredits: value => value.videoEngine === "veo" ? 11 : 10 }), null);
  const cheap = { ...selection, videoEngine: "veo-lite" as const };
  assert.equal(getInrAgentAutomaticVideoUpgrade({ ...options, selection: cheap, request: request("video", cheap),
    quoteCredits: () => 82 }), null, "A matching customer quote must not override a higher supplier cost");
});

test("reference count, identity and logo compatibility exclude engines without silently dropping a reference", () => {
  for (const count of [1, 3, 5]) {
    const references = Array.from({ length: count }, () => ({ ...product }));
    for (const model of AI_MEDIA_IMAGE_MODELS) {
      const choice = selectInrAgentMediaEngine({ kind: "image", seed: "reference-count", format: "portrait", references, available: { images: [model.id], videos: [] } });
      assert.equal(Boolean(choice), model.supportsReferences && count <= model.maxReferenceImages, `${model.id}/${count}`);
      if (choice) assert.equal(request("image", choice, references).inspirationImages.length, count);
    }
  }
  for (const engine of all.images) {
    const choice = selectInrAgentMediaEngine({ kind: "image", seed: "identity", format: "portrait", references: characters, available: { images: [engine], videos: [] } });
    assert.equal(Boolean(choice), engine === "openai" || engine === "gemini");
    if (choice) assert.equal(request("image", choice, characters, "image-authorized").inspirationImages.length, 2);
  }
  assert.equal(selectInrAgentMediaEngine({ kind: "image", seed: "logo", format: "portrait", references: [], logoRequested: true, available: { images: ["recraft"], videos: [] } }), null);
  for (const model of AI_MEDIA_IMAGE_MODELS) {
    for (const count of [2, 3, 5, 6]) {
      const choice = selectInrAgentMediaEngine({ kind: "image", seed: "reference-plus-logo", format: "portrait",
        references: Array(count).fill(product), logoRequested: true, available: { images: [model.id], videos: [] } });
      assert.equal(Boolean(choice), model.supportsReferences && count <= 5 && count <= model.maxReferenceImages &&
        count + 1 <= model.maxProviderReferenceImages, model.id + " / " + count + " references plus logo");
    }
  }
});

test("portrait and story preserve all five required references, identity consent, logo and the Studio credit limit", () => {
  const references = [product, product, product, product, characters[0]];
  for (const format of ["portrait", "story"] as const) {
    for (const engine of all.images) {
      const args = { kind: "image" as const, seed: "required-logo", format, references, logoRequested: true,
        requireNativeFormat: true, available: { images: [engine], videos: [] } };
      if (engine !== "openai" && engine !== "gemini") {
        assert.equal(selectInrAgentMediaEngine(args), null, engine);
        continue;
      }
      const cost = quoteAiMediaCredits({ kind: "image", inputMode: "essential", operation: "generate", imageEngine: engine,
        format, inspirationImagesCount: 5, officialLogoIncluded: true }).totalCredits;
      assert.equal(selectInrAgentMediaEngine({ ...args, maxCredits: cost - 1 }), null);
      const selection = selectInrAgentMediaEngine({ ...args, maxCredits: cost });
      assert.equal(selection?.imageEngine, engine);
      const normalized = buildInrAgentMediaGenerationRequest({
        kind: "image", requestId: "required-logo-test", idea: "Présenter notre équipe et ses produits", theme: "services",
        mediaMix: { ...resolveInrAgentMediaMix({ kind: "image", theme: "services", studioMediaPreferencePercent: 80,
          seed: "required-logo", maxVideoDurationSeconds: 8 }), logoMode: "discreet" },
        outputFormat: format, inspirationImages: references, identityConsent: true,
        identityReferenceSetId: "required-logo-references", engineSelection: selection,
      });
      assert.equal(normalized.format, format);
      assert.equal(normalized.imageEngine, engine);
      assert.equal(normalized.logoMode, "discreet");
      assert.equal(normalized.identityConsent, true);
      assert.deepEqual(normalized.inspirationImages, references);
    }
  }
});

test("every eligible video selection produces a compatible native duration and resolution", () => {
  for (const model of AI_MEDIA_AVAILABLE_VIDEO_MODELS) {
    for (const count of [0, 1, 3, 5]) {
      const references = Array.from({ length: count }, () => ({ ...product }));
      const selection = selectInrAgentMediaEngine({ kind: "video", seed: "video-capabilities", format: "story", durationSeconds: 8, withNarration: true, references,
        available: { images: [], videos: [model.id] } });
      if(model.id === "heygen-avatar") {
        assert.equal(selection,null,"the historical HeyGen identifier is never a new AUTO candidate");
        continue;
      }
      if (!selection) {
        const transmittedReferences = count && model.id !== "wan27" && model.transport !== "kling-direct" && model.transport !== "heygen-direct" ? 1 : count;
        assert.ok(!count && !model.supportsTextToVideo || transmittedReferences > model.maxReferenceImages || !model.supportsImageToVideo, `${model.id}/${count}`);
        continue;
      }
      assert.equal(selection.videoEngine, model.id);
      assert.ok(model.resolutions.includes(selection.videoResolution!));
      assert.ok(canGenerateAiMediaVideoDuration(model.id, 8, selection.videoResolution!, "single"));
      const normalized = request("video", selection, references);
      assert.equal(normalized.videoEngine, model.id);
      assert.equal(normalized.videoResolution, selection.videoResolution);
      assert.equal(normalized.durationSeconds, 8);
      assert.equal(normalized.inspirationImages.length, count);
    }
  }
});

test("new automatic reference video excludes standard HeyGen while historical snapshots and exact consent remain readable", () => {
  for (const references of [[product], Array(3).fill(product), Array(5).fill(product)]) {
    const args={kind:"video" as const,seed:"reference-video",format:"story" as const,durationSeconds:8,references};
    const selected=selectInrAgentMediaEngine({...args,available:all});
    assert.ok(selected);assert.notEqual(selected.videoEngine,"heygen-avatar");
    assert.deepEqual(selected,selectInrAgentMediaEngine({...args,available:{...all,videos:all.videos.filter(engine=>engine!=="heygen-avatar")}}),"other engine ordering is unchanged");
    assert.equal(selectInrAgentMediaEngine({...args,available:{images:[],videos:["heygen-avatar"]}}),null);
  }
  assert.equal(selectInrAgentMediaEngine({ kind: "video", seed: "people", format: "story", durationSeconds: 8, references: characters, available: all }), null);
  assert.equal(selectInrAgentMediaEngine({ kind: "video", seed: "people", format: "story", durationSeconds: 8, references: characters, animationProviderConsent: "heygen-avatar", available: all }),null);
  const frozen={version:2,imageEngine:null,videoEngine:"heygen-avatar",videoResolution:"720p",reason:"reference_video"} as const;
  const chosen = readInrAgentMediaEngineSelection(frozen,"video");
  assert.ok(chosen);
  assert.deepEqual(chosen,frozen,"removing new candidates cannot rewrite a recorded engine");
  const normalized = request("video", chosen, characters, "heygen-avatar");
  assert.equal(normalized.teamVideoProviderConsent, "heygen-avatar");
  assert.equal(normalized.teamVideoVeoConsent, false);
  assert.equal(normalized.teamVideoSpeechMode, "voiceover");
  assert.throws(() => request("video", chosen, characters), /autorisé|Confirmez/);
  assert.throws(() => request("video", chosen, characters, "veo-lite"), /Confirmez/);
  const otherConsent = selectInrAgentMediaEngine({ kind: "video", seed: "people", format: "story", durationSeconds: 8, references: characters, animationProviderConsent: "kling", available: all });
  assert.equal(otherConsent?.videoEngine, "kling");
});

test("one authorized reference person keeps the existing consent contract on another automatic engine without inventing group consent", () => {
  const person = [characters[0]];
  const selection = selectInrAgentMediaEngine({ kind: "video", seed: "one-person", format: "story", durationSeconds: 8,
    references: person, animationProviderConsent: null, available: all });
  assert.ok(selection);
  assert.notEqual(selection.videoEngine, "heygen-avatar");
  const mediaMix = resolveInrAgentMediaMix({ kind: "video", theme: "services", studioMediaPreferencePercent: 0, seed: "person", maxVideoDurationSeconds: 8 });
  const normalized = buildInrAgentMediaGenerationRequest({ requestId: "one-person-reference", idea: "Présenter le professionnel", theme: "services", kind: "video", mediaMix,
    videoDurationSeconds: 8, outputFormat: "story", inspirationImages: person, identityConsent: true, identityReferenceSetId: "one-person-authorized",
    animationProviderConsent: null, engineSelection: selection });
  assert.equal(normalized.identityMode, "professional");
  assert.equal(normalized.identityConsent, true);
  assert.equal(normalized.teamVideoProviderConsent, null);
  assert.equal(normalized.teamVideoVeoConsent, false);
  assert.equal(normalized.inspirationImages.length, 1);
  assert.throws(() => buildInrAgentMediaGenerationRequest({ requestId: "one-person-denied", idea: "Présenter le professionnel", theme: "services", kind: "video", mediaMix,
    inspirationImages: person, identityConsent: false, engineSelection: selection }), /autorisé/);
});

test("legacy Google group consent remains usable through the existing composed-first-frame route", () => {
  for (const count of [2, 3]) {
    const people = Array.from({ length: count }, (_, index) => ({ ...characters[0], characterIndex: (index + 1) as 1 | 2 | 3 }));
    const selected = selectInrAgentMediaEngine({ kind: "video", seed: "legacy-group", format: "story", durationSeconds: 8,
      references: people, animationProviderConsent: "veo-lite", available: all });
    assert.equal(selected?.videoEngine, "veo-lite");
    assert.ok(selected);
    const normalized = request("video", selected, people, "veo-lite");
    assert.equal(normalized.identityMode, "reference_team");
    assert.equal(normalized.teamVideoProviderConsent, "veo-lite");
    assert.equal(normalized.teamVideoVeoConsent, false);
    assert.equal(normalized.inspirationImages.length, count);
    const quote = quoteAiMediaCredits({ ...normalized, inspirationImagesCount: count });
    assert.ok(quote.breakdown.some(item => item.key === "preparation"), "The source references are composed before reaching the one-frame provider");
    assert.equal(selectInrAgentMediaEngine({ kind: "video", seed: "legacy-group", format: "story", durationSeconds: 8,
      references: people, animationProviderConsent: null, available: all }), null);
  }
});

test("manual selection stays inside the available credit ceiling using real quotes", () => {
  for (const kind of ["image", "video"] as const) {
    for (const maxCredits of [1, 2, 5, 10, 25, 40, 64, 100]) {
      for (const references of [[], [product]]) {
        const choice = selectInrAgentMediaEngine({ kind, seed: `${kind}:budget:${maxCredits}`, format: kind === "image" ? "portrait" : "story", durationSeconds: 8, withNarration: kind === "video", references, maxCredits, available: all });
        if (!choice) continue;
        const normalized = request(kind, choice, references);
        assert.ok(quoteAiMediaCredits({ ...normalized, inspirationImagesCount: references.length }).totalCredits <= maxCredits, `${kind}/${maxCredits}`);
      }
    }
  }
  assert.equal(selectInrAgentMediaEngine({ kind: "video", seed: "zero-wallet", format: "story", durationSeconds: 8, references: [], maxCredits: 0, available: all }), null);
});

test("saved engine selections require version 2 and discard foreign fields", () => {
  const selected = { version: 2, imageEngine: "flux", videoEngine: null, videoResolution: null, reason: "compatible_catalogue" } as const;
  assert.deepEqual(readInrAgentMediaEngineSelection({ ...selected, apiKey: "private-secret" }, "image"), selected);
  for (const value of [null, { ...selected, version: 1 }, { ...selected, imageEngine: "unknown" }, { ...selected, reason: "unknown" }]) assert.equal(readInrAgentMediaEngineSelection(value, "image"), null);
  assert.equal(readInrAgentMediaEngineSelection(selected, "video"), null);
  for (const engine of ["wan3", "minimax-h3"] as AiMediaVideoEngine[]) {
    assert.equal(readInrAgentMediaEngineSelection({ version: 2, videoEngine: engine, videoResolution: getAiMediaVideoModel(engine).defaultResolution, reason: "compatible_catalogue" }, "video"), null);
  }
});

function engineRuntime(options: { previous?: unknown; remaining?: number; previousReadFails?: boolean } = {}) {
  const reservations: Array<Record<string, unknown>> = [];
  let previousReads = 0;
  const load = runtimeModules({
    "@/lib/dashboardEditionServer": { getDashboardEditionForAccountId: async () => "premium" },
    "@/lib/aiMediaVideoEntitlementServer": { getAiMediaVideoEntitlement: async () => ({ maxDurationSeconds: 8 }) },
    "@/lib/aiMediaQuotaPresentation": { AI_MEDIA_ADMIN_LIMIT_OVERRIDE: 10_000 },
    "@/lib/aiMediaGenerationQuota": {
      getAiMediaQuotaSnapshot: async () => ({ creditsReady: true, credits: { remaining: options.remaining ?? 100 } }),
      reserveAiMediaGeneration: async (args: Record<string, unknown>) => { reservations.push(args); return { outcome: "quota_reached" }; },
    },
    "@/lib/aiMediaCreditQuoteServer": { quoteAiMediaRequest: (_account: string, value: Parameters<typeof buildInrAgentMediaGenerationRequest>[0]) => {
      const normalized = value as unknown as ReturnType<typeof buildInrAgentMediaGenerationRequest>;
      return { ...quoteAiMediaCredits({ ...normalized, inspirationImagesCount: normalized.inspirationImages.length }), quoteId: "test-quote" };
    } },
    "@/lib/aiMediaGenerationServer": { generateAndSaveAiMedia: async () => { throw new Error("No provider call in engine replay tests"); } },
    "@/lib/aiGeneratedMediaRegistry": {},
    "./inrAgentMediaReferencesServer.ts": { loadInrAgentMediaReferences: async () => ({ references: emptyInrAgentMediaReferences(), images: [] }) },
    "./inrAgentPreviousMediaJob.ts": { getInrAgentPreviousMediaJob: async () => {
      previousReads++;
      if (options.previousReadFails) throw new Error("read unavailable");
      return options.previous ?? null;
    } },
    "./inrAgentMediaCheckpoint.ts": {},
    "./inrAgentMediaEngines.ts": { selectInrAgentMediaEngine, readInrAgentMediaEngineSelection,
      configuredInrAgentMediaEngines: () => ({ images: ["grok"], videos: ["grok-lite"] }) },
  });
  const { generateInrAgentMedia } = load<typeof import("../../lib/inrAgentMediaGeneration.ts")>("lib/inrAgentMediaGeneration.ts");
  const run = (version?: 2) => generateInrAgentMedia({ supabase: {} as Parameters<typeof generateInrAgentMedia>[0]["supabase"], accountId: "account-fixture", actorAuthUserId: "actor-fixture",
    kind: "image", idea: "Un produit concret", theme: "services", adminUnlimited: false, generationRequestId: "slot-fixture:part:0", variantSeed: "slot-fixture", enginePolicyVersion: version });
  return { run, reservations, previousReads: () => previousReads };
}

test("only an explicit version 2 preparation selects a new engine; legacy requests retain their original quote", async () => {
  const legacy = engineRuntime();
  assert.equal((await legacy.run()).outcome, "quota_reached");
  assert.equal(legacy.previousReads(), 0);
  assert.equal(legacy.reservations[0].quotaAmount, 7, "Legacy OpenAI image quote stays unchanged");
  assert.equal((legacy.reservations[0].metadata as Record<string, unknown>).agent_engine_selection, undefined);
  const current = engineRuntime();
  assert.equal((await current.run(2)).outcome, "quota_reached");
  assert.equal(current.previousReads(), 1);
  assert.equal(current.reservations[0].quotaAmount, 2);
  assert.equal(((current.reservations[0].metadata as Record<string, unknown>).agent_engine_selection as Record<string, unknown>).imageEngine, "grok");
});

test("a version 2 replay retains its ledger engine even when another engine would now win", async () => {
  const frozen = { version: 2, imageEngine: "openai", videoEngine: null, videoResolution: null, reason: "compatible_catalogue" };
  const current = engineRuntime({ previous: { id: "existing-job", engineSelection: frozen } });
  assert.equal((await current.run(2)).outcome, "quota_reached");
  assert.equal(current.reservations[0].quotaAmount, 7);
  assert.deepEqual((current.reservations[0].metadata as Record<string, unknown>).agent_engine_selection, frozen);
  for (const options of [{ previous: { id: "old-job", engineSelection: null } }, { previousReadFails: true }]) {
    const unsafe = engineRuntime(options);
    assert.equal((await unsafe.run(2)).outcome, "finalization_failed");
    assert.equal(unsafe.reservations.length, 0, "An uncertain ledger read cannot fund a replacement request");
  }
  const noBudget = engineRuntime({ remaining: 1 });
  assert.equal((await noBudget.run(2)).outcome, "generation_failed");
  assert.equal(noBudget.reservations.length, 0);
});
