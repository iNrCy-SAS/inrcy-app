import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import type * as Preparation from "../../lib/aiVideoHeygenPreparation.ts";
import type * as Api from "../../lib/aiVideoHeygenApi.ts";
import type { AiMediaPendingVideo } from "../../lib/aiMediaPendingVideo.ts";
import { HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD } from "../../lib/aiMediaHeygenBilling.ts";

const accountId="11111111-1111-4111-8111-111111111111",jobId="22222222-2222-4222-8222-222222222222",key="inrcy-"+"a".repeat(40);
function fixture(publicVoices=false):{task:AiMediaPendingVideo;prepared:Preparation.HeygenPreparedCinematicAvatarVideo}{
  const voices=publicVoices?["public-alice","public-bob"]:["clone-alice","clone-bob"];
  return {task:{provider:"heygen-direct",model:"heygen-cinematic-avatar",videoId:"voice-preparation",stage:"voice_preparation",preparedVoice:true,
    temporaryVoiceIds:publicVoices?[]:voices,temporaryAvatarGroupIds:["group-alice","group-bob"],temporaryAssetIds:["photo-alice","photo-bob","original-decor"],estimatedCostMicroUsd:5_000_000},
    prepared:{version:2,kind:"cinematic_avatar",accountId,jobId,createdAt:Date.now(),state:"waiting",idempotencyKey:key,
      reservation:{id:"same-reservation",accountId,state:"reserved",estimatedInputTokens:0,reservedOutputTokens:0,estimatedCostMicroUsd:5_000_000,windowIds:{day:"2026-12-10",month:"2026-12"}},
      input:{type:"cinematic_avatar",model:"heygen_video_1",title:key,prompt:'Alice says "Bonjour." Bob replies "Bienvenue." in the supplied shop.',
        avatar_id:["look-alice","look-bob"],references:[{type:"asset_id",asset_id:"original-decor"}],aspect_ratio:"16:9",resolution:"720p",duration:10,enhance_prompt:false},
      voiceBindings:[{groupId:"group-alice",lookId:"look-alice",voiceId:voices[0]},{groupId:"group-bob",lookId:"look-bob",voiceId:voices[1]}]}};
}
function harness(options:{publicVoices?:boolean;voiceState?:"ACTIVE"|"PENDING"|"FAILED";bindError?:"pending"|"failed"|"readback";
  submit?:"uncertain"|"rejected"|"not_ready"|"in_progress";saveFailsAt?:"submitting"|"submitted";receiptFails?:boolean;lostLeaseAt?:number}={}){
  const events:string[]=[],posts:Api.HeygenCinematicAvatarRequest[]=[],bindings:string[]=[],accepted:string[]=[];
  const settlements:Array<{id:string;cost:number}>=[],chargedReservations=new Map<string,number>();
  const {task,prepared}=fixture(options.publicVoices);
  let stored=prepared,leases=0,now=stored.createdAt+19*60_000;
  const load=runtimeModules({"@/lib/aiGatewayAccountGuard":{commitAiGatewayAccountAttempt:async(args:{reservation:{id:string}|null;actualCostMicroUsd:number})=>{
    events.push("commit");assert.ok(args.reservation);settlements.push({id:args.reservation.id,cost:args.actualCostMicroUsd});
    // The service boundary mirrors the real guard's atomic reservation-ID fence.
    if(!chargedReservations.has(args.reservation.id))chargedReservations.set(args.reservation.id,args.actualCostMicroUsd);
  },rollbackAiGatewayAccountAttempt:async()=>events.push("rollback")}});
  const api=load<typeof Api>("lib/aiVideoHeygenApi.ts"),runtime=load<typeof Preparation>("lib/aiVideoHeygenPreparation.ts");
  const client={getVoiceStatus:async(id:string)=>{events.push("voice:"+id);return options.voiceState||"ACTIVE" as const;},
    bindAvatarVoice:async(groupId:string,voiceId:string,bindingKey:string)=>{
      bindings.push(groupId+":"+voiceId);events.push("bind:"+groupId);assert.match(bindingKey,/^inrcy-[a-f0-9]{40}-voice-[01]$/);
      if(options.bindError)throw new api.HeygenApiError(options.bindError==="pending"?409:options.bindError==="failed"?403:0,"binding_test");
    },
    submitVideo:async()=>assert.fail("Cinematic Avatar must never submit a Studio request"),
    submitCinematicAvatarVideo:async(input:Api.HeygenCinematicAvatarRequest,idempotencyKey:string)=>{
      events.push("post");posts.push(structuredClone(input));assert.equal(idempotencyKey,key);assert.equal(stored.state,"submitting");
      if(options.submit)throw new api.HeygenApiError(options.submit==="uncertain"?503:options.submit==="rejected"?400:409,
        options.submit==="not_ready"?"resource_not_ready":options.submit==="in_progress"?"request_in_progress":"test",options.submit==="uncertain");
      return "accepted-cinematic";
    }};
  const run=()=>runtime.resumeHeygenVoicePreparation({task,preparation:structuredClone(stored),client,now,
    save:async value=>{events.push("save:"+value.state);if(value.state===options.saveFailsAt)throw Error("save lost");stored=structuredClone(value) as Preparation.HeygenPreparedCinematicAvatarVideo;},
    accepted:async id=>{if(options.receiptFails)throw Error("receipt lost");accepted.push(id);},
    assertLease:async()=>{leases++;if(leases===options.lostLeaseAt)throw Error("lease lost");}});
  return {runtime,api,client,task,events,posts,bindings,accepted,settlements,chargedReservations,run,get stored(){return stored;},set stored(value){stored=value;},set now(value:number){now=value;}};
}

