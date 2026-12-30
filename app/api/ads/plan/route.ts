import { readMetaAdsPlanIntent } from "@/lib/adsMetaPlanIntent";
import { ADS_BUDGET_RECOMMENDATION_INSTRUCTIONS, adsRequestedDurationDays } from "@/lib/adsBudgetRecommendation";
import { readOpenaiAdsPlanIntent, selectOpenaiAdsPlanLocations } from "@/lib/adsOpenaiPlanIntent";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { adsBadOriginResponse, adsPilotOnlyResponse, adsRequestOriginAllowed, isAdsChannelUserAllowed, requirePremiumAdsUser } from "@/lib/adsServer";
import {
  adsCampaignPlanValidationIssueCodes,
  assessAdsCampaignPlanReview,
  isReviewableAdsCampaignPlan,
  normalizeAdsCampaignPlan,
  normalizeLinkedInCampaignPlanResponse,
  linkedInAdsCampaignPlanResponseSchema,
  pinterestAdsCampaignPlanResponseSchema,
  plannedAdsChannelPlanPrompt,
  type AdsCampaignPlan,
} from "@/lib/adsCampaignPlan";
import { getPlannedAdsChannelCapability, isPlannedAdsChannel } from "@/lib/adsChannelCapabilities";
import {
  AdsCampaignModelChainError,
  adsPlanNeedsTrustedLocation,
  generateAdsCampaignWithFallback,
} from "@/lib/adsCampaignIntelligence";
import { isAdsChannelId, type AdsChannelId } from "@/lib/adsValidation";
import { resolveAdsCampaignDestination, verifiedAdsDestinationUrl } from "@/lib/adsDestination";
import { readPreparedAdsPlanIntent } from "@/lib/adsPreparedPlanIntent";
import { readPinterestAdsPlanIntent, selectPinterestAdsPlanLocations } from "@/lib/adsPinterestPlanIntent";
import { readGoogleAdsPlanIntent, selectGoogleAdsPlanLocations } from "@/lib/adsGooglePlanIntent";
import { normalizeGoogleTargetLocationLabels } from "@/lib/adsGoogleLocations";
import { readLinkedInAdsPlanIntent, selectLinkedInAdsPlanLocations } from "@/lib/adsLinkedInPlanIntent";
import { normalizeLinkedInDeliverySuggestion, readLinkedInHumanDeliveryConstraints } from "@/lib/adsLinkedInPlanDelivery";
import { ADS_PLAN_EDITORIAL_INSTRUCTIONS, ADS_PLAN_STRATEGY_INSTRUCTIONS, adsWritingLanguageInstruction, adsPlanQualityRepairInstructions, adsPlanRepairDetails, canRepairAdsPlanQuality, selectAdsPlanLocations } from "@/lib/adsPlanQuality";
import { aiGenerateJSON, getAiGenerationAttemptTrace } from "@/lib/aiGatewayClient";
import { createAiOperationBudget, getAiFeaturePolicy } from "@/lib/aiGatewayPolicy";
import { ADS_PLAN_CONTEXT_TOO_LARGE_MESSAGE, AdsPlanPromptBudgetError, buildAdsPlanBudgetedPrompt } from "@/lib/adsPlanPromptBudget";
import { buildNormalizedAiGenerationProfile } from "@/lib/aiGenerationProfile";
import { buildAiContentLocationPromptPayload } from "@/lib/aiContentLocation";
import { EMPTY_AI_MEMORY, normalizeAiMemory } from "@/lib/aiMemory";
import { reserveAiCredits, commitAiCredits, rollbackAiCredits, type AiCreditReservation } from "@/lib/aiUsageQuota";
import { resolveProfessionalCompanyNameFromProfile } from "@/lib/professionalBusinessIdentity";
import { enforceRateLimit } from "@/lib/rateLimit";
import { captureApiException } from "@/lib/observability/sentry";
import { getRequestId } from "@/lib/observability/request";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getChannelConnectionStates } from "@/lib/channelConnectionState";

export const maxDuration = 120;

function clean(value: unknown, max: number) {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, max);
}

function compactList(value: readonly string[] | undefined, maxItems: number, maxLength: number) {
  return (value || []).map((item) => clean(item, maxLength)).filter(Boolean).slice(0, maxItems);
}

type ContextQueryResult<T> = {
  data: T | null;
  error: unknown | null;
};

type MemoryContextRecord = { memory?: unknown };
type BusinessContextRecord = {
  company_legal_name?: unknown;
  company_name?: unknown;
  business_name?: unknown;
  [key: string]: unknown;
};
type ProfessionalContextRecord = { company_legal_name?: unknown; hq_country?: unknown };
type CampaignHistoryContextRecord = { name?: unknown; provider?: unknown };
type PublicationHistoryContextRecord = {
  title?: unknown;
  content?: unknown;
  cta?: unknown;
  idea?: unknown;
};

function contextErrorCode(error: unknown) {
  if (!error || typeof error !== "object") return "unknown";
  return clean((error as { code?: unknown }).code, 80) || "unknown";
}

const ENGINE_ERROR_CODES = new Set([
  "ai_gateway_rate_limit", "ai_gateway_auth", "ai_gateway_unavailable", "ai_gateway_invalid_request",
  "ai_gateway_request_failed", "ai_gateway_invalid_output", "ai_gateway_account_limit_reached",
  "ai_gateway_guard_unavailable", "ai_operation_budget_exceeded", "ai_operation_deadline_exceeded",
  "ads_plan_input_budget_exceeded", "fetch_timeout", "ETIMEDOUT", "ECONNRESET", "ENOTFOUND",
]);

function safeEngineErrorCode(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  return typeof code === "string" && ENGINE_ERROR_CODES.has(code) ? code : "unknown";
}

function safeEngineStatus(error: unknown) {
  const status = error && typeof error === "object" && "status" in error ? error.status : null;
  return typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined;
}

function planRequestId(request: Request) {
  const candidate = getRequestId(request) || "";
  return /^[A-Za-z0-9_-]{8,100}$/.test(candidate) ? candidate : randomUUID();
}

type PlanFailureCode =
  | "ADS_PROFILE_CONTEXT_UNAVAILABLE"
  | "ADS_PLAN_CONTEXT_TOO_LARGE"
  | "ADS_PLAN_TIMEOUT"
  | "ADS_PLAN_ENGINE_RATE_LIMITED"
  | "ADS_PLAN_ENGINE_UNAVAILABLE"
  | "ADS_PLAN_RESPONSE_INCOMPLETE"
  | "ADS_PLAN_GENERATION_FAILED";

