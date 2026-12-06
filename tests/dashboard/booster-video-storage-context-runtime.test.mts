import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const packageSource = (name: string, file: string) => readFileSync(path.join(path.dirname(require.resolve(`${name}/package.json`)), "cjs", file), "utf8");
const sources = {
  react: packageSource("react", "react.production.js"),
  "react-dom": packageSource("react-dom", "react-dom.production.js"),
  "react-dom/client": packageSource("react-dom", "react-dom-client.production.js"),
  scheduler: packageSource("scheduler", "scheduler.production.js"),
  controller: ts.transpileModule(readFileSync("app/dashboard/booster/publier/usePublishVideoController.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
};
const stored = {
  name: "source.mp4", type: "video/mp4", size: 5, lastModified: 12345, duration: 12,
  sourceMetadata: { width: 1280, height: 720, duration: 12, size: 5, type: "video/mp4" },
  bucket: "inrcy-pro-media", mediaId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  storagePath: "users/owner-a/normalized/video/v2/media-a/canonical.mp4",
  publicUrl: "https://storage.fixture/canonical.mp4", url: "https://storage.fixture/canonical.mp4",
};

function assertRecord(value: unknown): asserts value is Record<string, unknown> {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value));
}

const fixture = `
const sources=${JSON.stringify(sources)},loaded={};
window.uploaded=${JSON.stringify(stored)};window.uploads=0;window.transforms=[];
const noop=()=>{},translate=key=>key;
function require(name){
 if(name==='next-intl')return {useTranslations:()=>translate};
 if(name==='@/lib/userFacingErrors')return {getClientUserFacingErrorMessage:(_error,fallback)=>fallback};
 if(name==='@/lib/boosterVideoTransformClient')return {
  requestBoosterVideoStorageCleanup:async()=>({ok:true}),
  requestBoosterVideoTransforms:async params=>{window.transforms.push(params);return {ok:true,variants:[],fallbackToOriginal:true}}};
 if(name==='@/lib/boosterVideoTransforms')return {buildVideoTransformSignature:(f,a,p)=>[f,a,p].join(':'),getVideoPublicationProfileForChannel:()=> 'feed'};
 if(name==='@/lib/videoPublicationPolicy')return {validateVideoPublicationForChannel:()=>({ok:true})};
 if(name==='./publishModal.shared')return {
  buildVideoSettingsByChannel:()=>({facebook:{format:'9_16',adaptationMode:'fit'}}),
  getLocalizedVideoAdaptationModeLabel:value=>value,getLocalizedVideoFormatLabel:()=> '9_16',
  normalizeVideoAdaptationMode:value=>value,normalizeVideoFormat:(_channel,value)=>value,
  uploadBoosterVideo:async()=>{window.uploads++;return {...window.uploaded}}};
 if(loaded[name])return loaded[name].exports;if(!sources[name])throw Error('Unexpected dependency '+name);
 const record=loaded[name]={exports:{}};new Function('require','module','exports',sources[name])(require,record,record.exports);return record.exports;
}
const React=require('react');
function Fixture(){window.controller=require('controller').default({allChannels:['facebook'],selectedChannels:['facebook'],setImgError:noop,setPublishProgress:noop,setPublishProgressLabel:noop});return React.createElement('main',null,'Ready');}
window.root=require('react-dom/client').createRoot(document.getElementById('root'));window.root.render(React.createElement(Fixture));
`;

test("the real React video controller preserves uploaded identity on reuse, transforms and draft building", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.abort());
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: fixture });
    await page.waitForFunction("window.controller");
    await page.evaluate("window.controller.setVideoFile(new File(['video'],'source.mp4',{type:'video/mp4',lastModified:12345}));window.controller.setVideoSourceMetadata(window.uploaded.sourceMetadata);window.controller.setVideoDurationSeconds(12)");
    await page.waitForFunction("window.controller.videoFile");
    const uploaded = await page.evaluate("window.controller.ensureVideoSourceUploadedForTransforms()");
    assertRecord(uploaded);
    assert.equal(uploaded.bucket, stored.bucket);
    assert.equal(uploaded.mediaId, stored.mediaId);
    await page.waitForFunction("window.controller.videoStorageContext?.mediaId === window.uploaded.mediaId");
    const reused = await page.evaluate("window.controller.ensureVideoSourceUploadedForTransforms()");
    assertRecord(reused);
    assert.equal(reused.bucket, stored.bucket); assert.equal(reused.mediaId, stored.mediaId);
    assert.equal(await page.evaluate("window.uploads"), 1);
    assert.deepEqual(reused.sourceMetadata, stored.sourceMetadata);
    const draft = await page.evaluate("window.controller.buildPublicationDraftVideoPayload()");
    assertRecord(draft);
    assert.equal(draft.bucket, stored.bucket); assert.equal(draft.mediaId, stored.mediaId);
    const cleanup = await page.evaluate("window.controller.buildCurrentVideoStorageCleanupPayload()");
    assertRecord(cleanup);
    assert.equal(cleanup.bucket, stored.bucket); assert.equal(cleanup.mediaId, stored.mediaId);
    await page.evaluate("window.controller.preparePublicationVideoVariants(window.controller.buildStoredVideoPayloadForTransforms(),['facebook'],{facebook:'video'},{previewOnly:true})");
    const sent = await page.evaluate("window.transforms");
    assert.ok(Array.isArray(sent));
    assert.equal(sent.length, 1);
    const request: unknown = sent[0];
    assertRecord(request);
    const source = request.source;
    assertRecord(source);
    assert.equal(source.bucket, stored.bucket); assert.equal(source.mediaId, stored.mediaId);
    assert.equal(source.storagePath, stored.storagePath);
    assert.deepEqual(source.sourceMetadata, stored.sourceMetadata);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("storage context does not invent a bucket or replace an explicit invalid claim before server validation", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.abort());
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: fixture });
    await page.waitForFunction("window.controller");
    await page.evaluate("window.controller.setVideoStorageContext({storagePath:'legacy/video.mp4',publicUrl:'https://storage.fixture/legacy.mp4'})");
    await page.waitForFunction("window.controller.videoStorageContext?.storagePath==='legacy/video.mp4'");
    const legacy = await page.evaluate("window.controller.buildStoredVideoPayloadForTransforms()");
    assertRecord(legacy);
    assert.equal(legacy.bucket, undefined); assert.equal(legacy.mediaId, undefined);
    await page.evaluate("window.controller.setVideoStorageContext({bucket:'unknown-bucket',mediaId:'invalid-media-id',storagePath:'../invalid.mp4',publicUrl:'https://storage.fixture/invalid.mp4'})");
    await page.waitForFunction("window.controller.videoStorageContext?.bucket==='unknown-bucket'");
    const invalid = await page.evaluate("window.controller.buildStoredVideoPayloadForTransforms()");
    assertRecord(invalid);
    assert.equal(invalid.bucket, "unknown-bucket"); assert.equal(invalid.mediaId, "invalid-media-id");
    assert.equal(invalid.storagePath, "../invalid.mp4", "the client cannot silently turn a failed claim into legacy booster identity");
  } finally { await browser.close(); }
});
