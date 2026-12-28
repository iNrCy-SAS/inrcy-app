import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { jsonSchema, tool } from "ai";
import type * as Guides from "../../lib/inrAssistantAppGuides.ts";

const releaseEnv: Record<string, string> = {};
const root = fileURLToPath(new URL("../../", import.meta.url));
const cache = new Map<string, { exports: unknown }>();
function load(relativePath: string, parent = root): unknown {
  if (relativePath === "server-only") return {};
  if (relativePath === "ai") return { jsonSchema, tool };
  assert.ok(relativePath.startsWith(".") || relativePath.startsWith("@/"));
  const path = relativePath.startsWith("@/") ? resolve(root, relativePath.slice(2)) : resolve(parent, relativePath);
  const file = extname(path) ? path : `${path}.ts`;
  const previous = cache.get(file);
  if (previous) return previous.exports;
  if (file.endsWith(".json")) return JSON.parse(readFileSync(file, "utf8"));
  const moduleRecord: { exports: unknown } = { exports: {} };
  cache.set(file, moduleRecord);
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { URL, URLSearchParams, process: { env: releaseEnv } })(
    (dependency: string) => load(dependency, dirname(file)), moduleRecord, moduleRecord.exports,
  );
  return moduleRecord.exports;
}
const runtime = load("./lib/inrAssistantAppGuides.ts") as typeof Guides;

test("Studio level badge guide explains discovery by hover, click and keyboard", () => {
  const dashboard = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "dashboard-navigation")!;
  assert.match(dashboard.content, /pastille à côté d’iNr’Studio.*Basique, Standard ou Premium.*Survolez-la, cliquez.*clavier.*couronne correspond à Premium/);
});

test("Site Web guide explains the Premium beta badge and feedback without promising access on other plans", () => {
  const dashboard = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "dashboard-navigation")!;
  assert.match(dashboard.content, /Site Web est disponible avec Premium[\s\S]*« i »[\s\S]*« Nouveau »[\s\S]*bêta[\s\S]*retours/);
  for (const guide of runtime.INR_ASSISTANT_APP_GUIDES.filter(({ id }) => id === "channel-site-web" || id.startsWith("site-"))) {
    assert.doesNotMatch(guide.content, /« À venir »|un seul établissement Premium|pilote Site Web/, guide.id);
  }
});

test("current guides cover each professional tool and retain real source references", () => {
  const ids = runtime.INR_ASSISTANT_APP_GUIDES.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ["booster", "studio-create", "studio-edit", "media-library", "ads", "emailing", "agents", "stats", "send", "crm", "calendar", "reputation", "invoices", "quotes", "channel-facebook", "dashboard-navigation"]) assert.ok(ids.includes(id), id);
  for (const guide of runtime.INR_ASSISTANT_APP_GUIDES) {
    assert.ok(guide.content.length > 100 && guide.content.length <= 2500, `${guide.id}: bounded readable guide`);
    assert.ok(guide.sourceFiles.length > 0);
    for (const path of guide.sourceFiles) assert.ok(existsSync(resolve(root, path)), `${guide.id}: ${path}`);
    assert.doesNotMatch(guide.content, /_[a-f0-9]{8}\b|process\.env|Bearer\s+[A-Za-z0-9]/);
  }
});

test("the Studio catalogue reserves room for its discovery disclosure even when facts fill their entire text budget", () => {
  const file = resolve(root, "lib/inrAssistantAppGuides.ts");
  const output = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const filled = { exports: {} as typeof Guides };
  vm.runInNewContext(`(function(require,module,exports){${output}\n})`, { URL, URLSearchParams, process: { env: releaseEnv } })(
    (dependency: string) => dependency === "./inrAssistantStudioFacts.ts"
      ? { inrAssistantStudioFacts: (_query: string, budget: number) => "x".repeat(budget) }
      : load(dependency, dirname(file)), filled, filled.exports,
  );
  const guide = filled.exports.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "studio-models-voices");
  assert.ok(guide);
  assert.match(guide.content, /^En découverte sans abonnement, la génération IA est verrouillée ; proposer Mon abonnement\. /);
  assert.equal(guide.content.length, 2500, "The public total includes both the disclosure and a full future facts section");
  const current = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "studio-models-voices")!;
  assert.ok(current.content.length <= 2500);
  assert.match(current.content, /HeyGen/);
  assert.match(current.content, /trois onglets/);
  assert.match(current.content, /durée réelle du fichier et l’estimation au lancement/);
});

