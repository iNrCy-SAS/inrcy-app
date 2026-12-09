/* eslint-disable @typescript-eslint/no-explicit-any -- isolated renderer for the actual production controls */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IntlMessageFormat } from "intl-messageformat";
import ts from "typescript";
import * as models from "../../lib/aiMediaModelCatalog.ts";
import * as timeline from "../../lib/aiMediaVideoTimeline.ts";
import * as videoOptions from "../../lib/aiMediaVideoClientOptions.ts";
import * as browserPopover from "../../lib/browserPopover.ts";
import * as tooltip from "../../lib/inrcyTooltip.ts";

const nodeRequire = createRequire(import.meta.url);
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const locales = ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN"];
const catalogs = Object.fromEntries(locales.map(locale => [locale, JSON.parse(read(`messages/${locale}/media.json`)) as Record<string, string>]));
let locale = "fr-FR";
function productionControls() {
  const dependencies: Record<string, unknown> = {
    "react": nodeRequire("react"), "react/jsx-runtime": nodeRequire("react/jsx-runtime"),
    "next-intl": { useLocale: () => locale, useTranslations: () => (key: string, values = {}) => new IntlMessageFormat(catalogs[locale][key] || key, locale).format(values) },
    "@/lib/aiMediaModelCatalog": models,
    "@/lib/aiMediaVideoTimeline": timeline,
    "@/lib/aiMediaVideoClientOptions": videoOptions,
    "@/lib/browserPopover": browserPopover,
    "@/lib/inrcyTooltip": tooltip,
    "./MediaEngineCreditControls.module.css": { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) },
  };
  function load(file: string): Record<string, any> {
    const exports: Record<string, any> = {};
    const source = ts.transpileModule(read(file), { fileName: file, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    new Function("require", "exports", source + (file.endsWith("/MediaEngineCreditControls.tsx") ? "\nexports.fixtureInfo = MediaEngineInfoModal;" : ""))((name: string) => {
      if (name === "./MediaGenerationWarning") return load("app/dashboard/_components/MediaGenerationWarning.tsx");
      if (name === "./CompatiblePopover") return load("app/dashboard/_components/CompatiblePopover.tsx");
      if (name.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
      assert.ok(name in dependencies, `Unexpected production dependency: ${name}`);
      return dependencies[name];
    }, exports);
    return exports;
  }
  return load("app/dashboard/_components/MediaEngineCreditControls.tsx");
}
const controls = productionControls();
const base = { kind: "image", imageEngine: "openai", videoEngine: "omni", format: "square", resolution: "720p", referenceCount: 0,
  disabled: false, onVideoEngineChange() {}, onImageEngineChange() {}, onResolutionChange() {} };
const render = (props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(controls.default, { ...base, ...props }));
const info = (engine: string, kind = "image") => renderToStaticMarkup(createElement(controls.fixtureInfo, {
  kind, activeEngine: engine, format: "square", videoMaxDurationSeconds: 30, onClose() {},
}));

test("all image engine footers stay compact without a logo paragraph or orphaned description in nine languages", () => {
  const original = locale;
  try {
    for (locale of locales) for (const model of models.AI_MEDIA_IMAGE_MODELS) {
      const html = render({ imageEngine: model.id });
      assert.doesNotMatch(html, /image-logo-reference|data-image-logo-reference-hint|imageLogoHint/, `${locale}/${model.id}`);
      assert.ok(html.includes(model.label), `${locale}/${model.id}: the model choices remain present`);
      assert.doesNotMatch(html, /ai_generator_image_logo_(?:reference_limit|unavailable)/);
    }
  } finally { locale = original; }
});

test("Recraft remains available without user references while Grok enforces its reference capacity", () => {
  const html = render({ imageEngine: "recraft", referenceCount: 0 });
  assert.match(html, /<option value="recraft" selected=""/);
  assert.doesNotMatch(html, /<option value="recraft"[^>]*disabled/);
  assert.doesNotMatch(html, /image-logo-reference|data-image-logo-reference-hint/);
  assert.match(render({ imageEngine: "grok", referenceCount: 4 }), /<option value="grok"[^>]*disabled/);
});

test("the actual chooser keeps three uploaded photos and a native logo selectable on supported engines", () => {
  const html = render({ imageEngine: "grok", referenceCount: 3, officialLogoIncluded: true });
  for (const engine of ["openai", "gemini", "flux"]) {
    assert.doesNotMatch(html, new RegExp(`<option value="${engine}"[^>]*disabled`));
  }
  for (const engine of ["grok", "recraft"]) {
    assert.match(html, new RegExp(`<option value="${engine}"[^>]*disabled`));
  }
  assert.match(html, /Avec votre logo, ce moteur accepte jusqu’à 2 autres images de référence/);
  assert.doesNotMatch(render({ imageEngine: "grok", referenceCount: 3, officialLogoIncluded: false }), /<option value="grok"[^>]*disabled/);
  assert.match(render({ imageEngine: "recraft", referenceCount: 0, officialLogoIncluded: true }), /<option value="recraft"[^>]*disabled/);
  assert.doesNotMatch(render({ imageEngine: "recraft", referenceCount: 0, officialLogoIncluded: false }), /<option value="recraft"[^>]*disabled/);
});

test("the actual image information panel distinguishes native logo support from unavailable reference inputs", () => {
  const original = locale;
  try {
    for (locale of locales) for (const model of models.AI_MEDIA_IMAGE_MODELS) {
      const key = model.supportsReferences ? "ai_generator_engine_info_logo_overlay" : "ai_generator_image_logo_unavailable";
      const expected = new IntlMessageFormat(catalogs[locale][key], locale).format() as string;
      assert.ok(info(model.id).includes(expected), `${locale}/${model.id}: logo information stays in the information dialog`);
    }
  } finally { locale = original; }
  assert.doesNotMatch(render({ kind: "video" }), /data-image-logo-reference-hint/);
  assert.doesNotMatch(info("omni", "video"), /Le moteur reçoit le logo enregistré comme référence/);
  locale = "fr-FR";
  try {
    assert.match(info("openai"), /L’IA intègre le logo enregistré/);
    assert.match(info("recraft"), /Ce moteur ne peut pas intégrer votre logo de référence/);
    assert.doesNotMatch(info("recraft"), /L’IA intègre le logo enregistré/);
  } finally { locale = original; }
});
