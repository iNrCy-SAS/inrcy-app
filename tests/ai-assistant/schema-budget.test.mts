import * as socialScope from "../../lib/inrAssistantPremiumSocial.ts";
import * as channelRelease from "../../lib/socialChannelRelease.ts";
import assert from "node:assert/strict";
import { createHash, createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as sdk from "ai";
import * as aiMemoryModule from "../../lib/aiMemory.ts";
import * as videoClientOptions from "../../lib/aiMediaVideoClientOptions.ts";
import * as mediaModelCatalog from "../../lib/aiMediaModelCatalog.ts";
import * as ctaPhoneNumbers from "../../lib/ctaPhoneNumbers.ts";
import { fitPromptPayloadToJsonBudget } from "../../lib/aiPromptBudget.ts";
import { ACTIVITY_PROFESSION_COMPLEMENTS } from "../../lib/activityCatalogComplements/index.ts";
import { getAssistantInternalDestination } from "../../lib/inrAssistantNavigation.ts";
import * as assistantNavigation from "../../lib/inrAssistantNavigation.ts";
import * as snapshotWindow from "../../lib/stats/snapshotWindow.ts";
import { getInrAssistantNavigation, INR_ASSISTANT_NAVIGATION } from "../../lib/inrAssistantUiCommands.ts";
import { modules as siteModules } from "../sites/static-renderer.fixture.mjs";
import * as editionPolicy from "../../lib/dashboardEdition.ts";
import { assistantModelInputBudget } from "../../lib/inrAssistantAttachments.ts";
import type { LanguageModelV4, LanguageModelV4CallOptions } from "@ai-sdk/provider";
import type * as Gateway from "../../lib/inrAssistantGateway.ts";
import type * as Conversation from "../../lib/inrAssistantConversation.ts";
import type * as Guides from "../../lib/inrAssistantAppGuides.ts";
import type { InrAssistantActivity } from "../../lib/inrAssistantActivity.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CATALOGUE_COMPLEMENT_MODULES = new Set(["index.ts", "internationalTrade.ts", "travelTourism.ts", "bookPublishing.ts"]
  .map(file => resolve(ROOT, "lib/activityCatalogComplements", file)));
const ACCOUNT = "10000000-0000-4000-8000-000000000001", ACTOR = "20000000-0000-4000-8000-000000000001";
const MEDIA = "30000000-0000-4000-8000-000000000001", DRAFT = "40000000-0000-4000-8000-000000000001";
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
type Row = Record<string, unknown>;