test("music help explains local Auto, listening-only trial and personal consent before using a track", () => {
  for (const question of ["Comment écouter une musique Epidemic Sound ?", "Quelle musique pour mes Reels et Stories ?"]) {
    const text = runtime.getInrAssistantAppKnowledge(question, 4800);
    assert.match(text, /\[music-catalog\]/);
    assert.match(text, /Auto » choisit uniquement dans le catalogue iNrCy/);
    assert.match(text, /essai interne permet uniquement d’écouter des extraits/);
    assert.match(text, /accès Scale activé pour l’établissement/);
    assert.match(text, /Seul le professionnel peut cliquer/);
    assert.match(text, /vidéos importées gardent leur son/);
    assert.match(text, /Credits-Epidemic-Sound\.txt/);
  }
});

test("both Studio guides explain how to reveal the other engines", () => {
  for (const id of ["studio-create", "basic-studio-create"]) {
    const guide = runtime.INR_ASSISTANT_APP_GUIDES.find(row => row.id === id);
    assert.ok(guide?.content.includes("« Tous » élargit la sélection"), id);
  }
});

test("the bounded Studio creation guide preserves three tabs separate logos and human generation safeguards", () => {
  const guide = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "studio-create")!;
  assert.ok(guide.content.length <= 2500);
  for (const fact of [/Image : bouton Textes/, /Vidéo : Voix\/Script\/Textes/, /trois onglets/, /600 caractères max/, /haut\/centre\/bas/,
    /distincte des paroles\/sous-titres/, /Logo image : moteur IA, hors des cinq médias ; vidéo : local/, /Recraft : sans photo, retouche ni logo de référence/,
    /Consignes ET Interdictions intégrales, interdictions priment/, /Homme\/Femme obligatoire/,
    /autorisation humaine/, /même tentative, sans relance/, /soumission incertaine/, /arrêt ≠ absence de débit/])
    assert.match(guide.content, fact);
  assert.doesNotMatch(guide.content, /logo image\/vidéo local|logo compris|Recraft incompatible/);
});

test("Agent recovery guidance preserves paid media and limits the one-time historical repair without granting publication rights", () => {
  const media = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "agent-media-engines")!;
  const agents = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "agents")!;
  assert.ok(media.content.length <= 2500); assert.ok(agents.content.length <= 2500);
  for (const safeguard of [/même brief sans génération ni nouveau débit/, /une seule fois/, /futures, non validées/,
    /automatisation activée/, /pas de remise à zéro répétée/, /réconcilier demande l’assistance/,
    /sans recharge ni reprise automatique/, /n’autorise ni validation ni publication/,
    /résultat facturable incertain ne déclenche pas de nouvelle génération payante/]) assert.match(media.content, safeguard);
  assert.match(agents.content, /reprise réellement prévue/);
  assert.match(agents.content, /Idées, Générer, Réglages et activation Agent sont exclus/);
  assert.match(agents.content, /Validation manuelle par défaut/);
  assert.match(agents.content, /secours IA utilise vos crédits même si les formats IA sont décochés/);
  assert.match(agents.content, /jamais en texte seul explicite/);
  assert.match(agents.content, /Références obligatoires et autorisations conservées/);
  assert.ok(media.sourceFiles.includes("lib/inrAgentMediaLegacyFingerprint.ts"));
  assert.ok(media.sourceFiles.includes("lib/inrAgentEditorialRetryPolicy.ts"));
});

test("Agent guidance explains scheduling limits and how to reuse media after a revision conflict", () => {
  const agents = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "agents")!;
  const media = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "agent-media-engines")!;
  assert.match(agents.content, /Avant de programmer.*X à 280 caractères pondérés.*titre Pinterest à 100.*description à 800, hashtags compris/);
  assert.match(agents.content, /image refusée.*4:5.*9:16.*décochez le canal/);
  assert.match(media.content, /publication a changé.*rouvrez-la.*médiathèque sans relancer la génération/);
  assert.ok(agents.sourceFiles.includes("lib/inrAgentScheduleTextValidation.ts"));
  assert.ok(agents.sourceFiles.includes("lib/inrAgentScheduleService.ts"));
  assert.ok(media.sourceFiles.includes("app/api/agent/actions/regenerate-channel/route.ts"));
});

