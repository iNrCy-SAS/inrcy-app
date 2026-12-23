import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import ts from "typescript";
import { createAiMediaRequestFingerprint } from "../../lib/aiMediaGenerationQuotaPolicy.ts";
import { buildInrAgentMediaGenerationRequest } from "../../lib/inrAgentMediaRequest.ts";
import { resolveInrAgentMediaMix } from "../../lib/inrAgentMediaMix.ts";
import { quoteAiMediaCredits } from "../../lib/aiMediaCreditsPricing.ts";
import { getAiMediaVideoFallbackEngine } from "../../lib/aiMediaVideoFallback.ts";
import { inrAgentVideoFailureNeedsRecovery } from "../../lib/inrAgentVideoPolicy.ts";
import { classifyAiMediaGenerationError, isAiMediaContentPolicyRejection } from "../../lib/aiMediaGenerationPublicErrors.ts";
import { emptyInrAgentMediaReferences, inrAgentReferencesSignature } from "../../lib/inrAgentMediaReferences.ts";
import { canReplaceFailedInrAgentVideoWithImage, isInrAgentEditorialVideoPlanningFailure, INR_AGENT_VIDEO_TECHNICAL_FAILURE } from "../../lib/inrAgentMediaFallback.ts";
import type { AiMediaInspirationImage } from "../../lib/aiMediaGenerationContracts.ts";
import { AiVideoProviderPending, isAiVideoProviderPending } from "../../lib/aiMediaPendingVideo.ts";
import { runtimeModules } from "./runtime-module-loader.mts";
import * as mediaEngines from "../../lib/inrAgentMediaEngines.ts";
import { getInrAgentLegacyMediaFingerprint } from "../../lib/inrAgentMediaLegacyFingerprint.ts";
import type { AiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";

type Job = { id: string; accountId: string; status: string; fingerprint: string; amount: number; kind: string; mediaId?: string; errorCode?: string; acceptedVideoPending?: boolean; engineSelection?: unknown; videoPlanningVersion?: unknown };
type Args = { accountId?: string; generationRequestId?: string; automaticEditorialActionId?: string; idea?: string; kind?: "image" | "video"; videoDurationSeconds?: 8; outputFormat?: "portrait" | "story"; imageFallbackFormat?: "portrait" | "story" | "square" | "landscape"; enginePolicyVersion?: 2; engineSeed?: string; allowImageFallback?: boolean; maximumCredits?: number; legacyFrozenRequest?: boolean; retainedEngine?: ReturnType<typeof mediaEngines.readInrAgentMediaEngineSelection> };
const source = readFileSync(new URL("../../lib/inrAgentMediaGeneration.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

// In-memory doubles follow the ledger contract: keys are scoped to the account,
// terminal jobs replay unchanged, completion debits once, failure releases only
// a reservation. The real orchestration, request adapter, mix and hash execute.
function harness(options: {
  kling?: typeof import("../../lib/aiVideoKlingApi.ts");
  providerFailures?: number; providerError?: string; persistThenThrow?: number; completionFailures?: number;
  providerFailure?: unknown; failureRecordingFailures?: number;
  referenceInput?: { references: ReturnType<typeof emptyInrAgentMediaReferences>; images: AiMediaInspirationImage[] };
  pendingVideo?: boolean; checkpointFailures?: number;
  acceptanceFailures?: number; registryFailures?: number; gate?: () => Promise<void>;
  reservationOutcome?: "quota_reached" | "premium_required";
  imageReservationOutcome?: "quota_reached" | "premium_required";
  creditsReady?: boolean;
  legacyStatus?: "failed" | "processing" | "completed";
  legacyOutput?: boolean;
  legacyDifferentIdea?: boolean;
  legacyBillable?: boolean;
  legacyImage?: { status: "failed" | "processing" | "completed" | "expired"; output?: boolean;
    subjectSource?: "custom" | "publication"; requestChanges?: Partial<AiMediaGenerationRequest>; errorCode?: string };
  previousJobReadFailures?: number;
  checkpointReadFailures?: number;
} = {}) {
  const jobs = new Map<string, Job>();
  const media = new Map<string, { id: string; accountId: string; media_type: string }>();
  const providerCalls: Array<{ accountId: string; request: ReturnType<typeof buildInrAgentMediaGenerationRequest>; preserveOutputComposition?: boolean; agentImageLogoFallback?: boolean }> = [];
  const reservations: Array<{ requestKey: string; quotaAmount: number; automaticEditorialActionId?: string; mediaKind?: string; metadata?: Record<string, unknown> }> = [];
  const counts = { completions: 0, failures: 0, used: 0 };
  const failures = { ...options };
  const checkpoints = new Map<string, Record<string, unknown>>();
  const terminalCheckpoints = new Set<string>();
  const checkpointCounts = { started: 0, persisted: 0, released: 0, recovered: 0, finished: 0 };
  let providerReady = false;
  let remainingCredits = 10000;
  let availableEngines: ReturnType<typeof mediaEngines.configuredInrAgentMediaEngines> = { images: ["openai"], videos: ["veo-lite"] };
  const jobById = (id: string, accountId: string) => {
    const job = [...jobs.values()].find((row) => row.id === id && row.accountId === accountId);
    assert.ok(job, "all ledger/registry operations must preserve account scope");
    return job;
  };
  const checkpointModule = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      from(table: string) {
        assert.equal(table, "ai_media_composition_checkpoints");
        const filters: Record<string, string> = {};
        return { select() { return this; }, eq(column: string, value: string) { filters[column] = value; return this; },
          async maybeSingle() {
            jobById(filters.job_id, filters.account_id);
            return { data: terminalCheckpoints.has(filters.job_id) ? { manifest_path: "scoped-job/manifest.json" } : null, error: null };
          } };
      },
    } },
    "./aiMediaCompositionRecovery.ts": {
      startPendingAiMediaVideoAnchor: async (scope: Record<string, string>) => { checkpointCounts.started++; return { ...scope, leaseToken: "lease-test" }; },
      persistAiMediaCompositionCheckpoint: async (input: Record<string, unknown>) => {
        if ((failures.checkpointFailures ?? 0) > 0) { failures.checkpointFailures!--; throw new Error("checkpoint_unavailable"); }
        jobById(String(input.jobId), String(input.accountId));
        checkpoints.set(String(input.jobId), structuredClone(input)); checkpointCounts.persisted++;
        return { accountId: input.accountId, jobId: input.jobId, leaseToken: "lease-test" };
      },
      hasAiMediaCompositionCheckpoint: async ({ accountId, jobId }: { accountId: string; jobId: string }) => {
        if ((failures.checkpointReadFailures ?? 0) > 0) { failures.checkpointReadFailures!--; throw new Error("checkpoint_read_unavailable"); }
        jobById(jobId, accountId); return checkpoints.has(jobId);
      },
      releaseAiMediaCompositionCheckpoint: async () => { checkpointCounts.released++; return true; },
      finishAiMediaCompositionCheckpoint: async ({ jobId }: { jobId: string }) => { checkpoints.delete(jobId); checkpointCounts.finished++; return true; },
      recoverNextAiMediaCompositionCheckpoint: async ({ accountId, jobId }: { accountId: string; jobId: string }) => {
        const job = jobById(jobId, accountId); checkpointCounts.recovered++;
        if (!providerReady) return { status: "retry_pending", accountId, jobId };
        const item = { id: `media-${jobId}`, accountId, media_type: "video" };
        media.set(item.id, item); job.mediaId = item.id;
        if (job.status !== "completed") { counts.used += job.amount; counts.completions++; }
        job.status = "completed"; checkpoints.delete(jobId);
        return { status: "completed", accountId, jobId, mediaId: item.id };
      },
    },
  })("lib/inrAgentMediaCheckpoint.ts");
  const deps: Record<string, unknown> = {
    "server-only": {}, "node:crypto": crypto,
    "./inrAgentMediaReferencesServer.ts": { loadInrAgentMediaReferences: async () => options.referenceInput ?? ({ references: emptyInrAgentMediaReferences(), images: [] }) },
    "./inrAgentMediaReferences.ts": { inrAgentReferencesSignature },
    "./inrAgentVideoPolicy.ts": { inrAgentVideoFailureNeedsRecovery },
    "./aiMediaGenerationPublicErrors.ts": { classifyAiMediaGenerationError, isAiMediaContentPolicyRejection },
    "./inrAgentMediaFallback.ts": { canReplaceFailedInrAgentVideoWithImage, isInrAgentEditorialVideoPlanningFailure, INR_AGENT_VIDEO_TECHNICAL_FAILURE },
    "./inrAgentMediaCheckpoint.ts": checkpointModule,
    "./aiMediaPendingVideo.ts": { isAiVideoProviderPending },
    "./aiMediaVideoFallback.ts": { getAiMediaVideoFallbackEngine },
    "./aiVideoKlingApi.ts": options.kling ?? { isKlingVideoBalanceUnavailable: () => false },
    "./inrAgentMediaEngines.ts": { ...mediaEngines, configuredInrAgentMediaEngines: () => availableEngines },
    "./inrAgentMediaLegacyFingerprint.ts": { getInrAgentLegacyMediaFingerprint },
    "./inrAgentPreviousMediaJob.ts": { getInrAgentPreviousMediaJob: async (accountId:string,requestKey:string,kind="video") => {
      if ((failures.previousJobReadFailures ?? 0) > 0) { failures.previousJobReadFailures!--; throw new Error("previous_job_unavailable"); }
      const job=jobs.get(`${accountId}:${requestKey}`);
      if (job && job.kind !== kind) return null;
      return job?{id:job.id,status:job.status,errorCode:job.errorCode||null,requestFingerprint:job.fingerprint,acceptedVideoPending:job.acceptedVideoPending,engineSelection:job.engineSelection,videoPlanningVersion:job.videoPlanningVersion}:null;
    } },
    "@/lib/aiMediaGenerationQuotaPolicy": { createAiMediaRequestFingerprint },
    "@/lib/aiMediaCreditQuoteServer": { quoteAiMediaRequest: (accountId:string,request:ReturnType<typeof buildInrAgentMediaGenerationRequest>) => {
      const quote=quoteAiMediaCredits({...request,inspirationImagesCount:request.inspirationImages.length});
      return {...quote,quoteId:crypto.createHash("sha256").update(JSON.stringify({accountId,...quote})).digest("hex")};
    } },
    "@/lib/inrAgentMediaRequest": { buildInrAgentMediaGenerationRequest },
    "@/lib/inrAgentMediaMix": { resolveInrAgentMediaMix },
    "@/lib/aiMediaQuotaPresentation": { AI_MEDIA_ADMIN_LIMIT_OVERRIDE: 10_000 },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAccountId: async () => "premium" },
    "@/lib/aiMediaVideoEntitlementServer": { getAiMediaVideoEntitlement: async () => ({ maxDurationSeconds: 24 }) },
    "@/lib/aiGeneratedMediaRegistry": {
      getPersistedGeneratedAiMediaId: async ({ accountId, jobId }: { accountId: string; jobId: string }) => {
        if ((failures.registryFailures ?? 0) > 0) { failures.registryFailures!--; throw new Error("registry_unavailable"); }
        const job = jobById(jobId, accountId);
        return job.mediaId && media.has(job.mediaId) ? job.mediaId : null;
      },
      acceptGeneratedAiMediaDraft: async ({ accountId, mediaId }: { accountId: string; mediaId: string }) => {
        if ((failures.acceptanceFailures ?? 0) > 0) { failures.acceptanceFailures!--; return null; }
        const item = media.get(mediaId);
        assert.equal(item?.accountId, accountId);
        return item;
      },
    },
    "@/lib/aiMediaGenerationQuota": {
      getAiMediaQuotaSnapshot: async()=>({creditsReady:options.creditsReady!==false,credits:{remaining:remainingCredits}}),
      reserveAiMediaGeneration: async (args: { accountId: string; requestKey: string; requestFingerprint: string; quotaAmount: number; mediaKind: string; metadata?: Record<string, unknown> }) => {
        reservations.push({ ...args });
        assert.ok(args.requestKey.length >= 8 && args.requestKey.length <= 180);
        if (options.reservationOutcome) return { outcome: options.reservationOutcome, jobId: null };
        if (args.mediaKind === "image" && options.imageReservationOutcome) return { outcome: options.imageReservationOutcome, jobId: null };
        const key = `${args.accountId}:${args.requestKey}`;
        const existing = jobs.get(key);
        if (existing) {
          if (existing.fingerprint !== args.requestFingerprint || existing.amount !== args.quotaAmount || existing.kind !== args.mediaKind) throw Object.assign(new Error("AI_MEDIA_IDEMPOTENCY_CONFLICT"),{code:"ai_media_idempotency_conflict"});
          return { outcome: "replayed", jobId: existing.id, status: existing.status };
        }
        const job = { id: `job-${jobs.size + 1}`, accountId: args.accountId, status: "reserved", fingerprint: args.requestFingerprint, amount: args.quotaAmount, kind: args.mediaKind,
          engineSelection: args.metadata?.agent_engine_selection, videoPlanningVersion: args.metadata?.agent_video_planning_version };
        jobs.set(key, job);
        return { outcome: "reserved", jobId: job.id, status: job.status };
      },
      completeAiMediaGeneration: async ({ accountId, jobId, mediaId }: { accountId: string; jobId: string; mediaId: string }) => {
        if ((failures.completionFailures ?? 0) > 0) { failures.completionFailures!--; throw new Error("completion_unavailable"); }
        const job = jobById(jobId, accountId);
        assert.equal(job.mediaId, mediaId);
        if (["failed", "expired"].includes(job.status)) throw new Error("AI_MEDIA_JOB_TERMINAL");
        if (job.status !== "completed") { counts.used += job.amount; counts.completions++; }
        job.status = "completed";
      },
      failAiMediaGeneration: async ({ accountId, jobId, errorCode }: { accountId: string; jobId: string; errorCode?: string }) => {
        if ((failures.failureRecordingFailures ?? 0) > 0) { failures.failureRecordingFailures!--; throw new Error("failure_recording_unavailable"); }
        const job = jobById(jobId, accountId);
        assert.equal(job.mediaId, undefined, "a persisted media must never release its reservation");
        job.status = "failed"; job.errorCode=errorCode; counts.failures++;
        return { status: "failed", mediaId: null };
      },
    },
    "@/lib/aiMediaGenerationServer": {
      generateAndSaveAiMedia: async (args: { accountId: string; jobId: string; request: ReturnType<typeof buildInrAgentMediaGenerationRequest>;
        onCompositionReady?: (input: Record<string, unknown>) => Promise<void> }) => {
        providerCalls.push(args);
        if (options.gate) await options.gate();
        if (options.pendingVideo && args.request.kind === "video") {
          const pendingProvider = { provider: "heygen-direct" as const, model: "heygen-video-1" as const, videoId: "accepted-render-1",
            temporaryVoiceIds: [], temporaryAvatarGroupIds: [], temporaryAssetIds: [], estimatedCostMicroUsd: 1000 };
          assert.equal(typeof args.onCompositionReady, "function", "accepted renders must have a durable receipt callback");
          await args.onCompositionReady!({ pendingProvider, providerReceiptOnly: true,
            input: { clips: [{ buffer: Buffer.alloc(0), durationSeconds: 8 }], overlays: [Buffer.alloc(0)], width: 720, height: 1280, durationSeconds: 8,
              nativeAudioMode: "dialogue", soundtrack: null, narration: null },
            metadata: { provider: "heygen-direct", video_engine: "heygen-avatar", video_finishing_requested: false } });
          jobById(args.jobId, args.accountId).acceptedVideoPending = true;
          throw new AiVideoProviderPending(pendingProvider);
        }
        if ((failures.providerFailures ?? 0) > 0) { failures.providerFailures!--; throw options.providerFailure ?? new Error(options.providerError||"provider_failed"); }
        const job = jobById(args.jobId, args.accountId);
        const item = { id: `media-${job.id}`, accountId: args.accountId, media_type: args.request.kind };
        media.set(item.id, item); job.mediaId = item.id;
        if ((failures.persistThenThrow ?? 0) > 0) { failures.persistThenThrow!--; throw new Error("signed_url_unavailable"); }
        return { item, model: "test-no-network", promptVersion: "test" };
      },
    },
  };
  const exports: { generateInrAgentMedia?: (args: Record<string, unknown>) => Promise<{ outcome: string; kind: "image" | "video"; errorCode?: string; item: { id: string } | null;
    fallback?: { fromKind: "video"; reasonCode: string; outputFormat?: string }; referencesRequired?: boolean }> } = {};
  new Function("require", "exports", compiled)((id: string) => {
    assert.ok(Object.hasOwn(deps, id), `unexpected dependency: ${id}`);
    return deps[id];
  }, exports);
  const run = (args: Args = {}) => exports.generateInrAgentMedia!({
    supabase: {}, accountId: "account-A", actorAuthUserId: "actor-A", adminUnlimited: false,
    idea: "Montrer les étapes de la rénovation d'une cuisine", theme: "realisations", kind: "image",
    generationRequestId: "target-1:signature-1:part-0", variantSeed: "target-1:part-0", ...args,
  });
  if(options.legacyStatus){
    const request=buildInrAgentMediaGenerationRequest({requestId:`inr-agent:${crypto.createHash("sha256").update("target-1:signature-1:part-0").digest("hex")}`,
      idea:options.legacyDifferentIdea?"Une autre prestation":"Montrer les étapes de la rénovation d'une cuisine",theme:"realisations",kind:"video",videoDurationSeconds:8,
      mediaMix:resolveInrAgentMediaMix({kind:"video",theme:"realisations",studioMediaPreferencePercent:0,maxVideoDurationSeconds:24,seed:"target-1:part-0"})});
    request.videoEngine="omni";
    const old:Job={id:"job-legacy",accountId:"account-A",status:options.legacyStatus,fingerprint:createAiMediaRequestFingerprint({contract:"inrcy-agent-ai-media-v1",request}),
      amount:quoteAiMediaCredits({...request,inspirationImagesCount:0}).totalCredits,kind:"video",...(options.legacyBillable?{errorCode:"ai_video_provider_billable_failure"}:{})};
    if(options.legacyOutput){old.mediaId="media-legacy";media.set(old.mediaId,{id:old.mediaId,accountId:old.accountId,media_type:"video"});}
    if(options.legacyStatus==="completed"){counts.completions=1;counts.used=old.amount;}
    jobs.set(`account-A:${request.requestId}`,old);
  }
  if (options.legacyImage) {
    const historical = buildInrAgentMediaGenerationRequest({
      requestId: `inr-agent:${crypto.createHash("sha256").update("target-1:signature-1:part-0").digest("hex")}`,
      idea: "Montrer les étapes de la rénovation d'une cuisine", theme: "realisations", kind: "image",
      mediaMix: resolveInrAgentMediaMix({ kind: "image", theme: "realisations", studioMediaPreferencePercent: 0,
        maxVideoDurationSeconds: 24, seed: "target-1:part-0" }),
    });
    Object.assign(historical, { subjectSource: options.legacyImage.subjectSource || "custom" }, options.legacyImage.requestChanges);
    const old: Job = { id: "job-legacy-image", accountId: "account-A", status: options.legacyImage.status,
      fingerprint: createAiMediaRequestFingerprint({ contract: "inrcy-agent-ai-media-v1", request: historical }),
      amount: quoteAiMediaCredits({ ...historical, inspirationImagesCount: historical.inspirationImages.length }).totalCredits,
      kind: "image", errorCode: options.legacyImage.errorCode };
    if (options.legacyImage.output) {
      old.mediaId = "media-legacy-image";
      media.set(old.mediaId, { id: old.mediaId, accountId: old.accountId, media_type: "image" });
    }
    if (old.status === "completed") { counts.completions = 1; counts.used = old.amount; }
    jobs.set(`account-A:${historical.requestId}`, old);
  }
  return { run, jobs, media, providerCalls, reservations, counts, checkpoints, checkpointCounts,
    setRemainingCredits(value: number) { remainingCredits = value; },
    setAvailableEngines(value: typeof availableEngines) { availableEngines = value; },
    finishPendingProvider() { providerReady = true; },
    failPendingProvider() {
      const job = [...jobs.values()].find(row => row.acceptedVideoPending);
      assert.ok(job); job.status = "failed"; job.errorCode = "AI_MEDIA_GENERATION_FAILED"; checkpoints.delete(job.id);
    },
    failStorageOnlyPendingProvider() {
      const job = [...jobs.values()].find(row => row.acceptedVideoPending);
      assert.ok(job); job.status = "failed"; job.errorCode = "AI_MEDIA_GENERATION_FAILED";
      job.acceptedVideoPending = false; checkpoints.delete(job.id); terminalCheckpoints.add(job.id);
    },
  };
}

