import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Children, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, webkit } from "@playwright/test";
import ts from "typescript";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const compiledModules = new Map();

// Execute the client adapters and their actual pure dependencies without Next's
// alias resolver. No server, account, browser profile or persisted setting is used.
function loadTs(relativeFile) {
  const filename = path.resolve(root, relativeFile);
  if (compiledModules.has(filename)) return compiledModules.get(filename);
  const exports = {};
  compiledModules.set(filename, exports);
  const compiled = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const importModule = (specifier) => {
    if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return require(specifier);
    const target = specifier.startsWith("@/")
      ? path.resolve(root, specifier.slice(2))
      : path.resolve(path.dirname(filename), specifier);
    return loadTs(target.endsWith(".ts") ? target : `${target}.ts`);
  };
  new Function("exports", "require", compiled)(exports, importModule);
  return exports;
}

const settingsModule = loadTs("lib/inrAgentSettings.ts");
const adapters = loadTs("app/dashboard/agent/_lib/agent.settings.ts");
const configModule = loadTs("app/dashboard/agent/_lib/agent.config.ts");
const mixModule = loadTs("lib/inrAgentPublicationMediaMix.ts");
const source = readFileSync(path.join(root, "app/dashboard/agent/_components/AgentPublicationMediaMix.tsx"), "utf8");
const css = readFileSync(path.join(root, "app/dashboard/agent/_components/AgentPublicationMediaMix.module.css"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
function component(locale) {
  const messages = JSON.parse(readFileSync(path.join(root, `messages/${locale}/agent.json`), "utf8"));
  const target = {};
  const translate = (key, values = {}) => messages[key].replace("{format}", values.format || "");
  const deps = name => {
    if (name === "next-intl") return { useTranslations: () => translate, useLocale: () => locale };
    if (name.endsWith(".module.css")) return { default: new Proxy({}, { get: (_, key) => String(key) }) };
    if (name.endsWith("inrAgentPublicationMediaMix")) return mixModule;
    return require(name);
  };
  new Function("exports", "require", compiled)(target, deps);
  return target.default;
}

function descendants(element, predicate) {
  return Children.toArray(element?.props?.children).flatMap(child =>
    [...(predicate(child) ? [child] : []), ...descendants(child, predicate)]);
}

test("les cinq choix se combinent, ajustent leur part et préservent un dernier format actif", () => {
  const Panel = component("fr-FR");
  let value = { singleImage: 100, carousel3: 0, carousel5: 0, video8s: 0, imageBank: 0 };
  const onChange = next => { value = next; };
  const inputs = type => descendants(Panel({ value, onChange, disabled: false }),
    el => el.type === "input" && el.props.type === type);
  assert.equal(inputs("checkbox").length, 5);
  assert.equal(inputs("checkbox")[0].props.disabled, true);
  assert.equal(inputs("range").length, 0);
  for (let index = 1; index < 5; index++) {
    inputs("checkbox")[index].props.onChange({ currentTarget: { checked: true } });
  }
  assert.equal(inputs("range").length, 5);
  inputs("range")[2].props.onChange({ currentTarget: { valueAsNumber: 63 } });
  assert.equal(value.carousel5, 63);
  assert.equal(Object.values(value).reduce((sum, share) => sum + share, 0), 100);
  for (let index = 0; index < 4; index++) inputs("checkbox")[index].props.onChange({ currentTarget: { checked: false } });
  assert.equal(value.imageBank, 100);
  assert.equal(inputs("checkbox")[4].props.disabled, true);
});

test("enregistrer puis rouvrir les quatre combinaisons conserve les autres réglages", () => {
  const base = structuredClone(settingsModule.INR_AGENT_DEFAULT_SETTINGS);
  base.automations.publish.metadata.customExistingSetting = { preserve: true };
  const configs = adapters.settingsToConfigs(base);
  const reference = adapters.configToAutomationSettings("publish", configs.publish, base.automations.publish);

  for (const video of [false, true]) {
    for (const carousel of [false, true]) {
      const formats = { singleImage: true, video, carousel };
      const saved = adapters.configToAutomationSettings("publish", {
        ...configs.publish,
        publicationMediaTypes: formats,
      }, base.automations.publish);
      assert.deepEqual(saved.publicationMediaTypes, formats);
      assert.deepEqual(saved.metadata.publicationMediaTypes, formats);
      const reopened = adapters.settingsToConfigs({
        ...base, automations: { ...base.automations, publish: saved },
      });
      assert.deepEqual(reopened.publish.publicationMediaTypes, formats);
      assert.deepEqual({
        ...saved,
        publicationMediaTypes: reference.publicationMediaTypes,
        metadata: { ...saved.metadata, publicationMediaTypes: reference.metadata.publicationMediaTypes },
      }, reference);
    }
  }
});

test("les anciens réglages restent à une image et les autres automations gardent leurs métadonnées", () => {
  const legacy = structuredClone(settingsModule.INR_AGENT_DEFAULT_SETTINGS);
  delete legacy.automations.publish.publicationMediaTypes;
  delete legacy.automations.publish.metadata.publicationMediaTypes;
  assert.deepEqual(adapters.settingsToConfigs(legacy).publish.publicationMediaTypes,
    { singleImage: true, video: false, carousel: false });

  legacy.automations.publish.metadata.publicationMediaTypes = { singleImage: false, video: true, carousel: true };
  assert.deepEqual(adapters.settingsToConfigs(legacy).publish.publicationMediaTypes,
    { singleImage: true, video: true, carousel: true });

  const configs = adapters.settingsToConfigs(legacy);
  for (const key of ["grow", "loyalty", "stats"]) {
    const existing = legacy.automations[key];
    const saved = adapters.configToAutomationSettings(key, {
      ...configs[key], publicationMediaTypes: { singleImage: true, video: true, carousel: true },
    }, existing);
    assert.deepEqual(saved.publicationMediaTypes, existing.publicationMediaTypes);
    assert.deepEqual(saved.metadata.publicationMediaTypes, existing.metadata.publicationMediaTypes);
  }
});

function fixture(locale) {
  const markup = renderToStaticMarkup(createElement(component(locale), {
    value: { singleImage: 30, carousel3: 20, carousel5: 20, video8s: 15, imageBank: 15 },
    onChange: () => {}, disabled: false,
  }));
  return `<!doctype html><html lang="${locale}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
    *,*::before,*::after{box-sizing:border-box}body{margin:0;padding:16px;background:#0b1636;color:white;font:16px Arial;max-width:440px}${css}
    </style></head><body><h3 id="agent-media-mix-title">Formats</h3>${markup}</body></html>`;
}

for (const engine of [chromium, webkit]) test(`${engine.name()}: checkboxes, sliders and percentages stay accessible in every locale`, async () => {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    const locales = ["fr-FR", "en-GB", "de-DE", "es-ES", "it-IT", "nl-NL", "pt-PT", "th-TH", "zh-CN"];
    for (const width of [320, 375, 768, 1024, 1366]) for (const locale of locales) {
      await page.setViewportSize({ width, height: 768 });
      await page.setContent(fixture(locale));
      const group = page.getByRole("group", { name: "Formats" });
      assert.equal(await group.getByRole("checkbox").count(), 5);
      assert.equal(await group.getByRole("slider").count(), 5);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, locale);
      const offscreen = await group.locator("label,input[type=range],.percent").evaluateAll(els => els.filter(el => {
        const bounds = el.getBoundingClientRect();
        return bounds.left < 0 || bounds.right > innerWidth || el.scrollWidth > el.clientWidth + 1;
      }).map(el => el.textContent || el.type));
      assert.deepEqual(offscreen, [], `${locale} at ${width}px`);
      await group.getByRole("checkbox").first().focus();
      await page.keyboard.press("Tab");
      assert.equal(await group.getByRole("slider").first().evaluate(el => el === document.activeElement), true);
    }
  } finally { await browser.close(); }
});
