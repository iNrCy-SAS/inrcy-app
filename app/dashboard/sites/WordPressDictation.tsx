"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import css from "./WordPressDictation.module.css";

type Props = {
  value: string;
  onChange: (value: string) => void;
  onBusyChange: (busy: boolean) => void;
  disabled?: boolean;
  maxLength: number;
};

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionConstructor = new () => Recognition;
type Session = { stop(): void; dispose(): void };

function failure(code: string) {
  switch (code) {
    case "not-allowed": case "service-not-allowed": case "NotAllowedError": case "SecurityError":
      return "voice_micro_permission_denied";
    case "audio-capture": case "NotFoundError": return "voice_micro_not_found";
    case "no-speech": return "voice_too_short";
    case "language-not-supported": return "voice_recording_unsupported";
    case "network": return "voice_transcription_failed";
    default: return "voice_micro_activation_failed";
  }
}

export default function WordPressDictation({ value, onChange, onBusyChange, disabled, maxLength }: Props) {
  const t = useTranslations("booster"), locale = useLocale(), messageId = useId();
  const active = useRef<Session | null>(null);
  const [phase, setPhase] = useState<"idle" | "starting" | "listening" | "stopping">("idle");
  const [seconds, setSeconds] = useState(0), [message, setMessage] = useState("");
  useEffect(() => () => active.current?.dispose(), []);

  function start() {
    if (active.current || disabled || value.length >= maxLength) return;
    if (window.isSecureContext === false) return setMessage(t("voice_https_required"));
    const api = window as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    const Recognizer = api.SpeechRecognition ?? api.webkitSpeechRecognition;
    if (!Recognizer) return setMessage(t("voice_recording_unsupported"));

    let speech: Recognition;
    try {
      speech = new Recognizer();
      speech.lang = locale;
      speech.continuous = true;
      speech.interimResults = true;
      speech.maxAlternatives = 1;
    } catch { return setMessage(t("voice_micro_activation_failed")); }

    const prefix = value && !/\s$/u.test(value) ? value + " " : value;
    let last = value, stopping = false;
    let timer: number | undefined, timeout: number | undefined;
    const session: Session = { stop, dispose: () => finish("", true, true) };
    function finish(error = "", abort = false, disposed = false) {
      if (active.current !== session) return;
      active.current = null;
      window.clearInterval(timer);
      window.clearTimeout(timeout);
      speech.onstart = speech.onend = speech.onresult = speech.onerror = null;
      if (abort) {
        try { speech.abort(); } catch { /* The browser may have already ended recognition. */ }
      }
      if (!disposed) {
        setPhase("idle");
        if (error) setMessage(error);
      }
      onBusyChange(false);
    }
    function stop() {
      if (active.current !== session || stopping) return;
      stopping = true;
      setPhase("stopping");
      window.clearInterval(timer);
      window.clearTimeout(timeout);
      // Some engines deliver a final result between stop() and onend.
      timeout = window.setTimeout(() => finish("", true), 2500);
      try { speech.stop(); } catch { finish("", true); }
    }
    speech.onstart = () => {
      if (active.current !== session || stopping) return;
      setPhase("listening");
      const started = Date.now();
      window.clearTimeout(timeout);
      timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
      timeout = window.setTimeout(stop, 90000);
    };
    speech.onresult = ({ results }) => {
      if (active.current !== session) return;
      // Results include earlier segments. Interim words may be replaced on every event.
      const transcript = Array.from(results, result => result[0]?.transcript ?? "").join(" ").replace(/\s+/gu, " ").trim();
      const text = transcript ? prefix + transcript : value;
      const limited = text.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/u, "");
      const next = limited.length > prefix.length ? limited : value;
      if (next !== last) {
        last = next;
        onChange(next);
      }
      if (text.length > maxLength) {
        setMessage(t("voice_text_truncated"));
        stop();
      }
    };
    speech.onerror = ({ error }) => finish(error === "aborted" && stopping ? "" : t(failure(error)), true);
    speech.onend = () => finish(!stopping && last === value ? t("voice_too_short") : "");
    active.current = session;
    setMessage("");
    setSeconds(0);
    setPhase("starting");
    onBusyChange(true);
    timeout = window.setTimeout(() => finish(t("voice_micro_activation_failed"), true), 30000);
    try { speech.start(); } catch (error) { finish(t(failure(error instanceof Error ? error.name : "")), true); }
  }

  const busy = phase !== "idle";
  const duration = String(Math.floor(seconds / 60)) + ":" + String(seconds % 60).padStart(2, "0");
  const label = busy ? t("arreter_le_vocal_value_aace3fb5", { value0: duration }) : t("dicter_la_consigne_ponctuelle_312b62b3");
  return <span data-wordpress-dictation className={css.dictation}>
    <button className={css.toggle} type="button" aria-pressed={busy} title={label} aria-label={label}
      aria-describedby={message ? messageId : undefined}
      disabled={busy ? phase === "stopping" : disabled || value.length >= maxLength}
      onClick={() => active.current ? active.current.stop() : start()}>
      <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        {busy ? <rect x="5" y="5" width="14" height="14" rx="3" fill="currentColor" /> :
          <><rect x="8" y="2" width="8" height="13" rx="4" /><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6" /></>}
      </svg>
      {busy && <span aria-hidden="true">{duration}</span>}
    </button>
    {message && <span id={messageId} className={css.message} role="alert">{message}</span>}
  </span>;
}