test("une génération terminée est réutilisée pour la même partie sans second débit", async () => {
  const h = harness();
  const first = await h.run();
  const replay = await h.run();
  assert.equal(first.outcome, "generated"); assert.equal(replay.item?.id, first.item?.id);
  assert.equal(h.providerCalls.length, 1); assert.equal(h.jobs.size, 1); assert.equal(h.counts.used, 7);
});

test("seule la préparation avec un créneau automatique transmet le contexte d'avance", async () => {
  const manual = harness(); await manual.run();
  assert.equal(manual.reservations[0].automaticEditorialActionId,undefined);
  const automatic = harness(); const id="33333333-3333-4333-8333-333333333333";
  await automatic.run({automaticEditorialActionId:id});
  assert.equal(automatic.reservations[0].automaticEditorialActionId,id);
  assert.equal(automatic.counts.used,7);
});

test("les groupes natifs utilisent le contrôle sans recadrage et gardent un seul débit par format", async () => {
  const h = harness();
  await h.run({ generationRequestId: "native:format:portrait:part:0", outputFormat: "portrait" });
  await h.run({ generationRequestId: "native:format:story:part:0", outputFormat: "story" });
  await h.run({ generationRequestId: "native:format:portrait:part:0", outputFormat: "portrait" });
  assert.equal(h.providerCalls.length, 2);
  assert.deepEqual(h.providerCalls.map((call) => call.request.format), ["portrait", "story"]);
  assert.ok(h.providerCalls.every((call) => call.preserveOutputComposition === true));
  assert.equal(h.counts.completions, 2);
  assert.equal(h.counts.used, 14);
});

