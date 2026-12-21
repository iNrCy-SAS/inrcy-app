import { foldSeoText } from "./seoPageQuality";
import type { WordPressPublicSeoSnapshot } from "./wordpressPreviewDocument";

type Input = Pick<WordPressPublicSeoSnapshot, "title" | "headings" | "lang"> & {
  content: NonNullable<WordPressPublicSeoSnapshot["content"]>;
};
export type WordPressHeadingIssue = {
  /** Position in the original public headings array, including H1 and theme headings. */
  index: number;
  level: 2 | 3;
  text: string;
  topic: string[];
  unsupported: string[];
  support: string[];
};

// Separate a profession and its field from words that only describe the
// setting. A garden wall can be masonry work. A garden alone is not evidence
// of landscaping services, nor does either word alone indicate an error.
const family = (people: string, fields: string, services: string, context = "") => {
  const roles = new Set(people.split(" "));
  const subject = new Set([...roles, ...fields.split(" ")]);
  return { roles, subject, evidence: new Set([...subject, ...services.split(" ")]), context: new Set(context.split(" ")) };
};
const families = [
  family("macon maconne mason bricklayer", "maconnerie masonry bricklaying", "brique ciment mortier beton fondation parpaing brick concrete mortar", "mur dalle wall"),
  family("paysagiste jardinier jardiniere landscaper gardener", "paysagisme jardinage landscaping gardening", "paysager paysagere tonte plantation engazonnement gazon elagage horticulture mowing planting pruning", "jardin haie pelouse garden lawn"),
  family("plombier plombiere plumber", "plomberie plumbing", "robinetterie tuyauterie robinet canalisation piping faucet", "fuite sanitaire evier leak pipe"),
  family("electricien electricienne electrician", "electricite electrique electrical electricity", "cablage disjoncteur electrique wiring circuit", "prise eclairage lighting"),
  family("couvreur couvreuse zingueur roofer", "couverture zinguerie roofing", "toiture tuile ardoise gouttiere rooftop gutter shingle", "toit roof"),
  family("menuisier menuisiere ebeniste joiner cabinetmaker", "menuiserie ebenisterie joinery cabinetry", "ebenisterie placard agencement huisserie cabinet", "porte fenetre meuble door window"),
  family("chauffagiste frigoriste", "chauffage climatisation", "chaudiere radiateur climatiseur", "chaleur temperature"),
  family("peintre painter", "peinture painting", "laquage enduit paint wallpaper", "couleur color colour"),
  family("carreleur carreleuse tiler", "carrelage tiling", "faience mosaique dallage tile mosaic", "sol salle floor"),
  family("serrurier serruriere locksmith", "serrurerie locksmithing", "serrure cylindre verrou lock key", "porte door"),
  family("dentiste orthodontiste dentist orthodontist", "dentaire dentisterie orthodontie dental dentistry", "dent gencive prothese detartrage tooth teeth orthodontic", "sourire smile"),
  family("avocat avocate lawyer attorney", "juridique droit law legal", "cabinet contentieux tribunal litigation courtroom", "conseil contrat contract"),
  family("photographe photographer", "photographie photography", "portrait reportage shooting cliche photo photoshoot", "mariage wedding"),
  family("coiffeur coiffeuse hairdresser barber", "coiffure hairdressing", "coloration brushing meche haircut styling", "cheveu cheveux hair"),
  family("mecanicien mecanicienne garagiste mechanic", "mecanique automobile automotive", "moteur pneu frein vidange engine brake tyre", "voiture vehicule car vehicle"),
  family("boulanger boulangere patissier patissiere baker", "boulangerie patisserie bakery", "viennoiserie levain baguette gateau bread pastry cake", "pain dessert"),
];

const words = (value: string) => Array.from(value.matchAll(/[\p{L}\p{M}]+/gu), match => {
  const key = foldSeoText(match[0]);
  return { text: match[0], key: key.length >= 4 && !key.endsWith("ss") ? key.replace(/s$/u, "") : key, offset: match.index };
});
type Word = ReturnType<typeof words>[number];
const matches = (list: Word[], terms: Set<string>) => list.some(word => terms.has(word.key));
function unique(list: Word[]) {
  const found = new Map<string,string>();
  for (const word of list) if (!found.has(word.key)) found.set(word.key, word.text);
  return [...found.values()];
}

// In a repair the original municipality, service facts and wording remain
// available. Let the writer join them naturally, without opening up unknown
// professions or accepting the original promise with the right job appended.
const connective = new Set(words(
  "les des mes tes ses nos vos aux une par pour avec dans sur chez vous nous votre notre leur sans que qui quel quelle quels quelles " +
  "pourquoi comment quand choisir choisissez faire faites appel appeler contacter contactez solliciter confier confiez réaliser réalisez " +
  "travaux projet chantier entreprise équipe artisan professionnel professionnelle spécialiste expert savoir faire expertise " +
  "confiance fiable qualité service prestation besoin accompagner atout avantage solution locale local " +
  "the why how when choose call trust rely hire contact for your our work project service company local professional expert reliable trusted"
).map(word => word.key));
export function isRelevantHeadingRepair(issue: WordPressHeadingIssue, next: string): boolean {
  if (!next.trim() || next.length > 300) return false;
  const topic = words(issue.topic.join(" ")), unsupported = words(issue.unsupported.join(" "));
  const primary = families.filter(group => matches(topic, group.subject));
  const target = families.filter(group => matches(unsupported, group.roles));
  if (primary.length !== 1 || target.length !== 1 || primary[0] === target[0]) return false;
  const tokens = words(next);
  if (!matches(tokens, primary[0].subject) || matches(tokens, target[0].context)
    || families.some(group => group !== primary[0] && matches(tokens, group.evidence))) return false;
  const excluded = new Set(unsupported.map(word => word.key));
  const available = new Set(words([issue.text, ...issue.support].join(" ")).map(word => word.key));
  return tokens.every(({key}) => !excluded.has(key)
    && (key.length < 3 || connective.has(key) || primary[0].subject.has(key) || available.has(key)));
}

