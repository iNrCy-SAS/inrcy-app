import { describeAiMediaBrandColors } from "@/lib/aiMediaColorDirection";
import { AI_MEDIA_FORMAT_SPECS } from "@/lib/aiMediaGenerationContracts";
import { buildAiContentLocationInstruction } from "./aiContentLocation.ts";
import { buildAiMediaGlobalConstraints } from "./aiMediaGlobalConstraints.ts";
import { inrAgentVisualSubject } from "./inrAgentVisualBrief.ts";
import {
  buildAiMediaNativeImageTextContract,
  deduplicateAiMediaNativeImageCopy,
} from "./aiMediaNativeImageText.ts";
import {
  AI_MEDIA_COMPILED_PROMPT_MAX_CHARS,
  AI_MEDIA_PROMPT_VERSION,
  buildAiMediaOriginalityContract,
  buildAiMediaPromptBusinessDna,
  buildAiMediaPromptCreativeBrief,
  buildAiMediaPromptHistory,
  buildAiMediaPromptInstruction,
  buildAiMediaPromptSafetyRules,
  cleanAiMediaPromptStructuredText,
  cleanAiMediaPromptText,
  fitCompiledAiMediaPrompt,
  getAiMediaImageIdentityDirection,
  getAiMediaImageOriginalityDirection,
  getAiMediaImageQualityBar,
  getAiMediaImageSafeCompositionGuide,
  getAiMediaImageVisualDirection,
  getAiMediaReferenceGroups,
  type AiMediaPromptBuilderArgs,
} from "@/lib/aiMediaPromptShared";

function buildImageGenerationModeContract(args: AiMediaPromptBuilderArgs) {
  const { request } = args;
  if (request.generationMode === "ai_criteria") {
    const people = {
      auto: "Personnages : laisser l’IA décider uniquement selon le sujet.",
      none: "Personnages : aucune personne, aucun visage, aucune silhouette ni membre humain.",
      one: "Personnages : montrer exactement 1 personne clairement visible.",
      two: "Personnages : montrer exactement 2 personnes distinctes et clairement visibles.",
      three: "Personnages : montrer exactement 3 personnes distinctes et clairement visibles.",
      group: "Personnages : montrer un groupe naturel crédible, sans foule anonyme.",
    }[request.peopleCriterion];
    const setting = {
      auto: "Décor : déduire un lieu spécifique et crédible du sujet.",
      interior: "Décor : intérieur crédible, lisible et visuellement maîtrisé.",
      exterior: "Décor : extérieur cohérent, lisible et réaliste.",
      studio: "Décor : production en studio avec lumière et fond contrôlés.",
      neutral: "Décor : fond neutre, épuré et sans accessoire parasite.",
    }[request.settingCriterion];
    const focus = {
      auto: "Focus : choisir le point focal le plus utile au brief.",
      people: "Focus : priorité visuelle aux personnes et à leurs expressions.",
      product: "Focus : priorité visuelle au produit ou à l’objet principal.",
      environment: "Focus : priorité visuelle au lieu, au décor et à son atmosphère.",
    }[request.focusCriterion];
    return [
      "MODE IMAGE — IA AVEC CRITÈRES : contrat de composition structurée ; appliquer chaque choix comme une contrainte autonome.",
      people,
      setting,
      focus,
      args.hasLogo ? "Aucun média de référence n’est fourni dans ce mode, à l’exception du logo officiel joint." : "Aucun fichier de référence n’est fourni dans ce mode.",
    ].join("\n");
  }
  if (request.generationMode === "inspiration") {
    return "MODE IMAGE — INSPIRATIONS : le couple rôle+usage de chaque fichier est autoritaire ; les critères IA de casting, décor et focus sont inactifs.";
  }
  return [
    "MODE IMAGE — 100 % IA SANS CRITÈRES : inventer librement à partir du sujet, de la consigne et de l’ADN pertinent.",
    "Ne pas imposer un nombre de personnes, un type de décor, une priorité visuelle ni une référence absente.",
  ].join("\n");
}