test("notification guides explain current pack targeting for historical alerts without granting mailbox access", () => {
  const notifications = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "notifications")!;
  const basic = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "basic-account-services")!;
  for (const guide of [notifications, basic]) {
    assert.ok(guide.sourceFiles.includes("lib/notificationEditionPolicy.ts"));
    assert.ok(guide.content.length <= 2500, `${guide.id}: existing context budget`);
    assert.match(guide.content, /forfait actuel/);
    assert.match(guide.content, /anciennes notifications|les anciennes/);
    assert.match(guide.content, /aucune (?:invitation à connecter|recommandation) Gmail, Microsoft ou IMAP/);
    assert.match(guide.content, /Basique\/Standard, essai compris/);
    assert.match(guide.content, /événement métier passé.*bouton accessible/);
    assert.match(guide.content, /supprimer.*contenu lié/i);
  }
  assert.match(notifications.content, /Avec les droits Premium.*un seul canal/);
  assert.match(notifications.content, /récapitulatifs email/);
  assert.match(notifications.content, /recommandation devenue inaccessible.*masquée ou adaptée/);
  assert.match(basic.content, /factures d’abonnement/);
  assert.match(basic.content, /acceptation SMTP ne prouve pas la livraison/);
});

test("Google Business guidance separates authorization, explicit selection and Google validation", () => {
  const guide = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "channel-google-business")!;
  assert.match(guide.content, /choisissez explicitement la bonne fiche/);
  assert.match(guide.content, /aucune autre fiche n’est choisie automatiquement/);
  assert.doesNotMatch(guide.content, /Certaines découvertes sélectionnent automatiquement/);
  assert.match(guide.content, /Ancienne fiche indisponible.*désactivée/);
  assert.match(guide.content, /Validation Google en cours.*bleu.*suivre ou terminer/);
  assert.match(guide.content, /sans promettre une validation automatique/);
  assert.match(guide.content, /toutes les 5 heures.*application reste ouverte.*Actualiser force un contrôle immédiat/);
  assert.match(guide.content, /état de validation est inconnu.*ni en cours ni validé/);
  assert.match(guide.content, /ne signifient pas que le compte OAuth doit être reconnecté/);
  assert.match(guide.content, /iNrCy réserve la publication Google à une fiche dont la validation est confirmée/);
  assert.match(guide.content, /validation inconnue laisse l’envoi momentanément indisponible.*sans prouver un accès OAuth cassé/);
  assert.match(guide.content, /Google peut accepter des posts en attente.*ce parcours iNrCy garde l’envoi indisponible/);
  for (const source of ["lib/googleBusinessSelectionPolicy.ts", "lib/googleBusinessVerification.ts", "lib/googleBusinessVerificationStore.ts"]) assert.ok(guide.sourceFiles.includes(source), source);
  const channels = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "channels-overview")!;
  assert.match(channels.content, /Le bleu reste compté dans Connectés/);
  const booster = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "booster")!;
  assert.match(booster.content, /Google Business doit être validé ; reconnecter seulement si l’accès le demande/);
  assert.doesNotMatch(booster.content, /Reconnecter un canal indisponible depuis le cockpit/);
});

test("Google photo questions explain the first-photo API rule while keeping the other selections", () => {
  const knowledge = runtime.getInrAssistantAppKnowledge("Google Business : quelle photo publier avec un carrousel de cinq photos ?", 1200);
  assert.match(knowledge, /uniquement la première photo/);
  assert.match(knowledge, /position 1/);
  assert.match(knowledge, /autres canaux gardent leur sélection/);
  assert.ok(knowledge.length <= 1200);
});

test("Facebook instructions select the live direct connection flow over obsolete configure commands", () => {
  const text = runtime.getInrAssistantAppKnowledge("Comment connecter ma Page Facebook ?");
  assert.match(text, /\/dashboard\?action=channels/);
  assert.match(text, /Connexion Facebook/);
  assert.match(text, /Connexion Business/);
  assert.match(text, /Choisir une page/);
  assert.doesNotMatch(text, /puis cliquer sur.*Configurer|puis clique.*Configurer/);
  assert.ok(text.length <= 4800);
});

