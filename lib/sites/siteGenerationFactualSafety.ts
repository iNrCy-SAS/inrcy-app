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
const internalCopy = /(?:\b(?:le brief|l['’]adn|the brief|provided brief|central dna)\b.{0,60}(?:renseigne|renseigné|fourni|précise|indique|specif|provid|mention)|\bpage (?:home|about|approach|faq)\b|(?:les coordonnées|contact details).{0,30}(?:ci-dessous|seront|à venir|below|will be)|(?:utilisez|remplissez|envoyez.{0,20}|use|fill (?:in|out)).{0,30}(?:formulaire|contact form))/iu;
export function hasUnsupportedSiteCopy(text: string, factualSource: string): boolean {
  return internalCopy.test(text) || guardedClaims.some(pattern => pattern.test(text) && !pattern.test(factualSource));
}
