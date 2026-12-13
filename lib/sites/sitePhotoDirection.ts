import type { SiteGeneratedImage, SiteGeneratedProject } from "./generationContracts";
import { siteCreationProgram, siteProgramPhotoSlots } from "./siteCreationPrograms";
import { siteEditorialPhotoSlots } from "./siteEditorialMedia";
import { sitePrintCommission } from "./sitePrintCommission";
import { siteEditorialPhotoBrief, type SitePhotoBriefVersion } from "./siteEditorialPhotoBrief";
import type { SiteImagePrintVersion } from "./imageContracts";

type LibraryPhoto = {
  id: string; title: string | null; tags: string[] | null; width: number | null; height: number | null;
  original_file_name: string | null; content_hash_sha256: string | null;
};
const genericPhotoNames = new Set(["img", "image", "photo", "photographie", "dsc", "dscn", "pxl", "pic", "camera", "jpeg", "jpg", "png", "webp", "avif", "site", "web"]);

function words(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\.[a-z0-9]{2,5}$/u, "")
    .replace(/[^\p{L}]+/gu, " ").trim().split(/\s+/u).filter(word => word.length > 1 && !genericPhotoNames.has(word));
}

/** Favor a wide opening, then different subjects and formats. Ties keep the library's newest-first order. */
export function shortlistSitePhotos<T extends LibraryPhoto>(rows: readonly T[], limit: number): T[] {
  const hashes = new Set<string>();
  const pending = rows.filter(row => {
    if (!row.content_hash_sha256) return true;
    if (hashes.has(row.content_hash_sha256)) return false;
    hashes.add(row.content_hash_sha256);
    return true;
  }).map(row => {
    const subjects = new Set([...words(row.title ?? ""), ...words(row.original_file_name ?? ""), ...(row.tags ?? []).flatMap(words)]);
    const ratio = row.width && row.height ? row.width / row.height : 0;
    const format = !ratio ? "unknown" : ratio > 1.2 ? "landscape" : ratio < .85 ? "portrait" : "square";
    return { row, subjects, format };
  });
  const picked: typeof pending = [];
  while (pending.length && picked.length < limit) {
    let bestIndex = -1, bestScore = -Infinity;
    for (const [index, item] of pending.entries()) {
      const maxOverlap = picked.reduce((highest, other) => {
        const shared = [...item.subjects].filter(word => other.subjects.has(word)).length;
        const union = new Set([...item.subjects, ...other.subjects]).size;
        return Math.max(highest, union ? shared / union : 0);
      }, 0);
      // When captions and filenames only differ by a sequence number, leave room for a different picture.
      if (item.subjects.size && maxOverlap === 1) continue;
      const sameFormat = picked.filter(other => other.format === item.format).length;
      const score = (picked.length === 0 && item.format === "landscape" ? 4 : 0) - 5 * maxOverlap - .4 * sameFormat;
      if (score > bestScore) { bestScore = score; bestIndex = index; }
    }
    if (bestIndex < 0) break;
    picked.push(...pending.splice(bestIndex, 1));
  }
  return picked.map(item => item.row);
}

const shots = [
  ["Plan d’ensemble", "vue large à hauteur du regard, espace négatif et lumière naturelle"],
  ["Geste en action", "plan rapproché latéral sur les mains anonymes et le geste précis lié au sujet"],
  ["Vue en plongée", "objets utiles disposés avec naturel, photographie de dessus, ombres courtes"],
  ["Scène d’usage", "point de vue immersif à hauteur d’utilisateur, premier plan et arrière-plan distincts"],
  ["Étude de matière", "très gros plan sur une texture pertinente, lumière rasante et profondeur de champ courte"],
  ["Séquence de travail", "composition diagonale sur une étape du service, mouvement suggéré"],
  ["Nature morte", "un outil ou un élément emblématique isolé sur une surface sobre, éclairage latéral"],
  ["Vue d’ambiance", "cadrage en profondeur, plans successifs et éclairage diffus, lieu générique"],
] as const;