/** Only local schema factories/public guides run; no action executor, DB or paid provider. */
function harness(options: { crmThenRead?: boolean; publicationGuideFollowup?: boolean; guideFollowup?: boolean; dnaFollowup?: boolean; dnaLanguage?: "fr" | "zh"; actionThenInputError?: boolean; ctaPartialThenInputError?: boolean; attachmentFollowup?:boolean } = {}) {
  const modules = new Map<string, Row>();
  const definitions = new Map<unknown, { name: string; description?: string }>();
  const schemas: Array<{ name: string; description?: string; schema: unknown }> = [];
  const providerCalls: LanguageModelV4CallOptions[] = [], reservations: Row[] = [];
  const generatedInputs: Array<{ system?: string; messages?: unknown }> = [];
  const publicationActions: Array<{ name: string; input: unknown }> = [];
  let actionExecutions = 0, navigationPreparations = 0;
  const untouched = () => { assert.fail("Schema budget matrix must not execute a private operation or provider request"); };
  const common: Record<string, unknown> = {
    "./inrAssistantPremiumSocial.ts": socialScope, "./socialChannelRelease.ts": channelRelease,
    "../../lib/socialChannelRelease.ts": channelRelease,
    "./ctaPhoneNumbers.ts": ctaPhoneNumbers,
    "./stats/snapshotWindow.ts": snapshotWindow,
    "./inrAssistantNavigation.ts": assistantNavigation,
    "server-only": {}, "node:crypto": { createHash, createHmac, timingSafeEqual, randomUUID },
    "@/lib/requireUser": { requireUser: untouched }, "./requireUser": { requireUser: untouched },
    "@/lib/aiGatewayConfig": { getAiGatewayCredential: () => "synthetic-no-network" },
    "./aiGatewayConfig": { getAiGatewayCredential: () => "synthetic-no-network" },
    "./aiGatewayAccountGuard": { reserveAiGatewayAccountAttempt: untouched, commitAiGatewayAccountAttempt: untouched, recordAiGatewayAccountFailure: untouched },
    "./aiGatewayOperationTelemetry": { recordAiGatewayOperationCall: untouched },
    "@/lib/aiGatewayAccountGuard": { AiGatewayGuardUnavailableError: class extends Error {},
      reserveAiGatewayAccountAttempt: async (_account: string, value: Row) => { reservations.push(value); return { id: reservations.length }; },
      commitAiGatewayAccountAttempt: async () => {}, recordAiGatewayAccountFailure: async () => {},
    },
    "@/lib/aiGatewayEconomics": { getConfiguredAiGatewayModelPricing: () => null },
    "@/lib/aiGatewayOperationTelemetry": { recordAiGatewayOperationCall() {} },
    "@/lib/upstashMode": { isUpstashEnabled: () => true },
    "./inrAssistantQuota.ts": { reserveInrAssistantRequest: async () => ({ solReserved: false }), finalizeInrAssistantRequest: async () => {} },
    "./inrAssistantBudget.ts": { reserveInrAssistantBudget: async () => ({}), finalizeInrAssistantBudget: async () => {} },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from: untouched, storage: { from: untouched } } },
    "@/lib/notificationWriter": { insertNotificationOnce: untouched },
    "./supabaseAdmin": { supabaseAdmin: { from: untouched, storage: { from: untouched } } },
    "./executionIdempotency": { acquireExecutionIdempotencyLock: untouched, completeExecutionIdempotencyLockOrThrow: untouched },
    "./aiMemory.ts": aiMemoryModule, "./aiMemory": aiMemoryModule, "./aiPromptBudget.ts": { fitPromptPayloadToJsonBudget },
    "./aiMediaGenerationContracts.ts": { normalizeAiMediaGenerationRequest: untouched },
    "./aiMediaVideoClientOptions.ts": videoClientOptions,
    "./aiMediaModelCatalog.ts": { ...mediaModelCatalog, getAiMediaImageModel: untouched, getAiMediaVideoModel: untouched, isAiMediaVideoEngineAvailable: untouched },
    "./standardAgentPolicy.ts": { isStandardAgentActionDescriptor: untouched },
    "./adsAccessPolicy.ts": { ADS_PUBLIC_CHANNELS: [] }, "./aiMediaGenerationPublicErrors.ts": { getAiMediaGenerationPublicError: untouched },
    "./observability/accountDiagnostics.ts": { readAccountDiagnosticEvents: untouched },
    "./inrstats/visibilityIndexModel.ts": { VISIBILITY_INDEX_MODEL: {} },
    "./inrAssistantCodeIndex.generated.ts": { INR_ASSISTANT_CODE_INDEX: { sourceDigest: "schema-matrix-public-guide-only" } },
    "./boosterCtaPreferences": { getPreferredCtaLabel: untouched, normalizeCtaPhone: untouched },
    "./inrBadgeSettings.ts": { normalizeInrBadgeShareSettings: untouched },
    "./metaChannelRolloutServer": { isMetaChannelPilotEnabledForActorAndAccount: untouched },
    "./channelConnectionState": { getChannelConnectionStates: untouched },
    "./bubbleAccess.ts": { buildBubbleAccessMap: untouched, isBubbleEnabled: untouched },
    "./dashboardCompletion.ts": { DASHBOARD_PROFILE_COMPLETION_SELECT: "synthetic", evaluateDashboardProfileCompletion: untouched },
    "@/lib/accountSubscriptionAccess": { getActiveSubscriptionAccountIds: untouched },
    "@/lib/accountingAccess": { hasAccountAccountingAccess: untouched },
    "./accountingAccess": { hasAccountAccountingAccess: untouched },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAccountId: untouched },
    "./dashboardEditionServer": { getDashboardEditionForAuthUser: untouched, getDashboardEditionForAccountId: untouched },
    "./accountSubscriptionAccess": { getActiveSubscriptionAccountIds: untouched },
    "../app/dashboard/dashboard.types": { ACTUS_DESIGN_OPTIONS:[], ACTUS_THEME_OPTIONS:[], normalizeActusAccent:untouched, normalizeActusDesign:untouched, normalizeActusLayout:untouched, normalizeActusTheme:untouched },
    "./adsValidation.ts": { parseAdsCampaignInput: untouched },
    "./adsCampaignMetrics.ts": { isAdsCampaignMetrics: untouched },
    "./adsCampaignLifecycle.ts": { parseAdsCampaignLifecycleRequest: untouched },
  };
  const ai = {
    ...sdk,
    generateText: ((options: Parameters<typeof sdk.generateText>[0]) => {
      generatedInputs.push({ system: typeof options.instructions === "string" ? options.instructions : undefined, messages: options.messages });
      return sdk.generateText(options);
    }) as typeof sdk.generateText,
    tool: ((definition: Parameters<typeof sdk.tool>[0]) => {
      const result = sdk.tool(definition);
      assert.ok(typeof result.description === "string", "These fixtures must expose a static tool description");
      definitions.set(result.inputSchema, { name: "proposeHumanSupport", description: result.description });
      return result;
    }) as typeof sdk.tool,
    asSchema(input: Parameters<typeof sdk.asSchema>[0]) {
      const schema = sdk.asSchema(input);
      const identity = definitions.get(input) ?? { name: "proposeHumanSupport" };
      void Promise.resolve(schema.jsonSchema).then(value => schemas.push({ ...identity, schema: value }));
      return schema;
    },
    createGateway: () => (modelId: string): LanguageModelV4 => ({ specificationVersion: "v4", provider: "schema-matrix", modelId, supportedUrls: {},
      doGenerate: async params => {
        providerCalls.push(params);
        if(options.attachmentFollowup && providerCalls.length === 1) return {content:[1,2,3,4].map(documentIndex=>({type:"tool-call" as const,toolCallId:`file-${documentIndex}`,toolName:"readAttachedDocument",input:JSON.stringify({documentIndex,offset:0,query:null})})),finishReason:{unified:"tool-calls" as const,raw:"test"},usage:{inputTokens:{total:100,noCache:100,cacheRead:0,cacheWrite:0},outputTokens:{total:20,text:20,reasoning:0}},warnings:[]};
        if (options.crmThenRead && providerCalls.length <= 2) {
          const input = providerCalls.length === 1 ? { action: "create", instructionQuote: "Crée un contact CRM nommé Alice, puis consulte les dernières publications Facebook.", reference: "Alice", contactId: null,
            fields: { displayName: "Alice", companyName: null, email: null, phone: null, address: null, billingAddress: null, deliveryAddress: null, postalCode: null, city: null, siret: null, vatNumber: null, category: null, contactType: null, notes: null, important: null } } : { limit: 8 };
          return { content: [{ type: "tool-call", toolCallId: `crm-read-${providerCalls.length}`, toolName: providerCalls.length === 1 ? "manageCrmContact" : "getRecentPublications", input: JSON.stringify(input) }], finishReason: { unified: "tool-calls", raw: "test" },
            usage: { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } }, warnings: [] };
        }
        if (options.publicationGuideFollowup && providerCalls.length === 1) return {
          content: ["booster", "publications", "studio-create", "assistant-capabilities"].map((topic, index) => ({ type: "tool-call" as const, toolCallId: `publication-guide-${index}`, toolName: "readAppGuide", input: JSON.stringify({ topic }) })),
          finishReason: { unified: "tool-calls" as const, raw: "test" },
          usage: { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } }, warnings: [],
        };
        if (options.publicationGuideFollowup && providerCalls.length < 5) {
          const actions = [
            { toolName: "generateMedia", input: { mediaType: "image", prompt: "Une illustration annonçant Threads dans iNrCy", format: "square", durationSeconds: null, settings: null, resultMode: null } },
            { toolName: "preparePublication", input: { posts: ["facebook", "instagram", "threads"].map(channel => ({ channel, title: "Threads arrive", content: "Threads est disponible dans iNrCy. Connectez votre compte pour communiquer avec votre communauté.", cta: null, hashtags: [] })), mediaIds: [MEDIA], draftId: null } },
            { toolName: "executePublication", input: { draftId: DRAFT, mode: "publish", scheduledAt: null, timezone: null } },
          ];
          const action = actions[providerCalls.length - 2];
          return { content: [{ type: "tool-call", toolCallId: `publication-action-${providerCalls.length}`, toolName: action.toolName, input: JSON.stringify(action.input) }],
            finishReason: { unified: "tool-calls", raw: "test" },
            usage: { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } }, warnings: [] };
        }
        if (options.actionThenInputError || options.ctaPartialThenInputError) {
          if (providerCalls.length > 1) {
            const errors = load("lib/inrAssistantConversation.ts") as typeof Conversation;
            throw new errors.InrAssistantInputError("Le contexte est trop long.");
          }
          const toolName = options.ctaPartialThenInputError ? "configureBusinessCta" : "prepareCampaignEmail";
          const input = options.ctaPartialThenInputError ? { instructionQuote: "Mets mon numéro professionnel comme CTA dans tous mes canaux.", target: "phone", channels: null } : {
            instructionQuote: "Prépare une campagne mail pour mon offre de toiture.", track: "promo_mail", subject: "Toiture", bodyText: "Notre offre de couverture.",
          };
          return { content: [{ type: "tool-call", toolCallId: "saved-action-1", toolName, input: JSON.stringify(input) }], finishReason: { unified: "tool-calls", raw: "test" },
            usage: { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } }, warnings: [] };
        }
        if ((options.guideFollowup || options.dnaFollowup) && providerCalls.length === 1) return {
          content: [{ type: "tool-call", toolCallId: "guide-budget-1", toolName: options.dnaFollowup ? "getBusinessDna" : "readAppGuide", input: JSON.stringify(options.dnaFollowup ? {} : { topic: "business-dna" }) }],
          finishReason: { unified: "tool-calls", raw: "test" },
          usage: { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } }, warnings: [],
        };
        return { content: [{ type: "text", text: "Réponse synthétique de test." }], finishReason: { unified: "stop", raw: "test" },
          usage: { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } }, warnings: [] };
      }, doStream: async () => { throw new Error("No streaming in schema matrix"); },
    }),
  };
  function load(file: string): Row {
    const path = resolve(ROOT, file);
    if (modules.has(path)) return modules.get(path)!;
    assert.ok(path.startsWith(ROOT), "Only a fixed dependency beneath the repository is allowed");
    const output = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const moduleRecord = { exports: {} as Row }; modules.set(path, moduleRecord.exports);
    const dependency = (id: string): unknown => {
      if (id === "ai") return ai;
      if (id === "./dashboardEdition.ts") return editionPolicy;
      if (id === "./inrstats/visibilityIndexSnapshots.ts") return load('lib/inrstats/visibilityIndexSnapshots.ts');
      if (Object.hasOwn(common, id)) return common[id];
      if (["@/lib/boosterFormatting", "@/lib/boosterPublicationSafety", "@/lib/boosterCtaActions", "@/lib/boosterWhatsappCta"].includes(id)) return load(`${id.slice(2)}.ts`);
      if (id.startsWith(".")) {
        if (/^\.\.\/messages\/fr-FR\/[a-zA-Z-]+\.json$/.test(id)) return { default: JSON.parse(readFileSync(resolve(dirname(path), id), "utf8")) };
        const target = resolve(dirname(path), id.endsWith(".ts") ? id : `${id}.ts`);
        if (CATALOGUE_COMPLEMENT_MODULES.has(target)) return load(target);
        const name = basename(target);
        if (name === "mailRichText.ts" || name === "inrCalendarGoogleSyncConstants.ts") return load(target);
        if (["notifications.ts", "notificationEditionPolicy.ts", "aiMediaVideoSpeechBudget.ts", "aiMediaVideoTimeline.ts", "aiMediaSpokenScript.ts", "textSegmentation.ts", "aiMediaCharacterVoices.ts", "aiMediaExactDialogue.ts", "aiMediaPlanLimits.ts"].includes(name)) return load(target);
        assert.ok(/^inrAssistant[A-Za-z.]+\.ts$/.test(name) || ["aiEnginePreference.ts", "businessDnaActivityAutofill.ts", "businessDnaRichText.ts", "appLanguage.ts", "appAppearanceTheme.ts", "mediaRules.ts", "publicationEditVersion.ts", "aiMediaGenerationPreferences.ts", "aiMediaNarrationVoices.ts", "boosterCta.ts", "boosterFormatting.ts", "boosterPublicationSafety.ts", "notificationRemovalState.ts", "generatorSettings.ts", "facebookPublicationPreferences.ts", "instagramPublicationPreferences.ts", "threadsPublicationPreferences.ts", "referralRequest.ts", "cookieConsentPreferences.ts", "activityCatalog.ts", "activitySectors.ts", "activityJobs.ts", "activityJobSynonyms.ts", "inrSearchDisplaySettings.ts", "inrBadgeTheme.ts", "imageOverlay.ts", "imageOverlayLinkUrl.ts", "businessIdentity.ts", "activityJobSearch.ts", "activityJobCatalog.ts", "googleReviewStateFingerprint.ts", "statsCalendarMonths.ts", "monthlyMeasuredStats.ts", "manualBoosterPublicationSchedule.ts", "productNavigation.ts", "commercialDocumentTemplate.ts", "mediaLibraryAudio.ts", "commercialDocumentDraft.ts", "adsPreparedCampaignSettings.ts", "commercialDocumentValidation.ts", "commercialDocumentUpdate.ts", "inrAgentSettings.ts", "inrAgentPublicationMediaMix.ts", "inrAgentMonthSchedule.ts", "inrAgentDailySchedule.ts", "siteWebChannel.ts", "subscriptionOffers.ts", "boosterPublicationPolicy.ts", "boosterChannelRules.ts", "boosterPublicationOutcome.ts", "aiContentLength.ts", "aiInstructionSections.ts", "dashboard.channel-setup.ts", "aiChannelCtaPreferences.ts", "boosterCtaActions.ts", "boosterWhatsappCta.ts", "generalPreferences.ts", "googleBusinessProfile.ts", "channelPublicUrl.ts", "instagramCapabilities.ts", "instagramCaptionLimits.ts", "pinterestTextLimits.ts"].includes(name), `Unexpected dependency ${id}`);
        return load(target);
      }
      assert.fail(`Unexpected schema dependency ${id}`);
    };
    vm.runInNewContext(`(function(require,module,exports){${output}\n})`, {
      Date, Intl, URL, URLSearchParams, Request, Response, Headers, TextEncoder, TextDecoder, Buffer, Uint8Array, AbortSignal, setTimeout, clearTimeout, console,
      process: { env: { NODE_ENV: "test" } }, fetch: untouched,
    })(dependency, moduleRecord, moduleRecord.exports);
    for (const [name, factory] of Object.entries(moduleRecord.exports)) if (/^createInrAssistant.*Tools$|^createInrAssistantAppGuideTool$/.test(name) && typeof factory === "function") {
      moduleRecord.exports[name] = (...args: unknown[]) => {
        if (options.dnaFollowup && name === "createInrAssistantAccountTools") {
          // Execute the real projection with account-scoped synthetic SQL rows.
          const text = (maximum: number) => (options.dnaLanguage === "zh" ? "企业提供屋顶翻修服务并帮助当地客户。" : "Notre entreprise française rénove les toitures et accompagne ses clients. ").repeat(100).slice(0, maximum);
          const data: Record<string, Row> = {
            profiles: { user_id: ACCOUNT, company_legal_name: "Entreprise Toitures", hq_city: "Paris" },
            business_profiles: { user_id: ACCOUNT, business_description: text(1_100), services: Array.from({ length: 5 }, () => text(80)) },
            business_ai_memories: { account_id: ACCOUNT, completion_score: 90, memory: { mission: text(350), offersAndArguments: text(650), keyArguments: text(450),
              proofsAndObjections: text(500), objectionResponses: text(400), editorialStrategy: text(550), campaignCalendar: text(300) } },
          };
          const synthetic = { from(table: string) {
            assert.ok(Object.hasOwn(data, table));
            const builder = { select: () => builder, order: () => builder, limit: () => builder,
              eq(key: string, value: unknown) { assert.equal(value, ACCOUNT); assert.equal(key, table === "business_ai_memories" ? "account_id" : "user_id"); return builder; },
              maybeSingle: async () => ({ data: data[table], error: null }),
            }; return builder;
          } };
          args[0] = { ...args[0] as Row, supabase: synthetic };
        }
        const result = factory(...args) as Row;
        if (options.crmThenRead && name === "createInrAssistantCommercialTools") result.manageCrmContact = {
          ...result.manageCrmContact as object, execute: async () => { actionExecutions++; return { ok: true, status: "created", id: "10000000-0000-4000-8000-000000000001", message: "Contact Alice enregistré." }; },
        };
        if (options.crmThenRead && name === "createInrAssistantAccountTools") result.getRecentPublications = {
          ...result.getRecentPublications as object, execute: async () => ({ ok: true, publications: [{ id: "publication_record_1", channel: "facebook", content: "Texte existant vérifié." }] }),
        };
        if (name === "createInrAssistantUiTools") result.navigateApplication = {
          ...result.navigateApplication as object,
          execute: async (input: unknown) => {
            assert.ok(input && typeof input === "object" && "destination" in input);
            const navigation = getInrAssistantNavigation(String(input.destination));
            assert.ok(navigation);
            navigationPreparations++;
            return { ok: true, status: "navigation_requested", navigation, message: "Ouverture demandée au navigateur de test." };
          },
        };
        if (options.publicationGuideFollowup) {
          // Keep the real schemas/validators and SDK orchestration; replace only
          // the side-effect executors so this test cannot post or buy an image.
          const callbacks = args[0] as { onResult?: (result: unknown) => void };
          const fixtures: Record<string, Row> = name === "createInrAssistantMediaTools" ? {
            generateMedia: { ok: true, status: "completed", requestId: "synthetic-media", message: "Image enregistrée.", libraryUrl: "/dashboard/mediatheque", mediaType: "image",
              media: { id: MEDIA, title: "Threads", mediaType: "image", url: "https://fixture.invalid/threads.png", mimeType: "image/png", width: 1024, height: 1024, durationSeconds: null } },
          } : name === "createInrAssistantPublicationTools" ? {
            preparePublication: { action: "prepare", ok: true, status: "draft", draftId: DRAFT, checkedAt: "2026-10-27T09:00:00.000Z", message: "Brouillon enregistré.", toolUrl: "/dashboard/mails?folder=publications" },
            executePublication: { action: "publish", ok: true, status: "queued", draftId: DRAFT, checkedAt: "2026-10-27T09:00:01.000Z", message: "Publication mise en file.", toolUrl: "/dashboard/mails?folder=publications", channels: ["facebook", "instagram", "threads"].map(channel => ({ channel, status: "queued" })) },
          } : {};
          for (const [toolName, output] of Object.entries(fixtures)) result[toolName] = { ...result[toolName] as object, execute: async (input: unknown) => {
            publicationActions.push({ name: toolName, input }); callbacks.onResult?.(output); return output;
          } };
        }
        if (options.actionThenInputError && name === "createInrAssistantWorkspaceActionTools") result.prepareCampaignEmail = {
          ...result.prepareCampaignEmail as object,
          execute: async () => { actionExecutions++; return { ok: true, status: "draft", draftId: "30000000-0000-4000-8000-000000000001",
            message: "Le brouillon a été enregistré dans iNr’Send. Aucun envoi n’a été effectué.",
            nextAction: { label: "iNr’Send — Brouillons", href: "/dashboard/mails?folder=propulsions&boxView=drafts" } }; },
        };
        if (options.ctaPartialThenInputError && name === "createInrAssistantCtaTools") result.configureBusinessCta = {
          ...result.configureBusinessCta as object,
          execute: async () => { actionExecutions++; return { ok: true, status: "partial", message: "Certains réglages n’ont pas pu être appliqués.",
            items: [
              { tool: "Booster / Agent Publications", channel: "facebook", status: "applied", message: "L’appel à l’action téléphonique a été enregistré." },
              { tool: "Booster / Agent Publications", channel: "instagram", status: "blocked", message: "Ce canal refuse ce type d’appel à l’action ; son réglage est conservé." },
              { tool: "Booster / Agent Publications", channel: "gmb", status: "unknown", message: "L’enregistrement n’a pas pu être confirmé ; vérifiez le réglage." },
            ],
            nextAction: { label: "Ma communication — CTA par canal", href: "/dashboard/personnalisation?section=communication" },
            existingContentChanged: false, externalProfilesChanged: false, privateMetadata: "PRIVATE PHONE OR TOKEN NEVER SHOW",
          }; },
        };
        const tools = name === "createInrAssistantAppGuideTool" ? { readAppGuide: result } : result;
        for (const [toolName, value] of Object.entries(tools)) { const definition = value as { inputSchema: unknown; description?: string }; definitions.set(definition.inputSchema, { name: toolName, description: definition.description }); }
        return result;
      };
    }
    modules.set(path, moduleRecord.exports); return moduleRecord.exports;
  }
  const runtime = load("lib/inrAssistantGateway.ts") as typeof Gateway;
  const catalogue = load("lib/activityCatalogComplements/index.ts").ACTIVITY_PROFESSION_COMPLEMENTS;
  assert.ok(Array.isArray(catalogue), "The real profession registry must be loaded in the schema matrix");
  assert.equal(JSON.stringify(catalogue), JSON.stringify(ACTIVITY_PROFESSION_COMPLEMENTS), "Schema verification includes the complete real profession catalogue, without a reduced fixture");
  return { runtime, providerCalls, reservations, schemas, generatedInputs, publicationActions, get actionExecutions() { return actionExecutions; }, get navigationPreparations() { return navigationPreparations; },
    conversation: load("lib/inrAssistantConversation.ts") as typeof Conversation,
    guides: load("lib/inrAssistantAppGuides.ts") as typeof Guides };
}

