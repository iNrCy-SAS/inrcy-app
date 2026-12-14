"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { SiteDomainAvailability, SiteDomainSuggestion } from "@/lib/sites/domainContracts";
import type { CreationAnswers } from "./siteCreationDraft";
import { siteRequestErrorCode } from "./siteConnectionClient";
import { domainSelectionStorageKey, isFreshDomainAvailability, lookupDomain, normalizeDomainName, parseStoredDomainSelection, suggestDomains, type DomainSelectionMode, type RetainedDomainSelection } from "./domainSelectionClient";
import css from "./DomainSelection.module.css";

export type DomainSelectionProps = {
  accountId: string; storageKey: string | null; dnaRevision: string; answers: CreationAnswers; active: boolean; enabled: boolean;
  initialDomain?: string | null; initialMode?: DomainSelectionMode; onClose: () => void;
  aiEnabled?: boolean;
  onSelect: (selection: RetainedDomainSelection) => void; onBusyChange?: (busy: boolean) => void;
};
type Pending = "lookup" | "suggest" | null;

/** A new account gets a fresh request scope even if its parent keeps the panel mounted. */
export default function DomainSelection(props: DomainSelectionProps) {
  return <ScopedDomainSelection key={`${props.accountId}:${props.storageKey ?? "unresolved"}`} {...props} />;
}

