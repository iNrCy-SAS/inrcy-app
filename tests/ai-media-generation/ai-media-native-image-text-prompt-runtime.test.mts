import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { normalizeAiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
import { buildAiMediaFreeImagePrompt, buildAiMediaFreeVideoPrompt } from "../../lib/aiMediaFreeGenerationPrompt.ts";
import { deduplicateAiMediaNativeImageText } from "../../lib/aiMediaNativeImageText.ts";

const load = runtimeModules();
const { buildNormalizedAiGenerationProfile } = load<typeof import("../../lib/aiGenerationProfile.ts")>("lib/aiGenerationProfile.ts");
const { buildAiMediaImageGenerationPrompt } = load<typeof import("../../lib/aiMediaImageGenerationPrompt.ts")>("lib/aiMediaImageGenerationPrompt.ts");
const { buildAiMediaPrompt } = load<typeof import("../../lib/aiMediaGenerationPrompt.ts")>("lib/aiMediaGenerationPrompt.ts");
const profile = () => buildNormalizedAiGenerationProfile({
  business: { company_name: "Atelier Horizon", profession: "Ébéniste", description: "Mobilier sur mesure.", phone: "01 23 45 67 89" },
  preferences: { language: "fr" },
});
const request = (overrides: Record<string, unknown> = {}) => normalizeAiMediaGenerationRequest({
  requestId: "native-image-text-fixture", source: "studio", kind: "image", operation: "generate",
  creationMode: "guided", inputMode: "essential", subjectSource: "custom", idea: "Une bibliothèque dans un atelier.",
  format: "square", imageEngine: "openai", withText: true, textMode: "exact", exactText: "Été — 39,90 €", logoMode: "visible", ...overrides,
});
const noLocalInstructions = /COMPOSITION LOCALE|composés? localement|conservée hors du prompt fournisseur|fournisseur crée le fond visuel sans ajouter de texte|mots ajoutés après génération|ZONE RÉSERVÉE AU LOGO FINAL/;
const count = (value: string, needle: string) => value.split(needle).length - 1;

test("caption dedup protects unrelated Unicode words, short titles, punctuation, emojis and visual instructions", () => {
  for (const [copy, brief, retained] of [
    ["A", "Un atelier aéré. Afficher A.", "Un atelier aéré"],
    ["A", "A garden with a statue. Afficher « a ».", "A garden with a statue"],
    ["AI", "Le travail et la taille des outils sont naturels. Afficher AI.", "Le travail et la taille des outils sont naturels"],
    ["Paris", "Un atelier parisien. Afficher PARIS.", "Un atelier parisien"],
    ["Été", "Les étés sont doux. Afficher ÉTÉ.", "Les étés sont doux"],
    ["Café", "Le caféier est visible. Afficher CAFÉ.", "Le caféier est visible"],
    ["東京", "Le quartier 東京都 reste fidèle. Afficher 東京.", "Le quartier 東京都 reste fidèle"],
    ["🚀 [Été] + 39,90 €", "Garder les fleurs. Afficher 🚀 [Été] + 39,90 €.", "Garder les fleurs"],
    ["Un atelier\nà vous", "Un atelier éclairé. Afficher Un atelier   à vous.", "Un atelier éclairé"],
  ]) {
    const result = deduplicateAiMediaNativeImageText(brief, copy);
    assert.ok(result.includes(retained), copy);
    assert.equal(count(result, "[texte exact défini dans la rubrique Textes]"), 1, copy);
  }
});

test("the native AI image receives every prepared deck field once, including comparative offers and CTA", () => {
  const headline = "Le mobilier pensé pour vous";
  const subline = "Standard : 58 € / mois — Premium : 108 € / mois";
  const cta = "Réservez votre rendez-vous";
  const input = request({ textMode: "ai", exactText: undefined, imagePurpose: "flyer",
    idea: `Une composition comparative. ${subline}.`, aiInstruction: `Afficher ${headline}.` });
  const prompt = buildAiMediaImageGenerationPrompt({ request: input, profile: profile(),
    copy: { headline, subline, cta, scenes: [{ eyebrow: "Atelier Horizon", title: headline, body: subline }] } });
  for (const copy of [headline, subline, cta, "Atelier Horizon"]) assert.equal(count(prompt, copy), 1, copy);
  assert.match(prompt, /deux cartes ou deux colonnes d’offres équilibrées/);
  assert.match(prompt, /différente de l’historique récent/);
  assert.match(prompt, /Clichés interdits/);
  assert.match(prompt, /informations explicitement demandées dans le brief/);
  assert.doesNotMatch(prompt, noLocalInstructions);
});

test("guided Textes is authoritative once even when repeated in the subject and instruction", () => {
  const exactText = "Été — 39,90 €";
  const input = request({ idea: `Un atelier lumineux avec l’offre ${exactText}.`,
    aiInstruction: `Afficher « ${exactText} » et conserver les outils en arrière-plan.` });
  const original = JSON.stringify(input);
  for (const imageEngine of ["openai", "gemini", "flux", "grok"]) {
    const prompt = buildAiMediaImageGenerationPrompt({ request: { ...input, imageEngine: imageEngine as typeof input.imageEngine },
      profile: profile(), hasLogo: true, deferVisibleElementsToComposer: true });
    assert.equal(count(prompt, exactText), 1, imageEngine);
    assert.equal(count(prompt, "TEXTE À AFFICHER UNE SEULE FOIS"), 1, imageEngine);
    assert.match(prompt, /conserver les outils en arrière-plan/);
    assert.match(prompt, /respectant sa forme, ses couleurs, ses proportions et l’orthographe/);
    assert.match(prompt, /par-dessus les images du décor, même chargé/);
    assert.match(prompt, /aucune zone vide préalable n’est nécessaire/);
    assert.doesNotMatch(prompt, noLocalInstructions);
  }
  assert.equal(JSON.stringify(input), original, "provider prompt dedup must not mutate the user's request");
});

test("full 600-character copy, duplicate removal and native logo survive guided prompt compaction", () => {
  const exactText = `${"Notre atelier vous accompagne. ".repeat(22).slice(0, 599)}X`;
  assert.equal(exactText.length, 600);
  const background = "Des matières et outils variés dans un atelier lumineux. ".repeat(100);
  const rich = profile();
  rich.business.description = background;
  rich.preferences.customInstructions = background.slice(0, 1200);
  const input = request({ idea: `${exactText} ${background}`.slice(0, 2000),
    aiInstruction: `${background.slice(0, 1000)} Afficher ${exactText} en haut.`, exactText,
    imagePurpose: "flyer", format: "story" });
  const prompt = buildAiMediaImageGenerationPrompt({ request: input, profile: rich, hasLogo: true,
    deferVisibleElementsToComposer: true, recentPublications: Array.from({ length: 5 }, (_, i) => ({ title: `Exemple ${i} ${background}` })) });
  assert.ok(prompt.length <= 11_800);
  assert.equal(count(prompt, exactText), 1);
  assert.equal(count(prompt, "TEXTE À AFFICHER UNE SEULE FOIS"), 1);
  assert.match(prompt, /LOGO OFFICIEL FOURNI SÉPARÉMENT/);
  assert.match(prompt, /INTÉGRATION NATIVE DU LOGO/);
  assert.doesNotMatch(prompt, noLocalInstructions);
});

test("free Textes preserves exact newlines, punctuation and each selected native text position", () => {
  const exactText = "Été : 39,90 €\nL’atelier [sur-mesure] + vos idées !";
  for (const [imageTextPosition, wording] of [["top", "en haut"], ["center", "au centre"], ["bottom", "en bas"]]) {
    const input = request({ creationMode: "free", imageTextPosition, exactText,
      freePrompt: `Une photographie d’atelier. Inscrire ${exactText} sur le visuel.`, publicationSubject: `Notre offre : ${exactText}` });
    const original = JSON.stringify(input);
    const prompt = buildAiMediaFreeImagePrompt({ request: input, profile: profile(), hasLogo: true,
      logoComposedLocally: true, deferVisibleElementsToComposer: true });
    assert.equal(count(prompt, exactText), 1, imageTextPosition);
    assert.equal(count(prompt, "TEXTE À AFFICHER UNE SEULE FOIS"), 1);
    assert.ok(prompt.includes(`Placer cette copie ${wording}`));
    assert.match(prompt, /L’application n’ajoute aucun texte, logo, contact/);
    assert.doesNotMatch(prompt, noLocalInstructions);
    assert.equal(JSON.stringify(input), original);
  }
});

test("native free text remains single and complete when Recraft compacts optional business context", () => {
  const exactText = "Les ateliers d’hiver — sur rendez-vous";
  const input = request({ creationMode: "free", imageEngine: "recraft", logoMode: "none", useBusinessDna: true,
    freePrompt: `Une photographie d’atelier. Affiche ${exactText}. ${"Préserve une lumière naturelle et les matériaux. ".repeat(35)}`,
    publicationSubject: `Notre offre : ${exactText}`, imageTextPosition: "bottom", exactText });
  const rich = profile();
  rich.business.description = "Mobilier sur mesure et matériaux naturels. ".repeat(100);
  const prompt = buildAiMediaFreeImagePrompt({ request: input, profile: rich, hasLogo: false });
  assert.ok(prompt.length <= 8_600);
  assert.equal(count(prompt, exactText), 1);
  assert.doesNotMatch(prompt, noLocalInstructions);
});

test("an already normalized free exact-text request without the optional position still reaches the image engine once", () => {
  const exactText = "Une composition à votre image";
  const input = request({ creationMode: "free", imageTextPosition: "bottom", exactText,
    freePrompt: `Une photographie d’atelier, avec ${exactText}.` });
  delete input.imageTextPosition;
  const prompt = buildAiMediaFreeImagePrompt({ request: input, profile: profile() });
  assert.equal(count(prompt, exactText), 1);
  assert.match(prompt, /TEXTE À AFFICHER UNE SEULE FOIS/);
  assert.doesNotMatch(prompt, noLocalInstructions);
});

test("disabling Textes suppresses editorial copy without removing genuine official logo lettering", () => {
  for (const creationMode of ["guided", "free"] as const) {
    const input = request({ creationMode, withText: false, textMode: "none", exactText: undefined,
      ...(creationMode === "free" ? { imageTextPosition: "bottom", freePrompt: "Un atelier, sans texte éditorial.", useBusinessDna: true } : {}) });
    const args = { request: input, profile: profile(), hasLogo: true };
    const prompt = creationMode === "free" ? buildAiMediaFreeImagePrompt(args) : buildAiMediaImageGenerationPrompt(args);
    assert.match(prompt, /AUCUN TEXTE VISIBLE/);
    assert.match(prompt, /lettres authentiques du logo officiel joint/);
    assert.doesNotMatch(prompt, /TEXTE À AFFICHER UNE SEULE FOIS/);
    assert.doesNotMatch(prompt, noLocalInstructions);
  }
});

test("AI headlines render natively once and contact details are sent only on an explicit guided request", () => {
  const headline = "Du bois, des idées, votre intérieur";
  const input = request({ textMode: "ai", exactText: undefined, idea: `Un atelier, ${headline}.`, aiInstruction: "Afficher le téléphone de notre entreprise." });
  const prompt = buildAiMediaImageGenerationPrompt({ request: input, profile: profile(), hasLogo: true, copy: { headline } });
  assert.equal(count(prompt, headline), 1);
  assert.equal(count(prompt, "01 23 45 67 89"), 1);
  assert.match(prompt, /langue|LANGUE/);
  assert.doesNotMatch(prompt, noLocalInstructions);
  const withoutContact = buildAiMediaImageGenerationPrompt({ request: { ...input, aiInstruction: "Garder les outils visibles." }, profile: profile(), copy: { headline } });
  assert.doesNotMatch(withoutContact, /01 23 45 67 89/);
});

test("Studio video exact display words stay native and distinct from image-specific text instructions", () => {
  const exactText = "UN CARTON VIDÉO DISTINCT";
  const input = request({ creationMode: "free", kind: "video", imageEngine: undefined,
    videoEngine: "omni", durationSeconds: 8, useBusinessDna: true,
    freePrompt: `Une équipe travaille, avec ${exactText} en carton.`, exactText,
    videoTextPosition: "bottom", withNarration: false });
  const prompt = buildAiMediaFreeVideoPrompt({ request: input, profile: profile(), hasLogo: true, logoComposedLocally: true });
  assert.match(prompt,/NATIVE VISUALS: integrate requested text and supplied logos once/);
  assert.doesNotMatch(prompt,/logo officiel sera placé exactement au montage/);
  assert.match(prompt, new RegExp(exactText));
  assert.doesNotMatch(prompt, /RENDU NATIF DES TEXTES IMAGE|FIN DU TEXTE À AFFICHER/);
});

test("Modify distinguishes the source from the requested native official logo and preserves unrelated source content", () => {
  const input = request({ operation: "modify", aiInstruction: "Remplacer le faux logo par notre logo en haut à gauche.",
    modificationSourceWidth: 1200, modificationSourceHeight: 900,
    inspirationImages: [{ mimeType: "image/jpeg", data: Buffer.alloc(96, 31).toString("base64"), role: "inspiration", usage: "required" }] });
  const withLogo = buildAiMediaPrompt({ request: input, profile: profile(), hasLogo: true });
  assert.match(withLogo, /première image fournie est l’IMAGE SOURCE/);
  assert.match(withLogo, /dernier fichier joint est uniquement le LOGO OFFICIEL/);
  assert.match(withLogo, /LOGO NATIF EN MODE MODIFICATION/);
  assert.match(withLogo, /le remplacer plutôt qu’en ajouter un deuxième/);
  assert.match(withLogo, /conserver mot pour mot tout texte non visé/);
  assert.doesNotMatch(withLogo, /L’unique image fournie|COMPOSITION LOCALE/);
  const withoutLogo = buildAiMediaPrompt({ request: { ...input, aiInstruction: "Éclaircir seulement la photo." }, profile: profile(), hasLogo: false });
  assert.match(withoutLogo, /L’unique image fournie est l’IMAGE SOURCE/);
  assert.doesNotMatch(withoutLogo, /LOGO NATIF EN MODE MODIFICATION|dernier fichier joint/);
});
