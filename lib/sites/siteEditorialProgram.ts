import type { SiteCreationProgram, SiteProgramBlock } from "./siteCreationPrograms";

const practical: SiteProgramBlock = { type: "story", layout: "accordion", density: "balanced", media: "none",
  purpose: "Répondre à une question concrète de choix, de format ou de préparation pour cette prestation. Sans réponse documentée, donner un point précis à clarifier." };
const method: SiteProgramBlock = { type: "process", layout: "steps", density: "balanced", media: "none",
  purpose: "Expliquer la méthode ou le livrable expressément décrit. À défaut, aider le lecteur à préparer ses éléments, sans attribuer de protocole ou de remise au professionnel." };
const use: SiteProgramBlock = { type: "story", layout: "split", density: "balanced", media: "none",
  purpose: "Illustrer un usage possible à partir d’un public, d’un besoin et d’une prestation attestés. Formuler une situation conditionnelle, jamais un client ni une réalisation passée." };
const invitation: SiteProgramBlock = { type: "cta", layout: "inset", density: "brief", media: "none",
  purpose: "Proposer un échange sur une question précise liée à cette offre, avec un libellé propre à la prestation et une destination existante." };

/** Applied only after the new signed direction request is selected. Earlier paid plans keep their exact blocks. */
export function siteEditorialProgram(program: SiteCreationProgram): SiteCreationProgram {
  const pages = program.pages.map(page => {
    const blocks = [...page.blocks];
    if (["services", "service2", "service3"].includes(page.id)) {
      const last = blocks.at(-1)?.type === "cta" ? blocks.pop()! : invitation;
      if (program.pageCount === 4) blocks.splice(1, 0, use);
      else if (program.pageCount === 6 && page.id !== "service2") blocks.push(page.id === "services" ? method : practical);
      else if (program.pageCount === 8 && page.id === "service3") blocks.push(use, method);
      else if (program.pageCount === 8) blocks.push(page.id === "services" ? method : practical);
      blocks.push(last);
    } else if (page.id === "area") {
      blocks.push({ ...practical, purpose: "Aider à vérifier si son lieu ou sa situation correspond au périmètre déclaré. En l’absence de zone, donner les renseignements à préciser, sans inventer d’adresse ni de déplacement." });
    } else if (page.id === "about" && program.pageCount > 4) {
      blocks.splice(blocks.length - 1, 0, { ...method, purpose: "Relier un engagement ou un point fort documenté à son intérêt concret pour le public. À défaut, expliquer une spécialité attestée à partir d’un usage possible." });
    }
    return { ...page, blocks: blocks.map(block => ({ ...block })) };
  });
  return { ...program, pages };
}

export const SITE_EDITORIAL_CONTENT_GUIDANCE = "\nPARCOURS ÉDITORIAL v1. Dans la langue du site, chaque bloc répond à une question différente. "
  + "Accueil : besoin, public et offres. Offre : situation d’usage conditionnelle, périmètre et méthode ou remise seulement si attestés, question pratique et prochaine action. "
  + "Présentation : relie les forces et engagements à leurs effets concrets sans inventer d’équipe. Zone : distingue lieu d’intervention et siège. FAQ : réponds à de véritables hésitations. "
  + "Répartis les faits entre les pages. Une préférence de ton, de style, d’angle ou de CTA règle l’expression, la direction visuelle et le degré d’invitation ; elle ne prouve aucun tarif, délai, client, avis, classement ou résultat. "
  + "Les pistes pageSources désignent les faits à développer sur chaque page. Les préférences du site priment sur celles de communication. Un angle prix ou vitesse ne prouve aucun tarif ni délai. Le CTA doit mener à une action effectivement disponible, même quand le canal préféré demande une autre destination. "
  + "Utilise la voix, le niveau de langue et le vocabulaire souhaité. Le rythme des exemples inspire la rédaction, les interdictions explicites sont prioritaires. "
  + "Dans la FAQ, utilise les objections et les pistes de réponse pour choisir les questions. Appuie chaque affirmation sur les faits métier confirmés. La zone éditoriale guide le référencement, elle ne constitue ni une adresse ni une nouvelle zone desservie. "
  + "Écris les réponses utiles au lecteur sans citer les consignes, le nom des champs ni les données absentes. Quand une information manque, propose une question spécifique ou une préparation concrète.";

/** Source pointers complement the shared brief. The named offer binds long sites to that company's actual service order. */
export function siteEditorialPageSources(program: SiteCreationProgram, brief: Record<string, unknown>, approvedPages?: readonly {id: string; navLabel: string}[]) {
  const offers = Array.isArray(brief.services) ? brief.services.filter((item): item is string => typeof item === "string") : [];
  return program.pages.map(({ id }) => {
    const offerIndex = ["services", "service2", "service3"].indexOf(id);
    if (offerIndex >= 0) {
      const label = approvedPages?.find(page => page.id === id)?.navLabel;
      const names = program.pageCount === 4 ? offers : label ? [label] : offers.slice(offerIndex, offerIndex + 1);
      return { id, ...(names.length ? { offers: names } : {}), use: ["services", "description", "businessFacts.specialties", "businessFacts.customerNeeds", "businessFacts.offersAndArguments", "audiences"] };
    }
    if (id === "area") return { id, use: ["serviceAreas", "businessFacts.openingHours", "editorialContext.editorialArea"] };
    if (id === "about") return { id, use: ["brand.mission", "brand.strengths", "brand.differentiators", "brand.values", "businessFacts.commitments"] };
    if (id === "faq") return { id, use: ["businessFacts.customerNeeds", "editorialContext.commercialQuestions", "editorialContext.responseNotes", "services", "description", "serviceAreas"] };
    if (id === "contact") return { id, use: ["services", "callToAction", "goal", "communication.websiteAction"] };
    return { id, use: ["description", "audiences", "services", "brand.strengths", "businessFacts.profession", "communication.mainGoal"] };
  });
}
