import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { GoogleGenAI } from "@google/genai";
import { classifyVeoFailure } from "../../lib/aiVideoReliability.ts";

const ORIGIN = "https://generativelanguage.googleapis.com";
const FILE = `${ORIGIN}/v1beta/files/generated-video:download?alt=media`;
const mp4 = Buffer.alloc(32); mp4.write("ftyp", 4);
type OutputArgs = {
  ai: { files: { get: (args: { name: string; config: { abortSignal: AbortSignal; httpOptions?: { retryOptions: { attempts: number } } } }) => Promise<Record<string, unknown>> } };
  output: { uri?: string; data?: string }; key: string; signal: AbortSignal;
};
type Runtime = {
  downloadVideoUri: (args: { uri: string; key: string; signal: AbortSignal }) => Promise<Buffer>;
  readOmniVideoBody: (response: Response, signal: AbortSignal, maximumBytes?: number) => Promise<Buffer>;
  readOutputVideo: (args: OutputArgs) => Promise<{ buffer: Buffer; mediaType: string }>;
  googleFileNameFromUri: (uri: string) => string;
  defaultModel: string; reservationMicroUsdPerSecond: number;
};

function runtime(send: typeof fetch = async () => assert.fail("Unexpected network request")): Runtime {
  // Execute the actual provider with synthetic dependencies and credentials.
  // Its private transport helpers remain private in application code.
  const source = readFileSync(new URL("../../lib/aiVideoProviderGoogleOmni.ts", import.meta.url), "utf8") + `
    export const fixture = { downloadVideoUri, readOmniVideoBody, readOutputVideo,
      googleFileNameFromUri, defaultModel: DEFAULT_OMNI_MODEL,
      reservationMicroUsdPerSecond: DEFAULT_COST_MICRO_USD_PER_SECOND };
  `;
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const commonJsModule = { exports: {} as { fixture?: Runtime } };
  new Function("module", "exports", "require", "fetch", "process", "setTimeout", compiled)(
    commonJsModule, commonJsModule.exports,
    (id: string) => id === "@/lib/aiVideoReliability" ? { classifyVeoFailure } : {},
    send, { env: {} }, (callback: () => void) => setTimeout(callback, 0),
  );
  return commonJsModule.exports.fixture!;
}
const signal = () => new AbortController().signal;
const download = (api: Runtime, uri = FILE, abortSignal = signal()) =>
  api.downloadVideoUri({ uri, key: "synthetic-google-key", signal: abortSignal });
const activeFile = (downloadUri = FILE): OutputArgs["ai"] => ({
  files: { get: async () => ({ state: "ACTIVE", downloadUri }) },
});

for (const transientFirst of [false, true]) {
  test(`installed SDK3 Files metadata stays versioned and retries only through the application loop: transient ${transientFirst}`, async () => {
    const previousFetch = globalThis.fetch;
    let metadataRequests = 0, downloads = 0;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      assert.equal(request.method, "GET");
      assert.equal(new URL(request.url).origin, ORIGIN);
      assert.equal(new URL(request.url).pathname, "/v1beta/files/generated-video");
      metadataRequests++;
      if (transientFirst && metadataRequests === 1) return Response.json({ error: { code: 503, message: "synthetic-unavailable" } }, { status: 503 });
      return Response.json({ name: "files/generated-video", state: "ACTIVE", downloadUri: FILE });
    };
    try {
      const client = new GoogleGenAI({ apiKey: "synthetic-google-key", apiVersion: "v1beta" });
      const api = runtime(async (input, init) => {
        assert.equal(String(input), FILE);
        assert.equal(init?.redirect, "manual");
        downloads++;
        return new Response(mp4, { headers: { "content-type": "video/mp4" } });
      });
      const output = await api.readOutputVideo({
        ai: { files: { get: async args => {
          assert.equal(args.config.httpOptions?.retryOptions.attempts, 1, "No hidden SDK retry under the bounded application polling loop");
          return { ...await client.files.get(args) };
        } } },
        output: { uri: FILE }, key: "synthetic-google-key", signal: signal(),
      });
      assert.deepEqual(output.buffer, mp4);
      assert.equal(metadataRequests, transientFirst ? 2 : 1);
      assert.equal(downloads, 1);
    } finally { globalThis.fetch = previousFetch; }
  });
}

test("new Omni generations identify 1.2 and keep the conservative budget reservation", () => {
  const api = runtime();
  assert.equal(api.defaultModel, "gemini-omni-1.2-flash");
  assert.equal(api.reservationMicroUsdPerSecond, 100_000);
});

test("documented file names and metadata/download URIs resolve to the same file", () => {
  const api = runtime();
  for (const uri of ["files/generated-video", `${ORIGIN}/v1beta/files/generated-video`, FILE]) {
    assert.equal(api.googleFileNameFromUri(uri), "files/generated-video");
  }
});

