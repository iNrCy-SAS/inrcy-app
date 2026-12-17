import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { posix } from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import postcss from "postcss";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const localRequire = createRequire(import.meta.url);
const file = (path: string) => new URL(`../../${path}`, import.meta.url);
const read = (path: string) => readFileSync(file(path), "utf8");

function renderHeader(tool: string) {
  const page = `app/dashboard/${tool}/page.tsx`;
  const source = read(page);
  const fragment = source.match(/<main\b[\s\S]*?<\/header>/)?.[0];
  assert.ok(fragment, `Missing ${tool} header`);
  const imports = source.match(/^import (?:Link |HelpButton |DashboardToolHeading |ResponsiveActionButton |\w+ from ".*\.module\.css").*;/gm);
  const sheets = [read("app/globals.css").replace('@import "tailwindcss";', () => read("node_modules/tailwindcss/preflight.css"))];

  // Keep the actual page wrappers, components and scoped CSS. No dashboard runtime or network services.
  function compile(path: string, code: string) {
    const js = ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    function load(id: string): unknown {
      if (id === "react" || id === "react/jsx-runtime") return localRequire(id);
      if (id === "next/link") return "a";
      if (id === "next/image") return "img";
      if (id === "./DashboardAssistantProvider") return { useDashboardAssistant: () => ({ assistantLabel: "Assistant" }) };
      assert.ok(id.startsWith("."), `Unexpected import ${id}`);
      const target = posix.join(posix.dirname(path), id);
      if (!id.endsWith(".module.css")) return compile(target, read(`${target}.tsx`));
      const css = postcss.parse(read(target));
      const classes: Record<string, string> = {};
      css.walkRules(rule => {
        rule.selector = rule.selector.replace(/:global\(([^)]+)\)|\.([A-Za-z_][\w-]*)/g, (_, global, name) => {
          if (global) return global;
          classes[name] = `s${sheets.length}_${name}`;
          return `.${classes[name]}`;
        });
      });
      sheets.push(css.toString());
      return classes;
    }
    const exports = { default: () => null };
    new Function("require", "exports", js)(load, exports);
    return exports;
  }

  const fixture = compile(page, `
    ${imports?.join("\n")}
    const messages = ${read("messages/fr-FR/growth.json")};
    const i18nT = key => messages[key] ?? key;
    const personalizationOpen = false, active = null, metricsLoading = false;
    const data = { missions: { featureDone: true, completedCount: 1, totalAvailable: 100, totalEarned: 100 } };
    export default () => (${fragment}</div></div></main>);
  `);
  const html = renderToStaticMarkup(fixture.default()).replace(/"\/(agent\/agent-assist-pink-v3|inrsend-logo-seul)\.png"/g,
    (_, asset) => `"data:image/png;base64,${readFileSync(file(`public/${asset}.png`)).toString("base64")}"`);
  return `<!doctype html><html lang="fr"><head><style>${sheets.join("\n")}</style></head><body>${html}</body></html>`;
}

for (const tool of ["propulser", "fideliser"]) {
  test(`${tool} centres the mission in the desktop header and keeps all controls clear down to mobile`, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route("**/*", route => route.abort());
    await page.setContent(renderHeader(tool));
    const header = page.locator("[data-campaign-header]");
    assert.equal(await header.locator(":scope > [data-campaign-mission]").count(), 1);
    for (const width of [1707, 1440, 1280, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const metrics = await header.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const mission = node.querySelector<HTMLElement>("[data-campaign-mission]")!;
        const box = mission.getBoundingClientRect();
        const title = node.querySelector("[data-dashboard-tool-heading]")!.getBoundingClientRect();
        const controls = Array.from(node.querySelectorAll("button, a"), el => el.getBoundingClientRect()).filter(r => r.width);
        const overlap = (a: DOMRect, b: DOMRect) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
        return {
          offset: Math.abs(box.left + box.width / 2 - bounds.left - bounds.width / 2),
          inline: Math.abs(box.top + box.height / 2 - bounds.top - bounds.height / 2) <= 1,
          collision: [title, ...controls].some(r => overlap(r, box)),
          visible: box.width > 0 && box.height > 0 && title.width > 0 && controls.length >= 4,
          overflow: document.documentElement.scrollWidth > innerWidth || mission.scrollWidth > mission.clientWidth + 1 ||
            [box, title, ...controls].some(r => r.left < bounds.left - 1 || r.right > bounds.right + 1),
        };
      });
      const detail = `${tool} ${width}px ${JSON.stringify(metrics)}`;
      assert.ok(metrics.visible && !metrics.collision && !metrics.overflow, detail);
      if (width >= 1440) assert.ok(metrics.inline && metrics.offset <= 1, detail);
    }
  });
}
