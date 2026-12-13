import type { SiteCreationProgram, SiteProgramBlock } from "./siteCreationPrograms";
import type { SiteGeneratedPage, SiteGeneratedPageId } from "./generationContracts";
import { isSiteEditorialPillar, type SiteCopyEdition } from "./siteGenerationPipelineContracts";

type CopyPage = Pick<SiteGeneratedPage, "id" | "sections"> & Partial<Pick<SiteGeneratedPage, "title">>;
type Purpose = [SiteProgramBlock["type"], SiteProgramBlock["layout"], string];
const additions: Record<string, Purpose[]> = {
  home: [
    ["story", "split", "Partir d’une situation concrète propre au métier : ce que le visiteur cherche à faire et ce qui l’empêche de le faire."],
    ["process", "steps", "Aider à comparer les prestations attestées avec des besoins différents et à préparer un premier choix."],
    ["values", "index", "Développer une différence documentée et son incidence sur un usage, puis préciser ce qui reste à confirmer."],
  ],
  offer: [
    ["story", "split", "Développer un exemple conditionnel d’usage de cette offre, avec un choix et ses conséquences, sans lui attribuer de réalisation."],
    ["process", "steps", "Décrire des critères concrets pour comparer deux options ou préparer un échange. Distinguer documents attestés et points à faire préciser."],
  ],
  about: [
    ["process", "steps", "Relier un geste, un choix ou une méthode attestés à leurs implications dans le travail. Sinon, proposer des questions concrètes sur le besoin."],
    ["story", "split", "Expliquer comment reconnaître si la spécialité correspond à sa demande à partir des offres et publics effectivement cités."],
  ],
  area: [
    ["process", "steps", "Détailler les repères pratiques à transmettre pour situer sa demande sans présumer d’un déplacement ni d’une adresse."],
    ["story", "split", "Prendre deux situations de lieu à titre conditionnel ; préciser les questions utiles selon l’usage et les seules zones attestées."],
  ],
  faq: [["story", "accordion", "Répondre à une hésitation pratique encore distincte des réponses précédentes : périmètre, préparation ou choix entre prestations."]],
  contact: [
    ["story", "split", "Aider un visiteur à expliquer sa situation en donnant un exemple conditionnel propre au métier."],
    ["process", "steps", "Préciser quels renseignements sont utiles selon la prestation demandée, ce qui est facultatif et pourquoi."],
    ["values", "index", "Faire distinguer préférences, contraintes et questions non résolues pour que le premier message soit exploitable."],
  ],
};

/** Install the larger reading surface only on the versioned, per-page production plan. */
export function siteInDepthProgram(editorial: SiteCreationProgram): SiteCreationProgram {
  return { ...editorial, pages: editorial.pages.map(page => {
    const blocks = page.blocks.map(block => ({ ...block }));
    const extra = additions[page.id] ?? additions.offer;
    const count = siteEditorialBlockCount(page.id) - blocks.length;
    const last = blocks.at(-1)?.type;
    blocks.splice(last === "contact" || last === "cta" ? blocks.length - 1 : blocks.length, 0,
      ...extra.slice(0, count).map(([type, layout, purpose]): SiteProgramBlock => ({ type, layout, purpose, density: "detailed", media: "none" })));
    for (const block of blocks) if (!["hero", "cta", "contact"].includes(block.type)) block.density = "detailed";
    return { ...page, blocks };
  }) };
}

