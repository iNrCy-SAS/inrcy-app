import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import type * as Preparation from "../../lib/aiVideoHeygenPreparation.ts";
import type * as Api from "../../lib/aiVideoHeygenApi.ts";
import type { AiMediaPendingVideo } from "../../lib/aiMediaPendingVideo.ts";

const accountId = "11111111-1111-4111-8111-111111111111", jobId = "22222222-2222-4222-8222-222222222222";
const key = "inrcy-" + "a".repeat(40);
const task: AiMediaPendingVideo = { provider: "heygen-direct", model: "heygen-avatar-iv", videoId: "voice-preparation", stage: "voice_preparation",
  temporaryVoiceIds: ["original-voice"], temporaryAvatarGroupIds: ["original-group"], temporaryAssetIds: ["original-background"], estimatedCostMicroUsd: 640_000 };
function fixture(): Preparation.HeygenPreparedStudioVideo { return { version: 1, accountId, jobId, createdAt: Date.now(), state: "waiting", idempotencyKey: key,
  reservation: null, input: { title: key, resolution: "1080p", aspect_ratio: "9:16", scenes: [{ type: "avatar_video", input: { type: "avatar", avatar_id: "original-avatar",
    background: { type: "image", source: { type: "asset_id", asset_id: "original-background" } }, remove_background: true,
    script: "Bonjour, voici le texte privé inchangé.", voice_id: "original-voice" } }] } }; }
function harness(options: { state?: "ACTIVE" | "PENDING" | "FAILED"; voiceReadFails?: boolean; submit?: "uncertain" | "rejected"; saveFailsAt?: "submitting" | "submitted"; receiptFails?: boolean; leaseLost?: boolean; leaseLostAfterFence?: boolean } = {}) {
  const events: string[] = [], posts: unknown[] = [];
  let stored = fixture();
  const load = runtimeModules({ "@/lib/aiGatewayAccountGuard": {
    commitAiGatewayAccountAttempt: async () => { events.push("commit"); }, rollbackAiGatewayAccountAttempt: async () => { events.push("rollback"); },
  } });
  const api = load<typeof Api>("lib/aiVideoHeygenApi.ts"), runtime = load<typeof Preparation>("lib/aiVideoHeygenPreparation.ts");
  const run = (now?: number) => runtime.resumeHeygenVoicePreparation({ task, preparation: structuredClone(stored), now,
    client: { getVoiceStatus: async id => { assert.equal(id, "original-voice"); events.push("get-voice"); if(options.voiceReadFails)throw new api.HeygenApiError(503,"request_failed"); return options.state || "PENDING"; },
      submitVideo: async (input, idempotency) => { assert.equal(stored.state, "submitting", "the durable fence must precede POST"); assert.equal(idempotency, key); posts.push(input); events.push("post-video");
        if (options.submit) throw new api.HeygenApiError(options.submit === "rejected" ? 402 : 0, "request_failed", options.submit === "uncertain"); return "accepted-video"; } },
    save: async value => { assert.ok(value.version === 1); events.push("save:" + value.state); if (value.state === options.saveFailsAt) throw new Error("private storage unavailable"); stored = structuredClone(value); },
    accepted: async id => { events.push("receipt:" + id); if (options.receiptFails) throw new Error("metadata unavailable"); },
    assertLease: async () => { events.push("assert-lease"); if (options.leaseLost || options.leaseLostAfterFence && stored.state === "submitting") throw new Error("lease lost"); },
  });
  return { runtime, run, posts, events, get stored() { return stored; }, set stored(value) { stored = value; } };
}

test("accepted voice creation can return its ID immediately and its status is checked by read-only calls", async () => {
  const load = runtimeModules(), api = load<typeof Api>("lib/aiVideoHeygenApi.ts");
  const methods: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "synthetic", fetch: async (_url, input) => {
    methods.push(input?.method || "GET"); return Response.json({ data: input?.method === "POST" ? { voice_id: "original-voice" } : { status: "PENDING" } });
  } });
  assert.equal(await client.createVoice("https://owned.invalid/sample.wav", "Voice", "fr", key, undefined, undefined, false), "original-voice");
  assert.deepEqual(methods, ["POST"]); assert.equal(await client.getVoiceStatus("original-voice"), "PENDING"); assert.deepEqual(methods, ["POST", "GET"]);
});

test("an accepted voice can remain pending beyond the old 45 polls without cloning again, failing or consuming credits", async () => {
  const h = harness();
  for (let poll = 0; poll < 80; poll++) assert.deepEqual(await h.run(), { status: "pending" });
  assert.equal(h.posts.length, 0); assert.equal(h.events.filter(item => item === "get-voice").length, 80);
  assert.ok(!h.events.includes("commit") && !h.events.includes("rollback")); assert.equal(h.stored.state, "waiting");
  assert.doesNotMatch(JSON.stringify(task), /texte privé|script|https:/);
});

