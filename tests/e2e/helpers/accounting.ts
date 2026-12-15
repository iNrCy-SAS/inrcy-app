import { expect, type Page } from '@playwright/test';

export function readExpectedAccountingAccess(value: string | undefined): boolean {
  if (value === undefined) return false;
  const flag = value.trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  throw new Error('E2E_EXPECT_ACCOUNTING_ACCESS doit valoir true ou false');
}

// The regular E2E account has no accounting grant. Set true only when the
// configured test account already has an explicit accounting authorization.
const expectedAccountingAccess = readExpectedAccountingAccess(process.env.E2E_EXPECT_ACCOUNTING_ACCESS);

type AccountingPage = '/dashboard/devis' | '/dashboard/devis/new' | '/dashboard/factures' | '/dashboard/factures/new';

/** Assert the configured permission; never infer or change it from a response. */
export async function expectAccountingPageAccess(page: Page, path: AccountingPage): Promise<boolean> {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(
    url => url.pathname === (expectedAccountingAccess ? path : '/dashboard'),
    { timeout: 30_000 },
  );
  if (expectedAccountingAccess) return true;

  // Both editors read this endpoint. Page.request shares the authenticated
  // browser cookies; this GET cannot create or finalize a client document.
  const response = await page.request.get('/api/documents/settings', {
    headers: { accept: 'application/json' },
    failOnStatusCode: false,
  });
  expect(response.status()).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'ACCOUNTING_ACCESS_REQUIRED' });
  return false;
}