const scenarios = [
  { name: "standard-recovery", edition: "standard", prompt: "Ma publication semble bloquée. Vérifie ce qui se passe sans la republier ni créer un nouveau contenu.", required: ["getAccountDiagnostics"], forbidden: ["generateMedia", "executePublication"] },
  { name: "routine", prompt: "Que dois-je faire maintenant pour commencer dans mon compte ?", required: ["readWorkspaceSection"] },
  { name: "crm-write", prompt: "Ajoute un contact CRM : Claire, claire@example.invalid, téléphone 0102030405.", required: ["manageCrmContact", "searchCrmContacts"] },
  { name: "commercial-draft", prompt: "Prépare un devis de rénovation pour mon client avec une ligne à 300 euros HT et TVA 20 %.", required: ["prepareCommercialDocument"] },
  { name: "campaign-dispatch", prompt: "Retrouve mon brouillon de campagne mail puis envoie-le à claire@example.invalid.", required: ["readCommunicationRecords", "dispatchCampaignDraft"] },
  { name: "calendar-edit", prompt: "Déplace le rendez-vous de demain dans mon agenda à 15h00.", required: ["readCommunicationRecords", "previewCalendarAction"] },
  { name: "studio-settings", prompt: "Modifie les réglages par défaut du Studio : format portrait et couleurs de marque.", required: ["readToolSettings", "updateToolSettings"] },
  { name: "studio-natural-format", prompt: "Mets le format portrait dans iNrStudio pour mes images.", required: ["readToolSettings", "updateToolSettings"] },
  { name: "notification-natural-alerts", prompt: "Coupe les alertes par email.", required: ["readToolSettings", "updateToolSettings"] },
  { name: "cockpit-missing-channels", prompt: "Quels sont les deux canaux non connectés parmi les 14 de mon cockpit ? Lis leur état actuel et explique ce qui bloque chacun, sans rien modifier ni lancer de connexion.", required: ["readChannelStatus", "getAccountDiagnostics"] },
  { name: "navigate-crm", prompt: "Ouvre mon CRM.", required: ["navigateApplication"] },
  { name: "navigate-and-read", prompt: "Ouvre les préférences et indique mes réglages de notifications actuellement enregistrés.", required: ["navigateApplication", "readToolSettings"] },
  { name: "crm-and-quote", prompt: "Ajoute un contact CRM puis crée un devis pour lui.", required: ["manageCrmContact", "prepareCommercialDocument"] },
  { name: "campaign-audience-preview", prompt: "Envoie ma campagne à tous mes clients.", required: ["previewCampaignAudience", "listCampaignMailboxes"] },
  { name: "ads-draft", prompt: "Prépare un brouillon ADS sur Google avec un budget de 20 euros par jour jusqu’au 2026-12-01.", required: ["readAdvertisingCampaigns", "prepareAdvertisingCampaign"] },
  { name: "business-dna", prompt: "Complète l’ADN de mon entreprise et règle son ton chaleureux avec les services de rénovation de toiture.", required: ["updateBusinessDna", "updateAiConfiguration"] },
  { name: "business-name-change", prompt: "Change le nom de mon entreprise en Atelier Martin.", required: ["updateBusinessDna"] },
  { name: "cta-phone", prompt: "Mets mon numéro professionnel comme CTA dans toutes mes publications.", required: ["configureBusinessCta"] },
  { name: "cta-website", prompt: "Configure les appels à l’action vers mon site dans tous les canaux.", required: ["configureBusinessCta"] },
  { name: "dna-source-analysis", prompt: "Complète automatiquement mon ADN en analysant mes canaux, puis indique-moi ce qui manque.", required: ["startBusinessDnaAnalysis", "getBusinessDnaAnalysis", "getBusinessDna"] },
  { name: "publication-and-media", prompt: "Crée une image pour notre offre toiture puis prépare et programme une publication Facebook pour demain à neuf heures, à partir de mon ADN.", required: ["generateMedia", "preparePublication", "executePublication", "getBusinessDna", "searchMedia"] },
  { name: "composed-workspace", prompt: "Complète mon ADN, crée une image et prépare une publication Facebook. Configure l’agent Stats chaque lundi à neuf heures, analyse mes statistiques et prépare une campagne mail avec mes contacts CRM.", required: ["updateBusinessDna", "generateMedia", "preparePublication", "configureAgentAutomation", "readStatsSnapshots", "prepareCampaignEmail", "searchCrmContacts"] },
  { name: "composed-workspace-long-history", prompt: "Complète mon ADN, crée une image et prépare une publication Facebook. Configure l’agent Stats chaque lundi à neuf heures, analyse mes statistiques et prépare une campagne mail avec mes contacts CRM.", required: ["updateBusinessDna", "generateMedia", "preparePublication", "configureAgentAutomation", "readStatsSnapshots", "prepareCampaignEmail", "searchCrmContacts"], history: true },
  { name: "cta-dna-analysis-composed", prompt: "Complète mon ADN avec mes canaux et mets mon numéro comme CTA partout. Crée une image puis prépare une publication Facebook ; configure l’agent Stats chaque lundi à neuf heures et prépare une campagne mail pour mes contacts CRM.", required: ["configureBusinessCta", "startBusinessDnaAnalysis", "getBusinessDnaAnalysis", "generateMedia", "preparePublication", "configureAgentAutomation", "prepareCampaignEmail", "searchCrmContacts"] },
  { name: "basic-import-attachment", edition: "basic", prompt: "Importe la pièce jointe photo.png dans ma médiathèque.", required: ["listImportableMediaAttachments", "importMediaAttachment"], forbidden: ["generateMedia", "managePublicationIdeas"] },
  { name: "basic-download-media", edition: "basic", prompt: "Télécharge les images de ma médiathèque.", required: ["searchMedia", "prepareMediaDownload"], forbidden: ["generateMedia"] },
  { name: "basic-delete-media", edition: "basic", prompt: "Supprime la photo de toiture de ma médiathèque.", required: ["searchMedia", "previewMediaDeletion", "applyMediaDeletion"], forbidden: ["generateMedia"] },
  { name: "basic-channel-activation", edition: "basic", prompt: "Désactive mon annuaire iNrCy.", required: ["setNativeChannelActivation"], forbidden: ["configureAgentAutomation"] },
  { name: "basic-channel-url", edition: "basic", prompt: "Change le lien public de mon profil Facebook en https://www.facebook.com/ateliermartin.", required: ["updateChannelPublicUrl"] },
  { name: "basic-google-profile", edition: "basic", prompt: "Modifie la description de ma fiche Google Business : rénovation de toiture et isolation.", required: ["readGoogleBusinessProfile", "previewGoogleBusinessProfileUpdate", "applyGoogleBusinessProfileUpdate"] },
  { name: "basic-google-categories", edition: "basic", prompt: "Modifie l’activité principale de ma fiche Google Business : cherche électricien et conserve mes activités secondaires.", required: ["readGoogleBusinessProfile", "searchGoogleBusinessCategories", "previewGoogleBusinessProfileUpdate", "applyGoogleBusinessProfileUpdate"] },
  { name: "basic-general-preferences", edition: "basic", prompt: "Modifie mes préférences générales : langue anglaise, devise USD et fuseau Europe/London.", required: ["readToolSettings", "updateToolSettings"] },
  { name: "basic-inertia-balance", edition: "basic", prompt: "Lis mon solde d’Unités d’Inertie", required: ["readAccountServices"], forbidden: ["generateMedia", "modifyMedia", "reconcileExistingCreditOrder"] },
  { name: "basic-prestation-orders", edition: "basic", prompt: "Mes commandes de prestations", required: ["readAccountServices"], forbidden: ["generateMedia", "modifyMedia", "reconcileExistingCreditOrder"] },
  { name: "standard-prepared-publication", edition: "standard", prompt: "Modifie le texte de ma publication préparée par l’agent pour présenter notre offre toiture.", required: ["readPublicationWorkspace", "editPreparedPublication"] },
  { name: "standard-publication-ideas", edition: "standard", prompt: "Ajoute cette idée de publication à l’agent : présenter notre équipe de couvreurs.", required: ["readPublicationIdeas", "managePublicationIdeas"] },
  { name: "standard-stats-refresh", edition: "standard", prompt: "Actualise les statistiques Facebook et affiche mon dernier rapport.", required: ["refreshStatsSources", "readStatsReports"] },
  { name: "standard-stats-send", edition: "standard", prompt: "Envoie mon rapport de statistiques à mon adresse professionnelle.", required: ["sendStatsReport", "readStatsReports"] },
] as const;

