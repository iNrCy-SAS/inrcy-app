"use client";

import { useRef, useState, type VideoHTMLAttributes } from "react";

type Props = Omit<VideoHTMLAttributes<HTMLVideoElement>, "src"> & { src?: string; unavailableLabel: string };

// Renew only the application's private playback routes. Never rewrite a
// provider URL, a Storage signature, or a request that records an export.
function renewedPlaybackUrl(src?: string) {
  if (!src || typeof window === "undefined") return null;
  try {
    const url = new URL(src, window.location.origin);
    if (url.origin !== window.location.origin || url.username || url.password ||
        url.searchParams.has("download") || url.searchParams.has("playbackRetry") ||
        url.searchParams.has("previewRetry")) return null;
    const route = /^\/api\/(media-library\/items|media-generation\/drafts)\/[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}\/content$/.exec(url.pathname);
    if (!route) return null;
    const draft = route[1] === "media-generation/drafts";
    if (!draft && !url.searchParams.get("token")) return null;
    url.searchParams.set(draft ? "previewRetry" : "playbackRetry", "1");
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}

function Playback({ src, unavailableLabel, onError, onStalled, onLoadedMetadata, onPlay, onPause, ...props }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const retryCount = useRef(0);
  const metadataAt = useRef(0);
  const playback = useRef({ time: 0, playing: false });
  const renewed = renewedPlaybackUrl(src);
  const renewPlayback = (video: HTMLVideoElement, playing: boolean) => {
    const code = video.error?.code;
    if (!renewed || retryCount.current !== 0 || (code && code !== 2 && code !== 4)) return false;
    playback.current = {
      time: Number.isFinite(video.currentTime) ? Math.max(0, video.currentTime) : 0,
      playing: playing && !video.ended,
    };
    retryCount.current = 1;
    setAttempt(1);
    return true;
  };
  if (failed || !src) return <span role="status" className={props.className} style={{ ...props.style, display: "grid", placeItems: "center" }}>{unavailableLabel}</span>;
  return <video {...props} key={attempt} src={attempt && renewed ? renewed : src}
    onPlay={event => {
      if (attempt !== retryCount.current) return;
      playback.current.playing = true;
      onPlay?.(event);
      // The browser can retain the final Storage URL across a long pause.
      // On an explicit play, renew once before it requests another byte range.
      const video = event.currentTarget;
      if (!props.controls || !renewed || attempt || !metadataAt.current || video.paused || video.ended ||
          video.error || window.navigator?.onLine === false || !Number.isFinite(video.duration) ||
          Date.now() - metadataAt.current < (renewed.includes("previewRetry=") ? 600_000 : 120_000)) return;
      for (let i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= video.currentTime && video.buffered.end(i) >= video.duration) return;
      }
      renewPlayback(video, true);
    }}
    onPause={event => {
      if (attempt !== retryCount.current) return;
      if (!event.currentTarget.error) playback.current.playing = false;
      onPause?.(event);
    }}
    onLoadedMetadata={event => {
      if (attempt !== retryCount.current) return;
      metadataAt.current = Date.now();
      if (attempt) {
        const video = event.currentTarget;
        try { if (playback.current.time > 0) video.currentTime = Number.isFinite(video.duration) ? Math.min(playback.current.time, video.duration) : playback.current.time; } catch { /* Some streams do not support seeking. */ }
        if (playback.current.playing) void video.play().catch(() => {});
      }
      onLoadedMetadata?.(event);
    }}
    onStalled={event => {
      if (attempt !== retryCount.current) return;
      const video = event.currentTarget;
      const playing = !video.paused && !video.ended;
      // A delayed Range request can stall while Chromium keeps the old redirect.
      // Only renew an active seek or playback that already had media metadata.
      if (props.controls && (video.seeking || (playing && video.currentTime > 0)) &&
          video.readyState >= HTMLMediaElement.HAVE_METADATA && video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
        renewPlayback(video, playing);
      }
      onStalled?.(event);
    }}
    onError={event => {
      // Ignore a second event from the old element while React mounts its replacement.
      if (attempt !== retryCount.current) return;
      const video = event.currentTarget;
      if (!renewPlayback(video, playback.current.playing || !video.paused)) setFailed(true);
      onError?.(event);
    }} />;
}

/** A stable authenticated URL can renew an expired storage redirect once. */
export default function MediaLibraryVideo(props: Props) {
  return <Playback key={props.src || ""} {...props} />;
}
