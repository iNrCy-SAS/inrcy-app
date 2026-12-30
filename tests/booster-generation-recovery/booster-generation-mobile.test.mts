import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const client = runtimeModules()<typeof import("../../lib/boosterGenerationRecoveryClient.ts")>(
  "lib/boosterGenerationRecoveryClient.ts",
);
const identity = {
  requestId: "bg_safari_20261228",
  workspaceId: "workspace-a",
  channels: ["facebook", "instagram"],
};
const facebook = { title: "Actualité", content: "Contenu Facebook" };
const complete = {
  generationRequestId: identity.requestId,
  versions: { facebook, instagram: { title: "Actualité", content: "Contenu Instagram" } },
};
const receipt = { ok: true, status: "ready", ...complete };

function request(pending: Promise<Response>) {
  const controller = new AbortController();
  const result = client.waitForBoosterGenerationResponse({
    ...identity, pending, controller, deadlineAt: Date.now() + 105_000,
  });
  return { result, controller };
}

test("Safari peut lire le reçu complet dès 80 secondes sans deuxième génération", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const reads = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/booster/generation-result?workspaceId=workspace-a&requestId=bg_safari_20261228");
    assert.equal(init.method ?? "GET", "GET");
    return Response.json(receipt);
  });
  const { result, controller } = request(new Promise<Response>(() => {}));
  t.mock.timers.tick(79_999);
  assert.equal(reads.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.deepEqual((await result).responseJson, receipt);
  assert.equal(controller.signal.aborted, true);
  t.mock.timers.tick(105_000);
  assert.equal(reads.mock.callCount(), 1);
});

test("une réponse rapide ou un refus explicite annule la lecture du reçu", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const reads = t.mock.method(globalThis, "fetch", async () => Response.json(receipt));
  for (const [status, payload] of [[200, complete], [429, { code: "ai_quota_reached" }], [502, { code: "ai_gateway_unavailable" }]] as const) {
    const { result, controller } = request(Promise.resolve(Response.json(payload, { status })));
    assert.deepEqual((await result).responseJson, payload);
    assert.equal(controller.signal.aborted, false);
    t.mock.timers.tick(105_000);
  }
  assert.equal(reads.mock.callCount(), 0);
});

test("une lecture anticipée absente, tronquée ou étrangère laisse la réponse d’origine arriver", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const invalid = [
    { ...receipt, status: "pending" },
    { ...receipt, generationRequestId: "autre_requete" },
    { ...receipt, versions: { facebook } },
    { ...receipt, versions: { facebook, instagram: { title: "Titre", content: " " } } },
    { ...receipt, versions: { facebook, instagram: { content: "Texte" } } },
    null,
  ];
  const reads = t.mock.method(globalThis, "fetch", async () => {
    const payload = invalid.shift();
    if (!payload) throw new TypeError("Failed to fetch");
    return Response.json(payload);
  });
  const count = invalid.length;
  for (let i = 0; i < count; i++) {
    let respond!: (r: Response) => void;
    const { result, controller } = request(new Promise<Response>(resolve => { respond = resolve; }));
    t.mock.timers.tick(80_000);
    await new Promise(resolve => setImmediate(resolve));
    respond(Response.json(complete));
    assert.deepEqual((await result).responseJson, complete);
    assert.equal(controller.signal.aborted, false);
  }
  assert.equal(reads.mock.callCount(), count);
});

test("le JSON coupé et les générations incomplètes déclenchent la récupération, jamais une édition vide", async t => {
  const responses = [
    new Response('{"versions":'),
    Response.json({ ...complete, versions: { facebook } }),
    Response.json({ ...complete, generationRequestId: "autre_requete" }),
  ];
  for (const response of responses) {
    await assert.rejects(request(Promise.resolve(response)).result, client.isBoosterGenerationTransportLoss);
  }
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const reads = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ ...receipt, versions: { facebook } }));
  const truncated = client.recoverBoosterGenerationResult({ ...identity, maxWaitMs: 1000 });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(1000);
  const missing = await truncated;
  assert.equal(missing.status, "unavailable");
  assert.equal(missing.lastHttpStatus, 200);
  reads.mock.mockImplementation(async () => Response.json(receipt));
  assert.equal((await client.recoverBoosterGenerationResult(identity)).status, "ready");
});