test("questions about Instagram caption lengths retrieve reviewed generated ranges and the complete-caption limit without inventing extra space", async () => {
  const question = "Combien de caractères pour une légende Instagram, Court ou Approfondi ?";
  const text = runtime.getInrAssistantAppKnowledge(question);
  assert.match(text, /\[publication-lengths\]/);
  assert.match(text, /Instagram : 260–650 \/ 150–280 \/ 300–500 \/ 620–1000 \/ 1000–1800 ; corps max 1800/);
  assert.match(text, /légende finale ne dépasse pas 2200 caractères, titre, CTA, URL ou téléphone, séparateurs et hashtags compris/);
  assert.match(text, /Approfondi \(Premium selon les droits\)/);
  assert.match(text, /saisie manuelle ou déjà validée n’est pas raccourcie automatiquement/);
  const bounded = runtime.getInrAssistantAppKnowledge(question, 1200);
  assert.match(bounded, /légende finale ne dépasse pas 2200 caractères/);
  const tool = runtime.createInrAssistantAppGuideTool();
  const result = await tool.execute!({ topic: question }, { context: {}, toolCallId: "caption-lengths", messages: [] });
  assert.ok("guides" in result); assert.equal(result.guides[0]?.id, "publication-lengths");
  assert.match(result.guides[0].content, /Pinterest : titre au plus 100 ; description finale au plus 800/);
  assert.doesNotMatch(result.guides[0].content, /Instagram[^\n]*corps max 2200/);
});

test("Site Web distinguishes a new WordPress draft, editing, a stalled SEO score and full-site creation", async () => {
  const tool = runtime.createInrAssistantAppGuideTool();
  for (const [question, id, proof] of [
    ["Comment créer une nouvelle page WordPress avec des crédits IA ?", "site-wordpress-page", /200 crédits IA[\s\S]*Créer le brouillon WordPress[\s\S]*Publier sur WordPress/],
    ["Comment modifier une page WordPress dans l’aperçu ?", "site-wordpress-edit", /aperçu du thème[\s\S]*10 crédits/],
    ["Pourquoi ma note SEO WordPress reste à 80/100 ?", "site-wordpress-seo", /Cohérence du sujet[\s\S]*30 crédits[\s\S]*Relancer l’analyse/],
    ["Combien de crédits pour créer un site web de 8 pages ?", "site-direct-creation", /800 crédits[\s\S]*1 200 crédits[\s\S]*1 500 crédits/],
  ] as const) {
    const result = await tool.execute!({ topic: question }, { context: {}, toolCallId: id, messages: [] });
    assert.ok("guides" in result);
    assert.equal(result.guides[0]?.id, id, question);
    assert.match(result.guides[0].content, proof);
  }
});

test("domain questions distinguish external DNS, an optional transfer and a new purchase", async () => {
  const tool = runtime.createInrAssistantAppGuideTool();
  for (const [question, id, proof] of [
    ["Où saisir le code AUTH/INFO de mon domaine ?", "site-domain-transfer", /uniquement chez OVHcloud/],
    ["Je veux transférer mon NDD", "site-domain-transfer", /facultatif/],
    ["Comment connecter mon domaine existant ?", "site-domain-existing", /Aucun achat ni transfert/],
    ["Comment vérifier le TXT du domaine ?", "site-domain-existing", /zone DNS active/],
    ["Qui est titulaire du nouveau nom de domaine ?", "site-domain-included", /iNrCy est titulaire/],
    ["Paiement OVH en attente", "site-domain-included", /sans en créer une autre/],
  ] as const) {
    const result = await tool.execute!({ topic: question }, { context: {}, toolCallId: id, messages: [] });
    assert.ok("guides" in result);
    assert.equal(result.guides[0]?.id, id, question);
    assert.match(result.guides[0].content, proof);
  }
  const transfer = runtime.getInrAssistantAppKnowledge("Mon code EPP pour le transfert OVH", 1200);
  assert.match(transfer, /jamais dans iNrCy ni dans la conversation/);
});

