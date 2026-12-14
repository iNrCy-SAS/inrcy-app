import { readAgentScheduleSource } from "./schedule-sources.mjs";
import { readAgentPublicationPreparationSource } from "./prepare-publication-sources.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import {
  INR_AGENT_EDITORIAL_MIN_SLOTS_FOR_VIDEO,
  INR_AGENT_EDITORIAL_VIDEO_RATIO,
  inrAgentEditorialVideoCount,
  inrAgentNextInstantMediaKind,
} from "../../lib/inrAgentEditorialMediaPolicy.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (relativePath: string) =>
  readFileSync(resolve(ROOT, relativePath), "utf8");

test("iNrAgent matérialise l'horizon choisi selon les créneaux et critères", () => {
  const planner = read("lib/inrAgentEditorialPlanning.ts");
  const settings = read("lib/inrAgentSettings.ts");
  const config = read("app/dashboard/agent/_lib/agent.config.ts");
  const client = read("app/dashboard/agent/AgentClient.tsx");

  assert.match(planner, /INR_AGENT_EDITORIAL_HORIZON_DAYS = 15/);
  assert.match(settings, /INR_AGENT_PLANNING_HORIZON_DAYS = \[7, 15, 30\]/);
  assert.match(settings, /enabled: false/);
  assert.match(settings, /planningHorizonDays: 15/);
  assert.match(config, /planningHorizonDays: 15/);
  assert.match(
    client,
    /<option value=\{7\}>\{i18nT\("7_jours_a0f70b5c"\)\}<\/option>/
  );
  assert.match(
    client,
    /<option value=\{15\}>\{i18nT\("15_jours_recommande_9f4bc5ad"\)\}<\/option>/
  );
  assert.match(
    client,
    /<option value=\{30\}>\{i18nT\("1_mois_e5493c85"\)\}<\/option>/
  );
  assert.match(planner, /normalizeScheduleSlots\(automation\)/);
  assert.match(planner, /normalizeInrAgentMonthDays/);
  assert.match(planner, /automation\.allowedThemes/);
  assert.match(planner, /automation\.allowedChannels/);
  assert.match(planner, /toneValue\(args\.tone\)/);
  assert.match(planner, /startingIndex \+ sequence/);
  assert.match(planner, /inrAgentPublicationMediaAt\(publicationOrdinal\(/);
  assert.match(planner, /INR_AGENT_IMAGES_PER_PUBLICATION = 1 as const/);
  assert.match(planner, /imageCount: 0 \| 1 \| 3/);
  assert.match(planner, /videoDurationSeconds\?: 8/);
  assert.match(planner, /\.\.\.media,/);
  assert.doesNotMatch(planner, /plannedImageCount/);
  assert.match(
    planner,
    /channels = channels\.filter\(\(channel\) => channel !== "youtube" && channel !== "dailymotion"\)/
  );
});

test("les thèmes éditoriaux enrichis traversent réglages, prompts et médias", () => {
  const settings = read("lib/inrAgentSettings.ts");
  const config = read("app/dashboard/agent/_lib/agent.config.ts");
  const prepare = readAgentPublicationPreparationSource();
  const mediaRequest = read("lib/inrAgentMediaRequest.ts");

  for (const theme of [
    "coulisses",
    "temoignages",
    "services",
    "faq",
    "recrutement",
  ]) {
    assert.ok(settings.includes(`"${theme}"`), `${theme} doit être autorisé`);
    assert.ok(
      config.includes(`"${theme}"`),
      `${theme} doit être envoyé par l'interface`
    );
    assert.ok(
      prepare.includes(`${theme}:`),
      `${theme} doit avoir un thème Booster`
    );
    assert.ok(
      prepare.includes(`args.theme === "${theme}"`),
      `${theme} doit avoir une consigne sûre`
    );
  }
  assert.match(prepare, /Ne jamais inventer de client, de citation, de note/);
  assert.match(prepare, /Ne jamais annoncer un poste, un contrat, un salaire/);
  assert.match(
    mediaRequest,
    /theme === "coulisses"\) return "behind_scenes"/
  );
  assert.match(
    mediaRequest,
    /theme === "recrutement"\) return "recruitment"/
  );
});

