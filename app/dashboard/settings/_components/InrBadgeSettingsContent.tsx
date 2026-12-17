"use client";

import { isChannelReleased } from "@/lib/socialChannelRelease";
import { createTranslator, useTranslations } from "next-intl";
import { normalizeAppLocale } from "@/i18n/config";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { getActiveBrowserUserId } from "@/lib/browserAccountCache";
import { useInrAssistantRefresh } from "../../_hooks/useInrAssistantRefresh";
import { useInrAssistantBadgeCommands } from "../../_hooks/useInrAssistantBadgeCommands";
import { useInrAssistantLocalInterface } from "../../_hooks/useInrAssistantLocalInterface";
import { createInrBadgeQrMatrix } from "@/lib/inrBadgeQr";
import { createInrBadgeQrTrackingUrl, type InrBadgeProfileSummary } from "@/lib/inrBadge";
import { effectiveInrBadgeShareSettings } from "@/lib/inrBadgeEditionPolicy";
import { useDashboardViewerAccess } from "@/app/dashboard/_components/DashboardViewerAccessProvider";
import { useDashboardEdition } from "@/app/dashboard/_components/DashboardEditionProvider";
import { isStandardDashboardEdition } from "@/lib/dashboardEdition";
import {
  DEFAULT_INRBADGE_APPOINTMENT_SETTINGS,
  DEFAULT_INRBADGE_SHARE_SETTINGS,
  normalizeInrBadgeAppointmentSettings,
  normalizeInrBadgeShareSettings,
  type InrBadgeAppointmentSettings,
  type InrBadgeShareKey,
  type InrBadgeShareSettings,
} from "@/lib/inrBadgeSettings";
import {
  DEFAULT_INRBADGE_THEME_SETTINGS,
  INRBADGE_THEME_PRESETS,
  normalizeInrBadgeThemeSettings,
  resolveInrBadgeThemePalette,
  type InrBadgeThemeColors,
  type InrBadgeThemeId,
  type InrBadgeThemeSettings,
} from "@/lib/inrBadgeTheme";
import styles from "../../dashboard.module.css";
import tabs from "./InrBadgeTabs.module.css";
import InrBadgeLinksEditor, { type BadgeLinksResponse } from "./InrBadgeLinksEditor";

type InrBadgeChannelStatus = {
  connected: boolean;
  url?: string | null;
};

type InrBadgeSettingsChannels = {
  inrSearch: InrBadgeChannelStatus;
  siteWeb: InrBadgeChannelStatus;
  googleBusiness: InrBadgeChannelStatus;
  facebook: InrBadgeChannelStatus;
  instagram: InrBadgeChannelStatus;
  threads?: InrBadgeChannelStatus;
  snapchat?: InrBadgeChannelStatus;
  bluesky?: InrBadgeChannelStatus;
  dailymotion?: InrBadgeChannelStatus;
  linkedin: InrBadgeChannelStatus;
  x?: InrBadgeChannelStatus;
  pinterest?: InrBadgeChannelStatus;
  mails: InrBadgeChannelStatus;
  tiktok: InrBadgeChannelStatus;
  youtubeShorts?: InrBadgeChannelStatus;
};

type MailAccountOption = {
  id: string;
  provider?: string | null;
  email_address?: string | null;
  display_name?: string | null;
  status?: string | null;
  connection_status?: string | null;
  requires_update?: boolean | null;
};

type Props = {
  profile: InrBadgeProfileSummary;
  publicUrl: string;
  profileReady: boolean;
  channels: InrBadgeSettingsChannels;
  onOpenProfile: () => void;
  onOpenCalendarSettings: () => void;
};

type ShareKey = InrBadgeShareKey;
type ShareSettings = InrBadgeShareSettings;
type AppointmentSettings = InrBadgeAppointmentSettings;
type ThemeSettings = InrBadgeThemeSettings;

export function InrBadgeAutoSaveStatus() {
  const i18nT = useTranslations("settings");

  return (
    <div
      className={styles.inrBadgeSettingsAutoSave}
      aria-label={i18nT("sauvegarde_automatique_activee_592ea89d")}
    >
      <span aria-hidden="true" />
      <span>{i18nT("sauvegarde_automatique_6312ea6c")}</span>
    </div>
  );
}

type InrBadgeStepHeaderProps = {
  step: number;
  title: ReactNode;
  description?: ReactNode;
  accent: string;
  trailing?: ReactNode;
  expanded?: boolean;
  expand?: () => void;
};

function InrBadgeStepHeader({ title, description, trailing, expanded, expand }: InrBadgeStepHeaderProps) {
  return (
    <div className={tabs.heading} style={stepHeaderStyle}>
      <div style={stepHeaderCopyStyle}>
        <div style={stepTitleRowStyle}>
          <h3 style={{ ...sectionTitleStyle, margin: 0, flex: 1 }}>
            <span className={expand ? tabs.wide : undefined}>{title}</span>
            {expand && <button type="button" className={tabs.expand} aria-expanded={expanded} onClick={expand}>
              {title}<span aria-hidden="true">{expanded ? "−" : "+"}</span>
            </button>}
          </h3>
          {trailing}
        </div>
        {description ? <p className={tabs.description} style={stepDescriptionStyle}>{description}</p> : null}
      </div>
    </div>
  );
}

function stepCardStyle(accent: string): CSSProperties {
  return {
    ...cardStyle,
    borderColor: `${accent}42`,
    borderLeft: `3px solid ${accent}`,
    background: `linear-gradient(135deg, ${accent}12 0%, rgba(15,23,42,0.78) 42%, rgba(30,20,62,0.70) 100%)`,
    boxShadow: `0 18px 40px rgba(0,0,0,0.18), inset 0 1px 0 ${accent}1c`,
  };
}

function trim(value: unknown) {
  return String(value || "").trim();
}

function canShareChannel(channel: InrBadgeChannelStatus) {
  return Boolean(channel.connected && trim(channel.url));
}

function providerLabel(provider: unknown, fallback: string) {
  const value = trim(provider).toLowerCase();
  if (value === "microsoft") return "Microsoft";
  if (value === "gmail" || value === "google") return "Gmail";
  if (value === "imap") return "IMAP";
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : fallback;
}

function isUsableMailAccount(account: MailAccountOption): boolean {
  return Boolean(trim(account.id) && trim(account.email_address) && trim(account.status).toLowerCase() === "connected" && account.connection_status !== "needs_update" && !account.requires_update);
}

function getDisplayName(profile: InrBadgeProfileSummary) {
  return [profile.firstName, profile.lastName].map(trim).filter(Boolean).join(" ");
}

function getStorageKey(profile: InrBadgeProfileSummary, publicUrl: string) {
  const id = trim(profile.userId) || publicUrl || "anonymous";
  return `inrcy_inrbadge_share_settings_v1:${id}`;
}

function loadShareSettings(storageKey: string): ShareSettings {
  if (typeof window === "undefined") return DEFAULT_INRBADGE_SHARE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return DEFAULT_INRBADGE_SHARE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<Record<ShareKey, unknown>>;
    return normalizeInrBadgeShareSettings(parsed);
  } catch {
    return DEFAULT_INRBADGE_SHARE_SETTINGS;
  }
}

