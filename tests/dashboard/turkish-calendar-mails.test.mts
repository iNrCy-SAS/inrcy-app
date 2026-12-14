import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as communication from "../../lib/clientCommunication.ts";

type Mail = { subject: string; text: string; html: string };
type Builder = (...args: unknown[]) => Mail;

// Load only the native builders. No account, cron, mail transport or network calls.
function mailBuilder(route: string, name: string): Builder {
  const source = readFileSync(new URL(`../../app/api/${route}/route.ts`, import.meta.url), "utf8");
  const {outputText} = ts.transpileModule(source + "\nexport { " + name + " };", {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  });
  const result: Record<string, Builder> = {};
  const imports: Record<string, unknown> = {
    "@/lib/clientCommunication": communication,
    "@/lib/env": {optionalEnv: (_: string, fallback: string) => fallback},
    "@/lib/observability/withApi": {withApi: (handler: unknown) => handler},
  };
  new Function("require", "exports", outputText)((key: string) => imports[key] ?? {}, result);
  return result[name];
}

const confirmation = mailBuilder("calendar/events", "buildConfirmationMail");
const reminder = mailBuilder("cron/calendar-reminders", "buildReminderMail");
const rejection = mailBuilder("calendar/appointment-requests", "buildRejectionMail");
const row = {title: "Ölçüm ve görüşme", location: "İstanbul", start_at: "2026-03-31T22:30:00Z", end_at: "2026-03-31T23:30:00Z"};
const meta = {contact: {first_name: "Çağla", last_name: "Işık", email: "fixture@example.test", phone: "0123"}};
const pro = {kind: "pro", firstName: "Ayşe", companyName: "Güneş & Şirketi"};
const contact = {kind: "contact", firstName: "Çağla", lastName: "Işık"};
const clientPreferences = communication.buildCalendarMailPreferences({
  app_language: "fr", client_language: "tr", date_format: "d MMMM yyyy", timezone: "Europe/Istanbul",
});

test("Actual calendar mail templates preserve Turkish Unicode in headers, HTML and plain text", () => {
  const args = {row, meta, recipient: contact, pro, clientPreferences};
  const created = confirmation({...args, mode: "created"});
  const changed = confirmation({...args, mode: "updated"});
  const rejected = rejection(args);
  const upcoming = reminder(row, meta, 45, contact, pro, clientPreferences);
  assert.match(created.subject, /Randevunuz onaylandı.*Ölçüm ve görüşme/);
  assert.match(changed.subject, /Randevunuz güncellendi.*Ölçüm ve görüşme/);
  assert.match(rejected.subject, /onaylanamadı.*Güneş & Şirketi/);
  assert.match(upcoming.html, /HATIRLATMA 45 DAKİKA ÖNCE/);
  for (const mail of [created, changed, rejected, upcoming]) {
    assert.match(mail.html, /<html lang="tr"/);
    assert.match(mail.text, /Merhaba Çağla Işık,/);
    assert.match(mail.text, /1 Nisan 2026/);
    assert.match(mail.text, /01:30/);
    assert.doesNotMatch(mail.html, /Güneş & Şirketi/);
    assert.doesNotMatch(mail.text, /Bonjour|Votre rendez-vous/);
  }
  const dirty = confirmation({...args, mode: "created", row: {...row, title: "İş\r\nÖlçümü\u0000"}});
  assert.match(dirty.subject, /İş Ölçümü$/);
  assert.doesNotMatch(dirty.subject, /\p{Cc}/u);
});

test("The professional's Turkish selection is independent of the client and guest languages", () => {
  const preferences = communication.buildCalendarMailPreferences({app_language: "tr", client_language: "fr"});
  const args = {row, meta, pro, mode: "updated", clientPreferences: preferences};
  const proConfirmation = confirmation({...args, recipient: pro});
  const proReminder = reminder(row, meta, 120, pro, pro, preferences);
  for (const mail of [proConfirmation, proReminder]) {
    assert.match(mail.html, /<html lang="tr"/);
    assert.match(mail.subject, /Çağla Işık/);
    assert.match(mail.text, /Merhaba Ayşe,/);
    assert.match(mail.text, /Müşterinin e-posta adresi/);
    assert.doesNotMatch(mail.text, /Bonjour|Votre rendez-vous/);
  }
  assert.match(proReminder.html, /Müşteriyi ara/);
  assert.match(confirmation({...args, recipient: contact}).html, /<html lang="fr"/);
  assert.match(confirmation({...args, recipient: {...contact, kind: "guest"}}).html, /<html lang="fr"/);
  assert.match(reminder(row, meta, 120, pro, pro, clientPreferences).html, /<html lang="fr"/);
  assert.match(reminder(row, meta, 120, contact, pro, preferences).html, /<html lang="fr"/);
});
