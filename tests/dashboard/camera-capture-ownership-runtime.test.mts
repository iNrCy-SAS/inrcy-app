import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { chromium, type Page } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const packageSource = (name: string, file: string) => readFileSync(join(dirname(require.resolve(`${name}/package.json`)), "cjs", file), "utf8");
const subject = ts.transpileModule(readFileSync(new URL("../../app/dashboard/_components/InrcyCameraCaptureModal.tsx", import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;

async function setup(page: Page, mode: "photo" | "video") {
  const sources = { react: packageSource("react", "react.development.js"), "react/jsx-runtime": packageSource("react", "react-jsx-runtime.development.js"),
    "react-dom": packageSource("react-dom", "react-dom.development.js"), "react-dom/client": packageSource("react-dom", "react-dom-client.development.js"),
    scheduler: packageSource("scheduler", "scheduler.development.js"), subject };
  await page.route("**/*", route => route.abort());
  await page.setContent('<!doctype html><html><head><style>:root{--inrcy-safe-area-top:0px;--inrcy-safe-area-right:0px;--inrcy-safe-area-bottom:0px;--inrcy-safe-area-left:0px}*{box-sizing:border-box}body{margin:0}</style></head><body><div id="root"></div></body></html>');
  await page.addScriptTag({ content: `
    const sources=${JSON.stringify(sources)},cache={},process={env:{NODE_ENV:'development'}};
    function require(name){
      if(name==='next-intl')return{useTranslations:()=>key=>key};
      if(name==='@/lib/mediaRules')return{INR_MEDIA_VIDEO_SOURCE_MAX_BYTES:10000000};
      if(cache[name])return cache[name].exports;
      if(!sources[name])throw Error('Unexpected import '+name);
      const module=cache[name]={exports:{}};new Function('require','module','exports','process',sources[name])(require,module,module.exports,process);return module.exports;
    }
    window.pending=[];window.streams={};window.recorders=[];window.photos=[];window.captures=[];window.closes=0;
    window.makeStream=id=>{const makeTrack=()=>({readyState:'live',stops:0,stop(){this.stops++;this.readyState='ended'},getCapabilities:()=>({}),applyConstraints:async()=>{}});
      const video=makeTrack(),audio=makeTrack();return window.streams[id]={id,getVideoTracks:()=>[video],getAudioTracks:()=>[audio],getTracks:()=>[video,audio]};};
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:()=>new Promise((resolve,reject)=>window.pending.push({resolve,reject})),enumerateDevices:async()=>[{kind:'videoinput'}]}});
    Object.defineProperty(HTMLMediaElement.prototype,'srcObject',{configurable:true,writable:true,value:null});HTMLMediaElement.prototype.play=()=>Promise.resolve();HTMLMediaElement.prototype.pause=()=>{};
    HTMLCanvasElement.prototype.getContext=()=>({save(){},restore(){},translate(){},scale(){},drawImage(){}});
    HTMLCanvasElement.prototype.toBlob=function(callback){window.photos.push(callback)};
    window.MediaRecorder=class{static isTypeSupported(){return true}constructor(stream,options){this.stream=stream;this.mimeType=options?.mimeType||'video/webm';this.state='inactive';this.stops=0;window.recorders.push(this)}start(){this.state='recording'}stop(){this.state='inactive';this.stops++}};
    window.resolveCamera=(index,id)=>window.pending[index].resolve(window.makeStream(id));
    window.flush=()=>new Promise(resolve=>setTimeout(resolve,0));
    const React=require('react'),Subject=require('subject').default,root=require('react-dom/client').createRoot(document.getElementById('root'));
    window.unmount=()=>root.unmount();
    window.config={open:false,initialMode:${JSON.stringify(mode)},onClose:()=>{window.closes++;window.configure({open:false})},onCapture:file=>{window.captures.push({name:file.name,size:file.size,type:file.type});return window.capturePending}};
    window.configure=patch=>{window.config={...window.config,...patch};root.render(React.createElement(Subject,window.config))};window.configure({open:true});
  ` });
  page.setDefaultTimeout(3_000);
  await page.waitForFunction("window.pending.length === 1");
}
async function resolveCamera(page: Page, index: number, name: string) {
  await page.evaluate(`window.resolveCamera(${index},${JSON.stringify(name)});window.flush()`);
  await page.waitForFunction(name => (document.querySelector("video") as HTMLVideoElement & { srcObject: { id?: string } } | null)?.srcObject?.id === name, name);
}
async function reopen(page: Page, pendingCount: number) {
  await page.evaluate("window.configure({open:false})");
  await page.waitForFunction("document.documentElement.dataset.inrcyCameraCaptureActive === 'false'");
  await page.evaluate("window.configure({open:true})");
  await page.waitForFunction(count => (window as unknown as { pending: unknown[] }).pending.length === count, pendingCount);
}

test("closing or unmounting a pending camera request releases its late stream without reviving capture", async () => {
  const browser = await chromium.launch({ headless: true });
  try { for (const unmount of [false, true]) {
    const page = await browser.newPage(); await setup(page, "video");
    await page.evaluate(unmount ? "window.unmount()" : "window.configure({open:false})");
    await page.waitForFunction("document.documentElement.dataset.inrcyCameraCaptureActive === 'false'");
    await page.evaluate("window.resolveCamera(0,'late');window.flush()");
    assert.deepEqual(await page.evaluate("window.streams.late.getTracks().map(t=>t.stops)"), [1, 1]);
    assert.equal(await page.locator("video").count(), 0); assert.deepEqual(await page.evaluate("window.captures"), []); await page.close();
  } } finally { await browser.close(); }
});

test("a closed camera request cannot retry permissions or replace a reopened session", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(); await setup(page, "video"); await reopen(page, 2);
    await resolveCamera(page, 1, "current");
    await page.evaluate("window.resolveCamera(0,'late');window.flush()");
    assert.equal(await page.locator("video").evaluate(video => (video as HTMLVideoElement & { srcObject: { id: string } }).srcObject.id), "current");
    assert.deepEqual(await page.evaluate("window.streams.late.getTracks().map(t=>t.stops)"), [1, 1]);
    assert.deepEqual(await page.evaluate("window.streams.current.getTracks().map(t=>t.stops)"), [0, 0]);
    await page.close();
    const rejected = await browser.newPage(); await setup(rejected, "video");
    await rejected.evaluate("window.configure({open:false})");
    await rejected.waitForFunction("document.documentElement.dataset.inrcyCameraCaptureActive === 'false'");
    await rejected.evaluate("window.pending[0].reject(Error('permission denied'));window.flush()");
    assert.equal(await rejected.evaluate("window.pending.length"), 1, "A cancelled opening never starts another permission request.");
    await rejected.close();
  } finally { await browser.close(); }
});

test("a late photo blob cannot insert a file or close a reopened camera", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(); await setup(page, "photo"); await resolveCamera(page, 0, "first");
    await page.getByRole("button", { name: "capture_take_photo", exact: true }).click();
    await page.waitForFunction("window.photos.length === 1");
    await page.getByRole("button", { name: "fermer_la_camera_fd5ac40e", exact: true }).click();
    await page.waitForFunction("document.documentElement.dataset.inrcyCameraCaptureActive === 'false'");
    await page.evaluate("window.configure({open:true})"); await page.waitForFunction("window.pending.length === 2"); await resolveCamera(page, 1, "current");
    await page.evaluate("window.photos[0](new Blob(['photo'],{type:'image/jpeg'}));window.flush()");
    assert.deepEqual(await page.evaluate("window.captures"), []); assert.equal(await page.evaluate("window.closes"), 1);
    assert.equal(await page.locator("video").evaluate(video => (video as HTMLVideoElement & { srcObject: { id: string } }).srcObject.id), "current");
  } finally { await browser.close(); }
});