function loadAppointmentSettings(storageKey: string): AppointmentSettings {
  if (typeof window === "undefined") return DEFAULT_INRBADGE_APPOINTMENT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(`${storageKey}:rdv`);
    if (!raw) return DEFAULT_INRBADGE_APPOINTMENT_SETTINGS;
    return normalizeInrBadgeAppointmentSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_INRBADGE_APPOINTMENT_SETTINGS;
  }
}

function loadThemeSettings(storageKey: string): ThemeSettings {
  if (typeof window === "undefined") return DEFAULT_INRBADGE_THEME_SETTINGS;
  try {
    const raw = window.localStorage.getItem(`${storageKey}:theme`);
    return raw ? normalizeInrBadgeThemeSettings(JSON.parse(raw)) : DEFAULT_INRBADGE_THEME_SETTINGS;
  } catch {
    return DEFAULT_INRBADGE_THEME_SETTINGS;
  }
}

function saveThemeSettings(storageKey: string, theme: ThemeSettings) {
  try {
    window.localStorage.setItem(`${storageKey}:theme`, JSON.stringify(theme));
  } catch {
    // Le réglage serveur reste la source de vérité si le stockage local est indisponible.
  }
}

function loadSelectedMailAccountId(storageKey: string) {
  if (typeof window === "undefined") return "";
  try {
    return trim(window.localStorage.getItem(`${storageKey}:mailAccountId`));
  } catch {
    return "";
  }
}

function saveBadgeSettings(storageKey: string, settings: ShareSettings, appointmentSettings: AppointmentSettings, selectedMailAccountId = "") {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(settings));
    window.localStorage.setItem(`${storageKey}:rdv`, JSON.stringify(appointmentSettings));
    window.localStorage.setItem(`${storageKey}:mailAccountId`, selectedMailAccountId);
  } catch {
    // stockage navigateur indisponible : on garde l'état en mémoire
  }
}

async function persistBadgeSettings(settings: ShareSettings, selectedMailAccountId?: string) {
  try {
    const body: { settings: ShareSettings; selectedMailAccountId?: string } = { settings, selectedMailAccountId };
    await fetch("/api/inrbadge/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    // Le localStorage garde une copie instantanée si le réseau est indisponible.
  }
}

async function persistBadgeTheme(theme: ThemeSettings, expected?: { accountId: string; actorUserId: string; theme: ThemeSettings }) {
  const response = await fetch("/api/inrbadge/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme, ...(expected ? { expectedAccountId: expected.accountId, expectedActorUserId: expected.actorUserId, expectedTheme: expected.theme } : {}) }),
  });
  if (!response.ok) throw new Error("theme_save_failed");
}

function hashLogoSource(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function getLogoAnalysisUrl(publicUrl: string, logoUrl: string) {
  if (typeof window === "undefined") return "";
  try {
    const badgeUrl = new URL(publicUrl, window.location.origin);
    return `${badgeUrl.pathname.replace(/\/$/, "")}/icon.png?v=${hashLogoSource(logoUrl)}`;
  } catch {
    return "";
  }
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 800);
}

function safeFilename(value: string) {
  return trim(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "inrbadge";
}

function drawQrOnCanvas(ctx: CanvasRenderingContext2D, matrix: boolean[][], x: number, y: number, size: number) {
  const moduleSize = size / matrix.length;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = "#111827";
  matrix.forEach((row, rowIndex) => {
    row.forEach((dark, colIndex) => {
      if (!dark) return;
      ctx.fillRect(x + colIndex * moduleSize, y + rowIndex * moduleSize, Math.ceil(moduleSize), Math.ceil(moduleSize));
    });
  });
}

type BadgeQrCopy = { header: string; company: string; name: string };

async function loadBadgeQrCopy(): Promise<BadgeQrCopy> {
  const locale = normalizeAppLocale(typeof document === "undefined" ? "fr-FR" : document.documentElement.lang);
  const loaders = {
    "fr-FR": () => import("@/messages/fr-FR/settings.json"),
    "en-GB": () => import("@/messages/en-GB/settings.json"),
    "es-ES": () => import("@/messages/es-ES/settings.json"),
    "it-IT": () => import("@/messages/it-IT/settings.json"),
    "de-DE": () => import("@/messages/de-DE/settings.json"),
    "nl-NL": () => import("@/messages/nl-NL/settings.json"),
    "pt-PT": () => import("@/messages/pt-PT/settings.json"),
    "th-TH": () => import("@/messages/th-TH/settings.json"),
    "zh-CN": () => import("@/messages/zh-CN/settings.json"),
    "tr-TR": () => import("@/messages/tr-TR/settings.json"),
  };
  const { default: messages } = await loaders[locale]();
  const t = createTranslator({ locale, messages });
  return { header: t("badge_qr_header"), company: t("votre_entreprise_c001322f"), name: t("badge_your_name") };
}

function createQrCanvas(publicUrl: string, profile: InrBadgeProfileSummary, copy: BadgeQrCopy) {
  const matrix = createInrBadgeQrMatrix(publicUrl);
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1500;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#111827";
  ctx.font = "700 54px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(copy.header, canvas.width / 2, 155, 1080);
  drawQrOnCanvas(ctx, matrix, 220, 300, 760);
  ctx.font = "700 46px Arial, sans-serif";
  ctx.fillText(trim(profile.companyLegalName) || copy.company, canvas.width / 2, 1165, 1080);
  ctx.fillStyle = "#4b5563";
  ctx.font = "400 32px Arial, sans-serif";
  ctx.fillText(getDisplayName(profile) || copy.name, canvas.width / 2, 1220, 1080);
  ctx.font = "400 28px Arial, sans-serif";
  const urlText = publicUrl.length > 52 ? publicUrl.slice(0, 49) + "..." : publicUrl;
  ctx.fillText(urlText, canvas.width / 2, 1295, 1080);
  return canvas;
}

export async function downloadInrBadgeQr(publicUrl: string, profile: InrBadgeProfileSummary, format: "png" | "pdf", canDownload: () => boolean = () => true) {
  if (!publicUrl || !canDownload()) return false;
  const copy = await loadBadgeQrCopy();
  if (!canDownload()) return false;
  const canvas = createQrCanvas(createInrBadgeQrTrackingUrl(publicUrl), profile, copy);
  if (!canvas) return false;
  const filename = safeFilename(trim(profile.companyLegalName) || getDisplayName(profile));
  if (format === "png") {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob || !canDownload()) return false;
    downloadBlob(blob, filename + "-inrbadge.png");
    return true;
  }
  // A canvas-backed PDF keeps all scripts, including Thai and Chinese, instead
  // of dropping non-ASCII captions through the former Helvetica text stream.
  const { jsPDF } = await import("jspdf");
  if (!canDownload()) return false;
  const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const width = pdf.internal.pageSize.getWidth() - 40;
  const height = width * canvas.height / canvas.width;
  pdf.addImage(canvas.toDataURL("image/png"), "PNG", 20, (pdf.internal.pageSize.getHeight() - height) / 2, width, height);
  if (!canDownload()) return false;
  downloadBlob(pdf.output("blob"), filename + "-inrbadge.pdf");
  return true;
}

