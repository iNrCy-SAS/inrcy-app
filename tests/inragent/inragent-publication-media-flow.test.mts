import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import sharp from "sharp";
import { normalizeAiMediaGeneratorPreferences } from "../../lib/aiMediaGenerationPreferences.ts";
import { INR_AGENT_BANK_UNAVAILABLE_MESSAGE, INR_AGENT_EDITORIAL_SLOT_CHANGED, INR_AGENT_WRITER_TIMEOUT, INR_AGENT_WRITER_TIMEOUT_MESSAGE, isInrAgentPublicationWriterTimeout, inrAgentEditorialErrorCode, inrAgentEditorialMediaRefusal, inrAgentEditorialPreparationError, inrAgentEditorialPublicErrorMessage, inrAgentEditorialRetryDecision, inrAgentEditorialRetryReason } from "../../lib/inrAgentEditorialRetryPolicy.ts";
import { classifyAiMediaGenerationError, getAiMediaGenerationPublicError, isAiMediaContentPolicyRejection } from "../../lib/aiMediaGenerationPublicErrors.ts";
import { buildInrAgentMediaFormatPlan, bindInrAgentMediaFormatVariants } from "../../lib/inrAgentMediaFormats.ts";
import { MEDIA_FIRST_PUBLICATION_IDEA } from "../../lib/aiMediaSubject.ts";
import { blocksInrAgentReferenceFallback } from "../../lib/inrAgentMediaReferences.ts";
import {
  INR_AGENT_MEDIA_UNREADABLE, INR_AGENT_MEDIA_UNDERSTANDING_UNAVAILABLE,
  InrAgentMediaUnderstandingError, isPermanentlyUnreadableInrAgentMedia,
} from "../../lib/inrAgentMediaUnderstandingError.ts";
import { isInrAgentLibraryChoice, isInrAgentExistingMediaChoice } from "../../lib/inrAgentPublicationMediaMix.ts";
import { inrAgentManualCreditAvailability, inrAgentManualPublishCreditBudget } from "../../lib/inrAgentManualCreditPolicy.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const { requiresManualValidation, getExecutionPolicy, getInitialStatus } = runtimeModules()<Pick<typeof import("../../lib/inrAgentPublicationPreparationPolicy.ts"), "requiresManualValidation" | "getExecutionPolicy" | "getInitialStatus">>("lib/inrAgentPublicationPreparationPolicy.ts");
const { fitConfiguredGeneratedThreadsPost } = runtimeModules()<typeof import("../../lib/threadsGeneratedCaption.ts")>("lib/threadsGeneratedCaption.ts");

type RecordValue = Record<string, unknown>;
type Media = { id: string; mediaType: "image" | "video"; kind: "image" | "video"; source: string; librarySource: string; storagePath: string };