for (const scenario of scenarios) test(`real schema budget matrix: ${scenario.name}`, async t => {
  const h = harness();
  const accountContext = { source: "authenticated_account", business: { description: "Entreprise artisanale de couverture. ".repeat(85) }, setup: { channels: { connected: 3, total: 13 }, dna: { readiness: "partial" }, ai: { readiness: "ready" } } };
  const input = { accountId: ACCOUNT, actorUserId: ACTOR, displayName: "Entreprise Toitures", edition: "edition" in scenario ? scenario.edition : "premium" as const,
    accountingAccess: ["commercial-draft", "crm-and-quote"].includes(scenario.name),
    requestId: randomUUID(), actionRequestId: `${ACCOUNT}_${randomUUID()}`, request: new Request("https://app.inrcy.com/api/assistant/chat"),
    supabase: { from: () => assert.fail("No SQL in schema matrix") } as never,
    memory: { loadRecent: async () => assert.fail("No memory read in schema matrix"), search: async () => assert.fail("No memory read in schema matrix") },
    messages: [...("history" in scenario ? Array.from({ length: 5 }, (_, index) => [
      { role: "user" as const, content: `Ancien sujet ${index}. ${"Préparons une communication utile pour notre entreprise. ".repeat(10)}` },
      { role: "assistant" as const, content: `Ancienne réponse ${index}. ${"Des idées de publications locales et professionnelles. ".repeat(35)}` },
    ]).flat() : []), { role: "user" as const, content: scenario.prompt }], accountContext,
    clientContext: { source: "untrusted_client" as const, screen: { pathname: "/dashboard", tool: "Cockpit" } },
  };
  let failure: unknown;
  let reply: Awaited<ReturnType<typeof h.runtime.generateInrAssistantReply>> | undefined;
  try { reply = await h.runtime.generateInrAssistantReply(input); } catch (error) { failure = error; }
  if (failure) t.diagnostic(JSON.stringify({scenario:scenario.name,diagnostic:(failure as {diagnostic?:unknown}).diagnostic,schemas:h.schemas.map(({name,description,schema})=>({name,bytes:bytes({name,description,inputSchema:schema})}))}));
  assert.equal(failure, undefined, `Actual Gateway rejects a normal ${scenario.name} request before any external operation: ${String(failure)}`);
  if (scenario.name === "navigate-crm") {
    assert.equal(h.navigationPreparations, 1, "Pure navigation prepares the native command exactly once");
    assert.deepEqual(JSON.parse(JSON.stringify(reply?.navigation)), getInrAssistantNavigation("crm"));
    assert.equal(reply?.outcome, "processing", "The browser still has to apply the requested route");
    assert.equal(h.providerCalls.length, 0, "Opening a known module needs no model reply");
    assert.equal(h.reservations.length, 0, "Free navigation makes no paid model reservation");
    assert.equal(h.generatedInputs.length, 0, "No context or schemas are sent to a model");
    t.diagnostic(JSON.stringify({ scenario: scenario.name, providerCalls: 0, modelReservations: 0, navigation: reply?.navigation?.destination }));
    return;
  }
  const system = h.conversation.buildInrAssistantSystemPrompt(input.displayName, accountContext, h.guides.getInrAssistantAppKnowledge(scenario.prompt), input.edition, input.clientContext);
  const providerSchemas = h.schemas.map(({ name, description, schema }) => ({ type: "function", name, description, inputSchema: schema }));
  const compacted = h.generatedInputs[0];
  const preflightBytes = bytes({ system: compacted?.system ?? system, messages: compacted?.messages ?? input.messages }) + bytes(providerSchemas) + 2048;
  t.diagnostic(JSON.stringify({ scenario: scenario.name, systemBytes: bytes(system), schemaBytes: bytes(providerSchemas), preflightBytes,
    providerBytes: h.providerCalls.map(params => bytes({ prompt: params.prompt, tools: params.tools }) + 1024),
    tools: h.schemas.map(({ name, description, schema }) => ({ name, bytes: bytes({ name, description, inputSchema: schema }) })) }));
  assert.equal(h.providerCalls.length, 1);
  if (scenario.name === "navigate-and-read") {
    assert.equal(h.navigationPreparations, 1, "The native opening must accompany the requested read");
    assert.deepEqual(JSON.parse(JSON.stringify(reply?.navigation)), getInrAssistantNavigation("preferences"));
    assert.equal(h.reservations.length, 1, "The composed task retains its guarded model step");
  }
  for (const name of scenario.required) assert.ok(h.schemas.some(schema => schema.name === name), `Compaction must retain the ${name} action actually requested`);
  if ("forbidden" in scenario) for (const name of scenario.forbidden) assert.ok(!h.schemas.some(schema => schema.name === name), `The ${scenario.name} request must not expose ${name}`);
  if(scenario.name === "studio-natural-format") assert.ok(!h.schemas.some(schema=>["generateMedia","modifyMedia"].includes(schema.name)),"A defaults request must not expose paid media generation or retouching");
  const sent = h.generatedInputs[0];
  assert.match(sent.system ?? "", /Entreprise Toitures/); assert.match(sent.system ?? "", new RegExp(input.edition));
  assert.equal((sent.messages as Array<{ content: string }>).at(-1)?.content, scenario.prompt, "Compaction never discards the latest request");
  if ("history" in scenario) assert.ok((sent.messages as unknown[]).length < input.messages.length, "Old chat text should compact before refusing an ordinary request");
  assert.ok(preflightBytes <= 31_000, `Preflight ${preflightBytes} exceeds the actual 31K UTF-8 guard`);
  assert.ok(h.providerCalls.every(params => bytes({ prompt: params.prompt, tools: params.tools }) + 1024 <= 32_000), "Every materialized SDK schema must fit the provider input guard");
  assert.ok(h.reservations.every(item => Number(item.estimatedInputTokens) <= 32_000));
});

