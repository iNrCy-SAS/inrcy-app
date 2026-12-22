"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { SiteCreationProjectQuestion, SiteCreationProjectState } from "@/lib/sites/step4Contracts";
import { confirmInrcy } from "@/lib/inrcyDialog";
import HelpModal from "../_components/HelpModal";
import { requestSiteJson, siteRequestErrorCode } from "./siteConnectionClient";
import { CREATION_STEPS, creationConfirmationProgress, creationDraftKey, creationFieldLimit, parseCreationDraft, type CreationAnswers, type CreationField } from "./siteCreationDraft";
import css from "./SiteCreationWorkspace.module.css";
import SiteGenerationExperience from "./SiteQuickCreate";
import type { SiteDraftHandoff } from "./sitePreflightDraftClient";

import type { SiteUsageProps } from "./siteUsage";
import { startSiteCreationReads, type SiteCreationReads } from "./siteCreationStartup";
import SiteWorkspaceLoading from "./SiteWorkspaceLoading";

type Mode = "questionnaire" | "plan";
export type CreationSaveState = { save: (() => void) | null; canSave: boolean };
type Props = SiteUsageProps & { onDeleted?: () => void; personalizationOpen?: boolean; canPublishTechnical?: boolean; canManageDomains?: boolean; canPurchaseDomains?: boolean; canSuggestDomains?: boolean; canSelectDomain?: boolean; accountId: string; storageKey: string | null; enabled: boolean; active: boolean; mode: Mode; onModeChange: (mode: Mode) => void; onInteractionChange: (value: { dirty: boolean; busy: boolean }) => void; onSaveStateChange: (value: CreationSaveState) => void; incomingDraft?: SiteDraftHandoff | null; onIncomingDraftConsumed?: (draftKey: string) => void };
const subscribe = (notify: () => void) => { window.addEventListener("resize", notify); return () => window.removeEventListener("resize", notify); };
const getRows = () => window.innerHeight <= 520 ? 1 : window.innerWidth <= 640 ? 3 : 5;
const serverRows = () => 5;

