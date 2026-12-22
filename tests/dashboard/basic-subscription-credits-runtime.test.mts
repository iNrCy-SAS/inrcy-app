import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React, { type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as limits from "../../lib/aiMediaPlanLimits.ts";
import { STANDARD_BONUS_CHANNEL_KEYS, STANDARD_PUBLICATION_CHANNEL_KEYS } from "../../lib/dashboardEdition.ts";
import { APP_LOCALES, type AppLocale } from "../../i18n/config.ts";
import { catalogTranslator } from "../helpers/catalog-translator.mts";

const nodeRequire = createRequire(import.meta.url);
const source = ts.transpileModule(readFileSync(new URL("../../app/dashboard/settings/_components/SubscriptionComparison.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
type Comparison = Record<"SubscriptionPlanFeatures" | "SubscriptionQuotaSummary", ComponentType<{ edition: limits.AiMediaEdition; monthlyCredits?: number | null; unlimited?: boolean }>>;

function comparison(locale: AppLocale): Comparison {
  const record = { exports: {} as Comparison };
  new Function("module", "exports", "require", source)(record, record.exports, (name: string) => {
    if (name === "react/jsx-runtime") return nodeRequire(name);
    if (name === "next-intl") return { useTranslations: (namespace: string) => catalogTranslator(namespace, locale) };
    if (name === "@/lib/aiMediaPlanLimits") return limits;
    if (name === "@/lib/dashboardEdition") return { STANDARD_BONUS_CHANNEL_KEYS, STANDARD_PUBLICATION_CHANNEL_KEYS };
    if (name === "./SubscriptionWorkspace") return { SubscriptionDetails: ({ children }: { children: React.ReactNode }) => children };
    if (name.endsWith(".module.css")) return { default: new Proxy({}, { get: (_target, key) => String(key) }) };
    throw new Error(`Unexpected subscription dependency: ${name}`);
  });
  return record.exports;
}

for (const locale of APP_LOCALES) test(`Mon abonnement shows credits and music rights by plan in ${locale}`, () => {
  const components = comparison(locale);
  const t = catalogTranslator("settings", locale);
  const auto = catalogTranslator("booster", locale)("publication_music_auto");
  const gps = catalogTranslator("gps", locale);
  for (const label of [
    t("booster_sur_10_canaux_inr_apos_38a43414"),
    gps("choisir_parmi_les_10_destinations_standard_b90526d3"),
    gps("l_edition_standard_reunit_10_destinations_fc40dfbd"),
    gps("relier_les_10_destinations_de_publication_e63b94e4"),
  ]) assert.match(label, /\b11\b/u);
  for (const [edition, expected] of [["basic", 50], ["standard", 735], ["premium", 2530]] as const) {
    const music = t(edition === "premium" ? "subscription_music_premium" : "subscription_music_browse");
    const otherMusic = t(edition === "premium" ? "subscription_music_browse" : "subscription_music_premium");
    assert.match(music, /30/u);
    assert.ok(music.includes("iNrCy") && music.includes(auto) && music.includes("Epidemic Sound"));
    if (locale === "fr-FR") {
      assert.match(music, edition === "premium" ? /Écoutez et utilisez .+ après avoir accepté la licence/u : /Consultez les titres .+ sans écoute ni utilisation/u);
    }
    for (const Component of Object.values(components)) {
      const markup = renderToStaticMarkup(React.createElement(Component, { edition }));
      const tag = Component === components.SubscriptionPlanFeatures ? "td" : "span";
      assert.ok(markup.includes(renderToStaticMarkup(React.createElement(tag, null, music))));
      assert.ok(!markup.includes(renderToStaticMarkup(React.createElement(tag, null, otherMusic))));
      if (Component === components.SubscriptionPlanFeatures) {
        assert.ok(markup.includes(t("subscription_music")));
        assert.ok(markup.includes(t("subscription_channels_total", { count: edition === "premium" ? 15 : 13 })));
        assert.ok(markup.includes(t(edition === "premium" ? "subscription_channels_premium" : "subscription_channels_base", { count: edition === "premium" ? 13 : 11 })));
        assert.equal(markup.includes("Mails"), edition === "premium");
        assert.equal(markup.includes("Bluesky"), false, "Bluesky is included in Booster, never a Premium upsell");
        assert.ok(STANDARD_PUBLICATION_CHANNEL_KEYS.includes("bluesky"));
      }
      if (Component === components.SubscriptionPlanFeatures && (edition === "basic" || edition === "standard")) {
        assert.ok(markup.includes(t("subscription_publication_channels", { count: 11 })));
      }
      assert.ok(markup.includes(`<strong>${expected}</strong>`), `${edition}: ${markup}`);
      assert.ok(markup.includes(renderToStaticMarkup(React.createElement("span", null, t("subscription_media_month_label")))));
      if (edition === "basic") {
        assert.ok(markup.includes(renderToStaticMarkup(React.createElement("small", null, t("subscription_basic_credit_hint")))));
      }
    }
  }
});

test("the current offer renders its retained monthly allowance and unlimited admin access without catalogue substitution", () => {
  const { SubscriptionPlanFeatures } = comparison("fr-FR");
  for (const credits of [415, 1390, 0, null]) {
    const html = renderToStaticMarkup(React.createElement(SubscriptionPlanFeatures, { edition: "premium", monthlyCredits: credits }));
    assert.ok(html.includes(`<strong>${credits ?? "—"}</strong>`));
    assert.ok(!html.includes("<strong>2530</strong>"));
    assert.ok(!html.includes("+1"));
  }
  const html = renderToStaticMarkup(React.createElement(SubscriptionPlanFeatures, { edition: "premium", monthlyCredits: null, unlimited: true }));
  assert.ok(html.includes("<strong>Illimité</strong>"));
  assert.ok(!html.includes("<strong>2530</strong>"));
});