test("real guide result fits the second SDK step without losing its call/result pair or exceeding the input guard", async t => {
  const h = harness({ guideFollowup: true });
  const prompt = "Explique mon ADN puis complète la description de mon entreprise avec les prestations de toiture.";
  const messages = [{ role: "user" as const, content: prompt }];
  await h.runtime.generateInrAssistantReply({ accountId: ACCOUNT, actorUserId: ACTOR, displayName: "Entreprise Toitures", edition: "premium",
    requestId: randomUUID(), actionRequestId: `${ACCOUNT}_${randomUUID()}`, request: new Request("https://app.inrcy.com/api/assistant/chat"),
    supabase: { from: () => assert.fail("No SQL in public guide test") } as never, messages,
    accountContext: { source: "authenticated_account", setup: { dna: { readiness: "partial" } } },
  });
  assert.equal(h.providerCalls.length, 2);
  assert.equal(h.reservations.length, 2);
  const second = JSON.stringify(h.providerCalls[1].prompt);
  assert.match(second, /guide-budget-1/); assert.match(second, /reviewed_current_application_code/);
  assert.match(second, /business-dna/); assert.match(second, /toiture/);
  const sizes = h.providerCalls.map(params => bytes({ prompt: params.prompt, tools: params.tools }) + 1024);
  t.diagnostic(JSON.stringify({ guideFollowupProviderBytes: sizes }));
  assert.ok(sizes.every(size => size <= 32_000));
});

