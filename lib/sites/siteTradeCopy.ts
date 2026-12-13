import { ACTIVITY_SECTOR_OPTIONS, type ActivitySectorCategory } from "../activitySectors";
import type { SiteGeneratedPageId } from "./generationContracts";
import type { SitePipelineStage } from "./siteGenerationPipelineContracts";

// Keep this first edition reproducible for saved request hashes. These are
// questions to explore, never facts about a company or words to publish.
const tradeAngles: Record<ActivitySectorCategory, string> = {
  animalier: "Quel moment du quotidien de l’animal permet de comprendre la demande de son propriétaire ?",
  agriculture_producteurs: "Quel usage le visiteur prévoit-il pour le produit et quel critère guiderait son choix ?",
  architecture_design: "Quels gestes se croisent dans le lieu et quel passage faudrait-il préserver ?",
  bois_foret: "À quel usage le bois est-il destiné et quelle caractéristique demander à voir ?",
  energie_habitat: "Quelle habitude d’utilisation et quel équipement existant décrire au professionnel ?",
  funeraire: "Comment exprimer un souhait de la famille avec des mots simples et sans pression commerciale ?",
  metiers_art: "Au fil des usages, quel détail de matière, de prise en main ou de finition compte pour la personne ?",
  assurance: "Quelle situation le lecteur veut-il faire examiner et quel point de couverture reste à confirmer ?",
  automobile: "À quel moment du trajet le conducteur remarque-t-il un changement et comment le décrire sans diagnostic ?",
  beaute_bien_etre: "Quels mots décriraient l’effet recherché ou la préférence de la personne, sans promettre de résultat ?",
  artisan_btp: "Quelle partie de l’existant le client veut-il conserver, et que souhaite-t-il changer à cet endroit ?",
  commerce_boutique: "Quel détail d’usage permet de départager les références effectivement citées ?",
  communication: "Où le public découvre-t-il le message, et quelle information doit-il retenir en premier ?",
  culture_creation: "Que verra, lira ou entendra le public et dans quel cadre découvrira-t-il l’œuvre ?",
  education_enfance: "Quelle situation la famille souhaite-t-elle préparer, sans communiquer de données personnelles sur un enfant ?",
  economie_sociale_solidaire: "À quel besoin local répond l’action, et quelle forme de participation est attestée ?",
  formation_enseignement: "Quel geste ou quelle tâche l’apprenant veut-il savoir réaliser et que maîtrise-t-il déjà ?",
  evenementiel: "Quel moment de la rencontre faut-il organiser et quelle contrainte du lieu compte à ce moment ?",
  exterieur_jardin: "Qui emprunte cet espace, à quel moment, et quelle place faut-il garder pour cet usage ?",
  finance: "Quelle décision souhaite-t-on discuter, sans prévision de gain ni recommandation personnelle ?",
  hotel_restaurant: "Pour quelle occasion vient-on et quel détail pratique faut-il vérifier avant la visite ?",
  hygiene_habitat: "À quels moments les espaces concernés sont-ils occupés et quelles surfaces faut-il préciser ?",
  immobilier: "Quelle habitude de vie aide à hiérarchiser les critères de lieu ou d’agencement ?",
  industrie: "Où la pièce ou l’opération s’insère-t-elle et quelle contrainte d’usage faut-il décrire ?",
  juridique: "Quel événement motive la prise de contact, sans solliciter de pièce confidentielle ni donner d’avis juridique ?",
  loisirs_sport: "Quelle expérience recherche la personne et quel repère de pratique permet de se situer ?",
  medecine_douce: "Quelle question pratique poser sur le déroulement, sans conseil de santé ni bénéfice promis ?",
  voyance_arts_divinatoires: "Quel aspect du format de l’échange le lecteur voudrait-il connaître, sans prédiction ni garantie ?",
  sante: "Quelle information pratique aiderait à préparer la prise de contact sans demander de données médicales ?",
  securite: "Quel usage général du lieu veut-on préserver, sans détailler les dispositifs ni les vulnérabilités ?",
  plateformes_numeriques: "Quelle tâche veut-on terminer et où le parcours actuel se complique-t-il ?",
  services_entreprises: "Qui doit pouvoir prendre quelle décision, et quelle information lui manque aujourd’hui ?",
  services_particuliers: "Quel moment de la journée le particulier cherche-t-il à organiser autrement ?",
  transport: "Que faut-il déplacer et quelle particularité du départ ou de l’arrivée expliquer ?",
  tourisme: "Quel rythme de visite et quel centre d’intérêt feraient choisir cette découverte ?",
  autre: "Dans quelle situation précise ce public aurait-il besoin de cette offre ?",
};

