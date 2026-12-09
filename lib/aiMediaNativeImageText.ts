import {
  cleanAiMediaPromptStructuredText,
  cleanAiMediaPromptText,
  type AiMediaPromptBuilderArgs,
} from "./aiMediaPromptShared.ts";
import {
  cleanAiMediaProfilePhone,
  isAiMediaProfilePhoneDisplayRequested,
} from "./aiMediaVisibleContact.ts";
import type { AiMediaGenerationRequest } from "./aiMediaGenerationContracts.ts";

const GENERIC_HEADLINES = [
  ["Votre projet", "entre de bonnes mains"].join(" "),
  ["Votre projet", "prend vie"].join(" "),
  ["Une expertise", "à votre service"].join(" "),
  ["Une réponse", "sur mesure"].join(" "),
].join(" ; ");

export function hasAiMediaNativeImageTextControls(request: AiMediaGenerationRequest) {
  return request.kind === "image" && (request.imageTextPosition !== undefined ||
    request.textMode === "exact" && request.withText);
}

export function getAiMediaNativeImageVisibleText(args: AiMediaPromptBuilderArgs) {
  const mode = args.request.textMode || (args.request.withText ? "ai" : "none");
  return mode === "exact"
    ? cleanAiMediaPromptStructuredText(args.request.exactText, 600)
    : mode === "ai"
      ? cleanAiMediaPromptText(args.copy?.headline, 120)
      : "";
}

