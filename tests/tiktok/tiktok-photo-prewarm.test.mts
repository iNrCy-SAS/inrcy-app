import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import sharp from "sharp";

import { prewarmTiktokPhoto } from "../../lib/tiktokPhotoPrewarm.ts";

const photoUrl = "https://media.example.test/photo?signature=private-test-value";
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x30, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

function fetchSequence(responses: Array<Response | Error>) {
  const calls: RequestInit[] = [];
  const fetcher = (async (_url, init) => {
    calls.push(init ?? {});
    const response = responses.shift();
    assert.ok(response, "the probe must not make an unexpected request");
    if (response instanceof Error) throw response;
    return response;
  }) as typeof fetch;
  return { calls, fetcher };
}

test("a JPEG without a HEAD Content-Length is verified with actual GET bytes", async () => {
  const { calls, fetcher } = fetchSequence([
    new Response(null, { headers: { "Content-Type": "image/jpeg" } }),
    new Response(jpeg, { headers: { "Content-Type": "image/jpeg" } }),
  ]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher });
  assert.equal(result.ok, true);
  assert.equal(result.method, "GET");
  assert.equal(result.verification, "body_prefix");
  assert.ok(result.bytesRead >= 3);
  assert.ok(result.bytesRead <= 12);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, "HEAD");
  assert.equal(calls[1].method, "GET");
  assert.equal(new Headers(calls[1].headers).get("Range"), "bytes=0-11");
  assert.equal(calls[0].cache, "no-store");
  assert.equal(calls[1].cache, "no-store");
});

test("a zero HEAD length does not reject a real WebP image", async () => {
  const { calls, fetcher } = fetchSequence([
    new Response(null, {
      headers: { "Content-Type": "image/webp", "Content-Length": "0" },
    }),
    new Response(webp, { headers: { "Content-Type": "image/webp" } }),
  ]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher });
  assert.equal(result.ok, true);
  assert.equal(result.contentType, "image/webp");
  assert.equal(result.verification, "body_prefix");
  assert.equal(result.bytesRead, 12);
  assert.equal(calls.length, 2);
});

test("a known positive HEAD length keeps the fast path and cancels its body", async () => {
  let cancelled = 0;
  const body = new ReadableStream<Uint8Array>({
    cancel() { cancelled += 1; },
  });
  const { calls, fetcher } = fetchSequence([
    new Response(body, {
      headers: { "Content-Type": "image/jpeg", "Content-Length": "1024" },
    }),
  ]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher });
  assert.equal(result.ok, true);
  assert.equal(result.method, "HEAD");
  assert.equal(result.verification, "headers");
  assert.equal(result.contentLength, 1024);
  assert.equal(result.contentLengthKnown, true);
  assert.equal(result.bytesRead, 0);
  assert.equal(calls.length, 1);
  assert.equal(cancelled, 1);
});

for (const status of [403, 404, 422, 500]) {
  test(`HTTP ${status} is rejected before any fallback download`, async () => {
    const { calls, fetcher } = fetchSequence([
      new Response(null, { status, headers: { "Content-Type": "image/jpeg" } }),
    ]);
    const result = await prewarmTiktokPhoto(photoUrl, { fetcher });
    assert.equal(result.ok, false);
    assert.equal(result.status, status);
    assert.equal(calls.length, 1);
  });
}

test("HTML and unsupported image MIME types cannot pass a successful HEAD", async () => {
  for (const contentType of ["text/html", "image/png", "application/octet-stream"]) {
    const { calls, fetcher } = fetchSequence([
      new Response(null, { headers: { "Content-Type": contentType, "Content-Length": "1024" } }),
    ]);
    assert.equal((await prewarmTiktokPhoto(photoUrl, { fetcher })).ok, false);
    assert.equal(calls.length, 1);
  }
});

test("a genuinely empty JPEG GET is rejected despite its success status", async () => {
  const { fetcher } = fetchSequence([
    new Response(null, { headers: { "Content-Type": "image/jpeg" } }),
    new Response(new Uint8Array(), { headers: { "Content-Type": "image/jpeg" } }),
  ]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher });
  assert.equal(result.ok, false);
  assert.equal(result.method, "GET");
  assert.equal(result.bytesRead, 0);
});

test("a declared JPEG or WebP containing non-image bytes is rejected", async () => {
  for (const contentType of ["image/jpeg", "image/webp"]) {
    const { fetcher } = fetchSequence([
      new Response(null, { headers: { "Content-Type": contentType } }),
      new Response("<html>bad upstream response</html>", { headers: { "Content-Type": contentType } }),
    ]);
    assert.equal((await prewarmTiktokPhoto(photoUrl, { fetcher })).ok, false);
  }
});

test("the fallback still rejects HTTP failures and MIME changes", async () => {
  for (const response of [
    new Response(jpeg, { status: 403, headers: { "Content-Type": "image/jpeg" } }),
    new Response(jpeg, { headers: { "Content-Type": "text/html" } }),
  ]) {
    const { fetcher } = fetchSequence([
      new Response(null, { headers: { "Content-Type": "image/jpeg" } }),
      response,
    ]);
    assert.equal((await prewarmTiktokPhoto(photoUrl, { fetcher })).ok, false);
  }
});

