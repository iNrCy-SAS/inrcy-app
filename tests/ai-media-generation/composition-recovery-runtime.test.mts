import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import type * as Recovery from "../../lib/aiMediaCompositionRecovery.ts";
import * as soundtrackCatalog from "../../lib/aiMediaSoundtrackCatalog.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import * as pending from "../../lib/aiMediaPendingVideo.ts";
import type * as Preparation from "../../lib/aiVideoHeygenPreparation.ts";
import type * as HeygenApi from "../../lib/aiVideoHeygenApi.ts";
import { HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD } from "../../lib/aiMediaHeygenBilling.ts";

const accountId = "11111111-1111-4111-8111-111111111111", jobId = "22222222-2222-4222-8222-222222222222", authUserId = "33333333-3333-4333-8333-333333333333";
function harness(options: { uploadFails?: boolean; corruptAsset?: boolean; leaseLost?: boolean; composeFails?: string; cleanupRows?: Array<{storage_bucket:string;storage_path:string}>; providerState?: "processing" | "completed" | "failed"; voiceState?: "ACTIVE" | "PENDING" | "FAILED"; supplierCommitFailsOnce?: boolean; preparationAcceptedWriteFails?: boolean; providerDuration?: number; providerStatusFails?: boolean; receiptWriteFails?: boolean; receiptWriteLostAck?: boolean; receiptCasConflict?: boolean; readyLostAck?: boolean; bucketFails?: boolean; heygenFetch?: typeof fetch } = {}) {
  const objects = new Map<string, Buffer>();
  const events: string[] = [];
  const supplierCosts: Array<{reservationId:string;cost:number}> = [];
  const warnings: unknown[][] = [];
  const removed: Array<{bucket:string;paths:string[]}> = [];
  let record: Record<string, unknown> | undefined;
  let composed: Recovery.AiMediaCompositionInput | undefined;
  const composeCalls: Recovery.AiMediaCompositionInput[] = [];
  let composedSoundtrack: Buffer | undefined;
  let savedMetadata: Record<string, unknown> | undefined;
  let completedMetadata: Record<string, unknown> | undefined;
  const failures: Array<{ errorCode?: string; errorMessage?: string; metadata?: Record<string, unknown> }> = [];
  let savedMedia: { buffer: Buffer } | undefined;
  const job: Record<string,unknown> = {id:jobId,account_id:accountId,actor_auth_user_id:authUserId,status:"processing",metadata:{format:"story"}};
  let casConflictRemaining=options.receiptCasConflict===true, receiptAckRemaining=options.receiptWriteLostAck===true,readyAckRemaining=options.readyLostAck===true;
  let supplierCommitFailure = options.supplierCommitFailsOnce === true;
  const runtimeModule = { exports: {} };
  const projectAudio: { resolveEpidemicAudio?: (args: Record<string, unknown>) => Promise<Recovery.AiMediaCompositionInput["soundtrack"]> } = {};
  const supabaseAdmin = {
    from: (table: string) => {
      let patch: Record<string,unknown> | undefined;
      const filters: Array<[string,unknown]> = [];
      const query = { select: () => query, update: (value: Record<string,unknown>) => { patch = value; return query; },
        eq: (column: string, value: unknown) => { filters.push([column,value]); return query; },
        is: (column:string,value:unknown)=>{filters.push([column,value]);return query;},
        in: (column:string,values:unknown[])=>{filters.push([column,values]);return query;},
        lte: () => query, gt: () => query, lt: () => query,
        maybeSingle: async () => {
          if (table === "ai_media_generation_jobs") {
            if(filters.some(([key,value])=>Array.isArray(value)?!value.includes(job[key]):key==="metadata"&&typeof value==="string"?JSON.stringify(job[key])!==value:job[key]!==value))return {data:null,error:null};
            if(patch){
              events.push("receipt-cas");
              if(options.receiptWriteFails)return {data:null,error:new Error("receipt unavailable")};
              if(casConflictRemaining){casConflictRemaining=false;job.metadata={...(job.metadata as Record<string,unknown>),concurrent:"preserved"};return {data:null,error:null};}
              Object.assign(job,patch);
              if(receiptAckRemaining){receiptAckRemaining=false;return {data:null,error:new Error("lost receipt acknowledgement")};}
            }
            return {data:{...job},error:null};
          }
          if (!record || filters.some(([key,value]) => record![key] !== value)) return { data: null, error: null };
          if (patch) Object.assign(record,patch);
          return { data: {...record}, error: null };
        },
        then: (resolve: (value: unknown) => unknown) => query.maybeSingle().then(resolve),
      }; return query;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      events.push(name);
      if(name==="start_ai_media_composition_checkpoint_v2"){
        if(args.p_actor_auth_user_id!==authUserId||args.p_account_id!==accountId||args.p_job_id!==jobId)return {data:null,error:new Error("scope conflict")};
        if(record&&record.lease_token!==args.p_lease_token)return {data:null,error:new Error("lease conflict")};
        record ||= {account_id:accountId,job_id:jobId,actor_auth_user_id:authUserId,lease_token:args.p_lease_token,storage_bucket:"inrcy-ai-composition",state:"uploading",attempts:0};
      }
      if(name==="ready_ai_media_composition_checkpoint"){
        record!.manifest_path=args.p_manifest_path;record!.state="ready";
        if(readyAckRemaining){readyAckRemaining=false;return {data:null,error:new Error("lost ready acknowledgement")};}
      }
      if (name === "abandon_ai_media_composition_checkpoint") {
        if (!record || record.state !== "uploading" || record.account_id !== args.p_account_id || record.job_id !== args.p_job_id || record.lease_token !== args.p_lease_token) return {data:false,error:null};
        record.state = "failed"; return {data:true,error:null};
      }
      if (name === "claim_ai_media_composition_checkpoint_v2") { if (record) record.attempts = Number(record.attempts) + 1; return { data: record ? [{...record}] : [], error: null }; }
      if (name === "list_expired_ai_media_composition_objects_v2") return { data: options.cleanupRows || [], error: null };
      if (name === "assert_ai_media_composition_lease" && options.leaseLost) return { data: null, error: new Error("lease conflict") };
      return { data: true, error: null };
    },
    storage: {
      getBucket: async () => ({data:options.bucketFails?null:{public:false},error:options.bucketFails?new Error("bucket unavailable"):null}),
      from: (bucket: string) => ({
        upload: async (storagePath: string, buffer: Buffer, settings:{contentType:string}) => {
          if (options.preparationAcceptedWriteFails && storagePath.endsWith("heygen-preparation.json") && JSON.parse(buffer.toString()).state === "submitted") return {error:new Error("lost private receipt")};
          if (options.uploadFails) return { error: { code: "InvalidMimeType", statusCode: "415", message: "SECRET URL https://private.invalid?token=secret" } };
          // Mirror the production media bucket that rejects WAV and JSON.
          const allowed = bucket === "inrcy-ai-composition"
            ? ["video/mp4","image/png","audio/wav","audio/mpeg","audio/ogg","audio/aac","application/json"]
            : ["video/mp4","image/png","audio/mpeg"];
          if (!allowed.includes(settings.contentType)) return { error: { code: "InvalidMimeType" } };
          objects.set(`${bucket}:${storagePath}`, Buffer.from(buffer));
          return { error: null };
        },
        download: async (storagePath: string) => {
          const buffer = options.corruptAsset && storagePath.endsWith(".mp4") ? Buffer.from("corrupt") : objects.get(`${bucket}:${storagePath}`);
          return { data: buffer ? new Blob([Uint8Array.from(buffer).buffer]) : null, error: buffer ? null : new Error("missing") };
        },
        remove: async (paths:string[]) => { if(!options.cleanupRows)throw new Error("unexpected_immediate_delete");removed.push({bucket,paths});return {error:null}; },
      }),
    },
  };
  const loadProvider = runtimeModules({ "@/lib/aiGatewayAccountGuard": {
      commitAiGatewayAccountAttempt: async (args:{reservation:{id:string}|null;actualCostMicroUsd:number}) => {
        events.push("supplier-commit"); if (supplierCommitFailure) { supplierCommitFailure = false; throw new Error("temporary Redis outage"); }
        if(args.reservation)supplierCosts.push({reservationId:args.reservation.id,cost:args.actualCostMicroUsd});
      }, rollbackAiGatewayAccountAttempt: async () => { events.push("supplier-rollback"); },
    } });
  const realApi = loadProvider<typeof HeygenApi>("lib/aiVideoHeygenApi.ts");
  const stubs: Record<string, unknown> = {
    sharp: () => ({ png() { return this; }, toBuffer: async () => Buffer.from("transparent-silent-recovery-overlay") }),
    "./aiMediaPendingVideo.ts": pending,
    "./aiVideoHeygenPreparation.ts": loadProvider<typeof Preparation>("lib/aiVideoHeygenPreparation.ts"),
    "./aiVideoHeygenApi.ts": options.heygenFetch ? { createHeygenApiClient: (args: { apiKey: string }) => realApi.createHeygenApiClient({ ...args, fetch: options.heygenFetch }) } : { createHeygenApiClient: () => ({
      getVoiceStatus: async (id: string) => { events.push(`voice-get:${id}`); return options.voiceState || "PENDING"; },
      submitVideo: async () => { events.push("provider-submit");
        const prepared = [...objects.entries()].find(([path]) => path.endsWith("heygen-preparation.json"));
        assert.equal(JSON.parse(prepared![1].toString()).state, "submitting"); return "prepared-video"; },
      getVideo: async (id: string) => { events.push(`provider-get:${id}`); if (options.providerStatusFails) throw new Error("private upstream transport"); return { id, status: options.providerState || "processing", durationSeconds: options.providerDuration ?? 8, videoUrl: "https://resource2.heygen.ai/paid.mp4" }; },
      getCinematicVideo: async (id: string) => { events.push(`cinematic-get:${id}`); if (options.providerStatusFails) throw new Error("private upstream transport"); return { id, status: options.providerState || "processing", durationSeconds: options.providerDuration ?? 8, videoUrl: "https://resource2.heygen.ai/paid.mp4", width:768, height:1344 }; },
      downloadVideo: async () => { events.push("provider-download"); return Buffer.from("paid-heygen-mp4"); },
    }) },
    "./aiVideoProviderHeygen.ts": { cleanupHeygenTemporaryResources: async () => { events.push("provider-cleanup"); } },
    "@/lib/aiGatewayAccountGuard": { rollbackAiGatewayAccountAttempt: async () => { events.push("supplier-rollback"); } },
    "server-only": {}, "@/lib/supabaseAdmin": { supabaseAdmin },
    "@/lib/aiMediaGeneratedVideo": { composeOriginalAiVideo: async (input: Recovery.AiMediaCompositionInput) => {
      events.push("compose"); composed = input; composeCalls.push(input);
      if (options.composeFails) throw new Error(options.composeFails);
      if (input.soundtrack) composedSoundtrack = readFileSync(input.soundtrack.absolutePath);
      return { kind: "video", buffer: Buffer.from("recovered-mp4"), extension: "mp4", mimeType: "video/mp4", width: input.width, height: input.height, durationSeconds: input.durationSeconds };
    } },
    "@/lib/aiGeneratedMediaRegistry": {
      getExistingGeneratedAiMedia: async () => null,
      saveGeneratedAiMediaDraft: async (args: { metadata: Record<string, unknown>; media: { buffer: Buffer } }) => { events.push("save"); savedMetadata = args.metadata; savedMedia = args.media; return { id: "recovered-media" }; },
    },
    "@/lib/aiMediaGenerationQuota": {
      completeAiMediaGeneration: async (args: { metadata?: Record<string, unknown> }) => { events.push("complete"); completedMetadata = args.metadata; }, expireAiMediaGenerationReservations: async () => { events.push("expire"); },
      failAiMediaGeneration: async (args: { errorCode?: string; errorMessage?: string; metadata?: Record<string, unknown> }) => { events.push("fail"); failures.push(args); },
    },
    "@/lib/aiMediaSoundtrackCatalog": soundtrackCatalog,
    get "@/lib/aiMediaGenerationSoundtracks"() {
      return runtimeModules({ "@/lib/epidemicAudio": projectAudio })("lib/aiMediaGenerationSoundtracks.ts");
    },
    "@/lib/aiMediaVideoLocalQa": { inspectAiMediaVideoBufferLocally: async () => ({ status: "ok", advisories: [] }) },
  };
  const source = readFileSync(new URL("../../lib/aiMediaCompositionRecovery.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const nativeRequire = createRequire(import.meta.url);
  vm.runInNewContext(`(function(require,module,exports){${js}\n})`, { Buffer, Error, process: { cwd: process.cwd, env: { HEYGEN_API_KEY: "synthetic-key" } }, console: {...console,warn:(...args:unknown[])=>warnings.push(args)} })((id: string) => {
    if (id.startsWith("node:")) return nativeRequire(id);
    if (!(id in stubs)) throw new Error(`Unexpected dependency (provider imports forbidden): ${id}`);
    return stubs[id];
  }, runtimeModule, runtimeModule.exports);
  return { runtime: runtimeModule.exports as typeof Recovery, projectAudio, job, objects, events, supplierCosts, warnings, removed, composeCalls, failures, get record(){return record;}, get composed() { return composed; }, get composedSoundtrack(){return composedSoundtrack;}, get metadata() { return savedMetadata; }, get media() { return savedMedia; }, get completedMetadata() { return completedMetadata; } };
}
const input: Recovery.AiMediaCompositionInput = {
  clips: [{ buffer: Buffer.from("paid-video-bytes"), durationSeconds: 8 }], overlays: [Buffer.from("rendered-overlay")],
  width: 1080, height: 1920, durationSeconds: 8, nativeAudioMode: "mute",
  narration: { buffer: Buffer.from("already-paid-audio"), extension: "wav", mimeType: "audio/wav", model: "tts", voice: "Kore" },
};
const heygenTask = { provider: "heygen-direct", model: "heygen-avatar-iv", videoId: "accepted-video", temporaryVoiceIds: ["voice-1"],
  temporaryAvatarGroupIds: ["group-1"], temporaryAssetIds: ["asset-1"], estimatedCostMicroUsd: 640_000 } as const;
const pendingTask = () => ({ ...heygenTask, temporaryVoiceIds: [...heygenTask.temporaryVoiceIds],
  temporaryAvatarGroupIds: [...heygenTask.temporaryAvatarGroupIds], temporaryAssetIds: [...heygenTask.temporaryAssetIds] });
async function saveHeygenCheckpoint(h: ReturnType<typeof harness>, durationSeconds = 8) {
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId,
    input: { ...input, durationSeconds, clips: [{ buffer: Buffer.alloc(0), durationSeconds }], nativeAudioMode: "dialogue", narration: null },
    pendingProvider: pendingTask(), metadata: { provider: "heygen-direct", video_engine: "heygen-avatar", prompt: "private brief" } });
}
function voicePreparationFixture(): Preparation.HeygenPreparedVideo {
  const key = "inrcy-" + "a".repeat(40);
  return { version: 1, accountId, jobId, createdAt: Date.now(), state: "waiting", idempotencyKey: key, reservation: null,
    input: { title: key, resolution: "1080p", aspect_ratio: "9:16", scenes: [{ type: "avatar_video", input: { type: "avatar", avatar_id: "avatar-1",
      background: { type: "image", source: { type: "asset_id", asset_id: "asset-1" } }, remove_background: true,
      script: "Un texte strictement privé pour la voix d’origine.", voice_id: "voice-1" } }] } };
}
async function saveVoicePreparation(h: ReturnType<typeof harness>) {
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId,
    input: { ...input, nativeAudioMode: "dialogue", narration: null },
    pendingProvider: { ...pendingTask(), videoId: "voice-preparation", stage: "voice_preparation", preparedVoice: true },
    providerPreparation: voicePreparationFixture(), providerReceiptOnly: true,
    metadata: { provider: "heygen-direct", video_engine: "heygen-avatar", video_finishing_requested: false } });
}
async function saveCinematicVoicePreparation(h: ReturnType<typeof harness>, options: { temporaryVoiceIds?: string[]; createdAt?: number } = {}) {
  const key="inrcy-"+"b".repeat(40);
  const task:pending.AiMediaPendingVideo={provider:"heygen-direct",model:"heygen-cinematic-avatar",videoId:"voice-preparation",stage:"voice_preparation",preparedVoice:true,
    temporaryVoiceIds:options.temporaryVoiceIds ?? ["clone-private"],temporaryAvatarGroupIds:["group-private"],temporaryAssetIds:["photo-private"],estimatedCostMicroUsd:4_000_000};
  const preparation:Preparation.HeygenPreparedCinematicAvatarVideo={version:2,kind:"cinematic_avatar",accountId,jobId,createdAt:options.createdAt ?? Date.now(),state:"waiting",idempotencyKey:key,
    reservation:{id:"same-cinematic-reservation",accountId,state:"reserved",estimatedInputTokens:0,reservedOutputTokens:0,estimatedCostMicroUsd:task.estimatedCostMicroUsd,windowIds:{day:"2026-12-10",month:"2026-12"}},
    input:{type:"cinematic_avatar",model:"heygen_video_1",title:key,prompt:"Private character says the selected words in the original shop.",avatar_id:["look-private"],aspect_ratio:"16:9",resolution:"720p",duration:10},
    voiceBindings:[{groupId:"group-private",lookId:"look-private",voiceId:"clone-private"}]};
  await h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,input:{...input,durationSeconds:10,clips:[{buffer:Buffer.alloc(0),durationSeconds:10}],nativeAudioMode:"dialogue",narration:null},
    pendingProvider:task,providerPreparation:preparation,providerReceiptOnly:true,metadata:{provider:"heygen-direct",video_engine:"heygen-avatar",video_finishing_requested:false}});
  return preparation;
}

