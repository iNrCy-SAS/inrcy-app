"use client";

import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { MEDIA_SOUNDTRACK_NONE, isEpidemicSoundtrackId as remoteId, parseMediaSoundtrackOptions, type MediaSoundtrackOption } from "@/lib/mediaSoundtrackSelection";
import styles from "./SoundtrackExplorer.module.css";

type Track = MediaSoundtrackOption;
type Access = { mode: "trial" | "scale"; accepted: boolean; licenseUrl: string; licenseVersion?: string };
const endpoint = "/api/booster/soundtracks";
const deadline = 12_000;

function readAccess(payload: unknown): Access | null {
  if (!payload || typeof payload !== "object" || !("epidemic" in payload)) return null;
  const data = payload.epidemic as Partial<Access> | null;
  if (!data || (data.mode !== "trial" && data.mode !== "scale") || typeof data.accepted !== "boolean" ||
    typeof data.licenseUrl !== "string" || !/^https:\/\/(?:(?:www|developers)\.)?epidemicsound\.com\/policy\//.test(data.licenseUrl)) return null;
  const licenseVersion = typeof data.licenseVersion === "string" ? data.licenseVersion : undefined;
  if (data.mode === "scale" && !data.accepted && !licenseVersion) throw new Error("license_version_missing");
  return { mode: data.mode, accepted: data.accepted, licenseUrl: data.licenseUrl, licenseVersion };
}

async function request(query: string, signal: AbortSignal, licenseVersion?: string) {
  const response = await fetch(endpoint + query, {
    credentials: "same-origin", cache: "no-store", signal,
    ...(licenseVersion ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acceptEpidemic: true, licenseVersion }) } : {}),
  });
  if (!response.ok) throw new Error("soundtracks_unavailable");
  const payload = await response.json();
  if (payload?.ok !== true) throw new Error("soundtracks_invalid_response");
  return payload;
}

function checkStream(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.username || url.password || !/\.(?:epidemicsite|epidemicsound)\.com$/.test(url.hostname)) {
    throw new Error("soundtrack_bad_preview");
  }
}

/** Reuse the selector's audio element. Never cache or put signed HLS URLs into a draft. */
export function useSoundtrackPlayer(audioRef: RefObject<HTMLAudioElement | null>) {
  const current = useRef<AbortController | null>(null);
  const release = useCallback(() => { current.current?.abort(); current.current = null; }, []);
  useEffect(() => release, [release]);

  const play = async (track: Track, onEnd: () => void, onError: () => void) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!remoteId(track.id)) {
      audio.src = track.audioPreview;
      return audio.play();
    }
    release();
    const controller = new AbortController(), { signal } = controller;
    current.current = controller;
    const fail = () => { if (!signal.aborted) onError(); };
    const timeout = window.setTimeout(fail, 20_000);
    const limit = () => { if (audio.currentTime >= 24) onEnd(); };
    signal.addEventListener("abort", () => { window.clearTimeout(timeout); audio.removeEventListener("timeupdate", limit); }, { once: true });
    const native = audio.canPlayType("application/vnd.apple.mpegurl");
    const [response, module] = await Promise.all([
      fetch(track.audioPreview, { signal, credentials: "same-origin", cache: "no-store" }),
      native ? null : import("hls.js"),
    ]);
    if (!response.ok) throw new Error("soundtrack_no_preview");
    const { url } = await response.json();
    if (signal.aborted) return;
    checkStream(url);
    audio.addEventListener("timeupdate", limit);
    if (module) {
      const Hls = module.default;
      if (!Hls.isSupported()) throw new Error("soundtrack_hls_unsupported");
      const stream = new Hls({ enableWorker: false, maxBufferLength: 12, maxMaxBufferLength: 24,
        xhrSetup: (_, resource) => checkStream(resource) });
      signal.addEventListener("abort", () => stream.destroy(), { once: true });
      stream.on(Hls.Events.ERROR, (_, info) => { if (info.fatal) fail(); });
      stream.loadSource(url);
      stream.attachMedia(audio);
    } else audio.src = url;
    await audio.play();
    window.clearTimeout(timeout);
  };
  return { play, release };
}

