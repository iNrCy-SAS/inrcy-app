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
    keywords: ["site web", "créer un site", "génération de site", "nombre de pages", "programme", "étendre", "refonte", "tarifs", "crédits", "publication", "hébergement", "domaine", "couleur du titre", "couleur du bouton", "alignement", "retouche IA", "images IA", "médiathèque", "bloc", "en-tête", "pied de page", "widget actualités", "réinitialiser le parcours", "supprimer mon site", "supprimer le brouillon"],
    content: `Dans Outils Premium → [Site Web](/dashboard/sites), choisissez « Créer mon site iNrCy ». La version bêta est disponible avec Premium. Seul le compte interne iNrCy bénéficie de crédits illimités et de refontes sans délai.
Vérifiez votre activité, vos prestations et vos zones dans Personnaliser → Mon entreprise. « Comparer les 9 modèles » présente gratuitement les styles Luxe, Dynamique et Authentique.
La création et la refonte utilisent le solde IA partagé avec iNrStudio. Comptez 30 jours entre deux générations complètes. « Recharger mes crédits IA » ouvre la boutique.
• « Visibilité essentielle » comprend 4 pages dans Premium. La génération coûte 800 crédits.
• « Visibilité renforcée » détaille trois prestations sur 6 pages pour +20 € HT/mois. La génération coûte 1 200 crédits.
• « Visibilité étendue » ajoute une zone et une FAQ sur 8 pages pour +30 € HT/mois. La génération coûte 1 500 crédits.
Le propriétaire vérifie le prorata et confirme le supplément. « Ajouter des pages » coûte 400 crédits de 4 à 6 pages, 300 de 6 à 8 et 700 de 4 à 8.
Choisissez le format, le style et les photos. Le logo vient du compte. La génération inclut 14, 22 ou 30 visuels. Une photo IA supplémentaire ou une retouche IA coûte 10 crédits.
Écrivez ou dictez votre consigne. Cliquez sur « Générer mon site ». Après interruption, utilisez « Reprendre ma demande » si proposé. À 100 %, le brouillon est enregistré.
« Aperçu » ou « Modifier le brouillon » ouvre le site. Sélectionnez un bloc pour changer texte, couleurs ou photo, ajouter ou déplacer une section compatible ou utiliser « Modifier avec l’IA ». Comparez « Avant » et « Après ». Annuler et rétablir sont gratuits.
« Design » règle les couleurs. Zoom de 50 à 125 % (clic pour 100 %), mobile et plein écran sont dans « … » sur petit écran.
« Optimiser SEO » ouvre l’audit gratuit par page. Corrigez titre, description et photos manuellement, essayez une suggestion gratuite si disponible ou lancez une optimisation IA pour 30 crédits.
Vérifiez les coordonnées et les « Informations légales ». L’adresse technique est publique, hors indexation. Suivez la validation DNS et HTTPS. En démo, seule la version validée est publiée, sans indexation, formulaire, actualités ni réseaux sociaux.
Le propriétaire peut retirer le site et ses brouillons via « Supprimer mon site » puis « Supprimer définitivement » après confirmation. Domaine, abonnement et délai restent inchangés. Si un domaine est lié ou une commande en cours, contactez l’assistance.`,
    sourceFiles: ["app/dashboard/sites/SiteDeleteDialog.tsx","app/dashboard/sites/siteDeleteClient.ts","app/api/sites/delete/route.ts","lib/sites/siteDeletion.ts","app/dashboard/sites/SiteQuickCreate.tsx","app/dashboard/sites/SiteModelGallery.tsx","app/dashboard/sites/SiteFullPreview.tsx","app/dashboard/sites/siteDirectClient.ts","app/api/sites/direct/route.ts","app/api/sites/direct/domains/route.ts","lib/sites/siteStaticPublishing.ts","app/dashboard/sites/SiteCreateMedia.tsx","app/dashboard/sites/siteCreateMediaClient.ts","lib/sites/sitePagePlanning.ts","lib/sites/siteCreationPrograms.ts","lib/sites/siteDesignIdentity.ts","lib/sites/siteDesignSystems.ts","lib/sites/siteSystemComposition.ts","lib/sites/siteImmersiveShell.ts","lib/sites/siteGenerationPipelineContracts.ts","app/dashboard/sites/siteQuickCreateDraft.ts","lib/sites/siteBlockRefinement.ts","lib/sites/siteGenerationMultimodel.ts","lib/sites/sitePhotoDirection.ts","lib/sites/siteBrandIdentity.ts","lib/sites/siteBrandLogo.ts","lib/sites/siteAreaPresentation.ts","lib/sites/siteStaticRendererV2.ts","app/dashboard/sites/SiteImagesPanel.tsx","lib/sites/siteStaticNews.ts","app/embed/actus/_lib/i18n.ts","app/dashboard/sites/page.tsx",
      "lib/sites/siteEditorialProgram.ts", "lib/sites/siteLongFormEditorial.ts", "lib/sites/siteEditorialDna.ts", "lib/sites/siteWritingPreferences.ts", "lib/sites/siteCreationProject.ts", "lib/sites/siteFranceContours.generated.ts", "app/api/sites/workspace-path/route.ts", "lib/sites/siteWorkspacePath.ts", "lib/sites/sitePublishedImport.ts", "lib/sites/preflightDrafts.ts", "lib/sites/siteTradeContext.ts", "app/dashboard/sites/SiteBlockPhotoPicker.tsx",
      "lib/sites/siteEditorialSpreads.ts", "lib/sites/sitePageArchitecture.ts", "lib/sites/siteRelatedPages.ts", "lib/sites/siteEditionArtStyles.ts", "lib/sites/siteEditionPalette.ts", "lib/sites/siteLuxeMotion.ts", "lib/sites/siteDynamiqueMotion.ts", "lib/sites/siteAuthentiqueMotion.ts", "lib/sites/siteStaticPublicUrl.ts", "lib/sites/siteStaticRenderer.ts", "lib/sites/siteStaticBundle.ts", "lib/sites/siteSocialLinks.ts", "lib/sites/siteSocialChannels.ts", "lib/sites/siteContactEndpoint.ts", "lib/sites/siteContactForm.ts", "lib/sites/siteContactSubmission.ts", "app/api/sites/contact/[siteId]/[token]/route.ts",
      "app/dashboard/sites/SiteConstructionProgress.tsx", "app/dashboard/sites/SiteManualBlockEditor.tsx", "app/dashboard/sites/GeneratedSiteSeo.tsx",
      "app/dashboard/sites/siteGenerationRecoveryClient.ts", "lib/sites/generatedSiteSeo.ts", "lib/sites/generatedSeoCorrections.ts", "lib/sites/siteRefinement.ts",
      "lib/sites/siteStaticSeo.ts", "app/entreprises/[slug]/InrSearchContactOrbit.tsx",
      "lib/sites/adminPilotAccess.ts", "lib/sites/professionalAccess.ts", "lib/sites/siteProfessionalCreation.ts", "app/dashboard/sites/SitePageSubscription.tsx",
      "lib/sites/sitePageSubscription.ts", "lib/sites/creationAccess.ts", "lib/sites/sitePhotoGeneration.ts", "lib/sites/siteImages.ts", "lib/sites/siteImageGrant.ts", "app/api/sites/images/generate/route.ts", "app/dashboard/sites/SiteEditFeedback.tsx", "app/dashboard/sites/WordPressManagement.tsx",
      "app/dashboard/sites/SiteWorkspaceOverview.tsx", "app/dashboard/sites/SiteLegalEditor.tsx", "lib/sites/siteLegalDocuments.ts",
      "lib/sites/siteBlockAppearance.ts", "lib/sites/siteRequestedBlockChanges.ts", "lib/sites/siteEditionCovers.ts", "lib/sites/siteCreditPricing.ts", "messages/fr-FR/dashboard.json", "lib/sites/siteProfessionalRollout.ts"],
  },
  {
    id: "site-wordpress-connection", title: "Connecter ou déconnecter mon WordPress et retrouver mes pages",
    keywords: ["WordPress", "connecter", "se connecter", "accès WordPress", "mot de passe d’application", "déconnexion WordPress", "article WordPress", "supprimer une page", "corbeille WordPress"],
    content: `Dans Outils Premium → [Site Web](/dashboard/sites), choisissez « Connecter mon WordPress ». Vérifiez que l’établissement actif dispose de Premium. « Changer de parcours » (flèche sur mobile) conserve le site chez son hébergeur.
Saisissez l’adresse publique HTTPS sans /wp-admin/ et votre nom d’utilisateur. Dans WordPress → Utilisateurs → Profil → Mots de passe d’application, créez un accès iNrCy. Copiez ses 24 lettres et chiffres dans le formulaire, avec ou sans espaces. Gardez votre mot de passe habituel pour WordPress. Ne transmettez aucun mot de passe à l’Assistant. Si l’option manque, faites vérifier les droits et Wordfence en gardant le pare-feu actif.
« Se connecter » vérifie les identifiants. Installez ensuite l’extension obligatoire iNrCy Site Companion (minimum 1.2.0, ZIP 1.3.0). Téléchargez le ZIP puis ouvrez WordPress → Extensions → Ajouter une extension → Téléverser une extension. Installez le ZIP, remplacez l’ancienne version si nécessaire et activez-le. Rank Math reste facultatif.
Revenez dans iNrCy et cliquez sur « Tester la connexion ». Les outils s’ouvrent après vérification de l’extension et du droit de modifier les pages. Pour une connexion existante, ce test est automatique. En cas de refus, vérifiez l’activation et les droits dans WordPress puis relancez le test. Pour changer de site ou d’utilisateur, choisissez « Déconnecter WordPress ». Pour révoquer aussi le mot de passe d’application, supprimez-le dans votre profil WordPress.
Recherchez un titre. Chaque ligne propose « Modifier », « Optimiser », « Design » et « Supprimer ». Pour créer une page, choisissez Pages → Nouvelle page. Après confirmation, un contenu admissible rejoint la corbeille WordPress. Utilisez la restauration proposée pour retrouver une page en brouillon. Les pages protégées, dont l’accueil et la page des articles, ne peuvent pas être supprimées ici. En cas de réponse incertaine, vérifiez WordPress avant de recommencer.
Après le test, les dix premiers contenus peuvent réapparaître pendant l’actualisation. Pour le même utilisateur, compte et site, le navigateur conserve jusqu’à sept jours les identifiants, titres, slugs, statuts et dates de la liste, sans corps, extrait ni mot de passe. Un refus d’accès, une modification, une déconnexion ou un changement de compte ou de site invalide ces données.`,
    sourceFiles: ["app/dashboard/sites/SiteWorkspaceOverview.tsx", "app/dashboard/sites/WordPressConnectionPanel.tsx", "app/dashboard/sites/WordPressCompanionSetup.tsx", "app/api/sites/wordpress/companion/route.ts", "lib/sites/wordpressCompanion.ts", "lib/sites/workspaceAccess.ts",
      "app/dashboard/sites/WordPressManagement.tsx", "app/dashboard/sites/siteConnectionClient.ts", "app/dashboard/sites/wordPressReads.ts", "app/dashboard/sites/wordPressListSummaries.ts", "app/dashboard/sites/wordPressSeoScores.ts", "lib/browserAccountCache.ts", "lib/sites/wordpress.ts",
      "lib/sites/wordpressImprovementCapabilities.ts", "lib/sites/siteImprovementAi.ts", "lib/sites/wordpressBlockAlignment.ts",
      "lib/sites/wordpressSeo.ts", "lib/sites/creationAccess.ts", "lib/sites/adminPilotAccess.ts", "app/api/sites/wordpress/route.ts",
      "app/dashboard/sites/SitesClient.tsx", "lib/sites/wordpressContent.ts",
      "app/api/sites/wordpress/proposals/route.ts", "messages/fr-FR/dashboard.json", "app/dashboard/sites/WordPressNewPage.tsx"],
  },
  {
    id: "site-wordpress-page", title: "Créer une nouvelle page WordPress, la générer avec l’IA et publier le brouillon",
    keywords: ["WordPress", "créer une page", "nouvelle page", "ajouter une page", "générer une page", "génération de page WordPress", "crédits IA", "brouillon WordPress", "API WordPress", "publier une page"],
    content: `Dans Outils Premium → [Site Web](/dashboard/sites), ouvrez le WordPress connecté. Choisissez Pages → « Nouvelle page ». Vous pouvez aussi écrire « Crée une page “Tarifs” » dans « Modifier avec l’IA » depuis une page pour préremplir le formulaire. Cette action demande les droits de création de pages dans WordPress.
Saisissez un titre de 180 caractères maximum. Vous pouvez rédiger la page à la main gratuitement, même sans crédits. Pour demander un texte à l’IA, précisez si besoin le public, la prestation, la zone et l’action attendue dans « Consignes pour l’IA ». Vérifiez les informations de votre entreprise dans Personnaliser. Cliquez sur « Générer avec l’IA ». La génération coûte 200 crédits IA sur le solde iNrStudio, hors accès illimité. À ce stade, le texte reste dans iNrCy.
Relisez le titre, le contenu obligatoire (20 000 caractères maximum) et l’extrait facultatif (500 maximum). Utilisez du texte simple sans HTML, crochets ni chevrons. Insérez une ligne vide entre deux paragraphes. Cliquez sur « Intertitre » pour transformer la ligne en titre ou la remettre en texte simple. « Aperçu » montre le texte avant envoi. Revenez dans « Modifier » pour le corriger. « Revenir au texte précédent » rétablit la version antérieure sans annuler les crédits utilisés.
Cliquez sur « Créer le brouillon WordPress ». La page reste privée. Vous pouvez l’ouvrir dans « Modifier » et enregistrer vos dernières corrections. Pour la rendre publique, il faut disposer des droits de publication. Après avoir enregistré les changements, choisissez « Publier sur WordPress », vérifiez le titre et le site puis confirmez. La création du brouillon et la publication n’ajoutent aucun coût IA.
La commande « Supprime cette page » dans « Modifier avec l’IA » ouvre une demande de confirmation pour la page actuelle. Si l’envoi reste incertain, vérifiez la liste des pages et des brouillons dans WordPress avant de recommencer.`,
    sourceFiles: ["app/dashboard/sites/WordPressManagement.tsx", "app/dashboard/sites/WordPressNewPage.tsx", "app/api/sites/wordpress/pages/route.ts", "app/api/sites/wordpress/pages/trash/route.ts", "lib/sites/wordpressPageTrash.ts", "app/api/sites/wordpress/content/[kind]/[id]/route.ts", "lib/sites/wordpressPageAi.ts", "lib/sites/wordpressPageReceipt.ts", "lib/sites/wordpressContent.ts", "lib/sites/siteCreditPricing.ts", "lib/sites/siteEditAllowance.ts", "messages/fr-FR/dashboard.json"],
  },
  {
    id: "site-wordpress-edit", title: "WordPress : modifier dans l’aperçu, proposer avec l’IA et publier",
    keywords: ["WordPress", "modifier une page", "aperçu WordPress", "zoom de l’aperçu", "dézoomer", "clic sur texte", "édition manuelle", "Gutenberg", "Elementor", "extension iNrCy", "design du site", "chevauchement", "espace sous le bloc", "style du bloc", "retouche IA", "avant après", "publier sur WordPress", "historique des modifications"],
    content: `Dans [Site Web](/dashboard/sites), ouvrez « Modifier » sur une page ou un article WordPress. L’aperçu du thème désactive les scripts interactifs. Pour un brouillon ou une page publique inaccessible, utilisez l’aperçu simplifié.
Sur ordinateur, − et + règlent le zoom de 50 % à 125 %. Cliquez sur le pourcentage pour revenir à 100 %. Le badge « E » désigne Elementor. Avec la version 1.3.0, recherchez un texte par type de widget et par numéro de ligne. Pour modifier la deuxième question d’un accordéon, choisissez « Accordéon 2 · Titre ».
Cliquez sur un texte encadré ou sur « Choisir un élément ». Selon le bloc, modifiez le texte, la couleur, le lien ou le texte alternatif de l’image. Vous pouvez ajouter, déplacer ou supprimer un bloc compatible et choisir son parent. Les contenus dynamiques, les zones du thème et les éléments verrouillés restent dans WordPress.
Enregistrez le titre et l’extrait WordPress séparément des widgets Elementor. Pour Gutenberg, vérifiez notamment les titres, les textes alternatifs et les liens internes proposés sur les blocs compatibles.
Sur une page Elementor publiée, cliquez sur le titre puis « Espace sous le bloc » ou « Éviter le chevauchement ». Dans « Style du bloc », réglez couleurs, police, taille, alignement et interligne. Comparez ordinateur et mobile avant « Appliquer sur WordPress ». Le dernier réglage peut être annulé.
Dans « Design », comparez ordinateur et mobile. Ajustez palette, titres, espacements et boutons ou demandez une suggestion IA. Confirmez « Cette page » ou « Tout le site ». Le style global requiert les droits sur le thème. Le rendu dépend du thème et du constructeur, notamment Divi, WPBakery, Beaver Builder ou Bricks. Leurs modèles et widgets propriétaires restent dans WordPress. Vous pouvez rétablir le style précédent.
L’édition manuelle est gratuite. Pour une retouche IA, sélectionnez un bloc, cliquez sur « Modifier avec l’IA » puis écrivez ou dictez votre consigne. Si deux textes se superposent, citez le titre entre guillemets. Une retouche IA coûte 10 crédits iNrStudio, hors accès illimité.
La proposition seule laisse WordPress intact. Comparez les versions dans « Avant / après », cochez « J’ai vérifié les changements proposés. » puis confirmez « Publier sur WordPress » ou « Enregistrer le brouillon » selon le statut. Consultez l’Historique après une réponse incertaine. Appliquer ou restaurer une proposition ne coûte aucun crédit supplémentaire.`,
    sourceFiles: ["app/dashboard/sites/WordPressWidgetList.tsx", "app/dashboard/sites/WordPressSpacing.tsx", "lib/sites/wordpressWidgetSettings.ts", "lib/sites/wordpressWidgetAi.ts", "lib/sites/wordpressAppearanceAi.ts", "lib/sites/wordpressSpacingAi.ts", "app/dashboard/sites/WordPressManagement.tsx", "app/dashboard/sites/wordPressReads.ts", "app/dashboard/sites/wordPressListSummaries.ts", "app/dashboard/sites/WordPressCanvas.tsx", "app/dashboard/sites/WordPressDictation.tsx", "lib/sites/wordpressBlocks.ts", "lib/sites/wordpressBlockMap.ts", "lib/sites/wordpressRequestedBlockChanges.ts", "app/dashboard/sites/WordPressCompanionSetup.tsx", "app/dashboard/sites/WordPressDesign.tsx", "lib/sites/wordpressDesign.ts", "lib/sites/wordpressDesignServer.ts", "app/api/sites/wordpress/design/route.ts", "lib/sites/wordpressCompanion.ts", "lib/sites/wordpressElementor.ts", "app/dashboard/sites/wordPressText.ts", "lib/sites/wordpressPreview.ts", "lib/sites/wordpressPreviewDocument.ts", "lib/sites/wordpressContent.ts", "lib/sites/siteImprovementAi.ts", "lib/sites/wordpressBlockAlignment.ts", "lib/sites/changeActions.ts", "app/api/sites/wordpress/proposals/route.ts", "messages/fr-FR/dashboard.json", "lib/sites/siteCreditPricing.ts", "app/api/sites/wordpress/content/[kind]/[id]/route.ts"],
  },
  {
    id: "site-wordpress-seo", title: "WordPress : audit SEO, expression cible et aperçu Google",
    keywords: ["WordPress", "optimiser", "audit SEO", "note SEO", "score SEO", "note inchangée", "cohérence du sujet", "80/100", "référencement", "titre SEO", "meta description", "H1", "alt", "expression cible", "aperçu Google", "balises", "hiérarchie des titres"],
    content: `Dans [Site Web](/dashboard/sites) → WordPress → Pages ou Articles, « Optimiser » ouvre l’audit gratuit sur 100. L’éditeur affiche la dernière note vérifiée ou un tiret.
« Bilan du site » compare les pages et articles, signale les doublons et les liens à vérifier. Seuls les contenus publics vérifiés comptent dans la moyenne. Relisez et validez les corrections gratuites de titres, textes alternatifs et liens compatibles.
« À améliorer » liste les alertes, « Tous les contrôles » inclut les points conformes et « Détails » explique les notes. Conservez noindex pendant la préparation. La note ne mesure ni vitesse réelle ni position Google. « Cohérence des intertitres » signale certains métiers hors sujet dans les H2 et H3 en français ou anglais. Utilisez « Corriger les intertitres » si le texte est modifiable. Même à 100/100, vérifiez l’aperçu.
Si la note reste à 80/100, vérifiez le critère en défaut. Pour « Cohérence du sujet », comparez les mots du titre et du H1 avec le texte principal. L’expression cible guide les suggestions sans changer la note à elle seule.
« Optimiser le SEO » prépare une proposition IA pour 30 crédits iNrStudio par page, hors accès illimité. Avec l’extension et les droits nécessaires, iNrCy cible les balises à améliorer ou retravaille les textes modifiables.
Rank Math est facultatif. Sur une page ou un article public sans extension SEO, iNrCy Site Companion peut gérer le titre si le thème le permet et ajouter une description manquante. Si Rank Math est actif, iNrCy utilise les champs autorisés. Modifiez les autres réglages dans WordPress.
Suivez le pourcentage à l’écran. Comparez les textes avant et après et la « Note estimée avant publication ». Confirmez « Enregistrer dans WordPress » ou « Enregistrer dans Rank Math » selon le site. iNrCy relit la page publique pour recalculer la note.
« Aucun gain mesurable sur les textes modifiables » signifie que la page reste inchangée et qu’aucun crédit n’est débité. « Revoir la description », si disponible, propose un texte gratuit à ajuster. L’extrait WordPress et la méta-description sont distincts. Dans « Google », copiez le texte pour votre extension SEO.
En cas de doute sur l’enregistrement, « Recharger les données WordPress » relit la page et abandonne le brouillon local. Si la note reste inchangée, vérifiez les contrôles restants et le cache WordPress, puis cliquez sur « Relancer l’analyse ». Google peut afficher un autre texte.`,
    sourceFiles: ["lib/sites/wordpressHeadingRelevance.ts", "app/dashboard/sites/WordPressSiteOverview.tsx", "app/dashboard/sites/wordPressSitePlan.ts", "lib/sites/wordpressSiteActions.ts", "lib/sites/wordpressSiteOverview.ts", "app/api/sites/wordpress/overview/route.ts", "app/dashboard/sites/WordPressManagement.tsx", "app/dashboard/sites/WordPressSeo.tsx", "app/dashboard/sites/WordPressSeoOptimization.tsx", "app/dashboard/sites/wordPressSeoOptimizationCopy.ts", "app/dashboard/sites/wordPressSeoSnippet.ts", "app/dashboard/sites/wordPressSeoCopy.ts", "app/dashboard/sites/WordPressRankMath.tsx", "app/dashboard/sites/wordPressRankMathCopy.ts", "lib/sites/wordpressSeo.ts", "lib/sites/wordpressRankMath.ts", "lib/sites/wordpressRankMathTargets.ts", "lib/sites/wordpressContent.ts", "app/dashboard/sites/WordPressCompanionSetup.tsx", "app/dashboard/sites/wordPressElementorCopy.ts", "app/dashboard/sites/sitePreview.ts", "app/api/sites/wordpress/rank-math/route.ts", "lib/sites/wordpressPreview.ts", "app/api/sites/wordpress/content/[kind]/[id]/audit/route.ts", "app/api/sites/wordpress/content/[kind]/seo-scores/route.ts", "app/dashboard/sites/wordPressSeoScores.ts", "app/dashboard/sites/wordPressReads.ts", "app/dashboard/sites/wordPressListSummaries.ts", "app/dashboard/sites/siteConnectionClient.ts", "lib/browserAccountCache.ts", "lib/sites/wordpressSeoInspection.ts", "lib/sites/siteImprovementAi.ts", "lib/sites/seoPageQuality.ts", "lib/sites/wordpressPreviewDocument.ts", "app/dashboard/sites/wordPressSeoQuality.ts", "lib/sites/siteCreditPricing.ts", "lib/sites/wordpressSeoOptimization.ts", "app/api/sites/wordpress/proposals/route.ts", "messages/fr-FR/dashboard.json"],
  },
  {
    id: "site-generated-seo", title: "Optimiser le référencement du site iNrCy généré",
    keywords: ["site généré", "optimiser SEO", "balises", "Google", "H1", "titre", "description", "texte alternatif", "indexation"],
    content: `Dans [Site Web](/dashboard/sites) avec Premium, cliquez sur « Optimiser SEO » sur le brouillon ou dans l’aperçu. Depuis le brouillon, l’audit vous dirige vers la page la moins bien notée quand des points restent à améliorer. La moyenne s’affiche lorsque toutes les pages sont évaluables. Pour obtenir 100/100, chaque page doit atteindre 100 sans alerte sur les critères notés. Choisissez une page puis « Audit », « Balises Google », « Titres » ou « Images ».
L’audit gratuit distingue contrôles techniques et contenu. Le vert indique un résultat satisfaisant, l’orange un point à améliorer, le rouge un défaut et le gris une analyse partielle. Vérifiez les intertitres vagues ou en double, le rapport entre le texte et les balises, les répétitions, les descriptions d’images, les liens, la langue et l’adresse canonique. L’audit compare aussi les pages du projet. Il ne prédit ni le classement Google ni la vitesse réelle. L’indexation est présentée séparément et le noindex du brouillon est conservé.
Sur une recommandation compatible, « Optimiser avec l’IA » traite le point indiqué dans le brouillon pour 30 crédits IA sur le solde iNrStudio, hors accès illimité. Si le titre SEO ou la méta-description correspond mal aux paragraphes, iNrCy teste jusqu’à trois variantes sur le rendu. Il en retient une si elle corrige l’alerte et relève la note sans dégrader les autres contrôles notés. Si aucune ne convient, précisez le sujet dans le texte de la page. Les liens, le domaine et l’indexation demandent une intervention manuelle. L’IA peut reformuler une description d’image existante. Vérifiez les photos partagées entre plusieurs pages.
Réglez le titre SEO (70 caractères maximum) et la méta-description (170 maximum). L’aperçu simule leur présentation dans Google. Essayez « Suggestion gratuite » si disponible. Comparez les notes avant et après puis enregistrez le brouillon. Une suggestion peut être indisponible si le contenu ne permet pas de faire mieux. Vous pouvez aussi préciser l’expression cible et demander à l’IA de retravailler ces deux balises.
Le H1 est le titre visible. Pour corriger vous-même un problème signalé, ouvrez la section ou l’image concernée. Décrivez le contenu de la photo au lieu de recopier son nom de fichier. Relisez le résultat, puis publiez pour rendre les changements visibles. L’adresse technique reste hors indexation. L’audit ne nécessite aucune connexion Analytics ou Search Console.`,
    sourceFiles: ["app/dashboard/sites/GeneratedSiteSeo.tsx","app/dashboard/sites/generatedSiteSeoCopy.ts","app/dashboard/sites/SiteFullPreview.tsx","app/dashboard/sites/SiteQuickCreate.tsx","lib/sites/generatedSiteSeo.ts","lib/sites/generatedSeoCorrections.ts","lib/sites/siteRefinement.ts","lib/sites/siteGenerationMultimodel.ts","lib/sites/siteStaticRenderer.ts","lib/sites/seoPageQuality.ts","lib/sites/siteCreditPricing.ts"],
  },
  {
    id: "site-domain-transfer", title: "Transférer un domaine existant vers OVHcloud",
    keywords: ["transférer", "transfert", "OVHcloud", "code AUTH/INFO", "EPP", "changer de prestataire"],
    content: `Site Web est disponible avec Premium. Pour utiliser votre domaine avec un site généré, vous pouvez conserver votre prestataire et raccorder le domaine par DNS. Le transfert vers OVHcloud est facultatif. Saisissez votre code AUTH/INFO ou EPP uniquement chez OVHcloud. Ne le communiquez jamais dans iNrCy ni dans la conversation.
Dans Site Web → Domaine et mise en ligne, choisissez « Préparer le transfert ». Indiquez le domaine enregistré sans www ni sous-domaine. Sauvegardez la zone DNS et vérifiez que les serveurs DNS et les services de messagerie resteront actifs. Déverrouillez le domaine chez votre prestataire actuel et obtenez votre code.
« Ouvrir le transfert chez OVHcloud » vous dirige vers le prestataire. Vérifiez le prix et réglez les frais éventuels dans votre propre compte OVHcloud. Suivez la demande dans « Opérations en cours ». Si votre code est refusé, corrigez la demande existante. Après confirmation du transfert, revenez dans iNrCy pour raccorder le domaine existant.
« J’ai fait la demande » mémorise une étape sur cet appareil. Effacer ce suivi local n’annule aucune opération chez OVHcloud. Seul le prestataire confirme le transfert.`,
    sourceFiles: ["app/dashboard/sites/DomainSelection.tsx", "app/dashboard/sites/domainTransferGuide.ts", "messages/fr-FR/dashboard.json"],
  },
  {
    id: "site-domain-existing", title: "Raccorder un domaine existant et vérifier les DNS",
    keywords: ["domaine existant", "raccorder", "connexion", "DNS", "TXT", "AAAA", "propagation", "HTTPS", "certificat"],
    content: `Site Web est disponible avec Premium. Dans Site Web → Domaine et mise en ligne, choisissez « Domaine existant », indiquez le nom exact, puis sélectionnez « Préparer le raccordement » sous « Conserver mon prestataire ». Aucun achat ni transfert ne sont nécessaires. Le propriétaire du compte peut lancer le raccordement s’il est activé pour ce site. L’adresse technique reste hors indexation. Pour un établissement de démonstration, seul le domaine prévu pour le test est autorisé.
Dans la zone DNS active, ajoutez le TXT de vérification fourni par iNrCy. Si le prestataire complète le nom avec votre domaine, saisissez uniquement le préfixe. Conservez ce TXT et attendez la propagation. Vérifiez à nouveau.
Suivez les entrées affichées pour ce nom. Modifiez uniquement les adresses web A et AAAA indiquées, en vérifiant les anciennes adresses et tout CNAME en conflit. Conservez les enregistrements de messagerie MX, SPF, DKIM et DMARC. Ne modifiez pas les autres sous-domaines.
Attendez la vérification DNS et HTTPS puis la confirmation de la mise en ligne. Tant que l’état reste en attente, reprenez la même demande. Si « Annuler ce raccordement » est proposé, cette action laisse les réglages DNS chez votre prestataire.`,
    sourceFiles: ["app/dashboard/sites/DomainSelection.tsx", "app/dashboard/sites/SiteDomainLaunchStatus.tsx", "lib/sites/siteStaticDomains.ts", "lib/sites/sitePilotDemo.ts", "lib/sites/siteProfessionalDomains.ts", "messages/fr-FR/dashboard.json"],
  },
  {
    id: "site-domain-included", title: "Nom de domaine, disponibilité, achat et prochaine mensualité",
    keywords: ["nom de domaine", "disponibilité", "achat", "titulaire", "devis", "renouvellement", "mensualité", "commande OVHcloud"],
    content: `Site Web est disponible avec Premium. Dans Site Web → Domaine et mise en ligne, vérifiez la disponibilité d’un nom neuf. Enregistrer le choix dans le brouillon ne réserve rien. Quand l’achat est activé pour votre compte, iNrCy est titulaire du nouveau domaine et le gère pour votre site pendant un an. Le propriétaire du compte doit disposer d’un abonnement mensuel éligible.
Si les suggestions IA sont disponibles, le propriétaire peut demander trois idées de noms. Chaque nouvelle série consomme une unité du quota de texte IA, sauf pour le pilote admin. Vérifiez ensuite la disponibilité du nom choisi. Les suggestions ne déclenchent aucune commande.
Dans « Confirmer le domaine », relisez le nom exact, le total TTC et la date de la prochaine mensualité. Cochez la case d’accord, puis choisissez « Commander et ajouter à ma prochaine mensualité ». Votre confirmation déclenche la commande. Après livraison vérifiée, le total TTC du devis est ajouté une seule fois à cette échéance. Si les conditions changent, relisez le nouveau devis avant de confirmer.
Les noms standard .fr, .com, .net et .org sont proposés selon les tarifs et plafonds configurés, dans la limite de 30 € HT à l’enregistrement et au renouvellement. Les noms premium et les options sont exclus. Le renouvellement est manuel et son prix futur reste à confirmer. Si le raccordement perd ses réglages DNS, corrigez-les puis reprenez la même mise en ligne.
« Commande en cours » indique une demande enregistrée. L’état est actualisé chaque minute sur le panneau actif et au retour au premier plan. Vérifiez la commande existante sans en créer une autre. L’équipe iNrCy reçoit un avis de commande et intervient si OVHcloud demande une validation du paiement. Avec « Accord enregistré · Commande à reprendre », relisez le montant et la date. « Commander et ajouter à ma prochaine mensualité » peut encore envoyer la commande approuvée au prestataire. Vous pouvez l’annuler tant qu’elle n’a pas été envoyée. Après confirmation, vérifiez le raccordement DNS et HTTPS avant la mise en ligne.`,
    sourceFiles: ["app/dashboard/sites/DomainRegistrationPanel.tsx","app/dashboard/sites/DomainSelection.tsx","app/dashboard/sites/domainRegistrationClient.ts","app/api/sites/direct/domains/registration/route.ts","lib/sites/domainRegistrationService.ts","lib/sites/domainRegistrationOperator.ts","lib/sites/domainOrderAlert.ts","lib/sites/domainOrderNotices.ts","app/api/cron/sites-direct/route.ts","lib/sites/domainRegistrationPolicy.ts","lib/sites/domainRegistrationBilling.ts","lib/sites/domainRegistrationStore.ts","lib/sites/sitePageSubscription.ts","lib/sites/siteProfessionalDomains.ts","lib/sites/domainSuggestions.ts","lib/sites/domainSuggestionQuota.ts","messages/fr-FR/dashboard.json"],
  },
  {
    id: "agent-media-engines",
    title: "Médias : moteurs iNrAgent et secours techniques",
    keywords: ["inragent", "agent", "moteurs", "secours", "erreur", "génération", "image", "vidéo", "supprimer partout", "canaux", "HeyGen", "modération"],
    content: `Banque iNrCy propose un visuel de stock. Médiathèque s’inspire de vos photos et vidéos. Analyse et rédaction coûtent des crédits. iNrAgent choisit le moteur iNrStudio selon le format, la durée, les références, les droits et le budget. Le 1080p automatique est possible sans surcoût. Une reprise conserve le moteur. HeyGen standard reste exclu des nouveaux choix automatiques. Avatar Cinematic est indisponible.
iNr’Agent demande des médias sans texte, avec message en légende. Vos réglages pilotent logo et voix off.
Pour un groupe, autorisez Google Veo Lite dans Réglages → Références. Les autorisations HeyGen servent aux reprises. Pour une personne, l’autorisation générale suffit.
Après une panne confirmée, un moteur compatible peut prendre le relais à devis et références constants. Si la voix off échoue avant rendu, la vidéo peut sortir sans voix sur les mêmes canaux. Image de secours sur devis par format natif requis. YouTube exige et conserve sa vidéo en régénération.
« Ajouter » conserve l’existant. « Remplacer » change le média ciblé. Pour un Reel photo, ajoutez les photos avant le format. Vérifiez le motif des canaux ignorés. Choisissez « Supprimer de ce canal » ou confirmez « Supprimer partout » pour cette publication. Enregistrez la programmation.
Si la publication a changé, rouvrez-la. Sous 15 min, utilisez Médias → « Récupérer les médias créés » si proposé, sinon la médiathèque sans relancer la génération.
Les voix HeyGen sont reprises jusqu’à 20 minutes, sans recréation. Chaque rendu accepté est suivi par identifiant, sans nouvelle commande. Un refus de modération, une autorisation manquante ou un résultat facturable incertain ne déclenche pas de nouvelle génération payante. Vérifiez le motif de la carte « Bloquée ». Un délai de rédaction dépassé laisse les médias disponibles. Le Studio indique le moteur de secours.
Une erreur temporaire permet une reprise limitée. Vérifiez droits, réglages ou modération. Seules les reprises prévues sont annoncées. Les images enregistrées sont récupérées pour le même brief sans génération ni nouveau débit. Un ancien échec de placement du logo sans média récupérable permet une reprise bornée. Certaines préparations d’image en échec sont relancées une seule fois si elles sont futures, non validées et avec l’automatisation activée. Il n’y a pas de remise à zéro répétée. Une consommation à réconcilier demande l’assistance, sans recharge ni reprise automatique. Cela n’autorise ni validation ni publication.`,
    sourceFiles: ["lib/aiMediaGenerationServer.ts", "lib/inrAgentMediaFallback.ts", "lib/inrAgentPublicationMediaMix.ts", "app/dashboard/agent/_components/AgentPublicationMediaMix.tsx", "lib/inrAgentPreviousMediaJob.ts", "lib/inrAgentMediaLegacyFingerprint.ts", "lib/inrAgentActions.ts", "lib/inrAgentEditorialPlanServer.ts", "lib/inrAgentEditorialRetryPolicy.ts", "app/dashboard/agent/AgentClient.tsx", "app/dashboard/agent/_lib/agent.utils.ts", "lib/publicationMediaApplication.ts", "app/dashboard/agent/_lib/agent.schedule.ts", "app/api/agent/actions/route.ts", "messages/fr-FR/agent.json", "lib/aiMediaNarration.ts", "lib/aiMediaGenerationPublicErrors.ts", "lib/aiMediaFreeGenerationPrompt.ts", "lib/aiVideoProviderGoogleVeo.ts", "lib/aiVideoProviderKling.ts", "lib/inrAgentMediaEngines.ts", "lib/inrAgentMediaGeneration.ts", "lib/inrAgentMediaCheckpoint.ts", "lib/aiMediaImageFallback.ts", "lib/aiMediaVideoFallback.ts", "lib/inrAgentPublicationFailureMessage.ts", "app/api/agent/actions/prepare-publish/route.ts", "app/api/agent/actions/regenerate-channel/route.ts"],
  },
  {
    id: "booster",
    title: "Booster : créer, publier ou programmer un contenu",
    keywords: ["booster", "publier", "publication", "programmer", "réseaux", "contenus", "brouillon", "tiktok", "musique", "stories", "reel"],
    content: `Découverte bloque IA et publication. ${productNavigationSummary("publish", false)} Préparation → Idée → Contenus → Médias → Validation → Bilan. Manuel saute Idée.
1. Choisissez les canaux puis Automatique ou Manuel et Continuer. Canal indisponible → Mes canaux. Google Business doit être validé ; reconnecter seulement si l’accès le demande.
2. Auto → Idée, références, « ✨ Générer avec iNrCy ». Sur mobile, après une coupure, gardez Booster ouvert et reconnectez-vous sans relancer l’IA. Réessayez si la récupération échoue. Manuel → Contenus (titre, texte, hashtags, CTA). « Ajuster la génération » → consigne et canaux → « Adapter les contenus ». Autres canaux et médias conservés. Annuler ne change rien.
« Insérer un lien » (cliquable selon réseau). Aa règle police/taille du site. « Listes et symboles » ajoute puces et tirets.
3. Médias → importer, Médiathèque ou iNrStudio. « Modifier » utilise l’IA image, « Retoucher » est manuel. Stories de 4 s/photo, Reel de 3 s/photo. Reprise avec musique et Stories validées conservées.
4. Validation → canaux à gauche, aperçu à droite. Cliquez sur l’alerte ou le refus. Raccourcissez le texte signalé. Vérifiez médias, miniatures, tableau Pinterest, mode Threads et formats Facebook/Instagram. Story/Reel 9:16 plein écran, sinon « Image entière » ou « Recadrer en plein écran » (bords coupés, fil inchangé). Story/Reel photo → Auto (30 pistes iNrCy), piste ou Aucune. Epidemic Sound visible, écoute et usage Premium après accord. Son vidéo conservé. TikTok gère la musique photo.
Sans vidéo, YouTube est ignoré avant envoi. Les autres canaux prêts restent disponibles. « Publier » → « Confirmer la publication ? » → « Publier ». Une durée en vérification peut encore bloquer la vidéo. Validez TikTok si demandé. « 🕒 Programmer » → dates par canal, fuseau affiché, heures ambiguës ou inexistantes refusées.
5. Bilan par canal et format. « J’ai résolu le problème, réessayer » reprend les seuls échecs confirmés. Quota Facebook ? Attendez au moins 15 min et vérifiez la Page. Identité → profil gestionnaire. Instagram restreint → Statut du compte. Session expirée → reconnectez le compte. « Enregistrer le brouillon publication » → Brouillons.
Reprise partielle à choix identiques vérifiés, sinon Planning. Adaptations même écran fermé. Médias programmés protégés. Planning manuel en Basique hors automatisation IA. Studio gratuit à ouvrir. Import, retouche manuelle et texte sans crédits IA.`,
    sourceFiles: ["lib/publicationScheduleTime.ts", "lib/publicationScheduleBatch.ts", "lib/publicationScheduleBatchProof.ts", "lib/publicationScheduleBatchServer.ts", "app/api/agent/scheduled-actions/verify-batch/route.ts", "lib/boosterScheduleClient.ts", "app/dashboard/_components/PublishScheduleModal.tsx", "app/dashboard/booster/publier/publicationSubmission.ts", "lib/scheduledPublicationMediaRevision.ts", "app/api/agent/scheduled-actions/[id]/route.ts", "lib/inrAssistantPublicationTools.ts", "lib/inrAssistantScheduledPublicationTools.ts", "lib/inrAssistantScheduledPublicationEdit.ts", "lib/productNavigation.ts", "app/api/booster/connected-channels/route.ts", "lib/googleBusinessPublicationGate.ts",
      "app/dashboard/booster/publier/useBoosterGeneration.ts",
      "lib/boosterGenerationRecoveryClient.ts",
      "lib/boosterPublicationTextLimits.ts", "lib/facebookPageQuota.ts", "lib/metaGraphErrorClassification.ts",
      "lib/boosterWorkspaceVideoDuration.ts",
      "app/dashboard/_components/dashboardMobileMenuModel.ts",
      "app/dashboard/booster/publier/PublishModal.tsx",
      "app/dashboard/booster/publier/components/publishWizard.ts",
      "app/dashboard/booster/publier/components/PublishCreationModePanel.tsx",
      "app/dashboard/booster/publier/components/PublishContentAdjustmentModal.tsx",
      "lib/boosterContentAdjustment.ts",
      "app/dashboard/booster/publier/components/PublishFinalReviewModal.tsx",
      "app/dashboard/booster/publier/components/PublishFooterActions.tsx",
      "app/dashboard/booster/publier/components/PublishContentEditorPanel.tsx",
      "app/dashboard/booster/publier/components/RichSiteContentEditor.tsx", "app/dashboard/_components/EditorFontControls.tsx", "app/dashboard/_components/EditorLinkDialog.tsx", "lib/boosterContentLinks.ts", "lib/boosterFormatting.ts",
      "app/dashboard/booster/publier/components/PublishMediaPoolPanel.tsx",
      "app/dashboard/booster/publier/components/PublishValidationChannelOptions.tsx",
      "app/dashboard/booster/publier/components/PublishValidationBoard.tsx",
      "app/dashboard/_components/MediaSoundtrackSelector.tsx", "lib/boosterSoundtracks.ts",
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
    id: "music-catalog",
    title: "Musique des Stories, Reels et vidéos iNrStudio avec iNrCy ou Epidemic Sound",
    keywords: ["musique", "musiques", "catalogue musical", "bande-son", "piste", "morceau", "artiste", "écouter", "préécoute", "epidemic sound", "licence musicale", "musique story", "musique reel", "musique iNrAgent"],
    content: `Dans [Studio](/dashboard/generer-media), choisissez Vidéo puis « Musiques ». Dans Booster → Publier → Validation ou dans une publication modifiable d’iNrAgent, ouvrez « Musique » sur Facebook ou Instagram. Choisissez séparément pour chaque canal. Le choix du canal vaut pour le Reel et toutes les Stories créés à partir de ses photos. Les vidéos importées gardent leur son. Une reprise verrouillée conserve la musique de la série.
Tous les packs incluent les 30 musiques iNrCy. « Auto » choisit uniquement dans le catalogue iNrCy. « Aucune » ou « Sans musique » désactive l’ajout. La préécoute ne lance ni génération ni publication.
Choisissez une piste avec +. Faites glisser le début bleu ou la fin orange ou saisissez un temps. La durée suit le média (30 s max). Comptez 3 s par photo en Reel, 4 s en Story. Si les deux sont cochés, le début est commun. En fin de piste, la musique reprend au début. Le brouillon conserve le choix. Si la piste est indisponible, réessayez ou changez de musique.
L’onglet « Sons iNrCy » s’ouvre par défaut en Basique et Standard, « Catalogue » en Premium. Changer d’onglet conserve le morceau choisi. Tous les comptes peuvent parcourir le catalogue Epidemic Sound. L’écoute et l’utilisation exigent un abonnement Premium actif, un accès Scale activé pour l’établissement et un accord individuel. L’essai interne permet uniquement d’écouter des extraits.
En mode Scale, si l’accord est demandé, ouvrez « Lire la licence » et « Confidentialité ». Vérifiez que votre activité et votre projet sont couverts. Le catalogue est destiné à vos propres vidéos, sous le seuil de chiffre d’affaires indiqué. Les agences et les campagnes pour des tiers sont exclues. Seul le professionnel peut cliquer sur « J’accepte la licence Epidemic Sound ». L’assistant ne donne jamais cet accord à sa place.
Recherchez un titre, un artiste ou un style. Choisissez un genre dans « Tous les genres » ou les suggestions. « Filtres » combine ambiance, tempo et voix. « Réinitialiser » efface la recherche et les filtres. « Afficher plus de morceaux » conserve vos critères. ▶ lance l’extrait, ■ l’arrête.
Dans la médiathèque, l’aperçu d’une vidéo Studio avec musique Epidemic Sound affiche les crédits du morceau. Le téléchargement porte sur la vidéo. La piste audio seule n’est pas proposée. L’archive ZIP de ces vidéos contient Credits-Epidemic-Sound.txt.`,
    sourceFiles: [
      "app/dashboard/_components/MediaFreeGenerator.tsx", "app/dashboard/_components/StudioMusicLibrary.tsx",
      "app/dashboard/_components/MediaSoundtrackSelector.tsx", "app/dashboard/_components/SoundtrackExplorer.tsx",
      "app/dashboard/agent/AgentClient.tsx", "app/dashboard/booster/publier/components/PublishValidationChannelOptions.tsx",
      "app/dashboard/mediatheque/MediaLibraryClient.tsx", "lib/mediaLibraryArchive.ts",
      "app/api/booster/soundtracks/route.ts", "app/api/booster/soundtracks/[id]/preview/route.ts",
      "lib/aiMediaGenerationSoundtracks.ts", "lib/boosterSoundtracks.ts", "lib/mediaSoundtrackSelection.ts",
      "lib/epidemicAccess.ts", "lib/epidemicSound.ts", "lib/epidemicAudio.ts",
      "messages/fr-FR/booster.json", "messages/fr-FR/media.json",
    ],
  },
  {
    id: "studio-create",
    title: "iNrStudio : générer une image ou une vidéo",
    keywords: ["studio", "inrstudio", "générer", "generation", "image", "vidéo", "prompt", "création", "paroles", "crédits", "voix", "vocal", "musiques", "narration", "sous-titres"],
    content: `Découverte sans IA/publication. [Studio](/dashboard/generer-media), moteurs disponibles ≤16 crédits/s ; plans Auto en Libre. Enregistrer garde le Studio ouvert. « Tous » élargit la sélection. Wan 3/MiniMax H3 retirés.
Brief vidéo/image 500/4 000 caractères hors paroles. Utiliser mon ADN coché ; sinon marque/logo sur demande. Consignes ET Interdictions intégrales, interdictions priment.
Image : bouton Textes. Vidéo : Voix/Script/Textes, trois onglets. Copie : 600 caractères max, haut/centre/bas, distincte des paroles/sous-titres.
Logo image : moteur IA, hors des cinq médias ; vidéo : local pour Booster/Agent, IA dans Studio sans surcouche. Coordonnées via Textes. Recraft : sans photo, retouche ni logo de référence.
Personnage/Décor/Produit requis, Inspiration facultative. Photo IA : Homme/Femme obligatoire, style ; Réelle : un vocal/personne. Auto/Exact/Sans paroles : choix explicite conservé, textes/vocaux gardés. Exact : locuteur/texte/ordre, ajouter/retirer. Sans paroles omet le dialogue. Cible incompatible bloquée.
Voix off IA : Femme/Homme, style ; un narrateur actif, voix off sans photo. Voix réelle : 3 vocaux max ; droits/import/enregistrement humains. Personnages : Wan 2.7/Kling Omni/HeyGen Avatar Cinematic ; Kling 5 à 10 s, un locuteur. Chatterbox hors moteur vidéo : 5–10 s.
Avatar Cinematic seul → photos d’origine, action native, 1–3 personnages/5 photos, 720p Story/Paysage, 5–15 s ; voix liées, sans voix off distincte. « i » : limites ; vérifier paroles/ressemblance/mouvement. Présentateur : reprises seules ; nouveau moteur requis. Badge : variante réelle.
Brouillon prioritaire. Voix off trop longue : une resynthèse supplémentaire, mêmes paroles/vocal ; jamais après erreur réseau/soumission incertaine ni substitution de voix. Sous-titres : durée mesurée, départ estimé, pas d’alignement mot à mot. « Musiques » → Aucune, Auto (30 iNrCy) ou piste (+). Début et fin liés. Epidemic Sound visible par tous, écoute/usage Premium sur accord humain. Essai interne limité aux extraits. ≈% vidéo estimés, sans délai garanti.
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
      "app/dashboard/_components/SoundtrackExplorer.tsx", "lib/epidemicAccess.ts",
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
Si votre consigne exige le logo et que le devis le signale absent ou illisible, vérifiez le logo de votre entreprise avant de relancer. Retirez la demande du brief si vous souhaitez créer sans logo.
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
    content: `Découverte : IA et publication verrouillées. ${productNavigationSummary("studio", false)} Trois onglets distincts pour générer, modifier et retoucher. « Enregistrer dans la Médiathèque » conserve la création et les réglages à l’écran. « Utiliser ce média » renvoie le résultat à l’outil d’origine. Sur mobile, les choisir dans le menu déroulant du haut.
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
Importer (icône + sur mobile) → « Choisir sur mon appareil ». Chaque fichier garde son nom. Les « Tags communs (facultatif) » s’appliquent au lot. Valider et vérifier le bilan. Une photo ou vidéo identique déjà importée avec ces tags peut être réutilisée.
Retrouver : recherche par titre, tag ou fichier ; filtres Type, Statut et Origine. Dans Origine, « Mes imports » affiche les fichiers importés et « Créations IA iNrCy » les générations validées. Choisir « Toutes » pour retrouver aussi les autres fichiers. Sur mobile, la recherche, l’icône Filtres et l’icône de sélection sont sur la même ligne ; Filtres déplie les critères secondaires.
Chaque ligne : case de sélection, miniature/aperçu, titre éditable avec son crayon, flèche « Afficher les détails », téléchargement puis suppression en dernier. Les détails contiennent tags éditables avec crayon, type, poids, format/durée et date. Cliquer sur la miniature pour agrandir/lire le média. Si « Optimiser » est proposé, il prépare une copie compatible ; vérifier le résultat.
Cocher les fichiers visibles ou « Tout sélectionner » / « Tout désélectionner ». « Télécharger la sélection » crée un ZIP. « Supprimer la sélection » exige confirmation. Un média programmé ou en diffusion bloque tout le lot, même après confirmation. Retirez-le de la publication, annulez la programmation ou attendez la fin de l’envoi. Une copie indépendante reste supprimable. Les publications déjà en ligne restent visibles.
Les crayons enregistrent les titres/tags de chaque média. Terminer l’édition avant de changer les filtres ; elle ne bloque pas la suppression confirmée. Les fichiers issus du Site Web présents dans la liste peuvent aussi être supprimés. Sur mobile, les détails sont repliés pour garder une ligne compacte.
Vidéo Studio avec Epidemic Sound → crédits musicaux dans l’aperçu et dans Credits-Epidemic-Sound.txt du ZIP. Seule la vidéo complète se télécharge.
Accès : Basique, Standard (essai inclus) et Premium ; fichiers privés du compte/établissement actif. Importer ou télécharger ne déclenche pas une génération IA.`,
    sourceFiles: ["app/dashboard/_hooks/useInrAssistantMediaLibraryCommands.ts", "lib/inrAssistantMediaLibraryTools.ts", "lib/inrAssistantMediaUiTools.ts", "lib/productNavigation.ts",
      "app/dashboard/mediatheque/page.tsx",
      "app/dashboard/mediatheque/MediaLibraryClient.tsx",
      "app/dashboard/mediatheque/MediaMetadataField.tsx",
      "lib/epidemicCredit.ts", "lib/mediaLibraryArchive.ts",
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
Compléter objectif, zone/audience, création, destination/suivi, budget/calendrier et ressources requises. Dans la création, « Lien de destination » règle l’URL HTTPS du bouton si disponible. La plateforme choisit la police et la taille. Si nécessaire, ajouter un média via « Générer » ou « Médiathèque ». « Enregistrer en brouillon » conserve la préparation ; ce n’est pas un lancement. Dossier trop lourd après réduction des historiques ? Raccourcir les consignes ou documents de référence. Éviter les analyses en boucle.
La dernière action dépend de la connexion, du canal, du format et de l’activation effective de la publication : « Lancer la campagne », « VALIDER », « VALIDER LE BROUILLON », ou création native en pause. Il faut revoir et autoriser le budget/diffusion, puis attendre la confirmation réelle. Ne pas promettre une diffusion si le résultat est un brouillon ou une campagne en pause.
Le raccourci « Voir les campagnes dans iNr’Send » ouvre [Campagnes ADS](/dashboard/mails?folder=campagnes-ads). Les restrictions live, comptes/pixels/identités et activations serveur ne sont pas déductibles du forfait seul : se fier au contrôle courant, sans demander de jeton ou secret au professionnel.`,
    sourceFiles: ["lib/productNavigation.ts",
      "app/api/ads/plan/route.ts",
      "lib/adsPlanPromptBudget.ts",
      "app/dashboard/ads/page.tsx",
      "app/dashboard/ads/AdsClient.tsx",
      "app/dashboard/_components/AdDestinationLinkControl.tsx", "app/dashboard/_components/EditorLinkDialog.tsx", "messages/fr-FR/booster.json",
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
    keywords: ["emailing", "mail", "campagne", "propulser", "fidéliser", "valoriser", "récolter", "offrir", "informer", "suivre", "enquêter", "newsletter", "destinataires", "lien cliquable", "police", "taille du texte"],
    content: `Découverte : IA et publication verrouillées. ${productNavigationSummary("campaigns", false)} Choisir ensuite le parcours ; accès Premium, pas Basique ni Standard/essai.
[Propulser](/dashboard/propulser) : Valoriser, Récolter ou Offrir, bouton « Lancer ». Accès directs : /dashboard/propulser?action=valorize ; /dashboard/propulser?action=reviews ; /dashboard/propulser?action=promo.
[Fidéliser](/dashboard/fideliser) : Informer, Suivre ou Enquêter, bouton « Envoyer » de la carte (il ouvre d’abord le modèle). Accès directs : /dashboard/fideliser?action=inform ; /dashboard/fideliser?action=thanks ; /dashboard/fideliser?action=satisfaction.
« Modèle dédié » → choisir un modèle. Pour « Sujet libre », remplir « Consigne » → « ✨ Générer avec iNrCy ». Relire et compléter Objet et Message. Joindre les pièces. « Enregistrer le brouillon » pour reprendre via « Brouillons ».
Le collage HTML conserve paragraphes, listes, styles compatibles et liens HTTP, HTTPS et mailto valides. « Listes et symboles » ajoute puces, tirets ou numéros aux lignes sélectionnées ou un signe au curseur. Message → sélectionner le texte → 🔗 ou Ctrl/Cmd+K. Vérifier « Adresse du lien » et « Texte à afficher » puis « Enregistrer ». Pour modifier ou supprimer le lien, cliquer dedans puis 🔗. Aa règle police et taille sur la sélection ou tout le message.
« Suivant » ouvre iNr’Send sans envoi. Choisir une boîte connectée. Vérifier les destinataires, y compris ceux préremplis, les doublons, l’objet, le message et les pièces.
Finalisation : « Envoyer » envoie réellement ; « Programmer » confie la date/heure à iNr’Agent. Respecter le fuseau affiché ; heure ambiguë/inexistante refusée. Faire confirmer puis annoncer le résultat vérifié. Brouillon/mise en file ne prouve pas la livraison.
Historique : [Propulsions dans iNr’Send](/dashboard/mails?folder=propulsions) et [Fidélisations dans iNr’Send](/dashboard/mails?folder=fidelisations). Les finalisations Informer/Suivre/Enquêter utilisent respectivement les dossiers informations/suivis/enquetes. Le header permet de passer de Propulser à Fidéliser et inversement.
Récurrence via [Agent Emailings](/dashboard/agent/campagnes-mails), Prospection / Fidélisation. Préparer un modèle n’active aucune automatisation.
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
      "app/dashboard/_components/CampaignInstruction.tsx",
      "app/dashboard/_components/RichMailEditor.tsx", "app/dashboard/_components/EditorLinkDialog.tsx", "app/dashboard/_components/EditorFontControls.tsx", "lib/mailRichText.ts", "lib/mailBody.ts",
      "app/dashboard/_hooks/useCampaignTemplateChoice.ts",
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
    id: "agent-daily-planning-option",
    title: "iNrAgent : publications par jour, horaires et option Premium à 10 € HT/mois",
    keywords: ["publications par jour", "1 fois", "2 fois", "3 fois", "trois publications", "deux publications", "horaires", "fréquence", "planning", "Premium", "10 euros", "option payante", "prorata", "arrêt option", "publication partielle", "avertissement"],
    content: `Dans [Publications](/dashboard/agent/publications) → Réglages, Planning présente « Publications par jour », « Jours de publication » et « Contenus préparés à l’avance ». Standard permet une publication par jour. Premium inclut une ou deux ; trois nécessitent l’option à 10 € HT/mois, réservée à Premium. Il n’existe pas d’option Standard.
La fréquence compte les jours : deux publications par jour sur trois jours donnent six publications par semaine. Ouvrez Planning et choisissez autant d’horaires distincts que de publications pour chaque jour ou date. Les heures locales ambiguës ou absentes sont refusées en manuel, sautées en récurrence. Tout nombre, créneau ou autre réglage modifié propose maintenant ou au prochain cycle. Les crédits et quotas mensuels restent applicables.
Dans le calendrier, vérifiez les avertissements avant l’échéance. Modifiez le texte ou le média du canal concerné puis validez à nouveau. Le contrôle laisse le contenu approuvé intact. Si l’historique indique une diffusion partielle, vérifiez le résultat sur chaque réseau avant de reprendre uniquement les envois en échec.
Dans le menu Publications par jour, « 3 fois — Ajouter l’option » ouvre le détail de l’option. Une option existante se gère dans ce même menu. Le titulaire d’un abonnement Stripe compatible vérifie les 10 € HT/mois, le montant immédiat taxes comprises et l’échéance avant de confirmer l’option payante. Une configuration incompatible est signalée sans modifier le contrat. Un paiement à finaliser ouvre la facture sécurisée Stripe ; vérifiez ensuite l’état. Le retour navigateur seul ne donne aucun droit : le serveur doit confirmer le paiement appliqué.
L’activation ne sélectionne pas trois, n’enregistre pas les réglages et ne lance aucun contenu. Choisissez ensuite trois et enregistrez pour appliquer maintenant ou au prochain cycle. Si le droit disparaît pendant l’édition, le brouillon trois reste visible comme option inactive ; choisissez une valeur autorisée. L’arrêt supprime les prochains suppléments sans remboursement automatique et conserve l’accès jusqu’à la fin payée, sous réserve d’un Premium actif. Un ancien item reste résiliable après expiration ou passage à Standard, sans permettre un nouvel achat Standard. L’Assistant ne souscrit ni ne résilie l’option.`,
    sourceFiles: ["app/dashboard/agent/AgentClient.tsx", "app/dashboard/agent/_components/AgentDailyOption.tsx", "app/dashboard/agent/_components/AgentPremiumFrequencySelect.tsx", "app/dashboard/agent/_components/AgentSchedulePopover.tsx", "app/dashboard/agent/_lib/agent.config.ts", "app/dashboard/agent/_lib/agent.settings.ts", "app/api/agent/settings/route.ts", "lib/inrAgentDailySchedule.ts", "lib/inrAgentMonthSchedule.ts", "lib/inrAgentEditorialPlanning.ts", "lib/inrAgentPublicationOptionAccessServer.ts", "lib/inrAssistantManagementTools.ts", "lib/inrAgentDailyOptionBilling.ts", "lib/inrAgentDailyOptionContracts.ts", "lib/inrAgentDailyOptionPayment.ts", "lib/inrAgentDailyOptionPrices.ts", "lib/aiUsageQuota.ts", "app/api/billing/inr-agent-daily-option/route.ts", "app/api/stripe/webhook/route.ts", "messages/fr-FR/agent.json"],
  },
  {
    id: "agents",
    title: "Agents IA : Publications, Emailings et Stats",
    keywords: ["agent", "agents", "automatisation", "automatique", "planning", "réglages", "contenu privilégié", "répartition", "pourcentages", "formats", "idées", "publications", "emailings", "stats", "bilan", "premium", "standard"],
    content: `[Publications](/dashboard/agent/publications), [Emailings](/dashboard/agent/campagnes-mails), [Stats](/dashboard/agent/stats). Standard et essai incluent Publications et Stats. Premium ajoute Emailings et Stats mails. Le chat ne lance aucune automatisation.
Basique → Booster → Planning → « Publications programmées » → modifier, annuler ou publier si éligible. Idées, Générer, Réglages et activation Agent sont exclus.
Pendant la synchronisation, Idées et Réglages en lecture seule. L’éclair vérifie les crédits et prépare sans diffuser. Calendrier → crayon ou Planning → Agir. Heures absentes ou ambiguës refusées, ignorées en récurrence.
Modifier contenu recharge textes et médias. Texte, médiathèque et retouche manuelle sans crédits IA. Devis Studio. Story/Reel photo → Musique par canal.
🔗 ajoute une URL ou un lien nommé par mail. Aa règle police et taille (mails et corps Site web).
« Ajouter » garde l’existant. « Remplacer » permet aussi de passer de vidéo à photo. Supprimer préserve la médiathèque. Vérifiez les canaux ignorés.
Avant de programmer, limitez X à 280 caractères pondérés, le titre Pinterest à 100 et la description à 800, hashtags compris. Légendes Instagram et TikTok limitées à 2 200, CTA inclus. Titre photo TikTok limité à 90. Remplacez l’image refusée (fil 4:5, Story/Reel 9:16) ou décochez le canal.
Modifier annule les envois validés. Revalidez aux dates conservées par canal. « À reprogrammer » exige de nouvelles dates. Conflit ? Actualisez. Reprenez les groupes restants à choix identiques. Reprogrammez après réabonnement.
Contenu privilégié répartit IA, Banque iNrCy et Médiathèque (imports). Sans média compatible, un secours IA utilise vos crédits même si les formats IA sont décochés, jamais en texte seul explicite. Références obligatoires et autorisations conservées. Personne avec produit → « 1 image IA » et deux références autorisées requises. Google Business accepte 30 s maximum.
Créneau ou délai (7, 15 jours ou 1 mois) maintenant ou au cycle suivant. Sans cycle, au lancement automatique. Seule une reprise réellement prévue est annoncée.
Date future bloquée ? Corrigez ou régénérez texte ou média puis « Remettre en attente de validation ». Complétez chaque canal avant de valider.
Validation manuelle par défaut. Dès Standard, « Publier sans validation préalable » selon quotas et crédits. Validez TikTok si demandé. Premium inclut 5 fois/semaine ou quotidien.
Emailings exige boîte et destinataires. Stats → Envoyer un bilan (PDF possible).`,
    sourceFiles: ["lib/publicationScheduleTime.ts", "lib/publicationScheduleBatch.ts", "lib/publicationScheduleBatchProof.ts", "lib/publicationScheduleBatchServer.ts", "app/api/agent/scheduled-actions/verify-batch/route.ts", "lib/inrAgentMonthSchedule.ts", "lib/inrAgentPublicationRevision.ts", "lib/inrAgentPublicationRevisionServer.ts", "lib/inrAgentRevisionExpiryServer.ts", "lib/inrAgentScheduleMutationServer.ts", "lib/inrAgentPublicationHistory.ts", "app/api/agent/actions/route.ts", "app/api/agent/actions/schedule/route.ts", "app/api/agent/scheduled-actions/[id]/route.ts", "app/api/cron/inr-agent-scheduled-actions/route.ts", "app/dashboard/agent/_lib/agent.schedule-items.ts", "lib/productNavigation.ts",
      "lib/inrAgentWorkspaces.ts",
      "lib/inrAgentEditorialChannelRequirements.ts", "lib/inrAgentEditorialManualReview.ts",
      "app/api/agent/actions/restoreEditorialPreparation.ts", "app/api/agent/actions/regenerate-channel/route.ts",
      "app/dashboard/_components/MediaSoundtrackSelector.tsx", "lib/boosterSoundtracks.ts",
      "lib/inrAgentDailySchedule.ts",
      "lib/inrAgentDailyOptionBilling.ts",
      "lib/inrAgentDailyOptionContracts.ts",
      "lib/inrAgentDailyOptionPayment.ts",
      "lib/inrAgentDailyOptionPrices.ts",
      "lib/aiUsageQuota.ts",
      "app/api/stripe/webhook/route.ts",
      "app/api/billing/inr-agent-daily-option/route.ts",
      "app/dashboard/agent/_components/AgentDailyOption.tsx",
      "app/dashboard/agent/_components/AgentPremiumFrequencySelect.tsx",
      "app/dashboard/agent/_components/AgentSchedulePopover.tsx",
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
      "lib/publicationMediaApplication.ts",
      "app/dashboard/agent/_lib/agent.publish-preview.ts",
      "lib/scheduledPublicationWorkspacePreview.ts",
      "app/dashboard/agent/_components/AgentWorkspaceHeader.tsx",
      "app/dashboard/agent/_hooks/useAgentRuntimeData.ts",
      "app/dashboard/agent/_hooks/useAgentAutomationController.ts",
      "app/dashboard/agent/_hooks/useAgentManualCredits.ts",
      "app/dashboard/agent/_components/AgentCampaignAccess.tsx",
      "app/dashboard/agent/_components/AgentCampaignEditors.tsx", "app/dashboard/_components/RichMailEditor.tsx", "app/dashboard/_components/VisiblePublicationLinkButton.tsx", "app/dashboard/_components/EditorFontControls.tsx",
      "lib/inrAgentPublicationMediaMix.ts", "app/dashboard/agent/_components/AgentPublicationMediaMix.tsx",
      "lib/inrAgentLibraryImages.ts", "lib/inrAgentLibraryResolution.ts", "lib/inrAgentExistingMediaResolution.ts", "lib/inrAgentLibraryVideo.ts", "lib/inrAgentLibraryVideoCapabilities.ts",
      "lib/inrAgentPublicationMediaSelection.ts", "lib/inrAgentPublicationMediaAnalysis.ts",
      "app/api/agent/actions/prepare-publish/route.ts",
      "lib/inrAgentScheduleService.ts", "lib/inrAgentScheduleTextValidation.ts",
      "lib/boosterPublicationTextLimits.ts", "lib/inrAgentSchedulePreflight.ts",
      "lib/inrAgentSchedulePreflight.ts", "lib/inrAgentGeneratedPublicationText.ts",
      "lib/inrAgentInstagramImagePreview.ts", "lib/inrAgentPublicationChannelSelectionServer.ts",
      "messages/fr-FR/agent.json",
    ],
  },
];