test("worker uses the real HeyGen client to poll the same clone bind its avatar and submit Cinematic exactly once",async()=>{
  const calls:string[]=[],posts:unknown[]=[];
  let voiceActive=false;
  const heygenFetch:typeof fetch=async(url,init)=>{
    const path=new URL(String(url)).pathname,method=init?.method||"GET";
    calls.push(method+" "+path);
    if(path==="/v3/models/audio/voices/clone-private"&&method==="GET")return Response.json({data:{status:voiceActive?"ACTIVE":"PENDING"}});
    if(path==="/v3/avatars/group-private"){
      if(method==="PATCH")assert.deepEqual(JSON.parse(String(init?.body)),{default_voice_id:"clone-private"});
      else assert.equal(method,"GET");
      return Response.json({data:{id:"group-private",default_voice_id:"clone-private"}});
    }
    if(path==="/v3/videos"&&method==="POST"){
      posts.push(JSON.parse(String(init?.body)));return Response.json({data:{video_id:"native-cinematic"}});
    }
    if(path==="/v3/videos/native-cinematic"&&method==="GET")return Response.json({data:{id:"native-cinematic",status:"processing"}});
    assert.fail("Unexpected HeyGen request: "+method+" "+path);
  };
  const h=harness({heygenFetch}),preparation=await saveCinematicVoicePreparation(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
  assert.deepEqual(calls,["GET /v3/models/audio/voices/clone-private"]);assert.equal(posts.length,0);
  voiceActive=true;
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
  assert.deepEqual(calls,["GET /v3/models/audio/voices/clone-private","GET /v3/models/audio/voices/clone-private","PATCH /v3/avatars/group-private","GET /v3/avatars/group-private","POST /v3/videos","GET /v3/videos/native-cinematic"]);
  assert.deepEqual(posts,[preparation.input]);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
  assert.equal(calls.at(-1),"GET /v3/videos/native-cinematic");assert.equal(posts.length,1);
  assert.equal(h.failures.length,0);assert.ok(!h.events.includes("provider-cleanup"));
});

test("worker waits for a new ACTIVE clone to propagate then reuses the exact binding key and submits Cinematic once",async()=>{
  const calls:string[]=[],bindingKeys:string[]=[],posts:unknown[]=[];
  let boundVoice="previous-voice",bindingReadBack=false;
  const heygenFetch:typeof fetch=async(url,init)=>{
    const path=new URL(String(url)).pathname,method=init?.method||"GET";calls.push(method+" "+path);
    // preview_audio_url is optional: ACTIVE alone is sufficient to try binding.
    if(path==="/v3/models/audio/voices/clone-private"&&method==="GET")return Response.json({data:{status:"ACTIVE"}});
    if(path==="/v3/avatars/group-private"&&method==="PATCH"){
      assert.deepEqual(JSON.parse(String(init?.body)),{default_voice_id:"clone-private"});
      bindingKeys.push(new Headers(init?.headers).get("Idempotency-Key")||"");
      if(bindingKeys.length===1)return Response.json({error:{code:"invalid_parameter",message:"Invalid default_voice_id: 'clone-private'. Voice not found."}},{status:400});
      boundVoice="clone-private";return Response.json({data:{id:"group-private",default_voice_id:boundVoice}});
    }
    if(path==="/v3/avatars/group-private"&&method==="GET"){
      assert.equal(boundVoice,"clone-private");bindingReadBack=true;
      return Response.json({data:{id:"group-private",default_voice_id:boundVoice}});
    }
    if(path==="/v3/videos"&&method==="POST"){
      assert.equal(boundVoice,"clone-private");assert.equal(bindingReadBack,true);
      const body=JSON.parse(String(init?.body));assert.deepEqual(body.avatar_id,["look-private"]);
      posts.push(body);return Response.json({data:{video_id:"native-cinematic"}});
    }
    if(path==="/v3/videos/native-cinematic"&&method==="GET")return Response.json({data:{id:"native-cinematic",status:"processing"}});
    assert.fail("Unexpected HeyGen request: "+method+" "+path);
  };
  const h=harness({heygenFetch}),preparation=await saveCinematicVoicePreparation(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
  assert.equal(h.failures.length,0);assert.deepEqual(h.supplierCosts,[]);assert.equal(posts.length,0);
  assert.ok(!h.events.includes("provider-cleanup"));
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
  assert.deepEqual(bindingKeys,[preparation.idempotencyKey+"-voice-0",preparation.idempotencyKey+"-voice-0"]);
  assert.deepEqual(posts,[preparation.input]);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");assert.equal(posts.length,1);
  assert.equal(h.failures.length,0);assert.equal(calls.filter(call=>call==="GET /v3/models/audio/voices/clone-private").length,2);
  assert.equal(calls.filter(call=>call==="GET /v3/avatars/group-private").length,1);
  assert.ok(!calls.some(call=>/^POST \/v3\/(?:models\/audio\/voices|avatars|assets)$/.test(call)));
});

test("the propagation exception never retries other errors an older preparation or an untracked voice",async()=>{
  for(const failure of [
    {status:403,code:"invalid_parameter",message:"Invalid default_voice_id: 'clone-private'. Voice not found."},
    {status:400,code:"another_error",message:"Invalid default_voice_id: 'clone-private'. Voice not found."},
    {status:400,code:"invalid_parameter",message:"Invalid default_voice_id: 'different-voice'. Voice not found."},
    {status:400,code:"invalid_parameter",message:"Invalid default_voice_id: 'clone-private'. Permission denied."},
    {status:400,code:"invalid_parameter",message:"Invalid default_voice_id: 'clone-private'. Voice not found.",untracked:true},
    {status:400,code:"invalid_parameter",message:"Invalid default_voice_id: 'clone-private'. Voice not found.",expired:true},
    {status:404,code:"invalid_parameter",message:"Invalid default_voice_id: 'clone-private'. Voice not found.",lookup:true},
  ]){
    const calls:string[]=[];
    const heygenFetch:typeof fetch=async(url,init)=>{
      const path=new URL(String(url)).pathname,method=init?.method||"GET";calls.push(method+" "+path);
      if(path==="/v3/models/audio/voices/clone-private"&&method==="GET"&&!failure.lookup)return Response.json({data:{status:"ACTIVE"}});
      if(path==="/v3/avatars/group-private"&&method==="PATCH"||failure.lookup&&path==="/v3/models/audio/voices/clone-private")return Response.json({error:{code:failure.code,message:failure.message}},{status:failure.status});
      assert.fail("Unexpected HeyGen request: "+method+" "+path);
    };
    const h=harness({heygenFetch});await saveCinematicVoicePreparation(h,{...(failure.untracked?{temporaryVoiceIds:[]}:{}),...(failure.expired?{createdAt:Date.now()-121_000}:{})});
    assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"failed");
    assert.equal(h.failures.length,1);assert.equal(h.failures[0].metadata?.provider_failure_code,"voice_binding_failed");
    assert.ok(!calls.includes("POST /v3/videos"));assert.equal(h.events.filter(event=>event==="provider-cleanup").length,1);
  }
});

test("worker persists distinct real-client lookup PATCH and readback failures without raw provider data",async()=>{
  for(const failure of [
    {operation:"get_voice",phase:"voice_status",method:"GET",path:"/v3/models/audio/voices/clone-private",status:403,code:"permission_denied"},
    {operation:"patch_avatar",phase:"voice_binding",method:"PATCH",path:"/v3/avatars/group-private",status:400,code:"invalid_voice"},
    {operation:"get_avatar",phase:"voice_binding",method:"GET",path:"/v3/avatars/group-private",status:404,code:"invalid_voice"},
  ]){
    const calls:string[]=[];
    const heygenFetch:typeof fetch=async(url,init)=>{
      const path=new URL(String(url)).pathname,method=init?.method||"GET";calls.push(method+" "+path);
      if(path===failure.path&&method===failure.method)return Response.json({error:{code:"invalid_voice",param:"voice_id",message:"Private clone-private https://private.invalid/?token=secret"}},{status:failure.status});
      if(path==="/v3/models/audio/voices/clone-private"&&method==="GET")return Response.json({data:{status:"ACTIVE"}});
      if(path==="/v3/avatars/group-private"&&method==="PATCH")return Response.json({data:{id:"group-private"}});
      assert.fail("Unexpected HeyGen request: "+method+" "+path);
    };
    const h=harness({heygenFetch});await saveCinematicVoicePreparation(h);
    assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"failed");
    assert.equal(h.failures.length,1);assert.equal(h.failures[0].errorCode,"AI_MEDIA_CHARACTER_VOICE_UNAVAILABLE");
    assert.deepEqual({...h.failures[0].metadata},{provider_failure_code:"voice_binding_failed",provider_failure_phase:failure.phase,
      provider_failure_status_code:failure.status,provider_failure_upstream_code:failure.code,provider_failure_operation:failure.operation});
    const saved=JSON.parse([...h.objects.entries()].find(([path])=>path.endsWith("heygen-preparation.json"))![1].toString()) as Preparation.HeygenPreparedVideo;
    assert.equal(saved.state,"failed");assert.deepEqual(saved.failureDiagnostic,{phase:failure.phase,statusCode:failure.status,upstreamCode:failure.code,operation:failure.operation});
    assert.doesNotMatch(JSON.stringify({diagnostic:saved.failureDiagnostic,metadata:h.failures[0].metadata}),/private|https:|secret|voice_id|param|message/);
    assert.ok(!calls.includes("POST /v3/videos"));assert.equal(h.events.filter(event=>event==="provider-cleanup").length,1);
    assert.deepEqual(h.supplierCosts,[{reservationId:"same-cinematic-reservation",cost:HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD}]);
    assert.ok(!h.events.includes("complete")&&!h.events.includes("supplier-rollback"));
  }
});

