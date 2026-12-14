import { readFileSync as readDraftSessionSource } from "node:fs";
const draftSession = readDraftSessionSource(new URL("../../app/dashboard/booster/publier/publicationDraftSession.ts", import.meta.url), "utf8");
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function read(relativePath: string) {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8");
}

const dashboardClient = read("app/dashboard/DashboardClient.tsx");
const dashboardBootstrap = read("app/dashboard/dashboard.bootstrap-cache.ts");
const publishModal = read("app/dashboard/booster/publier/PublishModal.tsx");
const notificationsHook = read("app/dashboard/_hooks/useDashboardNotifications.ts");
const dashboardTopbar = read("app/dashboard/_components/DashboardTopbar.tsx");
const pendingCountHook = read("app/dashboard/_hooks/useInrAgentPendingCount.ts");
const preparationScoresHook = read("app/dashboard/_hooks/useDashboardPreparationScores.ts");
const accountCache = read("lib/browserAccountCache.ts");
const settingsDrawer = read("app/dashboard/SettingsDrawer.tsx");
const settingsDrawerContent = read("app/dashboard/_components/DashboardSettingsDrawerContent.tsx");

test("generator power keeps the confirmed snapshot visible until live checks settle", () => {
  assert.match(dashboardBootstrap, /GENERATOR_POWER_SNAPSHOT_CACHE_KEY = DASHBOARD_CACHE_KEYS\.generatorPowerSnapshot/);
  assert.match(accountCache, /"inrcy_generator_power_percent_v2"/);
  assert.match(accountCache, /"inrcy_generator_power_snapshot_v2"/);
  assert.match(
    dashboardClient,
    /readCachedGeneratorPowerPercent\(initialBrowserCacheAccountId\)[\s\S]*\?\? readCachedGeneratorPowerSnapshot\(initialBrowserCacheAccountId\)\?\.power[\s\S]*\?\? null/,
  );
  assert.match(dashboardClient, /const generatorPower = clampDashboardChannelPowerForAccess\(displayedGeneratorPower, availableGeneratorPowerMax\);/);
  assert.match(
    dashboardClient,
    /const generatorPowerIsSettling = generatorPowerReady && storedGeneratorPower !== computedGeneratorPower;/,
  );
  assert.match(
    dashboardClient,
    /const settleTimer = window\.setTimeout\(\(\) => \{[\s\S]*setDisplayedGeneratorPower\(computedGeneratorPower\);[\s\S]*GENERATOR_POWER_SETTLE_MS/,
  );
  assert.match(
    dashboardClient,
    /if \(!generatorPowerReady \|\| generatorPowerIsSettling\) return;[\s\S]*setDisplayedGeneratorPowerSnapshot\(nextSnapshot\);[\s\S]*writeCachedGeneratorPowerSnapshot\(nextSnapshot\)/,
  );
});

test("Booster selects every newly confirmed connected channel without overriding the pro or a draft", () => {
  assert.match(publishModal, /const manuallyControlledChannelsRef = useRef<Set<ChannelKey>>\(new Set\(\)\)/);
  assert.match(publishModal, /const draftChannelsRestoredRef = useRef\(false\)/);
  assert.match(
    publishModal,
    /!draftChannelsRestoredRef\.current[\s\S]*!manuallyControlledChannelsRef\.current\.has\(key\)[\s\S]*nextSelection\[key\] = true/,
  );
  assert.match(publishModal, /applyConnectedChannels\(nextConnected\)/);
  assert.match(publishModal, /manuallyControlledChannelsRef\.current\.add\(key\)/);
  assert.match(draftSession, /draftChannelsRestoredRef\.current = true;[\s\S]*setChannels\(nextChannels\)/);
});

test("notification and iNrAgent badges hydrate from account-scoped caches before background refresh", () => {
  assert.match(notificationsHook, /DASHBOARD_NOTIFICATIONS_CACHE_KEY = "inrcy_dashboard_notifications_v1"/);
  assert.match(notificationsHook, /\(\) => readCachedNotifications\(\)\.items/);
  assert.match(notificationsHook, /ACTIVE_INRCY_ACCOUNT_EVENT/);
  assert.match(pendingCountHook, /INR_AGENT_PENDING_COUNT_CACHE_KEY =\s*"inrcy_inr_agent_pending_count_v1"/);
  assert.match(pendingCountHook, /readCachedPendingInrAgentCount\(nextAccountId\)/);
  assert.match(pendingCountHook, /ACTIVE_INRCY_ACCOUNT_EVENT/);
  assert.match(dashboardTopbar, /useInrAgentPendingCount\([^)]*\)/);
  assert.match(accountCache, /"inrcy_dashboard_notifications_v1"/);
  assert.match(accountCache, /"inrcy_inr_agent_pending_count_v1"/);
});

test("the three personalization scores hydrate from a versioned account cache before silent refresh", () => {
  assert.match(
    preparationScoresHook,
    /DASHBOARD_PREPARATION_SCORES_CACHE_KEY =\s*\n?\s*"inrcy_dashboard_preparation_scores_v2"/,
  );
  assert.doesNotMatch(preparationScoresHook, /inrcy_dashboard_preparation_scores_v1/);
  assert.match(
    preparationScoresHook,
    /readAccountCacheValue\(DASHBOARD_PREPARATION_SCORES_CACHE_KEY, accountId\)/,
  );
  assert.match(
    preparationScoresHook,
    /useState<PreparationScoreState>\(\(\) =>\s*createPreparationScoreState\(currentAccountId, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess\)/,
  );
  assert.match(
    preparationScoresHook,
    /currentAccountIdRef\.current !== refreshAccountId/,
  );
  assert.match(
    preparationScoresHook,
    /if \(!memorySucceeded && !ctaSucceeded\) return;/,
  );
  assert.match(
    preparationScoresHook,
    /writeAccountCacheValue\([\s\S]*DASHBOARD_PREPARATION_SCORES_CACHE_KEY[\s\S]*state\.accountId/,
  );
  assert.match(preparationScoresHook, /companyKnown/);
  assert.match(preparationScoresHook, /ctaKnown/);
  assert.match(preparationScoresHook, /strategyKnown/);
  assert.match(preparationScoresHook, /payload\.accountId !== refreshAccountId/);
  assert.match(preparationScoresHook, /businessResult\.value\.data\.user_id === refreshAccountId/);
  assert.match(accountCache, /"inrcy_dashboard_preparation_scores_v2"/);
});

test("channel controllers load only for the selected bubble and protect unsaved drafts", () => {
  assert.match(settingsDrawer, /keepMounted = false/);
  assert.doesNotMatch(settingsDrawerContent, /MEMORIZED_CHANNEL_PANELS|visitedChannelPanels|MemorizedPanel/);
  assert.match(dashboardClient, /import DashboardChannelWorkspace from "\.\/_components\/DashboardChannelWorkspace"/);
  const workspace = read("app/dashboard/_components/DashboardChannelWorkspace.tsx");
  assert.match(workspace, /key=\{revision\} renderBubble=\{renderBubble\}/);
  assert.match(workspace, /useUnsavedExitGuard/);
  assert.match(dashboardClient, /key=\{completionAccountId \+ ":" \+ item\.key\}/);

});
