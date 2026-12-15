import assert from 'node:assert/strict';

/* Canonical full catalogues before the NDD/composition UI lots. No runtime work/git dependency. */
export function dashboardCatalogueBeforeProfessionalContacts(catalogue, locale) {
  const { professionalContacts, ...topbar } = catalogue.topbar;
  assert.ok(typeof professionalContacts === 'string' && professionalContacts.trim(), locale + ' topbar.professionalContacts');
  // Verify new social strings separately, preserving the original hashes for
  // all other dashboard copy, site controls and prices.
  const { premiumSocial, ...previous } = structuredClone(catalogue);
  const verifyKeys = (entry, keys) => {
    assert.deepEqual(Object.keys(entry).sort(), keys, locale);
    for (const key of keys) assert.ok(typeof entry[key] === 'string' && entry[key].trim(), locale + ' ' + key);
  };
  verifyKeys(premiumSocial, ['chooseProfile', 'profile', 'unavailable']);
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
export const PRE_DOMAIN_UI_CATALOGUE_HASHES={
  "fr-FR": "33ff9615e33ed8e5a97a137e52b3e1a1159368d7a128aff0304066fa9f43ef05",
  "en-GB": "caeffaa0f3fc00deedb42302334fc40f90df15d7a41e9dd73495251b7bb46b25",
  "de-DE": "0b095576fdea8f75eb0b83e3a65065db68f1f8a6ffaaed27841f02358d8a7db3",
  "es-ES": "0e81dbe544e1d6d9893608d33dada813bb934e95c936492e13d7022e8386f6f0",
  "it-IT": "25f2f99985f517d5fa6f44baa020fc7820cabf45aa799fc097b2e3948c00b244",
  "nl-NL": "819d556248071d7390df34f74855223f6a811c9ebe0660d9af24646fcd85d0a8",
  "pt-PT": "434e4d81e8b9faf96d41406d25241bbfbc126608235f2b954e86a5df28c23215",
  "th-TH": "3f93a35665387008f6ca4c2eac1ac7f70295f3ecd787d17406c107aefc850659",
  "zh-CN": "1c28025d78b07b9eb13739bf69942d378031ac8008f977a2af87c4cbf31d81a0"
};
