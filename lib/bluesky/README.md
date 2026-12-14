# Bluesky dans iNrCy

## Identifier l’application

Bluesky utilise l’[enregistrement automatique du client OAuth AT Protocol](https://atproto.com/specs/oauth). Le serveur lit les métadonnées publiques de l’application au moment de la connexion. Il n’y a donc pas de compte développeur à créer dans un portail. Chaque professionnel autorise ensuite son propre profil.

| Élément | Valeur prévue pour la production |
| --- | --- |
| Identifiant public de l’application | `https://app.inrcy.com/oauth-client-metadata.json` |
| Retour après consentement | `https://app.inrcy.com/api/integrations/bluesky/callback` |
| Début de connexion | `GET /api/integrations/bluesky/start` avec `handle` et `returnTo` facultatifs |
| État de la connexion | `GET /api/integrations/bluesky/status` |
| Déconnexion | `POST /api/integrations/bluesky/disconnect` |

L’implémentation couvre les profils hébergés par Bluesky, y compris les identifiants personnalisés. Les serveurs personnels indépendants sont exclus de la liste des destinations réseau autorisées.

## Préparer l’environnement

1. En production, définir l’origine publique HTTPS dans `NEXT_PUBLIC_SITE_URL`. Une valeur spécifique dans `BLUESKY_OAUTH_ORIGIN` a priorité. Utiliser l’origine exacte de l’application ouverte par le professionnel pour conserver les cookies de session.
2. Générer une clé de signature dédiée sur la courbe P-256 et conserver le secret serveur `BLUESKY_OAUTH_PRIVATE_KEY` au format PEM PKCS#8 complet ou au format compact (champ privé JWK `d`, 32 octets encodés en base64url sans remplissage, 43 caractères). Les deux formats conservent la même identité publique. Une ligne isolée du PEM ne constitue pas un secret compact valide. Le SDK signe en ES256 et expose uniquement la partie publique. Garder la clé privée dans le gestionnaire de secrets, hors du dépôt et des journaux.
3. Vérifier la clé de chiffrement existante `INRCY_CREDENTIALS_SECRET` et les paramètres de verrouillage partagé `KV_REST_API_URL` et `KV_REST_API_TOKEN`. La rotation des jetons est sérialisée par établissement.
4. Vérifier que les métadonnées répondent directement en JSON avec le statut 200, sans connexion ni redirection. Le champ `client_id` doit correspondre exactement à l’URL consultée. Vérifier le retour HTTPS et la seule présence de clés publiques dans `jwks`.
5. Contrôler la connexion sur un établissement Premium et sur le compte principal de l’administrateur vérifié. Un établissement secondaire conserve son propre contrat. Pour les autres professionnels, la fin de l’accès Premium bloque l’utilisation et laisse la déconnexion possible.

## Vérifier en local

Avec `next dev`, ouvrir `http://localhost:3000` ou `http://127.0.0.1:3000`. Le serveur utilise le port de développement et le [mode local prévu par AT Protocol](https://atproto.com/guides/oauth-tutorial), même lorsque les variables d’origine désignent le site public. Le client local utilise PKCE et DPoP sans clé de signature d’application. Le chiffrement des identifiants reste obligatoire.

Bluesky renvoie le navigateur vers `127.0.0.1`. Si le départ a eu lieu sur `localhost`, une redirection sur le même port retrouve les cookies de la session d’origine avant tout échange du code. Le cookie temporaire chiffré lie le retour à l’origine, à l’utilisateur et à l’établissement actifs pendant dix minutes.

Utiliser un établissement de test distinct de la production. Une autorisation locale reste liée au client OAuth qui l’a obtenue. Il faut se reconnecter après un changement de client, de port local ou pour une ancienne session sans identifiant de client enregistré. Un refus définitif du renouvellement demande une nouvelle connexion. Une erreur temporaire préserve les jetons pour une nouvelle tentative.

## Couverture fonctionnelle

- La demande d’accès se limite à l’identité, à la création et à la suppression de publications ainsi qu’au dépôt de fichiers JPEG et MP4. Les secrets de session et la clé de preuve DPoP sont chiffrés dans `integrations`.
- Une publication accepte jusqu’à 300 graphèmes et 3 000 octets UTF-8. Les liens et mots-dièses sont balisés avec des positions en octets. Les [publications Bluesky](https://docs.bsky.app/docs/tutorials/creating-a-post) peuvent contenir jusqu’à quatre images avec descriptions alternatives.
- Pour chaque image, iNrCy limite le téléchargement à 25 Mo et prépare un JPEG de 2 Mo maximum, sans métadonnées EXIF. Une [vidéo MP4](https://bsky.network/docs/about-bluesky-content/video/) de 100 Mo maximum remplace les images. Les comptes hébergés par Bluesky doivent avoir une adresse e-mail vérifiée pour la vidéo et sont soumis aux quotas du fournisseur. Après création de la publication, la diffusion vidéo peut encore nécessiter un traitement.
- Les statistiques publiques couvrent les mentions J’aime, les réponses, les republications et les citations lorsque ces valeurs existent. Une métrique absente reste indisponible.
- La suppression vérifie l’appartenance de la publication au profil connecté. Le remplacement de texte après publication n’est pas proposé par ce connecteur.

## Vérifier avant une mise en ligne

Exécuter `node --test --experimental-strip-types tests/bluesky/*.test.mts`. Les tests contrôlent le SDK officiel avec un fournisseur simulé, le chiffrement, les droits, les médias et les doublons. Ils ne publient aucun contenu sur le réseau.

Lors de la recette réelle, utiliser un profil de test autorisé et vérifier la connexion, la programmation, le renouvellement, le rendu des liens et médias, l’historique, les statistiques, la suppression et la révocation. Confirmer également qu’une programmation bloquée par un changement d’offre n’interrompt pas les autres canaux.
