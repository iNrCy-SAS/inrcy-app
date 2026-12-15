import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { ACCOUNT, ROOT, modules, project, require } from "./static-renderer.fixture.mjs";
import { modules as serverModules, SiteApiError } from "./import-ai.fixture.mjs";

const grant = modules()("lib/sites/siteImageGrant.ts");
const request = {
  requestId: "10000000-0000-4000-8000-000000000001", source: "studio", operation: "generate", creationMode: "free",
  kind: "image", imageEngine: "flux", format: "landscape", freePrompt: "Un atelier lumineux.", useBusinessDna: true,
  withText: false, logoMode: "none", inspirationImages: [], expectedCredits: 5, creditTariffVersion: "fixture", creditQuoteId: "a".repeat(64),
};
const submitted = { ...request, contractVersion: 4 };

function useTestSecret(t) {
  const previous = process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET = "test-only-image-grant".repeat(2);
  t.after(() => {
    if (previous === undefined) delete process.env.INRCY_CREDENTIALS_SECRET;
    else process.env.INRCY_CREDENTIALS_SECRET = previous;
  });
}

function loadWithStubs(file, dependencies) {
  const ts = require("typescript");
  const output = ts.transpileModule(readFileSync(path.join(ROOT, file), "utf8"), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", output)(mod, mod.exports, id => dependencies[id] ?? {});
  return mod.exports;
}

test("the receipt binds the entire Sites request and the account, survives equivalent JSON and expires on key rotation", t => {
  useTestSecret(t);
  const receipt = grant.createSiteImageGrant(ACCOUNT, request);
  assert.match(receipt, /^s1\.[a-f0-9]{64}\.[a-f0-9]{64}$/u);
  const digest = grant.verifiedSiteImageGrantHash(ACCOUNT, receipt);
  assert.equal(grant.siteImageGrantBodyHash(Object.fromEntries(Object.entries(submitted).reverse())), digest);
  for (const change of [{ freePrompt: "Un autre atelier" }, { requestId: ACCOUNT }, { source: "agent" }, { imageEngine: "other" },
    { expectedCredits: 6 }, { creditQuoteId: "b".repeat(64) }, { creditTariffVersion: "next" }, { contractVersion: 3 },
    { useBusinessDna: false }, { inspirationImages: ["extra"] }, { extra: false }]) {
    assert.notEqual(grant.siteImageGrantBodyHash({ ...submitted, ...change }), digest);
  }
  assert.notEqual(grant.siteImageGrantBodyHash(JSON.parse(JSON.stringify(submitted).replace('{"requestId"', '{"__proto__":{},"requestId"'))), digest);
  assert.equal(grant.verifiedSiteImageGrantHash("other", receipt), null);
  assert.equal(grant.verifiedSiteImageGrantHash(ACCOUNT, receipt.slice(0, -1) + (receipt.endsWith("a") ? "b" : "a")), null);
  process.env.INRCY_CREDENTIALS_SECRET = "test-only-rotated-key".repeat(2);
  assert.equal(grant.verifiedSiteImageGrantHash(ACCOUNT, receipt), null);
  delete process.env.INRCY_CREDENTIALS_SECRET;
  assert.equal(grant.createSiteImageGrant(ACCOUNT, request), undefined);
  assert.equal(grant.verifiedSiteImageGrantHash(ACCOUNT, receipt), null);
});

test("the authenticated shared POST selects the exact limiter before accessing the wallet or a supplier", async t => {
  useTestSecret(t);
  const limits = [];
  let account = ACCOUNT;
  const route = loadWithStubs("app/api/media-generation/generate/route.ts", {
    "next/server": { NextResponse: Response, after() {} },
    "@/lib/aiMediaGenerationTransport": modules()("lib/aiMediaGenerationTransport.ts"),
    "@/lib/multicompte/server": { getCurrentInrcyAccountScope: async () => account && ({ scope: { activeUserId: account, authUserId: "actor" } }) },
    "@/lib/aiUsageQuota": { isAdminUserForAi: async () => false },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAccountId: async () => "premium" },
    "@/lib/sites/siteImageGrant": grant,
    "@/lib/rateLimit": { enforceRateLimit: async config => {
      limits.push(config);
      return Response.json({ code: config.code }, { status: 429, headers: { "Retry-After": "47" } });
    } },
  });
  const receipt = grant.createSiteImageGrant(ACCOUNT, request);
  const post = (body, header) => route.POST(new Request("https://example.test/api/media-generation/generate", {
    method: "POST", headers: { "Content-Type": "application/json", ...(header && { "X-Inrcy-Site-Image-Grant": header }) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));
  for (const [body, header, signed] of [[submitted, receipt, true], [{ ...submitted, freePrompt: "other" }, receipt, false],
    [submitted, "unsigned", false], [submitted, undefined, false], ["invalid json", receipt, false]]) {
    const response = await post(body, header);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "47");
    assert.deepEqual(limits.at(-1), { name: signed ? "site_image_generation" : "ai_media_generation", identifier: account,
      limit: signed ? 40 : 12, fallbackLimit: signed ? 32 : 4, window: "10 m", failClosed: true, code: "ai_media_generation_burst" });
  }
  account = "other";
  await post(submitted, receipt);
  assert.equal(limits.at(-1).name, "ai_media_generation");
  const before = limits.length;
  account = null;
  assert.equal((await post(submitted, receipt)).status, 401);
  assert.equal(limits.length, before);
});

test("site image mutations use their account and actor budget while all other mutations retain their existing gate", async () => {
  const limits = [];
  const access = loadWithStubs("lib/sites/access.ts", { "@/lib/rateLimit": { enforceRateLimit: async config => { limits.push(config); return null; } } });
  const actor = { accountId: ACCOUNT, actorId: "actor" };
  const input = origin => new Request("https://example.test/api/sites/images", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin } });
  await access.requireSiteMutation(input("https://example.test"), actor, "site_images");
  await access.requireSiteMutation(input("https://example.test"), actor);
  assert.deepEqual(limits, [
    { name: "site_image_mutation", identifier: "actor:" + ACCOUNT, limit: 100, window: "10 m", fallbackLimit: 80, failClosed: true },
    { name: "site_connection_mutation", identifier: "actor:" + ACCOUNT, limit: 8, window: "1 m", fallbackLimit: 4 },
  ]);
  await assert.rejects(access.requireSiteMutation(input("https://other.test"), actor, "site_images"), error => error.code === "SITE_ORIGIN_REJECTED");
  assert.equal(limits.length, 2);
});