test("le plan est durable, dédupliqué et protège les quotas lors d'un changement", () => {
  const server = read("lib/inrAgentEditorialPlanServer.ts");
  const retryPolicy = read("lib/inrAgentEditorialRetryPolicy.ts");
  const settingsRoute = read("app/api/agent/settings/route.ts");
  const client = read("app/dashboard/agent/AgentClient.tsx");
  const cron = read("app/api/cron/inr-agent-editorial-plan/route.ts");
  const legacyCron = read("app/api/cron/inr-agent/route.ts");
  const vercel = read("vercel.json");

  assert.match(server, /inrAgentEditorialActionId/);
  assert.match(server, /onConflict: "id", ignoreDuplicates: true/);
  assert.match(server, /criteriaChanged/);
  assert.match(server, /analyzeInrAgentEditorialPlanChange/);
  assert.match(server, /pendingEditorialSettings/);
  assert.match(server, /protectedUntil/);
  assert.match(server, /const slotsToGenerate = nextPlan\.filter/);
  assert.match(server, /for \(const slot of slotsToGenerate\)/);
  assert.match(server, /validationWorkflowUpdated/);
  assert.match(server, /editorialValidationModeUpdatedAt/);
  assert.match(server, /!isMutableEditorialRow\(row\)/);
  assert.match(server, /EDITORIAL_GENERATION_LEASE_MS = 20 \* 60 \* 1000/);
  assert.match(server, /"interrupted_generation"/);
  assert.match(server, /recoveredStaleGenerations/);
  assert.match(server, /editorialState: "queued"/);
  assert.match(server, /targetActionId: candidate\.id/);
  assert.match(retryPolicy, /INR_AGENT_EDITORIAL_MAX_TRANSIENT_ATTEMPTS = 8/);
  assert.match(retryPolicy, /INR_AGENT_EDITORIAL_MAX_QUOTA_ATTEMPTS = 12/);
  assert.match(retryPolicy, /INR_AGENT_EDITORIAL_QUOTA_RETRY_DELAY_MS/);
  assert.match(server, /shouldRecoverInrAgentEditorialFailure/);
  assert.match(cron, /reconcileInrAgentEditorialPlan/);
  assert.match(cron, /prepareNextInrAgentEditorialSlot/);
  assert.match(settingsRoute, /EDITORIAL_PLAN_CHANGE_CONFIRMATION_REQUIRED/);
  assert.match(settingsRoute, /EDITORIAL_PLAN_QUOTA_INSUFFICIENT/);
  assert.match(settingsRoute, /availableImages/);
  assert.match(settingsRoute, /availableVideoSeconds/);
  assert.match(settingsRoute, /editorialImpact\.requiredVideoSeconds <= quota\.video\.remaining/);
  assert.match(settingsRoute, /editorialSettingsActiveTone/);
  assert.match(settingsRoute, /editorialSettingsActiveTimezone/);
  assert.match(cron, /activeMetadata\.editorialSettingsActiveTone/);
  assert.match(cron, /activeMetadata\.editorialSettingsActiveTimezone/);
  assert.match(cron, /maxGenerations"\) \|\| 3/);
  assert.match(cron, /count: "exact", head: true/);
  assert.match(cron, /\.order\("user_id", \{ ascending: true \}\)/);
  assert.match(cron, /\.range\(pageStart, Math\.max\(pageStart, pageEnd\)\)/);
  assert.match(cron, /rotationOffset/);
  assert.match(cron, /if \(!hasEnabledAutomation\)/);
  assert.match(cron, /global_enabled: false/);
  assert.match(cron, /\.eq\("updated_at", revision\)/);
  assert.doesNotMatch(cron, /global_enabled: hasEnabledAutomation/);
  assert.match(settingsRoute, /const scheduleTimezone =/);
  assert.match(client, /i18nT\("appliquer_au_prochain_cycle_4bf28644"\)/);
  assert.match(client, /i18nT\("appliquer_maintenant_e43ceda4"\)/);
  assert.match(legacyCron, /reason: "editorial_plan_managed"/);
  assert.match(vercel, /inr-agent-editorial-plan/);
  assert.equal(JSON.parse(vercel).crons.find((entry: { path: string }) => entry.path === "/api/cron/inr-agent-editorial-plan").schedule, "*/1 * * * *");
});

test("la préparation transmet les médias choisis jusqu'à Booster et à l'agenda", () => {
  const prepare = readAgentPublicationPreparationSource();
  const regenerate = read("app/api/agent/actions/regenerate-channel/route.ts");
  const server = read("lib/inrAgentEditorialPlanServer.ts");
  const messages = read("messages/fr-FR/agent.json");
  const schedule = readAgentScheduleSource();
  const preview = read("app/dashboard/agent/_lib/agent.publish-preview.ts");
  const scheduleItems = read(
    "app/dashboard/agent/_lib/agent.schedule-items.ts"
  );
  const client = read("app/dashboard/agent/AgentClient.tsx");

  assert.match(prepare, /requestedGenerationCount/);
  assert.match(prepare, /INR_AGENT_IMAGES_PER_PUBLICATION/);
  assert.doesNotMatch(prepare, /imageCount === 2/);
  assert.doesNotMatch(prepare, /seconde variation visuelle/);
  assert.match(prepare, /generatedMediaResults/);
  assert.match(prepare, /mediaAssets/);
  assert.match(prepare, /images,/);
  assert.match(prepare, /loadEarlierEditorialAngles/);
  assert.match(prepare, /TON CHOISI PAR LE PROFESSIONNEL/);
  assert.match(prepare, /editorial_media_required_unavailable/);
  assert.match(prepare, /channel === "youtube_shorts"/);
  assert.match(prepare, /editorialTarget\.plan\.scheduledFor/);
  assert.match(schedule, /buildImagePayloadsFromAgentAction/);
  assert.match(schedule, /images: imagePayloads/);
  assert.match(preview, /uniqueGenericImages/);
  assert.match(scheduleItems, /source: "editorial"/);
  assert.match(client, /buildAgentScheduleItems/);
  assert.match(client, /selectedPreparedActionId/);
  assert.match(client, /selectedPreparedAction\.scheduledFor/);
  assert.match(regenerate, /INR_AGENT_IMAGES_PER_PUBLICATION/);
  assert.doesNotMatch(regenerate, /seconde image complémentaire/);
  assert.match(server, /lostImages \+= plan\.mediaChoice === "carousel5" \? 5 : Number\(plan\.imageCount\) === 3 \? 3 : INR_AGENT_IMAGES_PER_PUBLICATION/);
  assert.match(server, /requiredImages \+= slot\.imageCount/);
  assert.match(server, /requiredVideoSeconds \+= slot\.videoDurationSeconds \|\| 24/);
  assert.match(messages, /en conservant leur format et le nombre d’images/);
});

test("les vidéos automatiques iNrAgent restent exceptionnelles", () => {
  assert.equal(INR_AGENT_EDITORIAL_VIDEO_RATIO, 0.1);
  assert.equal(INR_AGENT_EDITORIAL_MIN_SLOTS_FOR_VIDEO, 8);
  assert.equal(inrAgentEditorialVideoCount(0), 0);
  assert.equal(inrAgentEditorialVideoCount(7), 0);
  assert.equal(inrAgentEditorialVideoCount(8), 1);
  assert.equal(inrAgentEditorialVideoCount(13), 1);
  assert.equal(inrAgentEditorialVideoCount(20), 2);
});

test("les publications instantanées rattrapent le ratio sans vidéos consécutives", () => {
  assert.equal(
    inrAgentNextInstantMediaKind({
      preparedPublications: 0,
      videoPublications: 0,
    }),
    "image"
  );
  assert.equal(
    inrAgentNextInstantMediaKind({
      preparedPublications: 7,
      videoPublications: 0,
    }),
    "video"
  );
  assert.equal(
    inrAgentNextInstantMediaKind({
      preparedPublications: 8,
      videoPublications: 1,
    }),
    "image"
  );
  assert.equal(
    inrAgentNextInstantMediaKind({
      preparedPublications: 2,
      videoPublications: 2,
    }),
    "image"
  );
  assert.equal(
    inrAgentNextInstantMediaKind({
      preparedPublications: 14,
      videoPublications: 1,
    }),
    "video"
  );
});

test("le direct applique le mix partagé et bannit YouTube d'une image", () => {
  const prepare = readAgentPublicationPreparationSource();

  assert.match(prepare, /loadInstantMediaMixState/);
  const instantMix = read("lib/inrAgentInstantMediaState.ts");
  assert.match(instantMix, /inrAgentPublicationMediaAt\(preparedPublications\s*\+\s*1,\s*mediaTypes,\s*undefined,\s*mix\)/);
  assert.match(instantMix, /preparedManually:\s*true/);
  assert.match(instantMix, /editorialPlan:\s*false/);
  assert.match(instantMix, /contains\("payload",\s*\{mediaType:"video"\}\)/);
  assert.match(prepare, /automaticMediaKind === "image"/);
  assert.match(
    prepare,
    /automaticMediaKind === "image" &&\s*availableChannels\.includes\("youtube_shorts"\)/
  );
  assert.match(prepare, /youtubeDisabledForImage\s*\?\s*\["youtube_shorts"\]/);
  assert.match(prepare, /availableChannels\.filter\(channel => !autoDisabledChannels\.includes\(channel\)\)/);
  assert.match(prepare, /publicationMediaTypes\.carousel &&/);
  assert.doesNotMatch(prepare, /automaticMediaKind === "existing"/);
});

test("les médias générés remplissent leur format avant l’adaptation iNrAgent sans rognage supplémentaire", () => {
  const normalizer = read("lib/aiMediaNormalizer.ts");
  const schedule = readAgentScheduleSource();
  const execute = read("app/api/agent/actions/execute/route.ts");
  const client = read("app/dashboard/agent/AgentClient.tsx");

  // Generated files fill their chosen canvas; source modifications retain their
  // own canvas. Publishing still preserves that finished file without another
  // automatic crop. Actual pixels are covered by ai-media-full-frame-runtime.
  assert.match(normalizer, /fit: alignNativePixelGrid \? "fill" : "cover", position: preservesSourceCanvas \? "attention" : "centre"/);
  assert.match(normalizer, /detectAiMediaUniformBorderCrop/);
  assert.doesNotMatch(normalizer, /input: foreground\.data|\.blur\(/);
  assert.match(schedule, /prepareInrAgentPublicationImages/);
  assert.match(execute, /prepareInrAgentPublicationImages/);
  assert.match(read("lib/inrAgentMediaPreparation.ts"), /automaticFit: "contain", preserveSourceComposition: true/);
  assert.match(client, /openPublishImageInStudio\(tab: "modify" \| "retouch", stillCurrent: \(\) => boolean = \(\) => true\)/);
  assert.match(client, /createInrStudioHandoff\(\{[\s\S]*?tab,[\s\S]*?source: \{/);
  assert.match(client, /source:[\s\S]*?url: publishMediaPreview\.url/);
  assert.doesNotMatch(client, /ChannelImageAdapterModal/);

  const inlineMediaStart = client.indexOf("{!showPublicationSpinner && publishMediaPreview?.url ? (");
  assert.ok(inlineMediaStart > 0);
  const inlineStageStart = client.indexOf(
    "className={styles.publishInlineMediaStage}",
    inlineMediaStart,
  );
  const inlineCaptionStart = client.indexOf(
    "className={styles.publishInlineMediaCaption}",
    inlineStageStart
  );
  assert.ok(inlineStageStart > 0 && inlineCaptionStart > inlineStageStart);
  const inlineStage = client.slice(inlineStageStart, inlineCaptionStart);
  assert.match(inlineStage, /setPublishMediaPreviewOpen\(true\)/);
  assert.doesNotMatch(
    inlineStage,
    /openPublish(?:Image|Video)InStudio|Modifier|Retoucher/
  );
  assert.doesNotMatch(client, /publishInlineVideoRetouch/);

  const mediaModalStart = client.indexOf(
    "{publishMediaPreviewOpen && isPublishView && ("
  );
  assert.ok(mediaModalStart > inlineCaptionStart);
  const mediaModal = client.slice(mediaModalStart);
  assert.match(mediaModal, /openPublishImageInStudio\("modify"\)/);
  assert.match(mediaModal, /openPublishImageInStudio\("retouch"\)/);
  assert.match(mediaModal, /onClick=\{openPublishMediaRetouchPreview\}/);
});

test("le carrousel de publications conserve les actions éditoriales futures", () => {
  const client = read("app/dashboard/agent/AgentClient.tsx");

  assert.match(client, /function isPublicationCarouselAction/);
  assert.match(client, /asRecord\(action\.payload\?\.editorialPlan\)/);
  assert.match(client, /hasPublicationSchedulePassed\(action, nowTimestamp\)/);
  assert.match(client, /nextPublicationVisibilityRefreshDelay/);
  assert.match(client, /publicationActionSortGroup/);
});

test("le robot du cockpit PC reste entier et proportionnel", () => {
  const styles = read("app/dashboard/agent/agent.module.css");

  assert.match(
    styles,
    /\.automationGridStandard \.agentCommandRailRobot > img[\s\S]*?object-fit: contain !important;/
  );
  assert.match(styles, /grid-template-rows: 306px repeat\(2, 68px\)/);
  assert.match(
    styles,
    /\.automationGridStandard \.agentCommandRailRobot[\s\S]*?border: 1px solid rgba\(125, 211, 252, 0\.54\)/
  );
  assert.match(styles, /outline-offset: -7px/);
  assert.match(
    styles,
    /\.automationGrid,[\s\S]*?background: transparent;[\s\S]*?box-shadow: none;/
  );
});

test("la publication iNrAgent reste manuelle par défaut et son exception admin est autorisée à chaque étape", () => {
  const settings = read("lib/inrAgentSettings.ts");
  const config = read("app/dashboard/agent/_lib/agent.config.ts");
  const client = read("app/dashboard/agent/AgentClient.tsx");
  const prepare = readAgentPublicationPreparationSource();
  const schedule = readAgentScheduleSource();
  const editorial = read("lib/inrAgentEditorialPlanServer.ts");
  const notices = read("lib/inrAgentValidationNoticePolicy.ts");
  const scheduledCron = read(
    "app/api/cron/inr-agent-scheduled-actions/route.ts"
  );
  const migration = read(
    "ops/sql/2026-09-04_inr_agent_safe_editorial_workflow.sql"
  );

  assert.doesNotMatch(settings, /^\s*"automatic_publish",?$/m);
  assert.match(settings, /key === "publish"[\s\S]*?"notify_before_validation"/);
  assert.doesNotMatch(config, /Publication automatique à l’heure prévue/);
  assert.match(client, /function requestAutomationToggle[\s\S]*?if \(configs\[key\]\.enabled\)[\s\S]*?openAgentConfirmDialog\(\{[\s\S]*?automatic_publish_confirm_title[\s\S]*?onConfirm: async \(\) => \{ await setAutomationEnabled\(key, true\); \}/);
  assert.match(prepare, /validationMode === "admin_automatic_publish" \? "automatic_after_settings" : "manual_validation"/);
  assert.match(prepare, /validationMode === "admin_automatic_publish" \? "prepared" : "pending_validation"/);
  assert.match(prepare, /validationMode !== "admin_automatic_publish"/);
  assert.match(prepare, /canUseInrAgentPublicationSettings/);
  assert.match(prepare, /isInrAgentAdminAutomaticPublicationAuthorized/);
  assert.match(schedule, /resolveInrAgentActionRequest/);
  assert.match(schedule, /INR_AGENT_ADMIN_AUTOMATIC_PUBLISH_FORBIDDEN/);
  assert.match(schedule, /isInrAgentAdminAutomaticPublicationAuthorized/);
  assert.match(editorial, /scheduleReadyInrAgentAdminPublications/);
  assert.match(editorial, /adminAutomaticPublishManualReview/);
  assert.match(editorial, /cancelAutomaticScheduledExecution/);
  assert.match(editorial, /notifyReadyInrAgentEditorialBatch/);
  assert.match(notices, /inr_agent_editorial_batch_ready/);
  assert.match(editorial, /editorialReactivatedAt/);
  assert.match(scheduledCron, /automaticPublicationStillAuthorized/);
  assert.match(scheduledCron, /isInrAgentAdminScheduledPublicationAuthorized/);
  assert.match(migration, /validation_mode = 'notify_before_validation'/);
  assert.match(migration, /inr_agent_editorial_manual_validation_check/);
  assert.match(migration, /inrcy_save_inr_agent_settings/);
  assert.match(migration, /status = 'cancelled'/);
  assert.match(migration, /validation_required is distinct from true/);
  assert.match(
    migration,
    /execution_policy is distinct from 'manual_validation'/
  );
  assert.match(migration, /else validated_at/);
});

test("les CTA iNrAgent restent structurés et possèdent une destination réelle", () => {
  const ctaPreferences = read("lib/boosterCtaPreferences.ts");
  const ctaDefaults = read("lib/boosterCtaDefaultsServer.ts");
  const prepare = readAgentPublicationPreparationSource();
  const execute = read("app/api/agent/actions/execute/route.ts");
  const preview = read("app/dashboard/agent/_lib/agent.publish-preview.ts");

  assert.match(ctaPreferences, /if \(!websiteUrl\) return emptyCta\(\);/);
  assert.match(ctaPreferences, /if \(phone\) \{/);
  assert.match(ctaPreferences, /ctaMode: "call"/);
  assert.match(ctaPreferences, /ctaPhone: phone/);
  assert.match(
    ctaPreferences,
    /if \(!customUrl && args\.allowIncompleteInput !== true\) return emptyCta\(\);/
  );
  assert.match(ctaDefaults, /\.from\("profiles"\)[\s\S]*?\.select\("phone"\)/);
  assert.match(
    ctaDefaults,
    /\.from\("pro_tools_configs"\)[\s\S]*?\.select\("settings"\)/
  );
  assert.match(prepare, /applySafePreferredCta\(\{/);
  assert.match(prepare, /preserveExplicit: false/);
  assert.match(prepare, /ctaPolicy: \{/);
  assert.match(execute, /record\.ctaMode \?\? record\.cta_mode/);
  assert.match(execute, /loadBoosterCtaDefaults\(\{ supabase, userId \}\)/);
  assert.match(execute, /applySafePreferredCta\(\{/);
  assert.match(
    preview,
    /if \(ctaLabel && ctaPhone\) return `\$\{ctaLabel\} — \$\{ctaPhone\}`/
  );
});

test("les réglages globaux et les automatisations sont enregistrés atomiquement", () => {
  const route = read("app/api/agent/settings/route.ts");
  const migration = read(
    "ops/sql/2026-09-04_inr_agent_safe_editorial_workflow.sql"
  );

  assert.match(route, /\.rpc\([\s\S]*?"inrcy_save_inr_agent_settings"/);
  assert.match(route, /INR_AGENT_SETTINGS_MIGRATION_REQUIRED/);
  assert.doesNotMatch(
    route,
    /\.from\("inr_agent_settings"\)[\s\S]{0,120}\.upsert\(globalPayload/
  );
  assert.doesNotMatch(
    route,
    /\.from\("inr_agent_automation_settings"\)[\s\S]{0,120}\.upsert\(automationPayloads/
  );
  assert.match(migration, /security definer/);
  assert.match(migration, /get diagnostics v_saved_automations = row_count/);
  assert.match(migration, /grant execute[\s\S]*?to service_role/);
});

test("les réglages restent compacts et l'activation passe par l'accueil de l'agent", () => {
  const client = read("app/dashboard/agent/AgentClient.tsx");
  const styles = read("app/dashboard/agent/agent.module.css");
  const tree = ts.createSourceFile("AgentClient.tsx", client, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const settingsSections: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isJsxExpression(node) && node.expression?.getText(tree).startsWith("settingsAutomation && settingsConfig &&")) {
      settingsSections.push(node.getText(tree));
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.equal(settingsSections.length, 1, "inspect exactly the active automation settings dialog");
  const settingsModal = settingsSections[0];

  assert.match(
    settingsModal,
    /<header[\s\S]{0,180}?className=\{styles\.settingsModalHeader\}/
  );
  assert.doesNotMatch(settingsModal, /checked=\{settingsConfig\.enabled\}/);
  assert.match(client, /onToggle=\{[\s\S]*?requestAutomationToggle\(selected\.key\)/);
  assert.match(settingsModal, /className=\{styles\.modalClose\}/);
  assert.doesNotMatch(settingsModal, /className=\{styles\.switchLine\}/);
  assert.match(styles, /\.settingsModalHeaderActions[\s\S]*?display: flex;/);
  assert.match(
    styles,
    /\.settingsModal:not\(\.helpModal\) \.settingsModalHeader \.modalClose[\s\S]*?position: static;/
  );
});

test("le cockpit mobile garde actions, robot, publication et commandes lisibles", () => {
  const styles = read("app/dashboard/agent/agent.module.css");
  const responsiveStart = styles.lastIndexOf("Composition mobile dédiée");
  const responsiveStyles = styles.slice(responsiveStart);

  assert.ok(responsiveStart >= 0, "la composition mobile finale doit exister");
  assert.match(
    responsiveStyles,
    /\.agentCommandRailIdentity\s*\{[\s\S]*?display: none !important;/
  );
  assert.match(
    responsiveStyles,
    /\.automationGrid,[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\) !important;/
  );
  assert.match(
    responsiveStyles,
    /\.robotCard:not\(\.scheduledEditCard\)[\s\S]*?height: 168px !important;/
  );
  assert.match(
    responsiveStyles,
    /\.automationCard \.cardTitleShort\s*\{[\s\S]*?display: block !important;/
  );
  assert.match(
    responsiveStyles,
    /\.automationCard \.settingsButtonLabel\s*\{[\s\S]*?display: none !important;/
  );
  assert.match(
    responsiveStyles,
    /\.publishPostStack\s*\{[\s\S]*?grid-template-columns: minmax\(0, 1fr\) !important;/
  );
  assert.match(
    responsiveStyles,
    /\.publishPostStack > \.publishPostCard,[\s\S]*?grid-column: 1 !important;[\s\S]*?grid-row: auto !important;/
  );
  assert.match(
    responsiveStyles,
    /\.publishPostCard,[\s\S]*?grid-template-columns: minmax\(0, 1fr\) !important;/
  );
  assert.match(
    responsiveStyles,
    /\.publishCtaStandalone\s*\{[\s\S]*?width: 100% !important;/
  );
  assert.match(
    responsiveStyles,
    /\.channelScroller\s*\{[\s\S]*?flex-wrap: nowrap !important;/
  );
  assert.match(
    responsiveStyles,
    /\.saveCampaignDraftButton svg,[\s\S]*?display: block !important;/
  );
  assert.match(
    responsiveStyles,
    /button\[data-channel="linkedin"\] img\.channelLogoLinkedin[\s\S]*?width: 28px !important;[\s\S]*?transform: none !important;/
  );
  assert.match(
    responsiveStyles,
    /button\[data-channel="gmb"\] img[\s\S]*?width: 24px !important;[\s\S]*?transform: scale\(1\.55\) !important;/
  );
});