test("voice preparation persists speech only in private storage and resumes the same accepted clone until the one render is saved", async () => {
  const options = { voiceState: "PENDING" as "PENDING" | "ACTIVE", providerState: "processing" as "processing" | "completed" };
  const h = harness(options); await saveVoicePreparation(h);
  assert.ok([...h.objects.keys()].some(path => path.endsWith("heygen-preparation.json")));
  assert.doesNotMatch(JSON.stringify(h.job.metadata), /strictement privé|script|reservation|https:/);
  for (let poll = 0; poll < 3; poll++) assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  assert.ok(!h.events.includes("provider-submit") && !h.events.includes("fail") && !h.events.includes("provider-cleanup"));
  assert.equal(h.record!.attempts, 0);
  options.voiceState = "ACTIVE";
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  const receipt = (h.job.metadata as Record<string, unknown>).ai_media_pending_video_receipt as {manifest:{pendingProvider:pending.AiMediaPendingVideo}};
  assert.equal(receipt.manifest.pendingProvider.videoId, "prepared-video"); assert.equal(receipt.manifest.pendingProvider.stage, undefined);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  options.providerState = "completed";
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
  assert.equal(h.events.filter(item => item === "provider-submit").length, 1);
  assert.equal(h.events.filter(item => item === "voice-get:voice-1").length, 4);
  assert.ok(h.events.includes("supplier-commit") && h.events.includes("provider-cleanup"));
  assert.ok(h.events.indexOf("provider-cleanup") > h.events.indexOf("complete"));
});
test("a private preparation upload failure cannot mark the checkpoint ready from an identifiers-only receipt", async () => {
  const h = harness({ uploadFails: true }); await assert.rejects(saveVoicePreparation(h));
  assert.equal(h.record!.state, "uploading"); assert.ok(!h.events.includes("ready_ai_media_composition_checkpoint"));
  assert.ok(!h.events.includes("provider-submit") && !h.events.includes("complete"));
});
test("an unsaved unpaid preparation is atomically abandoned, cleaned and released while ready or foreign checkpoints cannot be compensated", async () => {
  const task = { ...pendingTask(), videoId: "voice-preparation", stage: "voice_preparation" as const, preparedVoice: true as const };
  const failed = harness({ uploadFails: true }); await assert.rejects(saveVoicePreparation(failed));
  const checkpoint = { accountId, jobId, leaseToken: String(failed.record!.lease_token) };
  assert.equal(await failed.runtime.abandonPendingHeygenVoicePreparation({ checkpoint, task, preparation: voicePreparationFixture() }), true);
  assert.equal(failed.record!.state, "failed");
  for (const event of ["provider-cleanup", "supplier-rollback", "fail"]) assert.equal(failed.events.filter(value => value === event).length, 1);
  assert.ok(!failed.events.includes("provider-submit"));
  const ready = harness(); await saveVoicePreparation(ready);
  assert.equal(await ready.runtime.abandonPendingHeygenVoicePreparation({ checkpoint: {accountId,jobId,leaseToken:String(ready.record!.lease_token)}, task, preparation:voicePreparationFixture() }), false);
  assert.ok(!ready.events.includes("provider-cleanup") && !ready.events.includes("supplier-rollback") && !ready.events.includes("fail"));
  const foreign = harness({ uploadFails: true }); await assert.rejects(saveVoicePreparation(foreign));
  assert.equal(await foreign.runtime.abandonPendingHeygenVoicePreparation({ checkpoint: {accountId,jobId,leaseToken:"44444444-4444-4444-8444-444444444444"}, task, preparation:voicePreparationFixture() }), false);
  assert.ok(!foreign.events.includes("provider-cleanup") && !foreign.events.includes("fail"));
});
test("an explicitly failed prepared voice releases the client reservation and cleans its original tracked resources", async () => {
  const h = harness({ voiceState: "FAILED" }); await saveVoicePreparation(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "failed");
  assert.equal(h.record!.state, "failed"); assert.ok(h.events.includes("supplier-rollback") && h.events.includes("fail") && h.events.includes("provider-cleanup"));
  assert.ok(!h.events.includes("provider-submit") && !h.events.includes("supplier-commit"));
});
test("abandoning v2 before a durable preparation settles its paid looks once without a video or commercial debit",async()=>{
  const h=harness({uploadFails:true}),key="inrcy-"+"a".repeat(40);
  const task:pending.AiMediaPendingVideo={provider:"heygen-direct",model:"heygen-cinematic-avatar",videoId:"voice-preparation",stage:"voice_preparation",preparedVoice:true,
    temporaryVoiceIds:["voice-1"],temporaryAvatarGroupIds:["group-1","group-2"],temporaryAssetIds:["original-1","original-2"],estimatedCostMicroUsd:5_000_000};
  const preparation:Preparation.HeygenPreparedCinematicAvatarVideo={version:2,kind:"cinematic_avatar",accountId,jobId,createdAt:Date.now(),state:"waiting",idempotencyKey:key,
    reservation:{id:"cinematic-reservation",accountId,state:"reserved",estimatedInputTokens:0,reservedOutputTokens:0,estimatedCostMicroUsd:5_000_000,windowIds:{day:"2026-12-10",month:"2026-12"}},
    input:{type:"cinematic_avatar",model:"heygen_video_1",title:key,prompt:"Alice and Bob in the original shop.",avatar_id:["look-1","look-2"],aspect_ratio:"16:9",resolution:"720p",duration:10},
    voiceBindings:[{groupId:"group-1",lookId:"look-1",voiceId:"voice-1"},{groupId:"group-2",lookId:"look-2",voiceId:"public-voice"}]};
  const checkpoint=await h.runtime.startPendingAiMediaVideoAnchor({accountId,jobId,authUserId});
  await assert.rejects(h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,checkpoint,input,pendingProvider:task,providerPreparation:preparation,providerReceiptOnly:true,metadata:{}}));
  assert.equal(await h.runtime.abandonPendingHeygenVoicePreparation({checkpoint,task,preparation}),true);
  assert.deepEqual(h.supplierCosts,[{reservationId:"cinematic-reservation",cost:2*HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD}]);
  assert.equal(h.record!.state,"failed");
  assert.equal(await h.runtime.abandonPendingHeygenVoicePreparation({checkpoint,task,preparation}),false);
  for(const event of ["supplier-commit","provider-cleanup","fail"])assert.equal(h.events.filter(item=>item===event).length,1);
  assert.ok(!h.events.includes("supplier-rollback")&&!h.events.includes("provider-submit")&&!h.events.includes("complete"));
});
test("a metadata acknowledgement recovers the original render after a lost private accepted-state write, without another POST", async () => {
  const h = harness({ voiceState: "ACTIVE", preparationAcceptedWriteFails: true }); await saveVoicePreparation(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  assert.equal(h.events.filter(item => item === "provider-submit").length, 1);
  assert.equal(h.events.filter(item => item === "provider-get:prepared-video").length, 2);
});
test("a transient supplier settlement failure after metadata acknowledgement is retried atomically without submitting again", async () => {
  const h = harness({ voiceState: "ACTIVE", supplierCommitFailsOnce: true }); await saveVoicePreparation(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  assert.equal(h.events.filter(item => item === "provider-submit").length, 1);
  assert.equal(h.events.filter(item => item === "provider-get:prepared-video").length, 0);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  assert.equal(h.events.filter(item => item === "supplier-commit").length, 2);
  assert.equal(h.events.filter(item => item === "provider-submit").length, 1);
  assert.equal(h.events.filter(item => item === "provider-get:prepared-video").length, 1);
});
test("pending HeyGen checkpoints persist the remote ID and montage privately without uploading an empty video", async () => {
  const h = harness(); await saveHeygenCheckpoint(h);
  assert.ok(![...h.objects.keys()].some(key => key.endsWith(".mp4")));
  const manifest = JSON.parse([...h.objects.entries()].find(([key]) => key.endsWith("manifest.json"))![1].toString());
  assert.equal(manifest.version, 2); assert.equal(manifest.pendingProvider.videoId, "accepted-video");
  assert.doesNotMatch(JSON.stringify(manifest), /private brief|https:/);
});
test("ten normal HeyGen polls keep the paid job alive without consuming composition retries, saving or billing", async () => {
  const h = harness(); await saveHeygenCheckpoint(h);
  for (let i = 0; i < 10; i++) {
    assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
    assert.equal(h.record!.attempts,0);
  }
  assert.equal(h.events.filter(event => event === "provider-get:accepted-video").length,10);
  assert.ok(!h.events.some(event => ["compose","save","complete","fail","expire","provider-cleanup"].includes(event)));
});
test("a transient status lookup failure keeps the same HeyGen task and its resources for the next poll", async () => {
  const h = harness({ providerStatusFails: true }); await saveHeygenCheckpoint(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
  assert.equal(h.record!.attempts,0);
  assert.ok(!h.events.includes("provider-cleanup"));
});
test("an explicit HeyGen render failure releases the user reservation and cleans only its tracked resources", async () => {
  const h = harness({ providerState: "failed" }); await saveHeygenCheckpoint(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"failed");
  assert.equal(h.record!.state,"failed");
  assert.equal(h.events.filter(event => event === "fail").length,1);
  assert.ok(h.events.includes("provider-cleanup"));
  assert.ok(!h.events.includes("save") && !h.events.includes("complete"));
});
test("a completed HeyGen render is downloaded once and keeps its native voices through saving and final billing", async () => {
  const h = harness({ providerState: "completed" }); await saveHeygenCheckpoint(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.equal(h.events.filter(event => event === "provider-download").length,1);
  assert.equal(h.composed!.nativeAudioMode,"dialogue"); assert.equal(h.composed!.narration,null);
  assert.equal(h.composed!.clips[0].buffer.toString(),"paid-heygen-mp4");
  assert.ok(h.events.indexOf("provider-cleanup") > h.events.indexOf("complete"));
});

test("a failed optional HeyGen finishing still delivers the original paid render once", async () => {
  const h = harness({ providerState: "completed", composeFails: "ai_original_video_clip_contract_failed:https://private.invalid?token=secret" });
  await saveHeygenCheckpoint(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
  assert.ok(h.events.includes("save") && h.events.includes("complete") && h.events.includes("provider-cleanup"));
  assert.doesNotMatch(JSON.stringify(h.warnings), /private.invalid|token=secret/);
  assert.equal(JSON.stringify((h.metadata!.gateway as Record<string,unknown>).warnings), JSON.stringify(["video_finishing_unavailable_original_retained"]));
  assert.equal(h.events.filter(event => event === "provider-download").length, 1);
});

test("a direct HeyGen video without requested finishing is saved byte-for-byte without FFmpeg", async () => {
  const h = harness({ providerState: "completed" });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId,jobId,authUserId,
    input: {...input,clips:[{buffer:Buffer.alloc(0),durationSeconds:8}],nativeAudioMode:"dialogue",narration:null},
    pendingProvider:pendingTask(),metadata:{provider:"heygen-direct",video_engine:"heygen-avatar",video_resolution:"1080p",video_finishing_requested:false} });
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.ok(!h.events.includes("compose"));
  assert.equal(h.events.filter(event=>event==="save").length,1);
  assert.equal(h.events.filter(event=>event==="complete").length,1);
});
test("a direct unadorned HeyGen render does not depend on unused overlay storage", async () => {
  const h = harness({ providerState: "completed" });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId,jobId,authUserId,
    input: {...input,clips:[{buffer:Buffer.alloc(0),durationSeconds:8}],nativeAudioMode:"dialogue",narration:null},
    pendingProvider:pendingTask(),metadata:{provider:"heygen-direct",video_engine:"heygen-avatar",video_finishing_requested:false} });
  for (const key of [...h.objects.keys()]) if (key.endsWith("/overlay-0.png")) h.objects.delete(key);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.equal(h.media!.buffer.toString(),"paid-heygen-mp4");
  assert.ok(!h.events.includes("compose"));
  assert.equal(JSON.stringify((h.metadata!.gateway as Record<string,unknown>).warnings),"[]");
});

test("required exact text survives HeyGen recovery at its real duration and can never fall back to an unlabelled original", async () => {
  for (const failure of ["none", "missing-overlay", "ffmpeg", "receipt-only"] as const) {
    const h = harness({ providerState: "completed", providerDuration: 8.43755, ...(failure === "ffmpeg" ? { composeFails: "ffmpeg_unavailable" } : {}) });
    await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId,
      input: { ...input, clips: [{ buffer: Buffer.alloc(0), durationSeconds: 8 }], nativeAudioMode: "dialogue", narration: null },
      pendingProvider: pendingTask(), ...(failure === "receipt-only" ? { providerReceiptOnly: true } : {}),
      metadata: { provider: "heygen-direct", video_engine: "heygen-avatar", video_finishing_requested: true, video_text_overlay_required: true } });
    if (failure === "missing-overlay") for (const key of [...h.objects.keys()]) if (key.endsWith("/overlay-0.png")) h.objects.delete(key);
    const result = await h.runtime.recoverNextAiMediaCompositionCheckpoint();
    if (failure === "none") {
      assert.equal(result.status, "completed"); assert.deepEqual(h.composed!.overlays[0], input.overlays[0]);
      assert.equal(h.composed!.durationSeconds, 8.43755); assert.equal(h.composed!.nativeAudioMode, "dialogue");
      assert.equal(h.composed!.durationFromAudio, true); assert.equal(h.composed!.narration, null);
    } else {
      assert.equal(result.status, "retry_pending"); assert.equal(h.media, undefined);
      assert.ok(!h.events.includes("save") && !h.events.includes("complete"), failure + ": no success without the requested text");
    }
    assert.equal(h.events.filter(event => event === "provider-download").length, 1);
  }
});

