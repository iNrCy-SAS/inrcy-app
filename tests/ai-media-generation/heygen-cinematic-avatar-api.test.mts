import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import type * as Api from "../../lib/aiVideoHeygenApi.ts";
import { isAiMediaPendingVideo } from "../../lib/aiMediaPendingVideo.ts";

const api:typeof Api=runtimeModules()<typeof Api>("lib/aiVideoHeygenApi.ts");
const key="inrcy-"+"a".repeat(40);
function input():Api.HeygenCinematicAvatarRequest{return {type:"cinematic_avatar",model:"heygen_video_1",prompt:'Alice says "Bonjour." beside the original counter.',
  avatar_id:["look-alice"],references:[{type:"asset_id",asset_id:"original-decor"}],aspect_ratio:"9:16",resolution:"720p",duration:8,enhance_prompt:false,title:key};}

test("Cinematic Avatar still submits the exact pinned model after Studio Avatar IV retires",async t=>{
  t.mock.method(Date, "now", () => Date.UTC(2027, 1, 1));
  const calls:Array<{url:string;options?:RequestInit}>=[],request=input();
  const client=api.createHeygenApiClient({apiKey:"synthetic-key",fetch:async(url,options)=>{calls.push({url:String(url),options});return Response.json({data:{video_id:"video-cinematic"}});}});
  assert.equal(await client.submitCinematicAvatarVideo(request,key),"video-cinematic");
  assert.equal(calls.length,1);assert.equal(calls[0].url,"https://api.heygen.com/v3/videos");assert.equal(calls[0].options?.method,"POST");
  assert.equal((calls[0].options?.headers as Record<string,string>)["Idempotency-Key"],key);
  assert.deepEqual(JSON.parse(String(calls[0].options?.body)),request);assert.equal(calls[0].options?.redirect,"error");
});

test("Cinematic uses the uploaded asset ID and a new look without Studio engine metadata after retirement", async t => {
  t.mock.method(Date, "now", () => Date.UTC(2027, 1, 1));
  const calls: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "synthetic", fetch: async (url, init) => {
    const path = new URL(String(url)).pathname;
    calls.push(init?.method + " " + path);
    if (path === "/v3/assets") return Response.json({ data: { asset_id: "portrait", url: "https://expired.invalid/image" } });
    if (path === "/v3/avatars") {
      assert.deepEqual(JSON.parse(String(init?.body)).file, { type: "asset_id", asset_id: "portrait" });
      return Response.json({ data: { avatar_item: { id: "look-alice" }, avatar_group: { id: "group-alice" } } });
    }
    if (path === "/v3/avatars/looks/look-alice") return Response.json({ data: { id: "look-alice", status: "completed" } });
    assert.deepEqual(JSON.parse(String(init?.body)), input());
    return Response.json({ data: { video_id: "accepted" } });
  } });
  const asset = await client.uploadImage(Buffer.from("photo"));
  const look = await client.createPhotoAvatar(asset, "Alice", key + "-alice");
  await client.waitForAvatar(look.id);
  assert.equal(await client.submitCinematicAvatarVideo({ ...input(), avatar_id: [look.id] }, key), "accepted");
  assert.deepEqual(calls, ["POST /v3/assets", "POST /v3/avatars", "GET /v3/avatars/looks/look-alice", "POST /v3/videos"]);
});

test("unsupported Cinematic Avatar settings references and foreign fields are rejected before network",async()=>{
  let calls=0;const client=api.createHeygenApiClient({apiKey:"synthetic",fetch:async()=>{calls++;throw Error("must not send");}});
  for(const patch of [{model:"seedance_2"},{type:"studio"},{duration:4},{duration:16},{duration:8.5},{resolution:"1080p"},{aspect_ratio:"1:1"},
    {prompt:""},{prompt:"a".repeat(10_001)},{avatar_id:[]},{avatar_id:["same","same"]},{avatar_id:["1","2","3","4"]},
    {voice_id:"foreign"},{script:"invented"},{fit:"cover"},{callback_url:"https://example.invalid"},
    {references:[{type:"url",url:"https://example.invalid/private"}]},{references:[{type:"asset_id",asset_id:"same"},{type:"asset_id",asset_id:"same"}]},
    {avatar_id:["1","2","3"],references:Array.from({length:7},(_,i)=>({type:"asset_id",asset_id:"image-"+i}))}]){
    await assert.rejects(client.submitCinematicAvatarVideo({...input(),...patch} as Api.HeygenCinematicAvatarRequest,key),/cinematic_avatar_input_invalid/);
  }
  assert.equal(calls,0);
  api.assertHeygenCinematicAvatarRequest({...input(),avatar_id:["1","2","3"],references:Array.from({length:6},(_,i)=>({type:"asset_id",asset_id:"image-"+i}))});
});

