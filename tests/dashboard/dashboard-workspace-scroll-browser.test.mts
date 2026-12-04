import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { chromium, webkit, expect } from "@playwright/test";
import { responsiveSurfaceFixture } from "../helpers/responsive-surface-fixture.mts";
import { waitForNativeScrollRest } from "../helpers/native-scroll-rest.mts";

const families = [
  { name: "Stats", file: "app/dashboard/stats/stats.module.css", root: "page", attributes: { "data-stats-layout": "panorama" } },
  { name: "CRM", file: "app/dashboard/crm/crm.module.css", root: "shell" },
  { name: "EReputation", file: "app/dashboard/e-reputation/eReputation.module.css", root: "page" },
  { name: "Fideliser", file: "app/dashboard/fideliser/fideliser.module.css", root: "page" },
  { name: "Personnalisation", file: "app/dashboard/personnalisation/personalization.module.css", root: "page", attributes: { "data-personalization-page": "true", "data-analysis-view": "true" } },
  { name: "Booster/Propulser", file: "app/dashboard/booster/booster.module.css", root: "page" },
  { name: "Send", file: "app/dashboard/mails/mails.module.css", root: "page" },
] as const;

/** Isolate root sizing with the real DashboardLayout shell/viewport and dock
 * structure and their production CSS. No client, account or provider is run. */
function sizingSurface(family: typeof families[number] | { name: "Natural"; file: "app/dashboard/dashboard.module.css"; root: "page" }, flow = false) {
  const fixture = responsiveSurfaceFixture("fr-FR");
  const dashboard = fixture.stylesheet("app/dashboard/dashboard.module.css");
  const dock = fixture.stylesheet("app/dashboard/_components/ResponsiveBottomNav.module.css");
  const classes = fixture.stylesheet(family.file);
  assert.ok(classes[family.root], `${family.name}: the production root class must exist`);
  const content = flow ? React.createElement("div", { style: { minHeight: 1800, display: "flex", flexDirection: "column", justifyContent: "space-between" } },
    React.createElement("p", null, "Contenu long du contrôle de défilement"),
    React.createElement("button", { type: "button", "data-terminal-action": true }, "Dernière action")) : React.createElement("button", { type: "button" }, "Action de contrôle");
  const pane = !flow ? content : family.name === "Stats"
    ? React.createElement("div", { className: classes.statsWorkspace, "data-stats-view": "global" }, React.createElement("main", { className: classes.statsPanel, "data-scroll-pane": true }, content))
    : family.name === "Send" ? React.createElement("div", { className: classes.wrap }, React.createElement("div", { className: classes.grid },
      React.createElement("div", { className: `${classes.card} ${classes.listCard}` }, React.createElement("div", { className: classes.scrollArea, "data-scroll-pane": true }, content),
        React.createElement("div", { className: classes.listFooter }, React.createElement("button", { type: "button", "data-list-pagination": true }, "Page suivante")))))
    : family.name === "Booster/Propulser" ? React.createElement("div", { className: classes.container }, content) : content;
  const page = React.createElement("main", { className: `${["Booster/Propulser", "Fideliser"].includes(family.name) ? dashboard.page : ""} ${classes[family.root]}`, "data-workspace-root": family.name,
    ...("attributes" in family ? family.attributes : {}) }, pane);
  const tree = React.createElement("div", { className: `${dashboard.shell} inrcy-dashboard-shell` },
    React.createElement("div", { className: dashboard.mobileViewport, "data-dashboard-viewport": true }, page),
    React.createElement("nav", { className: dock.root, "data-dashboard-mobile-nav": true },
      React.createElement("div", { className: dock.bar, "data-dashboard-dock-bar": true }, "Navigation")));
  return fixture.markup(tree).replace("</style>", "body{padding:0}#surface{display:contents}</style>");
}

