import "server-only";
/** Common unsupported promises are rejected before a private preview is accepted.
 * This is a conservative lexical safeguard; editorial truth still depends on the professional's source brief and review. */
const guardedClaims = [
  /\b(?:gratuit(?:e|ement|es|s)?|offert(?:e|es|s)?|sans engagement)\b/iu,
  /\b(?:free of charge|free consultation|free quote|no obligation|without commitment)\b/iu,
  /\b(?:kostenlos|unverbindlich|gratis|gratuito|gratuita|sin compromiso|senza impegno|vrijblijvend|sem compromisso)\b/iu,
  /(?:免费|免費|无义务|無義務|ไม่เสียค่าใช้จ่าย|ไม่มีข้อผูกมัด)/u,
  /\b(?:basé(?:e|es|s)? à|implanté(?:e|es|s)? à|siège (?:est )?à|based (?:in|at)|headquartered in|con sede (?:en|a)|sediad[oa] em|gevestigd in|ansässig in)(?=\s|$|[.,;:!?])/iu,
];
const internalCopy = /(?:\b(?:le brief|l['’]adn|the brief|provided brief|central dna)\b.{0,60}(?:renseigne|renseigné|fourni|précise|indique|specif|provid|mention)|\bpage (?:home|about|approach|faq)\b|(?:les coordonnées|contact details).{0,30}(?:ci-dessous|seront|à venir|below|will be))/iu;
export const mentionsSiteContactForm = (text: string) => /(?:utilisez|remplissez|envoyez.{0,20}|use|fill (?:in|out)).{0,30}(?:formulaire|contact form)/iu.test(text);
export function hasUnsupportedSiteCopy(text: string, factualSource: string, nativeForm = false): boolean {
  return internalCopy.test(text) || !nativeForm && mentionsSiteContactForm(text) || guardedClaims.some(pattern => pattern.test(text) && !pattern.test(factualSource));
}

const publicClaimGroups = [
  /(?:notre équipe|nos collaborateurs|our team|our employees|unser team|ons team|nuestro equipo|a nossa equipa|nossa equipe|il nostro team|我们的团队|我們的團隊|ทีมงานของเรา)/iu,
  /(?:avis clients|témoignages? (?:de |de nos )?clients|customer reviews|client testimonials|kundenbewertungen|klantbeoordelingen|opiniones de clientes|recensioni dei clienti|avaliações de clientes|客户评价|客戶評價|รีวิวจากลูกค้า)/iu,
  /(?:réalisations? (?:livrées?|pour nos clients)|projets? (?:déjà )?livrés?|projects? (?:we have )?delivered|abgeschlossene projekte|opgeleverde projecten|proyectos entregados|progetti consegnati|projetos entregues|已交付项目|โครงการที่ส่งมอบ)/iu,
];
const exactCommercialTerms = /(?:[$€£¥฿]\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*(?:[$€£¥฿]|euros?|dollars?|baht|usd|eur|元|บาท)|\d+\s*(?:heures?|jours?|semaines?|hours?|days?|weeks?|stunden|tage[n]?|wochen|uur|dagen|weken|horas?|d[ií]as?|semanas?|ore|giorni|settimane|小时|天|周|ชั่วโมง|วัน|สัปดาห์)(?![\p{L}]))/giu;
const normalizeClaim = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
function commercialTerms(value: string) {
  return [...normalizeClaim(value).matchAll(exactCommercialTerms)].map(([term]) => {
    const number = term.match(/\d+(?:[.,]\d+)?/u)![0], unit = term.replace(number, "").trim();
    const family = /^(?:€|eur|euro)/u.test(unit) ? "EUR" : /^(?:\$|usd|dollar)/u.test(unit) ? "USD" : /^(?:฿|baht|บาท)/u.test(unit) ? "THB"
      : /^(?:heure|hour|stund|uur|hora|ore|小时|ชั่วโมง)/u.test(unit) ? "hour" : /^(?:jour|day|tag|dagen|d[ií]a|giorn|天|วัน)/u.test(unit) ? "day"
      : /^(?:semaine|week|woch|weken|semana|settiman|周|สัปดาห์)/u.test(unit) ? "week" : unit;
    return number.replace(",", ".") + " " + family;
  });
}
export function hasUnsupportedSiteEditorialClaim(value: string, source: string): boolean {
  const mentioned = commercialTerms(value), documented = mentioned.length ? new Set(commercialTerms(source)) : null;
  return publicClaimGroups.some(pattern => pattern.test(value) && !pattern.test(source))
    || mentioned.some(term => !documented?.has(term));
}