test("trois parties cohérentes gardent leurs idées distinctes et leurs propres reprises", async () => {
  const h = harness();
  const ideas = ["Cuisine : plan général de la pièce", "Même cuisine : détail du plan de travail", "Même cuisine : vue de la zone repas"];
  const items = [];
  for (let index = 0; index < 3; index++) {
    const args = { generationRequestId: `target-1:signature-1:part-${index}`, idea: ideas[index] };
    const result = await h.run(args); items.push(result.item?.id);
    assert.equal((await h.run(args)).item?.id, result.item?.id);
  }
  assert.equal(new Set(items).size, 3); assert.equal(h.providerCalls.length, 3); assert.equal(h.counts.used, 21);
  assert.deepEqual(h.providerCalls.map((call) => call.request.idea), ideas);
});

test("une reprise concurrente en cours n'appelle pas à nouveau le fournisseur", async () => {
  let release!: () => void;
  let started!: () => void;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const h = harness({ gate: async () => { started(); await wait; } });
  const first = h.run(); await entered;
  assert.equal((await h.run()).errorCode, "inr_agent_ai_media_generation_in_progress");
  release(); assert.equal((await first).outcome, "generated");
  assert.equal((await h.run()).outcome, "generated");
  assert.equal(h.providerCalls.length, 1); assert.equal(h.counts.used, 7);
});

test("un échec confirmé peut être retenté puis rejoué avec une seule consommation réussie", async () => {
  const h = harness({ providerFailures: 1 });
  assert.equal((await h.run()).outcome, "generation_failed");
  const retry = await h.run(); assert.equal(retry.outcome, "generated");
  assert.equal((await h.run()).item?.id, retry.item?.id);
  assert.equal(h.providerCalls.length, 2); assert.equal(h.jobs.size, 2);
  assert.equal(h.counts.failures, 1); assert.equal(h.counts.used, 7);
});

test("a policy refusal never creates another provider submission on repeated cron replay, including historical messages", async () => {
  const raw = "Your request was rejected by the safety system. If you believe this is an error";
  for (const kind of ["image", "video"] as const) {
    const h = harness({ providerFailures: 1, providerError: raw });
    assert.equal((await h.run({ kind })).outcome, "content_rejected");
    const job = [...h.jobs.values()][0];
    assert.equal(job.errorCode, "AI_MEDIA_CONTENT_POLICY_REJECTED");
    // Existing rows may still contain the old, truncated supplier text.
    job.errorCode = raw;
    for (let index = 0; index < 10; index++) assert.equal((await h.run({ kind })).outcome, "content_rejected");
    assert.equal(h.providerCalls.length, 1); assert.equal(h.jobs.size, 1);
    assert.equal(h.counts.failures, 1); assert.equal(h.counts.used, 0);
  }
});

test("a refused format keeps the other completed format reusable with its single debit", async () => {
  const h = harness({ providerFailures: 1, providerError: "content_policy_violation" });
  const portrait = { generationRequestId: "native:format:portrait:part:0", outputFormat: "portrait" } as const;
  const story = { generationRequestId: "native:format:story:part:0", outputFormat: "story" } as const;
  assert.equal((await h.run(portrait)).outcome, "content_rejected");
  const complete = await h.run(story);
  assert.equal(complete.outcome, "generated");
  assert.equal((await h.run(portrait)).outcome, "content_rejected");
  assert.equal((await h.run(story)).item?.id, complete.item?.id);
  assert.equal(h.providerCalls.length, 2); assert.equal(h.jobs.size, 2);
  assert.equal(h.counts.used, 7); assert.equal(h.media.size, 1);
});

test("deux reprises du même échec partagent une seule nouvelle réservation", async () => {
  let release!: () => void;
  let started!: () => void;
  let attempt = 0;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const h = harness({ providerFailures: 1, gate: async () => {
    attempt++;
    if (attempt === 2) { started(); await wait; }
  } });
  assert.equal((await h.run()).outcome, "generation_failed");
  const retry = h.run(); await entered;
  assert.equal((await h.run()).errorCode, "inr_agent_ai_media_generation_in_progress");
  release(); assert.equal((await retry).outcome, "generated");
  assert.equal(h.providerCalls.length, 2); assert.equal(h.jobs.size, 2); assert.equal(h.counts.used, 7);
});

test("les échecs persistants sont bornés à trois tentatives, jamais une clé aléatoire à chaque reprise", async () => {
  const h = harness({ providerFailures: 10 });
  for (let i = 0; i < 3; i++) assert.equal((await h.run()).outcome, "generation_failed");
  assert.equal((await h.run()).errorCode, "inr_agent_ai_media_retry_exhausted");
  assert.equal(h.providerCalls.length, 3); assert.equal(h.jobs.size, 3); assert.equal(h.counts.used, 0);
});

test("legacy editorial narration failures can recover once without replaying or charging for a second film", async () => {
  const error = "ai_media_narration_unavailable:ai_media_narration_copy_unavailable";
  const h = harness({ providerFailures: 3, providerError: error });
  const args = { kind: "video", automaticEditorialActionId: "slot", videoDurationSeconds: 8 } as const;
  for (let i = 0; i < 3; i++) await h.run(args);
  assert.equal((await h.run(args)).errorCode, "AI_MEDIA_NARRATION_UNAVAILABLE");
  assert.equal(h.providerCalls.length, 3);
  for (const job of h.jobs.values()) delete job.videoPlanningVersion;
  const recovered = await h.run(args);
  assert.equal(recovered.outcome, "generated");
  assert.equal((await h.run(args)).item?.id, recovered.item?.id);
  assert.equal(h.providerCalls.length, 4);
  assert.equal(h.counts.completions, 1);
});

