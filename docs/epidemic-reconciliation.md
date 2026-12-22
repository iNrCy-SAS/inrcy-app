# Reprise d’une déclaration musicale

Utiliser cette procédure après le journal serveur `[epidemic] export queue unavailable` si les deux écritures en file ont échoué après la publication. Le champ `userId` correspond au compte actif. Relever aussi `publicationId` et `channel`. Ne jamais relancer la publication.

Depuis la racine du dépôt, dans un environnement serveur de confiance avec Node.js 22.18+ et les variables `NEXT_PUBLIC_SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` déjà définies, vérifier le projet Supabase ciblé. Remplacer les trois paramètres ci-dessous par les valeurs du journal.

```sh
node --experimental-strip-types scripts/reconcile-epidemic.mts <userId> <publicationId> <channel>
```

Le mode `preview` affiche les identifiants des exports concernés sans écrire. Vérifier la concordance avec la publication et les identifiants natifs du canal. Pour une séquence de Stories interrompue, seuls les clips confirmés figurent dans la liste. Une fois la file rétablie, appliquer la reprise au même compte.

```sh
node --experimental-strip-types scripts/reconcile-epidemic.mts <userId> <publicationId> <channel> --apply
```

Le mode `upsert` ajoute les déclarations manquantes à `epidemic_music_exports`. Une déclaration existante conserve son état et ses tentatives. Le cron musical assure l’envoi. Contrôler ensuite les lignes du compte correspondant aux identifiants affichés et vérifier que `sent_at` est renseigné. Le marqueur historique `music_reporting_pending` reste inchangé.

Le script accepte uniquement un verrou serveur terminé de portée `booster_publish_channel` contenant le résultat et les références d’origine. Si le verrou est absent, incohérent ou si la piste n’a jamais pu être vérifiée, le script refuse toute écriture. Conserver alors les références pour une vérification opérateur. Les brouillons et les choix de l’utilisateur ne prouvent pas quelle musique a été intégrée au fichier final.