test("binding a selected voice PATCHes only its owned group and verifies the exact group and voice by GET",async()=>{
  const calls:Array<{url:string;method:string;body?:string;key?:string}>=[];
  const client=api.createHeygenApiClient({apiKey:"synthetic",fetch:async(url,options)=>{
    calls.push({url:String(url),method:options?.method||"GET",body:options?.body?String(options.body):undefined,key:(options?.headers as Record<string,string>)["Idempotency-Key"]});
    return Response.json({data:{id:"group-alice",default_voice_id:"selected-clone"}});
  }});
  await client.bindAvatarVoice("group-alice","selected-clone",key+"-voice-0");
  assert.deepEqual(calls,[{url:"https://api.heygen.com/v3/avatars/group-alice",method:"PATCH",body:JSON.stringify({default_voice_id:"selected-clone"}),key:key+"-voice-0"},
    {url:"https://api.heygen.com/v3/avatars/group-alice",method:"GET",body:undefined,key:undefined}]);
  for(const reply of [{id:"foreign",default_voice_id:"selected-clone"},{id:"group-alice",default_voice_id:"different-voice"}]){
    const mismatch=api.createHeygenApiClient({apiKey:"synthetic",fetch:async()=>Response.json({data:reply})});
    await assert.rejects(mismatch.bindAvatarVoice("group-alice","selected-clone",key),/binding_unconfirmed/);
  }
  const before=calls.length;await assert.rejects(client.bindAvatarVoice("https://foreign.invalid","selected-clone",key));assert.equal(calls.length,before);
});

test("private look naming is acknowledged by an exact GET readback before its known name is used in a prompt",async()=>{
  const name=key+"-p1",methods:string[]=[];
  const client=api.createHeygenApiClient({apiKey:"synthetic",fetch:async(url,options)=>{
    assert.equal(String(url),"https://api.heygen.com/v3/avatars/looks/look-alice");methods.push(options?.method||"GET");
    if(options?.method==="PATCH")assert.deepEqual(JSON.parse(String(options.body)),{name});
    return Response.json({data:{id:"look-alice",name}});
  }});
  await client.nameAvatarLook("look-alice",name,key+"-name-1");assert.equal(await client.getAvatarLookName("look-alice"),name);
  assert.deepEqual(methods,["PATCH","GET","GET"]);
  const mismatch=api.createHeygenApiClient({apiKey:"synthetic",fetch:async()=>Response.json({data:{id:"look-alice",name:"wrong"}})});
  await assert.rejects(mismatch.nameAvatarLook("look-alice",name,key),/avatar_name_response_invalid/);
});

test("an ambiguous Cinematic Avatar POST never retries and uses the existing GET /v3/videos reader",async()=>{
  for(const response of [()=>{throw Error("private network");},()=>Response.json({data:{}}),()=>Response.json({error:{code:"internal_error"}},{status:503})]){
    let posts=0;const client=api.createHeygenApiClient({apiKey:"synthetic",fetch:async()=>{posts++;return response();}});
    await assert.rejects(client.submitCinematicAvatarVideo(input(),key),error=>error instanceof api.HeygenApiError&&error.uncertain);
    assert.equal(posts,1);
  }
  const client=api.createHeygenApiClient({apiKey:"synthetic",fetch:async(url)=>{
    assert.equal(String(url),"https://api.heygen.com/v3/videos/accepted");return Response.json({data:{id:"accepted",status:"processing"}});
  }});
  assert.equal((await client.getVideo("accepted")).status,"processing");
});

test("Cinematic Avatar pending tasks allow public voice preparation with their own bounded resources only",()=>{
  const task={provider:"heygen-direct",model:"heygen-cinematic-avatar",videoId:"voice-preparation",stage:"voice_preparation",preparedVoice:true,
    temporaryVoiceIds:[],temporaryAvatarGroupIds:["group-alice"],temporaryAssetIds:["portrait"],estimatedCostMicroUsd:640_000};
  assert.ok(isAiMediaPendingVideo(task));
  for(const patch of [{temporaryAvatarGroupIds:[]},{temporaryAvatarGroupIds:["a","b","c","d"]},{temporaryVoiceIds:["a","b","c","d"]},
    {temporaryAssetIds:Array.from({length:7},(_,i)=>"asset-"+i)},{temporaryAssetIds:["https://foreign.invalid"]}])assert.equal(isAiMediaPendingVideo({...task,...patch}),false);
});