test("old recorder events cannot alter a new recording and its Stop button remains usable", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(); await setup(page, "video"); await resolveCamera(page, 0, "first");
    await page.getByRole("button", { name: "capture_record_video", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "capture_stop_video", exact: true }).isEnabled(), true);
    await page.getByRole("button", { name: "fermer_la_camera_fd5ac40e", exact: true }).click();
    await page.waitForFunction("document.documentElement.dataset.inrcyCameraCaptureActive === 'false'");
    await page.evaluate("window.configure({open:true})"); await page.waitForFunction("window.pending.length === 2"); await resolveCamera(page, 1, "current");
    await page.getByRole("button", { name: "capture_record_video", exact: true }).click();
    await page.evaluate("window.recorders[1].ondataavailable({data:new Blob(['current'])});window.recorders[0].ondataavailable({data:new Blob(['old'])});window.recorders[0].onerror();window.recorders[0].onstop();window.flush()");
    assert.deepEqual(await page.evaluate("window.captures"), []); assert.equal(await page.evaluate("window.closes"), 1);
    assert.equal(await page.getByRole("button", { name: "capture_stop_video", exact: true }).isEnabled(), true);
    await page.getByRole("button", { name: "capture_stop_video", exact: true }).click();
    await page.evaluate("window.recorders[1].onstop();window.flush()");
    await page.waitForFunction("window.captures.length === 1");
    assert.equal(await page.evaluate("window.captures[0].size"), 7); assert.equal(await page.evaluate("window.closes"), 2);
  } finally { await browser.close(); }
});

