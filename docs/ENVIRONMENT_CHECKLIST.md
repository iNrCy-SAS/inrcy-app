# Checklist variables d'environnement iNrCy

Ce fichier sert de suivi des variables nécessaires à iNrCy.

Ne jamais écrire les valeurs secrètes dans ce fichier. Conserver uniquement les noms, l'usage et le statut.

## Règle actuelle

Tant que TikTok, Pinterest et Trustpilot ne sont pas complètement disponibles / validés, le check d'environnement peut rester en non-strict :

```bash
STRICT=0 npm run verify:env
```

Quand toutes les intégrations sont prêtes en Production et Preview, il sera possible de passer progressivement en strict :

```bash
STRICT=1 npm run verify:env
```

## Core app

- [ ] `NEXT_PUBLIC_APP_URL`
- [ ] `NEXT_PUBLIC_SITE_URL`
- [ ] `NEXT_PUBLIC_SUPABASE_URL`
- [ ] `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- [ ] `SUPABASE_SERVICE_ROLE_KEY`

## Supabase / auth / sécurité interne

- [ ] `INRCY_CREDENTIALS_SECRET`
- [ ] `INRCY_WIDGETS_SIGNING_SECRET`
- [ ] `INRCY_DIRECTORY_PURGE_SECRET` — secret HMAC d’au moins 32 caractères, identique dans Vercel et `wp-config.php`
- [ ] `INRCY_DIRECTORY_PURGE_URL` — facultatif, défaut `https://inrcy.com/wp-json/inrcy/v1/directory-cache/purge`
- [ ] `INRCY_WIDGET_ALLOWED_ORIGINS`
- [ ] `SUPABASE_NEW_USER_WEBHOOK_SECRET`
- [ ] `SEND_EMAIL_HOOK_SECRET` — signature du hook d’envoi des e-mails Auth Supabase
- [ ] `AUTH_RESEND_API_KEY` — clé Resend dédiée prioritaire pour les e-mails Auth ; accès limité à l’envoi
- [ ] `RESEND_API_KEY` — repli géré par l’intégration Vercel Marketplace ; ne doit pas être l’unique clé de production
- [ ] `RESEND_WEBHOOK_SECRET` — vérification locale des événements Resend (`sent`, `delivered`, échecs)
- [ ] `AUTH_EMAIL_FROM` / `AUTH_EMAIL_REPLY_TO` — identité d’expédition et adresse de réponse
- [ ] `AUTH_EMAIL_ALERT_TO` / `AUTH_EMAIL_ALERT_FROM` — alertes internes en cas d’échec définitif
- [ ] `INRCY_NEW_USER_ALERT_EMAIL`
- [ ] `INRCY_DIAGNOSTIC_REPORT_TO`
- [ ] `ADMIN_SECRET`
- [ ] `INRCY_ADMIN_USER_ID`
- [ ] `INRCY_ADMIN_GOOGLE_EMAIL`

## Health / cron / monitoring

- [ ] `HEALTHCHECK_TOKEN`
- [ ] `VERCEL_CRON_SECRET` ou `CRON_SECRET`
- [ ] `HEALTHCHECK_ALERT_TO`
- [ ] `SENTRY_DSN`
- [ ] `NEXT_PUBLIC_SENTRY_DSN`
- [ ] `SENTRY_AUTH_TOKEN`
- [ ] `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` — clé base64 stable de 16, 24 ou 32 octets, définie avant le build et identique entre les instances
- [ ] `NEXT_DEPLOYMENT_ID` — identifiant de déploiement stable par version si l'hébergement ne fournit pas déjà une valeur de version

## Upstash / Vercel KV

- [ ] `KV_REST_API_URL`
- [ ] `KV_REST_API_TOKEN`
- [ ] `ENABLE_UPSTASH_IN_DEV` uniquement en besoin local contrôlé

Limites optionnelles :

- [ ] `RL_BOOSTER_GENERATE_PER_MIN`
- [ ] `RL_TEMPLATES_RENDER_PER_MIN`
- [ ] `QUOTA_TEMPLATES_RENDER_PER_DAY`
- [ ] `RL_PUBLISH_NOW_PER_MIN`
- [ ] `QUOTA_PUBLISH_NOW_PER_DAY`
- [ ] `RL_WIDGET_ISSUE_TOKEN_PER_MIN`
- [ ] `QUOTA_WIDGET_ISSUE_TOKEN_PER_DAY`

