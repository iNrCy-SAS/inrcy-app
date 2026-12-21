"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { SiteDomainAvailability, SiteDomainSuggestion } from "@/lib/sites/domainContracts";
import type { CreationAnswers } from "./siteCreationDraft";
import { siteRequestErrorCode } from "./siteConnectionClient";
import { isTransferRoot, loadTransferGuide, OVH_TRANSFER_HELP, OVH_TRANSFER_ORDER, rememberTransferGuide, transferStorageKey, type TransferGuide, type TransferStep } from "./domainTransferGuide";
import { domainSelectionStorageKey, isFreshDomainAvailability, lookupDomain, normalizeDomainName, parseStoredDomainSelection, suggestDomains, type DomainSelectionMode, type RetainedDomainSelection } from "./domainSelectionClient";
import css from "./DomainSelection.module.css";

export type DomainSelectionProps = {
  accountId: string; storageKey: string | null; dnaRevision: string; answers: CreationAnswers; active: boolean; enabled: boolean;
  initialDomain?: string | null; initialMode?: DomainSelectionMode; onClose: () => void;
  aiEnabled?: boolean; meteredSuggestions?: boolean; preparationOnly?: boolean; canPurchaseDomains?: boolean; transferKey?: string | null;
  onSelect: (selection: RetainedDomainSelection) => void; onBusyChange?: (busy: boolean) => void;
};
type Pending = "lookup" | "suggest" | "guide" | null;

/** A new account gets a fresh request scope even if its parent keeps the panel mounted. */
export default function DomainSelection(props: DomainSelectionProps) {
  const aiEnabled = props.aiEnabled !== false && !props.preparationOnly && props.canPurchaseDomains !== false;
  return <ScopedDomainSelection key={JSON.stringify([props.accountId, props.storageKey, props.transferKey, aiEnabled])} {...props} aiEnabled={aiEnabled} />;
}