test("v2 retains both selected voices through long preparation binds before a durable fence and submits its immutable payload once",async()=>{
  const options={voiceState:"PENDING" as "ACTIVE"|"PENDING"},h=harness(options),original=structuredClone(h.stored.input);
  assert.deepEqual(await h.run(),{status:"pending"});assert.deepEqual(h.bindings,[]);assert.deepEqual(h.posts,[]);
  options.voiceState="ACTIVE";assert.deepEqual(await h.run(),{status:"submitted",videoId:"accepted-cinematic"});
  assert.deepEqual(h.bindings,["group-alice:clone-alice","group-bob:clone-bob"]);assert.deepEqual(h.posts,[original]);
  assert.ok(h.events.indexOf("bind:group-bob")<h.events.indexOf("save:submitting"));assert.ok(h.events.indexOf("save:submitting")<h.events.indexOf("post"));
  assert.deepEqual(await h.run(),{status:"submitted",videoId:"accepted-cinematic"});assert.equal(h.posts.length,1);assert.equal(h.bindings.length,2);
  assert.deepEqual(h.accepted,["accepted-cinematic"]);assert.ok(!h.events.includes("rollback"));
});

test("public voices still require binding preparation even when no clone exists",async()=>{
  const h=harness({publicVoices:true});assert.deepEqual(h.task.temporaryVoiceIds,[]);
  assert.deepEqual(await h.run(),{status:"submitted",videoId:"accepted-cinematic"});
  assert.deepEqual(h.bindings,["group-alice:public-alice","group-bob:public-bob"]);
  assert.ok(h.events.includes("voice:public-alice")&&h.events.includes("voice:public-bob"));assert.equal(h.posts.length,1);
});

test("not-ready binding or an unconfirmed readback waits without a render and a forbidden binding fails without substitution",async()=>{
  for(const bindError of ["pending","readback"] as const){
    const options:{bindError?:"pending"|"readback"}={bindError},h=harness(options);
    assert.deepEqual(await h.run(),{status:"pending"});assert.equal(h.stored.state,"waiting");assert.equal(h.posts.length,0);
    options.bindError=undefined;assert.deepEqual(await h.run(),{status:"submitted",videoId:"accepted-cinematic"});assert.equal(h.posts.length,1);
  }
  const h=harness({bindError:"failed"});assert.deepEqual(await h.run(),{status:"failed",code:"voice_binding_failed",diagnostic:{phase:"voice_binding",statusCode:403,upstreamCode:"binding_test"}});
  assert.equal(h.posts.length,0);assert.ok(!h.events.includes("rollback"));assert.equal(h.stored.voiceBindings[0].voiceId,"clone-alice");
  assert.deepEqual(h.settlements,[{id:"same-reservation",cost:2*HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD}]);
});

test("terminal voice lookup and binding failures retain only safe diagnostics through a failed checkpoint replay",async()=>{
  for(const phase of ["voice_status","voice_binding"] as const){
    for(const statusCode of [400,403,404]){
      const h=harness(),operation=phase==="voice_status"?"get_voice":"patch_avatar";
      let failedCalls=0;
      const failure=async()=>{failedCalls++;throw new h.api.HeygenApiError(statusCode,"invalid_voice",false,{operation,parameter:"voice_id",reason:"https://private.invalid/?token=secret"});};
      if(phase==="voice_status")h.client.getVoiceStatus=failure;else h.client.bindAvatarVoice=failure;
      const diagnostic={phase,statusCode,upstreamCode:"invalid_voice",operation};
      const expected={status:"failed",code:"voice_binding_failed",diagnostic};
      assert.deepEqual(await h.run(),expected);
      assert.deepEqual(h.stored.failureDiagnostic,diagnostic);
      const calls=failedCalls;
      assert.deepEqual(await h.run(),expected);assert.equal(failedCalls,calls);
      assert.equal(h.posts.length,0);
      assert.doesNotMatch(JSON.stringify(h.stored.failureDiagnostic),/https:|secret|voice_id|clone-alice|group-alice/);
    }
  }
});