test("les erreurs de complétion ou d'acceptation reprennent le même média", async () => {
  for (const options of [{ completionFailures: 1 }, { acceptanceFailures: 1 }, { persistThenThrow: 1 }]) {
    const h = harness(options);
    assert.equal((await h.run()).outcome, "finalization_failed");
    assert.equal((await h.run()).outcome, "generated");
    assert.equal(h.providerCalls.length, 1); assert.equal(h.counts.used, 7);
    assert.equal(h.counts.failures, 0); assert.equal(h.counts.completions, 1);
  }
});

test("une lecture de persistance indisponible ne libère pas le quota et ne relance pas la génération", async () => {
  const h = harness({ providerFailures: 1, registryFailures: 1 });
  assert.equal((await h.run()).errorCode, "inr_agent_ai_media_persistence_check_unavailable");
  assert.equal((await h.run()).errorCode, "inr_agent_ai_media_generation_in_progress");
  assert.equal(h.counts.failures, 0); assert.equal(h.providerCalls.length, 1);
});

test("un résultat supprimé ou un job expiré reste bloqué sans nouvel appel payant", async () => {
  for (const status of ["completed", "expired", "processing"]) {
    const h = harness(); await h.run(); h.media.clear();
    [...h.jobs.values()][0].status = status;
    const replay = await h.run();
    assert.notEqual(replay.outcome, "generated");
    assert.equal(h.providerCalls.length, 1); assert.equal(h.jobs.size, 1);
  }
});

test("la clé ne permet ni de changer l'idée silencieusement ni de récupérer le média d'un autre compte", async () => {
  const h = harness(); const first = await h.run();
  const changed = await h.run({ idea: "Une autre prestation" });
  assert.equal(changed.outcome, "generation_failed");
  assert.match(changed.errorCode || "", /idempotency_conflict/i);
  assert.equal(h.providerCalls.length, 1);
  const other = await h.run({ accountId: "account-B" });
  assert.notEqual(other.item?.id, first.item?.id); assert.equal(h.providerCalls.length, 2);
});

test("a failed Omni slot migrates once to Veo Lite while keeping a stable retry key",async()=>{
  const h=harness({legacyStatus:"failed"});
  const first=await h.run({kind:"video",videoDurationSeconds:8});
  const replay=await h.run({kind:"video",videoDurationSeconds:8});
  assert.equal(first.outcome,"generated");assert.equal(replay.item?.id,first.item?.id);
  assert.equal(h.providerCalls.length,1);assert.equal(h.providerCalls[0].request.videoEngine,"veo-lite");
  assert.equal(h.jobs.size,2);assert.equal(h.counts.completions,1);
});

test("a paid partial film or a lost video response cannot create another paid job on cron retry",async()=>{
  for(const providerError of ["ai_video_provider_billable_failure:download","ai_video_gateway_timeout","fetch failed: socket closed"]){
    const h=harness({providerFailures:1,providerError});
    await h.run({kind:"video",videoDurationSeconds:8});
    const replay=await h.run({kind:"video",videoDurationSeconds:8});
    assert.equal(replay.outcome,"finalization_failed");assert.equal(h.providerCalls.length,1);assert.equal(h.jobs.size,1);
  }
});

test("engine migration recovers old output and never resubmits running, billable or changed-content jobs",async()=>{
  const completed=harness({legacyStatus:"completed",legacyOutput:true});
  const result=await completed.run({kind:"video",videoDurationSeconds:8});
  assert.equal(result.item?.id,"media-legacy");assert.equal(completed.providerCalls.length,0);assert.equal(completed.counts.completions,1);
  for(const options of [{legacyStatus:"processing"},{legacyStatus:"failed",legacyBillable:true},{legacyStatus:"failed",legacyDifferentIdea:true}] as const){
    const h=harness(options);const blocked=await h.run({kind:"video",videoDurationSeconds:8});
    assert.notEqual(blocked.outcome,"generated");assert.equal(h.providerCalls.length,0);assert.equal(h.jobs.size,1);
  }
});

test("le clip court garde sa durée technique et réserve le devis en crédits", async () => {
  const h = harness();
  await h.run({ kind: "video", videoDurationSeconds: 8 });
  assert.equal(h.providerCalls[0].request.durationSeconds, 8);
  assert.equal(h.providerCalls[0].request.sceneMode, "single");
  const request=h.providerCalls[0].request;
  const expected=quoteAiMediaCredits({...request,inspirationImagesCount:request.inspirationImages.length}).totalCredits;
  assert.equal(h.reservations[0].quotaAmount, expected); assert.equal(h.counts.used, expected);
  const image = harness(); await image.run({ videoDurationSeconds: 8 });
  assert.equal(image.reservations[0].quotaAmount, 7);
  assert.equal(image.providerCalls[0].request.durationSeconds, null);
});

test("le portefeuille non migré bloque avant toute réservation et tout fournisseur",async()=>{
  const h=harness({creditsReady:false});
  const result=await h.run();
  assert.equal(result.errorCode,"AI_MEDIA_CREDITS_NOT_READY");
  assert.equal(h.providerCalls.length,0);assert.equal(h.reservations.length,0);
});

test("quota épuisé ou Studio indisponible ne déclenchent aucun fournisseur", async () => {
  for (const outcome of ["quota_reached", "premium_required"] as const) {
    const h = harness({ reservationOutcome: outcome });
    assert.equal((await h.run()).outcome, outcome === "quota_reached" ? "quota_reached" : "studio_unavailable");
    assert.equal(h.providerCalls.length, 0);
  }
});

test("un appel historique sans identifiant reste une nouvelle génération explicite", async () => {
  const h = harness();
  const first = await h.run({ generationRequestId: undefined });
  const second = await h.run({ generationRequestId: undefined });
  assert.notEqual(first.item?.id, second.item?.id); assert.equal(h.counts.used, 14);
});

function definiteVideoRejection(message = "Video provider unavailable") {
  return Object.assign(new Error(message), { statusCode: 503, diagnostics: { phase: "provider_submission", completedClips: 0,
    committedCostMicroUsd: 0, currentClipAssetObserved: false, callerAborted: false, providerAborted: false, deadlineExceeded: false } });
}

test("a certified failed video falls back to one image and replays that image without another video or debit", async () => {
  const h = harness({ providerFailures: 1, providerFailure: definiteVideoRejection() });
  const args = { kind: "video", videoDurationSeconds: 8, outputFormat: "story" } as const;
  const result = await h.run(args);
  assert.equal(result.outcome, "generated"); assert.equal(result.kind, "image");
  assert.deepEqual(result.fallback, { fromKind: "video", reasonCode: INR_AGENT_VIDEO_TECHNICAL_FAILURE, outputFormat: "story" });
  assert.deepEqual(h.providerCalls.map(call => call.request.kind), ["video", "image"]);
  assert.equal(h.providerCalls[1].request.format, "story");
  assert.equal(h.providerCalls[1].request.durationSeconds, null);
  const expectedKey = `inr-agent:${crypto.createHash("sha256").update("target-1:signature-1:part-0:image-fallback").digest("hex")}`;
  assert.equal(h.providerCalls[1].request.requestId, expectedKey);
  assert.equal((await h.run(args)).item?.id, result.item?.id);
  assert.equal((await h.run({ ...args, imageFallbackFormat: "story" })).item?.id, result.item?.id,
    "explicitly keeping the original format must recover the already paid legacy fallback");
  assert.equal(h.providerCalls.length, 2); assert.equal(h.jobs.size, 2); assert.equal(h.counts.used, 7);
  assert.equal([...h.jobs.values()][0].errorCode, INR_AGENT_VIDEO_TECHNICAL_FAILURE);
});

test("each confirmed local planning failure produces a usable fallback with one final debit", async () => {
  for (const message of ["ai_media_visible_copy_unavailable", "ai_video_instruction_contract_too_long:30:3474",
    "ai_media_narration_unavailable:ai_media_narration_copy_unavailable", "ai_media_narration_unavailable:ai_media_narration_unavailable"]) {
    const h = harness({ providerFailures: 1, providerFailure: Object.assign(new Error(message), { agentVideoPreflight: true }) });
    const args = { kind: "video", outputFormat: "story", automaticEditorialActionId: "slot", videoDurationSeconds: 8 } as const;
    const first = await h.run(args);
    const expectedKind = message.includes("narration") ? "video" : "image";
    assert.equal(first.kind, expectedKind); assert.equal(first.outcome, "generated");
    if (expectedKind === "video") {
      assert.equal(h.providerCalls[0].request.withNarration, true);
      assert.equal(h.providerCalls[1].request.withNarration, false);
      assert.equal(h.providerCalls[1].request.videoEngine, h.providerCalls[0].request.videoEngine);
    }
    assert.equal((await h.run(args)).item?.id, first.item?.id);
    assert.equal(h.counts.completions, 1); assert.equal(h.providerCalls.length, 2);
  }
});

