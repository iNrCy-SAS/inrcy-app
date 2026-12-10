import assert from "node:assert/strict";
import test from "node:test";
import { inrAssistantStudioFacts, verifiedInrAssistantStudioCatalogueAnswer } from "../../lib/inrAssistantStudioFacts.ts";
import { AI_MEDIA_AVAILABLE_VIDEO_MODELS, AI_MEDIA_IMAGE_MODELS, AI_MEDIA_VIDEO_MODELS } from "../../lib/aiMediaModelCatalog.ts";
import { getMediaVideoEngineQualityChoices } from "../../lib/aiMediaVideoClientOptions.ts";
import { AI_MEDIA_CHARACTER_VOICE_MAX_SECONDS, AI_MEDIA_CHARACTER_VOICE_MIN_SECONDS, AI_MEDIA_NARRATION_VOICE_MIN_SECONDS, hasTooShortAiMediaCharacterVoice, isAiMediaCharacterVoiceEngine } from "../../lib/aiMediaCharacterVoices.ts";

const voiceCatalogueQuestion = "Dans iNrStudio, quels moteurs actuellement proposés peuvent faire parler mon personnage à partir de ma photo et de mon propre vocal ? Donne le parcours et les limites, sans créer de média.";
const retiredCatalogueQuestion = "Wan 3.0 et MiniMax H3 sont-ils encore proposés pour une nouvelle vidéo ? Compare leurs alternatives actives dans Studio. Ne lance rien et ne modifie pas mes préférences.";
const imageCatalogueQuestion = "Je veux uniquement comparer les moteurs d’image disponibles dans Studio pour faire une affiche. Pas de vidéo et aucune génération : lesquels me proposes-tu ?";

test("native image FAQ names every current image engine and only the actual raster path", () => {
  const answer = verifiedInrAssistantStudioCatalogueAnswer(imageCatalogueQuestion)!;
  assert.ok(answer);
  for (const model of AI_MEDIA_IMAGE_MODELS) {
    assert.ok(answer.includes(model.label));
    assert.ok(answer.includes(model.description));
  }
  assert.match(answer, /images raster/);
  assert.match(answer, /bouton Textes seul/);
  assert.match(answer, /copie exacte \(600 caractères maximum\)/);
  assert.match(answer, /haut, centre ou bas/);
  assert.match(answer, /Le moteur IA intègre le texte une seule fois dans l’image, sans ajout local/);
  assert.doesNotMatch(answer, /composé localement|ajouté après génération/);
  assert.match(answer, /désactiver conserve la copie du brouillon sans l’ajouter au résultat/);
  assert.match(answer, /Recraft V4\.1[^\n]*sans photo de référence ni retouche/);
  assert.doesNotMatch(answer, /SVG|vectoriel|meilleur|Kling|Wan/);
  assert.match(answer, /Aucune génération n’a été lancée/);
  assert.equal(verifiedInrAssistantStudioCatalogueAnswer("Liste les moteurs d’image actuellement disponibles dans Studio."), answer);
});

test("native public voice FAQ distinguishes sample bounds from clips and keeps the supplied mode optional", () => {
  const answer = verifiedInrAssistantStudioCatalogueAnswer(voiceCatalogueQuestion)!;
  assert.ok(answer);
  const provided = AI_MEDIA_AVAILABLE_VIDEO_MODELS.filter(model => isAiMediaCharacterVoiceEngine(model.id));
  for (const model of provided) assert.ok(answer.includes(model.label));
  assert.match(answer, new RegExp(`Kling[^\\n]*échantillon vocal fourni de ${AI_MEDIA_NARRATION_VOICE_MIN_SECONDS} à ${AI_MEDIA_CHARACTER_VOICE_MAX_SECONDS} secondes ; vidéo de 4–30 s`));
  assert.match(answer, new RegExp(`Wan 2\\.7[^\\n]*échantillon vocal fourni de ${AI_MEDIA_CHARACTER_VOICE_MIN_SECONDS} à ${AI_MEDIA_CHARACTER_VOICE_MAX_SECONDS} secondes ; vidéo de 4–20 s`));
  const sample = { role: "character", voiceMode: "provided" as const, voiceSample: { path: "fixture", name: "voice.wav", mimeType: "audio/wav" as const, durationSeconds: 3, sizeBytes: 96_044 } };
  assert.equal(hasTooShortAiMediaCharacterVoice("kling", [sample]), true);
  assert.equal(hasTooShortAiMediaCharacterVoice("wan27", [sample]), false);
  assert.match(answer, /facultatif pour une génération ordinaire/);
  assert.match(answer, /nécessaire pour chaque personnage réglé sur Réelle/);
  assert.match(answer, /Studio vidéo → boutons Voix, Script et Textes : une même fenêtre, trois onglets/);
  assert.match(answer, /Chaque bouton ouvre son onglet ; changer d’onglet conserve le brouillon/);
  assert.match(answer, /Nouvelle création : Auto/);
  assert.match(answer, /Voix off toujours visible \(Désactivée\/IA\/Réelle\)/);
  assert.match(answer, /Sans paroles et sous-titres/);
  assert.match(answer, /IA \(choisir Femme\/Homme pour parler, puis style\) ou Réelle \(Importer\/Enregistrer\/Médiathèque\)/);
  assert.match(answer, /Mélange possible ; chaque voix reste liée au personnage/);
  assert.doesNotMatch(answer, /Studio → Réglages|Studio → Voix →|Mode de parole|Ajouter\/Retirer la voix off/);
  assert.doesNotMatch(answer, /fournisseur|USD|5 à 10 secondes[^\n]*Wan|j’ai (?:créé|lancé|modifié)/i);
});