for (const missingAsset of ["overlay-0.png", "soundtrack.wav"]) test("a missing optional " + missingAsset + " keeps the paid native render and honest music metadata", async () => {
  const load = runtimeModules();
  const assets = load<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  const soundtrack = await assets.loadAiMediaSoundtrack("", { soundtrackId:"piano-serein", durationSeconds:8 });
  const h = harness({ providerState:"completed" });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId,jobId,authUserId,
    input:{...input,clips:[{buffer:Buffer.alloc(0),durationSeconds:8}],nativeAudioMode:"dialogue",narration:null,soundtrack},
    pendingProvider:pendingTask(),metadata:{provider:"heygen-direct",video_engine:"heygen-avatar",video_finishing_requested:true,soundtrack} });
  for (const key of [...h.objects.keys()]) if (key.endsWith("/" + missingAsset)) h.objects.delete(key);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.equal(h.media!.buffer.toString(),"paid-heygen-mp4");
  assert.ok(!h.events.includes("compose"));
  assert.equal(h.events.filter(event=>event==="complete").length,1);
  assert.equal(h.events.filter(event=>event==="provider-download").length,1);
  assert.equal(h.metadata!.soundtrack,null);
  assert.equal(h.completedMetadata!.soundtrack_id,undefined);
  assert.equal(JSON.stringify((h.metadata!.gateway as Record<string,unknown>).warnings),JSON.stringify(["video_finishing_unavailable_original_retained"]));
});