function generationFailureCode(error: unknown): PlanFailureCode {
  if (error instanceof AdsCampaignModelChainError) {
    if (error.lastAttemptIncomplete) return "ADS_PLAN_RESPONSE_INCOMPLETE";
    if (error.lastError) return generationFailureCode(error.lastError);
    if (error.hadIncompleteResponse) return "ADS_PLAN_RESPONSE_INCOMPLETE";
  }
  const code = error && typeof error === "object"
    ? (error as { code?: unknown }).code
    : undefined;
  const name = error instanceof Error ? error.name : "";
  if (error instanceof AdsPlanPromptBudgetError || code === "ads_plan_input_budget_exceeded") return "ADS_PLAN_CONTEXT_TOO_LARGE";
  if (code === "ai_operation_deadline_exceeded" || code === "fetch_timeout" ||
      name === "FetchTimeoutError" || name === "AbortError" || name === "TimeoutError") return "ADS_PLAN_TIMEOUT";
  if (code === "ai_gateway_rate_limit") return "ADS_PLAN_ENGINE_RATE_LIMITED";
  if (code === "ai_gateway_auth" || code === "ai_gateway_unavailable") return "ADS_PLAN_ENGINE_UNAVAILABLE";
  if (code === "ai_gateway_invalid_output") return "ADS_PLAN_RESPONSE_INCOMPLETE";
  return "ADS_PLAN_GENERATION_FAILED";
}

function publicPlanError(code: PlanFailureCode, message: string, status: number, requestId: string) {
  return NextResponse.json(
    { error: message, code, requestId },
    { status, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } },
  );
}

function planFailureStatus(code: PlanFailureCode) {
  return code === "ADS_PLAN_TIMEOUT" ? 504 : code === "ADS_PLAN_CONTEXT_TOO_LARGE" ? 422
    : code === "ADS_PROFILE_CONTEXT_UNAVAILABLE" || code === "ADS_PLAN_ENGINE_UNAVAILABLE" ? 503 : 502;
}

function planIsReadyForReview(plan: AdsCampaignPlan, provider: AdsChannelId) {
  return isReviewableAdsCampaignPlan(plan, provider);
}

function reportPlanFailure(args: {
  request: Request;
  requestId: string;
  provider: string;
  code: PlanFailureCode;
  stage: "context" | "generation" | "validation" | "credits";
  startedAt: number;
  error?: unknown;
}) {
  const { request, requestId, provider, code, stage, startedAt, error } = args;
  // An incomplete final response supersedes any earlier transport failure.
  const lastFailure = error instanceof AdsCampaignModelChainError
    ? error.lastAttemptIncomplete ? undefined : error.lastError
    : stage === "generation" ? error : undefined;
  const attemptTrace = getAiGenerationAttemptTrace(lastFailure);
  const engine = lastFailure ? {
    engineCode: safeEngineErrorCode(lastFailure),
    engineStatus: safeEngineStatus(lastFailure),
    engineStage: attemptTrace?.lastStage ?? undefined,
  } : {};
  const detail = {
    requestId,
    code,
    stage,
    provider,
    elapsedMs: Date.now() - startedAt,
    ...engine,
    attemptedStages: attemptTrace?.stages || [],
    lastAttemptStage: attemptTrace?.lastStage || null,
  };
  console.error("[ads.plan] request failed", detail);
  // A fixed error code reaches Sentry, never a provider response, prompt or
  // professional profile. The request ID links this event to the server log.
  const diagnosticRequest = new Request(request.url, {
    method: request.method,
    headers: { "x-request-id": requestId },
  });
  captureApiException(diagnosticRequest, Object.assign(new Error(code), { code }), {
    area: "ads",
    operation: `POST /api/ads/plan:${stage}`,
    ...engine,
    statusCode: planFailureStatus(code),
    provider,
  });
}

/**
 * Le plan reste utile si une source d'enrichissement (mémoire, historique) est
 * momentanément indisponible. Chaque lecture reste faite avec le client RLS de
 * l'utilisateur : ce garde-fou ne contourne donc jamais les autorisations.
 */
async function readContextSource<T>(
  source: string,
  query: () => PromiseLike<ContextQueryResult<T>>,
): Promise<ContextQueryResult<T>> {
  try {
    const result = await query();
    if (result.error) {
      console.warn("[ads.plan] optional context source unavailable", {
        source,
        code: contextErrorCode(result.error),
      });
    }
    return result;
  } catch (error) {
    console.warn("[ads.plan] optional context source unavailable", {
      source,
      code: contextErrorCode(error),
    });
    return { data: null, error };
  }
}

