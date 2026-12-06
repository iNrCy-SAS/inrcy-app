import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { GoogleGenAI } from "@google/genai";
import * as catalog from "../../lib/aiMediaModelCatalog.ts";
import * as buffers from "../../lib/aiMediaBuffer.ts";
import * as sensitive from "../../lib/aiMediaSensitiveText.ts";

const source = readFileSync(new URL("../../lib/aiMediaGateway.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;

function runtime(timeoutMs = 2000) {
  const events: string[] = [];
  const costs: number[] = [];
  const reservation = { state: "reserved" };
  const dependencies: Record<string, unknown> = {
    "server-only": {},
    ai: { generateImage: () => assert.fail("A Google image must not change provider"), NoImageGeneratedError: { isInstance: () => false } },
    "@google/genai": { GoogleGenAI },
    "@/lib/aiMediaBuffer": buffers,
    "@/lib/aiMediaSensitiveText": sensitive,
    "./aiMediaModelCatalog.ts": catalog,
    "./aiMediaImageProviderGateway.ts": {},
    "@/lib/aiGatewayAccountGuard": {
      reserveAiGatewayAccountAttempt: async (_id: string, input: { estimatedCostMicroUsd: number }) => {
        events.push("reserve"); costs.push(input.estimatedCostMicroUsd); return reservation;
      },
      commitAiGatewayAccountAttempt: async () => { events.push("commit"); reservation.state = "committed"; },
      rollbackAiGatewayAccountAttempt: async () => { events.push("rollback"); reservation.state = "rolled_back"; },
      recordAiGatewayAccountFailure: async () => { events.push("failure"); },
    },
  };
  const record = { exports: {} };
  new Function("module", "exports", "require", "process", compiled)(
    record, record.exports,
    (id: string) => { assert.ok(Object.hasOwn(dependencies, id), `Unexpected dependency ${id}`); return dependencies[id]; },
    { env: { GEMINI_API_KEY: "synthetic-image-key", AI_MEDIA_GOOGLE_IMAGE_TIMEOUT_MS: String(timeoutMs) } },
  );
  return { api: record.exports as typeof import("../../lib/aiMediaGateway.ts"), events, costs, reservation };
}

const args = { accountId: "fixture-account", prompt: "Une affiche simple.", identityMode: "auto" as const, size: "1024x1024" as const };

for (const outcome of ["completed", "requires_continuation", "unavailable"] as const) {
  test(`installed SDK3 Google image preserves version/provider/budget without hidden requests: ${outcome}`, async () => {
    const previousFetch = globalThis.fetch;
    const bytes = Buffer.from([1, 2, 3]);
    let calls = 0;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      assert.equal(url.origin, "https://generativelanguage.googleapis.com");
      assert.equal(url.pathname, "/v1beta/interactions");
      const body = await request.json();
      assert.equal(body.model, "gemini-3.1-flash-image");
      assert.equal(body.store, false); assert.equal(body.response_format.type, "image");
      assert.equal(body.response_format.mime_type, "image/jpeg");
      assert.equal(body.response_format.aspect_ratio, "1:1");
      assert.equal("automatic_continuation" in body, false);
      calls++; assert.equal(calls, 1, "No SDK retry, continuation hop or provider substitution");
      if (outcome === "unavailable") return Response.json({ error: { code: 503, message: "synthetic-unavailable" } }, { status: 503 });
      return Response.json({
        id: "fixture-sdk3-image", model: body.model, status: outcome,
        created: "2026-12-06T00:00:00Z", updated: "2026-12-06T00:00:00Z",
        ...(outcome === "requires_continuation" ? { continuation_token: "synthetic-continuation-token" } : {}),
        steps: [{ type: "model_output", content: [{ type: "image", data: bytes.toString("base64"), mime_type: "image/jpeg" }] }],
        usage: { total_input_tokens: 10, total_output_tokens: 20, total_tokens: 30 },
      });
    };
    try {
      const h = runtime();
      if (outcome === "completed") {
        const result = await h.api.generateAiMediaImageWithGoogle(args);
        assert.deepEqual(result.buffer, bytes); assert.equal(result.model, "gemini-3.1-flash-image");
        assert.equal(result.provider, "google-gemini-direct");
        assert.equal(h.reservation.state, "committed");
      } else {
        await assert.rejects(h.api.generateAiMediaImageWithGoogle(args));
        assert.equal(h.reservation.state, "rolled_back");
        assert.equal(h.events.includes("commit"), false);
      }
      assert.equal(calls, 1); assert.deepEqual(h.costs, [65_000]);
      assert.equal(h.events.filter(event => event === "reserve").length, 1);
    } finally { globalThis.fetch = previousFetch; }
  });
}

for (const userAbort of [false, true]) {
  test(`installed SDK3 Google image independently honors deadline/caller abort: user ${userAbort}`, async () => {
    const previousFetch = globalThis.fetch;
    const controller = new AbortController();
    const keepAlive = setTimeout(() => {}, 2000);
    let calls = 0;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      assert.equal(new URL(request.url).pathname, "/v1beta/interactions");
      calls++;
      if (userAbort) queueMicrotask(() => controller.abort(new Error("synthetic-caller-abort")));
      return new Promise<Response>((_resolve, reject) => {
        if (request.signal.aborted) reject(request.signal.reason);
        else request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
      });
    };
    try {
      const h = runtime(userAbort ? 1000 : 20);
      await assert.rejects(h.api.generateAiMediaImageWithGoogle({ ...args, signal: controller.signal }));
      assert.equal(calls, 1); assert.equal(controller.signal.aborted, userAbort);
      assert.equal(h.events.includes("commit"), false);
      assert.equal(h.events.filter(event => event === "reserve").length, 1);
    } finally { clearTimeout(keepAlive); globalThis.fetch = previousFetch; }
  });
}
