# Bibliothèque musicale iNrCy

## Accès par abonnement

Basique, Standard et Premium disposent des 30 musiques iNrCy et du mode Auto. Auto choisit toujours une piste locale. Tous les comptes connectés peuvent consulter et rechercher les titres du catalogue Epidemic Sound. Le serveur renvoie uniquement les métadonnées tant que les droits ne sont pas réunis.

L’écoute, la sélection et le montage nécessitent un abonnement Premium actif pour l’établissement concerné ainsi que l’accord du professionnel sur la licence en vigueur. Aucun privilège d’administration ni niveau de Studio ne remplace le contrat Premium. La préécoute ne télécharge pas la piste de montage. Le serveur revérifie le contrat avant un rendu différé ou une reprise, même pour une piste déjà stockée. Les déclarations des exports antérieurs et la purge continuent après la fin du contrat.

En production, `EPIDEMIC_SOUND_MODE=scale` et `EPIDEMIC_SOUND_ACCOUNTS=*` ouvrent la recherche à tous les comptes sous ce contrôle. La clé reste côté serveur. Les déploiements de prévisualisation exigent une liste nominative.

## Essai interne

Dans iNrStudio, choisir Vidéo puis Musiques. Dans Booster, choisir une ou plusieurs photos, puis Facebook ou Instagram et un Reel ou une Story. À la validation, ouvrir Musique. Sur un compte autorisé, l’onglet Epidemic Sound propose la recherche par titre, artiste ou ambiance et des extraits de 24 secondes. Le lecteur arrête le son au changement de piste. Le mode Auto reste limité à iNrCy. Les vidéos importées conservent leur son.