test("a reused signed receipt cannot force a large stream to be buffered before the rate check", async t => {
  useTestSecret(t);
  const limits = [];
  const route = loadWithStubs("app/api/media-generation/generate/route.ts", {
    "next/server": { NextResponse: Response, after() {} },
    "@/lib/aiMediaGenerationTransport": modules()("lib/aiMediaGenerationTransport.ts"),
    "@/lib/aiMediaGenerationContracts": { AiMediaRequestValidationError: class extends Error {} },
    "@/lib/multicompte/server": { getCurrentInrcyAccountScope: async () => ({ scope: { activeUserId: ACCOUNT, authUserId: "actor" } }) },
    "@/lib/aiUsageQuota": { isAdminUserForAi: async () => false },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAccountId: async () => "premium" },
    "@/lib/sites/siteImageGrant": grant,
    "@/lib/rateLimit": { enforceRateLimit: async config => { limits.push(config.name); return Response.json({}, { status: 429 }); } },
  });
  const receipt = grant.createSiteImageGrant(ACCOUNT, request);
  for (const declared of [undefined, "5000000"]) {
    let reads = 0, cancelled = false;
    const body = new ReadableStream({ pull(controller) {
      reads++;
      if (reads > 7) throw Error("Site receipt read too many chunks");
      controller.enqueue(new Uint8Array(8192));
    }, cancel() { cancelled = true; } }, { highWaterMark: 0 });
    const response = await route.POST(new Request("https://example.test/api/media-generation/generate", {
      method: "POST", duplex: "half", body, headers: { "X-Inrcy-Site-Image-Grant": receipt, ...(declared && { "Content-Length": declared }) },
    }));
    assert.equal(response.status, 429);
    assert.equal(reads, declared ? 0 : 7);
    assert.equal(cancelled, !declared);
  }
  assert.deepEqual(limits, ["ai_media_generation", "ai_media_generation"]);
});