const pageAngles: Record<SiteGeneratedPageId, string> = {
  home: "Donne au H1 les mots du métier. Le surtitre ajoute un repère attesté. Montre dans le chapeau une situation familière au public. Chaque entrée d’offre aide à reconnaître sa demande.",
  services: "Pars du besoin qui fait choisir cette prestation. Décris un cas au conditionnel et montre comment un détail modifie la décision.",
  service2: "Entre par une contrainte concrète de cette offre. Compare deux usages possibles et ce qu’ils changent pour le lecteur.",
  service3: "Pars de ce que la personne veut pouvoir faire ensuite. Remonte à un choix propre à cette prestation et à la question utile avant de se décider.",
  about: "Choisis une particularité documentée. Montre quand elle compte pour le client. Si la source se limite au métier, explique la spécialité à travers son usage.",
  approach: "Explique ce que le lecteur peut observer ou décider à chaque étape attestée. Si les étapes sont inconnues, aide-le à préparer ses questions.",
  area: "Explique quel renseignement de lieu aide à situer la demande. Cite uniquement les zones desservies déclarées. Évite les catalogues de communes.",
  faq: "Donne la parole au client dans chaque question. Réponds dès la première phrase. Choisis des hésitations encore ouvertes après la lecture des offres.",
  contact: "Propose une phrase de premier message que le lecteur pourrait adapter à son cas avec deux précisions métier non sensibles. Évite de reprendre l’argumentaire de l’accueil.",
};

function tradeAngle(input: string): string {
  // Select a constant from the catalogue. Never interpolate profile data,
  // instructions or other user-controlled text into the system message.
  let sector: unknown;
  try { sector = JSON.parse(input)?.tradeContext?.sector; }
  catch { return tradeAngles.autre; }
  const category = ACTIVITY_SECTOR_OPTIONS.find(option => option.label === sector)?.value ?? "autre";
  return tradeAngles[category];
}

export function siteTradeCopyV1(stage: SitePipelineStage, pageId: SiteGeneratedPageId | undefined, pageCount: number, editorialInput: string): string {
  const edition = "\nÉCRITURE MÉTIER v1. ";
  if (stage === "seo") return edition
    + "Pars de la question à laquelle la page répond déjà. Place tôt dans le titre le terme précis qu’emploierait son public. Appuie la description sur un détail de ses rubriques. "
    + "Distingue la recherche du métier, celle d’une offre et celle d’un renseignement pratique. Relis les descriptions sans les noms propres et réécris celles qui conviendraient à une autre page.";

  const angle = " Piste à adapter seulement si le métier et l’offre s’y prêtent. " + tradeAngle(editorialInput)
    + " Cette piste sert à réfléchir. Elle ne prouve aucun fait et ne doit pas être recopiée.";
  if (stage === "direction") return edition
    + (pageCount === 4 ? "La page services réunit les prestations du brief. Choisis un intitulé qui couvre leur périmètre."
      : "Pour les trois offres, suis l’ordre de pageSources et complète au besoin avec les prestations attestées dans le brief. Reprends leurs mots exacts, sans les décliner par ville ou par public.")
    + " Relis le menu seul. On doit pouvoir choisir une page à partir du besoin qu’on a en tête." + angle;

  if (!pageId) return "";
  const mission = pageId === "services" && pageCount === 4
    ? "Cette page rassemble les offres de pageSources. Pour chacune, indique dans quel cas la choisir. Si une seule est attestée, distingue deux situations d’usage possibles."
    : pageAngles[pageId];
  return edition + mission + angle
    + " Choisis le vocabulaire du métier dans le brief et professionalDna. Limite les exemples aux offres de la page. Explique dans la langue du site ce qu’un détail change pour le visiteur."
    + " Consulte alreadyCovered et otherPages pour éviter de reprendre les mêmes angles. Si un titre convient encore après avoir changé de métier, remplace-le par un objet, un usage ou un geste précis."
    + " Quand un bouton est prévu, nomme l’action et son objet. Écarte les slogans et les formules de remplissage.";
}