function FieldToggle({
  label,
  checked,
  disabled,
  helper,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  helper?: string;
  onChange: (checked: boolean) => void;
}) {
  const active = Boolean(checked) && !disabled;

  return (
    <button
      type="button"
      style={{ ...toggleRowStyle, opacity: disabled ? 0.55 : 1, cursor: disabled ? "not-allowed" : "pointer" }}
      aria-pressed={active}
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        onChange(!active);
      }}
    >
      <span style={{ minWidth: 0, textAlign: "left" }}>
        <strong style={toggleTitleStyle}>{label}</strong>
        {helper ? <small style={toggleHelperStyle}>{helper}</small> : null}
      </span>
      <span aria-hidden="true" style={active ? toggleCheckActiveStyle : toggleCheckStyle}>
        {active ? "✓" : ""}
      </span>
    </button>
  );
}

function ThemeChoice({
  id,
  label,
  description,
  colors,
  selected,
  disabled,
  busy,
  onSelect,
}: {
  id: InrBadgeThemeId;
  label: string;
  description: string;
  colors: InrBadgeThemeColors;
  selected: boolean;
  disabled?: boolean;
  busy?: boolean;
  onSelect: (id: InrBadgeThemeId) => void;
}) {
  const i18nT = useTranslations("settings");
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled || busy}
      onClick={() => onSelect(id)}
      style={{
        ...themeChoiceStyle,
        ...(selected ? themeChoiceActiveStyle : null),
        opacity: disabled ? 0.52 : 1,
        cursor: disabled || busy ? "not-allowed" : "pointer",
      }}
    >
      <span style={themeSwatchesStyle} aria-hidden="true">
        {[colors.primary, colors.secondary, colors.accent].map((color, index) => (
          <span key={`${color}-${index}`} style={{ ...themeSwatchStyle, background: color }} />
        ))}
      </span>
      <span style={{ minWidth: 0, textAlign: "left" }}>
        <strong style={themeChoiceTitleStyle}>{busy ? i18nT("badge_analysing") : label}</strong>
        <small style={themeChoiceHelperStyle}>{description}</small>
      </span>
      <span aria-hidden="true" style={selected ? themeRadioActiveStyle : themeRadioStyle}>
        {selected ? "✓" : ""}
      </span>
    </button>
  );
}