// Only an explicit offer or recommendation to hire a professional is a
// candidate. Comparisons, referrals and adjacent services need human context.
function offer(text: string) {
  const label = foldSeoText(text).replace(/[^\p{L}]+/gu, " ").trim();
  if (/\b(?:partenaires?|partenariat|collaboration|avec|entre|ou|sans|contre|comparaison|difference|complement|autres?|reseau|temoignages?|avis|partners?|with|between|or|versus|vs|without|reviews?)\b/u.test(label)) return false;
  return /^(?:(?:pourquoi )?(?:choisir|engager|contacter|solliciter|appeler|recruter|faire appel a|faire confiance a)|choisissez|contactez|faites appel a|votre|notre|nos|(?:why )?(?:choose|hire|trust|call)|our|your) /u.test(label);
}

// A short excerpt around the positive evidence, never the whole page. Avoid
// sending contact details or a destination URL in optimization hints.
function excerpt(value: string, word: Word) {
  const start = Math.max(0, word.offset - 56), end = word.offset + word.text.length + 86;
  const sample = value.slice(start, end).trim();
  return /@|https?:|www\.|(?:\d[\s()+.-]*){7}/iu.test(sample) ? word.text : sample;
}

/** High-precision lexical contradiction, not a general topic classifier.
 * The title and H1 must agree on one activity, ordinary prose must support
 * it, and the suspect section itself must describe that activity. A city
 * shared by every heading can never satisfy any of those checks. */
export function wordPressHeadingRelevance({ title, headings, content, lang }: Input): WordPressHeadingIssue[] | undefined {
  const primary = headings.filter(heading => heading.level === 1);
  if (!title || primary.length !== 1 || content.truncated || headings.length >= 500
    || !headings.some(item => item.level === 2 || item.level === 3)
    || (lang && !/^(?:fr|en)(?:[-_]|$)/iu.test(lang))) return;
  const label = words(title), h1 = words(primary[0].text);
  const shared = families.filter(group => matches(label, group.subject) && matches(h1, group.subject));
  if (shared.length !== 1) return;
  const subject = shared[0];
  const main = " " + content.text.replace(/\s+/gu, " ").trim() + " ";
  // Headings can also come from menus, the theme or a footer. Only use the
  // ordered occurrences inside the same main content used for the audit.
  const positions: { index: number; level: number; text: string; start: number; end: number }[] = [];
  let cursor = 0, prose = "";
  headings.forEach(({ level, text }, index) => {
    const name = text.replace(/\s+/gu, " ").trim();
    if (!name) return;
    const start = main.indexOf(" " + name + " ", cursor);
    if (start < 0) return;
    prose += main.slice(cursor, start) + " ";
    cursor = start + name.length + 1;
    positions.push({ index, level, text, start, end: cursor });
  });
  prose += main.slice(cursor);
  const body = words(prose);
  const corroboration = body.filter(word => subject.evidence.has(word.key) || subject.context.has(word.key));
  const proof = corroboration.find(word => subject.subject.has(word.key))
    ?? (unique(corroboration).length >= 2 ? corroboration.find(word => subject.evidence.has(word.key)) : undefined);
  if (body.length < 12 || !proof || !positions.some(item => item.level === 2 || item.level === 3)) return;
  const known = new Set([...label, ...h1, ...body].map(word => word.key));
  const headingCounts = new Map<string, number>();
  const terms = positions.map(item => {
    const tokens = words(item.text);
    for (const key of new Set(tokens.map(word => word.key))) headingCounts.set(key, (headingCounts.get(key) ?? 0) + 1);
    return tokens;
  });
  const issues: WordPressHeadingIssue[] = [];
  for (const [slot, { index, level, text, start, end }] of positions.entries()) {
    if ((level !== 2 && level !== 3) || text.length > 300 || !offer(text)) continue;
    const tokens = terms[slot];
    if (matches(tokens, subject.subject)) continue;
    const other = families.filter(group => group !== subject && matches(tokens, group.roles));
    if (other.length !== 1) continue;
    const target = other[0];
    if ([...target.evidence].some(term => known.has(term)
      || (headingCounts.get(term) ?? 0) > Number(tokens.some(word => word.key === term)))) continue;
    if (main.lastIndexOf(main.slice(start, end + 1)) !== start || content.paragraphs.some(p => p.includes(text))
      || headings.some((item, i) => i !== index && foldSeoText(item.text) === foldSeoText(text))) continue;
    // Include child headings (e.g. H3 feature cards under an H2), never
    // borrow a paragraph from the next unrelated section of the same level.
    const boundary = positions.slice(slot + 1).find(item => item.level <= level)?.start ?? main.length;
    const section = main.slice(end, boundary).trim();
    const sectionTerms = words(section);
    const local = sectionTerms.find(word => subject.evidence.has(word.key));
    if (!local) continue;
    const topic = unique([...h1, ...label, ...sectionTerms, ...body].filter(word => subject.subject.has(word.key))).slice(0, 5);
    const unsupported = unique(tokens.filter(word => target.roles.has(word.key)
      || (!known.has(word.key) && (target.evidence.has(word.key) || target.context.has(word.key)))));
    const support = [...new Set([excerpt(section, local), excerpt(prose, proof)])];
    issues.push({ index, level, text, topic, unsupported, support });
  }
  return issues;
}
