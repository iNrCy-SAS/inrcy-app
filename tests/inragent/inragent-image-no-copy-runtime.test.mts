import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
import { buildInrAgentMediaGenerationRequest } from "../../lib/inrAgentMediaRequest.ts";
import { resolveInrAgentMediaMix } from "../../lib/inrAgentMediaMix.ts";
import { projectInrAgentVisualRequest } from "../../lib/inrAgentVisualBrief.ts";

const load = runtimeModules();
const { buildAiMediaPrompt, AI_MEDIA_COMPILED_PROMPT_MAX_CHARS } =
  load<typeof import("../../lib/aiMediaGenerationPrompt.ts")>("lib/aiMediaGenerationPrompt.ts");
const { buildNormalizedAiGenerationProfile } =
  load<typeof import("../../lib/aiGenerationProfile.ts")>("lib/aiGenerationProfile.ts");
const subject = "Restauration d'une porte en chêne massif";
const profile = buildNormalizedAiGenerationProfile({
  profile: { company_legal_name: "Atelier Horizon", hq_city: "Arras" },
  business: { profession: "Ébéniste", services: ["Restauration du bois"], ai_memory: {
    detailedDescription: "Atelier spécialisé en ébénisterie traditionnelle.",
    contentLocation: { useHeadquarters: false, primaryArea: "France entière" },
    specialties: ["Marqueterie"], editorialStrategy: "Titre publicitaire parasite",
  } },
});
profile.preferences.preferredCta = "whatsapp";
profile.preferences.likedExample = "Exemple publicitaire parasite";
profile.preferences.forbiddenInstructions = "Aucun équipement électrique.";
profile.preferences.customInstructions = "Les outils doivent être en bon état.";
const args = {
  profile, brandColors: ["#ff0000"],
  recentPublications: [{ title: "Ancienne accroche parasite" }],
  copy: { headline: "Titre parasite", subline: "Sous-titre parasite", cta: "CTA parasite" },
};
const mediaMix = resolveInrAgentMediaMix({ kind: "image", theme: "services", seed: "image-agent", studioMediaPreferencePercent: 100 });
const base = { requestId: "inr-agent:image-sans-texte", idea: subject, kind: "image", theme: "services", mediaMix } as const;

