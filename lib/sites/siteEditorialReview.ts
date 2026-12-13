import type { SiteGeneratedPage } from "./generationContracts";
import type { SitePipelineStage } from "./siteGenerationPipelineContracts";

export const SITE_CREATION_EDITORIAL_BRIEF: Record<SitePipelineStage, string> = {
  direction: "Pour chaque page, choisis la question concrète de son visiteur. Utilise cette question pour ordonner les blocs et décrire leur fonction dans purpose. Un premier écran peut montrer une matière, un geste ou un résultat attesté. Fais suivre une scène ample d’un détail ou d’une explication plus compacte. Réserve les grilles aux éléments vraiment comparables. Sur deux pages de prestations voisines, varie le point d’entrée selon les différences attestées entre les offres.",
  writing: "Écris dans le vocabulaire du métier figurant au brief. Dès l’ouverture, explique ce que le professionnel fait et pour qui. Un titre doit informer le visiteur même lu seul. Pour chaque prestation, développe un besoin ou une question propre à cette offre. La FAQ répond à une hésitation précise. Le contact indique ce que le visiteur peut préciser dans son message. Préfère un détail attesté à un adjectif flatteur. Relis les pages ensemble et retire les phrases de remplissage ou recyclées. Si les sources sont peu détaillées, raccourcis le texte.",
  seo: "Relis le résultat comme une page de résultats de recherche. Chaque titre doit permettre d’identifier la page même sans son menu. Chaque description doit donner une raison précise de visiter cette page. Sur les pages de prestations, emploie le nom de l’offre attestée et son angle propre. Évite les descriptions interchangeables et les variations qui changent uniquement le nom de la ville.",
};

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Keep the earlier briefs byte-for-byte reproducible for saved provider requests.
export const SITE_PROGRAM_EDITORIAL_GUIDANCE: Record<SitePipelineStage, string> = {
  direction: "\nÉDITION DES PAGES v1. Prévois, sur chaque page de prestation, un endroit naturel pour poursuivre vers Contact au sein d’un bloc existant.",
  writing: "\nÉDITION DES PAGES v1. page.title est le grand titre H1 visible, hero.title son éventuel surtitre. Pour ce programme, la cible de longueur du H1 remplace la fourchette générale : écris une expression naturelle très courte dans la langue du brief, au maximum 48 caractères visibles sur chaque page. N’allonge pas le titre avec des canaux, bénéfices ou listes de services ; précise-les dans le corps. Dans chacune des pages services, service2 et service3 présentes, renseigne le champ cta d’un bloc pertinent, même si son type n’est pas cta. Son action conduit au contact et son libellé évoque la demande propre à la prestation dans la langue du site. Une demande de devis ou de rendez-vous reste soumise au brief.",
  seo: "\nÉDITION DES PAGES v1. Chaque title SEO doit se distinguer du H1 de sa page et rester intelligible dans les résultats de recherche. Précise la prestation, l’activité ou la marque attestée pour éclairer le lecteur.",
};

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const SITE_IMMERSIVE_COVER_GUIDANCE = "\nCOUVERTURE IMMERSIVE v1. L’accueil associe un titre bref et un appel à l’action à gauche à un visuel principal à droite. Conserve la charte du projet.";
const compareHeading = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
export function validProgramHeadingsAndLinks(pages: Pick<SiteGeneratedPage, "id" | "title" | "sections">[]): boolean {
  if (pages.some(page => !page.title.trim() || Array.from(graphemes.segment(page.title)).length > 48 || /[\r\n]/u.test(page.title))) return false;
  const offers = pages.filter(page => ["services", "service2", "service3"].includes(page.id));
  const labels = offers.map(page => new Set(page.sections.flatMap(({ cta }) =>
    cta && ["contact", "quote", "booking"].includes(cta.action) ? [compareHeading(cta.label)].filter(Boolean) : [])));
  return labels.every((choices, index) => [...choices].some(label => labels.every((other, position) => position === index || !other.has(label))));
}

export function distinctFromPageHeading(seoTitle: string, pageTitle: string): boolean {
  return compareHeading(seoTitle) !== compareHeading(pageTitle);
}

/** Repeated long editorial sentences survive cosmetic changes to paragraph openings. Ignore common CTA and contact copy. */
export function repeatsEditorialSentence(pages: Pick<SiteGeneratedPage, "id" | "sections">[]): boolean {
  const seen = new Map<string, string>();
  for (const page of pages) {
    for (const section of page.sections) {
      if (section.type === "cta" || section.type === "contact") continue;
      for (const sentence of section.body.split(/[.!?。！？\n]+/u)) {
        const key = normalize(sentence);
        if (key.length < 105) continue;
        const previousPage = seen.get(key);
        if (previousPage && previousPage !== page.id) return true;
        seen.set(key, page.id);
      }
    }
  }
  return false;
}

export function repeatsSearchListing(pages: { title: string; description: string }[]): boolean {
  const listings = pages.map(page => normalize(page.title) + "\n" + normalize(page.description));
  return new Set(listings).size !== listings.length;
}

/** The native form is assembled by the publisher. Old journal fingerprints retain their original contract. */
export function sitePromptWithContactForm(system: string): string {
  return system
    .replace("sans simuler un formulaire ou un rendez-vous fonctionnel", "sans simuler de rendez-vous ni rédiger les champs du formulaire natif")
    .replace("qu'une réservation, vente, formulaire ou paiement est déjà fonctionnel", "qu'une réservation, vente ou paiement est déjà fonctionnel")
    .replace("Le site produit ne possède aucun formulaire : ne propose ni formulaire de contact ni texte de remplissage sur des coordonnées à venir.", "Le serveur intègre le formulaire de contact sur la page Contact. Le contenu aide le visiteur à décrire sa demande en fonction des prestations et préférences attestées, sans recréer de formulaire ni promettre de délai de réponse.");
}