const filename = "app/api/agent/actions/prepare-publish/route.ts";
const route = ts.createSourceFile(filename, readFileSync(new URL(`../../${filename}`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const post = route.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "POST");
assert.ok(post && ts.isFunctionDeclaration(post) && post.body);
const quotaStart = post.body.statements.findIndex((node) => ts.isVariableStatement(node) && node.declarationList.declarations.some((declaration) => declaration.name.getText(route) === "quotaReservation"));
assert.notEqual(quotaStart, -1);
// Execute the production orchestration from credit reservation to its final
// return/finally. Authentication/context helpers have already resolved above
// this boundary; only network/provider/DB dependencies are replaced below.
const body = post.body.statements.slice(quotaStart).map((node) => node.getText(route)).join("\n");
const manualCreditPreflight = post.body.statements.find(node => ts.isIfStatement(node) && node.expression.getText(route) === "!isCron && !existingOnly");
assert.ok(manualCreditPreflight);
const services = [
  ["lib/inrAgentPublicationMediaSelection.ts", "inrAgentLibraryMediaSelection"],
  ["lib/inrAgentPublicationMediaSelection.ts", "selectInrAgentPublicationMedia"],
  ["lib/inrAgentPublicationMediaSelection.ts", "selectInrAgentReplacementImage"],
  ["lib/inrAgentPublicationMediaAnalysis.ts", "prepareInrAgentSelectedMediaAnalysis"],
  ["lib/inrAgentPublicationMediaAnalysis.ts", "prepareInrAgentExistingPublicationImages"],
].map(([file, name]) => {
  const source = ts.createSourceFile(file, readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(declaration);
  return declaration.getText(source).replace(/^export\s+/, "");
}).join("\n");
const compiled = ts.transpileModule(`${services}\nasync function run(){${manualCreditPreflight.getText(route)}\n${body}}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

function harness(options: { accountId?: string; ghostOnly?: boolean; ghostMixed?: boolean; refusedCredits?: boolean; failedSnapshot?: boolean; failedPart?: number; mediaFailureOutcome?: string; mediaFailureCode?: string; failedText?: boolean; failedPersistence?: boolean; lostEditorialWrite?: boolean; existingAssets?: Media[]; alternativeAssets?: Media[]; imageCount?: 1 | 3 | 5; unreadableImages?: Set<string>; temporaryStorageError?: boolean } = {}) {
  const accountId = options.accountId || "account";
  const events: string[] = [];
  const generated = new Map<string, { item: Media; request: string }>();
  const mediaCalls: RecordValue[] = [];
  const textCalls: RecordValue[] = [];
  const credits = { reserved: 0, committed: 0, rolledBack: 0 };
  let failedPart = false;
  let metadata: RecordValue = { editorialPlan: true };
  let storedAction: RecordValue | null = null;
  let fallbackAssets = options.existingAssets || [];
  let fallbackIndex = 0;
  const proMedia = (id: string): Media => ({ id, mediaType: "image", kind: "image", source: "ai_media_generation", librarySource: "pro_media_library", storagePath: `account/${id}.jpg` });
  const supabase = {
    from(table: string) {
      let patch: RecordValue = {};
      const filters = new Map<string, unknown>();
      const query = {
        update(value: RecordValue) { patch = value; return this; },
        insert(value: RecordValue) { patch = value; return this; },
        select() { return this; },
        eq(key: string, value: unknown) { filters.set(key, value); return this; },
        async maybeSingle() {
          if (table === "inr_agent_actions") {
            assert.equal(filters.get("user_id"), accountId); assert.equal(filters.get("id"), "slot-1");
            assert.equal(filters.get("status"), "executing");
            events.push("snapshot");
            if (options.failedSnapshot) return { error: { message: "snapshot_failed" }, data: null };
            metadata = structuredClone(patch.metadata as RecordValue);
            return { error: null, data: { id: "slot-1" } };
          }
          return { data: { usage_count: 0 }, error: null };
        },
        async single() {
          events.push("persist");
          if (options.failedPersistence) return { data: null, error: { message: "persist_failed" } };
          assert.equal(filters.get("user_id"), accountId);
          storedAction = structuredClone({ id: "slot-1", ...patch });
          return { data: storedAction, error: null };
        },
        then(resolve: (value: { data: RecordValue[] | null; error: { message: string } | null }) => unknown) {
          if (table !== "inr_agent_actions" || !("title" in patch)) {
            return Promise.resolve(resolve({ data: null, error: null }));
          }
          assert.equal(filters.get("user_id"), accountId); assert.equal(filters.get("id"), "slot-1");
          assert.equal(filters.get("status"), "executing");
          events.push("persist");
          if (options.failedPersistence) return Promise.resolve(resolve({ data: null, error: { message: "persist_failed" } }));
          if (options.lostEditorialWrite) return Promise.resolve(resolve({ data: [], error: null }));
          storedAction = structuredClone({ id: "slot-1", ...patch });
          return Promise.resolve(resolve({ data: [storedAction], error: null }));
        },
      };
      return query;
    },
  };
  const defaultPreferences = normalizeAiMediaGeneratorPreferences({});
  async function run(overrides: RecordValue = {}) {
    fallbackIndex = 0;
    const scope: Record<string, unknown> = {
      createHash, randomUUID, normalizeAiMediaGeneratorPreferences, MEDIA_FIRST_PUBLICATION_IDEA, blocksInrAgentReferenceFallback,
      InrAgentMediaUnderstandingError, isPermanentlyUnreadableInrAgentMedia,
      classifyAiMediaGenerationError, getAiMediaGenerationPublicError, inrAgentEditorialMediaRefusal, INR_AGENT_EDITORIAL_SLOT_CHANGED,
      INR_AGENT_BANK_UNAVAILABLE_MESSAGE, INR_AGENT_WRITER_TIMEOUT, INR_AGENT_WRITER_TIMEOUT_MESSAGE, isInrAgentPublicationWriterTimeout,
      preparationContext: { accountId, actorAuthUserId: "actor", isCron: true },
      supabase, supabaseAdmin: supabase, userId: accountId, quotaAccountId: accountId, actorUserId: "actor", authUserId: "actor",
      librarySignature: null, library: undefined, requestedMediaChoice: overrides.mediaChoice,
      isInrAgentLibraryChoice, fromLibrary: isInrAgentLibraryChoice(overrides.mediaChoice),
      existingOnly: isInrAgentExistingMediaChoice(overrides.mediaChoice), videoChannelExclusions: [], excludeGhost: false,
      getDashboardEditionForAccountId: async () => "premium",
      getAiMediaQuotaSnapshot: async () => ({ creditsReady: true, credits: { remaining: 0 } }),
      inrAgentManualCreditAvailability, inrAgentManualPublishCreditBudget,
      getCandidateSummary: () => ({}), pickImportedLibraryAsset: async () => fallbackAssets[0] || null,
      adminAutomaticPublish: null, effectiveValidationMode: "notify_before_validation", mediaChoice: undefined,
      isInrAgentAdminAutomaticPublicationAuthorized: () => { throw new Error("The manual media flow must never request an automatic admin grant"); },
      isAdmin: false, isCron: true, ghostOnlyPublication: options.ghostOnly === true, threadsPublicationSettings: options.ghostOnly || options.ghostMixed ? { mode: "ghost" } : null, automaticMediaKind: options.existingAssets?.[0]?.mediaType || "image", requestedImageCount: options.ghostOnly || options.existingAssets?.[0]?.mediaType === "video" ? 0 : options.imageCount || 3, videoDurationSeconds: undefined,
      automation: { useImageBank: fallbackAssets.length > 0, preferredMediaSource: fallbackAssets.length ? "media_library" : "ai_generation", studioMediaPreferencePercent: 100, planningHorizonDays: 15, validationMode: "manual", frequency: "weekly", imageRequired: true },
      editorialTarget: { id: "slot-1", metadata: structuredClone(metadata), plan: { criteriaSignature: "criteria-1", scheduledFor: "2026-10-05T10:00:00Z", sequence: 1, channels: ["facebook"], theme: "realisations" } },
      instantActionId: null, reservedInstantIdea: false,
      studioMediaPreferences: defaultPreferences, idea: "Cuisine : présenter le plan puis les finitions", agentTheme: "realisations", boosterTheme: "realisation",
      runtimeFocus: { focusKey: "focus-1" }, business: {}, profile: {}, businessProfession: {}, recentPublications: [], earlierEditorialAngles: [], ctaDefaults: {}, agentTone: "professional",
      prefersExistingVideo: false, instantMediaMix: null, youtubeDisabledForImage: false, channels: options.ghostOnly ? ["threads"] : options.ghostMixed ? ["facebook", "threads"] : ["facebook"], autoDisabledChannels: [],
      routeStartedAt: Date.now(), mediaSelectionMs: 0, imagePreparationMs: 0, videoPreparationMs: 0, aiGenerationMs: 0, persistenceMs: 0, generationContextMs: 0,
      professionalContextSource: "database", publicationsContextSource: "database", IMAGE_BANK_DIVERSIFICATION_RATE: 0,
      NextResponse: { json: (value: unknown, init?: { status?: number }) => ({ status: init?.status || 200, body: value }) },
      console: { info() {}, warn() {} },
      asRecord: (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value : {},
      computeBoosterAiCredits: (value: { mediaType: string; imagesForAI: unknown[] }) => value.mediaType === "video" ? 3 : value.imagesForAI.length ? 2 : 1,
      reserveInrAgentEditorialCredits: async ({ credits: amount, idempotencyKey }: { credits: number; idempotencyKey: string }) => {
        events.push("reserve-credits"); assert.equal(amount, options.ghostOnly ? 1 : options.existingAssets?.[0]?.mediaType === "video" ? 3 : 2); assert.equal(idempotencyKey, "slot-1");
        if (options.refusedCredits) return { errorResponse: { status: 429 }, reservation: null };
        credits.reserved++; return { reservation: { state: "reserved" }, errorResponse: null };
      },
      commitAiCredits: async (reservation: { state: string } | null) => { if (reservation?.state === "reserved") { credits.committed++; reservation.state = "committed"; events.push("commit"); } },
      rollbackAiCredits: async (reservation: { state: string } | null) => { if (reservation?.state === "reserved") { credits.rolledBack++; reservation.state = "rolled_back"; events.push("rollback"); } },
      loadRecentMediaUsage: async () => ({ proMediaIds: new Set(), imageBankIds: new Set(), storageKeys: new Set() }),
      buildMediaDiversificationTrace: () => ({}),
      pickDiversifiedMedia: async ({ recentMediaUsage }: { recentMediaUsage: { proMediaIds: Set<string>; imageBankIds: Set<string> } }) => {
        const fallback = fallbackAssets[fallbackIndex++];
        const alternate = options.alternativeAssets?.find((asset) => !recentMediaUsage.proMediaIds.has(asset.id) && !recentMediaUsage.imageBankIds.has(asset.id));
        return { media: fallback || alternate || null, diversificationTrace: {}, proCandidate: null, imageBankCandidate: null };
      },
      getMediaSourceKey: (source: string, path: string) => `${source}:${path}`,
      generateInrAgentMedia: async (args: RecordValue) => {
        assert.ok(metadata.editorialMediaGeneration, "snapshot must persist before any media generation");
        assert.equal(events.at(0), "reserve-credits");
        mediaCalls.push(structuredClone({ ...args, supabase: undefined }));
        const key = String(args.generationRequestId);
        const request = JSON.stringify([args.idea, args.theme, args.variantSeed, args.studioPreferences, args.videoDurationSeconds]);
        const cached = generated.get(key);
        if (cached) { assert.equal(request, cached.request, "retry must preserve each part's inputs"); events.push("media-replayed"); return { item: cached.item, outcome: "generated", kind: "image" }; }
        if (!failedPart && options.failedPart !== undefined && key.endsWith(`:part:${options.failedPart}`)) { failedPart = true; events.push("media-failed"); return { item: null, outcome: options.mediaFailureOutcome || "generation_failed", kind: "image", errorCode: options.mediaFailureCode }; }
        const item = proMedia(`image-${generated.size + 1}`); generated.set(key, { item, request }); events.push("media-generated");
        return { item, outcome: "generated", kind: "image" };
      },
      buildInrAgentMediaFormatPlan, bindInrAgentMediaFormatVariants,
      generatedPickerItemToAgentMedia: ({ item }: { item: Media }) => item,
      getRecentMediaTrace: () => ({}), isRecentlyUsedMediaRow: () => false, isValidJobForSector: () => true,
      prepareAgentSelectedImageForAI: async (asset: Media) => {
        events.push(`vision:${asset.id}`);
        if (options.temporaryStorageError) throw new InrAgentMediaUnderstandingError("storage");
        if (options.unreadableImages?.has(asset.id)) throw new InrAgentMediaUnderstandingError("invalid_image");
        return [{ id: asset.id }];
      },
      releaseInrAgentPublicationIdea: async () => { events.push("release-idea"); },
      buildAgentSelectedMediaContext: () => ({}), channelMediaReadiness: (_channel: string, media: unknown) => ({ mediaRequired: Boolean(media) }), channelMediaAdaptation: (_channel: string, media: unknown) => ({ mediaType: media ? "image" : "none" }),
      videoAiContextReferenceAliases: () => ({}),
      generateBoosterPosts: async (args: RecordValue) => {
        events.push("text"); textCalls.push(args);
        if (options.failedText) throw new Error("text_failed");
        return { versions: { facebook: { title: "Notre cuisine", content: "Découvrez les détails de notre cuisine.", cta: "Contactez-nous", hashtags: [] }, threads: { title: "Cuisine", content: "Un conseil concret pour votre cuisine.", cta: "Contactez-nous", hashtags: [] } }, recoveredChannels: [] };
      },
      applySafePreferredCta: ({ post }: { post: unknown }) => post,
      fitConfiguredGeneratedThreadsPost,
      hasUsefulContent: (post: { title?: string; content?: string; cta?: string } | undefined) =>
        Boolean(post?.title?.trim() || post?.content?.trim() || post?.cta?.trim()),
      boosterToAgentChannel: { facebook: "facebook", threads: "threads" }, inrAgentChannelToBoosterPublishChannel: (channel: string) => channel,
      buildPreviewText: () => "Aperçu", themeLabels: { realisations: "Réalisations" }, buildSummary: () => "Trois images",
      rowToInrAgentAction: (value: unknown) => value,
      requiresManualValidation, getExecutionPolicy, getInitialStatus,
      ...overrides,
    };
    return new Function(...Object.keys(scope), `${compiled}\nreturn run();`)(...Object.values(scope)) as Promise<{ status: number; body: RecordValue }>;
  }
  return { run, events, credits, generated, mediaCalls, textCalls, proMedia, setFallback: (assets: Media[]) => { fallbackAssets = assets; }, get metadata() { return metadata; }, get storedAction() { return storedAction; } };
}

test("the actual preparation HTTP response preserves precise permanent and temporary media causes", async () => {
  for (const [code, status, retryable] of [
    ["AI_MEDIA_LOGO_NO_SAFE_PLACEMENT", 422, false], ["AI_MEDIA_IDEMPOTENCY_CONFLICT", 409, false],
    ["AI_MEDIA_IMAGE_PROVIDERS_UNAVAILABLE", 503, true],
  ] as const) {
    const h = harness({ imageCount: 1, failedPart: 0, mediaFailureCode: code });
    const result = await h.run();
    assert.equal(result.status, status, code);
    assert.equal(result.body.code, code);
    assert.equal(result.body.retryable, retryable);
    assert.equal(result.body.error, getAiMediaGenerationPublicError(code).message);
    assert.deepEqual(result.body.outcomes, ["generation_failed"]);
    assert.equal(h.storedAction, null); assert.equal(h.textCalls.length, 0);
    assert.equal(h.credits.committed, 0); assert.equal(h.credits.rolledBack, 1);
  }
  const h = harness({ imageCount: 1, failedPart: 0, mediaFailureCode: "private upstream token=secret https://private.example" });
  const result = await h.run();
  assert.equal(result.status, 503);
  assert.equal(result.body.retryable, true);
  assert.doesNotMatch(JSON.stringify(result.body), /private|token|secret|https/);
});

test("the three explicit terminal media states stop automatic retries with a safe diagnostic", async () => {
  for (const [errorCode, outcome, status, message] of [
    ["INR_AGENT_MEDIA_ENGINE_UNAVAILABLE", "generation_failed", 422, /moteur disponible/],
    ["inr_agent_ai_media_retry_exhausted", "generation_failed", 409, /tentatives.*épuisées/],
    ["inr_agent_ai_media_expired_requires_review", "generation_failed", 409, /réservation.*expiré/],
    ["inr_agent_ai_media_expired_requires_review", "finalization_failed", 409, /réservation.*expiré/],
  ] as const) {
    for (const referencesRequired of [true, false]) {
      const h = harness({ imageCount: 1 });
      const result = await h.run({ generateInrAgentMedia: async () => ({ item: null, kind: "image", outcome, errorCode, referencesRequired }) });
      assert.equal(result.status, status);
      assert.equal(result.body.code, errorCode.toUpperCase());
      assert.match(String(result.body.error), message);
      assert.equal(result.body.retryable, false);
      assert.equal(h.credits.rolledBack, 1);
      assert.equal(h.credits.committed, 0);
      assert.equal(h.textCalls.length, 0);
      assert.equal(h.storedAction, null);
      const worker = retryCoordinatorHarness({ code: String(result.body.code), error: String(result.body.error), retryable: false, httpStatus: status });
      assert.equal((await worker.run()).status, "failed");
      assert.equal(worker.row.last_error, result.body.error);
      assert.equal((worker.row.metadata as RecordValue).editorialNextRetryAt, null);
      assert.equal((await worker.run()).status, "idle");
      assert.equal(worker.preparationCalls, 1);
    }
  }
});

test("receipt recovery and temporary engine selection failures remain retryable even alongside an expired reservation", async () => {
  for (const code of ["inr_agent_ai_media_generation_in_progress", "inr_agent_ai_media_engine_selection_unavailable"]) {
    const h = harness({ imageCount: 3 });
    let part = 0;
    const result = await h.run({ generateInrAgentMedia: async () => ({
      item: null, kind: "image", outcome: "finalization_failed", referencesRequired: true,
      errorCode: part++ === 0 ? "inr_agent_ai_media_expired_requires_review" : code,
    }) });
    assert.equal(result.status, 503);
    assert.equal(result.body.code, code);
    assert.equal(result.body.retryable, true);
    assert.equal(h.credits.rolledBack, 1);
    assert.equal(h.storedAction, null);
  }
});

test("an existing terminal media needing credit reconciliation is retained for review instead of another generation", async () => {
  const h = harness({ imageCount: 1, failedPart: 0, mediaFailureCode: "inr_agent_ai_media_credit_reconciliation_required", mediaFailureOutcome: "finalization_failed" });
  const result = await h.run();
  assert.equal(result.status, 409);
  assert.equal(result.body.code, "inr_agent_ai_media_credit_reconciliation_required");
  assert.equal(result.body.retryable, false);
  assert.match(String(result.body.error), /média déjà créé est conservé.*assistance/);
  assert.equal(h.mediaCalls.length, 1); assert.equal(h.textCalls.length, 0); assert.equal(h.storedAction, null);
  assert.equal(h.credits.committed, 0); assert.equal(h.credits.rolledBack, 1);
  const worker = retryCoordinatorHarness({ code: String(result.body.code), error: String(result.body.error), retryable: false, httpStatus: 409 });
  assert.equal((await worker.run()).status, "failed");
  assert.equal(worker.row.last_error, result.body.error);
  assert.equal((worker.row.metadata as RecordValue).editorialNextRetryAt, null);
  assert.equal((await worker.run()).status, "idle");
  assert.equal(worker.preparationCalls, 1);
});

test("le flux réel réserve les crédits avant les médias et analyse/persiste les trois images", async () => {
  const h = harness(); const result = await h.run();
  assert.equal(result.status, 200); assert.equal(h.generated.size, 3);
  assert.deepEqual(h.events.slice(0, 2), ["reserve-credits", "snapshot"]);
  assert.equal(h.textCalls[0].skipMediaVisionAnalysis, false);
  assert.equal((h.textCalls[0].imagesForAI as unknown[]).length, 3);
  assert.equal((h.storedAction?.image_assets as unknown[]).length, 3);
  assert.equal(((h.storedAction?.payload as RecordValue).mediaAssets as unknown[]).length, 3);
  assert.equal(h.storedAction?.validation_required, true);
  assert.equal(h.storedAction?.execution_policy, "manual_validation");
  assert.equal(h.storedAction?.status, "pending_validation");
  assert.equal((h.storedAction?.payload as RecordValue).adminAutomaticPublish, undefined);
  assert.equal((h.storedAction?.metadata as RecordValue).adminAutomaticPublish, undefined);
  assert.equal(h.credits.committed, 1); assert.equal(h.credits.rolledBack, 0);
  assert.ok(h.events.indexOf("commit") > h.events.indexOf("persist"));
  assert.equal(h.textCalls[0].mediaSubjectSource, "idea");
  assert.equal(h.textCalls[0].idea, String(h.mediaCalls[0].idea).split("\n\nCARROUSEL")[0]);
});

test("a five-image carousel resumes its five stable parts and preserves each image in every stored form", async () => {
  const h = harness({ imageCount: 5, failedPart: 2 });
  assert.equal((await h.run({ mediaChoice: "carousel5" })).status, 503);
  assert.equal(h.generated.size, 2);
  assert.equal(h.storedAction, null);
  assert.equal((await h.run({ mediaChoice: "carousel5", studioMediaPreferences: null })).status, 200);
  assert.equal(h.generated.size, 5);
  const payload = h.storedAction!.payload as RecordValue;
  const ids = (rows: unknown) => (rows as Media[]).map(item => item.id);
  const expected = ids(h.storedAction!.image_assets);
  assert.equal(new Set(expected).size, 5);
  assert.deepEqual(ids(payload.mediaAssets), expected);
  assert.deepEqual(ids((payload.imagesByChannel as RecordValue).facebook), expected);
  assert.equal(payload.mediaChoice, "carousel5");
  assert.equal((h.textCalls[0].imagesForAI as unknown[]).length, 5);
  assert.ok(h.mediaCalls.every(call => /CARROUSEL COHÉRENT DE 5 IMAGES.*visuel [1-5]\/5/.test(String(call.idea))));
});

test("explicit usable stock goes to both Meta placements, while an empty bank can use the normal generated safety net", async () => {
  const asset: Media = { id: "bank", kind: "image", mediaType: "image", source: "freepik", librarySource: "inrcy_image_bank", storagePath: "poissonnerie/1.jpg" };
  const success = harness({ imageCount: 1, existingAssets: [asset] });
  assert.equal((await success.run({ mediaChoice: "imageBank" })).status, 200);
  const payload = success.storedAction!.payload as RecordValue;
  const placements = (payload.imagesByPlacement as Record<string, RecordValue>).facebook;
  assert.deepEqual(placements.classic, [asset]);
  assert.deepEqual(placements.story, [asset]);
  assert.equal(success.mediaCalls.length, 0);
  assert.equal(success.textCalls[0].mediaSubjectSource, "media");
  const empty = harness({ imageCount: 1 });
  const resolved = { mediaChoice: "singleImage", requestedMediaChoice: "imageBank", librarySignature: "bank-request-signature",
    library: { choice: "singleImage", fallback: "ai", exclusions: [] },
    automation: { useImageBank: true, preferredMediaSource: "image_bank", studioMediaPreferencePercent: 100,
      publicationMediaMix: { imageBank: 100, singleImage: 0, carousel3: 0, carousel5: 0, video8s: 0, librarySingle: 0, libraryVideo: 0 } } };
  assert.equal((await empty.run(resolved)).status, 200);
  assert.equal(empty.mediaCalls.length, 1); assert.equal(empty.textCalls.length, 1);
  assert.equal(empty.credits.committed, 1); assert.equal(empty.credits.rolledBack, 0);
  assert.equal((empty.storedAction!.payload as RecordValue).requestedMediaChoice, "imageBank");
  assert.equal((empty.storedAction!.payload as RecordValue).libraryFallback, "ai");
  assert.equal((await empty.run(resolved)).status, 200);
  assert.equal(empty.generated.size, 1, "retry replays the same paid media job");
  assert.equal(empty.events.filter(event => event === "media-replayed").length, 1);
  const insufficient = harness({ imageCount: 1 });
  assert.equal((await insufficient.run({ ...resolved, isCron: false })).status, 429);
  assert.equal(insufficient.credits.reserved, 0, "manual fallback checks the complete media budget before any paid reservation");
  assert.equal(insufficient.mediaCalls.length + insufficient.textCalls.length, 0);
});

test("an empty-source safety net cannot skip a required professional photo or turn an unknown provider error into success", async () => {
  const params = { mediaChoice: "singleImage", requestedMediaChoice: "imageBank", librarySignature: "bank-reference-signature",
    library: { choice: "singleImage", fallback: "ai", exclusions: [] } };
  for (const [outcome, errorCode, expectedStatus, expectedCode] of [
    ["reference_unavailable", "inr_agent_reference_unavailable", 409, "inr_agent_reference_unavailable"],
    ["quota_reached", "AI_MEDIA_QUOTA_REACHED", 429, "editorial_media_required_unavailable"],
    ["generation_failed", "unknown private provider error", 502, "AI_MEDIA_GENERATION_FAILED"],
  ] as const) {
    const h = harness({ imageCount: 1 });
    const result = await h.run({ ...params, generateInrAgentMedia: async () => ({
      item: null, kind: "image", outcome, errorCode, referencesRequired: true,
    }) });
    assert.equal(result.status, expectedStatus); assert.equal(result.body.code, expectedCode);
    assert.equal(h.storedAction, null); assert.equal(h.textCalls.length, 0);
    assert.equal(h.credits.committed, 0); assert.equal(h.credits.rolledBack, 1);
    assert.doesNotMatch(JSON.stringify(result), /private provider/);
  }
});

test("a verified replacement bank asset updates an old checkpoint instead of resurrecting its missing object", async () => {
  const prior: Media = { id: "old-bank", kind: "image", mediaType: "image", source: "freepik", librarySource: "inrcy_image_bank", storagePath: "immobilier/old.jpg" };
  const replacement = { ...prior, id: "replacement-bank", storagePath: "immobilier/new.jpg" };
  const h = harness({ imageCount: 1, existingAssets: [prior] });
  const resolution = (item: Media) => ({ choice: "imageBank", exclusions: [],
    selection: { fallbackAssets: [item], recentMediaUsage: { proMediaIds: new Set(), imageBankIds: new Set(), storageKeys: new Set() },
      diversifiedMediaSelection: { media: item, diversificationTrace: {}, proCandidate: null, imageBankCandidate: {} } },
    preparedImages: { assets: [item], replaced: false, imagesForAI: new Map([[item, [{ id: item.id }]]]) } });
  const base = { mediaChoice: "imageBank", requestedMediaChoice: "imageBank", librarySignature: "same-bank-signature" };
  assert.equal((await h.run({ ...base, library: resolution(prior) })).status, 200);
  assert.equal((await h.run({ ...base, library: resolution(replacement) })).status, 200);
  assert.equal((h.metadata.editorialMediaGeneration as RecordValue).existingAssets && ((h.metadata.editorialMediaGeneration as RecordValue).existingAssets as Media[])[0].id, replacement.id);
  assert.deepEqual((h.storedAction!.payload as RecordValue).mediaAssets, [replacement]);
  assert.deepEqual(h.textCalls.at(-1)!.imagesForAI, [{ id: replacement.id }]);
  assert.equal(h.mediaCalls.length, 0);
});

test("the intentional text-only Threads mode never generates an image even with an empty bank choice", async () => {
  const h = harness({ ghostOnly: true });
  assert.equal((await h.run({ mediaChoice: "imageBank" })).status, 200);
  assert.equal(h.mediaCalls.length, 0);
  assert.equal((h.storedAction!.payload as RecordValue).media, null);
});

test("a writer timeout after six native media jobs preserves their IDs and retries only the unfinished copy", async () => {
  const h = harness();
  const options = { channels: ["facebook", "tiktok"], mediaChoice: "carousel3" };
  const timeout = Object.assign(new Error("Request timed out after 7940 ms"), { code: "fetch_timeout" });
  const response = await h.run({ ...options, generateBoosterPosts: async () => { throw timeout; } });
  assert.equal(response.status, 504);
  assert.equal(response.body.code, INR_AGENT_WRITER_TIMEOUT);
  assert.equal(h.generated.size, 6);
  assert.equal(h.credits.rolledBack, 1);
  assert.equal(h.storedAction, null);
  assert.equal(inrAgentEditorialPublicErrorMessage(inrAgentEditorialPreparationError(response.body, 504)), INR_AGENT_WRITER_TIMEOUT_MESSAGE);
  const keys = [...h.generated.keys()];
  assert.equal((await h.run(options)).status, 200);
  assert.deepEqual([...h.generated.keys()], keys);
  assert.equal(h.events.filter(event => event === "media-generated").length, 6);
  assert.equal(h.events.filter(event => event === "media-replayed").length, 6);
});

test("the explicit eight-second video runs the generator and keeps video-only destinations", async () => {
  const personalVideo: Media = { id: "personal", kind: "video", mediaType: "video", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/private.mp4" };
  const h = harness({ existingAssets: [personalVideo] });
  const calls: RecordValue[] = [];
  const result = await h.run({ mediaChoice: "video8s", videoDurationSeconds: 8, channels: ["facebook", "youtube_shorts"],
    generateInrAgentMedia: async (args: RecordValue) => {
      calls.push(args);
      return { item: { ...personalVideo, id: "generated-video", source: "ai_media_generation" }, kind: "video", outcome: "generated" };
    },
    getOrPrepareInrAgentVideoForAi: async () => ({ status: "ready", warnings: [], frames: [], transcript: "", cache: { source: "database" } }),
    getVideoGenerationContextMode: () => "metadata_only", buildVideoAiContextReference: () => ({}), INR_AGENT_VIDEO_AI_PREPARATION_VERSION: 1,
  });
  assert.equal(result.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].videoDurationSeconds, 8);
  assert.equal(calls[0].allowImageFallback, false);
  const payload = h.storedAction!.payload as RecordValue;
  assert.equal((payload.videoByChannel as Record<string, Media>).youtube_shorts.id, "generated-video");
  assert.equal((payload.mediaAssets as Media[])[0].id, "generated-video");
});

for (const authorized of [true, false]) test(`automatic preparation ${authorized ? "keeps a fresh admin grant" : "returns paid media to manual review when the grant is revoked"}`, async () => {
  const accountId = "11111111-1111-4111-8111-111111111111";
  const marker = { version: 1, optInId: "22222222-2222-4222-8222-222222222222", accountId, preparedAt: "2026-11-14T12:00:00.000Z" };
  const h = harness({ accountId }); let checks = 0;
  const result = await h.run({
    // Automatic-publication permission does not imply an AI-credit exemption.
    adminAutomaticPublish: marker, effectiveValidationMode: "admin_automatic_publish",
    isInrAgentAdminAutomaticPublicationAuthorized: async (args: RecordValue) => {
      checks++; h.events.push("fresh-admin-check");
      assert.equal(args.accountId, accountId); assert.equal(args.actorAuthUserId, "actor"); assert.equal(args.isCron, true); assert.deepEqual(args.marker, marker);
      assert.equal(h.generated.size, 3, "the final authorization is rechecked after media generation");
      return authorized;
    },
  });
  assert.equal(result.status, 200); assert.equal(checks, 1);
  assert.equal(h.generated.size, 3); assert.equal(h.mediaCalls.length, 3, "revocation never regenerates the paid media");
  assert.equal(h.credits.committed, 1); assert.equal(h.credits.rolledBack, 0);
  assert.ok(h.events.indexOf("fresh-admin-check") < h.events.indexOf("persist"));
  assert.equal(h.storedAction?.validation_required, !authorized);
  assert.equal(h.storedAction?.execution_policy, authorized ? "automatic_after_settings" : "manual_validation");
  assert.equal(h.storedAction?.status, authorized ? "prepared" : "pending_validation");
  for (const value of [h.storedAction?.payload, h.storedAction?.metadata]) assert.deepEqual((value as RecordValue).adminAutomaticPublish, authorized ? marker : undefined);
  assert.equal((h.storedAction?.image_assets as unknown[]).length, 3);
});

for (const source of ["pro_media_library", "inrcy_image_bank"]) {
  test(`${source}: une image seule est lue et remplace le sujet pieds préplanifié`, async () => {
    const asset: Media = { id: "massage-mains", mediaType: "image", kind: "image", source, librarySource: source, storagePath: "account/mains.jpg" };
    const h = harness({ existingAssets: [asset], imageCount: 1 });
    assert.equal((await h.run({ idea: "Massage des pieds", runtimeFocus: { source: "professional_idea", subject: "Massage des pieds" } })).status, 200);
    assert.equal(h.mediaCalls.length, 0);
    assert.ok(h.events.indexOf("vision:massage-mains") < h.events.indexOf("text"));
    assert.equal(h.textCalls[0].skipMediaVisionAnalysis, false);
    assert.equal((h.textCalls[0].imagesForAI as unknown[]).length, 1);
    assert.equal(h.textCalls[0].mediaSubjectSource, "media");
    assert.equal(h.textCalls[0].idea, MEDIA_FIRST_PUBLICATION_IDEA);
    assert.doesNotMatch(String(h.textCalls[0].idea), /Massage des pieds/);
    assert.ok(h.events.includes("release-idea"));
    const payload = h.storedAction?.payload as RecordValue;
    assert.equal(payload.editorialFocus, null);
    assert.equal((payload.editorialPlan as RecordValue).focus, null);
    assert.notEqual(payload.idea, "Massage des pieds");
    assert.equal((h.storedAction?.metadata as RecordValue).editorialPreviouslyGeneratedIdea, undefined);
  });
}

test("un original bibliothèque illisible ne produit aucun texte à partir des seuls tags", async () => {
  const asset: Media = { id: "unreadable", mediaType: "image", kind: "image", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/image.jpg" };
  const h = harness({ existingAssets: [asset], imageCount: 1, unreadableImages: new Set([asset.id]) });
  const response = await h.run();
  assert.equal(response.status, 422);
  assert.equal(response.body.code, INR_AGENT_MEDIA_UNREADABLE);
  assert.equal(h.textCalls.length, 0);
  assert.equal(h.storedAction, null);
  assert.equal(h.credits.rolledBack, 1);
  assert.equal(h.credits.committed, 0);
});

test("un JPEG corrompu du planning est remplacé dans le snapshot sans générer de média payant", async () => {
  const broken: Media = { id: "broken", mediaType: "image", kind: "image", source: "bank", librarySource: "inrcy_image_bank", storagePath: "bank/broken.jpg" };
  const alternate = { ...broken, id: "alternate", storagePath: "bank/alternate.jpg" };
  for (const frozen of [false, true]) {
    const options = {
      existingAssets: [broken], alternativeAssets: [broken, alternate],
      imageCount: 1 as const, unreadableImages: new Set<string>(), failedText: frozen,
    };
    const h = harness(options);
    if (frozen) {
      await assert.rejects(h.run(), /text_failed/);
      assert.deepEqual((h.metadata.editorialMediaGeneration as RecordValue).existingAssets, [broken]);
      options.failedText = false;
    }
    options.unreadableImages.add(broken.id);
    assert.equal((await h.run()).status, 200);
    assert.deepEqual((h.metadata.editorialMediaGeneration as RecordValue).existingAssets, [alternate]);
    assert.deepEqual((h.textCalls.at(-1)?.imagesForAI as unknown[]), [{ id: alternate.id }]);
    assert.equal(h.events.filter((event) => event === `vision:${alternate.id}`).length, 1);
    assert.equal(h.mediaCalls.length, 0);
  }
});

test("un fichier corrompu est contrôlé avant la génération payante des autres images", async () => {
  const asset: Media = { id: "broken", mediaType: "image", kind: "image", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/broken.jpg" };
  const h = harness({ existingAssets: [asset], unreadableImages: new Set([asset.id]) });
  assert.equal((await h.run()).status, 422);
  assert.equal(h.mediaCalls.length, 0);
  assert.equal(h.credits.rolledBack, 1);
});

test("une panne du stockage conserve la sélection et attend une reprise", async () => {
  const asset: Media = { id: "file", mediaType: "image", kind: "image", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/file.jpg" };
  const h = harness({ existingAssets: [asset], imageCount: 1, temporaryStorageError: true });
  const response = await h.run();
  assert.equal(response.status, 503);
  assert.equal(response.body.code, INR_AGENT_MEDIA_UNDERSTANDING_UNAVAILABLE);
  assert.deepEqual((h.metadata.editorialMediaGeneration as RecordValue).existingAssets, [asset]);
  assert.deepEqual(h.events.filter((event) => event.startsWith("vision:")), ["vision:file"]);
  assert.equal(h.credits.rolledBack, 1);
});

test("le vrai décodeur détecte un JPEG tronqué et transmet uniquement l’alternative lisible", async () => {
  const jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: "red" } }).jpeg().toBuffer();
  const truncated = jpeg.subarray(0, jpeg.length - 5);
  const downloads: string[] = [];
  const { prepareInrAgentExistingPublicationImages } = runtimeModules({
    "@/lib/safeStorageSignedUrl": { probeStorageObject: async () => "exists" },
    "@/lib/supabaseAdmin": { supabaseAdmin: { storage: { from: () => ({ download: async (path: string) => {
      downloads.push(path);
      const bytes = path === "bank/truncated.jpg" ? truncated : jpeg;
      return { data: new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), error: null };
    } }) } } },
    "@/lib/inrAgentVideoPreparation": {},
    "@/lib/inrAgentVideoContextCache": {},
  })<typeof import("../../lib/inrAgentPublicationMediaAnalysis.ts")>("lib/inrAgentPublicationMediaAnalysis.ts");
  const broken = {
    id: "truncated", bucket: "test-bank", storagePath: "bank/truncated.jpg",
    url: "", title: "", sector: "", job: "", tags: [], orientation: "",
    source: "bank", librarySource: "inrcy_image_bank" as const, mediaType: "image" as const,
  };
  const alternate = { ...broken, id: "readable", storagePath: "bank/readable.jpg" };
  const result = await prepareInrAgentExistingPublicationImages([broken], async (excluded) => {
    assert.deepEqual(excluded, [broken]);
    return alternate;
  });
  assert.deepEqual(result.assets, [alternate]);
  assert.equal(result.imagesForAI.get(alternate)?.[0]?.dataUrl, `data:image/jpeg;base64,${jpeg.toString("base64")}`);
  assert.deepEqual(downloads, [broken.storagePath, alternate.storagePath]);
});

test("une vidéo existante transmet ses captures et ses paroles avant la rédaction", async () => {
  const asset: Media = { id: "video-mains", mediaType: "video", kind: "video", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/mains.mp4" };
  const h = harness({ existingAssets: [asset] });
  const preparation = { frames: [{ dataUrl: "frame1" }, { dataUrl: "frame2" }], transcript: "Un massage des mains", status: "ready", warnings: [], cache: { source: "hit", persisted: true } };
  const result = await h.run({
    getOrPrepareInrAgentVideoForAi: async () => { h.events.push("video-read"); return preparation; },
    getVideoGenerationContextMode: () => "full", buildVideoAiContextReference: () => ({}),
    INR_AGENT_VIDEO_AI_PREPARATION_VERSION: 1,
  });
  assert.equal(result.status, 200);
  assert.equal(h.mediaCalls.length, 0);
  assert.ok(h.events.indexOf("video-read") < h.events.indexOf("text"));
  assert.equal(h.textCalls[0].mediaSubjectSource, "media");
  assert.equal(h.textCalls[0].mediaTranscriptAvailable, true);
  assert.deepEqual(h.textCalls[0].imagesForAI, preparation.frames);
});

test("médiathèque image seule, le sujet est issu de la photo même si la génération IA est la préférence historique", async () => {
  const asset: Media = { id: "original", kind: "image", mediaType: "image", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/original.jpg" };
  const h = harness({ imageCount: 1, existingAssets: [asset] });
  const result = await h.run({ mediaChoice: "librarySingle", automation: { preferredMediaSource: "ai_generation" } });
  assert.equal(result.status, 200);
  assert.equal(h.mediaCalls.length, 0);
  assert.ok(h.events.indexOf("vision:original") < h.events.indexOf("text"));
  assert.equal(h.textCalls[0].idea, MEDIA_FIRST_PUBLICATION_IDEA);
  assert.deepEqual(h.textCalls[0].imagesForAI, [{ id: "original" }]);
  const empty = harness({ imageCount: 1 });
  assert.equal((await empty.run({ mediaChoice: "librarySingle" })).status, 422);
  assert.equal(empty.credits.rolledBack, 1);
  assert.equal(empty.textCalls.length + empty.mediaCalls.length, 0);
});

test("médiathèque vidéo, la vérification serveur précède analyse, rédaction et programmation", async () => {
  const film = (id: string) => ({ id, bucket: "inrcy-pro-media", kind: "video", mediaType: "video", mimeType: "video/mp4", duration: 8,
    source: "pro_media_library", librarySource: "pro_media_library", storagePath: "users/account/video/2026/" + id + ".mp4" } as const);
  const photo = { ...film("photo"), kind: "image", mediaType: "image", mimeType: "image/jpeg", storagePath: "users/account/image/2026/photo.jpg" } as const;
  const asset = film("original");
  for (const scenario of ["mixed", "second", "photo", "probe", "empty", "youtube", "unreadable", "decode", "outage", "missing"]) {
    const wantsPhoto = ["photo", "probe", "decode"].includes(scenario);
    const h = harness(wantsPhoto ? { existingAssets: [photo], imageCount: 1 } : { existingAssets: [asset] });
    const load = runtimeModules({
      "@/lib/inrAgentPublicationMediaSelection": {
        loadRecentMediaUsage: async () => ({}),
        pickImportedLibraryAsset: async ({ kind }: { kind: string }) =>
          kind === "video" ? ["empty", "youtube"].includes(scenario) ? null : asset : wantsPhoto ? photo : null,
        selectInrAgentLibraryFallbacks: async () => scenario === "second" ? [film("replacement")] : [],
        inrAgentLibraryMediaSelection: (item: Media) => ({ fallbackAssets: [item], recentMediaUsage: {},
          diversifiedMediaSelection: { diversificationTrace: {}, proCandidate: item, imageBankCandidate: null } }),
      },
      "@/lib/inrAgentPublicationMediaAnalysis": {
        prepareInrAgentExistingPublicationImages: async ([item]: Media[]) => {
          h.events.push("photo-read"); return { assets: [item], imagesForAI: new Map([[item, [{ id: item.id }]]]) };
        },
      },
      "@/lib/safeStorageSignedUrl": { probeStorageObject: async () => "missing" },
      "@/lib/inrAgentVideoPreparation": { readInrAgentLibraryVideoFrame: async (url: string) => {
        assert.equal(url, "secret");
        if (scenario === "outage") throw new Error("temporary");
        return scenario === "decode" ? null : { dataUrl: "cover", detail: "low" };
      } },
      "@/lib/inrAgentLibraryVideoCapabilities": { loadInrAgentLibraryVideoCapabilities: async () => ({}) },
      "@/lib/boosterVideoVariantServer": { probeStoredBoosterVideoForPublication: async (request: RecordValue) => {
        assert.equal(request.accountId, "account"); assert.equal(request.bucket, asset.bucket);
        h.events.push("probe");
        if (scenario === "probe") throw Error("secret");
        if (scenario === "missing") throw Error("video_fallback_signed_url_unavailable");
        return { duration: request.storagePath === asset.storagePath && !["outage", "decode"].includes(scenario) ? 31 : 25, width: 1080, height: 1920, sizeBytes: 5000000, videoCodec: "h264", audioCodec: "aac",
          frameRate: 30, hasAudio: true, containerFormats: ["mp4"], pixelFormat: "yuv420p", publicUrl: "secret" };
      } },
    });
    const { resolveInrAgentLibraryMedia } = load<typeof import("../../lib/inrAgentLibraryResolution.ts")>("lib/inrAgentLibraryResolution.ts");
    const channels = scenario === "mixed" || scenario === "unreadable" ? ["gmb", "facebook"] as const :
      scenario === "youtube" ? ["youtube_shorts"] as const : ["gmb"] as const;
    if (scenario === "outage") {
      await assert.rejects(resolveInrAgentLibraryMedia({ userId: "account", choice: "libraryVideo", channels: [...channels] }), { code: INR_AGENT_MEDIA_UNDERSTANDING_UNAVAILABLE });
      continue;
    }
    const library = await resolveInrAgentLibraryMedia({ userId: "account", choice: "libraryVideo", channels: [...channels] });
    if (scenario === "empty" || scenario === "youtube" || scenario === "missing") {
      assert.equal(library.choice, scenario === "youtube" ? "video8s" : "singleImage");
      assert.equal(library.fallback, "ai");
      assert.equal(library.selection, undefined);
      assert.equal(h.events.length, scenario === "missing" ? 1 : 0);
      const replay = await resolveInrAgentLibraryMedia({ userId: "account", choice: "libraryVideo", channels: [...channels],
        snapshot: { mediaChoice: library.choice, libraryFallback: "ai" } });
      assert.deepEqual(replay, library);
      continue;
    }
    const result = await h.run({
      library, requestedMediaChoice: "libraryVideo", mediaChoice: library.choice,
      channels: channels.filter(key => !library.exclusions.some(item => item.channel === key)),
      videoChannelExclusions: library.exclusions, autoDisabledChannels: library.exclusions.map(item => item.channel),
      boosterToAgentChannel: { facebook: "facebook", gmb: "gmb" },
      generateBoosterPosts: async (args: RecordValue) => {
        h.events.push("text"); h.textCalls.push(args);
        return { versions: Object.fromEntries((args.channels as string[]).map(key => [key, { title: "Sujet du média", content: "Contenu", hashtags: [] }])), recoveredChannels: [] };
      },
      getOrPrepareInrAgentVideoForAi: async ({ source }: { source: RecordValue }) => {
        h.events.push("analyse"); assert.equal(source.duration, scenario === "second" ? 25 : 31);
        return { frames: scenario === "unreadable" ? [] : [{ dataUrl: "image" }], transcript: "", warnings: [], cache: {} };
      },
      getVideoGenerationContextMode: () => "frames_only", buildVideoAiContextReference: () => ({}),
      INR_AGENT_VIDEO_AI_PREPARATION_VERSION: 1,
    });
    assert.equal(h.mediaCalls.length, 0);
    assert.doesNotMatch(JSON.stringify([result, h.storedAction, h.metadata]), /secret/);
    if (scenario === "unreadable") {
      assert.deepEqual(h.textCalls[0].imagesForAI, [{ dataUrl: "cover", detail: "low" }]);
      assert.doesNotMatch(JSON.stringify([h.metadata, h.storedAction]), /"cover"/);
    }
    const excludesGoogle = scenario === "mixed" || scenario === "unreadable";
    assert.equal(result.status, 200);
    const read = wantsPhoto ? "photo-read" : "analyse";
    assert.ok(h.events.indexOf("probe") < h.events.indexOf(read) && h.events.indexOf(read) < h.events.indexOf("text"));
    assert.deepEqual(h.textCalls[0].channels, excludesGoogle ? ["facebook"] : ["gmb"]);
    const payload = h.storedAction?.payload as RecordValue;
    assert.deepEqual(payload.selectedChannels, h.textCalls[0].channels);
    assert.deepEqual(payload.targetChannels, h.textCalls[0].channels);
    assert.deepEqual(payload.autoDisabledChannels, excludesGoogle ? ["gmb"] : []);
    if (scenario === "mixed") assert.match(String(h.storedAction?.summary), /Google Business.*30 secondes/);
    if (wantsPhoto) {
      assert.equal(payload.video, null);
      assert.equal(payload.libraryFallback, "image");
      assert.equal(payload.mediaChoice, "librarySingle");
      assert.deepEqual(h.textCalls[0].imagesForAI, [{ id: "photo" }]);
      assert.equal(h.events.includes("analyse"), false);
    } else {
      assert.equal((payload.video as RecordValue).duration, scenario === "second" ? 25 : 31);
      assert.equal(payload.libraryFallback, scenario === "second" ? "video" : undefined);
    }
    assert.equal(h.credits.committed, 1);
  }
});

test("le dernier recours génère avec le budget habituel et ne refacture pas une reprise", async () => {
  const h = harness({ imageCount: 1 });
  const params = {
    library: { choice: "singleImage", fallback: "ai", exclusions: [] }, mediaChoice: "singleImage",
    requestedMediaChoice: "libraryVideo", librarySignature: "requested-media-stable-signature",
    automation: { useImageBank: false, preferredMediaSource: "media_library", studioMediaPreferencePercent: 100 },
  };
  assert.equal((await h.run(params)).status, 200);
  assert.equal(h.generated.size, 1);
  assert.equal(h.textCalls[0].mediaSubjectSource, "idea");
  assert.equal((h.storedAction?.payload as RecordValue).libraryFallback, "ai");
  assert.equal((h.storedAction?.payload as RecordValue).requestedMediaChoice, "libraryVideo");
  assert.equal((h.storedAction?.payload as RecordValue).mediaChoice, "singleImage");
  assert.equal((h.metadata.editorialMediaGeneration as RecordValue).signature, params.librarySignature);
  assert.equal((await h.run(params)).status, 200);
  assert.equal(h.generated.size, 1);
  assert.equal(h.events.filter(item => item === "media-replayed").length, 1);
  const insufficient = harness({ imageCount: 1, refusedCredits: true });
  assert.equal((await insufficient.run(params)).status, 429);
  assert.equal(insufficient.generated.size + insufficient.textCalls.length, 0);
});

test("un carrousel partiel restitue les crédits texte puis réutilise les parties réussies", async () => {
  const h = harness({ failedPart: 1 });
  assert.equal((await h.run()).status, 503);
  assert.equal(h.generated.size, 2); assert.equal(h.textCalls.length, 0); assert.equal(h.storedAction, null);
  assert.equal(h.credits.rolledBack, 1); assert.equal(h.credits.committed, 0);
  const changedPreferences = normalizeAiMediaGeneratorPreferences({ blocks: { 2: { format: "square" } } });
  assert.equal((await h.run({ idea: "Le profil a changé depuis la première tentative", studioMediaPreferences: changedPreferences, runtimeFocus: { focusKey: "focus-changed" }, agentTheme: "conseils" })).status, 200);
  assert.equal(h.generated.size, 3); assert.equal(h.events.filter((event) => event === "media-replayed").length, 2);
  assert.equal(h.credits.committed, 1); assert.equal(h.credits.rolledBack, 1);
  assert.equal(h.mediaCalls[0].idea, h.mediaCalls[3].idea);
  assert.deepEqual(h.mediaCalls[0].studioPreferences, h.mediaCalls[3].studioPreferences);
  assert.equal(h.mediaCalls[0].theme, h.mediaCalls[3].theme);
});

test("un refus de crédits ou un snapshot non enregistré ne génère aucun média", async () => {
  const refused = harness({ refusedCredits: true });
  assert.equal((await refused.run()).status, 429);
  assert.deepEqual(refused.events, ["reserve-credits"]); assert.equal(refused.generated.size, 0);
  const snapshot = harness({ failedSnapshot: true });
  await assert.rejects(snapshot.run(), /editorial_media_snapshot_unavailable/);
  assert.equal(snapshot.generated.size, 0); assert.equal(snapshot.credits.rolledBack, 1);
});

test("une erreur texte ou de persistance restitue la réservation exactement une fois", async () => {
  const text = harness({ failedText: true });
  await assert.rejects(text.run(), /text_failed/);
  assert.equal(text.generated.size, 3); assert.equal(text.credits.rolledBack, 1); assert.equal(text.credits.committed, 0);
  const persist = harness({ failedPersistence: true });
  assert.equal((await persist.run()).status, 500);
  assert.equal(persist.credits.rolledBack, 1); assert.equal(persist.credits.committed, 0);
});

test("une mise à jour éditoriale sans ligne conserve l'état du créneau et restitue les crédits texte", async () => {
  const h = harness({ lostEditorialWrite: true });
  const response = await h.run();
  assert.equal(response.status, 409);
  assert.equal(response.body.code, INR_AGENT_EDITORIAL_SLOT_CHANGED);
  assert.equal(h.storedAction, null);
  assert.equal(h.credits.rolledBack, 1);
  assert.equal(h.credits.committed, 0);
  assert.equal(h.generated.size, 3);
  assert.equal(h.textCalls.length, 1);
  assert.ok(h.metadata.editorialMediaGeneration);
});

test("la reprise conserve les sources bibliothèque initiales même si de nouveaux médias apparaissent", async () => {
  const asset: Media = { id: "owned-initial", mediaType: "image", kind: "image", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/owned.jpg" };
  const h = harness({ failedPart: 1, existingAssets: [asset] });
  assert.equal((await h.run()).status, 503);
  h.setFallback([h.proMedia("new-library-1"), h.proMedia("new-library-2")]);
  assert.equal((await h.run()).status, 200);
  assert.equal((h.storedAction?.image_assets as Media[])[0].id, "owned-initial");
  assert.deepEqual(h.mediaCalls.map((call) => String(call.generationRequestId).split(":part:")[1]), ["1", "2", "1", "2"]);
  assert.equal(h.mediaCalls[1].variantSeed, h.mediaCalls[3].variantSeed);
});

test("un quota média épuisé après une première image reste une attente quota pour le cron", async () => {
  const h = harness({ failedPart: 1, mediaFailureOutcome: "quota_reached" });
  const response = await h.run();
  assert.equal(response.status, 429);
  const retry = inrAgentEditorialRetryDecision({ error: response.body.error, attempts: 1, nowMs: 0 });
  assert.equal(retry.quotaLimited, true);
  assert.equal(retry.retryAt, new Date(6 * 60 * 60 * 1000).toISOString());
  assert.equal(h.credits.rolledBack, 1); assert.equal(h.textCalls.length, 0);
});

function retryCoordinatorHarness(options: { readFailure?: boolean; concurrentCompletion?: boolean; lostEditorialWrite?: boolean; priorAttempts?: number; error?: string; code?: string; retryable?: boolean; httpStatus?: number } = {}) {
  const serverFile = "lib/inrAgentEditorialPlanServer.ts";
  const ast = ts.createSourceFile(serverFile, readFileSync(new URL(`../../${serverFile}`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const declaration = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "prepareNextInrAgentEditorialSlot");
  assert.ok(declaration);
  const code = ts.transpileModule(declaration.getText(ast).replace(/^export\s+/, ""), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const snapshot = { signature: "snapshot-1", idea: "Cuisine", existingAssets: [], theme: "realisations" };
  let row: RecordValue = { id: "slot-1", status: "draft", payload: {}, metadata: { editorialPlan: true, editorialState: "queued", editorialAttempts: options.priorAttempts || 0 } };
  const patches: RecordValue[] = [];
  let preparationCalls = 0;
  const supabase = {
    from(table: string) {
      assert.equal(table, "inr_agent_actions");
      let patch: RecordValue | null = null;
      const filters = new Map<string, unknown>();
      const validateScope = () => { assert.equal(filters.get("id"), "slot-1"); assert.equal(filters.get("user_id"), "account"); };
      const apply = () => {
        validateScope();
        if (patch && row.status === filters.get("status")) { patches.push(structuredClone(patch)); row = { ...row, ...structuredClone(patch) }; }
      };
      return {
        select() { return this; }, eq(key: string, value: unknown) { filters.set(key, value); return this; }, order() { return this; },
        async limit() { assert.equal(filters.get("user_id"), "account"); return { data: [structuredClone(row)], error: null }; },
        update(value: RecordValue) { patch = value; return this; },
        async maybeSingle() {
          validateScope();
          if (patch) { assert.equal(filters.get("status"), "draft"); apply(); return { data: { id: "slot-1" }, error: null }; }
          if (options.readFailure) return { data: null, error: new Error("metadata_read_failed") };
          return { data: structuredClone(row), error: null };
        },
        then(resolve: (value: { error: null }) => unknown) { assert.equal(filters.get("status"), "executing"); apply(); return Promise.resolve(resolve({ error: null })); },
      };
    },
  };
  const scope = {
    EDITORIAL_ACTION_SELECT: "id,status,metadata,payload", inrAgentEditorialRetryDecision, INR_AGENT_EDITORIAL_SLOT_CHANGED,
    inrAgentEditorialErrorCode, inrAgentEditorialPreparationError, inrAgentEditorialPublicErrorMessage, inrAgentEditorialRetryReason,
    withInrAgentEditorialGenerationLease: async (_args: unknown, prepare: () => Promise<unknown>) => prepare(),
    isAiMediaContentPolicyRejection, INR_AGENT_MEDIA_UNREADABLE, isPermanentlyUnreadableInrAgentMedia,
    asRecord: (value: unknown) => value && typeof value === "object" ? value : {},
    cleanText: (value: unknown, length: number) => String(value || "").trim().slice(0, length),
    errorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
    buildInternalCronHeaders: () => ({}), rowEditorialPlan: () => ({}),
    fetch: async () => {
      preparationCalls += 1;
      row.metadata = { ...(row.metadata as RecordValue), editorialMediaGeneration: snapshot };
      if (options.concurrentCompletion) row.status = "pending_validation";
      if (options.lostEditorialWrite) {
        row.status = "cancelled";
        return { ok: false, status: 409, text: async () => JSON.stringify({ code: INR_AGENT_EDITORIAL_SLOT_CHANGED }) };
      }
      return { ok: false, status: options.httpStatus ?? (options.code ? 422 : 503), text: async () => JSON.stringify({ error: options.error || "Préparation temporairement indisponible", code: options.code, retryable: options.retryable }) };
    },
  };
  const execute = new Function(...Object.keys(scope), `${code}\nreturn prepareNextInrAgentEditorialSlot;`)(...Object.values(scope));
  return { run: () => execute({ supabase, userId: "account", origin: "https://app.example", now: new Date("2026-09-30T12:00:00Z") }), patches, snapshot, get row() { return row; }, get preparationCalls() { return preparationCalls; } };
}

test("the actual worker preserves precise permanent causes without another attempt or a publication decision", async () => {
  for (const [code, status] of [["AI_MEDIA_LOGO_NO_SAFE_PLACEMENT", 422], ["AI_MEDIA_IDEMPOTENCY_CONFLICT", 409],
    ["AI_MEDIA_NARRATION_VOICE_CONSENT_REQUIRED", 400]] as const) {
    const h = retryCoordinatorHarness({ code, httpStatus: status, retryable: false, error: "private provider token=secret" });
    const result = await h.run();
    assert.equal(result.status, "failed", code);
    assert.equal(h.row.status, "failed", "The action is kept; it is never refused, validated or scheduled");
    const metadata = h.row.metadata as RecordValue;
    assert.equal(metadata.editorialLastErrorCode, code);
    assert.equal(metadata.editorialLastErrorStatus, status);
    assert.equal(metadata.editorialRetryable, false);
    assert.equal(metadata.editorialRetryReason, "configuration");
    assert.equal(metadata.editorialNextRetryAt, null);
    assert.deepEqual(metadata.editorialMediaGeneration, h.snapshot);
    assert.doesNotMatch(String(h.row.last_error), /private|token|secret/);
    assert.equal((await h.run()).status, "idle");
    assert.equal(h.preparationCalls, 1);
  }
});

test("the actual worker stores bounded temporary and finalization retries with safe public messages", async () => {
  for (const code of ["AI_MEDIA_GENERATION_TIMEOUT", "INR_AGENT_AI_MEDIA_FINALIZATION_PENDING"]) {
    const h = retryCoordinatorHarness({ code, httpStatus: 503, retryable: true, error: "private provider token=secret" });
    assert.equal((await h.run()).status, "retry");
    const metadata = h.row.metadata as RecordValue;
    assert.equal(metadata.editorialLastErrorCode, code);
    assert.equal(metadata.editorialLastErrorStatus, 503);
    assert.equal(metadata.editorialRetryable, true);
    assert.equal(metadata.editorialNextRetryAt, "2026-09-30T12:15:00.000Z");
    assert.equal(metadata.editorialRetryReason, code.includes("FINALIZATION") ? "finalization_pending" : "transient_error");
    assert.doesNotMatch(String(h.row.last_error), /private|token|secret/);
    assert.deepEqual(metadata.editorialMediaGeneration, h.snapshot);
    const exhausted = retryCoordinatorHarness({ code, httpStatus: 503, retryable: true, priorAttempts: 7 });
    assert.equal((await exhausted.run()).status, "failed");
    assert.equal((exhausted.row.metadata as RecordValue).editorialNextRetryAt, null);
  }
  const unknown = retryCoordinatorHarness({ httpStatus: 503, error: "https://private.example/internal?token=secret" });
  assert.equal((await unknown.run()).status, "retry");
  assert.doesNotMatch(String(unknown.row.last_error), /https|private|token|secret/);
});

test("le coordinateur de reprise conserve le snapshot écrit après la prise du créneau", async () => {
  const h = retryCoordinatorHarness();
  assert.equal((await h.run()).status, "retry");
  assert.equal(h.row.status, "draft");
  assert.deepEqual((h.row.metadata as RecordValue).editorialMediaGeneration, h.snapshot);
  assert.equal((h.row.metadata as RecordValue).editorialState, "retry");
  assert.equal(h.patches.length, 2);
});

test("le coordinateur n'écrase ni un snapshot illisible ni une action terminée concurremment", async () => {
  const unreadable = retryCoordinatorHarness({ readFailure: true });
  await assert.rejects(unreadable.run(), /metadata_read_failed/);
  assert.equal(unreadable.patches.length, 1);
  assert.deepEqual((unreadable.row.metadata as RecordValue).editorialMediaGeneration, unreadable.snapshot);
  const completed = retryCoordinatorHarness({ concurrentCompletion: true });
  assert.equal((await completed.run()).status, "contended");
  assert.equal(completed.patches.length, 1); assert.equal(completed.row.status, "pending_validation");
});

test("le coordinateur ne relance pas les médias après la perte de la mise à jour éditoriale", async () => {
  const h = retryCoordinatorHarness({ lostEditorialWrite: true, readFailure: true });
  assert.deepEqual(await h.run(), { status: "contended", actionId: "slot-1", generationStarted: true });
  assert.equal(h.patches.length, 1);
  assert.equal(h.row.status, "cancelled");
  assert.deepEqual((h.row.metadata as RecordValue).editorialMediaGeneration, h.snapshot);
});

test("le coordinateur marque uniquement l'échec sans retry comme terminal pour l'idée", async () => {
  const retry = retryCoordinatorHarness({ priorAttempts: 6 });
  assert.equal((await retry.run()).status, "retry");
  assert.equal((retry.row.metadata as RecordValue).editorialIdeaReservationTerminal, false);

  const terminal = retryCoordinatorHarness({ priorAttempts: 7 });
  assert.equal((await terminal.run()).status, "failed");
  assert.equal(terminal.row.status, "failed");
  assert.equal((terminal.row.metadata as RecordValue).editorialIdeaReservationTerminal, true);
  assert.equal((terminal.row.metadata as RecordValue).editorialNextRetryAt, null);

  const quota = retryCoordinatorHarness({ priorAttempts: 7, error: "Quota IA atteint" });
  assert.equal((await quota.run()).status, "retry");
  assert.equal((quota.row.metadata as RecordValue).editorialIdeaReservationTerminal, false);
});

test("a refused carousel stops later parts and returns a specific 422 while preserving successful images", async () => {
  const h = harness({ failedPart: 1, mediaFailureOutcome: "content_rejected" });
  const result = await h.run();
  assert.equal(result.status, 422);
  assert.equal(result.body.code, "AI_MEDIA_CONTENT_POLICY_REJECTED");
  assert.equal(h.generated.size, 1); assert.equal(h.mediaCalls.length, 2);
  assert.equal(h.textCalls.length, 0); assert.equal(h.storedAction, null);
  assert.equal(h.credits.rolledBack, 1); assert.equal(h.credits.committed, 0);
  assert.ok(h.metadata.editorialMediaGeneration);
});

test("an accepted render or paid finalization waits before reference errors and library substitution", async () => {
  for (const referencesRequired of [false, true]) for (const outcome of ["generation_failed", "finalization_failed"]) {
    const existing: Media = { id: "library-backup", kind: "image", mediaType: "image", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/backup.jpg" };
    const h = harness({ imageCount: 1, existingAssets: [existing] });
    const result = await h.run({
      automation: { useImageBank: true, preferredMediaSource: "ai_generation", studioMediaPreferencePercent: 100, planningHorizonDays: 15, validationMode: "manual", frequency: "weekly", imageRequired: true },
      generateInrAgentMedia: async () => ({ item: null, kind: "image", outcome, referencesRequired,
        errorCode: outcome === "generation_failed" ? "inr_agent_ai_media_generation_in_progress" : "inr_agent_ai_media_accept_failed" }),
    });
    assert.equal(result.status, 503);
    assert.equal(result.body.code, outcome === "generation_failed" ? "inr_agent_ai_media_generation_in_progress" : "inr_agent_ai_media_accept_failed");
    assert.equal(h.textCalls.length, 0); assert.equal(h.storedAction, null);
    assert.equal(h.credits.committed, 0); assert.equal(h.credits.rolledBack, 1);
  }
});

test("an editorial narration failure preserves required references and reports the voiceover error", async () => {
  const h = harness({ imageCount: 1 });
  const result = await h.run({ generateInrAgentMedia: async () => ({ item: null, kind: "video",
    outcome: "generation_failed", referencesRequired: true, errorCode: "ai_media_narration_unavailable:ai_media_narration_copy_unavailable" }) });
  assert.equal(result.status, 503);
  assert.equal(result.body.code, "AI_MEDIA_NARRATION_UNAVAILABLE");
  assert.match(String(result.body.error), /voix off/);
  assert.equal(h.storedAction, null);
});

test("a library backup never hides a moderation refusal", async () => {
  const existing: Media = { id: "library-backup", kind: "image", mediaType: "image", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/backup.jpg" };
  const h = harness({ imageCount: 1, existingAssets: [existing] });
  const result = await h.run({
    automation: { useImageBank: true, preferredMediaSource: "ai_generation", studioMediaPreferencePercent: 100, planningHorizonDays: 15, validationMode: "manual", frequency: "weekly", imageRequired: true },
    generateInrAgentMedia: async () => ({ item: null, kind: "image", outcome: "content_rejected", errorCode: "AI_MEDIA_CONTENT_POLICY_REJECTED" }),
  });
  assert.equal(result.status, 422); assert.equal(result.body.code, "AI_MEDIA_CONTENT_POLICY_REJECTED");
  assert.equal(h.textCalls.length, 0); assert.equal(h.storedAction, null); assert.equal(h.credits.committed, 0);
});

test("the real video fallback prepares native Portrait feed and Story fullscreen images without replay charges", async () => {
  const h = harness({ imageCount: 1, existingAssets: [{ id: "old-video", kind: "video", mediaType: "video", source: "pro_media_library", librarySource: "pro_media_library", storagePath: "account/old.mp4" }] });
  const calls: RecordValue[] = [];
  const generated = new Map<string, Media>();
  const run = () => h.run({
    automation: { useImageBank: true, preferredMediaSource: "ai_generation", studioMediaPreferencePercent: 100, planningHorizonDays: 15, validationMode: "manual", frequency: "weekly", imageRequired: true },
    automaticMediaKind: "video", requestedImageCount: 0, videoDurationSeconds: 8,
    channels: ["facebook", "instagram", "tiktok", "youtube_shorts"],
    boosterToAgentChannel: { facebook: "facebook", instagram: "instagram", tiktok: "tiktok", youtube_shorts: "youtube" },
    generateInrAgentMedia: async (args: RecordValue) => {
      calls.push(args);
      const fallback = args.kind === "video";
      const format = fallback ? args.imageFallbackFormat : args.outputFormat;
      const id = fallback
        ? `${args.generationRequestId}:image-fallback:format:${format}` : String(args.generationRequestId);
      let item = generated.get(id);
      if (!item) { item = { ...h.proMedia(`native-${format}`), ...{ width: format === "portrait" ? 1024 : 720, height: format === "portrait" ? 1280 : 1280 } }; generated.set(id, item); }
      return { item, outcome: "generated", kind: "image", ...(fallback ? { fallback: { fromKind: "video", outputFormat: format } } : {}) };
    },
  });
  assert.equal((await run()).status, 200);
  const payload = h.storedAction!.payload as RecordValue;
  const bindings = payload.imagesByChannel as Record<string, Array<Media & { width: number; height: number }>>;
  assert.equal(bindings.instagram[0].width / bindings.instagram[0].height, 4 / 5);
  assert.equal(bindings.facebook[0].id, "native-portrait");
  assert.equal(bindings.tiktok[0].width / bindings.tiktok[0].height, 9 / 16);
  assert.equal(bindings.youtube_shorts, undefined);
  assert.deepEqual(payload.autoDisabledChannels, ["youtube_shorts"]);
  assert.deepEqual((payload.mediaFormatVariants as RecordValue).defaultFormat, "portrait");
  assert.equal(generated.size, 2);
  assert.equal((await run()).status, 200);
  assert.equal(generated.size, 2, "Every retry reuses the same two native format identities");
  assert.equal(calls[0].engineSeed, calls[1].engineSeed);
});

test("the coordinator preserves the refusal code across HTTP and never schedules another identical request", async () => {
  const h = retryCoordinatorHarness({ error: "Le moteur a refusé le rendu lors de son contrôle de sécurité.", code: "AI_MEDIA_CONTENT_POLICY_REJECTED" });
  assert.equal((await h.run()).status, "failed");
  const metadata = h.row.metadata as RecordValue;
  assert.equal(metadata.editorialRetryReason, "content_policy");
  assert.equal(metadata.editorialNextRetryAt, null);
  assert.equal(metadata.editorialIdeaReservationTerminal, true);
  assert.deepEqual(metadata.editorialMediaGeneration, h.snapshot);
});

test("the coordinator stops immediately for an unreadable file and keeps the saved media snapshot", async () => {
  const h = retryCoordinatorHarness({ error: "Le fichier sélectionné est illisible.", code: INR_AGENT_MEDIA_UNREADABLE });
  assert.equal((await h.run()).status, "failed");
  const metadata = h.row.metadata as RecordValue;
  assert.equal(metadata.editorialRetryReason, INR_AGENT_MEDIA_UNREADABLE);
  assert.equal(metadata.editorialNextRetryAt, null);
  assert.equal(metadata.editorialIdeaReservationTerminal, true);
  assert.deepEqual(metadata.editorialMediaGeneration, h.snapshot);
});

test("Ghost Threads seul prépare le texte sans générer ni analyser de média", async () => {
  const h = harness({ ghostOnly: true }); const result = await h.run();
  assert.equal(result.status, 200); assert.equal(h.mediaCalls.length, 0); assert.equal(h.generated.size, 0);
  assert.equal(h.textCalls.length, 1); assert.deepEqual(h.textCalls[0].imagesForAI, []);
  assert.deepEqual(h.storedAction?.image_assets, []);
  const payload = h.storedAction?.payload as RecordValue;
  assert.deepEqual(payload.threadsPublicationSettings, { mode: "ghost" });
  assert.deepEqual(payload.mediaAssets, []); assert.equal(payload.mediaType, "none");
  assert.equal((payload.mediaAdaptationByChannel as Record<string, RecordValue>).threads.mediaType, "none");
});

test("Ghost dans une préparation mixte conserve le carrousel Facebook et désactive uniquement les médias Threads", async () => {
  const h = harness({ ghostMixed: true }); const result = await h.run();
  assert.equal(result.status, 200); assert.equal(h.generated.size, 3);
  const payload = h.storedAction?.payload as RecordValue;
  assert.deepEqual(payload.threadsPublicationSettings, { mode: "ghost" });
  assert.equal((payload.mediaAssets as unknown[]).length, 3);
  const adaptations = payload.mediaAdaptationByChannel as Record<string, RecordValue>;
  assert.equal(adaptations.facebook.mediaType, "image"); assert.equal(adaptations.threads.mediaType, "none");
});
