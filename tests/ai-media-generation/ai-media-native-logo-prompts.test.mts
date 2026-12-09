import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { normalizeAiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
import { buildAiMediaFreeImagePrompt, buildAiMediaFreeVideoPrompt } from "../../lib/aiMediaFreeGenerationPrompt.ts";

const load = runtimeModules();
const { buildNormalizedAiGenerationProfile } = load<typeof import("../../lib/aiGenerationProfile.ts")>("lib/aiGenerationProfile.ts");
const { buildAiMediaImageGenerationPrompt } = load<typeof import("../../lib/aiMediaImageGenerationPrompt.ts")>("lib/aiMediaImageGenerationPrompt.ts");
const profile = () => buildNormalizedAiGenerationProfile({
  business: { company_name: "Atelier Horizon", profession: "Ébéniste", description: "Mobilier sur mesure.", services: ["Bibliothèques"], city: "Arras" },
  preferences: { language: "fr" },
});
const request = (overrides: Record<string, unknown> = {}) => normalizeAiMediaGenerationRequest({
  requestId: "native-logo-prompt-fixture", source: "studio", kind: "image", operation: "generate",
  creationMode: "guided", inputMode: "essential", subjectSource: "custom", idea: "Une bibliothèque dans un atelier.",
  format: "square", imageEngine: "openai", withText: false, textMode: "none", logoMode: "visible", ...overrides,
});
const forbiddenLocalLogo = /logo officiel sera placé exactement au montage|COMPOSITION LOCALE DU TEXTE ET DU LOGO|coordonnées ni logo|ZONE RÉSERVÉE AU LOGO FINAL/;

test("guided image prompts ask for native integration of the supplied logo in each image engine", () => {
  for (const imageEngine of ["openai", "gemini", "flux", "grok"]) {
    const prompt = buildAiMediaImageGenerationPrompt({ request: request({ imageEngine, aiInstruction: "Ajoute notre logo en haut à gauche, en petit." }), profile: profile(), hasLogo: true });
    assert.match(prompt, /INTÉGRATION NATIVE DU LOGO/);
    assert.match(prompt, /UNE SEULE FOIS/);
    assert.match(prompt, /forme, ses couleurs, ses proportions et l’orthographe/);
    assert.match(prompt, /position et la taille demandées/);
    assert.match(prompt, /en haut à gauche, en petit/);
    assert.match(prompt, /ne sera pas ajouté après la génération/);
    assert.doesNotMatch(prompt, forbiddenLocalLogo);
  }
});

test("the provider renders the requested exact copy once together with the native logo", () => {
  const exactText = "Notre offre de septembre";
  const prompt = buildAiMediaImageGenerationPrompt({
    request: request({ withText: true, textMode: "exact", exactText, imagePurpose: "flyer" }),
    profile: profile(), hasLogo: true, deferVisibleElementsToComposer: true,
  });
  assert.match(prompt, /RENDU NATIF DES TEXTES IMAGE/);
  assert.match(prompt, /TEXTE À AFFICHER UNE SEULE FOIS/);
  assert.match(prompt, /INTÉGRATION NATIVE DU LOGO/);
  assert.equal(prompt.split(exactText).length - 1, 1);
  assert.doesNotMatch(prompt, /COMPOSITION LOCALE|conservée hors du prompt fournisseur|composés localement/);
  assert.doesNotMatch(prompt, forbiddenLocalLogo);
});

test("native logo intent and complete exact copy survive maximum-context prompt compaction", () => {
  const rich = profile();
  const background = "Un atelier équipé de matières et outils variés. ".repeat(100);
  rich.business.description = background;
  rich.preferences.customInstructions = background.slice(0, 1200);
  const exactText = "Offre de lancement : 1 234 €";
  const prompt = buildAiMediaImageGenerationPrompt({
    request: request({ idea: background.slice(0, 2000), aiInstruction: background.slice(0, 2400),
      withText: true, textMode: "exact", exactText, imagePurpose: "flyer", format: "story" }),
    profile: rich, hasLogo: true, deferVisibleElementsToComposer: true,
    recentPublications: Array.from({ length: 5 }, (_, index) => ({ title: `Historique ${index} ${background}` })),
  });
  assert.ok(prompt.length <= 11_800);
  assert.match(prompt, /LOGO OFFICIEL FOURNI SÉPARÉMENT/);
  assert.match(prompt, /INTÉGRATION NATIVE DU LOGO/);
  assert.equal(prompt.split(exactText).length - 1, 1);
  assert.doesNotMatch(prompt, /COMPOSITION LOCALE|composés localement/);
  assert.doesNotMatch(prompt, forbiddenLocalLogo);
});

test("an image without an attached logo does not acquire a native logo instruction", () => {
  const prompt = buildAiMediaImageGenerationPrompt({ request: request({ logoMode: "none", withText: true, textMode: "ai" }),
    profile: profile(), hasLogo: false, deferVisibleElementsToComposer: true, copy: { headline: "Des créations qui vous ressemblent" } });
  assert.match(prompt, /Aucun logo n’est fourni/);
  assert.match(prompt, /Des créations qui vous ressemblent/);
  assert.doesNotMatch(prompt, /INTÉGRATION NATIVE DU LOGO|COMPOSITION LOCALE|produire exclusivement le fond sans texte/);
});

test("free ADN images integrate the logo natively even if an older caller still supplies the local flag", () => {
  const prompt = buildAiMediaFreeImagePrompt({ request: request({ creationMode: "free", useBusinessDna: true,
    freePrompt: "Une photographie de notre atelier avec notre logo en bas à droite." }),
    profile: profile(), hasLogo: true, logoComposedLocally: true });
  assert.match(prompt, /dernier fichier de référence est le logo officiel/);
  assert.match(prompt, /UNE SEULE FOIS/);
  assert.match(prompt, /Le logo fait partie du rendu du fournisseur/);
  assert.match(prompt, /en bas à droite/);
  assert.doesNotMatch(prompt, forbiddenLocalLogo);
});

test("Studio Free video requests native supplied-logo integration even when an older caller supplies the local flag", () => {
  const prompt = buildAiMediaFreeVideoPrompt({ request: request({ creationMode: "free", kind: "video", imageEngine: undefined,
    videoEngine: "omni", durationSeconds: 8, withNarration: false, useBusinessDna: true, freePrompt: "Une équipe travaille avec notre logo." }),
    profile: profile(), hasLogo: true, logoComposedLocally: true });
  assert.match(prompt,/NATIVE VISUALS: integrate requested text and supplied logos once/);
  assert.doesNotMatch(prompt,/logo officiel sera placé exactement au montage/);
});