const clean = (value: string) => value.replace(/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/gu, " ").trim();

const normalize = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const software = /\b(?:logiciels?|software|saas|application (?:web|mobile)|applicazione|aplicacion (?:web|movil)|aplicativo|tableau de bord|dashboard|user interface|interface (?:utilisateur|de gestion))\b|软件|軟體|ซอฟต์แวร์/u;
const craft = /\b(?:artisan\w*|ebenist\w*|menuis\w*|cerami\w*|potter\w*|carpenter\w*|woodwork\w*|tischler\w*|handwerk\w*|carpinter\w*|falegnam\w*|marcen\w*|bois massif|massief hout)\b|木工|手工艺|ช่างไม้/u;
const consulting = /\b(?:conseil|accompagnement|consult\w*|beratung|advies|asesor\w*|coaching|audit)\b|咨询|諮詢|ที่ปรึกษา/u;
const screenshot = /\b(?:capture (?:d['’ ]?ecran|de pantalla)|screenshot|screen capture|screen shot|bildschirmfoto|schermafbeelding|schermata|captura de (?:tela|pantalla)|dashboard|tableau de bord|interface)\b|截图|截圖|ภาพหน้าจอ/u;
const usageShots = {
  software: [
    "Contexte d’utilisation du service, appareil vu de profil, écran hors champ",
    "Nature morte du sujet traité par le logiciel, sans appareil si possible",
    "Vue rapprochée d’un support de travail lié à la fonction décrite",
    "Plan en profondeur du contexte en amont de l’usage, sans personne identifiable",
    "Détail d’un usage en aval, cadré sur un seul support physique pertinent",
  ],
  craft: [
    "Aspect de la matière mentionnée avant sa transformation, lumière latérale",
    "Point de contact entre outil et matière, gros plan sur la trace",
    "Vue verticale de pièces ou matériaux avant assemblage, sans ouvrage achevé",
    "Détail de texture ou de finition, lumière rasante et arrière-plan neutre",
    "Vue d’ensemble de l’espace de travail générique, outil au repos",
  ],
  consulting: [
    "Préparation d’un échange, supports de réflexion disposés sur une table",
    "Vue de dessus de deux pistes matérialisées par des cartes vierges",
    "Lieu neutre avant la rencontre, deux places vides en profondeur",
    "Détail du classement de notes vierges, cadrage serré et lumière latérale",
    "Choix entre plusieurs priorités figuré par la disposition de repères anonymes",
  ],
  other: [
    "Situer l’usage décrit dans son environnement générique",
    "Isoler un objet pertinent pour le besoin cité, lumière latérale",
    "Montrer un détail concret de l’activité mentionnée, à courte distance",
    "Changer de point de vue pour montrer le contexte avant l’usage",
    "Observer une étape documentée, cadrée sur un seul élément",
  ],
} as const;
const bodyViews = [
  "Une vue à hauteur du sujet, fond dégagé.",
  "Plan serré oblique, lumière latérale.",
  "Vue de dessus, composition ouverte sur le côté.",
  "Présenter deux profondeurs dans une seule photographie.",
  "Détail isolé dans un cadre vertical recadrable.",
  "Vue d’ensemble depuis le seuil, sans lieu identifiable.",
  "Faire ressortir la silhouette de l’objet en contre-jour doux.",
  "Point de vue bas et latéral, avec une seule zone de netteté.",
] as const;
const identityLight = {
  luxury: "Éclairage doux, reflets maîtrisés.",
  dynamic: "Lumière franche, contraste net.",
  authentic: "Lumière disponible, tons naturels.",
} as const;

/** Match only explicitly identified, uploaded screenshots to a named product page. Index 0 is the user's hero. */
export function siteProgramPhotoOrder(project: SiteGeneratedProject, selected: readonly SiteGeneratedImage[], target: number) {
  if (!project.creationProgram || selected.length < 2) return null;
  const program = siteCreationProgram(project.pages.length, project.creationProgram.version);
  if (!program || program.id !== project.creationProgram.id) return null;
  const captions = selected.map(image => normalize(image.alt));
  const slots = siteProgramPhotoSlots(program, Math.max(target, selected.length));
  const order = Array.from({ length: slots.length }, (_, index) => index);
  const reserved = new Set([0]);
  for (const [source, image] of selected.entries()) {
    if (source === 0 || image.source !== "upload" || !screenshot.test(captions[source])) continue;
    const terms = new Set(words(image.alt).filter(word => word.length > 3 && !screenshot.test(word)
      && !["capture", "ecran", "tela", "pantalla", "screen", "shot", "bord", "tableau", "application", "logiciel", "outil"].includes(word)));
    let destination = -1, best = 0, tied = false;
    for (const [index, slot] of slots.entries()) {
      if (reserved.has(index) || slot.role !== "lead" || !["services", "service2", "service3"].includes(slot.page.id)) continue;
      const page = project.pages.find(item => item.id === slot.page.id);
      if (!page) continue;
      const title = words(page.title + " " + (page.navLabel ?? ""));
      const copy = words(page.sections.map(section => section.title + " " + section.body + " " + section.items.join(" ")).join(" "));
      const score = [...terms].reduce((sum, term) => sum + (title.includes(term) ? 3 : copy.includes(term) ? 1 : 0), 0);
      if (score > best) { destination = index; best = score; tied = false; }
      else if (score === best) tied = true;
    }
    if (destination < 0 || tied) continue;
    const previous = order.indexOf(source);
    [order[previous], order[destination]] = [order[destination], order[previous]];
    reserved.add(destination);
  }
  return order;
}

export function siteCollectionPhotoBrief(project: SiteGeneratedProject, index: number, target: number) {
  const program = project.creationProgram ? siteCreationProgram(project.pages.length, project.creationProgram.version) : null;
  if (program && program.id === project.creationProgram?.id) {
    const assigned = siteEditorialPhotoSlots(project)?.[index];
    const programPage = assigned && program.pages.find(page => page.id === assigned.pageId);
    const slot = assigned && programPage
      ? { page: programPage, role: assigned.sectionIndex === 0 ? "lead" : "body", turn: assigned.sectionIndex }
      : siteProgramPhotoSlots(program, target)[index];
    const pageIndex = project.pages.findIndex(page => page.id === slot.page.id);
    const page = project.pages[pageIndex];
    const candidates = page.sections.filter(section => section.type !== "contact" && section.type !== "cta");
    const turn = assigned?.sectionIndex ?? (slot.role === "lead" ? 0 : slot.role === "companion" ? 1 : 2 + slot.turn);
    const section = (assigned ? page.sections[assigned.sectionIndex] : candidates[turn % Math.max(1, candidates.length)]) ?? page.sections[0];
    const localFacts = normalize([page.title, section?.title, section?.body, ...(section?.items ?? [])].join(" "));
    const businessFacts = normalize(project.title + " " + project.tagline);
    const subject = (text: string) => software.test(text) ? "software" : craft.test(text) ? "craft" : consulting.test(text) ? "consulting" : null;
    const kind = subject(localFacts) ?? subject(businessFacts) ?? "other";
    const shots = usageShots[kind], scene = shots[(turn + pageIndex) % shots.length];
    const crop = slot.role === "body" ? bodyViews[slot.turn % bodyViews.length]
      : slot.page.crop === "pair" || slot.page.crop === "sequence"
      ? slot.role === "lead" ? "Une seule vue de contexte, première image de la série."
        : "Une seule vue complémentaire de la série, changer d’échelle."
      : slot.page.framing;
    const fact = clean(section?.items[slot.turn % Math.max(1, section.items.length)] ?? section?.body ?? project.tagline).slice(0, 76);
    const topic = clean(assigned && section ? section.title : page.title).slice(0, 48);
    const safeguard = kind === "software" ? " Aucune interface reconstituée, capture ou marque fictive." : "";
    const lighting = project.designIdentity ? " " + identityLight[project.designIdentity] : "";
    return {
      direction: `${scene}. ${crop}${lighting}${safeguard} Sujet documenté : ${topic} — ${fact}. Illustration anonyme.`.slice(0, 400),
      description: [clean(page.title), clean(section?.title ?? ""), ...(project.language === "fr" ? [scene.split(",")[0]] : [])].filter(Boolean).join(" — ").slice(0, 200),
    };
  }
  const pages = project.pages, base = Math.floor(target / pages.length), extra = target % pages.length;
  let pageIndex = 0, position = index;
  for (; pageIndex < pages.length - 1; pageIndex++) {
    const size = base + (pageIndex < extra ? 1 : 0);
    if (position < size) break;
    position -= size;
  }
  const page = pages[pageIndex];
  const sections = page.sections.filter(section => section.type !== "cta" && section.type !== "contact");
  const section = sections[position % Math.max(1, sections.length)] ?? page.sections[0];
  const topic = clean(page.title).slice(0, 85);
  const detail = clean(section?.items[position % Math.max(1, section.items.length)] ?? section?.body ?? "").slice(0, 72);
  // An individual project keeps its photographic language on retries, while other businesses get a different sequence.
  const seed = [...project.title].reduce((acc, letter) => (acc * 31 + letter.charCodeAt(0)) >>> 0, 0);
  const slot = index % shots.length;
  const shot = shots[slot === 0 ? 0 : 1 + (slot - 1 + seed % (shots.length - 1)) % (shots.length - 1)];
  const sectionTitle = clean(section?.title ?? "").slice(0, 68);
  return {
    direction: (`Thème : ${topic}; ${sectionTitle}. Sujet : ${detail}. ${shot[0]} : ${shot[1]}. Illustration éditoriale.`).slice(0, 400),
    description: [topic, sectionTitle, shot[0]].filter(Boolean).join(" — ").slice(0, 200),
  };
}

/** New collections commission illustrations. Product screenshots and brand marks can only be supplied by the professional. */
export function originalSitePhotoBrief(project: SiteGeneratedProject, index: number, target: number, printVersion?: SiteImagePrintVersion, photoBrief?: SitePhotoBriefVersion) {
  const art = printVersion && sitePrintCommission(project,index,target);
  if (art) return {
    direction: [art.technique, "Sujet documenté : "+clean(art.section)+" — "+clean(art.subject).slice(0,110)+".", art.crop].join(" ").slice(0,400),
    description: [clean(art.page),clean(art.section)].filter(Boolean).join(" — ").slice(0,200),
  };
  const visual = "Illustration originale. Aucun écran lisible, capture d’écran, tableau de bord, interface, graphique, texte ni logo simulés. ";
  if (printVersion === 2 && photoBrief === "subject-v1") {
    const editorial = siteEditorialPhotoBrief(project, index, visual);
    if (editorial) return editorial;
  }
  const brief = siteCollectionPhotoBrief(project, index, target);
  const photoStyles = { simple: "Cadre épuré, sujet unique.", dynamic: "Diagonale franche, premier plan marqué.", expert: "Vue précise, détail fonctionnel lisible.",
    coulisses: "Regard documentaire, point de vue du geste.", local_humain: "Échelle humaine, lumière quotidienne.", premium: "Composition retenue, lumière latérale douce." };
  if (!project.photoStyle && !siteEditorialPhotoSlots(project)) return { ...brief, direction: (visual + brief.direction).slice(0, 400) };
  const [framing, subject] = brief.direction.split(" Sujet documenté : ");
  const direction = [visual.trim(), project.photoStyle && photoStyles[project.photoStyle], subject ? "Sujet : " + subject : "", framing].filter(Boolean).join(" ");
  return { ...brief, direction: direction.slice(0, 400) };
}
