import { productNavigationSummary } from "./productNavigation.ts";

export type InrAssistantCreationGuide = {
  id: string;
  title: string;
  keywords: string[];
  content: string;
  sourceFiles: string[];
};

/** Current UI instructions, resolved against the French labels and access gates. */
export const INR_ASSISTANT_CREATION_GUIDES: readonly InrAssistantCreationGuide[] = [
  {
    id: "site-direct-creation", title: "Site Web : créer, publier et raccorder un domaine",
    keywords: ["site web", "créer un site", "nombre de pages", "programme", "publication", "hébergement", "domaine", "couleur du titre", "couleur du bouton", "alignement", "retouche IA", "images IA", "médiathèque", "bloc", "en-tête", "pied de page", "widget actualités", "réinitialiser le parcours"],
    content: `« Site Web · À venir » figure dans Outils Premium. Seul l’admin ouvre le pilote avec crédits illimités. Choisissez « Créer mon site iNrCy » ou « Connecter mon WordPress ». « Réinitialiser le parcours » conserve les données. L’offre prévue partage 50 crédits sur 30 jours entre ces parcours. Créer ou refondre coûte 40 crédits, une retouche IA en coûte 1. L’édition manuelle est gratuite.
« Vitrine métier » (4 pages) est incluse dans Premium. « Collection d’offres » (6 pages, +20 € HT/mois) détaille trois prestations. « Édition magazine » (8 pages, +30 € HT/mois) ajoute zone et FAQ. Le propriétaire vérifie le prorata et confirme le supplément.
« Comparer les 9 modèles » ouvre des aperçus gratuits sans modifier l’abonnement. Chaque format inclut Luxe, Dynamique et Authentique. Vérifiez le tarif puis « Choisir ce modèle ».
« Mon entreprise » fournit activités et zones, « Ma communication » oriente textes et photos. La maquette adapte listes, galeries et carrousels à votre charte. Comptez environ 750 mots pour l’accueil et les prestations, 330 pour les pages secondaires. Le sommaire de FAQ et « Dans cette page » mènent aux rubriques. « À lire aussi » relie les pages. Contact place le formulaire en premier et reçoit les messages après publication. Le pied de page reprend les profils publics de Mes canaux. iNrSearch peut pointer vers le domaine vérifié.
Le logo vient du compte. Sélectionnez vos photos dans la médiathèque. La génération inclut 14, 22 ou 30 visuels selon le format. Hors lot, une image IA coûte 1 crédit Site Web.
« Modifier le brouillon » ouvre l’aperçu. Vérifiez l’éditeur et le contact dans « Informations légales ». Le crayon du bloc modifie design, textes ou photos. Pour une retouche IA, ciblez l’élément du bloc, par exemple « Mets le titre en bleu », « Centre le titre », « Change le fond du bouton en vert » ou « Raccourcis le texte ». En-tête et pied de page ont leur propre fond. « Actualités » règle titre et fond du widget. « Tout le site » permet une retouche globale, dont le référencement.
Comparez « Avant » et « Après ». « Annuler la retouche » ou « Rétablir la retouche » modifie le brouillon sans crédit ni publication.
La publication OVH expose contenus et coordonnées. L’URL technique reste hors indexation. Vérifiez le TXT externe ou le titulaire de l’achat iNrCy. Reprenez la même demande pendant la validation DNS et HTTPS.`,
    sourceFiles: ["app/dashboard/sites/SiteQuickCreate.tsx","app/dashboard/sites/SiteModelGallery.tsx","app/dashboard/sites/SiteFullPreview.tsx","app/dashboard/sites/siteDirectClient.ts","app/api/sites/direct/route.ts","app/api/sites/direct/domains/route.ts","lib/sites/siteStaticPublishing.ts","app/dashboard/sites/SiteCreateMedia.tsx","app/dashboard/sites/siteCreateMediaClient.ts","lib/sites/sitePagePlanning.ts","lib/sites/siteCreationPrograms.ts","lib/sites/siteDesignIdentity.ts","lib/sites/siteDesignSystems.ts","lib/sites/siteSystemComposition.ts","lib/sites/siteImmersiveShell.ts","lib/sites/siteGenerationPipelineContracts.ts","app/dashboard/sites/siteQuickCreateDraft.ts","lib/sites/siteBlockRefinement.ts","lib/sites/siteGenerationMultimodel.ts","lib/sites/sitePhotoDirection.ts","lib/sites/siteBrandIdentity.ts","lib/sites/siteBrandLogo.ts","lib/sites/siteAreaPresentation.ts","lib/sites/siteStaticRendererV2.ts","app/dashboard/sites/SiteImagesPanel.tsx","lib/sites/siteStaticNews.ts","app/embed/actus/_lib/i18n.ts","app/dashboard/sites/page.tsx",
      "lib/sites/siteEditorialProgram.ts", "lib/sites/siteLongFormEditorial.ts", "lib/sites/siteEditorialDna.ts", "lib/sites/siteWritingPreferences.ts", "lib/sites/siteCreationProject.ts", "lib/sites/siteFranceContours.generated.ts", "app/api/sites/workspace-path/route.ts", "lib/sites/siteWorkspacePath.ts", "lib/sites/sitePublishedImport.ts", "lib/sites/preflightDrafts.ts", "lib/sites/siteTradeContext.ts", "app/dashboard/sites/SiteBlockPhotoPicker.tsx",
      "lib/sites/siteEditorialSpreads.ts", "lib/sites/sitePageArchitecture.ts", "lib/sites/siteRelatedPages.ts", "lib/sites/siteEditionArtStyles.ts", "lib/sites/siteEditionPalette.ts", "lib/sites/siteLuxeMotion.ts", "lib/sites/siteDynamiqueMotion.ts", "lib/sites/siteAuthentiqueMotion.ts", "lib/sites/siteStaticPublicUrl.ts", "lib/sites/siteStaticRenderer.ts", "lib/sites/siteStaticBundle.ts", "lib/sites/siteSocialLinks.ts", "lib/sites/siteSocialChannels.ts", "lib/sites/siteContactEndpoint.ts", "lib/sites/siteContactForm.ts", "lib/sites/siteContactSubmission.ts", "app/api/sites/contact/[siteId]/[token]/route.ts",
      "lib/sites/siteStaticSeo.ts", "app/entreprises/[slug]/InrSearchContactOrbit.tsx",
      "lib/sites/adminPilotAccess.ts", "lib/sites/professionalAccess.ts", "app/dashboard/sites/SitePageSubscription.tsx",
      "lib/sites/sitePageSubscription.ts", "lib/sites/creationAccess.ts", "lib/sites/sitePhotoGeneration.ts", "lib/sites/siteImages.ts", "lib/sites/siteImageGrant.ts", "app/api/sites/images/generate/route.ts", "app/dashboard/sites/SiteEditFeedback.tsx", "app/dashboard/sites/WordPressManagement.tsx",
      "app/dashboard/sites/SiteWorkspaceOverview.tsx", "app/dashboard/sites/SiteLegalEditor.tsx", "lib/sites/siteLegalDocuments.ts",
      "lib/sites/siteBlockAppearance.ts", "lib/sites/siteRequestedBlockChanges.ts", "lib/sites/siteEditionCovers.ts"],
  },
  {
    id: "site-wordpress-connection", title: "Connecter mon WordPress, modifier une page et optimiser le SEO",
    keywords: ["WordPress", "connecter", "accès WordPress", "mot de passe d’application", "article", "page WordPress", "Gutenberg", "audit SEO", "optimiser le SEO", "publier sur WordPress", "historique des modifications"],
    content: `Dans [Site Web](/dashboard/sites), choisissez « Connecter mon WordPress ». Le pilote est réservé à l’admin. Le site reste chez son hébergeur. « Réinitialiser le parcours » conserve les données.
Saisissez l’adresse publique HTTPS du site, sans /wp-admin/, et votre nom d’utilisateur WordPress. Dans WordPress, ouvrez Utilisateurs → Profil → Mots de passe d’application. Créez un accès iNrCy, puis copiez les 24 lettres et chiffres dans le formulaire, avec ou sans espaces. Gardez votre mot de passe habituel pour WordPress. Ne transmettez aucun mot de passe à l’Assistant.
« Vérifier et connecter » contrôle l’accès sans modifier le site, puis ouvre « Contenus ». Si la réponse est incertaine, « Réessayer » relit la connexion. Dans « Connexion », consultez « Droits et informations », vérifiez l’accès ou remplacez-le. Pour révoquer aussi le mot de passe après déconnexion, supprimez-le dans votre profil WordPress.
Cherchez une page ou un article. « Modifier manuellement » ouvre WordPress. Dans « Modifier le contenu », précisez le passage et choisissez « Préparer une proposition ». Le titre, l’extrait et le texte dépendent des champs autorisés. Pour aligner un seul titre ou paragraphe Gutenberg compatible à gauche, au centre ou à droite, citez son texte exact, par exemple « Centre le titre “Nos services” ».
« Audit SEO » examine les informations accessibles. Un point inconnu reste à vérifier. « Optimiser le SEO » prépare une proposition rédactionnelle. Les extensions SEO et les mises en page protégées se règlent dans WordPress. Aucun classement n’est garanti.
Une retouche IA coûte 1 crédit Site Web hors accès illimité. Comparez « Avant » et « Après » pour chaque champ. Cochez « J’ai vérifié les changements proposés. » puis « Publier sur WordPress » et confirmez pour un contenu déjà public. « Enregistrer le brouillon » le laisse au brouillon.
En cas de réponse incertaine, ouvrez « Historique » et vérifiez le résultat avant toute nouvelle demande. Après un échec avant envoi, une proposition peut être relue et réappliquée si la version est inchangée. Appliquer ou restaurer une proposition ne coûte aucun crédit supplémentaire.`,
    sourceFiles: ["app/dashboard/sites/SiteWorkspaceOverview.tsx", "app/dashboard/sites/WordPressConnectionPanel.tsx",
      "app/dashboard/sites/WordPressManagement.tsx", "app/dashboard/sites/siteConnectionClient.ts", "lib/sites/wordpress.ts",
      "lib/sites/wordpressImprovementCapabilities.ts", "lib/sites/siteImprovementAi.ts", "lib/sites/wordpressBlockAlignment.ts",
      "lib/sites/wordpressSeo.ts", "lib/sites/creationAccess.ts", "lib/sites/adminPilotAccess.ts", "app/api/sites/wordpress/route.ts",
      "app/api/sites/wordpress/proposals/route.ts", "messages/fr-FR/dashboard.json"],
  },
  {
    id: "site-domain-included", title: "Site Web : éligibilité à la prise en charge du domaine",
    keywords: ["nom de domaine", "éligibilité", "achat", "titulaire", "devis", "renouvellement"],
    content: `Lorsque le compte dispose du droit de prise en charge d’un domaine, vérifier son éligibilité et le devis affiché. La prise en charge porte sur un domaine standard .fr, .com, .net ou .org sur un an, avec un plafond de 30 € HT à l’enregistrement et au renouvellement. Les noms premium, transferts, options et prix dépassant le plafond sont refusés.
Le professionnel saisit et confirme explicitement le titulaire légal. Aucune identité n’est inventée depuis l’ADN. Le devis fournisseur présente HT, taxe, TTC, prix de renouvellement coté et contrats. Les confirmations du titulaire, des contrats et de l’exécution immédiate sont nécessaires avant la commande. Modifier le prix, le titulaire ou un devis expiré exige une nouvelle validation.
Un résultat incertain reprend la commande enregistrée ; ne pas approuver une seconde commande. La livraison et le titulaire sont relus chez OVH. Enregistré ne signifie pas encore connecté : DNS, HTTPS et publication restent à vérifier.
Le prix futur de renouvellement n’est pas garanti. Le prélèvement OVH automatique est désactivé et cet état doit être confirmé avant la continuation. Le plafond de renouvellement exige un devis actualisé avant toute future exécution ; ne pas présenter cette version comme un moteur de renouvellement annuel déjà automatisé.`,
    sourceFiles: ["app/dashboard/sites/DomainRegistrationPanel.tsx", "app/dashboard/sites/domainRegistrationClient.ts", "app/api/sites/direct/domains/registration/route.ts", "lib/sites/domainRegistrationService.ts", "lib/sites/domainRegistrationPolicy.ts"],
  },
  {
    id: "agent-media-engines",
    title: "Médias : moteurs iNrAgent et secours techniques",
    keywords: ["inragent", "agent", "moteurs", "secours", "erreur", "génération", "image", "vidéo", "HeyGen", "modération"],
    content: `Banque iNrCy utilise un visuel en stock. Les deux options Médiathèque réutilisent un import actif du compte. L’analyse et la rédaction restent soumises aux crédits habituels. En génération, iNrAgent choisit un moteur iNrStudio selon le format, la durée, les références, les droits et le budget. Une reprise conserve ce moteur. HeyGen standard est exclu des nouveaux choix automatiques ; Avatar Cinematic n’est pas encore intégré à iNrAgent. Les préparations antérieures gardent leur moteur.
Pour un groupe, autoriser Google Veo Lite dans Réglages → Références. Les anciennes autorisations HeyGen sont conservées pour les reprises, sans activer de nouvelle préparation avec ce moteur. Une seule personne conserve l’autorisation générale de son image.
Une panne technique confirmée peut utiliser un autre moteur compatible, sans dépasser le devis ni perdre les références. Si la préparation de la voix off automatique échoue avant le rendu, iNrAgent peut générer une vidéo sans cette voix et conserver les destinations vidéo. Une image de secours avec son propre devis peut ensuite être préparée dans chaque format natif nécessaire. YouTube exige une vidéo et est exclu de ce repli image ; une vidéo YouTube existante reste conservée lors d’une régénération.
Les voix HeyGen déjà en préparation sont reprises jusqu’à 20 minutes, sans recréation. Les rendus acceptés sont suivis avec leur identifiant, sans nouvelle commande. Un refus de modération, une autorisation manquante ou un résultat facturable incertain ne déclenche pas de nouvelle génération payante. La carte « Bloquée » donne le motif public disponible et demande une vérification humaine. Un délai dépassé pendant la rédaction concerne le texte. Les médias déjà obtenus sont conservés. Le Studio indique le moteur de secours utilisé.
Une erreur temporaire prévoit une reprise bornée ; un blocage de réglage, de droits ou de modération attend une correction humaine. La carte ne promet une reprise que si elle est réellement programmée. Les anciennes images enregistrées sont récupérées pour le même brief sans génération ni nouveau débit. Un ancien échec de placement du logo sans média récupérable peut avoir une reprise bornée. Certaines anciennes préparations d’image en échec sont remises en attente une seule fois, uniquement futures, non validées et avec l’automatisation activée ; pas de remise à zéro répétée des tentatives. Une consommation à réconcilier demande l’assistance, sans recharge ni reprise automatique annoncée. Cela n’autorise ni validation ni publication.`,
    sourceFiles: ["lib/aiMediaGenerationServer.ts", "lib/inrAgentMediaFallback.ts", "lib/inrAgentPublicationMediaMix.ts", "app/dashboard/agent/_components/AgentPublicationMediaMix.tsx", "lib/inrAgentPreviousMediaJob.ts", "lib/inrAgentMediaLegacyFingerprint.ts", "lib/inrAgentActions.ts", "lib/inrAgentEditorialPlanServer.ts", "lib/inrAgentEditorialRetryPolicy.ts", "app/dashboard/agent/AgentClient.tsx", "app/dashboard/agent/_lib/agent.utils.ts", "lib/aiMediaNarration.ts", "lib/aiMediaGenerationPublicErrors.ts", "lib/aiMediaFreeGenerationPrompt.ts", "lib/aiVideoProviderGoogleVeo.ts", "lib/aiVideoProviderKling.ts", "lib/inrAgentMediaEngines.ts", "lib/inrAgentMediaGeneration.ts", "lib/inrAgentMediaCheckpoint.ts", "lib/aiMediaImageFallback.ts", "lib/aiMediaVideoFallback.ts", "lib/inrAgentPublicationFailureMessage.ts", "app/api/agent/actions/prepare-publish/route.ts"],
  },
  {
    id: "booster",
    title: "Booster : créer, publier ou programmer un contenu",
    keywords: ["booster", "publier", "publication", "programmer", "réseaux", "contenus", "brouillon", "tiktok", "musique", "stories", "reel"],
    content: `Découverte : IA et publication verrouillées. ${productNavigationSummary("publish", false)} Préparation → Idée → Contenus → Médias → Validation → Bilan ; sans Idée en Manuel.
1. Préparation : canaux, Automatique/Manuel, Continuer. Indisponible : lire Mes canaux. Google Business doit être validé ; reconnecter seulement si l’accès le demande.
2. Auto : sujet/références dans Idée puis « ✨ Générer avec iNrCy ». Manuel : rédiger dans Contenus (titre, texte, hashtags, CTA). « Ajuster la génération » reprend sujet/consigne ; sélectionner les canaux puis « Adapter les contenus ». Autres canaux/médias conservés ; Annuler ne change rien.
3. Médias : importer, Médiathèque ou générer dans iNrStudio. « Modifier » : IA image ; « Retoucher » : manuel. Stories : 4 s/image ; Reel : 3 s/image (5 = 15 s). Reprise : musique/Stories validées conservées.
4. Validation : canal à gauche, statut centré Prêt vert (+ alerte orange) ou Refus rouge (détails au clic), œil d’aperçu à droite. Puis Contenu, Mode ou Tableau si disponible, Musique Meta, Médias et miniatures. Options visibles dans chaque bloc : format Facebook/Instagram, Story associée, tableau Pinterest, mode Threads. Musique Facebook/Instagram réservée aux Stories/Reels : Auto ou 30 sons avec préécoute, une piste/canal. Photos Google Business/Threads et son des vidéos importées conservés ; TikTok garde sa musique native des photos. « Publier » → « Confirmer la publication ? » → « Publier ». « 🕒 Programmer » : date/heure. TikTok peut demander sa validation ; YouTube exige une vidéo.
5. Bilan par canal/type : publié/échec/attente. Facebook + Story = 2 blocs, avec Instagram + Story = 4. « J’ai résolu le problème, réessayer » : échecs confirmés, succès conservés. Facebook : vérifier l’identité du gestionnaire dans l’app. Instagram : activation/restriction dans Statut du compte. Reconnecter ne suffit pas. Brouillons : rouvrir ; « Enregistrer le brouillon publication » : sauvegarder.
Programmation : dates par canal dans le fuseau affiché ; heure locale ambiguë/inexistante refusée. Reprise partielle : mêmes choix vérifiés, seuls groupes restants ; sinon modifier dans Planning, sans doublon. Après confirmation, adaptations même écran fermé ; média en échec sans garantie d’envoi.
Planning manuel même Basique : consulter, modifier, reprogrammer, annuler, publier maintenant ; automatisation IA exclue. Studio : devis IA, ouverture gratuite. Import, retouche manuelle et texte sans crédits IA.`,
    sourceFiles: ["lib/publicationScheduleTime.ts", "lib/publicationScheduleBatch.ts", "lib/publicationScheduleBatchProof.ts", "lib/publicationScheduleBatchServer.ts", "app/api/agent/scheduled-actions/verify-batch/route.ts", "lib/boosterScheduleClient.ts", "app/dashboard/_components/PublishScheduleModal.tsx", "app/dashboard/booster/publier/publicationSubmission.ts", "lib/scheduledPublicationMediaRevision.ts", "app/api/agent/scheduled-actions/[id]/route.ts", "lib/inrAssistantPublicationTools.ts", "lib/inrAssistantScheduledPublicationTools.ts", "lib/inrAssistantScheduledPublicationEdit.ts", "lib/productNavigation.ts", "app/api/booster/connected-channels/route.ts", "lib/googleBusinessPublicationGate.ts",
      "app/dashboard/_components/dashboardMobileMenuModel.ts",
      "app/dashboard/booster/publier/PublishModal.tsx",
      "app/dashboard/booster/publier/components/publishWizard.ts",
      "app/dashboard/booster/publier/components/PublishCreationModePanel.tsx",
      "app/dashboard/booster/publier/components/PublishContentAdjustmentModal.tsx",
      "lib/boosterContentAdjustment.ts",
      "app/dashboard/booster/publier/components/PublishFinalReviewModal.tsx",
      "app/dashboard/booster/publier/components/PublishFooterActions.tsx",
      "app/dashboard/booster/publier/components/PublishContentEditorPanel.tsx",
      "app/dashboard/booster/publier/components/PublishMediaPoolPanel.tsx",
      "app/dashboard/booster/publier/components/PublishValidationChannelOptions.tsx",
      "app/dashboard/booster/publier/components/PublishValidationBoard.tsx",
      "messages/fr-FR/booster.json",
      "lib/dashboardEdition.ts",
      "app/dashboard/_components/DashboardBoosterModalLayer.tsx",
      "app/dashboard/_hooks/useUnsavedExitGuard.ts",
      "app/dashboard/booster/publier/publicationExitProtection.ts",
      "app/dashboard/booster/publier/publicationDraftSession.ts",
      "app/dashboard/_components/PublishExecutionResultModal.tsx",
      "lib/metaGraphErrorClassification.ts",
      "lib/metaPlacementVideoPolicy.ts",
      "lib/boosterPublicationSequence.ts"],
  },
  {
    id: "studio-create",
    title: "iNrStudio : générer une image ou une vidéo",
    keywords: ["studio", "inrstudio", "générer", "generation", "image", "vidéo", "prompt", "création", "paroles", "crédits", "voix", "vocal", "musiques", "narration", "sous-titres"],
    content: `Découverte : IA/publication verrouillées. [Studio](/dashboard/generer-media), moteurs disponibles ≤16 crédits/s ; plans Auto en Libre. Wan 3/MiniMax H3 retirés.
Brief/références : vidéo/image 500/4 000 caractères, paroles à part. Utiliser mon ADN coché ; sinon marque/logo sur demande. Consignes ET Interdictions intégrales, interdictions priment.
Image : bouton Textes. Vidéo : Voix/Script/Textes, trois onglets. Copie : 600 caractères max, haut/centre/bas, distincte des paroles/sous-titres.
Logo image : moteur IA, hors des cinq médias ; vidéo : local pour Booster/Agent, IA dans Studio sans surcouche. Coordonnées via Textes. Recraft : sans photo, retouche ni logo de référence.
Personnage/Décor/Produit requis, Inspiration facultative. Par photo IA : Homme/Femme obligatoire, style ; Réelle : un vocal/personne. Auto/Exact/Sans paroles : choix explicite conservé, textes/vocaux gardés. Exact : locuteur/texte/ordre, ajouter/retirer. Sans paroles omet le dialogue. Cible incompatible : bloquée.
Voix off IA : Femme/Homme, style ; un narrateur actif, voix off sans photo. Voix réelle : 3 vocaux max ; droits/import/enregistrement humains. Personnages : Wan 2.7/Kling Omni/HeyGen Avatar Cinematic ; Kling 5 à 10 s, un locuteur. Chatterbox hors moteur vidéo : 5–10 s.
HeyGen Avatar Cinematic seul proposé : photos d’origine, action native, 1–3 personnages/5 photos, 720p Story/Paysage, 5–15 s ; voix liées, pas de voix off distincte. « i » : limites ; vérifier paroles/ressemblance/mouvement. Présentateur : reprises seules ; nouveau moteur requis. Badge : variante réelle.
Brouillon prioritaire. Voix off trop longue : une resynthèse supplémentaire, mêmes paroles/vocal ; jamais après erreur réseau/soumission incertaine ni substitution de voix. Sous-titres : durée mesurée, départ estimé, pas d’alignement mot à mot. Musique Auto/Sans/piste, préécoute hors vocaux ; ≈% vidéo estimés, sans délai garanti.
Coût/solde. Générer → autorisation humaine → J’autorise et je génère ; régénérer peut débiter. Vérifier mon média : même tentative, sans relance, même identifiant ; critères restent modifiables ; nouvelle génération attend sa résolution. Annuler la génération : confirmation distincte ; arrêt ≠ absence de débit.
Basique : 50 crédits/mois ; les recharges permettent de générer sans changer d’offre. Booster fixe type/format.`,
    sourceFiles: ["lib/aiMediaNarration.ts", "lib/aiMediaCopywriter.ts", "lib/aiMediaGenerationPublicErrors.ts", "lib/aiVideoProviderGoogleVeo.ts",
      "lib/aiMediaCharacterAiVoice.ts",
      "lib/inrStudioWorkingDraft.ts",
      "lib/mediaGenerationClientRequest.ts",
      "lib/inrAssistantMediaTools.ts",
      "lib/studioReferences.ts",
      "app/api/media-generation/references/route.ts",
      "lib/inrAssistantStudioReferenceMemory.ts",
      "lib/productNavigation.ts",
      "app/dashboard/generer-media/page.tsx",
      "app/dashboard/generer-media/MediaGeneratorStudioClient.tsx",
      "app/dashboard/_components/MediaGeneratorModal.tsx",
      "app/dashboard/_components/MediaFreeGenerator.tsx",
      "app/dashboard/_components/StudioMusicLibrary.tsx",
      "app/dashboard/_components/StudioVoicePool.tsx",
      "app/dashboard/_components/MediaCharacterVoiceInput.tsx",
      "lib/aiMediaGenerationSoundtracks.ts",
      "lib/aiMediaSoundtrackDefinitions.ts",
      "lib/aiMediaNarrationVoiceClone.ts",
      "lib/aiMediaNarrationVoicePreflight.ts",
      "lib/aiMediaNarrationSubtitles.ts",
      "lib/aiMediaGeneratedVideo.ts",
      "lib/studioInspirationImagePolicy.ts",
      "lib/aiMediaGenerationContracts.ts",
      "lib/aiMediaVideoSpeechBudget.ts",
      "lib/aiMediaHeygenBilling.ts",
      "lib/aiMediaDirectVideoPipeline.ts",
      "lib/aiMediaDirectAvatarDialogue.ts",
      "lib/aiMediaHeygenRoute.ts",
      "lib/aiVideoHeygenCinematic.ts",
      "lib/aiVideoHeygenCinematicAvatar.ts",
      "lib/aiVideoHeygenPreparation.ts",
      "lib/aiVideoHeygenBackground.ts",
      "lib/aiMediaPendingVideo.ts",
      "lib/aiMediaPendingVideoWorker.ts",
      "lib/aiSdkSafeWarnings.ts",
      "app/api/media-generation/normalize-reference/route.ts",
      "app/api/media-generation/generate/route.ts",
      "app/dashboard/_hooks/useMediaCreditQuote.ts",
      "app/dashboard/_components/MediaGenerationCreationWorkspace.tsx",
      "app/dashboard/_hooks/useMediaGeneration.ts",
      "lib/inrAssistantLocalInterface.ts",
      "lib/inrAssistantLocalInterfaceTools.ts",
      "app/dashboard/_components/MediaModifier.tsx",
      "lib/aiMediaGlobalConstraints.ts",
      "lib/aiMediaGenerationServer.ts",
      "lib/aiMediaGateway.ts",
      "lib/aiMediaImageGenerationPrompt.ts",
      "lib/aiMediaFreeGenerationPrompt.ts",
      "lib/aiMediaFreeDnaContext.ts",
      "lib/aiMediaLocalLogoCompositionPrompt.ts",
      "lib/aiMediaBrandRenderer.ts",
      "lib/aiMediaFreeGenerationPlan.ts",
      "lib/aiMediaModelCatalog.ts",
      "lib/aiMediaCreditsPricing.ts",
      "lib/aiVideoProvider.ts",
      "lib/aiVideoProviderGateway.ts",
      "lib/aiVideoProviderHeygen.ts",
      "lib/aiVideoHeygenApi.ts",
      "lib/aiMediaCompositionRecovery.ts",
      "lib/aiVideoProviderKling.ts",
      "lib/aiVideoKlingApi.ts",
      "lib/inrStudioModalPolicy.ts",
      "messages/fr-FR/media.json",
      "lib/dashboardEdition.ts",
      "app/dashboard/_components/MediaEngineCreditControls.tsx",
      "lib/aiMediaModelRecommendation.ts",
      "lib/aiMediaVideoClientOptions.ts",
      "lib/aiMediaNarrationPreparation.ts"
    ],
  },
  {
    id: "studio-reference-memory",
    title: "iNrStudio : mémoriser les médias et leurs voix",
    keywords: ["studio", "inrstudio", "mémoriser", "mémoire", "médias", "références", "personnages", "photos", "noms", "voix", "vocaux", "oublier", "retrouver"],
    content: `Découverte : IA et publication verrouillées. ${productNavigationSummary("studio", false)} Dans Studio Libre, Mémoriser conserve les médias sélectionnés, noms des personnages et voix associées pour le seul établissement actif. Les fichiers nécessaires peuvent être ajoutés à la Médiathèque ; aucune création IA n’est lancée.
Mettre à jour remplace ce jeu ; Oublier retire la mémoire sans supprimer les fichiers de la Médiathèque.
Le jeu est restauré à la prochaine ouverture, aussi depuis une publication, sauf brouillon ou références déjà fournis : ces choix restent prioritaires. Les associations photo/voix, choix IA Femme/Homme et style sont conservés par personnage, y compris le mélange IA/Réelle ; ne jamais deviner ou permuter les personnages.
Ne mémorise ni consignes, dialogues, moteur ni autorisations. Les droits d’identité et de voix restent à confirmer par le professionnel ; la mémoire ne vaut pas consentement.
Les fichiers devenus indisponibles sont signalés, sans remplacement silencieux.
L’assistant agit uniquement sur la sélection affichée du compte courant, sur demande explicite de mémoriser, mettre à jour ou oublier. Il ne choisit pas des fichiers à la place du professionnel et ne lance ni génération ni achat.`,
    sourceFiles: [
      "lib/inrStudioWorkingDraft.ts",
      "lib/studioReferences.ts",
      "lib/studioReferencesServer.ts",
      "lib/studioReferenceMemoryClient.ts",
      "app/api/media-generation/references/route.ts",
      "app/dashboard/_components/MediaFreeGenerator.tsx",
      "app/dashboard/_components/StudioVoicePool.tsx",
      "lib/inrAssistantStudioReferenceMemory.ts",
      "lib/inrAssistantLocalInterface.ts"
    ],
  },
  {
    id: "studio-edit",
    title: "iNrStudio : modifier une image ou retoucher un média",
    keywords: ["studio", "modifier", "retoucher", "retouche", "fond", "recadrer", "cadrage", "image", "vidéo", "format"],
    content: `Découverte : IA et publication verrouillées. ${productNavigationSummary("studio", false)} Trois onglets distincts : Générer, Modifier, Retoucher. Sur mobile, les choisir dans le menu déroulant du haut.
MODIFIER : modification d’image par IA ; la Vidéo est désactivée dans cet onglet. Ajouter l’« Image à modifier » par « Choisir sur mon appareil » ou « Choisir dans ma médiathèque ». Remplir « Consigne de modification » en précisant ce qui change et ce qui doit être conservé. Vérifier le moteur/coût/solde, puis « Modifier le média ». Le maintien parfait de tous les détails n’est pas garanti. Reprendre avec « Modifier la consigne », ou conserver via « Enregistrer dans la Médiathèque » / « Utiliser ce média » selon l’origine.
RETOUCHER une Image : ajouter l’image puis ajuster dans l’atelier déjà ouvert avec les outils disponibles (cadrage, fond, texte/lien selon l’éditeur). Enregistrer avec « Enregistrer dans la Médiathèque » ou « Utiliser ce média ». Ce parcours d’édition manuelle est distinct de la modification IA.
RETOUCHER une Vidéo : choisir Vidéo dans le header puis une source via « Choisir sur mon appareil » ou « Choisir dans ma médiathèque ». Les outils actuels adaptent le format et le cadrage ; ils ne constituent pas un montage vidéo général. « Remplacer la vidéo » change la source. Confirmer avec « Enregistrer dans la Médiathèque » ou « Utiliser ce média ».
Lors d’un lancement depuis un autre outil, les onglets nécessitant une source sont indisponibles tant qu’aucune source n’a été transmise ; le type peut être fixé par cet outil. Le retour conserve le contexte d’origine.
Accès : Basique, Standard (essai inclus) et Premium. Les modifications IA conservent leurs vérifications de crédits ; ne pas confondre retouche manuelle et nouvelle génération payante.`,
    sourceFiles: ["lib/inrAssistantStudioUiCommands.ts", "app/dashboard/_hooks/useInrAssistantImageCommands.ts", "lib/inrAssistantNavigationForm.ts", "lib/productNavigation.ts",
      "app/dashboard/_components/MediaGeneratorModal.tsx",
      "app/dashboard/_components/MediaModifier.tsx",
      "app/dashboard/_components/MediaRetoucher.tsx",
      "app/dashboard/_components/MediaVideoRetoucher.tsx",
      "app/dashboard/_components/MediaGenerationCreationWorkspace.tsx",
      "lib/inrStudioModalPolicy.ts",
      "messages/fr-FR/media.json",
    ],
  },
  {
    id: "media-library",
    title: "Mes médias : importer, retrouver et gérer ses fichiers",
    keywords: ["médiathèque", "mediatheque", "mes médias", "fichier", "importer", "titre", "tag", "télécharger", "supprimer", "sélection", "zip"],
    content: `${productNavigationSummary("media", false)} Sur mobile, Médiathèque est aussi accessible dans Menu ; sur ordinateur, utiliser la carte Studio. La liste des fichiers est l’élément principal ; images, vidéos et audios y sont gérés.
Importer : cliquer Importer (icône + sur mobile), puis « Choisir sur mon appareil ». Plusieurs fichiers peuvent être sélectionnés ; le nom de chaque fichier est conservé individuellement. Seuls les « Tags communs (facultatif) » sont appliqués à tout le lot. Aucun titre commun n’est demandé. Valider l’import ; attendre les résultats effectifs et les éventuelles erreurs par fichier.
Retrouver : recherche par titre, tag ou fichier ; filtres Type, Statut et Origine. Dans Origine, « Mes imports » affiche les fichiers importés et « Créations IA iNrCy » les générations validées. Choisir « Toutes » pour retrouver aussi les autres fichiers. Sur mobile, la recherche, l’icône Filtres et l’icône de sélection sont sur la même ligne ; Filtres déplie les critères secondaires.
Chaque ligne : case de sélection, miniature/aperçu, titre éditable avec son crayon, flèche « Afficher les détails », téléchargement puis suppression en dernier. Les détails contiennent tags éditables avec crayon, type, poids, format/durée et date. Cliquer sur la miniature pour agrandir/lire le média. Si « Optimiser » est proposé, il prépare une copie compatible ; vérifier le résultat.
Cocher plusieurs fichiers ou « Tout sélectionner » / « Tout désélectionner » agit sur les éléments visibles de la liste courante. « Télécharger la sélection » prépare une archive ZIP. « Supprimer la sélection » permet la suppression en masse ; les suppressions demandent confirmation et peuvent avertir qu’un média est utilisé ailleurs. Ne pas confondre suppression d’un fichier et dépublication sur un réseau.
Les crayons enregistrent les titres/tags de chaque média. Terminer l’édition avant de changer les filtres ; elle ne bloque pas la suppression confirmée. Les fichiers issus du Site Web présents dans la liste peuvent aussi être supprimés. Sur mobile, les détails sont repliés pour garder une ligne compacte.
Accès : Basique, Standard (essai inclus) et Premium ; fichiers privés du compte/établissement actif. Importer ou télécharger ne déclenche pas une génération IA.`,
    sourceFiles: ["app/dashboard/_hooks/useInrAssistantMediaLibraryCommands.ts", "lib/inrAssistantMediaLibraryTools.ts", "lib/inrAssistantMediaUiTools.ts", "lib/productNavigation.ts",
      "app/dashboard/mediatheque/page.tsx",
      "app/dashboard/mediatheque/MediaLibraryClient.tsx",
      "app/dashboard/mediatheque/MediaMetadataField.tsx",
      "messages/fr-FR/media.json",
      "lib/dashboardEdition.ts",
    ],
  },
  {
    id: "ads",
    title: "iNr’ADS : préparer et valider une campagne publicitaire",
    keywords: ["ads", "publicité", "campagne", "budget", "google ads", "meta", "linkedin", "pinterest", "chatgpt", "tiktok ads", "enchères"],
    content: `${productNavigationSummary("ads", false)} Accès ordinaire Premium ; Basique et Standard/essai sont renvoyés vers Abonnement. Les canaux publics actuels sont Meta, Google, LinkedIn, Pinterest et OpenAI/ChatGPT. TikTok et X sont réservés au pilote ; ne pas les proposer comme accès général.
Choisir le canal et utiliser ses réglages de connexion/compte publicitaire. « Lancer une campagne » ouvre le studio : « Créer manuellement » puis « Commencer → », ou « Créer avec iNrCy » puis « Préparer l’analyse → » et « Lancer l’analyse iNrCy ».
En mode assisté, « Mode d’analyse » propose « Analyse libre iNrADN » (iNrCy choisit le cap) ou « Analyse par objectif précis » ; ce dernier demande « Résultat recherché » avant l’analyse.
Les étapes varient avec la plateforme et le format. Google : Votre projet → (Analyse iNrCy en mode assisté) → Campagne → Enchères → Zones géographiques → Paramètres → Mots-clés → Annonce → Destination et suivi → Budget et calendrier → Vérifier et lancer. Google Search n’a pas d’étape média dédiée. LinkedIn a Audience, Format, Annonce, Média, Diffusion et suivi. Meta/Pinterest/ChatGPT ont leurs propres étapes : suivre les noms et avertissements affichés, pas un parcours générique inventé.
Compléter objectif, zone/audience, création, destination/suivi, budget/calendrier et les ressources du compte demandées. Ajouter un média par « Générer » ou « Médiathèque » lorsque le format en exige un. « Enregistrer en brouillon » conserve la préparation ; ce n’est pas un lancement. Si le dossier reste trop volumineux après réduction des historiques, raccourcir les consignes ou les documents de référence ; ne pas relancer la même analyse en boucle.
La dernière action dépend de la connexion, du canal, du format et de l’activation effective de la publication : « Lancer la campagne », « VALIDER », « VALIDER LE BROUILLON », ou création native en pause. Il faut revoir et autoriser le budget/diffusion, puis attendre la confirmation réelle. Ne pas promettre une diffusion si le résultat est un brouillon ou une campagne en pause.
Le raccourci « Voir les campagnes dans iNr’Send » ouvre [Campagnes ADS](/dashboard/mails?folder=campagnes-ads). Les restrictions live, comptes/pixels/identités et activations serveur ne sont pas déductibles du forfait seul : se fier au contrôle courant, sans demander de jeton ou secret au professionnel.`,
    sourceFiles: ["lib/productNavigation.ts",
      "app/api/ads/plan/route.ts",
      "lib/adsPlanPromptBudget.ts",
      "app/dashboard/ads/page.tsx",
      "app/dashboard/ads/AdsClient.tsx",
      "app/dashboard/ads/AdsCampaignAnalysisChoice.tsx",
      "app/dashboard/ads/AdsCampaignDemoDialog.tsx",
      "lib/adsAccessPolicy.ts",
      "lib/adsDraftNavigation.ts",
      "lib/adsPublishMode.ts",
      "lib/dashboardEdition.ts",
    ],
  },
  {
    id: "ads-platforms",
    title: "iNr’ADS : étapes propres à chaque plateforme",
    keywords: ["ads", "google", "meta", "facebook", "instagram", "linkedin", "pinterest", "chatgpt", "openai", "étapes", "ciblage", "format"],
    content: `Ces parcours concernent iNr’ADS Premium et ses canaux publics. Choisir le canal avant « Lancer une campagne ». L’analyse assistée insère « Analyse iNrCy » après « Votre projet » ; le mode manuel ne l’affiche pas.
[Google Ads](/dashboard/ads?channel=google) : Votre projet → Campagne → Enchères → Zones géographiques → Paramètres → Mots-clés → Annonce → Destination et suivi → Budget et calendrier → Vérifier et lancer. Une campagne Google Search n’a pas d’étape média ; les formats nécessitant un visuel ajoutent Médias.
[LinkedIn Ads](/dashboard/ads?channel=linkedin) : Votre projet → Campagne → Zones géographiques → Audience → Format → Annonce → Média → Diffusion et suivi → Budget et calendrier → Vérifier et lancer. Choisir les zones exactes proposées et les ressources/identité du compte ; ne pas inventer les autorisations de diffusion.
[Meta Ads](/dashboard/ads?channel=meta) : Votre projet → Campagne → Zones géographiques → Audience → Enchères → Annonce → Média → Destination et suivi → Budget et calendrier → Vérifier et lancer. Les identités/placements Facebook et Instagram sont vérifiés ; un placement Instagram peut exiger son identité Instagram.
[Pinterest Ads](/dashboard/ads?channel=pinterest) : Votre projet → Campagne → Budget et calendrier → Zones géographiques → Audience → Enchères → Format du Pin → (Découverte Pinterest si ciblage manuel) → Épingle → Média → Destination et suivi → Vérifier et lancer. Le ciblage automatique retire l’étape Découverte Pinterest.
[ChatGPT Ads](/dashboard/ads?channel=openai) : Votre projet → Campagne → Budget et calendrier → Zones géographiques → Audience et contexte → Enchères → Carte ChatGPT → Média → Destination et suivi → Vérifier et lancer.
Les boutons de validation restent soumis à la disponibilité réelle des connecteurs, formats et modes de publication. Relire les blocages affichés : sauvegarder, valider un brouillon, créer en pause et lancer une diffusion payante sont des résultats distincts. Un budget et une destination doivent être revus par le professionnel avant lancement. TikTok/X ne sont pas des canaux publics ordinaires.`,
    sourceFiles: ["lib/productNavigation.ts",
      "app/dashboard/ads/AdsClient.tsx",
      "app/dashboard/ads/page.tsx",
      "app/dashboard/ads/AdsCampaignAnalysisChoice.tsx",
      "lib/adsDraftNavigation.ts",
      "lib/adsAccessPolicy.ts",
      "lib/adsMetaPlacement.ts",
    ],
  },
  {
    id: "emailing",
    title: "Campagnes mails : Propulser, Fidéliser et finalisation dans iNr’Send",
    keywords: ["emailing", "mail", "campagne", "propulser", "fidéliser", "valoriser", "récolter", "offrir", "informer", "suivre", "enquêter", "newsletter", "destinataires"],
    content: `Découverte : IA et publication verrouillées. ${productNavigationSummary("campaigns", false)} Choisir ensuite le parcours ; accès Premium, pas Basique ni Standard/essai.
[Propulser](/dashboard/propulser) : Valoriser, Récolter ou Offrir, bouton « Lancer ». Accès directs : /dashboard/propulser?action=valorize ; /dashboard/propulser?action=reviews ; /dashboard/propulser?action=promo.
[Fidéliser](/dashboard/fideliser) : Informer, Suivre ou Enquêter, bouton « Envoyer » de la carte (il ouvre d’abord le modèle). Accès directs : /dashboard/fideliser?action=inform ; /dashboard/fideliser?action=thanks ; /dashboard/fideliser?action=satisfaction.
Dans l’action, choisir un modèle dans « Choisir un modèle », modifier Objet et Message, ou utiliser « ✨ Générer avec iNrCy ». Vérifier le texte généré, les informations de l’entreprise et les zones encore à compléter. Joindre les pièces utiles via le sélecteur de pièces jointes. Le header propose Brouillons et l’icône « Enregistrer le brouillon » ; sauvegarder permet de reprendre plus tard.
« Suivant » transmet la préparation à iNr’Send, sans envoyer immédiatement le mail. Choisir une boîte d’envoi connectée, renseigner/vérifier les destinataires, objet, message et pièces jointes. Selon l’action, des contacts ou destinataires peuvent être préparés : contrôler la liste finale et éviter les doublons.
Finalisation : « Envoyer » envoie réellement ; « Programmer » confie la date/heure à iNr’Agent. Respecter le fuseau affiché ; heure ambiguë/inexistante refusée. Faire confirmer puis annoncer le résultat vérifié. Brouillon/mise en file ne prouve pas la livraison.
Historique : [Propulsions dans iNr’Send](/dashboard/mails?folder=propulsions) et [Fidélisations dans iNr’Send](/dashboard/mails?folder=fidelisations). Les finalisations Informer/Suivre/Enquêter utilisent respectivement les dossiers informations/suivis/enquetes. Le header permet de passer de Propulser à Fidéliser et inversement.
Pour les campagnes récurrentes, ouvrir [Agent Emailings](/dashboard/agent/campagnes-mails), modes Prospection / Fidélisation. Préparer un modèle manuellement et activer une automatisation sont deux opérations différentes.
Campagne en pause : lire le motif et le délai dans ses détails avant « Reprendre ». Reconnecter la boîte n’efface pas un délai fournisseur. Une reprise conserve les destinataires déjà acceptés.`,
    sourceFiles: ["lib/publicationScheduleTime.ts", "app/dashboard/_components/CampaignScheduleModal.tsx", "app/api/agent/scheduled-actions/[id]/route.ts", "lib/productNavigation.ts",
      "app/dashboard/_components/DashboardModulesCard.tsx",
      "app/dashboard/propulser/page.tsx",
      "app/dashboard/propulser/components/valoriser/ValoriserModal.tsx",
      "app/dashboard/propulser/components/recolter/RecolterModal.tsx",
      "app/dashboard/propulser/components/offrir/OffrirModal.tsx",
      "app/dashboard/fideliser/page.tsx",
      "app/dashboard/fideliser/components/informer/InformerModal.tsx",
      "app/dashboard/fideliser/components/suivre/SuivreModal.tsx",
      "app/dashboard/fideliser/components/enqueter/EnqueterModal.tsx",
      "app/dashboard/mails/_components/MailboxComposeModal.tsx",
      "app/dashboard/mails/MailboxClient.tsx",
      "app/dashboard/mails/_components/MailboxDetailsModal.tsx",
      "app/api/crm/campaigns/[id]/retry/route.ts",
      "lib/mailCampaignUiFeedback.ts",
      "lib/mailDeliveryErrors.ts",
      "messages/fr-FR/growth.json",
      "messages/fr-FR/mails.json",
      "lib/dashboardEdition.ts",
    ],
  },
  {
    id: "agents",
    title: "Agents IA : Publications, Emailings et Stats",
    keywords: ["agent", "agents", "automatisation", "automatique", "planning", "réglages", "contenu privilégié", "répartition", "pourcentages", "formats", "idées", "publications", "emailings", "stats", "bilan", "premium", "standard"],
    content: `[Publications](/dashboard/agent/publications), [Emailings](/dashboard/agent/campagnes-mails), [Stats](/dashboard/agent/stats). Standard/essai : Publications et Stats ; Premium ajoute Emailings et Stats mails. Le chat Assistant n’ajoute aucune automatisation.
Basique : Planning de Booster → « Publications programmées », seulement les programmations manuelles ; modifier, annuler ou publier maintenant si admissible. Idées, Générer, Réglages et activation Agent sont exclus.
Publications : Idées prépare les sujets ; Générer sans diffuser. Calendrier/crayon → Modifier la programmation ; Planning → Agir : Modifier contenu/programmation ou Supprimer. Vérifier dates, canaux et fuseau. Les heures ambiguës ou absentes sont refusées en manuel et sautées en récurrence.
Modifier contenu charge les textes et médias enregistrés. Une erreur laisse leur présence à vérifier ; quitter sans enregistrer les conserve. iNrStudio présente le devis/crédits ; texte, médiathèque et retouche manuelle restent accessibles sans crédits IA.
Modifier le contenu d’une publication déjà validée retire ses anciens envois et demande une nouvelle validation, avec ses dates par canal conservées. « À reprogrammer » : choisir de nouvelles dates puis valider. Une diffusion commencée reste protégée. Si une autre modification est survenue, actualiser avant de réessayer.
Reprise partielle : mêmes choix vérifiés, seuls groupes restants ; sinon modifier dans Planning, sans recréer les succès. Résultat incertain : suivre l’existant. Abonnement requis : corriger l’accès et reprogrammer, sans reprise automatique.
Dans « Contenu privilégié », cochez les formats. Les parts sont automatiques, sans réglage manuel. Si seuls 1 image, 3 images et vidéo 8 s sont cochés, comptez 70 %, 20 % et 10 %. Les quatre formats IA créent des médias. Banque iNrCy fournit un visuel en stock. « Médiathèque 1 image » et « Médiathèque vidéo » utilisent les imports actifs de cet établissement. L’IA analyse la photo ou des extraits de la vidéo avant de définir le sujet. Elle laisse de côté les créations IA iNrCy. Avec des images, les vidéos se partagent 10 % des publications. Un canal incompatible est écarté de cet envoi. Par exemple, Google Business accepte une vidéo de 30 secondes et est exclu au-delà. Si aucun canal n’accepte la vidéo, l’agent cherche une autre vidéo importée, puis une photo importée. Sans import compatible, il génère un média avec les crédits habituels, en conservant les réglages. Il ne coupe jamais la vidéo pour la raccourcir. Réglez canaux, références et planning (7 jours, 15 jours conseillés ou 1 mois). Enregistrez. Les dates restent distinctes en fin de mois.
La carte indique attente, reprise réellement prévue ou « Bloquée » avec motif. Remplacer le média illisible avant reprise.
Validation manuelle par défaut. Premium : cinq fois/semaine ou quotidien. Dès Standard, « Publier sans validation préalable » demande confirmation et concerne les nouvelles publications selon quotas/crédits. TikTok peut rester à valider avant l’horaire, sans doublon.
Emailings : Prospection/Fidélisation, Préparer/Planning/Réglages, boîte et destinataires requis. Stats : « Envoyer un bilan » peut envoyer un PDF.`,
    sourceFiles: ["lib/publicationScheduleTime.ts", "lib/publicationScheduleBatch.ts", "lib/publicationScheduleBatchProof.ts", "lib/publicationScheduleBatchServer.ts", "app/api/agent/scheduled-actions/verify-batch/route.ts", "lib/inrAgentMonthSchedule.ts", "lib/inrAgentPublicationRevision.ts", "lib/inrAgentPublicationRevisionServer.ts", "lib/inrAgentRevisionExpiryServer.ts", "lib/inrAgentScheduleMutationServer.ts", "lib/inrAgentPublicationHistory.ts", "app/api/agent/actions/route.ts", "app/api/agent/actions/schedule/route.ts", "app/api/agent/scheduled-actions/[id]/route.ts", "app/api/cron/inr-agent-scheduled-actions/route.ts", "app/dashboard/agent/_lib/agent.schedule-items.ts", "lib/productNavigation.ts",
      "lib/inrAgentWorkspaces.ts",
      "lib/inrAgentMediaEngines.ts",
      "lib/inrAgentMediaFallback.ts",
      "lib/inrAgentMediaCheckpoint.ts",
      "lib/inrAgentAdminOptionsServer.ts",
      "lib/inrAgentPublicationOptionAccessServer.ts",
      "lib/inrAgentAdminPublishPolicy.ts",
      "lib/inrAgentAdminPublishServer.ts",
      "lib/inrAgentEditorialPlanning.ts",
      "lib/inrAgentEditorialPlanServer.ts",
      "lib/inrAgentEditorialRetryPolicy.ts",
      "lib/inrAgentActions.ts",
      "lib/inrAgentPublicationFailureMessage.ts",
      "app/api/cron/inr-agent-editorial-plan/route.ts",
      "app/dashboard/agent/_lib/agent.utils.ts",
      "app/api/agent/settings/route.ts",
      "lib/standardAgentPolicy.ts",
      "lib/dashboardEdition.ts",
      "app/dashboard/agent/AgentClient.tsx",
      "app/dashboard/agent/_lib/agent.schedule.ts",
      "app/dashboard/agent/_lib/agent.publish-preview.ts",
      "lib/scheduledPublicationWorkspacePreview.ts",
      "app/dashboard/agent/_components/AgentWorkspaceHeader.tsx",
      "app/dashboard/agent/_components/AgentCampaignAccess.tsx",
      "lib/inrAgentPublicationMediaMix.ts", "app/dashboard/agent/_components/AgentPublicationMediaMix.tsx",
      "lib/inrAgentLibraryImages.ts", "lib/inrAgentLibraryResolution.ts", "lib/inrAgentLibraryVideo.ts", "lib/inrAgentLibraryVideoCapabilities.ts",
      "lib/inrAgentPublicationMediaSelection.ts", "lib/inrAgentPublicationMediaAnalysis.ts",
      "app/api/agent/actions/prepare-publish/route.ts",
      "messages/fr-FR/agent.json",
    ],
  },
];