L’offre [Free](https://developers.epidemicsound.com/docs/plans/) est réservée au développement. Seuls les comptes internes explicitement autorisés et connectés directement peuvent écouter. La génération et la publication avec un morceau Epidemic sont bloquées en mode d’essai. Les pistes iNrCy restent utilisables. Aucune migration n’est nécessaire pour la recherche ou l’écoute interne.

Configurer uniquement côté serveur sur une branche de prévisualisation protégée.

- `EPIDEMIC_SOUND_API_KEY` est une clé sensible du portail développeur.
- `EPIDEMIC_SOUND_MODE=trial` est désactivé sur Vercel Production.
- `EPIDEMIC_SOUND_ACCOUNTS` contient les identifiants des comptes autorisés séparés par des virgules. Éviter les accès globaux.
- La connexion iNrCy et les variables de limitation de débit `KV_REST_API_URL` et `KV_REST_API_TOKEN` doivent être opérationnelles. Le serveur refuse la préécoute en cas de panne du service de limitation.
- Aucune clé ou URL de téléchargement dans les journaux, les brouillons ou les métadonnées publiques. Le navigateur reçoit une URL de streaming temporaire après contrôle du compte.

## Avant toute ouverture commerciale

1. Obtenir l’autorisation d’acheter un plan de production. Vérifier les usages couverts par [Scale](https://www.epidemicsound.com/policy/scale-api-subscription-license/) et la [licence utilisateur](https://www.epidemicsound.com/policy/scale-api-end-user-license/), en particulier pour les agences et les créations pour compte de tiers. Conserver une liste de comptes éligibles.
2. Appliquer la migration `supabase/migrations/20261222194253_epidemic_music.sql` dans l’environnement de validation. Contrôler les droits du rôle de service, les politiques de Storage et le caractère privé du compartiment. Vérifier la clé de chiffrement existante `INRCY_CREDENTIALS_SECRET` et le cron authentifié `/api/cron/epidemic-music`.
3. Sur un seul compte pilote, configurer la clé du plan commercial et `EPIDEMIC_SOUND_MODE=scale`. Faire accepter la licence par l’utilisateur effectif. Un changement de version de licence impose d’actualiser `EPIDEMIC_LICENSE` et de recueillir un nouvel accord.
4. Tester sur ce compte une vidéo, un téléchargement, un Reel et une Story autorisés, puis leur reprise. Contrôler les crédits d’auteur, les exports dans le portail et le solde avant tout élargissement. Vérifier les contraintes propres aux destinations et le traitement des réclamations. Prévoir un plafond budgétaire avant toute ouverture large.

## Vérifications avant le pilote

Préparer la clause des conditions d’utilisation avec le lien vers la [licence utilisateur](https://www.epidemicsound.com/policy/scale-api-end-user-license/). Faire valider le texte, la procédure de notification de son URL à Epidemic Sound et le délai applicable avant de lancer le service. Conserver une preuve de l’accord de chaque utilisateur. Proposition interne à valider avant publication :

> iNrCy propose des musiques fournies par Epidemic Sound. Leur utilisation dans iNrCy ou par son intermédiaire implique l’acceptation de la licence utilisateur de l’API Epidemic Sound, qui constitue un accord distinct entre vous et Epidemic Sound AB, dans sa version mise à jour. iNrCy ne vous accorde aucun droit supplémentaire sur ces contenus. En cas de conflit à leur sujet, la licence Epidemic Sound prévaut. Epidemic Sound AB peut se prévaloir directement de cette clause.

Le test privé a utilisé un seul téléchargement de développement pour vérifier les pistes audio et les mentions d’auteur d’une Story Instagram, d’un Reel Facebook et d’une vidéo Studio. Le stockage de projet était simulé. Il reste à tester le stockage réel et les déclarations commerciales en conditions de pilote. Pour rejouer les contrôles de montage hors ligne sur des données de test, utiliser `node --experimental-strip-types scripts/verify-epidemic-mix.mjs --offline`. Garder les tests consommant des crédits hors de la compilation ordinaire.

## Exploitation

Sur Scale, parcourir le catalogue, écouter les extraits et sélectionner une piste ne consomme aucun crédit. Le premier appel de téléchargement réussi pour le montage utilise 1 000 crédits, même si le pro renonce à publier. La même piste peut être réutilisée tant que la source privée reste disponible pour la même publication Booster ou le même traitement Studio. Une nouvelle publication ou un nouveau traitement peut déclencher un nouvel appel. La diffusion d’un fichier déjà monté ne redemande pas le morceau. Le plafond de mise sur liste d’autorisation des vidéos est distinct du solde de crédits. Suivre les deux compteurs dans le [portail développeurs](https://developers.epidemicsound.com/).

D’après le [barème des crédits](https://developers.epidemicsound.com/docs/report-usage/), la recherche est gratuite, un flux consomme 100 crédits sur Free et un appel de téléchargement réussi 1 000 crédits. Ces crédits fournisseur sont distincts des crédits IA iNrCy. Le choix de la piste ne déclenche aucun achat. Le rendu utilise une source privée par compte, projet et piste. Après une réponse réseau incertaine, vérifier l’identifiant de réservation dans le portail et les journaux avant toute intervention. Ne jamais relancer un téléchargement à l’aveugle.

Les sources expirent après sept jours. La purge reste active après coupure de la clé. Le cron réessaie les déclarations d’export en attente toutes les dix minutes avec temporisation. Un téléchargement individuel est compté à la délivrance de l’accès au fichier, sans preuve de réception complète. Une publication déjà acceptée ne doit jamais être renvoyée pour corriger une déclaration musicale. Surveiller les résultats `music_reporting_pending`, les réservations sans source et les files en échec. Avant de désactiver le plan, arrêter les nouvelles sélections puis vider les déclarations restantes et vérifier le traitement des projets programmés.

Pour tester localement sans aucun accès distant, lancer `node --experimental-strip-types --test --test-concurrency=1 tests/booster/epidemic-*.test.mts tests/media-generation/epidemic-*.test.mts` avec Node 22 ou supérieur.

Sur un environnement Vercel Preview de confiance configuré pour un seul compte en essai, la commande explicite `node --experimental-strip-types scripts/verify-epidemic-preview.mjs --confirm-one-preview` vérifie Redis, le catalogue, les métadonnées et le premier segment audio HLS. Elle utilise 100 crédits gratuits si le flux est délivré. Les compilations ordinaires ne lancent aucun extrait.

Voir aussi la [procédure ciblée de reprise des déclarations](epidemic-reconciliation.md).
