import type { SiteGeneratedPage, SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import { staticSiteEscape as escape } from "./siteStaticRendererV1";
import { siteDecisionLink } from "./siteDecisionLink";
import { textWordSegments } from "../textSegmentation";

const words = {
  fr: ["À lire aussi", "Prendre contact"], en: ["Related pages", "Get in touch"],
  de: ["Passend zum Thema", "Kontakt aufnehmen"], es: ["Páginas relacionadas", "Ponte en contacto"],
  it: ["Pagine correlate", "Contattaci"], nl: ["Gerelateerde pagina’s", "Neem contact op"],
  pt: ["Páginas relacionadas", "Entrar em contacto"], th: ["หน้าที่เกี่ยวข้อง", "ติดต่อเรา"],
  tr: ["İlgili sayfalar", "Bize ulaşın"],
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

// Each verb describes the actual destination. In particular a contact form
// cannot promise an appointment, a quote, or availability on the spot.
const actions = {
  fr: ["Voir les prestations", "Parler de mon projet", "Consulter les questions fréquentes", "Accéder au formulaire", "Voir la prestation"],
  en: ["Explore our services", "Discuss my project", "Read the FAQs", "Go to the contact form", "Explore this service"],
  de: ["Leistungen ansehen", "Mein Vorhaben besprechen", "Häufige Fragen lesen", "Zum Kontaktformular", "Leistung ansehen"],
  es: ["Ver los servicios", "Hablar de mi proyecto", "Consultar las preguntas frecuentes", "Ir al formulario de contacto", "Ver el servicio"],
  it: ["Scopri i servizi", "Parliamo del mio progetto", "Leggi le domande frequenti", "Vai al modulo di contatto", "Scopri il servizio"],
  nl: ["Bekijk de diensten", "Bespreek mijn project", "Lees de veelgestelde vragen", "Naar het contactformulier", "Bekijk deze dienst"],
  pt: ["Ver os serviços", "Falar sobre o meu projeto", "Consultar as perguntas frequentes", "Ir para o formulário de contacto", "Ver este serviço"],
  th: ["ดูบริการของเรา", "พูดคุยเกี่ยวกับโครงการ", "อ่านคำถามที่พบบ่อย", "ไปที่แบบฟอร์มติดต่อ", "ดูรายละเอียดบริการ"],
  tr: ["Hizmetleri inceleyin", "Projemi görüşmek istiyorum", "Sık sorulan sorulara göz atın", "İletişim formuna geçin", "Bu hizmeti inceleyin"],
  zh: ["查看服务", "沟通我的项目", "查看常见问题", "前往联系表单", "了解这项服务"],
} as const;

type ReadingAction = { target: SiteGeneratedPageId | "directory" | "form"; label: string };
export function siteReadingActions(project: SiteGeneratedProject, page: SiteGeneratedPage, directoryIndex?: number) {
  const [services, discuss, faq, form, card] = actions[project.language];
  const sectionActions = new Map<number, ReadingAction>();
  const first = page.sections[0], last = page.sections.length - 1;
  const contact: ReadingAction = page.id === "contact" ? {target:"form",label:form} : {target:"contact",label:discuss};
  const opening: ReadingAction | null = page.id === "home"
    ? {target:directoryIndex === undefined ? "services" : "directory",label:services}
    : ["contact","faq"].includes(page.id) ? null : contact;
  const copy = page.sections.map(section => [section.body,...section.items].join(" ")).join(" ");
  // Only test until the threshold is met. Thai and Chinese need proper word boundaries.
  let wordCount = 0;
  for (const word of textWordSegments(copy, project.language)) {
    if (word.isWordLike && ++wordCount >= 420) break;
  }
  if (wordCount >= 420 && last >= 4 && !["contact","faq"].includes(page.id)) {
    const middle = Math.floor(last / 2);
    const nearby = page.sections.slice(middle - 1, middle + 2).some(section => section.cta);
    if (!nearby && (directoryIndex === undefined || Math.abs(directoryIndex-middle)>1) && !page.sections[middle].presentation?.hideDefaultCta) {
      const hasFaq = project.pages.some(other => other.id === "faq");
      const about = project.pages.find(other => other.id === "about");
      if (hasFaq) sectionActions.set(middle,{target:"faq",label:faq});
      else if (about && page.id !== "about" && page.id !== "home") sectionActions.set(middle,{target:"about",label:about.navLabel || about.title});
      else if (page.id === "home") sectionActions.set(middle,contact);
    }
  }
  if (wordCount >= 160 && last >= 2 && !page.sections.slice(-2).some(section=>section.cta) && !page.sections[last].presentation?.hideDefaultCta) {
    sectionActions.set(last,page.id === "contact" ? contact : {target:"contact",label:words[project.language][1]});
  }
  const decision = wordCount >= 120 ? siteDecisionLink(project,page,sectionActions,directoryIndex) : null;
  return {opening:first?.presentation?.hideDefaultCta ? null : opening, sectionActions, card, decision};
}

// Use the renderer’s already-validated destinations and escaping for the visible
// anchor. Navigation labels can carry the trade name while titles explain its use.
export function renderSiteRelatedPages(
  project: SiteGeneratedProject,
  page: SiteGeneratedPage,
  anchor: (id: SiteGeneratedPageId, text: string, className?: string) => string,
  hasOfferNavigation: boolean,
  renderedTargets: ReadonlySet<SiteGeneratedPageId> = new Set(),
): string {
  const [heading, contact] = words[project.language];
  const present = new Map(project.pages.map(item => [item.id,item]));
  const linked = new Set<SiteGeneratedPageId>([page.id,...renderedTargets]);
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
