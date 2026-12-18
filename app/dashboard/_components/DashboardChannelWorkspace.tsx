"use client";

import { lazy, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useInrAssistantScreen } from "./DashboardAssistantScreenContext";
import { useTranslations } from "next-intl";
import DashboardFluxBubble, { ChannelBubbleIcon, type DashboardFluxBubbleData } from "./DashboardFluxBubble";
import bubbleStyles from "./DashboardChannelBubble.module.css";
import type { ChannelBubbleConnection, ChannelBubbleRenderer } from "./channel-bubble.types";
import type { buildDashboardPanelProps } from "../dashboard.panel-props";
import type { useThreadsChannel } from "../_hooks/channels/useThreadsChannel";
import { useDashboardViewerAccess } from "./DashboardViewerAccessProvider";
import { isChannelReleased } from "../../../lib/socialChannelRelease.ts";
import { useUnsavedExitGuard } from "../_hooks/useUnsavedExitGuard";
import { useDashboardUnsavedNavigation } from "./DashboardUnsavedNavigationProvider";
import ChannelParametersDialog from "./ChannelParametersDialog";
import EditableChannelUrlField from "./EditableChannelUrlField";
import type { EditableChannelPublicUrlChannel, LinkedinPublicUrlTarget } from "@/lib/channelPublicUrl";
import type { GoogleBusinessLocation } from "@/lib/googleBusinessLocations";
import SiteWebBubbleControls from "./SiteWebBubbleControls";
import SiteWebWidgetSettings from "./SiteWebWidgetSettings";
import type { NativeChannelStates } from "@/lib/nativeChannelActivation";
import NativeChannelSettingsContent from "../settings/_components/NativeChannelSettingsContent";
import usePaidMediaAction from "../_hooks/usePaidMediaAction";

import PremiumSocialSettings, { type PremiumSocialChange, type PremiumSocialState } from "./PremiumSocialSettings";
const ThreadsPublicationSettings = lazy(() => import("./ThreadsPublicationSettings"));
const InrBadgeSettingsContent = lazy(() => import("../settings/_components/InrBadgeSettingsContent"));
const InrSearchPresentationSettings = lazy(() => import("../settings/_components/InrSearchPresentationSettings"));
const GoogleBusinessProfileEditor = lazy(() => import("./GoogleBusinessProfileEditor"));
const GoogleBusinessReviews = lazy(() => import("../e-reputation/EReputationReviewsClient"));
// Load controls with the workspace so switching bubbles never shows an incomplete action row.
// Only the selected controller mounts; secondary parameter forms stay lazy.
import XSettingsContent from "../settings/_components/XSettingsContent";
import YoutubeShortsSettingsContent from "../settings/_components/YoutubeShortsSettingsContent";
import PinterestSettingsContent from "../settings/_components/PinterestSettingsContent";
import MailsSettingsContent from "../settings/_components/MailsSettingsContent";

type Props = ReturnType<typeof buildDashboardPanelProps> & {
  item: DashboardFluxBubbleData;
  socialConnections: Record<"snapchat" | "bluesky" | "dailymotion", PremiumSocialState>;
  onPremiumSocialChange: PremiumSocialChange;
  threadsChannel: ReturnType<typeof useThreadsChannel>;
  inrBadgeSettingsProps: Parameters<typeof InrBadgeSettingsContent>[0];
  inrSearchConnected: boolean | null;
  inrSearchUrl: string;
  inrSearchDirectoryEnabled: boolean | null;
  nativeChannelStates?: NativeChannelStates | null;
};

