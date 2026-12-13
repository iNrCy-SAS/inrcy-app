import type { SiteDesignIdentity, SiteGeneratedProject } from "./generationContracts";

type Size = 4 | 6 | 8;
type Style = "luxe" | "dynamique" | "authentique";
const styles: Record<SiteDesignIdentity, Style> = { luxury: "luxe", dynamic: "dynamique", authentic: "authentique" };

// These identifiers are persisted in published projects. Incompatible future designs need new references.
export const SITE_DESIGN_SYSTEMS = [
  { id: "luxe-4", style: "luxe", pages: 4, name: "Signature", header: "signature", footer: "carte", opening: "portrait", rhythm: "duos", brief: "Une pièce ou un geste emblématique ouvre la vitrine. Présenter l’offre en quelques diptyques précis." },
  { id: "luxe-6", style: "luxe", pages: 6, name: "Collection", header: "galerie", footer: "colophon", opening: "galerie", rhythm: "planches", brief: "Organiser les prestations comme une collection. Alterner vues d’ensemble, détails et textes de méthode." },
  { id: "luxe-8", style: "luxe", pages: 8, name: "Revue", header: "manchette", footer: "sommaire", opening: "couverture", rhythm: "chapitres", brief: "Composer une revue de marque. L’ouverture et les titres de chapitre orientent vers les trois offres détaillées." },
  { id: "dynamique-4", style: "dynamique", pages: 4, name: "Impulsion", header: "barre", footer: "signal", opening: "affiche", rhythm: "sequences", brief: "Partir d’un besoin concret, montrer l’offre en action puis orienter rapidement vers le contact." },
  { id: "dynamique-6", style: "dynamique", pages: 6, name: "Trajectoire", header: "rail", footer: "relais", opening: "diagonale", rhythm: "alternance", brief: "Faire circuler entre situations, prestations et méthode par des séquences contrastées et des liens explicites." },
  { id: "dynamique-8", style: "dynamique", pages: 8, name: "Panorama", header: "panoramique", footer: "index", opening: "immersive", rhythm: "contrastes", brief: "Ouvrir sur une image immersive, distribuer les offres dans un index visuel et approfondir chaque usage dans sa page." },
  { id: "authentique-4", style: "authentique", pages: 4, name: "Atelier", header: "enseigne", footer: "adresse", opening: "scene", rhythm: "recit", brief: "Partir d’une situation de terrain. Relier le geste du professionnel à son offre et aux coordonnées confirmées." },
  { id: "authentique-6", style: "authentique", pages: 6, name: "Carnet", header: "carnet", footer: "correspondance", opening: "diptyque", rhythm: "etapes", brief: "Montrer comment le professionnel travaille, de la première demande au geste précis. Raconter la méthode par étapes." },
  { id: "authentique-8", style: "authentique", pages: 8, name: "Maison", header: "maison", footer: "repertoire", opening: "reportage", rhythm: "reportages", brief: "Construire un reportage sur les métiers et les usages connus. Chaque prestation a son entrée, sa scène et ses repères pratiques." },
] as const satisfies readonly { id: `${Style}-${Size}`; style: Style; pages: Size; name: string; header: string; footer: string; opening: string; rhythm: string; brief: string }[];

export type SiteDesignSystem = (typeof SITE_DESIGN_SYSTEMS)[number];
export type SiteDesignSystemId = SiteDesignSystem["id"];

const readingBriefs: Record<SiteDesignSystemId, string> = {
  "luxe-4": "Choisis un détail emblématique. Ouvre avec un titre court, puis explique le geste ou le service qui lui donne sa valeur. Présente les choix attestés en quelques lignes précises.",
  "luxe-6": "Écris comme un catalogue de collection. Donne à chaque offre un nom précis, un usage et un détail distinctif. Sépare les critères de choix en entrées lisibles.",
  "luxe-8": "Écris un sommaire de revue, puis des chapitres indépendants. Distingue portrait, décryptage et comparaison. Réserve les listes aux repères que le lecteur voudra retrouver.",
  "dynamique-4": "Ouvre sur le problème concret du visiteur. Utilise des verbes directs et quelques options en vis-à-vis pour lui permettre de choisir, puis mène à la prestation correspondante.",
  "dynamique-6": "Construis un parcours de décision. Montre les gestes ou décisions dans leur ordre réel, avec des intitulés courts et des étapes distinctes. Précise ce que le visiteur peut faire ensuite.",
  "dynamique-8": "Donne une vue d’ensemble par usages. Fais choisir entre trois prestations attestées par leurs différences concrètes. Alterne critères, cas d’usage documentés et repères pratiques.",
  "authentique-4": "Pars d’une situation quotidienne familière au client. Relie-la à un geste du professionnel. Fais ressortir en quelques puces les éléments à préparer avant le premier échange.",
  "authentique-6": "Écris un carnet de travail. Observe, explique le choix qui se présente, puis la prochaine étape. Un inventaire des pièces ou des documents a sa place si le brief les précise.",
  "authentique-8": "Compose un reportage de terrain à partir des situations connues. Fais alterner scènes, notes d’observation et questions pratiques. Réserve les citations aux propos réellement fournis.",
};

export function siteReadingEditionBrief(id: SiteDesignSystemId): string {
  return readingBriefs[id];
}

export function siteDesignSystemFor(pages: number, identity: SiteDesignIdentity | undefined): SiteDesignSystem | null {
  return identity ? SITE_DESIGN_SYSTEMS.find(system => system.pages === pages && system.style === styles[identity]) ?? null : null;
}

export function resolveSiteDesignSystem(project: Pick<SiteGeneratedProject, "designSystem" | "creationProgram" | "pages" | "designIdentity">): SiteDesignSystem | null {
  if (project.creationProgram?.version !== 2 || !project.designSystem) return null;
  const system = siteDesignSystemFor(project.pages.length, project.designIdentity);
  return system?.id === project.designSystem ? system : null;
}