function buildImagePurposeContract(args: AiMediaPromptBuilderArgs) {
  const { request } = args;
  const purpose = request.imagePurpose || "auto";
  const common =
    "Le type de création est un contrat de mise en page autoritaire : il ne peut jamais être réduit à une simple ambiance photographique.";
  if (purpose === "flyer") {
    const comparisonRequested =
      /\b(?:compar|pack|forfait|formule|offre|abonnement|tarif|prix)\w*/i.test(
        `${request.idea} ${request.aiInstruction}`
      );
    return [
      "TYPE DE CRÉATION STRUCTURÉ — FLYER COMMERCIAL.",
      common,
      "INTERDICTION : ne jamais produire une simple photo stock plein cadre, un portrait générique ou une photographie avec une petite barre décorative.",
      "Imposer une vraie composition graphique professionnelle : grille éditoriale, hiérarchie titre/offre, zones de texte volontairement dessinées, contrastes lisibles, marges sûres, point focal commercial et zone d’appel à l’action.",
      comparisonRequested
          ? "COMPARAISON OBLIGATOIRE : prévoir deux cartes ou deux colonnes d’offres équilibrées et immédiatement comparables, avec emplacements distincts pour les noms, prix, bénéfices et CTA. Les deux offres ont la même importance visuelle."
          : "Prévoir au moins une carte d’offre structurée avec emplacements distincts pour titre, bénéfices, prix éventuel et CTA.",
      request.imageStyle === "graphic"
        ? "RENDU AFFICHE GRAPHIQUE AUTORITAIRE : formes, aplats, cartes, séparateurs et typographie structurent le visuel ; la photographie éventuelle reste secondaire."
        : "Le rendu choisi complète cette architecture commerciale sans la remplacer.",
      "Composer chaque information lisible dans la zone graphique qui lui est réservée.",
    ].join("\n");
  }
  const contracts: Record<typeof purpose, string> = {
    auto: "TYPE DE CRÉATION STRUCTURÉ — AUTO : déduire du brief une composition précise et nommable, jamais une image générique par défaut.",
    simple:
      "TYPE DE CRÉATION STRUCTURÉ — IMAGE SIMPLE : un seul sujet central, une lecture immédiate, une composition plein cadre sans fausse grille commerciale.",
    social:
      "TYPE DE CRÉATION STRUCTURÉ — PUBLICATION SOCIALE : impact en une seconde, point focal net, hiérarchie adaptée au fil social et marges sûres pour les interfaces.",
    product_sheet:
      "TYPE DE CRÉATION STRUCTURÉ — FICHE PRODUIT : produit héros fidèle, architecture modulaire, zones dédiées au nom, bénéfices, caractéristiques et CTA ; jamais une simple photo catalogue isolée.",
    poster:
      "TYPE DE CRÉATION STRUCTURÉ — AFFICHE : composition verticale ou panoramique forte selon le format, hiérarchie titre/visuel/information et lecture à distance.",
    banner:
      "TYPE DE CRÉATION STRUCTURÉ — BANNIÈRE : composition horizontale ou adaptée au ratio demandé, sujet décentré, large zone sûre pour le message et CTA.",
    infographic:
      "TYPE DE CRÉATION STRUCTURÉ — INFOGRAPHIE : informations organisées en sections, progression visuelle, pictogrammes cohérents et comparaison lisible ; aucune photo générique ne doit remplacer les données.",
  };
  return [contracts[purpose], common].filter(Boolean).join("\n");
}

function buildImageVisualDirectionContract(args: AiMediaPromptBuilderArgs) {
  const direction = args.request.visualDirection || "auto";
  const descriptions: Record<typeof direction, string> = {
    auto: "déduire une direction singulière du brief sans retomber sur un style générique",
    clean: "mise en page épurée, respirante, précise, avec peu d'éléments et une hiérarchie nette",
    premium: "finition haut de gamme, matières et contrastes raffinés, détails sobres et maîtrisés",
    warm: "lumière chaleureuse, palette accueillante, présence humaine ou matières naturelles crédibles",
    dynamic: "rythme visuel énergique, diagonales ou profondeur, mouvement lisible sans surcharge",
    bold: "parti pris audacieux, contrastes francs, échelle graphique forte et composition mémorable",
  };
  return `DIRECTION VISUELLE STRUCTURÉE — ${direction.toUpperCase()} : ${descriptions[direction]}.`;
}

