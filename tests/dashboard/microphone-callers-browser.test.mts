import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { chromium } from '@playwright/test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('all shared microphone call sites keep their stop control outside microphone-disabled ancestors', () => {
  const sites: Array<{ file: string; line: number; blockers: string[] }> = [];
  for (const relative of readdirSync(path.join(repo, 'app'), { recursive: true }).filter((value): value is string => typeof value === 'string' && value.endsWith('.tsx'))) {
    const file = path.join('app', relative), source = readFileSync(path.join(repo, file), 'utf8');
    if (!source.includes('<MediaSubjectVoiceButton')) continue;
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'MediaSubjectVoiceButton') {
        const blockers: string[] = [];
        for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
          if (!ts.isJsxElement(ancestor)) continue;
          const opening = ancestor.openingElement, tag = opening.tagName.getText(ast);
          for (const attribute of opening.attributes.properties) {
            if (!ts.isJsxAttribute(attribute)) continue;
            const name = attribute.name.getText(ast), text = attribute.getText(ast);
            if (name === 'inert' || tag === 'fieldset' && name === 'disabled' || name === 'style' && /pointerEvents/.test(text)) blockers.push(text);
          }
        }
        sites.push({ file: file.replaceAll('\\', '/'), line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1, blockers });
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  assert.equal(sites.length, 18, 'every new integration must join the microphone ownership review');
  assert.equal(new Set(sites.map(site => site.file)).size, 12);
  for (const site of sites) for (const blocker of site.blockers) {
    assert.ok(blocker === 'disabled={activeStoryOnly}' || blocker === 'pointerEvents: activeStoryOnly ? "none" : "auto"' ||
      /style=\{\{[\s\S]*pointerEvents: activeStoryOnly \? "none" : "auto"/.test(blocker), `${site.file}:${site.line} has a new disabling ancestor: ${blocker}`);
    assert.doesNotMatch(blocker, /voiceBusy|recording|voiceTarget|voiceIndex/);
  }
});

// Reuse the actual Free Studio React/CSS fixture, without registering its matrix.
const original = new URL('./studio-video-brief-speech-browser.test.mts', import.meta.url);
const source = readFileSync(original, 'utf8'), ast = ts.createSourceFile('fixture.mts', source, ts.ScriptTarget.Latest, true);
const firstTest = ast.statements.find(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(ast) === 'test');
assert.ok(firstTest);
const prefix = source.slice(0, firstTest.getStart(ast)).replaceAll('import.meta.url', JSON.stringify(original.href))
  .replace('from "@playwright/test"', `from ${JSON.stringify(pathToFileURL(require.resolve('@playwright/test')).href)}`)
  .replace('from "typescript"', `from ${JSON.stringify(pathToFileURL(require.resolve('typescript')).href)}`);
const compiled = ts.transpileModule(`${prefix}\nexport { mount };`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { mount } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('the real Studio microphone remains physically clickable through the parent lock and production CSS until Stop releases capture', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = await mount(page);
    await page.evaluate(() => {
      const state = window as unknown as Record<string, unknown>;
      state.captureStops = 0; state.recorderStops = 0; state.transcriptRequests = [];
      Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: undefined });
      Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, value: undefined });
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { state.captureStops = Number(state.captureStops) + 1; } }] }) } });
      state.MediaRecorder = class {
        static isTypeSupported() { return true; }
        state = 'inactive'; mimeType = 'audio/webm';
        constructor() { state.fixtureRecorder = this; }
        start() { this.state = 'recording'; }
        stop() { this.state = 'inactive'; state.recorderStops = Number(state.recorderStops) + 1; }
      };
      const priorFetch = window.fetch;
      window.fetch = (input, init) => String(input) === '/api/booster/transcribe' ? new Promise<Response>(resolve => {
        (state.transcriptRequests as unknown[]).push({ init, resolve });
      }) : priorFetch(input, init);
    });
    const microphone = page.locator('.gen-voiceButton');
    await microphone.click();
    await page.waitForFunction(() => document.querySelector('.gen-voiceButton')?.getAttribute('data-recording') === 'true');
    const actualParents = await microphone.evaluate(element => {
      const rect = element.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { effectiveDisabled: element.matches(':disabled'), inert: Boolean(element.closest('[inert]')),
        hit: hit === element || Boolean(hit && element.contains(hit)), pointerEvents: getComputedStyle(element).pointerEvents };
    });
    assert.deepEqual(actualParents, { effectiveDisabled: false, inert: false, hit: true, pointerEvents: 'auto' });
    assert.equal(await page.locator('[data-media-primary-action]').isDisabled(), true, 'the real parent is locked by this microphone');
    const before = await page.evaluate(() => Number((window as unknown as Record<string, unknown>).captureStops));
    await page.evaluate(() => {
      const state = window as unknown as { fixtureRecorder: { ondataavailable(event: { data: Blob }): void } };
      state.fixtureRecorder.ondataavailable({ data: new Blob(['a'.repeat(1000)], { type: 'audio/webm' }) });
    });
    await microphone.click();
    assert.equal(await page.evaluate(() => Number((window as unknown as Record<string, unknown>).recorderStops)), 1);
    assert.equal(await page.evaluate(() => Number((window as unknown as Record<string, unknown>).captureStops)), before + 1, 'tracks close before the asynchronous recorder callback');
    await page.evaluate(() => (window as unknown as { fixtureRecorder: { onstop(): void } }).fixtureRecorder.onstop());
    await page.waitForFunction(() => (window as unknown as { transcriptRequests: unknown[] }).transcriptRequests.length === 1);
    await page.evaluate(() => (window as unknown as { transcriptRequests: Array<{ resolve(response: Response): void }> }).transcriptRequests[0].resolve(Response.json({ text: 'Dictée corrigée.' })));
    await page.waitForFunction(() => (document.querySelector('textarea[id$="-prompt"]') as HTMLTextAreaElement).value.includes('Dictée corrigée.'));
    assert.equal(await microphone.isEnabled(), true);
    assert.equal(await page.evaluate(() => (window as unknown as { networkCalls: number }).networkCalls), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
