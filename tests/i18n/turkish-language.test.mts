import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { createTranslator } from "next-intl";
import ts from "typescript";
import * as config from "../../i18n/config.ts";
import { APP_LANGUAGE_OPTIONS, getAppLanguageOption, normalizeAppLanguage } from "../../lib/appLanguage.ts";
import { getMobileShortcutLabel } from "../../lib/mobileShortcutPolicy.ts";

type TurkishMessages = {
  auth: typeof import("../../messages/tr-TR/auth.json");
  agent: typeof import("../../messages/tr-TR/agent.json");
  agenda: typeof import("../../messages/tr-TR/agenda.json");
  crm: typeof import("../../messages/tr-TR/crm.json");
  dashboard: typeof import("../../messages/tr-TR/dashboard.json");
};

function load<T>(file: string, resolve: (name: string) => unknown): T {
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const result = {};
  new Function("require", "exports", outputText)(resolve, result);
  return result as T;
}

test("Turkish is selectable alongside the existing nine languages and normalizes across entry points", () => {
  const languages = ["fr", "en", "es", "it", "de", "nl", "pt", "th", "zh", "tr"];
  assert.deepEqual(APP_LANGUAGE_OPTIONS.map(({value}) => value), languages);
  assert.deepEqual(config.APP_LOCALES.map(config.appLanguageFromLocale), languages);
  for (const language of languages) {
    assert.equal(config.appLanguageFromLocale(config.normalizeAppLocale(language)), language);
    assert.ok(existsSync("public" + getAppLanguageOption(language).flagSrc));
  }
  for (const input of ["tr", "TR", "tr_TR", "tr-TR", "tr-CY"]) {
    assert.equal(config.normalizeAppLocale(input), "tr-TR");
    assert.equal(config.htmlLanguageFromLocale(input), "tr");
    assert.equal(config.buildLocalizedDashboardPath(input), "/dashboard?lang=tr");
    assert.equal(normalizeAppLanguage(input), "tr");
  }
  for (const name of ["turc", "Turkish", "Türkçe", "TÜRKÇE"]) assert.equal(getAppLanguageOption(name).label, "Türkçe");
  assert.equal(config.appLocaleFromAcceptLanguage("fr;q=0.4,tr-TR;q=0.9,en;q=0.7"), "tr-TR");
  assert.equal(config.appLocaleFromAcceptLanguage("tr;q=0,en"), "en-GB");
  assert.equal(config.normalizeAppLocale("xx"), "fr-FR");
  assert.equal(getMobileShortcutLabel("channels", "tr-TR"), "Kanallar");
});

test("the loader returns the complete Turkish catalogue and formats Turkish UI messages", async () => {
  const { loadAppMessages } = load<{loadAppMessages(locale: string): Promise<TurkishMessages>}>("i18n/messages.ts", (name) => {
    if (name === "./config") return config;
    assert.match(name, /^\.\.\/messages\/tr-TR\/\w+\.json$/);
    return { default: JSON.parse(readFileSync(name.slice(3), "utf8")) };
  });
  const messages = await loadAppMessages("tr");
  assert.deepEqual(Object.keys(messages).sort(), readdirSync("messages/fr-FR").filter(f => f.endsWith(".json")).map(f => f.slice(0, -5)).sort());
  assert.doesNotMatch(JSON.stringify(messages), /QX\d{3}Z|\[1\d{4}\]|\uFFFD/);
  const t = createTranslator({ locale: "tr-TR", messages, onError(error) { throw error; } });
  assert.equal(t("auth.login.submit"), "Giriş yap");
  assert.equal(t("auth.login.passwordPlaceholder"), "Şifre");
  assert.equal(t("dashboard.siteWorkspace.siteEditCenterTitle"), "Başlığı ortala");
  assert.equal(t("agent.recipients_added", {count: 1234}), "1.234 alıcı eklendi.");
  assert.equal(t("agent.attachments_added", {count: 1}), "Ek eklendi.");
  assert.equal(t("agenda.value_evenement_value_ea491d64", {value0: 3, value1: "s"}), "3 etkinlik");
  assert.equal(t("crm.value_contact_value_selectionne_value_76477fae", {value0: 2, value1: "s", value2: "s"}), "2 kişi seçildi");
});

test("an explicit recipient locale takes priority over the operator's cookie, then browser preferences", async () => {
  let cookie: string | null = "fr-FR";
  const modules: Record<string, unknown> = {
    "./config": config,
    "./messages": { loadAppMessages: async (locale: string) => ({ locale }) },
    "next/headers": {
      cookies: async () => ({ get: (name: string) => name === config.APP_LOCALE_COOKIE && cookie ? {value: cookie} : undefined }),
      headers: async () => ({ get: () => "tr-TR, en;q=0.8" }),
    },
    "next-intl/server": { getRequestConfig: (fn: unknown) => fn },
  };
  const { default: getConfig } = load<{ default(options?: {locale?: string}): Promise<{locale: string, messages: {locale: string}}> }>("i18n/request.ts", name => modules[name]);
  assert.equal((await getConfig({ locale: "tr-TR" })).messages.locale, "tr-TR");
  assert.equal((await getConfig()).locale, "fr-FR");
  cookie = null;
  assert.equal((await getConfig()).locale, "tr-TR");
  cookie = "tr-TR";
  assert.equal((await getConfig({ locale: "de-DE" })).locale, "de-DE");
});