test("new failure diagnostics reject arbitrary fields and operations while old failed checkpoints remain accepted",()=>{
  const h=harness();
  const assertPrepared:typeof Preparation.assertHeygenPreparedVideo=h.runtime.assertHeygenPreparedVideo;
  const failed={...h.stored,state:"failed" as const,failureCode:"voice_binding_failed" as const};
  assertPrepared(failed,{accountId,jobId},h.task);
  const valid={phase:"voice_status",statusCode:404,upstreamCode:"not_found",operation:"get_voice"};
  assertPrepared({...failed,failureDiagnostic:valid},{accountId,jobId},h.task);
  for(const diagnostic of [
    {...valid,url:"https://private.invalid/?token=secret"},
    {...valid,upstreamCode:"https://private.invalid"},
    {...valid,operation:"get_voice_private_id"},
    {...valid,operation:"patch_avatar"},
    {...valid,statusCode:600},
    {...valid,statusCode:400.5},
  ])assert.throws(()=>assertPrepared({...failed,failureDiagnostic:diagnostic},{accountId,jobId},h.task),/preparation_invalid/);
  assert.throws(()=>assertPrepared({...h.stored,failureDiagnostic:valid},{accountId,jobId},h.task),/preparation_invalid/);
});

test("transient provider errors stay pending without persisting a failure or settling the reservation",async()=>{
  for(const phase of ["voice_status","voice_binding"] as const){
    for(const statusCode of [0,409,429,500,502,503,504]){
      const h=harness(),failure=async()=>{throw new h.api.HeygenApiError(statusCode,"temporarily_unavailable");};
      if(phase==="voice_status")h.client.getVoiceStatus=failure;else h.client.bindAvatarVoice=failure;
      assert.deepEqual(await h.run(),{status:"pending"});assert.equal(h.stored.state,"waiting");
      assert.equal(h.stored.failureDiagnostic,undefined);assert.deepEqual(h.settlements,[]);assert.equal(h.posts.length,0);
    }
  }
});

test("untrusted provider code or operation cannot enter a failed preparation diagnostic",async()=>{
  const h=harness();
  h.client.bindAvatarVoice=async()=>{throw new h.api.HeygenApiError(400,"https://private.invalid/?token=secret",false,{operation:"get_avatar_private_id",reason:"raw private reason"});};
  assert.deepEqual(await h.run(),{status:"failed",code:"voice_binding_failed",diagnostic:{phase:"voice_binding",statusCode:400,upstreamCode:"request_failed"}});
  assert.doesNotMatch(JSON.stringify(h.stored.failureDiagnostic),/private|https:|secret|reason/);
});

test("the tracked private clone propagation grace ends at 120 seconds without another voice or video submission",async()=>{
  const h=harness();let attempts=0;
  h.client.bindAvatarVoice=async()=>{attempts++;throw new h.api.HeygenApiError(400,"invalid_parameter",false,{operation:"patch_avatar",reason:"avatar_voice_not_found"});};
  h.now=h.stored.createdAt+120_000;
  assert.deepEqual(await h.run(),{status:"pending"});assert.equal(h.stored.state,"waiting");assert.equal(attempts,1);
  assert.deepEqual(h.settlements,[]);assert.equal(h.posts.length,0);
  h.now=h.stored.createdAt+120_001;
  const failure={status:"failed",code:"voice_binding_failed",diagnostic:{phase:"voice_binding",statusCode:400,upstreamCode:"invalid_parameter",operation:"patch_avatar"}};
  assert.deepEqual(await h.run(),failure);assert.equal(h.stored.state,"failed");assert.equal(attempts,2);
  assert.deepEqual(await h.run(),failure);assert.equal(attempts,2);assert.equal(h.posts.length,0);
});

test("voice failure timeout failed persistence or a lost lease never starts a paid render",async()=>{
  const failed=harness({voiceState:"FAILED"});assert.deepEqual(await failed.run(),{status:"failed",code:"voice_clone_failed"});assert.equal(failed.posts.length,0);
  const expired=harness();expired.now=expired.stored.createdAt+21*60_000;assert.deepEqual(await expired.run(),{status:"failed",code:"voice_preparation_timeout"});assert.deepEqual(expired.bindings,[]);
  const unsaved=harness({saveFailsAt:"submitting"});await assert.rejects(unsaved.run(),/save lost/);assert.equal(unsaved.posts.length,0);
  const lost=harness({lostLeaseAt:4});await assert.rejects(lost.run(),/lease lost/);assert.equal(lost.stored.state,"submitting");
  assert.deepEqual(await lost.run(),{status:"pending"});assert.equal(lost.posts.length,0);
});

