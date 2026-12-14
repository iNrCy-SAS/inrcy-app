import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readInrAgentFrozenMediaSettings } from "../../lib/inrAgentFrozenMediaSettings.ts";
import { inrAgentManualCreditAvailability, inrAgentManualPublishCreditBudget } from "../../lib/inrAgentManualCreditPolicy.ts";
import { runtimeModules } from "./runtime-module-loader.mts";
import { sanitizeInrAgentAutomationSettings } from "../../lib/inrAgentSettings.ts";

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
  for (const [choice, count] of [["carousel5",5],["imageBank",1],["video8s",0],["librarySingle",1],["libraryVideo",0]] as const) {
    const weights = { singleImage:0, carousel3:0, carousel5:0, video8s:0, imageBank:0, librarySingle:0, libraryVideo:0, [choice]:100 };
    const next = await api.loadInstantMediaMixState(supabase, "account-A", { carousel:false, video:false }, weights);
    assert.equal(next.mediaChoice, choice);
    assert.equal(next.imageCount, count);
    if (choice === "video8s") assert.equal(next.videoDurationSeconds, 8);
    if (choice === "libraryVideo") assert.equal(next.videoDurationSeconds, undefined);
  }
});

test("instant mixed posts honor actual videos in the previous nine actions after source changes and photo fallbacks", async () => {
  const { loadInstantMediaMixState } = runtimeModules()<typeof import("../../lib/inrAgentInstantMediaState.ts")>("lib/inrAgentInstantMediaState.ts");
  const mix = { singleImage:0, carousel3:0, carousel5:0, video8s:5, imageBank:0, librarySingle:90, libraryVideo:5 };
  const history = Array.from({ length: 14 }, (_, index) => ({
    mediaType: index === 4 ? "video" : "image",
    mediaChoice: index === 4 || index === 13 ? "libraryVideo" : "librarySingle",
  }));
  let recentReads = 0;
  let unavailable = false;
  const supabase = { from(table: string) {
    assert.equal(table, "inr_agent_actions");
    let videoOnly = false;
    let projection = "";
    const query = {
      select(columns: string) { projection = columns; return query; },
      eq(key: string, value: string) {
        assert.equal(value, key === "user_id" ? "account-A" : "publish");
        return query;
      },
      contains(key: string, value: unknown) {
        if (key === "payload") { assert.deepEqual(value, { mediaType: "video" }); videoOnly = true; }
        else assert.deepEqual(value, { preparedManually: true, editorialPlan: false });
        return query;
      },
      order(key: string, options: { ascending: boolean }) {
        assert.ok(key === "created_at" || key === "id");
        assert.equal(options.ascending, false);
        return query;
      },
      async limit(n: number) {
        assert.equal(projection, "media_type:payload->>mediaType");
        assert.equal(n, 9);
        recentReads++;
        if (unavailable) return { error: "offline", data: null };
        return { error: null, data: history.slice(-n).map(row => ({media_type: row.mediaType})) };
      },
      then(resolve: (result: unknown) => void) {
        resolve({count: videoOnly ? history.filter(row => row.mediaType === "video").length : history.length, error: null});
      },
    };
    return query;
  } };
  const check = () => loadInstantMediaMixState(supabase, "account-A", {}, mix);
  const next = await check();
  assert.equal(next.mediaChoice, "libraryVideo");
  assert.equal(next.videoPublications, 1, "an imported video replaced with a photo remains a photo");
  for (let distance = 1; distance <= 9; distance++) {
    const recent = history[history.length - distance];
    recent.mediaType = "video";
    assert.equal((await check()).mediaChoice, "librarySingle");
    recent.mediaType = "image";
  }
  unavailable = true;
  const cautious = await check();
  assert.equal(cautious.mediaChoice, "librarySingle");
  assert.equal(cautious.historyAvailable, false);
  const videoOnly = await loadInstantMediaMixState(supabase, "account-A", {}, { ...mix, librarySingle:0, libraryVideo:50, video8s:50 });
  assert.equal(videoOnly.mediaKind, "video");
  history.push({mediaChoice: "libraryVideo", mediaType: "image"});
  assert.equal((await check()).mediaChoice, "librarySingle", "no catch-up after a fallback");
  assert.equal(recentReads, 11, "read recent posts only for a mixed video candidate");
});

test("the library needs no image or video quota, even if the generation wallet is unavailable",async()=>{
  const forbidden = async () => { throw new Error("No generation quota lookup expected"); };
  for (const mediaChoice of ["librarySingle","libraryVideo","imageBank"]) {
    const load=runtimeModules({
      "@/lib/supabaseAdmin":{supabaseAdmin:{}},
      "@/lib/aiMediaGenerationQuota":{getAiMediaQuotaSnapshot:forbidden},
      "@/lib/dashboardEditionServer":{getDashboardEditionForAccountId:forbidden},
      "@/lib/aiUsageQuota":{isAdminUserForAi:forbidden},
      "@/lib/inrAgentInstantMediaState":{loadInstantMediaMixState:async()=>({mediaChoice})},
    });
    const api=load<typeof import("../../lib/inrAgentManualCreditAvailabilityServer.ts")>("lib/inrAgentManualCreditAvailabilityServer.ts");
    const result=await api.getInrAgentManualPublishCreditAvailability({accountId:"account",actorAuthUserId:"owner",automation:sanitizeInrAgentAutomationSettings("publish",{})});
    assert.equal(result.ready,true);
    assert.equal(result.allowed,true);
    assert.equal(result.required,0);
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
