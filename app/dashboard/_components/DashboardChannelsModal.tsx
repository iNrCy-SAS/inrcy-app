"use client";

import { useTranslations } from "next-intl";


import Image from "next/image";
import DashboardAssistantTrigger from "./DashboardAssistantTrigger";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import DashboardFluxBubble, { type DashboardFluxBubbleData } from "./DashboardFluxBubble";
import { getChannelSceneLayout, getChannelTone, isChannelComingSoon, isChannelConnectionEstablished, isChannelCounted } from "./dashboard-channel-presentation";
import styles from "./DashboardChannelsModal.module.css";
import { useDashboardUnsavedNavigation } from "./DashboardUnsavedNavigationProvider";
import GoogleOAuthConsentBanner from "./GoogleOAuthConsentBanner";
import MetaOAuthCallbackNotice from "./MetaOAuthCallbackNotice";
import { useInrAssistantScreen } from "./DashboardAssistantScreenContext";
import { useInrAssistantLocalInterface } from "../_hooks/useInrAssistantLocalInterface";
import { acquireElementStyleLock } from "@/lib/elementStyleLock";
import { findOpenBrowserModal } from "@/lib/browserModalDialog";

type Props = {
  items: DashboardFluxBubbleData[];
  onClose: () => void;
  onOpenHelp?: () => void;
  /** Same plan-aware count displayed by the dashboard hub. */
  summary?: { connected: number; total: number };
  initialSelectedKey?: string;
  renderSelected?: (item: DashboardFluxBubbleData) => ReactNode;
};

type ChannelFilter = "all" | "connected" | "configure";

function ChannelsIcon() {
  return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect x="4" y="4" width="10" height="10" rx="3" fill="currentColor" /><rect x="18" y="4" width="10" height="10" rx="3" fill="currentColor" opacity=".65" /><rect x="4" y="18" width="10" height="10" rx="3" fill="currentColor" opacity=".65" /><rect x="18" y="18" width="10" height="10" rx="3" fill="currentColor" /></svg>;
}