test("bounded dashboard workspace roots respect the actual dock viewport across page families", async () => {
  const records: unknown[] = [];
  const failures: string[] = [];
  for (const [engine, browserType] of [["chromium", chromium], ["webkit", webkit]] as const) {
    const browser = await browserType.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.route("**/*", route => route.abort());
      for (const family of families) {
        const html = sizingSurface(family);
        for (const size of [{ width: 1440, height: 700 }, { width: 1250, height: 650 }, { width: 1101, height: 600 },
          { width: 1100, height: 800 }, { width: 1024, height: 600 }, { width: 820, height: 600 }, { width: 390, height: 740 }]) {
          await page.setViewportSize(size);
          await page.setContent(html);
          const geometry = await page.evaluate(() => {
            const root = document.querySelector<HTMLElement>("[data-workspace-root]")!;
            const viewport = document.querySelector<HTMLElement>("[data-dashboard-viewport]")!;
            const dock = document.querySelector<HTMLElement>("[data-dashboard-dock-bar]")!;
            const box = root.getBoundingClientRect();
            return { rootHeight: box.height, rootTop: box.top, rootBottom: box.bottom, viewportHeight: viewport.clientHeight,
              dockTop: getComputedStyle(dock.parentElement!).display === "none" ? innerHeight : dock.getBoundingClientRect().top,
              overflow: getComputedStyle(root).overflowY };
          });
          records.push({ engine, family: family.name, ...size, ...geometry });
          assert.ok(geometry.rootHeight > 0, `${family.name}: root is rendered`);
          if (geometry.overflow !== "visible" && geometry.rootBottom > geometry.dockTop + 1) failures.push(`${engine}/${family.name}/${size.width}x${size.height}: root bottom ${geometry.rootBottom}px > dock top ${geometry.dockTop}px`);
        }
      }
    } finally { await browser.close(); }
  }
  if (failures.length) console.log(JSON.stringify({ workspaceGeometry: records }));
  assert.deepEqual(failures, []);
});

test("the actual dashboard scroll owners reveal terminal actions by wheel and focus while Send pagination stays above the dock", async () => {
  const controls = [families[0], families[5], families[6], { name: "Natural", file: "app/dashboard/dashboard.module.css", root: "page" }] as const;
  for (const [engine, browserType] of [["chromium", chromium], ["webkit", webkit]] as const) {
    const browser = await browserType.launch({ headless: true });
    try {
      const page = await browser.newPage();
      let requests = 0;
      await page.route("**/*", route => { requests++; return route.abort(); });
      for (const family of controls) {
        const html = sizingSurface(family, true);
        for (const viewport of [{ width: 1440, height: 600 }, { width: 1100, height: 700 }, { width: 1024, height: 600 }, { width: 390, height: 740 }]) {
          await page.setViewportSize(viewport);
          await page.setContent(html);
          const pane = await page.locator("[data-scroll-pane]").count() ? await page.locator("[data-scroll-pane]").boundingBox() : null;
          await page.mouse.move(pane ? pane.x + pane.width / 2 : Math.min(viewport.width / 2, 400), pane ? Math.max(50, Math.min(viewport.height - 100, pane.y + pane.height / 2)) : 220);
          await waitForNativeScrollRest(page);
          const before = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("*")].reduce((sum, node) => sum + node.scrollTop, 0));
          await page.mouse.wheel(0, 900);
          const context = `${engine}/${family.name}/${viewport.width}`;
          await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("*")]
            .reduce((sum, node) => sum + node.scrollTop, 0)), { timeout: 3000,
            message: `${context}: a real wheel must reach an existing scroll owner` }).toBeGreaterThan(before);
          await waitForNativeScrollRest(page);
          await page.locator("[data-terminal-action]").focus();
          await waitForNativeScrollRest(page);
          const terminal = await page.locator("[data-terminal-action]").boundingBox();
          assert.ok(terminal, context);
          const dockTop = await page.locator("[data-dashboard-dock-bar]").evaluate(node => getComputedStyle(node.parentElement!).display === "none" ? innerHeight : node.getBoundingClientRect().top);
          assert.ok(terminal.y >= -1 && terminal.y + terminal.height <= dockTop + 1, `${context}: focused terminal action stays above the dock`);
          if (family.name === "Send") {
            const pager = await page.locator("[data-list-pagination]").boundingBox();
            assert.ok(pager && pager.y + pager.height <= dockTop + 1, `${context}: pagination is reachable`);
          }
        }
      }
      assert.equal(requests, 0, "No account, data or provider request is needed for the real CSS contract");
    } finally { await browser.close(); }
  }
});