test("four videos and four real attachment read results fit the full native-schema continuation", async t=>{
  const h=harness({attachmentFollowup:true});
  const image=Buffer.from([0xff,0xd8,0xff,0xd9]).toString("base64");
  const fileContexts=Array.from({length:4},(_,index)=>({name:`clip-${index+1}.mp4`,kind:"video" as const,note:"VIDÉO 600 s : trois images stockées aux secondes 0,300,599.85. Parole transcrite seulement de 0 à 300 s. Intervalles entre images et autres sons non analysés.",text:`Paroles de la vidéo ${index+1} entre 0 et 300 secondes : présentation de l’atelier.`,textTruncated:true,frames:[0,300,599.85].map(timeSeconds=>({timeSeconds,image}))}));
  await h.runtime.generateInrAssistantReply({accountId:ACCOUNT,actorUserId:ACTOR,displayName:"Atelier Démonstration",edition:"standard",requestId:randomUUID(),request:new Request("https://app.inrcy.com/api/assistant/chat"),supabase:{from:()=>assert.fail("No account query for attachment-only analysis")} as never,fileContexts,messages:[{role:"user",content:"Compare ces quatre vidéos et résume la parole disponible pour chacune. Pour chaque clip, précise quelles images te sont effectivement transmises et les limites de couverture."}]});
  assert.equal(h.providerCalls.length,2);assert.equal(h.reservations.length,2);
  const sizes=h.providerCalls.map(assistantModelInputBudget);assert.ok(sizes.every(size=>size<=32_000));
  for(const call of h.providerCalls){const tools=(call.tools??[]).filter(tool=>tool.type === "function").map(tool=>tool.name);assert.ok(tools.includes("readAttachedDocument"));assert.equal(tools.includes("searchMedia"),false);assert.equal(tools.includes("readWorkspaceSection"),false);}
  const second=h.providerCalls[1];const results=second.prompt.flatMap(message=>message.role === "tool"?message.content:[]).filter(part=>part.type === "tool-result" && part.toolName === "readAttachedDocument");
  assert.equal(results.length,4);assert.deepEqual(results.map(part=>part.type === "tool-result"?part.toolCallId:"").sort(),["file-1","file-2","file-3","file-4"]);
  for(const documentIndex of [1,2,3,4]) assert.ok(results.some(part=>part.type === "tool-result" && part.output.type === "json" && (part.output.value as Record<string,unknown>).documentIndex === documentIndex));
  const user=second.prompt.find(message=>message.role === "user");assert.ok(user && Array.isArray(user.content));assert.ok(user.content.filter(part=>part.type === "file").length>=4);
  t.diagnostic(JSON.stringify({fourVideoNativeProviderBytes:sizes}));
});

test("Standard publication continues after real Booster and Publications guide results without blaming the short request", async t => {
  const h = harness({ publicationGuideFollowup: true });
  const prompt = "Non je voudrais que tu me génères une publication pour chaque canal avec 1 image et que tu publies sur tous les canaux via booster";
  const reply = await h.runtime.generateInrAssistantReply({ accountId: ACCOUNT, actorUserId: ACTOR, displayName: "Entreprise Toitures", edition: "standard",
    requestId: randomUUID(), actionRequestId: `${ACCOUNT}_${randomUUID()}`, request: new Request("https://app.inrcy.com/api/assistant/chat"),
    supabase: { from: () => assert.fail("No private SQL or external publication in the incident regression") } as never,
    messages: [{ role: "user", content: "Je veux communiquer sur Threads qui arrive dans l’application." }, { role: "assistant", content: "Je peux préparer une communication adaptée aux canaux connectés." }, { role: "user", content: prompt }],
    accountContext: { source: "authenticated_account", setup: { channels: { connected: 8, total: 13 }, dna: { readiness: "ready" } } },
  });
  if(h.providerCalls.length!==5) t.diagnostic(JSON.stringify({reply,actions:h.publicationActions,tools:h.providerCalls.map(call=>call.tools?.map(tool=>tool.type==='function'?tool.name:'other')),sizes:h.providerCalls.map(params=>bytes({prompt:params.prompt,tools:params.tools})+1024)}));
  assert.equal(h.providerCalls.length, 5, "Continue through guides, image, draft, dispatch and final reply");
  assert.deepEqual(h.publicationActions.map(action => action.name), ["generateMedia", "preparePublication", "executePublication"]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.publicationActions[1].input)), { posts: ["facebook", "instagram", "threads"].map(channel => ({ channel, title: "Threads arrive", content: "Threads est disponible dans iNrCy. Connectez votre compte pour communiquer avec votre communauté.", hashtags: [] })), mediaIds: [MEDIA], operationKey: null, channelChanges: null });
  assert.equal(reply.outcome, "processing", "A queued publication must not claim delivery before the worker confirms it");
  assert.ok(reply.taskState?.receipts.some(receipt => receipt.tool === "executePublication"));
  const second = JSON.stringify(h.providerCalls[1].prompt);
  assert.match(second, /publication-guide-0/);
  assert.match(second, /publication-guide-1/);
  const sizes = h.providerCalls.map(params => bytes({ prompt: params.prompt, tools: params.tools }) + 1024);
  t.diagnostic(JSON.stringify({ standardPublicationGuideProviderBytes: sizes }));
  assert.ok(sizes.every(size => size <= 32_000));
});

for (const language of ["fr", "zh"] as const) test(`publication plus media accepts a full bounded ${language} DNA summary on its second SDK step`, async t => {
  const h = harness({ dnaFollowup: true, dnaLanguage: language });
  const prompt = "Crée une image et prépare une publication Facebook pour notre toiture en suivant mon ADN.";
  await h.runtime.generateInrAssistantReply({ accountId: ACCOUNT, actorUserId: ACTOR, displayName: "Entreprise Toitures", edition: "premium",
    requestId: randomUUID(), actionRequestId: `${ACCOUNT}_${randomUUID()}`, request: new Request("https://app.inrcy.com/api/assistant/chat"),
    supabase: { from: () => assert.fail("No real SQL in bounded DNA step") } as never,
    messages: [{ role: "user", content: prompt }], accountContext: { source: "authenticated_account" },
  });
  assert.equal(h.providerCalls.length, 2);
  const second = JSON.stringify(h.providerCalls[1].prompt);
  assert.match(second, /bounded_dna_summary/); assert.ok(second.includes(language === "fr" ? "Notre entreprise française" : "企业提供屋顶翻修服务"));
  const sizes = h.providerCalls.map(params => bytes({ prompt: params.prompt, tools: params.tools }) + 1024);
  t.diagnostic(JSON.stringify({ boundedDnaFollowupProviderBytes: sizes }));
  assert.ok(sizes.every(size => size <= 32_000));
});