## Stripe

- [ ] `STRIPE_SECRET_KEY`
- [ ] `STRIPE_WEBHOOK_SECRET`
- [ ] `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`
- [ ] `STRIPE_PRICE_STARTER_ID`
- [ ] `STRIPE_PRICE_YEARLY`
- [ ] `STRIPE_PRICE_ACCEL_ID`
- [ ] `STRIPE_PRICE_ACCEL_YEARLY_ID`
- [ ] `STRIPE_PRICE_SPEED_ID`
- [ ] `STRIPE_PRICE_FULL_ID`
- [ ] `STRIPE_PRICE_STANDARD_MONTHLY_ID` et `STRIPE_PRICE_STANDARD_YEARLY_ID` — tarifs historiques, à conserver
- [ ] `STRIPE_PRICE_PREMIUM_MONTHLY_ID` et `STRIPE_PRICE_PREMIUM_YEARLY_ID` — tarifs historiques, à conserver
- [ ] `STRIPE_PRICE_STANDARD_58HT_MONTHLY_ID` et `STRIPE_PRICE_STANDARD_58HT_YEARLY_ID`
- [ ] `STRIPE_PRICE_PREMIUM_108HT_MONTHLY_ID` et `STRIPE_PRICE_PREMIUM_108HT_YEARLY_ID`
- [ ] `NEXT_PUBLIC_INRCY_PRICING_V2_CUTOVER_AT` — date UTC ISO du basculement ; les comptes créés avant restent aux tarifs historiques

## Mails transactionnels / iNrSend

- [ ] `TX_SMTP_HOST`
- [ ] `TX_SMTP_PORT`
- [ ] `TX_SMTP_USER`
- [ ] `TX_SMTP_PASS`
- [ ] `TX_MAIL_FROM`
- [ ] `MONITORING_SMTP_USER` (alertes internes ; repli sur `TX_SMTP_USER`)
- [ ] `MONITORING_SMTP_PASS` (alertes internes ; repli sur `TX_SMTP_PASS`)
- [ ] `MONITORING_MAIL_FROM` (alertes internes ; repli sur `TX_MAIL_FROM`)
- [ ] `MONITORING_SMTP_HOST` / `MONITORING_SMTP_PORT` (optionnels ; repli sur `TX_SMTP_HOST` / `TX_SMTP_PORT`)
- [ ] `TX_SMTP_AUTH_BACKOFF_SECONDS` (optionnel, défaut : 3600)
- [ ] `HEALTHCHECK_FAILURE_LOG_DEDUPE_SECONDS` (optionnel, défaut : 3600)
- [ ] `INRSEND_MAIL_WEBHOOK_SECRET`
- [ ] `INRSEND_WEBHOOK_SECRET`
- [ ] `INRSEND_CAMPAIGN_BATCH_SIZE` (optionnel, maximum de securite : 5)
- [ ] `INRSEND_CAMPAIGN_DELAY_MS` (optionnel, minimum de securite : 8000)
- [ ] `INRSEND_CAMPAIGN_BATCH_PAUSE_MS` (optionnel, minimum de securite : 60000)
- [ ] `INRSEND_CAMPAIGN_HOURLY_LIMIT` (optionnel, maximum de securite : 150)
- [ ] `INRSEND_CAMPAIGN_DAILY_LIMIT` (optionnel, maximum de securite : 300)
- [ ] `INRSEND_CAMPAIGN_MAX_ACTIVE_PER_BOX` (verrouille a 1)
- [ ] `INRSEND_CAMPAIGN_LOCK_LEASE_SECONDS` (optionnel, defaut : 180)

## IA / Vercel AI Gateway