export default function InrBadgeSettingsContent({
  profile,
  publicUrl,
  profileReady,
  channels,
  onOpenProfile,
  onOpenCalendarSettings,
}: Props) {
  const i18nT = useTranslations("settings");
  const dashboardEdition = useDashboardEdition();
  const { metaPilotEnabled, premiumSocialAccess, snapchatAccess, xChannelAccess, actorUserId, activeAccountId } = useDashboardViewerAccess();
  const standardMode = isStandardDashboardEdition(dashboardEdition);
  const storageKey = useMemo(() => getStorageKey(profile, publicUrl), [profile, publicUrl]);
  const [settings, setSettings] = useState<ShareSettings>(() =>
    effectiveInrBadgeShareSettings(loadShareSettings(storageKey), dashboardEdition));
  const [appointmentSettings, setAppointmentSettings] = useState<AppointmentSettings>(() => loadAppointmentSettings(storageKey));
  const [theme, setTheme] = useState<ThemeSettings>(() => loadThemeSettings(storageKey));
  const [selectedMailAccountId, setSelectedMailAccountId] = useState<string>(() => loadSelectedMailAccountId(storageKey));
  const [mailAccounts, setMailAccounts] = useState<MailAccountOption[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [extractingLogoTheme, setExtractingLogoTheme] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [linksResponse, setLinksResponse] = useState<BadgeLinksResponse | null>(null);
  const badgeId = useId();
  const [tab, setTab] = useState(0);
  const [appearanceStep, setAppearanceStep] = useState<number | null>(2);
  const [channelStep, setChannelStep] = useState<number | null>(5);
  const tabNames = [i18nT("badge_tab_identity"), i18nT("badge_tab_channels"), i18nT("badge_tab_options")];
  const tabPanel = (index: number) => ({
    role: "tabpanel", id: badgeId + "-panel-" + index, "aria-labelledby": badgeId + "-tab-" + index, hidden: tab !== index,
  });
  const section = (step: number) => {
    const expanded = (step < 5 ? appearanceStep : channelStep) === step;
    const select = step < 5 ? setAppearanceStep : setChannelStep;
    return { step, expanded, expand: () => select(expanded ? null : step) };
  };
  const [pendingSaves, setPendingSaves] = useState(0);
  const pendingSavesRef = useRef(0);
  const saveRevision = useRef(0);
  const assistantReadOnly = useRef(false);
  const [completedLogoTheme, setCompletedLogoTheme] = useState(0);
  const nativeThemeScope = useRef({ actorUserId, activeAccountId, logoUrl: profile.logoUrl, publicUrl });
  const nativeThemeMounted = useRef(true);
  useLayoutEffect(() => { nativeThemeScope.current = { actorUserId, activeAccountId, logoUrl: profile.logoUrl, publicUrl }; }, [actorUserId, activeAccountId, profile.logoUrl, publicUrl]);
  useLayoutEffect(() => { nativeThemeMounted.current = true; return () => { nativeThemeMounted.current = false; }; }, []);
  useInrAssistantBadgeCommands({ snapshot: { publicUrl, profile, profileReady }, enabled: Boolean(profileReady && publicUrl && trim(profile.userId) === getActiveBrowserUserId()), pendingChanges: loadingSettings || pendingSaves > 0 || extractingLogoTheme,
    download: (format, canDownload) => downloadInrBadgeQr(publicUrl, profile, format, () => canDownload() && trim(profile.userId) === getActiveBrowserUserId()),
  });
  const trackSave = useCallback(async (save: () => Promise<void>) => {
    saveRevision.current++;
    pendingSavesRef.current++;
    setPendingSaves(count => count + 1);
    try { await save(); } finally { pendingSavesRef.current--; setPendingSaves(count => count - 1); }
  }, []);
  useInrAssistantRefresh({ topics: ["settings", "channels"], scopeKey: storageKey, blocked: loadingSettings || pendingSaves > 0 || extractingLogoTheme, refresh: async ({ accountId, canApply }) => {
    if (trim(profile.userId) && trim(profile.userId) !== accountId) return false;
    const revision = saveRevision.current;
    const response = await fetch("/api/inrbadge/settings", { cache: "no-store", credentials: "include" });
    const data = await response.json();
    if (!response.ok || !data.settings || !canApply() || pendingSavesRef.current > 0 || revision !== saveRevision.current || accountId !== getActiveBrowserUserId()) return false;
    const next = effectiveInrBadgeShareSettings(normalizeInrBadgeShareSettings(data.settings), dashboardEdition);
    const nextTheme = normalizeInrBadgeThemeSettings(data.theme);
    assistantReadOnly.current = true;
    setSettings(next);
    setTheme(nextTheme);
    saveBadgeSettings(storageKey, next, appointmentSettings, selectedMailAccountId);
    saveThemeSettings(storageKey, nextTheme);
    return true;
  } });

  useEffect(() => {
    let cancelled = false;
    const accountId = getActiveBrowserUserId();
    const revision = saveRevision.current;
    setLoadingSettings(true);
    setLinksResponse(null);
    const localSettings = effectiveInrBadgeShareSettings(loadShareSettings(storageKey), dashboardEdition);
    const localAppointmentSettings = loadAppointmentSettings(storageKey);
    const localTheme = loadThemeSettings(storageKey);
    const localSelectedMailAccountId = loadSelectedMailAccountId(storageKey);
    setSettings(localSettings);
    setAppointmentSettings(localAppointmentSettings);
    setTheme(localTheme);
    setSelectedMailAccountId(localSelectedMailAccountId);

    const loadServerSettings = async () => {
      try {
        const [settingsRes, accountsRes] = await Promise.all([
          fetch("/api/inrbadge/settings", { cache: "no-store" }),
          standardMode ? Promise.resolve(null) : fetch("/api/integrations/status", { cache: "no-store" }),
        ]);
        const json = await settingsRes.json().catch(() => null) as (BadgeLinksResponse & { settings?: unknown; theme?: unknown; appointmentSettings?: unknown; selectedMailAccountId?: unknown }) | null;
        const accountsJson = accountsRes
          ? await accountsRes.json().catch(() => null) as { mailAccounts?: unknown } | null
          : null;
        if (cancelled || revision !== saveRevision.current || accountId !== getActiveBrowserUserId()) return;

        if (accountsRes?.ok) {
          const nextAccounts = Array.isArray(accountsJson?.mailAccounts)
            ? accountsJson.mailAccounts.filter((account): account is MailAccountOption => !!account && typeof account === "object" && isUsableMailAccount(account as MailAccountOption))
            : [];
          setMailAccounts(nextAccounts);
        }

        if (!settingsRes.ok) return;
        setLinksResponse(json);
        const serverSettings = effectiveInrBadgeShareSettings(
          normalizeInrBadgeShareSettings(json?.settings),
          dashboardEdition,
        );
        const serverAppointmentSettings = normalizeInrBadgeAppointmentSettings(json?.appointmentSettings);
        const serverTheme = normalizeInrBadgeThemeSettings(json?.theme);
        const serverSelectedMailAccountId = trim(json?.selectedMailAccountId);
        setSettings(serverSettings);
        setAppointmentSettings(serverAppointmentSettings);
        setTheme(serverTheme);
        setSelectedMailAccountId(serverSelectedMailAccountId);
        saveBadgeSettings(storageKey, serverSettings, serverAppointmentSettings, serverSelectedMailAccountId);
        saveThemeSettings(storageKey, serverTheme);
      } catch {
        // On garde les réglages locaux en secours.
      } finally {
        if (!cancelled && accountId === getActiveBrowserUserId()) setLoadingSettings(false);
      }
    };

    void loadServerSettings();
    return () => {
      cancelled = true;
    };
  }, [dashboardEdition, standardMode, storageKey, activeAccountId, actorUserId]);

  const updateSetting = (key: ShareKey, value: boolean) => {
    const next = normalizeInrBadgeShareSettings({ ...settings, [key]: value });
    setSettings(next);
    saveBadgeSettings(storageKey, next, appointmentSettings, selectedMailAccountId);
    void trackSave(() => persistBadgeSettings(next, selectedMailAccountId));
    setNotice(i18nT("reglages_inr_badge_enregistres_aa47bf78"));
    window.setTimeout(() => setNotice(null), 1800);
  };

  const company = trim(profile.companyLegalName) || i18nT("votre_entreprise_c001322f");
  const displayName = getDisplayName(profile) || i18nT("badge_your_name");
  const phone = trim(profile.phone);
  const email = trim(profile.contactEmail);
  const themePalette = resolveInrBadgeThemePalette(theme);
  const identityPalette = resolveInrBadgeThemePalette({ id: "identity", identityColors: theme.identityColors });
  const hasCompanyLogo = Boolean(trim(profile.logoUrl));

  const saveSelectedTheme = async (nextTheme: ThemeSettings, successMessage: string) => {
    setTheme(nextTheme);
    saveThemeSettings(storageKey, nextTheme);
    try {
      await trackSave(() => persistBadgeTheme(nextTheme));
      setNotice(successMessage);
    } catch {
      setNotice(i18nT("badge_theme_save_failed"));
    }
    window.setTimeout(() => setNotice(null), 2200);
  };

  const selectTheme = async (id: InrBadgeThemeId) => {
    if (id !== "identity") {
      await saveSelectedTheme(
        normalizeInrBadgeThemeSettings({ id, identityColors: theme.identityColors }),
        i18nT("badge_theme_saved"),
      );
      return;
    }

    const logoAnalysisUrl = getLogoAnalysisUrl(publicUrl, profile.logoUrl);
    if (!hasCompanyLogo || !logoAnalysisUrl) {
      setNotice(i18nT("badge_logo_required"));
      window.setTimeout(() => setNotice(null), 2400);
      return;
    }

    setExtractingLogoTheme(true);
    try {
      const { extractInrBadgeThemeColorsFromLogo } = await import("@/lib/inrBadgeThemeClient");
      const identityColors = await extractInrBadgeThemeColorsFromLogo(logoAnalysisUrl);
      await saveSelectedTheme(
        normalizeInrBadgeThemeSettings({ id: "identity", identityColors }),
        i18nT("badge_logo_applied"),
      );
    } catch {
      setNotice(i18nT("badge_logo_failed"));
      window.setTimeout(() => setNotice(null), 2600);
    } finally {
      setExtractingLogoTheme(false);
    }
  };
  const refreshThemeFromLogo = async (stillCurrent: () => boolean) => {
    const expected = nativeThemeScope.current;
    let operationRevision = saveRevision.current;
    const current = () => nativeThemeMounted.current && stillCurrent() && Boolean(expected.actorUserId && expected.activeAccountId && trim(profile.userId) === expected.activeAccountId) && expected.actorUserId === nativeThemeScope.current.actorUserId && expected.activeAccountId === nativeThemeScope.current.activeAccountId && expected.activeAccountId === getActiveBrowserUserId() && expected.logoUrl === nativeThemeScope.current.logoUrl && expected.publicUrl === nativeThemeScope.current.publicUrl && operationRevision === saveRevision.current;
    if (!current() || loadingSettings || pendingSavesRef.current > 0 || extractingLogoTheme || !hasCompanyLogo) throw new Error("Badge logo theme unavailable");
    const logoAnalysisUrl = getLogoAnalysisUrl(expected.publicUrl, expected.logoUrl);
    if (!logoAnalysisUrl) throw new Error("Badge logo unavailable");
    const readNativeTheme = async () => {
      const response = await fetch("/api/inrbadge/settings", { cache: "no-store", credentials: "include" }), data = await response.json();
      if (!response.ok || data.ok !== true || data.accountId !== expected.activeAccountId || data.actorAuthUserId !== expected.actorUserId || !current()) throw new Error("Badge theme scope changed");
      return normalizeInrBadgeThemeSettings(data.theme);
    };
    setExtractingLogoTheme(true);
    try {
      const before = await readNativeTheme();
      if (JSON.stringify(before) !== JSON.stringify(normalizeInrBadgeThemeSettings(theme))) throw new Error("Badge theme changed");
      const { extractInrBadgeThemeColorsFromLogo } = await import("@/lib/inrBadgeThemeClient");
      const identityColors = await extractInrBadgeThemeColorsFromLogo(logoAnalysisUrl);
      if (!current() || pendingSavesRef.current > 0) throw new Error("Badge theme changed during logo analysis");
      const next = normalizeInrBadgeThemeSettings({ id: "identity", identityColors });
      if (!next.identityColors) throw new Error("Badge logo colors unavailable");
      if (JSON.stringify(before) !== JSON.stringify(next)) {
        operationRevision++;
        await trackSave(() => persistBadgeTheme(next, { accountId: expected.activeAccountId, actorUserId: expected.actorUserId, theme: before }));
      }
      const savedTheme = await readNativeTheme();
      if (!current() || JSON.stringify(savedTheme) !== JSON.stringify(next)) throw new Error("Badge theme readback failed");
      setTheme(savedTheme); saveThemeSettings(storageKey, savedTheme); setCompletedLogoTheme(value => value + 1); setNotice(i18nT("badge_logo_applied"));
    } catch (error) { if (current()) setNotice(i18nT("badge_logo_save_unconfirmed")); throw error; }
    finally { if (nativeThemeMounted.current) setExtractingLogoTheme(false); }
  };
  useInrAssistantLocalInterface("badge_identity_theme", { theme, completedLogoTheme, logo: profile.logoUrl, loadingSettings, extractingLogoTheme }, {
    retry: { invoke: (_value, stillCurrent) => refreshThemeFromLogo(stillCurrent), matches: snapshot => Boolean(snapshot && typeof snapshot === "object" && "completedLogoTheme" in snapshot && Number(snapshot.completedLogoTheme) > completedLogoTheme && "extractingLogoTheme" in snapshot && snapshot.extractingLogoTheme === false) },
  }, Boolean(profileReady && publicUrl && hasCompanyLogo && trim(profile.userId) === activeAccountId), loadingSettings || pendingSaves > 0 || extractingLogoTheme);

  const channelItems: Array<{ key: ShareKey; label: string; connected: boolean; helper: string }> = [
    { key: "inrSearch", label: i18nT("inr_search_ce47ed45"), connected: canShareChannel(channels.inrSearch), helper: i18nT("disponible_des_que_votre_page_inr_dfa63b10") },

    { key: "siteWeb", label: i18nT("site_web_7e78af33"), connected: canShareChannel(channels.siteWeb), helper: i18nT("disponible_si_le_site_web_est_8e4d92e0") },
    { key: "googleBusiness", label: i18nT("google_business_a605b655"), connected: canShareChannel(channels.googleBusiness), helper: i18nT("disponible_si_google_business_est_connecte_39bbde49") },
    { key: "facebook", label: i18nT("facebook_82da67b2"), connected: canShareChannel(channels.facebook), helper: i18nT("disponible_si_la_page_facebook_est_8a5a0eb7") },
    ...(premiumSocialAccess ? [
      { key: "bluesky" as ShareKey, label: "Bluesky", connected: canShareChannel(channels.bluesky || { connected: false }), helper: "Bluesky" },
      { key: "dailymotion" as ShareKey, label: "Dailymotion", connected: canShareChannel(channels.dailymotion || { connected: false }), helper: "Dailymotion" },
      { key: "snapchat" as ShareKey, label: "Snapchat", connected: canShareChannel(channels.snapchat || { connected: false }), helper: "Snapchat" },
    ].filter(item => isChannelReleased(item.key, snapchatAccess)) : []),
    ...(metaPilotEnabled ? [{ key: "threads" as ShareKey, label: "Threads", connected: canShareChannel(channels.threads || { connected: false }), helper: "Threads" }] : []),
    { key: "instagram", label: i18nT("instagram_5721bbef"), connected: canShareChannel(channels.instagram), helper: i18nT("disponible_si_instagram_est_connecte_avec_8ba9a12c") },
    { key: "linkedin", label: i18nT("linkedin_6b6390a4"), connected: canShareChannel(channels.linkedin), helper: i18nT("disponible_si_linkedin_est_connecte_avec_c95a8863") },
    ...(xChannelAccess ? [{ key: "x" as ShareKey, label: "X", connected: canShareChannel(channels.x || { connected: false }), helper: i18nT("disponible_si_linkedin_est_connecte_avec_c95a8863").replace(/LinkedIn/gi, "X") }] : []),
    { key: "pinterest", label: i18nT("pinterest_a45a7994"), connected: canShareChannel(channels.pinterest || { connected: false }), helper: i18nT("disponible_si_pinterest_est_connecte_avec_df07a312") },
    { key: "tiktok", label: i18nT("tiktok_fc49f156"), connected: canShareChannel(channels.tiktok), helper: i18nT("disponible_si_tiktok_est_connecte_avec_b74a1d82") },
    { key: "youtubeShorts", label: i18nT("youtube_558865a1"), connected: canShareChannel(channels.youtubeShorts || { connected: false }), helper: i18nT("disponible_si_youtube_est_configure_avec_c9a7a776") },
  ];

  const mailSelectOptions = standardMode
    ? email ? [{ value: "", label: i18nT("email_de_mon_profil_value_fd93f05f", { value0: email }) }] : []
    : [
        ...(email ? [{ value: "", label: i18nT("email_du_profil_value_cd64756b", { value0: email }) }] : []),
        ...mailAccounts.map((account) => ({
          value: account.id,
          label: `${providerLabel(account.provider, i18nT("mail_92379cbb"))} — ${trim(account.display_name) || trim(account.email_address)}`,
        })),
      ];
  const selectedMailAccountExists = !standardMode && Boolean(
    selectedMailAccountId && mailAccounts.some((account) => account.id === selectedMailAccountId),
  );
  const fallbackMailAccountId = standardMode ? "" : trim(mailAccounts[0]?.id);
  const selectedMailValue = standardMode
    ? ""
    : selectedMailAccountExists
      ? selectedMailAccountId
      : email
        ? ""
        : fallbackMailAccountId;
  const canShowMailButton = standardMode ? Boolean(email) : Boolean(email || mailAccounts.length > 0);
  const mailHelper = standardMode
    ? email
      ? i18nT("badge_mail_standard")
      : i18nT("badge_mail_add_profile")
    : !canShowMailButton
      ? i18nT("badge_mail_missing")
      : selectedMailValue
        ? i18nT("badge_mail_connected")
        : i18nT("badge_mail_profile");

  const updateSelectedMailAccount = (value: string) => {
    const nextId = trim(value);
    setSelectedMailAccountId(nextId);
    saveBadgeSettings(storageKey, settings, appointmentSettings, nextId);
    void trackSave(() => persistBadgeSettings(settings, nextId));
  };

  useEffect(() => {
    // An assistant reread updates the view only; never persist a full-form fallback from it.
    if (assistantReadOnly.current) { assistantReadOnly.current = false; return; }
    if (standardMode) return;
    if (email || !fallbackMailAccountId || selectedMailAccountExists) return;
    setSelectedMailAccountId(fallbackMailAccountId);
    saveBadgeSettings(storageKey, settings, appointmentSettings, fallbackMailAccountId);
    void trackSave(() => persistBadgeSettings(settings, fallbackMailAccountId));
  }, [appointmentSettings, email, fallbackMailAccountId, selectedMailAccountExists, settings, standardMode, storageKey, trackSave]);

  return (
    <div className={tabs.root}>
      <div className={tabs.toolbar}>
        <div role="tablist" aria-label="iNr’Badge" className={tabs.tabs}>
          {tabNames.map((name, index) => (
            <button type="button" key={index} role="tab" id={badgeId + "-tab-" + index}
              aria-controls={badgeId + "-panel-" + index} aria-selected={tab === index} tabIndex={tab === index ? 0 : -1}
              onClick={() => setTab(index)}
              onKeyDown={event => {
                const count = tabNames.length;
                const target = event.key === "Home" ? 0 : event.key === "End" ? count - 1
                  : event.key === "ArrowRight" ? (index + 1) % count : event.key === "ArrowLeft" ? (index + count - 1) % count : null;
                if (target === null || event.altKey || event.ctrlKey || event.metaKey) return;
                event.preventDefault();
                setTab(target);
                document.getElementById(badgeId + "-tab-" + target)?.focus({ preventScroll: true });
              }}>
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={[
                  "M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM5 16c0-4 7-4 7 0M10.5 9.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM15 10h4m-4 4h3",
                  "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5m2 6a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19",
                  "M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm6 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
                ][index]} />
              </svg>
              {name}
            </button>
          ))}
        </div>
        <div className={tabs.save} role="status">{notice ? <span>{notice}</span> : <InrBadgeAutoSaveStatus />}</div>
      </div>
      {!profileReady ? (
        <div style={warningCardStyle}>
          <strong>{i18nT("profil_incomplet_8a8f765c")}</strong>
          <span>{i18nT("completez_mon_profil_pour_activer_votre_7ca26051")}</span>
          <button type="button" onClick={onOpenProfile} style={primarySmallButtonStyle}>{i18nT("completer_mon_profil_0a56fe88")}</button>
        </div>
      ) : null}

      <div {...tabPanel(0)} className={tabs.appearance}>
      <div className={tabs.themes} data-expanded={appearanceStep === 2} style={stepCardStyle("#8b5cf6")}>
        <InrBadgeStepHeader
          {...section(2)}
          title={i18nT("badge_appearance")}
          description={i18nT("badge_appearance_help")}
          accent="#8b5cf6"
        />
        <div className={tabs.themeGrid}>
          {INRBADGE_THEME_PRESETS.map((preset) => (
            <ThemeChoice
              key={preset.id}
              id={preset.id}
              label={i18nT(`badge_theme_${preset.id}_label`)}
              description={i18nT(`badge_theme_${preset.id}_description`)}
              colors={preset.palette}
              selected={theme.id === preset.id}
              onSelect={(id) => void selectTheme(id)}
            />
          ))}
          <ThemeChoice
            id="identity"
            label={i18nT("badge_identity")}
            description={hasCompanyLogo ? i18nT("badge_identity_detected") : i18nT("badge_identity_add_logo")}
            colors={identityPalette}
            selected={theme.id === "identity"}
            disabled={!hasCompanyLogo}
            busy={extractingLogoTheme}
            onSelect={(id) => void selectTheme(id)}
          />
        </div>

        {theme.id === "identity" && hasCompanyLogo ? (
          <button
            type="button"
            style={{ ...smallButtonStyle, marginTop: 10 }}
            disabled={extractingLogoTheme}
            onClick={() => void selectTheme("identity")}
          >
            {extractingLogoTheme ? i18nT("badge_analysing") : i18nT("badge_refresh_logo")}
          </button>
        ) : null}

        <div
          style={{
            ...themePreviewStyle,
            background: `radial-gradient(circle at 12% 8%, ${themePalette.primary}33, transparent 34%), radial-gradient(circle at 88% 18%, ${themePalette.secondary}35, transparent 36%), linear-gradient(145deg, ${themePalette.pageStart}, ${themePalette.pageEnd})`,
            borderColor: `${themePalette.primary}55`,
          }}
          aria-label={i18nT("badge_colour_preview")}
        >
          <span style={{ ...themePreviewLogoStyle, boxShadow: `0 0 22px ${themePalette.primary}55` }} aria-hidden="true">
            {company.slice(0, 2).toUpperCase()}
          </span>
          <span style={themePreviewTextStyle}>
            <strong>{company}</strong>
            <small>{displayName}</small>
          </span>
          <span style={{ ...themePreviewButtonStyle, background: `linear-gradient(135deg, ${themePalette.primary}, ${themePalette.secondary}, ${themePalette.accent})` }}>
            {i18nT("badge_contact")}</span>
        </div>
      </div>

      <div className={tabs.identity} data-expanded={appearanceStep === 3} style={stepCardStyle("#a78bfa")}>
        <InrBadgeStepHeader
          {...section(3)}
          title={i18nT("informations_partagees_cbea91ba")}
          description={i18nT("badge_identity_help")}
          accent="#a78bfa"
        />
        <div style={twoColumnsGridStyle}>
          <FieldToggle label={i18nT("logo_83fce832")} checked={Boolean(settings.logo)} helper={profile.logoUrl ? i18nT("badge_logo_top") : i18nT("badge_default_logo")} onChange={(value) => updateSetting("logo", value)} />
          <FieldToggle label={i18nT("nom_du_professionnel_421772e3")} checked={Boolean(settings.name)} onChange={(value) => updateSetting("name", value)} />
          <FieldToggle label={i18nT("entreprise_d03e74b6")} checked={Boolean(settings.company)} onChange={(value) => updateSetting("company", value)} />
        </div>
      </div>

      <div className={tabs.quick} data-expanded={appearanceStep === 4} style={stepCardStyle("#ec4899")}>
        <InrBadgeStepHeader
          {...section(4)}
          title={i18nT("actions_rapides_abe69a9c")}
          description={i18nT("badge_shortcuts_help")}
          accent="#ec4899"
        />
        <div style={twoColumnsGridStyle}>
          <FieldToggle label={i18nT("telephone_d3b023ea")} checked={Boolean(settings.phone)} disabled={!phone} helper={!phone ? i18nT("badge_complete_dna") : undefined} onChange={(value) => updateSetting("phone", value)} />
          <FieldToggle label={i18nT("enregistrer_le_contact_fac37051")} checked={Boolean(settings.saveContact)} helper={i18nT("badge_vcard_help")} onChange={(value) => updateSetting("saveContact", value)} />

          <div style={fullWidthGridItemStyle}>
            <div style={{ ...mailActionCardStyle, opacity: canShowMailButton ? 1 : 0.55 }}>
              <label style={mailActionHeaderStyle}>
                <span style={mailActionHeaderTextStyle}>
                  <strong style={toggleTitleStyle}>{i18nT("mail_92379cbb")}</strong>
                  <small style={toggleHelperStyle}>{mailHelper}</small>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.email) && canShowMailButton}
                  disabled={!canShowMailButton}
                  onChange={(event) => updateSetting("email", event.target.checked)}
                  style={{ width: 18, height: 18, accentColor: "#8b5cf6", flex: "0 0 auto" }}
                />
              </label>

              <select
                value={selectedMailValue}
                disabled={standardMode || !settings.email || !canShowMailButton || mailSelectOptions.length === 0}
                onChange={(event) => updateSelectedMailAccount(event.target.value)}
                style={selectStyle}
                aria-label={i18nT("adresse_du_bouton_mail_7ef2a852")}
              >
                {(mailSelectOptions.length ? mailSelectOptions : [{ value: "", label: i18nT("aucune_adresse_disponible_43d812a8") }]).map((option) => (
                  <option key={String(option.value)} value={String(option.value)}>{option.label}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      </div>
      <div {...tabPanel(1)} className={tabs.channels}>
      <div className={tabs.networks} data-expanded={channelStep === 5} style={stepCardStyle("#f97316")}>
        <InrBadgeStepHeader
          {...section(5)}
          title={i18nT("canaux_disponibles_au_partage_ef3028d3")}
          description={i18nT("badge_channels_help")}
          accent="#f97316"
        />
        <div className={tabs.channelGrid}>
          {channelItems.map((item) => (
            <FieldToggle
              key={item.key}
              label={item.label}
              checked={Boolean(settings[item.key])}
              disabled={!item.connected}
              helper={item.connected ? i18nT("badge_checked_help") : item.helper}
              onChange={(value) => updateSetting(item.key, value)}
            />
          ))}
        </div>
      </div>

      <div className={tabs.links} data-expanded={channelStep === 6} style={standardMode ? { ...stepCardStyle("#64748b"), ...lockedAppointmentCardStyle } : stepCardStyle("#14b8a6")}>
        <InrBadgeStepHeader
          {...section(6)}
          title={i18nT("badge_links_title")}
          description={i18nT("badge_links_help")}
          accent="#14b8a6"
          trailing={<span style={premiumPillStyle}>{i18nT("premium_6c2f2888")}</span>}
        />
        {!standardMode && (
          <InrBadgeLinksEditor
            key={JSON.stringify([activeAccountId, actorUserId, storageKey])}
            accountId={activeAccountId}
            actorId={actorUserId}
            response={linksResponse}
            loading={loadingSettings}
            busy={pendingSaves > 0 || extractingLogoTheme}
            trackSave={trackSave}
            onResult={setLinksResponse}
          />
        )}
      </div>

      </div>
      <div {...tabPanel(2)} className={tabs.options}>
      {!standardMode ? (
        <div style={stepCardStyle("#22c55e")}>
          <InrBadgeStepHeader
            step={7}
            title={i18nT("prise_de_rdv_d4e3d750")}
            description={i18nT("badge_appointments_help")}
            accent="#22c55e"
          />
          <div style={appointmentActionRowStyle}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <FieldToggle label={i18nT("afficher_prendre_rdv_a0d7cb8f")} checked={Boolean(settings.appointment)} helper={i18nT("badge_appointment_button_help")} onChange={(value) => updateSetting("appointment", value)} />
            </div>
            <button
              type="button"
              style={settingsGearButtonStyle}
              onClick={onOpenCalendarSettings}
              aria-label={i18nT("ouvrir_les_reglages_inr_calendar_dff9b122")}
              title={i18nT("reglages_inr_calendar_cdc58ac4")}
            >
              <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1 }}>⚙</span>
            </button>
          </div>
          <p style={{ ...mutedStyle, marginTop: 12, marginBottom: 0 }}>{i18nT("inr_badge_affiche_le_bouton_les_3ee354bc")}</p>
        </div>
      ) : (
        <div style={{ ...stepCardStyle("#64748b"), ...lockedAppointmentCardStyle }} aria-label={i18nT("prise_de_rdv_reservee_au_forfait_c652d03f")}>
          <InrBadgeStepHeader
            step={7}
            title={i18nT("prise_de_rdv_d4e3d750")}
            description={i18nT("disponible_avec_inr_calendar_dans_le_a627ba6d")}
            accent="#94a3b8"
            trailing={<span style={premiumPillStyle}>{i18nT("premium_6c2f2888")}</span>}
          />
          <div style={lockedAppointmentToggleStyle} aria-disabled="true">
            <span style={{ minWidth: 0, textAlign: "left" }}>
              <strong style={toggleTitleStyle}>{i18nT("afficher_prendre_rdv_a0d7cb8f")}</strong>
              <small style={toggleHelperStyle}>{i18nT("disponible_avec_inr_calendar_dans_le_a627ba6d")}</small>
            </span>
            <span aria-hidden="true" style={toggleCheckStyle} />
          </div>
        </div>
      )}

      </div>
   </div>
  );
}

