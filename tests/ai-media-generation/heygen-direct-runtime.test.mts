import * as nativeNarrationVoices from "../../lib/aiMediaNarrationVoices.ts";
import * as characterAiVoices from "../../lib/aiMediaCharacterAiVoice.ts";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import test, { beforeEach } from "node:test";
import ts from "typescript";
import sharp from "sharp";
import { prepareAiMediaIdentityReferences } from "../../lib/aiMediaIdentityReferences.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import * as pending from "../../lib/aiMediaPendingVideo.ts";
import * as billing from "../../lib/aiMediaHeygenBilling.ts";
import * as routes from "../../lib/aiMediaHeygenRoute.ts";
import * as boundary from "../../lib/aiMediaVideoProviderContract.ts";
import type * as Cinematic from "../../lib/aiVideoHeygenCinematic.ts";
import * as catalog from "../../lib/aiMediaModelCatalog.ts";
import * as types from "../../lib/aiVideoProviderTypes.ts";
import { getAiMediaGenerationPublicError, isAiMediaProviderBillingFailure } from "../../lib/aiMediaGenerationPublicErrors.ts";
import type * as Api from "../../lib/aiVideoHeygenApi.ts";
import type * as Provider from "../../lib/aiVideoProviderHeygen.ts";
import type * as Preparation from "../../lib/aiVideoHeygenPreparation.ts";