- [ ] `AI_GATEWAY_API_KEY` ou authentification OIDC Vercel — transport principal pour la génération texte/vision et la transcription
- [ ] `AI_GATEWAY_MODEL` (format `provider/model`)
- [ ] `AI_GATEWAY_VISION_MODEL` si modèle vision distinct
- [ ] `AI_GATEWAY_IMAGE_MODEL` (optionnel, format `provider/model`) — surcharge du modèle de génération d’image via la Gateway
- [ ] `GEMINI_API_KEY` — secret serveur Google utilisé par Gemini Omni Flash, Gemini TTS et Veo tant que le backend Gemini est sélectionné ; ne jamais le préfixer par `NEXT_PUBLIC_`
- [ ] `AI_MEDIA_VIDEO_PROVIDER` (optionnel, défaut `auto`) — respecte le choix Omni/Veo de l’interface ; `google-veo-fast` force immédiatement l’ancien moteur pour un rollback sans redéploiement
- [ ] `AI_MEDIA_VIDEO_TIMEOUT_MS` (optionnel, défaut 420000, plafond 600000) — délai par plan; budget global du film plafonné à 600000 ms, raccords inclus
- [ ] Laisser `AI_MEDIA_OMNI_MODEL` vide pour utiliser `gemini-omni-1.2-flash`. Le serveur remplace automatiquement les anciens identifiants Omni 1.1 et Omni Flash Preview pour les nouvelles générations.
- [ ] `AI_MEDIA_VEO_BACKEND=vertex` pour activer explicitement Veo sur Google Cloud ; absent ou `gemini` conserve l'ancienne route jusqu'à son arrêt annoncé le 22 octobre 2026
- [ ] `AI_MEDIA_VEO_VERTEX_PROJECT` (ou `GOOGLE_CLOUD_PROJECT`) et `AI_MEDIA_VEO_VERTEX_LOCATION` (défaut `us-central1`, seule région Veo validée) — configuration serveur du backend Cloud
- [ ] Authentification Google Cloud ADC / Workload Identity Federation ; `AI_MEDIA_VEO_VERTEX_CREDENTIALS_JSON` accepte aussi une configuration d'authentification serveur protégée. Ne jamais placer son contenu dans Git ni dans une variable `NEXT_PUBLIC_`
- [ ] Pour la fédération Vercel : `AI_MEDIA_VEO_VERTEX_WIF_AUDIENCE` (`//iam.googleapis.com/projects/.../locations/global/workloadIdentityPools/.../providers/...`) et `AI_MEDIA_VEO_VERTEX_SERVICE_ACCOUNT` (e-mail du compte de service dédié). Les jetons sont récupérés et renouvelés par `@vercel/oidc` ; aucune clé privée n'est nécessaire
- [ ] `AI_MEDIA_OMNI_COST_MICRO_USD_PER_SECOND` (optionnel, défaut 100000 soit 0,10 $/s en 720p)
- [ ] `AI_MEDIA_OMNI_FALLBACK_TO_VEO` (optionnel, défaut activé) seulement après calibration en Production; concerne les films 8 s sans actif déjà facturé
- [ ] `AI_MEDIA_OMNI_FILE_POLL_MS` (optionnel, défaut 2000 ms, plafond 10000 ms) — cadence de vérification du fichier vidéo URI jusqu’à l’état Google `ACTIVE`
- [ ] Pour le fournisseur Veo direct, `AI_MEDIA_VEO_MODEL` utilise Fast par défaut et `AI_MEDIA_VEO_FALLBACK_MODELS` reste vide sans configuration explicite.

