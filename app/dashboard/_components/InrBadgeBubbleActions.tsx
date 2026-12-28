"use client";

import { useInrAssistantRenderedPublicLink } from "../_hooks/useInrAssistantNativeChannelLinks";
import { useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { createInrBadgeQrMatrix } from "@/lib/inrBadgeQr";
import { createInrBadgeQrTrackingUrl, type InrBadgeProfileSummary } from "@/lib/inrBadge";
import { getChannelPopoverPlacement } from "./channel-popover-position";
import styles from "./DashboardChannelBubble.module.css";
import { useInrAssistantNativePopover } from "../_hooks/useInrAssistantNativePopover";
import { useInrAssistantLocalInterface } from "../_hooks/useInrAssistantLocalInterface";
import CompatiblePopover from "./CompatiblePopover";

function BadgeActionIcon({ kind }: { kind: "qr" | "download" | "link" }) {
  if (kind === "qr") return (
    <svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true" focusable="false" data-badge-qr-icon="">
      <g fill="none" stroke="#fff" strokeWidth="2">
        <rect x="2" y="2" width="8" height="8" rx="2" />
        <rect x="14" y="2" width="8" height="8" rx="2" />
        <rect x="2" y="14" width="8" height="8" rx="2" />
      </g>
      <path d="M5 5h2v2H5zM17 5h2v2h-2zM5 17h2v2H5zM13 13h6v3h-3v3h-3zM20 17h3v6h-6v-3h3z" />
      <rect x="20" y="13" width="3" height="3" rx=".7" fill="#62edff" />
      <rect x="13" y="20" width="3" height="3" rx=".7" fill="#daafff" />
    </svg>
  );
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "download" ? <><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" /></> : <><path d="m10 13 4-4m-6 7-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m2 1 2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0" transform="translate(1 0)" /></>}
  </svg>;
}

function useBadgePopover(width: number | "centered") {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const [position, setPosition] = useState<CSSProperties>({});
  if (width === "centered") return { id, trigger, menu, position: undefined, place: undefined };
  const place = (event: { newState: string }) => {
    if (event.newState === "open" && trigger.current) setPosition(getChannelPopoverPlacement(trigger.current, menu.current, width));
  };
  return { id, trigger, menu, position, place };
}

type BadgeQrProps = {
  publicUrl: string;
  companyName?: string;
  compact?: boolean;
  dock?: { className: string; onOpen: (available: boolean) => void };
};

export function InrBadgeQrButton({ publicUrl, companyName, compact = false, dock }: BadgeQrProps) {
  const t = useTranslations("settings");
  const bubble = useTranslations("dashboard.channelBubble");
  const { id, trigger, menu, position, place } = useBadgePopover(dock ? "centered" : 380);
  const matrix = useMemo(() => {
    if (!publicUrl) return [];
    try { return createInrBadgeQrMatrix(createInrBadgeQrTrackingUrl(publicUrl)); }
    catch { return []; }
  }, [publicUrl]);
  const size = matrix.length + 8;
  const publicAnchor = useRef<HTMLAnchorElement>(null);
  // Only the channel workspace owns the assistant's native QR and public-link controls.
  useInrAssistantRenderedPublicLink("inr_badge", publicUrl, publicAnchor, !dock && matrix.length > 0);
  useInrAssistantNativePopover("badge_qr_options", menu, !dock, !matrix.length);
  const label = dock ? `${t("qr_code_44742187")} iNr’Badge` : t("qr_code_44742187");
  return <div className={dock ? undefined : compact ? styles.badgeCopyAction : styles.resourceGroup}>
    <button ref={trigger} type="button" className={dock?.className ?? (compact ? styles.iconAction : `${styles.resourcePill} ${styles.badgeQrTrigger}`)}
      aria-label={label} title={label} data-testid={dock ? "dashboard-badge-qr-open" : undefined}
      disabled={!dock && !matrix.length} popoverTarget={matrix.length ? id : undefined}
      onClick={dock ? () => dock.onOpen(matrix.length > 0) : undefined}>
      <BadgeActionIcon kind="qr" />{dock || compact ? null : t("qr_code_44742187")}
    </button>
    {matrix.length > 0 && (
    <CompatiblePopover ref={menu} id={id} popover="auto" role="group" aria-label={t("qr_code_44742187")}
      className={`${styles.typesMenu} ${styles.badgeQrFrame}${dock ? ` ${styles.badgeQrCentered}` : ""}`}
      style={position} onBeforeToggle={place} onToggle={place}>
      <header className={`${styles.popoverHeader} ${styles.badgeQrHeader}`}><strong>{t("qr_code_44742187")}</strong><span className={styles.badgeQrCompany} title={companyName}>{companyName}</span><button type="button" popoverTarget={id} popoverTargetAction="hide" aria-label={bubble("close")}>×</button></header>
      <figure className={styles.badgeQrPaper}><svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${t("qr_code_44742187")} — ${companyName || "iNrCy"}`} className={styles.badgeQrCode} shapeRendering="crispEdges"><rect width={size} height={size} fill="white" /><path fill="#111827" d={matrix.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])).join("")} /></svg></figure>
      {publicUrl ? <a ref={publicAnchor} className={styles.badgeQrLink} href={publicUrl} target="_blank" rel="noopener noreferrer">{publicUrl}</a> : null}
    </CompatiblePopover>)}
  </div>;
}

export function InrBadgeDownloadButton({ publicUrl, profile }: { publicUrl: string; profile: InrBadgeProfileSummary }) {
  const t = useTranslations("settings");
  const bubble = useTranslations("dashboard.channelBubble");
  const { id, trigger, menu, position, place } = useBadgePopover(240);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  useInrAssistantNativePopover("badge_download_options", menu, true, !publicUrl || busy);
  const download = async (format: "png" | "pdf") => {
    if (!publicUrl || pending.current) return;
    pending.current = true; setBusy(true); setError("");
    try {
      const { downloadInrBadgeQr } = await import("../settings/_components/InrBadgeSettingsContent");
      await downloadInrBadgeQr(publicUrl, profile, format);
      menu.current?.hidePopover();
    } catch { setError(bubble("failed")); }
    finally { pending.current = false; setBusy(false); }
  };
  return <>
    <button ref={trigger} type="button" className={styles.iconAction} aria-label={t("telecharger_b332d06d")} title={t("telecharger_b332d06d")} popoverTarget={id} disabled={!publicUrl || busy}><BadgeActionIcon kind="download" /><span className={styles.actionText} aria-hidden="true">{t("telecharger_b332d06d")}</span></button>
    <CompatiblePopover ref={menu} id={id} popover="auto" role="group" aria-label={t("choisir_un_format_de_telechargement_42324b61")} className={styles.typesMenu} style={position} onBeforeToggle={place} onToggle={place}>
      <header className={styles.popoverHeader}><strong>{t("telecharger_b332d06d")}</strong><button type="button" popoverTarget={id} popoverTargetAction="hide" aria-label={bubble("close")}>×</button></header>
      <div className={styles.badgeDownloadChoices}>{(["png", "pdf"] as const).map(format => <button key={format} type="button" disabled={busy} onClick={() => void download(format)}>{format.toUpperCase()}</button>)}</div>
      {error ? <p role="alert" className={styles.typesError}>{error}</p> : null}
    </CompatiblePopover>
  </>;
}

export function InrBadgeCopyButton({ publicUrl, onNotice, onError, assistantBadge = true }: { publicUrl: string; onNotice: (notice: string) => void; onError: (error: string) => void; assistantBadge?: boolean }) {
  const t = useTranslations("settings");
  const bubble = useTranslations("dashboard.channelBubble");
  const [copiedUrl, setCopiedUrl] = useState("");
  const copyLink = async () => {
    if (!publicUrl) throw new Error(t("impossible_de_copier_automatiquement_selectionne_df13c396"));
    onNotice("");
    try { await navigator.clipboard.writeText(publicUrl); setCopiedUrl(publicUrl); onNotice(t("lien_copie_8f514dc0")); }
    catch {
      const message = t("impossible_de_copier_automatiquement_selectionne_df13c396");
      onError(message);
      throw new Error(message);
    }
  };
  useInrAssistantLocalInterface("badge_link", { copiedUrl }, {
    copy: { invoke: async value => { if (value !== "link") throw new Error("Badge link required"); await copyLink(); }, matches: snapshot => Boolean(snapshot && typeof snapshot === "object" && "copiedUrl" in snapshot && snapshot.copiedUrl === publicUrl) },
  }, assistantBadge, !publicUrl);
  return <div className={styles.badgeCopyAction}>
    <button type="button" className={styles.iconAction} aria-label={t("copier_le_lien_2b135d8c")} title={t("copier_le_lien_2b135d8c")} disabled={!publicUrl} onClick={async () => {
      try { await copyLink(); } catch {}
    }}><BadgeActionIcon kind="link" /><span className={styles.actionText} aria-hidden="true">{bubble("linkShort")}</span></button>
  </div>;
}
