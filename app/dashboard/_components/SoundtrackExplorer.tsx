"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { MEDIA_SOUNDTRACK_NONE, isEpidemicSoundtrackId as remoteId, parseEpidemicSoundtrackMetadata, parseMediaSoundtrackOptions, type MediaSoundtrackMetadata as Metadata, type MediaSoundtrackOption as Track } from "@/lib/mediaSoundtrackSelection";
import styles from "./SoundtrackExplorer.module.css";

type Access = { mode: "locked" } | { mode: "trial" | "scale"; accepted: boolean; licenseUrl: string; licenseVersion?: string };
const endpoint = "/api/booster/soundtracks";
const deadline = 12_000;
const maxPassageSeconds = 30;

function passageDuration(seconds: number | undefined, track: Track) {
  return seconds && seconds > 0 ? Math.min(seconds, maxPassageSeconds) : track.durationSeconds;
}

function playable(track: Metadata): track is Track {
  return "audioPreview" in track && typeof track.audioPreview === "string";
}

function remoteTracks(payload: unknown, metadataOnly: boolean) {
  return metadataOnly ? parseEpidemicSoundtrackMetadata(payload) : parseMediaSoundtrackOptions(payload).filter(track => remoteId(track.id));
}

function readAccess(payload: unknown): Access | null {
  if (!payload || typeof payload !== "object" || !("epidemic" in payload)) return null;
  const data = payload.epidemic as Partial<Access> | null;
  if (data?.mode === "locked") return { mode: "locked" };
  if (!data || (data.mode !== "trial" && data.mode !== "scale") || typeof data.accepted !== "boolean" ||
    typeof data.licenseUrl !== "string" || !/^https:\/\/(?:(?:www|developers)\.)?epidemicsound\.com\/policy\//.test(data.licenseUrl)) return null;
  const licenseVersion = typeof data.licenseVersion === "string" ? data.licenseVersion : undefined;
  if (data.mode === "scale" && !data.accepted && !licenseVersion) return null;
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

  const play = async (track: Track, onEnd: () => void, onError: () => void, startMs = 0, clipSeconds?: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    release();
    const controller = new AbortController(), { signal } = controller;
    current.current = controller;
    const fail = () => { if (!signal.aborted) onError(); };
    const timeout = window.setTimeout(fail, 20_000);
    const start = startMs / 1000, end = start + passageDuration(clipSeconds, track);
    const source = track.sourceSeconds ?? track.durationSeconds;
    let previous = 0, elapsedLoops = 0;
    const seek = () => { if (start) audio.currentTime = start; };
    const limit = () => {
      if (signal.aborted || audio.seeking) return;
      const position = audio.currentTime;
      if (audio.loop && previous > position + 0.1) elapsedLoops += Number.isFinite(audio.duration) ? audio.duration : source;
      previous = position;
      if (position + elapsedLoops >= end) onEnd();
    };
    const attach = () => {
      audio.loop = clipSeconds !== undefined && end > source;
      audio.addEventListener("loadedmetadata", seek, { once: true });
      audio.addEventListener("timeupdate", limit);
      const ticker = clipSeconds ? window.setInterval(limit, 40) : undefined;
      signal.addEventListener("abort", () => {
        audio.loop = false;
        window.clearInterval(ticker);
        audio.removeEventListener("timeupdate", limit);
        audio.removeEventListener("loadedmetadata", seek);
      }, { once: true });
    };
    signal.addEventListener("abort", () => window.clearTimeout(timeout), { once: true });
    if (!remoteId(track.id)) {
      attach();
      audio.src = track.audioPreview;
      await audio.play();
      window.clearTimeout(timeout);
      return;
    }
    const native = audio.canPlayType("application/vnd.apple.mpegurl");
    const [response, module] = await Promise.all([
      fetch(track.audioPreview, { signal, credentials: "same-origin", cache: "no-store" }),
      native ? null : import("hls.js"),
    ]);
    if (!response.ok) throw new Error("soundtrack_no_preview");
    const { url } = await response.json();
    if (signal.aborted) return;
    checkStream(url);
    attach();
    if (module) {
      const Hls = module.default;
      if (!Hls.isSupported()) throw new Error("soundtrack_hls_unsupported");
      const stream = new Hls({ enableWorker: false, startPosition: start, maxBufferLength: 12, maxMaxBufferLength: 24,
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
  const [known, setKnown] = useState<{ scope: string; track: Metadata } | null>(null);
  const access = capability?.scope === scope ? capability.access : null;
  const canUse = access?.mode === "scale" && access.accepted;
  const canBrowse = access?.mode === "scale" || access?.mode === "locked";
  const metadata = canBrowse && known?.scope === scope && known.track.id === id && playable(known.track) === canUse
    ? known.track : undefined;
  const selected = canUse && metadata && playable(metadata) ? metadata : undefined;
  const configure = useCallback((payload: unknown) => {
    const local = parseMediaSoundtrackOptions(payload).filter(track => !remoteId(track.id));
    if (!local.length) throw new Error("catalogue_empty");
    setCapability({ scope, access: readAccess(payload) });
    return local;
  }, [scope]);
  const remember = useCallback((track: Metadata) => setKnown({ scope, track }), [scope]);
  const accepted = () => setCapability(current => current?.scope === scope && current.access?.mode === "scale"
    ? { scope, access: { ...current.access, accepted: true } } : current);

  useEffect(() => {
    if (!canBrowse || !id || !remoteId(id) || metadata) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), deadline);
    void request("?provider=epidemic&id=" + encodeURIComponent(id), controller.signal).then(result => {
      const match = remoteTracks(result, !canUse).find(track => track.id === id);
      if (match && !controller.signal.aborted) remember(match);
    }).catch(() => { /* Preserve the draft ID and the existing previous-selection label. */ })
      .finally(() => window.clearTimeout(timer));
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [canBrowse, canUse, id, metadata, remember]);

  return { access, selected, metadata, configure, remember, accepted };
}

type Props = {
  access: Access;
  localTracks: Track[];
  selection: string | null;
  selected?: Metadata;
  startMs?: number;
  durationSeconds?: number;
  reelDurationSeconds?: number;
  playingId: string | null;
  disabled: boolean;
  onAccept: () => void;
  onSelect: (id: string | null, track?: Track, startMs?: number) => void;
  onPreview: (track: Track, startMs?: number, clipSeconds?: number) => void;
  onStop: () => void;
};

const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

type MusicTag = { id: string; name: string };
const styleKey = (text: string) => normalize(text).replace(/[\s&./’-]+/g, "");
const styleAliases = new Map([
  ...["oriental", "orientale", "orientales", "orientaux", "moyenorient", "middleeast", "middleeastern"].map(word => [word, "middle-east"] as const),
  ["classique", "classical"], ["electro", "electronic"], ["electronique", "electronic"],
  ["acoustique", "acoustic"], ["latino", "latin"], ["latine", "latin"], ["danse", "dance"],
  ["musiquesdumonde", "world-fusion"], ["dumonde", "world-fusion"],
]);

function LockIcon() {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
    <rect x="3.5" y="8.5" width="13" height="9.5" rx="2.3" /><path d="M6 8V6a4 4 0 0 1 8 0v2m-4 4v2"/>
  </svg>;
}

function clock(ms: number, precision = true) {
  const tenths = Math.round(ms / 100);
  const pad = (n: number) => String(n).padStart(2, "0");
  return pad(Math.floor(tenths / 600)) + ":" + pad(Math.floor(tenths / 10) % 60) + (precision ? "." + tenths % 10 : "");
}

function parseClock(value: string) {
  const match = /^(?:(\d{1,4}):([0-5]?\d)|(\d{1,5}))(?:[.,](\d))?$/.exec(value.trim());
  if (!match) return null;
  const seconds = Number(match[1] || 0) * 60 + Number(match[2] ?? match[3]);
  return seconds * 1000 + Number(match[4] || 0) * 100;
}

function PassageTime({ label, value, disabled, onCommit, hint, edge }: {
  label: string; value: number; disabled: boolean; onCommit: (ms: number) => void; hint: string; edge: "start" | "end";
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <label className={styles.timeField} data-edge={edge}>
    <span>{label}</span>
    <input type="text" inputMode="decimal" dir="ltr" autoComplete="off" spellCheck={false} aria-describedby={hint}
      disabled={disabled} value={draft ?? clock(value)} maxLength={9}
      onFocus={event => event.currentTarget.select()}
      onChange={event => setDraft(event.currentTarget.value)}
      onBlur={() => {
        if (draft === null) return;
        const ms = parseClock(draft);
        setDraft(null);
        if (ms !== null && ms !== value) onCommit(ms);
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && draft !== null) {
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
        } else if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }} />
  </label>;
}

function Passage({ track, sourceMs, startMs, durationSeconds, reelDurationSeconds, playingId, disabled, onSelect, onPreview, onStop }:
  Pick<Props, "reelDurationSeconds" | "playingId" | "disabled" | "onSelect" | "onPreview" | "onStop"> &
  { track: Track; sourceMs: number; startMs: number; durationSeconds: number }) {
  const t = useTranslations("booster");
  const [peaks, setPeaks] = useState<number[]>([]);
  const [drag, setDrag] = useState<number | null>(null);
  const anchor = useRef<{ pointer: number; x: number; start: number; msPerPixel: number } | null>(null);
  const startSlider = useRef<HTMLInputElement>(null);
  const endSlider = useRef<HTMLInputElement>(null);
  const hint = useId();
  const playing = track.id === playingId;
  // Only the offset is persisted. Each handle moves the same media-sized window.
  const clip = Math.round(durationSeconds * 1000);
  const max = Math.max(0, Math.ceil(sourceMs / 100) * 100 - 100);
  const position = drag ?? Math.min(startMs, max);
  const end = position + clip;
  const wraps = end > sourceMs;
  const endOnTrack = wraps ? end % sourceMs : end;
  const range = clock(position) + " → " + clock(endOnTrack);
  const locked = disabled || max === 0;
  // Extend the ruler into a new loop instead of placing the end to the left of the start.
  const span = clip >= sourceMs ? clip + max : Math.max(sourceMs, end);
  const percent = (ms: number) => (100 * ms / span) + "%";
  const constrain = (ms: number) => Math.min(max, Math.max(0, Math.round(ms / 100) * 100));
  const cancelDrag = () => { anchor.current = null; setDrag(null); };
  const commit = (ms: number) => {
    cancelDrag();
    const next = constrain(ms);
    if (!locked && next !== startMs) {
      if (playingId) onStop();
      onSelect(track.id, track, next);
    }
  };
  const moveEnd = (ms: number) => {
    const target = Math.min(sourceMs, ms) - clip;
    commit((target % sourceMs + sourceMs) % sourceMs);
  };
  const pointerStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (locked || !event.isPrimary || event.button !== 0 || anchor.current) return;
    event.preventDefault();
    const rail = event.currentTarget;
    const rect = rail.getBoundingClientRect();
    const scale = span / rect.width;
    const target = (event.clientX - rect.left) * scale;
    const distanceStart = Math.abs(target - position);
    const distanceEnd = Math.abs(target - end);
    const nearHandle = Math.min(distanceStart, distanceEnd) <= 12 * scale;
    const onSelection = nearHandle || (target >= position && target <= end);
    const grabEnd = nearHandle && (Math.max(distanceStart, distanceEnd) <= 12 * scale
      ? event.clientY > rect.top + rect.height / 2 : distanceEnd < distanceStart);
    (grabEnd ? endSlider : startSlider).current?.focus({ preventScroll: true });
    rail.setPointerCapture(event.pointerId);
    if (playingId) onStop();
    const start = onSelection ? position : constrain(target);
    anchor.current = { pointer: event.pointerId, x: event.clientX, start, msPerPixel: scale };
    setDrag(start);
  };
  const movePointer = (event: React.PointerEvent<HTMLDivElement>, done: boolean) => {
    const point = anchor.current;
    if (point?.pointer !== event.pointerId) return;
    const next = constrain(point.start + (event.clientX - point.x) * point.msPerPixel);
    if (done) commit(next);
    else setDrag(next);
  };
  useEffect(() => {
    const controller = new AbortController();
    void fetch(track.audioPreview + "&peaks=1", { signal: controller.signal, credentials: "same-origin" })
      .then(response => response.ok ? response.json() : null)
      .then(result => {
        const values: unknown = result?.peaks;
        if (controller.signal.aborted || !Array.isArray(values) || !values.length || values.length > 200 ||
            !values.every(v => Number.isInteger(v) && v >= 0 && v <= 128)) return;
        const peak = Math.max(1, ...values);
        setPeaks(values.map(v => Math.max(4, 90 * v / peak)));
      }).catch(() => { /* Keep the time ruler usable independently of the waveform. */ });
    return () => controller.abort();
  }, [track.audioPreview]);
  return <div className={styles.passage} data-passage>
      <button type="button" className={styles.listen} aria-pressed={playing} disabled={disabled}
        aria-label={t(playing ? "music_passage_stop" : "music_passage_play")}
        onClick={() => playing ? onStop() : onPreview(track, position, durationSeconds)}>
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">{playing
          ? <rect x="4" y="4" width="12" height="12" rx="2" /> : <path d="M5 3 17 10 5 17Z" />}</svg>
      </button>
    <div className={styles.transport}>
      <div className={styles.trackName} role="status">
        <strong>{track.label}</strong>
        <small>{track.description}{remoteId(track.id) ? " · Epidemic Sound" : ""}</small>
      </div>
      <div className={styles.timing}>
        <small className={styles.duration}>{reelDurationSeconds && reelDurationSeconds < durationSeconds
          ? t("music_passage_both", { reel: reelDurationSeconds, story: durationSeconds })
          : <>{t("music_passage")} · {durationSeconds} s</>}{wraps ? " · " + t("music_passage_loop") : ""}</small>
        <div className={styles.bounds} dir="ltr">
          <PassageTime edge="start" label={t("debut_f0955314")} value={position} disabled={locked} onCommit={commit} hint={hint} />
          <span aria-hidden="true">→</span>
          <PassageTime edge="end" label={t("fin_4251065f")} value={endOnTrack} disabled={locked} onCommit={moveEnd} hint={hint} />
          <small> / {clock(sourceMs, false)}</small>
        </div>
      </div>
    </div>
    <div className={styles.wave} dir="ltr" title={t("music_passage_hint")}>
      <div className={styles.rail}
        onPointerDown={pointerStart} onPointerMove={event => movePointer(event, false)}
        onPointerUp={event => movePointer(event, true)} onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}>
        {peaks.length ? <svg viewBox="0 0 800 100" preserveAspectRatio="none" aria-hidden="true"
          style={{ width: percent(sourceMs) }}>
          {peaks.map((height, i) => <rect key={i} x={i * 800 / peaks.length} y={50 - height / 2}
            width={560 / peaks.length} height={height} rx="1.4" />)}
        </svg> : null}
        {span > sourceMs ? <span className={styles.wrap} style={{ left: percent(sourceMs) }} /> : null}
        <span className={styles.window} style={{ left: percent(position), width: percent(clip) }} />
        <input ref={startSlider} type="range" min={0} max={max} step={100} value={position} disabled={locked}
          aria-label={t("music_passage_start")} aria-valuetext={range} aria-describedby={hint}
          onChange={event => commit(event.currentTarget.valueAsNumber)} />
        <span className={styles.marker} data-edge="start" style={{ left: percent(position) }} />
        <input ref={endSlider} type="range" min={clip} max={max + clip} step={100} value={end} disabled={locked}
          aria-label={t("music_passage_end")} aria-valuetext={clock(endOnTrack)} aria-describedby={hint}
          onChange={event => commit(event.currentTarget.valueAsNumber - clip)} />
        <span className={styles.marker} data-edge="end" style={{ left: percent(end) }} />
      </div>
      <small id={hint} hidden>{t("music_passage_hint")}</small>
    </div>
  </div>;
}

export default function SoundtrackExplorer({ access, localTracks, selection, selected, startMs = 0, durationSeconds, reelDurationSeconds, playingId, disabled, onAccept, onSelect, onPreview, onStop }: Props) {
  const t = useTranslations("booster"), commonT = useTranslations("common");
  const locked = access.mode === "locked";
  // The account determines the opening tab. Browsing never changes a saved choice.
  const [remote, setRemote] = useState(!locked);
  const sourceId = useId();
  const localTab = useRef<HTMLButtonElement>(null);
  const catalogueTab = useRef<HTMLButtonElement>(null);
  const activeTab = sourceId + (remote ? "-catalogue" : "-inrcy");
  const [query, setQuery] = useState("");
  const [mood, setMood] = useState("");
  const [genre, setGenre] = useState("");
  const [catalogue, setCatalogue] = useState<MusicTag[]>([]);
  const [moods, setMoods] = useState<MusicTag[]>([]);
  const [tempo, setTempo] = useState("");
  const [vocals, setVocals] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const requestedGenres = useRef(false);
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [results, setResults] = useState<Metadata[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [accepting, setAccepting] = useState(false);
  const [consentFailed, setConsentFailed] = useState(false);
  const consent = useRef<AbortController | null>(null);
  const consentInfo = useId(), consentPanel = useId();
  const [showConsent, setShowConsent] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const term = query.trim();
  const genres = useMemo(() => {
    const names = new Map(catalogue.map(item => [item.id, item.name]));
    if (!names.size) {
      for (const name of ["Pop", "Jazz", "Rock", "Hip Hop", "Funk", "Soul", "Country", "Beats", "House", "Techno", "Blues", "Ambient"]) {
        names.set(name.toLowerCase().replace(" ", "-"), name);
      }
    }
    names.set("middle-east", t("music_genre_oriental"));
    names.set("world-fusion", t("music_genre_world"));
    names.set("classical", t("music_genre_classical"));
    names.set("latin", t("music_genre_latin"));
    names.set("electronic", t("music_genre_electronic"));
    names.set("acoustic", t("music_genre_acoustic"));
    names.set("dance", t("music_genre_dance"));
    return [...names].map(([id, name]) => ({ id, name, key: styleKey(name), slug: styleKey(id) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [catalogue, t]);
  const key = styleKey(term.replace(/^(?:musiques?|sons?)\s+/i, ""));
  const alias = !genre ? styleAliases.get(key) : undefined;
  const activeGenre = alias || genre;
  const matches = !activeGenre && key.length >= 2
    ? genres.filter(item => item.key.includes(key) || item.slug.includes(key))
      .sort((a, b) => Number(b.key.startsWith(key)) - Number(a.key.startsWith(key))).slice(0, 4)
    : [];
  const trial = access.mode === "trial";
  const needsConsent = access.mode === "scale" && !access.accepted;
  const metadataOnly = locked || needsConsent;
  const count = [activeGenre, mood, tempo, vocals].filter(Boolean).length;
  const moodOptions = useMemo(() => moods.map(({ id, name }) => {
    const key = "music_mood_" + id;
    return [id, typeof t.has === "function" && t.has(key) ? t(key) : name];
  }).sort((a, b) => a[1].localeCompare(b[1])), [moods, t]);
  const filters = [
    { title: t("music_filter_mood"), value: mood, update: setMood, options: [
      ["", t("music_filter_all_moods")], ...moodOptions,
    ] },
    { title: t("music_filter_tempo"), value: tempo, update: setTempo, options: [
      ["", t("music_filter_all_tempos")], ["slow", t("music_filter_slow")], ["medium", t("music_filter_medium")], ["fast", t("music_filter_fast")],
    ] },
    { title: t("music_filter_vocals"), value: vocals, update: setVocals, options: [
      ["", t("music_filter_all_vocals")], ["NONE", t("music_filter_instrumental")], ["LEAD", t("music_filter_lead")], ["PRESENCE", t("music_filter_presence")],
    ] },
  ];

  const clearResults = () => {
    setOffset(0); setNextOffset(null); setResults([]); setFailed(false);
    if (list.current) list.current.scrollTop = 0;
  };
  useEffect(() => () => consent.current?.abort(), []);
  const accept = async () => {
    if (!needsConsent || disabled || consent.current || !access.licenseVersion) return;
    const controller = new AbortController();
    consent.current = controller;
    setAccepting(true); setConsentFailed(false);
    const timeout = window.setTimeout(() => {
      controller.abort(); setAccepting(false); setConsentFailed(true); consent.current = null;
    }, deadline);
    controller.signal.addEventListener("abort", () => window.clearTimeout(timeout), { once: true });
    try {
      await request("", controller.signal, access.licenseVersion);
      if (!controller.signal.aborted) {
        // Request playable results for the same search only after the server records consent.
        clearResults();
        onAccept();
      }
    } catch { if (!controller.signal.aborted) setConsentFailed(true); }
    finally {
      window.clearTimeout(timeout);
      if (consent.current === controller) { consent.current = null; setAccepting(false); }
    }
  };

  useEffect(() => {
    if (!remote) return;
    const controller = new AbortController();
    setLoading(true); setFailed(false);
    const timeout = window.setTimeout(() => {
      controller.abort(); setLoading(false); setFailed(true);
    }, deadline);
    const debounce = window.setTimeout(() => {
      const params = new URLSearchParams({ provider: "epidemic", q: alias ? "" : term, offset: String(offset) });
      if (activeGenre) params.set("genre", activeGenre);
      if (mood) params.set("mood", mood);
      if (tempo) params.set("tempo", tempo);
      if (vocals) params.set("vocals", vocals);
      if (!requestedGenres.current) params.set("includeGenres", "1");
      void request("?" + params, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        if (Array.isArray(result.moods) && result.moods.length) setMoods(result.moods);
        if (Array.isArray(result.genres) && result.genres.length) {
          setCatalogue(result.genres);
          requestedGenres.current = true;
        }
        const tracks = remoteTracks(result, metadataOnly);
        if (!Array.isArray(result.soundtracks) || (result.soundtracks.length && !tracks.length)) throw new Error("soundtracks_invalid_page");
        setResults(previous => {
          const seen = new Set(previous.map(track => track.id));
          return offset === 0 ? tracks : [...previous, ...tracks.filter(track => !seen.has(track.id))];
        });
        setNextOffset(Number.isSafeInteger(result.nextOffset) && result.nextOffset > offset ? result.nextOffset : null);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); })
        .finally(() => { window.clearTimeout(timeout); if (!controller.signal.aborted) setLoading(false); });
    }, offset === 0 && term ? 300 : 0);
    return () => { window.clearTimeout(timeout); window.clearTimeout(debounce); controller.abort(); };
  }, [remote, metadataOnly, term, mood, tempo, vocals, offset, attempt, activeGenre, alias]);

  const reset = (value: string) => {
    onStop(); clearResults();
    setQuery(value);
  };
  const resetFilters = () => {
    reset("");
    setGenre(""); setMood(""); setTempo(""); setVocals("");
  };
  const chooseGenre = (next: string) => {
    const matched = genres.find(item => item.id === next);
    const fromSearch = alias || (key && (matched?.key.includes(key) || matched?.slug.includes(key)));
    reset(fromSearch ? "" : query);
    setGenre(next);
  };
  const switchSource = (next: boolean) => {
    if (disabled || accepting || next === remote) return;
    resetFilters();
    setFiltersOpen(false);
    setShowConsent(false);
    setConsentFailed(false);
    setRemote(next);
  };
  const tracks = remote ? results : localTracks.filter(track => normalize(track.label + " " + track.description).includes(normalize(term)));
  const licenseLinks = locked ? null : <>
    <a target="_blank" rel="noopener noreferrer" href={access.licenseUrl}>{t("music_read_terms")} ↗</a>
    {!trial ? <a target="_blank" rel="noopener noreferrer" href="https://www.epidemicsound.com/policy/v2/privacy-policy/">{t("music_privacy")} ↗</a> : null}
  </>;

  const active = selected && selected.id === selection && playable(selected) &&
    (!remoteId(selected.id) || (access.mode === "scale" && access.accepted)) ? selected : null;
  const seconds = active && (remoteId(active.id) ? active.sourceSeconds : active.durationSeconds);
  return <section className={styles.explorer} data-soundtrack-explorer aria-label={t("publication_music_label")}>
    <div className={styles.sources} role="tablist" aria-label={t("music_tab_sources")}
      onKeyDown={event => {
        if (disabled || accepting || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const next = event.key === "Home" ? false : event.key === "End" ? true : !remote;
        switchSource(next);
        (next ? catalogueTab : localTab).current?.focus();
      }}>
      <button type="button" role="tab" ref={localTab} id={sourceId + "-inrcy"} aria-selected={!remote}
        aria-controls={sourceId + "-panel"} tabIndex={remote ? -1 : 0} disabled={disabled || accepting} onClick={() => switchSource(false)}>
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M2 9v2m4-6v10m4-13v16m4-12v8m4-6v4"/>
        </svg>
        {t("music_tab_inrcy")}
      </button>
      <button type="button" role="tab" ref={catalogueTab} id={sourceId + "-catalogue"} aria-selected={remote}
        aria-controls={sourceId + "-panel"} tabIndex={remote ? 0 : -1} title={locked ? t("music_premium_hint") : "Epidemic Sound"}
        disabled={disabled || accepting} onClick={() => switchSource(true)}>
        {locked ? <span className={styles.tabLock}><LockIcon /></span> : <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 14.5V5l10-2v9.5M7 8l10-2"/><ellipse cx="4.5" cy="14.5" rx="2.5" ry="2"/><ellipse cx="14.5" cy="12.5" rx="2.5" ry="2"/>
        </svg>}
        {t("music_tab_catalogue")}
      </button>
    </div>
    <div className={styles.sourcePanel} role="tabpanel" id={sourceId + "-panel"} aria-labelledby={activeTab}>
    <div className={styles.controls}>
      <button type="button" disabled={disabled} aria-pressed={selection === null} onClick={() => onSelect(null)}>{t("publication_music_auto")}{remote ? <span aria-hidden="true"> · iNrCy</span> : null}</button>
      <button type="button" disabled={disabled} aria-pressed={selection === MEDIA_SOUNDTRACK_NONE} onClick={() => onSelect(MEDIA_SOUNDTRACK_NONE)}>{t("publication_music_none")}</button>
    </div>
    {remote && trial ? <p className={styles.hint}>{t("music_trial")}</p> : null}
    {remote && locked ? <div className={styles.premium} data-music-premium>
      <p>{t("music_premium_hint")}</p>
      <a href="/dashboard?panel=abonnement" target="_blank" rel="noopener noreferrer">{t("music_premium_link")} ↗</a>
    </div> : null}
    {remote && needsConsent ? <div className={styles.consent}>
      <button type="button" aria-expanded={showConsent} aria-controls={consentPanel} disabled={disabled || accepting}
        onClick={() => setShowConsent(open => !open)}>{t("music_enable")} <span aria-hidden="true">{showConsent ? "−" : "+"}</span></button>
      <div id={consentPanel} hidden={!showConsent}>
        <p id={consentInfo}>{t("music_usage")}</p>
        <div className={styles.credits}>{licenseLinks}</div>
        <button type="button" data-music-consent aria-describedby={consentInfo} disabled={disabled || accepting} onClick={() => void accept()}>{t("music_accept")}</button>
        {consentFailed ? <p role="alert">{t("music_accept_failed")}</p> : null}
      </div>
    </div> : null}
      <div className={styles.filters}>
      <label className={styles.search}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input type="search" autoComplete="off" disabled={disabled} maxLength={100}
          placeholder={t("music_search")} aria-label={t("music_search")} value={query}
          onChange={event => term === event.target.value.trim() ? setQuery(event.target.value) : reset(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      </label>
      {remote ? <div className={styles.filterBar}>
      <select className={styles.genre} aria-label={t("music_genre_label")} disabled={disabled}
        value={activeGenre} onChange={event => chooseGenre(event.target.value)}>
        <option value="">{t("music_genre_all")}</option>
        {genres.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <button type="button" className={styles.filterToggle} aria-expanded={filtersOpen} aria-controls={filtersId}
        disabled={disabled} onClick={() => setFiltersOpen(open => !open)}>
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M2 6h4m4 0h8M2 14h8m4 0h4"/><circle cx="8" cy="6" r="2"/><circle cx="12" cy="14" r="2"/>
        </svg>
        {t("music_filter_toggle")}{count ? <strong>{count}</strong> : null}
      </button>
      </div> : null}
      </div>
      {remote && matches.length ? <div className={styles.suggestions} role="group" aria-label={t("music_genre_label")}>
        {matches.map(item => <button key={item.id} type="button" disabled={disabled} onClick={() => chooseGenre(item.id)}>
          <span aria-hidden="true">♫ </span>{item.name}
        </button>)}
      </div> : null}
      {remote ? <div className={styles.filterPanel} id={filtersId} hidden={!filtersOpen}>
        {filters.map(({ title, value, options, update }) => <label key={title}>
          <span>{title}</span>
          <select className={styles.genre} aria-label={title} value={value} disabled={disabled || options.length === 1}
            onChange={event => { onStop(); clearResults(); update(event.target.value); }}>
            {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>)}
        <button type="button" className={styles.reset} disabled={disabled || (!count && !term)} onClick={resetFilters}>
          {t("music_filter_reset")}
        </button>
      </div> : null}
      <div className={styles.results} ref={list} aria-busy={remote && loading}>
        <ul>
          {tracks.map(track => {
            const option = (!remote || !metadataOnly) && playable(track) ? track : null;
            return <li key={track.id} data-track={track.id} data-chosen={selection === track.id}>
              {option ? <button type="button" disabled={disabled} className={styles.play} aria-pressed={playingId === track.id}
                aria-label={t(playingId === track.id ? "publication_music_stop_track" : "publication_music_preview_track", { name: track.label })}
                onClick={() => onPreview(option)}>
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">{playingId === track.id
                  ? <rect x="4" y="4" width="12" height="12" rx="2" /> : <path d="M5 3 17 10 5 17Z" />}</svg>
              </button> : <span className={styles.lock} aria-hidden="true"><LockIcon /></span>}
              <span className={styles.info}><strong>{track.label}</strong><small>{track.description}</small></span>
              {option && (!remote || !trial) ? <button type="button" className={styles.pick}
                aria-label={t("music_choose", { name: track.label })} aria-pressed={selection === track.id} disabled={disabled}
                onClick={event => {
                  const container = event.currentTarget.closest("[data-soundtrack-explorer]");
                  if (selection !== option.id) onSelect(option.id, option);
                  requestAnimationFrame(() => container?.querySelector("[data-passage]")?.scrollIntoView({ block: "nearest" }));
                }}>{selection === track.id ? "✓" : "+"}</button> : null}
            </li>;
          })}
        </ul>
        {remote && failed ? <div role="alert" className={styles.status}>{t("music_unavailable")}
          <button type="button" disabled={disabled} onClick={() => setAttempt(value => value + 1)}>{commonT("retry")}</button>
        </div> : remote && loading ? <p role="status" className={styles.status}>{t("publication_music_loading")}</p>
          : remote && nextOffset !== null ? <button className={styles.more} type="button" disabled={disabled}
            onClick={() => setOffset(nextOffset)}>{t("music_more")}</button>
            : !tracks.length ? <p role="status" className={styles.status}>{t("music_empty")}</p> : null}
      </div>
    {remote ? <div className={styles.credits}>
      <a target="_blank" rel="noopener noreferrer" href="https://www.epidemicsound.com/">Epidemic Sound ↗</a>
      {!needsConsent ? licenseLinks : null}
    </div> : null}
    </div>
    {active && seconds ? <Passage key={[active.id, seconds, durationSeconds].join(":")} track={active} sourceMs={Math.round(seconds * 1000)} startMs={startMs}
      durationSeconds={passageDuration(durationSeconds, active)} reelDurationSeconds={reelDurationSeconds}
      disabled={disabled} playingId={playingId} onPreview={onPreview} onStop={onStop} onSelect={onSelect} />
    : selection && selection !== MEDIA_SOUNDTRACK_NONE ? <div className={styles.current} role="status">
      <strong>✓ {selected?.label || t("publication_music_previous")}</strong>
      {selected && remoteId(selected.id) ? <small>{selected.description} · Epidemic Sound</small> : null}
    </div> : null}
  </section>;
}