for (const durationSeconds of [2.65, 10.3184, 19.7681, 31.2, 200]) test(`HeyGen preserves all ${durationSeconds}s of spoken video instead of enforcing the requested 16s`, async () => {
  const h = harness({ providerState: "completed", providerDuration: durationSeconds });
  await saveHeygenCheckpoint(h, 16);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
  assert.equal(h.composed!.durationSeconds, durationSeconds);
  assert.equal(h.composed!.clips[0].durationSeconds, durationSeconds);
  assert.equal(h.composed!.durationFromAudio, true);
  assert.equal(h.composed!.nativeAudioMode, "dialogue");
  assert.equal((h.metadata!.provenance as Record<string, unknown>).duration_seconds, durationSeconds);
  assert.equal((h.metadata!.provenance as Record<string, unknown>).requested_duration_seconds, 16);
  assert.equal(h.events.filter(event => event === "provider-download").length, 1);
  assert.equal(h.events.filter(event => event === "complete").length, 1);
});

test("HeyGen's existing multi-cut montage reads the entire rendered dialogue once without repeating its start", async () => {
  const h = harness({ providerState: "completed", providerDuration: 10.3184 });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId,
    input: { ...input, durationSeconds: 16, clips: [{ buffer: Buffer.alloc(0), durationSeconds: 8, sourceStartSeconds: 0 },
      { buffer: Buffer.alloc(0), durationSeconds: 8, sourceStartSeconds: 8 }], overlays: [Buffer.from("first"), Buffer.from("second")],
      nativeAudioMode: "dialogue", narration: null }, pendingProvider: pendingTask(), metadata: { provider: "heygen-direct", video_engine: "heygen-avatar" } });
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
  assert.equal(h.composed!.clips.length, 2);
  assert.equal(h.composed!.clips[0].durationSeconds, 5.1592);
  assert.equal(h.composed!.clips[1].sourceStartSeconds, 5.1592);
  assert.equal(h.composed!.clips[1].buffer, h.composed!.clips[0].buffer);
  assert.equal(h.events.filter(event => event === "provider-download").length, 1);
});
test("a silent pending render without optional finishing is locally muted before delivery", async () => {
  const h = harness({ providerState: "completed" });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId,
    input: { ...input, clips: [{ buffer: Buffer.alloc(0), durationSeconds: 8 }], nativeAudioMode: "mute", narration: null },
    pendingProvider: pendingTask(), metadata: { provider: "heygen-direct", video_engine: "heygen-avatar", video_finishing_requested: false } });
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
  assert.equal(h.composeCalls.length, 1);
  assert.equal(h.composed!.nativeAudioMode, "mute");
  assert.equal(h.composed!.narration, null);
  assert.equal(h.media!.buffer.toString(), "recovered-mp4", "the original supplier audio must never bypass the requested mute policy");
  assert.equal(h.events.filter(event => event === "provider-download").length, 1);
  assert.equal(h.events.filter(event => event === "complete").length, 1);
});

