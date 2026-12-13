import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as badgeTexts from "../../lib/inrBadgeProfessionalTexts.ts";
import * as communication from "../../lib/clientCommunication.ts";
import * as edition from "../../lib/inrBadgeEditionPolicy.ts";
import * as dashboardEdition from "../../lib/dashboardEdition.ts";

type Message = Record<string, string>;
type Endpoint = "lead" | "appointment-request";

async function preview(route: Endpoint, appLanguage: string, accountEdition: "standard" | "premium") {
  const account = "fixture-account";
  const mails: Message[] = [], notifications: Message[] = [];
  const rows: Record<string, object> = {
    profiles: {contact_email: "owner@example.test", company_legal_name: "Güneş & Şirketi"},
    business_profiles: {app_language: appLanguage, client_language: appLanguage === "tr" ? "fr" : "tr"},
    pro_tools_configs: {settings: {}},
  };
  const db = { from(table: string) {
    return {
      select(columns: string) {
        if (table === "business_profiles") assert.match(columns, /app_language/);
        return this;
      },
      eq(key: string, value: string) { assert.equal(key, "user_id"); assert.equal(value, account); return this; },
      maybeSingle: async () => ({data: rows[table]}),
      lt() { return this; }, gt() { return this; }, limit: async () => ({data: []}),
      insert(payload: Message) { assert.equal(table, "agenda_events"); assert.equal(payload.user_id, account); return this; },
      single: async () => ({data: {id: "pending-appointment"}}),
    };
  }};
  const imports: Record<string, unknown> = {
    "next/server": {NextResponse: Response},
    "@/lib/clientCommunication": communication,
    "@/lib/inrBadgeProfessionalTexts": badgeTexts,
    "@/lib/inrBadgeEditionPolicy": edition,
    "@/lib/dashboardEdition": dashboardEdition,
    "@/lib/dashboardEditionServer": {getDashboardEditionForAccountId: async () => accountEdition},
    "@/lib/inrBadge": {extractInrBadgeUserIdFromSlug: () => account},
    "@/lib/inrSearchEligibility": {getNativeChannelPublicationEligibility: async () => ({inrbadge: {allowed: true}})},
    "@/lib/rateLimit": {enforceRateLimit: async () => null, getClientIp: () => "127.0.0.1"},
    "@/lib/supabaseAdmin": {supabaseAdmin: db},
    "@/lib/env": {optionalEnv: () => "fixture"},
    "@/lib/inrBadgeAnalytics": {recordInrBadgeEvent: async () => undefined},
    "@/lib/crmContactDedupe": {upsertCrmContactWithoutDuplicate: async () => ({id: "contact", created: true})},
    "@/lib/notificationWriter": {insertNotificationOnce: async (item: Message) => notifications.push(item)},
    "@/lib/txMailer": {sendTxMail: async (item: Message) => mails.push(item)},
    "@/lib/inrBadgeSettings": {
      normalizeInrBadgeShareSettings: () => ({appointment: true}),
      resolveInrBadgeAppointmentSettings: () => ({minNoticeHours: 1}),
      getInrBadgeAppointmentDaySlots: () => [{startTime: "08:00", endTime: "18:00", durationMinutes: 30}],
    },
  };
  const source = readFileSync(new URL(`../../app/api/inrbadge/${route}/route.ts`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
  const api: Record<string, (request: Request) => Promise<Response>> = {};
  new Function("require", "exports", "process", code)((key: string) => {
    assert.ok(Object.hasOwn(imports, key), key);
    return imports[key];
  }, api, {env: {}});
  const response = await api.POST(new Request(`https://app.example.test/api/inrbadge/${route}`, {
    method: "POST",
    body: JSON.stringify({slug: "fixture", name: "Çağla Işık", email: "visitor@example.test", consent: true,
      message: "Ölçü <örneği>", start: "2099-12-01T10:00:00Z", end: "2099-12-01T10:30:00Z"}),
  }));
  assert.equal(response.status, 200);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, "owner@example.test");
  assert.equal(notifications.length, 1);
  return {mail: mails[0], notification: notifications[0]};
}

for (const route of ["lead", "appointment-request"] as const) {
  test(`iNr’Badge ${route} uses the owner language, preserves Turkish names and escapes visitor input`, async () => {
    const {mail, notification} = await preview(route, "tr", route === "lead" ? "standard" : "premium");
    assert.match(mail.html, /<html lang="tr"/);
    assert.match(mail.text, /Çağla Işık/);
    assert.match(mail.html, /Ölçü &lt;örneği&gt;/);
    assert.match(notification.body, /Çağla Işık/);
    assert.doesNotMatch(mail.text + mail.html + notification.body, /Nouvelle demande|Nouveau contact|téléphone|Valider dans/i);
    if (route === "lead") {
      assert.equal(notification.cta_url, "/dashboard/stats");
      assert.doesNotMatch(mail.html, /CRM/);
      assert.match(mail.html, /İletişim bilgilerini/);
    } else {
      assert.match(mail.subject, /yeni randevu talebi/);
      assert.match(notification.body, /Aralık/);
      assert.equal(notification.cta_url, "/dashboard/agenda?request=pending-appointment");
    }
    const french = await preview(route, "fr", "premium");
    assert.match(french.mail.html, /<html lang="fr"/);
    if (route === "lead") assert.equal(french.notification.cta_url, "/dashboard/crm");
  });
}
