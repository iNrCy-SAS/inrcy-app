import { ACTIVITY_SECTOR_OPTIONS, type ActivitySectorCategory } from "../activitySectors";
import type { SiteEditorialDna } from "./siteEditorialDna";
import type { SiteGeneratedPageId } from "./generationContracts";

// These are visitor questions, never services, qualifications or promises.
const decisions: Record<ActivitySectorCategory, string> = {
  animalier: "De quel animal et de quel besoin s’agit-il, et quels détails de son quotidien éclairent la demande ?",
  architecture_design: "Quels usages du lieu, dimensions et contraintes changent le choix entre deux implantations ?",
  metiers_art: "Comment comparer une matière, un geste ou une finition pour l’usage envisagé ?",
  bois_foret: "Quels usages et quelles caractéristiques de la matière faut-il préciser ?",
  artisan_btp: "Quels éléments de l’existant et quelles contraintes d’accès faut-il décrire pour parler du projet ?",
  energie_habitat: "Quelles caractéristiques de l’équipement existant influencent le projet ?",
  exterieur_jardin: "Quel espace, quelle exposition et quel usage du jardin faut-il préciser ?",
  agriculture_producteurs: "Comment choisir entre les produits déclarés selon leur usage et la saison indiquée ?",
  assurance: "Quel bien ou quelle situation souhaite-t-on présenter avant d’examiner les garanties effectivement proposées ?",
  automobile: "Quel véhicule, quel usage et quel signe observé permettent de décrire le besoin ?",
  beaute_bien_etre: "Quelles préférences de rendu, d’occasion ou d’ambiance souhaite-t-on expliquer avant de choisir ?",
  culture_creation: "Quel sujet, quel public et quel mode de présentation donneraient du sens à cette création ?",
  education_enfance: "Qu’aimerait préparer la famille et quels renseignements pratiques sont utiles pour en discuter ?",
  economie_sociale_solidaire: "À quel besoin répond l’action décrite et quelles formes de participation figurent dans les sources ?",
  finance: "Quel projet souhaite-t-on examiner et quels éléments permettent un premier échange général ?",
  funeraire: "Quelle décision la famille souhaite-t-elle préparer et quelles préférences veut-elle faire connaître ?",
  hygiene_habitat: "Quels espaces, surfaces et contraintes d’occupation faut-il décrire ?",
  immobilier: "Quel type de bien, quel projet et quels critères de lieu guideraient un premier échange ?",
  industrie: "Quel usage, quelle matière et quelles contraintes d’intégration faut-il préciser ?",
  juridique: "Quel est l’objet général de la demande et quels repères chronologiques aideraient à l’expliquer ?",
  loisirs_sport: "Quel niveau de pratique, quelle envie et quel contexte orientent le choix de l’activité ?",
  medecine_douce: "Quels éléments pratiques de la prestation souhaite-t-on comprendre avant un échange, sans promesse de résultat ?",
  securite: "Quels usages du lieu et quelles contraintes d’accès peut-on décrire sans dévoiler d’informations sensibles ?",
  services_particuliers: "Quel besoin quotidien veut-on résoudre et quelles contraintes d’organisation faut-il expliquer ?",
  transport: "Quels points de départ et d’arrivée, quels volumes ou quels besoins d’accès préciser selon la prestation ?",
  voyance_arts_divinatoires: "Qu’aimerait-on comprendre sur le format de la prestation avant de prendre contact ?",
  autre: "Quels critères propres à la prestation déclarée aident le visiteur à faire son choix ?",
  commerce_boutique: "Quels critères d’usage distinguent les produits réellement présentés ?",
  hotel_restaurant: "Pour quelle occasion et selon quelles préférences souhaite-t-on venir ?",
  services_entreprises: "Quel besoin de l’équipe, quel point de départ et quelle décision éclairer ?",
  plateformes_numeriques: "Quelle tâche cherche-t-on à accomplir et comment choisir entre les fonctions attestées ?",
  communication: "Pour quel public, quel message et quel support l’entreprise prépare-t-elle sa communication ?",
  formation_enseignement: "Quel est le point de départ de l’apprenant et que souhaite-t-il pouvoir faire ?",
  evenementiel: "Quels usages du lieu, quel public et quelles contraintes de date faut-il préciser ?",
  tourisme: "Qu’aimerait-on découvrir et quels renseignements pratiques sont utiles avant de venir ?",
  sante: "Comment présenter l’objet du rendez-vous en termes généraux, sans conseil clinique personnalisé ?",
};
const purpose: Partial<Record<SiteGeneratedPageId, string>> = {
  home: "Ouvrir sur une situation que ce public reconnaît et orienter vers une prestation déclarée.",
  area: "Expliquer comment situer la demande pour ce métier à partir des seules zones déclarées.",
  about: "Montrer ce qui distingue la pratique de ce professionnel avec un fait de son ADN.",
  faq: "Formuler les hésitations qu’un client pourrait avoir avant de choisir cette offre.",
  contact: "Donner un exemple de premier message avec les renseignements utiles pour ce métier.",
};
export function siteTradeContext(dna: SiteEditorialDna | undefined, stage: "direction" | "writing" | "seo", page?: SiteGeneratedPageId) {
  const { profession, sector } = dna?.businessFacts ?? {};
  const trade = typeof profession === "string" ? profession : undefined;
  const field = typeof sector === "string" && sector !== "Autre" ? sector : undefined;
  if (!trade && !field) return undefined;
  const category = ACTIVITY_SECTOR_OPTIONS.find(option => option.label === field)?.value;
  const question = category && decisions[category];
  const assignment = stage === "direction" ? "Choisir les intitulés, le cadrage et les sujets à partir du métier exercé et des offres déclarées."
    : stage === "seo" ? "Associer chaque page à une recherche distincte qui emploie les mots des clients de ce métier."
    : (page && purpose[page]) || "Comparer deux situations concrètes concernant précisément la prestation de cette page.";
  return { ...(trade ? { profession: trade } : {}), ...(field ? { sector: field } : {}), assignment,
    ...(stage === "writing" && question ? { visitorQuestion: question } : {}),
    use: "Prendre le métier déclaré comme point de départ. Adapter le vocabulaire, les exemples et les sujets visuels aux offres attestées. Le secteur apporte du contexte. Une question proposée n’est jamais une prestation attestée." };
}
