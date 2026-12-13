import assert from "node:assert/strict";
import test from "node:test";
import {
  CLIENT_LANGUAGE_OPTIONS, buildClientExchangePreferences, buildDocumentMailTexts,
  formatClientCurrency, formatClientDateTime, getCalendarClientTexts, getClientLocale,
  getDocumentClientTexts, getDocumentOperationCategoryLabel, getDocumentPaymentLabel,
  getDocumentStatusLabel, normalizeClientLanguage,
} from "../../lib/clientCommunication.ts";
import {
  DEFAULT_GENERAL_PREFERENCES, GENERAL_PREFERENCE_VALUES, parseGeneralPreferencesPatch, projectGeneralPreferences,
} from "../../lib/generalPreferences.ts";
import {
  INRBADGE_LANGUAGE_OPTIONS, getInrBadgeLocale, getInrBadgeTexts, normalizeInrBadgeLanguage,
} from "../../lib/inrBadgeLanguage.ts";

const preferences = buildClientExchangePreferences({ client_language: "tr" });

test("Turkish is selectable for client exchanges and iNr’Badge, independently of billing and time zone", () => {
  const values = CLIENT_LANGUAGE_OPTIONS.map(({value}) => value);
  assert.deepEqual(values, GENERAL_PREFERENCE_VALUES.clientLanguage);
  assert.deepEqual(values, INRBADGE_LANGUAGE_OPTIONS.map(({value}) => value));
  for (const options of [CLIENT_LANGUAGE_OPTIONS, INRBADGE_LANGUAGE_OPTIONS]) {
    assert.equal(options.find(({value}) => value === "tr")?.label, "Türkçe");
  }
  for (const code of ["TR", "tr-TR", "tr_TR"]) {
    assert.equal(normalizeClientLanguage(code), "tr");
    assert.equal(normalizeInrBadgeLanguage(code), "tr");
    assert.equal(getClientLocale(code), "tr-TR");
    assert.equal(getInrBadgeLocale(code), "tr-TR");
  }
  assert.equal(normalizeClientLanguage("Türkçe"), "tr");
  assert.equal(normalizeClientLanguage("unknown"), "fr");
  assert.equal(normalizeInrBadgeLanguage("unknown"), "fr");
  assert.deepEqual(parseGeneralPreferencesPatch({clientLanguage: "tr"}), {clientLanguage: "tr"});
  assert.deepEqual(projectGeneralPreferences({client_language: "tr"}), {...DEFAULT_GENERAL_PREFERENCES, clientLanguage: "tr"});
  assert.equal(preferences.currency, "EUR");
  assert.equal(preferences.timezone, "Europe/Paris");
  assert.equal(preferences.locale, "tr-TR");
  assert.match(formatClientCurrency(1234.56, preferences), /1\.234,56/);
  const local = buildClientExchangePreferences({client_language: "tr", date_format: "d MMMM yyyy", timezone: "Europe/Istanbul", currency: "USD"});
  assert.equal(local.currency, "USD");
  assert.equal(formatClientDateTime("2026-03-31T22:30:00Z", local), "1 Nisan 2026 01:30");
  assert.deepEqual(parseGeneralPreferencesPatch({timezone: local.timezone}), {timezone: "Europe/Istanbul"});
});

test("Turkish documents and messages preserve Turkish letters, names and references", () => {
  const document = getDocumentClientTexts("tr");
  assert.deepEqual(document.titles, { invoice: "FATURA", depositInvoice: "AVANS FATURASI", creditNote: "ALACAK DEKONTU", quote: "FİYAT TEKLİFİ" });
  assert.equal(document.labels.discount, "İndirim");
  assert.equal(document.labels.vat, "KDV");
  assert.equal(document.labels.signature, "İmza");
  assert.equal(document.labels.quoteValidity(15), "Bu teklif 15 gün geçerlidir.");
  assert.equal(getDocumentPaymentLabel("tr", "virement"), "Banka havalesi");
  assert.equal(getDocumentOperationCategoryLabel("tr", "mixte"), "Satış ve hizmet");
  assert.equal(getDocumentStatusLabel("tr", "paye"), "Ödendi");
  assert.equal(getDocumentStatusLabel("tr", "annule"), "İptal edildi");
  for (const kind of ["devis", "facture"] as const) {
    const mail = buildDocumentMailTexts(kind, preferences, "  Çağla Işık  ", " İŞ-42 ");
    assert.match(mail.subject, /^İŞ-42 numaralı/);
    assert.match(mail.text, /^Merhaba Çağla Işık,\n\nİŞ-42 numaralı/);
    assert.match(mail.text, /ekte bulabilirsiniz/);
    const plain = buildDocumentMailTexts(kind, preferences);
    assert.equal(plain.subject, kind === "devis" ? "Fiyat teklifiniz" : "Faturanız");
    assert.match(plain.text, /^Merhaba,\n\n/);
    assert.doesNotMatch(plain.text, /numaralı|undefined|null/);
  }
});

test("Public booking, lead capture and appointment notifications use Turkish even when other languages are available", () => {
  const badge = getInrBadgeTexts("tr-TR");
  assert.deepEqual(Object.keys(badge).sort(), Object.keys(getInrBadgeTexts("fr")).sort());
  assert.equal(badge.appointment, "Randevu al");
  assert.equal(badge.leadSubmit, "Bilgilerimi gönder");
  assert.equal(badge.rdvSubmit, "Talebi gönder");
  assert.equal(badge.install, "Ana ekrana ekle");
  const calendar = getCalendarClientTexts("tr-TR");
  assert.equal(calendar.htmlLang, "tr");
  assert.equal(calendar.generic.greeting("İpek"), "Merhaba İpek,");
  assert.equal(calendar.confirmation.subjectCreated("Ölçüm"), "Randevunuz onaylandı – Ölçüm");
  assert.match(calendar.confirmation.subjectUpdated("Ölçüm"), /güncellendi – Ölçüm/);
  assert.match(calendar.rejection.subject("Şirket"), /onaylanamadı – Şirket/);
  assert.equal(calendar.reminder.offsetLabel(120), "2 saat önce");
  assert.equal(calendar.reminder.offsetLabel(45).toLocaleUpperCase(calendar.htmlLang), "45 DAKİKA ÖNCE");
  assert.match(calendar.reminder.subject(calendar.reminder.offsetLabel(45), "Ölçüm"), /45 dakika önce.*Ölçüm/);
});