test("activation submits exactly the original voice, avatar, scene and decor once, then recovery only follows the accepted render", async () => {
  const h = harness({ state: "ACTIVE" }); const original = structuredClone(h.stored.input);
  assert.deepEqual(await h.run(), { status: "submitted", videoId: "accepted-video" });
  assert.equal(h.posts.length, 1); assert.deepEqual(h.posts[0], original);
  assert.ok(h.events.indexOf("save:submitting") < h.events.indexOf("post-video"));
  assert.ok(h.events.indexOf("save:submitted") > h.events.indexOf("post-video"));
  assert.deepEqual(await h.run(), { status: "submitted", videoId: "accepted-video" });
  assert.equal(h.posts.length, 1); assert.equal(h.events.filter(item => item === "get-voice").length, 1);
});

test("a transient voice status read leaves the same durable preparation for recovery without charging or submitting",async()=>{
  const options={state:"ACTIVE" as const,voiceReadFails:true},h=harness(options),original=structuredClone(h.stored);
  await assert.rejects(h.run(original.createdAt+90_000),/request_failed/);
  assert.deepEqual(h.stored,original);assert.equal(h.posts.length,0);assert.ok(!h.events.includes("commit")&&!h.events.includes("rollback"));
  options.voiceReadFails=false;
  assert.deepEqual(await h.run(original.createdAt+120_000),{status:"submitted",videoId:"accepted-video"});
  assert.deepEqual(h.posts,[original.input]);assert.equal(h.posts.length,1);
});

test("the actual API serializes the explicit Avatar IV pin without altering a native scene", async () => {
  const load=runtimeModules(), api=load<typeof Api>("lib/aiVideoHeygenApi.ts");
  const scene: Api.HeygenStudioScene={type:"avatar_video",input:{type:"avatar",avatar_id:"original-avatar",engine:{type:"avatar_iv"},remove_background:false,script:"Bonjour.",voice_id:"original-voice"}};
  const input={title:key,resolution:"1080p",aspect_ratio:"9:16",scenes:[scene]};
  const bodies:unknown[]=[];
  const client=api.createHeygenApiClient({apiKey:"synthetic",fetch:async (_url,request)=>{
    assert.equal(request?.method,"POST");bodies.push(JSON.parse(String(request?.body)));
    return Response.json({data:{video_id:"accepted-video"}});
  }});
  assert.equal(await client.submitVideo(input,key),"accepted-video");
  assert.deepEqual(bodies,[{type:"studio",...input}]);
});

test("native full-scene preparations keep Avatar IV and the original voice through pending recovery with one submission", async () => {
  for(const removeBackground of [false,undefined]) for(const pin of [true,false]){
    const options={state:"PENDING" as "PENDING"|"ACTIVE"};const h=harness(options), preparation=h.stored;
    const scene=preparation.input.scenes[0];assert.equal(scene.type,"avatar_video");if(scene.type!=="avatar_video")throw Error("Expected avatar fixture");
    delete scene.input.background;
    if(removeBackground===undefined)delete scene.input.remove_background;else scene.input.remove_background=removeBackground;
    if(pin)scene.input.engine={type:"avatar_iv"};
    h.stored=preparation;const original=structuredClone(preparation.input);
    assert.deepEqual(await h.run(),{status:"pending"});assert.equal(h.posts.length,0);
    options.state="ACTIVE";
    assert.deepEqual(await h.run(),{status:"submitted",videoId:"accepted-video"});
    assert.deepEqual(h.posts,[original]);
    assert.deepEqual(await h.run(),{status:"submitted",videoId:"accepted-video"});assert.equal(h.posts.length,1);
  }
});

test("legacy cutout preparations still resume with or without the explicit Avatar IV pin", async () => {
  for(const pin of [false,true]){
    const h=harness({state:"ACTIVE"}), preparation=h.stored, scene=preparation.input.scenes[0];
    assert.equal(scene.type,"avatar_video");if(scene.type!=="avatar_video")throw Error("Expected avatar fixture");
    if(pin)scene.input.engine={type:"avatar_iv"};h.stored=preparation;
    const original=structuredClone(preparation.input);
    assert.deepEqual(await h.run(),{status:"submitted",videoId:"accepted-video"});assert.deepEqual(h.posts,[original]);
    await h.run();assert.equal(h.posts.length,1);
  }
});

