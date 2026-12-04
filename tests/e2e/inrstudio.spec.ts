import { test, expect, type Page } from '@playwright/test';
import { login } from './helpers/auth';
import { attachRuntimeErrorTracking } from './helpers/runtime';

const hasCredentials = Boolean(process.env.E2E_EMAIL && process.env.E2E_PASSWORD);

/** Real authenticated page and React controls; media billing/provider requests never leave the browser. */
async function openStudio(page: Page, holdGeneration = false) {
  const accountId = '10000000-0000-4000-8000-000000000099';
  const credits = { unit: 'credit', limit: 1000, used: 0, reserved: 0, remaining: 1000 };
  let submissions = 0;
  let memoryReads = 0;
  let submittedBody: Record<string, unknown> | null = null;
  let releaseGeneration: () => void = () => {};
  const completion = new Promise<void>(resolve => { releaseGeneration = resolve; });
  await page.route('**/api/media-generation/quota', route => route.fulfill({
    json: { quota: {
      accountId, edition: 'premium', unlimited: false,
      periodStart: null, resetAt: null, studioEnabled: true, creditsReady: true,
      videoLongFormPremiumRequired: false, videoMaxDurationSeconds: 30,
      videoAllowedDurationsSeconds: Array.from({ length: 27 }, (_, index) => index + 4),
      credits, image: { ...credits, unit: 'item' }, video: { ...credits, unit: 'second' },
    } },
  }));
  await page.route('**/api/media-generation/references', async route => {
    expect(route.request().method()).toBe('GET');
    expect(route.request().headers()['x-inrcy-account-id']).toBe(accountId);
    memoryReads += 1;
    await route.fulfill({
      headers: { 'Cache-Control': 'private, no-store' },
      json: { ok: true, accountId, memory: null, media: [], unavailableMediaIds: [] },
    });
  });
  await page.route('**/api/media-generation/quote', route => {
    const request = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ json: { quote: {
      totalCredits: 100, tariffVersion: 'e2e-no-billing', quoteId: 'e2e-no-provider-quote',
      modelLabel: 'Contrôle navigateur', engine: request.videoEngine || request.imageEngine,
      durationSeconds: request.durationSeconds || null, resolution: request.videoResolution || null, breakdown: [],
    }, credits: { remaining: 1000 } } });
  });
  await page.route('**/api/media-generation/generate', async route => {
    submissions += 1;
    submittedBody = route.request().postDataJSON() as Record<string, unknown>;
    if (holdGeneration) await completion;
    await route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: JSON.stringify({
      type: 'result', status: 400, payload: {
        ok: false, code: 'AI_MEDIA_INVALID_REQUEST', error: 'Contrôle navigateur terminé sans appel fournisseur.',
      },
    }) + '\n' });
  });
  await page.route('**/api/media-generation/status?**', route => route.fulfill({
    json: { ok: true, status: 'failed', code: 'AI_MEDIA_INVALID_REQUEST', error: 'Contrôle navigateur sans génération.' },
  }));
  await login(page);
  await page.goto('/dashboard/generer-media', { waitUntil: 'domcontentloaded' });
  const studio = page.getByRole('dialog', { name: 'Générer un média', exact: true });
  await expect(studio).toBeVisible();
  await studio.getByRole('radio', { name: 'Vidéo', exact: true }).check();
  const video = studio.locator('[data-creation-mode="free"][data-media-kind="video"][data-view="editor"]:visible');
  await expect(video).toHaveCount(1);
  await expect(video.locator('[data-video-audio-button]')).toBeVisible();
  await expect(video.locator('[data-video-script-button]')).toBeVisible();
  return { studio, video, releaseGeneration, submissionCount: () => submissions, submittedBody: () => submittedBody, memoryReadCount: () => memoryReads };
}

