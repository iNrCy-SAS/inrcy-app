import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Video = Parameters<typeof import("../../lib/tiktokHostedVideo.ts").buildTiktokHostedVideoUrl>[0];

function fixture(t: TestContext, bucket = "booster", normalized = false) {
  const previous = process.env.TIKTOK_MEDIA_SIGNING_SECRET;
  process.env.TIKTOK_MEDIA_SIGNING_SECRET = randomBytes(32).toString("hex");
  t.after(() => {
    if (previous === undefined) delete process.env.TIKTOK_MEDIA_SIGNING_SECRET;
    else process.env.TIKTOK_MEDIA_SIGNING_SECRET = previous;
  });
  const userId = randomUUID();
  const storagePath = bucket === "booster" ? userId + "/workspace-channel-videos/post/hash.mp4" :
    "users/" + userId + (normalized ? "/normalized/video/v1/post/movie.mp4" : "/workspace-source/post/movie.mp4");
  const bytes = randomBytes(80);
  const input: Video = { bucket, userId, storagePath, sizeBytes: bytes.length, contentType: "video/mp4", etag: '"file-1"' };
  const registry: Record<string, unknown> = {
    user_id: userId, bucket_name: bucket, storage_path: storagePath, media_type: "video", mime_type: "video/mp4",
    is_active: true, upload_status: "uploaded", size_bytes: bytes.length, account_id: userId, status: "ready",
  };
  const origin = "https://storage.example.invalid/storage/v1/object/";
  const controls = {
    signed: origin + "sign/" + bucket + "/" + storagePath + "?token=private",
    calls: [] as { url: string; range: string | null; init: RequestInit }[],
    tables: [] as string[],
    override: null as null | ((range: string | null) => Response),
  };
  const supabaseAdmin = {
    storage: { from: (id: string) => ({
      getPublicUrl: (path: string) => ({ data: { publicUrl: origin + "public/" + id + "/" + path } }),
    }) },
    from(table: string) {
      controls.tables.push(table);
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: registry }),
      };
    },
  };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin },
    "@/lib/safeStorageSignedUrl": { createSafeStorageSignedUrl: async () => controls.signed },
  });
  const api = load<typeof import("../../lib/tiktokHostedVideo.ts")>("lib/tiktokHostedVideo.ts");
  const route = load<typeof import("../../app/api/media/tiktok/route.ts")>("app/api/media/tiktok/route.ts");
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const range = new Headers(init.headers).get("range");
    controls.calls.push({ url, range, init });
    if (controls.override) return controls.override(range);
    const [start, end] = range ? range.slice(6).split("-").map(Number) : [0, bytes.length - 1];
    const chunk = bytes.subarray(start, end + 1);
    return new Response(chunk, {
      status: range ? 206 : 200,
      headers: {
        "Content-Type": "video/mp4", "Content-Length": String(chunk.length), ETag: '"file-1"',
        ...(range ? { "Content-Range": "bytes " + start + "-" + end + "/" + bytes.length } : {}),
      },
    });
  });
  const url = api.buildTiktokHostedVideoUrl(input);
  const get = (range?: string, link = url) => route.GET(new Request(link, { headers: range ? { Range: range } : {} }));
  const head = (range?: string) => route.HEAD(new Request(url, { method: "HEAD", headers: range ? { Range: range } : {} }));
  return { input, url, api, bytes, get, head, controls, registry };
}

test("only owner-prefixed video paths and compatible bounded media can be signed", t => {
  const { api, input } = fixture(t);
  const { userId } = input;
  const path = (key: string) => api.isTiktokVideoStoragePath(userId, "booster", key);
  assert.ok(path(userId + "/booster-videos/clip"));
  assert.ok(path(userId + "/booster-drafts/abc.mp4"));
  assert.ok(api.isTiktokVideoStoragePath(userId, "inrcy-pro-media", "users/" + userId + "/ai-generated/video/movie.mp4"));
  for (const bad of [randomUUID() + "/movie.mp4", "/" + input.storagePath, "users/" + userId + "/movie.mp4",
    userId + "b/movie.mp4", "https://example.invalid/video.mp4", ...[
      "../video.mp4", "./video.mp4", "_composition-recovery/video.mp4", "folder//movie.mp4", "a\\b.mp4",
      "movie.mp4?token", "movie%2fother.mp4", "%252e/movie.mp4", "movie#fragment", "clip\n",
    ].map(suffix => userId + "/" + suffix)]) {
    assert.equal(path(bad), false, bad);
    assert.throws(() => api.buildTiktokHostedVideoUrl({ ...input, storagePath: bad }));
  }
  for (const overrides of [
    { userId: randomUUID() }, { bucket: "inrcy-pro-media" }, { bucket: "inrcy-image-bank" },
    { contentType: "image/png" }, { contentType: "video/webm" }, { etag: "value\r\nX: leaked" },
    ...[0, -1, 0.1, NaN, 75_000_001].map(sizeBytes => ({ sizeBytes })),
  ]) assert.throws(() => api.buildTiktokHostedVideoUrl({ ...input, ...overrides }));
  for (const [ext, contentType] of [["mp4", "application/mp4"], ["m4v", "video/x-m4v"],
    ["mov", "video/quicktime"], ["webm", "video/webm"]]) {
    const url = api.buildTiktokHostedVideoUrl({ ...input, storagePath: userId + "/video." + ext, contentType });
    assert.ok(api.isTiktokHostedVideoUrl(url));
  }
});

