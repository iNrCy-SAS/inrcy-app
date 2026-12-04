import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { chromium, webkit, type Page } from '@playwright/test';
import ts from 'typescript';

// Reuse the real, network-blocked React/CSS fixture without registering its tests.
const require = createRequire(import.meta.url);
const original = new URL('./studio-video-brief-speech-browser.test.mts', import.meta.url);
const source = readFileSync(original, 'utf8');
const ast = ts.createSourceFile('fixture.mts', source, ts.ScriptTarget.Latest, true);
const firstTest = ast.statements.find(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(ast) === 'test');
assert.ok(firstTest);
const prefix = source.slice(0, firstTest.getStart(ast)).replaceAll('import.meta.url', JSON.stringify(original.href))
  .replace('from "@playwright/test"', `from ${JSON.stringify(pathToFileURL(require.resolve('@playwright/test')).href)}`)
  .replace('from "typescript"', `from ${JSON.stringify(pathToFileURL(require.resolve('typescript')).href)}`);
const compiled = ts.transpileModule(`${prefix}\nexport { mount };`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { mount } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../outputs');
mkdirSync(output, { recursive: true });

async function waitForCommittedDialogueRows(page: Page, expected: Array<{ text: string; speaker?: string; characterIndex?: number }>) {
  // Native fill/select values can update before React commits the controlled rows.
  // Wait for the real component's published snapshot before the next input or measurement.
  await page.waitForFunction(expectedRows => {
    const fixture = window as unknown as { fixtureStudioInterfaces: Record<string, { snapshot: { rows: Array<{ text: string; speaker: string; characterId?: string }>; characters: Array<{ id: string; characterIndex: number }> } }> };
    const { rows, characters } = fixture.fixtureStudioInterfaces.studio_exact_dialogue.snapshot;
    return rows.length === expectedRows.length && expectedRows.every((row, index) =>
      rows[index].text === row.text && (!row.speaker || rows[index].speaker === row.speaker) &&
      (!row.characterIndex || characters.some(character => character.characterIndex === row.characterIndex && character.id === rows[index].characterId)));
  }, expected);
}

test('inline Studio voice rows require chosen genres and keep their photos, script and preview in one editor', { timeout: 360_000 }, async () => {
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch({ headless: true });
    try {
      for (const viewport of [{ width: 1440, height: 900 }, { width: 2560, height: 1440 }, { width: 390, height: 844 }]) {
        console.info('inline-studio-start', browserType.name(), viewport.width, viewport.height);
        const page = await browser.newPage({ viewport }), errors = await mount(page);
        await page.locator('select[id$="-engine"]').selectOption('kling:720p');
        await page.evaluate(() => {
          const f = window as unknown as { fixtureReferencePreparationEnabled: boolean; fixtureVoiceUploadsEnabled: boolean; fixtureUseRealWorkspace: boolean; refreshRecovery(): void };
          f.fixtureReferencePreparationEnabled = f.fixtureVoiceUploadsEnabled = f.fixtureUseRealWorkspace = true; f.refreshRecovery();
        });
        const panel = page.locator('[data-video-speech-inline]'), mode = panel.locator('select[id$="-spoken-script-mode"]'), narrator = panel.locator('select[id$="-video-voice-mode"]');
        assert.equal(await panel.count(), 1); assert.equal(await page.locator('[data-video-audio-button],[data-media-settings-dialog="audio"]').count(), 0);
        assert.equal(await mode.inputValue(), 'automatic', 'a new session starts in Auto'); assert.equal(await narrator.inputValue(), 'ai');
        assert.equal(await panel.locator('[data-voice-row]').count(), 1);
        await narrator.selectOption('off'); assert.equal(await mode.isDisabled(), true); assert.equal(await mode.inputValue(), 'automatic');
        await narrator.selectOption('ai');
        const authorize = async () => {
          for (const consent of await panel.locator('.free-consent input[type="checkbox"]').all()) await consent.check();
          const checkbox = page.locator('[data-media-final-authorization] input[type="checkbox"]'); if (await checkbox.count()) await checkbox.check();
        };
        const addPhoto = async (name: string) => {
          await page.locator('[data-media-role-add="character"]').click();
          await page.locator('[data-media-settings-dialog="images"] input[type="file"]').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from('synthetic-local-image') });
          await page.locator('[data-media-settings-dialog="images"]').waitFor({ state: 'detached' });
        };
        await addPhoto('premiere.png'); await authorize();
        const voices = panel.locator('[data-character-ai-voice]'), generate = page.locator('[data-media-primary-action]');
        assert.equal(await voices.count(), 1); assert.equal(await panel.locator('[data-voice-row]').count(), 2);
        assert.equal(await narrator.inputValue(), 'off', 'the narrator stays visible but inactive with photos');
        assert.equal(await mode.inputValue(), 'automatic', 'adding a photo never turns Exact on');
        assert.equal(await voices.first().locator('[data-character-ai-gender]').inputValue(), '');
        assert.equal(await voices.first().locator('[data-character-ai-variant]').isDisabled(), true);
        assert.equal(await generate.isDisabled(), true, 'the first AI photo requires an explicit gender');
        assert.equal(await page.evaluate(() => (window as unknown as { studioQuotes: Array<{ enabled: boolean }> }).studioQuotes.at(-1)?.enabled), false, 'missing gender also blocks quoting');
        await page.locator('.free-videoSettingsPane .editor-settingsPanels').evaluate(element => { element.scrollTop = element.scrollHeight; });
        if (viewport.width <= 1100) await panel.evaluate(element => element.scrollIntoView({ block: 'start' }));
        await page.screenshot({ path: path.join(output, `studio-inline-default-${browserType.name()}-${viewport.width}x${viewport.height}.png`), fullPage: true });
        await panel.locator('[data-media-silent]').check(); await authorize();
        assert.equal(await mode.isDisabled(), true); assert.equal(await generate.isEnabled(), true, 'Silent needs no gender');
        await panel.locator('[data-media-silent]').uncheck();
        await mode.selectOption('exact');
        await panel.locator('[data-exact-dialogue-row] textarea').first().fill('Notre équipe prend soin de votre jardin.');
        await voices.first().locator('select[data-character-voice-mode]').selectOption('provided');
        await voices.first().locator('input[type="file"]').setInputFiles({ name: 'first.wav', mimeType: 'audio/wav', buffer: Buffer.from('local-synthetic-voice') });
        await voices.first().locator('audio').waitFor(); await authorize();
        assert.equal(await generate.isEnabled(), true, `a real sample needs no AI gender: ${JSON.stringify(await page.locator('[role="alert"]').allTextContents())}`);
        await voices.first().locator('select[data-character-voice-mode]').selectOption('ai'); await authorize();
        assert.equal(await generate.isDisabled(), true, 'switching back to AI requires the still-empty choice');
        await voices.first().locator('[data-character-ai-gender]').selectOption('male'); await authorize(); assert.equal(await generate.isEnabled(), true);
        if (browserType === chromium && viewport.width === 1440) {
          await generate.click();
          const authorization = page.getByRole('dialog', { name: 'Autorisation des personnes', exact: true });
          await authorization.waitFor({ state: 'visible' });
          assert.equal(await page.evaluate(() => (window as unknown as { studioRequests: unknown[] }).studioRequests.length), 0);
          await authorization.getByRole('button', { name: 'Annuler', exact: true }).click();
          await authorization.waitFor({ state: 'detached' });
          assert.equal(await page.evaluate(() => (window as unknown as { studioRequests: unknown[] }).studioRequests.length), 0, 'cancelling authorization never submits a generation');
        }
        await mode.selectOption('automatic');
        await addPhoto('seconde.png'); await authorize();
        assert.equal(await voices.count(), 2); assert.equal(await panel.locator('[data-voice-row]').count(), 3);
        assert.equal(await voices.nth(1).locator('[data-character-ai-gender]').inputValue(), ''); assert.equal(await generate.isDisabled(), true);
        assert.equal(await voices.first().locator('[data-character-ai-gender]').inputValue(), 'male');
        await mode.selectOption('exact'); await authorize(); assert.equal(await generate.isEnabled(), true, 'an inactive Exact character does not require a gender');
        await mode.selectOption('automatic'); assert.equal(await generate.isDisabled(), true);
        assert.equal(await page.locator('[data-media-reference-thumbnails] [data-media-reference-open]').count(), 0, 'photos are not duplicated outside their voice rows');
        assert.equal(await voices.locator('[data-media-reference-open] img').count(), 2);
        await voices.nth(1).locator('[data-character-ai-gender]').selectOption('female'); await authorize(); assert.equal(await generate.isEnabled(), true);
        await mode.selectOption('exact');
        const words = panel.locator('[data-exact-dialogue-row] textarea'), speaker = panel.locator('[data-exact-dialogue-row] select');
        await words.first().fill('Les feuilles brillent dans notre jardin.'); await speaker.first().selectOption({ label: 'Personnage 1' });
        await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', characterIndex: 1 }]);
        await panel.locator('[data-exact-dialogue-add]').click();
        await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', characterIndex: 1 }, { text: '', characterIndex: 1 }]);
        await words.nth(1).fill('Nous prenons soin de votre maison.'); await speaker.nth(1).selectOption({ label: 'Personnage 2' });
        await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.', characterIndex: 2 }]);
        await narrator.selectOption('ai'); await speaker.nth(1).selectOption('ai_voice'); await narrator.selectOption('provided');
        await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.', speaker: 'provided_voice' }]);
        await narrator.selectOption('off');
        await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.', speaker: 'unassigned' }]);
        await speaker.nth(1).selectOption({ label: 'Personnage 2' });
        await voices.nth(1).locator('select[data-character-voice-mode]').selectOption('provided');
        await voices.nth(1).locator('input[type="file"]').setInputFiles({ name: 'second.wav', mimeType: 'audio/wav', buffer: Buffer.from('local-synthetic-voice') }); await voices.nth(1).locator('audio').waitFor();
        assert.equal(await voices.first().locator('select[data-character-voice-mode]').inputValue(), 'ai', 'one voice never changes the other');
        await narrator.selectOption('ai');
        await panel.locator('[data-media-silent]').check(); assert.equal(await mode.inputValue(), 'exact'); assert.equal(await panel.locator('[data-exact-dialogue-inline]').count(), 0);
        await panel.locator('[data-media-silent]').uncheck(); assert.equal(await words.first().inputValue(), 'Les feuilles brillent dans notre jardin.');
        await page.evaluate(() => { const f = window as unknown as { fixtureStudioInterfaces: Record<string, { handlers: Record<string, { invoke(value: null): void }> }> }; f.fixtureStudioInterfaces.studio_video_audio.handlers.open.invoke(null); });
        assert.equal(await panel.evaluate(element => document.activeElement === element), true);
        await page.evaluate(() => { const f = window as unknown as { fixtureStudioInterfaces: Record<string, { handlers: Record<string, { invoke(value: null): void }> }> }; f.fixtureStudioInterfaces.studio_video_audio.handlers.close.invoke(null); });
        assert.equal(await page.locator('textarea[id$="-prompt"]').evaluate(element => document.activeElement === element), true);
        assert.equal(await panel.isVisible(), true); assert.equal(await mode.inputValue(), 'exact');
        await panel.scrollIntoViewIfNeeded();
        const geometry = await panel.evaluate(element => {
          const b = element.getBoundingClientRect(), audio = element.querySelector('[data-media-speech-settings]')!, a = audio.getBoundingClientRect();
          return { width: b.width, overflow: element.scrollWidth > element.clientWidth + 1, sections: Array.from(audio.querySelectorAll(':scope > section')).map(s => s.getBoundingClientRect().width), audioWidth: a.width,
            photos: Array.from(element.querySelectorAll('.free-speechPersonPhoto')).map(p => ({ width: p.getBoundingClientRect().width, xRight: p.querySelector('button:last-child')!.getBoundingClientRect().right - p.getBoundingClientRect().right })),
            voiceY: Array.from(element.querySelectorAll('[data-character-ai-voice]')).map(r => Array.from(r.querySelectorAll('select[data-character-voice-mode],[data-character-ai-gender],[data-character-ai-variant]')).map(c => c.getBoundingClientRect().top)),
            rows: Array.from(element.querySelectorAll('[data-exact-dialogue-row]')).map(r => { const s = r.querySelector('select')!.getBoundingClientRect(), t = r.querySelector('textarea')!.getBoundingClientRect(); return { width: r.getBoundingClientRect().width, selectBottom: s.bottom, textTop: t.top, textWidth: t.width, textHeight: t.height }; }) };
        });
        assert.equal(geometry.overflow, false);
        for (const width of geometry.sections) assert.ok(Math.abs(width - geometry.audioWidth) <= 2);
        for (const p of geometry.photos) { assert.equal(p.width, 44); assert.ok(p.xRight <= 9); }
        if (geometry.width > 680) for (const y of geometry.voiceY) assert.ok(Math.max(...y) - Math.min(...y) <= 1, 'wide-column selectors share a baseline');
        if (geometry.width <= 680) for (const r of geometry.rows) { assert.ok(r.textTop >= r.selectBottom); assert.ok(r.textWidth >= r.width - 30); assert.ok(r.textHeight >= 90); }
        if (viewport.width >= 1440) { const preview = await page.locator('.editor-previewPane').boundingBox(); assert.ok(preview && preview.width >= viewport.width * .5); }
        if (viewport.width <= 1100) {
          const format = await page.locator('[data-media-footer-format]').boundingBox();
          assert.ok(format && format.height <= 90, 'the footer format field keeps its content height instead of growing vertically');
        }
        await page.locator('.free-videoSettingsPane .editor-settingsPanels').evaluate(element => { element.scrollTop = element.scrollHeight; });
        if (viewport.width <= 1100) await panel.locator('.free-speechSettingsSection').evaluate(element => element.scrollIntoView({ block: 'start' }));
        await page.screenshot({ path: path.join(output, `studio-inline-editor-${browserType.name()}-${viewport.width}x${viewport.height}.png`), fullPage: true });
        console.info('inline-studio-layout', browserType.name(), viewport.width);
        await words.first().fill('x'.repeat(4100)); assert.equal((await words.first().inputValue()).length, 4100);
        assert.equal(await panel.locator('[data-exact-dialogue-budget]').getAttribute('data-invalid'), 'true');
        for (let i = 0; i < 3; i++) await panel.locator('[data-exact-dialogue-add]').click();
        await panel.locator('[data-exact-dialogue-add]').scrollIntoViewIfNeeded(); assert.equal(await panel.locator('[data-exact-dialogue-add]').isVisible(), true);
        assert.deepEqual(errors, []); console.info('inline-studio-verified', browserType.name(), viewport.width, viewport.height); await page.close();
      }
    } finally { await browser.close(); }
  }
});