export default function DashboardChannelsModal({ items, onClose, onOpenHelp, summary, initialSelectedKey = "gmb", renderSelected }: Props) {
  const i18nT = useTranslations("dashboard");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const selectedAreaRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const swipeStart = useRef<{ x: number; y: number; pointerId: number; at: number } | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [filter, setFilter] = useState<ChannelFilter>("all");
  const [selectedKey, setSelectedKey] = useState(initialSelectedKey);
  const [motionPaused, setMotionPaused] = useState(false);
  const [sceneLayout, setSceneLayout] = useState(() => getChannelSceneLayout(1200, 520, items.length));
  const { requestNavigation } = useDashboardUnsavedNavigation();
  useEffect(() => { setSelectedKey(initialSelectedKey); }, [initialSelectedKey]);

  const closeDialog = useCallback(() => {
    void requestNavigation(() => { dialogRef.current?.close(); onClose(); });
  }, [onClose, requestNavigation]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const mobile = window.matchMedia("(max-width: 1100px)");
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const syncPresentation = () => {
      // A phone channel cockpit is a workspace above the shared navigation.
      // showModal would put the dock (and its Assistant) behind an inert layer.
      // Keep desktop modal semantics and let a nested confirmation stay on top.
      const blockingDialog = findOpenBrowserModal(document);
      if (blockingDialog && blockingDialog !== dialog) return;
      const shouldBeModal = !mobile.matches;
      const isModal = blockingDialog === dialog;
      if (dialog.open && isModal === shouldBeModal) return;
      if (dialog.open) dialog.close();
      dialog.setAttribute("aria-modal", String(shouldBeModal));
      if (shouldBeModal) dialog.showModal(); else dialog.show();
      closeButtonRef.current?.focus({ preventScroll: true });
    };
    const nestedClosed = (event: Event) => { if (event.target !== dialog) syncPresentation(); };
    syncPresentation();
    const releaseBodyLock = acquireElementStyleLock(document.body, { overflow: "hidden" });
    const releaseRootLock = acquireElementStyleLock(document.documentElement, { overflow: "hidden" });
    closeButtonRef.current?.focus({ preventScroll: true });
    mobile.addEventListener("change", syncPresentation);
    document.addEventListener("close", nestedClosed, true);
    return () => {
      mobile.removeEventListener("change", syncPresentation);
      document.removeEventListener("close", nestedClosed, true);
      dialog.close();
      releaseBodyLock();
      releaseRootLock();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 1100px)");
    const hasBlockingModal = () => Boolean(findOpenBrowserModal(document));
    const keepWorkspaceFocus = (event: FocusEvent) => {
      if (!mobile.matches || hasBlockingModal() || !(event.target instanceof Element)) return;
      if (dialogRef.current?.contains(event.target) || event.target.closest('[data-dashboard-mobile-nav], [data-dashboard-mobile-nav-menu], dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      closeButtonRef.current?.focus({ preventScroll: true });
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !mobile.matches || hasBlockingModal()) return;
      if (document.querySelector('[data-dashboard-mobile-nav-menu], #inrcy-assistant-dialog[open]')) return;
      if (event.target instanceof Element && !dialogRef.current?.contains(event.target)) return;
      event.preventDefault(); closeDialog();
    };
    const home = (event: MouseEvent) => {
      if (!mobile.matches || hasBlockingModal() || !(event.target instanceof Element) || !event.target.closest("[data-dashboard-mobile-home]")) return;
      event.preventDefault(); event.stopImmediatePropagation(); closeDialog();
    };
    document.addEventListener("focusin", keepWorkspaceFocus);
    document.addEventListener("keydown", keyboard);
    document.addEventListener("click", home, true);
    return () => { document.removeEventListener("focusin", keepWorkspaceFocus); document.removeEventListener("keydown", keyboard); document.removeEventListener("click", home, true); };
  }, [closeDialog]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0 && !window.matchMedia("(max-width: 1100px)").matches) {
        setSceneLayout(getChannelSceneLayout(width, height, items.length));
      }
    });
    observer.observe(scene);
    return () => observer.disconnect();
  }, [items.length]);

  const visibleItems = useMemo(() => [...items].sort((a, b) => {
    const priority = (key: string) => key === "gmb" ? -1 : key === "inrbadge" ? 1 : 0;
    return priority(a.key) - priority(b.key);
  }).filter((item) => {
    const tone = getChannelTone(item);
    return filter === "all" || (filter === "connected" ? isChannelConnectionEstablished(item) : tone === "available" || tone === "warning");
  }), [filter, items]);
  const filteredItems = visibleItems.filter(item => !isChannelComingSoon(item));
  const selected = filteredItems.find((item) => item.key === selectedKey) ?? filteredItems[0];
  useInrAssistantScreen({ action: "channels", channel: selected?.key });
  const satellites = visibleItems.filter((item) => item.key !== selected?.key);
  const connectedCount = summary?.connected ?? items.filter(isChannelConnectionEstablished).length;
  const totalCount = summary?.total ?? items.filter(isChannelCounted).length;
  const selectAdjacentChannel = (direction: -1 | 1) => {
    if (!selected || filteredItems.length < 2) return;
    const index = filteredItems.findIndex((item) => item.key === selected.key);
    void requestNavigation(() => setSelectedKey(filteredItems[(index + direction + filteredItems.length) % filteredItems.length].key));
  };
  const nativeSelectChannel = async (key: string | null, stillCurrent: () => boolean) => {
    if (typeof key !== "string" || !filteredItems.some(item => item.key === key)) throw new Error("Channel unavailable in this view");
    if (!await requestNavigation(() => { if (!stillCurrent()) throw new Error("Channel screen changed"); setSelectedKey(key); })) throw new Error("Channel navigation declined");
  };
  const selectedIndex = filteredItems.findIndex(item => item.key === selected?.key);
  const adjacentKey = (direction: -1 | 1) => filteredItems[(selectedIndex + direction + filteredItems.length) % filteredItems.length]?.key ?? null;
  useInrAssistantLocalInterface("channel_cockpit", { selected: selected?.key ?? null, available: filteredItems.map(item => item.key), motionPaused, filter }, {
    select: { invoke: nativeSelectChannel, matches: (snapshot, value) => Boolean(snapshot && typeof snapshot === "object" && "selected" in snapshot && snapshot.selected === value) },
    ...(selected && filteredItems.length > 1 ? {
      previous: { invoke: async (_value: string | null, stillCurrent: () => boolean) => nativeSelectChannel(adjacentKey(-1), stillCurrent), matches: (snapshot: unknown) => Boolean(snapshot && typeof snapshot === "object" && "selected" in snapshot && snapshot.selected === adjacentKey(-1)) },
      next: { invoke: async (_value: string | null, stillCurrent: () => boolean) => nativeSelectChannel(adjacentKey(1), stillCurrent), matches: (snapshot: unknown) => Boolean(snapshot && typeof snapshot === "object" && "selected" in snapshot && snapshot.selected === adjacentKey(1)) },
    } : {}),
    stop: { invoke: () => setMotionPaused(true), matches: snapshot => Boolean(snapshot && typeof snapshot === "object" && "motionPaused" in snapshot && snapshot.motionPaused === true) },
    play: { invoke: () => setMotionPaused(false), matches: snapshot => Boolean(snapshot && typeof snapshot === "object" && "motionPaused" in snapshot && snapshot.motionPaused === false) },
    close: { invoke: async (_value, stillCurrent) => { if (!await requestNavigation(() => { if (!stillCurrent()) throw new Error("Channel screen changed"); dialogRef.current?.close(); onClose(); })) throw new Error("Channel close declined"); }, matches: () => false, allowUnmount: true },
  });
  useInrAssistantLocalInterface("channel_cockpit_filter", { filter, selected: selected?.key ?? null }, {
    select: { invoke: async (value, stillCurrent) => { if (value !== "all" && value !== "connected" && value !== "configure") throw new Error("Channel filter unavailable"); if (!await requestNavigation(() => { if (!stillCurrent()) throw new Error("Channel screen changed"); setFilter(value); })) throw new Error("Channel filter declined"); }, matches: (snapshot, value) => Boolean(snapshot && typeof snapshot === "object" && "filter" in snapshot && snapshot.filter === value) },
  });

  // Only wrap presentation-level actions: their original destination and guards remain unchanged.
  const selectedItem = selected ? {
    ...selected,
    onConfigure: () => { closeDialog(); selected.onConfigure(); },
    onSpecialView: selected.onSpecialView ? () => { closeDialog(); selected.onSpecialView?.(); } : undefined,
    onCreate: selected.onCreate ? () => { closeDialog(); selected.onCreate?.(); } : undefined,
    viewAction: selected.viewAction ? {
      ...selected.viewAction,
      onClick: selected.viewAction.onClick ? () => { closeDialog(); selected.viewAction?.onClick?.(); } : undefined,
    } : undefined,
  } : null;

  return (
    <dialog
      ref={dialogRef}
      data-dashboard-channels-dialog="true"
      className={`${styles.dialog} ${motionPaused ? styles.motionPaused : ""}`}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); closeDialog(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeDialog();
      }}
    >
      <div className={styles.surface}>
        <div className={styles.ambient} aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
        <header className={styles.headerPanel}>
          <div className={styles.heading}>
            <span className={styles.headingIcon}><ChannelsIcon /></span>
            <h2 id={titleId}>{i18nT("mes_canaux_8cb37240")}<DashboardAssistantTrigger /></h2>
            <p id={descriptionId} className={styles.srOnly}>{i18nT("votre_ecosysteme_de_visibilite_selectionnez_une_a16599f1")}</p>
          </div>
          <div className={styles.headerInfo}>
            <span className={styles.connectionCount}><span aria-hidden="true" /><strong>{i18nT("value_connectes_d1e3af7a", { value0: connectedCount })}</strong><span className={styles.countTotal}>/ {totalCount}</span></span>
          <div className={styles.filters} role="group" aria-label={i18nT("filtrer_les_canaux_415bac44")}>
            {([{ value: "all", label: i18nT("tous_b97ae3b4") }, { value: "connected", label: i18nT("connectes_d8583f36") }, { value: "configure", label: i18nT("a_configurer_bde8227a") }] as const).map(({ value, label }) => (
              <button key={value} type="button" aria-pressed={filter === value} className={`${styles.filter} ${filter === value ? styles.filterActive : ""}`} onClick={() => { void requestNavigation(() => setFilter(value)); }}>
                {value !== "all" ? <span className={value === "connected" ? styles.greenDot : styles.amberDot} aria-hidden="true" /> : null}{label}
              </button>
            ))}
          </div>
          </div>
          <div className={styles.toolbarActions}>
            <button type="button" className={styles.motionButton} aria-pressed={motionPaused} onClick={() => setMotionPaused((paused) => !paused)} title={motionPaused ? i18nT("channels_resume_motion") : i18nT("channels_pause_motion")}>
              <svg viewBox="0 0 20 20" aria-hidden="true">{motionPaused ? <path d="m7 4 9 6-9 6Z" /> : <><path d="M6 4v12M14 4v12" /></>}</svg><span>{motionPaused ? i18nT("reprendre_1c56710b") : i18nT("pause_781961bc")}</span>
            </button>
            {onOpenHelp ? <button type="button" className={styles.helpButton} aria-label={i18nT("aide_sur_les_canaux_72b7439d")} onClick={onOpenHelp}>?</button> : null}
            <button ref={closeButtonRef} type="button" className={styles.close} onClick={closeDialog} aria-label={i18nT("fermer_les_canaux_44584981")}>{i18nT("fermer_5ab4ec64")}</button>
          </div>
        </header>
        <GoogleOAuthConsentBanner panel={selected?.key ?? null} errorsOnly />
        {selected?.key === "instagram" || selected?.key === "threads" ? <MetaOAuthCallbackNotice provider={selected.key} /> : null}

        <div ref={sceneRef} className={styles.scene} data-channel-count={visibleItems.length} style={{ "--center-size": `${sceneLayout.centerSize}px`, "--center-y": `${sceneLayout.centerY}px`, "--satellite-size": `${sceneLayout.satelliteSize}px` } as CSSProperties}>
          <div className={styles.nebula} aria-hidden="true" />
          <div className={styles.starfield} aria-hidden="true" />
          {selected ? (
            <div ref={selectedAreaRef} className={styles.selectedArea} tabIndex={-1} role="group" aria-label={`${selected.name} — ${selected.bubbleStatusText}`}>
              <div className={styles.selectedHalo} aria-hidden="true" />
              <div
                className={styles.selectedBubble}
                onPointerDown={event => {
                  swipeStart.current = null;
                  if (!window.matchMedia("(max-width: 1100px)").matches || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
                  if ((event.target as Element).closest("button,a,input,select,textarea,[role=button],[role=switch],[contenteditable=true]")) return;
                  swipeStart.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, at: event.timeStamp };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerUp={event => {
                  const start = swipeStart.current; swipeStart.current = null;
                  if (!start || start.pointerId !== event.pointerId) return;
                  const dx = event.clientX - start.x, dy = event.clientY - start.y;
                  if (event.timeStamp - start.at <= 900 && Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.35) selectAdjacentChannel(dx < 0 ? 1 : -1);
                }}
                onPointerCancel={() => { swipeStart.current = null; }}
                onLostPointerCapture={() => { swipeStart.current = null; }}
                data-tone={getChannelTone(selected)}
              >
                {/* The action closures access refs only when clicked, never while rendering this slot. */}
                {/* eslint-disable-next-line react-hooks/refs */}
                {renderSelected ? renderSelected(selectedItem!) : <DashboardFluxBubble key={selected.key} item={selectedItem!} />}
              </div>
              <button type="button" className={`${styles.channelArrow} ${styles.arrowPrevious}`} aria-label={i18nT("canal_precedent_e644dfdf")} disabled={filteredItems.length < 2} onClick={() => selectAdjacentChannel(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg></button>
              <button type="button" className={`${styles.channelArrow} ${styles.arrowNext}`} aria-label={i18nT("canal_suivant_d20db274")} disabled={filteredItems.length < 2} onClick={() => selectAdjacentChannel(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg></button>
              <span className={styles.srOnly} aria-live="polite" aria-atomic="true">{selected.name} — {selected.bubbleStatusText}</span>
            </div>
          ) : <div className={styles.empty}><ChannelsIcon /><h3>{filter === "configure" ? i18nT("tout_est_pret_a_rayonner_2efb4961") : i18nT("aucun_canal_dans_cette_vue_15a825ef")}</h3><p>{filter === "configure" ? i18nT("aucun_canal_disponible_ne_necessite_de_50b143d2") : i18nT("retrouvez_l_ensemble_de_vos_canaux_12f55a02")}</p><button type="button" onClick={() => setFilter("all")}>{i18nT("voir_tous_les_canaux_022069d0")}</button></div>}

          <nav className={styles.mobileChannelGrid} aria-label={i18nT("choisir_un_canal_a980bcb9")}>
            {visibleItems.map(item => <button type="button" key={item.key} data-channel-mini={item.key} disabled={isChannelComingSoon(item)} className={styles.mobileChannelButton} data-tone={getChannelTone(item)} aria-pressed={selected?.key === item.key} aria-label={`${item.name} — ${item.bubbleStatusText}`} title={item.name} onClick={() => { void requestNavigation(() => setSelectedKey(item.key)); }}>
              <Image src={item.logoSrc} alt="" width={32} height={32} unoptimized loading="eager" decoding="sync" />
              {isChannelComingSoon(item) ? <span className={styles.channelStatusText}>{item.bubbleStatusText}</span> : <span className={styles.miniStatus} aria-hidden="true" />}
            </button>)}
          </nav>
          <div className={styles.satellites} role="group" aria-label={i18nT("choisir_un_canal_a980bcb9")}>
            {satellites.map((item, index) => {
              const { x, y, size } = sceneLayout.slots[index % sceneLayout.slots.length];
              const tone = getChannelTone(item);
              return (
                <div key={item.key} className={styles.satellitePosition} style={{ "--bubble-x": `${x}px`, "--bubble-y": `${y}px`, "--bubble-size": `${size}px`, "--bubble-delay": `${index * -0.83}s`, "--bubble-duration": `${7 + index % 4}s`, "--bubble-hue": `${[194, 259, 202, 285, 216, 321][index % 6]}` } as CSSProperties}>
                  <button type="button" disabled={isChannelComingSoon(item)} className={`${styles.satellite} ${styles[tone]}`} onClick={() => {
                    void requestNavigation(() => {
                      setSelectedKey(item.key);
                      // The chosen satellite leaves the ring; retain a useful keyboard focus.
                      requestAnimationFrame(() => selectedAreaRef.current?.focus());
                    });
                  }} aria-label={isChannelComingSoon(item) ? `${item.name} — ${item.bubbleStatusText}` : i18nT("value_value_selectionner_ce_canal_5977eebe", { value0: item.name, value1: item.bubbleStatusText })} title={`${item.name} · ${item.bubbleStatusText}`}>
                    <span className={styles.satelliteStatus} aria-hidden="true" data-premium-lock={item.premiumLocked || undefined}>{item.premiumLocked && <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="7" width="10" height="7" rx="2" /><path d="M5 7V5a3 3 0 0 1 6 0v2" /></svg>}</span>
                    <span className={styles.channelLogoMedallion}><Image src={item.logoSrc} alt="" width={58} height={58} unoptimized loading="eager" decoding="sync" className={styles.channelLogo} /></span>
                    <span className={styles.channelName}>{item.name}</span>
                    <span className={styles.channelStatusText}>{item.bubbleStatusText}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </dialog>
  );
}