const cardStyle: CSSProperties = {
  border: "1px solid rgba(255,255,255,0.10)",
  background: "rgba(15,23,42,0.72)",
  borderRadius: 18,
  padding: 16,
  boxShadow: "0 18px 40px rgba(0,0,0,0.18)",
};

const stepHeaderStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 12,
  marginBottom: 14,
};

const stepHeaderCopyStyle: CSSProperties = {
  minWidth: 0,
  flex: 1,
  display: "grid",
  gap: 4,
};

const stepTitleRowStyle: CSSProperties = {
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
};

const stepDescriptionStyle: CSSProperties = {
  margin: 0,
  color: "rgba(226,232,240,0.70)",
  fontSize: 11.5,
  lineHeight: 1.45,
};


const themeChoiceStyle: CSSProperties = {
  width: "100%",
  minHeight: 78,
  display: "grid",
  gridTemplateColumns: "54px minmax(0, 1fr) 22px",
  alignItems: "center",
  gap: 10,
  padding: "10px 11px",
  border: "1px solid rgba(255,255,255,0.09)",
  borderRadius: 15,
  background: "rgba(255,255,255,0.045)",
  color: "#fff",
  font: "inherit",
};

const themeChoiceActiveStyle: CSSProperties = {
  border: "1px solid rgba(125,211,252,0.62)",
  background: "linear-gradient(135deg, rgba(14,165,233,0.12), rgba(139,92,246,0.12)), rgba(255,255,255,0.05)",
  boxShadow: "0 0 0 2px rgba(14,165,233,0.08)",
};

