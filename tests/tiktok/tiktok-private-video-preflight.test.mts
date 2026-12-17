import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";

import { verifyPrivateVideoUrl } from "../../lib/tiktokPrivateVideoPreflight.ts";

const url = "https://app.inrcy.com/api/media/tiktok?private_video=fake_signed-token.123";
const bytes = Uint8Array.from({ length: 96 }, (_, index) => index);
const expected = { sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
const headers = { "Content-Type": "video/mp4", "Content-Length": String(bytes.length) };
const rangeHeaders = { ...headers, "Content-Length": "32", "Content-Range": "bytes 0-31/96" };

function responses() {
  return [
    new Response(null, { headers }),
    new Response(bytes.slice(0, 32), { status: 206, headers: rangeHeaders }),
    new Response(bytes, { headers }),
  ];
}

function mockRequests(t: TestContext, queue: Response[]) {
  const calls: RequestInit[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    calls.push(init);
    assert.equal(input, url);
    const response = queue.shift();
    assert.ok(response);
    return response;
  });
  return calls;
}

test("private TikTok video checks HEAD, a matching byte range and the full SHA-256 under one deadline", async t => {
  const queue = responses();
  queue[2] = new Response(new ReadableStream({
    start(stream) {
      stream.enqueue(bytes.slice(0, 5));
      stream.enqueue(bytes.slice(5));
      stream.close();
    },
  }), { headers: { "Content-Type": "video/mp4; charset=binary" } });
  const calls = mockRequests(t, queue);
  await verifyPrivateVideoUrl(url, expected);
  assert.deepEqual(calls.map(init => init.method), ["HEAD", "GET", "GET"]);
  assert.deepEqual(calls.map(init => new Headers(init.headers).get("Range")), [null, "bytes=0-31", null]);
  for (const init of calls) {
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "omit");
    assert.ok(init.signal && init.signal === calls[0].signal);
  }
});

test("when Next strips Content-Length, actual bytes still determine success", async t => {
  const queue = responses();
  for (const response of queue) response.headers.delete("content-length");
  const calls = mockRequests(t, queue);
  await verifyPrivateVideoUrl(url, expected);
  assert.equal(calls.length, 3);
  queue.push(...responses().slice(0, 2), new Response(bytes.slice(1), { headers: { "Content-Type": "video/mp4" } }));
  for (const response of queue) response.headers.delete("content-length");
  await assert.rejects(verifyPrivateVideoUrl(url, expected), /preflight_download/);
});

test("rejects foreign, ambiguous and unsigned URLs or invalid metadata before any request", async t => {
  const calls = mockRequests(t, []);
  for (const input of [
    url.replace("https:", "http:"), url.replace(".com", ".com.example"), url.replace("app.", "user@app."),
    url.replace("/api/", "/x/../api/"), url.split("=")[0] + "=", url.replace("private_video", "photo"),
    url + "&private_video=other", url + "&more=1", url + "#fragment",
  ]) {
    await assert.rejects(verifyPrivateVideoUrl(input, expected), /preflight_invalid_input/);
  }
  for (const patch of [{ sizeBytes: 31 }, { sizeBytes: 4 * 1024 * 1024 + 1 }, { sizeBytes: 32.5 }, { sha256: "wrong" }]) {
    await assert.rejects(verifyPrivateVideoUrl(url, { ...expected, ...patch }), /preflight_invalid_input/);
  }
  assert.equal(calls.length, 0);
});

test("unexpected status, redirect, MIME, length, range or content aborts at the failing stage", async t => {
  const queue: Response[] = [];
  const calls = mockRequests(t, queue);
  for (const [index, response, stage] of [
    [0, new Response(null, { status: 302, headers: { Location: url } }), "head"],
    [0, new Response(null, { headers: { ...headers, "Content-Length": "" } }), "head"],
    [0, new Response(null, { headers: { ...headers, "Content-Type": "text/html" } }), "head"],
    [0, new Response(null, { headers: { ...headers, "Content-Length": "95" } }), "head"],
    [1, new Response(bytes, { headers }), "range"],
    [1, new Response(bytes.slice(0, 32), { status: 206, headers: { ...rangeHeaders, "Content-Length": "96" } }), "range"],
    [1, new Response(bytes.slice(0, 32), { status: 206, headers: { ...rangeHeaders, "Content-Range": "bytes 1-32/96" } }), "range"],
    [1, new Response(bytes.slice(0, 31), { status: 206, headers: rangeHeaders }), "range"],
    [1, new Response(bytes.slice(1, 33), { status: 206, headers: rangeHeaders }), "integrity"],
    [2, new Response(bytes, { status: 206, headers }), "download"],
    [2, new Response(bytes, { headers: { ...headers, "Content-Length": "0" } }), "download"],
    [2, new Response(bytes.slice(1), { headers }), "download"],
    [2, new Response(new Uint8Array(97), { headers }), "download"],
    [2, new Response(bytes.slice().fill(42, 64), { headers }), "integrity"],
  ] as const) {
    const probes = responses();
    probes[index] = response;
    queue.push(...probes);
    await assert.rejects(verifyPrivateVideoUrl(url, expected), { message: "tiktok_private_video_preflight_" + stage });
    assert.equal(calls.length, stage === "integrity" ? 3 : index + 1);
    calls.length = queue.length = 0;
  }
});

test("preflight network errors cannot disclose a signed URL, its token or the original cause", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Cannot fetch " + url); });
  await assert.rejects(verifyPrivateVideoUrl(url, expected), error => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, "tiktok_private_video_preflight_head");
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(error.stack ?? "", /https:|fake_signed-token/);
    return true;
  });
});

test("the total deadline releases a stalled stream even when the response ignores abort", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let cancelled = false;
  const queue = responses();
  queue[2] = new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers });
  const calls = mockRequests(t, queue);
  const verification = verifyPrivateVideoUrl(url, expected);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(calls.length, 3);
  t.mock.timers.tick(15_000);
  await assert.rejects(verification, /preflight_timeout/);
  assert.ok(calls[0].signal?.aborted && cancelled);
});