test("CTA guidance follows the real mode normalizer and never invents a profile fallback", async () => {
  const cta = load("./lib/aiChannelCtaPreferences.ts") as typeof import("../../lib/aiChannelCtaPreferences.ts");
  const guide = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "publication-cta")!;
  const call = { choice: "appeler", phone: "0612345678" };
  const website = { choice: "site", url: "https://business.example.com/" };
  for (const { key } of cta.AI_CTA_CHANNELS) assert.equal(cta.normalizeAiChannelCtaMap({ [key]: call })[key]?.mode, key === "snapchat" ? undefined : "call", key);
  for (const { key } of cta.AI_CTA_CHANNELS) assert.equal(cta.normalizeAiChannelCtaMap({ [key]: website })[key]?.mode, "website", key);
  assert.match(guide.content, /Réserver, Commander, Acheter et S’inscrire exigent un lien explicite/);
  assert.match(guide.content, /X accepte les liens HTTP\(S\)/);
  assert.match(guide.content, /Ne dites pas que Facebook, Instagram ou LinkedIn interdisent ce mode/);
  assert.match(guide.content, /Appeler Google utilise le numéro de sa fiche Google/);
  assert.match(guide.content, /communiquer deux numéros.*séparez-les par \/.*chacun est validé séparément/);
  assert.match(guide.content, /Un lien tel: appelle un seul numéro.*WhatsApp demande un seul numéro/);
  assert.match(guide.content, /futurs contenus.*jamais les publications ou brouillons existants/);
  assert.match(guide.content, /Aucun repli automatique vers un profil ou À propos.*ne l’inventez jamais/);
  assert.match(guide.content, /compatibles, bloqués ou inconnus renvoyés par l’outil/);
  const knowledge = runtime.getInrAssistantAppKnowledge("Mon numéro de téléphone peut-il apparaître dans les CTAs Facebook, Instagram et LinkedIn ?", 1200);
  assert.match(knowledge, /Appeler est un mode accepté/);
  assert.ok(knowledge.length <= 1200);
  assert.match(knowledge, /communiquer deux numéros/);
  assert.match(knowledge, /Extrait : lire readAppGuide avec la rubrique publication-cta avant de donner des détails absents/);
  const tool = runtime.createInrAssistantAppGuideTool();
  const details = await tool.execute!({ topic: "publication-cta" }, { context: {}, toolCallId: "cta-complete-guidance", messages: [] });
  assert.ok("guides" in details);
  const completeCtaGuide = details.guides.find(({ id }) => id === "publication-cta");
  assert.equal(completeCtaGuide?.content, guide.content, "the bounded excerpt points to the complete reviewed guide");
  assert.match(completeCtaGuide!.content, /Aucun repli automatique vers un profil ou À propos social.*ne l’inventez jamais/);
  const instructions = readFileSync(resolve(root, "lib/inrAssistantConversation.ts"), "utf8");
  assert.match(instructions, /N’invente aucun repli vers un profil\/À propos ni bouton natif/);
});

test("Bluesky connection help is available on every plan", () => {
  const question = "Comment connecter Bluesky ?";
  for (const premium of [false, true]) {
    const answer = runtime.getInrAssistantAppKnowledge(question, 1200, premium);
    assert.match(answer, /Bluesky est inclus dans les offres Basique, Standard et Premium/);
    assert.doesNotMatch(answer, /bouton Premium|exige Premium/);
    assert.match(runtime.getVerifiedInrAssistantNavigation(question, premium) ?? "", /Bluesky/);
  }
});

test("Snapchat and Dailymotion guides still require both verified access and release", () => {
  const paused = "Comment connecter Snapchat ?";
  assert.doesNotMatch(runtime.getInrAssistantAppKnowledge(paused, 1200, true), /snapchat/i);
  assert.doesNotMatch(runtime.getVerifiedInrAssistantNavigation(paused, true) ?? "", /snapchat/i);
  assert.match(runtime.getInrAssistantAppKnowledge(paused, 1200, true, true), /administrateur vérifié/);
  assert.match(runtime.getVerifiedInrAssistantNavigation(paused, true, true) ?? "", /Snapchat.*administrateur vérifié/);
  assert.doesNotMatch(runtime.getInrAssistantAppKnowledge(paused, 1200, false, true), /snapchat/i);
  releaseEnv.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = "true";
  try {
    assert.doesNotMatch(runtime.getInrAssistantAppKnowledge(paused), /snapchat|dailymotion/i);
    assert.doesNotMatch(runtime.getVerifiedInrAssistantNavigation(paused) ?? "", /snapchat|dailymotion/i);
    assert.match(runtime.getInrAssistantAppKnowledge(paused, 1200, true), /snapchat/i);
    assert.match(runtime.getVerifiedInrAssistantNavigation(paused, true) ?? "", /snapchat/i);
  } finally { delete releaseEnv.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED; }
  const question = "Comment connecter Dailymotion ?";
  assert.doesNotMatch(runtime.getInrAssistantAppKnowledge(question, 1200, true), /dailymotion/i);
  assert.doesNotMatch(runtime.getVerifiedInrAssistantNavigation(question, true) ?? "", /dailymotion/i);
  releaseEnv.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = "true";
  try {
    assert.match(runtime.getInrAssistantAppKnowledge(question, 1200, true), /dailymotion/i);
    assert.match(runtime.getVerifiedInrAssistantNavigation(question, true) ?? "", /dailymotion/i);
    assert.doesNotMatch(runtime.getInrAssistantAppKnowledge(question), /dailymotion/i);
  } finally { delete releaseEnv.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED; }
});