const themeSwatchesStyle: CSSProperties = {
  width: 54,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const themeSwatchStyle: CSSProperties = {
  width: 25,
  height: 44,
  marginLeft: -8,
  border: "2px solid rgba(15,23,42,0.88)",
  borderRadius: 999,
  boxShadow: "0 7px 14px rgba(0,0,0,0.20)",
};

const themeChoiceTitleStyle: CSSProperties = {
  display: "block",
  fontSize: 13,
  lineHeight: 1.2,
  color: "rgba(255,255,255,0.96)",
};

const themeChoiceHelperStyle: CSSProperties = {
  display: "block",
  marginTop: 4,
  fontSize: 10.5,
  lineHeight: 1.35,
  color: "rgba(226,232,240,0.62)",
};

const themeRadioStyle: CSSProperties = {
  width: 20,
  height: 20,
  display: "grid",
  placeItems: "center",
  borderRadius: 999,
  border: "1px solid rgba(255,255,255,0.26)",
  color: "#fff",
  fontSize: 12,
  fontWeight: 950,
};

const themeRadioActiveStyle: CSSProperties = {
  ...themeRadioStyle,
  borderColor: "rgba(56,189,248,0.96)",
  background: "linear-gradient(135deg, #0ea5e9, #8b5cf6)",
};

const themePreviewStyle: CSSProperties = {
  minHeight: 92,
  marginTop: 12,
  padding: "12px 14px",
  display: "grid",
  gridTemplateColumns: "54px minmax(0, 1fr) auto",
  alignItems: "center",
  gap: 12,
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: 20,
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08)",
};