export function sitePageWordTarget(id: SiteGeneratedPageId, edition: SiteCopyEdition = "brief-v4") {
  if (edition === "legacy") return isSiteEditorialPillar(id) ? { min: 1350, target: 1500, max: 1650 } : { min: 800, target: 900, max: 1000 };
  const primary = ["home", "services", "service2", "service3"].includes(id);
  if (edition === "concise-v2") return primary ? { min: 900, target: 1000, max: 1100 } : { min: 400, target: 450, max: 500 };
  if (edition === "light-v3") return primary ? { min: 650, target: 750, max: 850 } : { min: 260, target: 330, max: 385 };
  if (id === "contact") return { min: 80, target: 125, max: 170 };
  return primary ? { min: 340, target: 460, max: 560 } : { min: 140, target: 215, max: 290 };
}
export function siteEditorialBlockCount(id: SiteGeneratedPageId) {
  return isSiteEditorialPillar(id) ? 6 : id === "faq" ? 5 : 4;
}
const segmenters = new Map<string, Intl.Segmenter>();
const bulletStart = /^[\t ]*[-*•][\t ]+\S/mu;
const briefBreak = /\r?\n[\t \r]*\n|\r?\n(?=[\t ]*[-*•][\t ]+\S)/u;
function lexemes(text: string, language: string) {
  let segmenter = segmenters.get(language);
  if (!segmenter) { segmenter = new Intl.Segmenter(language, { granularity: "word" }); segmenters.set(language, segmenter); }
  // Compatibility decomposition changes Thai vowel boundaries. Segment the displayed spelling first.
  return Array.from(segmenter.segment(text.normalize("NFC").toLowerCase())).filter(part => part.isWordLike && /\p{L}/u.test(part.segment)).map(part => part.segment.normalize("NFKC"));
}
export function siteVisibleCopyWords(page: CopyPage, language: string): number {
  return page.sections.reduce((total, section) => total + lexemes([section.body, ...section.items].join(" "), language).length, 0);
}

/** Compare prose, excluding headings, interface, CTA labels, metadata and illustration captions. */
export function siteLongFormCopyIssue(page: CopyPage, language: string, prior: readonly CopyPage[] = [], edition: SiteCopyEdition = "brief-v4"): string | null {
  if (page.sections.length !== siteEditorialBlockCount(page.id)) return "block_count";
  const { min, max } = sitePageWordTarget(page.id,edition);
  if (edition !== "legacy" && page.title && lexemes(page.title,language).length > 14) return "long_heading";
  const brief = edition === "brief-v4";
  let total = 0;
  const headingKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const headers = new Set(prior.flatMap(other => other.sections.filter(section => !["contact", "cta"].includes(section.type)).map(section => headingKey(section.title))));
  const phrases = new Set<string>();
  const windows = (text: string) => {
    const words = lexemes(text, language), runs = [];
    for (let i = 0; i + 10 <= words.length; i++) runs.push(words.slice(i, i + 10).join(" "));
    return { words, runs };
  };
  // Original sentences can share a few consecutive words. Count overlapping repeated runs before accepting an entire block.
  for (const other of prior) for (const section of other.sections) for (const text of [section.body, ...section.items])
    for (const run of windows(text).runs) phrases.add(run);
  for (const section of page.sections) {
    if (!["contact", "cta"].includes(section.type)) {
      const key = headingKey(section.title);
      if (headers.has(key)) return "repeated_heading";
      headers.add(key);
    }
    let count = 0, repeated = 0, samples = 0;
    for (const text of [section.body, ...section.items]) {
      const { words, runs } = windows(text);
      count += words.length;
      if (words.length >= 24 && new Set(words).size < Math.min(20, words.length / 3)) return "repeated_words";
      // Thai commonly marks clauses with spaces instead of sentence-final punctuation.
      // For the other supported languages a long keyword list is not developed prose.
      if ((!brief || !bulletStart.test(text)) && text === section.body && words.length >= 80 && language !== "th"
        && (text.match(/[.!?。！？…]+|\n\s*\n/gu)?.length ?? 0) < Math.ceil(words.length / 110)) return "unstructured_prose";
      for (const run of runs) { if (phrases.has(run)) repeated++; phrases.add(run); }
      samples += runs.length;
    }
    if (samples > 8 && repeated > Math.max(6, samples * .18)) return "recycled_prose";
    const short = ["hero", "contact", "cta"].includes(section.type);
    if (brief) {
      if (section.cta && lexemes(section.cta.label,language).length > 6) return "long_action";
      if (short && count > 45) return "long_opening_or_action";
      // Body paragraphs, pasted bullets and native entries are individual reading units.
      // Keep ordinary single newlines within the same paragraph.
      const bodyParts = section.body.trim().split(briefBreak);
      if (section === page.sections[0] && !bulletStart.test(bodyParts[0]) && lexemes(bodyParts[0],language).length > 45) return "long_introduction";
      const units = [...bodyParts, ...section.items.flatMap(item => item.split(briefBreak))];
      if (units.some(part => lexemes(part,language).length > 65)) return "long_paragraph";
    } else if (edition !== "legacy") {
      if (section.cta && lexemes(section.cta.label,language).length > 8) return "long_action";
      if (short && count > 75) return "long_opening_or_action";
      const paragraphs = section.body.split(/\r?\n[\t \r]*\n/u).map(paragraph => lexemes(paragraph,language).length);
      if (section === page.sections[0] && paragraphs[0] > 75) return "long_introduction";
      if (paragraphs.some(words => words > 100)) return "long_paragraph";
    }
    const minimum = brief ? (short ? 5 : 12) : short ? 12 : edition === "legacy" ? 65 : 35;
    if (count < minimum) return "empty_section";
    total += count;
  }
  return total < min ? "short_page" : total > max ? "overlong_page" : null;
}

