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

test('two Studio launchers open one compact voice and script dialog without duplicating photos or changing words', { timeout: 240_000 }, async () => {
  const script = 'Commencez par retirer les meubles et les objets inutiles. Vous retrouverez de l’espace sans dépenser un euro. Même votre aspirateur vous dira merci !';
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch({ headless: true });
    try { for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport }), errors = await mount(page);
      await page.evaluate(() => { const f = window as unknown as { fixtureReferencePreparationEnabled: boolean; fixtureVoiceUploadsEnabled: boolean; fixtureUseRealWorkspace: boolean; refreshRecovery(): void }; f.fixtureReferencePreparationEnabled = f.fixtureVoiceUploadsEnabled = f.fixtureUseRealWorkspace = true; f.refreshRecovery(); });
      await page.locator('select[id$="-engine"]').selectOption('kling:720p');
      assert.equal(await page.locator('select[id$="-engine"]').inputValue(), 'kling:720p');
      // The former presenter treated duration as advisory; Omni needs enough
      // time for these unchanged 24 words (plus the second character's turn).
      await page.getByRole('combobox', { name: 'Durée', exact: true }).selectOption({ label: '15 secondes' });
      const voicesButton = page.locator('[data-video-audio-button]'), scriptButton = page.locator('[data-video-script-button]');
      assert.equal(await voicesButton.count(), 1); assert.equal(await scriptButton.count(), 1); assert.equal(await page.locator('[data-video-speech-inline]').count(), 0);
      for (const button of [voicesButton, scriptButton]) { const b = await button.boundingBox(); assert.ok(b && b.width >= 70 && b.width <= 180 && b.height >= 36 && b.height <= 44); }
      const dialog = page.locator('[data-media-settings-dialog="audio"]');
      const close = async () => { await dialog.locator('.free-mediaSettingsDialogHeader > button').click(); await dialog.waitFor({ state: 'detached' }); };
      const tab = (section: string) => dialog.locator(`[data-media-speech-tab="${section}"]`);
      await voicesButton.click(); await dialog.waitFor(); assert.equal(await tab('voices').getAttribute('aria-selected'), 'true'); assert.equal(await dialog.locator('[data-voice-row="narration"]').count(), 1); await close();
      for (const name of ['premiere.png', 'seconde.png']) {
        await page.locator('[data-media-role-add="character"]').click(); await page.locator('[data-media-settings-dialog="images"] input[type="file"]').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from('local-image') });
        await page.locator('[data-media-settings-dialog="images"]').waitFor({ state: 'detached' });
      }
      assert.equal(await page.locator('[data-media-reference-thumbnails] [data-media-reference-open]').count(), 2); assert.equal(await page.locator('[data-character-ai-voice]').count(), 0);
      await page.locator('textarea[id$="-prompt"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(output, `studio-two-launchers-${browserType.name()}-${viewport.width}.png`), fullPage: true });
      await voicesButton.click(); await dialog.waitFor(); const voices = dialog.locator('[data-character-ai-voice]');
      await voices.first().locator('[data-character-ai-gender]').selectOption('male'); await voices.nth(1).locator('[data-character-ai-gender]').selectOption('female');
      const geometry = await dialog.evaluate(element => {
        const r = element.getBoundingClientRect(), panel = element.querySelector('[role="tabpanel"]')!;
        return { width: r.width, height: r.height, top: r.top, bottom: r.bottom, panelWidth: panel.getBoundingClientRect().width, overflow: element.scrollWidth > element.clientWidth + 1,
          rows: Array.from(element.querySelectorAll('[data-voice-row]')).map(row => row.getBoundingClientRect().height),
          fields: Array.from(element.querySelector('[data-character-ai-voice]')!.querySelectorAll('select')).map(field => ({ y: field.getBoundingClientRect().top, height: field.getBoundingClientRect().height })),
          photos: Array.from(element.querySelectorAll('.free-speechPersonPhoto')).map(photo => ({ width: photo.getBoundingClientRect().width, height: photo.getBoundingClientRect().height })) };
      });
      assert.equal(geometry.overflow, false); assert.ok(geometry.top >= 0 && geometry.bottom <= viewport.height + 1); assert.ok(geometry.height <= viewport.height * .85 + 2);
      for (const photo of geometry.photos) assert.deepEqual(photo, { width: 32, height: 36 });
      for (const field of geometry.fields) assert.ok(field.height >= 36 && field.height <= 38);
      if (geometry.panelWidth >= 500) { assert.ok(Math.max(...geometry.fields.map(f => f.y)) - Math.min(...geometry.fields.map(f => f.y)) <= 1); assert.ok(geometry.rows[0] < 100); assert.ok(geometry.rows.at(-1)! <= 55); }
      await dialog.screenshot({ path: path.join(output, `studio-voice-tab-${browserType.name()}-${viewport.width}.png`) });
      await voices.nth(1).locator('select[data-character-voice-mode]').selectOption('provided'); await voices.nth(1).locator('input[type="file"]').setInputFiles({ name: 'second.wav', mimeType: 'audio/wav', buffer: Buffer.from('local-vocal') }); await voices.nth(1).locator('audio').waitFor();
      assert.equal(await voices.first().locator('select[data-character-voice-mode]').inputValue(), 'ai');
      await tab('script').click(); assert.equal(await dialog.locator('[data-character-ai-voice]').count(), 0);
      const mode = dialog.locator('select[id$="-spoken-script-mode"]'); assert.equal(await mode.inputValue(), 'automatic'); await mode.selectOption('exact');
      const words = dialog.locator('[data-exact-dialogue-row] textarea'), speaker = dialog.locator('[data-exact-dialogue-row] select');
      await words.first().fill(script); await speaker.first().selectOption({ label: 'Personnage 1' }); await waitForCommittedDialogueRows(page, [{ text: script, characterIndex: 1 }]);
      assert.equal(await dialog.locator('[data-exact-dialogue-budget]').getAttribute('data-invalid'), null); assert.equal((await dialog.locator('[data-exact-dialogue-budget]').innerText()).trim(), '15 s · Kling 4.0 Omni\n24 / 28 mots · 149 / 280 caractères');
      await tab('voices').click(); assert.equal(await voices.nth(1).locator('select[data-character-voice-mode]').inputValue(), 'provided'); assert.equal(await voices.nth(1).locator('audio').count(), 1);
      await tab('script').click(); assert.equal(await words.first().inputValue(), script);
      await dialog.locator('[data-exact-dialogue-add]').click(); await words.nth(1).fill('Merci.'); await speaker.nth(1).selectOption({ label: 'Personnage 2' });
      await waitForCommittedDialogueRows(page, [{ text: script, characterIndex: 1 }, { text: 'Merci.', characterIndex: 2 }]);
      await dialog.locator('[data-media-silent]').check(); assert.equal(await mode.inputValue(), 'exact'); assert.equal(await mode.isDisabled(), true); await dialog.locator('[data-media-silent]').uncheck(); assert.equal(await words.first().inputValue(), script);
      const row = await dialog.locator('[data-exact-dialogue-row]').first().evaluate(element => { const select = element.querySelector('select')!.getBoundingClientRect(), textarea = element.querySelector('textarea')!.getBoundingClientRect(); return { selectBottom: select.bottom, textTop: textarea.top, textHeight: textarea.height, width: element.getBoundingClientRect().width, textWidth: textarea.width }; });
      assert.ok(row.textTop >= row.selectBottom); assert.ok(row.textHeight >= 72 && row.textHeight <= 80); assert.ok(row.textWidth >= row.width - 22);
      await dialog.locator('.free-mediaSettingsDialogBody').evaluate(element => { element.scrollTop = 0; }); await dialog.screenshot({ path: path.join(output, `studio-script-tab-${browserType.name()}-${viewport.width}.png`) });
      await close(); await scriptButton.click(); assert.equal(await tab('script').getAttribute('aria-selected'), 'true'); assert.equal(await mode.inputValue(), 'exact'); assert.equal(await words.first().inputValue(), script); await close();
      assert.equal(await page.locator('[data-media-reference-thumbnails] [data-media-reference-open]').count(), 2); assert.equal(await page.evaluate(() => (window as unknown as { studioRequests: unknown[] }).studioRequests.length), 0);
      assert.deepEqual(errors, []); console.info('voice-script-dialog', browserType.name(), viewport.width, JSON.stringify(geometry)); await page.close();
    } } finally { await browser.close(); }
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
    await page.locator('[data-video-audio-button]').click();
    await page.locator('[data-character-ai-gender]').first().selectOption('male');
    await page.locator('[data-media-settings-dialog=audio] .free-mediaSettingsDialogHeader > button').click();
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