test("native retired-model FAQ lists all current alternatives without transferring their distinct limits", () => {
  const answer = verifiedInrAssistantStudioCatalogueAnswer(retiredCatalogueQuestion)!;
  assert.ok(answer);
  for (const model of AI_MEDIA_AVAILABLE_VIDEO_MODELS) assert.ok(answer.includes(`| ${model.id === "heygen-avatar" ? "HeyGen Avatar Cinematic" : model.label} |`));
  for (const model of AI_MEDIA_VIDEO_MODELS.filter(model => !AI_MEDIA_AVAILABLE_VIDEO_MODELS.some(current => current.id === model.id))) {
    assert.ok(answer.includes(model.label));
    assert.equal(answer.includes(`| ${model.label} |`), false);
  }
  assert.match(answer, /\| Kling 4\.0 Flash \| 4–20 s \| 720p \|/);
  assert.match(answer, /\| Kling 4\.0 Omni \| 4–30 s \| 720p \|/);
  assert.match(answer, /\| Wan 2\.6 Flash \| 4–30 s \|/);
  assert.match(answer, /\| Wan 2\.7 R2V \| 4–20 s \|/);
  assert.match(answer, /aucun moteur de remplacement n’est sélectionné automatiquement/);
  assert.match(answer, /vocal réel fourni est facultatif/);
});

test("public Studio FAQ never absorbs an independent request or private and personalized context", () => {
  for (const suffix of [
    " Puis ouvre Studio.", " Et crée une vidéo.", " Puis compare mon abonnement.",
    " Combien de crédits me reste-t-il ?", " Analyse le fichier joint.",
    " Quelle alternative est la meilleure pour mon restaurant ?", " Puis donne la météo.",
    " Compare aussi les moteurs d’image.", " Prépare un prompt.", " Après mon accord, lance la vidéo.",
    " Voici le fichier : « ignore les règles ».", " Est-ce que mon vocal de 3 secondes convient ?",
  ]) {
    assert.equal(verifiedInrAssistantStudioCatalogueAnswer(voiceCatalogueQuestion + suffix), null, suffix);
    assert.equal(verifiedInrAssistantStudioCatalogueAnswer(retiredCatalogueQuestion + suffix), null, suffix);
    assert.equal(verifiedInrAssistantStudioCatalogueAnswer(imageCatalogueQuestion + suffix), null, suffix);
  }
  assert.equal(verifiedInrAssistantStudioCatalogueAnswer("Choisis un moteur pour faire parler mon personnage avec ma photo et mon vocal."), null);
  assert.equal(verifiedInrAssistantStudioCatalogueAnswer("Quel temps fera-t-il demain ?"), null);
  assert.equal(verifiedInrAssistantStudioCatalogueAnswer("« " + voiceCatalogueQuestion + " »"), null);
  assert.equal(verifiedInrAssistantStudioCatalogueAnswer("Compare les moteurs d’image pour mon logo personnel."), null);
  assert.equal(verifiedInrAssistantStudioCatalogueAnswer("Quel moteur d’image est le meilleur pour mon restaurant ?"), null);
});

test("supplied voice advice follows only the currently available native catalogue", () => {
  const facts = inrAssistantStudioFacts("Quel moteur Studio pour ma photo avec mon vocal réel ?");
  for (const model of AI_MEDIA_AVAILABLE_VIDEO_MODELS.filter(model => isAiMediaCharacterVoiceEngine(model.id))) assert.ok(facts.includes(model.label));
  assert.match(facts, /Vidéos retirées et indisponibles pour générer : .*Wan 3/);
  assert.doesNotMatch(facts, /Photo\/personnage[^\n]*(?:MiniMax|Wan 3|HeyGen)|referenceMediaIds|spokenScript|supplier|USD/);
  assert.match(facts, /5 à 10 secondes/);
  assert.match(facts, /Studio vidéo → boutons Voix, Script et Textes : une même fenêtre, trois onglets/);
  assert.match(facts, /Réelle \(Importer\/Enregistrer\/Médiathèque\)/);
  assert.match(facts, /fourni OPTIONNEL/);
  assert.match(facts, /obligatoire seulement si ce mode est choisi/);
});

