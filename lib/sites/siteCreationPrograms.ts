import type { SiteArtDirectionV2, SiteGeneratedPageId, SiteGeneratedSectionType } from "./generationContracts";

type ArtPage = SiteArtDirectionV2["sections"][number];
export const SITE_PROGRAM_IDS = ["essential", "local-guide", "offer-collection", "field-guide", "decision-guide", "magazine"] as const;
export type SiteProgramId = typeof SITE_PROGRAM_IDS[number];
export type SiteProgramCrop = "wide" | "medium" | "detail" | "portrait" | "sequence" | "pair" | "context";
export type SiteProgramBlock = {
  type: SiteGeneratedSectionType; layout: ArtPage["layouts"][number]; density: ArtPage["density"][number];
  media: ArtPage["media"][number]; purpose: string;
};
export type SiteProgramPage = {
  id: SiteGeneratedPageId; mission: string; opening: ArtPage["opening"]; crop: SiteProgramCrop;
  framing: string; blocks: SiteProgramBlock[];
};
export type SiteCreationProgram = {
  version: 1 | 2; id: SiteProgramId; pageCount: number; name: string; mission: string;
  hero: SiteArtDirectionV2["hero"]; rhythm: SiteArtDirectionV2["rhythm"]; pages: SiteProgramPage[];
};
export type SiteProgramReference = Pick<SiteCreationProgram, "version" | "id">;

const block = (type: SiteProgramBlock["type"], layout: SiteProgramBlock["layout"], density: SiteProgramBlock["density"], media: SiteProgramBlock["media"], purpose: string): SiteProgramBlock =>
  ({ type, layout, density, media, purpose });
const page = (id: SiteGeneratedPageId, mission: string, opening: SiteProgramPage["opening"], crop: SiteProgramCrop, framing: string, ...blocks: SiteProgramBlock[]): SiteProgramPage =>
  ({ id, mission, opening, crop, framing, blocks });