test("a story video can fall back to a native portrait image with one stable reservation through two replays", async () => {
  const h = harness({ providerFailures: 1, providerFailure: definiteVideoRejection() });
  const args = { kind: "video", videoDurationSeconds: 8, outputFormat: "story", imageFallbackFormat: "portrait" } as const;
  const first = await h.run(args);
  assert.equal(first.outcome, "generated"); assert.equal(first.kind, "image");
  assert.deepEqual(first.fallback, { fromKind: "video", reasonCode: INR_AGENT_VIDEO_TECHNICAL_FAILURE, outputFormat: "portrait" });
  assert.equal(h.providerCalls[0].request.kind, "video"); assert.equal(h.providerCalls[0].request.format, "story");
  assert.equal(h.providerCalls[1].request.kind, "image"); assert.equal(h.providerCalls[1].request.format, "portrait");
  assert.equal(h.providerCalls[1].request.durationSeconds, null);
  assert.equal(h.providerCalls[1].preserveOutputComposition, true);
  const imageKey = `inr-agent:${crypto.createHash("sha256").update("target-1:signature-1:part-0:image-fallback:format:portrait").digest("hex")}`;
  assert.equal(h.providerCalls[1].request.requestId, imageKey);
  for (let index = 0; index < 2; index++) {
    const replay = await h.run(args);
    assert.equal(replay.item?.id, first.item?.id); assert.equal(replay.fallback?.outputFormat, "portrait");
  }
  const imageReservations = h.reservations.filter(reservation => reservation.requestKey === imageKey);
  assert.equal(imageReservations.length, 3);
  assert.ok(imageReservations.every(reservation => reservation.mediaKind === "image" && reservation.metadata?.output_format === "portrait"));
  assert.equal(h.providerCalls.length, 2); assert.equal(h.jobs.size, 2); assert.equal(h.counts.completions, 1); assert.equal(h.counts.used, 7);
});

test("a missing format that forbids image fallback can retry its video after a technical outage", async () => {
  const h = harness({ providerFailures: 1, providerFailure: definiteVideoRejection() });
  const args = { kind: "video", videoDurationSeconds: 8, outputFormat: "story", allowImageFallback: false } as const;
  const first = await h.run(args);
  assert.equal(first.outcome, "generation_failed"); assert.equal(first.kind, "video"); assert.equal(first.fallback, undefined);
  assert.notEqual([...h.jobs.values()][0].errorCode, INR_AGENT_VIDEO_TECHNICAL_FAILURE);
  const retry = await h.run(args);
  assert.equal(retry.outcome, "generated"); assert.equal(retry.kind, "video"); assert.equal(retry.fallback, undefined);
  assert.equal((await h.run(args)).item?.id, retry.item?.id);
  assert.deepEqual(h.providerCalls.map(call => call.request.kind), ["video", "video"]);
  assert.equal(h.jobs.size, 2); assert.equal(h.counts.completions, 1);
});

test("the image fallback preserves required references and their authorization", async () => {
  const referenceInput = { references: { ...emptyInrAgentMediaReferences(), authorized: true, animationProviderConsent: "veo-lite",
    items: [{ id: "11111111-1111-4111-8111-111111111111", name: "Notre équipe", role: "character" as const, usage: "required" as const }] },
    images: [{ mimeType: "image/jpeg" as const, data: Buffer.alloc(60, 1).toString("base64"), role: "character" as const, usage: "required" as const, characterIndex: 1 as const }] };
  const h = harness({ providerFailures: 1, providerFailure: definiteVideoRejection(), referenceInput });
  const result = await h.run({ kind: "video", videoDurationSeconds: 8 });
  assert.equal(result.outcome, "generated"); assert.equal(result.kind, "image"); assert.equal(result.referencesRequired, true);
  assert.equal(h.providerCalls.length, 2);
  assert.deepEqual(h.providerCalls[1].request.inspirationImages, h.providerCalls[0].request.inspirationImages);
  assert.equal(h.providerCalls[1].request.identityConsent, true);
  assert.equal(h.providerCalls[1].request.identityReferenceSetId, h.providerCalls[0].request.identityReferenceSetId);
});

test("a fallback image still requires its own available quota and never retries a failed failure-recording transition", async () => {
  for (const imageReservationOutcome of ["quota_reached", "premium_required"] as const) {
    const h = harness({ providerFailures: 1, providerFailure: definiteVideoRejection(), imageReservationOutcome });
    const result = await h.run({ kind: "video", videoDurationSeconds: 8 });
    assert.equal(result.kind, "image"); assert.equal(result.item, null);
    assert.equal(result.outcome, imageReservationOutcome === "quota_reached" ? "quota_reached" : "studio_unavailable");
    assert.equal(h.providerCalls.length, 1); assert.equal(h.counts.used, 0);
  }
  const uncertain = harness({ providerFailures: 1, providerFailure: definiteVideoRejection(), failureRecordingFailures: 1 });
  assert.equal((await uncertain.run({ kind: "video" })).outcome, "finalization_failed");
  assert.equal((await uncertain.run({ kind: "video" })).errorCode, "inr_agent_ai_media_generation_in_progress");
  assert.equal(uncertain.providerCalls.length, 1); assert.equal(uncertain.jobs.size, 1);
});

test("policy refusals, ambiguous responses and persisted output never start an image fallback", async () => {
  for (const providerFailure of [definiteVideoRejection("content_policy_violation"), definiteVideoRejection("fetch failed"),
    definiteVideoRejection("quota exceeded"), Object.assign(new Error("finishing failed"), { statusCode: 503 })]) {
    const h = harness({ providerFailures: 1, providerFailure });
    const result = await h.run({ kind: "video" });
    assert.equal(result.kind, "video"); assert.equal(result.fallback, undefined);
    assert.equal(h.providerCalls.length, 1); assert.equal(h.jobs.size, 1);
  }
  const persisted = harness({ persistThenThrow: 1 });
  const result = await persisted.run({ kind: "video" });
  assert.equal(result.outcome, "finalization_failed"); assert.equal(result.fallback, undefined);
  assert.equal(persisted.providerCalls.length, 1);
});

test("concurrent replays of a video fallback share the image job instead of submitting a second image", async () => {
  let release!: () => void, started!: () => void, calls = 0;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<void>(resolve => { release = resolve; });
  const h = harness({ providerFailures: 1, providerFailure: definiteVideoRejection(), gate: async () => {
    if (++calls === 2) { started(); await pending; }
  } });
  const first = h.run({ kind: "video" }); await entered;
  const replay = await h.run({ kind: "video" });
  assert.equal(replay.kind, "image"); assert.equal(replay.errorCode, "inr_agent_ai_media_generation_in_progress");
  release(); const complete = await first;
  assert.equal((await h.run({ kind: "video" })).item?.id, complete.item?.id);
  assert.equal(h.providerCalls.length, 2); assert.equal(h.jobs.size, 2); assert.equal(h.counts.used, 7);
});

test("a frozen historical HeyGen task stays reserved and recovers its original video with one final debit", async () => {
  const referenceInput = { references: { ...emptyInrAgentMediaReferences(), authorized: true,
    items: [{ id: "11111111-1111-4111-8111-111111111111", name: "Notre produit", role: "product" as const, usage: "required" as const }] },
    images: [{ mimeType: "image/jpeg" as const, data: Buffer.alloc(60, 1).toString("base64"), role: "product" as const, usage: "required" as const }] };
  const h = harness({ pendingVideo: true, referenceInput });
  h.setAvailableEngines({ images: ["openai"], videos: ["heygen-avatar"] });
  const retainedEngine=mediaEngines.readInrAgentMediaEngineSelection({version:2,imageEngine:null,videoEngine:"heygen-avatar",videoResolution:"720p",reason:"reference_video"},"video");
  assert.ok(retainedEngine);
  const args = { kind: "video", videoDurationSeconds: 8, enginePolicyVersion: 2, retainedEngine } as const;
  const first = await h.run(args);
  assert.equal(first.errorCode, "inr_agent_ai_media_generation_in_progress"); assert.equal(first.fallback, undefined);
  assert.equal(h.counts.failures, 0); assert.equal(h.counts.used, 0);
  assert.equal([...h.jobs.values()][0].status, "reserved");
  assert.equal(h.checkpoints.size, 1); assert.equal(h.checkpointCounts.released, 1);
  assert.equal(h.checkpointCounts.started, 1); assert.equal(h.providerCalls[0].request.videoEngine, "heygen-avatar");
  const pending = await h.run(args);
  assert.equal(pending.errorCode, "inr_agent_ai_media_generation_in_progress"); assert.equal(h.providerCalls.length, 1);
  h.finishPendingProvider();
  const completed = await h.run(args);
  assert.equal(completed.outcome, "generated"); assert.equal(completed.kind, "video");
  assert.equal((await h.run(args)).item?.id, completed.item?.id);
  assert.equal(h.providerCalls.length, 1); assert.equal(h.jobs.size, 1); assert.equal(h.counts.completions, 1);
  assert.equal(h.counts.used, h.reservations[0].quotaAmount);
});

