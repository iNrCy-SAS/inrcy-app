import type { SiteGeneratedPage, SiteGeneratedProject, SiteGeneratedSection } from "./generationContracts";
import { resolveSiteDesignSystem } from "./siteDesignSystems";
import { siteEditorialPhotoSlots } from "./siteEditorialMedia";
import { readingBlockLayout } from "./siteSystemComposition";

// Keep the brief at the point where a collection was accepted. An older
// checkpoint without this marker must continue to produce its original prompt.
export type SitePhotoBriefVersion = "subject-v1";

const normalized = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const clean = (text: string) => text.replace(/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/gu, " ").trim();

// A cue suggests how to photograph a documented subject. Never introduce a
// new product or a location from a stock list. A stray “conseil” in a service
// description is not evidence that the whole business is consultancy.
const subjects = [
  { match: /\b(?:logiciels?|software|saas|application (?:web|mobile)|applicazione|aplicacion (?:web|movil)|aplicativo|dashboard)\b|软件|軟體|ซอฟต์แวร์/u,
    cue: "Usage concret du logiciel, écran hors champ." },
  { match: /\b(?:architectes?|architects?|architecture interieure|agencement|amenagement interieur|mobilier|interior design|innenarchitektur|interieurontwerp|interiorismo|arredamento|design de interiores)\b|室内设计|室內設計|ออกแบบภายใน/u,
    cue: "Volumes, matières et lumière du lieu décrit." },
  { match: /\b(?:boulang\w*|patisser\w*|levain|restaurant\w*|gastronom\w*|traiteur\w*|bakery|baker|catering|backerei|panader\w*|pasticcer\w*|bakker\w*|padaria)\b|烘焙|餐厅|餐廳|เบเกอรี่/u,
    cue: "Texture du produit ou geste de préparation cité." },
  { match: /\b(?:paysag\w*|jardin\w*|fleurist\w*|horticul\w*|garden\w*|landscap\w*|gartner\w*|tuin\w*|giardin\w*)\b|园艺|園藝|จัดสวน/u,
    cue: "Relief et texture du végétal ou du terrain cité." },
  { match: /\b(?:artisan\w*|horlog\w*|montres?|ebenist\w*|menuis\w*|cerami\w*|couture|potter\w*|carpenter\w*|woodwork\w*|tischler\w*|handwerk\w*|carpinter\w*|falegnam\w*|marcen\w*)\b|木工|手工艺|ช่างไม้/u,
    cue: "Trace du geste sur la matière ou la pièce citée." },
  { match: /\b(?:repar\w*|depannage|plomb\w*|mecani\w*|electricien\w*|maintenance|repair\w*|installateur\w*|instandhaltung)\b|维修|維修|ซ่อม/u,
    cue: "Détail fonctionnel de l’élément concerné." },
  { match: /\b(?:consultant\w*|consulting|cabinet de conseil|beratung|advies|asesor\w*|coaching|audit)\b|咨询|諮詢|ที่ปรึกษา/u,
    cue: "Support physique de la décision, sans inscription." },
];

function subjectCue(project: SiteGeneratedProject, page: SiteGeneratedPage, section: SiteGeneratedSection) {
  const identity = normalized(project.title + " " + project.tagline);
  const local = normalized([page.navLabel, page.title, section.title].join(" "));
  return (subjects.find(rule => rule.match.test(identity)) ?? subjects.find(rule => rule.match.test(local)))?.cue
    ?? "Objet ou geste précis lié à cet usage.";
}

const views = [
  "Vue d’ensemble à hauteur du regard.",
  "Plan serré de trois quarts.",
  "Plongée, lignes de fuite courtes.",
  "Vue latérale, deux plans distincts.",
  "Gros plan sur un détail de surface.",
  "Point de vue bas, fond dégagé.",
];
const treatments = {
  simple: "Cadre épuré, sujet unique.", dynamic: "Diagonale franche, premier plan marqué.",
  expert: "Vue précise, détail fonctionnel lisible.", coulisses: "Regard documentaire, point de vue du geste.",
  local_humain: "Échelle humaine, lumière quotidienne.", premium: "Composition retenue, lumière latérale douce.",
};
const lights = { luxe: "Reflets doux.", dynamique: "Contraste franc.", authentique: "Lumière naturelle." };

// The image endpoint counts UTF-16 units. Trim the source excerpt first,
// keeping whole words when possible and never splitting a surrogate pair.
function excerpt(text: string, limit: number) {
  if (text.length <= limit) return text;
  if (limit < 2) return "";
  const head = text.slice(0, limit - 1).replace(/[\ud800-\udbff]$/u, "");
  const sentence = head.match(/^.*[.!?。！？](?=\s|$)/u)?.[0];
  if (sentence && sentence.length >= limit * .45) return sentence;
  const space = head.lastIndexOf(" ");
  return (space > head.length * .55 ? head.slice(0, space) : head).trimEnd() + "…";
}

export function siteEditorialPhotoBrief(project: SiteGeneratedProject, index: number, guard: string) {
  const system = resolveSiteDesignSystem(project);
  const slot = siteEditorialPhotoSlots(project)?.[index];
  if (!system || !slot) return null;
  const pageIndex = project.pages.findIndex(page => page.id === slot.pageId);
  const page = project.pages[pageIndex];
  const section = page?.sections[slot.sectionIndex];
  if (!section) return null;

  const layout = readingBlockLayout(system, page.id, slot.sectionIndex);
  const offer = system.pages > 4 && ["services", "service2", "service3"].includes(page.id);
  const thumbnail = slot.sectionIndex === 0 && offer;
  const position = { top: "en haut", center: "au centre", bottom: "en bas" }[project.artDirection?.imagePosition ?? "center"];
  const crop = thumbnail ? "Silhouette lisible en vignette"
    : layout === "portrait" ? "Sujet dans le tiers vertical médian"
    : layout === "panorama" ? "Sujet lisible en bandeau" : "Marges libres";
  const style = project.photoStyle && treatments[project.photoStyle];
  const camera = views[(pageIndex + slot.sectionIndex) % views.length];
  const framing = [subjectCue(project, page, section), camera, style, lights[system.style], crop + ", point fort " + position + "."].filter(Boolean).join(" ");

  const name = clean(section.title) || clean(page.title);
  const detail = clean(section.items[slot.sectionIndex % Math.max(1, section.items.length)] ?? section.body);
  // The shared prompt lists the first offer. Identify the actual target
  // service for each additional page, even when its chapter title is short.
  const label = offer && page.navLabel && !normalized(name).includes(normalized(page.navLabel))
    ? excerpt(clean(page.navLabel), 30) + " · " : "";
  const remaining = 400 - guard.length - framing.length - label.length - 1;
  const title = excerpt(name, Math.min(60, Math.floor(remaining * .5)));
  const fact = excerpt(detail, remaining - title.length - 3);
  const subject = [title, fact].filter(Boolean).join(" — ");
  return {
    direction: guard + label + subject + " " + framing,
    description: excerpt([...new Set([name, clean(page.title)])].filter(Boolean).join(" — "), 200),
  };
}
