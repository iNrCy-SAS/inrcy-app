import type { SiteGeneratedPageId } from "./generationContracts";

export const SITE_PAGE_ORDER = ["home", "services", "service2", "service3", "area", "about", "approach", "faq", "contact"] as const;
export const SITE_LEGACY_PAGE_IDS = ["home", "services", "about", "approach", "faq", "contact"] as const;
const PRESETS: Record<number, readonly SiteGeneratedPageId[]> = {
  3: ["home", "services", "contact"],
  4: ["home", "services", "area", "contact"],
  5: ["home", "services", "service2", "service3", "contact"],
  6: ["home", "services", "service2", "service3", "area", "contact"],
  7: ["home", "services", "service2", "service3", "area", "faq", "contact"],
  8: ["home", "services", "service2", "service3", "area", "about", "faq", "contact"],
};
const STRATEGIES: Record<number, string> = {
  3: "Site essentiel : accueil synthétique avec identité et repères utiles, offre regroupée sur services, puis contact compact. Les questions pratiques restent intégrées aux pages utiles.",
  4: "Site essentiel local : offre regroupée, accueil centré sur l’activité, page dédiée aux zones réellement attestées ou aux informations pratiques disponibles, puis contact. Ne crée pas une biographie ou une FAQ autonome pour remplir.",
  5: "Site à trois prestations : accueil oriente vers trois offres réellement distinctes ; services, service2 et service3 développent chacune une prestation attestée et son nom réel ; contact conclut. La présence locale reste un repère court, jamais une quatrième offre.",
  6: "Trois prestations et repères locaux : sépare le contenu commercial des informations pratiques et zones attestées dans area. L’accueil aide à choisir une prestation ; chaque page de prestation a un angle propre ; contact reste concis.",
  7: "Trois prestations, informations pratiques et réponses : la FAQ traite les interrogations transversales attestées et évite de répéter les descriptifs des trois offres. La page area porte les seuls repères locaux confirmés.",
  8: "Présentation complète sans répétition : trois offres distinctes, repères pratiques, FAQ transversale et identité professionnelle dédiée dans about. L’accueil donne une vue d’ensemble et oriente, sans recopier chacune des sept autres pages.",
};
const PURPOSE: Record<SiteGeneratedPageId, string> = {
  home: "Présenter la proposition de valeur attestée et orienter vers les pages utiles.",
  services: "Présenter l’offre regroupée pour trois ou quatre pages ; pour cinq pages ou plus, approfondir uniquement la première prestation attestée.",
  service2: "Approfondir la deuxième prestation explicitement attestée, avec son vrai nom dans navLabel.",
  service3: "Approfondir la troisième prestation explicitement attestée, avec son vrai nom dans navLabel.",
  area: "Décrire les zones d’intervention attestées ; si aucune zone n’est fournie, présenter uniquement les informations pratiques réellement connues, sans ville, adresse ou implantation inventée.",
  about: "Présenter l’identité, la spécialité et le regard professionnel attestés ; aucune équipe, biographie, ancienneté ou preuve sociale déduite.",
  approach: "Conserver l’utilité de la page historique : méthode attestée ou questions neutres pour préparer le projet ; aucun engagement opérationnel inventé.",
  faq: "Répondre aux questions transversales utiles ; toute modalité non renseignée reste à préciser lors du contact.",
  contact: "Faciliter une prise de contact réelle, sans formulaire, réservation ou délai de réponse fictifs.",
};
export type SitePagePlan = {
  version: 1;
  pageCount: number;
  pageIds: SiteGeneratedPageId[];
  strategy: string;
  servicePages: number;
  pages: { id: SiteGeneratedPageId; purpose: string; sourceNeeds: string[]; avoid: string[] }[];
};
/** Preserves accepted page order for refinement. Nothing edits the project or its canonical request. */
export function planSitePagesForIds(value: readonly SiteGeneratedPageId[]): SitePagePlan | null {
  if (!Array.isArray(value) || value.length < 3 || value.length > 8 || new Set(value).size !== value.length
    || value[0] !== "home" || value.at(-1) !== "contact" || !value.includes("services")
    || value.some(id => !(SITE_PAGE_ORDER as readonly string[]).includes(id))) return null;
  const servicePages = value.filter(id => id === "services" || id === "service2" || id === "service3").length;
  const isPreset = value.join(",") === PRESETS[value.length].join(",");
  return { version: 1, pageCount: value.length, pageIds: [...value],
    strategy: isPreset ? STRATEGIES[value.length] : "Ensemble de pages déjà accepté : conserve exactement ses identifiants et leur ordre, sans ajout ni retrait. Distribue les contenus selon les rôles réellement présents, avec un angle distinct par page.", servicePages,
    pages: value.map((id: SiteGeneratedPageId) => ({ id,
      purpose: id === "services" && servicePages === 1 ? "Présenter l’ensemble des prestations attestées avec une hiérarchie claire." : PURPOSE[id],
      sourceNeeds: id === "service2" || id === "service3" || id === "services" && servicePages > 1
        ? ["Nom d’une prestation distincte explicitement présente dans services ou dans la description approuvée", "Détails attestés de cette prestation uniquement"]
        : id === "area" ? ["Zones déclarées ou informations pratiques réellement disponibles ; aucune localité obligatoire"]
          : ["Faits de l’ADN courant ou source originale importée approuvée"],
      avoid: ["Répéter les paragraphes d’une autre page", "Inventer une offre, une réalisation, un avis ou une modalité commerciale", "Déduire une implantation des zones d’intervention"],
    })) };
}
/** A new request's count chooses one deliberate recipe. Historical/refinement IDs use the separate reader above. */
export function planSitePagesForCount(count: number): SitePagePlan | null {
  return Number.isInteger(count) && count >= 3 && count <= 8 ? planSitePagesForIds(PRESETS[count]) : null;
}
export function sitePageSourceNeed(plan: SitePagePlan, source: { services?: readonly string[]; description?: string | null }) {
  if (plan.servicePages < 3) return null;
  const names = new Set((source.services ?? []).map(name => name.trim().toLowerCase()).filter(Boolean));
  // A rich description may contain all three services; its absence is the only definitive local insufficiency here.
  return names.size >= 3 || source.description?.trim() ? null : {
    code: "three_attested_services_needed" as const,
    field: "services" as const,
    message: "Précisez les trois prestations distinctes à présenter dans l’ADN ou dans la description de votre activité.",
  };
}
