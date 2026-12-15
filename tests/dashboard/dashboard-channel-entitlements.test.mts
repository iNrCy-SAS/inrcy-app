import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { collapseDashboardWebsiteChannels, getChannelTone, isChannelConnectionEstablished } from "../../app/dashboard/_components/dashboard-channel-presentation.ts";
import type { DashboardFluxBubbleData } from "../../app/dashboard/_components/DashboardFluxBubble.tsx";
import {
  DASHBOARD_CHANNEL_POWER_SETUP,
  DASHBOARD_CHANNEL_SETUP,
  getDashboardChannelSetup,
  getDashboardChannelPowerSetup,
} from "../../app/dashboard/dashboard.channel-setup.ts";

const read = (relativePath: string) => readFileSync(new URL(relativePath, import.meta.url), "utf8");

test("une validation Google en attente garde une connexion établie et une couleur distincte", () => {
  const item: DashboardFluxBubbleData = {
    key: "gmb", name: "Google Business", description: "", accent: "cyan", logoSrc: "/test.svg", logoAlt: "Google",
    bubbleStatus: "pending", bubbleStatusText: "Validation Google en cours", onConfigure() {},
  };
  assert.equal(getChannelTone(item), "pending");
  assert.equal(isChannelConnectionEstablished(item), true);
  assert.equal(isChannelConnectionEstablished({ ...item, bubbleStatus: "reconnect" }), false);
  assert.equal(isChannelConnectionEstablished({ ...item, bubbleStatus: "coming" }), false);
});

const dashboardClientSource = read("../../app/dashboard/DashboardClient.tsx");
const fluxBubblesSource = read("../../app/dashboard/dashboard.flux-bubbles.ts");
const fluxConstantsSource = read("../../app/dashboard/dashboard.constants.ts");
const channelsSectionSource = read("../../app/dashboard/_components/DashboardChannelsSection.tsx");
const helpModalsSource = read("../../app/dashboard/_components/DashboardHelpModals.tsx");
const heroSource = read("../../app/dashboard/_components/DashboardHero.tsx");
const dashboardCssSource = read("../../app/dashboard/dashboard.module.css");
const heroCssSource = read("../../app/dashboard/_components/DashboardHeroPremium.module.css");
const bubbleAccessSource = read("../../lib/bubbleAccess.ts");
const adminToolsApiSource = read("../../app/api/admin/tools/route.ts");

test("les onze canaux Standard précèdent Mails", () => {
  const moduleBlock = fluxConstantsSource.slice(
    fluxConstantsSource.indexOf("export const fluxModules"),
    fluxConstantsSource.indexOf("export const DRAWER_TITLES"),
  );
  const moduleKeys = [...moduleBlock.matchAll(/^    key: "([^"]+)",$/gm)].map((match) => match[1]);

  assert.deepEqual(moduleKeys, [
    "inrbadge",
    "site_web",
    "gmb",
    "inr_search",
    "facebook",
    "instagram",
    "threads",
    "linkedin",
    "tiktok",
    "youtube_shorts",
    "pinterest",
    "x",
    "mails",
  ]);
});

test("Mails est visible mais verrouillé uniquement en Standard", () => {
  assert.match(dashboardClientSource, /STANDARD_DASHBOARD_BUBBLE_KEYS[\s\S]*"mails"/);
  assert.match(dashboardClientSource, /standardMode: isStandardEdition/);
  assert.match(fluxBubblesSource, /const mailPremiumLocked = standardMode && m\.key === "mails";/);
  assert.match(dashboardClientSource, /STANDARD_DASHBOARD_BUBBLE_KEYS[\s\S]*"bluesky"/);
  assert.match(fluxBubblesSource, /const blueskyPremiumLocked = key === "bluesky" && !args\.premiumSocialAccess;/);
  assert.match(fluxBubblesSource, /const premiumLocked = mailPremiumLocked \|\| blueskyPremiumLocked \|\| \(key === "x" && !args\.xChannelAccess\);/);
  assert.match(fluxBubblesSource, /const accessEnabled = storedAccessEnabled && !premiumLocked && !comingSoon;/);
  assert.match(fluxBubblesSource, /mailPremiumLocked[\s\S]*copy\.status\.premiumPlan/);
  assert.match(fluxBubblesSource, /configureDisabled:[\s\S]*!accessEnabled/);
});