export function getAiMediaNativeImageVisibleCopy(args: AiMediaPromptBuilderArgs) {
  const primary = getAiMediaNativeImageVisibleText(args);
  if (args.request.textMode !== "ai" || args.request.creationMode === "free") return primary ? [primary] : [];
  const values = [primary, args.copy?.subline, args.copy?.cta,
    ...(args.copy?.scenes || []).flatMap(scene => [scene.eyebrow, scene.title, scene.body])];
  const seen = new Set<string>();
  return values.map(value => cleanAiMediaPromptStructuredText(value, 1_200)).filter(value => {
    const key = value.replace(/\s+/gu, " ").toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function deduplicateAiMediaNativeImageCopy(value: string, args: AiMediaPromptBuilderArgs) {
  return getAiMediaNativeImageVisibleCopy(args).sort((a, b) => b.length - a.length)
    .reduce((brief, copy) => deduplicateAiMediaNativeImageText(brief, copy), value);
}

/** Keep the exact copy in one authoritative block. The request itself remains
 * intact for idempotency, privacy-safe metadata and the user's working draft. */
export function deduplicateAiMediaNativeImageText(
  value: string,
  visibleText: string,
) {
  if (!visibleText) return value;
  const pattern = visibleText.split(/\s+/u)
    .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
  // A short caption must never rewrite parts of other words (A/atelier,
  // Paris/parisien). Unicode boundaries also protect accented/non-Latin words.
  const start = /^[\p{L}\p{N}_]/u.test(visibleText) ? "(?<![\\p{L}\\p{N}_])" : "";
  const end = /[\p{L}\p{N}_]$/u.test(visibleText) ? "(?![\\p{L}\\p{N}_])" : "";
  const shortWord = /^[\p{L}\p{N}_]{1,2}$/u.test(visibleText);
  return value.replace(new RegExp(`${start}${pattern}${end}`, "giu"), (match, offset: number) => {
    if (shortWord) {
      const before = value.slice(Math.max(0, offset - 80), offset);
      const after = value.slice(offset + match.length);
      const quoted = /[«“"'\[]\s*$/u.test(before) && /^\s*[»”"'\]]/u.test(after);
      const displayRequested = /(?:affich\p{L}*|inscri\p{L}*|[ée]cri\p{L}*|texte|titre|lettre|mot|caption|write|print|display|show)\s*[:=]?\s*$/iu.test(before);
      // An article/count is visual context, not another requested caption.
      if (!quoted && !displayRequested && value.trim().toLocaleLowerCase() !== match.toLocaleLowerCase()) return match;
    }
    return "[texte exact défini dans la rubrique Textes]";
  });
}

export function buildAiMediaNativeImageTextContract(args: AiMediaPromptBuilderArgs, compact = false) {
  const { request } = args;
  const mode = request.textMode || (request.withText ? "ai" : "none");
  const text = getAiMediaNativeImageVisibleCopy(args).join("\n");
  const targetLanguage = args.profile.preferences.language || "fr";
  const phoneRequested = request.creationMode !== "free" &&
    isAiMediaProfilePhoneDisplayRequested(request.aiInstruction);
  const phone = phoneRequested ? cleanAiMediaProfilePhone(args.profile.business.phone) : "";
  // An exact copy containing the same number already supplies the only occurrence.
  const phoneAlreadyInText = phone && text.replace(/\s+/gu, "").includes(phone.replace(/\s+/gu, ""));
  const position = request.imageTextPosition === "top" ? "en haut"
    : request.imageTextPosition === "center" ? "au centre"
      : request.imageTextPosition === "bottom" ? "en bas" : "selon la composition et la consigne";
  const contact = phone && !phoneAlreadyInText
    ? `CONTACT EXPLICITEMENT DEMANDÉ : intégrer aussi UNE SEULE FOIS le téléphone professionnel exact « ${phone} », sans l’inventer ni le modifier.`
    : phoneRequested && !phone ? "Aucun téléphone professionnel vérifié disponible : ne pas inventer de numéro." : "";
  const structuredAiCopy = mode === "ai" && ["flyer", "product_sheet", "poster", "banner", "infographic"].includes(request.imagePurpose);
  const remainingCopy = structuredAiCopy
    ? "Compléter uniquement les informations explicitement demandées dans le brief (offres, noms, prix, bénéfices, dates, CTA), avec leurs valeurs exactes et sans les répéter. Aucun fait ni slogan inventé."
    : "Ne créer aucun autre texte ni coordonnée non demandé.";
  const freshness = mode === "ai" ? `L’accroche sélectionnée est originale et différente de l’historique récent : la préserver mot pour mot. Ne pas recycler les autres structures récentes. Clichés interdits : ${GENERIC_HEADLINES}.` : "";
  if (compact) return [
    "RENDU NATIF DES TEXTES IMAGE — Textes prioritaire sur le brief ; le moteur livre tout, aucun ajout de texte/logo/contact/bandeau par l’application.",
    text ? `TEXTE À AFFICHER UNE SEULE FOIS :\n${text}\nFIN DU TEXTE À AFFICHER.\nCopie intacte (casse/accents/ponctuation), sans correction/traduction/ajout/omission ; ${position}, lisible, marges sûres. Même copie évoquée dans le brief = même élément, sans répétition.`
      : mode === "ai" ? `TEXTE IA CONTEXTUALISÉ : une seule accroche courte, originale et factuelle en ${targetLanguage}, jamais le brief recopié.`
        : "AUCUN TEXTE VISIBLE — Aucun texte visible ne doit être créé, hors lettres authentiques du logo officiel joint.",
    mode === "ai" ? `TEXTE IA CONTEXTUALISÉ — LANGUE DU TEXTE VISIBLE — RÈGLE ABSOLUE : ${targetLanguage}.` : "",
    freshness,
    contact,
    remainingCopy,
    "Préserver les lettres du logo joint sans les recopier ailleurs.",
  ].filter(Boolean).join("\n");
  return [
    "RENDU NATIF DES TEXTES IMAGE : le moteur réalise directement le visuel final complet. L’application n’ajoute aucun texte, logo, contact ni bandeau après la génération.",
    "CONTRAT TEXTES PRIORITAIRE : ces réglages décident des mots à afficher et prévalent sur une autre demande de titre ou d’accroche dans le brief. Le brief continue de définir les sujets, le décor et la composition.",
    text ? [
      mode === "exact"
        ? "TEXTE EXACT — CONTRAINTE ABSOLUE : afficher exclusivement la copie ci-dessous ; respecter chaque mot, la casse, les accents et la ponctuation, sans reformulation, correction, traduction, abréviation, ajout ni omission."
        : `TEXTE IA CONTEXTUALISÉ — LANGUE DU TEXTE VISIBLE — RÈGLE ABSOLUE : l’accroche sélectionnée est en ${targetLanguage} ; la conserver mot pour mot.`,
      `TEXTE À AFFICHER UNE SEULE FOIS :\n${text}\nFIN DU TEXTE À AFFICHER.`,
      `Placer cette copie ${position}, avec une hiérarchie typographique professionnelle, une lecture parfaite et des marges internes sûres.`,
      "Si cette copie est aussi évoquée dans le sujet ou la consigne, il s’agit du même élément : ne jamais la répéter dans le décor, dans un autre titre ni dans un second bloc.",
    ].join("\n") : mode === "ai"
      ? `TEXTE IA CONTEXTUALISÉ : composer une seule accroche courte, originale et pertinente en ${targetLanguage}, uniquement à partir du sujet et des faits vérifiés. Ne pas recopier le brief comme titre.`
      : "AUCUN TEXTE VISIBLE — contrainte absolue : Aucun texte visible ne doit être créé ; ne créer aucun titre, slogan, sous-titre, enseigne, légende, CTA, interface, écran lisible, lettre ou chiffre éditorial.",
    contact,
    freshness,
    mode === "ai" && request.textKeywords.length
      ? `Mots-clés de contexte uniquement, à ne pas afficher séparément : ${request.textKeywords
        .map(value => deduplicateAiMediaNativeImageText(cleanAiMediaPromptText(value, 48), text)).join(", ")}.` : "",
    remainingCopy,
    "Les lettres authentiques du logo officiel joint font exception : les préserver sans les recopier ailleurs.",
  ].filter(Boolean).join("\n");
}