function planSystemPrompt(provider: AdsChannelId) {
  if (isPlannedAdsChannel(provider)) return plannedAdsChannelPlanPrompt(provider);
  if (provider === "openai") return `Tu es le stratège senior d’iNr’ADS. Prépare une proposition de carte publicitaire ChatGPT Ads pour un professionnel. Il s’agit d’un brouillon à relire, jamais d’une annonce déjà approuvée ou diffusée.

Analyse l’offre réellement attestée, le besoin du client, la page de destination et les zones locales connues. Ne transforme jamais une ville ou région en campagne nationale. Ne promets aucun résultat, n’invente ni prix, témoignage, garantie, certification, donnée personnelle ni proximité fictive. Ne prétends pas qu’OpenAI recommande l’annonce ou que celle-ci fait partie d’une réponse de ChatGPT. L’audience proposée est un contexte de pertinence, pas un ciblage de personnes par attribut sensible.

Retourne uniquement un objet JSON avec exactement les clés : brand, name, campaignType, objective, conversionGoal, conversionLocation, bidStrategy, offer, destinationUrl, urlExpansion, urlExclusions, targetLocations, targetAudiences, languages, googleSearchPartners, googleDisplayExpansion, metaAudienceExpansion, metaPlacements, trackingParameters, primaryText, imageUrl, creativeUrl, creativeType, mediaStrategy, mediaBrief, callToAction, headlines, descriptions, keywords, negativeKeywords, rationale, budgetRecommendation.

Utilise campaignType="generic", objective="website_traffic", conversionGoal="website_visit", conversionLocation="website", bidStrategy="manual_review", mediaStrategy="image", creativeType="image", metaPlacements=[], keywords=[], negativeKeywords=[], googleSearchPartners=false, googleDisplayExpansion=false, metaAudienceExpansion=false. Fournis exactement un titre dans headlines, de 3 à 50 caractères, et un texte autonome dans primaryText, de 1 à 100 caractères. Mets exactement le même texte dans descriptions[0], sans variante cachée. N’écris jamais une phrase coupée, un mot coupé ou des points de suspension. Le titre et le corps doivent apporter ensemble une information concrète et une raison honnête de visiter la page. mediaBrief décrit une seule image publicitaire carrée JPG ou PNG fidèle à l’offre, nette sur mobile, sans texte incrusté ni preuve inventée. imageUrl et creativeUrl sont vides : un média réel sera choisi après analyse. La destination HTTPS doit provenir textuellement de preferredDestinationUrl, sinon reste vide. Les zones targetLocations reflètent uniquement les zones attestées dans le contexte, jamais le pays par défaut. Les profils targetAudiences servent à rédiger le message, ils ne constituent pas un ciblage d’audience personnalisée. Les autres listes peuvent rester vides si elles ne sont pas utiles. rationale explique en deux ou trois phrases l’offre, le public, le choix de la carte ChatGPT et la mesure réellement observable. Le budget et les dates explicites du brief sont conservés par le serveur : une enveloppe totale n’est jamais transformée en budget quotidien. Sans indication, analyse le budget et la durée dans budgetRecommendation ; l’enchère fixe de 1 € par clic reste un repère à confirmer sur la dernière page. Les paramètres UTM peuvent être proposés pour le suivi natif de la destination. N’invente aucune conversion ou audience personnalisée.

${ADS_PLAN_EDITORIAL_INSTRUCTIONS}
${ADS_PLAN_STRATEGY_INSTRUCTIONS}`;
  return `Tu es le stratège senior d’iNr’ADS. Tu prépares un PLAN DE CAMPAGNE pour ${provider}.

Tu aides un professionnel qui ne maîtrise pas la publicité. Toutes les valeurs seront contrôlées, corrigées et validées humainement avant une éventuelle diffusion. Tu ne déclenches jamais une publication et tu ne prétends jamais qu’une campagne est approuvée ou diffusée.

Utilise seulement les faits fournis. N’invente jamais de certification, prix, promotion, résultat, disponibilité, zone ou promesse commerciale. Si une donnée n’est pas connue, laisse le champ prudent ou vide plutôt que de l’inventer.

Avant de répondre, mène silencieusement une analyse complète :
1. compréhension de l’activité, de l’offre et de la différence réelle du professionnel ;
2. adéquation entre objectif, action de conversion, destination et friction potentielle ;
3. intention de recherche ou d’audience, zones, langues et exclusions utiles ;
4. cohérence entre le type de campagne, le format média, les messages et l’appel à l’action ;
5. respect des contraintes éditoriales, vocabulaire interdit et preuves réellement disponibles ;
6. plan de mesure réaliste : action observable, paramètres de suivi seulement si techniquement justifiés ;
7. budget et enchères : choisir une stratégie simple adaptée à la maturité des conversions. Sans historique chiffré fiable, ne crée ni CPA/ROAS cible, ni prévision de clics ou de ventes ;
8. qualité finale de la structure : chaque rubrique utile doit être remplie avec un choix précis et cohérent, que le professionnel peut relire sans jargon.
Si le contexte contient un objectif d’analyse explicite, traite-le comme une direction prioritaire : vérifie sa cohérence avec l’activité, puis construis la campagne la plus adaptée à cet objectif. Si l’analyse est libre, déduis l’angle le plus utile à partir de l’iNrADN sans demander au professionnel de reformuler les informations déjà connues.
Ne révèle pas ce raisonnement intermédiaire : retourne uniquement le JSON demandé. Préfère une campagne focalisée, mesurable et réaliste à une proposition qui essaie de tout faire. Ne laisse pas une rubrique vide quand une recommandation fondée sur le contexte est possible. Ne remplis jamais une rubrique avec une généralité interchangeable. Explique les choix dans rationale en langage professionnel, sans prétendre connaître des statistiques absentes.

Retourne un objet JSON avec exactement ces clés :
brand, name, campaignType, objective, conversionGoal, conversionLocation, bidStrategy, offer, destinationUrl, urlExpansion, urlExclusions, targetLocations, targetAudiences, languages, googleSearchPartners, googleDisplayExpansion, metaAudienceExpansion, metaPlacements, trackingParameters, primaryText, imageUrl, creativeUrl, creativeType, mediaStrategy, mediaBrief, callToAction, headlines, descriptions, keywords, negativeKeywords, rationale, budgetRecommendation.

Valeurs autorisées :
- campaignType : search | performance_max | display | video | demand_gen | shopping | meta_sales | meta_leads | meta_traffic | meta_awareness | generic
- objective : leads | sales | website_traffic | awareness | engagement | app_promotion
- conversionGoal : quote_request | lead_form | phone_call | website_visit | purchase | message | store_visit | custom
- conversionLocation : website | instant_form | messaging | phone | store
- bidStrategy : maximize_conversions | maximize_clicks | maximize_value | target_cpa | target_roas | manual_review
- mediaStrategy : search_text | image | video | mixed | product_feed
- creativeType : image | video
- metaPlacements : tableau parmi facebook_feed | instagram_feed | stories | reels | messenger

L’historique éditorial et les noms de campagnes passées servent seulement à éviter les répétitions : ils ne prouvent ni une offre actuelle, ni une promesse, ni un ciblage. Seules les zones sélectionnées dans zones définissent le périmètre de cette campagne. Un ancien nom contenant « France » ne justifie jamais une campagne nationale.
${ADS_PLAN_EDITORIAL_INSTRUCTIONS}
${ADS_PLAN_STRATEGY_INSTRUCTIONS}
rationale utilise un langage métier clair, sans nom de champ ou code API tel que website_traffic ou maximize_clicks.
primaryText contient au plus 500 caractères pour Google et Meta. ${provider === "google" ? "Pour Google Search, c'est la synthèse rédigée de l'offre ; elle ne remplace ni les titres ni les descriptions. " : ""}Si aucun suivi des conversions n'est attesté, privilégie une visite du site mesurable avec maximize_clicks ; ne présente jamais un suivi non vérifié comme déjà configuré.
${provider === "google" ? `Pour Google Search : propose 8 à 12 requêtes distinctes et concrètes avec intention commerciale, ancrées dans les services réellement proposés. Donne 8 à 12 titres variés (30 caractères maximum chacun) et 3 à 4 descriptions complémentaires (90 caractères maximum chacune). Pour rédiger avec une marge fiable, vise 24 à 28 caractères par titre et 70 à 80 par description ; les textes naturellement plus courts conviennent, sans remplissage artificiel. Écris chaque description comme une seule phrase courte sur une idée et une action, sans accumuler marque, horaires et toutes les villes. Varie service, bénéfice vérifiable, zone connue et appel à l’action sans répétition. Ajoute 3 à 8 mots-clés négatifs seulement quand l’exclusion est clairement justifiée ; sinon laisse la liste vide. Ne promets aucun résultat et n’invente pas un lieu.
Pour Google Search : organise les requêtes autour de cette seule offre et d'une même intention d'achat ou de prise de contact, comme les termes que le client chercherait réellement. Un métier seul, un nom de réseau social ou un terme générique de visibilité ne suffit pas sans lien avec l'offre. Évite les recherches purement informatives si le but est une demande commerciale. Les titres doivent rester autonomes dans n'importe quel assemblage ; répartis-les entre service, besoin concret, bénéfice attesté, différence vérifiée, zone et action, sans simples permutations. Les descriptions apportent des informations complémentaires et une prochaine étape claire. Vérifie que les exclusions ne contredisent ni les requêtes positives ni l'offre : n'exclus pas « gratuit » si l'offre est un essai gratuit, ni « formation » pour un organisme de formation. Sans exclusion justifiée, retourne [].
Pour Google Search : garde mediaStrategy="search_text" et creativeType="image" par compatibilité du schéma, mais l’annonce publiée est uniquement textuelle (titres et descriptions). Ne promets pas de composant image et ne demande pas de génération de média : le connecteur actuel ne peut pas joindre un visuel Search via l’API Google Ads. Laisse mediaBrief, imageUrl et creativeUrl vides.
Pour Google : propose uniquement une campagne Search immédiatement prise en charge avec bidStrategy="maximize_clicks" tant qu’aucune conversion primaire active du compte n’a été vérifiée. Les objectifs humains (devis, achat) ne créent aucune action de conversion. Les langues de Search sont déduites automatiquement des annonces et de la page de destination depuis septembre 2026 ; languages décrit seulement la langue rédactionnelle, jamais un filtre natif. targetAudiences décrit le public conseillé, sans prétendre appliquer une liste ou un filtre d’audience. Précise si les partenaires du Réseau de Recherche sont pertinents et n’active l’exploration Display que si elle est cohérente. Pour Performance Max : les mots-clés deviennent des thèmes de recherche, les audiences sont des signaux, et mediaBrief décrit les images, vidéos et textes à fournir, sans prétendre qu’ils existent déjà. Pour Display, Vidéo et Demand Gen, décris le média requis, son message et son usage dans mediaBrief. Pour Shopping, recommande un flux produit seulement si des produits sont attestés.` : ""}
${provider === "meta" ? `Pour Meta : prépare une campagne Trafic vers le site immédiatement compatible avec le connecteur de démonstration : campaignType="meta_traffic", objective="website_traffic", conversionGoal="website_visit", conversionLocation="website", mediaStrategy="image", creativeType="image", callToAction="En savoir plus" et metaPlacements=["facebook_feed","instagram_feed","stories","reels"]. Rédige un primaryText concret, lisible et orienté vers l’action, avec une accroche propre à l’activité. Prépare le brief client et les zones exactes, sans prétendre transmettre des intérêts ou une expansion d’audience. keywords=[] et negativeKeywords=[]. Fournis exactement un titre et au maximum une description : une seule annonce est créée. Le serveur prépare le budget quotidien ou total, le calendrier et les enchères depuis le brief humain. Le résultat réellement optimisé est le clic sur le lien, sans Pixel ou promesse de conversion. mediaBrief décrit une création publicitaire professionnelle déclinable en deux visuels distincts : Feed 4:5 et Story/Reel 9:16, sans texte incrusté, faux résultat, attribut sensible ou promesse invérifiable. Les textes ne doivent pas attribuer au lecteur une caractéristique personnelle sensible.` : ""}
Le champ name doit permettre d’identifier l’offre, le canal et la zone si elle est connue. offer décrit le service vérifié, callToAction nomme une action réelle, mediaBrief indique le format, la scène et la preuve à montrer seulement si celle-ci est attestée. trackingParameters doit être une simple chaîne de paramètres UTM ou une chaîne vide, jamais un objet. destinationUrl doit reprendre l’URL fiable fournie dans preferredDestinationUrl ; n’invente aucune autre URL. urlExclusions ne doit contenir que des URL explicitement fournies. rationale explique en deux ou trois phrases le lien entre le besoin du professionnel, l’intention du client, le levier choisi et la mesure de conversion.`;
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const requestId = planRequestId(request);
  if (!adsRequestOriginAllowed(request)) return adsBadOriginResponse();
  const { user, errorResponse } = await requirePremiumAdsUser();
  if (errorResponse || !user) return errorResponse;

  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const provider = isAdsChannelId(body.provider) ? body.provider : null;
  const intent = clean(body.intent, 1_200);
  const analysisMode = body.analysisMode === "goal" ? "goal" as const : "open" as const;
  const analysisObjective = clean(body.analysisObjective, 1_200);
  const destinationUrl = clean(body.destinationUrl, 2_000);
  let timezone = "Europe/Paris";
  if (typeof body.timezone === "string" && body.timezone.length <= 100) {
    try { timezone = new Intl.DateTimeFormat("en-GB", { timeZone: body.timezone }).resolvedOptions().timeZone; }
    catch { /* An invalid browser zone cannot replace the explicit Paris default. */ }
  }
  const now = new Date(startedAt).toISOString();
  if (!provider) return NextResponse.json({ error: "Choisissez d’abord un canal publicitaire." }, { status: 400 });
  if (!(await isAdsChannelUserAllowed(user.authUserId, user.activeUserId, provider))) return adsPilotOnlyResponse();
  if (analysisMode === "goal" && !analysisObjective) {
    return NextResponse.json({ error: "Décrivez l’objectif que vous souhaitez confier à iNrCy." }, { status: 400 });
  }
  const professionalIntent = analysisObjective || intent;
  const locationsAreSelected = provider === "linkedin" || provider === "google" || provider === "pinterest" || provider === "meta" || provider === "openai" || provider === "x" || provider === "tiktok";
  const preparedHumanConstraints = provider === "x" || provider === "tiktok" ? readPreparedAdsPlanIntent({ provider, intent: professionalIntent, now, timezone }) : null;
  if (preparedHumanConstraints?.error) return NextResponse.json({ error: preparedHumanConstraints.error, code: "ADS_PREPARED_PLAN_DELIVERY_INVALID", requestId }, { status: 400 });
  const metaHumanConstraints = provider === "meta" ? readMetaAdsPlanIntent({ intent: professionalIntent, now, timezone }) : null;
  if (metaHumanConstraints?.error) return NextResponse.json({ error: metaHumanConstraints.error, code: "ADS_META_PLAN_BUDGET_INVALID", requestId }, { status: 400 });
  const openaiHumanConstraints = provider === "openai" ? readOpenaiAdsPlanIntent({ intent: professionalIntent, now, timezone }) : null;
  if (openaiHumanConstraints?.error) return NextResponse.json({ error: openaiHumanConstraints.error, code: "ADS_OPENAI_PLAN_BUDGET_INVALID", requestId }, { status: 400 });
  const pinterestHumanConstraints = provider === "pinterest" ? readPinterestAdsPlanIntent({ intent: professionalIntent, now, timezone }) : null;
  if (pinterestHumanConstraints?.error) return NextResponse.json({ error: pinterestHumanConstraints.error, code: "ADS_PINTEREST_PLAN_BUDGET_INVALID", requestId }, { status: 400 });
  const googleHumanConstraints = provider === "google" ? readGoogleAdsPlanIntent({ intent: professionalIntent, now, timezone }) : null;
  if (googleHumanConstraints?.error) return NextResponse.json({ error: googleHumanConstraints.error, code: "ADS_GOOGLE_PLAN_BUDGET_INVALID", requestId }, { status: 400 });
  const linkedinHumanConstraints = provider === "linkedin" ? readLinkedInAdsPlanIntent(professionalIntent) : null;
  if (linkedinHumanConstraints?.budgetIssue) {
    return NextResponse.json({
      error: linkedinHumanConstraints.budgetIssue === "conflicting_budget"
        ? "Votre brief indique plusieurs montants de budget contradictoires. Précisez une seule enveloppe totale ou un seul budget quotidien."
        : linkedinHumanConstraints.budgetIssue === "combined_budget_unsupported"
          ? "Ce parcours LinkedIn utilise soit une enveloppe totale, soit un budget quotidien. Choisissez une seule de ces limites pour conserver exactement votre demande."
        : "Précisez un budget quotidien entre 5 et 500 € ou une enveloppe totale entre 5 et 45 000 €.",
      code: "ADS_LINKEDIN_PLAN_BUDGET_INVALID", requestId,
    }, { status: 400 });
  }
  const humanDelivery = provider === "linkedin" ? readLinkedInHumanDeliveryConstraints({ intent: professionalIntent, now, timezone }) : null;
  const humanDeliveryCheck = provider === "linkedin" ? normalizeLinkedInDeliverySuggestion(undefined, { intent: professionalIntent, now, timezone }) : null;
  if (humanDelivery?.error || humanDeliveryCheck?.error) {
    return NextResponse.json({ error: humanDelivery?.error || humanDeliveryCheck?.error, code: "ADS_LINKEDIN_PLAN_DELIVERY_INVALID", requestId }, { status: 400 });
  }

  const limited = await enforceRateLimit({ name: "ads_plan", identifier: user.authUserId, limit: 24, window: "1 d" });
  if (limited) return limited;

  const [memoryResult, businessResult, profileResult, historyResult, publicationHistoryResult, channelStates] = await Promise.all([
    readContextSource("ai_memory", () => user.supabase
      .from("business_ai_memories")
      .select("memory")
      .eq("account_id", user.activeUserId)
      .maybeSingle() as PromiseLike<ContextQueryResult<MemoryContextRecord>>),
    readContextSource("business_profile", () => user.supabase
      .from("business_profiles")
      .select("*")
      .eq("user_id", user.activeUserId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle() as PromiseLike<ContextQueryResult<BusinessContextRecord>>),
    readContextSource("professional_profile", () => user.supabase
      .from("profiles")
      .select("company_legal_name,hq_country")
      .eq("user_id", user.activeUserId)
      .maybeSingle() as PromiseLike<ContextQueryResult<ProfessionalContextRecord>>),
    readContextSource("campaign_history", () => supabaseAdmin
      .from("ads_campaigns")
      .select("name,provider,created_at")
      .eq("user_id", user.activeUserId)
      .order("created_at", { ascending: false })
      .limit(8) as PromiseLike<ContextQueryResult<CampaignHistoryContextRecord[]>>),
    readContextSource("publication_history", () =>
      user.supabase
        .from("publications")
        .select("title,content,cta,idea,created_at")
        .eq("user_id", user.activeUserId)
        .order("created_at", { ascending: false })
        .limit(6) as PromiseLike<ContextQueryResult<PublicationHistoryContextRecord[]>>),
    getChannelConnectionStates(user.supabase, user.activeUserId).catch((error) => {
      console.warn("[ads.plan] optional channel destination unavailable", { code: contextErrorCode(error) });
      return null;
    }),
  ]);

  const hasReadableProfessionalProfile = Boolean(profileResult.data || businessResult.data);
  if (!hasReadableProfessionalProfile && (businessResult.error || profileResult.error)) {
    reportPlanFailure({
      request, requestId, provider, code: "ADS_PROFILE_CONTEXT_UNAVAILABLE",
      stage: "context", startedAt,
    });
    return publicPlanError(
      "ADS_PROFILE_CONTEXT_UNAVAILABLE",
      "Les informations de votre profil sont momentanément indisponibles. Réessayez dans un instant.",
      503,
      requestId,
    );
  }

  const companyName = resolveProfessionalCompanyNameFromProfile(
    profileResult.data?.company_legal_name,
    businessResult.data?.company_legal_name,
    businessResult.data?.company_name,
    businessResult.data?.business_name,
  );
  const memory = normalizeAiMemory(memoryResult.data?.memory || EMPTY_AI_MEMORY, { includePremium: true });
  const profile = buildNormalizedAiGenerationProfile({
    profile: profileResult.data,
    business: businessResult.data,
    idea: analysisObjective || intent,
    theme: `Campagne ${provider}`,
  });
  const trustedBusinessCountry = clean(
    profileResult.data?.hq_country
      ?? businessResult.data?.hq_country
      ?? businessResult.data?.hqCountry
      ?? businessResult.data?.country,
    120,
  );
  const profileWebsiteUrl = [
    businessResult.data?.website,
    businessResult.data?.website_url,
    businessResult.data?.site_url,
  ].map(verifiedAdsDestinationUrl).find(Boolean) || "";
  const websiteDestination = resolveAdsCampaignDestination({
    profileWebsiteUrl,
    connectedWebsiteUrl: channelStates?.site_web.connected ? channelStates.site_web.url : null,
  });
  const resolvedDestination = resolveAdsCampaignDestination({
    explicitUrl: destinationUrl,
    profileWebsiteUrl,
    connectedWebsiteUrl: channelStates?.site_web.connected ? channelStates.site_web.url : null,
    googleBusinessConnected: channelStates?.gmb.connected,
    googleBusinessUrl: channelStates?.gmb.url,
  });
  const campaignLocations = (provider === "linkedin" ? selectLinkedInAdsPlanLocations : provider === "google" ? selectGoogleAdsPlanLocations : provider === "x" || provider === "tiktok" ? selectOpenaiAdsPlanLocations : selectAdsPlanLocations)({
    locations: compactList(profile.business.interventionZones, 20, 120),
    city: clean(profile.business.city, 100),
    country: trustedBusinessCountry,
    intent: professionalIntent,
  });
  const context = {
    companyName,
    sector: profile.business.sectorLabel,
    profession: profile.business.professionLabel,
    description: clean(profile.business.description || memory.detailedDescription, 1_000),
    localContext: {
      city: clean(profile.business.city, 100),
      postalCode: clean(profile.business.postalCode, 24),
      openingHours: clean(profile.business.openingHours, 600),
      website: websiteDestination.url,
      googleBusinessUrl: channelStates?.gmb.connected ? channelStates.gmb.url : null,
    },
    services: compactList(profile.business.services.length ? profile.business.services : memory.specialties, 12, 120),
    zones: campaignLocations,
    audiences: compactList(profile.business.customerTypologies.length ? profile.business.customerTypologies : memory.targetAudiences, 12, 160),
    strengths: compactList([...profile.business.strengths, ...memory.differentiators], 12, 160),
    customerNeeds: compactList(memory.customerNeeds, 12, 160),
    values: compactList(memory.values, 10, 120),
    brandPersonality: compactList(memory.brandPersonality, 10, 120),
    commitments: compactList(memory.commitments, 10, 160),
    preferredVocabulary: compactList(memory.preferredVocabulary, 16, 100),
    restrictions: compactList(memory.forbiddenVocabulary, 12, 120),
    offers: clean(memory.offersAndArguments || memory.keyArguments, 1_200),
    proofPointsAndObjections: clean(memory.proofsAndObjections, 1_600),
    objectionResponses: clean(memory.objectionResponses, 1_200),
    editorialStrategy: clean(memory.editorialStrategy, 1_000),
    campaignCalendar: clean(memory.campaignCalendar, 800),
    communicationPreferences: {
      ...(buildAiContentLocationPromptPayload(profile)
        ? { editorialLocation: buildAiContentLocationPromptPayload(profile) }
        : {}),
      language: profile.preferences.language,
      tone: profile.preferences.tone,
      style: profile.preferences.communicationStyle,
      creativity: profile.preferences.creativity,
      voice: profile.preferences.voice,
      addressMode: profile.preferences.addressMode,
      commercialLevel: profile.preferences.commercialLevel,
      preferredAngle: profile.preferences.preferredAngle,
      preferredCallToAction: profile.preferences.preferredCta,
      customInstructions: clean(profile.preferences.customInstructions, 1_400),
      forbiddenInstructions: clean(profile.preferences.forbiddenInstructions, 1_000),
      likedExample: clean(profile.preferences.likedExample, 800),
      likedExample2: clean(profile.preferences.likedExample2, 800),
    },
    referenceDocuments: memory.referenceDocuments
      .filter((document) => document.status === "analysed")
      .map((document) => ({
        name: clean(document.name, 180),
        note: clean(document.note, 280),
        excerpt: clean(document.extractedText, 900),
      }))
      .filter((document) => document.note || document.excerpt)
      .slice(0, 3),
    history: (historyResult.data || []).map((item: { name?: unknown; provider?: unknown }) => ({
      name: clean(item.name, 100),
      provider: clean(item.provider, 40),
    })),
    recentPublications: (publicationHistoryResult.data || []).map((item: {
      title?: unknown;
      content?: unknown;
      cta?: unknown;
      idea?: unknown;
    }) => ({
      title: clean(item.title, 120),
      content: clean(item.content, 360),
      callToAction: clean(item.cta, 100),
      idea: clean(item.idea, 160),
    })),
    analysisDirection: analysisMode === "goal"
      ? { mode: "objectif précis", objective: analysisObjective }
      : { mode: "analyse libre", instruction: "Identifier l’angle de campagne le plus pertinent à partir de l’iNrADN." },
    professionalIntent,
    ...(linkedinHumanConstraints ? { linkedinHumanConstraints, linkedinHumanDelivery: humanDelivery?.constraints, now, timezone } : {}),
    preferredDestinationUrl: resolvedDestination.url,
    destinationSource: resolvedDestination.source,
  };
  const hasBusinessSignal = Boolean(
    context.companyName || context.description || context.services.length || context.zones.length || context.audiences.length || analysisObjective || intent,
  );
  if (!hasBusinessSignal) {
    return NextResponse.json({ error: "Ajoutez quelques informations dans iNrADN ou une intention de campagne pour qu’iNrCy prépare une proposition fiable." }, { status: 422 });
  }
  if (adsPlanNeedsTrustedLocation(provider, context.zones, context.localContext.city)) {
    return NextResponse.json({
      error: "Ajoutez une zone d’intervention ou une ville dans iNrADN avant l’analyse de ce canal.",
      code: "ADS_PLAN_LOCATION_REQUIRED",
      requestId,
    }, { status: 422, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
  }

  // The function limit also includes auth, profile reads and credit cleanup.
  // Keep time for rollback/commit and a JSON response after generation stops.
  const generationDeadlineAt = startedAt + maxDuration * 1_000 - 15_000;
  if (Date.now() >= generationDeadlineAt - 5_750) {
    reportPlanFailure({ request, requestId, provider, code: "ADS_PLAN_TIMEOUT", stage: "context", startedAt });
    return publicPlanError(
      "ADS_PLAN_TIMEOUT",
      "L’analyse a pris trop de temps. Réessayez dans un instant ou choisissez le parcours manuel.",
      504,
      requestId,
    );
  }

  let reservation: AiCreditReservation | null = null;
  let stage: "context" | "generation" | "validation" | "credits" = "context";
  const attemptedStages: string[] = [];
  let previousQualityIssues: string[] = [];
  let previousQualityDetails = "";
  try {
    const generationSystem = `${adsWritingLanguageInstruction(profile.preferences.language)}\n\n${planSystemPrompt(provider)}\n\n${ADS_BUDGET_RECOMMENDATION_INSTRUCTIONS}`;
    const responseSchema = provider === "pinterest" ? pinterestAdsCampaignPlanResponseSchema()
      : provider === "linkedin" ? linkedInAdsCampaignPlanResponseSchema() : undefined;
    const preparePrompt = () => buildAdsPlanBudgetedPrompt({
      system: generationSystem,
      context,
      // Explicit model requests use the Gateway's strict JSON transport.
      jsonMode: "strict",
      responseSchema,
      maxInputChars: getAiFeaturePolicy("ads.generate").maxInputChars,
      repair: {
        issueCodes: previousQualityIssues,
        instructions: adsPlanQualityRepairInstructions(previousQualityIssues),
        details: previousQualityDetails,
      },
    });
    // Reject an oversized indispensable core before reserving any product
    // credit or attempting a paid model. Every repair is measured again below.
    const initialPrompt = preparePrompt();
    if (initialPrompt.compacted) console.info("[ads.plan] optional input compacted", {
      requestId, provider, systemChars: initialPrompt.systemChars,
      originalInputChars: initialPrompt.originalInputChars, inputChars: initialPrompt.inputChars,
      totalChars: initialPrompt.totalChars, maxInputChars: initialPrompt.maxInputChars,
    });
    stage = "credits";
    const quota = await reserveAiCredits({ supabase: user.supabase, userId: user.activeUserId, action: "ads", credits: 1 });
    if (quota.errorResponse) return quota.errorResponse;
    reservation = quota.reservation;
    stage = "generation";
    const budget = createAiOperationBudget("ads.generate", { maxCalls: 4, maxReservedOutputTokens: 32_000 });
    const result = await generateAdsCampaignWithFallback({
      generate: async (model, index, qualityRepair = false) => {
        try {
          const prompt = preparePrompt();
          return await aiGenerateJSON<Record<string, unknown>>({
            feature: "ads.generate",
            accountId: user.activeUserId,
            budget,
            model: model,
            // Ads owns Terra → Claude → Mistral → Gemini and one optional
            // primary repair, with four actual calls total and one deadline.
            allowProviderFallback: false,
            system: prompt.system,
            input: prompt.input,
            ...(provider === "pinterest" ? { responseSchema: pinterestAdsCampaignPlanResponseSchema() } : {}),
            ...(provider === "linkedin" ? {
              responseSchema: linkedInAdsCampaignPlanResponseSchema(),
              normalizeResponseBeforeValidation: (response: unknown) => normalizeLinkedInCampaignPlanResponse(response, {
                provider, intent: professionalIntent, locations: context.zones, country: trustedBusinessCountry,
                locationsAreSelected: true, now, timezone,
              }),
            } : {}),
            maxOutputTokens: qualityRepair ? 4_000 : 8_000,
            timeoutMs: qualityRepair ? 25_000 : [42_000, 34_000, 22_000, 15_000][index],
            deadlineAt: generationDeadlineAt,
            onStage: (attemptStage) => {
              attemptedStages.push(`${model}:${attemptStage}`);
              console.info("[ads.plan] generation stage started", { requestId, provider, model, attemptStage });
            },
          });
        } catch (error) {
          const trace = getAiGenerationAttemptTrace(error);
          console.warn("[ads.plan] model attempt rejected", {
            requestId,
            provider,
            model,
            attempt: index + 1,
            stage: "generation",
            reasonCode: generationFailureCode(error),
            engineCode: safeEngineErrorCode(error),
            engineStatus: safeEngineStatus(error),
            attemptedStages: trace?.stages || [],
          });
          throw error;
        }
      },
      validate: (rawPlan, model) => {
        stage = "validation";
        if (provider === "meta") {
          // The assisted path finishes on the currently implemented Meta
          // adapter. Manual mode still exposes the other objectives as drafts.
          rawPlan.campaignType = "meta_traffic";
          rawPlan.objective = "website_traffic";
          rawPlan.conversionGoal = "website_visit";
          rawPlan.conversionLocation = "website";
          rawPlan.mediaStrategy = "image";
          rawPlan.creativeType = "image";
          rawPlan.callToAction = "En savoir plus";
          rawPlan.metaPlacements = ["facebook_feed", "instagram_feed", "stories", "reels"];
        }
        if (provider === "google") {
          // The assisted route promises a campaign the implemented adapter can publish.
          rawPlan.campaignType = "search";
          rawPlan.bidStrategy = "maximize_clicks";
          rawPlan.mediaStrategy = "search_text";
          rawPlan.creativeType = "image";
        }
        if (provider === "pinterest") {
          const native = rawPlan.channelDraft && typeof rawPlan.channelDraft === "object" && !Array.isArray(rawPlan.channelDraft) ? rawPlan.channelDraft as Record<string, unknown> : {};
          const objectiveType = native.objectiveType === "AWARENESS" || !resolvedDestination.url ? "AWARENESS" : "CONSIDERATION";
          rawPlan.channelDraft = { ...native, objectiveType, intendedPromotionType: "STANDARD_AD", creativeType: "REGULAR", targetingMode: "automatic", conversionEvent: null };
          rawPlan.objective = objectiveType === "AWARENESS" ? "awareness" : "website_traffic";
          rawPlan.conversionGoal = "website_visit"; rawPlan.conversionLocation = "website";
          rawPlan.bidStrategy = "maximize_clicks"; rawPlan.keywords = [];
          rawPlan.mediaStrategy = "image"; rawPlan.creativeType = "image";
        }
        if (isPlannedAdsChannel(provider)) rawPlan.campaignType = "generic";
        // A model cannot verify a URL or location. Retain only user context.
        rawPlan.destinationUrl = resolvedDestination.url;
        rawPlan.urlExclusions = [];
        const trustedLocations = context.zones.length
          ? context.zones
          : context.localContext.city ? [context.localContext.city] : [];
        const targetLocations = provider === "google"
          ? normalizeGoogleTargetLocationLabels(selectGoogleAdsPlanLocations({ locations: trustedLocations, intent: professionalIntent, country: trustedBusinessCountry }))
          : provider === "pinterest" ? selectPinterestAdsPlanLocations({ locations: trustedLocations, intent: professionalIntent, country: trustedBusinessCountry }) : provider === "meta" || provider === "openai" || provider === "x" || provider === "tiktok" ? selectOpenaiAdsPlanLocations({ locations: trustedLocations, intent: professionalIntent, country: trustedBusinessCountry }) : trustedLocations;
        rawPlan.targetLocations = targetLocations;
        if (typeof rawPlan.trackingParameters !== "string") rawPlan.trackingParameters = "";
        const candidate = normalizeAdsCampaignPlan(rawPlan, {
          provider,
          companyName,
          destinationUrl: resolvedDestination.url,
          locations: targetLocations,
          country: trustedBusinessCountry,
          intent: professionalIntent,
          locationsAreSelected,
          now, timezone,
          audiences: context.audiences,
          services: context.services,
        });
        if (!targetLocations.length) candidate.targetLocations = [];
        const review = assessAdsCampaignPlanReview(candidate, provider);
        // A fresh analysis must supply a reasoned budget and duration. Legacy
        // saved drafts remain readable, but their defaults are not AI advice.
        if (!candidate.budgetRecommendation) {
          review.reviewable = false;
          review.issueCodes.push("missing_budget_recommendation");
        }
        if (!review.reviewable) {
          const issueCodes = [...new Set([...review.issueCodes, ...adsCampaignPlanValidationIssueCodes(rawPlan, {
            provider,
            companyName,
            destinationUrl: resolvedDestination.url,
            locations: targetLocations,
            country: trustedBusinessCountry,
            intent: professionalIntent,
            locationsAreSelected,
            now, timezone,
            audiences: context.audiences,
            services: context.services,
          })])];
          previousQualityIssues = issueCodes;
          previousQualityDetails = adsPlanRepairDetails(candidate, provider);
          console.warn("[ads.plan] model attempt rejected", {
            requestId,
            provider,
            model,
            stage: "validation",
            reasonCode: "ADS_PLAN_RESPONSE_INCOMPLETE",
            issueCodes,
          });
          return null;
        }
        console.info("[ads.plan] model response accepted", {
          requestId,
          provider,
          model,
          stage: "validation",
          reasonCode: "ADS_PLAN_RESPONSE_VALID",
        });
        return planIsReadyForReview(candidate, provider) ? candidate : null;
      },
      canRepairPrimary: () => canRepairAdsPlanQuality(previousQualityIssues, generationDeadlineAt - Date.now()),
      onAttempt: (model, index, qualityRepair = false) => {
        stage = "generation";
        console.info("[ads.plan] model attempt", { requestId, provider, model, attempt: index + 1, qualityRepair });
      },
      shouldRetry: (error) => {
        const code = error && typeof error === "object"
          ? (error as { code?: unknown }).code : undefined;
        // Quota, cost, auth and malformed requests are hard stops, not provider
        // outages. Trying another paid model cannot make them safe or valid.
        return ![
          "ai_operation_budget_exceeded",
          "ai_operation_deadline_exceeded",
          "ai_gateway_account_limit_reached",
          "ai_gateway_guard_unavailable",
          "ai_gateway_auth",
          "ai_gateway_invalid_request",
          "ads_plan_input_budget_exceeded",
        ].includes(String(code || ""));
      },
    });
    const plan = result.plan;
    stage = "credits";
    await commitAiCredits(reservation);
    console.info("[ads.plan] request completed", {
      requestId, provider, elapsedMs: Date.now() - startedAt,
      model: result.model,
      campaignType: plan.campaignType,
      headlines: plan.headlines.length,
      descriptions: plan.descriptions.length,
      keywords: plan.keywords.length,
      attemptedStages,
    });
    return NextResponse.json({
      plan: provider === "linkedin" ? { ...plan, linkedinCalendarConstraints: {
        endIsExplicit: Object.hasOwn(humanDelivery?.constraints.budget || {}, "endAt") || adsRequestedDurationDays(professionalIntent).days !== null
          || /\b(?:pendant|sur|dur[ée]e(?: de)?)\s+\d+\s*(?:jours?|semaines?|mois)\b/i.test(professionalIntent),
      } } : plan,
      requestId,
      creditsUsed: 1,
      requiresHumanReview: true,
      ...(isPlannedAdsChannel(provider) ? {
        draftOnly: true,
        publicationReady: getPlannedAdsChannelCapability(provider).publicationEnabled,
      } : {}),
      sources: [
        "iNrADN",
        ...(context.referenceDocuments.length ? ["documents de référence"] : []),
        ...(context.history.length ? ["historique iNr’ADS"] : []),
        ...(context.recentPublications.length ? ["historique éditorial"] : []),
        ...(analysisObjective ? ["objectif choisi"] : intent ? ["votre priorité"] : []),
      ],
    }, { headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
  } catch (error) {
    await rollbackAiCredits(reservation);
    const code = error instanceof AdsCampaignModelChainError || error instanceof AdsPlanPromptBudgetError || stage === "generation"
      ? generationFailureCode(error)
      : "ADS_PLAN_GENERATION_FAILED";
    reportPlanFailure({ request, requestId, provider, code, stage, startedAt, error });
    return publicPlanError(
      code,
      code === "ADS_PLAN_CONTEXT_TOO_LARGE"
        ? ADS_PLAN_CONTEXT_TOO_LARGE_MESSAGE
        : code === "ADS_PLAN_RESPONSE_INCOMPLETE"
        ? "La proposition iNrCy est incomplète après trois moteurs. Réessayez ou choisissez le parcours manuel."
        : "La génération iNrCy n’a pas pu aboutir. Réessayez dans un instant ou choisissez le parcours manuel.",
      planFailureStatus(code),
      requestId,
    );
  }
}