export function siteLongFormWritingGuidance(pageId: SiteGeneratedPageId, edition: SiteCopyEdition = "brief-v4") {
  const { min, max, target } = sitePageWordTarget(pageId,edition);
  if (edition === "brief-v4") return "\nRÉDACTION LONGUE PAR PAGE v4. Écris seulement la page " + pageId + ". Objectif souple de " + target + " mots de copie, entre " + min + " et " + max
    + " pour body et items réunis. Choisis le bas de la fourchette quand les faits suffisent. Vise des paragraphes de 20 à 40 mots, maximum 65. "
    + "Écris un chapeau simple de deux phrases au plus (45 mots maximum). Garde chaque ouverture, CTA ou prise de contact sous 46 mots. Les boutons nomment une action réelle en six mots maximum. "
    + "Remplace les énumérations par des items courts. Chaque puce apporte son propre critère, exemple ou geste, sans répéter la phrase d’introduction. Toutes les rubriques ne nécessitent pas une liste. "
    + "Sépare les paragraphes par un double saut de ligne. Évite les transitions génériques, les offres répétées et toute affirmation non documentée.";
  if (edition === "light-v3") return "\nRÉDACTION LONGUE PAR PAGE v3. Écris seulement la page " + pageId + ". Objectif " + target + " mots de copie dans body et items, entre " + min + " et " + max
    + ". Donne le point essentiel dès la première phrase. Ouvre avec un H1 spécifique de quatorze mots maximum et un chapeau de deux phrases. "
    + "Réserve un exemple à la décision qu’il éclaire. Alterne texte courant, une courte liste si elle facilite un choix et un paragraphe de transition lorsqu’il suffit. "
    + "Privilégie des paragraphes de 25 à 55 mots, séparés par un double saut de ligne. Garde body et items réunis sous 75 mots pour hero, cta et contact. "
    + "Nomme l’action et sa destination dans chaque bouton en huit mots maximum. Les titres, légendes, coordonnées, boutons et champs du formulaire sont exclus du décompte. "
    + "Garde seulement les informations métier attestées et les exemples conditionnels utiles. Évite de répéter dans le corps une offre déjà expliquée dans les liens ou les items.";
  if (edition === "concise-v2") return "\nRÉDACTION LONGUE PAR PAGE v2. Écris seulement la page " + pageId + ". Objectif " + target + " mots, entre " + min + " et " + max
    + " mots de copie visible dans body et items. Les titres, légendes, coordonnées, boutons et champs du formulaire ne comptent pas. "
    + "Écris un H1 spécifique de quatorze mots maximum. L’introduction donne le sujet en deux ou trois phrases et au maximum soixante-quinze mots. Dans chaque bloc hero, cta ou contact, garde body et items réunis sous soixante-quinze mots. "
    + "Le CTA utilise au plus huit mots. Son verbe annonce une action accessible et son objet nomme la prestation ou la demande. Choisis uniquement une destination présente ou un canal attesté. "
    + "Répartis la matière entre les rubriques de fond du plan. Alterne paragraphes de 35 à 65 mots, séparés par un double saut de ligne, et listes courtes lorsqu’elles facilitent un choix. Aucun paragraphe au-delà de cent mots. "
    + "Chaque rubrique apporte une réponse distincte, un fait autorisé, un critère concret ou un exemple clairement conditionnel. Évite la paraphrase entre titre, chapeau et conclusion, les introductions génériques et les faits inventés. Les anciens plafonds de densité ne limitent pas cette édition.";
  return "\nRÉDACTION LONGUE PAR PAGE v1. Écris seulement la page " + pageId + ". Objectif " + target + " mots, entre " + min + " et " + max
    + " mots de texte effectivement destiné au lecteur dans body et items. Les titres, légendes, libellés, coordonnées et formulaire ne comptent pas. Les anciens plafonds de densité ne concernent pas ce contrat. "
    + "Consacre les développements aux blocs de fond (souvent 180 à 320 mots), en paragraphes courts séparés par un double saut de ligne. L’ouverture et la prise de contact peuvent se lire en quelques phrases. "
    + "Structure chaque développement autour d’un problème différent : expliquer le besoin, un exemple explicitement hypothétique, des alternatives et leurs implications, ce qu’on peut préparer ou faire préciser. "
    + "Si les sources sont succinctes, développe des situations conditionnelles et des critères de décision métier. Ne transforme jamais ces exemples en client, livrable inclus, tarif, engagement, lieu d’implantation ou résultat de cette entreprise. "
    + "Les préférences de concision règlent la longueur des phrases et des paragraphes. La longueur totale de la page reste celle indiquée. Évite les introductions de remplissage, les listes de mots-clés et les phrases recyclées d’un bloc ou d’une page à l’autre.";
}