test("exact connection navigation is reproduced from the reviewed guide without invented conditions", () => {
  const reply = runtime.getVerifiedInrAssistantNavigation("Quels sont les boutons exacts pour connecter Facebook puis choisir ma Page ?");
  assert.ok(reply);
  assert.match(reply, /Connexion Facebook/);
  assert.match(reply, /Connexion Business/);
  assert.match(reply, /Choisir une page/);
  assert.doesNotMatch(reply, /si un (?:compte|identifiant) (?:apparait|apparaît|est déjà)/);
  for (const request of ["Impossible de connecter Facebook, erreur de permission", "Ma Page Facebook n’apparaît pas", "Génère une image pour ma Page Facebook", "Comment publier une publication sur Facebook une fois connecté ?", "Compare les performances des canaux"]) assert.equal(runtime.getVerifiedInrAssistantNavigation(request), null, request);
});

test("historical questions bypass static navigation so the assistant can recall the professional's actual past discussion", () => {
  for (const request of [
    "Comment connecter Facebook comme nous en avions parlé hier ?",
    "Tu te souviens de notre dernière conversation pour connecter ma Page Facebook ?",
    "Reprends la connexion Facebook dont on parlait la semaine dernière",
    "Comment connecter Facebook selon ce que nous avions convenu ?",
    "Remember our previous Facebook connection conversation",
  ]) assert.equal(runtime.getVerifiedInrAssistantNavigation(request), null, request);
  assert.ok(runtime.getVerifiedInrAssistantNavigation("Comment connecter ma Page Facebook ?"));
});

test("a first vague question receives current cockpit destinations", () => {
  const text = runtime.getInrAssistantAppKnowledge("Je dois faire quoi ?");
  assert.match(text, /Connecter mes canaux/);
  assert.match(text, /Personnaliser/);
  assert.match(text, /\/dashboard\/personnalisation/);
  assert.match(text, /\/dashboard\?action=publish/);
});

test("source guides keep restricted client invoices separate from subscription billing", () => {
  const invoice = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "invoices")!;
  assert.match(invoice.content, /outil comptable à accès restreint/);
  assert.match(invoice.content, /droits comptables/);
  assert.match(invoice.content, /Standard\/essai Standard ET Premium ne débloquent pas cet outil/);
  assert.match(invoice.content, /\/dashboard\/factures/);
  const account = runtime.getInrAssistantAppKnowledge("factures abonnement Stripe");
  assert.match(account, /abonnement/i);
});

test("the runtime knowledge tool exposes bounded procedures, never arbitrary source or file access", async () => {
  const guideTool = runtime.createInrAssistantAppGuideTool();
  const result = await guideTool.execute!({ topic: "channel-facebook" }, { context: {}, toolCallId: "test", messages: [] });
  assert.ok("found" in result);
  assert.equal(result.found, true);
  assert.ok(result.guides.some(({ id }) => id === "channel-facebook"));
  assert.equal("sourceFiles" in result.guides[0], false);
  assert.ok(JSON.stringify(result).length < 6500);
  const missing = await guideTool.execute!({ topic: "../../.env.local" }, { context: {}, toolCallId: "test", messages: [] });
  assert.ok("found" in missing);
  assert.equal(missing.found, false);
  assert.match(missing.message ?? "", /ne pas inventer/);
});

test("monthly metrics and remote post restrictions remain explicit in the verified guides", () => {
  const stats = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "stats")!;
  const send = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "send")!;
  assert.match(stats.content, /indisponible, pas zéro/);
  assert.match(stats.content, /potentiel/);
  assert.match(send.content, /TikTok.*pas de modification/);
  assert.match(send.content, /X ne permet pas de modifier/);
});

test("Stats guidance includes real monthly Badge/Search events instead of classifying them as unsupported", () => {
  const stats = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "stats")!;
  assert.match(stats.content, /iNr’Badge et iNr’Search ont des historiques mensuels de vues et clics.*évènements réels/);
  assert.match(stats.content, /TikTok, X et Mails n'exposent pas de mesures mensuelles comparables/);
  assert.doesNotMatch(stats.content, /pas de mesures mensuelles comparables pour[^.]*iNr’(?:Badge|Search)/);
  const loader = readFileSync(resolve(root, "app/dashboard/stats/stats.evolution-loader.ts"), "utf8");
  const api = readFileSync(resolve(root, "app/api/inrstats/evolution/route.ts"), "utf8");
  assert.match(loader, /fetch\("\/api\/inrstats\/evolution"/);
  assert.match(loader, /month\.values\.inrbadge = counts\.inrbadge/);
  assert.match(loader, /month\.values\.inr_search = counts\.inr_search/);
  assert.match(api, /count\("inrbadge", "view"\)/);
  assert.match(api, /count\("inr_search", "page_view"\)/);
  assert.match(api, /\.eq\("user_id", activeUserId\)/);
});

test("business DNA strategy guidance matches the current Standard-accessible UI and API", () => {
  const dna = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "business-dna")!;
  assert.match(dna.content, /stratégie commerciale.*disponible en Standard \(essai compris\) et Premium/);
  assert.doesNotMatch(dna.content, /[Ss]tratégie commerciale.*réservée/);
  const ui = readFileSync(resolve(root, "app/dashboard/settings/_components/AiMemoryContent.tsx"), "utf8");
  const api = readFileSync(resolve(root, "app/api/ai-memory/route.ts"), "utf8");
  assert.match(ui, /const strategyEnabled = true;/);
  assert.match(api, /strategyEnabled:\s*true/);
  assert.match(api, /includePremium:\s*true/);
});

