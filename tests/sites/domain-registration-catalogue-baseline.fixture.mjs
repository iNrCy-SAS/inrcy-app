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
  "fr-FR": "fa622dd484407480d3f73ee7ee64158000695079cd554a03bf4e66b4b0151787",
  "en-GB": "52c4f0a8eb1b4a87a61fb211cdeebd91fa707e768c0380409098bc239576eb21",
  "de-DE": "f395af0d9737c507018cdabf2ad0530a0a3e567b5ce2d19a6ee5b1fc4364c3b5",
  "es-ES": "f2812f5966bc12cf139d15837f3141e49d7095dd08a8b606f56bb8667af14906",
  "it-IT": "4a5360ce29eaa0b4634c58aa61c663b74ca83fb1541bd8608f01faf537022b70",
  "nl-NL": "224df67775eb69db4fbecd1f619be943544604e40a7672ced47c3bb65718560b",
  "pt-PT": "1a5f9f8e209ab931b3dd085f75a259203aeec0864bc85a5784a6897267612e5e",
  "th-TH": "63aa60da5d8d70e64e17c67e7a4e8f38c90352aad9d23e98775bca38fa196fa2",
  "zh-CN": "dcd2a6e0b78173969d16394f4a6c980e54f4ae64a5b143f9f5fb1b25e7288505"
};