test("opaque URLs expire at 90 minutes and cannot be reused on another domain or as pilot links", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { api, url, input, get, controls } = fixture(t);
  assert.ok(url.startsWith("https://app.inrcy.com/api/media/tiktok?video="));
  const decoded = Buffer.from(url.split("=")[1].split(".")[0], "base64url").toString("utf8");
  for (const secret of [input.userId, input.storagePath, input.etag!, "workspace-channel-videos"]) {
    assert.ok(!url.includes(secret) && !decoded.includes(secret));
  }
  assert.notEqual(api.buildTiktokHostedVideoUrl(input), url);
  for (const link of [url.replace("https:", "http:"), url.replace("app.inrcy.com", "example.invalid"),
    url.replace("?video=", "?private_video="), url + "&video=x", url + "&path=photo",
    url.slice(0, -1) + (url.endsWith("A") ? "B" : "A")]) {
    assert.equal(api.isTiktokHostedVideoUrl(link), false);
    assert.equal((await get(undefined, link)).status, 403);
  }
  now += 90 * 60 * 1000 - 1;
  assert.ok(api.isTiktokHostedVideoUrl(url));
  now++;
  assert.equal((await get()).status, 403);
  assert.equal(controls.calls.length, 0);
});

test("full and partial GET/HEAD return exact bytes and never redirect to Storage", async t => {
  const { get, head, bytes, controls } = fixture(t);
  const meta = await head();
  assert.equal(meta.status, 200);
  assert.equal(meta.body, null);
  assert.equal(controls.calls[0].range, "bytes=0-0");
  const whole = await get();
  assert.equal(whole.status, 200);
  assert.equal(controls.calls[1].range, null);
  for (const response of [whole, meta]) {
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("content-length"), String(bytes.length));
    assert.equal(response.headers.get("content-type"), "video/mp4");
    assert.match(response.headers.get("cache-control")!, /private, no-store/);
    assert.equal(response.headers.get("accept-ranges"), "bytes");
  }
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), bytes);
  for (const [range, from, to] of [["0-0", 0, 0], ["2-11", 2, 11], ["74-", 74, 79], ["-7", 73, 79], ["75-88", 75, 79]] as const) {
    const partial = await get("bytes=" + range);
    assert.equal(controls.calls.at(-1)?.range, "bytes=" + from + "-" + to);
    const metadata = await head("bytes=" + range);
    assert.equal(metadata.body, null);
    for (const response of [partial, metadata]) {
      assert.equal(response.status, 206);
      assert.equal(response.headers.get("content-range"), "bytes " + from + "-" + to + "/" + bytes.length);
      assert.equal(response.headers.get("content-length"), String(to - from + 1));
    }
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), bytes.subarray(from, to + 1));
  }
  for (const call of controls.calls) {
    assert.equal(call.init.redirect, "error");
    assert.equal(call.init.credentials, "omit");
    assert.equal(call.init.cache, "no-store");
    assert.equal(new Headers(call.init.headers).get("accept-encoding"), "identity");
  }
  const before = controls.calls.length;
  for (const bad of ["bytes=80-", "bytes=-0", "bytes=-", "bytes=22-7", "bytes=2-3,6-7", "items=0-1"]) {
    const response = await get(bad);
    assert.equal(response.status, 416);
    assert.equal(response.headers.get("content-range"), "bytes */80");
  }
  assert.equal(controls.calls.length, before);
});

