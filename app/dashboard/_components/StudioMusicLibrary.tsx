"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useInrAssistantLocalInterface } from "../_hooks/useInrAssistantLocalInterface";
import { MEDIA_SOUNDTRACK_NONE, type MediaSoundtrackOption } from "@/lib/mediaSoundtrackSelection";
import SoundtrackExplorer, { useEpidemicSoundtracks, useSoundtrackPlayer } from "./SoundtrackExplorer";
import styles from "./StudioMusicLibrary.module.css";

type Props = {
  withMusic: boolean;
  soundtrackId: string | null;
  soundtrackStartMs?: number;
  durationSeconds: number;
  scopeKey: string;
  disabled: boolean;
  open: boolean;
  available: boolean;
  onOpen: () => void;
  onClose: () => void;
  renderDialog: (content: ReactNode) => ReactNode;
  onChange: (withMusic: boolean, soundtrackId: string | null, startMs?: number) => void;
};

/** Previewing a track never starts a video render. */
export default function StudioMusicLibrary({ withMusic, soundtrackId, soundtrackStartMs = 0, durationSeconds, scopeKey, disabled, open, available, onOpen, onClose, renderDialog, onChange }: Props) {
  const t = useTranslations("media");
  const musicT = useTranslations("booster");
  const commonT = useTranslations("common");
  const [localTracks, setTracks] = useState<MediaSoundtrackOption[]>([]);
  const { access, configure, selected, metadata, remember, accepted } = useEpidemicSoundtracks(scopeKey, soundtrackId);
  const tracks = selected ? [...localTracks, selected] : localTracks;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [playbackActive, setPlaybackActive] = useState(false);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const { play, release } = useSoundtrackPlayer(audioRef);
  const playbackEpoch = useRef(0);
  const stopPreview = useCallback(() => {
    playbackEpoch.current += 1;
    release();
    const audio = audioRef.current;
    if (audio) { audio.pause(); audio.removeAttribute("src"); audio.load(); }
    setPlayingId(null);
    setPlaybackActive(false);
  }, [release]);

  useEffect(() => {
    // Re-check the active subscription before exposing a previous session's controls.
    if (!open) { setLoadedScope(null); return; }
    const audio = audioRef.current;
    const controller = new AbortController();
    let active = true;
    setTracks([]); setLoading(true); setLoadError(false); setLoadedScope(null);
    const timeout = window.setTimeout(() => {
      if (!active) return;
      controller.abort(); setLoadError(true); setLoading(false);
    }, 10_000);
    void fetch("/api/booster/soundtracks", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error("catalogue_unavailable"); return response.json(); })
      .then(result => {
        if (!active || controller.signal.aborted) return;
        setTracks(configure(result)); setLoadedScope(scopeKey);
      })
      .catch(() => { if (active && !controller.signal.aborted) setLoadError(true); })
      .finally(() => { window.clearTimeout(timeout); if (active && !controller.signal.aborted) setLoading(false); });
    return () => {
      active = false; window.clearTimeout(timeout); controller.abort();
      // The dialog can clear the audio ref before passive cleanup runs.
      if (audio) { audio.pause(); audio.removeAttribute("src"); audio.load(); }
      stopPreview();
    };
  }, [scopeKey, attempt, open, stopPreview, configure]);

  useEffect(() => { stopPreview(); }, [disabled, withMusic, soundtrackId, soundtrackStartMs, durationSeconds, stopPreview]);

  const choose = (enabled: boolean, id: string | null, startMs = 0) => {
    if (disabled) return;
    stopPreview(); onChange(enabled, id, startMs);
  };
  const preview = async (track: MediaSoundtrackOption, startMs = 0, clipSeconds?: number) => {
    if (disabled) return;
    if (playingId === track.id && clipSeconds === undefined) { stopPreview(); return; }
    stopPreview(); setPreviewError(false);
    const audio = audioRef.current;
    if (!audio) return;
    const epoch = playbackEpoch.current;
    setPlayingId(track.id);
    const fail = () => { if (playbackEpoch.current === epoch) { stopPreview(); setPreviewError(true); } };
    const chosen = track.id === soundtrackId && clipSeconds === undefined && withMusic;
    try { await play(track, stopPreview, fail, chosen ? soundtrackStartMs : startMs, chosen ? durationSeconds : clipSeconds); if (playbackEpoch.current === epoch && !audio.paused) setPlaybackActive(true); }
    catch { fail(); }
  };
  const ready = loadedScope === scopeKey && !loading && !loadError;
  useInrAssistantLocalInterface("studio_video_music", { open, withMusic, soundtrackId, ready, catalogue: ready ? tracks.map(track => track.id) : [], playingId, playbackActive, scopeKey, loadAttempt: attempt }, {
    open: { invoke: () => { if (disabled || !available) throw new Error("studio_music_unavailable"); onOpen(); }, matches: snapshot => !!snapshot && typeof snapshot === "object" && (snapshot as { open?: boolean }).open === true },
    close: { invoke: () => { if (disabled) throw new Error("studio_music_busy"); stopPreview(); onClose(); }, matches: snapshot => !!snapshot && typeof snapshot === "object" && (snapshot as { open?: boolean }).open === false },
    select: {
      invoke: value => {
        if (disabled || !available || !open) throw new Error("studio_music_unavailable");
        if (value === "auto") choose(true, null);
        else if (value === "off") choose(false, null);
        else if (ready && tracks.some(track => track.id === value)) choose(true, value);
        else throw new Error("studio_music_choice_unavailable");
      },
      matches: (snapshot, value) => !!snapshot && typeof snapshot === "object" && (snapshot as { scopeKey?: string }).scopeKey === scopeKey &&
        (value === "off" ? (snapshot as { withMusic?: boolean }).withMusic === false : (snapshot as { withMusic?: boolean }).withMusic === true && (snapshot as { soundtrackId?: string | null }).soundtrackId === (value === "auto" ? null : value)),
    },
    play: {
      invoke: async value => {
        const selected = ready && tracks.find(track => track.id === (value ?? soundtrackId));
        if (!open || disabled || !available || !selected) throw new Error("studio_music_preview_unavailable");
        if (playingId !== selected.id) await preview(selected);
        if (audioRef.current?.paused !== false) throw new Error("studio_music_preview_unconfirmed");
      },
      matches: (snapshot, value) => !!snapshot && typeof snapshot === "object" && (snapshot as { scopeKey?: string }).scopeKey === scopeKey && (snapshot as { playingId?: string | null }).playingId === (value ?? soundtrackId) && (snapshot as { playbackActive?: boolean }).playbackActive === true,
    },
    stop: { invoke: stopPreview, matches: snapshot => !!snapshot && typeof snapshot === "object" && (snapshot as { playingId?: string | null }).playingId === null && (snapshot as { playbackActive?: boolean }).playbackActive === false },
    retry: { invoke: () => { if (!open || disabled || !loadError) throw new Error("studio_music_retry_unavailable"); setAttempt(value => value + 1); }, matches: snapshot => !!snapshot && typeof snapshot === "object" && (snapshot as { scopeKey?: string }).scopeKey === scopeKey && (snapshot as { loadAttempt?: number }).loadAttempt! > attempt && (snapshot as { ready?: boolean }).ready === true },
  }, available || open, disabled);

  if (!open) return null;
  return renderDialog(<div className={styles.library} data-studio-music-library>
    {ready && access ? <SoundtrackExplorer access={access} key={scopeKey} localTracks={localTracks}
      selection={withMusic ? soundtrackId : MEDIA_SOUNDTRACK_NONE} selected={metadata || localTracks.find(track => track.id === soundtrackId)}
      startMs={soundtrackStartMs} durationSeconds={durationSeconds}
      playingId={playingId} disabled={disabled} onAccept={accepted} onPreview={preview} onStop={stopPreview}
      onSelect={(id, track, startMs) => {
        if (track && id?.startsWith("es-")) remember(track);
        choose(id !== MEDIA_SOUNDTRACK_NONE, id === MEDIA_SOUNDTRACK_NONE ? null : id, startMs);
      }} /> : <>
    <div className={styles.defaults} role="group" aria-label={t("ai_generator_music_title")}>
      <button type="button" aria-pressed={withMusic && !soundtrackId} disabled={disabled} data-studio-music-auto onClick={() => choose(true, null)}>{musicT("publication_music_auto")}</button>
      <button type="button" aria-pressed={!withMusic} disabled={disabled} data-studio-music-off onClick={() => choose(false, null)}>{t("ai_generator_music_off")}</button>
    </div>
    {loading ? <p role="status">{musicT("publication_music_loading")}</p> : null}
    {loadError ? <div className={styles.notice} role="alert"><p>{musicT("publication_music_unavailable")}</p><button type="button" disabled={disabled} onClick={() => setAttempt(value => value + 1)}>{commonT("retry")}</button></div> : null}
    <ul className={styles.tracks} aria-label={t("ai_generator_music_title")}>
      {localTracks.map(track => <li key={track.id}>
        <button type="button" className={styles.choice} data-studio-music-track={track.id} aria-pressed={withMusic && soundtrackId === track.id} disabled={disabled} onClick={() => choose(true, track.id)}>
          <span>{track.label}</span><small>{track.description}</small>
        </button>
        <button type="button" className={styles.preview} data-studio-music-preview={track.id} disabled={disabled} aria-pressed={playingId === track.id}
          aria-label={musicT(playingId === track.id ? "publication_music_stop_track" : "publication_music_preview_track", { name: track.label })}
          onClick={() => void preview(track)}>{playingId === track.id ? "■" : "▶"}</button>
      </li>)}
    </ul>
    </>}
    {previewError ? <p className={styles.notice} role="alert">{musicT("publication_music_preview_unavailable")}</p> : null}
    <audio ref={audioRef} preload="none" onEnded={stopPreview} onError={() => { if (playingId) { stopPreview(); setPreviewError(true); } }} />
  </div>);
}
