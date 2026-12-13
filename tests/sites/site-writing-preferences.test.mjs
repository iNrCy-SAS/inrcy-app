import assert from "node:assert/strict";
import test from "node:test";
import { modules } from "./static-renderer.fixture.mjs";

const load = modules();
const { siteWritingPreferences } = load("lib/sites/siteWritingPreferences.ts");
const { siteEditorialDna, SITE_COMMUNICATION_FIELDS } = load("lib/sites/siteEditorialDna.ts");

test("les exemples et les deux rubriques de consignes influencent la rédaction sans livrer les notes originales", () => {
  const preferences = {
    likedExample: "Le projet de Nina commence. Avez-vous une question ?",
    likedExample2: "Nous avons préparé votre rendez-vous !",
    customInstructions: "Phrases courtes, avec des exemples concrets. Évitez les superlatifs.",
    forbiddenInstructions: "Les points d’exclamation et le jargon.",
  };
  const profile = siteWritingPreferences(preferences);
  assert.deepEqual(profile.use, ["phrases courtes", "exemples concrets"]);
  assert.deepEqual(profile.avoid, ["superlatifs", "jargon", "points d’exclamation"]);
  assert.equal(profile.examples.usesQuestions, true);
  assert.ok(profile.examples.averageWordsPerSentence > 0);
  assert.doesNotMatch(JSON.stringify(profile), /Nina|rendez-vous|Évitez/u);
  const dna = siteEditorialDna({ preferences, business: {}, memory: {} }, {});
  assert.deepEqual(dna.communication.writingPreferences, profile);
  for (const key of ["ai_liked_example", "ai_liked_example_2", "ai_custom_instructions"]) assert.ok(SITE_COMMUNICATION_FIELDS.includes(key));
});

test("aucune préférence de style inventée pour les anciens comptes", () => {
  assert.equal(siteWritingPreferences({}), undefined);
  assert.equal(siteWritingPreferences({ forbiddenInstructions: "DOSSIER_INTERNE_204" }), undefined);
});

test("les objections orientent la FAQ et la zone éditoriale respecte le choix du pro", () => {
  const profile = { preferences: {}, business: { city: "Tours", interventionZones: ["Touraine"] },
    memory: { contentLocation: { useHeadquarters: false, primaryArea: "Loire et Cher" },
      proofsAndObjections: "Le délai de 3 jours est-il garanti ?", objectionResponses: "Le délai dépend des matières.",
      editorialStrategy: "Utiliser la voix active." } };
  const { editorialContext, businessFacts, communication } = siteEditorialDna(profile, {});
  assert.equal(editorialContext.editorialArea, "Loire et Cher");
  assert.match(editorialContext.commercialQuestions, /garanti/u);
  assert.ok(!JSON.stringify(businessFacts).includes("3 jours"));
  assert.deepEqual(communication.writingPreferences.use, ["voix active"]);
});
