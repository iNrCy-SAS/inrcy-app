import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { chromium } from '@playwright/test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const original = new URL('./studio-video-brief-speech-browser.test.mts', import.meta.url);
const fixtureSource = readFileSync(original, 'utf8'), fixtureAst = ts.createSourceFile('fixture.mts', fixtureSource, ts.ScriptTarget.Latest, true);
const firstTest = fixtureAst.statements.find(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(fixtureAst) === 'test'); assert.ok(firstTest);
const prefix = fixtureSource.slice(0, firstTest.getStart(fixtureAst)).replaceAll('import.meta.url', JSON.stringify(original.href))
  .replace('from "@playwright/test"', `from ${JSON.stringify(pathToFileURL(require.resolve('@playwright/test')).href)}`)
  .replace('from "typescript"', `from ${JSON.stringify(pathToFileURL(require.resolve('typescript')).href)}`);
const fixtureJs = ts.transpileModule(`${prefix}\nexport { mount };`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { mount } = await import(`data:text/javascript;base64,${Buffer.from(fixtureJs).toString('base64')}`);

// Render the real Ads field components and their real owner expressions, without
// bootstrapping campaign APIs or any campaign creation/publishing action.
const adsSource = readFileSync(new URL('../../app/dashboard/ads/AdsClient.tsx', import.meta.url), 'utf8');
const adsAst = ts.createSourceFile('AdsClient.tsx', adsSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const helpers = ['CampaignTextarea', 'VoiceTextarea', 'TagField'].map(name => {
  const node = adsAst.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name); assert.ok(node); return node.getText(adsAst);
});
const contextDeclaration = adsAst.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => declaration.name.getText(adsAst) === 'AdsVoiceSessionContext'));
let scopeExpression: string | null = null, workspaceInert = '', textareaHidden = '', tagsHidden = '';
function attribute(opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  const value = opening.attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.getText(adsAst) === name);
  return value && ts.isJsxAttribute(value) && value.initializer && ts.isJsxExpression(value.initializer) ? value.initializer.expression?.getText(adsAst) : undefined;
}
function inspect(node: ts.Node) {
  if (ts.isJsxElement(node) && attribute(node.openingElement, 'ref') === 'studioWorkspaceRef') {
    workspaceInert = attribute(node.openingElement, 'inert') || 'false';
    if (ts.isJsxElement(node.parent) && node.parent.openingElement.tagName.getText(adsAst) === 'AdsVoiceSessionContext.Provider') scopeExpression = attribute(node.parent.openingElement, 'value') || null;
  }
  if (ts.isJsxSelfClosingElement(node) && ['draft.offer', 'draft.targetAudiences'].includes(attribute(node, 'value') || attribute(node, 'values') || '')) {
    for (let parent = node.parent; parent; parent = parent.parent) if (ts.isJsxElement(parent) && parent.openingElement.tagName.getText(adsAst) === 'section') {
      if (attribute(node, 'value') === 'draft.offer') textareaHidden = attribute(parent.openingElement, 'hidden') || '';
      else tagsHidden = attribute(parent.openingElement, 'hidden') || '';
      break;
    }
  }
  ts.forEachChild(node, inspect);
}
inspect(adsAst); assert.ok(workspaceInert && textareaHidden && tagsHidden);
const helperJs = ts.transpileModule(`const { useCallback, useEffect, useId, useRef, useState, createContext, useContext } = React;
const useTranslations = require('next-intl').useTranslations;
const MediaSubjectVoiceButton = require('app/dashboard/_components/MediaSubjectVoiceButton.tsx').default;
const styles = new Proxy({}, { get: (_, key) => 'ads-' + String(key) });
${contextDeclaration?.getText(adsAst) || ''}
${helpers.join('\n')}
module.exports = { VoiceTextarea, TagField, context: ${contextDeclaration ? 'AdsVoiceSessionContext' : 'null'} };`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const adsCss = readFileSync(new URL('../../app/dashboard/ads/Ads.module.css', import.meta.url), 'utf8').replace(/\.([a-zA-Z_][\w-]*)/g, '.ads-$1');

test('Ads navigation and demo ownership cancel real field microphones before hiding or making their workspace inert', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const kind of ['textarea', 'tags'] as const) for (const action of ['navigate', 'demo', 'close', 'account'] as const) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = await mount(page);
      await page.addStyleTag({ content: adsCss });
      await page.addScriptTag({ content: `
        const adsModule={exports:{}};new Function('React','require','module','exports',${JSON.stringify(helperJs)})(React,require,adsModule,adsModule.exports);
        const fields=adsModule.exports;
        window.captureStops=0;window.recorderStops=0;window.transcriptions=0;window.recorders=[];
        Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:undefined});Object.defineProperty(window,'webkitSpeechRecognition',{configurable:true,value:undefined});
        Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>window.captureStops++}]})}});
        window.MediaRecorder=class{static isTypeSupported(){return true}constructor(){this.state='inactive';this.mimeType='audio/webm';window.recorders.push(this)}start(){this.state='recording'}stop(){this.state='inactive';window.recorderStops++}};
        window.fetch=async()=>{window.transcriptions++;return Response.json({text:'must never be submitted after cancellation'})};
        window.config={step:${kind === 'textarea' ? 0 : 1},busy:null,creating:true,adAccountId:'account-a'};window.configure=patch=>{window.config={...window.config,...patch};renderAds()};
        function Harness(){
          const [value,setValue]=React.useState('Offre initiale'),[tags,setTags]=React.useState(['existant']);
          const channelId='meta',step=window.config.step,busy=window.config.busy,creating=window.config.creating,draft={adAccountId:window.config.adAccountId},foundationsStep=0,targetingStep=1;
          const body=React.createElement('div',{className:'ads-studioWorkspace',hidden:!creating,inert:${workspaceInert},'data-stage':step,style:{padding:30,minHeight:300}},
            React.createElement('section',{hidden:${textareaHidden}},React.createElement(fields.VoiceTextarea,{value,onChange:setValue,placeholder:'Offre',purpose:'subject',contextLabel:'Offre'})),
            React.createElement('section',{hidden:${tagsHidden}},React.createElement(fields.TagField,{label:'Audiences',helper:'Ciblage',values:tags,onChange:setTags,placeholder:'Ajouter'})));
          return fields.context?React.createElement(fields.context.Provider,{value:${scopeExpression || 'null'}},body):body;
        }
        function renderAds(){window.fixtureRoot.render(React.createElement(Harness))}renderAds();
      ` });
      const microphone = page.locator('.gen-voiceButton:visible'); await microphone.waitFor(); await microphone.click();
      await page.waitForFunction(() => document.querySelector('.gen-voiceButton[data-recording="true"]'));
      const before = await page.evaluate(() => (window as unknown as { captureStops: number }).captureStops);
      await page.evaluate(() => {
        const state = window as unknown as { recorders: Array<{ ondataavailable: (event: { data: Blob }) => void; onstop: () => void }>; savedStop: () => void };
        state.recorders[0].ondataavailable({ data: new Blob(['a'.repeat(1000)], { type: 'audio/webm' }) });
        state.savedStop = state.recorders[0].onstop;
      });
      await page.evaluate(({ action, kind }) => (window as unknown as { configure(patch: unknown): void }).configure(action === 'demo' ? { busy: 'demo' } : action === 'close' ? { creating: false } : action === 'account' ? { adAccountId: 'account-b' } : { step: kind === 'textarea' ? 1 : 0 }), { action, kind });
      await page.waitForFunction(count => (window as unknown as { captureStops: number }).captureStops > count, before);
      assert.equal(await page.evaluate(() => (window as unknown as { recorderStops: number }).recorderStops), 1, `${kind}/${action} stops before its button becomes inaccessible`);
      await page.evaluate(() => (window as unknown as { savedStop(): void }).savedStop());
      assert.equal(await page.evaluate(() => (window as unknown as { transcriptions: number }).transcriptions), 0);
      await page.evaluate(kind => (window as unknown as { configure(patch: unknown): void }).configure({ busy: null, creating: true, step: kind === 'textarea' ? 0 : 1 }), kind);
      await page.locator('.gen-voiceButton:visible').waitFor(); assert.equal(await page.locator('.gen-voiceButton[data-recording="true"]').count(), 0);
      if (kind === 'textarea') assert.equal(await page.locator('textarea').inputValue(), 'Offre initiale');
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
});
