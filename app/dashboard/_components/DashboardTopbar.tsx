"use client";
import Image from "next/image";

import type { DashboardPanelName } from "../_hooks/useDashboardPanelRouting";
import { useTranslations } from "next-intl";
import { createPortal } from "react-dom";

import { useEffect, type Dispatch, type RefObject, type SetStateAction } from "react";
import { useRouter } from "next/navigation";

import styles from "../dashboard.module.css";
import dockStyles from "./DashboardDesktopDock.module.css";
import NotificationMenu from "./NotificationMenu";
import DashboardNavigationIcon from "./DashboardNavigationIcon";
import { InrBadgeQrButton } from "./InrBadgeBubbleActions";
import LanguageSelector from "./LanguageSelector";
import EstablishmentMenu from "./EstablishmentMenu";
import { useDashboardI18n } from "../_hooks/useDashboardI18n";
import type { NotificationItem } from "../dashboard.types";
import { useInrAgentPendingCount } from "../_hooks/useInrAgentPendingCount";
import { hasAccountingDashboardAccess } from "@/lib/dashboardEdition";
import { useDashboardViewerAccess } from "./DashboardViewerAccessProvider";
import { useDashboardEdition } from "./DashboardEditionProvider";
import { useDashboardAssistant } from "./DashboardAssistantProvider";
import { DashboardAssistantBadge } from "./DashboardAssistantTrigger";
import useDashboardToolOverlayOpen from "../_hooks/useDashboardToolOverlayOpen";

const INR_AGENT_ROUTE = "/dashboard/agent";
const INR_AGENT_PRELOAD_ASSETS = [
  "/agent/inr-agent-robot-cutout.webp",
  "/icons/inr-agent-header.png",
  "/icons/inrcy.png",
  "/icons/site-web.jpg",
  "/icons/google.jpg",
  "/icons/facebook.png",
  "/icons/instagram.jpg",
  "/icons/linkedin.png",
  "/icons/x.svg",
  "/icons/tiktok.png",
  "/icons/youtube-shorts.png",
  "/icons/mails-inrcy-dashboard-v2.png",
];

const preloadedInrAgentAssets = new Set<string>();

function preloadInrAgentImages() {
  if (typeof window === "undefined") return;

  for (const src of INR_AGENT_PRELOAD_ASSETS) {
    if (preloadedInrAgentAssets.has(src)) continue;

    const image = new window.Image();
    image.decoding = "async";
    image.loading = "eager";
    image.src = src;
    preloadedInrAgentAssets.add(src);
  }
}

type DashboardTopbarProps = {
  inrBadgePublicUrl?: string;
  inrBadgeCompanyName?: string;
  desktopLeftHost?: HTMLElement | null;
  desktopRightHost?: HTMLElement | null;
  desktopNotificationsHost?: HTMLElement | null;
  desktopNotificationMenuRef: RefObject<HTMLDivElement | null>;
  mobileNotificationMenuRef: RefObject<HTMLDivElement | null>;
  userMenuRef: RefObject<HTMLDivElement | null>;
  notificationMenuOpen: boolean;
  setNotificationMenuOpen: Dispatch<SetStateAction<boolean>>;
  unreadNotificationsCount: number;
  refreshNotifications: () => void | boolean | Promise<void | boolean>;
  notificationsLoading: boolean;
  notifications: NotificationItem[];
  notificationsError: string | null;
  markAllNotificationsRead: () => void | Promise<void>;
  markNotificationRead: (id: string) => void | Promise<void>;
  deleteNotification: (id: string) => void | Promise<void>;
  onNavigateCta: (ctaUrl: string) => void;
  openPanel: (panel: DashboardPanelName) => void;
  inrAgentEnabled: boolean;
  showInrAgent?: boolean;
  isAdmin?: boolean;
  userEmail: string | null;
  userFirstLetter: string;
  profileIncomplete: boolean;
  activityIncomplete: boolean;
  userMenuOpen: boolean;
  setUserMenuOpen: Dispatch<SetStateAction<boolean>>;
  onOpenHelp: () => void;
  handleLogout: () => void | Promise<void>;
};