- [ ] `AI_MEDIA_VEO_FAST_COST_MICRO_USD_PER_SECOND`, `AI_MEDIA_VEO_LITE_COST_MICRO_USD_PER_SECOND` et `AI_MEDIA_VEO_STANDARD_COST_MICRO_USD_PER_SECOND` seulement si les tarifs par défaut doivent être surchargés ; `AI_MEDIA_VEO_COST_MICRO_USD_PER_SECOND` reste l’alias historique du coût Fast
- [ ] `AI_MEDIA_VEO_POLL_MS` seulement après calibration en Preview — `AI_MEDIA_OMNI_CONCURRENCY` (défaut 3) et `AI_MEDIA_VEO_CONCURRENCY` (défaut 2) s’appliquent seulement sans raccord ; `connectScenes` impose un plan à la fois
- [ ] Laisser `AI_MEDIA_TTS_MODEL` vide pour utiliser `gemini-3.8-flash-tts`. Les trois anciennes versions Preview de Flash 3.1, Flash 2.5 et Pro 2.5 utilisent le même modèle de remplacement. Une sélection explicite de `gemini-3.8-flash-lite-tts` reste valable. [Calendrier Google des retraits](https://aistudio.google.com/docs/deprecations)
- [ ] Surcharger `AI_MEDIA_TTS_VOICE`, `AI_MEDIA_TTS_TIMEOUT_MS` et `AI_MEDIA_TTS_COST_MICRO_USD` uniquement si nécessaire.
- [ ] `AI_GATEWAY_BASE_URL` seulement si surcharge volontaire
- [ ] `AI_GATEWAY_FALLBACK_MODEL` (optionnel ; secours Gateway des moteurs non-OpenAI, défaut `openai/gpt-5.6-luna`)
- [ ] `AI_GATEWAY_OPENAI_PRIMARY_FALLBACK_MODEL` (optionnel ; secours Gateway lorsque ChatGPT est sélectionné, défaut `google/gemini-3-flash`)
- [ ] `AI_GATEWAY_TRANSCRIBE_MODEL` (optionnel, défaut `openai/gpt-4o-transcribe`)
- [ ] `AI_GATEWAY_TRANSCRIBE_FALLBACK_MODEL` (optionnel, défaut `openai/whisper-1`)

La procédure de migration Veo, les prérequis Cloud et les essais avant bascule sont détaillés dans [VEO_CLOUD_MIGRATION.md](./VEO_CLOUD_MIGRATION.md). Le backend `vertex` utilise les identifiants `-001` ; une surcharge `-preview` connue est convertie en conservant Fast/Lite/Standard. Le secours Lite Cloud est encore en Preview.

### OpenAI direct — ultime secours indépendant

- [ ] `OPENAI_API_KEY` — recommandé en Production ; utilisé une seule fois uniquement après échec du moteur choisi et du secours Gateway
- [ ] `OPENAI_DIRECT_FALLBACK_MODEL` (optionnel, défaut `gpt-5.6-luna`)

La clé directe reste exclusivement côté serveur. Elle ne contourne jamais les quotas produit, les limites économiques, les requêtes invalides ni les délais de sécurité.

## Google / Google Business / YouTube

- [ ] `GOOGLE_CLIENT_ID`
- [ ] `GOOGLE_CLIENT_SECRET`
- [ ] `GOOGLE_ADS_REDIRECT_URI` — `https://app.inrcy.com/api/ads/oauth/google/callback` en Production ; en local, l’application utilise l’URL localhost de la requête
- [ ] Niveau d’accès **Explorateur** (ou supérieur) sur le projet Google Cloud qui porte `GOOGLE_CLIENT_ID` — depuis le 9 septembre 2026, Google Ads ne requiert plus de Developer Token ; le niveau d’accès du projet OAuth fait foi
- [ ] `GOOGLE_REDIRECT_URI`
- [ ] `GOOGLE_GMB_REDIRECT_URI`
- [ ] `GOOGLE_STATS_REDIRECT_URI`
- [ ] `GOOGLE_RISC_AUDIENCES`
- [ ] `GOOGLE_RISC_RECEIVER_ENABLED`
- [ ] `GOOGLE_YOUTUBE_SHORTS_CLIENT_ID`
- [ ] `GOOGLE_YOUTUBE_SHORTS_CLIENT_SECRET`
- [ ] `GOOGLE_YOUTUBE_SHORTS_REDIRECT_URI`
- [ ] `GOOGLE_YOUTUBE_SHORTS_SCOPES`
- [ ] `GOOGLE_YOUTUBE_CLIENT_ID`
- [ ] `GOOGLE_YOUTUBE_CLIENT_SECRET`
- [ ] `YOUTUBE_SHORTS_CLIENT_ID`
- [ ] `YOUTUBE_SHORTS_CLIENT_SECRET`
- [ ] `YOUTUBE_SHORTS_REDIRECT_URI`
- [ ] `YOUTUBE_SHORTS_SCOPES`
- [ ] `YOUTUBE_CLIENT_ID`
- [ ] `YOUTUBE_CLIENT_SECRET`

## Meta / Facebook / Instagram

- [ ] `FACEBOOK_APP_ID`
- [ ] `FACEBOOK_APP_SECRET`
- [ ] `FACEBOOK_REDIRECT_URI`
- [ ] `META_ADS_REDIRECT_URI` — `https://app.inrcy.com/api/ads/oauth/meta/callback` en Production ; doit correspondre exactement à l’URI autorisée dans Meta for Developers
- [ ] `META_GRAPH_API_VERSION` — version Graph utilisée par le connecteur Marketing API (la valeur par défaut du code doit rester compatible avec l’application Meta)
- [ ] `INRCY_ADS_DEMO_PAUSED_PUBLISH_ENABLED=true` — autorise la création de démonstrations Meta/Google entièrement en pause, sans dépense
- [ ] `INRCY_META_ADS_PUBLISH_ENABLED` — connecteur Meta activé par défaut ; `false` coupe les nouveaux lancements et reprises Meta. L’ancien drapeau global `INRCY_ADS_LIVE_PUBLISH_ENABLED` ne pilote plus ce canal. Les autorisations, le contrôle du compte et les confirmations du budget et de la diffusion restent obligatoires.
- [ ] `FACEBOOK_LOGIN_FOR_BUSINESS_CONFIG_ID`
- [ ] `INSTAGRAM_REDIRECT_URI`
- [ ] `INSTAGRAM_LOGIN_FOR_BUSINESS_CONFIG_ID`

## LinkedIn

- [ ] `LINKEDIN_CLIENT_ID`
- [ ] `LINKEDIN_CLIENT_SECRET`
- [ ] `LINKEDIN_REDIRECT_URI`
- [ ] `LINKEDIN_API_VERSION`
- [ ] `LINKEDIN_SCOPE_OVERRIDES`

### LinkedIn Ads — connexion Marketing séparée (Development approuvé le 30/09/2026)

- [ ] `LINKEDIN_ADS_CLIENT_ID`
- [ ] `LINKEDIN_ADS_CLIENT_SECRET`
- [ ] `LINKEDIN_ADS_REDIRECT_URI=https://app.inrcy.com/api/ads/linkedin/callback`
- [ ] `LINKEDIN_ADS_API_VERSION=202609` — facultatif tant que la valeur par défaut du code reste la version active visée

Les variables Ads sont toujours explicites : le serveur ne réutilise jamais implicitement `LINKEDIN_CLIENT_ID` ou `LINKEDIN_CLIENT_SECRET`. LinkedIn permet techniquement d'ajouter le produit Advertising API à une app existante ; une app dédiée Ads reste recommandée pour isoler les scopes, la revue et les secrets. Dans les deux cas, les routes, le callback et la ligne `integrations` (`provider=source=linkedin_ads`, `product=ads`) restent distincts de LinkedIn organique.

Constat en lecture seule du 30/09/2026 : l’app dédiée **iNrCy Ads** est au **Development Tier**, le callback exact est enregistré et Auth expose `r_ads` / `rw_ads`. Le projet Vercel contient les trois variables `LINKEDIN_ADS_CLIENT_ID`, `LINKEDIN_ADS_CLIENT_SECRET` et `LINKEDIN_ADS_REDIRECT_URI`, sans que leurs valeurs aient été affichées. Les cases restent à valider environnement par environnement avec le vérificateur ; la vidéo ne concerne qu’une future demande Standard.

Le connecteur demande seulement `r_ads` pour découvrir les comptes ou `rw_ads` pour préparer la gestion de campagnes. `r_ads_reporting` ne doit être ajouté que lorsqu'un vrai parcours de statistiques Ads l'utilise et peut être démontré. Contrôle avant déploiement : `npm run verify:linkedin-ads-env`.

## X

- [ ] `X_CLIENT_ID`
- [ ] `X_CLIENT_SECRET`
- [ ] `X_REDIRECT_URI` — optionnel en local ; en Production, fixer `https://app.inrcy.com/api/integrations/x/callback`
- [ ] `X_OAUTH_SCOPES` — optionnel ; le socle requis (`tweet.read`, `users.read`, `tweet.write`, `media.write`, `offline.access`) reste toujours ajouté par le serveur

### X Ads — connexion OAuth 1.0a séparée

- [ ] `X_ADS_API_KEY` — Consumer Key de l'app approuvée pour X Ads API
- [ ] `X_ADS_API_SECRET` — Consumer Secret, serveur uniquement
- [ ] `X_ADS_REDIRECT_URI=https://app.inrcy.com/api/ads/x/callback`
- [ ] `X_ADS_API_VERSION=12`
- [ ] `NEXT_PUBLIC_APP_URL=https://app.inrcy.com`
- [ ] `INRCY_CREDENTIALS_SECRET` — clé base64 de 32 octets pour chiffrer les jetons utilisateur

X Ads utilise OAuth 1.0a en contexte utilisateur ; il n'existe pas de liste de scopes OAuth 2.0 à concaténer dans l'URL. L'app doit être réglée en **Read and write**, puis approuvée séparément au niveau **Ads API Standard Access**. Les variables, le callback et la ligne `integrations` (`provider=x`, `source=x_ads`, `product=ads`) restent distincts de la connexion X organique. Après l'approbation Ads, les jetons utilisateur doivent être régénérés avant le premier appel Ads.

Contrôle avant déploiement : `npm run verify:x-ads-env`. Dossier de validation : `docs/x-ads-validation/README.md`.

## Microsoft / Outlook

- [ ] `MICROSOFT_CLIENT_ID`
- [ ] `MICROSOFT_CLIENT_SECRET`
- [ ] `MICROSOFT_REDIRECT_URI`

## TikTok — en attente selon validation plateforme

À compléter quand les accès définitifs sont disponibles.

- [ ] `TIKTOK_CLIENT_KEY`
- [ ] `TIKTOK_CLIENT_SECRET`
- [ ] `TIKTOK_REDIRECT_URI`
- [ ] `TIKTOK_SCOPES`
- [ ] `TIKTOK_MEDIA_BASE_URL`
- [ ] `TIKTOK_MEDIA_SIGNING_SECRET`

## Pinterest — Accès Standard approuvé (Production)

Configurer les variables canoniques de Production. Le code iNrCy ne route plus vers le Sandbox.

- [ ] `PINTEREST_CLIENT_ID`
- [ ] `PINTEREST_CLIENT_SECRET`
- [ ] `PINTEREST_REDIRECT_URI`
- [ ] `PINTEREST_OAUTH_SCOPES`
- [ ] `PINTEREST_ADS_REDIRECT_URI=https://app.inrcy.com/api/ads/pinterest/callback`
- [ ] `PINTEREST_ADS_CLIENT_ID` et `PINTEREST_ADS_CLIENT_SECRET` uniquement si Pinterest Ads utilise une app distincte ; sinon le connecteur réutilise la paire canonique ci-dessus
- [ ] `PINTEREST_APP_ID` (alias legacy uniquement)
- [ ] `PINTEREST_APP_SECRET` (alias legacy uniquement)

Le connecteur Ads demande `ads:read,ads:write` pour la hiérarchie publicitaire et `boards:read,boards:write,pins:read,pins:write` pour créer l’épingle publicitaire liée à l’annonce. Contrôle avant déploiement : `npm run verify:pinterest-env`.

Le dossier de contrôle, le scénario vidéo OAuth et la description d’application proposée sont dans `docs/PINTEREST_ADS_REVIEW_CHECKLIST.md`.

## Trustpilot — en attente selon validation plateforme

À compléter quand les accès définitifs sont disponibles.

- [ ] `TRUSTPILOT_CLIENT_ID`
- [ ] `TRUSTPILOT_CLIENT_SECRET`
- [ ] `TRUSTPILOT_REDIRECT_URI`
- [ ] `TRUSTPILOT_AUTHOR_BUSINESS_USER_ID`
- [ ] `TRUSTPILOT_API_KEY`
- [ ] `TRUSTPILOT_API_SECRET`

## E2E / tests

- [ ] `E2E_BASE_URL`
- [ ] `E2E_EMAIL`
- [ ] `E2E_PASSWORD`
- [ ] `E2E_ALLOW_WRITES`

## Divers

- [ ] `FFMPEG_PATH`
- [ ] `NEXTAUTH_SECRET`
- [ ] `NEXT_PUBLIC_BOUTIQUE_EMAIL`
- [ ] `NEXT_PUBLIC_INRBADGE_BASE_URL`
- [ ] `NEXT_PUBLIC_COMMIT_SHA`
- [ ] `VERCEL_GIT_COMMIT_SHA`
- `CRM_CAMPAIGN_MAX_RECIPIENTS` est obsolète et ignorée. La taille d’une campagne n’est plus plafonnée à 300 destinataires.
- [ ] `INRSEND_CAMPAIGN_DAILY_LIMIT` vaut 400 par défaut et ne peut pas dépasser 400 envois par boîte sur 24 heures glissantes. Une valeur configurée plus basse reste respectée. Les politiques de démarrage, de surveillance ou de réputation peuvent réduire ce plafond.
- [ ] Vérifier séparément les paramètres de cadence `INRSEND_CAMPAIGN_*` par boîte et la politique de réputation. Ils continuent de réguler les lots, les pauses et les quotas d’envoi. Voir [la note sur les destinataires de campagne](INRSEND_CAMPAIGN_RECIPIENTS_2026-12-18.md).

## Pipeline média universel — activation progressive

- [ ] `NEXT_PUBLIC_MEDIA_PIPELINE_UPLOADS_V1=true` uniquement pendant la phase de test contrôlée puis à la bascule finale.
- [ ] `NEXT_PUBLIC_MEDIA_PIPELINE_WORKSPACE_V1=true` uniquement après la migration Storage étape 3 et pour activer la persistance dès insertion de l’étape 4.
- [ ] `MEDIA_PIPELINE_IMAGE_NORMALIZATION_V1=true` uniquement après la migration SQL Étape 5 pour activer le worker Sharp et les variantes canonique / IA / miniature.
- [ ] Migration `2026-07-29_media_pipeline_step3_universal_direct_upload.sql` exécutée avant activation.
- [ ] Migration `2026-07-29_media_pipeline_step5_image_normalization.sql` exécutée avant activation du flag image.
- [ ] Buckets `booster` et `inrcy-pro-media` contrôlés avec le SQL de vérification Étape 3.
- [ ] Dans Supabase > Storage > Settings, vérifier que la limite globale d’upload est au moins égale au plafond réellement retenu pour iNrCy ; la limite globale reste prioritaire sur celle des buckets.
- [ ] `MEDIA_PIPELINE_VIDEO_NORMALIZATION_V1=true` uniquement après la migration SQL Étape 6 pour activer le worker FFmpeg et les variantes vidéo.
- [ ] `MEDIA_PIPELINE_UNIFIED_CONSUMPTION_V1=true` uniquement après la migration SQL Étape 7 pour faire relire les variantes normalisées par les routes serveur.
- [ ] `NEXT_PUBLIC_MEDIA_PIPELINE_UNIFIED_CONSUMPTION_V1=true` avec le flag serveur Étape 7 pour joindre la référence du workspace à Générer, Publier et Programmer.

## Pipeline média universel — certification Étape 9

Avant chaque redéploiement de palier :

- [ ] lancer `npm run verify:media-pipeline:rollout` avec les variables du déploiement ;
- [ ] vérifier que le palier annoncé correspond à `disabled`, `server_foundation`, `workspace_canary`, `unified_canary` ou `full_cutover` ;
- [ ] refuser tout déploiement classé `invalid` ;
- [ ] se rappeler que chaque modification d'un `NEXT_PUBLIC_*` exige un nouveau build Vercel ;
- [ ] lancer `npm run smoke:media-pipeline` après le déploiement ;
- [ ] au palier final, lancer les deux commandes avec `REQUIRE_MEDIA_PIPELINE_CUTOVER=1` ;
- [ ] exécuter `ops/sql/2026-07-29_media_pipeline_step9_final_certification.sql` ;
- [ ] vérifier `checks.media_pipeline` dans `/api/health/internal` ;
- [ ] vérifier que `inrcy-pro-media` reste privé ;
- [ ] vérifier l'absence de jobs avec lease expirée persistante ;
- [ ] conserver les routes historiques tant que la période d'observation n'est pas terminée.

- [ ] `HEYGEN_API_KEY` — clé API HeyGen V3 dédiée, secret serveur sur Production ; aucun préfixe public. Le moteur `heygen-avatar` utilise l’API directe et la reprise privée des rendus.