function buildImageReferenceContract(args: AiMediaPromptBuilderArgs) {
  const { request } = args;
  const {
    characterReferences,
    environmentReferences,
    productReferences,
    requiredReferences,
    inspirationReferences,
    hasStrictIdentityReferences,
  } = getAiMediaReferenceGroups(request);
  const characterInspirations = inspirationReferences.filter(
    (reference) => reference.role === "character"
  );
  const productInspirations = inspirationReferences.filter(
    (reference) => reference.role === "product"
  );
  const environmentInspirations = inspirationReferences.filter(
    (reference) => reference.role === "environment"
  );
  const uncategorizedInspirations = inspirationReferences.filter(
    (reference) =>
      reference.role !== "character" &&
      reference.role !== "product" &&
      reference.role !== "environment"
  );
  const referenceInputLabel = hasStrictIdentityReferences
    ? `${characterReferences.length} référence${
        characterReferences.length > 1 ? "s" : ""
      } de personnage autorisée${
        characterReferences.length > 1 ? "s" : ""
      }${environmentReferences.length ? ", 1 décor" : ""}${
        productReferences.length ? ", 1 produit" : ""
      }`
    : `${requiredReferences.length} référence${
        requiredReferences.length > 1 ? "s" : ""
      } obligatoire${requiredReferences.length > 1 ? "s" : ""} et ${
        inspirationReferences.length
      } inspiration${inspirationReferences.length > 1 ? "s" : ""}`;
  const referenceInventory = request.inspirationImages
    .map((reference, index) => {
      const role = reference.role || "inspiration";
      const usage = reference.usage || "inspiration";
      const character = reference.characterIndex
        ? `, personnage ${reference.characterIndex}`
        : "";
      return `Référence ${index + 1} — rôle=${role}, usage=${usage}${character}.`;
    })
    .join("\n");

  return [
    `ENTRÉES AUTORISÉES POUR CETTE IMAGE : le sujet, la consigne, l’ADN professionnel structuré${
      request.inspirationImages.length
        ? ` et ${referenceInputLabel} avec accord ponctuel`
        : ""
    }${args.hasLogo ? ", puis le logo officiel" : ""}.`,
    referenceInventory,
    request.inspirationImages.length
      ? [
          hasStrictIdentityReferences
            ? `RÉFÉRENCE OBLIGATOIRE — PERSONNAGES : analyser toutes les personnes distinctes visibles dans les ${characterReferences.length} fichier${
                characterReferences.length > 1 ? "s" : ""
              } source. Une photo peut contenir une ou plusieurs personnes et le nombre de photos ne fixe jamais le casting. Préserver chaque personne, toutes les faire apparaître reconnaissables et en action, sans omission, fusion, permutation, duplication, substitution générique ni fallback. Ne jamais recopier leur arrière-plan, leur pose ni le cadrage source par défaut.`
            : "",
          environmentReferences.length
            ? "RÉFÉRENCE OBLIGATOIRE — DÉCOR : conserver ce lieu ou cet environnement comme cadre reconnaissable de la scène ; ne pas le remplacer par un décor générique ni utiliser de fallback."
            : "",
          productReferences.length
            ? "RÉFÉRENCE OBLIGATOIRE — PRODUIT : reproduire le produit fourni avec sa forme, ses proportions, ses matières, ses couleurs et ses éléments distinctifs ; ne pas lui substituer un produit générique ni utiliser de fallback."
            : "",
          characterInspirations.length
            ? `INSPIRATION UNIQUEMENT — rôle Personnage : ${characterInspirations.length} média${
                characterInspirations.length > 1 ? "s" : ""
              } guide${
                characterInspirations.length > 1 ? "nt" : ""
              } librement le casting, la présence humaine, les attitudes ou l’énergie de la scène. Ne préserver ni recopier aucune identité, aucun visage, aucune silhouette ni tenue exacte.`
            : "",
          productInspirations.length
            ? `INSPIRATION UNIQUEMENT — rôle Produit : ${productInspirations.length} média${
                productInspirations.length > 1 ? "s" : ""
              } guide${
                productInspirations.length > 1 ? "nt" : ""
              } librement la catégorie, le langage de formes, les matières ou la mise en valeur du produit. Ne reproduire ni imposer sa forme, sa marque, ses détails distinctifs ni son apparence exacte.`
            : "",
          environmentInspirations.length
            ? `INSPIRATION UNIQUEMENT — rôle Décor : ${environmentInspirations.length} média${
                environmentInspirations.length > 1 ? "s" : ""
              } guide${
                environmentInspirations.length > 1 ? "nt" : ""
              } librement l’ambiance, l’architecture, la lumière ou la palette du lieu. Ne reproduire ni imposer son plan, ses éléments reconnaissables ni son décor exact.`
            : "",
          uncategorizedInspirations.length
            ? `INSPIRATION UNIQUEMENT — rôle Inspiration libre : ${uncategorizedInspirations.length} média${
                uncategorizedInspirations.length > 1 ? "s" : ""
              } guide${
                uncategorizedInspirations.length > 1 ? "nt" : ""
              } librement l’ambiance, la palette, le rythme ou la composition. Ne préserver ni recopier aucune identité, aucun produit, aucun décor, aucune pose ni aucun cadrage exact.`
            : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "Aucune photo de Médiathèque, d’identité, d’ancien média ou de publication n’est fournie : imaginer une scène originale strictement adaptée au sujet actuel.",
    args.hasLogo
      ? `${
          request.inspirationImages.length
            ? "La dernière image de référence"
            : "Le seul fichier image de référence"
        } est le logo officiel. Respecter fidèlement sa forme, ses proportions, ses couleurs et son orthographe. L’intégrer une seule fois, ${
          request.logoMode === "visible"
            ? "de façon clairement visible mais élégante"
            : "discrètement"
        }, dans une zone sûre ; il ne doit jamais devenir le sujet principal ni occuper plus de ${
          request.logoMode === "visible" ? "22" : "12"
        } % du visuel. ${buildNativeImageLogoContract(args)}`
      : "Aucun logo n’est fourni : ne créer aucun logo, monogramme, emblème ou pseudo-logo.",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildNativeImageLogoContract(args: AiMediaPromptBuilderArgs, compact = false) {
  if (!args.hasLogo) return "";
  if (compact) return "INTÉGRATION NATIVE DU LOGO : dernier fichier, UNE SEULE FOIS, forme/couleurs/proportions/lettres fidèles, taille/position du brief. Sur décor chargé autorisé, contraste adapté, aucune zone vide préalable ; aucun ajout ultérieur.";
  return "INTÉGRATION NATIVE DU LOGO : le dernier fichier joint est le logo officiel. L’intégrer naturellement UNE SEULE FOIS dans le rendu du moteur, en respectant sa forme, ses couleurs, ses proportions et l’orthographe de ses lettres. Respecter la position et la taille demandées dans le brief ; sinon choisir un emplacement lisible et cohérent. Le moteur peut le placer par-dessus les images du décor, même chargé, et adapter la composition ou le contraste autour du logo pour le rendre lisible ; aucune zone vide préalable n’est nécessaire. Préserver les visages et les détails essentiels des références obligatoires. Ne pas le réinventer ni le dupliquer. Le logo ne sera pas ajouté après la génération ; ses lettres font exception aux interdictions de texte éditorial.";
}

function buildCompactImagePurposeContract(args: AiMediaPromptBuilderArgs) {
  const { request } = args;
  if (request.imagePurpose !== "flyer") {
    return buildImagePurposeContract(args);
  }
  const comparisonRequested =
    /\b(?:compar|pack|forfait|formule|offre|abonnement|tarif|prix)\w*/i.test(
      `${request.idea} ${request.aiInstruction}`
    );
  return [
    "TYPE DE CRÉATION STRUCTURÉ — FLYER COMMERCIAL.",
    "Vraie grille éditoriale titre/offre/CTA, marges et contraste lisibles ; jamais une simple photo stock ni un portrait générique.",
    comparisonRequested
      ? "COMPARAISON OBLIGATOIRE : deux offres comparables et équilibrées, noms/prix/bénéfices/CTA distincts."
      : "Carte d’offre structurée avec titre/bénéfices/prix éventuel/CTA distincts.",
    request.imageStyle === "graphic"
      ? "RENDU AFFICHE GRAPHIQUE AUTORITAIRE : formes, aplats, séparateurs et typographie structurent le visuel ; toute photographie reste secondaire."
      : "Le rendu choisi complète cette architecture commerciale sans la remplacer.",
  ].join("\n");
}

function buildCompactImageReferenceContract(args: AiMediaPromptBuilderArgs) {
  const { request } = args;
  const {
    characterReferences,
    environmentReferences,
    productReferences,
    inspirationReferences,
  } = getAiMediaReferenceGroups(request);
  const inventory = request.inspirationImages
    .map((reference, index) => {
      const role = reference.role || "inspiration";
      const usage = reference.usage || "inspiration";
      const character = reference.characterIndex
        ? `/personnage-${reference.characterIndex}`
        : "";
      return `#${index + 1}:${role}/${usage}${character}`;
    })
    .join(" ; ");
  const inspirationCount = (role: string) =>
    inspirationReferences.filter((reference) => reference.role === role).length;
  return [
    request.inspirationImages.length
      ? `RÉFÉRENCES — couples rôle/usage autoritaires : ${inventory}.`
      : args.hasLogo ? "Le logo officiel est le seul fichier de référence : inventer une scène originale guidée par le brief et y intégrer ce logo." : "Aucune référence image : inventer une scène originale guidée par le brief.",
    characterReferences.length
      ? "RÉFÉRENCE OBLIGATOIRE — PERSONNAGES : chaque personne distincte des fichiers requis reconnaissable (visage/traits/silhouette/proportions/signes), en action ; aucune omission/fusion/permutation/duplication/substitution/fallback. Pose et décor libres."
      : "",
    environmentReferences.length
      ? "RÉFÉRENCE OBLIGATOIRE — DÉCOR : conserver le lieu reconnaissable ; aucun décor générique de remplacement ni fallback."
      : "",
    productReferences.length
      ? "RÉFÉRENCE OBLIGATOIRE — PRODUIT : conserver forme, proportions, matières, couleurs et signes distinctifs ; aucune substitution ni fallback."
      : "",
    inspirationCount("character")
      ? "INSPIRATION UNIQUEMENT — rôle Personnage : guider librement présence, attitudes et énergie sans recopier identité, visage, silhouette ni tenue."
      : "",
    inspirationCount("product")
      ? "INSPIRATION UNIQUEMENT — rôle Produit : guider catégorie, formes, matières et mise en valeur sans reproduire marque ni apparence exacte."
      : "",
    inspirationCount("environment")
      ? "INSPIRATION UNIQUEMENT — rôle Décor : guider ambiance, architecture, lumière et palette sans reproduire le lieu exact."
      : "",
    inspirationCount("inspiration")
      ? "INSPIRATION UNIQUEMENT — rôle Inspiration libre : guider ambiance, palette, rythme et composition sans imposer identité, produit, décor, pose ni cadrage exact."
      : "",
    args.hasLogo
      ? `LOGO OFFICIEL FOURNI SÉPARÉMENT : ${request.logoMode === "visible" ? "visible" : "discret"}. ${buildNativeImageLogoContract(args, true)}`
      : "AUCUN LOGO FOURNI : ne créer aucun logo, monogramme, emblème ni pseudo-logo.",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildImagePaletteContract(args: AiMediaPromptBuilderArgs) {
  const palette = describeAiMediaBrandColors(args.brandColors || [], 4);
  if (args.request.useBrandColors && palette.length) {
    return `Couleurs de marque à utiliser uniquement comme accents dans la lumière, les matières et le décor : ${palette.join(
      ", "
    )}. Ne pas en faire un sujet ni une planche de présentation.`;
  }
  return args.hasLogo
    ? "Palette créative libre et cohérente avec le secteur. Ne pas étendre les couleurs du logo à toute l’image : elles doivent rester limitées au logo lui-même."
    : "Palette créative libre, harmonieuse, professionnelle et cohérente avec le secteur.";
}

function compactImageOptionalContext(value: string, maxLength: number) {
  if (maxLength <= 0) return "";
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  if (maxLength < 2) return "";
  const slice = normalized.slice(0, maxLength - 1);
  const boundary = slice.lastIndexOf(" ");
  return `${slice.slice(0, boundary > maxLength * 0.6 ? boundary : undefined).trim()}…`;
}

function assembleBudgetedImagePrompt(args: {
  requiredSections: readonly string[];
  dna: string;
  history: string;
}) {
  const dnaMarker = "[… contexte ADN compacté automatiquement …]";
  const historyMarker = "[… historique compacté automatiquement …]";
  const render = (dna: string, history: string) =>
    [
      ...args.requiredSections,
      dna ? `ADN PROFESSIONNEL COMPACT — contexte seulement, jamais sujet de remplacement :\n${dna}\n${dnaMarker}` : dnaMarker,
      history ? `HISTORIQUE COMPACT À NE PAS COPIER :\n${history}\n${historyMarker}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  const minimum = render("", "");
  const optionalEnvelopeLength = render("x", "x").length - minimum.length - 2;
  const targetLength = AI_MEDIA_COMPILED_PROMPT_MAX_CHARS - 256;
  const available = Math.max(
    0,
    targetLength - minimum.length - optionalEnvelopeLength
  );
  const dnaBudget = Math.min(420, Math.floor(available * 0.72));
  const historyBudget = Math.min(180, Math.max(0, available - dnaBudget));
  const prompt = render(
    compactImageOptionalContext(args.dna, dnaBudget),
    compactImageOptionalContext(args.history, historyBudget)
  );
  return fitCompiledAiMediaPrompt(prompt);
}

/**
 * Agent supplies the social copy separately. Build the visual projection here,
 * before the Studio layout, sales examples or publication history can turn a
 * photograph into a poster. This also covers a film's still reference frame.
 */
function buildAgentScenePrompt(args: AiMediaPromptBuilderArgs) {
  const { request, profile } = args;
  const profession = cleanAiMediaPromptText(profile.business.professionLabel || profile.business.sectorLabel, 140);
  const subject = inrAgentVisualSubject(request.idea);
  const rendering = {
    photo: "Photographie réaliste prise sur le vif, lumière naturelle, matières et gestes crédibles",
    illustration: "Illustration originale, textures fines et formes expressives",
    three_d: "Scène en trois dimensions, volumes et reflets réalistes",
    graphic: "Illustration géométrique, aplats de couleur et silhouettes nettes",
  }[request.imageStyle];
  const tone = {
    brand: "couleurs et matières cohérentes avec le métier",
    clean: "lumière douce et décor épuré",
    premium: "lumière sculptée et détails raffinés",
    warm: "teintes chaudes et atmosphère accueillante",
    dynamic: "diagonales et mouvement naturel",
    expert: "gestes précis et détails techniques",
    local: "décor local authentique",
    colorful: "couleurs vives et contrastes harmonieux",
  }[request.visualStyle];
  const shot = { auto: "cadrage adapté au geste", close: "gros plan", medium: "plan moyen", wide: "plan large" }[request.shotType];
  const { hasStrictIdentityReferences } = getAiMediaReferenceGroups(request);
  const noCopy = "AUCUN TEXTE VISIBLE — Aucun texte visible ne doit être créé. Aucune lettre, aucun chiffre, titre, sous-titre, slogan, pictogramme d’interface, filigrane ou pseudo-écriture.";
  const exception = args.hasLogo
    ? "Seules les lettres originales du logo officiel joint sont autorisées à l’intérieur de ce logo."
    : "Aucune exception, même pour le nom de l’entreprise.";
  return fitCompiledAiMediaPrompt([
    `Une seule scène continue plein cadre au format ${AI_MEDIA_FORMAT_SPECS[request.format].aspectRatio}. ${noCopy} ${exception}`,
    buildAiMediaGlobalConstraints(profile),
    "Appliquer les contraintes visuelles. Toute consigne de rédaction est hors du champ de cette image.",
    `SUJET CENTRAL OBLIGATOIRE — ${subject}\nLe représenter par les gestes, les objets et le décor.`,
    cleanAiMediaPromptText(request.aiInstruction, 500),
    profession && `Le métier (${profession}) aide à choisir les outils et le décor sans remplacer le sujet.`,
    `${rendering}, ${tone}, ${shot}. Garder les visages et le sujet essentiel dans la zone centrale. Poursuivre le décor jusqu’aux bords.`,
    buildAiMediaOriginalityContract(request, true),
    getAiMediaImageOriginalityDirection(request),
    request.generationMode === "ai_criteria" && buildImageGenerationModeContract(args),
    buildImagePaletteContract(args),
    buildCompactImageReferenceContract(args),
    hasStrictIdentityReferences && "Conserver chaque personne distincte des références obligatoires une seule fois, même si plusieurs personnes partagent une photo ou si une identité revient sur plusieurs photos.",
    args.castingDirection,
    buildAiMediaPromptSafetyRules(true),
    "Surfaces naturellement vierges. Cadrer les écrans, étiquettes et enseignes de dos ou hors champ. Aucun bandeau, encart, montage ou emplacement réservé à un message.",
    `${noCopy} ${exception}`,
  ].filter(Boolean).join("\n"));
}

/** Contrat propriétaire de Générer · Image. */
export function buildAiMediaImageGenerationPrompt(
  args: AiMediaPromptBuilderArgs
) {
  const input = args.request;
  if (input.kind === "image" && input.operation === "generate" && input.source === "booster" &&
    input.requestId.startsWith("inr-agent:") && !input.withText && input.textMode === "none") {
    return buildAgentScenePrompt(args);
  }
  // The text block owns the copy; user intent elsewhere points to it once.
  const request = {
    ...args.request,
    idea: deduplicateAiMediaNativeImageCopy(args.request.idea, args),
    aiInstruction: deduplicateAiMediaNativeImageCopy(args.request.aiInstruction, args),
  };
  const { profile } = args;
  const format = AI_MEDIA_FORMAT_SPECS[request.format];
  const preferences = profile.preferences;
  const preferenceLine = [
    `ton ${preferences.tone}`,
    `style éditorial ${preferences.communicationStyle}`,
    `créativité ${preferences.creativity}`,
    `objectif ${preferences.mainGoal}`,
    `angle ${preferences.preferredAngle}`,
  ].join(", ");

  const compiledPrompt = [
    `Version : ${AI_MEDIA_PROMPT_VERSION}.`,
    buildAiMediaGlobalConstraints(profile),
    "CONTRAT GÉNÉRER IMAGE — mission exclusive : composer une nouvelle image originale, jamais modifier une source ni préparer une animation.",
    "ORDRE DE PRIORITÉ IMAGE — sécurité et droits ; interdictions globales ; consignes globales pertinentes ; sujet explicite ; consigne explicite ; références obligatoires ; texte exact natif ; format et zones sûres ; ADN pertinent ; préférences esthétiques. Une couche inférieure ne doit jamais diluer une exigence supérieure.",
    "BRIEF UTILISATEUR PRIORITAIRE :",
    buildAiMediaPromptCreativeBrief(request),
    buildAiMediaPromptInstruction(request),
    buildAiMediaOriginalityContract(request),
    "CONTRAT DU MODE DE COMPOSITION IMAGE :",
    buildImageGenerationModeContract(args),
    "CONTRAT DU TYPE DE CRÉATION IMAGE :",
    buildImagePurposeContract(args),
    buildImageVisualDirectionContract(args),
    `Créer une image professionnelle entièrement composée au format ${format.aspectRatio} (${format.label}), sans bordure.`,
    request.inputMode !== "essential"
      ? `Typologie : ${request.typology}. Direction visuelle : ${request.visualStyle}.`
      : `MODE STUDIO GUIDÉ IMAGE : typologie ${request.typology}, type ${request.imagePurpose}, style ${request.visualStyle}, direction ${request.visualDirection}, rendu ${request.imageStyle}, cadrage ${request.shotType}, présence ${request.peopleMode}, créativité ${request.creativity}. Le brief reste prioritaire et l’ADN sert uniquement de contexte.`,
    `DIRECTION ARTISTIQUE IMAGE : ${getAiMediaImageVisualDirection(request)}.`,
    `SIGNATURE CRÉATIVE PROPRE À CETTE REQUÊTE : ${getAiMediaImageOriginalityDirection(
      request
    )}. Cette variation ne peut jamais altérer les faits, identités, références obligatoires ni la consigne du professionnel.`,
    getAiMediaImageQualityBar(request),
    `FORMAT ET ZONES SÛRES : ${getAiMediaImageSafeCompositionGuide(request)}`,
    "COMPOSITION IMAGE : le décor et la composition occupent toute la surface jusqu’aux quatre bords, sans bandes blanches/noires ni copie floutée autour. Les marges sûres des textes sont internes au visuel, jamais un cadre autour d’une image réduite. Sujet immédiatement lisible, profondeur naturelle, lumière soignée et hiérarchie visuelle équilibrée. Ne jamais couper un mot, un visage, le logo ou le sujet principal.",
    request.inputMode !== "essential"
      ? `Direction de communication : ${preferenceLine}.`
      : "",
    buildAiMediaNativeImageTextContract(args),
    buildImagePaletteContract(args),
    "CONTRAT DES RÉFÉRENCES IMAGE :",
    buildImageReferenceContract(args),
    getAiMediaImageIdentityDirection(request),
    args.castingDirection || "",
    request.subjectSource === "custom" ? "" : buildAiContentLocationInstruction(profile),
    "ADN PROFESSIONNEL AUTORISÉ — utiliser uniquement les éléments pertinents pour le sujet, sans afficher ni recopier ce bloc :",
    buildAiMediaPromptBusinessDna(profile, request),
    "HISTORIQUE RÉCENT À NE PAS COPIER (éviter les répétitions visuelles) :",
    buildAiMediaPromptHistory(args.recentPublications || []),
    "ANTI-RÉPÉTITION IMAGE — comparer les pistes créatives à cet historique et renouveler les seuls aspects laissés libres : composition, point de vue, lumière, mise en scène et vocabulaire visuel. Conserver le sujet, les personnes, objets, lieux, actions, textes exacts et références imposés ; ne jamais les changer au nom de la nouveauté. Ne réutiliser aucune accroche, aucun slogan ni structure récente, sauf élément explicitement imposé ; éviter les mises en page génériques.",
    "RÈGLES IMPÉRATIVES IMAGE :",
    "Les paramètres techniques et couleurs de marque sont des instructions de réalisation, jamais des éléments à afficher. Aucun nuancier, échantillon de couleur, code hexadécimal, légende technique ou planche de style ajouté au résultat. Ne pas recopier les annotations techniques autour du sujet des références.",
    buildAiMediaPromptSafetyRules(),
    "CONTRÔLE FINAL IMAGE — vérifier silencieusement : sujet reconnaissable ; consigne exécutée ; références obligatoires fidèles ; inspirations non copiées ; format exact ; texte et identité conformes ; originalité des aspects laissés libres ; aucun slogan générique ; aucun élément parasite. Produire une seule image finale plein cadre, sans explication.",
  ]
    .filter(Boolean)
    .join("\n\n");
  if (compiledPrompt.length <= AI_MEDIA_COMPILED_PROMPT_MAX_CHARS) {
    return compiledPrompt;
  }

  // Un brief maximal et plusieurs références peuvent dépasser le budget du
  // fournisseur. Dans ce cas, reconstruire un contrat condensé plutôt que
  // couper aveuglément son milieu : le rôle/usage d'un média obligatoire, la
  // palette ou le mode texte ne doivent jamais disparaître au profit d'un ADN
  // verbeux.
  const compactRequiredSections = [
    `Version : ${AI_MEDIA_PROMPT_VERSION}.`,
    buildAiMediaGlobalConstraints(profile),
    "GÉNÉRER IMAGE — nouvelle image plein cadre sans bandes ni fond flouté ; jamais modifier une source ni animer.",
    `SUJET CENTRAL OBLIGATOIRE (${request.subjectSource}) : ${
      cleanAiMediaPromptText(request.idea, 2_000) ||
      "déduire un sujet professionnel factuel de l’ADN compact ci-dessous"
    }. Ne jamais afficher ni recopier cette formulation dans le média.`,
    request.aiInstruction
      ? `CONSIGNE DE RÉALISATION PRIORITAIRE :\n${cleanAiMediaPromptStructuredText(
          request.aiInstruction,
          2_400
        )}\nL’appliquer visuellement sans l’afficher ni la diluer.`
      : "Aucune consigne ponctuelle supplémentaire.",
    buildAiMediaOriginalityContract(request, true),
    buildImageGenerationModeContract(args),
    buildCompactImagePurposeContract(args),
    buildImageVisualDirectionContract(args),
    `FORMAT AUTORITAIRE : ${format.aspectRatio} (${format.label}). ${getAiMediaImageSafeCompositionGuide(
      request
    )}`,
    `PARAMÈTRES STUDIO : type ${request.imagePurpose}, rendu ${request.imageStyle}, direction ${request.visualDirection}, style ${request.visualStyle}, cadrage ${request.shotType}, présence ${request.peopleMode}, créativité ${request.creativity}.`,
    `DIRECTION ARTISTIQUE : ${getAiMediaImageVisualDirection(request).replace(/\s*;\s*Piste facultative[\s\S]*$/, "")}.`,
    buildAiMediaNativeImageTextContract(args, true),
    buildImagePaletteContract(args),
    "CONTRAT DES RÉFÉRENCES IMAGE :",
    buildCompactImageReferenceContract(args),
    request.identityMode === "brand_avatar"
      ? "AVATAR DE MARQUE GUIDÉ : reprendre l’avatar autorisé, style et identité fidèles sans substitution."
      : `IDENTITÉS VISUELLES GUIDÉES (${request.identityMode}) : toutes les personnes requises distinctes, fidèles et sans substitution.`,
    args.castingDirection || "",
    "ANTI-RÉPÉTITION — varier seulement les aspects libres ; sujet, contraintes, références et textes exacts inchangés. Aucun recyclage récent sauf demande.",
    "RÈGLES TECHNIQUES IMAGE — ne jamais afficher paramètres, couleurs ni annotations des références. Aucun nuancier, échantillon de couleur, code hexadécimal, légende technique ou planche de style ajouté au résultat.",
    buildAiMediaPromptSafetyRules(true),
    "CONTRÔLE FINAL — sujet, consigne, références, format, texte, identité, palette et logo conformes ; inspirations non copiées ; une image finale sans explication.",
  ]
    .filter(Boolean)
    .map(String);
  return assembleBudgetedImagePrompt({
    requiredSections: compactRequiredSections,
    dna: buildAiMediaPromptBusinessDna(profile, request),
    history: buildAiMediaPromptHistory(args.recentPublications || []),
  });
}
