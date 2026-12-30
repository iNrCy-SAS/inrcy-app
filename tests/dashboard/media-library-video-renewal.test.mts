import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

type VideoTarget = { error?: { code: number }; currentTime: number; paused?: boolean; ended?: boolean; seeking?: boolean; readyState?: number; duration?: number; play?: () => Promise<void> };
type VideoEventHandler = (event: { currentTarget: VideoTarget }) => void;
type Element = { type: string | ((props: Record<string, unknown>) => Element); props: Record<string, unknown> & { src: string; onPlay: VideoEventHandler; onPause: VideoEventHandler; onError: VideoEventHandler; onStalled: VideoEventHandler; onLoadedMetadata: VideoEventHandler }; key?: string | number };
const original = "/api/media-library/items/09d5eae9-afbd-44bb-b37a-1e92f1a32310/content?token=test-token";
const draft = "/api/media-generation/drafts/09d5eae9-afbd-44bb-b37a-1e92f1a32310/content";
function harness(initialSource = original, controls = true) {
  let slots: unknown[] = [], cursor = 0, previousKey: string | number | undefined;
  const react = {
    createElement(type: Element["type"], props: Record<string, unknown>) { const { key, ...rest } = props; return { type, props: rest, key }; },
    useState(initial: unknown) { const i = cursor++, mountedSlots = slots; if (!(i in mountedSlots)) mountedSlots[i] = initial; return [mountedSlots[i], (value: unknown) => { mountedSlots[i] = value; }]; },
    useRef(initial: unknown) { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
  };
  const javascript = ts.transpileModule(readFileSync(new URL("../../app/dashboard/mediatheque/MediaLibraryVideo.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const loaded = { exports: {} as { default: (props: Record<string, unknown>) => Element } };
  const jsx = (type: Element["type"], props: Record<string, unknown>, key?: string | number) => ({ type, props, key });
  new Function("module", "exports", "require", "window", "HTMLMediaElement", javascript)(loaded, loaded.exports, (name: string) => {
    if (name === "react") return react;
    if (name === "react/jsx-runtime") return { jsx };
    throw new Error(`Unexpected video dependency: ${name}`);
  }, { location: { origin: "https://app.inrcy.com" } }, { HAVE_METADATA: 1, HAVE_FUTURE_DATA: 3 });
  return { render(src = initialSource) {
    const wrapper = loaded.exports.default({ src, controls, playsInline: true, unavailableLabel: "Aperçu indisponible" });
    if (wrapper.key !== previousKey) { slots = []; previousKey = wrapper.key; }
    cursor = 0;
    return (wrapper.type as (props: Record<string, unknown>) => Element)(wrapper.props);
  } };
}

test("an expired redirect renews the authenticated source once and resumes position and play intent", async () => {
  const h = harness();
  const first = h.render();
  assert.equal(first.type, "video"); assert.equal(first.props.src, original);
  const failedVideo = { error: { code: 2 }, currentTime: 91, paused: false, ended: false };
  first.props.onPlay({ currentTarget: failedVideo });
  first.props.onError({ currentTarget: failedVideo });
  first.props.onError({ currentTarget: failedVideo });
  const renewed = h.render();
  assert.equal(renewed.type, "video"); assert.equal(renewed.key, 1);
  assert.equal(renewed.props.src, original + "&playbackRetry=1");
  assert.equal(renewed.props.controls, true); assert.equal(renewed.props.playsInline, true);
  let plays = 0;
  const restored = { currentTime: 0, duration: 180, play: async () => { plays++; } };
  renewed.props.onLoadedMetadata({ currentTarget: restored });
  await Promise.resolve();
  assert.equal(restored.currentTime, 91); assert.equal(plays, 1);
  renewed.props.onError({ currentTarget: failedVideo });
  const unavailable = h.render();
  assert.equal(unavailable.type, "span"); assert.equal(unavailable.props.role, "status");
  assert.equal(unavailable.props.children, "Aperçu indisponible");
});

test("a paused video stays paused and changing the source resets the bounded renewal", () => {
  const h = harness(); const first = h.render();
  first.props.onError({ currentTarget: { error: { code: 4 }, currentTime: 20, paused: true, ended: false } });
  const renewed = h.render(); let plays = 0;
  const video = { currentTime: 0, duration: 90, play: async () => { plays++; } };
  renewed.props.onLoadedMetadata({ currentTarget: video });
  assert.equal(video.currentTime, 20); assert.equal(plays, 0);
  const other = h.render(original.replace("09d5eae9", "19d5eae9"));
  assert.equal(other.key, 0); assert.doesNotMatch(other.props.src, /playbackRetry/);
});

test("foreign, direct, export and already refreshed URLs never retry, nor do decode failures or aborts", () => {
  for (const [src, code] of [
    ["https://foreign.example/expired.mp4", 2], ["https://foreign.example" + original, 4],
    ["https://name:password@app.inrcy.com" + original, 2],
    ["blob:https://app.inrcy.com/video", 2], ["/storage/v1/object/sign/inrcy-pro-media/video.mp4?token=test", 4],
    [original.split("?")[0], 4], [draft.replace("09d5eae9", "invalid"), 4],
    [original + "&download=1", 2], [draft + "?download=1", 2],
    [original + "&playbackRetry=1", 4], [draft + "?previewRetry=1", 4],
    [original, 1], [original, 3],
  ] as const) {
    const h = harness(src); h.render().props.onError({ currentTarget: { error: { code }, currentTime: 0, paused: true, ended: false } });
    assert.equal(h.render().type, "span");
  }
});

test("Studio retries its own draft once, clamps the playhead and accepts a browser refusal to resume", async () => {
  const h = harness("https://app.inrcy.com" + draft + "?view=large#t=1");
  const first = h.render();
  first.props.onPlay({ currentTarget: { currentTime: 10, paused: false } });
  first.props.onError({ currentTarget: { error: { code: 2 }, currentTime: 10, paused: true } });
  const renewed = h.render();
  assert.equal(renewed.props.src, draft + "?view=large&previewRetry=1#t=1");
  let plays = 0;
  const restored = { currentTime: 0, duration: 9, play: async () => { plays++; throw new Error("NotAllowedError"); } };
  renewed.props.onLoadedMetadata({ currentTarget: restored });
  await Promise.resolve();
  assert.equal(plays, 1);
  assert.equal(restored.currentTime, 9);
  assert.equal(h.render().props.src, renewed.props.src);
  renewed.props.onError({ currentTarget: { error: { code: 4 }, currentTime: 9, paused: true } });
  assert.equal(h.render().type, "span");
});

test("a picker thumbnail can refresh its metadata but never starts playing", () => {
  const h = harness(original, false);
  h.render().props.onError({ currentTarget: { error: { code: 4 }, currentTime: 0, paused: true } });
  const renewed = h.render();
  assert.equal(renewed.props.src, original + "&playbackRetry=1");
  assert.equal(renewed.props.controls, false);
  let plays = 0;
  renewed.props.onLoadedMetadata({ currentTarget: { currentTime: 0, play: async () => { plays++; } } });
  assert.equal(plays, 0);
});

test("play after a long pause renews unbuffered private media only, respecting each redirect lifetime", t => {
  let now = 10_000;
  t.mock.method(Date, "now", () => now);
  for (const [src, delay, bufferedEnd, controls, shouldRenew] of [
    [original, 119_000, 10, true, false],
    [original, 121_000, 10, true, true],
    [original, 121_000, 60, true, false],
    [original, 121_000, 10, false, false],
    [draft, 121_000, 10, true, false],
    [draft, 601_000, 10, true, true],
    [original + "&download=1", 601_000, 10, true, false],
    ["https://external.invalid/test.mp4", 601_000, 10, true, false],
  ] as const) {
    const h = harness(src, controls);
    const video = { currentTime: 9, paused: false, duration: 60, buffered: { length: 1, start: () => 0, end: () => bufferedEnd } };
    const first = h.render();
    first.props.onLoadedMetadata({ currentTarget: video });
    now += delay;
    first.props.onPlay({ currentTarget: video });
    const next = h.render();
    assert.equal(next.props.src !== src, shouldRenew);
    if (shouldRenew) {
      const restored = { ...video, currentTime: 0, play: async () => {} };
      next.props.onLoadedMetadata({ currentTarget: restored });
      assert.equal(restored.currentTime, 9);
      now += delay;
      next.props.onPlay({ currentTarget: restored });
      assert.equal(h.render().props.src, next.props.src);
    }
  }
});

test("a stalled paused seek renews the stable source once without restarting playback", () => {
  const h = harness(), first = h.render();
  first.props.onPlay({ currentTarget: { currentTime: 18, paused: false } });
  const stalled = { currentTime: 40, paused: true, seeking: true, readyState: 1 };
  first.props.onStalled({ currentTarget: stalled });
  first.props.onStalled({ currentTarget: stalled });
  first.props.onError({ currentTarget: stalled });

  const renewed = h.render();
  assert.equal(renewed.props.src, original + "&playbackRetry=1");
  let plays = 0;
  const restored = { currentTime: 0, duration: 50, play: async () => { plays++; } };
  renewed.props.onLoadedMetadata({ currentTarget: restored });
  assert.equal(plays, 0);
  assert.equal(restored.currentTime, 40);
  renewed.props.onStalled({ currentTarget: stalled });
  assert.equal(h.render().props.src, renewed.props.src);
});

test("a stall during playback resumes only while the user has not paused", async () => {
  for (const pauseAfterRetry of [false, true]) {
    const h = harness(), first = h.render();
    first.props.onStalled({ currentTarget: { currentTime: 8, paused: false, readyState: 2 } });
    const renewed = h.render();
    assert.equal(renewed.props.src, original + "&playbackRetry=1");
    let plays = 0;
    const restored = { currentTime: 0, duration: 20, play: async () => { plays++; } };
    first.props.onPause({ currentTarget: restored }); // Old element leaving must not cancel the new playback.
    if (pauseAfterRetry) renewed.props.onPause({ currentTarget: restored });
    renewed.props.onLoadedMetadata({ currentTarget: restored });
    await Promise.resolve();
    assert.equal(restored.currentTime, 8);
    assert.equal(plays, pauseAfterRetry ? 0 : 1);
  }
});

test("passive, initial and foreign stalls do not reload a video", () => {
  const stalledSeek = { currentTime: 15, paused: true, seeking: true, readyState: 1 };
  for (const [src, controls, currentTarget] of [
    [original, false, stalledSeek],
    [original, true, { ...stalledSeek, seeking: false }],
    [original, true, { ...stalledSeek, readyState: 3 }],
    [original, true, { ...stalledSeek, readyState: 0 }],
    [original, true, { ...stalledSeek, error: { code: 3 } }],
    [original, true, { ...stalledSeek, error: { code: 1 } }],
    [original, true, { currentTime: 0, paused: false, readyState: 1 }],
    ["https://foreign.example/expired.mp4", true, stalledSeek],
  ] as const) {
    const h = harness(src, controls);
    h.render().props.onStalled({ currentTarget });
    assert.equal(h.render().props.src, src);
  }
});

test("stale events from the retried video cannot alter the next source", () => {
  const h = harness(), first = h.render();
  first.props.onStalled({ currentTarget: { currentTime: 8, paused: false, readyState: 1 } });
  const renewed = h.render();
  const nextSrc = original.replace("09d5eae9", "19d5eae9");
  h.render(nextSrc);
  renewed.props.onError({ currentTarget: { currentTime: 8, paused: false, error: { code: 2 } } });
  assert.equal(h.render(nextSrc).props.src, nextSrc);
});
