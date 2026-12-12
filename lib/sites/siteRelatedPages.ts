import type { SiteGeneratedPage, SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import { staticSiteEscape as escape } from "./siteStaticRendererV1";

const words = {
  fr: ["À lire aussi", "Prendre contact"], en: ["Related pages", "Get in touch"],
  de: ["Passend zum Thema", "Kontakt aufnehmen"], es: ["Páginas relacionadas", "Ponte en contacto"],
  it: ["Pagine correlate", "Contattaci"], nl: ["Gerelateerde pagina’s", "Neem contact op"],
  pt: ["Páginas relacionadas", "Entrar em contacto"], th: ["หน้าที่เกี่ยวข้อง", "ติดต่อเรา"],
  zh: ["相关页面", "联系我们"],
} as const;

const next: Record<SiteGeneratedPageId, readonly SiteGeneratedPageId[]> = {
  home: ["about", "area", "services", "faq"],
  services: ["service2", "approach", "faq", "about"],
  service2: ["service3", "faq", "approach", "services", "about"],
  service3: ["services", "area", "faq", "about"],
  approach: ["services", "about", "faq"],
  area: ["services", "faq", "about"],
  about: ["approach", "services", "area", "faq"],
  faq: ["services", "area", "contact", "about"],
  contact: ["faq", "area", "services", "about"],
};
const actionPages: ReadonlySet<SiteGeneratedPageId> = new Set(["home","services","service2","service3","area","approach"]);

// Use the renderer’s already-validated destinations and escaping for the visible
// anchor. Navigation labels can carry the trade name while titles explain its use.
export function renderSiteRelatedPages(
  project: SiteGeneratedProject,
  page: SiteGeneratedPage,
  anchor: (id: SiteGeneratedPageId, text: string, className?: string) => string,
  hasOfferNavigation: boolean,
): string {
  const [heading, contact] = words[project.language];
  const present = new Map(project.pages.map(item => [item.id,item]));
  const linked = new Set<SiteGeneratedPageId>([page.id]);
  if (hasOfferNavigation) linked.add("services");
  for (const section of page.sections) {
    if (section.cta) linked.add(section.cta.action === "services" ? "services" : "contact");
  }
  const selected: string[] = [];
  for (const id of next[page.id]) {
    const target = present.get(id);
    if (!target || linked.has(id)) continue;
    const name = target.navLabel?.trim();
    const offer = id === "services" || id === "service2" || id === "service3";
    const title = offer && name && name.toLocaleLowerCase() !== target.title.toLocaleLowerCase()
      ? name + " · " + target.title : target.title;
    selected.push(anchor(id,title));
    if (selected.length === 2) break;
  }
  if (actionPages.has(page.id) && present.has("contact") && !linked.has("contact")) {
    selected.push(anchor("contact", contact, "inrcy-site-cta"));
  }
  if (!selected.length) return "";
  return `<nav class="inrcy-related" aria-labelledby="inrcy-related-title"><h2 id="inrcy-related-title">${escape(heading)}</h2><ul role="list">${selected.map(link=>"<li>"+link+"</li>").join("")}</ul></nav>`;
}
