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

test("a real prepared image reaches the shared credit checks with its signed request and exact quote", async t => {
  useTestSecret(t);
  const stages = [];
  const real = serverModules({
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
  assert.match(preparation.imageGrant, /^s1\./u);
  const pricing = real("lib/aiMediaCreditQuoteServer.ts");
  const route = loadWithStubs("app/api/media-generation/generate/route.ts", {
    "next/server": { NextResponse: Response, after() {} },
    "@/lib/aiMediaGenerationTransport": modules()("lib/aiMediaGenerationTransport.ts"),
    "@/lib/multicompte/server": { getCurrentInrcyAccountScope: async () => ({ scope: { activeUserId: ACCOUNT, authUserId: ACCOUNT } }) },
    "@/lib/aiUsageQuota": { isAdminUserForAi: async () => false },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAccountId: async () => "premium" },
    "@/lib/sites/siteImageGrant": grant,
    "@/lib/rateLimit": { enforceRateLimit: async config => { stages.push(config.name); return null; } },
    "@/lib/aiMediaGenerationContracts": real("lib/aiMediaGenerationContracts.ts"),
    "@/lib/aiMediaFreeGenerationPrompt": { assertAiMediaFreeExactNarrationFits() {} },
    "@/lib/aiMediaImageBrandContextServer": { loadAiMediaImageBrandContext: async () => undefined, withAiMediaImageLogoInput: () => undefined },
    "@/lib/aiMediaCreditQuoteServer": { ...pricing, assertAiMediaCreditQuote(input, quote) {
      stages.push("quote");
      assert.equal(input.requestId, preparation.request.requestId);
      assert.equal(input.freePrompt, preparation.request.freePrompt);
      assert.equal(quote.quoteId, preparation.quote.quoteId);
      return pricing.assertAiMediaCreditQuote(input, quote);
    } },
    "@/lib/aiMediaGenerationQuota": { getAiMediaQuotaSnapshot: async () => { stages.push("wallet"); return { creditsReady: false }; } },
  });
  const response = await route.POST(new Request("https://example.test/api/media-generation/generate", {
    method: "POST", headers: { "X-Inrcy-Site-Image-Grant": preparation.imageGrant, "Content-Type": "application/json" },
    body: JSON.stringify({ ...preparation.request, contractVersion: 4 }),
  }));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "AI_MEDIA_CREDITS_NOT_READY");
  assert.deepEqual(stages, ["site_image_generation", "quote", "wallet"]);
});
