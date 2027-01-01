import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { modules } from "./static-renderer.fixture.mjs";

const origin = "https://widget.example.test";
const storage = "https://storage.example.test";
const expired = storage + "/storage/v1/object/sign/booster/publications/movie.mp4?token=expired";
const article = { video_url: expired, video_mime: "video/mp4" };
const render = modules()("app/embed/actus/_lib/render.ts").renderEmbedHtml;

function publishedWidgetMedia(path) {
  const signedUrl = storage + "/storage/v1/object/sign/inrcy-pro-media/" + path + "?token=temporary";
  return {
    "@/lib/supabaseAdmin": { supabaseAdmin: {} },
    "@/lib/widgets/siteWebArticles": { loadSiteWebWidgetArticles: async (_db, userId) => {
      assert.equal(userId, "account");
      return path.endsWith(".mp4") ? [{ video_url: signedUrl }] : [{ images: [signedUrl] }];
    } },
    "@/lib/publicationMediaStream": { streamPublishedMedia: async (_request, media) => {
      assert.equal(media.storagePath, path);
      assert.equal(media.signedUrl, storage + "/fresh");
      return new Response("media", { headers: { "cache-control": "private, no-store, max-age=0" } });
    } },
  };
}

test("published Booster images keep durable public targets, private images require a valid relay", async t => {
  setup(t);
  const signed = [];
  const load = modules({
    ...publishedWidgetMedia("users/account/image/private.jpg"),
    "@/lib/safeStorageSignedUrl": {
      probeStorageObject: async (_bucket, path) => path.endsWith("gone.jpg") ? "missing" : "exists",
      createSafeStorageSignedUrl: async (...args) => { signed.push(args); return storage + "/fresh"; },
    },
  });
  const { GET } = load("app/embed/actus/media/route.ts");
  const { buildEmbedActusMediaUrl } = load("lib/embedActusMedia.ts");
  const request = path => GET(new Request(new URL(path, origin)));
  for (const path of ["account/root.png", "account/booster-prepublish/café image.jpg"]) {
    const result = await request(buildEmbedActusMediaUrl("booster", path));
    assert.equal(result.status, 302);
    assert.equal(result.headers.get("location"), storage + "/storage/v1/object/public/booster/" + path.split("/").map(encodeURIComponent).join("/"));
  }
  assert.equal((await request(buildEmbedActusMediaUrl("booster", "account/gone.jpg"))).status, 404);
  const privateLink = buildEmbedActusMediaUrl("inrcy-pro-media", "users/account/image/private.jpg");
  assert.equal((await request(privateLink.replace("account", "other"))).status, 400);
  assert.deepEqual(signed, []);
  const media = await request(privateLink);
  assert.equal(media.headers.has("location"), false);
  assert.equal(await media.text(), "media");
  assert.deepEqual(signed, [["inrcy-pro-media", "users/account/image/private.jpg", 3600]]);
});