test("a lost accepted-receipt acknowledgement is retried without releasing the job or submitting another render", async () => {
  const h = harness({ pendingVideo: true, checkpointFailures: 1 });
  assert.equal((await h.run({ kind: "video" })).errorCode, "inr_agent_ai_media_generation_in_progress");
  assert.equal(h.checkpoints.size, 1); assert.equal(h.providerCalls.length, 1); assert.equal(h.counts.failures, 0);
  h.finishPendingProvider();
  assert.equal((await h.run({ kind: "video" })).outcome, "generated");
  assert.equal(h.providerCalls.length, 1); assert.equal(h.counts.completions, 1);
});

test("a later failure of an already accepted render never creates another paid video or image job", async () => {
  const h = harness({ pendingVideo: true }); await h.run({ kind: "video" }); h.failPendingProvider();
  for (let index = 0; index < 3; index++) {
    const result = await h.run({ kind: "video" });
    assert.equal(result.outcome, "finalization_failed"); assert.equal(result.fallback, undefined);
  }
  assert.equal(h.providerCalls.length, 1); assert.equal(h.jobs.size, 1); assert.equal(h.counts.used, 0);
});

test("a terminal checkpoint protects a storage-only accepted receipt when job metadata has no pending marker", async () => {
  const h = harness({ pendingVideo: true }); await h.run({ kind: "video" }); h.failStorageOnlyPendingProvider();
  assert.equal([...h.jobs.values()][0].acceptedVideoPending, false);
  for (let index = 0; index < 3; index++) {
    const result = await h.run({ kind: "video" });
    assert.equal(result.outcome, "finalization_failed"); assert.equal(result.fallback, undefined);
  }
  assert.equal(h.providerCalls.length, 1); assert.equal(h.jobs.size, 1); assert.equal(h.counts.used, 0);
});

test("a version-two job freezes its selected engine through credential and wallet changes on replay", async () => {
  for (const kind of ["image", "video"] as const) {
    const h = harness();
    const args = { kind, enginePolicyVersion: 2, outputFormat: "story", videoDurationSeconds: 8 } as const;
    const first = await h.run(args);
    assert.equal(first.outcome, "generated");
    const request = h.providerCalls[0].request;
    assert.equal(kind === "image" ? request.imageEngine : request.videoEngine, kind === "image" ? "openai" : "veo-lite");
    assert.equal(request.format, "story");
    const snapshot = [...h.jobs.values()][0].engineSelection;
    assert.ok(snapshot);
    h.setRemainingCredits(0); h.setAvailableEngines({ images: [], videos: [] });
    const replay = await h.run(args);
    assert.equal(replay.outcome, "generated"); assert.equal(replay.item?.id, first.item?.id);
    assert.deepEqual([...h.jobs.values()][0].engineSelection, snapshot);
    assert.equal(h.providerCalls.length, 1); assert.equal(h.jobs.size, 1); assert.equal(h.counts.completions, 1);
  }
});

function klingFixture(t: TestContext) {
  const previous = process.env.KLING_API_KEY;
  const shared = "synthetic-shared-key";
  process.env.KLING_API_KEY = shared;
  t.after(() => {
    if (previous === undefined) delete process.env.KLING_API_KEY;
    else process.env.KLING_API_KEY = previous;
  });
  const kling = runtimeModules({
    "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => true },
  })<typeof import("../../lib/aiVideoKlingApi.ts")>("lib/aiVideoKlingApi.ts");
  async function submit(code: number, status = 429, apiKey = shared) {
    let attempts = 0;
    const client = kling.createKlingApiClient({ apiKey, fetch: async (_url, init) => {
      attempts++;
      assert.equal(init?.method, "POST");
      return Response.json({ code, data: { id: "offline-task", status: "submitted" } }, { status });
    } });
    const result = client.submitVideo({
      contents: [{ type: "prompt", text: "Offline clip" }],
      settings: { resolution: "720p", aspect_ratio: "9:16", duration: 8, audio: "native" },
      options: { external_task_id: "offline-task" },
    });
    if (code) await assert.rejects(result, { upstreamCode: code, statusCode: status, uncertain: false });
    else await result;
    assert.equal(attempts, 1);
  }
  return { kling, submit };
}