test("supported MIME parameters are normalized before verifying bytes", async () => {
  const { fetcher } = fetchSequence([
    new Response(jpeg, { headers: { "Content-Type": "IMAGE/JPEG; charset=binary" } }),
  ]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher, rangeGet: true });
  assert.equal(result.ok, true);
  assert.equal(result.contentType, "image/jpeg");
});

test("advertised photos above the size limit are rejected without reading their body", async () => {
  for (const rangeGet of [false, true]) {
    let cancelled = false;
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads += 1;
        controller.enqueue(jpeg);
      },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    const { fetcher } = fetchSequence([
      new Response(body, {
        headers: { "Content-Type": "image/jpeg", "Content-Length": "20000001" },
      }),
    ]);
    assert.equal((await prewarmTiktokPhoto(photoUrl, { fetcher, rangeGet })).ok, false);
    assert.equal(reads, 0);
    assert.equal(cancelled, true);
  }
});

test("partial responses must contain the start of an image within the size limit", async () => {
  for (const contentRange of [null, "bytes 12-23/2048", "bytes 0-11/20000001"]) {
    const headers = new Headers({ "Content-Type": "image/jpeg", "Content-Length": "12" });
    if (contentRange) headers.set("Content-Range", contentRange);
    const { fetcher } = fetchSequence([new Response(jpeg, { status: 206, headers })]);
    assert.equal((await prewarmTiktokPhoto(photoUrl, { fetcher, rangeGet: true })).ok, false);
  }
});

test("storage delivery URLs use the bounded Range GET directly", async () => {
  const { calls, fetcher } = fetchSequence([
    new Response(jpeg, {
      status: 206,
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": "12",
        "Content-Range": "bytes 0-11/2048",
      },
    }),
  ]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher, rangeGet: true });
  assert.equal(result.ok, true);
  assert.equal(result.verification, "body_prefix");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.equal(new Headers(calls[0].headers).get("Range"), "bytes=0-11");
});

test("a server ignoring Range cannot make the probe consume the full photo", async () => {
  let pulls = 0;
  let cancelled = 0;
  const largeChunk = new Uint8Array(1024 * 1024);
  largeChunk.set(jpeg);
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      controller.enqueue(largeChunk);
    },
    cancel() { cancelled += 1; },
  }, { highWaterMark: 0 });
  const { fetcher } = fetchSequence([
    new Response(body, { status: 200, headers: { "Content-Type": "image/jpeg" } }),
  ]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher, rangeGet: true });
  assert.equal(result.ok, true);
  assert.equal(result.bytesRead, 12);
  assert.equal(pulls, 1);
  assert.equal(cancelled, 1);
});

test("a WebP signature split across stream chunks is verified correctly", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(webp.subarray(0, 2));
      controller.enqueue(webp.subarray(2, 8));
      controller.enqueue(webp.subarray(8));
      controller.close();
    },
  });
  const { fetcher } = fetchSequence([
    new Response(body, { headers: { "Content-Type": "image/webp" } }),
  ]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher, rangeGet: true });
  assert.equal(result.ok, true);
  assert.equal(result.bytesRead, 12);
});

test("network errors become safe probe failures without leaking signed URLs", async () => {
  const { fetcher } = fetchSequence([new Error(`request failed for ${photoUrl}`)]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher });
  assert.equal(result.ok, false);
  assert.doesNotMatch(JSON.stringify(result), /private-test-value|signature=|media\.example/);
});

test("a stalled fetch is aborted within the configured probe deadline", async () => {
  let aborted = false;
  const fetcher = (async (_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      aborted = true;
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  })) as typeof fetch;
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher, timeoutMs: 20 });
  assert.equal(result.ok, false);
  assert.equal(aborted, true);
});

test("a stalled response body is bounded by the same probe deadline and cancelled", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull() { return new Promise<void>(() => {}); },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  const { fetcher } = fetchSequence([
    new Response(body, { headers: { "Content-Type": "image/jpeg" } }),
  ]);
  const result = await prewarmTiktokPhoto(photoUrl, { fetcher, rangeGet: true, timeoutMs: 20 });
  assert.equal(result.ok, false);
  assert.equal(cancelled, true);
});

test("the actual Next response transport can omit HEAD length without breaking photo delivery", async () => {
  const require = createRequire(import.meta.url);
  const { sendResponse } = require("next/dist/server/send-response.js");
  const { NodeNextRequest, NodeNextResponse } = require("next/dist/server/base-http/node.js");
  const image = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "#123456" },
  }).jpeg().toBuffer();
  const requests: Array<{ method: string | undefined; range: string | undefined }> = [];
  const server = createServer((request, response) => {
    requests.push({ method: request.method, range: request.headers.range });
    const preparedPhoto = new Response(new Uint8Array(image), {
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": String(image.byteLength),
      },
    });
    void sendResponse(
      new NodeNextRequest(request),
      new NodeNextResponse(response),
      preparedPhoto,
    ).catch(() => {
      response.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/prepared-photo`;
    const head = await fetch(url, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-type"), "image/jpeg");
    assert.equal(head.headers.get("content-length"), null);
    assert.equal(Number(head.headers.get("content-length") || 0) > 0, false);

    requests.length = 0;
    const result = await prewarmTiktokPhoto(url);
    assert.equal(result.ok, true);
    assert.equal(result.verification, "body_prefix");
    assert.equal(result.bytesRead, 12);
    assert.deepEqual(requests, [
      { method: "HEAD", range: undefined },
      { method: "GET", range: "bytes=0-11" },
    ]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