/** Keep transient titles and playback URLs out of drafts. The server verifies each ID again at render time. */
export function useEpidemicSoundtracks(scope: string, id: string | null) {
  const [capability, setCapability] = useState<{ scope: string; access: Access | null } | null>(null);
  const [known, setKnown] = useState<{ scope: string; track: Track } | null>(null);
  const access = capability?.scope === scope ? capability.access : null;
  const canUse = access?.mode === "scale" && access.accepted;
  const selected = canUse && known?.scope === scope && known.track.id === id ? known.track : undefined;
  const configure = useCallback((payload: unknown) => {
    if (!payload || typeof payload !== "object" || !("ok" in payload) || payload.ok !== true ||
      !("soundtracks" in payload) || !Array.isArray(payload.soundtracks)) throw new Error("catalogue_invalid");
    const access = readAccess(payload);
    // Scale has its own search endpoint. Never expose a legacy local list, even to assistant controls.
    const local = access?.mode === "scale" ? [] : parseMediaSoundtrackOptions(payload);
    if (!local.length && access?.mode !== "scale") throw new Error("catalogue_empty");
    setCapability({ scope, access });
    return local;
  }, [scope]);
  const remember = useCallback((track: Track) => setKnown({ scope, track }), [scope]);
  const accepted = () => setCapability(current => current?.scope === scope && current.access
    ? { scope, access: { ...current.access, accepted: true } } : current);

  useEffect(() => {
    if (!canUse || !id || !remoteId(id) || selected) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), deadline);
    void request("?provider=epidemic&id=" + encodeURIComponent(id), controller.signal).then(result => {
      const match = parseMediaSoundtrackOptions(result).find(track => track.id === id);
      if (match && !controller.signal.aborted) remember(match);
    }).catch(() => { /* Preserve the draft ID and the existing previous-selection label. */ })
      .finally(() => window.clearTimeout(timer));
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [canUse, id, remember, selected]);

  return { access, selected, configure, remember, accepted };
}

type Props = {
  access: Access;
  localTracks: Track[];
  selection: string | null;
  selected?: Track;
  playingId: string | null;
  disabled: boolean;
  onAccept: () => void;
  onSelect: (id: string | null, track?: Track) => void;
  onPreview: (track: Track) => void;
  onStop: () => void;
};

