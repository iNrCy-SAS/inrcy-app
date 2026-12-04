import type { Page } from "@playwright/test";

/** Keep one native input's animation from satisfying the next input's check. */
export async function waitForNativeScrollRest(page: Page) {
  await page.evaluate(async () => {
    const positions = () => [window.scrollY, ...[...document.querySelectorAll<HTMLElement>("*")]
      .map(element => element.scrollTop)].join(",");
    const started = performance.now();
    let previous = positions(), stableSince = started;
    while (performance.now() - started < 3000) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const current = positions(), now = performance.now();
      if (current !== previous) { previous = current; stableSince = now; }
      if (now - stableSince >= 150) return;
    }
    throw new Error("Native scrolling did not settle before the next input");
  });
}