function ScopedDomainSelection({ accountId, storageKey, dnaRevision, answers, active, enabled, aiEnabled = true, initialDomain, initialMode, onClose, onSelect, onBusyChange }: DomainSelectionProps) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale(), id = useId();
  const initial = useRef({ domain: normalizeDomainName(initialDomain), mode: initialMode === "ai" && !aiEnabled ? "choose" as const : initialMode });
  const [mode, setMode] = useState<DomainSelectionMode>(initial.current.mode ?? "choose"), [input, setInput] = useState(initial.current.domain ?? "");
  const [pending, setPending] = useState<Pending>(null), [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<SiteDomainAvailability | null>(null), [suggestions, setSuggestions] = useState<SiteDomainSuggestion[]>([]), [page, setPage] = useState(0);
  const [retained, setRetained] = useState<RetainedDomainSelection | null>(null), [localStatus, setLocalStatus] = useState<string | null>(null);
  const [, refreshClock] = useState(0);
  const alive = useRef(true), sequence = useRef(0), controller = useRef<AbortController | null>(null), operation = useRef(false), heading = useRef<HTMLHeadingElement>(null);
  const currentInput = useRef(initial.current.domain ?? ""), previousInitial = useRef(initialDomain), previousRevision = useRef(dnaRevision);
  const localKey = domainSelectionStorageKey(storageKey), canonical = normalizeDomainName(input), busy = pending !== null;
  const matchingCheck = check?.asciiDomain === canonical ? check : null;
  const fresh = isFreshDomainAvailability(matchingCheck), status = fresh ? matchingCheck.status : "unknown";
  const candidate = suggestions[page];
  const canRetain = Boolean(enabled && active && !busy && canonical && (mode === "existing" || fresh && status === "available"));

  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); sequence.current += 1; operation.current = false; }; }, []);
  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);
  useEffect(() => {
    if (!active) { controller.current?.abort(); sequence.current += 1; operation.current = false; setPending(null); return; }
    const frame = requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [active]);
  useEffect(() => {
    if (!localKey) return;
    try {
      const raw = localStorage.getItem(localKey), saved = raw && raw.length <= 12000 ? parseStoredDomainSelection(JSON.parse(raw), accountId) : null;
      if (!saved) return;
      setRetained(saved); setLocalStatus("domainRestored");
      if (!initial.current.domain) { currentInput.current = saved.asciiDomain; setInput(saved.asciiDomain); }
      if (!initial.current.mode) setMode(saved.mode === "ai" && !aiEnabled ? "choose" : saved.mode);
    } catch { /* An unreadable local name never replaces the current project. */ }
  }, [accountId, aiEnabled, localKey]);
  useEffect(()=>{if(!aiEnabled&&mode==="ai"){controller.current?.abort();sequence.current++;operation.current=false;setPending(null);setMode("choose");}},[aiEnabled,mode]);
  useEffect(() => {
    if (previousInitial.current === initialDomain) return; previousInitial.current = initialDomain;
    const next = normalizeDomainName(initialDomain);
    if (!next || next === currentInput.current) return;
    controller.current?.abort(); sequence.current += 1; operation.current = false; currentInput.current = next; setInput(next); setCheck(null); setPending(null);
  }, [initialDomain]);
  useEffect(() => {
    if (previousRevision.current === dnaRevision) return; previousRevision.current = dnaRevision;
    controller.current?.abort(); sequence.current += 1; operation.current = false; setPending(null); setSuggestions([]); setCheck(null); setError("domainErrorChanged");
  }, [dnaRevision]);
  useEffect(() => {
    if (!active || !matchingCheck) return;
    const delay = Date.parse(matchingCheck.expiresAt) - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => refreshClock(value => value + 1), Math.min(delay + 25, 30 * 60 * 1000));
    return () => clearTimeout(timer);
  }, [active, matchingCheck]);

  const updateInput = (next: string) => { currentInput.current = next; setInput(next); setCheck(null); setError(null); setLocalStatus(null); };
  const changeMode = (next: DomainSelectionMode) => {
    if (busy || next === "ai" && !aiEnabled) return;
    setMode(next); setCheck(null); setError(null); setLocalStatus(null);
    if (next === "ai" && candidate) updateInput(candidate.domain);
  };
  const fail = (issue: unknown, fallback: string) => {
    const code = siteRequestErrorCode(issue);
    setError(code === "SITE_AI_QUOTA_EXCEEDED" ? "domainErrorQuota" : ["SITE_CONFLICT", "SITE_ACCOUNT_CHANGED", "SITE_CONNECTION_CHANGED"].includes(code) ? "domainErrorChanged" : fallback);
  };
  const verify = async (value = input) => {
    if (!enabled || !active || operation.current) return;
    const domain = normalizeDomainName(value);
    if (!domain) { setError("domainInvalid"); return; }
    operation.current = true; const revision = ++sequence.current, request = new AbortController(); controller.current?.abort(); controller.current = request;
    currentInput.current = domain; setInput(domain); setPending("lookup"); setCheck(null); setError(null); setLocalStatus(null);
    try {
      const result = await lookupDomain(accountId, domain, request.signal);
      if (!alive.current || request.signal.aborted || revision !== sequence.current) return;
      setCheck(result);
    } catch (issue) { if (alive.current && !request.signal.aborted && revision === sequence.current) fail(issue, "domainLookupError"); }
    finally { if (revision === sequence.current) { operation.current = false; if (alive.current) setPending(null); } }
  };
  const suggest = async () => {
    if (!enabled || !active || !aiEnabled || operation.current) return;
    operation.current = true; const revision = ++sequence.current, request = new AbortController(); controller.current?.abort(); controller.current = request;
    setPending("suggest"); setError(null); setCheck(null); setLocalStatus(null);
    try {
      const result = await suggestDomains(accountId, dnaRevision, answers, request.signal);
      if (!alive.current || request.signal.aborted || revision !== sequence.current) return;
      setSuggestions(result.suggestions); setPage(0);
      if (result.suggestions[0]) { currentInput.current = result.suggestions[0].domain; setInput(result.suggestions[0].domain); }
      else setError("domainNoSuggestions");
    } catch (issue) { if (alive.current && !request.signal.aborted && revision === sequence.current) fail(issue, "domainSuggestError"); }
    finally { if (revision === sequence.current) { operation.current = false; if (alive.current) setPending(null); } }
  };
  const selectPage = (next: number) => {
    const item = suggestions[next]; if (!item || busy) return;
    setPage(next); updateInput(item.domain);
  };
  const retain = () => {
    if (!canRetain || !canonical || mode !== "existing" && (!isFreshDomainAvailability(matchingCheck) || matchingCheck.status !== "available")) return;
    const selection: RetainedDomainSelection = { version: 1, accountId, mode, domain: canonical, asciiDomain: canonical, selectedAt: new Date().toISOString(), ownership: "unverified", availability: isFreshDomainAvailability(matchingCheck) ? matchingCheck : null, registrationAllowed: false };
    setRetained(selection);
    if (localKey) { try { localStorage.setItem(localKey, JSON.stringify(selection)); setLocalStatus("domainLocalSaved"); } catch { setLocalStatus("domainLocalError"); } }
    else setLocalStatus("domainLocalError");
    onSelect(selection);
  };
  const close = () => { controller.current?.abort(); sequence.current += 1; operation.current = false; setPending(null); onBusyChange?.(false); onClose(); };
  const checkedAt = matchingCheck ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(new Date(matchingCheck.checkedAt)) : null;
  const hint = !fresh ? "domainUnknownHint" : status === "available" ? "domainAvailableHint" : mode === "existing" ? "domainRegisteredHint" : matchingCheck?.reason === "aftermarket" ? "domainAftermarketHint" : "domainUnavailableHint";

  return <section className={css.panel} data-domain-selection data-mode={mode} data-busy={busy ? "true" : "false"} hidden={!active} aria-busy={busy} aria-labelledby={`${id}-title`}>
    <header className={css.header}><div><span className={css.eyebrow}>{t("domainEyebrow")}</span><h2 ref={heading} id={`${id}-title`} tabIndex={-1}>{t("domainTitle")}</h2></div><button className={css.secondary} type="button" onClick={close}>{t("domainBack")}</button></header>
    <div className={css.modes} role="group" aria-label={t("domainMode")}>
      {(["choose", "existing", ...(aiEnabled ? ["ai" as const] : [])] as const).map(item => <button key={item} className={css.mode} type="button" data-domain-mode={item} aria-pressed={mode === item} disabled={busy || !enabled} onClick={() => changeMode(item)}>{t(`domainMode_${item}`)}</button>)}
    </div>
    <div className={css.body}>
      <p className={css.intro} id={`${id}-hint`}>{t(`domainHint_${mode}`)}</p>
      <p className={css.commercial} data-domain-commercial>{t(mode === "existing" ? "domainExistingNoOrder" : "domainPurchaseBillingHint")}</p>
      {mode !== "ai" ? <form className={css.form} onSubmit={event => { event.preventDefault(); void verify(); }}><div className={css.field}><label htmlFor={`${id}-name`}>{t("domainName")}</label><div className={css.inputRow}><input id={`${id}-name`} type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={253} value={input} placeholder={t("domainPlaceholder")} aria-describedby={`${id}-hint`} aria-invalid={error === "domainInvalid" || undefined} disabled={busy || !enabled} onChange={event => updateInput(event.target.value)} /><button className={css.secondary} type="submit" disabled={busy || !enabled || !input.trim()}>{t(pending === "lookup" ? "domainChecking" : "domainVerify")}</button></div></div></form> : <>
        <div className={css.inputRow}><span className={css.intro}>{t("domainAiPrompt")}</span><button className={css.secondary} type="button" disabled={busy || !enabled} onClick={() => void suggest()}>{t(pending === "suggest" ? "domainSuggesting" : "domainSuggest")}</button></div>
        {candidate ? <ul className={css.suggestions}><li className={css.suggestion}><div><strong>{candidate.domain}</strong><p className={css.evidence} title={candidate.rationale}>{candidate.rationale}</p></div><button className={css.secondary} type="button" disabled={busy || !enabled} onClick={() => void verify(candidate.domain)}>{t(pending === "lookup" ? "domainChecking" : "domainVerify")}</button></li></ul> : null}
      </>}
      {matchingCheck ? <div className={css.result} role="status" aria-live="polite" data-domain-result data-availability={status}><strong>{matchingCheck.asciiDomain}</strong><span className={css.status}>{t(`domainStatus_${status}`)}</span><p>{t(hint)}</p>{checkedAt ? <small className={css.evidence}>{t("domainCheckedAt")} · {checkedAt}</small> : null}</div> : null}
      {error ? <p className={css.error} role="alert">{t(error)}</p> : null}
      {retained && localStatus ? <p className={localStatus === "domainLocalError" ? css.error : css.selected} role={localStatus === "domainLocalError" ? "alert" : "status"}><span>{t(localStatus)} · <b>{retained.asciiDomain}</b></span></p> : null}
    </div>
    <footer className={css.actions}>{mode === "ai" && suggestions.length > 1 ? <div><button className={css.secondary} type="button" disabled={busy || !page} aria-label={t("creationPrevious")} onClick={() => selectPage(page - 1)}>←</button><small>{page + 1}/{suggestions.length}</small><button className={css.secondary} type="button" disabled={busy || page + 1 === suggestions.length} aria-label={t("workspaceNext")} onClick={() => selectPage(page + 1)}>→</button></div> : <small>{t(mode === "existing" ? "domainOwnership" : "domainVerifyFirst")}</small>}<button className={css.primary} type="button" data-domain-retain disabled={!canRetain} onClick={retain}>{t("domainRetain")}</button></footer>
  </section>;
}