test("silent pending recovery preserves its selected music while excluding provider speech", async () => {
  const load = runtimeModules();
  const assets = load<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  const soundtrack = await assets.loadAiMediaSoundtrack("", { soundtrackId: "piano-serein", durationSeconds: 8 });
  const h = harness({ providerState: "completed" });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId,
    input: { ...input, clips: [{ buffer: Buffer.alloc(0), durationSeconds: 8 }], nativeAudioMode: "mute", narration: null, soundtrack },
    pendingProvider: pendingTask(), metadata: { provider: "heygen-direct", video_engine: "heygen-avatar", video_finishing_requested: true } });
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
  assert.equal(h.composed!.nativeAudioMode, "mute");
  assert.equal(h.composed!.narration, null);
  assert.equal(h.composed!.soundtrack!.id, soundtrack.id);
  assert.equal(createHash("sha256").update(h.composedSoundtrack!).digest("hex"), soundtrack.sha256);
  assert.equal(h.events.filter(event => event === "provider-download").length, 1);
  assert.equal(h.media!.buffer.toString(), "recovered-mp4");
});

test("missing optional visuals cannot restore provider voices during silent recovery", async () => {
  const h = harness({ providerState: "completed" });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId,
    input: { ...input, clips: [{ buffer: Buffer.alloc(0), durationSeconds: 8 }], nativeAudioMode: "mute", narration: null },
    pendingProvider: pendingTask(), metadata: { provider: "heygen-direct", video_engine: "heygen-avatar", video_finishing_requested: true } });
  for (const key of [...h.objects.keys()]) if (key.endsWith("/overlay-0.png")) h.objects.delete(key);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
  assert.ok(h.composed, "missing optional visuals must not bypass the required local muting step");
  assert.equal(h.composed!.nativeAudioMode, "mute");
  assert.equal(h.composed!.narration, null);
  assert.equal(h.media!.buffer.toString(), "recovered-mp4");
  assert.equal(h.events.filter(event => event === "provider-download").length, 1);
  assert.ok(!(h.metadata!.gateway as { warnings: string[] }).warnings.includes("video_finishing_unavailable_original_retained"));
});

test("failed local muting keeps a retryable checkpoint instead of delivering the original foreign speech", async () => {
  const h = harness({ providerState: "completed", composeFails: "ffmpeg_unavailable" });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId,
    input: { ...input, clips: [{ buffer: Buffer.alloc(0), durationSeconds: 8 }], nativeAudioMode: "mute", narration: null },
    pendingProvider: pendingTask(), metadata: { provider: "heygen-direct", video_engine: "heygen-avatar", video_finishing_requested: true } });
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  assert.equal(h.media, undefined);
  assert.ok(h.composeCalls.length >= 1);
  assert.ok(h.composeCalls.every(call => call.nativeAudioMode === "mute"));
  assert.ok(!h.events.includes("save") && !h.events.includes("complete"));
  assert.equal(h.events.filter(event => event === "provider-download").length, 1);
});

test("a prepared separate narration cannot be replaced with original provider speech when composition fails", async () => {
  const h = harness({ providerState: "completed", composeFails: "ffmpeg_unavailable" });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId,
    input: { ...input, clips: [{ buffer: Buffer.alloc(0), durationSeconds: 8 }] },
    pendingProvider: pendingTask(), metadata: { provider: "heygen-direct", video_engine: "heygen-avatar", video_finishing_requested: true } });
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  assert.equal(h.media, undefined);
  assert.ok(h.composeCalls.length >= 1);
  assert.ok(h.composeCalls.every(call => call.nativeAudioMode === "mute"));
  assert.ok(!h.events.includes("save") && !h.events.includes("complete"));
});

test("an unclaimed completed/discarded checkpoint causes no composition or upload", async () => {
  const h = harness();
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "idle");
  assert.equal(h.composed, undefined);
  assert.equal(h.objects.size, 0);
  assert.ok(!h.events.includes("save"));
  assert.ok(!h.events.includes("complete"));
});
test("checkpoint roundtrip composes paid bytes locally with audio, without persisting prompts", async () => {
  const h = harness();
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId, input,
    metadata: { model: "model-v1", provider: "google-gemini", prompt_sha256: "a".repeat(64), prompt: "SECRET BRIEF", dialogue: "SECRET QUOTE", provider_request_ids: ["operations/123"], warnings: ["safe_code", "https://signed.invalid/private?token=secret"], video_resolution: "1080p" } });
  const manifestBytes = [...h.objects.entries()].find(([key]) => key.endsWith("manifest.json"))![1];
  assert.ok([...h.objects.keys()].every(key=>key.startsWith("inrcy-ai-composition:")),"WAV and JSON must never use the restrictive media-library bucket");
  assert.doesNotMatch(manifestBytes.toString(), /SECRET|signed.invalid|token=secret/);
  const metadata = JSON.parse(manifestBytes.toString()).metadata;
  assert.equal(metadata.provider, "google-gemini");
  assert.deepEqual(metadata.provider_request_ids, ["operations/123"]);
  assert.equal(metadata.video_resolution, "1080p");
  const result = await h.runtime.recoverNextAiMediaCompositionCheckpoint();
  assert.equal(result.status, "completed");
  assert.deepEqual(h.composed!.clips[0].buffer, input.clips[0].buffer);
  assert.deepEqual(h.composed!.narration!.buffer, input.narration!.buffer);
  assert.deepEqual(h.composed!.overlays[0], input.overlays[0]);
  assert.equal(h.composed!.nativeAudioMode, "mute");
  assert.ok(h.events.indexOf("save") > h.events.indexOf("compose"));
  assert.ok(h.events.indexOf("complete") > h.events.indexOf("save"));
});
test("advisory upload failure abandons only partial checkpoint without expiring a healthy main request", async () => {
  const h = harness({ uploadFails: true });
  await assert.rejects(h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId, input, metadata: {} }), /upload_failed/);
  assert.ok(h.events.includes("abandon_ai_media_composition_checkpoint"));
  assert.ok(!h.events.includes("release_ai_media_composition_checkpoint"));
  assert.ok(!h.events.includes("expire"));
  const diagnostic=JSON.stringify(h.warnings);
  assert.match(diagnostic,/InvalidMimeType/);
  assert.match(diagnostic,/415/);
  assert.doesNotMatch(diagnostic,/SECRET|https|private.invalid|token/);
});
test("requested narration captions survive a private checkpoint roundtrip without entering diagnostics", async () => {
  const h = harness();
  const subtitles = { script: "L’été d’Inès révèle l’élégance du jardin." };
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId, input: { ...input, subtitles }, metadata: { prompt: "PRIVATE BRIEF", subtitles } });
  const manifest = JSON.parse([...h.objects.entries()].find(([key]) => key.endsWith("manifest.json"))![1].toString());
  assert.deepEqual(manifest.subtitles, subtitles);
  assert.ok(!JSON.stringify(manifest.metadata).includes(subtitles.script));
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
  assert.equal(h.composed!.subtitles!.script, subtitles.script);
  assert.deepEqual(h.composed!.narration!.buffer, input.narration!.buffer);
});
for (const failure of ["corruptAsset", "leaseLost"] as const) test(`${failure} stops before saving or charging and leaves a bounded retry`, async () => {
  const h = harness({ [failure]: true });
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId, input, metadata: {} });
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  assert.ok(!h.events.includes("save"));
  assert.ok(!h.events.includes("complete"));
});

test("a legacy ready manifest is downloaded from its recorded bucket",async()=>{
  const h=harness();
  await h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,input,metadata:{}});
  h.record!.storage_bucket="inrcy-pro-media";
  for(const [key,value] of [...h.objects]){h.objects.delete(key);h.objects.set(key.replace("inrcy-ai-composition:","inrcy-pro-media:"),value);}
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.deepEqual(h.composed!.narration!.buffer,input.narration!.buffer);
});

