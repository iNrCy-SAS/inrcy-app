import type { Page } from '@playwright/test';

const installations = new WeakMap<Page, Promise<void>>();

function configuredEnvelopeEndpoint() {
  try {
    const dsn = new URL(process.env.NEXT_PUBLIC_SENTRY_DSN || '');
    if (!['http:', 'https:'].includes(dsn.protocol) || !dsn.username || dsn.search || dsn.hash) return null;
    const segments = dsn.pathname.split('/').filter(Boolean);
    const project = segments.pop();
    if (!project || !/^\d+$/.test(project)) return null;
    const prefix = segments.length ? `/${segments.join('/')}` : '';
    return { origin: dsn.origin, pathname: `${prefix}/api/${project}/envelope/` };
  } catch {
    return null;
  }
}

/** Keep synthetic browser traffic out of the configured production Sentry quota. */
export async function isolateSentryTelemetry(page: Page) {
  const pending = installations.get(page);
  if (pending) return await pending;
  const endpoint = configuredEnvelopeEndpoint();
  if (!endpoint) return;

  const installation = page.route(
    (url) => url.origin === endpoint.origin && url.pathname === endpoint.pathname,
    async (route) => {
      if (route.request().method() !== 'POST') return await route.fallback();
      await route.fulfill({
        status: 204,
        headers: { 'access-control-allow-origin': '*' },
      });
    },
  );
  installations.set(page, installation);
  try {
    await installation;
  } catch (error) {
    installations.delete(page);
    throw error;
  }
}