export default function DashboardTopbar({
  inrBadgePublicUrl = "",
  inrBadgeCompanyName,
  desktopLeftHost = null,
  desktopRightHost = null,
  desktopNotificationsHost = null,
  desktopNotificationMenuRef,
  mobileNotificationMenuRef,
  notificationMenuOpen,
  setNotificationMenuOpen,
  unreadNotificationsCount,
  refreshNotifications,
  notificationsLoading,
  notifications,
  notificationsError,
  markAllNotificationsRead,
  markNotificationRead,
  deleteNotification,
  onNavigateCta,
  openPanel,
  inrAgentEnabled,
  showInrAgent = true,
  isAdmin = false,
  setUserMenuOpen,
  onOpenHelp,
  handleLogout,
}: DashboardTopbarProps) {
  const i18nT = useTranslations("shell");
  const topbarT = useTranslations("dashboard.topbar");
  const menuT = useTranslations("dashboard.mobileMenu");
  const helpT = useTranslations("dashboard.helpCenter");
  const { toggleAssistant, assistantOpen, assistantLabel, assistantBadgeState, assistantPending } = useDashboardAssistant();
  const dashboardEdition = useDashboardEdition();
  const { accountingAccess } = useDashboardViewerAccess();
  const accountingEnabled = hasAccountingDashboardAccess(dashboardEdition, accountingAccess);
  const router = useRouter();
  const t = useDashboardI18n();
  const toolOverlayOpen = useDashboardToolOverlayOpen();
  const backgroundHeaderProps = {
    "data-dashboard-header-suppressed": toolOverlayOpen || undefined,
    "aria-hidden": toolOverlayOpen || undefined,
    inert: toolOverlayOpen || undefined,
  };
  const pendingInrAgentCount = useInrAgentPendingCount(showInrAgent && inrAgentEnabled);
  const pendingInrAgentLabel = pendingInrAgentCount > 99 ? "99+" : String(pendingInrAgentCount);
  const agentTitle = inrAgentEnabled
    ? pendingInrAgentCount > 0
      ? `${t.topbar.inrAgentOpen} — ${pendingInrAgentLabel} ${pendingInrAgentCount > 1 ? t.topbar.inrAgentActions : t.topbar.inrAgentAction} ${t.topbar.inrAgentPending}`
      : t.topbar.inrAgentOpen
    : t.topbar.inrAgentDisabled;

  useEffect(() => {
    if (!showInrAgent || !inrAgentEnabled) return;

    router.prefetch(INR_AGENT_ROUTE);
    preloadInrAgentImages();
  }, [inrAgentEnabled, router, showInrAgent]);

  const warmInrAgent = () => {
    if (!showInrAgent || !inrAgentEnabled) return;

    router.prefetch(INR_AGENT_ROUTE);
    preloadInrAgentImages();
  };

  const desktopNotifications = (
      <div
        className={`${styles.notificationWrap} ${dockStyles.centralGroup} ${dockStyles.menuAnchor}`}
        data-dashboard-desktop-dock="notifications" {...backgroundHeaderProps}
        ref={desktopNotificationMenuRef}
      >
        <NotificationMenu
          notificationMenuOpen={notificationMenuOpen}
          setNotificationMenuOpen={setNotificationMenuOpen}
          unreadNotificationsCount={unreadNotificationsCount}
          refreshNotifications={refreshNotifications}
          notificationsLoading={notificationsLoading}
          notifications={notifications}
          notificationsError={notificationsError}
          openPanel={() => openPanel("notifications")}
          markAllNotificationsRead={markAllNotificationsRead}
          markNotificationRead={markNotificationRead}
          deleteNotification={deleteNotification}
          onNavigate={onNavigateCta}
          buttonClassName={`${styles.notificationBellBtn} ${styles.notificationBellBtnWithLabel} ${dockStyles.iconButton}`}
          panelClassName={dockStyles.notificationPanel}
          icon={<DashboardNavigationIcon kind="bell" className={dockStyles.navigationIcon} />}
        />
      </div>
  );

  // Portals move the existing desktop controls while preserving their state,
  // refs and callbacks. Before the hosts mount, they stay in the header.
  const desktopLeftActions = (
    <div className={dockStyles.centralGroup} data-dashboard-desktop-dock="left" {...backgroundHeaderProps}>
      {showInrAgent ? (
        <button
          type="button"
          className={`${styles.ghostBtn} ${styles.agentTopbarBtn} ${dockStyles.iconButton} ${!inrAgentEnabled ? styles.agentTopbarBtnDisabled : ""}`}
          onPointerEnter={warmInrAgent}
          onFocus={warmInrAgent}
          onClick={() => {
            if (!inrAgentEnabled) return;
            warmInrAgent();
            onNavigateCta(INR_AGENT_ROUTE);
          }}
          aria-label={agentTitle}
          title={agentTitle}
          disabled={!inrAgentEnabled}
          aria-disabled={!inrAgentEnabled}
        >
          <span className={styles.agentTopbarIconSlot} aria-hidden>
            <img
              className={styles.agentTopbarIcon}
              src="/icons/inr-agent-header.png"
              alt=""
              width={29}
              height={29}
              loading="eager"
              decoding="sync"
              fetchPriority="high"
              aria-hidden
            />
          </span>
          {i18nT("inr_agent_e5261e85")}
          {inrAgentEnabled && pendingInrAgentCount > 0 && (
            <span className={styles.agentTopbarBadge} aria-hidden="true">
              {pendingInrAgentLabel}
            </span>
          )}
        </button>
      ) : null}

      <button type="button" className={`${styles.ghostBtn} ${dockStyles.iconButton} ${dockStyles.assistPreview}`}
        aria-label={assistantLabel} title={assistantLabel} aria-haspopup="dialog" aria-expanded={assistantOpen}
        aria-busy={assistantPending || undefined} data-pending={assistantPending || undefined}
        onClick={toggleAssistant} data-testid="inr-assist-preview">
        <Image src="/agent/agent-assist-pink-v3.png" alt="" width={38} height={38} sizes="38px" draggable={false} />
        <DashboardAssistantBadge state={assistantBadgeState} />
      </button>

      {!desktopLeftHost ? <button
        type="button"
        className={`${styles.ghostBtn} ${styles.gpsTopbarBtn} ${dockStyles.iconButton}`}
        onClick={onOpenHelp}
        aria-label={helpT("aria")}
        title={helpT("title")}
        aria-haspopup="dialog"
      >
        <span className={styles.gpsTopbarIcon} aria-hidden="true"><DashboardNavigationIcon kind="help" className={dockStyles.navigationIcon} /></span>
        {helpT("title")}
      </button> : null}
      {!desktopNotificationsHost ? desktopNotifications : null}
    </div>
  );
  const desktopRightActions = (
    <div className={dockStyles.centralGroup} data-dashboard-desktop-dock="right" {...backgroundHeaderProps}>
      <button type="button" className={`${styles.ghostBtn} ${dockStyles.iconButton}`}
        aria-label={topbarT("professionalContacts")} title={topbarT("professionalContacts")}
        data-dashboard-prefetch="/dashboard/crm" data-testid="dashboard-contacts-open"
        onClick={() => { setUserMenuOpen(false); setNotificationMenuOpen(false); onNavigateCta("/dashboard/crm"); }}>
        <span aria-hidden="true"><DashboardNavigationIcon kind="contacts" className={dockStyles.navigationIcon} /></span>
      </button>
      <button type="button" className={`${styles.ghostBtn} ${dockStyles.iconButton}`}
        aria-label={menuT("reputation")} title={menuT("reputation")} aria-haspopup="dialog"
        data-dashboard-action="google-reviews" data-testid="dashboard-google-reviews-open"
        onClick={() => { setUserMenuOpen(false); setNotificationMenuOpen(false); onNavigateCta("/dashboard?googleReviews=1&googleReviewsFrom=dashboard"); }}>
        <span aria-hidden="true"><DashboardNavigationIcon kind="reviews" className={dockStyles.navigationIcon} /></span>
      </button>
      <InrBadgeQrButton key={inrBadgePublicUrl} publicUrl={inrBadgePublicUrl} companyName={inrBadgeCompanyName}
        dock={{
          className: `${styles.ghostBtn} ${dockStyles.iconButton}`,
          icon: <DashboardNavigationIcon kind="qr" className={dockStyles.navigationIcon} />,
          onOpen: (available = Boolean(inrBadgePublicUrl)) => {
            setUserMenuOpen(false);
            setNotificationMenuOpen(false);
            if (!available) openPanel("inrbadge");
          },
        }} />
      <button type="button" className={`${styles.ghostBtn} ${dockStyles.iconButton}`}
        aria-label={t.userMenu.shop} title={t.userMenu.shop} data-dashboard-panel="boutique"
        onClick={() => { setUserMenuOpen(false); openPanel("boutique"); }}>
        <span aria-hidden="true"><DashboardNavigationIcon kind="shop" className={dockStyles.navigationIcon} /></span>
      </button>
      {accountingEnabled ? (
        <button type="button" className={`${styles.ghostBtn} ${dockStyles.iconButton}`}
          aria-label={t.modules.cashTitle} title={t.modules.cashTitle} data-dashboard-action="cash"
          onClick={() => { setUserMenuOpen(false); onNavigateCta("/dashboard?action=cash"); }}>
          <span aria-hidden="true"><DashboardNavigationIcon kind="cash" className={dockStyles.navigationIcon} /></span>
        </button>
      ) : null}
    </div>
  );
  return (
    <header data-dashboard-topbar className={`${styles.topbar} ${dockStyles.workspaceAwareHeader} ${desktopLeftHost && desktopRightHost ? dockStyles.topbar : ""}`} {...backgroundHeaderProps}>
      <div className={`${styles.brand} ${dockStyles.brand}`}>
        <img
          className={styles.logoImg}
          src="/logo-inrcy.png"
          alt={i18nT("inrcy_ef95fe0e")}
          width={112}
          height={42}
          loading="eager"
          decoding="sync"
          fetchPriority="high"
        />
        <div className={styles.brandText}>
          <div className={styles.brandTag}>{t.topbar.brandTag}<svg className={styles.brandTagStar} viewBox="0 0 36 28" fill="none" aria-hidden="true"><path d="m4 22 13-8M2 16l11-5M10 26l10-8" stroke="#81e4ff" strokeWidth="1.8" strokeLinecap="round" /><path d="m25 2 2.7 6.7L35 10l-5.5 4.8.7 7.2-6.2-3.8-6.7 2.9 1.7-7-4.7-5.5 7.2-.3L25 2Z" fill="#fff0b6" stroke="#ffcafa" strokeLinejoin="round" /></svg></div>
        </div>
      </div>

      <div className={`${styles.topbarActions} ${dockStyles.headerActions}`}>
        <div className={dockStyles.establishmentSlot}>
          <EstablishmentMenu
            locale={t.locale}
            buttonClassName={`${styles.ghostBtn} ${styles.establishmentTopbarBtn} ${dockStyles.establishmentButton}`}
            panelClassName={dockStyles.establishmentPanel}
            onContact={() => openPanel("contact")}
            onOpen={() => {
              setUserMenuOpen(false);
              setNotificationMenuOpen(false);
            }}
          />
          {isAdmin && (
            <button
              type="button"
              className={`${styles.ghostBtn} ${styles.adminTopbarBtn} ${dockStyles.headerIconButton}`}
              onClick={() => onNavigateCta("/dashboard/admin")}
              aria-label={t.topbar.adminTitle}
              title={t.topbar.adminTitle}
            >
              <span className={styles.adminTopbarIcon} aria-hidden="true"><DashboardNavigationIcon kind="admin" className={dockStyles.navigationIcon} /></span>
              {t.topbar.admin}
            </button>
          )}
        </div>
        {desktopLeftHost ? createPortal(desktopLeftActions, desktopLeftHost) : desktopLeftActions}
        {desktopNotificationsHost ? createPortal(desktopNotifications, desktopNotificationsHost) : null}
        {desktopRightHost ? createPortal(desktopRightActions, desktopRightHost) : desktopRightActions}
        <div className={dockStyles.headerRightSlot}>
          <button type="button" className={`${styles.ghostBtn} ${dockStyles.headerButton}`}
            aria-label={topbarT("myAccount")} title={topbarT("myAccount")} data-dashboard-action="account"
            onClick={() => { setUserMenuOpen(false); openPanel("compte"); }}>
            <DashboardNavigationIcon kind="account" className={dockStyles.navigationIcon} /><span>{topbarT("myAccount")}</span>
          </button>
          <button type="button" className={`${styles.ghostBtn} ${dockStyles.headerButton}`}
            aria-label={t.topbar.contact} title={t.topbar.contact} data-dashboard-action="contact"
            onClick={() => { setUserMenuOpen(false); setNotificationMenuOpen(false); openPanel("contact"); }}>
            <DashboardNavigationIcon kind="contact" className={dockStyles.navigationIcon} /><span>{t.topbar.contact}</span>
          </button>
          <LanguageSelector
            compact
            onOpen={() => {
              setUserMenuOpen(false);
              setNotificationMenuOpen(false);
            }}
          />
          <button type="button" className={`${styles.ghostBtn} ${dockStyles.headerButton}`}
            aria-label={t.userMenu.logout} title={t.userMenu.logout} data-dashboard-action="logout"
            onClick={() => { setUserMenuOpen(false); void handleLogout(); }}>
            <DashboardNavigationIcon kind="logout" className={dockStyles.navigationIcon} />
          </button>
        </div>
      </div>
      <div className={styles.mobileTopbarActions}>
        {isAdmin && (
          <button
            type="button"
            className={`${styles.mobileHeaderIconBtn} ${styles.mobileHeaderAdminBtn}`}
            aria-label={t.topbar.adminTitle}
            title={t.topbar.adminTitle}
            onClick={() => onNavigateCta("/dashboard/admin")}
          >
            <span aria-hidden="true"><DashboardNavigationIcon kind="admin" className={dockStyles.navigationIcon} /></span>
          </button>
        )}

        <EstablishmentMenu
          mobile
          locale={t.locale}
          onContact={() => openPanel("contact")}
          onOpen={() => {
            setUserMenuOpen(false);
            setNotificationMenuOpen(false);
          }}
        />

        <div className={styles.mobileBellWrap}>
          <div
            className={styles.notificationWrap}
            ref={mobileNotificationMenuRef}
          >
            <NotificationMenu
              notificationMenuOpen={notificationMenuOpen}
              setNotificationMenuOpen={setNotificationMenuOpen}
              unreadNotificationsCount={unreadNotificationsCount}
              refreshNotifications={refreshNotifications}
              notificationsLoading={notificationsLoading}
              notifications={notifications}
              notificationsError={notificationsError}
              openPanel={() => openPanel("notifications")}
              markAllNotificationsRead={markAllNotificationsRead}
              markNotificationRead={markNotificationRead}
              deleteNotification={deleteNotification}
              onNavigate={onNavigateCta}
              mobile
            />
          </div>
        </div>

        <button
          type="button"
          className={`${styles.mobileHeaderIconBtn} ${styles.mobileHeaderGpsBtn}`}
          aria-label={helpT("aria")}
          title={helpT("title")}
          aria-haspopup="dialog"
          onClick={onOpenHelp}
        >
          <span className={styles.mobileHeaderGpsIcon} aria-hidden><DashboardNavigationIcon kind="help" /></span>
        </button>

        <LanguageSelector
          mobile
          onOpen={() => {
            setNotificationMenuOpen(false);
          }}
        />
      </div>
    </header>
  );
}
