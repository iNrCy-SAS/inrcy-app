import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const origin = "https://project.invalid";
const storagePath = "users/account/workspace-source/video/sample.mp4";
const signedUrl = origin + "/storage/v1/object/sign/inrcy-pro-media/" + storagePath + "?token=temporary";
const media = { storagePath, signedUrl };
const { streamPublishedMedia } = runtimeModules()<typeof import("../../lib/publicationMediaStream.ts")>("lib/publicationMediaStream.ts");
const request = (range?: string, method = "GET") => new Request("https://app.invalid/entreprises/company/media/id", {
  method, headers: { Cookie: "private", Authorization: "private", ...(range ? { Range: range } : {}) },
});

function intercept(t: test.TestContext, fetch: typeof globalThis.fetch) {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const original = globalThis.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = origin;
  globalThis.fetch = fetch;
  t.after(() => {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous;
  });
}

test("the public response streams an authorized video without buffering, redirecting or leaking Storage headers", async t => {
  let cancelled = false;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([9])); }, cancel() { cancelled = true; } });
  const input = request();
  intercept(t, async (url, init) => {
    assert.equal(String(url), signedUrl);
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.signal, input.signal);
    assert.deepEqual([...new Headers(init?.headers)], [["accept-encoding", "identity"]]);
    return new Response(stream, { headers: { "content-type": "video/mp4", "content-length": "500000000",
      location: signedUrl, "set-cookie": "private", "x-debug": "private" } });
  });
  const result = await streamPublishedMedia(input, media);
  assert.equal(result.status, 200);
  assert.equal(result.body, stream);
  assert.equal(result.headers.get("content-length"), "500000000");
  assert.match(result.headers.get("cache-control")!, /no-store/);
  assert.doesNotMatch(JSON.stringify([...result.headers]), /location|cookie|temporary|debug|storage\/v1/);
  await result.body?.cancel();
  assert.equal(cancelled, true);
});

test("HEAD, seek, suffix ranges and out-of-bounds requests retain HTTP media semantics", async t => {
  const calls: string[] = [];
  intercept(t, async (_url, init) => {
    const range = new Headers(init?.headers).get("range");
    calls.push(init?.method + " " + (range || ""));
    if (range === "bytes=0-0") return new Response("a", { status: 206, headers: { "Content-Range": "bytes 0-0/10", "Content-Type": "video/mp4", "Content-Length": "1" } });
    if (range === "bytes=10-") return new Response("secret", { status: 416, headers: { "Content-Range": "bytes */10" } });
    const bounds = range === "bytes=2-3" ? "2-3" : "8-9";
    return new Response("ok", { status: 206, headers: { "Content-Range": "bytes " + bounds + "/10", "Content-Type": "video/mp4", "Content-Length": "2" } });
  });
  const head = await streamPublishedMedia(request(undefined, "HEAD"), media);
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get("content-length"), "10");
  assert.equal(head.headers.has("content-range"), false);
  for (const range of ["bytes=2-3", "bytes=-2", "bytes=8-"]) {
    const partial = await streamPublishedMedia(request(range), media);
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get("accept-ranges"), "bytes");
    assert.equal(partial.headers.get("content-range"), range === "bytes=2-3" ? "bytes 2-3/10" : "bytes 8-9/10");
    assert.equal(await partial.text(), "ok");
  }
  const beyond = await streamPublishedMedia(request("bytes=10-"), media);
  assert.equal(beyond.status, 416);
  assert.equal(beyond.headers.get("content-range"), "bytes */10");
  assert.equal(beyond.body, null);
  assert.equal((await streamPublishedMedia(request("bytes=0-1,2-3"), media)).status, 416);
  assert.deepEqual(calls, ["GET bytes=0-0", "GET bytes=2-3", "GET bytes=-2", "GET bytes=8-", "GET bytes=10-"]);
});