function ScopedDomainSelection({ accountId, storageKey, transferKey = storageKey, dnaRevision, answers, active, enabled, aiEnabled, meteredSuggestions, preparationOnly = false, canPurchaseDomains = true, initialDomain, initialMode, onClose, onSelect, onBusyChange }: DomainSelectionProps) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale(), id = useId();
  const connectOnly = !preparationOnly && !canPurchaseDomains;
  const initial = useRef({ domain: normalizeDomainName(initialDomain), mode: connectOnly ? "existing" as const : initialMode === "ai" && !aiEnabled ? "choose" as const : initialMode });
  const guideKey = transferStorageKey(transferKey, accountId);
  const [savedGuide, setSavedGuide] = useState<TransferGuide | null>(null);
  const [step, setStep] = useState<TransferStep | null>(null);
  const [guideUnsaved, setGuideUnsaved] = useState(false);
  const stageHeading = useRef<HTMLHeadingElement>(null);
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
  const unsupportedPurchase = !preparationOnly && mode !== "existing" && canonical &&
    (!/^[^.]+\.(fr|com|net|org)$/u.test(canonical) || matchingCheck?.premium === true);
  const canRetain = Boolean(enabled && active && !busy && canonical && !unsupportedPurchase && (!connectOnly || mode === "existing") &&
    ("_inrcy-verification." + canonical).length <= 253 && (mode === "existing" || fresh && status === "available"));

  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); sequence.current += 1; operation.current = false; }; }, []);
  useEffect(() => { setSavedGuide(loadTransferGuide(guideKey)); }, [guideKey]);
  useEffect(() => {
    if (!active || !step) return;
    const frame = requestAnimationFrame(() => { stageHeading.current?.focus({ preventScroll: true }); });
    return () => cancelAnimationFrame(frame);
  }, [active, step]);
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
  useEffect(()=>{
    if(connectOnly && mode !== "existing" || !aiEnabled && mode==="ai"){
      controller.current?.abort();sequence.current++;operation.current=false;setPending(null);setMode(connectOnly ? "existing" : "choose");setCheck(null);
    }
  },[aiEnabled,mode,connectOnly]);
  useEffect(() => {
    if (previousInitial.current === initialDomain) return; previousInitial.current = initialDomain;
    const next = normalizeDomainName(initialDomain);
    if (!next || next === currentInput.current) return;
    controller.current?.abort(); sequence.current += 1; operation.current = false; currentInput.current = next; setInput(next); setCheck(null); setPending(null); setStep(null);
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
    if (busy || next === "ai" && !aiEnabled || connectOnly && next !== "existing") return;
    setStep(null);
    setMode(next); setCheck(null); setError(null); setLocalStatus(null);
    if (next === "ai" && candidate) updateInput(candidate.domain);
  };
  const remember = (guide: TransferGuide | null) => {
    setGuideUnsaved(!rememberTransferGuide(guideKey, guide));
    setSavedGuide(guide);
  };
  const showGuide = (guide: TransferGuide) => {
    setMode("existing"); updateInput(guide.domain); setStep(guide.step); remember(guide);
  };
  const startGuide = async (guide: TransferGuide) => {
    if (!enabled || !active || operation.current) return;
    operation.current = true; const revision = ++sequence.current;
    setPending("guide"); setError(null);
    try {
      const valid = await isTransferRoot(guide.domain);
      if (!alive.current || sequence.current !== revision) return;
      if (!valid) setError("domainTransferRoot");
      else showGuide(guide);
    } catch { if (alive.current && sequence.current === revision) setError("domainTransferUnavailable"); }
    finally { if (revision === sequence.current) { operation.current = false; if (alive.current) setPending(null); } }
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
      const result = await suggestDomains(accountId, dnaRevision, answers, request.signal, suggestions.map(item => item.domain));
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
    if (savedGuide?.domain === canonical) remember(null);
    onSelect(selection);
  };
  const close = () => { controller.current?.abort(); sequence.current += 1; operation.current = false; setPending(null); onBusyChange?.(false); onClose(); };
  const checkedAt = matchingCheck ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(new Date(matchingCheck.checkedAt)) : null;
  const hint = status === "unknown" ? "domainUnknownHint" : status === "available" ? "domainAvailableHint" : mode === "existing" ? "domainRegisteredHint" : matchingCheck?.reason === "aftermarket" ? "domainAftermarketHint" : "domainUnavailableHint";

  if (step && mode === "existing" && canonical && savedGuide?.domain === canonical) {
    const titles = ["domainTransferPrepare", "domainTransferOrder", "domainTransferReturn"] as const;
    return <section className={css.panel} data-domain-selection data-mode={mode} data-domain-transfer data-step={step} hidden={!active} aria-labelledby={`${id}-title`}>
      <header className={css.header}><div><span className={css.eyebrow}>{t("domainTransferTitle")}</span>
        <h2 id={`${id}-title`} className={css.address}>{canonical}</h2></div>
        <button className={css.secondary} type="button" onClick={close}>{t("domainBack")}</button></header>
      <ol className={css.steps}>{titles.map((title,i)=><li key={title} aria-current={i+1===step?"step":undefined}><span>{i+1}</span> {t(title)}</li>)}</ol>
      <div key={step} className={css.guideBody}>
        <div className={css.guideText}>
          <h3 ref={stageHeading} tabIndex={-1}>{step} / 3 · {t(titles[step-1])}</h3>
          {step === 1 && <><p>{t("domainTransferBackup")}</p><p>{t("domainTransferMail")}</p></>}
          {step === 2 && <><p>{t("domainTransferCode")}</p><p>{t("domainTransferIntro")}</p>
            {enabled && active && <a className={css.orderLink} data-ovh-order href={OVH_TRANSFER_ORDER} rel="noopener noreferrer" target="_blank">{t("domainTransferOpen")} ↗</a>}</>}
          {step === 3 && <p>{t("domainTransferFinal")}</p>}
        </div>
        <aside className={css.guideNote}>
          {canonical.endsWith(".fr") && <p>{t("domainTransferFrance")}</p>}
          {step === 1 && <p>{t("domainTransferIntro")}</p>}
          {step === 2 && <p>{t("domainTransferMail")}</p>}
          {step === 3 && <p>{t(preparationOnly ? "domainPreparationOnly" : "domainExistingNoOrder")}</p>}
          <a href={OVH_TRANSFER_HELP} rel="noopener noreferrer" target="_blank">{t("domainTransferDoc")} ↗</a>
        </aside>
        {guideUnsaved && <p className={css.error} role="alert">{t("domainTransferUnsaved")}</p>}
      </div>
      <footer className={css.actions}>
        <button type="button" className={css.secondary} disabled={busy} onClick={()=>{
          if (step===1) setStep(null);
          else showGuide({domain:canonical,step:step===3?2:1});
        }}>{t("creationPrevious")}</button>
        {step < 3 ? <button type="button" data-guide-next className={css.primary} disabled={busy || !enabled} onClick={() => showGuide({ domain:canonical, step:step===1?2:3 })}>
          {t(step===1?"workspaceNext":"domainTransferRequested")}</button>
          : <button type="button" className={css.primary} data-domain-retain disabled={!canRetain} onClick={retain}>{t(preparationOnly?"domainRetain":"domainTransferReconnect")}</button>}
      </footer>
    </section>;
  }

  return <section className={css.panel} data-domain-selection data-mode={mode} data-busy={busy ? "true" : "false"} hidden={!active} aria-busy={busy} aria-labelledby={`${id}-title`}>
    <header className={css.header}><div><span className={css.eyebrow}>{t("domainEyebrow")}</span><h2 ref={heading} id={`${id}-title`} tabIndex={-1}>{t("domainTitle")}</h2></div><button className={css.secondary} type="button" onClick={close}>{t("domainBack")}</button></header>
    {!connectOnly && <div className={css.modes} role="group" aria-label={t("domainMode")}>
      {(["choose", "existing", ...(aiEnabled ? ["ai" as const] : [])] as const).map(item => <button key={item} className={css.mode} type="button" data-domain-mode={item} aria-pressed={mode === item} disabled={busy || !enabled} onClick={() => changeMode(item)}>{t(`domainMode_${item}`)}</button>)}
    </div>}
    <div className={css.body}>
      {savedGuide && <div className={css.resume}>
        <button type="button" className={css.secondary} data-guide-resume disabled={busy || !enabled} onClick={()=>void startGuide(savedGuide)}>{t("domainTransferResume")} · {savedGuide.domain}</button>
        <button type="button" className={css.secondary} disabled={busy} data-guide-remove onClick={()=>remember(null)} aria-label={t("domainTransferRemove")} title={t("domainTransferRemove")}>×</button>
      </div>}
      {guideUnsaved && <p className={css.error} role="alert">{t("domainTransferUnsaved")}</p>}
      <p className={css.intro} id={`${id}-hint`}>{t(connectOnly ? "domainConnectOnly" : `domainHint_${mode}`)}</p>
      {mode !== "existing" && <p className={css.commercial} data-domain-commercial>{t(preparationOnly ? "domainPreparationOnly" : "domainPurchaseBillingHint")}</p>}
      {preparationOnly && mode === "existing" ? <p className={css.intro}>{t("domainPreparationOnly")}</p> : null}
      {mode !== "ai" ? <form className={css.form} onSubmit={event => { event.preventDefault(); if (mode === "existing") { if (canRetain) retain(); else setError("domainInvalid"); } else void verify(); }}><div className={css.field}><label htmlFor={`${id}-name`}>{t("domainName")}</label><div className={css.inputRow}><input id={`${id}-name`} type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={253} value={input} placeholder={t("domainPlaceholder")} aria-describedby={`${id}-hint`} aria-invalid={error === "domainInvalid" || undefined} disabled={busy || !enabled} onChange={event => updateInput(event.target.value)} />{mode !== "existing" && <button className={css.secondary} type="submit" disabled={busy || !enabled || !input.trim()}>{t(pending === "lookup" ? "domainChecking" : "domainVerify")}</button>}</div></div></form> : <>
        <div className={css.inputRow}><span id={`${id}-ai`} className={css.intro}>{t(meteredSuggestions ? "domainAiQuota" : "domainAiPrompt")}</span><button className={css.secondary} type="button" aria-describedby={`${id}-ai`} disabled={busy || !enabled} onClick={() => void suggest()}>{t(pending === "suggest" ? "domainSuggesting" : "domainSuggest")}</button></div>
        {candidate ? <ul className={css.suggestions}><li className={css.suggestion}><div><strong>{candidate.domain}</strong><p className={css.evidence} title={candidate.rationale}>{candidate.rationale}</p></div><button className={css.secondary} type="button" disabled={busy || !enabled} onClick={() => void verify(candidate.domain)}>{t(pending === "lookup" ? "domainChecking" : "domainVerify")}</button></li></ul> : null}
      </>}
      {matchingCheck ? <div className={css.result} role="status" aria-live="polite" data-domain-result data-availability={status}><strong>{matchingCheck.asciiDomain}</strong><span className={css.status}>{t(`domainStatus_${status}`)}</span><p>{t(hint)}</p>{checkedAt ? <small className={css.evidence}>{t("domainCheckedAt")} · {checkedAt}</small> : null}</div> : null}
      {unsupportedPurchase && matchingCheck ? <p role="status" className={css.error}>{t("registrationNotEligible")}</p> : null}
      {canonical && ("_inrcy-verification." + canonical).length > 253 ? <p role="alert" className={css.error}>{t("domainInvalid")}</p> : null}
      {error ? <p className={css.error} role="alert">{t(error)}</p> : null}
      {mode === "existing" && input.trim() && !canonical && !error && <p className={css.intro}>{t("domainInvalid")}</p>}
      {mode === "existing" && <div className={css.options}>
        <div><h3>{t("domainKeepRegistrar")}</h3><p data-domain-commercial>{t("domainExistingNoOrder")}</p>
          <button type="button" className={css.primary} data-domain-retain disabled={!canRetain} onClick={retain}>{t(preparationOnly?"domainRetain":"domainTransferReconnect")}</button></div>
        <div><h3>{t("domainTransferTitle")}</h3><p>{t("domainTransferIntro")}</p>
          <button className={css.secondary} type="button" data-guide-start disabled={busy || !enabled || !canRetain}
            onClick={()=>canonical && void startGuide(savedGuide?.domain===canonical?savedGuide:{domain:canonical,step:1})}>
            {t(savedGuide?.domain===canonical?"domainTransferResume":"domainTransferStart")} →</button></div>
      </div>}
      {retained && localStatus ? <p className={localStatus === "domainLocalError" ? css.error : css.selected} role={localStatus === "domainLocalError" ? "alert" : "status"}><span>{t(localStatus)} · <b>{retained.asciiDomain}</b></span></p> : null}
    </div>
    {mode !== "existing" && <footer className={css.actions}>{mode === "ai" && suggestions.length > 1 ? <div><button className={css.secondary} type="button" disabled={busy || !page} aria-label={t("creationPrevious")} onClick={() => selectPage(page - 1)}>←</button><small>{page + 1}/{suggestions.length}</small><button className={css.secondary} type="button" disabled={busy || page + 1 === suggestions.length} aria-label={t("workspaceNext")} onClick={() => selectPage(page + 1)}>→</button></div> : <small>{t(canRetain ? "domainStatus_available" : "domainVerifyFirst")}</small>}<button className={css.primary} type="button" data-domain-retain disabled={!canRetain} onClick={retain}>{t("domainRetain")}</button></footer>}
  </section>;
}
