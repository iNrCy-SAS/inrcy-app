import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { chromium, webkit, type Page } from "@playwright/test";
import { fixture, html, ROOT } from "./personalization-browser-fixture.mts";

type Fixture = Window & { hostExits: number; exitChoice: string; navigationCalls: string[]; confirmations: unknown[] };
const origin = "https://booster.fixture.invalid";

async function setup(page: Page, destination: string, embedded: boolean) {
  const errors: string[] = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(error.message));
  // This fixture checks navigation and draft retention, not the continuously
  // animated DNA preview. Keep its rendering out of WebKit's click sampling.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/*", route => {
    if (route.request().resourceType() === "document") return route.fulfill({ contentType: "text/html", body: html });
    if (route.request().url() === origin + "/icons/business-dna.svg") {
      return route.fulfill({ contentType: "image/svg+xml", body: readFileSync(path.join(ROOT, "public/icons/business-dna.svg")) });
    }
    return route.abort();
  });
  await page.goto(origin + destination);
  await page.addScriptTag({ content: "window.mountPersonalizationOverlay=" + embedded + ";\n" + fixture });
  return errors;
}

for (const engine of [chromium, webkit]) {
  test(engine.name() + " keeps the draft intact through personalization, dirty exit, Escape and Back", { timeout: 50000 }, async () => {
    const browser = await engine.launch({ headless: true });
    try {
      for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        const page = await browser.newPage({ viewport });
        const destination = "/dashboard?publish=draft&section=company";
        const errors = await setup(page, destination, true);
        const draft = page.locator("#draft");
        const trigger = page.locator("#personalize");
        const overlay = page.locator("[data-personalization-overlay]");
        const text = "Une publication en attente";
        await draft.fill(text);
        await trigger.press("Enter");
        await page.locator("#personalization-tab-communication[aria-pressed=true]").waitFor();
        await page.locator("[data-ai-parameters-grid]").waitFor();
        const overflow = await overlay.evaluate(node => node.scrollWidth - node.clientWidth);
        assert.ok(overflow <= 1, "The communication panel fits the viewport");
        const output = process.env.PERSONALIZATION_CAPTURE;
        if (output) {
          mkdirSync(output, { recursive: true });
          await page.screenshot({ path: path.join(output, engine.name() + "-communication-" + viewport.width + ".png") });
        }
        await page.locator("#personalization-tab-analysis").click();
        await overlay.locator("#personalization-tab-analysis[aria-pressed=true]").waitFor();
        await overlay.locator('[data-ai-memory-active-tab="analysis"] [data-business-dna-channel-analysis]').waitFor();
        await page.locator("#personalization-tab-company").click();
        await overlay.locator("#personalization-tab-company[aria-pressed=true]").waitFor();
        await overlay.locator('[data-ai-memory-active-tab="profile"]').waitFor();
        const organization = page.locator('[data-profile-form-grid] input[autocomplete="organization"]');
        await organization.fill("Atelier en cours");
        assert.equal(page.url(), origin + destination);
        const close = overlay.getByRole("button", { name: "Retour à Booster" });
        await close.click();
        await page.waitForFunction(() => (window as unknown as Fixture).confirmations.length > 0);
        assert.equal(await organization.inputValue(), "Atelier en cours");
        await page.evaluate(() => { (window as unknown as Fixture).exitChoice = "discard"; });
        await close.click();
        await overlay.waitFor({ state: "detached" });
        assert.equal(await draft.inputValue(), text);
        assert.equal(await page.evaluate(() => document.activeElement?.id), "personalize");
        await trigger.click();
        await page.locator("#personalization-tab-communication").waitFor();
        await page.keyboard.press("Escape");
        await overlay.waitFor({ state: "detached" });
        await trigger.click();
        await page.locator("#personalization-tab-communication").waitFor();
        await page.evaluate(() => window.history.back());
        await overlay.waitFor({ state: "detached" });
        assert.equal(await page.evaluate(() => (window as unknown as Fixture).hostExits), 0);
        assert.deepEqual(await page.evaluate(() => (window as unknown as Fixture).navigationCalls), []);
        assert.equal(page.url(), origin + destination);
        assert.equal(await draft.inputValue(), text);
        assert.deepEqual(errors, []);
        await page.close();
      }
    } finally { await browser.close(); }
  });
}

test("company links open the right detail tab", async () => {
  const browser = await chromium.launch();
  try {
    for (const tab of ["profile", "activity", "audience", "local", "identity"]) {
      const page = await browser.newPage();
      const errors = await setup(page, "/dashboard/personnalisation?section=company&tab=" + tab, false);
      await page.locator("[data-subsection=" + tab + "][aria-pressed=true]").waitFor();
      await page.locator("[data-ai-memory-active-tab=" + tab + "]").waitFor({ state: "attached" });
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