// Each recipe names a visitor task, then pairs real section types with renderer layouts.
// The photo directions describe illustrations, never evidence of a location, result or team.
const programs: readonly SiteCreationProgram[] = [
  { version: 1, id: "essential", pageCount: 3, name: "L’essentiel", mission: "Identifier le métier, comprendre l’offre puis joindre le professionnel en trois étapes.", hero: "split", rhythm: "consistent", pages: [
    page("home", "Expliquer d’emblée l’activité et orienter vers l’offre.", "lead", "medium", "Un seul sujet lisible à mi-distance ; garder de l’air du côté du titre.",
      block("hero","split","brief","feature","Nommer le métier et le besoin auquel il répond."),
      block("services","index","balanced","none","Donner un repère court pour chaque offre attestée."),
      block("cta","inset","brief","none","Orienter vers la prise de contact.")),
    page("services","Permettre de reconnaître sa demande dans l’offre regroupée.","compact","detail","Montrer un seul détail représentatif de l’activité, sans mise en scène de résultat.",
      block("services","cards","balanced","feature","Présenter les prestations attestées avec des libellés explicites."),
      block("process","steps","brief","none","Indiquer ce que le visiteur peut préciser pour parler de son besoin.")),
    page("contact","Faciliter un premier message immédiatement.","compact","context","Un repère visuel discret ; donner la priorité aux vrais moyens de contact.",
      block("story","statement","brief","none","Inviter à décrire l’objet de la demande en une phrase."),
      block("contact","contact","brief","none","Présenter les canaux de contact disponibles.")),
  ] },
  { version: 1, id: "local-guide", pageCount: 4, name: "Guide de proximité", mission: "Relier l’offre à ses conditions pratiques et aux seules zones effectivement déclarées.", hero: "panorama", rhythm: "alternating", pages: [
    page("home","Faire comprendre le service dans son contexte, sans inventer d’adresse.","lead","wide","Plan large de contexte autorisé ; aucun monument ou lieu déduit du métier.",
      block("hero","statement","brief","feature","Situer le métier et son utilité."),
      block("story","diptych","brief","gallery","Relier un contexte d’usage à un détail qui l’explique."),
      block("services","split","balanced","feature","Présenter les prestations qui répondent aux besoins évoqués."),
      block("cta","inset","brief","none","Diriger vers les renseignements pratiques ou le contact.")),
    page("services","Relier chaque prestation à une situation concrète attestée.","lead","pair","Associer une vue d’ensemble à un détail de même sujet.",
      block("story","statement","brief","none","Introduire le besoin du visiteur."),
      block("services","diptych","balanced","gallery","Expliquer les services à partir des situations connues."),
      block("cta","inset","brief","none","Inviter à vérifier la pertinence pour son besoin.")),
    page("area","Trouver les repères géographiques ou pratiques confirmés.","compact","context","Privilégier les lieux autorisés du professionnel ou une illustration non géolocalisée.",
      block("values","index","balanced","none","Rassembler les informations publiques disponibles."),
      block("story","split","brief","feature","Expliquer comment préciser un lieu ou une situation lors du contact.")),
    page("contact","Joindre le professionnel en précisant le contexte utile.","compact","medium","Un cadrage sobre, sans inventer de bureau d’accueil.",
      block("contact","contact","brief","none","Montrer les coordonnées publiques."),
      block("process","steps","brief","none","Proposer les précisions utiles pour une question pratique.")),
  ] },
  { version: 1, id: "offer-collection", pageCount: 5, name: "Collection d’offres", mission: "Comparer trois prestations attestées puis approfondir chacune avec un angle distinct.", hero: "stacked", rhythm: "progressive", pages: [
    page("home","Aider le visiteur à choisir parmi trois offres distinctes.","lead","pair","Composer des sujets comparables et changer leur échelle pour éviter trois images jumelles.",
      block("hero","statement","brief","feature","Présenter le fil conducteur de l’offre."),
      block("services","bento","balanced","gallery","Distinguer les trois prestations par le besoin du visiteur."),
      block("values","statement","brief","none","Formuler un critère de choix issu des faits approuvés.")),
    page("services","Comprendre à qui s’adresse la première prestation.","lead","medium","Une situation d’usage représentative ; garder le sujet centré.",
      block("services","showcase","balanced","feature","Nommer la première prestation avec son intitulé réel."),
      block("story","split","balanced","feature","Expliquer le besoin qu’elle sert."),
      block("cta","inset","brief","none","Inviter à décrire une demande liée à cette offre.")),
    page("service2","Comprendre la deuxième prestation en suivant ses éléments utiles.","compact","sequence","Deux ou trois vues complémentaires d’un même sujet ; sans prétendre à un chantier réel.",
      block("story","statement","brief","none","Introduire ce qui distingue cette offre."),
      block("process","steps","balanced","feature","Expliquer comment préparer sa demande, sans inventer de protocole."),
      block("services","carousel","balanced","gallery","Illustrer les aspects attestés de la deuxième prestation.")),
    page("service3","Explorer les caractéristiques de la troisième prestation.","lead","detail","Isoler un détail significatif au premier plan puis élargir le point de vue.",
      block("services","diptych","balanced","gallery","Décrire ce qui est proposé et le besoin correspondant."),
      block("values","index","balanced","none","Faire ressortir les caractéristiques établies de l’offre."),
      block("cta","inset","brief","none","Orienter vers une question spécifique à cette prestation.")),
    page("contact","Prendre contact en indiquant l’offre envisagée.","compact","context","Vue secondaire discrète ; mettre les coordonnées en premier plan.",
      block("process","steps","brief","none","Inviter à citer la prestation et le besoin."),
      block("contact","contact","brief","none","Donner accès aux moyens de contact vérifiés.")),
  ] },
  { version: 1, id: "field-guide", pageCount: 6, name: "Guide pratique", mission: "Passer d’une situation de départ aux prestations et aux renseignements nécessaires avant l’échange.", hero: "fullbleed", rhythm: "progressive", pages: [
    page("home","Faire entrer par une situation concrète et montrer la suite du parcours.","lead","context","Scène large d’activité, avec un geste ou un objet identifiable et une zone calme pour le texte.",
      block("hero","showcase","brief","feature","Décrire une situation à laquelle l’activité répond."),
      block("process","steps","brief","none","Orienter de l’identification du besoin vers le bon service."),
      block("services","index","balanced","feature","Relier chacun des trois besoins aux offres correspondantes."),
      block("story","inset","brief","none","Introduire les repères pratiques utiles.")),
    page("services","Évaluer sa situation au regard de la première offre.","compact","detail","Détail rapproché d’un outil, document ou matériau autorisé.",
      block("story","split","brief","feature","Partir d’une question propre à cette prestation."),
      block("services","index","balanced","none","Donner les composantes documentées de la réponse."),
      block("process","steps","brief","none","Préciser les points à discuter avant de commencer.")),
    page("service2","Situer la deuxième offre dans une démarche concrète.","lead","sequence","Montrer deux moments ou points de vue distincts sans affirmer une chronologie non attestée.",
      block("process","split","balanced","feature","Expliquer une démarche attestée ou la préparation du besoin."),
      block("services","carousel","balanced","gallery","Relier la série visuelle aux aspects de cette prestation."),
      block("cta","statement","brief","none","Formuler la prochaine question utile.")),
    page("service3","Identifier les critères qui caractérisent la troisième offre.","compact","pair","Confronter un contexte et son détail, sans avant/après fictif.",
      block("services","bento","balanced","gallery","Mettre en avant les caractéristiques établies de la troisième offre."),
      block("values","index","balanced","none","Clarifier ce qui peut orienter le choix du visiteur.")),
    page("area","Préparer les aspects de lieu et d’organisation.","lead","wide","Utiliser uniquement une photo autorisée du lieu ou une vue illustrative sans adresse.",
      block("story","showcase","balanced","feature","Situer les repères attestés géographiques ou pratiques."),
      block("process","steps","brief","none","Indiquer quelles informations de contexte communiquer."),
      block("cta","inset","brief","none","Inviter à confirmer une situation particulière.")),
    page("contact","Rassembler la demande, le contexte et le service à préciser.","compact","medium","Cadrer simplement ; laisser l’espace aux moyens de contact.",
      block("values","index","brief","none","Résumer les précisions utiles à l’échange."),
      block("contact","contact","balanced","none","Présenter les coordonnées autorisées.")),
  ] },
  { version: 1, id: "decision-guide", pageCount: 7, name: "Guide de décision", mission: "Permettre de choisir à partir de questions, critères et réponses transversales documentées.", hero: "editorial", rhythm: "alternating", pages: [
    page("home","Organiser l’accueil autour de la question principale du visiteur.","lead","portrait","Cadrage vertical d’un sujet réel ou illustratif, sans inventer de personne de l’équipe.",
      block("hero","statement","brief","feature","Poser l’enjeu auquel répond l’activité."),
      block("values","split","brief","feature","Donner les critères utiles pour comprendre l’offre."),
      block("services","index","balanced","none","Relier trois besoins différents aux services."),
      block("story","accordion","balanced","none","Présenter une question transversale et orienter vers la FAQ.")),
    page("services","Répondre au premier besoin en exposant ses critères de choix.","lead","detail","Montrer un détail de la première offre qui aide à la distinguer.",
      block("services","split","balanced","feature","Décrire la première offre dans le vocabulaire du métier."),
      block("values","cards","balanced","none","Expliquer les critères réellement attestés."),
      block("story","accordion","brief","none","Éclairer un doute spécifique à cette offre.")),
    page("service2","Éclairer une deuxième situation de décision.","compact","pair","Rapprocher deux vues utiles à la compréhension, sans promettre de résultat.",
      block("story","diptych","balanced","gallery","Présenter le contexte auquel répond la deuxième offre."),
      block("services","index","balanced","none","Détailler ses éléments distinctifs."),
      block("cta","inset","brief","none","Inviter à préciser une hésitation.")),
    page("service3","Montrer comment évaluer la troisième offre au vu de son besoin.","lead","sequence","Alterner plan moyen et détail en suivant un sujet de la prestation.",
      block("values","statement","brief","none","Définir l’enjeu concret de cette offre."),
      block("services","showcase","balanced","feature","Expliquer sa portée documentée."),
      block("process","steps","balanced","none","Aider à préparer les questions pertinentes.")),
    page("area","Répondre aux interrogations sur le lieu ou les conditions pratiques.","compact","context","Choisir un visuel de contexte attesté ou une ambiance neutre.",
      block("story","split","balanced","feature","Présenter les repères disponibles."),
      block("values","index","brief","none","Distinguer les informations connues de celles à préciser au contact.")),
    page("faq","Lever des hésitations communes sans recopier les prestations.","lead","medium","Image introductive simple ; donner ensuite la priorité aux réponses.",
      block("story","accordion","balanced","none","Répondre à une question sur le choix du service."),
      block("story","accordion","balanced","none","Répondre à une question sur les renseignements nécessaires."),
      block("story","accordion","brief","none","Indiquer comment faire préciser une situation non documentée.")),
    page("contact","Passer de la question du visiteur à un échange.","compact","detail","Repère discret et rapproché ; priorité aux liens de contact.",
      block("story","statement","brief","none","Inviter à poser la question restée ouverte."),
      block("contact","contact","brief","none","Indiquer les moyens de contact réellement disponibles.")),
  ] },
  { version: 1, id: "magazine", pageCount: 8, name: "Édition magazine", mission: "Présenter une identité professionnelle, trois offres et des repères éditoriaux en chapitres complémentaires.", hero: "panorama", rhythm: "progressive", pages: [
    page("home","Donner une identité à l’ensemble et orienter vers les chapitres.","lead","wide","Grande scène de contexte, sujet décentré, puis rupture d’échelle vers un détail.",
      block("hero","statement","brief","feature","Introduire l’activité et le point de vue attesté de la marque."),
      block("story","showcase","balanced","feature","Mettre en avant un sujet fort de l’activité."),
      block("services","bento","balanced","gallery","Ouvrir trois chapitres de prestations avec des points d’entrée distincts."),
      block("values","diptych","brief","gallery","Relier deux détails significatifs de l’identité."),
      block("cta","inset","brief","none","Orienter vers une demande concrète.")),
    page("services","Raconter la première prestation à partir d’un détail révélateur.","lead","detail","Détail de matière, document ou geste réellement pertinent pour l’offre.",
      block("story","statement","brief","none","Introduire un détail qui aide à comprendre la première offre."),
      block("services","showcase","balanced","feature","Développer les faits de la prestation."),
      block("values","index","balanced","none","Expliquer les repères utiles au visiteur.")),
    page("service2","Présenter la deuxième prestation par une séquence de lecture.","lead","sequence","Triptyque de vues complémentaires ; éviter une chronologie ou un résultat inventé.",
      block("services","split","balanced","feature","Nommer la prestation et sa finalité attestée."),
      block("process","carousel","balanced","gallery","Dérouler les aspects connus du service."),
      block("story","inset","brief","none","Donner une précision utile pour le premier échange.")),
    page("service3","Donner deux regards complémentaires sur la troisième offre.","compact","pair","Mettre en regard l’échelle d’un usage et un détail de l’offre.",
      block("services","diptych","balanced","gallery","Montrer la troisième prestation dans un contexte autorisé."),
      block("values","statement","brief","none","Exprimer sa caractéristique distinctive attestée."),
      block("cta","split","brief","feature","Inviter à préciser une demande relative à cette offre.")),
    page("area","Relier l’activité à ses repères pratiques et aux lieux attestés.","compact","context","Montrer un contexte réel autorisé ou une ambiance non localisée.",
      block("story","split","balanced","feature","Présenter la zone ou les informations pratiques établies."),
      block("values","index","brief","none","Mettre en ordre les détails utiles.")),
    page("about","Présenter la personnalité de l’entreprise à partir de faits réels.","lead","portrait","Portrait autorisé de la médiathèque ou cadrage vertical d’un objet emblématique.",
      block("story","showcase","balanced","feature","Expliquer l’identité professionnelle à partir de faits approuvés."),
      block("values","diptych","balanced","gallery","Relier des détails de l’activité à son approche."),
      block("cta","statement","brief","none","Orienter vers une prestation ou la prise de contact.")),
    page("faq","Préparer des réponses transversales utiles à la lecture des chapitres.","compact","detail","Un détail discret accompagne l’ouverture, puis la lecture prend le relais.",
      block("story","accordion","balanced","none","Répondre à une question sur les validations avant livraison, publication ou réalisation, selon la source."),
      block("story","accordion","balanced","none","Clarifier le périmètre et les canaux, formats ou prestations inclus lorsqu’ils sont attestés."),
      block("story","accordion","balanced","none","Expliquer les modalités d’essai, de découverte ou de premier échange documentées."),
      block("story","accordion","brief","none","Éclairer une question sur une prestation complémentaire, par exemple le site web si le brief la cite.")),
    page("contact","Conclure l’édition par une invitation claire à échanger.","compact","medium","Cadrage simple et posé, qui laisse les coordonnées lisibles.",
      block("story","inset","brief","none","Inviter à situer son besoin et la prestation concernée."),
      block("contact","contact","brief","none","Présenter les canaux publics attestés.")),
  ] },
];

