import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { evaluateDashboardPreparationCompletion, evaluateDashboardProfileCompletion } from "../../lib/dashboardCompletion.ts";

const root = process.cwd();
const read = (relativePath: string) => readFileSync(join(root, relativePath), "utf8");

const completeProfile = {
  first_name: "Apolline",
  last_name: "Martin",
  phone: "0612345678",
  contact_email: "bonjour@example.fr",
  company_legal_name: "Entreprise exemple",
};

const completeActivity = {
  sector: "[[SECTOR:communication]] Agence de communication",
};

test("completion requires identity and contact details plus sector and profession, without the relocated location", () => {
  assert.equal(
    evaluateDashboardPreparationCompletion(completeProfile, completeActivity).completed,
    true,
  );
  assert.equal(
    evaluateDashboardPreparationCompletion(completeProfile, {
      ...completeActivity,
      opening_days: "",
      opening_hours: "",
      intervention_zones: [],
      services: [],
      strengths: [],
      customer_typologies: [],
    }).completed,
    true,
  );

  for (const field of Object.keys(completeProfile)) {
    assert.equal(
      evaluateDashboardPreparationCompletion(
        { ...completeProfile, [field]: "" },
        completeActivity,
      ).completed,
      false,
      field,
    );
  }

  assert.equal(
    evaluateDashboardPreparationCompletion(completeProfile, { sector: "" }).completed,
    false,
  );
  assert.equal(
    evaluateDashboardPreparationCompletion(completeProfile, {
      sector: "[[SECTOR:communication]]",
    }).completed,
    false,
  );
});

test("Profile completion does not require the implantation fields now edited in Zones", () => {
  assert.equal(evaluateDashboardProfileCompletion(completeProfile).completed, true);
  assert.equal(evaluateDashboardProfileCompletion({ ...completeProfile, hq_zip: "", hq_city: "" }).completed, true);
  assert.deepEqual(evaluateDashboardProfileCompletion({ ...completeProfile, company_legal_name: "", hq_zip: "62000", hq_city: "Arras" }).missingFields, ["company_legal_name"]);
});

test("legal and generator-only values do not block required setup", () => {
  const completionSource = read("lib/dashboardCompletion.ts");
  const profileFieldsBlock = completionSource.match(
    /DASHBOARD_PROFILE_COMPLETION_FIELDS = \[([\s\S]*?)\] as const/,
  )?.[1] ?? "";

  for (const field of Object.keys(completeProfile)) {
    assert.match(profileFieldsBlock, new RegExp(`"${field}"`));
  }
  assert.doesNotMatch(
    profileFieldsBlock,
    /hq_address|hq_country|hq_zip|hq_city|siren|rcs_city|capital_social|vat_number|avg_basket|lead_conversion_rate/,
  );

  const activityFieldsBlock = completionSource.match(
    /DASHBOARD_ACTIVITY_COMPLETION_FIELDS = \[([\s\S]*?)\] as const/,
  )?.[1] ?? "";
  for (const field of ["services", "intervention_zones", "strengths", "customer_typologies"]) {
    assert.doesNotMatch(activityFieldsBlock, new RegExp(`"${field}"`));
  }
  assert.equal(Boolean(completeActivity.sector), true);
  assert.doesNotMatch(completionSource, /opening_days|opening_hours|opening_schedule/);
});

test("the browser completion cache is versioned with the redistributed required fields", () => {
  const completionHook = read("app/dashboard/_hooks/useDashboardCompletionChecks.ts");
  const browserCache = read("lib/browserAccountCache.ts");

  assert.match(
    completionHook,
    /COMPLETION_CACHE_KEY = "inrcy_dashboard_completion_state_v4"/,
  );
  assert.match(browserCache, /"inrcy_dashboard_completion_state_v1"/);
  assert.match(browserCache, /"inrcy_dashboard_completion_state_v2"/);
  assert.match(browserCache, /"inrcy_dashboard_completion_state_v3"/);
  assert.match(browserCache, /"inrcy_dashboard_completion_state_v4"/);
});

test("profile save rejects a missing sector or profession before persistence and success", () => {
  const source = read("app/dashboard/settings/_components/ActivityContent.tsx");
  const saveIndex = source.indexOf("const save = async");
  const guardIndex = source.indexOf("const missingRequiredFields", saveIndex);
  const persistenceIndex = source.indexOf(".upsert(payload", saveIndex);
  const successIndex = source.indexOf("await onActivitySaved?.()", saveIndex);

  assert.ok(saveIndex >= 0);
  assert.ok(guardIndex > saveIndex);
  assert.ok(persistenceIndex > guardIndex);
  assert.ok(successIndex > persistenceIndex);

  const guardSource = source.slice(guardIndex, persistenceIndex);
  assert.match(source.slice(saveIndex, guardIndex), /const submitted = formRef\.current/);
  assert.match(guardSource, /!submitted\.sectorCategory\.trim\(\)/);
  assert.match(guardSource, /!submitted\.sector\.trim\(\)/);
  assert.match(guardSource, /pour_continuer_completez_value_ad238d6f/);
  assert.match(guardSource, /if \(missingRequiredFields\.length > 0\)[\s\S]*return false/);
});