test("a funded preparation signs the exact account, project, slot and supplier quote without charging Studio", async t => {
  useTestSecret(t);
  const stages = [];
  let unlimited=false,studio=false;
  const real = serverModules({
    "./siteEditAllowance": {readSiteEditAllowance:async()=>({unlimited,editCost:unlimited?0:studio?5:1,...(studio?{wallet:"studio"}:{})})},
    "./siteAccountBase": {assertSiteBaseProject:async()=>{}},
    "./creationAccess": { requireSiteCreationAccess: async () => ({ accountId: ACCOUNT, actorId: ACCOUNT }) },
    "./access": { SiteApiError, siteId: id => id, readSiteBody: input => input.json(),
      requireSiteMutation: async (_input, _actor, scope) => { assert.equal(scope, "site_images"); return null; } },
    "@/lib/supabaseAdmin": {}, "@/lib/aiGeneratedMediaRegistry": {},
    "@/lib/dashboardEditionServer": { getDashboardEditionForAccountId: async () => "premium" },
    "@/lib/aiMediaGenerationQuota": { getAiMediaQuotaSnapshot: async () => ({ creditsReady: true, credits: { remaining: 150 } }) },
  });
  const preparation = await real("lib/sites/siteImages.ts").prepareSiteImage(new Request("https://example.test/api/sites/images/prepare", {
    method: "POST", body: JSON.stringify({ project: project({ count: 3 }), requestId: request.requestId, direction: "Lumière", slot: "hero" }),
  }));
  assert.match(preparation.imageGrant, /^s2\./u);
  assert.equal(preparation.quote.credits,1);
  assert.equal(preparation.quote.funding,"edits");
  assert.equal(preparation.request.expectedCredits,5);
  const body={...preparation.request,contractVersion:4};
  const permission=grant.verifyFundedSiteImageGrant(ACCOUNT,preparation.imageGrant,body);
  assert.equal(permission.slot,null);
  assert.equal(permission.projectId,project({count:3}).id);
  assert.equal(grant.verifyFundedSiteImageGrant("other",preparation.imageGrant,body),null);
  assert.equal(grant.verifyFundedSiteImageGrant(ACCOUNT,preparation.imageGrant,{...body,expectedCredits:1}),null);
  const included=grant.createFundedSiteImageGrant(ACCOUNT,preparation.request,{projectId:permission.projectId,projectHash:permission.projectHash,slot:3});
  assert.equal(grant.verifyFundedSiteImageGrant(ACCOUNT,included,body).slot,3);
  assert.notEqual(included,preparation.imageGrant);
  studio=true;
  const standalone=await real("lib/sites/siteImages.ts").prepareSiteImage(new Request("https://example.test/api/sites/images/prepare",{
    method:"POST",body:JSON.stringify({project:project({count:3}),requestId:request.requestId,direction:"Lumière",slot:"hero"})}));
  assert.equal(standalone.quote.funding,"edits");
  assert.equal(standalone.quote.credits,5);
  assert.equal(standalone.request.expectedCredits,5);
  assert.equal(grant.verifyFundedSiteImageGrant(ACCOUNT,standalone.imageGrant,body)?.slot,null);
  unlimited=true;
  const admin=await real("lib/sites/siteImages.ts").prepareSiteImage(new Request("https://example.test/api/sites/images/prepare",{
    method:"POST",body:JSON.stringify({project:project({count:3}),requestId:request.requestId,direction:"Lumière",slot:"hero"})}));
  assert.equal(admin.quote.unlimited,true);assert.equal(admin.quote.funding,"edits");assert.equal(admin.quote.credits,0);
  assert.equal(admin.request.expectedCredits,5);
  assert.equal(grant.verifyFundedSiteImageGrant(ACCOUNT,admin.imageGrant,body)?.unlimited,true);
  assert.notEqual(preparation.imageGrant,admin.imageGrant);
  assert.deepEqual(stages,[]);
});

