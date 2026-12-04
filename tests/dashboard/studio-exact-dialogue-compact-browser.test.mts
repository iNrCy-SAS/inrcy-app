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

test('Exact rows keep the speaker above full-width words on mobile and compact columns on desktop', async () => {
  for (const browserType of [chromium, webkit]) {
  const browser = await browserType.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 2560, height: 1440 }, { width: 390, height: 844 }, { width: 320, height: 720 }, { width: 375, height: 812 }, { width: 768, height: 1024 }]) {
      const page = await browser.newPage({ viewport }); const errors = await mount(page);
      await page.locator('select[id$="-engine"]').selectOption('kling:720p');
      await page.evaluate(() => {
        const fixture = window as unknown as { fixtureReferencePreparationEnabled: boolean; fixtureVoiceUploadsEnabled: boolean; fixtureStudioInterfaces: Record<string, { handlers: Record<string, { invoke(value: string): void }> }> };
        fixture.fixtureReferencePreparationEnabled = true;
        fixture.fixtureVoiceUploadsEnabled = true;
        fixture.fixtureStudioInterfaces.studio_free_form.handlers.select.invoke(JSON.stringify({ field: 'durationSeconds', value: 16 }));
      });
      await page.locator('[data-video-audio-button]').click();
      const dialog = page.locator('[data-media-settings-dialog="audio"]'); await dialog.waitFor({ state: 'visible' });
      assert.equal(await dialog.locator('[data-voice-row]').count(), 1, 'no photos starts with one offscreen voice');
      assert.equal(await dialog.locator('[data-voice-row="narration"]').count(), 1);
      assert.equal(await dialog.locator('select[id$="-video-speech-mode"]').count(), 0, 'there is no global voice mode menu');
      assert.equal(await dialog.locator('[data-add-voiceover]').count(), 0, 'the default narrator is already present');
      await dialog.locator('.free-mediaSettingsDialogHeader > button').click();
      let photoCount = 0;
      for (const name of ['premiere.png', 'seconde.png']) {
        await page.locator('[data-media-role-add="character"]').click();
        await page.locator('[data-media-settings-dialog="images"] input[type="file"]').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from('synthetic-local-image') });
        await page.locator('[data-media-settings-dialog="images"]').waitFor({ state: 'hidden' });
        await page.locator('[data-video-audio-button]').click(); await dialog.waitFor({ state: 'visible' });
        assert.equal(await dialog.locator('[data-voice-row]').count(), ++photoCount, 'each photo adds its own voice row');
        assert.equal(await dialog.locator('[data-voice-row="narration"]').count(), 0, 'photos do not silently add an offscreen voice');
        await dialog.locator('.free-mediaSettingsDialogHeader > button').click();
      }
      const launcher = page.locator('[data-video-audio-button]');
      const launcherBounds = await launcher.boundingBox();
      assert.ok(launcherBounds && launcherBounds.width >= 130 && launcherBounds.width <= 200 && launcherBounds.height >= 40 && launcherBounds.height <= 48,
        `Settings is a compact readable button, not a full-width strip: ${JSON.stringify(launcherBounds)}`);
      await launcher.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(output, `studio-settings-launcher-${browserType.name()}-${viewport.width}x${viewport.height}.png`), fullPage: true });
      await launcher.click();
      await dialog.waitFor({ state: 'visible' });
      await page.locator('select[id$="-spoken-script-mode"]').selectOption('exact');
      assert.equal(await page.locator('[data-video-audio-button]').count(), 1, 'one Settings launcher owns the complete speech configuration');
      assert.equal(await dialog.locator('[data-exact-dialogue-settings],dialog').count(), 0, 'Exact stays inline without another popup');
      assert.equal(await dialog.locator('[data-voice-row]').count(), 2);
      const emptyBudget = await dialog.locator('[data-exact-dialogue-budget]').innerText(); assert.doesNotMatch(emptyBudget, /0\s*\/\s*0|4[ ,.]?000/); assert.match(emptyBudget, /0\s*\/\s*30 mots/); assert.match(emptyBudget, /0\s*\/\s*300 caractères/);
      await page.evaluate(() => {
        const root = window as unknown as { fixtureStudioInterfaces: Record<string, { handlers: Record<string, { invoke(value: string | null): void }> }> };
        const exact = root.fixtureStudioInterfaces.studio_exact_dialogue.handlers.select;
        exact.invoke(JSON.stringify({ field: 'text', rowIndex: 0, value: 'Les feuilles brillent dans notre jardin.' }));
      });
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.' }]);
      await dialog.locator('[data-exact-dialogue-row] select').first().selectOption({ label: 'Personnage 1' });
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', speaker: 'character', characterIndex: 1 }]);
      await dialog.locator('[data-exact-dialogue-add]').click();
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', speaker: 'character', characterIndex: 1 }, { text: '', speaker: 'character', characterIndex: 1 }]);
      await dialog.locator('[data-exact-dialogue-row] textarea').nth(1).fill('Nous prenons soin de votre maison.');
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', speaker: 'character', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.' }]);
      await dialog.locator('[data-exact-dialogue-row] select').nth(1).selectOption({ label: 'Personnage 2' });
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', speaker: 'character', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.', speaker: 'character', characterIndex: 2 }]);
      const voiceRows = dialog.locator('[data-character-ai-voice]');
      await voiceRows.nth(1).locator('select[data-character-voice-mode]').selectOption('provided');
      assert.equal(await voiceRows.nth(0).locator('select[data-character-voice-mode]').inputValue(), 'ai', 'one voice never changes the other character');
      await voiceRows.nth(1).locator('input[type="file"]').setInputFiles({ name: 'personne-2.wav', mimeType: 'audio/wav', buffer: Buffer.from('local-synthetic-voice') });
      await voiceRows.nth(1).locator('audio').waitFor();
      await voiceRows.nth(1).locator('select[data-character-voice-mode]').selectOption('ai');
      assert.equal(await voiceRows.nth(1).locator('[data-character-ai-gender]').count(), 1);
      await dialog.locator('[data-add-voiceover]').click();
      assert.equal(await dialog.locator('[data-voice-row]').count(), 3, 'an optional offscreen voice is its own third row');
      const exactSelect = dialog.locator('[data-exact-dialogue-row] select').nth(1);
      assert.equal(await exactSelect.locator('option[value="ai_voice"]').count(), 1);
      assert.equal(await exactSelect.locator('option[value="provided_voice"]').count(), 0);
      await exactSelect.selectOption('ai_voice');
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', speaker: 'character', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.', speaker: 'ai_voice' }]);
      if (browserType === chromium && viewport.width === 2560) {
        await voiceRows.nth(1).locator('select[data-character-voice-mode]').selectOption('provided');
        await voiceRows.nth(1).locator('audio').waitFor();
        await dialog.locator('.free-mediaSettingsDialogBody').evaluate(body => { body.scrollTop = 0; });
        await dialog.screenshot({ path: path.join(output, 'studio-settings-mixed-offscreen-2560x1440.png') });
        await voiceRows.nth(1).locator('select[data-character-voice-mode]').selectOption('ai');
      }
      await dialog.locator('select[id$="-video-voice-mode"]').selectOption('provided');
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', speaker: 'character', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.', speaker: 'provided_voice' }]);
      assert.equal(await exactSelect.locator('option[value="ai_voice"]').count(), 0);
      assert.equal(await exactSelect.locator('option[value="provided_voice"]').count(), 1);
      assert.equal(await dialog.locator('[data-character-voice-sample="narration"] input[type="file"]').count(), 1);
      await dialog.locator('select[id$="-video-voice-mode"]').selectOption('ai');
      await dialog.locator('[data-remove-voiceover]').click();
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', speaker: 'character', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.', speaker: 'unassigned' }]);
      assert.equal(await exactSelect.locator('option[value="ai_voice"],option[value="provided_voice"]').count(), 0);
      await exactSelect.selectOption({ label: 'Personnage 2' });
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', speaker: 'character', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.', speaker: 'character', characterIndex: 2 }]);
      await dialog.locator('[data-media-silent]').check(); await dialog.locator('[data-media-silent]').uncheck();
      await waitForCommittedDialogueRows(page, [{ text: 'Les feuilles brillent dans notre jardin.', speaker: 'character', characterIndex: 1 }, { text: 'Nous prenons soin de votre maison.', speaker: 'character', characterIndex: 2 }]);
      const editor = dialog.locator('[data-exact-dialogue-inline]');
      await editor.scrollIntoViewIfNeeded();
      const geometry = await editor.evaluate(element => {
        const bound = element.getBoundingClientRect();
        const list = element.querySelector('ol')!;
        const listBound = list.getBoundingClientRect();
        const audio = element.closest('[data-media-speech-settings]')!, audioBounds = audio.getBoundingClientRect();
        return { colorScheme: getComputedStyle(element.closest('dialog')!).colorScheme, height: bound.height, top: bound.top, bottom: bound.bottom, viewport: innerHeight, overflow: element.scrollWidth > element.clientWidth,
          audioWidth: audioBounds.width, sections: Array.from(audio.querySelectorAll(':scope > section')).map(section => ({ width: section.getBoundingClientRect().width })),
          controlsFit: Array.from(audio.querySelectorAll('select,input[type="text"],textarea')).filter(control => control.getClientRects().length).every(control => {
            const rect = control.getBoundingClientRect(); return rect.width >= 70 && rect.left >= audioBounds.left - 1 && rect.right <= audioBounds.right + 1;
          }),
          controls: Array.from(audio.querySelectorAll('select,input[type="text"],textarea')).filter(control => control.getClientRects().length).map(control => ({
            label: control.getAttribute('aria-label') || control.id, width: control.getBoundingClientRect().width, left: control.getBoundingClientRect().left, right: control.getBoundingClientRect().right,
          })),
          voiceSelectY: Array.from(audio.querySelectorAll('[data-voice-row]')).map(row =>
            [row.querySelector('.free-speechVoiceType select'), row.querySelector('[data-character-ai-gender]'), row.querySelector('[data-character-ai-variant]')]
              .filter((control): control is Element => Boolean(control)).map(control => control.getBoundingClientRect().top)),
          listScroll: list.scrollHeight > list.clientHeight + 1, listTop: listBound.top, listBottom: listBound.bottom,
          rows: Array.from(element.querySelectorAll('[data-exact-dialogue-row]')).map(row => {
            const select = row.querySelector('select')!.getBoundingClientRect(), textarea = row.querySelector('textarea')!.getBoundingClientRect(), heading = row.querySelector('strong')!.getBoundingClientRect();
            return { top: row.getBoundingClientRect().top, bottom: row.getBoundingClientRect().bottom, width: row.getBoundingClientRect().width, selectLeft: select.left, selectBottom: select.bottom, selectWidth: select.width, textTop: textarea.top, textLeft: textarea.left, textWidth: textarea.width, textHeight: textarea.height, headingAbove: heading.bottom <= select.top + 1 };
          }), footerVisible: element.querySelector('footer')!.getBoundingClientRect().bottom <= bound.bottom + 1 };
      });
      assert.equal(geometry.colorScheme, "dark", "native Safari controls must retain readable dark styling"); assert.equal(geometry.overflow, false); assert.equal(geometry.listScroll, false); assert.equal(geometry.footerVisible, true); assert.equal(geometry.rows.length, 2);
      assert.equal(geometry.sections.length, 2);
      assert.equal(geometry.controlsFit, true, `voice and script controls remain readable inside the available dialog width: ${JSON.stringify(geometry.controls)}`);
      if (viewport.width > 760) for (const positions of geometry.voiceSelectY) {
        assert.equal(positions.length, 3);
        assert.ok(Math.max(...positions) - Math.min(...positions) <= 1, `type, gender and style selectors share the same row baseline: ${JSON.stringify(positions)}`);
      }
      for (const section of geometry.sections) assert.ok(Math.abs(section.width - geometry.audioWidth) <= 2,
        `voice and script sections use the complete settings width without an empty right column: ${JSON.stringify(geometry)}`);
      const popup = await dialog.boundingBox(); assert.ok(popup && popup.y >= 0 && popup.y + popup.height <= viewport.height + 1, 'the single popup fits the viewport and scrolls its body');
      for (const row of geometry.rows) {
        assert.ok(row.headingAbove);
        if (viewport.width <= 760) {
          assert.ok(row.textTop >= row.selectBottom, 'mobile puts the words below the speaker');
          assert.ok(row.textWidth >= 200, 'mobile words use the full row width');
          assert.ok(row.textWidth >= row.width - 30, 'mobile words stretch across the complete reply');
          assert.ok(row.textHeight >= 90, 'mobile keeps a readable text block');
        } else {
          assert.ok(row.textLeft >= row.selectLeft + row.selectWidth); assert.ok(row.textHeight >= 68 && row.textHeight <= 80);
          assert.ok(row.textWidth >= row.width * .55, `desktop words fill most of the reply, rather than a narrow column: ${JSON.stringify(row)}`);
        }
        assert.ok(row.top >= geometry.listTop - 1 && row.bottom <= geometry.listBottom + 1, 'each reply and its controls remain inside the single scrollable settings body');
      }
      // Mobile gives the text its own full-width block; desktop keeps compact columns.
      assert.ok(viewport.width <= 760 ? geometry.height <= 760 : geometry.height < 480, `two readable replies stay compact inside the scrolling settings body: ${JSON.stringify(geometry)}`);
      assert.equal(await dialog.locator('textarea').first().getAttribute('maxlength'), null);
      await dialog.locator('textarea').first().fill('x'.repeat(4100)); assert.equal((await dialog.locator('textarea').first().inputValue()).length, 4100);
      assert.equal(await dialog.locator('[data-exact-dialogue-budget]').getAttribute('data-invalid'), 'true');
      await dialog.locator('textarea').first().fill('Les feuilles brillent dans notre jardin.');
      await dialog.locator('.free-mediaSettingsDialogBody').evaluate(body => { body.scrollTop = 0; });
      await page.screenshot({ path: path.join(output, `studio-exact-dialogue-compact-${browserType.name()}-${viewport.width}x${viewport.height}.png`), fullPage: true });
      if ([390, 1440, 2560].includes(viewport.width)) {
        await dialog.screenshot({ path: path.join(output, `studio-settings-width-${browserType.name()}-${viewport.width}x${viewport.height}.png`) });
      }
      for (let index = 0; index < 10; index++) await dialog.locator('[data-exact-dialogue-add]').click();
      const full = await dialog.evaluate(element => {
        const rect = element.getBoundingClientRect(), body = element.querySelector('.free-mediaSettingsDialogBody')!, header = element.querySelector('header')!.getBoundingClientRect();
        return { bodyScrolls: body.scrollHeight > body.clientHeight, headerVisible: header.top >= rect.top && header.bottom <= rect.bottom, inViewport: rect.top >= 0 && rect.bottom <= innerHeight + 1 };
      });
      assert.deepEqual(full, { bodyScrolls: true, headerVisible: true, inViewport: true }, 'long drafts scroll inside the single Settings window while its close header stays visible');
      await dialog.locator('[data-exact-dialogue-add]').scrollIntoViewIfNeeded();
      assert.equal(await dialog.locator('[data-exact-dialogue-add]').isVisible(), true);
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
  }
});