test("le canal retiré n'ouvre plus de panneau ni d'aide ni de configuration", () => {
  assert.doesNotMatch(fluxConstantsSource, /site_inrcy|Site iNrCy/);
  assert.doesNotMatch(fluxBubblesSource, /site_inrcy|siteInrcy|SiteInrcy/);
  assert.doesNotMatch(dashboardClientSource, /site_inrcy|siteInrcy|SiteInrcy|inrcy_site_configs/);
  assert.doesNotMatch(helpModalsSource, /Site iNrCy|siteInrcy|SiteInrcy/);
});

test("les deux offres montrent treize canaux, ou quatorze avec Threads, Mails restant verrouillé en Standard", () => {
  assert.match(
    channelsSectionSource,
    /const total = fluxBubbleItems\.filter\(isChannelCounted\)\.length;/,
  );
  assert.match(
    channelsSectionSource,
    /const connected = fluxBubbleItems\.filter\(isChannelConnectionEstablished\)\.length;/,
  );
  assert.match(channelsSectionSource, /items=\{fluxBubbleItems\} summary=\{\{ connected, total \}\}/);
  assert.match(dashboardClientSource, /const dashboardChannelItems = useMemo\(\(\) => \{[\s\S]*collapseDashboardWebsiteChannels\(fluxBubbleItems, \{/);
  assert.match(dashboardClientSource, /const eligibleChannelCount = dashboardChannelItems\.filter\(isChannelCounted\)\.length/);
  assert.match(dashboardClientSource, /totalChannels=\{eligibleChannelCount\}/);
  assert.match(dashboardClientSource, /total: eligibleChannelCount,/);
  assert.doesNotMatch(dashboardClientSource, /<ChannelConnectionsModal/);
  assert.match(dashboardClientSource, /channelsOpen=\{channelConnectionsOpen \|\| isChannelSettingsPanel\(panel\)\}/);
  assert.match(dashboardClientSource, /<DashboardChannelsSection[\s\S]*fluxBubbleItems=\{dashboardChannelItems\}/);

  const buildItems = (standardMode: boolean, metaPilotEnabled = false): DashboardFluxBubbleData[] => getDashboardChannelSetup(metaPilotEnabled).map(({ key }) => ({
    key,
    name: key,
    description: "",
    accent: "cyan",
    logoSrc: "/test.svg",
    logoAlt: key,
    bubbleStatus: key === "x" ? "reconnect" : key === "youtube_shorts" || key === "site_web" ? "available" : standardMode && key === "mails" ? "coming" : "connected",
    bubbleStatusText: key === "pinterest" ? "Connexion à réactualiser" : "Connecté",
    onConfigure: () => {},
  }));
  const standard = collapseDashboardWebsiteChannels(buildItems(true));
  const premium = collapseDashboardWebsiteChannels(buildItems(false));
  assert.equal(standard.length, 13);
  assert.equal(premium.length, 13);
  assert.equal(collapseDashboardWebsiteChannels(buildItems(false, true)).length, 14, "le pilote ADMIN ajoute Threads");
  assert.equal(standard.filter((item) => getChannelTone(item) === "connected").length, 8);
  assert.equal(premium.filter((item) => getChannelTone(item) === "connected").length, 9);
  assert.equal(standard.find((item) => item.key === "site_web")?.bubbleStatus, "available", "le site unique conserve son état canonique");
  assert.equal(standard.find((item) => item.key === "mails")?.bubbleStatus, "coming", "Mails reste visible mais verrouillé");
});

test("la présence du site unique conserve ses actions et sa connexion sans dépendre de Google", () => {
  const onConfigure = () => {};
  const site: DashboardFluxBubbleData = {
    key: "site_web", name: "Site Web", description: "", accent: "cyan",
    logoSrc: "/test.svg", logoAlt: "Site Web", bubbleStatus: "available",
    bubbleStatusText: "À configurer", onConfigure,
  };
  const configured = collapseDashboardWebsiteChannels([site], {
    connectedSite: "site_web", connectedText: "Connecté",
  });
  assert.equal(configured.length, 1);
  assert.equal(configured[0].onConfigure, onConfigure);
  assert.equal(configured[0].bubbleStatus, "connected");
  assert.equal(collapseDashboardWebsiteChannels([site])[0].bubbleStatus, "available");
  const disabled = collapseDashboardWebsiteChannels([{ ...site, bubbleStatus: "coming", bubbleStatusText: "Désactivé" }], {
    connectedSite: "site_web", connectedText: "Connecté",
  });
  assert.equal(getChannelTone(disabled[0]), "disabled", "une URL enregistrée ne doit pas contourner un accès désactivé");
});

test("les quatorze canaux contribuent à la puissance sans redistribuer le poids de Threads masqué", () => {
  assert.equal(DASHBOARD_CHANNEL_SETUP.length, 14);
  assert.equal(getDashboardChannelSetup(false).length, 13);
  assert.equal(getDashboardChannelPowerSetup(true).length, 14);

  const channelKeys = DASHBOARD_CHANNEL_SETUP.map((channel) => channel.key);
  assert.equal(new Set(channelKeys).size, 14, "chaque canal doit apparaître une seule fois");

  const weightedChannels = getDashboardChannelSetup(false).filter((channel) => channel.weight > 0);
  assert.equal(weightedChannels.length, 13);
  assert.equal(
    weightedChannels.reduce((sum, channel) => sum + channel.weight, 0),
    94,
  );
  assert.deepEqual(DASHBOARD_CHANNEL_POWER_SETUP, weightedChannels);
  for (const key of ["mails", "inr_search", "inr_directory", "inrbadge"]) {
    assert.equal(DASHBOARD_CHANNEL_SETUP.find((channel) => channel.key === key)?.weight, 4);
  }
  assert.match(dashboardClientSource, /site_web: hasSiteWebUrl/);
  assert.match(dashboardClientSource, /mails: Boolean\(!isStandardEdition && mailAccountsConnectedCount > 0 && !mailAccountsRequireUpdate\)/);

  assert.match(
    dashboardClientSource,
    /const generatorPowerSteps = channelPowerSetup\.map\(\(channel\) => \(\{[\s\S]*completed: channelPowerConnected\[channel\.key\],/,
  );
});

test("le cockpit ouvre une infobulle par étape et détaille tous les canaux disponibles", () => {
  assert.match(heroSource, /useState<"channels" \| "dna" \| null>\(null\)/);
  assert.match(heroSource, /openInfo === step\.key \? styles\.cockpitStageInfoOpen/);
  assert.match(heroSource, /className=\{styles\.cockpitInfoPopover\} role="dialog"/);
  assert.match(
    heroSource,
    /step\.key === "channels"[\s\S]*className=\{styles\.cockpitPowerGrid\}[\s\S]*channelPowerSteps\.map/,
  );
  assert.doesNotMatch(heroSource, /cockpitGlobalPower|const globalPower/);
  assert.match(dashboardCssSource, /\.cockpitStageInfoOpen\s*\{[\s\S]*z-index: 30;/);
  assert.match(dashboardCssSource, /\.cockpitInfoPopover\s*\{[\s\S]*z-index: 40;/);
  const infoLayer = Number(heroCssSource.match(/\.heroInfoOpen\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  const hubLayer = Number(read("../../app/dashboard/_components/DashboardExperience.module.css").match(/\.hubRow\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  assert.ok(infoLayer > hubLayer, "L’aide du cockpit reste au-dessus des accès centraux");
  assert.match(heroCssSource, /\.cockpitInfoPopover\s*\{[^}]*background: #0d1c3c/);
});

test("les droits Site Web et le forfait restent indépendants", () => {
  assert.doesNotMatch(bubbleAccessSource, /site_inrcy/);
  assert.match(bubbleAccessSource, /site_web: true/);
  assert.match(adminToolsApiSource, /\.from\("app_bubble_access"\)/);
  assert.match(adminToolsApiSource, /bubble_key: bubbleKey,[\s\S]*enabled,/);
  assert.match(dashboardClientSource, /const isStandardEdition = isStandardDashboardEdition\(dashboardEdition\);/);
});
