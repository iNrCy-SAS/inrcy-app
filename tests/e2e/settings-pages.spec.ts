import { test, expect, type Page } from '@playwright/test';
import { login } from './helpers/auth';
import { attachRuntimeErrorTracking } from './helpers/runtime';

const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

async function expectSettingsPanelUrl(page: Page, panel: string) {
  await expect
    .poll(
      () => {
        const url = new URL(page.url());
        return {
          pathname: url.pathname,
          panel: url.searchParams.get('panel'),
          panelSource: url.searchParams.get('panelSource'),
        };
      },
      { timeout: 30_000 },
    )
    .toEqual({
      pathname: '/dashboard',
      panel,
      panelSource: 'settings',
    });
}

async function expectProfileWorkspaceUrl(
  page: Page,
  tab: 'profile' | 'activity' = 'profile',
) {
  await expect
    .poll(
      () => {
        const url = new URL(page.url());
        return {
          pathname: url.pathname,
          section: url.searchParams.get('section'),
          tab: url.searchParams.get('tab') ?? 'profile',
        };
      },
      { timeout: 30_000 },
    )
    .toEqual({
      pathname: '/dashboard/personnalisation',
      section: 'company',
      tab,
    });
}

test.describe('settings pages', () => {
  test.skip(!email || !password, 'E2E_EMAIL et E2E_PASSWORD sont requis');

  test('profil page loads', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page);
    await page.goto('/dashboard/settings/profil', { waitUntil: 'domcontentloaded' });

    await expectProfileWorkspaceUrl(page);
    await expect(page.locator('#personalization-tab-company[aria-pressed="true"]')).toBeVisible({ timeout: 20_000 });

    await runtime.expectNoErrors();
  });

  test('contact page loads', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page);
    await page.goto('/dashboard/settings/contact', { waitUntil: 'domcontentloaded' });

    await expectSettingsPanelUrl(page, 'contact');
    await expect(page.getByText(/Nous contacter/i).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('a[href="tel:+33631260812"]')).toBeVisible();
    await expect(page.locator('a[href^="https://wa.me/33631260812?text="]')).toBeVisible();

    await runtime.expectNoErrors();
  });

  test('legacy activite page redirects to the unified profile panel', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page);
    await page.goto('/dashboard/settings/activite', { waitUntil: 'domcontentloaded' });

    await expectProfileWorkspaceUrl(page, 'activity');
    await expect(page.locator('#personalization-tab-company[aria-pressed="true"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-ai-memory-tab="activity-foundation"]')).toBeVisible({ timeout: 20_000 });

    await runtime.expectNoErrors();
  });

  test('abonnement settings page loads', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page);
    await page.goto('/dashboard/settings/abonnement', { waitUntil: 'domcontentloaded' });

    await expectSettingsPanelUrl(page, 'abonnement');
    const account = page.getByRole('dialog', { name: 'Mon compte', exact: true });
    await expect(
      account.getByRole('tab', { name: 'Abonnement', exact: true, selected: true })
    ).toBeVisible({ timeout: 20_000 });
    const subscription = account.getByRole('tabpanel', { name: 'Abonnement', exact: true });
    await expect(subscription).toBeVisible();
    for (const name of ['iNrCy Basique', 'iNrCy Standard', 'iNrCy Premium']) {
      await expect(
        subscription.getByRole('heading', { name, exact: true })
      ).toBeVisible({ timeout: 20_000 });
    }

    await runtime.expectNoErrors();
  });
});
