import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { performance } from "node:perf_hooks";
import ts from "typescript";
import { GoogleGenAI } from "@google/genai";

assert.equal(typeof global.gc, "function", "The regression fixture requires --expose-gc");
const root = new URL("../../../", import.meta.url);
const nativeFetch = globalThis.fetch;
const sockets = new Set();
let observeRequest;
let requests = 0;
let externalCalls = 0;
const server = http.createServer((request, response) => {
  assert.equal(request.method, "POST");
  assert.equal(request.url, "/v1beta/interactions");
  requests++;
  request.resume();
  observeRequest?.(response);
  // Keep the real HTTP transport pending until its deadline/caller aborts it.
});
server.on("connection", (socket) => {
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.port !== String(port)) {
    externalCalls++;
    throw new Error("External requests are forbidden in the Google deadline fixture");
  }
  // Forward native input/init unchanged: retaining or replacing the signal
  // here would hide the installed SDK's Request/AbortSignal lifetime defect.
  return nativeFetch(input, init);
};

function compile(file, dependencies = {}) {
  const text = readFileSync(new URL(file, root), "utf8");
  const compiled = ts.transpileModule(text, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const record = { exports: {} };
  new Function("module", "exports", "require", compiled)(record, record.exports, (id) => {
    assert.ok(Object.hasOwn(dependencies, id), `Unexpected dependency ${id}`);
    return dependencies[id];
  });
  return record.exports;
}
const catalog = compile("lib/aiMediaModelCatalog.ts");
const buffers = compile("lib/aiMediaBuffer.ts");
const sensitive = compile("lib/aiMediaSensitiveText.ts");
const gatewaySource = readFileSync(new URL("lib/aiMediaGateway.ts", root), "utf8");
const compiledGateway = ts.transpileModule(gatewaySource, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;

function gateway(timeoutMs) {
  const events = [];
  const dependencies = {
    "server-only": {},
    ai: { generateImage() { assert.fail("No alternate provider is allowed"); }, NoImageGeneratedError: { isInstance: () => false } },
    "@google/genai": { GoogleGenAI: class {
      constructor(options) {
        return new GoogleGenAI({ ...options, httpOptions: { ...options.httpOptions, baseUrl } });
      }
    } },
    "@/lib/aiMediaBuffer": buffers,
    "@/lib/aiMediaSensitiveText": sensitive,
    "./aiMediaModelCatalog.ts": catalog,
    "./aiMediaImageProviderGateway.ts": {},
    "@/lib/aiGatewayAccountGuard": {
      reserveAiGatewayAccountAttempt: async (_id, input) => {
        assert.equal(input.estimatedCostMicroUsd, 65_000);
        events.push("reserve"); return { state: "reserved" };
      },
      commitAiGatewayAccountAttempt: async () => { events.push("commit"); },
      rollbackAiGatewayAccountAttempt: async () => { events.push("rollback"); },
      recordAiGatewayAccountFailure: async () => { events.push("failure"); },
    },
  };
  const record = { exports: {} };
  new Function("module", "exports", "require", "process", compiledGateway)(record, record.exports,
    (id) => { assert.ok(Object.hasOwn(dependencies, id), `Unexpected dependency ${id}`); return dependencies[id]; },
    { env: { GEMINI_API_KEY: "synthetic-loopback-only", AI_MEDIA_GOOGLE_IMAGE_TIMEOUT_MS: String(timeoutMs) } });
  return { api: record.exports, events };
}

const results = [];
try {
  for (const mode of ["deadline-with-caller", "deadline-no-caller", "caller-abort"]) {
    const caller = new AbortController();
    const harness = gateway(mode === "caller-abort" ? 4000 : 1000);
    const initialRequests = requests;
    let seenRequest = false;
    let gcCycles = 0;
    let gcTimer;
    let callerTimer;
    let watchdogTimer;
    let closeTimer;
    let resolveTransportClosed;
    const transportClosed = new Promise((resolve) => { resolveTransportClosed = resolve; });
    observeRequest = (response) => {
      seenRequest = true;
      // The response deliberately stays unanswered, so close proves the real
      // client canceled its transport rather than only rejecting a wrapper.
      response.once("close", () => resolveTransportClosed());
      global.gc(); gcCycles++;
      gcTimer = setInterval(() => { global.gc(); gcCycles++; }, 20);
      if (mode === "caller-abort") callerTimer = setTimeout(() => caller.abort(new Error("synthetic-caller-abort")), 100);
    };
    const start = performance.now();
    let rejectionMessage = "";
    const call = harness.api.generateAiMediaImageWithGoogle({
      accountId: "offline-fixture", prompt: "Affiche synthétique.", identityMode: "auto", size: "1024x1024",
      ...(mode === "deadline-no-caller" ? {} : { signal: caller.signal }),
    }).then(() => "unexpected-success", (error) => {
      rejectionMessage = String(error?.message || error);
      return "rejected";
    });
    try {
      const watchdog = new Promise((resolve) => {
        watchdogTimer = setTimeout(() => resolve("watchdog-expired"), 5000);
      });
      const outcome = await Promise.race([call, watchdog]);
      assert.equal(outcome, "rejected", `${mode} must abort the real installed SDK/native fetch under GC`);
      assert.equal(seenRequest, true, `${mode} must reach the fixture transport: ${rejectionMessage}`);
      assert.equal(requests - initialRequests, 1);
      assert.ok(gcCycles > 0);
      assert.equal(caller.signal.aborted, mode === "caller-abort");
      assert.equal(harness.events.filter((event) => event === "reserve").length, 1);
      assert.equal(harness.events.filter((event) => event === "rollback").length, 1);
      assert.equal(harness.events.includes("commit"), false);
      assert.equal(harness.events.includes("failure"), mode !== "caller-abort");
      await Promise.race([
        transportClosed,
        new Promise((_resolve, reject) => {
          closeTimer = setTimeout(() => reject(new Error(`${mode} left native HTTP transport open after rejection`)), 1000);
        }),
      ]);
      results.push({ mode, gcCycles, requestCount: 1, elapsedMs: Math.round(performance.now() - start) });
    } finally {
      clearInterval(gcTimer); clearTimeout(callerTimer); clearTimeout(watchdogTimer); clearTimeout(closeTimer);
      observeRequest = undefined;
      await Promise.all([...sockets].map((socket) => new Promise((resolve) => {
        if (socket.destroyed) resolve();
        else { socket.once("close", resolve); socket.destroy(); }
      })));
      caller.abort(new Error("synthetic-fixture-cleanup"));
      await call;
      // Let the native connection pool discard the closed fixture socket.
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  assert.equal(externalCalls, 0);
} finally {
  globalThis.fetch = nativeFetch;
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => server.close(resolve));
}
const sdkVersion = JSON.parse(readFileSync(new URL("node_modules/@google/genai/package.json", root), "utf8")).version;
console.log(JSON.stringify({ passed: true, externalCalls, sdkVersion, results }));
