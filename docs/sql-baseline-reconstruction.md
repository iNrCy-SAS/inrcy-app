# Reconstruction SQL isolée et garde de dérive

Le baseline du 6 décembre 2026 reproduit le catalogue SQL capturé d’iNrCy dans une base jetable. Il ne constitue pas une restauration de l’application prête à recevoir des clients. Aucun ancien fichier de migration n’est modifié ou rejoué en production.

## Pourquoi un baseline séparé

Le dépôt contient 83 migrations et le journal distant 73 entrées, après le correctif d’une heure. Les 82 anciens fichiers et les 72 anciennes entrées comportent notamment deux alias de version, onze contenus distants sans équivalent local, dix différences de contenu à version identique, quatre corps NULL et deux corps vides. Certains textes historiques sérialisés ne sont pas exécutables. Une version absente ne prouve donc pas qu’une fonctionnalité manque.

Le catalogue actuel est la source du nouveau point de départ. Le dossier `supabase/baselines/2026-12-06` reste distinct de `supabase/migrations`. Il ne répare pas le journal, ne marque aucune version comme appliquée et ne rejoue pas d’anciens changements de quotas, abonnements ou données. Les [recommandations Supabase sur les migrations](https://supabase.com/docs/guides/deployment/database-migrations) distinguent également historique de migration, état du schéma et données.

## Ce qui est conservé

Les seize sections JSON contiennent les schémas et leurs permissions, rôles sans mots de passe, appartenances avec leur grantor et options, enums, colonnes et expressions, séquences sans valeur courante, contraintes, index, définitions de fonctions, vues, triggers, règles RLS, ACL effectives et privilèges par défaut.

Le périmètre couvre les quatre schémas applicatifs, leurs dépendances SQL `auth`/`storage` et les permissions du namespace `extensions`. Il comprend 108 tables publiques avec RLS, 269 fonctions au total, 154 policies et 111 triggers en incluant les dépendances Auth/Storage. Les propriétaires, `SECURITY DEFINER`, `search_path`, arguments/defaults, corps exacts et permissions des routines sont comparés. Les doublons d’identité invalident la comparaison ; deux grantors d’une même appartenance restent deux entrées distinctes.

Le rôle bootstrap local est renommé en `supabase_admin`, comme dans le catalogue capturé. Un nouveau rôle `postgres` conserve ses attributs réels `NOSUPERUSER`/`BYPASSRLS`. Le seul rôle ajouté pour le banc local est `inrcy_baseline_local_admin`. La distinction entre propriétaire, privilèges, grantor et RLS suit les [règles PostgreSQL GRANT](https://www.postgresql.org/docs/17/sql-grant.html) et les [hypothèses de permissions des services Supabase](https://supabase.com/docs/guides/platform/permissions).

Les corps SQL sont encodés dans le JSON, puis recréés à l’identique. Cela préserve leurs retours CRLF internes sans dépendre des conversions de fin de ligne du checkout. Les anciens fichiers sont épinglés par empreinte de leur blob Git ; le payload appliqué `20261205205139_align_password_link_preflight_one_hour.sql` doit aussi conserver ses octets bruts, SHA-256 `8c6b5306d4c1c113c23dc0c78f94852da0679e476dd6fb34671537e827aa60a2`. Son attribut `-text` reste inchangé.

Les évolutions postérieures à cette capture sont déclarées séparément dans `scripts/sql-baseline/forward-migrations.json`. Le contrôle vérifie la liste exacte des nouveaux fichiers, leurs SHA-256 et le seul ajout autorisé à `.gitattributes` pour conserver leur format LF. Les 83 migrations historiques, le préfixe historique des attributs et tous les fichiers de la capture restent inchangés. La première évolution déclarée rétablit le préflight des liens de mot de passe à 24 heures ; ses tests Auth sont distincts du rejeu historique, qui conserve volontairement la règle d’une heure capturée. Le rapport liste cette migration revue et indique `forwardMigrationsReplayed: false` : une capture historique équivalente ne prouve pas l’exécution des évolutions ultérieures.

## Données de référence et confidentialité

Seize lignes de quatre catalogues partagés sont capturées par projections explicites : limites médias par édition, limites d’analyse ADN et packs de crédits image/vidéo. Leur provenance est le catalogue commercial actuel lu sans écriture ; seuls édition/SKU, limites, quantités, prix, devise et indicateurs publics sont retenus. Les timestamps sont recréés localement par leurs defaults.

Aucune ligne client, utilisateur Auth, abonnement, achat, solde, activité, intégration, clé, mot de passe, `cron.job` ou vault n’est exportée. Les tests construisent deux identités et deux établissements fictifs en mémoire. Leurs triggers de préparation sont désactivés puis remis dans leur état capturé ; cela évite notamment le webhook de nouvel utilisateur. Ce montage ne teste pas une inscription GoTrue ni l’envoi d’un email.

Les requêtes du collecteur distant sont des lectures de catalogue dans une transaction `READ ONLY`, avec rollback. Le corpus livré est également contrôlé par des recherches de formats de credentials connus. Ce filtrage est heuristique ; il ne constitue pas une garantie générique de détection de tout secret imaginable.

## Exécution locale

Depuis la racine du dépôt :

```powershell
node scripts/sql-baseline/report.mjs --local --report ../sql-baseline-pg18-final.json
node --test --test-reporter=tap tests/sql-baseline/*.test.mjs
```

Le moteur fourni par les dépendances actuelles de l’application est PGlite 0.5.8, PostgreSQL 18.3 WASM. Un runner de tâche séparé, épinglé à `@electric-sql/pglite@0.4.6`, a aussi été installé depuis le registre npm officiel avec `--ignore-scripts`, sans modifier les dépendances de l’application. Son vrai `SELECT version()` rapporte PostgreSQL **17.5**, et non 17.12. Le passage à PostgreSQL 18 intervient dans PGlite 0.5.0 selon son [changelog officiel](https://raw.githubusercontent.com/electric-sql/pglite/main/packages/pglite/CHANGELOG.md).

Pour ce runner séparé, fournir le chemin physique de son package :

```powershell
$env:INRCY_SQL_BASELINE_PG17_PACKAGE = '<package-de-tache>/node_modules/@electric-sql/pglite'
node scripts/sql-baseline/report.mjs --local --pg17-package $env:INRCY_SQL_BASELINE_PG17_PACKAGE --report ../sql-baseline-pg17-final.json
node --test --test-reporter=tap tests/sql-baseline/*.test.mjs
```

Pour le reproduire ailleurs, créer un package privé **hors du dépôt applicatif**, y épingler la version exacte 0.4.6, conserver son lock et utiliser le registre public sans scripts d’installation. La provenance et l’intégrité npm observées figurent dans le manifeste. Ne pas rétrograder le PGlite de l’application.

Les scripts n’acceptent aucune URL de base ni cible distante. Ils créent une nouvelle base PGlite en mémoire, sans port réseau. Le rapport doit être écrit hors du dépôt. `--require-full` échoue explicitement tant que la plateforme complète n’est pas validée.

## Portée des tests et limites constatées

Les tests comparent les définitions de l’ensemble du périmètre capturé. Les comportements d’autorisation sont échantillonnés : CRM/comptes sur deux tenants, refus d’un changement de propriétaire vers un compte inaccessible, métadonnées utilisateur prétendant être administrateur, rôles anon/authenticated/service et préflight Auth à la limite exacte de 3600 secondes. Cela n’exécute pas chaque chemin des 154 policies.

Des mutations dans une transaction jetable retirent RLS, ajoutent une permission RPC ou modifient une fonction d’accès. Les tests doivent constater la fuite ou la dérive correspondante, puis retrouver le catalogue initial après rollback. Le lecteur local ne démarre et n’annule aucune transaction appartenant à son appelant.

Avec la vérification des corps activée, 268 définitions sur 269 sont acceptées. `public.cleanup_old_stats_snapshots()` référence `public.stats_snapshots`, absente aussi du catalogue de production. La fonction est conservée sans modification et sans table factice. La revue ciblée n’a trouvé aucun appel dans l’application actuelle, les autres objets capturés ou les tâches cron ; les appels externes et construits dynamiquement restent inconnus. L’acceptation d’une définition PL/pgSQL ne valide pas toutes les requêtes de toutes ses branches à l’exécution.

La production est PostgreSQL 17.12, image Supabase 17.12.0.002, avec neuf extensions. Le profil PGlite 17.5 ne dispose pas de `pg_cron`, `pg_net`, `pg_stat_statements`, `pgmq` ou `supabase_vault`. Le profil 18.3 présente aussi des différences de versions d’extensions. Aucun de ces composants n’est remplacé par un faux fournisseur silencieux.

## Avant toute affirmation de restauration complète

Il reste à préparer une vraie instance Supabase isolée en PostgreSQL 17.12 avec les versions d’extensions et schémas gérés correspondants. Il faudra comparer ses dépendances gérées avant d’y appliquer uniquement le nouveau baseline applicatif, avec des credentials indépendants, puis vérifier Auth, Storage, PostgREST, Realtime et les effets de scheduler/réseau/queues sans importer les jobs, clés, utilisateurs ou fichiers clients de production. Le [dump Supabase par défaut exclut notamment les schémas gérés et les rôles personnalisés](https://supabase.com/docs/reference/cli/supabase-db-dump) ; un dump seul ne supprime donc pas ces préconditions.

Le présent outillage ne lance pas cette plateforme native et ne propose aucune restauration sur une base distante. Une branche cloud payante nécessiterait d’abord un coût confirmé. Il ne modifie aucun réglage Auth ; HIBP demeure désactivé selon le choix explicite de l’utilisateur.
