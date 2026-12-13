import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readInrAgentFrozenMediaSettings } from "../../lib/inrAgentFrozenMediaSettings.ts";
import { inrAgentManualCreditAvailability, inrAgentManualPublishCreditBudget } from "../../lib/inrAgentManualCreditPolicy.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

test("the complete manual publication budget shares native formats and includes optional voiceover",()=>{
  const args={kind:"image" as const,imageCount:1,channels:["facebook","instagram","site_web"]};
  assert.equal(inrAgentManualPublishCreditBudget(args),7);
  assert.equal(inrAgentManualPublishCreditBudget({...args,channels:[...args.channels,"tiktok"]}),14);
  assert.equal(inrAgentManualPublishCreditBudget({...args,imageCount:3,channels:[...args.channels,"tiktok"]}),42);
  assert.equal(inrAgentManualPublishCreditBudget({...args,imageCount:5}),35);
  assert.equal(inrAgentManualPublishCreditBudget({...args,imageCount:5,channels:[...args.channels,"tiktok"]}),70);
  assert.equal(inrAgentManualPublishCreditBudget({...args,stockOnly:true}),0);
  assert.equal(inrAgentManualCreditAvailability({ready:true,unlimited:false,remaining:0,required:0,stockOnly:true}).allowed,true);
  const videoBudget=inrAgentManualPublishCreditBudget({...args,kind:"video",imageCount:0,channels:[...args.channels,"tiktok","youtube_shorts"]});
  assert.equal(videoBudget,47,"Veo Lite720p8s avec voix off IA native40cr + préparation Libre7cr");
  assert.equal(inrAgentManualCreditAvailability({ready:true,unlimited:false,remaining:46,required:videoBudget}).allowed,false);
  assert.equal(inrAgentManualCreditAvailability({ready:true,unlimited:false,remaining:47,required:videoBudget}).allowed,true);
});

test("manual availability rejects negative, zero and positive-but-insufficient balances",()=>{
  for(const remaining of [-200,0,6,41]) assert.equal(inrAgentManualCreditAvailability({ready:true,unlimited:false,remaining,required:42}).allowed,false);
  assert.equal(inrAgentManualCreditAvailability({ready:true,unlimited:false,remaining:42,required:42}).allowed,true);
  assert.equal(inrAgentManualCreditAvailability({ready:true,unlimited:true,remaining:-200,required:42}).allowed,true);
  assert.equal(inrAgentManualCreditAvailability({ready:false,unlimited:true,remaining:500,required:42}).allowed,false);
  assert.equal(inrAgentManualCreditAvailability({ready:true,unlimited:false,remaining:0,required:0}).allowed,false);
});

test("instant history and the availability check use the same next-publication mix, scoped to the account",async()=>{
  const filters:unknown[]=[];
  const supabase={from:(table:string)=>{
    assert.equal(table,"inr_agent_actions");const query={
      select:()=>query,eq:(key:string,value:unknown)=>{filters.push([key,value]);return query;},
      contains:(_key:string,value:unknown)=>{if((value as Record<string,unknown>).mediaType)return Promise.resolve({count:0,error:null});return query;},
      then:(resolve:(value:unknown)=>void)=>resolve({count:9,error:null}),
    };return query;
  }};
  const api=runtimeModules()<typeof import("../../lib/inrAgentInstantMediaState.ts")>("lib/inrAgentInstantMediaState.ts");
  const mix=await api.loadInstantMediaMixState(supabase,"account-A",{image:true,carousel:true,video:true});
  assert.equal(mix.mediaKind,"video");assert.equal(mix.historyAvailable,true);
  assert.equal(filters.filter(filter=>JSON.stringify(filter)===JSON.stringify(["user_id","account-A"])).length,2);
  for (const [choice, count] of [["carousel5",5],["imageBank",1],["video8s",0]] as const) {
    const weights = { singleImage:0, carousel3:0, carousel5:0, video8s:0, imageBank:0, [choice]:100 };
    const next = await api.loadInstantMediaMixState(supabase, "account-A", { carousel:false, video:false }, weights);
    assert.equal(next.mediaChoice, choice);
    assert.equal(next.imageCount, count);
    if (choice === "video8s") assert.equal(next.videoDurationSeconds, 8);
  }
});

test("legacy carousel checkpoint restores its original count, source and slider after a weighted mix is saved", () => {
  const criteria = "existing-slot-criteria";
  const signature = createHash("sha256").update(JSON.stringify([criteria, "image", 3, "ai_generation", 20])).digest("hex");
  assert.deepEqual(readInrAgentFrozenMediaSettings(signature, criteria), {
    kind: "image", count: 3, preferredMediaSource: "ai_generation", studioMediaPreferencePercent: 20,
  });
  assert.equal(readInrAgentFrozenMediaSettings(signature, "new-slot-criteria"), null);
});