test("après une coupure précoce, un reçu tardif est récupéré par des GET uniquement", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000 });
  const started = Date.now();
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push((init.method ?? "GET") + " " + url);
    if (Date.now() - started < 5_000) throw new TypeError("Failed to fetch");
    if (Date.now() - started < 109_000) return Response.json({ status: "pending" }, { status: 202 });
    return Response.json(receipt);
  });
  const pending = client.recoverBoosterGenerationResult({ ...identity, maxWaitMs: 113_000 });
  for (let elapsed = 0; elapsed < 113_000; elapsed += 200) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(200);
  }
  const result = await pending;
  assert.equal(result.status, "ready");
  assert.deepEqual(result.payload, receipt);
  assert.ok(result.elapsedMs >= 109_000 && result.elapsedMs <= 113_000);
  assert.ok(requests.length <= 22);
  assert.deepEqual([...new Set(requests)], [
    "GET /api/booster/generation-result?workspaceId=workspace-a&requestId=bg_safari_20261228",
  ]);
});

test("le suivi reste borné et un refus définitif arrête les lectures", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000 });
  const reads = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ status: "pending" }, { status: 202 }));
  const pending = client.recoverBoosterGenerationResult({ ...identity, maxWaitMs: 500_000 });
  for (let elapsed = 0; elapsed < 114_000; elapsed += 200) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(200);
  }
  const result = await pending;
  assert.equal(result.status, "unavailable");
  assert.equal(result.lastHttpStatus, 202);
  assert.ok(result.elapsedMs <= 113_000 && result.attempts <= 22);
  reads.mock.mockImplementation(async () => Response.json({}, { status: 403 }));
  const denied = await client.recoverBoosterGenerationResult(identity);
  assert.equal(denied.status, "unavailable");
  assert.equal(denied.attempts, 1);
  assert.equal(denied.lastHttpStatus, 403);
});

test("la récupération laisse une trace informative et seule une perte définitive déclenche une alerte", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  const messages: string[] = [];
  const breadcrumbs: Array<{ message: string; level: string }> = [];
  let context: Record<string, unknown> | undefined;
  const scope = {
    setLevel() {}, setTag() {},
    setContext(_name: string, value: Record<string, unknown>) { context = value; },
  };
  const monitored = runtimeModules({
    "@sentry/nextjs": {
      addBreadcrumb: (crumb: typeof breadcrumbs[number]) => breadcrumbs.push(crumb),
      withScope: (fn: (value: typeof scope) => void) => fn(scope),
      captureMessage: (message: string) => messages.push(message),
    },
  })<typeof client>("lib/boosterGenerationRecoveryClient.ts");
  const details = {
    error: new TypeError("Failed to fetch"), attempts: 2, elapsedMs: 800, channelCount: 2,
    mediaType: "images" as const, engine: "fixture",
  };
  monitored.reportBoosterGenerationResponseLoss({ ...details, recovered: true, lastHttpStatus: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(warnings.mock.callCount(), 0);
  assert.deepEqual(messages, []);
  assert.equal(breadcrumbs[0].level, "info");
  assert.equal(breadcrumbs[0].message, "booster_generation_response_recovered");
  monitored.reportBoosterGenerationResponseLoss({ ...details, recovered: false, lastHttpStatus: 503 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(messages, ["booster_generation_response_lost"]);
  assert.equal(warnings.mock.callCount(), 1);
  assert.equal(context?.lastHttpStatus, 503);
  assert.equal(context?.recovered, false);
});
