import assert from 'node:assert/strict';

/* Canonical full catalogues before the NDD/composition UI lots. No runtime work/git dependency. */
export function dashboardCatalogueBeforeProfessionalContacts(catalogue, locale) {
  const { professionalContacts, ...topbar } = catalogue.topbar;
  assert.ok(typeof professionalContacts === 'string' && professionalContacts.trim(), locale + ' topbar.professionalContacts');
  // Verify new social strings separately, preserving the original hashes for
  // all other dashboard copy, site controls and prices.
  const { premiumSocial, ...previous } = structuredClone(catalogue);
  const quota = previous.siteWorkspace.domainAiQuota;
  assert.ok(typeof quota === 'string' && quota.includes('3') && quota.includes('1') && quota.includes('iNrStudio'), locale + ' domainAiQuota');
  delete previous.siteWorkspace.domainAiQuota;
  const verifyKeys = (entry, keys) => {
    assert.deepEqual(Object.keys(entry).sort(), keys, locale);
    for (const key of keys) assert.ok(typeof entry[key] === 'string' && entry[key].trim(), locale + ' ' + key);
  };
  verifyKeys(premiumSocial, ['chooseProfile', 'profile', 'unavailable']);
  // Only the three new Studio badge messages may differ from the original catalogue.
  for (const key of ['studioPlanDescription', 'studioPlanLocked', 'studioPlanAdmin']) {
    const text = previous.signatureTools[key];
    assert.ok(typeof text === 'string' && text.trim(), locale + ' signatureTools.' + key);
    assert.deepEqual(text.match(/\{[^}]+\}/gu) ?? [], key === 'studioPlanDescription' ? ['{credits}'] : [], locale + ' ' + key);
    delete previous.signatureTools[key];
  }
  for (const key of ['snapchat', 'bluesky', 'dailymotion']) {
    verifyKeys(previous.moduleCards[key], ['connect', 'description', 'name', 'view']);
    for (const section of [previous.channelHelp, previous.drawer.titles]) {
      assert.ok(typeof section[key] === 'string' && section[key].trim(), locale + ' ' + key);
      delete section[key];
    }
    delete previous.moduleCards[key];
  }
  return { ...previous, topbar };
}

export const DOMAIN_REGISTRATION_KEYS=[
  "registrationBillingTitle", "registrationBillingSummary", "registrationBillingDate", "registrationBillingAccept", "registrationBillingUnavailable", "registrationBillingScheduled", "registrationBillingReview", "registrationBillingTaxLabel", "domainPurchaseBillingHint", "domainExistingNoOrder",
  "registrationAcceptContracts",
  "registrationAccuracy",
  "registrationAddress",
  "registrationAddressExtra",
  "registrationApprove",
  "registrationCancel",
  "registrationCancelled",
  "registrationCity",
  "registrationConfirmHolder",
  "registrationConflict",
  "registrationContactInvalid",
  "registrationCountry",
  "registrationEmail",
  "registrationError",
  "registrationExclTax",
  "registrationExpires",
  "registrationFirstName",
  "registrationGetQuote",
  "registrationHolder",
  "registrationIncluded",
  "registrationIntro",
  "registrationLastName",
  "registrationLegalAge",
  "registrationLegalForm",
  "registrationLegal_association",
  "registrationLegal_corporation",
  "registrationLegal_individual",
  "registrationLegal_other",
  "registrationLoading",
  "registrationNationalId",
  "registrationNotEligible",
  "registrationOrderPending",
  "registrationOrganisation",
  "registrationPhone",
  "registrationPriceChanged",
  "registrationQuote",
  "registrationQuoteFailed",
  "registrationQuotePreparing",
  "registrationReadState",
  "registrationRegistered",
  "registrationRegisteredHint",
  "registrationRenewal",
  "registrationRenewalHint",
  "registrationRenewalPending",
  "registrationRepresentative",
  "registrationResumeQuote",
  "registrationReviewOrder",
  "registrationTax",
  "registrationTitle",
  "registrationTotal",
  "registrationUnavailable",
  "registrationUncertain",
  "registrationVat",
  "registrationWaiver",
  "registrationZip"
];
export const SITE_MEDIA_KEYS=[
  "siteMediaTitle",
  "siteMediaLead",
  "siteMediaApply"
];
// Both catalogue baselines include the removal of the 40 retired site-option
// labels and the updated history title. Every other message stays pinned.
export const PRE_DOMAIN_UI_CATALOGUE_HASHES={
  "fr-FR": "bc2b7ab7f5a2befe52faa683e369aec240aa5d8ac9796239556bee20616228dc",
  "en-GB": "b76741341961b4dc2b931f8f89f075d9c20e96a29160611ac9ebb3c5b3831a9d",
  "de-DE": "5c9af26c7531d72eff9b099862b8fb918b104031bc50afcc7cd7c0815b658041",
  "es-ES": "d0c06af5ad43ab25593fe4d30fc8db98fe9d6f500e2012a775220649a88d27ba",
  "it-IT": "a8653b8c6fecc8db20f6760eda042aa899a9c41747ae7edaa346a628fd60d0bf",
  "nl-NL": "48a963952b25818ab6bcde70d129f61cadb3272c9abaef319e7904f8f8c8959f",
  "pt-PT": "e8bb721528115a2d68c44db797e5183abab9ada6f50dd74b397c66396db04e66",
  "th-TH": "b1f1af2770909de770cb48b2db0433c91f1ed1b44c29cba626577d7a461e9942",
  "tr-TR": "8e279d602a18c79db33db17c5892d47e2c9067c4002a286188655c337627f1ae",
  "zh-CN": "fb69f323c900310244043b2f8b95ed6c887cefb3ca74033e647688a14f1f2399"
};