function load<T>(file: string, dependencies: Record<string,unknown>): T {
  const compiled = ts.transpileModule(readFileSync(new URL(`../../lib/${file}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const record = { exports: {} };
  new Function("module", "exports", "require", compiled)(record, record.exports, (id: string) => {
    if (id === "server-only") return {};
    assert.ok(id in dependencies, `unexpected dependency: ${id}`);
    return dependencies[id];
  });
  return record.exports as T;
}
const api = load<typeof Api>("aiVideoHeygenApi.ts", { "node:timers/promises": { setTimeout: delay }, "./aiMediaPendingVideo.ts": pending });
const mp4 = Buffer.from("0000ftypisomTEST");

// These provider fixtures exercise historical Studio jobs during the
// compatibility window, even when the suite runs after their retirement.
beforeEach(t => { if ("mock" in t) t.mock.method(Date, "now", () => Date.UTC(2027, 0, 15)); });

test("HeyGen V3 uses one idempotent Studio submission and only sends its key to the API origin", async () => {
  const calls: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async (url, options) => {
    calls.push(String(url));
    if (String(url).startsWith("https://api.heygen.com")) {
      assert.equal((options!.headers as Record<string,string>)["X-Api-Key"], "test-key");
      if (options?.method === "POST") {
        assert.equal((options.headers as Record<string,string>)["Idempotency-Key"], "stable-job-key");
        assert.equal(JSON.parse(String(options.body)).type, "studio");
        return Response.json({ data: { video_id: "video-1" } });
      }
      return Response.json({ data: { id: "video-1", status: "completed", duration: 8, video_url: "https://resource2.heygen.ai/video.mp4" } });
    }
    assert.equal(options?.headers, undefined);
    assert.equal(options?.redirect, "error");
    return new Response(mp4);
  } });
  const id = await client.submitVideo({ title: "Test", resolution: "1080p", aspect_ratio: "9:16", scenes: [] }, "stable-job-key");
  const video = await client.getVideo(id);
  assert.deepEqual(await client.downloadVideo(video.videoUrl!), mp4);
  assert.equal(calls.length, 3);
});

test("a failed or malformed video acknowledgement never retries a potentially billable POST", async () => {
  for (const reply of [() => { throw new Error("private transport secret"); }, () => Response.json({ data: {} }), () => Response.json({ error: { code: "internal_error" } }, { status: 503 })]) {
    let calls = 0;
    const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async () => { calls++; return reply(); } });
    await assert.rejects(client.submitVideo({ title: "Test", resolution: "720p", aspect_ratio: "9:16", scenes: [] }, "same-job"), error => {
      assert.ok(error instanceof api.HeygenApiError && error.uncertain);
      assert.doesNotMatch(error.message, /private|secret/);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test("billing and access failures are actionable without exposing HeyGen's raw response", async () => {
  for (const [status, expected] of [[402,"AI_MEDIA_PROVIDER_BALANCE_INSUFFICIENT"], [401,"AI_MEDIA_GATEWAY_NOT_CONFIGURED"], [403,"AI_MEDIA_GATEWAY_NOT_CONFIGURED"], [429,"AI_MEDIA_VIDEO_CAPACITY_REACHED"]] as const) {
    const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async () => Response.json({ error: { code: "request_failed", message: "private input URL token=secret" } }, { status }) });
    await assert.rejects(client.publicVoices("fr"), error => {
      assert.equal(getAiMediaGenerationPublicError(error).code, expected);
      assert.equal(isAiMediaProviderBillingFailure(error), status === 402);
      assert.doesNotMatch(getAiMediaGenerationPublicError(error).message, /private|token|secret/);
      return true;
    });
  }
});

test("private addresses, lookalike domains, redirects and mismatched video IDs cannot supply video bytes", async () => {
  let calls = 0;
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async () => { calls++; return Response.json({ data: { id: "other-job", status: "processing" } }); } });
  for (const url of ["http://resource2.heygen.ai/a.mp4", "https://127.0.0.1/a", "https://heygen.ai.evil.invalid/a", "https://user:pass@heygen.ai/a", "https://heygen.ai:8080/a", "file:///a.mp4"]) {
    await assert.rejects(client.downloadVideo(url), /video_url_invalid/);
  }
  assert.equal(calls, 0);
  await assert.rejects(client.getVideo("job-1"), /video_response_invalid/);
  assert.equal(calls, 1);
});

test("an accepted voice is tracked before its activation check and a failed clone cannot become a generic voice", async () => {
  const methods: string[] = [], tracked: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async (_url, options) => {
    methods.push(options?.method || "GET");
    if (options?.method === "POST") return Response.json({ data: { voice_id: "my-voice" } }, { status: 202 });
    assert.deepEqual(tracked, ["my-voice"]);
    return Response.json({ data: { status: "FAILED", failure_reason: "private transcription" } });
  } });
  await assert.rejects(client.createVoice("https://owned.invalid/voice.wav", "Voice", "fr", "voice-job", undefined, id => tracked.push(id)), /voice_clone_failed/);
  assert.deepEqual(methods, ["POST", "GET"]);
});

function args(): types.AiVideoProviderGenerationArgs {
  const result = { accountId: "account-1", jobId: "job-1", canonicalPromptSha256: "a".repeat(64), contentLanguage: "fr", brandColors: ["#123456"],
    request: { creationMode: "free", operation: "generate", kind: "video", videoEngine: "heygen-avatar", freePrompt: "David et Kathia dans un jardin.", format: "story", durationSeconds: 16, videoResolution: "720p", teamVideoSpeechMode: "characters", withNarration: false,
      inspirationImages: [{ role: "character", characterIndex: 2, voiceMode: "provided" }, { role: "environment" }, { role: "character", characterIndex: 1, voiceMode: "provided" }],
      exactDialogue: [{ speaker: "character", characterIndex: 1, text: "Bonjour, je suis David." }, { speaker: "character", characterIndex: 2, text: "Bonjour, je suis Kathia." }] },
    plan: { scenes: [{ visualBrief: "Jardin", spokenTurns: [{ reference: 3, text: "David" }, { reference: 1, text: "Kathia" }] }] },
  } as unknown as types.AiVideoProviderGenerationArgs;
  result.canonicalPrompt="offline canonical prompt";result.canonicalPromptSha256=boundary.hashAiMediaCanonicalPrompt(result.canonicalPrompt);
  result.providerContract=boundary.buildAiMediaVideoProviderContract({request:result.request,durationSeconds:16,brandColors:[]});
  return result;
}
function providerHarness(options: { submission?: "rejected" | "uncertain"; voiceState?: "ACTIVE" | "PENDING" | "FAILED"; invalidTemporaryIds?: boolean; catalog?: characterAiVoices.AiMediaPublicCharacterVoice[]; forceAvatarRoute?: boolean;
  dependencyOverrides?: Record<string,unknown>; preparedBuffers?: Buffer[]; imageAssetId?: (buffer:Buffer)=>string } = {}) {
  const events: string[] = [], submitted: Array<{ scenes: Api.HeygenStudioScene[] }> = [];
  const cinematicSubmitted: Api.HeygenCinematicVideoRequest[] = [];
  const audioUploads: Buffer[] = [], clonedVoices: string[] = [], signedImages: Array<unknown[]> = [];
  const scenePreparations: number[] = [];
  const imageUploads: Buffer[] = [], avatarAssets: Api.HeygenAsset[] = [], portraitAdaptations: Buffer[] = [];
  const reservations: Array<{estimatedCostMicroUsd:number}> = [], commits: Array<{actualCostMicroUsd:number}> = [];
  const client = {
    uploadImage: async (buffer: Buffer) => {imageUploads.push(buffer);return { type: "asset_id", asset_id: options.invalidTemporaryIds ? "invalid/id" : options.imageAssetId?.(buffer) || buffer.toString() };},
    uploadAudio: async (buffer: Buffer) => { audioUploads.push(Buffer.from(buffer)); return { type: "asset_id", asset_id: "silence" }; },
    waitForAvatar: async (id:string) => {events.push("ready:"+id);}, createPhotoAvatar: async (asset: Api.HeygenAsset) => {avatarAssets.push(asset);return { id: `avatar-${asset.asset_id}`, groupId: `group-${asset.asset_id}` };},
    createVoice: async (url: string, _name: string, _language: string, _key: string, _signal: unknown, track: (id: string) => void) => { const id = `cloned-${url}`; track(id); clonedVoices.push(id); return id; },
    getVoiceStatus: async (id: string) => { events.push("voice-status:" + id); return options.voiceState || "ACTIVE"; },
    publicVoices: async (_language: string, _signal: unknown, gender?: "female" | "male") => { events.push("public-voices"); return (options.catalog || [{ id: "ai-voice", name: "Default", language: "fr", tags: [] }]).filter(voice => !gender || voice.gender === gender); },
    publicAvatar: async () => "public-avatar",
    submitVideo: async (input: { scenes: Api.HeygenStudioScene[] }) => { submitted.push(input); if (options.submission) throw new api.HeygenApiError(options.submission === "rejected" ? 402 : 503, "request_failed", options.submission === "uncertain"); return "video-1"; },
    submitCinematicVideo: async (input: Api.HeygenCinematicVideoRequest) => { cinematicSubmitted.push(input); return "cinematic-1"; },
    deleteVoice: async (id: string) => { events.push(`delete:${id}`); }, deleteAvatarGroup: async (id: string) => { events.push(`delete:${id}`); }, deleteAsset: async (id: string) => { events.push(`delete:${id}`); },
  };
  const dependencies = {
    "./aiMediaCharacterAiVoice.ts": characterAiVoices,
    "node:crypto": crypto, "@/lib/aiGatewayAccountGuard": {
      reserveAiGatewayAccountAttempt: async (accountId:string,input:{estimatedCostMicroUsd:number}) => { reservations.push(input); events.push("reserve"); return {
        id:"supplier-reservation",accountId,estimatedInputTokens:0,reservedOutputTokens:0,estimatedCostMicroUsd:input.estimatedCostMicroUsd,
        windowIds:{day:"2026-12-09",month:"2026-12"},state:"reserved",
      }; },
      commitAiGatewayAccountAttempt: async (input:{actualCostMicroUsd:number}) => { commits.push(input); events.push("commit"); }, rollbackAiGatewayAccountAttempt: async () => { events.push("rollback"); }, recordAiGatewayAccountFailure: async () => {},
    }, "./aiVideoHeygenApi.ts": { ...api, createHeygenApiClient: () => client }, "./aiMediaPendingVideo.ts": pending,
    "./aiVideoHeygenBackground.ts": { prepareHeygenBackground: async () => { events.push("background"); return Buffer.from("garden"); }, prepareHeygenAvatarImage: async (buffer:Buffer) => {portraitAdaptations.push(buffer);return buffer;}, createHeygenSilenceWav: (duration:number) => Buffer.from("silence:"+duration) },
    "./aiVideoHeygenScene.ts": { prepareHeygenSceneBackground: async (_args: types.AiVideoProviderGenerationArgs, buffers: Buffer[], reference: number) => {
      scenePreparations.push(reference); return Buffer.concat([Buffer.from("background-"), buffers[reference - 1]]);
    } },
    "./aiMediaIdentityReferences.ts": { prepareAiMediaIdentityReferences: async (images:unknown[]) => ({ buffers: options.preparedBuffers || images.map((_,i)=>Buffer.from(i===1?"garden":i===0?"person2":i===2?"person1":"person3")) }) },
    "./aiMediaCharacterVoiceStorage.ts": { getAiMediaCharacterVoiceSignedUrls: async (input:{images:Array<{voiceMode?:string}>}) => { signedImages.push(input.images); return input.images.map((image,i)=>image.voiceMode==="provided"?"voice"+(i===0?2:i===2?1:3):null); } },
    "./aiMediaHeygenBilling.ts": billing,
    "./aiMediaModelCatalog.ts": catalog, "./aiVideoProviderTypes.ts": { ...types, assertAiVideoReferenceTeamProviderEgress: () => {} },
  };
  const cinematic=load<typeof Cinematic>("aiVideoHeygenCinematic.ts", {...dependencies,...options.dependencyOverrides,"./aiMediaHeygenRoute.ts":routes,"./aiMediaVideoProviderContract.ts":boundary,"./aiMediaNarrationVoices.ts":nativeNarrationVoices});
  const provider=load<typeof Provider>("aiVideoProviderHeygen.ts", {...dependencies,...options.dependencyOverrides,"./aiMediaHeygenRoute.ts":options.forceAvatarRoute ? { ...routes, usesHeygenAvatarRoute: () => true } : routes,"./aiVideoHeygenCinematic.ts":cinematic});
  return { provider, client, guard:dependencies["@/lib/aiGatewayAccountGuard"], submitted, cinematicSubmitted, events, audioUploads, clonedVoices, signedImages, reservations, commits, scenePreparations, imageUploads, avatarAssets, portraitAdaptations };
}

test("retired Studio jobs cannot reserve, upload references or clone voices after the cutoff", async t => {
  t.mock.method(Date, "now", () => Date.UTC(2027, 0, 31));
  const h = providerHarness();
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()), { statusCode: 410, upstreamCode: "avatar_iv_retired", uncertain: false });
  assert.equal(h.reservations.length, 0);
  assert.equal(h.imageUploads.length, 0);
  assert.equal(h.clonedVoices.length, 0);
  assert.equal(h.submitted.length, 0);
});

test("native HeyGen animates the original portrait over its separately prepared background with the same recording", async () => {
  const h=providerHarness(),input=args();input.nativeHeygenVisualComposition=true;
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
  assert.deepEqual(h.scenePreparations,[3,1],"reordered original references remain the authoritative speaker bindings");
  const scenes=h.submitted[0].scenes;
  assert.deepEqual(scenes.map(scene=>scene.type==="avatar_video"?[scene.input.avatar_id,scene.input.voice_id,scene.input.script]:null),[
    ["avatar-person1","cloned-voice1","Bonjour, je suis David."],
    ["avatar-person2","cloned-voice2","Bonjour, je suis Kathia."],
  ]);
  for(const scene of scenes){assert.equal(scene.type,"avatar_video");if(scene.type!=="avatar_video")continue;
    assert.deepEqual(scene.input.engine,{type:"avatar_iv"});assert.equal(scene.input.remove_background,true);
    assert.equal(scene.input.background?.source.asset_id,scene.input.avatar_id.replace("avatar-","background-"));
    assert.equal(scene.input.expressiveness,"low");assert.equal(scene.input.motion_prompt,undefined);}
  assert.deepEqual(h.imageUploads.map(buffer=>buffer.toString()),["person1","background-person1","person2","background-person2"]);
  assert.deepEqual(h.avatarAssets.map(asset=>asset.asset_id),["person1","person2"]);assert.deepEqual(h.portraitAdaptations,[]);
  assert.equal(h.events.includes("background"),false);assert.equal(h.submitted.length,1);assert.equal(h.reservations.length,1);
  assert.equal(h.clonedVoices.length,2);assert.equal(h.audioUploads.length,0);
});

test("the actual background helper and PNG normalizer send no character to FLUX and give HeyGen the original normalized bytes",async()=>{
  type ImageInput=Parameters<typeof import("../../lib/aiMediaGateway.ts").generateAiMediaImage>[0];
  const fluxCalls:ImageInput[]=[];
  const png=(color:string)=>sharp({create:{width:160,height:240,channels:3,background:color}}).png().toBuffer();
  const sources=await Promise.all(["#1122bb","#228833","#cc2222","#cccc22"].map(png));
  const real=runtimeModules({"@/lib/aiMediaGateway":{generateAiMediaImage:async(input:ImageInput)=>{
    fluxCalls.push(input);return {buffer:await png(fluxCalls.length===1?"#aabbcc":"#ccbbaa")};
  }}});
  let normalized:Buffer[]=[];
  const assetId=(buffer:Buffer)=>"png-"+crypto.createHash("sha256").update(buffer).digest("hex").slice(0,20);
  const h=providerHarness({imageAssetId:assetId,dependencyOverrides:{
    "./aiVideoHeygenScene.ts":real("lib/aiVideoHeygenScene.ts"),
    "./aiVideoHeygenBackground.ts":real("lib/aiVideoHeygenBackground.ts"),
    "./aiMediaIdentityReferences.ts":{prepareAiMediaIdentityReferences:async(...parameters:Parameters<typeof prepareAiMediaIdentityReferences>)=>{
      const prepared=await prepareAiMediaIdentityReferences(...parameters);normalized=prepared.buffers;return prepared;
    }},
  }}),input=args();input.request.source="studio";input.nativeHeygenVisualComposition=true;
  input.request.withText=true;input.request.textMode="exact";input.request.exactText="Offre été : 29 €";input.request.videoTextPosition="top";
  input.request.inspirationImages.push({role:"product",usage:"required",mimeType:"image/png",data:sources[3].toString("base64")});
  input.request.inspirationImages=input.request.inspirationImages.map((image,index)=>({...image,usage:"required" as const,mimeType:"image/png" as const,data:sources[index].toString("base64")}));
  input.officialLogo=await png("#334455");const before=structuredClone(input.request);
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
  assert.equal(fluxCalls.length,2);assert.equal(h.avatarAssets.length,2);assert.equal(h.imageUploads.length,4);
  for(const call of fluxCalls){
    assert.deepEqual(call.identityReferences,[normalized[1],normalized[3]]);
    assert.deepEqual(call.referenceRoles?.map(role=>role.role),["environment","product"]);
    assert.equal(call.officialLogo,input.officialLogo);
    assert.equal(call.prompt.match(/Offre été : 29 €/g)?.length,1);assert.match(call.prompt,/at the top/);
    for(const character of [normalized[0],normalized[2]])assert.ok(!call.identityReferences?.some(buffer=>buffer.equals(character)));
  }
  assert.equal(h.imageUploads[0],normalized[2]);assert.equal(h.imageUploads[2],normalized[0]);
  assert.deepEqual(h.avatarAssets.map(asset=>asset.asset_id),[assetId(normalized[2]),assetId(normalized[0])]);
  assert.ok(!h.imageUploads[1].equals(normalized[2]));assert.ok(!h.imageUploads[3].equals(normalized[0]));
  for(const[index,scene]of h.submitted[0].scenes.entries()){
    assert.equal(scene.type,"avatar_video");if(scene.type!=="avatar_video")continue;
    assert.equal(scene.input.background?.source.asset_id,assetId(h.imageUploads[index*2+1]));
    assert.equal(scene.input.avatar_id,"avatar-"+h.avatarAssets[index].asset_id);
    assert.equal(scene.input.remove_background,true);assert.equal(scene.input.motion_prompt,undefined);
  }
  assert.deepEqual(input.request,before);assert.equal(h.clonedVoices.length,2);assert.equal(h.reservations.length,1);
});

test("only a portrait above the unchanged four-MiB upload bound uses the technical adapter",async()=>{
  for(const bytes of [4*1024*1024,4*1024*1024+1]){
    const portrait=Buffer.alloc(bytes,85),adapted:Buffer[]=[];
    const h=providerHarness({preparedBuffers:[Buffer.from("person2"),Buffer.from("garden"),portrait],
      imageAssetId:buffer=>"img-"+crypto.createHash("sha256").update(buffer).digest("hex").slice(0,20),dependencyOverrides:{
        "./aiVideoHeygenBackground.ts":{prepareHeygenAvatarImage:async(buffer:Buffer)=>{adapted.push(buffer);return Buffer.from("size-adapted-original");}},
        "./aiVideoHeygenScene.ts":{prepareHeygenSceneBackground:async()=>Buffer.from("separate-background")},
      }}),input=args();input.nativeHeygenVisualComposition=true;
    await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
    assert.equal(adapted.length,bytes>4*1024*1024?1:0);
    if(adapted.length){assert.equal(adapted[0],portrait);assert.equal(h.imageUploads[0].toString(),"size-adapted-original");}
    else assert.equal(h.imageUploads[0],portrait);
    assert.equal(h.imageUploads[2].toString(),"person2");assert.equal(h.submitted.length,1);
  }
});

test("native offscreen-only dialogue uploads the original photo without generating a background or a lip-sync avatar",async()=>{
  const h=providerHarness(),input=args();input.nativeHeygenVisualComposition=true;
  input.request.exactDialogue=[{speaker:"ai_voice",text:"Le jardin vous attend."}];
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
  assert.deepEqual(h.imageUploads.map(buffer=>buffer.toString()),["person2"]);assert.deepEqual(h.avatarAssets,[]);
  assert.deepEqual(h.scenePreparations,[]);assert.deepEqual(h.clonedVoices,[]);assert.deepEqual(h.audioUploads,[]);
  assert.deepEqual(h.submitted[0].scenes,[{type:"image",source:{type:"asset_id",asset_id:"person2"},script:"Le jardin vous attend.",voice_id:"ai-voice"}]);
});

test("native Studio rejects an omitted required silent person before supplier reservation image preparation voice uploads or rendering", async () => {
  for (const exact of [true, false]) {
    const h=providerHarness(),input=args();input.request.source="studio";input.nativeHeygenVisualComposition=true;
    input.request.inspirationImages=input.request.inspirationImages.map(image=>({...image,usage:"required" as const}));
    if(exact)input.request.exactDialogue!.splice(1);else delete input.request.exactDialogue;
    input.plan.scenes[0].spokenTurns=[{reference:3,speaker:"David",text:"Bonjour, je suis David."}];
    const before=structuredClone(input.request);
    await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
      assert.ok(error instanceof TypeError);assert.equal((error as TypeError & {code:string}).code,"AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED");return true;
    });
    assert.deepEqual(h.reservations,[]);assert.deepEqual(h.events,[]);assert.deepEqual(h.scenePreparations,[]);
    assert.deepEqual(h.signedImages,[]);assert.deepEqual(h.clonedVoices,[]);assert.deepEqual(h.audioUploads,[]);
    assert.deepEqual(h.submitted,[]);assert.deepEqual(h.cinematicSubmitted,[]);assert.deepEqual(input.request,before);
  }
});

test("native Studio retains reordered required speakers and permits an explicitly optional silent inspiration", async () => {
  for(const optionalSilent of [false,true]){
    const h=providerHarness(),input=args();input.request.source="studio";input.nativeHeygenVisualComposition=true;
    input.request.inspirationImages=input.request.inspirationImages.map(image=>({...image,usage:optionalSilent&&image.characterIndex===2?"inspiration" as const:"required" as const}));
    if(optionalSilent)input.request.exactDialogue!.splice(1);
    const before=structuredClone(input.request);
    await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
    assert.deepEqual(h.scenePreparations,optionalSilent?[3]:[3,1]);assert.equal(h.submitted.length,1);
    assert.equal(h.reservations.length,1);assert.deepEqual(input.request,before);
  }
});

test("legacy Booster retains its previous omitted-character behavior without activating the Studio restriction",async()=>{
  const h=providerHarness(),input=args();input.request.source="booster";input.nativeHeygenVisualComposition=false;
  input.request.exactDialogue!.splice(1);
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
  assert.equal(h.submitted.length,1);assert.equal(h.submitted[0].scenes.length,1);assert.equal(h.reservations.length,1);
});

test("pending voices retain full prepared scenes and their IV pin without submitting or regenerating them", async () => {
  const h=providerHarness({voiceState:"PENDING"}),input=args();input.nativeHeygenVisualComposition=true;
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
    assert.ok(pending.isAiVideoProviderPending(error));assert.equal(error.task.stage,"voice_preparation");
    assert.ok(error.preparation?.version===1);assert.equal(error.preparation.input.scenes.length,2);
    for(const scene of error.preparation!.input.scenes){assert.equal(scene.type,"avatar_video");if(scene.type!=="avatar_video")continue;
      assert.deepEqual(scene.input.engine,{type:"avatar_iv"});assert.equal(scene.input.remove_background,true);
      assert.equal(scene.input.background?.source.asset_id,scene.input.avatar_id.replace("avatar-","background-"));}
    assert.doesNotMatch(JSON.stringify(error.task),/Bonjour|script|https:/);return true;
  });
  assert.deepEqual(h.scenePreparations,[3,1]);assert.equal(h.submitted.length,0);assert.equal(h.clonedVoices.length,2);assert.equal(h.reservations.length,1);
});

test("the actual provider checkpoint survives nineteen minutes of voice preparation and resumes the same native scenes once",async()=>{
  const options={voiceState:"PENDING" as "PENDING"|"ACTIVE"};const h=providerHarness(options),input=args();
  input.accountId="11111111-1111-4111-8111-111111111111";input.jobId="22222222-2222-4222-8222-222222222222";
  input.nativeHeygenVisualComposition=true;
  let deferred:pending.AiVideoProviderPending|undefined;
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
    assert.ok(pending.isAiVideoProviderPending(error));deferred=error;return true;
  });
  assert.ok(deferred?.preparation?.version===1);const task=deferred.task;
  let stored=structuredClone(deferred.preparation);const original=structuredClone(stored.input),createdAt=stored.createdAt;
  const runtime=load<typeof Preparation>("aiVideoHeygenPreparation.ts",{"./aiVideoHeygenApi.ts":api,"./aiMediaHeygenBilling.ts":billing,"@/lib/aiGatewayAccountGuard":h.guard});
  const accepted:string[]=[];
  const resume=(elapsed:number)=>runtime.resumeHeygenVoicePreparation({task,preparation:structuredClone(stored),client:h.client,now:createdAt+elapsed,
    save:async value=>{assert.ok(value.version===1);stored=structuredClone(value);},accepted:async id=>{accepted.push(id);},assertLease:async()=>{},});
  for(const elapsed of [60_000,5*60_000,19*60_000])assert.deepEqual(await resume(elapsed),{status:"pending"});
  assert.equal(h.submitted.length,0);assert.equal(h.commits.length,0);assert.equal(h.clonedVoices.length,2);assert.deepEqual(h.scenePreparations,[3,1]);
  options.voiceState="ACTIVE";
  assert.deepEqual(await resume(19*60_000+1),{status:"submitted",videoId:"video-1"});
  assert.deepEqual(h.submitted,[original]);assert.deepEqual(accepted,["video-1"]);
  assert.deepEqual(await resume(19*60_000+2),{status:"submitted",videoId:"video-1"});
  assert.equal(h.submitted.length,1);assert.equal(h.clonedVoices.length,2);assert.equal(h.reservations.length,1);
  assert.deepEqual(h.scenePreparations,[3,1]);assert.ok(!h.events.some(event=>event.startsWith("delete:")||event==="rollback"));
});

test("three required exact speakers retain six native assets through voice preparation resume one render and complete cleanup",async()=>{
  const options={voiceState:"PENDING" as "PENDING"|"ACTIVE"},h=providerHarness(options),input=args();
  input.accountId="11111111-1111-4111-8111-111111111111";input.jobId="22222222-2222-4222-8222-222222222222";
  input.request.source="studio";input.nativeHeygenVisualComposition=true;
  input.request.inspirationImages.push({role:"character",usage:"required",characterIndex:3,voiceMode:"provided",mimeType:"image/png",data:"A".repeat(64)});
  input.request.inspirationImages=input.request.inspirationImages.map(image=>({...image,usage:"required" as const}));
  input.request.exactDialogue!.push({speaker:"character",characterIndex:3,text:"Bonjour, je suis Thomas."});
  let deferred:pending.AiVideoProviderPending|undefined;
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
    assert.ok(pending.isAiVideoProviderPending(error));deferred=error;return true;
  });
  assert.ok(deferred?.preparation?.version===1);const task=deferred.task;assert.ok(pending.isAiMediaPendingVideo(task));
  assert.deepEqual(task.temporaryAssetIds,["person1","background-person1","person2","background-person2","person3","background-person3"]);
  assert.equal(task.temporaryVoiceIds.length,3);assert.equal(task.temporaryAvatarGroupIds.length,3);
  assert.deepEqual(h.scenePreparations,[3,1,4]);assert.equal(h.submitted.length,0);
  let stored=structuredClone(deferred.preparation);const original=structuredClone(stored.input);
  const runtime=load<typeof Preparation>("aiVideoHeygenPreparation.ts",{"./aiVideoHeygenApi.ts":api,"./aiMediaHeygenBilling.ts":billing,"@/lib/aiGatewayAccountGuard":h.guard});
  const accepted:string[]=[];
  const resume=()=>runtime.resumeHeygenVoicePreparation({task,preparation:structuredClone(stored),client:h.client,now:stored.createdAt+19*60_000,
    save:async value=>{assert.ok(value.version===1);stored=structuredClone(value);},accepted:async id=>{accepted.push(id);},assertLease:async()=>{},});
  assert.deepEqual(await resume(),{status:"pending"});assert.equal(h.submitted.length,0);
  options.voiceState="ACTIVE";assert.deepEqual(await resume(),{status:"submitted",videoId:"video-1"});
  assert.deepEqual(await resume(),{status:"submitted",videoId:"video-1"});
  assert.deepEqual(h.submitted,[original]);assert.deepEqual(accepted,["video-1"]);
  assert.equal(h.reservations.length,1);assert.equal(h.clonedVoices.length,3);assert.deepEqual(h.scenePreparations,[3,1,4]);
  assert.deepEqual(original.scenes.map(scene=>scene.type==="avatar_video"?[scene.input.avatar_id,scene.input.background?.source.asset_id,scene.input.script]:null),[
    ["avatar-person1","background-person1","Bonjour, je suis David."],["avatar-person2","background-person2","Bonjour, je suis Kathia."],
    ["avatar-person3","background-person3","Bonjour, je suis Thomas."],
  ]);
  assert.ok(!h.events.some(event=>event.startsWith("delete:")));
  await h.provider.cleanupHeygenTemporaryResources(task);
  assert.deepEqual(h.events.filter(event=>event.startsWith("delete:")),[...task.temporaryAvatarGroupIds,...task.temporaryVoiceIds,...task.temporaryAssetIds].map(id=>"delete:"+id));
});

test("three explicitly optional silent characters use seven tracked assets including one WAV without cloning or speaking",async()=>{
  const h=providerHarness(),input=args();input.request.source="studio";input.nativeHeygenVisualComposition=true;delete input.request.exactDialogue;
  input.request.inspirationImages.push({role:"character",usage:"inspiration",characterIndex:3,voiceMode:"ai",mimeType:"image/png",data:"A".repeat(64)});
  input.request.inspirationImages=input.request.inspirationImages.map(image=>({...image,usage:"inspiration" as const}));
  input.plan.scenes=[{...input.plan.scenes[0],spokenLine:"",spokenTurns:[]}];
  let deferred:pending.AiVideoProviderPending|undefined;
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
    assert.ok(pending.isAiVideoProviderPending(error));deferred=error;return true;
  });
  assert.ok(deferred);const task=deferred.task;assert.ok(pending.isAiMediaPendingVideo(task));
  assert.deepEqual(task.temporaryAssetIds,["person2","background-person2","person1","background-person1","person3","background-person3","silence"]);
  assert.equal(h.audioUploads.length,1);assert.deepEqual(h.clonedVoices,[]);assert.deepEqual(h.scenePreparations,[1,3,4]);
  assert.deepEqual(h.submitted[0].scenes.map(scene=>scene.type==="avatar_video"?[scene.input.avatar_id,scene.input.background?.source.asset_id,scene.input.audio_asset_id,scene.input.script,scene.input.voice_id]:null),[
    ["avatar-person2","background-person2","silence",undefined,undefined],["avatar-person1","background-person1","silence",undefined,undefined],
    ["avatar-person3","background-person3","silence",undefined,undefined],
  ]);
  await deferred.recordAcceptance();await deferred.recordAcceptance();assert.equal(h.commits.length,1);assert.equal(h.submitted.length,1);assert.equal(h.reservations.length,1);
  await h.provider.cleanupHeygenTemporaryResources(task);
  assert.deepEqual(h.events.filter(event=>event.startsWith("delete:")),[...task.temporaryAvatarGroupIds,...task.temporaryAssetIds].map(id=>"delete:"+id));
});

test("complete scenes preserve existing silent character turns and reuse the same prepared portraits", async () => {
  const h=providerHarness(),input=args();input.nativeHeygenVisualComposition=true;delete input.request.exactDialogue;
  input.plan.scenes.push({...input.plan.scenes[0],spokenLine:"",spokenTurns:[]});
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
  const scenes=h.submitted[0].scenes;assert.equal(scenes.length,4);assert.deepEqual(h.scenePreparations,[3,1]);
  assert.equal(h.audioUploads.length,1);assert.equal(h.audioUploads[0].toString(),"silence:4");assert.equal(h.clonedVoices.length,2);
  assert.deepEqual(scenes.slice(2).map(scene=>scene.type==="avatar_video"?[scene.input.avatar_id,scene.input.audio_asset_id,scene.input.script]:null),[
    ["avatar-person2","silence",undefined],["avatar-person1","silence",undefined],
  ]);
});

test("an additional narrator uses the original portrait without lip-sync or a generated empty background", async () => {
  const h=providerHarness(),input=args();input.nativeHeygenVisualComposition=true;
  input.request.exactDialogue!.splice(1,0,{speaker:"ai_voice",text:"Le jardin vous attend."});
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
  const scenes=h.submitted[0].scenes;assert.equal(scenes.length,3);assert.deepEqual(h.scenePreparations,[3,1]);
  const narration=scenes[1];assert.equal(narration.type,"image");if(narration.type==="image"){
    assert.equal(narration.source.asset_id,"person1");assert.equal(narration.script,"Le jardin vous attend.");assert.equal(narration.voice_id,"ai-voice");}
  assert.equal(h.audioUploads.length,0);assert.equal(h.clonedVoices.length,2);assert.equal(h.submitted.length,1);
});

test("an accepted but pending recording keeps its original clone and prepared scenes for durable recovery without submitting a video", async () => {
  const h = providerHarness({ voiceState: "PENDING" });
  let deferred: pending.AiVideoProviderPending | undefined;
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()), error => {
    assert.ok(pending.isAiVideoProviderPending(error)); deferred = error;
    assert.equal(error.task.stage, "voice_preparation"); assert.equal(error.task.videoId, "voice-preparation");
    assert.deepEqual(error.task.temporaryVoiceIds, ["cloned-voice1", "cloned-voice2"]);
    assert.ok(error.preparation?.version===1);assert.equal(error.preparation.state, "waiting"); assert.equal(error.preparation.input.scenes.length, 2);
    assert.doesNotMatch(JSON.stringify(error.task), /script|Bonjour|https:/); return true;
  });
  await deferred!.recordAcceptance();
  assert.equal(h.submitted.length, 0); assert.equal(h.commits.length, 0); assert.equal(h.clonedVoices.length, 2);
  assert.ok(!h.events.some(event => event.startsWith("delete:") || event === "rollback"));
});

test("an explicit failed recording is terminal and cleans its resources before any video submission", async () => {
  const h = providerHarness({ voiceState: "FAILED" });
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()), /voice_clone_failed/);
  assert.equal(h.submitted.length, 0); assert.equal(h.commits.length, 0); assert.ok(h.events.includes("rollback"));
  assert.ok(h.events.includes("delete:cloned-voice1"));
});

test("dialogue slots keep their own original photo and voice even when references are reordered around a decor", async () => {
  const h = providerHarness();
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()), error => {
    assert.ok(pending.isAiVideoProviderPending(error));
    assert.equal(error.task.videoId, "video-1");
    assert.deepEqual(error.task.temporaryVoiceIds, ["cloned-voice1","cloned-voice2"]);
    return true;
  });
  assert.equal(h.submitted.length, 1);
  const scenes = h.submitted[0].scenes as Array<Extract<Api.HeygenStudioScene,{type:"avatar_video"}>>;
  assert.deepEqual(scenes.map(scene => [scene.input.avatar_id, scene.input.voice_id, scene.input.script]), [
    ["avatar-person1","cloned-voice1","Bonjour, je suis David."], ["avatar-person2","cloned-voice2","Bonjour, je suis Kathia."],
  ]);
  assert.ok(scenes.every(scene => scene.input.remove_background === true));
  assert.ok(scenes.every(scene => scene.input.background?.source.asset_id === "garden"));
  assert.ok(scenes.every(scene => scene.input.motion_prompt === undefined));
  assert.ok(!h.events.includes("public-voices"));
  assert.deepEqual(h.events, ["reserve","background","ready:avatar-person1","ready:avatar-person2","voice-status:cloned-voice1","voice-status:cloned-voice2"]);
  assert.equal(h.commits.length,0,"the accepted ID reaches the caller before accounting");
});

const publicCatalog: characterAiVoices.AiMediaPublicCharacterVoice[] = [
  { id: "solange", name: "Solange Clear Insightful", language: "fr", gender: "female", tags: ["Young", "Clear"] },
  { id: "tanguy", name: "Tanguy Calm Informative", language: "fr", gender: "male", tags: ["Mature", "Smooth"] },
  { id: "loic", name: "Loic Upbeat Energetic", language: "fr", gender: "male", tags: ["Young", "Bright"] },
];

test("MCD regression: a male character uses a male public voice even when Solange is first", async () => {
  const h = providerHarness({ catalog: publicCatalog }), input = args();
  input.request.inspirationImages[2] = { ...input.request.inspirationImages[2], voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Charon" };
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  const scenes = h.submitted[0].scenes as Array<Extract<Api.HeygenStudioScene,{type:"avatar_video"}>>;
  assert.deepEqual(scenes.map(scene => scene.input.voice_id), ["tanguy", "cloned-voice2"]);
  assert.equal(h.clonedVoices.length, 1, "the other character's real voice is preserved");
});

test("AI characters keep distinct selected styles when the decor and catalog are reordered", async () => {
  const observed: string[][] = [];
  for (const reorder of [false, true]) {
    const h = providerHarness({ catalog: reorder ? [...publicCatalog].reverse() : publicCatalog }), input = args();
    input.request.inspirationImages[0] = { ...input.request.inspirationImages[0], voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Puck" };
    input.request.inspirationImages[2] = { ...input.request.inspirationImages[2], voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Charon" };
    if (reorder) input.request.inspirationImages = [input.request.inspirationImages[1], input.request.inspirationImages[2], input.request.inspirationImages[0]];
    await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
    observed.push(h.submitted[0].scenes.map(scene => "input" in scene ? scene.input.voice_id! : ""));
    assert.equal(h.events.filter(event => event === "public-voices").length, 1, "same-gender catalog is read once per generation");
  }
  assert.deepEqual(observed, [["tanguy", "loic"], ["tanguy", "loic"]]);
});

test("offscreen AI uses its own selected voice and never changes the characters' supplied recordings", async () => {
  const h = providerHarness({ catalog: publicCatalog }), input = args();
  input.request.narrationVoice = "male"; input.request.narrationVoiceVariant = "Puck";
  input.request.exactDialogue!.splice(1, 0, { speaker: "ai_voice", text: "Bienvenue dans notre atelier." });
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  const scenes = h.submitted[0].scenes;
  assert.deepEqual(scenes.map(scene => "input" in scene ? scene.input.voice_id : "voice_id" in scene ? scene.voice_id : undefined), ["cloned-voice1", "loic", "cloned-voice2"]);
});

test("automatic character dialogue renders its explicitly requested narrator between the original supplied voices", async () => {
  const h = providerHarness({ catalog: publicCatalog }), input = args();
  delete input.request.exactDialogue;
  input.request.withCharacterVoiceover = true;
  input.request.narrationVoice = "male"; input.request.narrationVoiceVariant = "Puck";
  input.plan.scenes[0].spokenTurns = [
    { reference: 3, speaker: "David", text: "Bonjour, je suis David." },
    { reference: 0, speaker: "Voix off IA", text: "Bienvenue dans notre atelier." },
    { reference: 1, speaker: "Kathia", text: "Bonjour, je suis Kathia." },
  ];
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  const scenes = h.submitted[0].scenes;
  assert.deepEqual(scenes.map(scene => "input" in scene ? scene.input.voice_id : "voice_id" in scene ? scene.voice_id : undefined), ["cloned-voice1", "loic", "cloned-voice2"]);
  assert.equal(scenes[1].type, "image"); assert.equal(h.clonedVoices.length, 2);
});

test("an automatic requested narrator missing from the prepared plan cannot submit or reserve a render", async () => {
  const h = providerHarness(), input = args(); delete input.request.exactDialogue; input.request.withCharacterVoiceover = true;
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), /dialogue_missing/);
  assert.equal(h.submitted.length, 0); assert.equal(h.reservations.length, 0);
});

test("an unavailable selected gender stops before video submission, while legacy AI remains supported", async () => {
  const input = args(); input.request.inspirationImages[2] = { ...input.request.inspirationImages[2], voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Charon" };
  const missing = providerHarness({ catalog: [publicCatalog[0]] });
  await assert.rejects(missing.provider.heygenAiVideoProvider.generate(input), /preparation_failed/);
  assert.equal(missing.submitted.length, 0); assert.ok(missing.events.includes("rollback"));
  delete input.request.inspirationImages[2].aiVoiceGender; delete input.request.inspirationImages[2].aiVoiceVariant;
  const legacy = providerHarness();
  await assert.rejects(legacy.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  assert.equal((legacy.submitted[0].scenes[0] as Extract<Api.HeygenStudioScene,{type:"avatar_video"}>).input.voice_id, "ai-voice");
});

test("the dormant public-avatar path binds the generated character's selected AI voice", async () => {
  const h = providerHarness({ catalog: publicCatalog, forceAvatarRoute: true }), input = args();
  input.request.inspirationImages = []; delete input.request.exactDialogue;
  input.request.characterVoiceGender = "male"; input.request.characterVoiceVariant = "Puck";
  input.plan.scenes = [{ ...input.plan.scenes[0], visualBrief: "Atelier", spokenLine: "Bienvenue.", spokenTurns: undefined }];
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  const scene = h.submitted[0].scenes[0] as Extract<Api.HeygenStudioScene,{type:"avatar_video"}>;
  assert.equal(scene.input.avatar_id, "public-avatar"); assert.equal(scene.input.voice_id, "loic");
});

test("public voice discovery retains gender and style metadata and requests the documented gender filter", async () => {
  const urls: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "synthetic", fetch: async url => {
    urls.push(String(url)); return Response.json({ data: [
      { voice_id: "solange", name: "Solange", language: "fr", gender: "female", tags: ["Clear"], status: "ACTIVE" },
      { voice_id: "tanguy", name: "Tanguy", language: "fr", gender: "male", tags: ["Smooth"], description: "Calm", status: "ACTIVE" },
      { voice_id: "pending", status: "PENDING" },
    ] });
  } });
  assert.deepEqual(await client.publicVoices("fr", undefined, "male"), [
    { id: "solange", name: "Solange", language: "fr", gender: "female", tags: ["Clear"] },
    { id: "tanguy", name: "Tanguy", language: "fr", gender: "male", tags: ["Smooth"], description: "Calm" },
  ]);
  assert.match(urls[0], /language=fr&limit=50&gender=male$/);
});

test("automatic two-person turns preserve attribution; an unbound speaker never spends", () => {
  const h = providerHarness(), request = args(); delete request.request.exactDialogue;
  assert.deepEqual(h.provider.buildHeygenDialogueTurns(request).map(turn => [turn.reference,turn.text]), [[3,"David"],[1,"Kathia"]]);
  request.plan.scenes[0].spokenTurns = [{ reference: 2, speaker: "Decor", text: "Wrong decor" }];
  assert.throws(() => h.provider.buildHeygenDialogueTurns(request), /speaker_missing/);
  assert.deepEqual(h.events, []);
});

test("a definite submission rejection releases the supplier reservation and temporary voices; uncertain acceptance preserves them", async () => {
  for (const submission of ["rejected","uncertain"] as const) for(const native of [false,true]) {
    const h = providerHarness({ submission }),input=args();input.nativeHeygenVisualComposition=native;
    await assert.rejects(h.provider.heygenAiVideoProvider.generate(input));
    assert.equal(h.submitted.length, 1);
    assert.equal(h.events.includes("rollback"), submission === "rejected");
    assert.equal(h.events.includes("commit"), submission === "uncertain");
    assert.equal(h.events.some(event => event.startsWith("delete:")), submission === "rejected");
    if(native&&submission==="rejected")for(const asset of ["person1","background-person1","person2","background-person2"])
      assert.ok(h.events.includes("delete:"+asset),"clean up every original portrait and separate native background");
  }
});

test("pending provider tasks contain only bounded private identifiers, never URLs, keys or incomplete accounting", () => {
  const valid = { provider: "heygen-direct", model: "heygen-avatar-iv", videoId: "job-1", temporaryVoiceIds: ["voice-1"], temporaryAvatarGroupIds: [], temporaryAssetIds: [], estimatedCostMicroUsd: 1_000_000 };
  assert.ok(pending.isAiMediaPendingVideo(valid));
  assert.ok(!pending.isAiMediaPendingVideo({ ...valid, videoId: "https://private.invalid?token=secret" }));
  assert.ok(!pending.isAiMediaPendingVideo({ ...valid, temporaryVoiceIds: Array(5).fill("voice") }));
  assert.ok(!pending.isAiMediaPendingVideo({ ...valid, estimatedCostMicroUsd: -1 }));
});

test("HeyGen rejected parameters retain the exact operation and field without storing request values", async () => {
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async () => Response.json({ error: {
    code: "invalid_parameter", param: "scenes[0].input.motion_prompt", message: "Private user speech at https://signed.invalid?token=secret"
  } }, { status: 400 }) });
  await assert.rejects(client.submitVideo({ title: "Test", resolution: "1080p", aspect_ratio: "9:16", scenes: [] }, "job"), error => {
    assert.ok(error instanceof api.HeygenApiError);
    assert.equal((error.cause as Error).message, "ai_video_heygen_request_post_videos:scenes[0].input.motion_prompt");
    assert.doesNotMatch(JSON.stringify(error) + String(error.cause), /Private user|signed.invalid|token=secret/);
    return true;
  });
});
test("HeyGen support metrics read only a bounded window and exclude unexpected payloads", async () => {
  const calls: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async (url, options) => {
    calls.push(String(url)); assert.equal(options!.method, "GET");
    return Response.json({ data: [
      { endpoint: "/v3/videos", total: 2, failed: 2, failed_4xx: 2, failed_5xx: 0, prompt: "private" },
      { endpoint: "https://private.invalid?secret=value", total: 2, failed: 2, failed_4xx: 2, failed_5xx: 0 },
      { endpoint: "/v3/avatars", total: -1, failed: 0, failed_4xx: 0, failed_5xx: 0 }
    ] });
  } });
  assert.deepEqual(await client.errorMetrics(100, 200), [{ endpoint: "/v3/videos", total: 2, failed: 2, failed4xx: 2, failed5xx: 0 }]);
  assert.equal(calls.length, 1);
  await assert.rejects(client.errorMetrics(100, 5000), /diagnostic_window_invalid/);
  assert.equal(calls.length, 1);
});

 test("photo avatar training completes before any video is submitted; only read-only polls repeat",async()=>{
  const methods:string[]=[];let sleeps=0;const states=["processing","processing","completed"];
  const client=api.createHeygenApiClient({apiKey:"synthetic",sleep:async <T,>(_ms?:number,value?:T)=>{sleeps++;return value as T;},fetch:async(url,options)=>{methods.push(options?.method||"GET");assert.equal(String(url),"https://api.heygen.com/v3/avatars/looks/look-1");return Response.json({data:{id:"look-1",status:states.shift()}});}});
  await client.waitForAvatar("look-1");assert.deepEqual(methods,["GET","GET","GET"]);assert.equal(sleeps,2);
 });
 test("failed or mismatched avatar preparation stops before a billable video without exposing upstream text",async()=>{
  for(const data of [{id:"look-1",status:"failed",error:"secret"},{id:"another-look",status:"completed"}]){
   let calls=0;const client=api.createHeygenApiClient({apiKey:"synthetic",fetch:async()=>{calls++;return Response.json({data});}});
   await assert.rejects(client.waitForAvatar("look-1"),error=>{assert.doesNotMatch(String(error),/secret/);return true;});assert.equal(calls,1);
  }
 });
 test("automatic multi-plan dialogue uses the real Studio fifty-scene limit rather than the exact-editor twelve-turn cap",()=>{
  const h=providerHarness(),input=args();delete input.request.exactDialogue;
  input.plan.scenes=Array.from({length:2},()=>({...input.plan.scenes[0],spokenTurns:Array.from({length:7},(_,i)=>({reference:i%2?1:3,speaker:"Assigned",text:"Bonjour."}))}));
  assert.equal(h.provider.buildHeygenDialogueTurns(input).length,14);
 });

test("external voiceover sends both original portraits and decor to cinematic reference video",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.request.teamVideoSpeechMode="voiceover";input.request.withNarration=false;
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
  assert.ok(pending.isAiVideoProviderPending(error));assert.equal(error.task.temporaryVoiceIds.length,0);
  assert.equal(error.task.model,"heygen-video-1");assert.equal(error.task.temporaryAssetIds.length,3);return true;
 });
 assert.equal(h.submitted.length,0);assert.equal(h.cinematicSubmitted.length,1);
 const submitted=h.cinematicSubmitted[0];assert.equal(submitted.mode,"reference_to_video");
 assert.deepEqual(submitted.reference_images,[{type:"asset_id",asset_id:"person2"},{type:"asset_id",asset_id:"garden"},{type:"asset_id",asset_id:"person1"}]);
 assert.equal(h.audioUploads.length,0);assert.equal(h.clonedVoices.length,0);assert.equal(h.signedImages.length,0);
 assert.ok(!h.events.includes("public-voices")&&!h.events.includes("background"));
});

test("three offscreen portraits keep their original references without avatar or silence assets",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.request.teamVideoSpeechMode="voiceover";input.request.withNarration=false;
 input.request.inspirationImages.push({role:"character",characterIndex:3,voiceMode:"provided",data:"A".repeat(64),mimeType:"image/png"});
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
  assert.ok(pending.isAiVideoProviderPending(error));assert.ok(pending.isAiMediaPendingVideo(error.task));
  assert.equal(error.task.temporaryAvatarGroupIds.length,0);assert.equal(error.task.temporaryAssetIds.length,4);return true;
 });
 assert.equal(h.submitted.length,0);assert.equal(h.cinematicSubmitted.length,1);assert.equal(h.audioUploads.length,0);assert.equal(h.clonedVoices.length,0);
});

test("a silent exact-dialogue tail keeps both portraits visible instead of requiring an invented speaker",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.plan.scenes.push({...input.plan.scenes[0],spokenLine:"",spokenTurns:[]});
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
 const scenes=h.submitted[0].scenes;
 assert.equal(scenes.length,4);assert.equal(h.audioUploads.length,1);assert.equal(h.clonedVoices.length,2);
 assert.ok(scenes.slice(0,2).every(scene=>scene.type==="avatar_video"&&typeof scene.input.script==="string"));
 assert.ok(scenes.slice(2).every(scene=>scene.type==="avatar_video"&&scene.input.audio_asset_id==="silence"&&scene.input.script===undefined));
});

test("an exact offscreen AI turn remains separate from the two real speakers without creating another person",async()=>{
 const h=providerHarness(),input=args();input.request.exactDialogue!.splice(1,0,{speaker:"ai_voice",text:"Le jardin vous attend."});
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
 const scenes=h.submitted[0].scenes;
 assert.equal(scenes.length,3);assert.equal(scenes[1].type,"image");
 if(scenes[1].type==="image"){assert.equal(scenes[1].source.asset_id,"garden");assert.equal(scenes[1].script,"Le jardin vous attend.");assert.equal(scenes[1].voice_id,"ai-voice");}
 assert.deepEqual(scenes.filter(scene=>scene.type==="avatar_video").map(scene=>scene.input.voice_id),["cloned-voice1","cloned-voice2"]);
 assert.equal(h.audioUploads.length,0);assert.equal(h.clonedVoices.length,2);
});

test("voiceover without a portrait generates a native moving scene instead of a still image or public avatar",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.request.teamVideoSpeechMode="voiceover";input.request.withNarration=false;input.request.inspirationImages=[];
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
 assert.equal(h.submitted.length,0);assert.equal(h.cinematicSubmitted.length,1);
 assert.equal(h.cinematicSubmitted[0].mode,"text_to_video");assert.equal(h.cinematicSubmitted[0].resolution,"768p");
 assert.equal(h.cinematicSubmitted[0].aspect_ratio,"9:16");assert.ok(!h.events.includes("background"));
 assert.equal(h.audioUploads.length,0);assert.equal(h.clonedVoices.length,0);assert.ok(!h.events.includes("public-voices"));
});

test("supplier reservation uses the actual prepared Auto words instead of the selected eight seconds",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.request.durationSeconds=8;input.request.videoResolution="1080p";
 const text="Bonjour à tous. ".repeat(50);input.plan.scenes[0].spokenTurns=[{reference:3,speaker:"David",text}];
 let accepted: pending.AiVideoProviderPending | undefined;
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
  assert.ok(pending.isAiVideoProviderPending(error));accepted=error;assert.equal(error.task.estimatedCostMicroUsd,12_160_000);return true;
 });
 assert.equal(h.reservations[0].estimatedCostMicroUsd,12_160_000);assert.equal(h.commits.length,0,"accepted ID is exposed before supplier accounting awaits");
 await accepted!.recordAcceptance();assert.equal(h.commits[0].actualCostMicroUsd,12_160_000);
 assert.equal(h.submitted.length,1);const scene=h.submitted[0].scenes[0];assert.equal(scene.type,"avatar_video");
 if(scene.type==="avatar_video")assert.equal(scene.input.script,text);
});

test("invalid temporary identifiers stop before a paid render instead of failing while constructing its pending task",async()=>{
 const h=providerHarness({invalidTemporaryIds:true});
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()));
 assert.equal(h.submitted.length,0);assert.ok(h.events.includes("rollback"));assert.equal(h.commits.length,0);
});

test("the bounded supplier estimate supports long accepted speech and rejects only malformed monetary values",()=>{
 const base={provider:"heygen-direct",model:"heygen-avatar-iv",videoId:"video-1",temporaryVoiceIds:[],temporaryAvatarGroupIds:[],temporaryAssetIds:[]};
 assert.ok(pending.isAiMediaPendingVideo({...base,estimatedCostMicroUsd:400_000_000}));
 for(const cost of [-1,Infinity,NaN,400_000_001])assert.ok(!pending.isAiMediaPendingVideo({...base,estimatedCostMicroUsd:cost}));
});