for (const normalized of [false, true]) {
  test("library reads require the exact active " + (normalized ? "variant" : "source") + " and trusted signed URL", async t => {
    const { registry, controls, get, bytes } = fixture(t, "inrcy-pro-media", normalized);
    const response = await get();
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    assert.deepEqual(controls.tables, [normalized ? "media_variants" : "pro_media_library"]);
    assert.equal(controls.calls[0].url, controls.signed);
    assert.ok(!JSON.stringify([...response.headers]).includes("token="));
    for (const [key, value] of Object.entries({
      ...(normalized ? { account_id: randomUUID(), status: "pending" } :
        { user_id: randomUUID(), media_type: "photo", is_active: false, upload_status: "failed" }),
      bucket_name: "other", storage_path: "other", mime_type: "image/png", size_bytes: 123,
    })) {
      const was = registry[key];
      registry[key] = value;
      assert.equal((await get()).status, 404, key);
      registry[key] = was;
    }
    const original = controls.signed;
    for (const bad of [original.replace("storage.", "external."), original.replace("sign/", "public/"), original.replace(".mp4", ".mov")]) {
      controls.signed = bad;
      assert.equal((await get()).status, 404);
    }
    assert.equal(controls.calls.length, 1);
  });
}

test("untrusted upstream metadata, changed ETag, wrong ranges and redirects fail closed", async t => {
  const { get, controls, bytes } = fixture(t);
  const base = { "Content-Type": "video/mp4", "Content-Length": "80", ETag: '"file-1"' };
  const mismatches: Record<string, string>[] = [
    { ETag: '"file-2"' }, { "Content-Type": "text/html" }, { "Content-Length": "79" },
    { "Content-Range": "bytes 0-79/80" }, { "Content-Encoding": "gzip" },
  ];
  for (const patch of mismatches) {
    controls.override = () => new Response(bytes, { headers: { ...base, ...patch } });
    assert.equal((await get()).status, 409);
  }
  controls.override = () => new Response(bytes, { headers: { ...base, "Content-Range": "bytes 0-79/81" }, status: 206 });
  assert.equal((await get("bytes=0-79")).status, 409);
  for (const [status, expected] of [[404, 404], [403, 404], [409, 409], [412, 409], [416, 409], [503, 502]]) {
    controls.override = () => new Response(null, { status });
    assert.equal((await get()).status, expected);
  }
  controls.override = () => Response.redirect("https://attacker.invalid/", 302);
  assert.equal((await get()).status, 502);
  controls.override = () => { throw new Error("signed-url-from-storage"); };
  const error = await get();
  assert.equal(error.status, 503);
  assert.equal(await error.text(), "");
  controls.override = () => new Response(bytes, { headers: { ...base, "Content-Type": "application/octet-stream" } });
  assert.equal((await get()).status, 200);
});

test("75 MB GET streams immediately under backpressure and forwards cancellation", async t => {
  const { input, api, controls, get } = fixture(t);
  let reads = 0;
  let cancelled = false;
  const sizeBytes = 75_000_000;
  controls.override = () => new Response(new ReadableStream({
    pull(controller) { reads++; controller.enqueue(new Uint8Array(64_000)); },
    cancel() { cancelled = true; },
  }), { headers: { "Content-Type": "video/mp4", "Content-Length": String(sizeBytes), ETag: '"file-1"' } });
  const response = await get(undefined, api.buildTiktokHostedVideoUrl({ ...input, sizeBytes }));
  assert.equal(response.status, 200);
  const reader = response.body!.getReader();
  const first = await reader.read();
  assert.equal(first.value?.length, 64_000);
  assert.ok(reads <= 4);
  await reader.cancel();
  assert.equal(cancelled, true);
});

test("truncated or oversized streamed bodies and late network errors terminate without disclosing Storage URLs", async t => {
  const { controls, get } = fixture(t);
  for (const length of [79, 81, null]) {
    controls.override = () => new Response(new ReadableStream({
      start(controller) {
        if (length === null) controller.error(new Error("secret-signed-storage-url"));
        else { controller.enqueue(new Uint8Array(length)); controller.close(); }
      },
    }), { headers: { "Content-Type": "video/mp4", ETag: '"file-1"' } });
    const response = await get();
    assert.equal(response.status, 200);
    await assert.rejects(() => response.arrayBuffer(), /^Error: tiktok_hosted_video_stream_failed$/);
  }
});

test("full streaming GET allows a missing Content-Length only with an exact stream size", async t => {
  const { controls, get, bytes } = fixture(t);
  controls.override = () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(bytes); controller.close(); },
  }), { headers: { "Content-Type": "video/mp4", ETag: '"file-1"' } });
  const result = await get();
  assert.equal(result.headers.get("content-length"), String(bytes.length));
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
});