test("untrusted origins, credentials, ports and non-Files paths never receive a fetch or key", async () => {
  let requests = 0;
  const api = runtime(async () => { requests++; return new Response(mp4); });
  for (const uri of [
    "http://generativelanguage.googleapis.com/v1beta/files/a:download",
    "https://127.0.0.1/v1beta/files/a:download", "https://[::1]/v1beta/files/a:download",
    "https://generativelanguage.googleapis.com.attacker.invalid/v1beta/files/a:download",
    "https://generativelanguage.googleapis.com./v1beta/files/a:download",
    "https://user:secret@generativelanguage.googleapis.com/v1beta/files/a:download",
    "https://generativelanguage.googleapis.com:444/v1beta/files/a:download",
    "https://generativelanguage.googleapis.com/v1beta/models/model:generateContent",
    "https://generativelanguage.googleapis.com/v1beta/files/a/elsewhere",
    `${FILE}#fragment`, `${ORIGIN}/v1beta/files/%61:download`,
    "files/-invalid", "files/invalid-", `files/${"a".repeat(41)}`,
    "not a URL",
  ]) await assert.rejects(download(api, uri), /ai_video_omni_file_uri_invalid/);
  assert.equal(requests, 0);
});

test("file metadata URI downloads use the canonical route, header key and manual redirects", async () => {
  const api = runtime(async (url, init) => {
    assert.equal(String(url), FILE);
    assert.equal(init?.redirect, "manual");
    assert.equal(init?.cache, "no-store");
    assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "synthetic-google-key");
    assert.ok(init?.signal);
    return new Response(mp4);
  });
  assert.deepEqual(await download(api, `${ORIGIN}/v1beta/files/generated-video?key=discarded`), mp4);
});

test("each standard redirect is followed only after validating the next Files API route", async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const requests: string[] = [];
    const api = runtime(async (url, init) => {
      requests.push(String(url));
      assert.equal(init?.redirect, "manual");
      assert.equal(new URL(String(url)).origin, ORIGIN);
      assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "synthetic-google-key");
      return requests.length === 1
        ? new Response(null, { status, headers: { location: "/v1beta/files/redirected:download?alt=media" } })
        : new Response(mp4);
    });
    assert.deepEqual(await download(api), mp4);
    assert.deepEqual(requests, [FILE, `${ORIGIN}/v1beta/files/redirected:download?alt=media`]);
  }
});

test("hostile redirects are cancelled and refused before a second request can leak the key", async () => {
  for (const location of [
    "https://attacker.invalid/video.mp4", "//attacker.invalid/video.mp4",
    "http://127.0.0.1/private", "https://169.254.169.254/private",
    "https://user:secret@generativelanguage.googleapis.com/v1beta/files/a:download",
    "/v1beta/models/model:generateContent",
  ]) {
    let requests = 0; let cancelled = false;
    const api = runtime(async () => {
      requests++;
      return new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
        status: 302, headers: { location },
      });
    });
    await assert.rejects(download(api), /ai_video_omni_download_redirect_invalid/);
    assert.equal(requests, 1);
    assert.equal(cancelled, true);
  }
});

test("redirect loops have a fixed hop limit and a missing Location is a terminal error", async () => {
  for (const location of [FILE, null]) {
    let requests = 0;
    const api = runtime(async () => {
      requests++;
      return new Response(null, { status: 302, headers: location ? { location } : {} });
    });
    await assert.rejects(download(api), /download_redirect_invalid/);
    assert.equal(requests, location ? 4 : 1);
  }
});

test("transient HTTP download failures retry the same file and cancel rejected bodies", async () => {
  let requests = 0; let cancelled = 0;
  const api = runtime(async (url) => {
    assert.equal(String(url), FILE);
    requests++;
    return requests < 3 ? new Response(new ReadableStream({ cancel() { cancelled++; } }), { status: 503 }) : new Response(mp4);
  });
  assert.deepEqual(await download(api), mp4);
  assert.equal(requests, 3); assert.equal(cancelled, 2);
});

test("permanent HTTP download refusal is not retried", async () => {
  let requests = 0;
  const api = runtime(async () => { requests++; return new Response(null, { status: 403 }); });
  await assert.rejects(download(api), /omni_download_http_403/);
  assert.equal(requests, 1);
});

test("empty or non-MP4 downloads preserve the bounded retry contract", async () => {
  for (const bytes of [Buffer.alloc(0), Buffer.from("not video")]) {
    let requests = 0;
    const api = runtime(async () => { requests++; return new Response(bytes); });
    await assert.rejects(download(api), /ai_video_omni_clip_(empty|not_mp4)/);
    assert.equal(requests, 3);
  }
});

