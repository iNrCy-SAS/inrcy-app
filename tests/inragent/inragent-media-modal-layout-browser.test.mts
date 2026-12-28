import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { chromium, type Page } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const source = ts.createSourceFile("AgentClient.tsx", read("app/dashboard/agent/AgentClient.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let modal = "", apply = "";
const bindings: string[] = [];
function visit(node: ts.Node) {
  if (ts.isJsxExpression(node) && node.getText(source).startsWith("{publishMediaPreviewOpen && isPublishView")) modal = node.getText(source);
  if (ts.isFunctionDeclaration(node) && node.name?.text === "applyCurrentPublishMediaEverywhere") apply = node.getText(source);
  if (ts.isVariableDeclaration(node) && ["publishMediaApplyDisabledReason", "visiblePublishMediaApplyFeedback"].includes(node.name.getText(source))) {
    bindings.push(`const ${node.getText(source)};`);
  }
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(modal && apply && bindings.length === 2, "use the complete media dialog and its actual apply handler");

// Keep the global tool viewport rules (including the bottom navigation on phones).
const css = readFileSync(require.resolve("tailwindcss/preflight.css"), "utf8")
  + read("app/globals.css").replace(/^@import[^;]*;/gm, "")
  + read("app/dashboard/agent/agent.module.css").replace(/:global\(([^)]+)\)/g, "$1");
const portrait = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000">
  <defs>
    <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#8597d3"/><stop offset=".55" stop-color="#ffac94"/><stop offset="1" stop-color="#ffe3a2"/></linearGradient>
    <linearGradient id="lake" x2="0" y2="1"><stop stop-color="#8ec6c6"/><stop offset="1" stop-color="#17678a"/></linearGradient>
    <path id="pine" d="M-5 0v-60l-43 4 25-42-16 5 27-51-13 6 25-72 26 72-15-6 28 51-16-5 25 42-43-4V0Z"/>
  </defs>
  <rect width="800" height="570" fill="url(#sky)"/>
  <circle cx="506" cy="370" r="118" fill="#ffefb0"/>
  <path fill="#b0758f" d="M0 315 112 379 284 225 498 475 620 417 800 254V600H0Z"/>
  <path fill="#fff0ce" d="M169 328 284 225 377 334 308 291 317 323 264 274 239 308 230 292Z"/>
  <path fill="#65558a" d="m0 307 163 99 97-20 174 124 117-43 76-5 173-108v250H0Z"/>
  <path fill="#26446a" d="m0 410 219 80 114 28 123 26 117-15 132-90 95-32v209H0Z"/>
  <path fill="url(#lake)" d="M0 554H800V1000H0Z"/>
  <path stroke="#ffdfaa" stroke-linecap="round" stroke-width="7" d="M399 566h164m-124 16h83m-63 25h140m-120 26h49m-109 30h68m-20 33h78m-96 35h47m56 44h36"/>
  <path fill="#163a54" d="m0 548 82 24 98 18 115 24L0 645Z"/>
  <g id="boat"><path fill="#ffefcf" d="m343 728 46-114v114zm55-85 30 85h-30z"/><path fill="#963e49" d="M335 734h100l-20 14h-69z"/></g>
  <path fill="#0c2e45" d="m0 715 125 82 149 29 111 78 171-66 244-139v301H0Z"/>
  <g fill="#0c2e45"><use href="#pine" transform="translate(40 800) scale(2.4)"/><use href="#pine" transform="translate(135 818) scale(1.3)"/><use href="#pine" x="226" y="861"/><use href="#pine" transform="translate(747 775) scale(1.9)"/><use href="#pine" x="643" y="823"/></g>
</svg>`;
const scene = (svg: string) => "data:image/svg+xml," + encodeURIComponent(svg);
const photo = scene(portrait);
const landscape = scene(portrait.replace('width="800" height="1000" viewBox="0 0 800 1000"',
  'width="1280" height="720" viewBox="0 200 800 450"').replace('id="boat"', 'transform="translate(144 190) scale(.6)"'));

// Generate a local 9:16 clip so native playback and controls use a real decoded stream.
async function localClip(page: Page) {
  return page.evaluate(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 360; canvas.height = 640;
    const context = canvas.getContext("2d")!;
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8", videoBitsPerSecond: 2_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    const done = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      recorder.onerror = () => reject(new Error("Cannot encode fixture clip"));
    });
    recorder.start();
    for (let frame = 0; frame < 22; frame++) {
      context.drawImage(image, 120 + frame * 3, 0, 562.5, 1000, 0, 0, 360, 640);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    recorder.stop();
    const clip = await done;
    stream.getTracks().forEach(track => track.stop());
    const reader = new FileReader();
    return new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(clip);
    });
  }, photo);
}
const packageSource = (name: string, file: string) => readFileSync(path.join(path.dirname(require.resolve(`${name}/package.json`)), "cjs", file), "utf8");
const packages = {
  react: packageSource("react", "react.production.js"), "react/jsx-runtime": packageSource("react", "react-jsx-runtime.production.js"),
  "react-dom": packageSource("react-dom", "react-dom.production.js"), "react-dom/client": packageSource("react-dom", "react-dom-client.production.js"),
  scheduler: packageSource("scheduler", "scheduler.production.js"),
  MediaLibraryVideo: ts.transpileModule(read("app/dashboard/mediatheque/MediaLibraryVideo.tsx"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText,
};
const fixture = ts.transpileModule(`
const React = require("react"), styles = new Proxy({}, {get: (_, key) => String(key)});
const MediaLibraryVideo = require("MediaLibraryVideo").default;
const translate = messages => (key, values = {}) => (messages[key] || key).replace(/\\{(\\w+)\\}/g, (_, name) => values[name]);
const i18nT = translate(${read("messages/fr-FR/agent.json")}), mediaT = translate(${read("messages/fr-FR/media.json")});
const locale = "fr-FR", runtimeT = i18nT, activePreviewChannel = "siteWeb", activePreviewChannelLabel = "Site Web";
const preparedChannels = ["siteWeb", "instagram", "facebook", "linkedin", "youtube"];
const apiChannelToUi = {site_web:"siteWeb", youtube_shorts:"youtube"};
const agentChannelLabel = key => ({siteWeb:"Site Web", instagram:"Instagram", facebook:"Facebook", linkedin:"LinkedIn", youtube:"YouTube"})[key];
const activeAccountId = "account", selectedPreparedAction = {id:"publication"}, isPublishView = true;
const canEditSelectedPublication = true, scheduledEditSession = null, manualPlanningOnly = false, mediaRecovery = null;
const isMobileHeader = matchMedia("(max-width: 768px)").matches, channelRequiresVideo = () => false;
const publishMediaAdaptationPreview = {userEditable:true}, publishHasUsableMedia = true, publishRegeneration = null;
const canGeneratePublishMedia = true, activeThreadsGhost = false, publishMediaGenerationLabel = i18nT("regenerate_media");
const video = window.example === "video", openPublishMediaRetouchPreview = () => {};
const publishMediaRetouchLabel = video ? mediaT("ai_generator_studio_tab_retouch") : i18nT("adapt_image"), publishMediaRetouchIcon = video ? "🎞️" : "🪄";
const publishImageMaxCount = 5, publishImageLimitReached = false, publishMediaLibraryPickerOpen = false;
const AGENT_VIDEO_OPTIMIZER_ACCEPT = "video/*", AGENT_MEDIA_MAX_IMAGE_BYTES = 50000000, AGENT_MEDIA_MAX_VIDEO_BYTES = 75000000;
const INR_MEDIA_IMAGE_FORMATS_LABEL = "JPEG, PNG, WebP", INR_MEDIA_VIDEO_FORMATS_LABEL = "MP4";
const INR_MEDIA_IMAGE_MAX_MB_LABEL = "50 Mo", INR_MEDIA_VIDEO_SOURCE_MAX_MB_LABEL = "75 Mo";
const AgentMediaImage = ({src, alt}) => <img src={src} alt={alt}/>, MediaLibraryPickerModal = () => null;
const LocalMediaUploadChoice = ({triggerIcon, triggerLabel, disabled}) => <button type="button" disabled={disabled}>{triggerIcon}{triggerLabel}</button>;
const NavigationChevronIcon = ({direction}) => <svg viewBox="0 0 24 24" aria-hidden><path d={direction === "left" ? "m14.5 5-7 7 7 7" : "m9.5 5 7 7-7 7"}/></svg>;
const setNotice = () => {}, removePublishMedia = () => {}, getLocalizedErrorMessage = e => e.message;
window.copyCalls = []; window.removeAllCalls = 0;
const savePublishMediaPatch = async (record, mutation, options) => {
  window.copyCalls.push({id:record.id, mutation, ...options});
  return {appliedChannels:["instagram","facebook","linkedin"], unchangedChannels:["site_web"], skippedChannels:[{channel:"youtube_shorts",code:"video_required"}]};
};
function Fixture() {
  const [publishMediaPreviewOpen,setPublishMediaPreviewOpen] = React.useState(true);
  const [publishMediaUploadState,setPublishMediaUploadState] = React.useState("idle");
  const [publishMediaApplyFeedback,setPublishMediaApplyFeedback] = React.useState(null);
  const count = window.example === "gallery" ? 2 : 1, publishImageCount = video ? 0 : count;
  const publishMediaRemovalScope = "account/publication/siteWeb";
  const [activeIndex,setPublishMediaActiveIndex] = React.useState(count - 1);
  const publishMediaApplyScope = publishMediaRemovalScope + "/" + activeIndex;
  const items = Array.from({length:count}, (_, index) => ({record:{id:(video ? "video-" : "image-") + (index + 1), url:window.mediaUrl}}));
  const currentPublishMediaRecord = items[activeIndex].record;
  const publishMediaPreview = {kind:video ? "video" : "image", url:currentPublishMediaRecord.url, name:"reflets-du-soir-lac-d-annecy." + (video ? "webm" : "webp"), items, activeIndex, count, statusTone:"ready", statusLabel:"Prêt"};
  const removePublishMediaEverywhere = async () => {
    window.removeAllCalls++;
    setPublishMediaUploadState("saving");
    await new Promise(resolve => { window.finishRemoval = resolve; });
    setPublishMediaUploadState("idle");
  };
  ${bindings.join("\n")}
  ${apply}
  return <main className="agentPage agentWorkspace" data-agent-workspace="publications">${modal}</main>;
}
require("react-dom/client").createRoot(document.getElementById("root")).render(<Fixture/>);
`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;

async function capture(page: Page, state: string) {
  const { width, height } = page.viewportSize()!;
  const output = process.env.INRCY_TEST_ARTIFACT_DIR;
  if (output) {
    mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, `media-modal-${width}x${height}-${state}.png`) });
  }
  const metrics = await page.getByRole("dialog").evaluate(dialog => {
    const image = dialog.querySelector<HTMLImageElement | HTMLVideoElement>(".publishMediaVisual img, .publishMediaVisual video")!;
    const frame = image.parentElement!.getBoundingClientRect(), rect = image.getBoundingClientRect();
    const regions = [document.documentElement, document.body, dialog.parentElement!, dialog,
      ...dialog.querySelectorAll(".publishMediaWorkspace,.publishMediaPreviewColumn,.publishMediaVisual,.publishMediaControls,.publishMediaImageActions,.publishMediaSourcePanel,.modalActions,.publishMediaFeedbackSlot,.publishMediaApplyFeedback")];
    return {
      aspect: image instanceof HTMLVideoElement ? image.videoWidth / image.videoHeight : image.naturalWidth / image.naturalHeight,
      fit: getComputedStyle(image).objectFit,
      contained: rect.height > 100 && rect.width > 100 && rect.top >= frame.top - 1 && rect.left >= frame.left - 1
        && rect.bottom <= frame.bottom + 1 && rect.right <= frame.right + 1,
      overflow: regions.map(node => ({ region: node.className || node.tagName,
        x: node.scrollWidth - node.clientWidth, y: node.scrollHeight - node.clientHeight }))
        .filter(({ x, y }) => x > 1 || (innerWidth > 1100 && y > 1)),
    };
  });
  assert.equal(metrics.aspect, state === "landscape" ? 16 / 9 : state === "video" ? 9 / 16 : 4 / 5);
  assert.equal(metrics.fit, "contain");
  assert.ok(metrics.contained, `${state} fits the preview without cropping`);
  return metrics.overflow.map(item => ({ width, state, ...item }));
}

type FixtureWindow = Window & { copyCalls: unknown[]; removeAllCalls: number; finishRemoval: () => void };
test("the full iNrAgent media dialog fits desktop before and after a partial success and keeps actions reachable on mobile", async () => {
  const browser = await chromium.launch();
  try {
    const errors: string[] = [], overflows = [];
    const encoder = await browser.newPage();
    const videoUrl = await localClip(encoder);
    await encoder.close();
    for (const viewport of [{ width: 1707, height: 900 }, { width: 1440, height: 800 }, { width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, hasTouch: viewport.width === 390 });
      page.setDefaultTimeout(5000);
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", route => { errors.push(route.request().url()); return route.abort(); });
      const privateVideo = "/api/media-library/items/09d5eae9-afbd-44bb-b37a-1e92f1a32310/content?token=test-token";
      const playbackRequests: string[] = [];
      if (viewport.width === 390) {
        await page.route("https://fixture.invalid/", route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
        await page.goto("https://fixture.invalid/");
        await page.route("https://fixture.invalid/api/media-library/items/**", route => {
          const url = new URL(route.request().url());
          playbackRequests.push(url.pathname + url.search);
          if (!url.searchParams.has("playbackRetry")) return route.fulfill({ status: 400, contentType: "application/json", body: '{"error":"InvalidJWT"}' });
          return route.fulfill({ contentType: "video/webm", body: Buffer.from(videoUrl.split(",")[1], "base64") });
        });
      }
      for (const example of ["gallery", "landscape", "video", "single"]) {
        await page.setContent('<!doctype html><html lang="fr"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div></body></html>');
        await page.addStyleTag({ content: css });
        const url = example === "video" ? (viewport.width === 390 ? privateVideo : videoUrl) : example === "landscape" ? landscape : photo;
        await page.addScriptTag({ content: `(() => {
          const packages=${JSON.stringify(packages)}, loaded={};
          function require(name) {
            if (loaded[name]) return loaded[name].exports;
            const record = loaded[name] = {exports:{}};
            new Function("require","module","exports",packages[name])(require,record,record.exports);
            return record.exports;
          }
          window.example = ${JSON.stringify(example)};
          window.mediaUrl = ${JSON.stringify(url)};
          new Function("require","exports",${JSON.stringify(fixture)})(require,{});
        })();` });
        if (example === "video") {
          const video = page.locator(".publishMediaVisual video[controls]");
          if (viewport.width === 390) {
            await page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= HTMLMediaElement.HAVE_METADATA);
            assert.deepEqual(playbackRequests, [privateVideo, privateVideo + "&playbackRetry=1"]);
            assert.equal(await video.evaluate((element: HTMLVideoElement) => element.paused), true);
          }
          await video.evaluate((element: HTMLVideoElement) => element.play());
          await page.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 0.4);
          await video.evaluate((element: HTMLVideoElement) => element.pause());
          await video.hover({ position: { x: 20, y: 20 } });
          overflows.push(...await capture(page, example));
        } else {
          await page.locator(".publishMediaVisual img").evaluate((image: HTMLImageElement) => image.decode());
          overflows.push(...await capture(page, example));
        }
        const removeAll = page.getByRole("button", { name: "Supprimer partout", exact: true });
        assert.equal(await removeAll.getAttribute("data-testid"), "agent-media-remove-all");
        assert.equal(await removeAll.isEnabled(), true);
        if (example === "gallery") {
          const before = await removeAll.boundingBox();
          await page.getByRole("button", { name: "Remplacer l’image n° 2 sur les canaux", exact: true }).click();
          const result = page.getByRole("status");
          await result.waitFor();
          assert.equal(await result.getAttribute("data-tone"), "success");
          const text = await result.innerText();
          assert.match(text, /Instagram.*Facebook.*LinkedIn/);
          assert.match(text, /YouTube.*vidéo obligatoire/);
          assert.deepEqual(await removeAll.boundingBox(), before, "the feedback must not shift the actions");
          assert.deepEqual(await page.evaluate(() => (window as unknown as FixtureWindow).copyCalls),
            [{id:"image-2", mutation:"replace", applyToAllChannels:true, mediaIndex:1}]);
          if (viewport.width === 390) await result.scrollIntoViewIfNeeded();
          overflows.push(...await capture(page, "success"));
        } else if (example === "single") {
          const formats = page.getByText("Formats et limites", { exact: true });
          await formats.click();
          assert.match(await page.locator("details[open] small").innerText(), /JPEG.*MP4[\s\S]*300 Mo[\s\S]*50 Mo[\s\S]*75 Mo/);
          await formats.click();
          if (viewport.width === 390) await removeAll.tap();
          else await removeAll.click();
          assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).removeAllCalls), 1);
          assert.equal(await removeAll.isDisabled(), true);
          await page.evaluate(() => (window as unknown as FixtureWindow).finishRemoval());
        }
      }
      await page.close();
    }
    assert.deepEqual(errors, [], "the fixture stays offline and has no browser errors");
    assert.deepEqual(overflows, [], "the modal, preview, controls and feedback must fit without desktop scroll or horizontal clipping");
  } finally { await browser.close(); }
});