test("the profile form keeps identity while implantation is edited in Business DNA Zones", () => {
  const source = read("app/dashboard/settings/_components/ProfilContent.tsx");
  const dna = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  const location = read("app/dashboard/settings/_components/BusinessLocationFields.tsx");
  assert.match(source, /companyName/);
  assert.doesNotMatch(source, /hqZip|hqCity|hq_zip|hq_city/);
  assert.doesNotMatch(source, /avg_basket|lead_conversion_rate|legal_form|hq_address|siren|rcs_city|capital_social|vat_number/);

  const companyIndex = source.indexOf('value={form.companyName}');
  const emailIndex = source.indexOf('value={form.contactEmail}');
  const firstNameIndex = source.indexOf('value={form.firstName}');
  const logoIndex = source.indexOf('ref={fileInputRef}');
  assert.ok(companyIndex >= 0);
  assert.ok(companyIndex < emailIndex);
  assert.ok(emailIndex < firstNameIndex);
  assert.ok(firstNameIndex < logoIndex);
  assert.match(dna, /data-ai-memory-tab="local"[\s\S]*?<BusinessLocationFields/);
  assert.match(location, /autoComplete="postal-code"/);
  assert.match(location, /autoComplete="address-level2"/);
  assert.match(location, /checked=\{value\.useHeadquarters\}/);
});

test("business enrichment collections live in Business DNA and stay out of the compact profile", () => {
  const source = read("app/dashboard/settings/_components/ActivityContent.tsx");
  const dna = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  assert.match(dna, /<ActivityContent[\s\S]*contentScope="profile-core"/);
  assert.match(source, /!isProfileCore \? <div style=\{label\}>[\s\S]*values=\{form\.services\}/);
  assert.match(source, /!isProfileCore \? <section data-activity-section="positioning"/);
  assert.match(dna, /values=\{businessKnowledge\.services\}/);
  assert.match(dna, /values=\{businessKnowledge\.interventionZones\}/);
  assert.match(dna, /values=\{businessKnowledge\.strengths\}/);
  assert.doesNotMatch(source, /selectedServices|customServices|Autres prestations/);
});

test("Encaisser and the generator keep the exact historical database columns", () => {
  const legal = read("app/dashboard/settings/_components/BusinessLegalSettingsCard.tsx");
  const generator = read("app/dashboard/_components/GeneratorSettingsModal.tsx");

  assert.match(legal, /company_legal_name,legal_form,legal_form_other,hq_address,hq_zip,hq_city,hq_country,siren,rcs_city,capital_social,capital_dispense_ei,vat_number,vat_dispense/);
  assert.match(legal, /\.upsert\(payload, \{ onConflict: "user_id" \}\)/);
  assert.match(generator, /\.select\("avg_basket,lead_conversion_rate"\)/);
  assert.match(generator, /avg_basket: normalized\.avgBasket/);
  assert.match(generator, /lead_conversion_rate: normalized\.conversionRate/);
});

test("profile and activity live inside Business DNA without becoming an access gate", () => {
  const content = read("app/dashboard/_components/DashboardSettingsDrawerContent.tsx");
  const legacyProfilePage = read("app/dashboard/mon-profil/page.tsx");
  const dnaPage = read("app/dashboard/personnalisation/PersonalizationWorkspace.tsx");
  const dnaContent = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  const routing = read("app/dashboard/_hooks/useDashboardPanelRouting.ts");
  const activity = read("app/dashboard/settings/_components/ActivityContent.tsx");
  const menu = read("app/dashboard/_components/DashboardTopbar.tsx");
  const client = read("app/dashboard/DashboardClient.tsx");
  const drawer = read("app/dashboard/SettingsDrawer.tsx");

  assert.doesNotMatch(content, /<ProfileAndActivityContent/);
  assert.match(legacyProfilePage, /redirect\(`\/dashboard\/personnalisation\?section=company&tab=\$\{tab\}`\)/);
  assert.match(dnaPage, /"profile"/);
  assert.match(dnaPage, /"activity"/);
  assert.match(dnaPage, /<AiMemoryContent/);
  assert.match(dnaPage, /onProfileSaved=/);
  assert.match(dnaPage, /onActivitySaved=/);
  assert.match(routing, /"\/dashboard\/personnalisation\?section=company"/);
  assert.match(routing, /"\/dashboard\/personnalisation\?section=company&tab=activity"/);
  assert.match(dnaContent, /data-ai-memory-tab="profile"/);
  assert.match(dnaContent, /data-ai-memory-tab="activity-foundation"/);
  // The mounted Business DNA workspace owns the two forms and their save lifecycle.
  assert.ok(dnaContent.indexOf('data-ai-memory-tab="profile"') < dnaContent.indexOf('data-ai-memory-tab="activity-foundation"'));
  assert.doesNotMatch(dnaContent, /onOpenAiMemory/);
  assert.match(dnaContent, /<ProfilContent[\s\S]*showActions=\{false\}/);
  assert.match(dnaContent, /<ActivityContent[\s\S]*showActions=\{false\}/);
  assert.match(dnaContent, /const profile = profileContentRef\.current;[\s\S]*await profile\.save\(\)/);
  assert.match(dnaContent, /const activity = activityContentRef\.current;[\s\S]*await activity\.save\(\)/);
  assert.match(dnaContent, /workspaceSavePromiseRef/);
  assert.match(activity, /data-activity-section="identity"/);
  assert.match(activity, /!isProfileCore \? <section data-activity-section="reach"/);
  assert.match(activity, /data-activity-section="positioning"/);
  assert.doesNotMatch(menu, /openPanel\("activite"\)/);
  assert.doesNotMatch(content, /guidedOnboarding|onOnboarding/);
  assert.doesNotMatch(client, /guidedOnboarding|onboardingProgress/);
  assert.doesNotMatch(client, /RequiredSetupLock|openRequiredSetupPanel/);
  assert.doesNotMatch(drawer, /presentation.*onboarding|contentDirection/);
});