const proofPage = page("about", "Comprendre le métier à partir de faits et de visuels approuvés.", "lead", "portrait", "Privilégier un geste, un outil ou un portrait autorisé ; une illustration ne constitue pas un témoignage.",
  block("story","showcase","balanced","feature","Expliquer le regard et le savoir-faire attestés du professionnel."),
  block("values","diptych","brief","gallery","Montrer ce qui caractérise le travail à partir de détails documentés, sans inventer de réalisation."),
  block("cta","inset","brief","none","Inviter le visiteur à présenter son besoin."));
const currentPrograms = new Map<number, SiteCreationProgram>([
  [4, { ...programs[0], version: 2, pageCount: 4, name: "Visibilité essentielle", mission: "Comprendre l’offre, découvrir le métier et joindre le professionnel.",
    pages: [...programs[0].pages.slice(0, -1), proofPage, programs[0].pages.at(-1)!] }],
  [6, { ...programs[2], version: 2, pageCount: 6, name: "Visibilité renforcée", mission: "Comparer trois offres, choisir celle qui correspond à son besoin, vérifier le savoir-faire et prendre contact.",
    pages: [...programs[2].pages.slice(0, -1), proofPage, programs[2].pages.at(-1)!] }],
  [8, { ...programs[5], version: 2, name: "Visibilité étendue" }],
]);
export function siteCreationProgram(pageCount: number, version: 1 | 2 = 1): SiteCreationProgram | null {
  const program = version === 2 ? currentPrograms.get(pageCount) : Number.isInteger(pageCount) ? programs[pageCount - 3] : undefined;
  return program ? structuredClone(program) : null;
}