test('person authorization uses the visible confirmation and never submits on cancel', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = await mount(page);
    await page.evaluate(() => {
      const fixture = window as unknown as { fixtureReferencePreparationEnabled: boolean; fixtureUseRealWorkspace: boolean; refreshRecovery(): void };
      fixture.fixtureReferencePreparationEnabled = fixture.fixtureUseRealWorkspace = true; fixture.refreshRecovery();
    });
    await page.locator('[data-media-role-add="character"]').click();
    await page.locator('[data-media-settings-dialog="images"] input[type="file"]').setInputFiles({ name: 'local-character.png', mimeType: 'image/png', buffer: Buffer.from('local-image') });
    await page.locator('[data-media-settings-dialog="images"]').waitFor({ state: 'detached' });
    await page.locator('[data-character-ai-gender]').first().selectOption('male');
    const generate = page.locator('[data-media-primary-action]');
    await generate.click();
    const authorization = page.getByRole('dialog', { name: 'Autorisation des personnes', exact: true });
    await authorization.waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => (window as unknown as { studioRequests: unknown[] }).studioRequests.length), 0);
    assert.equal(await page.locator('[data-media-final-authorization]').count(), 0, 'authorization is requested by the generation dialog');
    await authorization.locator('[data-media-authorization-cancel]').click(); await authorization.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => (window as unknown as { studioRequests: unknown[] }).studioRequests.length), 0);
    await generate.click(); await authorization.waitFor({ state: 'visible' });
    await page.screenshot({ path: path.join(output, 'studio-generation-authorization-1440x900.png'), fullPage: true });
    await authorization.locator('[data-media-authorization-confirm]').click();
    await page.waitForFunction(() => (window as unknown as { studioRequests: unknown[] }).studioRequests.length === 1);
    const request = await page.evaluate(() => (window as unknown as { studioRequests: Array<Record<string, unknown>> }).studioRequests[0]);
    assert.equal(request.identityConsent, true); assert.equal(request.requireExplicitCharacterVoiceGender, true);
    assert.equal(await page.evaluate(() => (window as unknown as { networkCalls: number }).networkCalls), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