test("declared oversized video is cancelled before reading and is never retried", async () => {
  let requests = 0; let pulls = 0; let cancelled = false;
  const api = runtime(async () => {
    requests++;
    return new Response(new ReadableStream({
      pull() { pulls++; }, cancel() { cancelled = true; },
    }, { highWaterMark: 0 }), { headers: { "content-length": String(128 * 1024 * 1024 + 1) } });
  });
  await assert.rejects(download(api), /clip_too_large/);
  assert.equal(requests, 1); assert.equal(pulls, 0); assert.equal(cancelled, true);
});

test("stream size remains bounded when Content-Length is absent, invalid or misleading", async () => {
  for (const declaredLength of [null, "invalid", "1", "-1"]) {
    let pulls = 0; let cancelled = false;
    const response = new Response(new ReadableStream({
      pull(controller) { pulls++; controller.enqueue(new Uint8Array(16)); },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 }), { headers: declaredLength === null ? {} : { "content-length": declaredLength } });
    await assert.rejects(runtime().readOmniVideoBody(response, signal(), 32), /clip_too_large/);
    assert.equal(pulls, 3); assert.equal(cancelled, true);
    assert.equal(response.body?.locked, false);
  }
});

test("a stream exactly at the byte limit returns intact bytes", async () => {
  assert.deepEqual(await runtime().readOmniVideoBody(new Response(mp4), signal(), mp4.length), mp4);
});

test("an already aborted operation performs no download and cancels an unread response", async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(download(runtime(), FILE, controller.signal), { name: "AbortError" });
  let cancelled = false;
  const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }));
  await assert.rejects(runtime().readOmniVideoBody(response, controller.signal), { name: "AbortError" });
  assert.equal(cancelled, true);
});

test("cancellation interrupts a stalled stream without waiting for another chunk", async () => {
  const controller = new AbortController(); let cancelled = false;
  const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }));
  const result = runtime().readOmniVideoBody(response, controller.signal);
  controller.abort(new Error("synthetic timeout"));
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(cancelled, true); assert.equal(response.body?.locked, false);
});

test("AbortSignal.timeout cancels a real stalled ReadableStream and releases its lock", async () => {
  let cancelled = false;
  const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }));
  // AbortSignal.timeout is unref'ed in Node; keep this isolated test alive until
  // the deadline fires, without adding any application timer or provider call.
  const keepAlive = setTimeout(() => undefined, 1_000);
  try {
    await assert.rejects(runtime().readOmniVideoBody(response, AbortSignal.timeout(10)), { name: "AbortError" });
    assert.equal(cancelled, true); assert.equal(response.body?.locked, false);
  } finally { clearTimeout(keepAlive); }
});

test("an errored response stream releases its lock and propagates the transport failure", async () => {
  const response = new Response(new ReadableStream({ start(controller) { controller.error(new Error("synthetic read failure")); } }));
  await assert.rejects(runtime().readOmniVideoBody(response, signal()), /synthetic read failure/);
  assert.equal(response.body?.locked, false);
});

test("URI output polls the same file then downloads its ready video", async () => {
  let polls = 0; let requests = 0;
  const api = runtime(async () => { requests++; return new Response(mp4); });
  const result = await api.readOutputVideo({
    ai: { files: { get: async args => {
      assert.equal((args as { name: string }).name, "files/generated-video");
      return ++polls === 1 ? { state: "PROCESSING" } : { state: "ACTIVE", downloadUri: FILE };
    } } },
    output: { uri: "files/generated-video" }, key: "synthetic", signal: signal(),
  });
  assert.deepEqual(result, { buffer: mp4, mediaType: "video/mp4" });
  assert.equal(polls, 2); assert.equal(requests, 1);
});

test("an invalid initial URI never triggers even a metadata request", async () => {
  let polls = 0;
  await assert.rejects(runtime().readOutputVideo({
    ai: { files: { get: async () => { polls++; return { state: "ACTIVE" }; } } },
    output: { uri: "https://attacker.invalid/files/generated-video" }, key: "synthetic", signal: signal(),
  }), /file_uri_invalid/);
  assert.equal(polls, 0);
});

test("an untrusted download URI can use valid inline fallback without transmitting credentials", async () => {
  const result = await runtime().readOutputVideo({
    ai: activeFile("https://attacker.invalid/result.mp4"),
    output: { uri: FILE, data: mp4.toString("base64") }, key: "synthetic", signal: signal(),
  });
  assert.deepEqual(result.buffer, mp4); assert.equal(result.mediaType, "video/mp4");
});

test("cancellation during polling prevents inline fallback and further download", async () => {
  const controller = new AbortController();
  await assert.rejects(runtime().readOutputVideo({
    ai: { files: { get: async () => { controller.abort(); throw new Error("synthetic polling failure"); } } },
    output: { uri: FILE, data: mp4.toString("base64") }, key: "synthetic", signal: controller.signal,
  }), { name: "AbortError" });
});
