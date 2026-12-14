import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = process.cwd();
const read = (relativePath: string) => readFileSync(join(root, relativePath), "utf8");
const readJson = <T,>(relativePath: string) => JSON.parse(read(relativePath)) as T;
const locales = readdirSync(join(root, "messages"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

type DashboardMessages = {
  personalization: {
    title: string;
    companyTitle: string;
    communicationTitle: string;
  };
  userMenu: { activity: string; profile: string };
  drawer: { titles: { activite: string; profil: string } };
  generatorSteps: {
    activity: { shortLabel: string };
    profile: { shortLabel: string };
  };
  setupAlert: {
    bothIncomplete: string;
    profileIncomplete: string;
    activityIncomplete: string;
  };
};

type MediaMessages = {
  ai_generator_made_inrcy_hint: string;
  ai_generator_signal_profile: string;
  ai_generator_stage_profile: string;
  ai_generator_video_creation_detail: string;
  ai_generator_image_creation_detail: string;
  ai_generator_subject_profile: string;
  ai_generator_subject_profile_hint: string;
  ai_generator_booster_context: string;
  ai_generator_booster_activity_context: string;
  ai_generator_narration_hint: string;
  ai_generator_video_timing_hint: string;
};

const businessDnaSubjectByLocale: Record<string, string> = {
  "de-DE": "Unternehmens-DNA",
  "en-GB": "Business DNA",
  "es-ES": "ADN de la empresa",
  "fr-FR": "ADN de l’entreprise",
  "it-IT": "DNA aziendale",
  "nl-NL": "Bedrijfs-DNA",
  "pt-PT": "ADN da empresa",
  "th-TH": "DNA ของธุรกิจ",
  "tr-TR": "Şirket DNA'sı",
  "zh-CN": "企业 DNA",
};

const legacyProfileWordByLocale: Record<string, RegExp> = {
  "de-DE": /\bProfile?s?\b/i,
  "en-GB": /\bprofiles?\b/i,
  "es-ES": /\bperfiles?\b/i,
  "fr-FR": /\bprofils?\b/i,
  "it-IT": /\bprofil[oi]\b/i,
  "nl-NL": /\bprofiel(?:en)?\b/i,
  "pt-PT": /\bperfil\b|\bperfis\b/i,
  "th-TH": /โปรไฟล์/,
  "tr-TR": /\bprofil[\p{L}]*\b/iu,
  "zh-CN": /个人资料/,
};

const legacyActivityLabelByLocale: Record<string, RegExp> = {
  "de-DE": /Meine Aktivitäten|Meine Tätigkeit/i,
  "en-GB": /My Activity|My Business/i,
  "es-ES": /Mi actividad/i,
  "fr-FR": /Mon activité/i,
  "it-IT": /La mia attività/i,
  "nl-NL": /Mijn activiteiten?|Mijn bedrijfsactiviteit/i,
  "pt-PT": /Minha atividade|A minha atividade|Meu Negócio/i,
  "th-TH": /กิจกรรมของฉัน/,
  "tr-TR": /Faaliyetim|Etkinliğim|İşletmem/iu,
  "zh-CN": /我的活动|我的业务/,
};

test("all dashboard entry points expose one Profile destination", () => {
  assert.deepEqual(locales, Object.keys(businessDnaSubjectByLocale).sort());

  for (const locale of locales) {
    const dashboard = readJson<DashboardMessages>(`messages/${locale}/dashboard.json`);
    assert.equal(dashboard.userMenu.activity, dashboard.userMenu.profile, `${locale}: menu`);
    assert.equal(dashboard.drawer.titles.activite, dashboard.drawer.titles.profil, `${locale}: drawer`);
    assert.equal(
      dashboard.generatorSteps.activity.shortLabel,
      dashboard.generatorSteps.profile.shortLabel,
      `${locale}: generator recommendation`,
    );
    assert.equal(dashboard.setupAlert.profileIncomplete, dashboard.setupAlert.bothIncomplete, `${locale}: alert profile`);
    assert.equal(dashboard.setupAlert.activityIncomplete, dashboard.setupAlert.bothIncomplete, `${locale}: alert business details`);
  }
});

test("media generation consistently presents the professional source as Business DNA", () => {
  for (const locale of locales) {
    const media = readJson<MediaMessages>(`messages/${locale}/media.json`);
    assert.equal(
      media.ai_generator_subject_profile,
      businessDnaSubjectByLocale[locale],
      `${locale}: media subject`,
    );

    const visibleCopy = [
      media.ai_generator_made_inrcy_hint,
      media.ai_generator_signal_profile,
      media.ai_generator_stage_profile,
      media.ai_generator_video_creation_detail,
      media.ai_generator_image_creation_detail,
      media.ai_generator_subject_profile_hint,
      media.ai_generator_booster_context,
      media.ai_generator_booster_activity_context,
      media.ai_generator_narration_hint,
      media.ai_generator_video_timing_hint,
    ].join(" ");
    assert.doesNotMatch(
      visibleCopy,
      legacyProfileWordByLocale[locale],
      `${locale}: legacy Profile wording`,
    );
    assert.doesNotMatch(visibleCopy, legacyActivityLabelByLocale[locale], `${locale}: legacy media wording`);
  }
});

test("GPS directs business details to the unified personalization workspace", () => {
  const gpsKeys = [
    "avant_de_publier_ou_d_analyser_d71524fb",
    "avant_de_publier_ou_d_envoyer_622660b3",
    "chaque_donnee_a_un_seul_emplacement_357d476c",
    "chaque_donnee_a_un_seul_emplacement_5b3dbeae",
    "les_horaires_publics_de_mon_activite_33aa1e9a",
    "les_horaires_publics_de_mon_activite_b187c890",
    "mon_activite_6c9c1750",
    "mon_activite_7732bf80",
    "mon_activite_est_precise_et_a_08276404",
    "mon_activite_est_renseignee_et_les_337741fe",
    "ouvrir_mon_activite_2786763e",
    "remplir_mon_activite_metier_prestations_speciali_47667b2a",
    "utiliser_mon_activite_pour_le_metier_9afc1af8",
    "verifier_mon_activite_mon_profil_et_c02fc29a",
    "votre_activite_votre_profil_et_votre_cd0c8c24",
  ];

  for (const locale of locales) {
    const gps = readJson<Record<string, string>>(`messages/${locale}/gps.json`);
    const { personalization } = readJson<DashboardMessages>(`messages/${locale}/dashboard.json`);
    const visibleCopy = gpsKeys.map((key) => String(gps[key] ?? "")).join(" ");
    assert.equal(gps.ouvrir_mon_activite_2786763e, personalization.companyTitle, `${locale}: unified business destination`);
    assert.ok(gps.avant_de_publier_ou_d_analyser_d71524fb.includes(personalization.title), `${locale}: personalization entry point`);
    assert.ok(visibleCopy.includes(personalization.communicationTitle), `${locale}: communication destination`);
    // "My business" is now the current section title, rather than a separate legacy Activity screen.
    const copyOutsideCurrentCompanyTitle = visibleCopy.replaceAll(personalization.companyTitle, "[company]");
    assert.doesNotMatch(copyOutsideCurrentCompanyTitle, legacyActivityLabelByLocale[locale], `${locale}: legacy GPS wording`);
  }

  for (const sourcePath of ["app/dashboard/gps/noticeContent.ts", "app/dashboard/gps/gpsEditionPolicy.ts"]) {
    const source = read(sourcePath);
    assert.match(source, /label: "mon_profil_faa6d321", href: "\/dashboard\/personnalisation\?section=company"/);
    assert.match(source, /label: "configuration_ia_f620c8d8", href: "\/dashboard\/personnalisation\?section=communication"/);
    assert.doesNotMatch(source, /href: "\/dashboard\?panel=(?:profil|activite)(?:[&"])/);
  }
});

test("hard-coded AI, quality and notification copy also uses Profile", () => {
  const boosterPrompt = read("app/api/booster/generate/route.ts");
  const mailPrompt = read("lib/templateAiGeneration.ts");
  const searchQuality = read("lib/inrSearchQuality.ts");
  const notifications = read("lib/notifications.ts");

  assert.doesNotMatch(boosterPrompt, /de Mon activité, de Mon profil/);
  assert.doesNotMatch(mailPrompt, /Profil \/ Activité/);
  assert.doesNotMatch(searchQuality, /métier dans Mon activité/);
  assert.doesNotMatch(notifications, /Complétez votre activité|Ouvrir mon activité/);
  assert.match(notifications, /row\.kind === "onboarding_complete_activity"[\s\S]*title: "Complétez votre profil"/);
});
