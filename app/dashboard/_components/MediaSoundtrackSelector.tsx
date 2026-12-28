"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { MEDIA_SOUNDTRACK_NONE, type MediaSoundtrackOption } from "@/lib/mediaSoundtrackSelection";
import { useInrAssistantLocalInterface } from "../_hooks/useInrAssistantLocalInterface";
import SoundtrackExplorer, { useEpidemicSoundtracks, useSoundtrackPlayer } from "./SoundtrackExplorer";
import styles from "./MediaSoundtrackSelector.module.css";

type Props = { soundtrackId: string | null; soundtrackStartMs?: number; durationSeconds?: number; reelDurationSeconds?: number; onChange: (id: string | null, startMs?: number) => void; disabled?: boolean; scopeKey?: string; selectionLocked?: boolean; compact?: boolean; inline?: boolean; iconOnly?: boolean; channelLabel?: string; unavailableHint?: string; inactiveHint?: string; channelStyle?: CSSProperties; assistantUiScope?: "booster" | "scheduled" };
const ACTIVATION_EVENT = "inrcy:media-soundtrack-activate";
const CATALOGUE_TIMEOUT_MS = 10_000;

/** Controlled selection over the account's catalogue. Previewing never generates media. */
export default function MediaSoundtrackSelector({ soundtrackId, soundtrackStartMs = 0, durationSeconds, reelDurationSeconds, onChange, disabled = false, scopeKey = "", selectionLocked = false, compact = false, inline: embedded = false, iconOnly = false, channelLabel, unavailableHint, inactiveHint, channelStyle, assistantUiScope }: Props) {
  const t = useTranslations("booster");
  const commonT = useTranslations("common");
  const titleId = useId(), selectionId = useId();
  const [open, setOpen] = useState(false);
  const [showUnavailableHint, setShowUnavailableHint] = useState(false);
  const [localTracks, setTracks] = useState<MediaSoundtrackOption[]>([]);
  const { access, configure, selected: remoteSelected, metadata, remember, accepted } = useEpidemicSoundtracks(scopeKey, soundtrackId);
  const tracks = remoteSelected ? [...localTracks, remoteSelected] : localTracks;
  // Keep the compact channel control. Full search opens in the top layer, outside the clipped board.
  const inline = embedded && !access;
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [catalogueLoaded, setCatalogueLoaded] = useState<{ scopeKey: string; attempt: number } | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playbackActive, setPlaybackActive] = useState(false);
  const [activeChoice, setActiveChoice] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const { play, release } = useSoundtrackPlayer(audioRef);
  const playbackEpoch = useRef(0);
  const playingRef = useRef<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const loadedScopeRef = useRef<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLSpanElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef({ text: "", at: 0 });
  const stopPreview = useCallback(() => {
    playbackEpoch.current += 1;
    release();
    playingRef.current = null;
    const audio = audioRef.current;
    if (audio) { audio.pause(); audio.removeAttribute("src"); audio.load(); }
    setPlayingId(null);
    setPlaybackActive(false);
  }, [release, setPlayingId, setPlaybackActive]);
  const close = useCallback(() => { stopPreview(); setOpen(false); setShowUnavailableHint(false); }, [stopPreview]);
  const activate = () => window.dispatchEvent(new CustomEvent(ACTIVATION_EVENT, { detail: titleId }));

  useEffect(() => {
    const stopOtherInstance = (event: Event) => { if (event instanceof CustomEvent && event.detail !== titleId) close(); };
    window.addEventListener(ACTIVATION_EVENT, stopOtherInstance);
    return () => window.removeEventListener(ACTIVATION_EVENT, stopOtherInstance);
  }, [titleId, close]);

  useEffect(() => {
    stopPreview(); setOpen(false); setShowUnavailableHint(false); setTracks([]); setLoading(false); setLoadError(false); setPreviewError(false);
    loadedScopeRef.current = null;
    setCatalogueLoaded(null);
    const audio = audioRef.current;
    return () => {
      playingRef.current = null;
      if (audio) { audio.pause(); audio.removeAttribute("src"); audio.load(); }
    };
  }, [scopeKey, embedded, stopPreview]);

  useEffect(() => { stopPreview(); setPreviewError(false); }, [soundtrackId, soundtrackStartMs, durationSeconds, stopPreview]);
  useEffect(() => { if (disabled || unavailableHint) close(); }, [disabled, unavailableHint, close]);
  useEffect(() => { if (selectionLocked) stopPreview(); }, [selectionLocked, stopPreview]);

  useEffect(() => {
    if (!inline || !open) return;
    const dismiss = (event: PointerEvent) => { if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [inline, open]);

  useEffect(() => {
    if (!showUnavailableHint) return;
    const dismiss = (event: PointerEvent) => { if (event.target instanceof Node && !triggerRef.current?.parentElement?.contains(event.target)) setShowUnavailableHint(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); setShowUnavailableHint(false); } };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape, true); };
  }, [showUnavailableHint]);

  useEffect(() => {
    if ((!embedded && unavailableHint) || (!embedded && !open && (!soundtrackId || soundtrackId === MEDIA_SOUNDTRACK_NONE)) || loadedScopeRef.current === scopeKey) {
      setLoading(false);
      return;
    }
    controllerRef.current?.abort();
    const controller = new AbortController(); controllerRef.current = controller;
    let active = true;
    setLoading(true); setLoadError(false);
    const timeout = window.setTimeout(() => {
      if (!active || controllerRef.current !== controller) return;
      controller.abort(); controllerRef.current = null;
      setLoadError(true); setLoading(false);
    }, CATALOGUE_TIMEOUT_MS);
    void fetch("/api/booster/soundtracks", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error("catalogue_unavailable"); return response.json(); })
      .then(result => {
        if (!active || controller.signal.aborted || controllerRef.current !== controller) return;
        const options = configure(result);
        loadedScopeRef.current = scopeKey; setTracks(options); setCatalogueLoaded({ scopeKey, attempt: loadAttempt });
      })
      .catch(() => { if (active && !controller.signal.aborted && controllerRef.current === controller) setLoadError(true); })
      .finally(() => {
        window.clearTimeout(timeout);
        if (active && controllerRef.current === controller) { controllerRef.current = null; setLoading(false); }
      });
    return () => {
      active = false; window.clearTimeout(timeout); controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
      setLoading(false);
    };
  }, [open, soundtrackId, scopeKey, unavailableHint, embedded, loadAttempt, configure]);

  useEffect(() => {
    if (!open || inline) return;
    const dialog = dialogRef.current;
    const trigger = triggerRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); trigger?.focus({ preventScroll: true }); };
  }, [open, inline]);

  const choose = (id: string | null, startMs?: number) => {
    if (disabled || selectionLocked || unavailableHint) return;
    stopPreview();
    if (startMs) onChange(id, startMs);
    else onChange(id);
  };
  const preview = async (track: MediaSoundtrackOption, startMs = 0, clipSeconds?: number) => {
    if (disabled || selectionLocked || unavailableHint) return;
    if (playingRef.current === track.id && clipSeconds === undefined) { stopPreview(); return; }
    activate();
    stopPreview(); setPreviewError(false);
    const audio = audioRef.current;
    if (!audio) return;
    playingRef.current = track.id; setPlayingId(track.id);
    const epoch = playbackEpoch.current;
    const fail = () => { if (playbackEpoch.current === epoch) { stopPreview(); setPreviewError(true); } };
    const chosen = track.id === soundtrackId && clipSeconds === undefined && !!access;
    try { await play(track, stopPreview, fail, chosen ? soundtrackStartMs : startMs, chosen ? durationSeconds : clipSeconds); }
    catch { fail(); }
  };
  const selected = tracks.find(track => track.id === soundtrackId);
  const noMusic = soundtrackId === MEDIA_SOUNDTRACK_NONE;
  const savedSelectionLabel = metadata?.label || t(tracks.length > 0 && !loading && !loadError ? "publication_music_previous" : "publication_music_selected");
  const choices = [
    { id: null, label: t("publication_music_auto"), disabled: false },
    { id: MEDIA_SOUNDTRACK_NONE, label: t("publication_music_none"), disabled: false },
    ...(soundtrackId && !noMusic && !selected ? [{ id: soundtrackId, label: savedSelectionLabel, disabled: true }] : []),
    ...tracks.map(track => ({ id: track.id, label: track.label, disabled: false })),
  ];
  const selectedIndex = Math.max(0, choices.findIndex(choice => choice.id === soundtrackId));
  const selectedLabel = choices[selectedIndex].label;
  const listId = `${selectionId}-list`;
  const openInlineList = () => {
    searchRef.current = { text: "", at: 0 };
    setActiveChoice(selectedIndex);
    activate(); setOpen(true);
  };
  const pickChoice = (index: number) => {
    const choice = choices[index];
    if (disabled || selectionLocked || unavailableHint || loading || !choice || choice.disabled) return;
    choose(choice.id); setActiveChoice(index);
    if (inline) triggerRef.current?.focus({ preventScroll: true });
    else listRef.current?.focus({ preventScroll: true });
  };
  const moveChoice = (direction: number, edge?: "first" | "last") => {
    let next = edge === "first" ? 0 : edge === "last" ? choices.length - 1 : activeChoice;
    for (let step = 0; step < choices.length; step++) {
      if (!edge || step > 0) next = (next + direction + choices.length) % choices.length;
      if (!choices[next].disabled) { setActiveChoice(next); break; }
    }
  };
  const pickerKey = (event: ReactKeyboardEvent<HTMLUListElement | HTMLButtonElement>) => {
    if (inline && open && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); triggerRef.current?.focus({ preventScroll: true }); return; }
    if (disabled || selectionLocked || unavailableHint || loading) return;
    if (["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      if (inline && !open) { openInlineList(); if (event.key === "Home") moveChoice(1, "first"); if (event.key === "End") moveChoice(-1, "last"); return; }
      if (event.key === "Enter" || event.key === " ") { pickChoice(activeChoice); return; }
      moveChoice(event.key === "ArrowUp" || event.key === "End" ? -1 : 1, event.key === "Home" ? "first" : event.key === "End" ? "last" : undefined);
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const now = event.timeStamp, text = `${now - searchRef.current.at < 700 ? searchRef.current.text : ""}${event.key.toLocaleLowerCase()}`;
      searchRef.current = { text, at: now };
      const index = choices.findIndex(choice => !choice.disabled && choice.label.toLocaleLowerCase().startsWith(text));
      if (index >= 0) { if (inline && !open) { activate(); setOpen(true); } setActiveChoice(index); }
    }
  };
  useEffect(() => {
    if (!open || inline) return;
    searchRef.current = { text: "", at: 0 };
    setActiveChoice(selectedIndex);
  }, [open, selectedIndex, inline]);
  useEffect(() => {
    if (!open) return;
    const list = listRef.current, option = list?.children[activeChoice] as HTMLElement | undefined;
    if (!list || !option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }, [open, activeChoice]);
  const title = channelLabel ? `${t("publication_music_label")} · ${channelLabel}` : t("publication_music_title");
  const assistantChannel = scopeKey.split(":").at(-1), assistantSoundtrackReady = !disabled && !selectionLocked && !unavailableHint && !loading;
  useInrAssistantLocalInterface(assistantChannel === "instagram" ? "publication_soundtrack_instagram" : "publication_soundtrack_facebook", { open, showUnavailableHint, soundtrackId, playingId, playbackActive, loadAttempt, ready: catalogueLoaded?.scopeKey === scopeKey && catalogueLoaded.attempt === loadAttempt && !loading && !loadError, scopeKey, selectionLocked, disabled, available: !unavailableHint, catalogue: tracks.map(track => track.id) }, {
    ...(!disabled && !loading && !unavailableHint ? { open: { invoke: () => { if (inline) openInlineList(); else { activate(); setOpen(true); } }, matches: (snapshot: unknown) => !!snapshot && typeof snapshot === "object" && (snapshot as { open?: boolean }).open === true } } : {}),
    ...((open || showUnavailableHint) ? { close: { invoke: close, matches: (snapshot: unknown) => !!snapshot && typeof snapshot === "object" && (snapshot as { open?: boolean; showUnavailableHint?: boolean }).open === false && (snapshot as { showUnavailableHint?: boolean }).showUnavailableHint === false } } : {}),
    ...(assistantSoundtrackReady ? { select: {
      invoke: (value: string | null) => { const index = choices.findIndex(choice => choice.id === (value === "auto" ? null : value) && !choice.disabled); if (index < 0) throw new Error("soundtrack_choice_unavailable"); pickChoice(index); },
      matches: (snapshot: unknown, value: string | null) => !!snapshot && typeof snapshot === "object" && (snapshot as { soundtrackId?: string | null }).soundtrackId === (value === "auto" ? null : value),
    } } : {}),
    ...(assistantSoundtrackReady && selected ? { play: {
      invoke: async () => { if (playingRef.current !== selected.id) await preview(selected); if (audioRef.current?.paused !== false || playingRef.current !== selected.id) throw new Error("soundtrack_playback_unconfirmed"); },
      matches: (snapshot: unknown) => !!snapshot && typeof snapshot === "object" && (snapshot as { playingId?: string }).playingId === selected.id && (snapshot as { playbackActive?: boolean }).playbackActive === true,
    } } : {}),
    ...(playingId ? { stop: { invoke: stopPreview, matches: (snapshot: unknown) => !!snapshot && typeof snapshot === "object" && (snapshot as { playingId?: string | null }).playingId === null && (snapshot as { playbackActive?: boolean }).playbackActive === false } } : {}),
    ...(loadError && !disabled && !selectionLocked && !unavailableHint && (inline || open) ? { retry: {
      invoke: () => { loadedScopeRef.current = null; setLoadAttempt(attempt => attempt + 1); },
      matches: (snapshot: unknown) => !!snapshot && typeof snapshot === "object" && (snapshot as { loadAttempt?: number }).loadAttempt! > loadAttempt && (snapshot as { ready?: boolean }).ready === true,
    } } : {}),
  }, (assistantUiScope === "booster" || assistantUiScope === "scheduled") && ["facebook", "instagram"].includes(String(assistantChannel)));
  const loadFailure = loadError ? <span className={inline ? styles.inlineNotice : styles.loadNotice} role="alert">
    <span>{t("publication_music_unavailable")}</span>
    <button type="button" className={styles.retry} data-soundtrack-retry disabled={disabled || selectionLocked || Boolean(unavailableHint)}
      onClick={() => { loadedScopeRef.current = null; setLoadAttempt(attempt => attempt + 1); }}>{commonT("retry")}</button>
  </span> : null;
  const hintId = `${titleId}-unavailable`;
  const inactiveHintId = `${titleId}-inactive`;
  const soundtrackList = <ul ref={listRef} id={listId} role="listbox" aria-label={t("publication_music_label")} className={`${styles.trackList}${inline ? ` ${styles.inlineList}` : ""}`}
    tabIndex={disabled || selectionLocked || loading || unavailableHint ? -1 : 0} aria-disabled={disabled || selectionLocked || loading || Boolean(unavailableHint)}
    aria-activedescendant={`${selectionId}-choice-${activeChoice}`} onKeyDown={pickerKey}>
    {choices.map((choice, index) => <li key={choice.id || "auto"} id={`${selectionId}-choice-${index}`} role="option"
      aria-selected={soundtrackId === choice.id} aria-disabled={choice.disabled || undefined} data-active={activeChoice === index}
      onMouseDown={event => event.preventDefault()} onPointerMove={event => { if (event.pointerType === "mouse" && !choice.disabled) setActiveChoice(index); }}
      onClick={() => pickChoice(index)}>{choice.label}<span aria-hidden="true">{soundtrackId === choice.id ? "✓" : ""}</span></li>)}
  </ul>;
  const previewButton = <button type="button" className={styles.preview} disabled={disabled || selectionLocked || Boolean(unavailableHint) || loading || !selected}
    aria-label={selected ? t(playingId === selected.id ? "publication_music_stop_track" : "publication_music_preview_track", { name: selected.label }) : t(noMusic ? "publication_music_none_description" : "publication_music_preview_choose")}
    aria-pressed={Boolean(selected && playingId === selected.id)} onClick={() => { if (selected) void preview(selected); }}>{selected && playingId === selected.id ? "■" : "▶"}</button>;
  return <span ref={rootRef} className={`${styles.root}${embedded ? ` ${styles.inlineRoot}` : ""}`} style={embedded ? channelStyle : undefined} data-soundtrack-inline={embedded || undefined}
    onKeyDownCapture={event => { if (inline && open && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); triggerRef.current?.focus({ preventScroll: true }); } }}
    onBlurCapture={event => { if (inline && open && !(selectionLocked && !event.relatedTarget) && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onPointerEnter={event => { if (unavailableHint && event.pointerType !== "touch") setShowUnavailableHint(true); }}
    onPointerLeave={() => { if (document.activeElement !== triggerRef.current) setShowUnavailableHint(false); }}>
    {embedded ? <>
      <span className={styles.inlinePicker}>
        <button ref={triggerRef} id={selectionId} type="button" className={styles.inlineControl} role={inline ? "combobox" : undefined} aria-label={`${title} · ${selectedLabel}`} data-selected-soundtrack data-unavailable={Boolean(unavailableHint || inactiveHint)}
          disabled={disabled || loading} aria-disabled={disabled || loading || selectionLocked || Boolean(unavailableHint)} aria-busy={loading}
          aria-controls={inline && open ? listId : undefined} aria-expanded={open} aria-haspopup={inline ? "listbox" : "dialog"} aria-autocomplete={inline ? "none" : undefined}
          aria-activedescendant={inline && open ? `${selectionId}-choice-${activeChoice}` : undefined} aria-describedby={unavailableHint ? hintId : inactiveHint ? inactiveHintId : undefined}
          title={unavailableHint || inactiveHint || (selectionLocked ? t("publication_music_resume_locked") : `${title} · ${selectedLabel}`)}
          onFocus={() => { if (unavailableHint) setShowUnavailableHint(true); }} onBlur={event => { if (!rootRef.current?.contains(event.relatedTarget)) { if (inline) setOpen(false); setShowUnavailableHint(false); } }} onKeyDown={inline ? pickerKey : undefined}
          onClick={() => { if (disabled || loading || selectionLocked) return; if (unavailableHint) { setShowUnavailableHint(true); return; } if (open) setOpen(false); else openInlineList(); }}>
          <svg className={styles.inlineMusicIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M9 18V5l12-3v13M9 9l12-3"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="18" cy="15" rx="3" ry="2.5"/></svg>
          <span>{loading ? t("chargement_01cba1df") : selectedLabel}</span><svg className={styles.inlineChevron} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
        </button>
        {inline && open ? soundtrackList : null}
      </span>
      {previewButton}
      {loadFailure}
      {previewError ? <span className={styles.inlineNotice} role="alert">{t("publication_music_preview_unavailable")}</span> : null}
    </> : <button ref={triggerRef} type="button" className={styles.trigger} data-compact={compact} data-icon-only={iconOnly || undefined} data-unavailable={Boolean(unavailableHint || inactiveHint)} disabled={disabled} aria-disabled={disabled || Boolean(unavailableHint)}
      aria-label={`${title} · ${selectedLabel}`} title={unavailableHint || inactiveHint ? undefined : `${title} · ${selectedLabel}`} aria-describedby={unavailableHint ? hintId : undefined}
      aria-haspopup={unavailableHint ? undefined : "dialog"} aria-expanded={unavailableHint ? showUnavailableHint : open}
      onFocus={() => { if (unavailableHint) setShowUnavailableHint(true); }} onBlur={() => setShowUnavailableHint(false)}
      onClick={() => { if (disabled) return; if (unavailableHint) { setShowUnavailableHint(true); return; } activate(); setOpen(true); }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M9 18V5l12-3v13M9 9l12-3"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="18" cy="15" rx="3" ry="2.5"/></svg>
      <span className={compact || iconOnly ? styles.srOnly : undefined}>{t("publication_music_label")}</span><strong className={iconOnly ? styles.srOnly : undefined}>{selectedLabel}</strong>
    </button>}
    {unavailableHint ? <span id={hintId} role="tooltip" className={styles.unavailableHint} hidden={!showUnavailableHint}>{unavailableHint}</span> : null}
    {embedded && inactiveHint && !unavailableHint ? <span id={inactiveHintId} className={styles.srOnly}>{inactiveHint}</span> : null}
    <audio ref={audioRef} preload="none" onPlay={() => setPlaybackActive(true)} onPause={() => setPlaybackActive(false)} onEnded={stopPreview} onError={() => { if (playingRef.current?.startsWith("es-")) { stopPreview(); setPreviewError(true); } }} />
    {!inline && open && typeof document !== "undefined" ? createPortal(<dialog ref={dialogRef} className={styles.dialog} style={channelStyle} aria-labelledby={titleId} data-has-search={access ? "true" : undefined}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <header className={styles.header}><h2 id={titleId}>{title}</h2><button type="button" className={styles.close} onClick={close} aria-label={t("publication_music_close")}>×</button></header>
      <p className={styles.description}>{t("publication_music_scope")}</p>
      {inactiveHint ? <p className={styles.description} role="status">{inactiveHint}</p> : null}
      {selectionLocked ? <p className={styles.description} role="status">{t("publication_music_resume_locked")}</p> : null}
      {access ? <div className={styles.explorerPanel}>
        <SoundtrackExplorer key={scopeKey} access={access} localTracks={localTracks} selection={soundtrackId} selected={selected || metadata}
          startMs={soundtrackStartMs} durationSeconds={durationSeconds} reelDurationSeconds={reelDurationSeconds}
          disabled={disabled || selectionLocked || Boolean(unavailableHint)} playingId={playingId} onAccept={accepted}
          onPreview={preview} onStop={stopPreview} onSelect={(id, track, startMs) => {
            if (track && id?.startsWith("es-")) remember(track);
            choose(id, startMs);
          }} />
      </div> : <fieldset className={styles.options} disabled={disabled || selectionLocked || Boolean(unavailableHint)}>
        <legend className={styles.srOnly}>{t("publication_music_title")}</legend>
        <div className={styles.selection}>
          <div className={styles.picker}>
            <div className={styles.combobox} data-selected-soundtrack><span>{selectedLabel}</span></div>
            {soundtrackList}
          </div>
          {previewButton}
        </div>
        <p className={styles.trackDescription}>{selected?.description || t(noMusic ? "publication_music_none_description" : "publication_music_auto_description")}</p>
        {loading ? <p role="status">{t("publication_music_loading")}</p> : null}
        {loadFailure}
      </fieldset>}
      {previewError ? <p className={styles.error} role="alert">{t("publication_music_preview_unavailable")}</p> : null}
      <footer className={styles.footer}><button type="button" onClick={close}>{t("publication_music_done")}</button></footer>
    </dialog>, document.body) : null}
  </span>;
}
