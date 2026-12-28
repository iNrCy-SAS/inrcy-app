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
