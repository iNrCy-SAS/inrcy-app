import type { SiteGeneratedPage } from "./generationContracts";
import type { SitePipelineStage } from "./siteGenerationPipelineContracts";

export const SITE_CREATION_EDITORIAL_BRIEF: Record<SitePipelineStage, string> = {
  direction: "Pour chaque page, choisis la question concrète de son visiteur. Utilise cette question pour ordonner les blocs et décrire leur fonction dans purpose. Un premier écran peut montrer une matière, un geste ou un résultat attesté. Fais suivre une scène ample d’un détail ou d’une explication plus compacte. Réserve les grilles aux éléments vraiment comparables. Sur deux pages de prestations voisines, varie le point d’entrée selon les différences attestées entre les offres.",
  writing: "Écris dans le vocabulaire du métier figurant au brief. Dès l’ouverture, explique ce que le professionnel fait et pour qui. Un titre doit informer le visiteur même lu seul. Pour chaque prestation, développe un besoin ou une question propre à cette offre. La FAQ répond à une hésitation précise. Le contact indique ce que le visiteur peut préciser dans son message. Préfère un détail attesté à un adjectif flatteur. Relis les pages ensemble et retire les phrases de remplissage ou recyclées. Si les sources sont peu détaillées, raccourcis le texte.",
  seo: "Relis le résultat comme une page de résultats de recherche. Chaque titre doit permettre d’identifier la page même sans son menu. Chaque description doit donner une raison précise de visiter cette page. Sur les pages de prestations, emploie le nom de l’offre attestée et son angle propre. Évite les descriptions interchangeables et les variations qui changent uniquement le nom de la ville.",
};

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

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