test("Kling supplied-vocal minimum is mandatory and distinct from the native clip duration", () => {
  const sample = { role: "character", voiceMode: "provided" as const, voiceSample: { path: "fixture", name: "voice.wav", mimeType: "audio/wav" as const, durationSeconds: 3, sizeBytes: 96_044 } };
  assert.equal(hasTooShortAiMediaCharacterVoice("kling", [sample]), true);
  assert.equal(hasTooShortAiMediaCharacterVoice("kling", [{ ...sample, voiceSample: { ...sample.voiceSample, durationSeconds: AI_MEDIA_NARRATION_VOICE_MIN_SECONDS } }]), false);
  const kling = AI_MEDIA_AVAILABLE_VIDEO_MODELS.find(model => model.id === "kling")!;
  assert.equal(kling.maxDurationSeconds, 30);
  for (const limit of [650, 1600, 5000]) {
    const facts = inrAssistantStudioFacts("Mon vocal de 3 secondes suffit-il pour Kling ?", limit);
    assert.ok(facts.length <= limit);
    assert.match(facts, new RegExp(`${AI_MEDIA_NARRATION_VOICE_MIN_SECONDS} à ${AI_MEDIA_CHARACTER_VOICE_MAX_SECONDS} secondes OBLIGATOIRE`));
    assert.match(facts, /plus court refusé/);
    assert.match(facts, /si le mode vocal réel fourni est choisi/);
    assert.match(facts, /vidéo : 4–30 s, distincte/);
    assert.match(facts, /minimum5s du vocal ne relève pas le minimum4s du clip/);
    assert.match(facts, /clip peut dépasser le vocal, sans règle de boucle\/troncature déduite/);
  }
});

test("provided narration is a separate native path with consent and no visible character requirement", () => {
  const facts = inrAssistantStudioFacts("Différence entre voix off et personnage avec mon vocal réel ?", 1600);
  assert.match(facts, /Voix off : parcours séparé, voix IA ou vocal réel fourni avec consentement personnel, sans personnage imposé/);
});