test("legacy intervention and profile URLs describe their real redirect destinations", () => {
  const calendar = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "calendar")!;
  const dna = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "business-dna")!;
  assert.match(calendar.content, /\/dashboard\/interventions est un alias/);
  assert.match(readFileSync(resolve(root, "app/dashboard/interventions/page.tsx"), "utf8"), /redirect\("\/dashboard\/agenda"\)/);
  assert.match(dna.content, /\/dashboard\/personnalisation\?section=company&tab=activity/);
  const profile = readFileSync(resolve(root, "app/dashboard/mon-profil/page.tsx"), "utf8");
  assert.match(profile, /resolved\.section\) === "activity" \? "activity" : "profile"/);
  assert.match(profile, /redirect\(`\/dashboard\/personnalisation\?section=company&tab=\$\{tab\}`\)/);
});

test("personalization guide describes the unified tabs, automatic saving and document consent", () => {
  const dna = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "business-dna")!;
  const ai = runtime.INR_ASSISTANT_APP_GUIDES.find(({ id }) => id === "ai-configuration")!;
  assert.match(dna.content, /\/dashboard\/personnalisation/);
  assert.match(dna.content, /Analyse, Mon entreprise et Ma communication/);
  assert.match(dna.content, /trombone[\s\S]*?autorisation/);
  assert.match(dna.content, /enregistre les changements en attente toutes les 30 secondes/);
  assert.match(dna.content, /Enregistrer et fermer, Continuer l’édition ou Fermer sans enregistrer/);
  assert.match(dna.content, /sélection personnalisée[\s\S]*?outil ouvert/);
  assert.ok(dna.sourceFiles.includes("app/dashboard/personnalisation/page.tsx"));
  for (const guide of [dna, ai]) {
    assert.ok(guide.sourceFiles.includes("app/dashboard/personnalisation/PersonalizationWorkspace.tsx"));
    assert.doesNotMatch(guide.content, /\/dashboard\/(?:adn-entreprise|configuration-ia)/);
  }
  assert.match(ai.content, /Ma communication[\s\S]*?Vocabulaire/);
  assert.match(ai.content, /Les réglages de configuration IA s’enregistrent automatiquement/);
  assert.match(ai.content, /Le vocabulaire, la stratégie et les actualités suivent la sauvegarde de l’ADN/);
  assert.doesNotMatch(ai.content, /liens site sont incompatibles avec Instagram, TikTok et X/);
});

test("Google reviews questions keep the current bubble path at every real context budget", async () => {
  for (const query of ["Où gérer mes avis Google ?", "Comment répondre à un avis client ?", "Avis client", "Where can I manage my Google reviews?"]) {
    for (const budget of [650, 1200, 1800, 2400]) {
      const knowledge = runtime.getInrAssistantAppKnowledge(query, budget);
      assert.ok(knowledge.length <= budget);
      assert.match(knowledge, /Connecter mes canaux → Google Business → Avis/, `${query}: ${budget}`);
      assert.match(knowledge, /googleReviews=1/);
      assert.doesNotMatch(knowledge, /Menu >|Gérer.*dans Réputation|section Réputation/);
    }
    const result = await runtime.createInrAssistantAppGuideTool().execute!({ topic: query }, { context: {}, toolCallId: "reviews", messages: [] });
    assert.ok("guides" in result);
    assert.equal(result.guides[0]?.id, "reputation");
    assert.match(result.guides[0]?.content ?? "", /Google Business → Avis/);
  }
});