test("only confirmed Kling billing rejections on the deployment key affect routing until recovery or expiry", async t => {
  const { kling, submit } = klingFixture(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  await submit(1102, 429, "other-key");
  await submit(1101, 401);
  await submit(1302);
  assert.equal(await kling.isKlingVideoBalanceUnavailable(), false);
  await submit(1102);
  await submit(0, 200, "other-key");
  now += 30 * 60_000 - 1;
  assert.equal(await kling.isKlingVideoBalanceUnavailable(), true);
  now++;
  assert.equal(await kling.isKlingVideoBalanceUnavailable(), false);
  await submit(1101);
  assert.equal(await kling.isKlingVideoBalanceUnavailable(), true);
  await submit(0, 200);
  assert.equal(await kling.isKlingVideoBalanceUnavailable(), false);
});

const automaticVideo = { kind: "video", videoDurationSeconds: 8, enginePolicyVersion: 2, outputFormat: "story",
  automaticEditorialActionId: "slot", engineSeed: "target-4:part-0" } as const;

test("native Full HD is reserved once on a new automatic slot and never changes historical or manual choices", async () => {
  const h = harness();
  h.setAvailableEngines({ images: [], videos: ["veo"] });
  const args = { ...automaticVideo, generationRequestId: "new-slot" };
  const first = await h.run(args);
  assert.equal(first.outcome, "generated");
  assert.equal(h.reservations.length, 1);
  const chosen = mediaEngines.readInrAgentMediaEngineSelection(h.reservations[0].metadata?.agent_engine_selection, "video");
  assert.equal(chosen?.videoResolution, "1080p");
  assert.equal(h.providerCalls[0].request.videoResolution, "1080p");
  h.setAvailableEngines({ images: [], videos: ["grok-lite"] });
  assert.equal((await h.run(args)).item?.id, first.item?.id);
  assert.equal(h.providerCalls.length, 1);
  assert.equal(h.counts.completions, 1);
  h.setAvailableEngines({ images: [], videos: ["veo"] });
  const retainedEngine = mediaEngines.selectInrAgentMediaEngine({ kind: "video", seed: "original", format: "story", references: [],
    available: { images: [], videos: ["veo"] } });
  assert.ok(retainedEngine);
  await h.run({ ...args, generationRequestId: "manual", automaticEditorialActionId: undefined });
  await h.run({ ...args, generationRequestId: "frozen", legacyFrozenRequest: true });
  await h.run({ ...args, generationRequestId: "retained", retainedEngine });
  await h.run({ ...args, generationRequestId: "retained" });
  assert.deepEqual(h.providerCalls.map(call => call.request.videoResolution), ["1080p", "720p", "720p", "720p"]);
  assert.equal(h.jobs.size, 4);
  assert.equal(h.counts.used, h.reservations[0].quotaAmount * 4);
});

test("automatic product references can retain Veo at 1080p without moving another provider's references", async () => {
  const referenceInput = { references: { ...emptyInrAgentMediaReferences(), authorized: true,
    items: [{ id: "11111111-1111-4111-8111-111111111111", name: "Produit", role: "product" as const, usage: "required" as const }] },
    images: [{ mimeType: "image/jpeg" as const, data: Buffer.alloc(60, 1).toString("base64"), role: "product" as const, usage: "required" as const }] };
  for (const [seed, engine, resolution] of [
    ["account:slot-3:part-0", "grok", "720p"], ["account:slot-5:part-0", "veo", "1080p"],
  ] as const) {
    const h = harness({ referenceInput });
    h.setAvailableEngines({ images: [], videos: ["veo", "grok"] });
    assert.equal((await h.run({ ...automaticVideo, engineSeed: seed })).outcome, "generated");
    const value = h.providerCalls[0].request;
    assert.equal(value.videoEngine, engine);
    assert.equal(value.videoResolution, resolution);
    assert.equal(value.inspirationImages.length, 1);
    assert.equal(value.inspirationImages[0].role, "product");
    assert.equal(h.counts.used, quoteAiMediaCredits({ ...value, videoResolution: "720p", inspirationImagesCount: 1 }).totalCredits);
  }
});

test("a new automatic clip avoids recently rejected Kling before a single reservation, preserving price and replays", async t => {
  const { kling, submit } = klingFixture(t);
  for (const [primary, alternative, engineSeed] of [
    ["kling", "grok", "target-4:part-0"], ["kling-flash", "grok-lite", "target-3:part-0"],
    ["kling", "grok-lite", "target-1:part-0"],
  ] as const) {
    const h = harness({ kling });
    h.setAvailableEngines({ images: [], videos: [primary, alternative] });
    const original = { ...automaticVideo, engineSeed };
    const first = await h.run(original);
    assert.equal(h.providerCalls[0].request.videoEngine, primary);
    await submit(1102);
    assert.equal((await h.run(original)).item?.id, first.item?.id);
    const next = { ...original, generationRequestId: "next-slot", automaticEditorialActionId: "next-action" };
    const result = await h.run(next);
    assert.equal(result.outcome, "generated");
    const request = h.providerCalls[1].request;
    assert.deepEqual(request, { ...h.providerCalls[0].request, requestId: request.requestId, videoEngine: alternative });
    assert.ok(h.reservations.at(-1)!.quotaAmount <= h.reservations[0].quotaAmount);
    assert.equal(h.reservations.at(-1)!.automaticEditorialActionId, "next-action");
    assert.equal(mediaEngines.readInrAgentMediaEngineSelection(h.reservations.at(-1)!.metadata?.agent_engine_selection, "video")?.videoEngine, alternative);
    await submit(0, 200);
    assert.equal((await h.run(next)).item?.id, result.item?.id);
    assert.equal(h.jobs.size, 2);
    assert.equal(h.providerCalls.length, 2);
    assert.equal(h.counts.completions, 2);
  }
});

test("manual, frozen, retained, reference-bound and sole-provider choices stay intact during a Kling balance incident", async t => {
  const { kling, submit } = klingFixture(t);
  await submit(1102);
  const h = harness({ kling });
  h.setAvailableEngines({ images: [], videos: ["kling", "grok"] });
  const retainedEngine = mediaEngines.selectInrAgentMediaEngine({ kind: "video", seed: "original", format: "story", references: [],
    available: { images: [], videos: ["kling"] } });
  await h.run({ ...automaticVideo, generationRequestId: "manual", automaticEditorialActionId: undefined });
  await h.run({ ...automaticVideo, generationRequestId: "frozen", legacyFrozenRequest: true });
  await h.run({ ...automaticVideo, generationRequestId: "retained", retainedEngine });
  h.setAvailableEngines({ images: [], videos: ["kling"] });
  await h.run({ ...automaticVideo, generationRequestId: "only" });
  assert.deepEqual(h.providerCalls.map(call => call.request.videoEngine), ["kling", "kling", "kling", "kling"]);

  const referenceInput = { references: { ...emptyInrAgentMediaReferences(), authorized: true,
    items: [{ id: "11111111-1111-4111-8111-111111111111", name: "Équipe", role: "character" as const, usage: "required" as const }] },
    images: [{ mimeType: "image/jpeg" as const, data: Buffer.alloc(60, 1).toString("base64"), role: "character" as const, usage: "required" as const, characterIndex: 1 as const }] };
  const referenced = harness({ kling, referenceInput });
  referenced.setAvailableEngines({ images: [], videos: ["kling", "grok"] });
  assert.equal((await referenced.run(automaticVideo)).referencesRequired, true);
  assert.equal(referenced.providerCalls[0].request.videoEngine, "kling");
  assert.equal(referenced.providerCalls[0].request.inspirationImages.length, 1);
  assert.equal(referenced.providerCalls[0].request.identityConsent, true);

  const blocked = harness({ kling, reservationOutcome: "quota_reached" });
  blocked.setAvailableEngines({ images: [], videos: ["kling", "grok"] });
  assert.equal((await blocked.run(automaticVideo)).outcome, "quota_reached");
  assert.equal(blocked.providerCalls.length, 0);
});

test("an automatic recovery enforces its approved quote before any reservation or provider call", async () => {
  for (const kind of ["video", "image"] as const) {
    const h = harness();
    const args = { kind, automaticEditorialActionId: "approved-slot", videoDurationSeconds: 8 } as const;
    await h.run({ ...args, enginePolicyVersion: 2, maximumCredits: 0 });
    const legacy = await h.run({ ...args, maximumCredits: 0 });
    assert.equal(legacy.errorCode, "inr_agent_recovery_quote_exceeded");
    assert.equal(h.reservations.length, 0);
    assert.equal(h.providerCalls.length, 0);
    assert.equal(h.counts.used, 0);
    const funded = await h.run({ ...args, enginePolicyVersion: 2, maximumCredits: 130 });
    assert.equal(funded.outcome, "generated");
    assert.ok(h.counts.used > 0 && h.counts.used <= 130);
  }
});

test("a confirmed unusable native image switches engine within its approved budget and reuses the successful output", async () => {
  const h = harness({ providerFailures: 1, providerError: "ai_image_provider_output_invalid" });
  h.setAvailableEngines({ images: ["gemini"], videos: [] });
  const args = { kind: "image", automaticEditorialActionId: "slot", enginePolicyVersion: 2, outputFormat: "portrait", maximumCredits: 12 } as const;
  assert.equal((await h.run(args)).outcome, "generation_failed");
  h.setAvailableEngines({ images: ["gemini", "grok", "openai"], videos: [] });
  const recovered = await h.run(args);
  assert.equal(recovered.outcome, "generated");
  assert.deepEqual(h.providerCalls.map(call => call.request.imageEngine), ["gemini", "openai"]);
  assert.equal((await h.run(args)).item?.id, recovered.item?.id);
  assert.equal(h.counts.completions, 1);
  assert.equal(h.counts.used, 7);
  assert.equal(h.providerCalls.length, 2);
});

test("a lone eligible native image engine recovers an invalid frame once and reuses the saved media", async () => {
  const h = harness({ providerFailures: 1, providerError: "ai_image_provider_output_invalid" });
  h.setAvailableEngines({ images: ["gemini"], videos: [] });
  const args = { kind: "image", automaticEditorialActionId: "slot", enginePolicyVersion: 2, outputFormat: "portrait", maximumCredits: 12 } as const;
  assert.equal((await h.run(args)).outcome, "generation_failed");
  const recovered = await h.run(args);
  assert.equal(recovered.outcome, "generated");
  assert.equal((await h.run(args)).item?.id, recovered.item?.id);
  assert.deepEqual(h.providerCalls.map(call => call.request.imageEngine), ["gemini", "gemini"]);
  assert.equal(h.counts.completions, 1);
  assert.ok(h.counts.used > 0 && h.counts.used <= 12);
});

test("Omni migration recovers a pending historical composition before considering a different engine", async () => {
  const h = harness({ legacyStatus: "failed" });
  const legacy = [...h.jobs.values()][0];
  h.checkpoints.set(legacy.id, { accountId: legacy.accountId, jobId: legacy.id, acceptedComposition: true });
  const result = await h.run({ kind: "video", videoDurationSeconds: 8 });
  assert.equal(result.errorCode, "inr_agent_ai_media_generation_in_progress");
  assert.equal(h.checkpointCounts.recovered, 1);
  assert.equal(h.providerCalls.length, 0); assert.equal(h.jobs.size, 1); assert.equal(h.counts.used, 0);
});

test("Omni migration accepts its completed historical composition with one debit and no new provider submission", async () => {
  const h = harness({ legacyStatus: "failed" });
  const legacy = [...h.jobs.values()][0];
  h.checkpoints.set(legacy.id, { accountId: legacy.accountId, jobId: legacy.id, acceptedComposition: true });
  h.finishPendingProvider();
  const result = await h.run({ kind: "video", videoDurationSeconds: 8 });
  assert.equal(result.outcome, "generated"); assert.equal(result.item?.id, "media-job-legacy");
  assert.equal(h.checkpointCounts.recovered, 1);
  assert.equal(h.providerCalls.length, 0); assert.equal(h.jobs.size, 1);
  assert.equal(h.counts.completions, 1); assert.equal(h.counts.used, legacy.amount);
  assert.equal((await h.run({ kind: "video", videoDurationSeconds: 8 })).item?.id, result.item?.id);
  assert.equal(h.counts.completions, 1); assert.equal(h.providerCalls.length, 0);
});

test("Omni migration never resubmits after a failed storage-only accepted receipt or metadata-only accepted render", async () => {
  for (const storageOnly of [true, false]) {
    const h = harness({ legacyStatus: "failed" });
    const legacy = [...h.jobs.values()][0]; legacy.acceptedVideoPending = true;
    if (storageOnly) h.failStorageOnlyPendingProvider();
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await h.run({ kind: "video", videoDurationSeconds: 8 });
      assert.equal(result.errorCode, "inr_agent_ai_media_failed_job_requires_recovery");
      assert.equal(result.outcome, "finalization_failed");
    }
    assert.equal(h.providerCalls.length, 0); assert.equal(h.jobs.size, 1); assert.equal(h.counts.used, 0);
  }
});

test("Omni migration without any paid receipt remains allowed but still obeys its approved quote", async () => {
  const denied = harness({ legacyStatus: "failed" });
  assert.equal((await denied.run({ kind: "video", videoDurationSeconds: 8, maximumCredits: 0 })).errorCode, "inr_agent_recovery_quote_exceeded");
  assert.equal(denied.providerCalls.length, 0); assert.equal(denied.reservations.length, 0);
  const allowed = harness({ legacyStatus: "failed" });
  assert.equal((await allowed.run({ kind: "video", videoDurationSeconds: 8, maximumCredits: 26 })).outcome, "generated");
  assert.equal(allowed.providerCalls.length, 1); assert.equal(allowed.jobs.size, 2);
  assert.equal(allowed.counts.completions, 1); assert.ok(allowed.counts.used <= 26);
});

test("a frozen historical image reuses either attested subject source before any reservation or provider submission", async () => {
  for (const subjectSource of ["custom", "publication"] as const) {
    const h = harness({ legacyImage: { status: "completed", output: true, subjectSource } });
    const results = await Promise.all([h.run({ legacyFrozenRequest: true }), h.run({ legacyFrozenRequest: true })]);
    assert.ok(results.every(result => result.outcome === "generated" && result.item?.id === "media-legacy-image"));
    assert.equal(h.reservations.length, 0); assert.equal(h.providerCalls.length, 0);
    assert.equal(h.jobs.size, 1); assert.equal(h.counts.completions, 1); assert.equal(h.counts.used, 7);
  }
});