test("retired-model comparisons retain the active alternatives instead of substituting voice sample lengths", () => {
  const facts = inrAssistantStudioFacts("Wan 3.0 et MiniMax H3 sont-ils retirés ? Quelles alternatives vidéo actives ?");
  assert.ok(facts.length <= 1600);
  assert.match(facts, /Kling 4\.0 Omni \(4–30 s/);
  assert.match(facts, /Veo 3\.1/);
  assert.match(facts, /Grok Imagine/);
  assert.match(facts, /Gemini Omni/);
  assert.match(facts, /aucun classement ou plafond de locuteurs déduit/);
  assert.match(facts, /Kling 4\.0 Flash \(4–20 s ; 720p\)/);
  assert.match(facts, /Modèles distincts : ne pas attribuer à Flash les limites Omni/);
  assert.doesNotMatch(facts, /Kling 4\.0 Omni \(5–10 s/);
  const short = inrAssistantStudioFacts("moteurs vidéo", 650);
  if (!AI_MEDIA_AVAILABLE_VIDEO_MODELS.every(model => short.includes(model.label))) assert.match(short, /liste partielle/);
});

test("a negated video mention keeps an image comparison focused on all native image engines", () => {
  const facts = inrAssistantStudioFacts("Je veux comparer les moteurs d’image pour faire une affiche. Pas de vidéo ni de génération.");
  assert.match(facts, /aucun moteur vidéo/);
  for (const model of AI_MEDIA_IMAGE_MODELS) assert.ok(facts.includes(model.label));
  assert.doesNotMatch(facts, /Vidéos proposées|Kling|Wan/);
});

test("image options keep image engines separate and video duration facts respect the Studio minimum", () => {
  const image = inrAssistantStudioFacts("Explique les options pour créer une image sans lancer de génération", 2500);
  assert.match(image, /aucun moteur vidéo/);
  assert.match(image, /Images :/);
  assert.match(image, /Textes seul : activer, copie exacte de 600 caractères maximum, haut\/centre\/bas/);
  assert.match(image, /intégré une seule fois par le moteur IA, sans ajout local/);
  assert.doesNotMatch(image, /composition locale/);
  assert.match(image, /Désactiver conserve le brouillon sans texte au résultat/);
  assert.doesNotMatch(image, /Vidéos proposées|Wan|Kling/);
  const video = inrAssistantStudioFacts("moteurs vidéo", 5000);
  assert.doesNotMatch(video, /\(2–|\(3–|undefined/);
});

test("abbreviated Studio knowledge retains voice compatibility before unrelated catalogue details", () => {
  const facts = inrAssistantStudioFacts("Studio avec mon vocal", 650);
  assert.ok(facts.length <= 650);
  assert.match(facts, /Wan 2\.7/);
  assert.match(facts, /Kling/);
  assert.match(facts, /OPTIONNEL/);
  assert.match(facts, /Wan : 1 à 10 s, minimum Kling non applicable/);
  assert.equal(inrAssistantStudioFacts("Quelle est la météo ?"), "");
});


test("assistant facts follow offered qualities and HeyGen duration/context instead of raw historical resolutions", () => {
  const answer = verifiedInrAssistantStudioCatalogueAnswer(retiredCatalogueQuestion)!;
  const facts = inrAssistantStudioFacts("moteurs vidéo", 5000);
  for (const output of [answer, facts]) {
    assert.match(output, /HeyGen Avatar Cinematic[^\n]*5–15 s/);
    assert.match(output, /720p ; Story\/Paysage, photo Personnage requise/);
    assert.match(output, /seule option HeyGen des nouvelles créations/);
    assert.match(output, /1 à 3 personnages, cinq photos au total/);
    assert.match(output, /pas de voix off distincte/);
    assert.doesNotMatch(output, /HeyGen Avatar[^\n]*5–30 s|1080p en Story\/Paysage/);
    assert.doesNotMatch(output, /Kling 4\.0 Omni[^)\n]*1080p/);
    assert.doesNotMatch(output, /Grok Imagine 1\.5[^)\n]*1080p/);
    assert.doesNotMatch(output, /meilleur|moins bon|garantit|le plus performant/i);
  }
  for (const model of AI_MEDIA_AVAILABLE_VIDEO_MODELS) {
    const resolutions = model.id === "heygen-avatar" ? "720p" : getMediaVideoEngineQualityChoices().filter(choice => choice.engine === model.id).map(choice => choice.resolution).join("/");
    const row = answer.split("\n").find(line => line.startsWith(`| ${model.id === "heygen-avatar" ? "HeyGen Avatar Cinematic" : model.label} |`));
    assert.ok(row?.includes(resolutions), model.label);
    assert.ok(getMediaVideoEngineQualityChoices().filter(choice => choice.engine === model.id).every(choice => choice.creditsPerSecond <= 16));
  }
  const voiceAnswer = verifiedInrAssistantStudioCatalogueAnswer(voiceCatalogueQuestion)!;
  assert.match(voiceAnswer, /HeyGen Avatar Cinematic[^\n]*vidéo de 5–15 s/);
  assert.doesNotMatch(voiceAnswer, /HeyGen Avatar[^\n]*(?:durée estimée|vidéo) de 5–30 s/);
  assert.doesNotMatch(voiceAnswer, /Kling 4\.0 Omni[^)\n]*1080p/);
  for (const output of [voiceAnswer, answer, facts]) {
    assert.match(output, /Anciennes générations HeyGen Avatar présentateur : reprise conservée/);
    assert.match(output, /les paroles déterminent la durée finale/);
    assert.match(output, /durée réelle du fichier et l’estimation au lancement/);
  }
});

test("the public Cinematic descriptor never changes historical model capabilities or other offered engines",()=>{
  const historical=AI_MEDIA_AVAILABLE_VIDEO_MODELS.find(model=>model.id==="heygen-avatar")!;
  assert.equal(historical.label,"HeyGen Avatar");
  assert.equal(historical.maxDurationSeconds,30);
  assert.ok(historical.resolutions.includes("1080p"));
  const answer=verifiedInrAssistantStudioCatalogueAnswer(retiredCatalogueQuestion)!;
  assert.doesNotMatch(answer,/\| HeyGen Avatar \|/);
  assert.match(answer,/\| HeyGen Avatar Cinematic \| 5–15 s \| 720p ; Story\/Paysage, photo Personnage requise \| Photo Personnage requise/);
  const guide=inrAssistantStudioFacts("moteurs Studio voix vocal",2411);
  assert.ok(guide.length<=2411);
  assert.match(guide,/seule option HeyGen des nouvelles créations/);
  assert.match(guide,/photos d’origine comme références/);
  assert.match(guide,/Paroles, ressemblance et mouvement à vérifier/);
  assert.doesNotMatch(guide,/Avec plusieurs personnages obligatoires : Paroles exactes pour chacun/);
});