test("location answers use shared destinations without swallowing actions, diagnosis or past discussions", () => {
  for (const query of ["Où gérer mes avis Google ?", "Où est le bouton pour gérer mes avis Google ?"]) {
    const answer = runtime.getVerifiedInrAssistantNavigation(query);
    assert.match(answer ?? "", /Connecter mes canaux → Google Business → Avis/);
    assert.match(answer ?? "", /googleReviews=1/);
  }
  for (const query of ["Où sont mes avis Google disparus ? J’ai une erreur.", "Où gérer mes avis Google comme nous en avons parlé hier ?", "Où gérer mes avis Google puis publie une réponse ?", "Où trouver Studio et les statistiques ?", "Donne ton avis sur mon image.", "Où supprimer un avis Google ?", "Où sont mes factures ?", "Où générer une image gratuite en Basique ?"]) {
    assert.equal(runtime.getVerifiedInrAssistantNavigation(query), null, query);
  }
});

test("small offer context preserves Basic Studio eligibility and distinguishes subscription invoices", () => {
  for (const budget of [1200, 1800, 2400]) {
    const studio = runtime.getInrAssistantAppKnowledge("Le forfait Basique permet-il de générer une image ?", budget);
    assert.match(studio, /Basique, Standard et Premium ont accès/);
    assert.match(studio, /crédits/);
    assert.doesNotMatch(studio, /Accès : Standard et Premium/);
    const invoices = runtime.getInrAssistantAppKnowledge("Où trouver mes factures d’abonnement Stripe ?", budget);
    assert.match(invoices, /Mon compte → Factures/);
    assert.match(invoices, /panel=factures/);
  }
});

test("media generation intent selects Studio without redirecting publication creation", async () => {
  for (const question of [
    "Le forfait Basique permet-il de générer une image ?",
    "Peut-on générer une vidéo avec le forfait Basique ?",
    "Can Basic generate a picture?",
    "Comment générer une image pour ma publication ?",
  ]) {
    const result = await runtime.createInrAssistantAppGuideTool().execute!({ topic: question }, { context: {}, toolCallId: "media-guide", messages: [] });
    assert.ok("guides" in result);
    assert.equal(result.guides[0]?.id, "studio-create", question);
    const knowledge = runtime.getInrAssistantAppKnowledge(question, 1200);
    assert.ok(knowledge.length <= 1200);
    assert.match(knowledge, /Basique, Standard et Premium ont accès/);
    assert.match(knowledge, /crédits/);
  }
  const publication = await runtime.createInrAssistantAppGuideTool().execute!({ topic: "Comment générer une publication avec une image ?" }, { context: {}, toolCallId: "publication-guide", messages: [] });
  assert.ok("guides" in publication);
  assert.notEqual(publication.guides[0]?.id, "studio-create");
});

test("an unknown guide query does not certify a weak incidental body match", async () => {
  const result = await runtime.createInrAssistantAppGuideTool().execute!({ topic: "quantique zorbulator" }, { context: {}, toolCallId: "unknown", messages: [] });
  assert.ok("found" in result);
  assert.equal(result.found, false);
  assert.match(result.message ?? "", /ne pas inventer/);
});

test("bounded knowledge separates existing documents, business identity and interface language", () => {
  for (const [question, expected] of [
    ["Où sont mes factures clients ?", /\[Mes factures\]\(\/dashboard\/factures\)/],
    ["Où sont mes devis ?", /\[Mes devis\]\(\/dashboard\/devis\)/],
    ["Où modifier le logo de mon entreprise ?", /Mon entreprise/],
    ["Où changer mon numéro de téléphone ?", /Mon entreprise/],
    ["Où répondre aux mails reçus ?", /iNr’Send/],
  ] as const) assert.match(runtime.getInrAssistantAppKnowledge(question, 1200), expected, question);
  const language = runtime.getInrAssistantAppKnowledge("Où changer la langue ?", 1200);
  assert.match(language, /langue de l’interface/);
  assert.match(language, /langue de rédaction/);
  for (const question of ["Comment générer mes contenus en turc ?", "İçerik dilini nasıl Türkçe yapabilirim?"]) {
    const advice = runtime.getInrAssistantAppKnowledge(question, 1400);
    assert.match(advice, /Ma communication/);
    assert.match(advice, /Langue du contenu généré/);
    assert.match(advice, /Türkçe/);
  }
  assert.match(language, /demander laquelle/);
  const minimal = runtime.getInrAssistantAppKnowledge("Où gérer mes avis Google ?", 350);
  assert.ok(minimal.length <= 350);
  assert.match(minimal, /Google Business → Avis/);
});