test("historical subject compatibility is opt-in and cannot silently replace a new preparation", async () => {
  const h = harness({ legacyImage: { status: "completed", output: true } });
  const result = await h.run();
  assert.notEqual(result.outcome, "generated"); assert.equal(result.item, null);
  assert.equal(h.providerCalls.length, 0); assert.equal(h.jobs.size, 1); assert.equal(h.counts.completions, 1);
});

test("legacy image recovery rejects a genuinely changed brief, format, text, reference role or consent", async () => {
  const reference = { mimeType: "image/jpeg" as const, data: "historical-reference-bytes", name: "Référence",
    role: "product" as const, usage: "required" as const };
  const changes: Partial<AiMediaGenerationRequest>[] = [
    { idea: "Une autre prestation" }, { format: "story" },
    { textMode: "exact", withText: true, exactText: "Prix exact : 149 €" },
    { inspirationImages: [reference] }, { inspirationImages: [{ ...reference, role: "environment" }] },
    { identityConsent: true }, { teamVideoProviderConsent: "heygen-avatar" },
  ];
  for (const requestChanges of changes) {
    const h = harness({ legacyImage: { status: "completed", output: true, requestChanges } });
    const previouslyUsed = h.counts.used;
    const result = await h.run({ legacyFrozenRequest: true });
    assert.notEqual(result.outcome, "generated"); assert.equal(result.item, null);
    assert.equal(h.providerCalls.length, 0); assert.equal(h.jobs.size, 1);
    assert.equal(h.counts.completions, 1); assert.equal(h.counts.used, previouslyUsed);
  }
});

test("a completed historical image with missing media never creates a replacement paid job", async () => {
  const h = harness({ legacyImage: { status: "completed" } });
  const result = await h.run({ legacyFrozenRequest: true });
  assert.equal(result.outcome, "finalization_failed"); assert.equal(result.item, null);
  assert.equal(h.reservations.length, 0); assert.equal(h.providerCalls.length, 0);
  assert.equal(h.jobs.size, 1); assert.equal(h.counts.completions, 1);
});

test("a terminal historical job with saved output cannot receive a free acceptance or bypass released-credit reconciliation", async () => {
  for (const status of ["failed", "expired"] as const) {
    const h = harness({ legacyImage: { status, output: true } });
    const result = await h.run({ legacyFrozenRequest: true });
    assert.equal(result.outcome, "finalization_failed"); assert.equal(result.item, null);
    assert.equal(h.reservations.length, 0); assert.equal(h.providerCalls.length, 0);
    assert.equal(h.jobs.size, 1); assert.equal(h.counts.completions, 0); assert.equal(h.counts.used, 0);
  }
});

test("a running frozen image and unavailable historical reads never justify another reservation or provider call", async () => {
  for (const options of [
    { legacyImage: { status: "processing" as const } },
    { legacyImage: { status: "completed" as const, output: true }, previousJobReadFailures: 1 },
    { legacyImage: { status: "completed" as const, output: true }, registryFailures: 1 },
  ]) {
    const h = harness(options), result = await h.run({ legacyFrozenRequest: true });
    assert.notEqual(result.outcome, "generated"); assert.equal(result.item, null);
    assert.equal(h.reservations.length, 0); assert.equal(h.providerCalls.length, 0); assert.equal(h.jobs.size, 1);
  }
});

test("historical image recovery never looks up or accepts another account's completed output", async () => {
  const h = harness({ legacyImage: { status: "completed", output: true } });
  const result = await h.run({ accountId: "account-B", legacyFrozenRequest: true });
  assert.equal(result.outcome, "generated"); assert.notEqual(result.item?.id, "media-legacy-image");
  assert.equal(h.providerCalls.length, 1); assert.equal(h.providerCalls[0].accountId, "account-B");
  assert.equal(h.reservations.length, 1); assert.equal(h.jobs.size, 2);
  const original = [...h.jobs.values()].find(job => job.accountId === "account-A");
  assert.equal(original?.status, "completed"); assert.equal(original?.mediaId, "media-legacy-image");
});

test("an attested failed legacy logo creates one deterministic local-logo recovery and reuses its single successful debit", async () => {
  for (const subjectSource of ["custom", "publication"] as const) for (const errorCode of ["ai_media_logo_no_safe_placement", "AI_MEDIA_LOGO_NO_SAFE_PLACEMENT"]) {
    const h = harness({ legacyImage: { status: "failed", errorCode, subjectSource } });
    const result = await h.run({ legacyFrozenRequest: true });
    assert.equal(result.outcome, "generated"); assert.ok(result.item);
    assert.equal((await h.run({ legacyFrozenRequest: true })).item?.id, result.item.id);
    assert.equal((await h.run({ legacyFrozenRequest: true })).item?.id, result.item.id);
    const old = [...h.jobs.values()].find(job => job.id === "job-legacy-image");
    const baseKey = `inr-agent:${crypto.createHash("sha256").update("target-1:signature-1:part-0").digest("hex")}`;
    assert.equal(old?.status, "failed");
    assert.ok(h.reservations.every(reservation => reservation.requestKey === `${baseKey}:logo-recovery-v1:job-legacy-image`));
    assert.equal(h.jobs.size, 2); assert.equal(h.providerCalls.length, 1);
    assert.equal(h.providerCalls[0].agentImageLogoFallback, true);
    assert.equal(h.counts.completions, 1); assert.equal(h.counts.used, 7);
  }
});

test("concurrent retries of the same failed historical logo share one new job and cannot submit the provider twice", async () => {
  let release!: () => void, entered!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const h = harness({ legacyImage: { status: "failed", errorCode: "ai_media_logo_no_safe_placement" },
    gate: async () => { entered(); await paused; } });
  const first = h.run({ legacyFrozenRequest: true });
  try {
    assert.equal(await Promise.race([started.then(() => true), first.then(() => false)]), true, "the first recovery must reach its single provider call");
    const concurrent = await h.run({ legacyFrozenRequest: true });
    assert.notEqual(concurrent.outcome, "generated");
    assert.equal(h.providerCalls.length, 1); assert.equal(h.jobs.size, 2);
  } finally { release(); }
  const result = await first;
  assert.equal(result.outcome, "generated");
  assert.equal((await h.run({ legacyFrozenRequest: true })).item?.id, result.item?.id);
  assert.equal(new Set(h.reservations.map(reservation => reservation.requestKey)).size, 1);
  assert.equal(h.providerCalls.length, 1); assert.equal(h.counts.completions, 1); assert.equal(h.counts.used, 7);
});

test("legacy logo recovery waits for an existing paid checkpoint and treats an unavailable checkpoint read as uncertainty", async () => {
  for (const unavailable of [false, true]) {
    const h = harness({ legacyImage: { status: "failed", errorCode: "ai_media_logo_no_safe_placement" },
      checkpointReadFailures: unavailable ? 1 : 0 });
    if (!unavailable) h.checkpoints.set("job-legacy-image", { accountId: "account-A", jobId: "job-legacy-image", acceptedComposition: true });
    const result = await h.run({ legacyFrozenRequest: true });
    assert.notEqual(result.outcome, "generated"); assert.equal(result.item, null);
    assert.equal(h.reservations.length, 0); assert.equal(h.providerCalls.length, 0);
    assert.equal(h.jobs.size, 1); assert.equal(h.counts.completions, 0); assert.equal(h.counts.used, 0);
  }
});

test("repeated cron passes cannot reset the bounded failed-logo recovery chain or reuse a returned credit twice", async () => {
  const h = harness({ legacyImage: { status: "failed", errorCode: "ai_media_logo_no_safe_placement" },
    providerFailures: 20, providerError: "ai_media_logo_no_safe_placement" });
  for (let pass = 0; pass < 8; pass++) {
    const result = await h.run({ legacyFrozenRequest: true });
    assert.notEqual(result.outcome, "generated");
  }
  assert.equal(h.providerCalls.length, 3); assert.equal(h.jobs.size, 4);
  assert.equal(new Set(h.reservations.map(reservation => reservation.requestKey)).size, 3);
  assert.equal(h.counts.completions, 0); assert.equal(h.counts.used, 0);
  assert.ok([...h.jobs.values()].every(job => job.status === "failed"));
});

test("failed-logo recovery still requires its approved credit cap while completed historical media needs no new quote reservation", async () => {
  const failed = harness({ legacyImage: { status: "failed", errorCode: "ai_media_logo_no_safe_placement" } });
  const denied = await failed.run({ legacyFrozenRequest: true, maximumCredits: 0 });
  assert.equal(denied.outcome, "quota_reached"); assert.equal(denied.errorCode, "inr_agent_recovery_quote_exceeded");
  assert.equal(failed.providerCalls.length, 0); assert.equal(failed.reservations.length, 0); assert.equal(failed.jobs.size, 1);
  const completed = harness({ legacyImage: { status: "completed", output: true } });
  assert.equal((await completed.run({ legacyFrozenRequest: true, maximumCredits: 0 })).item?.id, "media-legacy-image");
  assert.equal(completed.providerCalls.length, 0); assert.equal(completed.reservations.length, 0);
  assert.equal(completed.counts.completions, 1); assert.equal(completed.counts.used, 7);
});
