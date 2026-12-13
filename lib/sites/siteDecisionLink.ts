import type { SiteGeneratedPage, SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import type { SiteDesignSystem } from "./siteDesignSystems";

type Destination = { page: SiteGeneratedPageId } | { section: number };
type DecisionLink = { after: number; to: Destination; verb: string; title: string };
const verbs = {
  fr: ["Voir la prestation","Aller aux étapes","Découvrir les prestations","En savoir plus","Préparer ma demande","Lire le chapitre"],
  en: ["Explore the service","Jump to the steps","Explore the services","Read more","Prepare my enquiry","Read the chapter"],
  de: ["Leistung entdecken","Zu den Schritten","Leistungen entdecken","Mehr erfahren","Anfrage vorbereiten","Kapitel lesen"],
  es: ["Ver el servicio","Ir a los pasos","Descubrir los servicios","Saber más","Preparar mi consulta","Leer el capítulo"],
  it: ["Scopri il servizio","Vai alle fasi","Scopri i servizi","Approfondisci","Prepara la richiesta","Leggi il capitolo"],
  nl: ["Bekijk de dienst","Ga naar de stappen","Ontdek de diensten","Lees verder","Bereid mijn aanvraag voor","Lees het hoofdstuk"],
  pt: ["Ver o serviço","Ir para as etapas","Descobrir os serviços","Saber mais","Preparar o meu pedido","Ler o capítulo"],
  th: ["ดูรายละเอียดบริการ","ไปที่ขั้นตอน","ดูบริการทั้งหมด","อ่านเพิ่มเติม","เตรียมคำถามของฉัน","อ่านหัวข้อนี้"],
  tr: ["Hizmeti inceleyin", "Adımlara geçin", "Hizmetleri keşfedin", "Okumaya devam edin", "Talebimi hazırlamak istiyorum", "Bölümü okuyun"],
  zh: ["了解这项服务","查看具体步骤","浏览服务","继续阅读","准备咨询","阅读本节"],
} as const;
const offers = new Set<SiteGeneratedPageId>(["services","service2","service3"]);

// Match complete names in the supplied copy. In particular, short trade names
// must not accidentally match inside an unrelated word.
function words(value: string, segmenter: Intl.Segmenter): string[] {
  return Array.from(segmenter.segment(value.normalize("NFC").toLocaleLowerCase()))
    .filter(part => part.isWordLike).map(part => part.segment);
}

export function siteDecisionLink(project: SiteGeneratedProject, page: SiteGeneratedPage, occupied: ReadonlyMap<number,{target: string}>, directory?: number): DecisionLink | null {
  if (page.id === "contact") return null;
  const [offer, steps, explore, more, prepare, chapter] = verbs[project.language];
  const candidates = page.sections.map((entry,index) => ({entry,index})).filter(({entry,index}) =>
    index > 0 && index < page.sections.length-1 && index !== directory && !occupied.has(index)
    && !entry.cta && !entry.presentation?.hideDefaultCta && entry.type !== "hero" && entry.type !== "contact" && entry.type !== "cta");
  if (!candidates.length) return null;
  const linked = new Set(Array.from(occupied.values(),action => action.target));
  for (const section of page.sections) if (section.cta) linked.add(section.cta.action === "services" ? "services" : "contact");
  const available = project.pages.filter(other => other.id !== page.id && !linked.has(other.id));
  const segmenter = new Intl.Segmenter(project.language,{granularity:"word"});
  const named = available.filter(other => offers.has(other.id) && other.navLabel?.trim())
    .map(other => ({other,tokens:words(other.navLabel!,segmenter)})).filter(({tokens})=>tokens.length);
  for (const {entry,index} of candidates) {
    if (!named.length) break;
    const text = words([entry.title, entry.body,...entry.items].join(" "),segmenter);
    const matches = named.filter(({tokens})=>text.some((_,start)=>tokens.every((token,i)=>text[start+i] === token)));
    if (matches.length === 1) {
      const {other} = matches[0];
      return {after:index,to:{page:other.id},verb:offer,title:other.navLabel!.trim()};
    }
  }
  if (page.id === "faq") return null;
  // The method is a useful shortcut only when there is a chapter to skip.
  if (offers.has(page.id) || page.id === "home") {
    for (const {index} of candidates) {
      const target = page.sections.findIndex((entry,i) => i >= index+2 && entry.type === "process" && (entry.body.trim() || entry.items.length));
      if (target >= 0) {
        const method = page.sections[target];
        return {after:index,to:{section:target},verb:method.items.length > 1 ? steps : chapter,title:method.title};
      }
    }
  }
  const source = candidates.find(({entry}) => entry.type === "process" || entry.type === "values");
  if (!source) return null;
  const priority: SiteGeneratedPageId[] = page.id === "area" ? ["faq","services"] : page.id === "about" || page.id === "approach" ? ["services","area"] : ["approach","about","faq"];
  for (const id of priority) {
    const target = available.find(other => other.id === id);
    if (!target) continue;
    if (id === "services" && project.pages.some(other => other.id === "service2")) {
      return {after:source.index,to:{page:id},verb:offer,title:target.navLabel || target.title};
    }
    return {after:source.index,to:{page:id},verb:id === "faq" ? prepare : id === "services" ? explore : more,title:target.title};
  }
  return null;
}

export function siteDecisionLinkStyles(style: SiteDesignSystem["style"]): string {
  const treatment = {
    luxe:"border-block-end:1px solid currentColor",
    dynamique:"border-inline-start:4px solid currentColor;padding-inline-start:.85em",
    authentique:"border-block-start:1px solid currentColor",
  }[style];
  return `
#inrcy-site-main .inrcy-decision-link{display:inline-grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:.22em 1.2em;max-width:100%;margin-block-start:1.2rem;padding-block:.62em;color:inherit;text-decoration:none;${treatment}}
.inrcy-decision-link>span{font:600 .79rem/1.3 var(--site-font-body);letter-spacing:.025em}
.inrcy-decision-link>strong{grid-column:1;font:600 clamp(1.05rem,1.35vw,1.4rem)/1.24 var(--site-font-display);overflow-wrap:anywhere}
.inrcy-decision-link>svg{grid-column:2;grid-row:1/3;width:1.15em;height:1.15em;transform:rotate(45deg)}
.inrcy-decision-link[href^="#"]>svg{transform:rotate(135deg)}
.inrcy-decision-link:is(:hover,:focus-visible)>strong{text-decoration:underline;text-underline-offset:.18em}
.inrcy-decision-link:focus-visible{outline:2px solid currentColor;outline-offset:3px}
`;
}
