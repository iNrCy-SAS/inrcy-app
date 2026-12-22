import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";
import { basicGateFixture, type BasicFixtureOptions } from "./basic-gate-browser-fixture.mts";

type FetchRecord = { url: string; method: string; body: unknown; settled: boolean; credentials: string; cache: string };
type FixtureWindow = Window & { requests: FetchRecord[]; reply(index: number, body: unknown, status?: number): void };
const auth = JSON.parse(readFileSync(new URL("../../messages/fr-FR/auth.json", import.meta.url), "utf8")).directSignup;
const STATUS = "/api/auth/direct-signup/status", BILLING = "/api/billing/checkout";

async function fixture(browser: Browser, options: BasicFixtureOptions & { mobile?: boolean } = {}) {
  const page = await browser.newPage({ viewport: options.mobile ? { width: 390, height: 844 } : { width: 1200, height: 1000 } });
  const errors: string[] = [], routes: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url()); routes.push(url.href);
    // The second dashboard load models the server removing the gate only after payment.
    return route.fulfill({ contentType: "text/html", body: basicGateFixture({ ...options, locked: routes.length === 1 ? options.locked : false }) });
  });
  await page.goto("https://app.example.invalid/dashboard" + (options.checkout ? "?checkout=" + options.checkout : options.panel ? "?panel=" + options.panel : ""));
  return { page, errors, routes };
}
async function pending(page: Page, url: string) {
  await page.waitForFunction(path => (window as unknown as FixtureWindow).requests.some(request => request.url === path && !request.settled), url);
  return page.evaluate(path => (window as unknown as FixtureWindow).requests.findIndex(request => request.url === path && !request.settled), url);
}
async function reply(page: Page, url: string, body: unknown, status = 200) {
  const index = await pending(page, url);
  await page.evaluate(({ index, body, status }) => (window as unknown as FixtureWindow).reply(index, body, status), { index, body, status });
  return index;
}
async function choose(page: Page) {
  await reply(page, STATUS, { directSignup: true, paid: false, status: "incomplete", plan: "Basic" });
  await page.getByRole("button", { name: /^Continuer vers Stripe/ }).waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-basic-subscription] footer button')?.disabled);
}
const billingRequests = (page: Page) => page.evaluate(path => (window as unknown as FixtureWindow).requests.filter(request => request.url === path), BILLING);
async function clickBusinessTool(page: Page) {
  const bounds = await page.getByRole("button", { name: "Publier", includeHidden: true }).boundingBox();
  assert.ok(bounds); await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
}

test("Basic opens over the dashboard on mobile with no other offers or automatic payment", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const f = await fixture(browser, { mobile: true }); await choose(f.page);
    const dialog = f.page.locator("dialog[open]");
    assert.match(await dialog.innerText(), /Activez iNrCy Basique/);
    assert.match(await dialog.innerText(), /29[^0-9]*€/);
    assert.equal(await dialog.getByText("Sans engagement", { exact: true }).isVisible(), true);
    assert.doesNotMatch(await dialog.innerText(), /Premium|Standard/);
    assert.equal(await f.page.getByRole("radio").count(), 0);
    assert.equal((await billingRequests(f.page)).length, 0);
    const bounds = await dialog.boundingBox(); assert.ok(bounds && bounds.width <= 390 && bounds.x >= 0);
    assert.match(await dialog.evaluate(node => getComputedStyle(node).backgroundImage), /linear-gradient\(145deg/);
    assert.ok(await f.page.evaluate(() => document.documentElement.scrollWidth <= 390));
    await dialog.locator("details").first().locator("summary").click();
    assert.match(await dialog.innerText(), /Publication sur 11 canaux/);
    const music = dialog.getByRole("row", { name: /^Musique / });
    assert.match(await music.innerText(), /30 morceaux iNrCy et mode Auto.+Epidemic Sound, sans écoute ni utilisation/u);
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
    await dialog.locator("footer details summary").click();
    assert.match(await dialog.innerText(), /Sans période d’essai\. Premier paiement aujourd’hui/);
    assert.equal(await dialog.getByRole("link", { name: "Conditions d’abonnement" }).getAttribute("href"), "https://inrcy.com/basique/conditions/");
    assert.deepEqual(f.errors, []);
  } finally { await browser.close(); }
});

