import { test, expect, type Page } from '@playwright/test';
import { login } from './helpers/auth';
import { attachRuntimeErrorTracking } from './helpers/runtime';

const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

async function expectContactsShortcut(page: Page) {
  const shortcut = page.getByRole('button', { name: 'Contacts pro', exact: true })
    .and(page.getByTestId('dashboard-contacts-open'));
  await expect(shortcut).toBeVisible({ timeout: 15_000 });
  await expect(shortcut).toBeEnabled();
}

test.describe('authenticated flows', () => {
  test.skip(!email || !password, 'E2E_EMAIL et E2E_PASSWORD sont requis');

  test('user can sign in and reach dashboard', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page, { forceUi: true });

    await expect(page).toHaveURL(/\/dashboard/);

    await expect(
      page.getByText(/Votre cockpit iNrCy|Le Générateur est lancé|Générateur/i).first()
    ).toBeVisible({ timeout: 30_000 });

    await runtime.expectNoErrors();
  });

  test('session survives refresh on dashboard', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page, { forceUi: true });

    await page.reload({ waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

    await expect(
      page.getByText(/Votre cockpit iNrCy|Le Générateur est lancé|Générateur/i).first()
    ).toBeVisible({ timeout: 30_000 });

    await expectContactsShortcut(page);

    await runtime.expectNoErrors();
  });

  test('main dashboard modules render', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page, { forceUi: true });

    const standardModules = page.locator('[data-dashboard-standard-lower-blocks="true"]');
    const premiumModules = page.locator('[data-dashboard-premium-lower-blocks="true"]');

    await expect(
      page.locator(
        '[data-dashboard-standard-lower-blocks="true"], [data-dashboard-premium-lower-blocks="true"]',
      ),
    ).toBeVisible({ timeout: 30_000 });

    await expect(page.getByText(/STATS/i).first()).toBeVisible({ timeout: 15_000 });
    await expectContactsShortcut(page);

    const sites = page.getByRole('group', { name: /^Outils Premium/ }).getByRole('article')
      .filter({ has: page.getByRole('heading', { name: /^Site Web\b/ }) });
    // The local CI server has no Sites rollout. A deployed test account
    // with workspace access can explicitly exercise the open action.
    const sitesAllowed = process.env.E2E_EXPECT_SITE_ACCESS === 'true';
    const openSites = sites.getByRole('button', { name: 'Ouvrir — Site Web', exact: true })
      .and(page.getByTestId('dashboard-sites-open'));
    await expect(openSites).toBeVisible();
    if (sitesAllowed) await expect(openSites).toBeEnabled();
    else await expect(openSites).toBeDisabled();
    await expect(sites.getByText('À venir', { exact: true })).toHaveCount(0);
    await expect(sites.getByText('Nouveau', { exact: true })).toBeVisible();
    const betaInfo = sites.getByRole('button', { name: 'Nouveau — Version bêta', exact: true });
    await expect(betaInfo).toBeEnabled();
    await betaInfo.click();
    await expect(page.getByRole('tooltip')).toContainText('Version bêta');
    await expect(page.getByRole('tooltip')).toContainText('Quelques ajustements seront sans doute nécessaires.');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(openSites).not.toHaveAttribute('data-dashboard-prefetch', /.+/);

    if (await standardModules.isVisible()) {
      await expect(page.getByTestId('standard-booster-publish')).toBeVisible();
      await expect(standardModules.getByRole('button', { name: /^Ouvrir l’agent Stats\b/ })).toBeVisible();
      await expect(page.getByTestId('standard-studio-open')).toBeVisible();
    } else {
      await expect(premiumModules).toBeVisible();
      await expect(page.getByText(/AGENDA|CALENDAR/i).first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('premium-booster-publish')).toBeVisible();
      await expect(page.getByTestId('premium-studio-open')).toBeVisible();
    }

    await runtime.expectNoErrors();
  });
});
