import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import ts from "typescript";
import { APP_LOCALES } from "../../i18n/config.ts";
import { catalogTranslator } from "../helpers/catalog-translator.mts";
import * as lifecycle from "../../lib/visioAppointmentLifecycle.ts";
import * as agendaPolicy from "../../lib/visioTeamAgendaRequestPolicy.ts";

type View = ReactElement;
const viewer = {userId: "fixture", email: "fixture@example.test", name: "Çağla Işık"};

function load<T>(file: string, imports: Record<string, unknown>, fetch?: () => Promise<Response>): T {
  const source = readFileSync(new URL(`../../app/equipe/agenda/${file}.tsx`, import.meta.url), "utf8");
  const {outputText} = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true},
  });
  const result: Record<string, unknown> = {};
  const deps: Record<string, unknown> = {"react/jsx-runtime": jsx, "./teamAgenda.module.css": {}, ...imports};
  new Function("exports", "require", "fetch", outputText)(result, (name: string) => {
    assert.ok(Object.hasOwn(deps, name), name);
    return deps[name];
  }, fetch);
  return result.default as T;
}

test("team agenda keeps the redirect and checks team access before showing a translated denial", async () => {
  for (const locale of APP_LOCALES) {
    const t = catalogTranslator("agenda", locale);
    let signedIn = false, allowed = false, authChecks = 0;
    const page = load<() => Promise<View>>("page", {
      "next/navigation": {redirect: (url: string) => { throw Error(url); }},
      "next-intl/server": {getLocale: async () => locale, getTranslations: async (namespace: string) => catalogTranslator(namespace, locale)},
      "@/lib/supabaseServer": {createSupabaseServer: async () => ({auth: {getUser: async () => ({data: {user: signedIn ? viewer : null}})}})},
      "@/lib/visioTeamAccess": {getVisioTeamActor: async () => { authChecks++; return allowed ? viewer : null; }},
      "./TeamAgendaClient": ({initialViewer}: {initialViewer: typeof viewer}) => initialViewer.name,
    });
    await assert.rejects(page(), /login\?next=%2Fequipe%2Fagenda/);
    assert.equal(authChecks, 0);
    signedIn = true;
    const denied = renderToStaticMarkup(await page());
    if (locale === "tr-TR") assert.match(denied, /Ekip erişimi gerekiyor/);
    if (locale === "fr-FR") assert.match(denied, /Accès équipe requis/);
    for (const key of ["team_denied", "team_access", "team_dashboard"]) assert.ok(denied.includes(t(key)), locale + " " + key);
    assert.ok(denied.includes(`lang="${locale}"`));
    assert.match(denied, /href="\/dashboard"/);
    assert.doesNotMatch(denied, /Çağla/);
    allowed = true;
    assert.equal(renderToStaticMarkup(await page()), viewer.name);
    assert.equal(authChecks, 2);
  }
});

test("team agenda localizes displayed dates and statuses without changing Paris time or transition IDs", () => {
  const appointments = lifecycle.VISIO_APPOINTMENT_STATUSES.map((status, index) => ({
    id: String(index), title: "İzmir — Çağla Işık", currentMemberId: "", currentMemberName: "Non attribué",
    start: "2099-12-01T22:30:00Z", end: "2099-12-02T00:00:00Z", allDay: index === 5,
    status, statusLabel: lifecycle.VISIO_APPOINTMENT_STATUS_LABELS[status], sourceType: "booking",
    meetUrl: "https://meet.example.test", managedLifecycle: true, legacyLifecycle: true,
  }));
  for (const locale of APP_LOCALES) {
    const t = catalogTranslator("agenda", locale);
    // Render the actual component with a loaded list and the first editor open.
    const state = [appointments, [], false, false, "", "", "", "", "0", "2099-12-01T23:30"];
    const client = load<(props: {initialViewer: typeof viewer}) => View>("TeamAgendaClient", {
      "next-intl": {useLocale: () => locale, useTranslations: (namespace: string) => catalogTranslator(namespace, locale)},
      "next/image": () => null, "next/link": "a",
      "@/lib/userFacingErrors": {}, "@/lib/inrcyDialog": {},
      "@/lib/visioAppointmentLifecycle": lifecycle, "@/lib/visioTeamAgendaRequestPolicy": agendaPolicy,
      react: {
        useState: (initial: unknown) => [state.shift() ?? initial, () => undefined],
        useRef: (current: unknown) => ({current}),
        useMemo: (build: () => unknown) => build(),
        useEffect: () => undefined,
        useCallback: (callback: unknown) => callback,
      },
    });
    const markup = renderToStaticMarkup(client({initialViewer: viewer}));
    assert.match(markup, /İzmir — Çağla Işık/);
    assert.match(markup, /value="appointment_cancelled"/);
    assert.match(markup, /href="\/dashboard\/admin"/);
    assert.ok(markup.includes(`lang="${locale}"`));
    for (const key of ["team_title", "team_unassigned", "team_close", "team_all_day", "team_resend", "team_date_note", "team_privacy"]) {
      assert.ok(markup.includes(t(key)), locale + " " + key);
    }
    for (const status of lifecycle.VISIO_APPOINTMENT_STATUSES) {
      const label = t(`team_${status}`);
      assert.ok(markup.includes(label), locale + " " + status);
      if (locale === "fr-FR") assert.equal(label, lifecycle.VISIO_APPOINTMENT_STATUS_LABELS[status]);
    }
    assert.ok(markup.includes(t("team_hours_minutes", { hours: 1, minutes: 30 })), locale);
    assert.match(markup, /value="2099-12-01T23:30"/);
    if (locale !== "fr-FR") assert.doesNotMatch(markup, /Attribution des rendez-vous|Non attribué|Changer le statut|Aujourd’hui/i);
    if (locale === "tr-TR") {
      for (const label of ["Randevu atamaları", "1 Aralık 2099", "23:30", "1 sa 30 dk", "Tüm gün",
        "Atanmadı", "Kapat", "Bağlantıyı yeniden gönder", "Randevuyu onayla", "Randevusuz kayıt",
        "Randevu planlandı", "Randevulu kayıt", "Kayıt iptal edildi", "Randevu iptal edildi",
        "Randevu gerçekleşti ve imza alındı"]) assert.ok(markup.includes(label), label);
      assert.doesNotMatch(markup, /rendez-vous|Non attribué|Fermer|Changer le statut|Aujourd’hui/i);
    } else if (locale === "fr-FR") {
      assert.match(markup, /Attribution des rendez-vous/);
      assert.match(markup, /1 décembre 2099/);
      assert.match(markup, /23h30/);
      assert.match(markup, /Durée conservée : 1 h 30/);
      assert.match(markup, /Toute la journée/);
    }
  }
});