test("Stop releases the microphone before recorder flush and slow saving cannot close the next camera session", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(); await setup(page, "video"); await resolveCamera(page, 0, "first");
    await page.evaluate("void(window.capturePending=new Promise(resolve=>window.finishCapture=resolve))");
    await page.getByRole("button", { name: "capture_record_video", exact: true }).click();
    await page.evaluate("window.recorders[0].ondataavailable({data:new Blob(['video'])})");
    await page.getByRole("button", { name: "capture_stop_video", exact: true }).click();
    assert.deepEqual(await page.evaluate("window.streams.first.getTracks().map(t=>t.readyState)"), ["live", "ended"], "Stop releases the microphone before the recorder emits its final data or upload starts.");
    assert.deepEqual(await page.evaluate("window.captures"), []);
    await page.evaluate("window.recorders[0].ondataavailable({data:new Blob(['tail'])});window.recorders[0].onstop();window.flush()"); await page.waitForFunction("window.captures.length === 1");
    assert.equal(await page.evaluate("window.captures[0].size"), 9, "Ending the microphone preserves ownership of the final recorder data.");
    await page.getByRole("button", { name: "fermer_la_camera_fd5ac40e", exact: true }).click();
    await page.waitForFunction("document.documentElement.dataset.inrcyCameraCaptureActive === 'false'");
    await page.evaluate("window.configure({open:true})"); await page.waitForFunction("window.pending.length === 2"); await resolveCamera(page, 1, "current");
    await page.evaluate("window.finishCapture();window.flush()");
    assert.equal(await page.evaluate("window.closes"), 1);
    assert.deepEqual(await page.evaluate("window.streams.current.getTracks().map(t=>t.stops)"), [0, 0]);
    assert.equal(await page.locator("video").count(), 1);
  } finally { await browser.close(); }
});

test("a failed native recorder Stop still releases both camera and microphone tracks", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(); await setup(page, "video"); await resolveCamera(page, 0, "current");
    await page.getByRole("button", { name: "capture_record_video", exact: true }).click();
    await page.evaluate("window.recorders[0].stop=()=>{throw Error('native stop failed')}");
    await page.getByRole("button", { name: "capture_stop_video", exact: true }).click();
    await page.getByText("enregistrement_video_interrompu_merci_de_reessay_d964ee55", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate("window.streams.current.getTracks().map(t=>t.stops)"), [1, 1]);
    assert.deepEqual(await page.evaluate("window.captures"), []);
    await page.evaluate("window.recorders[0].ondataavailable({data:new Blob(['late'])});window.recorders[0].onstop();window.flush()");
    assert.deepEqual(await page.evaluate("window.captures"), []);
  } finally { await browser.close(); }
});

test("retrying a failed save reacquires the microphone only after an explicit new Record action", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(); await setup(page, "video"); await resolveCamera(page, 0, "first");
    await page.evaluate("window.configure({onCapture:()=>{throw Error('save failed')}})");
    await page.getByRole("button", { name: "capture_record_video", exact: true }).click();
    await page.evaluate("window.recorders[0].ondataavailable({data:new Blob(['video'])})");
    await page.getByRole("button", { name: "capture_stop_video", exact: true }).click();
    await page.evaluate("window.recorders[0].onstop();window.flush()");
    await page.getByRole("button", { name: "capture_record_video", exact: true }).waitFor();
    assert.equal(await page.evaluate("window.pending.length"), 1, "A save failure never restarts the microphone by itself.");
    assert.equal(await page.evaluate("window.streams.first.getAudioTracks()[0].readyState"), "ended");
    await page.evaluate("window.configure({onCapture:file=>window.captures.push({size:file.size})})");
    await page.getByRole("button", { name: "capture_record_video", exact: true }).click();
    await page.waitForFunction("window.pending.length === 2");
    assert.equal(await page.evaluate("window.recorders.length"), 1);
    await resolveCamera(page, 1, "retry");
    await page.waitForFunction("window.recorders.length === 2");
    assert.equal(await page.getByRole("button", { name: "capture_stop_video", exact: true }).isEnabled(), true);
    assert.equal(await page.evaluate("window.streams.retry.getAudioTracks()[0].readyState"), "live");
  } finally { await browser.close(); }
});

test("native recorder errors and constructor or start failures release all capture tracks", async () => {
  const browser = await chromium.launch({ headless: true });
  try { for (const failure of ["error", "constructor", "start"]) {
    const page = await browser.newPage(); await setup(page, "video"); await resolveCamera(page, 0, "current");
    if (failure === "constructor") await page.evaluate("window.MediaRecorder=class{static isTypeSupported(){return true}constructor(){throw Error('constructor failed')}}");
    if (failure === "start") await page.evaluate("window.MediaRecorder.prototype.start=()=>{throw Error('start failed')}");
    await page.getByRole("button", { name: "capture_record_video", exact: true }).click();
    if (failure === "error") await page.evaluate("window.recorders[0].onerror()");
    await page.getByText(failure === "error" ? "enregistrement_video_interrompu_merci_de_reessay_d964ee55" : "impossible_de_lancer_l_enregistrement_video_b2c96916", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate("window.streams.current.getTracks().map(t=>t.stops)"), [1, 1]);
    if (failure !== "constructor") await page.evaluate("window.recorders[0].ondataavailable({data:new Blob(['late'])});window.recorders[0].onstop();window.flush()");
    assert.deepEqual(await page.evaluate("window.captures"), []); await page.close();
  } } finally { await browser.close(); }
});
