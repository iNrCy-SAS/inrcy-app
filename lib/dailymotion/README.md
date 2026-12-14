# Dailymotion et iNrCy Premium

## Connexion d’un professionnel

Le parcours utilise une [clé publique Dailymotion et le flux d’autorisation par code](https://developers.dailymotion.com/v0/docs/authenticate-using-authorization-codes) avec la permission `manage_videos`. Le [guide de migration](https://developers.dailymotion.com/docs/migrating-from-legacy-api-to-api-v2) indique que cette délégation à chaque professionnel reste sur l’API historique pendant la transition vers la v2.

La configuration côté serveur comprend les trois variables suivantes.

| Variable | Valeur |
| --- | --- |
| `DAILYMOTION_CLIENT_ID` | Identifiant de la clé publique créée dans Dailymotion Studio |
| `DAILYMOTION_CLIENT_SECRET` | Secret associé à cette clé |
| `DAILYMOTION_REDIRECT_URI` | URL exacte enregistrée chez Dailymotion, par exemple `https://app.inrcy.com/api/integrations/dailymotion/callback` |

En développement, une clé de test distincte peut cibler `http://localhost:3000/api/integrations/dailymotion/callback` si le fournisseur accepte cette URL. Le serveur compare l’origine à celle de la demande. Le secret partagé de chiffrement `INRCY_CREDENTIALS_SECRET` doit déjà être disponible. Les verrous distribués utilisent la configuration KV commune en production.

La migration locale `20261214120001_dailymotion_oauth.sql` crée une table privée réservée au serveur pour les défis OAuth à usage unique, valables 10 minutes. La migration commune des canaux Premium couvre la programmation et les statistiques. Les jetons chiffrés restent dans `integrations`, isolés par établissement.

- `GET /api/integrations/dailymotion/start` lance le consentement pour l’établissement actif.
- `GET /api/integrations/dailymotion/callback` valide l’acteur, l’établissement, l’origine, le cookie et l’état avant l’échange.
- `GET /api/integrations/dailymotion/status` donne le statut, le nom et le lien du profil.
- `POST /api/integrations/dailymotion/disconnect` exige la même origine et reste accessible après une baisse de forfait. Le champ `revoked` indique si la [révocation à distance](https://developers.dailymotion.com/v0/reference/api-revoke-an-access-token) a abouti. La connexion locale est supprimée même si le fournisseur est indisponible.

## Vidéos et suivi

Chaque envoi demande un titre de 1 à 255 caractères, une description facultative de 3 000 caractères maximum, une vidéo MP4 dans la limite de publication commune d’iNrCy et une réponse explicite à la question sur le public enfant. Les catégories par défaut sont `kids` pour une vidéo créée pour les enfants et `lifestyle` pour les autres. Le professionnel publie une vidéo publique. Les quotas de son profil Dailymotion restent applicables.

Le [téléversement](https://developers.dailymotion.com/v0/docs/upload-videos) utilise une URL fournie par Dailymotion. Le jeton OAuth reste sur le domaine de l’API. Une seconde vérification de l’abonnement et de la connexion précède la création publique. Une réponse incertaine après cette étape nécessite une vérification manuelle dans Studio avant toute nouvelle tentative. L’identifiant conservé associe le profil à la vidéo sous la forme `dailymotion:<profil>:<vidéo>`.

La fonction `getDailymotionPostStatus` distingue le traitement, la mise en ligne publique et les échecs d’encodage. La suppression et les lectures contrôlent le propriétaire auprès du fournisseur. Les statistiques reprennent les mentions J’aime indiquées dans les [champs vidéo](https://developers.dailymotion.com/v0/reference/video-fields). Dailymotion a [déprécié les compteurs de vues par vidéo](https://developers.dailymotion.com/changelog/api-deprecation-views-legacy-fields). L’[API de rapports](https://developers.dailymotion.com/v0/docs/generate-reports) nécessite une clé privée de l’organisation concernée et des droits distincts. Les vues restent donc indisponibles avec ce consentement.

## Contrôle local

`node --test tests/dailymotion/*.test.mts` vérifie le flux avec des services simulés et des fichiers temporaires. La validation réelle dépend d’une clé publique autorisée, du stockage local préparé et d’un profil d’essai.
