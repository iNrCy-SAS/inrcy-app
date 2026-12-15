import { test, expect } from '@playwright/test';
import { login } from './helpers/auth';
import { attachRuntimeErrorTracking } from './helpers/runtime';
import { expectAccountingPageAccess } from './helpers/accounting';

const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.describe('facture creation flow', () => {
  test.skip(!email || !password, 'E2E_EMAIL et E2E_PASSWORD requis');

  test('facture editor respects the configured accounting permission', async ({ page }) => {
    const runtime = attachRuntimeErrorTracking(page);

    await login(page);
    if (await expectAccountingPageAccess(page, '/dashboard/factures/new')) {
      await expect(
        page.getByText(/client|montant|tva|total/i).first()
      ).toBeVisible({ timeout: 15000 });
    }

    await runtime.expectNoErrors();
  });
});