test("cleanup targets both recorded buckets while rejecting unrelated paths and bucket names",async()=>{
  const scoped=`${accountId}/_composition-recovery/${jobId}/${authUserId}`;
  const h=harness({cleanupRows:[
    {storage_bucket:"inrcy-pro-media",storage_path:`${scoped}/clip-0.mp4`},
    {storage_bucket:"inrcy-ai-composition",storage_path:`${scoped}/manifest.json`},
    {storage_bucket:"inrcy-ai-composition",storage_path:`users/${accountId}/ai-generated/video/result.mp4`},
    {storage_bucket:"another-private-bucket",storage_path:`${scoped}/manifest.json`},
  ]});
  assert.equal(await h.runtime.purgeExpiredAiMediaCompositionObjects(),2);
  assert.deepEqual(JSON.parse(JSON.stringify(h.removed)),[
    {bucket:"inrcy-ai-composition",paths:[`${scoped}/manifest.json`]},
    {bucket:"inrcy-pro-media",paths:[`${scoped}/clip-0.mp4`]},
  ]);
});

test("Studio composition checkpoints preserve the actual legacy or versioned audio bytes without selecting or regenerating music on recovery", async () => {
  const load = runtimeModules();
  const assets = load<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  for (const id of ["cinema-inspirant", "piano-serein"]) for (const durationSeconds of [8, 24]) {
    const soundtrack = await assets.loadAiMediaSoundtrack("", { soundtrackId: id, durationSeconds });
    const h = harness();
    await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId, input: { ...input, soundtrack }, metadata: { soundtrack } });
    const storedAudio = [...h.objects.entries()].find(([key]) => key.endsWith("/soundtrack.wav"))![1];
    const savedManifest = JSON.parse([...h.objects.entries()].find(([key]) => key.endsWith("/manifest.json"))![1].toString());
    assert.equal(savedManifest.metadata.soundtrack_id, id);
    assert.equal(createHash("sha256").update(storedAudio).digest("hex"), soundtrack.sha256);
    assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
    assert.deepEqual(h.composedSoundtrack, storedAudio);
    assert.equal(h.composed!.soundtrack!.id, id);
    assert.equal(h.composed!.soundtrack!.durationSeconds, durationSeconds);
    assert.equal(h.composed!.soundtrack!.sha256, soundtrack.sha256);
    assert.equal(h.composed!.soundtrack!.license, soundtrack.license);
    const finalSoundtrack = h.metadata!.soundtrack as { id: string; sha256: string };
    assert.equal(finalSoundtrack.id, id);
    assert.equal(finalSoundtrack.sha256, soundtrack.sha256);
    assert.ok(h.events.includes("complete"));
  }
});

test("private project audio survives Studio and delayed avatar recovery without storing paths or losing credits", async () => {
  const assets = runtimeModules()<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  const original = await assets.loadAiMediaSoundtrack("", { soundtrackId: "piano-serein", durationSeconds: 8 });
  const id = "es-3672555065727732706f";
  const soundtrack = { ...original, id, attribution: "Fixture title — Artist", license: "epidemic-sound-scale" as const };
  for (const receiptOnly of [true, false]) for (const changed of [false, true]) {
    const h = harness({ providerState: "completed" });
    const resolutions: Array<Record<string, unknown>> = [];
    let releases = 0;
    h.projectAudio.resolveEpidemicAudio = async args => {
      resolutions.push(args);
      return { ...soundtrack, sha256: changed ? "b".repeat(64) : original.sha256, cleanup: async () => { releases++; } };
    };
    const selected = receiptOnly ? { ...input, soundtrack: null, narration: null, nativeAudioMode: "dialogue" as const } : { ...input, soundtrack };
    await h.runtime.persistAiMediaCompositionCheckpoint({
      accountId, jobId, authUserId, input: selected,
      ...(receiptOnly ? { pendingProvider: pendingTask(), providerReceiptOnly: true } : {}),
      metadata: receiptOnly ? { provider: "heygen-direct", video_engine: "heygen-avatar", video_finishing_requested: true,
        soundtrack_id: id, soundtrack_sha256: original.sha256 } : { soundtrack },
    });
    assert.ok(![...h.objects.keys()].some(key => key.includes("soundtrack")));
    const manifest = receiptOnly ? JSON.stringify(h.job.metadata) :
      [...h.objects.entries()].find(([key]) => key.endsWith("/manifest.json"))![1].toString();
    assert.ok(manifest.includes(id) && manifest.includes(original.sha256));
    assert.ok(!manifest.includes("absolutePath") && !manifest.includes(".wav?"));
    const result = await h.runtime.recoverNextAiMediaCompositionCheckpoint();
    assert.equal(resolutions.length, 1);
    assert.equal(resolutions[0].userId, accountId);
    assert.equal(resolutions[0].projectId, `studio:${jobId}`);
    assert.equal(resolutions[0].expectedSha256, original.sha256);
    assert.equal(releases, 1);
    if (changed) {
      assert.notEqual(result.status, "completed");
      assert.ok(!h.events.includes("save"));
    } else {
      assert.equal(result.status, "completed");
      assert.equal(h.composed!.soundtrack?.id, id);
      assert.equal((h.metadata!.soundtrack as { attribution?: string }).attribution, soundtrack.attribution);
      assert.equal(h.completedMetadata!.soundtrack_id, id);
      assert.equal(h.composed!.nativeAudioMode, selected.nativeAudioMode);
    }
  }
});

test("composition persistence rejects a forged asset path even for a registered current or historical ID", async () => {
  const load = runtimeModules();
  const assets = load<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  for (const id of ["cinema-inspirant", "piano-serein"]) {
    const soundtrack = await assets.loadAiMediaSoundtrack("", { soundtrackId: id, durationSeconds: 24 });
    const h = harness();
    await assert.rejects(h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId, input: { ...input, soundtrack: { ...soundtrack, absolutePath: "/untrusted/signed-audio.wav" } }, metadata: {} }), /ai_media_composition_soundtrack_invalid/);
    assert.ok(![...h.objects.keys()].some(key => key.endsWith("/soundtrack.wav")));
    assert.ok(!h.events.includes("ready_ai_media_composition_checkpoint"));
    assert.ok(!h.events.includes("compose"));
    assert.ok(!h.events.includes("complete"));
    assert.ok(h.events.includes("abandon_ai_media_composition_checkpoint"));
  }
});

test("corrupt saved soundtrack bytes block recovery before composition, saving or charging", async () => {
  const load = runtimeModules();
  const assets = load<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  const soundtrack = await assets.loadAiMediaSoundtrack("", { soundtrackId: "piano-serein", durationSeconds: 24 });
  const h = harness();
  await h.runtime.persistAiMediaCompositionCheckpoint({ accountId, jobId, authUserId, input: { ...input, soundtrack }, metadata: {} });
  const [key, bytes] = [...h.objects.entries()].find(([entry]) => entry.endsWith("/soundtrack.wav"))!;
  const corrupted = Buffer.from(bytes); corrupted[corrupted.length - 1] ^= 1; h.objects.set(key, corrupted);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status, "retry_pending");
  assert.ok(!h.events.includes("compose"));
  assert.ok(!h.events.includes("save"));
  assert.ok(!h.events.includes("complete"));
});

test("HeyGen private bucket and scoped DB anchor are established before any provider work",async()=>{
  const h=harness();const anchor=await h.runtime.startPendingAiMediaVideoAnchor({accountId,jobId,authUserId});
  assert.equal(anchor.accountId,accountId);assert.equal(h.record!.state,"uploading");
  assert.deepEqual(h.events,["start_ai_media_composition_checkpoint_v2"]);
  assert.equal(h.objects.size,0);
  const unavailable=harness({bucketFails:true});
  await assert.rejects(unavailable.runtime.startPendingAiMediaVideoAnchor({accountId,jobId,authUserId}),/private_bucket_required/);
  assert.equal(unavailable.events.length,0);
});

for(const options of [{receiptCasConflict:true},{receiptWriteLostAck:true}])test("the accepted receipt survives CAS concurrency or a lost acknowledgement without overwriting job metadata "+JSON.stringify(options),async()=>{
  const h=harness(options);await saveHeygenCheckpoint(h);
  const metadata=h.job.metadata as Record<string,unknown>;
  assert.equal(metadata.format,"story");if(options.receiptCasConflict)assert.equal(metadata.concurrent,"preserved");
  const receipt=metadata.ai_media_pending_video_receipt as {manifest:{pendingProvider:{videoId:string}}};
  assert.equal(receipt.manifest.pendingProvider.videoId,"accepted-video");
  assert.equal(h.events.filter(value=>value==="receipt-cas").length,options.receiptCasConflict?2:1);
  assert.doesNotMatch(JSON.stringify(receipt),/private brief|https:|script|narration-source/);
});