const themePreviewLogoStyle: CSSProperties = {
  width: 50,
  height: 50,
  display: "grid",
  placeItems: "center",
  borderRadius: 999,
  background: "#fff",
  color: "#0f172a",
  fontSize: 13,
  fontWeight: 950,
};

const themePreviewTextStyle: CSSProperties = {
  minWidth: 0,
  display: "grid",
  gap: 3,
  color: "#fff",
};

const themePreviewButtonStyle: CSSProperties = {
  minHeight: 34,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "7px 11px",
  borderRadius: 999,
  color: "#fff",
  fontSize: 11,
  fontWeight: 900,
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22)",
};

const sectionTitleStyle: CSSProperties = { margin: "0 0 10px", color: "#fff", fontSize: 15 };
const mutedStyle: CSSProperties = { margin: "0 0 12px", color: "rgba(226,232,240,0.70)", fontSize: 12, overflowWrap: "anywhere" };
const twoColumnsGridStyle: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 };
const fullWidthGridItemStyle: CSSProperties = { gridColumn: "1 / -1" };
const smallButtonStyle: CSSProperties = {
  border: "1px solid rgba(125,211,252,0.34)",
  background: "linear-gradient(135deg, rgba(14,165,233,0.20), rgba(139,92,246,0.22))",
  color: "rgba(255,255,255,0.96)",
  borderRadius: 999,
  padding: "9px 12px",
  fontSize: 12,
  fontWeight: 800,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.10), 0 8px 20px rgba(14,165,233,0.08)",
};

