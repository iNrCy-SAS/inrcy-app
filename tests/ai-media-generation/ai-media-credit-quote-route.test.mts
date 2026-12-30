import assert from "node:assert/strict";
import { imageBrandContextRuntime } from "./image-brand-context-runtime.mts";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as crypto from "node:crypto";
import ts from "typescript";
import * as pricing from "../../lib/aiMediaCreditsPricing.ts";
import * as exactDialogue from "../../lib/aiMediaExactDialogue.ts";
import * as characterVoices from "../../lib/aiMediaCharacterVoices.ts";
import * as models from "../../lib/aiMediaModelCatalog.ts";
import * as videoOptions from "../../lib/aiMediaVideoClientOptions.ts";
import * as heygenRoute from "../../lib/aiMediaHeygenRoute.ts";
import * as policy from "../../lib/aiMediaGenerationQuotaPolicy.ts";

type Row=Record<string,unknown>;
function load<T>(path:string,modules:Record<string,unknown>):T {
  const output=ts.transpileModule(readFileSync(new URL(`../../${path}`,import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const runtime={exports:{} as T};
  new Function("module","exports","require","console",output)(runtime,runtime.exports,(name:string)=>{
    assert.ok(Object.hasOwn(modules,name),`Unmocked dependency: ${name}`);return modules[name];
  },{error(){}});
  return runtime.exports;
}
const quotes=load<{createAiMediaServerQuote(accountId:string,input:pricing.AiMediaCreditsQuoteInput):pricing.AiMediaCreditsQuote & {quoteId:string}}>("lib/aiMediaCreditQuoteServer.ts",{
  "server-only":{},"node:crypto":crypto,"./aiMediaCreditsPricing.ts":pricing,"./aiMediaCharacterVoices.ts":characterVoices,"./aiMediaModelCatalog.ts":models,"./aiMediaExactDialogue.ts":exactDialogue,"./aiMediaVideoClientOptions.ts":videoOptions,"./aiMediaHeygenRoute.ts":heygenRoute,
});
const presentation=load<{presentAiMediaQuotaCounter(counter:Row,unlimited:boolean):Row}>("lib/aiMediaQuotaPresentation.ts",{"@/lib/aiMediaGenerationQuotaPolicy":policy});
function fixture(options:{authenticated?:boolean;creditsReady?:boolean;unlimited?:boolean;maxDuration?:number;accountId?:string;hasLogo?:boolean}={}) {
  const accountId=options.accountId??"11111111-1111-4111-8111-111111111111";
  const actorId="22222222-2222-4222-8222-222222222222";
  const calls:Row[]=[];
  class QuotaError extends Error { code="test";httpStatus=503; }
  const api=load<{POST(request:Request):Promise<Response>}>("app/api/media-generation/quote/route.ts",{
    "next/server":{NextResponse:{json:(value:unknown,init?:ResponseInit)=>Response.json(value,init)}},
    "@/lib/aiMediaCreditQuoteServer":quotes,
    "@/lib/aiMediaImageBrandContextServer":imageBrandContextRuntime({hasLogo:options.hasLogo}),
    "@/lib/aiMediaModelCatalog":models,
    "@/lib/aiMediaGenerationQuota":{AiMediaGenerationQuotaError:QuotaError,getAiMediaQuotaSnapshot:async(args:Row)=>{
      calls.push({type:"wallet",...args});return {creditsReady:options.creditsReady!==false,credits:{unit:"credit",limit:715,used:3,reserved:0,remaining:712}};
    }},
    "@/lib/aiMediaQuotaPresentation":presentation,
    "@/lib/dashboardEditionServer":{getDashboardEditionForAccountId:async(id:string)=>{calls.push({type:"edition",id});return "standard";}},
    "@/lib/multicompte/server":{getCurrentInrcyAccountScope:async()=>options.authenticated===false?null:{supabase:{},scope:{activeUserId:accountId,authUserId:actorId}}},
    "@/lib/aiUsageQuota":{isAdminUserForAi:async()=>options.unlimited===true},
    "@/lib/aiMediaVideoEntitlementServer":{getAiMediaVideoEntitlement:async(args:Row)=>{calls.push({type:"entitlement",...args});return {maxDurationSeconds:options.maxDuration??30};}},
  });
  return {accountId,actorId,calls,post:(body:unknown)=>api.POST(new Request("https://example.invalid/api/media-generation/quote",{method:"POST",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}}))};
}
const fourSeconds={kind:"video",videoEngine:"grok-lite",durationSeconds:4,withNarration:false};

test("an explicitly required logo is validated against the profile before the wallet is queried", async () => {
  for (const input of [
    { kind: "image", creationMode: "free", freePrompt: "Ajoute mon logo." },
    { kind: "image", operation: "modify", aiInstruction: "Remplace la marque par le logo du profil." },
    { ...fourSeconds, creationMode: "free", freePrompt: "Utilise mon logo." },
    { ...fourSeconds, creationMode: "guided", idea: "Ajoute le logo du profil." },
  ]) {
    const f = fixture({ hasLogo: false });
    const response = await f.post({ ...input, officialLogoIncluded: true });
    const data = await response.json();
    assert.equal(response.status, 400);
    assert.equal(data.code, "AI_MEDIA_PROFILE_LOGO_UNAVAILABLE");
    assert.equal(data.quote, undefined);
    assert.equal(f.calls.some(call => call.type === "wallet"), false);
  }
});

test("image quotes resolve the actual account logo and preserve all three photos through a compatible selected engine", async () => {
  const image = { kind: "image", source: "studio", operation: "generate", creationMode: "free", useBusinessDna: true, freePrompt: "Une affiche pour notre atelier.", inspirationImagesCount: 3 };
  for (const imageEngine of ["openai", "gemini", "flux", "grok", "recraft"] as const) {
    const response = await fixture({ hasLogo: true }).post({ ...image, imageEngine, officialLogoIncluded: false });
    const payload = await response.json();
    if (["grok", "recraft"].includes(imageEngine)) {
      assert.equal(response.status, 400); assert.equal(payload.quote, undefined);
    } else {
      assert.equal(response.status, 200); assert.equal(payload.quote.engine, imageEngine);
      const model = models.getAiMediaImageModel(imageEngine);
      assert.equal(payload.quote.totalCredits, model.baseCredits + 3 * model.referenceInputCredits);
    }
  }
  for (const controls of [{ useBusinessDna: false }, { freePrompt: "Une affiche sans logo." }]) {
    const response = await fixture({ hasLogo: true }).post({ ...image, ...controls, imageEngine: "grok" });
    assert.equal(response.status, 200, "an excluded/unrequested logo must not consume an input slot");
  }
  const unbranded = await fixture({ hasLogo: false }).post({ ...image, imageEngine: "recraft", inspirationImagesCount: 0 });
  assert.equal(unbranded.status, 200, "Recraft keeps its genuine text-to-image path when no profile logo is transmitted");
});

test("quote rejects unauthenticated callers before wallet or edition access",async()=>{
  const f=fixture({authenticated:false});const response=await f.post(fourSeconds);
  assert.equal(response.status,401);assert.equal(f.calls.length,0);
});
test("quote refuses an unavailable migration with no paid or reservation operation",async()=>{
  const f=fixture({creditsReady:false});const response=await f.post(fourSeconds);
  assert.equal(response.status,503);assert.equal((await response.json()).code,"AI_MEDIA_CREDITS_NOT_READY");
  assert.ok(f.calls.every(call=>["wallet","edition","entitlement"].includes(String(call.type))));
});
test("invalid engines and unsupported durations cannot obtain a usable quote",async()=>{
  for(const body of [{...fourSeconds,videoEngine:"unreviewed-engine"},{...fourSeconds,durationSeconds:0},{...fourSeconds,videoEngine:"omni",durationSeconds:21},{kind:"image",imageEngine:"unreviewed-engine"}]) {
    const response=await fixture().post(body);assert.equal(response.status,400);assert.equal((await response.json()).code,"AI_MEDIA_QUOTE_INVALID");
  }
});

test("retired HeyGen cannot obtain a new quote while its historical catalogue entry remains readable",async()=>{
  assert.equal(models.getAiMediaVideoModel("heygen").modelId,"heygen/heygen-video-1");
  for(const hasProvidedCharacterVoice of [false,true]) {
    const f=fixture();
    const response=await f.post({...fourSeconds,videoEngine:"heygen",durationSeconds:5,videoResolution:"768p",hasProvidedCharacterVoice});
    const output=await response.json();
    assert.equal(response.status,400);
    assert.equal(output.code,"AI_MEDIA_QUOTE_INVALID");
    assert.equal(output.quote,undefined);
    assert.ok(f.calls.every(call=>["wallet","edition","entitlement"].includes(String(call.type))),"retirement rejects before entitlement or paid work");
  }
});
test("a silent four-second clip costs twelve credits and quote identity belongs to the active account",async()=>{
  const first=fixture();const response=await first.post({...fourSeconds,accountId:"forged-account",expectedCredits:0});const body=await response.json();
  assert.equal(response.status,200);assert.match(response.headers.get("cache-control")??"",/no-store/);
  assert.equal(body.quote.totalCredits,12);assert.equal(body.credits.unit,"credit");
  assert.equal(body.quote.quoteId,quotes.createAiMediaServerQuote(first.accountId,fourSeconds).quoteId);
  assert.ok(first.calls.some(call=>call.type==="wallet"&&call.accountId===first.accountId&&call.actorAuthUserId===first.actorId));
  const other=fixture({accountId:"33333333-3333-4333-8333-333333333333"});const otherBody=await(await other.post(fourSeconds)).json();
  assert.equal(otherBody.quote.totalCredits,body.quote.totalCredits);assert.notEqual(otherBody.quote.quoteId,body.quote.quoteId);
});
test("outputs below four seconds are rejected for silent clips, narration and characters",async()=>{
  for(const durationSeconds of [1,2,3]) for(const speech of [{withNarration:false},{withNarration:true},{teamVideoSpeechMode:"characters"},{voiceMode:"characters",creationMode:"free"}]) {
    const response=await fixture().post({...fourSeconds,durationSeconds,...speech});
    assert.equal(response.status,400);
  }
});
test("account duration restrictions return 403; the global admin has an unlimited commercial counter",async()=>{
  const restricted=fixture({maxDuration:4});const input={...fourSeconds,durationSeconds:5};
  const response=await restricted.post(input);assert.equal(response.status,403);assert.equal((await response.json()).code,"AI_MEDIA_VIDEO_DURATION_NOT_ALLOWED");
  const admin=fixture({maxDuration:4,unlimited:true});const adminResponse=await admin.post(input);const body=await adminResponse.json();
  assert.equal(adminResponse.status,200);assert.equal(body.credits.limit,null);assert.equal(body.credits.remaining,null);
  assert.equal(body.quote.totalCredits,15);assert.ok(!admin.calls.some(call=>call.type==="entitlement"));
});

test("same-priced image formats have distinct account-scoped quote identities", () => {
  const square = quotes.createAiMediaServerQuote("account-a", {kind:"image",imageEngine:"flux",format:"square",inspirationImagesCount:1});
  const story = quotes.createAiMediaServerQuote("account-a", {kind:"image",imageEngine:"flux",format:"story",inspirationImagesCount:1});
  const other = quotes.createAiMediaServerQuote("account-b", {kind:"image",imageEngine:"flux",format:"square",inspirationImagesCount:1});
  assert.equal(square.totalCredits, story.totalCredits);
  assert.notEqual(square.quoteId, story.quoteId);
  assert.notEqual(square.quoteId, other.quoteId);
  assert.deepEqual(story.imageDimensions, {width:864,height:1536});
});

test("maximum exact speech fits the quote envelope after JSON escaping and leaves the original tariff unchanged", async () => {
  const settings = { ...fourSeconds, source: "studio", operation: "generate", creationMode: "free", format: "story",
    videoResolution: "720p", sceneMode: "single", inputMode: "essential", identityMode: "auto",
    inspirationImagesCount: 0, hasProvidedCharacterVoice: false, teamVideoSpeechMode: "characters" };
  const baseline = await (await fixture().post(settings)).json();
  for (const spokenScript of ['"'.repeat(4_000), "\\".repeat(4_000), "中".repeat(4_000), "é".repeat(4_000), "😀".repeat(2_000)]) {
    const input = { ...settings, spokenScript, withSubtitles: true };
    const serialized = JSON.stringify(input);
    assert.equal(spokenScript.length, 4_000);
    assert.ok(serialized.length < 16_384);
    if (spokenScript.startsWith('"') || spokenScript.startsWith("\\")) assert.ok(serialized.length > 8_192);
    const response = await fixture().post(input);
    assert.equal(response.status, 200);
    const output = await response.json();
    assert.deepEqual(output.quote, baseline.quote);
    assert.equal(Object.hasOwn(output.quote, "spokenScript"), false);
  }
  const oversized = fixture();
  assert.equal((await oversized.post({ ...settings, spokenScript: '"'.repeat(8_200) })).status, 413);
  assert.equal(oversized.calls.length, 0);
});

test("retired Wan3 and MiniMax H3 are rejected before wallet edition entitlement or quote work",async()=>{
  for(const [videoEngine,modelId,label,videoResolution] of [["wan3","alibaba/wan-v3.0-video","Wan 3.0","1080p"],["minimax-h3","minimax/minimax-h3","MiniMax H3","768p"]] as const) {
    for(const creationMode of ["free","guided"]) for(const hasProvidedCharacterVoice of [false,true]) {
      const f=fixture();
      const response=await f.post({...fourSeconds,videoEngine,videoResolution,durationSeconds:10,creationMode,hasProvidedCharacterVoice});
      const output=await response.json();
      assert.equal(response.status,400);assert.equal(output.code,"AI_MEDIA_VIDEO_ENGINE_RETIRED");
      assert.equal(output.error,models.getAiMediaVideoEngineRetirementIssue(videoEngine)!.message);
      assert.ok(output.error.startsWith(label));
      assert.equal(output.quote,undefined);assert.deepEqual(f.calls,[]);
    }
    assert.equal(models.getAiMediaVideoModel(videoEngine).modelId,modelId,"historical metadata remains readable");
  }
});


test("new quotes enforce the sixteen-credit video rate before they can authorize a reservation", async () => {
  for (const [videoEngine, videoResolution, permitted] of [["kling", "720p", true], ["kling", "1080p", false], ["heygen-avatar", "1080p", false], ["grok", "1080p", false]] as const) {
    const previous = process.env.KLING_API_KEY; process.env.KLING_API_KEY = "synthetic-test-key";
    try {
      const f = fixture(); const response = await f.post({kind:"video",creationMode:"free",videoEngine,videoResolution,durationSeconds:8,inspirationImagesCount:0,teamVideoSpeechMode:"voiceover",withNarration:true});
      const body = await response.json();
      assert.equal(response.status, permitted ? 200 : 400, videoEngine+videoResolution);
      if (!permitted) { assert.equal(body.code,videoEngine === "heygen-avatar" ? "AI_MEDIA_VIDEO_ENGINE_RETIRED" : "AI_MEDIA_VIDEO_CREDIT_RATE_LIMIT"); assert.equal(body.quote,undefined); }
      assert.ok(f.calls.every(call=>["wallet","edition","entitlement"].includes(String(call.type))));
    } finally { if (previous===undefined) delete process.env.KLING_API_KEY; else process.env.KLING_API_KEY=previous; }
  }
});

test("new Cinematic quotes remain selectable at720p while every standard quote is refused before account credits",async()=>{
  for(const source of ["studio","booster"])for(const hasProvidedCharacterVoice of [false,true]){
    const f=fixture(),response=await f.post({kind:"video",videoEngine:"heygen-avatar",source,durationSeconds:8,videoResolution:"720p",hasProvidedCharacterVoice}),output=await response.json();
    assert.equal(response.status,400);assert.equal(output.code,"AI_MEDIA_VIDEO_ENGINE_RETIRED");assert.equal(output.quote,undefined);assert.deepEqual(f.calls,[]);
  }
  const response=await fixture().post({kind:"video",videoEngine:"heygen-avatar",heygenVideoMode:"cinematic",creationMode:"free",source:"studio",format:"story",durationSeconds:8,videoResolution:"720p",
    inspirationImagesCount:1,inspirationImages:[{role:"character",usage:"required",characterIndex:1}],withNarration:false});
  assert.equal(response.status,200);const output=await response.json();assert.equal(output.quote.heygenVideoMode,"cinematic");assert.equal(output.quote.totalCredits,71);
  assert.equal(models.getAiMediaVideoCreditRate("heygen-avatar","1080p",{}),16,"historical pricing is not retired globally");
});

test("direct media quotes reject unsupported originals and voice references without a usable quote", async () => {
  for (const options of [{videoEngine:"grok-lite",inspirationImagesCount:2},{videoEngine:"wan27",inspirationImagesCount:0},{videoEngine:"omni",inspirationImagesCount:1,hasProvidedCharacterVoice:true}]) {
    const f=fixture(); const response=await f.post({kind:"video",creationMode:"free",durationSeconds:8,videoResolution:"720p",...options});
    const body=await response.json();assert.equal(response.status,400);assert.equal(body.quote,undefined);
    assert.match(body.code,/^AI_MEDIA_VIDEO_(?:REFERENCE_LIMIT|PHOTO_REQUIRED|VOICE_ENGINE_UNSUPPORTED)$/);
    assert.ok(f.calls.every(call=>["wallet","edition","entitlement"].includes(String(call.type))));
  }
});


test("native HeyGen quotes validate real cinematic durations and resolution before authorizing a render", async () => {
  for (const options of [{durationSeconds:4,videoResolution:"720p",format:"story"},{durationSeconds:8,videoResolution:"1080p",format:"square"}]) {
    const f=fixture();const response=await f.post({kind:"video",creationMode:"free",videoEngine:"heygen-avatar",inspirationImagesCount:0,teamVideoSpeechMode:"voiceover",withNarration:true,...options});
    const body=await response.json();assert.equal(response.status,400);assert.equal(body.quote,undefined);
  }
});

test("HTTP retires all standard HeyGen casts before wallet reads while preserving historical quote construction",async()=>{
  const inspirationImages=[{role:"environment",usage:"required"},{role:"character",usage:"required",characterIndex:2,characterName:"Bob"},
    {role:"product",usage:"required"},{role:"character",usage:"required",characterIndex:1,characterName:"Alice"}];
  const alice={speaker:"character",characterIndex:1,text:"Bonjour, je suis Alice."},bob={speaker:"character",characterIndex:2,text:"Bienvenue, je suis Bob."};
  const base={kind:"video",source:"studio",creationMode:"free",videoEngine:"heygen-avatar",videoResolution:"720p",format:"story",durationSeconds:16,
    teamVideoSpeechMode:"characters",withNarration:false,inspirationImagesCount:4,inspirationImages};
  for(const patch of [{},{exactDialogue:[alice]},{exactDialogue:[alice],teamVideoSpeechMode:"voiceover"},{creationMode:"guided"}]){
    const f=fixture(),response=await f.post({...base,...patch}),output=await response.json();
    assert.equal(response.status,400);assert.equal(output.code,"AI_MEDIA_VIDEO_ENGINE_RETIRED");assert.equal(output.quote,undefined);
    assert.deepEqual(f.calls,[],"a retired new quote cannot read edition, wallet or entitlement");
    assert.throws(()=>quotes.createAiMediaServerQuote("legacy-account",{...base,...patch} as pricing.AiMediaCreditsQuoteInput),error=>
      error instanceof TypeError && (error as TypeError & {code:string}).code === "AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED");
  }
  for(const patch of [{exactDialogue:[alice,bob]},
    {exactDialogue:[alice],inspirationImages:inspirationImages.map(image=>image.characterIndex===2?{...image,usage:"inspiration"}:image)},
    {inspirationImages:inspirationImages.filter(image=>image.characterIndex!==2),inspirationImagesCount:3},
    {teamVideoSpeechMode:"voiceover"},{source:"booster"}]){
    const historical=quotes.createAiMediaServerQuote("legacy-account",{...base,...patch} as pricing.AiMediaCreditsQuoteInput);
    assert.equal(historical.engine,"heygen-avatar");assert.ok(historical.totalCredits>0);
    const f=fixture(),response=await f.post({...base,...patch}),output=await response.json();
    assert.equal(response.status,400,JSON.stringify(output));assert.equal(output.code,"AI_MEDIA_VIDEO_ENGINE_RETIRED");assert.equal(output.quote,undefined);assert.deepEqual(f.calls,[]);
  }
  const current=await fixture().post({...base,heygenVideoMode:"cinematic",durationSeconds:10});
  assert.equal(current.status,200,JSON.stringify(await current.clone().json()));assert.equal((await current.json()).quote.heygenVideoMode,"cinematic");
});

test("multi-reference Veo validates every native segment before offering a quote",async()=>{
 for(const [durationSeconds,permitted] of [[8,true],[14,false],[16,true]] as const){
  const response=await fixture().post({kind:"video",creationMode:"free",videoEngine:"veo",videoResolution:"720p",durationSeconds,sceneMode:"single",inspirationImagesCount:2,withNarration:false});
  assert.equal(response.status,permitted?200:400);if(!permitted)assert.equal((await response.json()).code,"AI_MEDIA_VIDEO_REFERENCE_DURATION_UNSUPPORTED");
 }
});