test.describe('iNrStudio creation controls without supplier billing', () => {
  test.skip(!hasCredentials, 'E2E_EMAIL et E2E_PASSWORD sont requis');

  test('two launchers share one voice and script dialog while preserving chronological Exact words', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);
    const { studio, submissionCount } = await openStudio(page);
    await studio.locator('[data-video-audio-button]').click();
    const settings = page.locator('[data-media-settings-dialog="audio"]');
    await expect(settings).toBeVisible();
    await expect(settings.getByRole('combobox', { name: 'Mode de parole', exact: true })).toHaveCount(0);
    await expect(settings.locator('[data-voice-row="narration"]')).toHaveCount(1);
    await expect(settings.locator('[data-add-voiceover]')).toHaveCount(0);
    await expect(settings.locator('[data-character-ai-gender="narration"]')).toBeVisible();
    await expect(settings.locator('[data-character-ai-variant="narration"]')).toBeVisible();
    await settings.locator('[data-media-speech-tab="script"]').click();
    await expect(settings.locator('select[id$="-spoken-script-mode"]')).toHaveValue('automatic');
    await settings.getByRole('combobox', { name: 'Paroles automatiques / Paroles exactes', exact: true }).selectOption('exact');
    await expect(settings.locator('[data-exact-dialogue-inline]')).toBeVisible();
    await expect(settings.getByRole('dialog')).toHaveCount(0);
    await expect(settings.locator('[data-exact-dialogue-settings]')).toHaveCount(0);
    const bounds = await settings.boundingBox();
    expect(bounds).not.toBeNull();
    const viewport = page.viewportSize();
    if (viewport) expect(bounds!.width).toBeLessThanOrEqual(viewport.width);
    await expect(settings.getByRole('combobox', { name: 'Paroles automatiques / Paroles exactes', exact: true })).toHaveValue('exact');
    const closeSettings = settings.locator(':scope > header > button');
    await expect(closeSettings).toHaveCount(1);
    await closeSettings.click();
    await expect(settings).toBeHidden();
    await studio.locator('[data-video-script-button]').click();
    await expect(settings.locator('[data-media-speech-tab="script"]')).toHaveAttribute('aria-selected', 'true');
    await expect(settings.getByRole('combobox', { name: 'Paroles automatiques / Paroles exactes', exact: true })).toHaveValue('exact');
    expect(submissionCount()).toBe(0);
    await runtime.expectNoErrors();
  });

  test('automatic durations have no montage duplicates and exclude retired engines', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);
    const { studio, submissionCount } = await openStudio(page);
    const engine = studio.getByRole('combobox', { name: 'Moteur et qualité', exact: true });
    await expect(engine.locator('option[value^="wan3:"]')).toHaveCount(0);
    await expect(engine.locator('option[value^="minimax-h3:"]')).toHaveCount(0);
    for (const retainedEngine of ['wan-flash', 'wan27']) {
      await expect(engine.locator(`option[value^="${retainedEngine}:"]`)).toHaveCount(2);
    }
    await engine.selectOption('grok-lite:720p');
    const duration = studio.getByRole('combobox', { name: 'Durée', exact: true });
    const labels = await duration.locator('option').allTextContents();
    expect(labels.length).toBeGreaterThan(0);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.every(label => !/sc[eè]ne|continuit[eé]|montage/i.test(label))).toBe(true);
    await duration.selectOption({ label: '30 secondes' });
    await expect(duration.locator('option:checked')).toHaveText('30 secondes');
    expect(submissionCount()).toBe(0);
    await runtime.expectNoErrors();
  });

  test('a person photo waits for explicit generation authorization and cancellation sends nothing', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);
    const controls = await openStudio(page);
    await controls.video.getByRole('textbox', { name: 'Consignes visuelles', exact: true })
      .fill('Un personnage présente calmement un jardin lumineux.');
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 512;
      const context = canvas.getContext('2d')!; context.fillStyle = '#4080c0'; context.fillRect(0, 0, 512, 512);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await controls.video.locator('[data-media-role-add="character"]').click();
    const images = page.locator('[data-media-settings-dialog="images"]');
    await images.locator('input[type="file"]').setInputFiles({ name: 'local-character.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await expect(images).toBeHidden();
    const settings = page.locator('[data-media-settings-dialog="audio"]');
    await controls.video.locator('[data-video-audio-button]').click();
    const row = settings.locator('[data-character-ai-voice]');
    await expect(row).toHaveCount(1);
    await expect(row.locator('[data-character-ai-gender]')).toHaveValue('');
    const generate = controls.video.locator('[data-media-primary-action]');
    await expect(generate).toBeDisabled();
    await row.locator('[data-character-ai-gender]').selectOption('male');
    const closeSettings = settings.locator(':scope > header > button');
    await expect(closeSettings).toHaveCount(1);
    await closeSettings.click();
    await expect(generate).toBeEnabled();
    await generate.click();
    const authorization = page.getByRole('dialog', { name: 'Autorisation des personnes', exact: true });
    await expect(authorization).toBeVisible(); expect(controls.submissionCount()).toBe(0);
    await authorization.getByRole('button', { name: 'Annuler', exact: true }).click();
    await expect(authorization).toBeHidden(); expect(controls.submissionCount()).toBe(0);
    await generate.click(); await expect(authorization).toBeVisible();
    await authorization.getByRole('button', { name: 'J’autorise et je génère', exact: true }).click();
    await expect.poll(controls.submissionCount).toBe(1);
    expect(controls.submittedBody()).toMatchObject({ creationMode: 'free', requireExplicitCharacterVoiceGender: true, identityConsent: true });
    await runtime.expectNoErrors();
  });

  test('a pending video keeps an advancing estimated percentage and submits independent clips once', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);
    const controls = await openStudio(page, true);
    try {
      await expect.poll(controls.memoryReadCount).toBeGreaterThan(0);
      await controls.studio.getByRole('combobox', { name: 'Moteur et qualité', exact: true }).selectOption('grok-lite:720p');
      await controls.studio.getByRole('combobox', { name: 'Durée', exact: true }).selectOption({ label: '30 secondes' });
      await controls.studio.getByRole('textbox', { name: 'Consignes visuelles', exact: true }).fill('Une allée de jardin au soleil du matin. Mouvement de caméra lent, aucun texte dans l’image.');
      const authorization = controls.studio.locator('[data-media-final-authorization] input[type="checkbox"]');
      if (await authorization.count()) await authorization.check();
      const generate = controls.studio.getByRole('button', { name: 'Générer une vidéo', exact: true });
      await expect(generate).toBeEnabled();
      await generate.click();
      const percentage = controls.studio.locator('[data-media-creation-stage="progress"]').getByText(/^≈\s*\d+\s*%$/);
      await expect(percentage).toBeVisible();
      const initial = Number((await percentage.innerText()).match(/\d+/)![0]);
      await expect.poll(async () => Number((await percentage.innerText()).match(/\d+/)![0])).toBeGreaterThan(initial);
      expect(Number((await percentage.innerText()).match(/\d+/)![0])).toBeLessThanOrEqual(94);
      await expect.poll(controls.submissionCount).toBe(1);
      expect(controls.submittedBody()).toMatchObject({ creationMode: 'free', videoEngine: 'grok-lite', durationSeconds: 30, connectScenes: false });
    } finally {
      controls.releaseGeneration();
    }
    await expect(controls.studio.getByRole('button', { name: 'Générer une vidéo', exact: true })).toBeVisible();
    expect(controls.submissionCount()).toBe(1);
    await runtime.expectNoErrors();
  });
});