const primarySmallButtonStyle: CSSProperties = {
  ...smallButtonStyle,
  width: "fit-content",
  background: "linear-gradient(135deg, rgba(139,92,246,0.95), rgba(14,165,233,0.78))",
  border: "none",
};

const appointmentActionRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
};

const lockedAppointmentCardStyle: CSSProperties = {
  ...cardStyle,
  opacity: 0.72,
  background: "rgba(71,85,105,0.22)",
  border: "1px solid rgba(148,163,184,0.22)",
  filter: "grayscale(0.35)",
};

const premiumPillStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  minHeight: 24,
  padding: "3px 9px",
  borderRadius: 999,
  border: "1px solid rgba(196,181,253,0.38)",
  background: "rgba(139,92,246,0.18)",
  color: "#ddd6fe",
  fontSize: 10,
  fontWeight: 900,
  letterSpacing: "0.04em",
  textTransform: "uppercase",
};

const settingsGearButtonStyle: CSSProperties = {
  width: 46,
  height: 46,
  flex: "0 0 auto",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 999,
  border: "1px solid rgba(255,255,255,0.18)",
  background: "linear-gradient(135deg, rgba(139,92,246,0.92), rgba(14,165,233,0.82))",
  color: "#fff",
  cursor: "pointer",
  boxShadow: "0 12px 28px rgba(14,165,233,0.18), 0 10px 24px rgba(139,92,246,0.20)",
};

const warningCardStyle: CSSProperties = {
  ...cardStyle,
  display: "grid",
  gap: 8,
  color: "rgba(255,255,255,0.88)",
  background: "rgba(245,158,11,0.14)",
  border: "1px solid rgba(245,158,11,0.28)",
};

const toggleRowStyle: CSSProperties = {
  width: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  border: "1px solid rgba(255,255,255,0.09)",
  background: "rgba(255,255,255,0.045)",
  borderRadius: 14,
  padding: "10px 12px",
  color: "#fff",
  font: "inherit",
};

const lockedAppointmentToggleStyle: CSSProperties = {
  ...toggleRowStyle,
  cursor: "not-allowed",
  opacity: 0.58,
};

const toggleCheckStyle: CSSProperties = {
  width: 18,
  height: 18,
  flex: "0 0 auto",
  display: "grid",
  placeItems: "center",
  borderRadius: 4,
  border: "1px solid rgba(255,255,255,0.30)",
  background: "rgba(255,255,255,0.08)",
  color: "#fff",
  fontSize: 13,
  fontWeight: 950,
  lineHeight: 1,
};

const toggleCheckActiveStyle: CSSProperties = {
  ...toggleCheckStyle,
  border: "1px solid rgba(139,92,246,0.95)",
  background: "#8b5cf6",
};

const selectRowStyle: CSSProperties = {
  ...toggleRowStyle,
  alignItems: "stretch",
  flexDirection: "column",
  gap: 8,
};

const mailActionCardStyle: CSSProperties = {
  ...selectRowStyle,
  gap: 10,
  padding: "12px 12px",
  background: "linear-gradient(135deg, rgba(139,92,246,0.10), rgba(14,165,233,0.06)), rgba(255,255,255,0.045)",
};

const mailActionHeaderStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
};

const mailActionHeaderTextStyle: CSSProperties = {
  minWidth: 0,
  display: "grid",
  gap: 2,
};

const selectStyle: CSSProperties = {
  width: "100%",
  border: "1px solid rgba(255,255,255,0.12)",
  background: "rgba(2,6,23,0.45)",
  color: "#fff",
  borderRadius: 10,
  padding: "8px 9px",
  fontSize: 12,
  fontWeight: 800,
};

const toggleTitleStyle: CSSProperties = { display: "block", fontSize: 13, color: "rgba(255,255,255,0.94)" };
const toggleHelperStyle: CSSProperties = { display: "block", marginTop: 3, fontSize: 11, color: "rgba(226,232,240,0.62)", lineHeight: 1.35 };