test("foreign targets, mismatched paths, redirects, executable files and servers ignoring Range fail closed", async t => {
  let calls = 0;
  let response = new Response(null, { status: 302, headers: { Location: "https://foreign.invalid/" } });
  intercept(t, async () => { calls++; return response; });
  for (const target of [signedUrl.replace(origin, origin + ".other.invalid"), signedUrl.replace("users/account", "users/other"),
    signedUrl.replace("https://", "https://user@"), signedUrl.replace("object/sign", "object/public"),
    signedUrl.replace("inrcy-pro-media", "booster"), signedUrl.split("?")[0]]) {
    assert.equal((await streamPublishedMedia(request(), { storagePath, signedUrl: target })).status, 404);
  }
  assert.equal(calls, 0);
  assert.equal((await streamPublishedMedia(request(), media)).status, 502);
  response = new Response("do not relay", { headers: { "Content-Type": "image/svg+xml" } });
  assert.equal((await streamPublishedMedia(request(), media)).status, 502);
  response = new Response("private", { status: 404 });
  assert.equal((await streamPublishedMedia(request(), media)).body, null);
  response = new Response("full", { headers: { "Content-Type": "video/mp4" } });
  assert.equal((await streamPublishedMedia(request("bytes=0-0"), media)).status, 502);
  response = new Response("full", { status: 206, headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-3/4" } });
  assert.equal((await streamPublishedMedia(request("bytes=0-0"), media)).status, 502);
  assert.equal(response.bodyUsed, true);
});

test("widget delivery still requires proof for the exact pro-media object, including on HEAD", async t => {
  let hits = 0;
  intercept(t, async (_url, init) => {
    hits++;
    if (new Headers(init?.headers).get("range") === "bytes=0-0") {
      return new Response("o", { status: 206, headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-0/2" } });
    }
    return new Response("ok", { headers: { "Content-Type": "video/mp4" } });
  });
  const previous = process.env.INRCY_WIDGETS_SIGNING_SECRET;
  process.env.INRCY_WIDGETS_SIGNING_SECRET = "isolated-test-only";
  t.after(() => {
    if (previous === undefined) delete process.env.INRCY_WIDGETS_SIGNING_SECRET;
    else process.env.INRCY_WIDGETS_SIGNING_SECRET = previous;
  });
  const articles = [{ video_url: signedUrl, video_path: storagePath }];
  const load = runtimeModules({
    "next/server": { NextResponse: Response },
    "@/lib/supabaseAdmin": { supabaseAdmin: {} },
    "@/lib/widgets/siteWebArticles": { loadSiteWebWidgetArticles: async (_db: unknown, owner: string, limit: number) => {
      assert.equal(owner, "account");
      assert.equal(limit, 20);
      return articles;
    } },
    "@/lib/safeStorageSignedUrl": { createSafeStorageSignedUrl: async () => signedUrl },
  });
  const widget = load<typeof import("../../lib/embedActusMedia.ts")>("lib/embedActusMedia.ts");
  const route = load<typeof import("../../app/embed/actus/media/route.ts")>("app/embed/actus/media/route.ts");
  const url = new URL(widget.buildEmbedActusMediaUrl("inrcy-pro-media", storagePath), "https://app.invalid");
  const tampered = new URL(url);
  tampered.searchParams.set("path", storagePath.replace("account", "other"));
  assert.equal((await route.HEAD(new Request(tampered, { method: "HEAD" }))).status, 400);
  assert.equal((await route.GET(new Request("https://app.invalid/embed/actus/media?src=" + encodeURIComponent(signedUrl)))).status, 400);
  assert.equal(hits, 0);
  const head = await route.HEAD(new Request(url, { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get("content-length"), "2");
  const result = await route.GET(new Request(url));
  assert.equal(await result.text(), "ok");
  assert.equal(result.headers.has("location"), false);
  articles.length = 0;
  assert.equal((await route.GET(new Request(url))).status, 404);
  assert.equal(hits, 2);
});