test("private preparation rejects mixed scene backgrounds and every non-whitelisted engine setting", () => {
  const h=harness();
  for(const patch of [
    {engine:null},{engine:"avatar_iv"},{engine:[]},{engine:{}},{engine:{type:"avatar_6"}},
    {engine:{type:"avatar_iv",version:6}},{engine:{type:"avatar_iv",url:"https://untrusted.invalid"}},
    {remove_background:false},{remove_background:undefined},{remove_background:null},
    {remove_background:true,background:undefined},{remove_background:false,background:null},
    {remove_background:false,background:undefined,scale:2},
  ]){
    const preparation=fixture(), scene=preparation.input.scenes[0];assert.equal(scene.type,"avatar_video");
    if(scene.type!=="avatar_video")throw Error("Expected avatar fixture");Object.assign(scene.input,patch);
    assert.throws(()=>h.runtime.assertHeygenPreparedVideo(preparation,{accountId,jobId},task),/preparation_invalid/);
    assert.equal(h.posts.length,0);
  }
});

test("explicit failed clones and the bounded preparation timeout release the reservation before any render", async () => {
  for (const failed of [false, true]) {
    const h = harness({ state: failed ? "FAILED" : "PENDING" });
    assert.deepEqual(await h.run(failed ? undefined : h.stored.createdAt + 20 * 60_000 + 1), { status: "failed", code: failed ? "voice_clone_failed" : "voice_preparation_timeout" });
    assert.equal(h.posts.length, 0); assert.equal(h.stored.state, "failed"); assert.ok(h.events.includes("rollback")); assert.ok(!h.events.includes("commit"));
  }
});

test("a lost lease or unavailable submission fence prevents the billable POST", async () => {
  for (const options of [{ leaseLost: true }, { saveFailsAt: "submitting" as const }]) {
    const h = harness({ state: "ACTIVE", ...options }); await assert.rejects(h.run()); assert.equal(h.posts.length, 0); assert.equal(h.stored.state, "waiting");
  }
});

test("a definite submission rejection releases credits; an ambiguous response never issues a second video", async () => {
  const rejected = harness({ state: "ACTIVE", submit: "rejected" });
  assert.deepEqual(await rejected.run(), { status: "failed", code: "submission_rejected" }); assert.ok(rejected.events.includes("rollback"));
  const uncertain = harness({ state: "ACTIVE", submit: "uncertain" });
  assert.deepEqual(await uncertain.run(), { status: "pending" }); assert.equal(uncertain.stored.state, "submitting");
  for (let poll = 0; poll < 4; poll++) assert.deepEqual(await uncertain.run(), { status: "pending" });
  assert.equal(uncertain.posts.length, 1); assert.ok(uncertain.events.includes("commit")); assert.ok(!uncertain.events.includes("rollback"));
  assert.deepEqual(await uncertain.run(uncertain.stored.createdAt + 20 * 60_000 + 1), { status: "failed", code: "submission_uncertain" });
  assert.equal(uncertain.posts.length, 1);
});

test("losing the lease after the durable fence cannot create a video from this worker or a retry", async () => {
  const h = harness({ state: "ACTIVE", leaseLostAfterFence: true });
  await assert.rejects(h.run(), /lease lost/); assert.equal(h.stored.state, "submitting"); assert.equal(h.posts.length, 0);
  assert.deepEqual(await h.run(), { status: "pending" }); assert.equal(h.posts.length, 0);
});

test("a preparation that later reports FAILED is never replaced with an AI voice or submitted", async () => {
  const options = { state: "PENDING" as "PENDING" | "ACTIVE" | "FAILED" };
  const h = harness(options); assert.deepEqual(await h.run(), { status: "pending" });
  options.state = "FAILED"; assert.deepEqual(await h.run(), { status: "failed", code: "voice_clone_failed" });
  assert.equal(h.posts.length, 0); assert.ok(h.events.includes("rollback"));
});

test("either independent acknowledgement retains the accepted ID and losing both never retries the POST", async () => {
  for (const options of [{ saveFailsAt: "submitted" as const }, { receiptFails: true }]) {
    const h = harness({ state: "ACTIVE", ...options }); assert.deepEqual(await h.run(), { status: "submitted", videoId: "accepted-video" }); assert.equal(h.posts.length, 1);
  }
  const h = harness({ state: "ACTIVE", receiptFails: true, saveFailsAt: "submitted" });
  await assert.rejects(h.run(), /receipt_unavailable/); assert.equal(h.stored.state, "submitting");
  assert.deepEqual(await h.run(), { status: "pending" }); assert.equal(h.posts.length, 1);
});

test("private preparation rejects changed scope, foreign voice substitution, URLs and oversized untrusted scenes", () => {
  const h = harness();
  for (const bad of [ { ...fixture(), accountId: jobId }, { ...fixture(), token: "secret" },
    { ...fixture(), input: { ...fixture().input, scenes: [{ type: "image", source: { type: "url", url: "https://private.invalid" }, script: "x", voice_id: "foreign-voice" }] } },
    { ...fixture(), input: { ...fixture().input, scenes: Array(51).fill(fixture().input.scenes[0]) } } ]) {
    assert.throws(() => h.runtime.assertHeygenPreparedVideo(bad, { accountId, jobId }, task), /preparation_invalid/);
  }
});
