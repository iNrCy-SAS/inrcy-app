import type { SiteGeneratedProject } from "./generationContracts";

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

export function siteCollectionPhotoBrief(project: SiteGeneratedProject, index: number, target: number) {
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