function setup(t, item = article, layout = "list") {
  for (const [name, value] of Object.entries({
    INRCY_WIDGETS_SIGNING_SECRET: "test-widget-signing-only",
    NEXT_PUBLIC_SUPABASE_URL: storage,
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const html = render({ title: "News", articles: [item], layout, theme: "white", font: "site" });
  const script = html.match(/<script>([\s\S]*?)<\/script>/u)?.[1];
  const source = html.match(/<video [^>]*src="([^"]+)"/u)?.[1].replaceAll("&amp;", "&");
  assert.ok(script && source);
  const requests = [], classes = new Set();
  const noop = () => {};
  const video = Object.assign(new EventTarget(), {
    currentTime: 0, paused: true, ended: false, error: null, duration: 60,
    currentSrc: expired, getAttribute: name => name === "src" ? source : expired,
    closest: () => ({ classList: { add: name => classes.add(name) } }),
    play: async () => { video.paused = false; video.dispatchEvent(new Event("play")); },
  });
  let url = new URL(source, origin).href;
  Object.defineProperty(video, "src", {
    get: () => url, set: value => {
      requests.push(value);
      url = value;
      video.currentTime = 0;
      video.error = null;
      video.paused = true;
    },
  });
  const document = Object.assign(new EventTarget(), {
    images: [], hidden: false, getElementById: () => null,
    querySelectorAll: selector => selector === "video.mediaVideo" ? [video] : [],
  });
  const window = Object.assign(new EventTarget(), {
    navigator: { onLine: true },
    location: new URL(origin + "/embed/actus"), setTimeout: noop, clearTimeout: noop, setInterval: noop,
  });
  let now = 1;
  vm.runInNewContext(script, { URL, document, window, Date: { now: () => now }, setTimeout: noop }, { timeout: 1000 });
  return {
    html, source, video, requests, classes,
    navigator: window.navigator,
    buffer(...ranges) {
      video.buffered = { length: ranges.length, start: i => ranges[i][0], end: i => ranges[i][1] };
    },
    sleep(ms = 3_600_000) {
      document.hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
      now += ms;
      document.hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("pageshow"));
    },
    error(code) { video.error = { code }; video.dispatchEvent(new Event("error")); },
  };
}

test("a sleeping MP4 resumes once through the signed internal relay, preserving position and a new pause", async t => {
  const f = setup(t);
  assert.ok(!f.html.includes("token=expired"));
  await f.video.play();
  f.video.currentTime = 18.5;
  f.sleep(60_000);
  assert.equal(f.requests.length, 0);
  f.sleep();
  assert.deepEqual(f.requests, [origin + f.source + "&resume=1"]);
  assert.equal(f.video.paused, false);
  f.video.paused = true;
  f.video.dispatchEvent(new Event("pause"));
  f.video.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(f.video.currentTime, 18.5);
  assert.equal(f.video.paused, true);
  f.sleep();
  await f.video.play();
  f.error(2);
  assert.equal(f.requests.length, 1);
  assert.ok(f.classes.has("is-media-error"));
});

test("a buffered remainder survives wake and play without consuming the only retry for a later error", async t => {
  const f = setup(t);
  f.video.currentTime = 18.5;
  f.buffer([0, 60]);
  f.sleep();
  await f.video.play();
  f.buffer([0, 5], [12, 60]);
  f.sleep();
  assert.deepEqual(f.requests, []);
  assert.equal(f.video.currentTime, 18.5);
  assert.equal(f.video.paused, false);

  f.error(2);
  assert.deepEqual(f.requests, [origin + f.source + "&resume=1"]);
  f.video.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(f.video.currentTime, 18.5);
  assert.equal(f.video.paused, false);
  assert.equal(f.classes.has("is-media-error"), false);
  f.error(4);
  assert.equal(f.requests.length, 1);
  assert.ok(f.classes.has("is-media-error"));
});

test("a gap before the buffered tail permits renewal online but an offline wake preserves local playback", async t => {
  const f = setup(t);
  await f.video.play();
  f.video.currentTime = 10;
  f.buffer([0, 12], [30, 60]);
  f.navigator.onLine = false;
  f.sleep();
  assert.deepEqual(f.requests, []);
  assert.equal(f.video.currentTime, 10);
  assert.equal(f.video.paused, false);
  f.navigator.onLine = true;
  f.sleep();
  assert.deepEqual(f.requests, [origin + f.source + "&resume=1"]);
  f.video.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(f.video.currentTime, 10);
});

test("a paused private video waits for play and preserves the exact authorized path and signature", async t => {
  const f = setup(t, { video_path: "users/account/clip.mp4", media_metadata: { video: { bucket: "inrcy-pro-media" } } }, "grid");
  f.video.currentTime = 12;
  f.sleep();
  assert.deepEqual(f.requests, []);
  await f.video.play();
  assert.deepEqual(f.requests, [origin + f.source + "&resume=1"]);
  f.video.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(f.video.currentTime, 12);
  assert.equal(f.video.paused, false);

  const signed = [];
  const { GET } = modules({
    ...publishedWidgetMedia("users/account/clip.mp4"),
    "@/lib/safeStorageSignedUrl": { createSafeStorageSignedUrl: async (...args) => { signed.push(args); return storage + "/fresh"; } },
  })("app/embed/actus/media/route.ts");
  const url = new URL(f.requests[0]);
  const result = await GET(new Request(url));
  assert.equal(result.status, 200);
  assert.equal(await result.text(), "media");
  assert.equal(result.headers.has("location"), false);
  assert.match(result.headers.get("cache-control"), /no-store/);
  url.searchParams.set("path", "users/other/private.mp4");
  assert.equal((await GET(new Request(url))).status, 400);
  assert.deepEqual(signed, [["inrcy-pro-media", "users/account/clip.mp4", 3600]]);
});

test("an expired range request can recover lost time without autoplay or a second retry", t => {
  const f = setup(t, article, "compact");
  f.video.currentTime = 24;
  f.video.dispatchEvent(new Event("timeupdate"));
  f.sleep();
  f.video.currentTime = 0;
  f.error(4);
  assert.deepEqual(f.requests, [origin + f.source + "&resume=1"]);
  assert.equal(f.classes.has("is-media-error"), false);
  f.video.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(f.video.paused, true);
  assert.equal(f.video.currentTime, 24);
  f.error(2);
  assert.equal(f.requests.length, 1);
  assert.ok(f.classes.has("is-media-error"));
});

test("external, unsigned, recent, aborted and decoding failures keep the existing fallback", async t => {
  for (const [video_url, age, code] of [
    ["https://other.example.test/embed/actus/media?bucket=booster&path=test&token=x", 3_600_000, 2],
    ["/embed/actus/media?src=old", 3_600_000, 2],
    ["/embed/actus/media?bucket=booster&path=test&token=x&src=old", 3_600_000, 2],
    [expired, 60_000, 2], [expired, 3_600_000, 1], [expired, 3_600_000, 3],
  ]) {
    const f = setup(t, { video_url }, "carousel");
    f.sleep(age);
    f.error(code);
    assert.deepEqual(f.requests, []);
    assert.ok(f.classes.has("is-media-error"));
  }
});