test("closing Basic never executes a business action; every click reopens it and keyboard cannot focus the tools", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const f = await fixture(browser); await choose(f.page);
    for (let attempt = 0; attempt < 2; attempt++) {
      await f.page.locator("dialog[open]").getByRole("button", { name: "Fermer", exact: true }).click();
      assert.equal(await f.page.locator("dialog[open]").count(), 0);
      assert.equal(await f.page.getByRole("button", { name: "Publier", includeHidden: true }).evaluate(node => (node as HTMLElement).inert), true);
      await clickBusinessTool(f.page);
      await f.page.locator("dialog[open]").waitFor(); await choose(f.page);
      assert.match(await f.page.locator("#fixture-executions").innerText(), /: 0$/);
    }
    await f.page.keyboard.press("Escape");
    assert.equal(await f.page.getByTestId("basic-dashboard-activation").evaluate(node => document.activeElement === node), true);
    await f.page.keyboard.press("Tab");
    assert.equal(await f.page.evaluate(() => Boolean(document.activeElement?.closest(".fixture-tools"))), false);
    assert.equal((await billingRequests(f.page)).length, 0); assert.deepEqual(f.errors, []);
  } finally { await browser.close(); }
});

test("Mon compte keeps password and Basic subscription accessible through a portal, while the assistant remains locked", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const f = await fixture(browser); await choose(f.page);
    await f.page.locator("dialog[open]").getByRole("button", { name: "Fermer", exact: true }).click();
    await f.page.getByRole("button", { name: "Mon compte", exact: true }).click();
    const account = f.page.getByRole("dialog", { name: "Mon compte", exact: true }); await account.waitFor();
    assert.deepEqual(await account.getByRole("tab").allTextContents(), ["Compte", "Abonnement"]);
    await account.getByLabel("Mot de passe", { exact: true }).fill("Synthetic-fixture-only");
    await account.getByRole("button", { name: "Modifier le mot de passe" }).click();
    assert.match(await account.locator("#fixture-password-updates").innerText(), /: 1$/);
    assert.equal(await f.page.locator("dialog[open]").count(), 0);
    await account.getByRole("tab", { name: "Abonnement", exact: true }).click(); await choose(f.page);
    const inline = account.locator("[data-basic-subscription]");
    assert.match(await inline.innerText(), /29[^0-9]*€/); assert.doesNotMatch(await inline.innerText(), /Standard|Premium/);
    await account.getByRole("button", { name: "Assistant métier" }).click();
    const modal = f.page.locator("dialog[open]"); await modal.waitFor();
    await f.page.keyboard.press("Tab");
    assert.equal(await modal.evaluate(node => node.contains(document.activeElement)), true, "the real account drawer cannot steal focus from the Basic modal");
    await f.page.keyboard.press("Escape");
    assert.equal(await f.page.locator("dialog[open]").count(), 0);
    assert.equal(await account.isVisible(), true, "Escape closes only the topmost Basic modal");
    assert.match(await f.page.locator("#fixture-executions").innerText(), /: 0$/);
    assert.equal((await billingRequests(f.page)).length, 0); assert.deepEqual(f.errors, []);
  } finally { await browser.close(); }
});

test("account deep links show only the two allowed tabs and checkout always sends Basic monthly once", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const panel of ["compte", "abonnement"] as const) {
      const f = await fixture(browser, { panel });
      const account = f.page.getByRole("dialog", { name: "Mon compte", exact: true }); await account.waitFor();
      assert.equal(await f.page.locator("dialog[open]").count(), 0);
      assert.equal(await account.getByRole("tab").count(), 2);
      if (panel === "compte") await account.getByRole("tab", { name: "Abonnement", exact: true }).click();
      await choose(f.page);
      await account.getByRole("button", { name: /^Continuer vers Stripe/ }).evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click(); });
      await pending(f.page, BILLING); const requests = await billingRequests(f.page);
      assert.equal(requests.length, 1); assert.deepEqual(requests[0].body, { plan: "Basic", billingCycle: "monthly" });
      assert.equal(requests[0].credentials, "same-origin"); assert.equal(requests[0].cache, "no-store");
      await reply(f.page, BILLING, { url: "https://checkout.stripe.com/synthetic" });
      await f.page.waitForURL("https://checkout.stripe.com/synthetic"); assert.deepEqual(f.errors, []);
      await f.page.close();
    }
  } finally { await browser.close(); }
});