const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export default function SoundtrackExplorer({ access, localTracks, selection, selected, playingId, disabled, onAccept, onSelect, onPreview, onStop }: Props) {
  const t = useTranslations("booster"), commonT = useTranslations("common");
  const [trialRemote, setTrialRemote] = useState(!selection || selection === MEDIA_SOUNDTRACK_NONE || remoteId(selection));
  const [query, setQuery] = useState("");
  const [mood, setMood] = useState("");
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [results, setResults] = useState<Track[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [accepting, setAccepting] = useState(false);
  const [consentFailed, setConsentFailed] = useState(false);
  const consent = useRef<AbortController | null>(null);
  const consentInfo = useId();
  const list = useRef<HTMLDivElement>(null);
  const term = mood || query.trim();
  const trial = access.mode === "trial";
  const remote = !trial || trialRemote;
  const noMusic = selection === MEDIA_SOUNDTRACK_NONE || (!trial && selection === null);
  const needsConsent = !access.accepted && !trial;
  const discover = remote && !needsConsent;
  const moods = [
    ["upbeat", t("music_upbeat")], ["relaxing", t("music_calm")], ["cinematic", t("music_cinema")],
    ["acoustic", t("music_acoustic")], ["electronic", t("music_electro")],
  ];

  useEffect(() => () => consent.current?.abort(), []);
  const accept = async () => {
    if (disabled || consent.current || !access.licenseVersion) return;
    const controller = new AbortController();
    consent.current = controller;
    setAccepting(true); setConsentFailed(false);
    const timeout = window.setTimeout(() => {
      controller.abort(); setAccepting(false); setConsentFailed(true); consent.current = null;
    }, deadline);
    controller.signal.addEventListener("abort", () => window.clearTimeout(timeout), { once: true });
    try {
      await request("", controller.signal, access.licenseVersion);
      if (!controller.signal.aborted) onAccept();
    } catch { if (!controller.signal.aborted) setConsentFailed(true); }
    finally {
      window.clearTimeout(timeout);
      if (consent.current === controller) { consent.current = null; setAccepting(false); }
    }
  };

  useEffect(() => {
    if (!discover) return;
    const controller = new AbortController();
    setLoading(true); setFailed(false);
    const timeout = window.setTimeout(() => {
      controller.abort(); setLoading(false); setFailed(true);
    }, deadline);
    const debounce = window.setTimeout(() => {
      const params = new URLSearchParams({ provider: "epidemic", q: term, offset: String(offset) });
      void request("?" + params, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        const tracks = parseMediaSoundtrackOptions(result).filter(track => remoteId(track.id));
        if (!Array.isArray(result.soundtracks) || (result.soundtracks.length && !tracks.length)) throw new Error("soundtracks_invalid_page");
        setResults(previous => {
          const seen = new Set(previous.map(track => track.id));
          return offset === 0 ? tracks : [...previous, ...tracks.filter(track => !seen.has(track.id))];
        });
        setNextOffset(Number.isSafeInteger(result.nextOffset) && result.nextOffset > offset ? result.nextOffset : null);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); })
        .finally(() => { window.clearTimeout(timeout); if (!controller.signal.aborted) setLoading(false); });
    }, offset === 0 && term && !mood ? 300 : 0);
    return () => { window.clearTimeout(timeout); window.clearTimeout(debounce); controller.abort(); };
  }, [discover, term, mood, offset, attempt]);

  const reset = (value: string, tag = "") => {
    onStop(); setOffset(0); setNextOffset(null); setResults([]); setFailed(false);
    setQuery(value); setMood(tag);
    if (list.current) list.current.scrollTop = 0;
  };
  const tracks = remote ? results : localTracks.filter(track => normalize(track.label + " " + track.description).includes(normalize(term)));
  const licenseLinks = <>
    <a target="_blank" rel="noopener noreferrer" href={access.licenseUrl}>{t("music_read_terms")} ↗</a>
    {!trial ? <a target="_blank" rel="noopener noreferrer" href="https://www.epidemicsound.com/policy/v2/privacy-policy/">{t("music_privacy")} ↗</a> : null}
  </>;

  return <section className={styles.explorer} data-soundtrack-explorer aria-label={t("publication_music_label")}>
    {selection && selection !== MEDIA_SOUNDTRACK_NONE ? <div className={styles.current} role="status">
      <strong>✓ {selected?.label || t("publication_music_previous")}</strong>
      {selected && remoteId(selected.id) ? <small>{selected.description} · Epidemic Sound</small> : null}
    </div> : null}
    <div className={styles.controls} data-scale={!trial || undefined}>
      {trial ? <button type="button" disabled={disabled} aria-pressed={selection === null} onClick={() => onSelect(null)}>{t("publication_music_auto")}</button>
        : <strong>Epidemic Sound</strong>}
      <button type="button" disabled={disabled} aria-pressed={noMusic} onClick={() => onSelect(MEDIA_SOUNDTRACK_NONE)}>{t("publication_music_none")}</button>
    </div>
    {trial ? <div className={styles.sources}>
      <button type="button" aria-pressed={remote} disabled={disabled} onClick={() => { if (!remote) { reset(""); setTrialRemote(true); } }}>Epidemic Sound</button>
      <button type="button" aria-pressed={!remote} disabled={disabled} onClick={() => { if (remote) { reset(""); setTrialRemote(false); } }}>iNrCy</button>
    </div> : null}
    {remote && trial ? <p className={styles.hint}>{t("music_trial")}</p> : null}
    {remote && needsConsent ? <div className={styles.consent}>
      <p id={consentInfo}>{t("music_usage")}</p>
      <div className={styles.credits}>{licenseLinks}</div>
      <button type="button" data-music-consent aria-describedby={consentInfo} disabled={disabled || accepting} onClick={() => void accept()}>{t("music_accept")}</button>
      {consentFailed ? <p role="alert">{t("music_accept_failed")}</p> : null}
    </div> : <>
      <label className={styles.search}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input type="search" autoComplete="off" disabled={disabled} maxLength={100}
          placeholder={t("music_search")} aria-label={t("music_search")} value={query}
          onChange={event => !mood && query.trim() === event.target.value.trim() ? setQuery(event.target.value) : reset(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      </label>
      {remote ? <div className={styles.moods}>
        {moods.map(([term, name]) => <button key={term} type="button" disabled={disabled}
          aria-pressed={mood === term} onClick={() => reset("", mood === term ? "" : term)}>{name}</button>)}
      </div> : null}
      <div className={styles.results} ref={list} aria-busy={remote && loading}>
        <ul>
          {tracks.map(track => <li key={track.id} data-track={track.id} data-chosen={selection === track.id}>
            <button type="button" disabled={disabled} className={styles.play} aria-pressed={playingId === track.id}
              aria-label={t(playingId === track.id ? "publication_music_stop_track" : "publication_music_preview_track", { name: track.label })}
              onClick={() => onPreview(track)}>
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">{playingId === track.id
                ? <rect x="4" y="4" width="12" height="12" rx="2" /> : <path d="M5 3 17 10 5 17Z" />}</svg>
            </button>
            <span className={styles.info}><strong>{track.label}</strong><small>{track.description}</small></span>
            {remote && trial ? null : <button type="button" className={styles.pick}
              aria-label={t("music_choose", { name: track.label })} aria-pressed={selection === track.id} disabled={disabled}
              onClick={() => onSelect(track.id, track)}>{selection === track.id ? "✓" : "+"}</button>}
          </li>)}
        </ul>
        {remote && failed ? <div role="alert" className={styles.status}>{t(trial ? "music_unavailable" : "music_scale_unavailable")}
          <button type="button" disabled={disabled} onClick={() => setAttempt(value => value + 1)}>{commonT("retry")}</button>
        </div> : remote && loading ? <p role="status" className={styles.status}>{t("publication_music_loading")}</p>
          : remote && nextOffset !== null ? <button className={styles.more} type="button" disabled={disabled}
            onClick={() => setOffset(nextOffset)}>{t("music_more")}</button>
            : !tracks.length ? <p role="status" className={styles.status}>{t("music_empty")}</p> : null}
      </div>
    </>}
    {remote ? <div className={styles.credits}>
      <a target="_blank" rel="noopener noreferrer" href="https://www.epidemicsound.com/">Epidemic Sound ↗</a>
      {!needsConsent ? licenseLinks : null}
    </div> : null}
  </section>;
}