export default function DashboardChannelWorkspace(props: Props) {
  const i18nT = useTranslations("dashboard");
  const { item, siteWebPanelProps: site, gmbPanelProps: gmb, facebookPanelProps: fb, instagramPanelProps: ig, linkedinPanelProps: li, tiktokPanelProps: tik, threadsChannel: threads } = props;
  const t = useTranslations("dashboard.channelBubble");
  const nativeChannels = useTranslations("dashboard.nativeChannels");
  const { paidActionsLocked, subscriptionLabel, subscriptionMessage, openSubscription } = usePaidMediaAction();
  const shell = useTranslations("shell");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { requestNavigation } = useDashboardUnsavedNavigation();
  const reviewsRequested = searchParams.get("googleReviews") === "1";
  // Open after the channel dialog mounts, so its native top layer exists first.
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [reviewsDirty, setReviewsDirty] = useState(false);
  useEffect(() => { setReviewsOpen(reviewsRequested); }, [reviewsRequested]);
  const closeReviews = () => void requestNavigation(() => {
    setReviewsOpen(false);
    if (reviewsRequested) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("googleReviews");
      router.replace(`/dashboard?${params.toString()}`, { scroll: false });
    }
  });
  const { metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess } = useDashboardViewerAccess();
  const gmbAccountConnected = gmb?.gmbAccountConnected;
  const loadGmbAccountsAndLocations = gmb?.loadGmbAccountsAndLocations;
  useEffect(() => {
    if (!paidActionsLocked && item.key === "gmb" && gmbAccountConnected && !item.configureDisabled && !item.premiumLocked) void loadGmbAccountsAndLocations?.({ autoSelect: false });
  }, [paidActionsLocked, item.key, item.configureDisabled, item.premiumLocked, gmbAccountConnected, loadGmbAccountsAndLocations]);
  const [dirty, setDirty] = useState(false);
  const [profileLinkDirty, setProfileLinkDirty] = useState(false);
  const [organizationLinkDirty, setOrganizationLinkDirty] = useState(false);
  const [widgetDirty, setWidgetDirty] = useState(false);
  const [revision, setRevision] = useState(0);
  const [actionFeedback, setActionFeedback] = useState<{ channel: string; error?: string; notice?: string } | null>(null);
  const onActionError = (error: string) => setActionFeedback({ channel: item.key, error });
  const hasUnsavedChanges = dirty || profileLinkDirty || organizationLinkDirty || widgetDirty || reviewsDirty;
  useInrAssistantScreen({ action: "channels", channel: item.key, pendingChanges: hasUnsavedChanges });
  useUnsavedExitGuard({ active: hasUnsavedChanges, shouldBlock: hasUnsavedChanges, onConfirmExit: () => { setDirty(false); setProfileLinkDirty(false); setOrganizationLinkDirty(false); setWidgetDirty(false); setReviewsDirty(false); setRevision(value => value + 1); } });
  const knownConnection = getKnownChannelConnection(item);
  const renderBubble: ChannelBubbleRenderer = connection => <DashboardFluxBubble key={revision} item={{ ...item, bubbleStatus: connection.status || item.bubbleStatus, bubbleStatusText: connection.statusText || item.bubbleStatusText, connection: { ...(connection.loading && knownConnection.accountConnected ? {
    ...connection,
    accountConnected: connection.accountConnected || knownConnection.accountConnected,
    resourceLabel: connection.resourceLabel || knownConnection.resourceLabel,
  } : connection), ...(actionFeedback?.channel === item.key ? { error: actionFeedback.error || connection.error, notice: actionFeedback.notice || connection.notice } : {}) } }} />;
  const publicLink = (channel: EditableChannelPublicUrlChannel, value: string, onSaved: (url: string) => void, canEdit: boolean, target?: LinkedinPublicUrlTarget) => <EditableChannelUrlField channel={channel} target={target} value={value || ""} onSaved={onSaved} onDirtyChange={target === "profile" ? setProfileLinkDirty : target === "organization" ? setOrganizationLinkDirty : setDirty} ariaLabel={`${t("publicLink")} — ${item.name}${target ? ` — ${shell(target === "profile" ? "profil_personnel_8e5d4316" : "page_entreprise_a6ed751d")}` : ""}`} viewLabel={t("view")} editorOnly disabled={!canEdit} />;

  // Access checks run before mounting a controller or exposing any mutation.
  if (paidActionsLocked && item.bubbleStatus !== "coming") {
    const native = ["inrbadge", "inr_directory", "inr_search"].includes(item.key);
    const action = native ? nativeChannels("activate") : t("connect");
    return <DashboardFluxBubble item={{ ...item, bubbleStatus: "available", bubbleStatusText: subscriptionLabel,
      premiumLocked: false, configureDisabled: false, createHref: null, onSpecialView: undefined,
      connection: { resourceLabel: item.name, publicView: { href: "", disabled: true },
        resourceContent: <div className={bubbleStyles.resourceGroup}>
          <button type="button" className={bubbleStyles.action} style={{ filter: "grayscale(1)", opacity: 0.65 }}
            aria-label={`${action} — ${subscriptionLabel}`} title={subscriptionMessage} onClick={openSubscription}>{action}</button>
          <p>{subscriptionMessage}</p>
        </div> } }} />;
  }
  if (item.configureDisabled || item.premiumLocked || item.bubbleStatus === "coming") return <DashboardFluxBubble item={item} />;
  switch (item.key) {
    case "snapchat":
    case "dailymotion":
    case "bluesky": return (item.key === "bluesky" || premiumSocialAccess) && isChannelReleased(item.key, snapchatAccess) ? <PremiumSocialSettings channel={item.key} connection={props.socialConnections[item.key]} onChange={props.onPremiumSocialChange} renderBubble={renderBubble} /> : null;
    case "x": return xChannelAccess ? <XSettingsContent key={revision} renderBubble={renderBubble} onUnsavedChange={setDirty} /> : null;
    case "youtube_shorts": return <YoutubeShortsSettingsContent key={revision} renderBubble={renderBubble} onUnsavedChange={setDirty} />;
    case "pinterest": return <PinterestSettingsContent key={revision} renderBubble={renderBubble} onUnsavedChange={setDirty} />;
    case "mails": return <MailsSettingsContent key={revision} renderBubble={renderBubble} onUnsavedChange={setDirty} />;
    case "inrbadge":
    case "inr_directory":
    case "inr_search": return <NativeChannelSettingsContent channelKey={item.key} renderBubble={renderBubble} initialStates={props.nativeChannelStates} companyName={props.inrBadgeSettingsProps.profile.companyLegalName} badgeProfile={props.inrBadgeSettingsProps.profile} badgeParameters={<InrBadgeSettingsContent {...props.inrBadgeSettingsProps} />} searchParameters={<InrSearchPresentationSettings onDirtyChange={setDirty} />} />;
  }

  let connection: ChannelBubbleConnection;
  switch (item.key) {
    case "gmb": {
      const canDescribeVerification = gmb.gmbAccountConnected && gmb.gmbConfigured && gmb.gmbConnectionStatus !== "needs_update" && item.bubbleStatus !== "reconnect";
      const canRefreshVerification = gmb.gmbAccountConnected && gmb.gmbConfigured && gmb.gmbConnectionStatus === "connected" && gmb.gmbVerificationStatus === "pending" && item.bubbleStatus !== "reconnect";
      const verification = canDescribeVerification && gmb.gmbVerificationStatus === "pending"
        ? { status: "pending" as const, title: t("googleVerificationPending"), message: t("googleVerificationPendingMessage"), pending: true }
        : canDescribeVerification && gmb.gmbVerificationStatus === "required"
          ? { status: "available" as const, title: t("googleVerificationRequired"), message: t("googleVerificationRequiredMessage"), pending: false }
          : canDescribeVerification && gmb.gmbVerificationStatus === "restricted"
            ? { status: "available" as const, title: t("googleBusinessRestricted"), message: t("googleBusinessRestrictedMessage"), pending: false }
            : null;
      connection = {
        status: verification?.status,
        statusText: verification?.title,
        accountConnected: gmb.gmbAccountConnected,
        accountLabel: gmb.gmbAccountEmail || undefined,
        resourceLabel: gmb.gmbConfigured || gmb.gmbLocationUnavailable ? gmb.gmbLocationLabel : gmb.gmbAccountEmail,
        value: gmb.gmbConfigured || gmb.gmbLocationUnavailable ? gmb.gmbLocationName : "",
        selectionUnavailable: gmb.gmbLocationUnavailable,
        options: gmb.gmbLocations.map((location: GoogleBusinessLocation) => ({ value: location.name, label: [location.title?.trim() || t("googleBusinessLocation"), location.addressLabel?.trim()].filter(Boolean).join(" — ") })),
        onSelect: gmb.saveGmbLocation,
        onLoad: () => gmb.loadGmbAccountsAndLocations({ autoSelect: false }),
        onConnect: gmb.connectGmbAccount,
        onDisconnect: gmb.gmbConfigured ? gmb.disconnectGmbBusiness : gmb.disconnectGmbAccount,
        onDisconnectAccount: gmb.gmbConfigured ? gmb.disconnectGmbAccount : undefined,
        publicLinks: publicLink("gmb", gmb.gmbUrl, gmb.setGmbUrl, gmb.gmbConfigured),
        loading: gmb.gmbLoadingList, busy: gmb.gmbLocationBusy || gmb.gmbAccountBusy || gmb.gmbLocationsPhase === "connecting",
        error: gmb.gmbUrlError || gmb.gmbListError,
        afterContent: verification
          ? <div className={`${bubbleStyles.channelFeedback} ${verification.pending ? bubbleStyles.channelFeedbackPending : bubbleStyles.channelFeedbackWarning}`} data-channel-feedback="verification" role="status"><p><strong>{verification.title}</strong><br />{verification.message}</p>{canRefreshVerification ? <button type="button" className={bubbleStyles.action} style={{ width: "auto", flexShrink: 0, alignSelf: "center", minHeight: 44 }} disabled={Boolean(gmb.gmbLoadingList)} aria-busy={Boolean(gmb.gmbLoadingList)} onClick={() => { void gmb.refreshGmbVerification(); }}>{t("googleVerificationRefresh")}</button> : null}</div>
          : gmb.gmbAccountConnected && !gmb.gmbConfigured && gmb.gmbConnectionStatus !== "needs_update" && item.bubbleStatus !== "reconnect"
            ? <div className={bubbleStyles.channelFeedback} data-channel-feedback="selection" role="status"><p>{t("googleAccountAuthorizedChooseLocation")}</p></div>
            : undefined,
        extraActions: gmb.gmbConfigured ? <button type="button" className={`${bubbleStyles.iconAction} ${bubbleStyles.googleReviewsAction}`} title={t("googleReviews")} aria-label={i18nT("value_google_business_060ec891", { value0: t("googleReviews") })} onClick={() => setReviewsOpen(true)}><ChannelBubbleIcon kind="reviews" /></button> : undefined,
        parameters: gmb.gmbConfigured ? <GoogleBusinessProfileEditor key={gmb.gmbLocationName} locationName={gmb.gmbLocationName} onDirtyChange={setDirty} /> : undefined,
        parametersLabel: t("manageGoogleProfile"),
        parametersIcon: "businessProfile",
        parametersCompact: true,
      }; break;
    }
    case "facebook":
      connection = {
        accountConnected: fb.facebookAccountConnected,
        accountLabel: fb.facebookAccountEmail || undefined,
        resourceLabel: fb.fbSelectedPageName || fb.facebookAccountEmail,
        value: fb.facebookPageConnected ? fb.fbSelectedPageId : "",
        options: fb.fbPages.map((page: { id: string; name?: string }) => ({ value: page.id, label: page.name || page.id })),
        onSelect: fb.saveFacebookPage, onLoad: () => fb.loadFacebookPages({ autoSelect: !fb.facebookPageConnected }),
        connectOptions: [{ label: i18nT("connexion_facebook_9d2d340c"), href: "/api/integrations/facebook/start?returnTo=%2Fdashboard%3Fpanel%3Dfacebook&mode=standard", onConnect: fb.connectFacebookAccount }, { label: i18nT("connexion_business_6845d40b"), href: "/api/integrations/facebook/start?returnTo=%2Fdashboard%3Fpanel%3Dfacebook&mode=business", onConnect: fb.connectFacebookBusinessAccount }],
        connectNotice: t("facebookPageRequired"),
        onDisconnect: fb.facebookPageConnected ? fb.disconnectFacebookPage : fb.disconnectFacebookAccount,
        onDisconnectAccount: fb.facebookPageConnected ? fb.disconnectFacebookAccount : undefined,
        publicLinks: publicLink("facebook", fb.facebookUrl, fb.setFacebookUrl, fb.facebookPageConnected),
        loading: fb.fbPagesLoading, busy: fb.facebookPageBusy || fb.facebookAccountBusy,
        error: fb.facebookUrlError || fb.fbPagesError,
        publicationTypes: { value: fb.facebookPublicationPreferences, loading: fb.facebookPublicationPreferencesLoading, saving: fb.facebookPublicationPreferencesSaving, error: fb.facebookPublicationPreferencesError, onLoad: fb.loadFacebookPublicationPreferences, onChange: fb.saveFacebookPublicationPreferences },
      }; break;
    case "instagram":
      connection = {
        accountConnected: ig.instagramAccountConnected,
        resourceLabel: ig.instagramUsername ? `@${ig.instagramUsername}` : "",
        value: ig.instagramConnected ? ig.igSelectedPageId : "",
        ...(ig.instagramAuthMode === "instagram_login" ? {} : {
          options: ig.igAccounts.map((account: { page_id: string; username?: string; page_name?: string }) => ({ value: account.page_id, label: account.username ? `@${account.username}` : account.page_name || account.page_id })),
          onSelect: ig.saveInstagramProfile, onLoad: () => ig.loadInstagramAccounts({ autoSelect: !ig.instagramConnected }),
        }),
        connectNotice: t("instagramProfessionalRequired"),
        connectOptions: [
          ...(metaPilotEnabled ? [{ label: t("directConnection"), primary: true, href: "/api/integrations/instagram-direct/start?returnTo=%2Fdashboard%3Fpanel%3Dinstagram", onConnect: ig.connectInstagramDirectAccount }] : []),
          { label: t("classicConnection"), menu: t("facebookConnection"), menuInfo: t("instagramFacebookAssociationRequired"), href: `/api/integrations/instagram/start?returnTo=%2Fdashboard%3Fpanel%3Dinstagram&mode=standard${item.bubbleStatus === "reconnect" ? "&repair=1" : ""}`, onConnect: item.bubbleStatus === "reconnect" ? () => ig.connectInstagramAccount({ repair: true }) : ig.connectInstagramAccount },
          { label: t("businessConnection"), menu: t("facebookConnection"), href: "/api/integrations/instagram/start?returnTo=%2Fdashboard%3Fpanel%3Dinstagram&mode=business", onConnect: ig.connectInstagramBusinessAccount },
        ],
        onDisconnect: ig.instagramConnected ? ig.disconnectInstagramProfile : ig.disconnectInstagramAccount,
        onDisconnectAccount: ig.instagramConnected ? ig.disconnectInstagramAccount : undefined,
        publicLinks: publicLink("instagram", ig.instagramUrl, ig.setInstagramUrl, ig.instagramConnected),
        loading: ig.igAccountsLoading, busy: ig.instagramProfileBusy || ig.instagramAccountBusy,
        error: ig.instagramUrlError || ig.igAccountsError,
        publicationTypes: { value: ig.instagramPublicationPreferences, loading: ig.instagramPublicationPreferencesLoading, saving: ig.instagramPublicationPreferencesSaving, error: ig.instagramPublicationPreferencesError, onLoad: ig.loadInstagramPublicationPreferences, onChange: ig.saveInstagramPublicationPreferences },
      }; break;
    case "linkedin":
      connection = {
        accountConnected: li.linkedinAccountConnected,
        accountLabel: li.linkedinSelectedOrganizationId ? li.linkedinDisplayName || undefined : undefined,
        resourceLabel: li.linkedinSelectedOrganizationName || li.linkedinDisplayName,
        value: li.linkedinAccountConnected ? li.linkedinSelectedOrganizationId || "profile" : "",
        options: [{ value: "profile", label: li.linkedinDisplayName || shell("profil_personnel_8e5d4316") }, ...li.linkedinOrganizations.map((org: { id: string; name: string }) => ({ value: org.id, label: org.name }))],
        onSelect: value => value === "profile" ? li.useLinkedinPersonalProfile() : li.selectLinkedinOrganization(value),
        onLoad: () => li.loadLinkedinOrganizations({ autoSelect: false }),
        connectOptions: [{ label: i18nT("connexion_linkedin_6dfadcbe"), onConnect: li.connectLinkedinAccount }, { label: i18nT("connexion_business_6845d40b"), onConnect: li.connectLinkedinBusinessAccount }],
        onDisconnect: li.linkedinSelectedOrganizationId ? li.disconnectLinkedinOrganization : li.disconnectLinkedinAccount,
        onDisconnectAccount: li.linkedinSelectedOrganizationId ? li.disconnectLinkedinAccount : undefined,
        disconnectHelp: { title: t("linkedinDisconnectHelpTitle"), content: <>
          <p>{t("linkedinDisconnectHelpIntro")}</p>
          <ol><li>{t("linkedinDisconnectHelpStep1")}</li><li>{t("linkedinDisconnectHelpStep2")}</li><li>{t("linkedinDisconnectHelpStep3")}</li></ol>
          <p>{t("linkedinDisconnectHelpMobile")}</p>
          <p>{t("linkedinDisconnectHelpReturn")}</p>
          <a href="https://www.linkedin.com/psettings/permitted-services" target="_blank" rel="noopener noreferrer">{t("linkedinDisconnectHelpLink")}</a>
        </> },
        publicLinks: <><div><strong>{shell("profil_personnel_8e5d4316")}</strong>{publicLink("linkedin", li.linkedinProfileUrl, li.setLinkedinProfileUrl, li.linkedinAccountConnected, "profile")}</div>{li.linkedinSelectedOrganizationId ? <div><strong>{shell("page_entreprise_a6ed751d")}</strong>{publicLink("linkedin", li.linkedinOrganizationUrl, li.setLinkedinOrganizationUrl, true, "organization")}</div> : null}</>,
        loading: li.linkedinOrganizationsLoading, busy: li.linkedinAccountBusy || li.linkedinOrganizationBusy,
        error: li.linkedinUrlError, notice: li.linkedinUrlNotice,
        parameters: li.linkedinSelectedOrganizationId ? <label style={{ display: "flex", gap: 12, alignItems: "center" }}><input type="checkbox" checked={li.linkedinShareToPersonalProfile} disabled={li.linkedinShareToPersonalProfileBusy} onChange={event => void li.updateLinkedinShareToPersonalProfile(event.target.checked)} />{i18nT("publier_aussi_sur_mon_profil_personnel_b07dae20")}</label> : undefined,
      }; break;
    case "threads":
      connection = {
        accountConnected: threads.connection.connected,
        resourceLabel: threads.connection.username ? `@${threads.connection.username}` : "",
        onConnect: threads.connectThreads, onDisconnect: threads.disconnectThreads,
        loading: threads.loading, busy: threads.busy, error: threads.error, notice: threads.notice,
        parameters: <ThreadsPublicationSettings channel={threads} />, parametersOwnHeading: true,
      }; break;
    case "tiktok":
      connection = {
        accountConnected: tik.tiktokConnected,
        resourceLabel: tik.tiktokUsername ? `@${tik.tiktokUsername.trim().replace(/^@+/, "")}` : "",
        onConnect: tik.connectTiktok, onDisconnect: tik.disconnectTiktok,
        publicLinks: publicLink("tiktok", tik.tiktokProfileUrl, tik.setTiktokProfileUrl, tik.tiktokConnected),
        loading: tik.tiktokLoading, error: tik.tiktokProfileUrlError || tik.tiktokSettingsError,
      }; break;
    case "site_web":
      connection = {
        accountConnected: site.hasSiteWebUrl, resourceLabel: site.siteWebSavedUrl,
        resourceContent: <SiteWebBubbleControls site={site} onDirtyChange={setDirty} onError={onActionError} />,
        busy: site.siteWebUrlBusy,
        error: site.siteWebSettingsError,
        notice: site.siteWebUrlNotice || site.siteWebGa4Notice || site.siteWebGscNotice,
        parameters: site.hasSiteWebUrl ? <SiteWebWidgetSettings site={site} onDirtyChange={setWidgetDirty} /> : undefined,
        parametersLabel: t("widget"), parametersIcon: "widget", parametersOwnHeading: true,
      }; break;
    default: return <DashboardFluxBubble item={item} />;
  }
  return <>{renderBubble(connection)}{item.key === "gmb" && reviewsOpen ? <ChannelParametersDialog name="Google Business" title={t("googleReviews")} contentOnly layout="reviews" onClose={closeReviews}><GoogleBusinessReviews key={`${revision}:${gmb.gmbLocationName}`} embedded locationName={gmb.gmbLocationName} onDirtyChange={setReviewsDirty} reviews={[]} reviewsReady={false} reviewsError={null} locationLabel={gmb.gmbLocationLabel} gmbReady={gmb.gmbConfigured} /></ChannelParametersDialog> : null}</>;
}

/** The dashboard already knows connection status and the public destination. */
export function getKnownChannelConnection(item: DashboardFluxBubbleData): ChannelBubbleConnection {
  const accountConnected = item.bubbleStatus === "connected" || item.bubbleStatus === "reconnect";
  let resourceLabel = "";
  if (accountConnected) {
    try {
      const url = new URL(item.specialViewHref || item.viewAction?.href || "");
      const path = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, "");
      if (item.key === "x" || item.key === "pinterest") resourceLabel = path ? `@${path.replace(/^@/, "")}` : "";
      else if (item.key === "youtube_shorts") resourceLabel = path.startsWith("@") ? path : url.href;
    } catch { /* A missing public URL does not mean the account is disconnected. */ }
  }
  return { accountConnected, resourceLabel };
}