test("Storage failure after supplier acceptance keeps a ready receipt and saves the same paid render",async()=>{
  const h=harness({uploadFails:true,providerState:"completed"});await saveHeygenCheckpoint(h);
  assert.equal(h.record!.state,"ready");assert.equal(h.objects.size,0);
  assert.ok(!h.events.includes("abandon_ai_media_composition_checkpoint"));
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.equal(h.media!.buffer.toString(),"paid-heygen-mp4");assert.ok(!h.events.includes("compose"));
  assert.equal(h.events.filter(value=>value==="provider-download").length,1);
  assert.equal(h.events.filter(value=>value==="complete").length,1);assert.ok(!h.events.includes("fail"));
  assert.match(JSON.stringify((h.metadata!.gateway as Record<string,unknown>).warnings),/video_finishing_unavailable_original_retained/);
});

test("a lost ready acknowledgement reconciles its exact lease and manifest instead of abandoning the render",async()=>{
  const h=harness({readyLostAck:true});await saveHeygenCheckpoint(h);
  assert.equal(h.record!.state,"ready");assert.ok(!h.events.includes("abandon_ai_media_composition_checkpoint"));
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
  assert.equal(h.events.filter(value=>value==="provider-get:accepted-video").length,1);
});

test("an unavailable receipt write still permits the independent private Storage checkpoint",async()=>{
  const h=harness({receiptWriteFails:true,providerState:"completed"});await saveHeygenCheckpoint(h);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.equal(h.events.filter(value=>value==="provider-download").length,1);assert.ok(!h.events.includes("fail"));
});

test("simultaneous receipt and Storage outages never abandon or refund an accepted remote render",async()=>{
  const h=harness({receiptWriteFails:true,uploadFails:true});
  await assert.rejects(saveHeygenCheckpoint(h),/upload_failed/);
  assert.equal(h.record!.state,"uploading");
  assert.ok(!h.events.includes("abandon_ai_media_composition_checkpoint"));
  assert.ok(!h.events.includes("fail"));assert.ok(!h.events.includes("expire"));
});

for(const field of ["accountId","jobId","actorAuthUserId","manifestPath"])test("a forged fallback receipt "+field+" cannot read or download a supplier result",async()=>{
  const h=harness({uploadFails:true,providerState:"completed"});await saveHeygenCheckpoint(h);
  const receipt=(h.job.metadata as Record<string,unknown>).ai_media_pending_video_receipt as Record<string,unknown>;
  receipt[field]=field==="manifestPath"?accountId+"/_composition-recovery/"+jobId+"/"+authUserId+"/manifest.json":"44444444-4444-4444-8444-444444444444";
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
  assert.ok(!h.events.some(value=>value.startsWith("provider-get:")));assert.ok(!h.events.includes("provider-download"));assert.ok(!h.events.includes("save"));assert.ok(!h.events.includes("complete"));
});

test("an unclaimable checkpoint is active only while its owning job is still pending",async()=>{
  const h=harness();await saveHeygenCheckpoint(h);
  for(const status of ["reserved","processing"]){
    h.job.status=status;
    assert.equal(await h.runtime.hasActiveAiMediaCompositionCheckpoint({accountId,jobId}),true);
  }
  const reads=h.events.filter(value=>value==="has_ai_media_composition_checkpoint").length;
  for(const status of ["completed","failed","expired"]){
    h.job.status=status;
    assert.equal(await h.runtime.hasActiveAiMediaCompositionCheckpoint({accountId,jobId}),false);
  }
  assert.equal(h.events.filter(value=>value==="has_ai_media_composition_checkpoint").length,reads);
  assert.equal(await h.runtime.hasActiveAiMediaCompositionCheckpoint({accountId,jobId:"44444444-4444-4444-8444-444444444444"}),false);
});

test("the first accepted supplier ID is immutable across an accidental second persistence",async()=>{
  const h=harness();await saveHeygenCheckpoint(h);
  const checkpoint={accountId,jobId,leaseToken:h.record!.lease_token as string};
  await assert.rejects(h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,checkpoint,
    input:{...input,narration:null,nativeAudioMode:"dialogue"},pendingProvider:{...pendingTask(),videoId:"another-video"},
    metadata:{provider:"heygen-direct",video_engine:"heygen-avatar"}}),/receipt_conflict/);
  const receipt=(h.job.metadata as Record<string,unknown>).ai_media_pending_video_receipt as {manifest:{pendingProvider:{videoId:string}}};
  assert.equal(receipt.manifest.pendingProvider.videoId,"accepted-video");
});

for(const receiptWriteFails of [false,true])test("an immediate provider-only receipt tolerates unfinished PNGs and either private durability store "+receiptWriteFails,async()=>{
  const h=harness({receiptWriteFails,providerState:"completed"});
  const checkpoint=await h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,providerReceiptOnly:true,
    input:{...input,overlays:[Buffer.alloc(0)],clips:[{buffer:Buffer.alloc(0),durationSeconds:8}],narration:null,nativeAudioMode:"dialogue"},
    pendingProvider:pendingTask(),metadata:{provider:"heygen-direct",video_engine:"heygen-avatar",video_finishing_requested:true}});
  assert.equal(h.record!.state,"ready");assert.equal(checkpoint.leaseToken,h.record!.lease_token);
  assert.equal([...h.objects.keys()].filter(key=>key.endsWith(".png")).length,0);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.equal(h.media!.buffer.toString(),"paid-heygen-mp4");assert.ok(!h.events.includes("compose"));
  assert.ok(!h.events.includes("abandon_ai_media_composition_checkpoint"));
});
test("a provider receipt can be completed with its requested native captions under the same immutable task and lease",async()=>{
  const h=harness({providerState:"completed"});
  const metadata={provider:"heygen-direct",video_engine:"heygen-avatar",video_finishing_requested:true};
  const native={...input,clips:[{buffer:Buffer.alloc(0),durationSeconds:8}],narration:null,nativeAudioMode:"dialogue" as const};
  const checkpoint=await h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,providerReceiptOnly:true,
    input:{...native,overlays:[Buffer.alloc(0)]},pendingProvider:pendingTask(),metadata});
  await h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,checkpoint,
    input:{...native,subtitles:{script:"Bienvenue au jardin.",source:"native"}},pendingProvider:pendingTask(),metadata});
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.equal(h.composed!.subtitles!.source,"native");assert.equal(h.composed!.nativeAudioMode,"dialogue");assert.equal(h.composed!.narration,null);
  assert.equal(h.events.filter(event=>event==="receipt-cas").length,1);assert.equal(h.events.filter(event=>event==="provider-download").length,1);
});

test("cinematic pending jobs poll their own model endpoint and fill the final canvas without changing avatar framing", async () => {
  const h=harness({providerState:"completed"});
  await h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,
    input:{...input,narration:null,nativeAudioMode:"dialogue",preserveComposition:true},
    pendingProvider:{...pendingTask(),model:"heygen-video-1"},
    metadata:{provider:"heygen-direct",model:"heygen-video-1",video_engine:"heygen-avatar",video_finishing_requested:true}});
  const manifest=JSON.parse([...h.objects.entries()].find(([key])=>key.endsWith("manifest.json"))![1].toString());
  assert.equal(manifest.pendingProvider.model,"heygen-video-1");assert.equal(manifest.preserveComposition,false);
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.equal(h.events.filter(event=>event==="cinematic-get:accepted-video").length,1);
  assert.ok(!h.events.some(event=>event.startsWith("provider-get:")));
  assert.equal(h.composed?.preserveComposition,false);assert.equal(h.composed?.nativeAudioMode,"dialogue");
  assert.equal(h.events.filter(event=>event==="provider-download").length,1);
});
test("cinematic recovery reports the provider's real dimensions when optional finishing is not requested", async () => {
  const h=harness({providerState:"completed"});
  await h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,
    input:{...input,narration:null,nativeAudioMode:"dialogue"},
    pendingProvider:{...pendingTask(),model:"heygen-video-1"},
    metadata:{provider:"heygen-direct",model:"heygen-video-1",video_engine:"heygen-avatar",video_resolution:"720p",video_finishing_requested:false}});
  assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"completed");
  assert.equal((h.media as unknown as {width:number}).width,768);
  assert.equal((h.media as unknown as {height:number}).height,1344);
  assert.ok(!h.events.includes("compose"));assert.equal(h.events.filter(event=>event==="provider-download").length,1);
});
test("cinematic polling preserves the accepted ID across normal pending checks and never resubmits", async () => {
  const h=harness({providerState:"processing"});
  await h.runtime.persistAiMediaCompositionCheckpoint({accountId,jobId,authUserId,
    input:{...input,narration:null,nativeAudioMode:"dialogue"},
    pendingProvider:{...pendingTask(),model:"heygen-video-1"},metadata:{provider:"heygen-direct",model:"heygen-video-1",video_engine:"heygen-avatar"}});
  for(let index=0;index<4;index++)assert.equal((await h.runtime.recoverNextAiMediaCompositionCheckpoint()).status,"retry_pending");
  assert.equal(h.events.filter(event=>event==="cinematic-get:accepted-video").length,4);
  assert.ok(!h.events.some(event=>["compose","save","complete","fail","provider-cleanup"].includes(event)));
});