test("a saved mail draft survives a later summary InputError without another executor or model fallback", async () => {
  const h = harness({ actionThenInputError: true });
  const reply = await h.runtime.generateInrAssistantReply({ accountId: ACCOUNT, actorUserId: ACTOR, displayName: "Entreprise Toitures", edition: "premium",
    requestId: randomUUID(), actionRequestId: `${ACCOUNT}_${randomUUID()}`, request: new Request("https://app.inrcy.com/api/assistant/chat"),
    supabase: { from: () => assert.fail("No SQL for synthetic saved draft") } as never,
    messages: [{ role: "user", content: "Prépare une campagne mail pour mon offre de toiture." }],
  });
  assert.equal(h.actionExecutions, 1);
  assert.equal(h.providerCalls.length, 2, "Only the first attempt and its failed summary run; no model fallback may replay the draft");
  assert.match(reply.message, /brouillon a été enregistré/); assert.match(reply.message, /Aucun envoi/);
  assert.match(reply.message, /iNr’Send/); assert.doesNotMatch(reply.message, /campagne.*envoyée|503|contexte est trop long/);
});

test("real tool progress adds no schema, model context, inference or repeated action to a saved email draft", async () => {
  const runs: ReturnType<typeof harness>[] = [];
  const activities: InrAssistantActivity[] = [];
  for (const progress of [false, true]) {
    const h = harness({ actionThenInputError: true });
    runs.push(h);
    const reply = await h.runtime.generateInrAssistantReply({ accountId: ACCOUNT, actorUserId: ACTOR, displayName: "Entreprise Toitures", edition: "premium",
      requestId: randomUUID(), actionRequestId: `${ACCOUNT}_${randomUUID()}`, request: new Request("https://app.inrcy.com/api/assistant/chat"),
      supabase: { from: () => assert.fail("No SQL for synthetic email progress") } as never,
      messages: [{ role: "user", content: "Prépare une campagne mail pour mon offre de toiture." }],
      ...(progress ? { onActivity: (activity: InrAssistantActivity) => { activities.push(activity); } } : {}),
    });
    assert.match(reply.message, /brouillon a été enregistré/); assert.match(reply.message, /Aucun envoi/);
    assert.equal(h.actionExecutions, 1); assert.equal(h.providerCalls.length, 2);
    assert.ok(h.providerCalls.every(params => bytes({ prompt: params.prompt, tools: params.tools }) + 1024 <= 32_000));
  }
  assert.deepEqual(activities.map(activity => activity.agent), ["emailing", "emailing"]);
  assert.deepEqual(activities.map(activity => activity.status), ["running", "completed"]);
  assert.equal(activities[0].id, activities[1].id);
  assert.deepEqual(JSON.parse(JSON.stringify(runs[0].providerCalls.map(params => params.tools))), JSON.parse(JSON.stringify(runs[1].providerCalls.map(params => params.tools))),
    "A server callback must not add or duplicate any model-visible tool schema");
  assert.deepEqual(runs[0].providerCalls.map(params => bytes(params.prompt)), runs[1].providerCalls.map(params => bytes(params.prompt)),
    "User-facing activity is not injected into paid model context");
  assert.deepEqual(runs[0].reservations.map(item => item.estimatedInputTokens), runs[1].reservations.map(item => item.estimatedInputTokens));
  assert.doesNotMatch(JSON.stringify(activities), /draftId|instructionQuote|toolCallId|accountId|requestId|Toiture|Notre offre/);
});

test("partial CTA results retain applied, blocked and unconfirmed channels after a summary InputError without repeating the action", async () => {
  const h = harness({ ctaPartialThenInputError: true });
  const reply = await h.runtime.generateInrAssistantReply({ accountId: ACCOUNT, actorUserId: ACTOR, displayName: "Entreprise Toitures", edition: "premium",
    requestId: randomUUID(), actionRequestId: `${ACCOUNT}_${randomUUID()}`, request: new Request("https://app.inrcy.com/api/assistant/chat"),
    supabase: { from: () => assert.fail("No real SQL for synthetic partial CTA") } as never,
    messages: [{ role: "user", content: "Mets mon numéro professionnel comme CTA dans tous mes canaux." }],
  });
  assert.equal(h.actionExecutions, 1); assert.equal(h.providerCalls.length, 2);
  assert.match(reply.message, /partie/); assert.match(reply.message, /Facebook/); assert.match(reply.message, /Instagram/); assert.match(reply.message, /Google Business/);
  assert.match(reply.message, /téléphonique a été enregistré/); assert.match(reply.message, /refuse ce type/); assert.match(reply.message, /n’a pas pu être confirmé/);
  assert.doesNotMatch(reply.message, /PRIVATE|TOKEN|PHONE|503|contexte est trop long|tout.*appliqué/);
  assert.ok(new TextEncoder().encode(reply.message).byteLength <= 7_000);
});

test("Sites opens only for the approved admin during the pilot, while assistant navigation keeps its public channel destination", async t => {
  const { SITE_ADMIN_PILOT_ACCOUNT_ID: pilot } = siteModules()("lib/sites/siteAdminPilotPrincipal.ts") as typeof import("../../lib/sites/siteAdminPilotPrincipal.ts");
  const flags = {
    INRCY_SITE_PREMIUM_ENABLED: "true", INRCY_SITE_ADMIN_PILOT_ENABLED: "true",
    INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID: pilot, INRCY_SITE_ADMIN_PILOT_ACTOR_ID: pilot,
  };
  const original = Object.keys(flags).map(key => [key, process.env[key]] as const);
  t.after(() => { for (const [key, prior] of original) { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; } });
  Object.assign(process.env, flags);

  const memberships = [ACCOUNT, pilot].map(accountId => ({ account_id: accountId, auth_user_id: accountId === ACCOUNT ? ACTOR : pilot, role: "owner", is_default: true }));
  const tables: Record<string, Row[]> = { inrcy_account_members: memberships, profiles: [{ user_id: pilot, role: "admin" }] };
  let accountId = ACCOUNT, actorId = ACTOR, subscription = { plan: "premium", status: "active" };
  const SitesClient = () => null;
  const load = siteModules({
    "./SitesClient": SitesClient, "next/navigation": { notFound: () => { throw new Error("NOT_FOUND"); } },
    "@/lib/multicompte/server": { getCurrentInrcyAccountScope: async () => ({ user: { id: actorId }, scope: { activeAccount: { id: accountId } } }) },
    "@/lib/accountBillingSubscriptionServer": { getApprovedAccountSubscription: async (account: string, payer: string) => {
      assert.equal(account, ACCOUNT); assert.equal(payer, ACTOR); return subscription;
    } },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from(table: string) {
      assert.ok(Object.hasOwn(tables, table));
      let rows = tables[table];
      return { select() { return this; }, eq(key: string, value: string) { rows = rows.filter(row => row[key] === value); return this; },
        limit(n: number) { rows = rows.slice(0, n); return this; },
        abortSignal() { return { data: rows, maybeSingle: async () => ({ data: rows.length === 1 ? rows[0] : null }) }; } };
    } } },
  });
  const { default: page } = load("app/dashboard/sites/page.tsx") as typeof import("../../app/dashboard/sites/page.tsx");
  await assert.rejects(page(), /NOT_FOUND/);
  subscription = { plan: "basic", status: "active" }; await assert.rejects(page(), /NOT_FOUND/);
  subscription = { plan: "premium", status: "canceled" }; await assert.rejects(page(), /NOT_FOUND/);
  subscription.status = "active"; actorId = randomUUID(); await assert.rejects(page(), /NOT_FOUND/);
  actorId = ACTOR; process.env.INRCY_SITE_PREMIUM_ENABLED = "false"; await assert.rejects(page(), /NOT_FOUND/);
  accountId = pilot; actorId = pilot; assert.equal((await page()).type, SitesClient);
  actorId = ACTOR; await assert.rejects(page(), /NOT_FOUND/);

  assert.equal(getInrAssistantNavigation("website")?.href, "/dashboard?panel=site_web");
  assert.equal(getAssistantInternalDestination("/dashboard/sites"), undefined);
  assert.ok(Object.values(INR_ASSISTANT_NAVIGATION).every(href => new URL(href, "https://app.inrcy.com").pathname !== "/dashboard/sites"));
});