test("an ambiguous POST or in-flight idempotent request remains fenced and can never submit twice",async()=>{
  for(const submit of ["uncertain","in_progress"] as const){
    const h=harness({submit});assert.deepEqual(await h.run(),{status:"pending"});assert.equal(h.stored.state,"submitting");
    assert.deepEqual(await h.run(),{status:"pending"});assert.equal(h.posts.length,1);assert.equal(h.bindings.length,2);
    h.now=h.stored.createdAt+21*60_000;assert.deepEqual(await h.run(),{status:"failed",code:"submission_uncertain"});
    assert.ok(!h.events.includes("rollback"));assert.equal(h.posts.length,1);
  }
  const rejected=harness({submit:"rejected"});assert.deepEqual(await rejected.run(),{status:"failed",code:"submission_rejected"});assert.ok(!rejected.events.includes("rollback"));
  assert.deepEqual(rejected.settlements,[{id:"same-reservation",cost:2*HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD}]);
});

test("failed v2 preparation settles only created looks on the same reservation and a recovery cannot charge or submit again",async()=>{
  for(const options of [{bindError:"failed" as const},{voiceState:"FAILED" as const},{submit:"rejected" as const},{}]){
    const h=harness(options);
    if(Object.keys(options).length===0)h.now=h.stored.createdAt+21*60_000;
    const failure=await h.run();assert.equal(failure.status,"failed");
    const submitted=h.posts.length;
    assert.deepEqual(await h.run(),failure);assert.equal(h.posts.length,submitted);
    assert.deepEqual(h.settlements,[0,1].map(()=>({id:"same-reservation",cost:2*HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD})));
    assert.deepEqual([...h.chargedReservations],[['same-reservation',2*HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD]]);
    assert.ok(!h.events.includes("rollback"));assert.equal(h.stored.reservation!.state,"reserved");
  }
});

test("only an explicit resource-not-ready POST rejection can return to waiting with the same key and payload",async()=>{
  const options:{submit?:"not_ready"}={submit:"not_ready"},h=harness(options),original=structuredClone(h.stored.input);
  assert.deepEqual(await h.run(),{status:"pending"});assert.equal(h.stored.state,"waiting");assert.equal(h.posts.length,1);
  options.submit=undefined;assert.deepEqual(await h.run(),{status:"submitted",videoId:"accepted-cinematic"});
  assert.deepEqual(h.posts,[original,original]);assert.ok(!h.events.includes("rollback"));
});

test("either independent acknowledgement preserves the accepted ID and losing both cannot repeat the POST",async()=>{
  for(const options of [{saveFailsAt:"submitted" as const},{receiptFails:true},{saveFailsAt:"submitted" as const,receiptFails:true}]){
    const h=harness(options);
    if(options.saveFailsAt&&options.receiptFails)await assert.rejects(h.run(),/receipt_unavailable/);
    else assert.deepEqual(await h.run(),{status:"submitted",videoId:"accepted-cinematic"});
    await h.run();assert.equal(h.posts.length,1);
  }
});

test("v2 rejects changed scopes models bindings untracked assets and input fields before any voice or provider call",()=>{
  const h=harness(),valid=h.stored;
  const invalid:Array<(item:Preparation.HeygenPreparedCinematicAvatarVideo)=>void>=[
    item=>{item.accountId=jobId;},item=>{item.kind="studio" as "cinematic_avatar";},item=>{item.voiceBindings[0].groupId="foreign-group";},
    item=>{item.voiceBindings[0].lookId="look-bob";},item=>{item.voiceBindings[0].voiceId="replacement";},
    item=>{item.input.references=[{type:"asset_id",asset_id:"foreign-reference"}];},
    item=>{Object.assign(item.input,{voice_id:"replacement"});},item=>{Object.assign(item.input,{model:"seedance_2"});},
    item=>{Object.assign(item.input,{aspect_ratio:"1:1"});},item=>{Object.assign(item.input,{references:[{type:"url",url:"https://foreign.invalid"}]});},
  ];
  for(const change of invalid){const item=structuredClone(valid);change(item);assert.throws(()=>h.runtime.assertHeygenPreparedVideo(item,{accountId,jobId},h.task),/preparation_invalid/);}
  assert.deepEqual(h.events,[]);assert.deepEqual(h.posts,[]);
});
