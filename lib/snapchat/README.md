# Snapchat dans iNrCy

Avant l’ouverture publique, seul le compte principal d’un administrateur propriétaire vérifié par le serveur peut utiliser Snapchat. Les autres comptes, même Premium, voient « À venir ». Un compte secondaire ou un membre délégué ne peut pas hériter de ce droit. La déconnexion locale reste possible après un changement d’offre.

Après validation de Snap, définir `NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED=true` puis reconstruire l’application pour ouvrir le canal aux établissements Premium éligibles. Seule la valeur exacte `true` active cette ouverture.

## Préparer le profil public

L’intégration utilise la [Public Profile API de Snap](https://developers.snap.com/marketing-api/Public-Profile-API/GetStarted). Snap doit autoriser l’identifiant public du client OAuth. Son enregistrement dans Business Manager et la réception d’un message du robot d’assistance ne prouvent pas cette autorisation. Ne communiquer au support que l’identifiant public, le contact professionnel et le périmètre demandé.

| Paramètre | Valeur ou provenance |
| --- | --- |
| `SNAPCHAT_CLIENT_ID` | Identifiant du client Snap dans Business Manager |
| `SNAPCHAT_CLIENT_SECRET` | Secret privé de l’application, côté serveur |
| `SNAPCHAT_REDIRECT_URI` | `https://app.inrcy.com/api/integrations/snapchat/callback` |
| Permission OAuth | `snapchat-profile-api` |

La découverte des organisations est facultative et reste désactivée. Ne demander la permission marketing que si elle est réellement nécessaire et autorisée. Le parcours standard utilise le profil public de l’utilisateur connecté. Aucune campagne publicitaire n’est créée.

## Déploiement et recette

1. Vérifier les variables sur l’environnement visé, le chiffrement des identifiants serveur et la concordance exacte de l’origine et de l’URI OAuth. Les secrets ne figurent ni dans les journaux ni dans le code client.
2. Appliquer les migrations `20261213232850_premium_social_channels.sql` et `20261214010002_snapchat_oauth.sql` avec le processus habituel de livraison. Tester la sélection iNrAgent et le stockage des sessions sur une base de recette avant production.
3. Vérifier l’accès de l’établissement actif, la sélection du profil et le retour OAuth. Contrôler les droits de l’acteur et du compte sur chaque action, puis le droit du propriétaire à l’exécution des publications programmées.
4. Avec un profil de test autorisé, vérifier une Story avec une image, une Story vidéo et une vidéo Spotlight. Contrôler le cadrage vertical, la légende et les liens avant publication. Le nombre de médias par envoi est limité à un. Utiliser une vidéo MP4 de 5 à 300 secondes. Pour une vidéo avec lien ou légende incrustée, privilégier un cadrage vertical 9:16. La légende facultative de Story accepte une seule ligne de 250 caractères maximum, en alphabet latin, grec ou cyrillique, avec chiffres et ponctuation. La description d’un Spotlight accepte 160 caractères.
5. Contrôler l’historique, la programmation et les reprises. Ne jamais republier automatiquement une opération dont l’issue est inconnue. Un reçu de Story ne donne pas d’identifiant pour une suppression ou une mesure individuelle. Le connecteur exige un identifiant Spotlight confirmé et lié au profil actif avant suppression. Un Spotlight soumis reste en cours de modération. À l’ouverture de l’historique, iNr’Send consulte Snap en arrière-plan. Actualiser ensuite pour constater la publication (`LIVE`) ou le refus (`REJECTED`). En cas de délai, le reçu reste en attente sans nouvel envoi.
6. Contrôler le renouvellement des jetons, la révocation, le changement d’établissement et la perte d’accès pendant une programmation multicanal. Les autres destinations autorisées doivent rester indépendantes.

Les tests dans `tests/snapchat`, `tests/booster/premium-social-policy.test.mts` et `tests/stats/premium-social-*.test.mts` simulent les services ou utilisent une base locale. Pour les détails de publication, consulter la [gestion des contenus des profils publics](https://developers.snap.com/marketing-api/Public-Profile-API/ProfileAssetManagement).