test("every professional page and legacy alias has a reviewed guide or an account-gated navigation exception", async () => {
  const h = harness();
  const registry: Record<string, string> = {
    "/dashboard": "dashboard-navigation", "/dashboard/adn-entreprise": "business-dna", "/dashboard/ads": "ads",
    "/dashboard/agenda": "calendar", "/dashboard/agent": "agents", "/dashboard/agent/campagnes-mails": "agents",
    "/dashboard/agent/publications": "agents", "/dashboard/agent/stats": "agents", "/dashboard/booster": "booster",
    "/dashboard/boutique/recharges": "shop-inertia", "/dashboard/configuration-ia": "ai-configuration", "/dashboard/crm": "crm",
    "/dashboard/devis": "quotes", "/dashboard/devis/new": "quotes", "/dashboard/e-reputation": "reputation",
    "/dashboard/factures": "invoices", "/dashboard/factures/new": "invoices", "/dashboard/fideliser": "emailing",
    "/dashboard/generer-media": "studio-create", "/dashboard/gps": "help", "/dashboard/interventions": "calendar",
    "/dashboard/mails": "send", "/dashboard/mediatheque": "media-library", "/dashboard/mon-profil": "business-dna",
    "/dashboard/personnalisation": "business-dna", "/dashboard/propulser": "emailing", "/dashboard/settings/abonnement": "subscription", "/dashboard/settings/activite": "business-dna",
    "/dashboard/settings/contact": "help", "/dashboard/settings/ia": "ai-configuration",
    "/dashboard/settings/preferences": "account-preferences-privacy", "/dashboard/settings/profil": "business-dna", "/dashboard/stats": "stats",
  };
  const gatedPages = ["/dashboard/sites"];
  assert.ok(h.guides.INR_ASSISTANT_APP_GUIDES.some(guide => guide.id === "site-direct-creation"));
  const pages: string[] = [];
  const visit = (directory: string, route: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== "admin") visit(resolve(directory, entry.name), `${route}/${entry.name}`);
      if (entry.isFile() && entry.name === "page.tsx") pages.push(route);
    }
  };
  visit(resolve(ROOT, "app/dashboard"), "/dashboard");
  assert.deepEqual(pages.sort(), [...Object.keys(registry), ...gatedPages].sort(), "Review the guide and navigation rights for each new pro page");
  const readGuide = h.guides.createInrAssistantAppGuideTool();
  const redirects: Record<string, string> = {
    "/dashboard/adn-entreprise": "/dashboard/personnalisation?section=company",
    "/dashboard/configuration-ia": "/dashboard/personnalisation?section=communication",
    "/dashboard/mon-profil": "/dashboard/personnalisation?section=company",
    "/dashboard/settings/profil": "/dashboard/personnalisation?section=company",
    "/dashboard/settings/activite": "/dashboard/personnalisation?section=company&tab=activity",
    "/dashboard/settings/ia": "/dashboard/personnalisation?section=communication",
  };
  for (const [route, guideId] of Object.entries(registry)) {
    const destination = getAssistantInternalDestination(route);
    assert.equal(destination?.href, redirects[route] ?? route); assert.ok(destination?.label && !destination.label.includes("/dashboard"), route);
    assert.ok(h.guides.INR_ASSISTANT_APP_GUIDES.some(guide => guide.id === guideId), `${route}: ${guideId}`);
    const guide = await readGuide.execute!({ topic: guideId }, { context: {}, toolCallId: `registry-${guideId}`, messages: [] });
    assert.ok(guide && typeof guide === "object" && "found" in guide, "The public guide executor returns one materialized result, never a stream");
    assert.equal(guide.found, true);
    assert.doesNotMatch(JSON.stringify(guide), /sourceFiles|app\/dashboard|\/api\/|process\.env|supabaseAdmin|Bearer\s+[A-Za-z0-9]/, "Only the reviewed public procedure is exposed, not source code, private settings or API routes");
  }
  const recharge = h.guides.INR_ASSISTANT_APP_GUIDES.find(guide => guide.id === "shop-inertia")!;
  assert.ok(recharge.sourceFiles.includes("app/dashboard/boutique/recharges/page.tsx"));
  assert.match(recharge.content, /\/dashboard\/boutique\/recharges/); assert.match(recharge.content, /paiement Stripe/);
  assert.match(recharge.content, /en attente ne prouve pas/);
  for (const route of ["/dashboard/admin", "/dashboard/admin/users", "/dashboard/settings/invented", "/api/private", "/equipe/agenda"]) {
    assert.equal(getAssistantInternalDestination(route), undefined);
  }
});

test("completed CRM objective releases its real mutation schema before the required publication read", async t => {
  const h = harness({ crmThenRead: true });
  const reply = await h.runtime.generateInrAssistantReply({ accountId: ACCOUNT, actorUserId: ACTOR, displayName: "Entreprise Toitures", edition: "premium",
    requestId: randomUUID(), actionRequestId: `${ACCOUNT}_${randomUUID()}`, request: new Request("https://app.inrcy.com/api/assistant/chat"),
    supabase: { from() { assert.fail("No real customer data access"); } } as never,
    messages: [{ role: "user", content: "Crée un contact CRM nommé Alice, puis consulte les dernières publications Facebook." }],
  });
  assert.equal(reply.outcome, "completed");
  assert.equal(h.actionExecutions, 1);
  assert.equal(h.providerCalls.length, 3);
  const names = (index: number) => (h.providerCalls[index].tools ?? []).filter(tool => tool.type === "function").map(tool => tool.name);
  assert.ok(names(0).includes("manageCrmContact"));
  assert.equal(names(1).includes("manageCrmContact"), false);
  assert.ok(names(1).includes("getRecentPublications"));
  const providerBytes = h.providerCalls.map(params => bytes({ prompt: params.prompt, tools: params.tools }) + 1024);
  assert.ok(providerBytes.every(value => value <= 32_000));
  t.diagnostic(JSON.stringify({ providerBytes, savedContacts: h.actionExecutions }));
});

test("native Ads and document-template workflows fit the real provider schema budget", async t => {
  const fixtures = [
    { name: "ads-open", edition: "premium" as const, prompt: "Modifie le budget quotidien du brouillon publicitaire ouvert à 20 euros.", expected: "runScreenCommand", screen: { pathname: "/dashboard/ads", tool: "Ads", selection: { kind: "campaign" as const, id: "ads_editor" }, revision: "ads_editor_1", availableCommands: ["configure_ads_draft", "save_ads_draft"] as const } },
    { name: "template-current", edition: "premium" as const, prompt: "Crée un modèle nommé Rénovation depuis ce devis.", expected: "prepareCurrentDocumentTemplate", screen: { pathname: "/dashboard/devis/new", tool: "Devis", selection: { kind: "quote" as const, id: "preview_quote" }, revision: "preview_1", availableCommands: ["create_document_template"] as const } },
    { name: "template-delete", edition: "premium" as const, prompt: "Supprime le modèle de devis Rénovation.", expected: "previewCommercialTemplateAction", screen: { pathname: "/dashboard", tool: "Accueil" } },
  ];
  for (const fixture of fixtures) {
    const h = harness();
    await h.runtime.generateInrAssistantReply({ accountId: ACCOUNT, actorUserId: ACTOR, displayName: "Entreprise Exemple", edition: fixture.edition, accountingAccess: fixture.name.startsWith("template-"),
      requestId: randomUUID(), request: new Request("https://fixture.invalid/api/assistant/chat"), supabase: { from() { assert.fail("No customer database"); } } as never,
      clientContext: { source: "untrusted_client", screen: { ...fixture.screen, availableCommands: fixture.screen.availableCommands ? [...fixture.screen.availableCommands] : undefined } }, messages: [{ role: "user", content: fixture.prompt }] });
    assert.ok(h.providerCalls.length > 0, fixture.name);
    const names = h.providerCalls.flatMap(call => (call.tools ?? []).filter(tool => tool.type === "function").map(tool => tool.name));
    assert.ok(names.includes(fixture.expected), `${fixture.name}: ${fixture.expected} must actually reach the provider`);
    const providerBytes = h.providerCalls.map(call => bytes({ prompt: call.prompt, tools: call.tools }) + 1024);
    assert.ok(providerBytes.every(value => value <= 32_000), fixture.name);
    t.diagnostic(JSON.stringify({ scenario: fixture.name, providerBytes }));
  }
});
