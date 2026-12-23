import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = process.cwd();
const read = (relativePath: string) => readFileSync(join(root, relativePath), "utf8");

test("legacy GPS links open unified help and search selects the matching guide", () => {
  const page = read("app/dashboard/gps/page.tsx");
  const guide = read("app/dashboard/_components/DashboardUsageGuide.tsx");
  const model = read("app/dashboard/_components/dashboardUsageGuideModel.ts");
  assert.match(page, /redirect\("\/dashboard\?help=1"\)/);
  assert.match(guide, /const current = content\[selection\]/);
  assert.match(guide, /searchTerms\.every\(term => searchable\.includes\(term\)\)/);
  assert.match(guide, /onClick=\{\(\) => select\(theme\)\}/);
  assert.match(guide, /onChange=\{select\}/);
  assert.match(guide, /setSelection\(next\)/);
  assert.match(guide, /headingRef\.current\?\.focus/);
  assert.match(model, /getGpsSectionsForEdition\(edition, metaPilotEnabled, accountingAccess\)/);
});

test("the GPS documents onboarding, legal settings, media optimization and mobile recovery", () => {
  const content = read("app/dashboard/gps/noticeContent.ts");
  const messages = JSON.parse(read("messages/fr-FR/gps.json")) as Record<string, string>;

  for (const articleId of [
    "demarrer-rangement",
    "booster-medias",
    "booster-bilan",
    "documents-legal",
    "problemes-mobile-reseau",
    "problemes-vocal",
  ]) {
    assert.match(content, new RegExp(`id: "${articleId}"`));
  }

  assert.ok(Object.values(messages).some((message) => message.includes("1 vidéo de 300 Mo maximum")));
  assert.ok(Object.values(messages).some((message) => message.includes("50 Mo maximum par image et 75 Mo pour la vidéo")));
});

test("legal documents keep their expected dates, with privacy updated for Meta and CGA for video credits, and no Trustpilot", () => {
  const docs = read("app/legal/_components/legalDocs.tsx");
  const shell = read("app/legal/_components/LegalPageShell.tsx");
  const cga = read("app/legal/_components/CgaContent.tsx");
  const privacy = read("app/legal/_components/ConfidentialiteContent.tsx");
  const mentions = read("app/legal/_components/MentionsLegalesContent.tsx");
  const legalText = read("app/legal/_components/LegalTextContent.tsx");
  const templates = read("lib/messageTemplates.ts");
  const cgaPage = read("app/legal/cga/page.tsx");
  const privacyPage = read("app/legal/confidentialite/page.tsx");
  const mentionsPage = read("app/legal/mentions-legales/page.tsx");
  const publicMessages = JSON.parse(read("messages/fr-FR/public.json")) as Record<string, string>;
  const legalMessages = JSON.parse(read("messages/fr-FR/legal.json")) as Record<string, string>;
  const settingsMessages = JSON.parse(read("messages/fr-FR/settings.json")) as Record<string, string>;

  const documentDates = Object.fromEntries(Array.from(
    docs.matchAll(/(?:"(mentions-legales)"|(confidentialite|cga)):\s*\{[^}]*?subtitleKey:\s*"([^"]+)"/g),
    (match) => [match[1] ?? match[2], match[3]],
  ));
  assert.deepEqual(documentDates, {
    confidentialite: "derniere_mise_a_jour_12_10_2026_meta",
    "mentions-legales": "derniere_mise_a_jour_04_10_2026_7a4f81d2",
    cga: "version_du_11_10_2026_video_credits",
  });
  assert.equal(publicMessages.derniere_mise_a_jour_04_10_2026_7a4f81d2, "Dernière mise à jour : 04/10/2026");
  assert.equal(publicMessages.version_du_04_10_2026_51f2b1b8, "Version du 04/10/2026");
  assert.equal(publicMessages.version_du_11_10_2026_video_credits, "Version mise à jour le 23 décembre 2026.");
  assert.match(legalMessages.cga_0054_2b9f75aa, /14 jours calendaires/);
  assert.equal(settingsMessages.version_du_11_10_2026_video_credits, publicMessages.version_du_11_10_2026_video_credits);
  assert.equal(legalMessages.cga_0436_revision_20261004, publicMessages.version_du_11_10_2026_video_credits);
  assert.match(cgaPage, /subtitle=\{i18nT\("version_du_11_10_2026_video_credits"\)\}/);
  assert.match(cgaPage, /revision=\{i18nT\("version_du_11_10_2026_video_credits"\)\}/);
  assert.equal(publicMessages.derniere_mise_a_jour_12_10_2026_meta, "Dernière mise à jour : 12/10/2026");
  assert.equal(settingsMessages.derniere_mise_a_jour_12_10_2026_meta, publicMessages.derniere_mise_a_jour_12_10_2026_meta);
  assert.equal(legalMessages.confidentialite_0601_revision_20261004, "Version mise à jour le 12 octobre 2026.");
  assert.match(privacyPage, /derniere_mise_a_jour_12_10_2026_meta/);
  assert.match(privacyPage, /revision=\{i18nT\("derniere_mise_a_jour_12_10_2026_meta"\)\}/);
  assert.doesNotMatch(mentionsPage, /revision=/);
  assert.match(shell, /version_juridique_synchronisee_le_04_10_2026_68a90e11/);
  assert.match(shell, /props\.revision \?\? i18nT\("version_juridique_synchronisee_le_04_10_2026_68a90e11"\)/);
  assert.match(shell, /subtitle/);
  assert.ok(Object.values(legalMessages).some((message) => message.includes("1 vidéo source jusqu’à 300 Mo")));
  assert.match(legalText, /useTranslations\("legal"\)/);
  assert.match(cga, /document="cga"/);
  assert.match(privacy, /document="confidentialite"/);
  assert.match(mentions, /document="mentions-legales"/);

  for (const source of [JSON.stringify(legalMessages), templates]) {
    assert.doesNotMatch(source, /Trustpilot/i);
  }
});