test("the Sites handler dispatches its signed photo once, then replays its saved media without Studio charges",async t=>{
  useTestSecret(t);
  const stages=[],jobId="40000000-0000-4000-8000-000000000004",item={id:jobId,media_type:"image"};
  const funding={projectId:"my-site",projectHash:"a".repeat(64),slot:2};
  const receipt=grant.createFundedSiteImageGrant(ACCOUNT,request,funding);
  let state="reserved",refuse=false,expectedRpc="inrcy_site_workspace_photo_job",expectedSlot=2;
  const photo=loadWithStubs("lib/sites/sitePhotoGeneration.ts",{
    "./access":{readSiteBody:r=>r.json(),requireSiteMutation:async()=>null,siteJson:(v,status=200)=>Response.json(v,{status})},
    "./creationAccess":{requireSiteCreationAccess:async()=>({accountId:ACCOUNT,actorId:ACCOUNT})},
    "./siteImageGrant":grant,
    "@/lib/aiMediaGenerationContracts":{normalizeAiMediaGenerationRequest:v=>v},
    "@/lib/multicompte/server":{getCurrentInrcyAccountScope:async()=>({scope:{activeUserId:ACCOUNT,authUserId:ACCOUNT},supabase:{}})},
    "@/lib/dashboardEditionServer":{getDashboardEditionForAccountId:async()=>"premium"},
    "@/lib/supabaseAdmin":{supabaseAdmin:{rpc(name,args){assert.equal(name,expectedRpc);
      assert.equal(args.p_slot,expectedSlot);assert.equal(args.p_project_hash,funding.projectHash);assert.equal(args.p_actor_id,ACCOUNT);
      stages.push(args.p_event);if(args.p_event==="dispatch")state="dispatched";
      return {abortSignal:async()=>refuse?{error:{message:"SITE_AI_EDITS_EXHAUSTED"}}:{data:{jobId,claimed:true,state}}};
    }}},
    "@/lib/aiGeneratedMediaRegistry":{getExistingGeneratedAiMedia:async()=>state==="completed"?item:null},
    "@/lib/aiMediaGenerationServer":{generateAndSaveAiMedia:async args=>{
      assert.equal(args.jobId,jobId);await args.onBillableWorkStarted();stages.push("supplier");state="completed";return {item};
    }},
  });
  const send=(token=receipt,extra={})=>photo.generateSitePhoto(new Request("https://example.test/api/sites/images/generate",{method:"POST",
    headers:{"X-Inrcy-Site-Image-Grant":token,...extra},body:JSON.stringify(submitted)}));
  assert.equal((await send("s2.invalid")).status,400);assert.deepEqual(stages,[]);
  assert.equal((await (await send()).json()).item.id,jobId);assert.deepEqual(stages,["reserve","dispatch","supplier"]);
  assert.equal((await (await send()).json()).replayed,true);assert.deepEqual(stages,["reserve","dispatch","supplier","reserve"]);
  expectedRpc="inrcy_site_workspace_photo_job_unlimited";expectedSlot=null;
  const admin=grant.createFundedSiteImageGrant(ACCOUNT,request,{...funding,slot:null,unlimited:true});
  assert.equal((await (await send(admin)).json()).replayed,true);
  const oldEdit=grant.createFundedSiteImageGrant(ACCOUNT,request,{...funding,slot:null});
  assert.equal((await (await send(oldEdit,{"X-Inrcy-Site-Photo-Unlimited":"1"})).json()).replayed,true);
  expectedRpc="inrcy_site_workspace_photo_job";expectedSlot=2;
  state="dispatched";assert.equal((await send()).status,409);
  refuse=true;assert.equal((await send()).status,429);assert.equal(stages.filter(x=>x==="supplier").length,1);
});

test("a historical Sites receipt on the shared ingress recovers only an already completed matching wallet job",async t=>{
  useTestSecret(t);
  let prior=null;const reads=[];
  const contracts=serverModules()("lib/aiMediaGenerationContracts.ts");
  const old=loadWithStubs("app/api/media-generation/generate/route.ts",{
    "next/server":{NextResponse:Response,after(){}},
    "@/lib/aiMediaGenerationContracts":contracts,
    "@/lib/aiMediaGenerationTransport":modules()("lib/aiMediaGenerationTransport.ts"),
    "@/lib/multicompte/server":{getCurrentInrcyAccountScope:async()=>({scope:{activeUserId:ACCOUNT,authUserId:ACCOUNT}})},
    "@/lib/sites/siteImageGrant":grant,"@/lib/aiUsageQuota":{isAdminUserForAi:async()=>false},
    "@/lib/rateLimit":{enforceRateLimit:async()=>null},"@/lib/dashboardEditionServer":{getDashboardEditionForAccountId:async()=>"premium"},
    "@/lib/aiMediaGenerationQuota":{createAiMediaRequestFingerprint:()=>"old"},
    "@/lib/supabaseAdmin":{supabaseAdmin:{from(name){assert.equal(name,"ai_media_generation_jobs");return {
      select(){return this},eq(k,v){reads.push([k,v]);return this},maybeSingle:async()=>({data:prior})};}}},
    "@/lib/aiGeneratedMediaRegistry":{getExistingGeneratedAiMediaContext:async()=>({item:{id:"old-image",media_type:"image"},draft:true})},
  });
  const post=()=>old.POST(new Request("https://example.test/api/media-generation/generate",{method:"POST",
    headers:{"Content-Type":"application/json","X-Inrcy-Site-Image-Grant":grant.createSiteImageGrant(ACCOUNT,request)},body:JSON.stringify(submitted)}));
  assert.equal((await (await post()).json()).code,"SITE_IMAGE_QUOTE_CHANGED");
  prior={id:"old-job",request_fingerprint:"old",status:"processing",media_kind:"image",surface:"studio",quota_unit:"credit",quota_amount:5};
  assert.equal((await (await post()).json()).code,"AI_MEDIA_GENERATION_IN_PROGRESS");
  prior.status="completed";assert.equal((await (await post()).json()).replayed,true);
  prior.request_fingerprint="different";assert.equal((await (await post()).json()).code,"SITE_IMAGE_QUOTE_CHANGED");
  assert.ok(reads.some(([key,value])=>key==="account_id"&&value===ACCOUNT));
});