test("les photos de marque iNrAgent décrivent la scène, sans document publicitaire ni historique à reproduire", () => {
  for (const outputFormat of ["square", "portrait", "story", "landscape"] as const) {
    const request = buildInrAgentMediaGenerationRequest({ ...base, outputFormat });
    assert.equal(request.visualStyle, "brand");
    assert.equal(request.imageStyle, "photo");
    for (const hasLogo of [false, true]) {
      const prompt = buildAiMediaPrompt({ ...args, request, hasLogo });
      assert.match(prompt, /Photographie réaliste/);
      assert.match(prompt, /AUCUN TEXTE VISIBLE/);
      assert.match(prompt, /Aucun texte visible ne doit être créé/);
      assert.ok(prompt.includes(subject));
      assert.match(prompt, /Ébéniste/);
      assert.doesNotMatch(prompt, /ébénisterie traditionnelle|Restauration du bois|Marqueterie|France entière|Arras/i);
      assert.match(prompt, /Aucun équipement électrique/);
      assert.match(prompt, /outils doivent être en bon état/);
      assert.match(prompt, /vivid red/);
      assert.doesNotMatch(prompt, /parasite|whatsapp|Atelier Horizon|#ff0000/i);
      assert.doesNotMatch(prompt, /mise en page|affiche graphique|hiérarchie éditoriale|espace réservé au message|conserver textes|garder tous les textes|TEXTE À AFFICHER/i);
      if (hasLogo) {
        assert.match(prompt, /INTÉGRATION NATIVE DU LOGO.*UNE SEULE FOIS/);
        assert.match(prompt, /lettres originales du logo officiel joint/);
      } else {
        assert.match(prompt, /AUCUN LOGO FOURNI/);
        assert.doesNotMatch(prompt, /logo officiel joint|INTÉGRATION NATIVE DU LOGO/);
      }
    }
  }
});

test("les cadrages du carrousel et les images préparatoires de vidéo restent sans texte", () => {
  const request = projectInrAgentVisualRequest(buildInrAgentMediaGenerationRequest(base), {
    count: 3, index: 1, regenerate: true,
  });
  const prompt = buildAiMediaPrompt({ ...args, request });
  assert.match(prompt, /Gros plan sur un détail différent/);
  assert.match(prompt, /Changer le point de vue/);
  const video = projectInrAgentVisualRequest(buildInrAgentMediaGenerationRequest({
    ...base, kind: "video", videoDurationSeconds: 8,
    mediaMix: resolveInrAgentMediaMix({ kind: "video", theme: "services", seed: "frame-agent", studioMediaPreferencePercent: 100 }),
  }), {});
  const frame = buildAiMediaPrompt({ ...args, request: {
    ...video, kind: "image", videoEngine: null, durationSeconds: null,
    withNarration: false, withMusic: false, imageTextPosition: "bottom",
  } });
  assert.match(frame, /AUCUN TEXTE VISIBLE/);
  assert.doesNotMatch(frame, /TEXTE À AFFICHER|parasite|whatsapp/i);
});

test("un ancien brief social préserve le sujet sans transmettre les règles de publication au moteur image", () => {
  const idea = `Préparer une publication de présentation de service pour Atelier Horizon, avec un appel à l'action naturel.
    FOCUS ÉDITORIAL PLANIFIÉ — PRIORITÉ ABSOLUE : traite le sujet « ${subject} » et non une autre prestation par défaut.
    Choisir un angle nettement différent de ces sujets récents : Ancienne accroche parasite.
    PLAN ÉDITORIAL : publication 1/4 du mois glissant.`;
  const request = buildInrAgentMediaGenerationRequest({ ...base, idea, mediaMix: { ...mediaMix, imageStyle: "graphic" } });
  const prompt = buildAiMediaPrompt({ ...args, request });
  assert.ok(prompt.includes(subject));
  assert.match(prompt, /Illustration géométrique/);
  assert.doesNotMatch(prompt, /Préparer une publication|FOCUS ÉDITORIAL|appel à l.action|PLAN ÉDITORIAL|parasite|affiche graphique/i);
  assert.ok(request.idea.includes("PLAN ÉDITORIAL"), "la requête figée reste inchangée");
});

test("les références, l’identité et les interdictions survivent au rendu sans texte avec un ADN volumineux", () => {
  const image = { mimeType: "image/jpeg", data: Buffer.alloc(60, 1).toString("base64") } as const;
  const request = buildInrAgentMediaGenerationRequest({ ...base, identityConsent: true, identityReferenceSetId: "reference-test-set-1",
    inspirationImages: [
      { ...image, role: "character", usage: "required", characterIndex: 1 },
      { ...image, role: "environment", usage: "inspiration" },
    ],
  });
  const rich = structuredClone(profile);
  rich.memory.detailedDescription += "Explication. ".repeat(600);
  rich.preferences.forbiddenInstructions = "A".repeat(1180) + " FIN DES INTERDITS";
  rich.preferences.customInstructions = "B".repeat(1180) + " FIN DES CONSIGNES";
  const prompt = buildAiMediaPrompt({ ...args, request, profile: rich, hasLogo: true });
  assert.ok(prompt.length <= AI_MEDIA_COMPILED_PROMPT_MAX_CHARS);
  assert.match(prompt, /FIN DES INTERDITS/);
  assert.match(prompt, /FIN DES CONSIGNES/);
  assert.match(prompt, /Ébéniste/);
  assert.doesNotMatch(prompt, /Explication|France entière|Arras/);
  assert.match(prompt, /#1:character\/required/);
  assert.match(prompt, /RÉFÉRENCE OBLIGATOIRE — PERSONNAGES/);
  assert.match(prompt, /INSPIRATION UNIQUEMENT — rôle Décor/);
  assert.match(prompt, /AUCUN TEXTE VISIBLE/);
  assert.match(prompt, /INTÉGRATION NATIVE DU LOGO/);
});

test("les contraintes de casting ne déclenchent pas de mise en page commerciale", () => {
  const request = buildInrAgentMediaGenerationRequest({ ...base, mediaMix: { ...mediaMix, peopleMode: "none" } });
  const prompt = buildAiMediaPrompt({ ...args, request });
  assert.match(prompt, /aucune personne, aucun visage/);
  assert.doesNotMatch(prompt, /\baffiche\b|flyer|publication|mise en page|zone de texte/i);
});

test("les contrôles Studio, Booster manuel et textes explicites conservent leur propre contrat", () => {
  const request = buildInrAgentMediaGenerationRequest(base);
  for (const alternate of [
    { ...request, source: "studio" as const },
    { ...request, requestId: "booster:visuel-manuel" },
    { ...request, textMode: "ai" as const, withText: true },
  ]) {
    const prompt = buildAiMediaPrompt({ ...args, request: alternate });
    assert.match(prompt, /TYPE DE CRÉATION STRUCTURÉ/);
  }
  const exact = buildAiMediaPrompt({ ...args, request: { ...request, textMode: "exact", withText: true, exactText: "Portes en chêne" } });
  assert.match(exact, /TEXTE À AFFICHER UNE SEULE FOIS[\s\S]*Portes en chêne/);
});