test("checkout errors permit retry but non-Stripe URLs never navigate", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const f = await fixture(browser); await choose(f.page);
    const button = f.page.getByRole("button", { name: /^Continuer vers Stripe/ });
    await button.click(); await reply(f.page, BILLING, { error: "synthetic unavailable" }, 503);
    await f.page.getByRole("alert").waitFor();
    for (const url of ["https://evil.invalid/collect", "https://checkout.stripe.com.evil.invalid/pay", "http://checkout.stripe.com/pay", "javascript:alert(1)", "https://checkout.stripe.com:444/pay"]) {
      await button.click(); await reply(f.page, BILLING, { url }); await f.page.getByRole("alert").waitFor();
      assert.equal(f.page.url(), "https://app.example.invalid/dashboard");
    }
    assert.equal(f.routes.some(url => /evil\.invalid|^http:\/\/checkout/.test(url)), false);
    assert.equal((await billingRequests(f.page)).length, 6); assert.deepEqual(f.errors, []);
  } finally { await browser.close(); }
});

test("a browser success cannot unlock tools; only authenticated paid=true reloads the unlocked dashboard", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const f = await fixture(browser, { checkout: "success" });
    await reply(f.page, STATUS, { directSignup: true, paid: false, status: "incomplete" });
    await f.page.getByRole("status").filter({ hasText: "Confirmation de votre paiement" }).waitFor();
    assert.equal((await billingRequests(f.page)).length, 0);
    assert.equal(await f.page.getByRole("button", { name: /^Continuer vers Stripe/ }).count(), 0);
    const next = await pending(f.page, STATUS);
    assert.equal(f.routes.length, 1);
    await f.page.evaluate(index => (window as unknown as FixtureWindow).reply(index, { directSignup: true, paid: true, status: "active", plan: "Basic", nextUrl: "https://evil.invalid" }), next);
    await f.page.waitForURL("https://app.example.invalid/dashboard");
    await f.page.getByRole("button", { name: "Publier", exact: true }).click();
    assert.match(await f.page.locator("#fixture-executions").innerText(), /: 1$/);
    assert.equal(await f.page.locator("dialog[open]").count(), 0);
    assert.equal(f.routes.some(url => url.includes("evil.invalid")), false); assert.deepEqual(f.errors, []);
  } finally { await browser.close(); }
});

test("cancel preserves Basic and recovered payments poll without creating another checkout", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const f = await fixture(browser, { checkout: "cancel" }); await choose(f.page);
    await f.page.getByRole("status").filter({ hasText: "Votre compte est conservé" }).waitFor();
    await f.page.getByRole("button", { name: /^Continuer vers Stripe/ }).click();
    await reply(f.page, BILLING, { recoveredSubscription: true });
    await f.page.getByRole("status").filter({ hasText: "Confirmation de votre paiement" }).waitFor();
    assert.equal(await f.page.getByRole("button", { name: /^Continuer vers Stripe/ }).count(), 0);
    await reply(f.page, STATUS, { directSignup: true, paid: false, status: "incomplete" });
    const next = await pending(f.page, STATUS);
    assert.equal((await billingRequests(f.page)).length, 1);
    await f.page.evaluate(index => (window as unknown as FixtureWindow).reply(index, { directSignup: true, paid: true }), next);
    await f.page.waitForURL("https://app.example.invalid/dashboard"); assert.deepEqual(f.errors, []);
  } finally { await browser.close(); }
});

test("unavailable or malformed status fails closed, with explicit status retry and no purchase", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const f = await fixture(browser); await reply(f.page, STATUS, { error: "unavailable" }, 503);
    await f.page.getByRole("alert").waitFor();
    await f.page.getByRole("button", { name: auth.retry, exact: true }).click();
    await reply(f.page, STATUS, { directSignup: true, paid: "true" }); await f.page.getByRole("alert").waitFor();
    assert.equal((await billingRequests(f.page)).length, 0);
    await f.page.getByRole("button", { name: auth.retry, exact: true }).click(); await choose(f.page);
    assert.deepEqual(f.errors, []);
  } finally { await browser.close(); }
});

test("paid users recover normal account navigation, evolution and business tools without the Basic modal", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const f = await fixture(browser, { locked: false, panel: "abonnement" });
    const account = f.page.getByRole("dialog", { name: "Mon compte", exact: true }); await account.waitFor();
    assert.equal(await account.getByRole("tab").count(), 7);
    assert.match(await account.innerText(), /évolution disponible/);
    await account.getByRole("button", { name: "Fermer", exact: true }).click();
    await f.page.getByRole("button", { name: "Publier", exact: true }).click();
    assert.match(await f.page.locator("#fixture-executions").innerText(), /: 1$/);
    assert.equal(await f.page.getByTestId("basic-dashboard-activation").count(), 0);
    assert.equal((await billingRequests(f.page)).length, 0); assert.deepEqual(f.errors, []);
  } finally { await browser.close(); }
});
