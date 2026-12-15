import { test, expect } from '@playwright/test';
import { login } from './helpers/auth';
import { attachRuntimeErrorTracking } from './helpers/runtime';
import { expectAccountingPageAccess } from './helpers/accounting';

const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.describe('documents creation pages', () => {
  test.skip(!email || !password, 'E2E_EMAIL et E2E_PASSWORD sont requis');

  test('new devis page enforces accounting permission before showing CRM/client fields', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page);
    if (await expectAccountingPageAccess(page, '/dashboard/devis/new')) {
      await expect(
        page.locator('h1:visible', { hasText: /créer un devis/i }).first()
      ).toBeVisible({ timeout: 20_000 });

      await expect(
        page.getByText(/client|crm/i).first()
      ).toBeVisible({ timeout: 20_000 });
    }

    await runtime.expectNoErrors();
  });

  test('new facture page enforces accounting permission before showing CRM/client fields', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page);
    if (await expectAccountingPageAccess(page, '/dashboard/factures/new')) {
      await expect(
        page.locator('h1:visible', { hasText: /créer une facture/i }).first()
      ).toBeVisible({ timeout: 20_000 });

      await expect(
        page.getByText(/client|crm/i).first()
      ).toBeVisible({ timeout: 20_000 });
    }

    await runtime.expectNoErrors();
  });
});
