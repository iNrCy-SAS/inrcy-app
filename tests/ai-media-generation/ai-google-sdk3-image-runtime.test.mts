import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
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
    // Real fetch retains in-flight requests. This mock must do the same:
    // composed AbortSignals use weak links and a self-referencing listener
    // alone does not keep its Request alive during a GC-heavy contract run.
    const requests: Request[] = [];
    const transportSignals: AbortSignal[] = [];
    const observedAborts: unknown[] = [];
    let watchdogTimer: ReturnType<typeof setTimeout> | undefined;
    let calls = 0;
    globalThis.fetch = async (input, init) => {
      const request = input instanceof Request && init === undefined ? input : new Request(input, init);
      requests.push(request);
      const signal = init?.signal || (input instanceof Request ? input.signal : request.signal);
      transportSignals.push(signal);
      assert.equal(new URL(request.url).pathname, "/v1beta/interactions");
      calls++;
      if (userAbort) queueMicrotask(() => controller.abort(new Error("synthetic-caller-abort")));
      return new Promise<Response>((_resolve, reject) => {
        const onAbort = () => {
          observedAborts.push(signal.reason);
          reject(signal.reason);
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      });
    };
    try {
      const h = runtime(userAbort ? 1000 : 20);
      const watchdog = new Promise<never>((_resolve, reject) => {
        watchdogTimer = setTimeout(() => reject(new Error("Google image abort fixture did not settle within 5 seconds")), 5000);
      });
      // The watchdog must race outside assert.rejects: its own failure must
      // never count as a successful provider deadline/cancellation assertion.
      await Promise.race([
        assert.rejects(h.api.generateAiMediaImageWithGoogle({ ...args, signal: controller.signal })),
        watchdog,
      ]);
      assert.equal(calls, 1); assert.equal(controller.signal.aborted, userAbort);
      assert.equal(requests.length, 1); assert.equal(requests[0].signal.aborted, true);
      assert.equal(transportSignals.length, 1); assert.equal(transportSignals[0].aborted, true);
      assert.equal(observedAborts.length, 1);
      assert.equal(h.events.includes("commit"), false);
      assert.equal(h.events.filter(event => event === "reserve").length, 1);
      assert.equal(h.events.filter(event => event === "rollback").length, 1);
    } finally {
      clearTimeout(watchdogTimer);
      controller.abort(new Error("synthetic-fixture-cleanup"));
      requests.length = 0;
      transportSignals.length = 0;
      globalThis.fetch = previousFetch;
    }
  });
}

test("installed SDK3 Google image cancels real native fetch through garbage collection", async () => {
  const fixture = fileURLToPath(new URL("./fixtures/google-native-deadline.mjs", import.meta.url));
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(process.execPath, ["--expose-gc", fixture], {
      timeout: 20_000, windowsHide: true, maxBuffer: 1024 * 1024,
    }, (error, output, stderr) => {
      if (error) reject(new Error(`Native Google deadline regression failed: ${error.message}\n${output}\n${stderr}`));
      else resolve(output);
    });
  });
  const proof = JSON.parse(stdout.trim().split("\n").at(-1) || "{}");
  assert.equal(proof.passed, true); assert.equal(proof.externalCalls, 0);
  assert.equal(proof.results.length, 3);
  assert.deepEqual(proof.results.map((result: { mode: string }) => result.mode), [
    "deadline-with-caller", "deadline-no-caller", "caller-abort",
  ]);
});