export default function SiteCreationWorkspace({ generationWindow, aiEdits, onAiEditsRefresh, onRecharge, onDeleted, personalizationOpen = false, canPublishTechnical, canManageDomains, canPurchaseDomains, canSuggestDomains, canSelectDomain, accountId, storageKey, enabled, active, mode, onModeChange, onInteractionChange, onSaveStateChange, incomingDraft, onIncomingDraftConsumed }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale();
  const rows = useSyncExternalStore(subscribe, getRows, serverRows);
  const [state, setState] = useState<SiteCreationProjectState | null>(null);
  const [startup, setStartup] = useState<SiteCreationReads | null>(null);
  const [answers, setAnswers] = useState<CreationAnswers>({}), [savedSnapshot, setSavedSnapshot] = useState("{}");
  const [validatedSnapshot, setValidatedSnapshot] = useState<string | null>(null), [step, setStep] = useState(0);
  const [planView, setPlanView] = useState<"summary" | "requirements" | "steps">("summary"), [planPage, setPlanPage] = useState(0);
  const [requestBusy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [details, setDetails] = useState<string | null>(null);
  const [localStatus, setLocalStatus] = useState("creationLocalOnly");
  const [generationBusy, setGenerationBusy] = useState(false), [detailsView, setDetailsView] = useState(false);
  const [dnaReviewRequired, setDnaReviewRequired] = useState(false);
  const busy = requestBusy || generationBusy, showDetails = detailsView || mode === "plan";
  const controller = useRef<AbortController | null>(null), alive = useRef(true), operation = useRef(false), attempted = useRef(false), sequence = useRef(0);
  const workspaceRef = useRef<HTMLElement>(null), headingRef = useRef<HTMLHeadingElement>(null), progressRef = useRef<HTMLOListElement>(null);
  const currentAnswers = useRef<CreationAnswers>({}), dnaRevision = useRef<string | null>(null);
  const draftKey = creationDraftKey(storageKey), snapshot = JSON.stringify(answers), dirty = snapshot !== savedSnapshot;
  const planCurrent = validatedSnapshot === snapshot;
  const confirmations = state ? creationConfirmationProgress(state.questionnaire.fields, answers) : null;
  useEffect(() => {
    if (!active || !state || !showDetails) return;
    const frame = requestAnimationFrame(() => {
      if (mode === "plan") headingRef.current?.focus({ preventScroll: true });
      else workspaceRef.current?.querySelector<HTMLElement>("[data-question] input,[data-question] textarea,[data-question] select")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, mode, showDetails, state, step]);
  useEffect(() => {
    if (!draftKey) return;
    try { const raw = localStorage.getItem(draftKey); const draft = raw && raw.length <= 50000 ? parseCreationDraft(JSON.parse(raw)) : null; if (!draft) return; currentAnswers.current = draft.answers; dnaRevision.current = draft.dnaRevision; setAnswers(draft.answers); setSavedSnapshot(JSON.stringify(draft.answers)); setLocalStatus("creationRestored"); }
    catch { /* An unreadable local draft never replaces the open project. */ }
  }, [draftKey]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); operation.current = false; attempted.current = false; sequence.current += 1; }; }, []);
  useEffect(() => { onInteractionChange({ dirty, busy }); }, [busy, dirty, onInteractionChange]);
  useEffect(() => () => { onInteractionChange({ dirty: false, busy: false }); }, [onInteractionChange]);
  const save = useCallback(() => {
    if (!draftKey) return;
    try { localStorage.setItem(draftKey, JSON.stringify({ version: 1, dnaRevision: dnaRevision.current, answers })); setSavedSnapshot(JSON.stringify(answers)); setLocalStatus("creationSaved"); }
    catch { setLocalStatus("creationSaveError"); }
  }, [answers, draftKey]);
  useEffect(() => { onSaveStateChange({ save, canSave: Boolean(draftKey) && dirty && !busy }); return () => onSaveStateChange({ save: null, canSave: false }); }, [busy, dirty, draftKey, onSaveStateChange, save]);
  const replaceAnswers = (next: CreationAnswers) => { currentAnswers.current = next; setAnswers(next); setLocalStatus("creationUnsaved"); };
  const confirmFields = (fields: readonly CreationField[]) => {
    const latest = currentAnswers.current, reviewed = new Set(latest.reviewedFields ?? []);
    for (const field of fields) {
      if (!CREATION_STEPS.some(items => items.includes(field))) continue;
      const value = Object.hasOwn(latest, field) ? latest[field] : state?.questionnaire.fields[field].value;
      if (typeof value === "string" && value.trim() || Array.isArray(value) && value.some(item => item.trim())) reviewed.add(field);
    }
    replaceAnswers({ ...latest, reviewedFields: [...reviewed] });
  };
  const read = useCallback(async (refresh = false) => {
    if (!enabled || operation.current || generationBusy) return;
    operation.current = true; const operationId = ++sequence.current; setBusy(true); if (!refresh) setError(null);
    try {
      if (refresh && !await confirmInrcy({ title: t("creationRefreshTitle"), message: t("creationRefreshMessage"), confirmLabel: t("creationConfirm"), cancelLabel: t("creationCancel"), variant: "warning" })) return;
      if (!alive.current || operationId !== sequence.current) return;
      controller.current?.abort(); const request = new AbortController(); controller.current = request;
      const reads = !refresh && !state && storageKey
        ? startSiteCreationReads(accountId, request.signal, canPublishTechnical !== false) : null;
      const result = await requestSiteJson<SiteCreationProjectState>("/api/sites/creation-plan", accountId, request.signal);
      if (!alive.current || request.signal.aborted || operationId !== sequence.current) return;
      setStartup(reads);
      if (!refresh && (dnaReviewRequired || dnaRevision.current && dnaRevision.current !== result.dnaRevision && Object.keys(currentAnswers.current).length)) {
        // A successful read stays visible while the professional explicitly reviews the new DNA.
        // Keep their local answers and the old admitted revision until that confirmation.
        setState(result); setValidatedSnapshot(null); setDnaReviewRequired(true); setDetailsView(true); onModeChange("questionnaire"); setError("creationDnaChanged"); return;
      }
      if (refresh) { const next = { ...currentAnswers.current, reviewedFields: [] }; currentAnswers.current = next; setAnswers(next); setLocalStatus("creationUnsaved"); }
      dnaRevision.current = result.dnaRevision; setState(result); setDnaReviewRequired(false); setError(null);
      setValidatedSnapshot(Object.keys(currentAnswers.current).length ? null : JSON.stringify(currentAnswers.current));
    } catch (issue) {
      if (alive.current && operationId === sequence.current) {
        controller.current?.abort();
        setError(siteRequestErrorCode(issue) === "SITE_ACCOUNT_CHANGED" ? "connectionErrorConflict" : "creationLoadError");
      }
    }
    finally { if (operationId === sequence.current) { operation.current = false; if (alive.current) setBusy(false); } }
  }, [accountId, enabled, generationBusy, dnaReviewRequired, onModeChange, t, state, storageKey, canPublishTechnical]);
  useEffect(() => { if (!active || attempted.current || !enabled) return; attempted.current = true; void read(); }, [active, enabled, read]);
  // Reload the business context once after a successful edit in Personnaliser.
  // A changed revision still goes through the existing review of local answers.
  const pendingPersonalization = useRef(false);
  useEffect(() => {
    if (!personalizationOpen) return;
    const changed = () => { pendingPersonalization.current = true; };
    window.addEventListener("inrcy:public-profile-data-saved", changed);
    window.addEventListener("inrcy:ai-configuration-updated", changed);
    return () => {
      window.removeEventListener("inrcy:public-profile-data-saved", changed);
      window.removeEventListener("inrcy:ai-configuration-updated", changed);
    };
  }, [personalizationOpen]);
  useEffect(() => {
    if (!pendingPersonalization.current || personalizationOpen || !active || !enabled || busy || operation.current) return;
    pendingPersonalization.current = false;
    void read();
  }, [active, busy, enabled, personalizationOpen, read]);
  const calculate = async (value: CreationAnswers = answers) => {
    if (!state || operation.current || generationBusy || dnaReviewRequired) return;
    operation.current = true; setBusy(true); setError(null); controller.current?.abort(); const request = new AbortController(); controller.current = request;
    try {
      const result = await requestSiteJson<SiteCreationProjectState>("/api/sites/creation-plan", accountId, request.signal, "POST", { dnaRevision: state.dnaRevision, answers: value });
      if (!alive.current || request.signal.aborted) return;
      setState(result); dnaRevision.current = result.dnaRevision; setValidatedSnapshot(JSON.stringify(value)); setPlanPage(0); onModeChange("plan");
    } catch (issue) { if (alive.current && !request.signal.aborted) setError(siteRequestErrorCode(issue) === "SITE_CONFLICT" ? "creationDnaChanged" : "creationRequestError"); }
    finally { operation.current = false; if (alive.current && !request.signal.aborted) setBusy(false); }
  };
  const valueFor = (field: CreationField) => Object.hasOwn(answers, field) ? answers[field] : state?.questionnaire.fields[field].value;
  const update = (field: CreationField, value: string | string[] | null) => replaceAnswers({ ...answers, [field]: value === "" || Array.isArray(value) && !value.length ? null : value });
  const next = () => {
    const reviewed = new Set(answers.reviewedFields || []);
    for (const field of CREATION_STEPS[step]) { const value = valueFor(field); if (value != null && value !== "" && (!Array.isArray(value) || value.length)) reviewed.add(field); }
    const updated = { ...answers, reviewedFields: [...reviewed] }; replaceAnswers(updated);
    if (step < CREATION_STEPS.length - 1) setStep(current => current + 1); else void calculate(updated);
  };
  const onFieldsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (busy || event.key !== "Enter" || event.repeat || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
      || event.nativeEvent.isComposing || event.keyCode === 229 || !(event.target instanceof HTMLInputElement)
      || !["text", "email", "tel"].includes(event.target.type)) return;
    event.preventDefault(); event.stopPropagation(); next();
  };
  const onProgressKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = event.key === "Home" ? 0 : event.key === "End" ? CREATION_STEPS.length - 1
      : event.key === "ArrowLeft" ? Math.max(0, index - 1) : event.key === "ArrowRight" ? Math.min(CREATION_STEPS.length - 1, index + 1) : null;
    if (busy || target === null) return;
    event.preventDefault(); event.stopPropagation();
    progressRef.current?.querySelector<HTMLButtonElement>(`[data-creation-step="${target}"]`)?.focus({ preventScroll: true });
  };
  const edit = (field?: string) => { const index = field ? CREATION_STEPS.findIndex(items => items.includes(field as CreationField) || field === "publicContact" && items.includes("publicEmail")) : 0; setStep(Math.max(0, index)); setDetailsView(true); onModeChange("questionnaire"); };
  const optionLabel = (question: SiteCreationProjectQuestion, option: string) => question.id === "language" ? new Intl.DisplayNames(locale, { type: "language" }).of(option) || option : t(`creationOption_${option}`);
  const field = (question: SiteCreationProjectQuestion) => {
    const id = question.id, value = valueFor(id), original = state!.questionnaire.fields[id];
    const source = Object.hasOwn(answers, id) ? "answer" : original.source;
    const confirmed = Object.hasOwn(answers, id) || answers.reviewedFields?.includes(id) || original.confirmed;
    const descriptionId = `creation-source-${id}${question.kind === "list" ? ` creation-hint-${id}` : ""}`;
    const options = "options" in question ? question.options as readonly string[] : [];
    return <div key={id} className={css.field} data-question={id} data-kind={question.kind}><div className={css.fieldHeading}><label id={`creation-label-${id}`} htmlFor={question.kind === "multiple_choice" ? undefined : `creation-${id}`}>{t(`creationField_${id}`)}<span>{t(question.required ? "creationRequired" : "creationOptional")}</span></label><small id={`creation-source-${id}`} data-confirmed={confirmed && value != null ? "true" : "false"}>{t(confirmed && value != null ? "creationConfirmed" : `creationSource_${source}`)}</small></div>
      {question.kind === "choice" ? <select id={`creation-${id}`} aria-describedby={descriptionId} aria-required={question.required} value={typeof value === "string" ? value : ""} disabled={busy} onChange={event => update(id, event.target.value)}><option value="">{t("creationChoose")}</option>{options.map(option => <option value={option} key={option}>{optionLabel(question, option)}</option>)}</select> : question.kind === "multiple_choice" ? <div className={css.options} role="group" aria-labelledby={`creation-label-${id}`} aria-describedby={descriptionId}>{options.map(option => <label key={option} title={optionLabel(question, option)}><input type="checkbox" checked={Array.isArray(value) && value.includes(option)} disabled={busy} onChange={event => update(id, event.target.checked ? [...(Array.isArray(value) ? value : []), option] : (Array.isArray(value) ? value : []).filter(item => item !== option))} /><span>{optionLabel(question, option)}</span></label>)}</div> : question.kind === "long_text" || question.kind === "list" ? <><textarea id={`creation-${id}`} aria-describedby={descriptionId} aria-required={question.required} maxLength={question.kind === "list" ? 1932 : creationFieldLimit(id)} value={Array.isArray(value) ? value.join("\n") : value || ""} disabled={busy} onChange={event => update(id, question.kind === "list" ? event.target.value.split("\n").slice(0, 12) : event.target.value)} />{question.kind === "list" ? <small id={`creation-hint-${id}`} className={css.fieldHint}>{t("creationListHint")}</small> : null}</> : <input id={`creation-${id}`} aria-describedby={descriptionId} aria-required={question.required} type={question.kind === "email" ? "email" : question.kind === "phone" ? "tel" : "text"} maxLength={creationFieldLimit(id)} value={typeof value === "string" ? value : ""} disabled={busy} onChange={event => update(id, event.target.value)} autoComplete="off" />}
    </div>;
  };
  const summaryFields: CreationField[] = CREATION_STEPS.flat();
  const items = state ? planView === "requirements" ? state.plan.requirements : planView === "steps" ? state.plan.steps : summaryFields : [];
  const summaryValue = (id: CreationField) => {
    const value = state?.questionnaire.fields[id].value; if (value == null) return t("creationMissingValue");
    const question = state?.questions.find(item => item.id === id);
    return Array.isArray(value) ? value.map(item => question && "options" in question ? optionLabel(question, item) : item).join(" · ") : question && "options" in question ? optionLabel(question, String(value)) : String(value);
  };
  if (!state && !error && enabled) return active ? <SiteWorkspaceLoading label={t("creationLoading")} /> : null;
  return <section ref={workspaceRef} className={css.workspace} hidden={!active} data-site-creation data-dna-review-required={dnaReviewRequired || undefined} data-view={showDetails ? mode : "generation"}>
    {error ? <div className={css.notice} role="alert"><span>{t(error)}</span><button type="button" disabled={busy} onClick={() => dnaReviewRequired ? void read(true) : !state ? void read() : setDetails(error)}>{t(dnaReviewRequired ? "creationRefresh" : !state ? "connectionRetry" : "workspaceDetails")}</button></div> : null}
    {state ? <div className={css.generation} data-creation-generation hidden={showDetails}><SiteGenerationExperience startup={startup} generationWindow={generationWindow} aiEdits={aiEdits} onAiEditsRefresh={onAiEditsRefresh} onRecharge={onRecharge} onDeleted={onDeleted}
      canPublishTechnical={canPublishTechnical} canManageDomains={canManageDomains} canPurchaseDomains={canPurchaseDomains} canSuggestDomains={canSuggestDomains} canSelectDomain={canSelectDomain} accountId={accountId} preparation={state} answers={answers} storageKey={storageKey}
      enabled={enabled && !requestBusy && !dnaReviewRequired} active={active && !showDetails}
      onAnswersChange={replaceAnswers} onConfirmFields={confirmFields} onOpenDetails={edit} onBusyChange={setGenerationBusy}
      incomingDraft={incomingDraft} onIncomingDraftConsumed={onIncomingDraftConsumed}
    /></div> : null}
    <div className={css.detailsWorkspace} data-creation-questionnaire hidden={Boolean(state) && !showDetails}>
    <header className={css.header}><div><span>{t(!state ? "tab_create" : mode === "questionnaire" ? "creationStep" : "creationPlan")} {state && mode === "questionnaire" ? `${step + 1}/${CREATION_STEPS.length}` : ""}</span><h2 ref={headingRef} tabIndex={-1}>{t(!state ? "tab_create" : mode === "questionnaire" ? `creationStepTitle_${step}` : "creationPlan")}</h2></div><div className={css.headerActions}>{state ? <button type="button" data-creation-return disabled={busy} onClick={() => { setDetailsView(false); onModeChange("questionnaire"); }}>{t("workspaceBack")}</button> : null}<button type="button" data-creation-refresh disabled={busy || !enabled} onClick={() => void read(true)}>{t("creationRefresh")}</button></div></header>
    {state && confirmations ? <nav className={css.progress} aria-label={t("creationQuestionnaire")} data-creation-progress>
      <ol ref={progressRef} className={css.progressTrack}>{CREATION_STEPS.map((_, index) => {
        const remaining = confirmations.byStep[index];
        const label = `${t("creationStep")} ${index + 1}/${CREATION_STEPS.length} · ${t(`creationStepTitle_${index}`)}${remaining ? ` · ${t("creationStatus_needs_confirmation")} ${remaining}` : ""}`;
        return <li key={index}><button className={css.progressStep} type="button" data-creation-step={index}
          data-state={mode === "questionnaire" && index === step ? "current" : index < step || mode === "plan" && index === step ? "visited" : "upcoming"}
          data-needs-confirmation={remaining > 0 ? "true" : "false"} aria-current={mode === "questionnaire" && index === step ? "step" : undefined}
          aria-label={label} title={t(`creationStepTitle_${index}`)} disabled={busy}
          onKeyDown={event => onProgressKeyDown(event, index)} onClick={() => { setStep(index); setDetailsView(true); onModeChange("questionnaire"); }}>
          <span className={css.progressIndex} aria-hidden="true">{index + 1}</span>
        </button></li>;
      })}</ol>
      <div className={css.progressMeta}><span>{t(mode === "plan" ? "creationPlan" : "creationQuestionnaire")}</span><strong data-creation-confirmations data-count={confirmations.remaining} aria-live="polite" aria-atomic="true">{t("creationStatus_needs_confirmation")} · {confirmations.remaining}</strong></div>
    </nav> : null}
    {busy && !state ? <p className={css.empty} role="status">{t("creationLoading")}</p> : !state ? <p className={css.empty}>{t(enabled ? "creationLoadError" : "connectionLoading")}</p> : mode === "questionnaire" ? <><p className={css.context}>{t(state.dnaAvailable ? "creationDnaHint" : "creationNoDna")}</p><div className={css.fields} onKeyDown={onFieldsKeyDown}>{CREATION_STEPS[step].map(id => state.questions.find(question => question.id === id)).filter((question): question is SiteCreationProjectQuestion => Boolean(question)).map(field)}</div><footer className={css.questionFooter}><button type="button" disabled={busy || step === 0} onClick={() => setStep(current => current - 1)}>{t("creationPrevious")}</button><span className={css.localStatus} role={localStatus === "creationSaveError" ? "alert" : "status"} title={t(localStatus)}>{t(dirty && localStatus !== "creationSaveError" ? "creationUnsaved" : localStatus)}</span><button className={css.primary} type="button" disabled={busy} onClick={next}>{t(busy ? "creationCalculating" : step === CREATION_STEPS.length - 1 ? "creationCalculate" : "creationNext")}</button></footer></> : <><p className={css.planNotice}>{t("creationPlanNotice")}</p>{!planCurrent ? <div className={css.empty}><p>{t("creationPlanOutdated")}</p><button className={css.primary} type="button" disabled={busy} onClick={() => void calculate()}>{t(busy ? "creationCalculating" : "creationCalculate")}</button></div> : <><div className={css.planToolbar}><span>{t(`creationStatus_${state.plan.status}`)}</span><select aria-label={t("creationPlanView")} value={planView} disabled={busy} onChange={event => { setPlanView(event.target.value as typeof planView); setPlanPage(0); }}><option value="summary">{t("creationSummary")}</option><option value="requirements">{t("creationRequirements")} · {state.plan.requirements.length}</option><option value="steps">{t("creationSteps")}</option></select><button type="button" onClick={() => edit()} disabled={busy}>{t("creationEdit")}</button></div><div className={css.planItems}>{items.slice(planPage * rows, (planPage + 1) * rows).map((item, index) => typeof item === "string" ? <article key={item}><div><strong>{t(`creationField_${item}`)}</strong><p title={summaryValue(item)}>{summaryValue(item)}</p></div><button type="button" onClick={() => edit(item)}>{t("creationEdit")}</button></article> : "code" in item ? <article key={`${item.code}-${item.field || index}`}><div>{item.field ? <strong>{t(`creationField_${item.field}`)}</strong> : null}<p>{t(`creationRequirement_${item.code}`)}</p></div>{item.field ? <button type="button" onClick={() => edit(item.field)}>{t("creationEdit")}</button> : null}</article> : <article key={item.id}><strong>{t(`creationPlanStep_${item.id}`)}</strong><small>{t(`creationStatus_${item.status}`)}</small></article>)}</div><footer className={css.pager}><span>{t("workspacePage")} {planPage + 1}/{Math.max(1, Math.ceil(items.length / rows))}</span><div><button type="button" disabled={!planPage} onClick={() => setPlanPage(current => current - 1)}>{t("creationPrevious")}</button><button type="button" disabled={(planPage + 1) * rows >= items.length} onClick={() => setPlanPage(current => current + 1)}>{t("workspaceNext")}</button></div></footer></>}</>}
    </div>
    <HelpModal open={Boolean(details)} onClose={() => setDetails(null)} title={t("workspaceDetails")} nativeLayer variant="guide"><p className={css.details}>{details ? t(details) : null}</p></HelpModal>
  </section>;
}