/** Source order shared by the photographic brief and the published composition. */
export function siteProgramPhotoSlots(program: SiteCreationProgram, count: number) {
  const visual = program.pages.filter(page => !["area", "faq", "contact"].includes(page.id));
  const paired = visual.filter(page => page.crop === "pair" || page.crop === "sequence");
  const stories = program.pages.filter(page => page.id !== "faq" && page.id !== "contact"
    && page.blocks.some(block => block.type !== "hero" && block.media !== "none"));
  const subjects = stories.length ? stories : visual;
  return Array.from({ length: count }, (_, index) => {
    if (index < visual.length) return { page: visual[index], role: "lead" as const, turn: 0 };
    const position = index - visual.length;
    if (position < paired.length) return { page: paired[position], role: "companion" as const, turn: 0 };
    const body = position - paired.length;
    return { page: subjects[body % subjects.length], role: "body" as const, turn: Math.floor(body / subjects.length) };
  });
}

export function parseSiteProgramReference(value: unknown, pageIds: readonly SiteGeneratedPageId[]): SiteProgramReference | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (item.version !== 1 && item.version !== 2) return null;
  const program = item.version === 2 ? currentPrograms.get(pageIds.length) : programs[pageIds.length - 3];
  if (!program || item.id !== program.id || Object.keys(item).length !== 2
    || !program.pages.every((page, index) => page.id === pageIds[index])) return null;
  return { version: program.version, id: program.id };
}