const blockAssignments: Partial<Record<SiteGeneratedPageId,string>> = {
  home: "Sur l’accueil, les entrées de l’annuaire suivent les offres et les intitulés des pages du plan. Explique pour quelle demande chacune est pertinente.",
  faq: "Chaque title pose une question que le public de ce métier pourrait se poser. Commence le body par la réponse utile, puis précise un cas ou la question à poser au professionnel.",
  contact: "Dans le bloc de préparation du message, propose des renseignements pertinents pour la prestation (usage, support ou contraintes, selon le métier). Les canaux viennent du site.",
  about: "Relie un choix de pratique documenté à son utilité pour le client. Sans parcours personnel attesté, parle de l’activité déclarée.",
  area: "Distingue où se situe le besoin, ce que le visiteur doit préciser et les seules zones déclarées. Une illustration ne démontre aucune couverture.",
};
/** Sent only for new page-writing requests. All fields are part of the native public block. */
export function siteNativeBlockWritingGuidance(pageId: SiteGeneratedPageId): string {
  const assignment = blockAssignments[pageId] ?? "Pour cette prestation, explique le choix propre au métier : un objet à examiner, une situation à comparer, ou une décision à préparer. Développe seulement des usages cohérents avec l’offre déclarée.";
  return "\nCOMPOSITION DES RUBRIQUES. " + assignment
    + " Pars du métier et des offres de professionalDna et du brief. Quand tradeContext fournit une question, adapte-la au besoin de cette page. "
    + "Dans un bloc services à plusieurs sujets attestés, écris dans items une entrée par sujet sous la forme « Intitulé bref : explication concrète », dans la langue du site. "
    + "Dans un bloc process, utilise les items pour des étapes établies dans leur ordre réel. Sans méthode attestée, garde items vide et propose dans body les questions que le lecteur peut préparer. Dans un récit, conserve les paragraphes dans body et laisse items vide si aucune liste n’aide. "
    + "Les photos sont choisies par le professionnel ou le système média. Ne décris aucun visuel supposé, ne crée aucun témoignage, chantier réalisé, comparaison chiffrée ou prestation pour remplir un composant.";
}

export function siteReadingListWritingGuidance(editionBrief: string): string {
  return "\nLECTURE PAR ÉDITION. " + editionBrief
    + " Lorsqu’une page aide à trancher entre des options ou à préparer une demande, choisis la rubrique où deux à quatre repères concrets facilitent le plus la lecture. Place-les dans items, chacun une seule fois, et leur contexte dans body. "
    + "Pour une liste pratique, écris une phrase courte par puce, sans saisir le signe de puce. Pour un lexique ou des alternatives, associe à chaque terme son explication après un deux-points. Les autres rubriques peuvent rester narratives.";
}
