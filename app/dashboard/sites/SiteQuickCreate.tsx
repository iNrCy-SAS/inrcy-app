"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { SiteGenerationExperienceProps } from "./SiteGenerationExperience";
import type { CreationAnswers, CreationField } from "./siteCreationDraft";
import type { SiteCreationProjectState } from "@/lib/sites/step4Contracts";
import { planSitePagesForCount } from "@/lib/sites/sitePagePlanning";
import type { SiteBlockTarget, SiteGeneratedProject, SiteRefinementMode } from "@/lib/sites/generationContracts";
import type { SiteDomainLaunch } from "@/lib/sites/domainLaunchContracts";
import { SITE_IMPORTED_COMPOSITION_INSTRUCTION, siteNeedsImportedComposition } from "@/lib/sites/siteImportComposition";
import DomainRegistrationPanel from "./DomainRegistrationPanel";
import { canShowDomainRegistration } from "./domainRegistrationClient";
import { requestSiteJson, siteConnectionErrorKey, SiteConnectionRequestError } from "./siteConnectionClient";
import { confirmInrcy } from "@/lib/inrcyDialog";
import { generatedSiteStorageKey, parseSiteGenerationResult } from "./siteGeneratedProject";
import { sitePreviewIntent, generatePreview, refinePreview } from "./siteCreateClient";
import { launchDirectSite, readDirectSiteState, directProjectHash } from "./siteDirectClient";
import { waitForDirectPublicAvailability } from "./siteDirectAvailabilityClient";
import { checkpointSiteDraftPreview, checkpointSitePreflight, savedSitePreflightFromDraft, validateSiteDraftHandoff, type SiteDraftHandoff } from "./sitePreflightDraftClient";
import { abandonSiteGenerationRequest, readSiteGenerationJournal, resumeSiteGeneration, siteGenerationReference, type SiteGenerationRequestJournal } from "./siteGenerationRecoveryClient";
import { readSiteDraftRecovery, siteDraftFromRecovery, siteDraftRecoveryDisposition, type SiteDraftRecovery } from "./siteDraftRecoveryClient";
import SiteCreateMedia from "./SiteCreateMedia";
import { useSiteLibraryPhotos } from "./useSiteLibraryPhotos";
import { selectSiteCreateMedia, siteLibraryPhotoAlt } from "./siteCreateMediaClient";
import type { SiteMediaLibraryItem } from "@/lib/sites/mediaContracts";
import { enrichSiteProjectMedia, siteCreationImageCredits, siteCreationMediaPlan, siteCreationMediaPolicy, siteCreationMediaPolicyPlan, siteMediaPolicyMatchesSelection, parseSiteCreateMediaSelection } from "./siteCreateMediaClient";
import SiteFullPreview from "./SiteFullPreview";
import { SiteImagesRequestError } from "./siteImagesClient";
import DomainSelection from "./DomainSelection";
import SiteDomainLaunchStatus from "./SiteDomainLaunchStatus";
import { isCompletedDomainLaunchIntent, launchSiteDomain, readSiteDomainLaunchState, siteDomainMatchesProject } from "./siteDomainLaunchClient";
import { domainSelectionStorageKey, parseStoredDomainSelection } from "./domainSelectionClient";
import { emptySiteQuickDraft, encodeSiteQuickDraft, parseSiteQuickDraft, quickDraftKey, legacyQuickDraftKey, quickInputSignature,
  quickMediaSignature, quickPreferenceAnswers, quickPageCount, quickGenerationPages, projectMediaSelection, QUICK_DRAFT_LIMIT,
  SITE_DIRECTION_PRESETS, siteDirectionChoice, type SiteDirectionPreset, type SiteQuickDraft } from "./siteQuickCreateDraft";
import css from "./SiteQuickCreate.module.css";

type Props = SiteGenerationExperienceProps & { incomingDraft?: SiteDraftHandoff | null; onIncomingDraftConsumed?: (draftKey: string) => void };
const unresolvedIntent = (intent: SiteQuickDraft["directIntent"]) => Boolean(intent && intent.status !== "applied");
const pendingGeneration = (journal: SiteGenerationRequestJournal | null | undefined) => Boolean(journal && !["completed", "known_failed"].includes(journal.status));
const pendingDraftWork = (draft: SiteQuickDraft) => Boolean(draft.imagePending || draft.mediaRecoveryBlocked || pendingGeneration(draft.generationJournal)
  || unresolvedIntent(draft.directIntent) || (draft.launchJournal?.publication ? draft.launchJournal.publication.status !== "applied" : draft.launchJournal?.preparation?.requestId));
export function SitePageCountPicker({ count, disabled, onChange, t }: { count: number; disabled: boolean; onChange: (count: number) => void; t: (key: string, values?: { count: number }) => string }) {
  return <fieldset className={css.pagePicker} disabled={disabled} data-site-page-picker>
    <legend>{t("pageCountLabel")} <small>{t("pageCountIncluded")}</small></legend>
    <div>{[3, 4, 5, 6, 7, 8].map(value => {
      const size = t("pageCountOption", { count: value }), name = t("siteProgramName" + value);
      return <button key={value} type="button" className={css.secondary} aria-label={size} aria-describedby={`site-program-description-${value}`} aria-pressed={count === value} onClick={() => onChange(value)}>
        <span>{size}</span><strong id={`site-program-description-${value}`}>{name}</strong>
      </button>;
    })}</div>
    <p role="status">{t("pagePlan" + count)}</p>
    <details><summary aria-label={t("siteCompositionHelpTitle")}>ⓘ</summary><p>{t("siteCompositionHelp")}</p></details>
  </fieldset>;
}
function SiteDirectionPicker({ choice, disabled, t, onChange }: { choice?: SiteDirectionPreset; disabled: boolean; t: (key: string) => string; onChange: (value: SiteDirectionPreset) => void }) {
  const group = useId();
  return <fieldset className={css.directionPicker} disabled={disabled} data-site-direction-picker>
    <legend>{t("generationStyleLabel")}</legend>
    <div>{SITE_DIRECTION_PRESETS.map(value => <label key={value} data-preset={value}>
      <input type="radio" name={group} value={value} checked={value === choice} aria-label={t("generationStyle" + value)} aria-describedby={group + value} onChange={() => onChange(value)} />
      <span className={css.compositionSample} aria-hidden="true" />
      <strong>{t("generationStyle" + value)}</strong>
      <small id={group + value}>{t("generationStylePrompt" + value)}</small>
    </label>)}</div>
  </fieldset>;
}
export default function SiteQuickCreate({ accountId, preparation, enabled, active, storageKey, onAnswersChange, onBusyChange, onProjectChange, incomingDraft, onIncomingDraftConsumed }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale();
  const [draft, setDraft] = useState<SiteQuickDraft>(() => emptySiteQuickDraft(accountId)), draftRef = useRef(draft);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const [phase, setPhase] = useState<"form" | "generating" | "result" | "domain" | "launch">("form");
  const [stage, setStage] = useState("quickStageSite"), [busy, setBusy] = useState(false), [mediaBusy, setMediaBusy] = useState(false);
  const [preview, setPreview] = useState(false), [error, setError] = useState<string | null>(null);
  const [queued,setQueued] = useState(false);
  const [publicPending, setPublicPending] = useState(false);
  const [recoveryCandidate, setRecoveryCandidate] = useState<SiteDraftRecovery | null>(null), [recoveryKeptLocal, setRecoveryKeptLocal] = useState(false);
  const [recoveryReadKey, setRecoveryReadKey] = useState<string | null>(null), recoveryCheckedKey = useRef<string | null>(null);
  const [technicalUrl, setTechnicalUrl] = useState<string | null>(null), [publicationMatchesPreview, setPublicationMatchesPreview] = useState(false);
  const [domainLaunch, setDomainLaunch] = useState<SiteDomainLaunch | null>(null), [matchedDomainProject, setMatchedDomainProject] = useState<SiteGeneratedProject | null>(null);
  const [domainLaunchAllowed, setDomainLaunchAllowed] = useState(false);
  const controller = useRef<AbortController | null>(null), alive = useRef(true), sequence = useRef(0), locked = useRef(false);
  const mediaBusyRef = useRef(mediaBusy); mediaBusyRef.current = mediaBusy;
  const domainReadSequence = useRef(0);
  const recoverySequence = useRef(0), consumedHandoff = useRef<string | null>(null);
  const cacheKey = quickDraftKey(storageKey), legacyKey = legacyQuickDraftKey(storageKey), localKey = generatedSiteStorageKey(storageKey), domainKey = domainSelectionStorageKey(storageKey);
  const scopeRef = useRef(cacheKey); scopeRef.current = cacheKey;
  const observedDraft = useRef<{ key: string; raw: string | null; watch?: "current" | "conflict" } | null>(null);
  const [conflictKey, setConflictKey] = useState<string | null>(null);
  const scopeReady = Boolean(cacheKey && hydratedKey === cacheKey && draft.accountId === accountId && conflictKey !== cacheKey);
  const result = scopeReady ? draft.result : null, domain = scopeReady ? draft.domain : null;
  const importedProject = Boolean(result?.project.importSource), compositionRequired = Boolean(result && siteNeedsImportedComposition(result.project));
  const currentDomainLaunch = domainLaunch?.domain === domain?.domain ? domainLaunch : null;
  const domainMatchesPreview = Boolean(currentDomainLaunch?.live && result?.project === matchedDomainProject);
  const operationBusy = busy || mediaBusy, recoveryPending = Boolean(recoveryCandidate && !recoveryKeptLocal);
  const generationPending = scopeReady && pendingGeneration(draft.generationJournal);
  const imagePlan = draft.imagePolicy && siteMediaPolicyMatchesSelection(draft.imagePolicy, draft.media)
    && (draft.imagePolicy.mode === "legacy" || draft.imagePolicy.targetCount === siteCreationMediaPlan(quickPageCount(draft), draft.media).targetCount) ? siteCreationMediaPolicyPlan(draft.imagePolicy)
    : generationPending ? siteCreationMediaPolicyPlan(siteCreationMediaPolicy(quickPageCount(draft), draft.media, true)) : siteCreationMediaPlan(quickPageCount(draft), draft.media);
  const imageCollection = draft.imagePending && "version" in draft.imagePending ? draft.imagePending : null;
  const recoveryLoading = scopeReady && active && recoveryReadKey !== cacheKey, working = operationBusy || recoveryPending || recoveryLoading;
  const suggestPhotos = Boolean(active && enabled && scopeReady && !recoveryLoading && !recoveryPending && !incomingDraft && !draft.result && !draft.imagePending && !draft.generationJournal && !draft.media.images.length);
  const libraryPhotos = useSiteLibraryPhotos(accountId, suggestPhotos, quickPageCount(draft));
  const excludedLibraryPhotos = draft.excludedLibraryPhotoIds ?? [];
  const selectedLibraryPhotos = libraryPhotos.items.filter(item => !excludedLibraryPhotos.includes(item.id));
  const plannedAiPhotos = Math.max(0, imagePlan.imageCount - selectedLibraryPhotos.length);
  const resetUnavailable = useRef(true);
  resetUnavailable.current = !active || !enabled || !scopeReady || recoveryLoading || recoveryPending || Boolean(incomingDraft) || mediaBusy;
  const value = (field: CreationField): unknown => preparation.questionnaire.fields[field].value;
  const company = typeof value("companyName") === "string" ? value("companyName") as string : "";
  const description = typeof value("description") === "string" ? value("description") as string : "";
  const services = Array.isArray(value("services")) ? value("services") as string[] : [];
  const acceptedPagesRef = useRef<SiteGeneratedProject["pages"][number]["id"][] | undefined>(undefined);
  const preparedPages = preparation.questionnaire.fields.pages;
  acceptedPagesRef.current = preparedPages.source === "answer" && Array.isArray(preparedPages.value) ? preparedPages.value as SiteGeneratedProject["pages"][number]["id"][] : undefined;

  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); sequence.current += 1; locked.current = false; }; }, []);
  useEffect(() => { onBusyChange(operationBusy); return () => onBusyChange(false); }, [operationBusy, onBusyChange]);
  useEffect(() => { onProjectChange?.(result?.project ?? null); }, [result?.project, onProjectChange]);
  useEffect(() => {
    controller.current?.abort(); sequence.current += 1; domainReadSequence.current += 1; locked.current = false; setBusy(false); setQueued(false); setPublicPending(false); setMediaBusy(false); setPreview(false); setTechnicalUrl(null); setPublicationMatchesPreview(false); setDomainLaunch(null); setMatchedDomainProject(null); setDomainLaunchAllowed(false); setError(null);
    setRecoveryCandidate(null); setRecoveryKeptLocal(false); setRecoveryReadKey(null); recoveryCheckedKey.current = null;
    recoverySequence.current++; consumedHandoff.current = null;
    let restored = emptySiteQuickDraft(accountId, acceptedPagesRef.current, "Authentic");
    observedDraft.current = null; setConflictKey(null);
    const read = (key: string | null): unknown => {
      if (!key) return null;
      const raw = localStorage.getItem(key);
      if (key === cacheKey && (raw === null || raw.length <= QUICK_DRAFT_LIMIT)) observedDraft.current = { key, raw };
      return raw && raw.length <= QUICK_DRAFT_LIMIT ? JSON.parse(raw) as unknown : null;
    };
    try {
      const current = read(cacheKey);
      if (current) restored = parseSiteQuickDraft(current, accountId) ?? restored;
      else {
        const legacy = read(legacyKey); restored = parseSiteQuickDraft(legacy, accountId) ?? restored;
        if (!restored.result) {
          const previous = read(localKey) as { result?: unknown } | null, parsed = parseSiteGenerationResult(previous?.result, accountId);
          const media = parsed ? parseSiteCreateMediaSelection(projectMediaSelection(parsed.project), accountId) : null;
          if (parsed && media) restored = { ...restored, directionChoice: undefined, result: parsed, pageCount: parsed.project.pages.length, answers: { pages: parsed.project.pages.map(page => page.id) }, media, enrichmentComplete: media.images.length > 0, enrichedMediaSignature: media.images.length ? quickMediaSignature(media) : null };
        }
      }
      if (!restored.startedFromDna && !restored.domain) restored.domain = parseStoredDomainSelection(read(domainKey), accountId);
    } catch { /* A missing/corrupt browser draft never starts a request or becomes provider proof. */ }
    draftRef.current = restored; setDraft(restored); setPhase(restored.result && restored.enrichmentComplete ? "result" : "form"); setHydratedKey(cacheKey);
  }, [accountId, cacheKey, legacyKey, localKey, domainKey]);

  useEffect(() => {
    if (!scopeReady || !active || !result) return;
    const abort = new AbortController(), scopedKey = cacheKey, project = result.project, revision = ++domainReadSequence.current;
    const valid = () => alive.current && !abort.signal.aborted && scopeRef.current === scopedKey && revision === domainReadSequence.current;
    setPublicationMatchesPreview(false); setMatchedDomainProject(null); setTechnicalUrl(null); setPublicPending(false);
    void Promise.allSettled([readSiteDomainLaunchState(accountId, abort.signal), readDirectSiteState(accountId, abort.signal)]).then(async results => {
      if (!valid()) return;
      if (results[0].status === "fulfilled") {
        const { launch, launchAllowed } = results[0].value; setDomainLaunch(launch); setDomainLaunchAllowed(launchAllowed);
      }
      if (results[1].status === "fulfilled") {
        const direct = results[1].value;
        if (direct.site && direct.publication?.status === "applied") {
          setPublicPending(true);
          await waitForDirectPublicAvailability({ accountId, publication: direct.publication, signal: abort.signal });
          if (!valid()) return; setTechnicalUrl(direct.site.technicalUrl);
          if (direct.publication.projectHash === await directProjectHash(project) && valid()) setPublicationMatchesPreview(true);
          if (results[0].status === "fulfilled" && await siteDomainMatchesProject(results[0].value.launch, project) && valid()) setMatchedDomainProject(project);
        }
      }
    }).catch(() => { /* An unavailable public proof never restores a cached claim of being live. */ }).finally(() => { if (valid()) setPublicPending(false); });
    return () => abort.abort();
  }, [accountId, active, cacheKey, domain, result, scopeReady]);

  const assertCurrentDraft = useCallback(() => {
    const seen = observedDraft.current;
    if (!cacheKey || scopeRef.current !== cacheKey || !seen || seen.key !== cacheKey) throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE");
    if (seen.watch === "conflict") throw new SiteConnectionRequestError("SITE_LOCAL_DRAFT_CHANGED");
    let raw: string | null;
    try { raw = localStorage.getItem(cacheKey); }
    catch { throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE"); }
    if (raw !== seen.raw) {
      seen.watch = "conflict"; setConflictKey(cacheKey);
      controller.current?.abort(); recoverySequence.current++; domainReadSequence.current++;
      throw new SiteConnectionRequestError("SITE_LOCAL_DRAFT_CHANGED");
    }
    seen.watch = "current";
  }, [cacheKey]);
  const store = useCallback((next: SiteQuickDraft, strict = false, serverBacked = false, checkCurrent?: () => void) => {
    if (!cacheKey || scopeRef.current !== cacheKey || next.accountId !== accountId) {
      if (strict) throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE"); return false;
    }
    if (observedDraft.current?.watch === "conflict") {
      if (strict || serverBacked) throw new SiteConnectionRequestError("SITE_LOCAL_DRAFT_CHANGED"); return false;
    }
    try {
      const raw = encodeSiteQuickDraft(next);
      if (checkCurrent) checkCurrent();
      else if (observedDraft.current?.watch) assertCurrentDraft();
      const watch = observedDraft.current?.watch;
      localStorage.setItem(cacheKey, raw); observedDraft.current = { key: cacheKey, raw, watch }; return true;
    } catch (issue) {
      if (issue instanceof SiteConnectionRequestError && (strict || serverBacked)) throw issue;
      if (issue instanceof SiteConnectionRequestError && issue.code === "SITE_LOCAL_DRAFT_CHANGED") return false;
      if(!serverBacked)setError("quickDraftStorageError"); if (strict) throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE"); return false;
    }
  },[cacheKey,accountId,assertCurrentDraft]);
  const update = (patch: Partial<SiteQuickDraft>, strict = false, serverBacked = false) => {
    if (!scopeReady || scopeRef.current !== cacheKey) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
    const next = { ...draftRef.current, ...patch }, watching = Boolean(observedDraft.current?.watch);
    if (watching && !store(next, strict, serverBacked) && observedDraft.current?.watch === "conflict") return draftRef.current;
    draftRef.current = next; setDraft(next);
    if (!watching) store(next, strict, serverBacked);
    return next;
  };
  const changePageCount = (count: number) => {
    const current = draftRef.current;
    if (current.imagePending || pendingGeneration(current.generationJournal) || count === quickPageCount(current)) return;
    const plan = planSitePagesForCount(count);
    if (plan) update({ pageCount: count, answers: { ...current.answers, pages: plan.pageIds }, imagePolicy: siteCreationMediaPolicy(count, current.media) });
  };
  const changeDirection = (preset: SiteDirectionPreset) => {
    const current = draftRef.current;
    if (pendingDraftWork(current) || (current.result && !current.enrichmentComplete) || current.result?.project.importSource) return;
    update({ directionChoice: siteDirectionChoice(preset, t("generationStylePrompt" + preset)) });
  };
  const changeMedia = (selection: unknown) => {
    const current = draftRef.current;
    if (current.imagePending || pendingGeneration(current.generationJournal)) return;
    const media = parseSiteCreateMediaSelection(selection, accountId);
    if (!media || quickMediaSignature(media) === quickMediaSignature(current.media)) return;
    const count = current.result?.project.importSource ? current.result.project.pages.length : quickPageCount(current);
    update({ media, imagePolicy: siteCreationMediaPolicy(count, media),
      ...(current.result && quickMediaSignature(media) !== current.enrichedMediaSignature ? { enrichmentComplete: false } : {}) });
  };
  const run = async (task: (signal: AbortSignal, valid: () => boolean) => Promise<void>, serverCheckpointAllowed: boolean | "verify-current" = false, resumeGenerationAllowed = false) => {
    if (!enabled || !scopeReady || locked.current || mediaBusy || recoveryPending || recoveryCheckedKey.current !== cacheKey) return;
    if (pendingGeneration(draftRef.current.generationJournal) && !resumeGenerationAllowed) { setError("generationRecoveryPending"); return; }
    const scopedKey = cacheKey; locked.current = true; setBusy(true); setQueued(false); setError(null); const revision = ++sequence.current, abort = new AbortController(); controller.current?.abort(); controller.current = abort;
    const valid = () => alive.current && !abort.signal.aborted && revision === sequence.current && scopeRef.current === scopedKey;
    try {
      if (serverCheckpointAllowed === "verify-current") assertCurrentDraft();
      else store(draftRef.current, !serverCheckpointAllowed, serverCheckpointAllowed);
      await task(abort.signal, valid);
    }
    catch (issue) {
      if (valid()) {
        const code = issue instanceof SiteConnectionRequestError || issue instanceof SiteImagesRequestError ? issue.code : null;
        setError(code === "SITE_CREATION_BUDGET_EXCEEDED" ? "creationBudgetExceeded" : code === "SITE_IMAGE_QUOTA_REACHED" ? "mediaCollectionQuota" : code === "SITE_IMAGE_QUOTE_CHANGED" ? "mediaCollectionPriceChanged" : code === "SITE_IMAGE_PENDING_CONTEXT_CHANGED" ? "mediaCollectionContextChanged" : code?.startsWith("SITE_IMAGE_") ? "mediaCollectionInterrupted" : code === "SITE_SQL_CAPACITY_UNAVAILABLE" ? siteConnectionErrorKey(code) : code === "SITE_SERVICES_DETAILS_REQUIRED" ? "pageServicesDetailsRequired" : code === "SITE_REFINEMENT_MODE_REQUIRED" ? "refinementModeRequired" : code === "SITE_AI_PIPELINE_RECOVERY_REQUIRED" ? "generationPipelineRecovery" : code === "SITE_CREATION_BRIEF_REQUIRED" ? "quickNeedsDna" : code === "SITE_LOCAL_DRAFT_CHANGED" ? "workspaceErrorChanged" : code === "SITE_CREATE_STORAGE_UNAVAILABLE" ? "quickDraftStorageError" : code === "SITE_GENERATION_RECOVERY_PENDING" ? "generationRecoveryPending" : code === "SITE_GENERATION_ATTEMPT_FAILED" ? "generationRecoveryFailed" : code === "SITE_PUBLISH_RECONCILIATION_REQUIRED" ? "draftRecoveryPublicationPending" : code?.startsWith("SITE_DOMAIN_") ? "domainLaunchError" : code?.startsWith("SITE_STATIC_") ? "directPublishError" : "generationError");
        if (code === "SITE_CREATION_BRIEF_REQUIRED" || code === "SITE_SERVICES_DETAILS_REQUIRED") setPhase("form");
      }
    } finally { if (revision === sequence.current && alive.current && scopeRef.current === scopedKey) { setBusy(false); setQueued(false); locked.current = false; } }
  };
  const adoptRecovery = useCallback((saved: SiteDraftRecovery) => {
    if (!enabled || !active || !scopeReady || !alive.current || scopeRef.current !== cacheKey || locked.current || mediaBusyRef.current || saved.intent.accountId !== accountId) return;
    const next = siteDraftFromRecovery(accountId, preparation.dnaRevision, saved);
    next.pageCount = saved.project.pages.length; next.answers = { ...next.answers, pages: saved.project.pages.map(page => page.id) };
    if (pendingGeneration(draftRef.current.generationJournal)) next.generationJournal = draftRef.current.generationJournal;
    controller.current?.abort(); sequence.current += 1; domainReadSequence.current += 1;
    draftRef.current = next; setDraft(next); store(next, false, true); setPhase("result"); setPreview(false); setError(null);
    setTechnicalUrl(null); setPublicationMatchesPreview(false); setDomainLaunch(null); setMatchedDomainProject(null); setDomainLaunchAllowed(false);
    setRecoveryCandidate(null); setRecoveryKeptLocal(false);
  }, [accountId, cacheKey, preparation.dnaRevision, store, enabled, active, scopeReady]);
  useEffect(() => {
    if (!scopeReady || !active) return;
    const abort = new AbortController(), scopedKey = cacheKey, revision = ++recoverySequence.current;
    recoveryCheckedKey.current = null; setRecoveryReadKey(null);
    const valid = () => alive.current && !abort.signal.aborted && scopeRef.current === scopedKey && recoverySequence.current === revision;
    void Promise.allSettled([readSiteDraftRecovery(accountId, abort.signal), readSiteGenerationJournal(accountId, abort.signal)]).then(async results => {
      if (!valid() || results.some(result => result.status === "rejected" && result.reason instanceof SiteConnectionRequestError && result.reason.code === "SITE_ACCOUNT_CHANGED")) return;
      let saved = results[0].status === "fulfilled" ? results[0].value : null;
      const journal = results[1].status === "fulfilled" ? results[1].value : null;
      if (!saved && journal?.status === "completed" && journal.draft) saved = { ...await savedSitePreflightFromDraft(journal.draft, accountId), publicationRequested: false };
      if (!valid()) return;
      if (saved) {
        const disposition = siteDraftRecoveryDisposition(draftRef.current, saved);
        if (disposition === "empty" && enabled && !locked.current && !mediaBusyRef.current) adoptRecovery(saved);
        else if (disposition !== "same") { setRecoveryCandidate(saved); setRecoveryKeptLocal(false); }
      }
      if (journal && (["processing", "unknown"].includes(journal.status) || draftRef.current.generationJournal?.recovery.draftKey === journal.recovery.draftKey)) {
        const next = { ...draftRef.current, generationJournal: siteGenerationReference(accountId, journal, draftRef.current.generationJournal) };
        draftRef.current = next; setDraft(next); store(next, false, true);
      }
    }).catch(() => { /* Keep both the local project and any previously read cloud candidate on a failed read. */ })
      .finally(() => { if (valid()) { recoveryCheckedKey.current = scopedKey; setRecoveryReadKey(scopedKey); } });
    return () => { abort.abort(); recoveryCheckedKey.current = null; };
  }, [scopeReady, active, accountId, cacheKey, adoptRecovery, enabled, store]);
  useEffect(() => {
    if (!incomingDraft || !scopeReady || !enabled || !active || operationBusy || incomingDraft.accountId !== accountId) return;
    const identity = `${incomingDraft.checkpoint.draftKey}:${incomingDraft.checkpoint.version}`;
    if (consumedHandoff.current === identity) return;
    const abort = new AbortController(), scopedKey = cacheKey, revision = ++recoverySequence.current;
    void validateSiteDraftHandoff(incomingDraft, accountId).then(saved => {
      if (abort.signal.aborted || !alive.current || scopeRef.current !== scopedKey || recoverySequence.current !== revision || locked.current || mediaBusyRef.current) return;
      adoptRecovery({ ...saved, publicationRequested: false });
      consumedHandoff.current = identity; recoveryCheckedKey.current = scopedKey; setRecoveryReadKey(scopedKey); setPreview(true);
      onIncomingDraftConsumed?.(saved.checkpoint.draftKey);
    }).catch(() => { if (!abort.signal.aborted && scopeRef.current === scopedKey) { setError("generationError"); recoveryCheckedKey.current = scopedKey; setRecoveryReadKey(scopedKey); } });
    return () => abort.abort();
  }, [incomingDraft, scopeReady, enabled, active, operationBusy, accountId, cacheKey, adoptRecovery, onIncomingDraftConsumed]);
  const generationKey = scopeReady ? draft.generationJournal?.recovery.draftKey ?? null : null;
  useEffect(() => {
    if (!scopeReady || !active || !generationPending || operationBusy || !generationKey) return;
    const abort = new AbortController(), scopedKey = cacheKey, revision = recoverySequence.current;
    let timer: ReturnType<typeof setTimeout> | null = null, reads = 0;
    const valid = () => !abort.signal.aborted && alive.current && scopeRef.current === scopedKey && recoverySequence.current === revision && draftRef.current.generationJournal?.recovery.draftKey === generationKey;
    const read = async () => {
      try {
        const local = draftRef.current.generationJournal; if (!local) return;
        const snapshot = await readSiteGenerationJournal(accountId, abort.signal, local.recovery); if (!valid() || !snapshot) return;
        const saved = snapshot.status === "completed" && snapshot.draft ? { ...await savedSitePreflightFromDraft(snapshot.draft, accountId), publicationRequested: false } : null;
        if (!valid()) return;
        const journal = siteGenerationReference(accountId, snapshot, local);
        if (JSON.stringify(journal) !== JSON.stringify(local)) { const next = { ...draftRef.current, generationJournal: journal }; draftRef.current = next; setDraft(next); store(next, false, true); }
        if (saved) {
          const disposition = siteDraftRecoveryDisposition(draftRef.current, saved);
          if (disposition === "empty" && enabled && !locked.current && !mediaBusyRef.current) adoptRecovery(saved);
          else if (disposition !== "same") { setRecoveryCandidate(saved); setRecoveryKeptLocal(false); }
        }
      } catch { /* A missing or interrupted read never authorizes another model call. */ }
      finally { if (valid() && ++reads < 108 && pendingGeneration(draftRef.current.generationJournal)) timer = setTimeout(() => { void read(); }, 2500); }
    };
    void read(); return () => { abort.abort(); if (timer) clearTimeout(timer); };
  }, [scopeReady, active, generationPending, generationKey, operationBusy, accountId, cacheKey, adoptRecovery, enabled, store]);
  const useServerDraft = () => {
    if (!enabled || !active || !scopeReady || operationBusy || locked.current || recoveryCheckedKey.current !== cacheKey || !recoveryCandidate) return;
    adoptRecovery(recoveryCandidate);
  };
  const savePreviewCopy = async (project: SiteGeneratedProject, signal: AbortSignal, valid: () => boolean, checkCurrent?: () => void) => {
    if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); setStage("creationSaving");
    await checkpointSiteDraftPreview({ accountId, project, domain: draftRef.current.domain, intent: sitePreviewIntent(draftRef.current.launchJournal, accountId),
      checkpoint: draftRef.current.preflightDraft, signal, checkCurrent, persist: saved => {
        if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
        const patch = { launchJournal: saved.intent, preflightDraft: saved.checkpoint };
        if (checkCurrent) {
          const next = { ...draftRef.current, ...patch };
          store(next, true, true, checkCurrent);
          draftRef.current = next; setDraft(next);
        } else update(patch, false, true);
      } });
  };
  const resumeGenerated = async (signal: AbortSignal, valid: () => boolean) => {
    const current = draftRef.current, journal = current.generationJournal; if (!journal) return;
    setPhase("generating"); setStage("generationRecoveryPending");
    const recovered = await resumeSiteGeneration({ accountId, signal, persist: state => {
      if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
      if (state.status !== "completed") update({ generationJournal: state }, false, true);
    }, onWaiting: () => { if (valid()) setQueued(true); } }, journal, current.result?.project);
    const saved = await savedSitePreflightFromDraft(recovered.draft, accountId); if (!valid()) return;
    if (journal.recovery.operation === "refine" || !journal.input) {
      // A completed edit already contains its exact photographs. A remote-only creation has no accepted local media order.
      const project = recovered.result.project;
      const media = projectMediaSelection(project, journal.recovery.operation === "refine" && current.result?.project.id === project.id && current.media.useAi);
      update({ result: recovered.result, pageCount: project.pages.length, answers: { ...current.answers, pages: project.pages.map(page => page.id) },
        media, enrichedMediaSignature: quickMediaSignature(media), enrichmentComplete: true, imagePolicy: null, imagePending: null, mediaRecoveryBlocked: false,
        launchJournal: saved.intent, preflightDraft: saved.checkpoint, domain: current.domain ?? saved.domain, generationJournal: recovered.journal }, false, true);
      setQueued(false); setTechnicalUrl(null); setPublicationMatchesPreview(false); setPhase("result"); return;
    }
    const selected = current.media;
    const imagePolicy = current.imagePolicy ?? siteCreationMediaPolicy(recovered.result.project.pages.length, selected, true);
    const acceptedAnswers = { ...quickPreferenceAnswers(journal.input.preferences), pages: recovered.result.project.pages.map(page => page.id) };
    const generatedInstructions = journal.input.instruction;
    update({ result: recovered.result, pageCount: recovered.result.project.pages.length, answers: acceptedAnswers,
      generatedInstructions, inputSignature: quickInputSignature(accountId, recovered.result.dnaRevision, acceptedAnswers, generatedInstructions),
      launchJournal: saved.intent, preflightDraft: saved.checkpoint, generationJournal: recovered.journal, imagePolicy, enrichmentComplete: false }, false, true);
    const project = await enrichSiteProjectMedia({ accountId, project: recovered.result.project, selection: selected, signal, policy: imagePolicy, pending: current.imagePending,
      expectedImageCredits: siteCreationImageCredits(), onStage: () => { if (valid()) setStage("quickStageImages"); }, persistPending: pending => {
        if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); if (pending) update({ imagePending: pending }, true);
      } });
    if (!valid()) return; const media = projectMediaSelection(project, selected.useAi);
    update({ result: { ...recovered.result, project }, media, imagePending: null, enrichmentComplete: true, enrichedMediaSignature: quickMediaSignature(media), mediaRecoveryBlocked: false }, false, true);
    await savePreviewCopy(project, signal, valid); if (valid()) { setQueued(false); setTechnicalUrl(null); setPublicationMatchesPreview(false); setPhase("result"); }
  };
  const resumeGeneration = () => void run(resumeGenerated, true, true);
  const startFromDna = () => run(async (signal, valid) => {
    const previous = draftRef.current, result = previous.result;
    const available = () => valid() && !resetUnavailable.current && !mediaBusyRef.current;
    if (!result || !available() || pendingDraftWork(previous)) return;
    const confirmed = await confirmInrcy({ title: t("newProjectFromDna"), message: t("newProjectFromDnaConfirm"), confirmLabel: t("newProjectFromDna"), cancelLabel: t("creationCancel"), variant: "warning" });
    if (!available() || draftRef.current !== previous) return;
    assertCurrentDraft();
    if (!confirmed) return;
    const [journal, direct, domain] = await Promise.all([
      readSiteGenerationJournal(accountId, signal), readDirectSiteState(accountId, signal), readSiteDomainLaunchState(accountId, signal),
    ]);
    if (!available() || draftRef.current !== previous) return;
    if (journal && !["completed", "known_failed"].includes(journal.status)) throw new SiteConnectionRequestError("SITE_GENERATION_RECOVERY_PENDING");
    const launch = domain.launch, intent = previous.domainLaunchIntent;
    if ((direct.publication && direct.publication.status !== "applied") || (launch && !launch.live)
      || (intent && (direct.publication?.status !== "applied" || !isCompletedDomainLaunchIntent(intent, launch)))) {
      throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
    }
    assertCurrentDraft();
    await savePreviewCopy(result.project, signal, available, assertCurrentDraft);
    if (!available() || draftRef.current.result !== result || pendingDraftWork(draftRef.current)) return;
    const next = emptySiteQuickDraft(accountId, planSitePagesForCount(3)!.pageIds, "Authentic");
    next.startedFromDna = true;
    store(next, true, false, assertCurrentDraft);
    domainReadSequence.current += 1;
    draftRef.current = next; setDraft(next); setPhase("form"); setPreview(false); setError(null);
    setPublicPending(false); setTechnicalUrl(null); setPublicationMatchesPreview(false); setDomainLaunch(null); setMatchedDomainProject(null); setDomainLaunchAllowed(false);
    setRecoveryCandidate(null); setRecoveryKeptLocal(false);
    onAnswersChange(next.answers);
  }, "verify-current");
  const abandonGeneration = () => void run(async (signal, valid) => {
    const journal = draftRef.current.generationJournal; if (!journal?.abandonAllowed) return;
    const confirmed = await confirmInrcy({ title: t("generationRecoveryAbandon"), message: t("generationRecoveryAbandonConfirm"), confirmLabel: t("generationRecoveryAbandon"), cancelLabel: t("creationCancel"), variant: "warning" });
    if (!confirmed || !valid()) return;
    const next = await abandonSiteGenerationRequest({ accountId, signal, acknowledged: true, persist: state => {
      if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); update({ generationJournal: state }, false, true);
    } }, journal);
    if (valid()) { setPhase("form"); setPreview(false); setError(next.newAttemptAllowed ? "generationRecoveryFailed" : "generationRecoveryPending"); }
  }, true, true);
  const generate = (librarySelection: SiteMediaLibraryItem[] = []) => {
    const snapshot = draftRef.current;
    if (snapshot.generationJournal?.status === "completed" && !snapshot.enrichmentComplete && snapshot.generationJournal.recovery?.operation === "refine") {
      return void run(resumeGenerated, true, true);
    }
    if (snapshot.result && siteNeedsImportedComposition(snapshot.result.project) && !pendingGeneration(snapshot.generationJournal)) {
      void refine(SITE_IMPORTED_COMPOSITION_INSTRUCTION); return;
    }
    return void run(async (signal, valid) => {
    const accepted = draftRef.current;
    if (librarySelection.length && !accepted.result && !accepted.generationJournal && !accepted.imagePending && !accepted.media.images.length) {
      const images = [];
      for (const item of librarySelection) {
        if (!valid()) return;
        const selected = await selectSiteCreateMedia(accountId, item.id, siteLibraryPhotoAlt(item.title, t("imagesPhoto")), signal);
        if (!valid()) return;
        if (selected.kind !== "image") throw new SiteImagesRequestError("SITE_IMAGE_INVALID_RESPONSE");
        images.push(selected.image);
      }
      const media = { ...accepted.media, images };
      update({ media, imagePolicy: siteCreationMediaPolicy(quickPageCount(accepted), media) }, true);
    }
    if (accepted.imagePending) {
      // Paid visual work belongs to this accepted preview. A newer ADN revision must never replace it.
      if (!accepted.result || accepted.mediaRecoveryBlocked || pendingGeneration(accepted.generationJournal)) throw new SiteConnectionRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
      if (unresolvedIntent(accepted.directIntent)) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
      setPhase("generating"); setStage("quickStageImages");
      const project = await enrichSiteProjectMedia({ accountId, project: accepted.result.project, selection: accepted.media, signal, policy: accepted.imagePolicy, pending: accepted.imagePending,
        expectedImageCredits: siteCreationImageCredits(), onStage: () => { if (valid()) setStage("quickStageImages"); }, persistPending: pending => {
          if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); if (pending) update({ imagePending: pending }, true);
        } });
      if (!valid()) return; const media = projectMediaSelection(project, accepted.media.useAi);
      update({ result: { ...accepted.result, project }, media, imagePending: null, enrichmentComplete: true, enrichedMediaSignature: quickMediaSignature(media), mediaRecoveryBlocked: false }, false, true);
      await savePreviewCopy(project, signal, valid); if (!valid()) return;
      setQueued(false); setTechnicalUrl(null); setPublicationMatchesPreview(false); setPhase("result"); return;
    }
    if (pendingGeneration(draftRef.current.generationJournal)) { await resumeGenerated(signal, valid); return; }
    const imported = draftRef.current;
    if (imported.result?.project.importSource) {
      const signature = quickMediaSignature(imported.media);
      if (unresolvedIntent(imported.directIntent)) {
        if (!imported.enrichmentComplete || imported.enrichedMediaSignature !== signature) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
        setPhase("result"); return;
      }
      if (imported.mediaRecoveryBlocked && imported.media.useAi) throw new SiteConnectionRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
      const imagePolicy = imported.imagePolicy && siteMediaPolicyMatchesSelection(imported.imagePolicy, imported.media) ? imported.imagePolicy : siteCreationMediaPolicy(imported.result.project.pages.length, imported.media);
      update({ imagePolicy }, false, true);
      setPhase("generating"); setStage("quickStageImages");
      // Imported text, provenance and composition stay intact. Only the existing media pipeline runs.
      const project = await enrichSiteProjectMedia({ accountId, project: imported.result.project, selection: imported.media, signal, policy: imagePolicy, pending: imported.imagePending,
        expectedImageCredits: siteCreationImageCredits(), onStage: () => { if (valid()) setStage("quickStageImages"); }, persistPending: pending => {
          if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); if (pending) update({ imagePending: pending }, true);
        } });
      if (!valid()) return; const media = projectMediaSelection(project, imported.media.useAi);
      update({ result: { ...imported.result, project }, media, imagePending: null, enrichmentComplete: true, enrichedMediaSignature: quickMediaSignature(media), mediaRecoveryBlocked: false }, false, true);
      await savePreviewCopy(project, signal, valid); if (!valid()) return;
      setTechnicalUrl(null); setPublicationMatchesPreview(false); setPhase("result"); return;
    }
    setPhase("generating"); setStage("generationStageDna");
    const current = await requestSiteJson<SiteCreationProjectState>("/api/sites/creation-plan", accountId, signal), f = current.questionnaire.fields;
    if (!f.companyName.value || !f.description.value && !f.services.value?.length) throw new SiteConnectionRequestError("SITE_CREATION_BRIEF_REQUIRED");
    const activeDraft = draftRef.current;
    // Text accepted before its first completed media pass owns its original direction, including an omitted one.
    const awaitingFirstMedia = activeDraft.result && activeDraft.inputSignature && !activeDraft.enrichmentComplete && !activeDraft.enrichedMediaSignature;
    const visualDirection = awaitingFirstMedia ? activeDraft.answers.visualDirection : activeDraft.directionChoice?.visualDirection ?? f.visualDirection.value;
    const next: CreationAnswers = quickPreferenceAnswers({ pages: quickGenerationPages(draftRef.current), goal: f.goal.value || "generate_contacts", callToAction: f.callToAction.value || "contact",
      language: f.language.value || locale.split("-")[0], tone: f.tone.value || "serious", ...(visualDirection ? { visualDirection } : {}) });
    if (!valid()) return; onAnswersChange(next); setStage("quickStageSite");
    const snapshot = draftRef.current, signature = quickInputSignature(accountId, current.dnaRevision, next, snapshot.instructions);
    let generated = snapshot.result;
    const reuseText = generated !== null && snapshot.inputSignature === signature && snapshot.generationJournal?.status !== "known_failed";
    if (unresolvedIntent(snapshot.directIntent) && (!reuseText || !snapshot.enrichmentComplete || snapshot.enrichedMediaSignature !== quickMediaSignature(snapshot.media))) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
    if (snapshot.mediaRecoveryBlocked && !snapshot.inputSignature && snapshot.media.useAi) throw new SiteConnectionRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
    if (!reuseText) {
      const intent = sitePreviewIntent(snapshot.launchJournal, accountId);
      update({ launchJournal: intent, imagePolicy: siteCreationMediaPolicy(quickPageCount(snapshot), snapshot.media) }, false, true);
      const completed = await generatePreview({ accountId, dnaRevision: current.dnaRevision, answers: next, instructions: snapshot.instructions, signal, recovery: { intent, previous: snapshot.generationJournal,
        persist: journal => { if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); update({ generationJournal: journal }, false, true); },
        onWaiting: () => { if (valid()) { setQueued(true); setStage("generationRecoveryPending"); } } } });
      const saved = completed.recoveryDraft ? await savedSitePreflightFromDraft(completed.recoveryDraft, accountId) : null;
      generated = completed;
      if (!valid()) return;
      update({ result: generated, answers: next, generatedInstructions: snapshot.instructions, inputSignature: signature,
        imagePending: null, mediaRecoveryBlocked: false, enrichmentComplete: false, enrichedMediaSignature: null,
        ...(saved ? { launchJournal: saved.intent, preflightDraft: saved.checkpoint, generationJournal: completed.generationJournal } : {}) }, false, true);
    }
    if (!generated || !valid()) return;
    await savePreviewCopy(generated.project, signal, valid); if (!valid()) return;
    const selected = draftRef.current.media;
    if (reuseText && snapshot.enrichmentComplete && snapshot.enrichedMediaSignature === quickMediaSignature(selected)) { setPhase("result"); return; }
    if (draftRef.current.mediaRecoveryBlocked && selected.useAi) throw new SiteConnectionRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
    const base = generated;
    const imagePolicy = draftRef.current.imagePolicy ?? siteCreationMediaPolicy(base.project.pages.length, selected, true);
    if (!draftRef.current.imagePolicy) update({ imagePolicy }, false, true);
    const project = await enrichSiteProjectMedia({ accountId, project: base.project, selection: selected, signal, policy: imagePolicy, pending: draftRef.current.imagePending,
      expectedImageCredits: siteCreationImageCredits(), onStage: () => { if (valid()) setStage("quickStageImages"); }, persistPending: pending => {
        if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
        // Keep the paid image ID durable until its enriched project is saved in the same snapshot.
        if (pending) update({ imagePending: pending, result: base, enrichmentComplete: false }, true);
      } });
    if (!valid()) return;
    const effectiveMedia = projectMediaSelection(project, selected.useAi), enriched = { ...base, project };
    update({ result: enriched, media: effectiveMedia, answers: next, imagePending: null, enrichmentComplete: true, enrichedMediaSignature: quickMediaSignature(effectiveMedia), mediaRecoveryBlocked: false }, false, true);
    await savePreviewCopy(project, signal, valid); if (!valid()) return;
    setTechnicalUrl(null); setPublicationMatchesPreview(false); setPhase("result");
    }, true, true);
  };
  const refine = async (instruction: string, refinementMode?: SiteRefinementMode, blockTarget?: SiteBlockTarget) => {
    await run(async (signal, valid) => {
      const current = draftRef.current; if (!current.result || !current.enrichmentComplete) return;
      if (current.result.project.id.startsWith("import-") && !current.result.project.importSource) throw new SiteConnectionRequestError("SITE_IMPORT_REFINEMENT_UNAVAILABLE");
      if (unresolvedIntent(current.directIntent)) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
      const intent = sitePreviewIntent(current.launchJournal, accountId);
      update({ launchJournal: intent }, false, true);
      const next = await refinePreview({ accountId, dnaRevision: current.result.dnaRevision, answers: current.answers, project: current.result.project, instructions: instruction, ...(blockTarget ? { blockTarget } : {}), ...(refinementMode && refinementMode !== "auto" ? { refinementMode } : {}), signal,
        recovery: { intent, previous: current.generationJournal, persist: journal => { if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); update({ generationJournal: journal }, false, true); } } });
      const saved = next.recoveryDraft ? await savedSitePreflightFromDraft(next.recoveryDraft, accountId) : null;
      if (!valid()) return; update({ result: next, ...(saved ? { launchJournal: saved.intent, preflightDraft: saved.checkpoint, generationJournal: next.generationJournal } : {}) }, false, true);
      await savePreviewCopy(next.project, signal, valid); if (valid()) {
        if (blockTarget && JSON.stringify(current.result.project.pages) === JSON.stringify(next.project.pages) || refinementMode?.startsWith("news_") && JSON.stringify(current.result.project.sharedRegions) === JSON.stringify(next.project.sharedRegions)) setError("blockNoChange");
        else setPublicationMatchesPreview(false);
        if (siteNeedsImportedComposition(current.result.project)) { setPhase("result"); setPreview(true); }
      }
    });
  };
  const publish = () => void run(async (signal, valid) => {
    const current = draftRef.current; if (!current.result || !current.enrichmentComplete) return;
    if (siteNeedsImportedComposition(current.result.project)) { setPhase("result"); setPreview(true); return; }
    domainReadSequence.current += 1;
    setPhase("launch"); setStage("directStagePublishing");
    const remember = (launch: SiteDomainLaunch | null) => {
      if (!valid()) return; setDomainLaunch(launch); setMatchedDomainProject(null);
      void siteDomainMatchesProject(launch, current.result!.project).then(matches => { if (matches && valid()) setMatchedDomainProject(current.result!.project); });
    };
    const persistDomainIntent = async (intent: SiteQuickDraft["domainLaunchIntent"]) => {
      if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); update({ domainLaunchIntent: intent }, true);
    };
    if (current.domain) await checkpointSitePreflight({ accountId, project: current.result.project, domain: current.domain, intent: sitePreviewIntent(current.launchJournal, accountId),
      checkpoint: current.preflightDraft, signal, persist: state => {
        if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
        const next = { ...draftRef.current, launchJournal: state.intent, preflightDraft: state.checkpoint };
        draftRef.current = next; setDraft(next); return store(next, false, true);
      } });
    else await savePreviewCopy(current.result.project, signal, valid);
    if (!valid()) return;
    const domainState = current.domain ? await readSiteDomainLaunchState(accountId, signal) : null, previousDomain = domainState?.launch ?? null;
    if (!valid()) return; remember(previousDomain);
    setDomainLaunchAllowed(domainState?.launchAllowed === true);
    if (previousDomain && current.domain && previousDomain.domain !== current.domain.domain
      && !(previousDomain.ownership === "unverified" && ["needs_verification", "needs_registration"].includes(previousDomain.status))) throw new SiteConnectionRequestError("SITE_DOMAIN_CONFLICT");
    // A domain in progress retains its original accepted publication snapshot.
    if (previousDomain && current.domain && previousDomain.domain === current.domain.domain && !previousDomain.live) {
      if (!domainState?.launchAllowed) throw new SiteConnectionRequestError("SITE_DOMAIN_CONFIGURATION_REQUIRED");
      if (!previousDomain.projectHash || !previousDomain.publicationId) throw new SiteConnectionRequestError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
      setStage("domainLaunchPreparing"); setPublicationMatchesPreview(false);
      await launchSiteDomain({ accountId, selection: current.domain, publication: { id: previousDomain.publicationId, projectHash: previousDomain.projectHash }, signal,
        intent: current.domainLaunchIntent, persistIntent: persistDomainIntent, onState: remember });
      if (valid()) setPhase("result"); return;
    }
    const launched = await launchDirectSite({ accountId, project: current.result.project, signal, intent: current.directIntent,
      persistIntent: async journal => { if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); const next={...draftRef.current,directIntent:journal};draftRef.current=next;setDraft(next);return store(next,false,true); },
      onStage: launchStage => { if (valid()) {setQueued(launchStage==="queued");setStage(launchStage==="queued"?"launchQueued":"directStagePublishing");} } });
    if (!valid()) return; setTechnicalUrl(launched.technicalUrl); setPublicationMatchesPreview(launched.projectMatchesPublication); setPhase("result");
    if (!launched.projectMatchesPublication || !current.domain) return;
    if (previousDomain?.live) { remember((await readSiteDomainLaunchState(accountId, signal)).launch); return; }
    await launchSiteDomain({ accountId, selection: current.domain, publication: launched.publication, signal, intent: current.domainLaunchIntent,
      persistIntent: persistDomainIntent, onState: remember });
  },true);
  const chooseDomain = () => {
    const project = draftRef.current.result?.project;
    if (project && siteNeedsImportedComposition(project)) { setPhase("result"); setPreview(true); return; }
    setPreview(false); setPhase("domain");
  };
  const needsMedia = Boolean(result && draft.inputSignature && !draft.enrichmentComplete && draft.instructions.trim() === draft.generatedInstructions.trim());
  if (cacheKey && conflictKey === cacheKey) return <section className={css.quick} data-site-quick-create hidden={!active}>
    <aside className={css.recovery} data-site-draft-conflict>
      <p role="alert">{t("workspaceErrorChanged")}</p>
      <button type="button" className={css.primary} onClick={() => window.location.reload()}>{t("creationConfirm")}</button>
    </aside>
  </section>;
  return <section className={css.quick} data-site-quick-create hidden={!active}>
    {recoveryLoading ? <p role="status" className={css.recoveryLoading}>{t("draftRecoveryLoading")}</p> : null}
    {scopeReady && generationPending && !busy ? <aside className={css.recovery} data-site-generation-recovery>
      <p role="status">{t("generationRecoveryPending")}</p><button type="button" className={css.secondary} disabled={!enabled || working} onClick={resumeGeneration}>{t("generationRecoveryResume")}</button>
      {draft.generationJournal?.abandonAllowed ? <button type="button" className={css.secondary} disabled={!enabled || working} onClick={abandonGeneration}>{t("generationRecoveryAbandon")}</button> : null}
    </aside> : null}
    {scopeReady && recoveryCandidate ? <aside className={css.recovery} aria-label={t("draftRecoveryTitle")} data-site-draft-recovery>
      <h3>{t("draftRecoveryTitle")}</h3><p>{t(recoveryKeptLocal ? "draftRecoveryKept" : "draftRecoveryChoice")}</p>
      <dl><div><dt>{t("draftRecoveryLocal")}</dt><dd>{result?.project.title || t("draftRecoveryUntitled")}</dd></div>
        <div><dt>{t("draftRecoveryAccount")}</dt><dd>{recoveryCandidate.project.title}{recoveryCandidate.domain ? <small>{recoveryCandidate.domain.domain}</small> : null}
          {recoveryCandidate.savedAt ? <time dateTime={recoveryCandidate.savedAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(recoveryCandidate.savedAt))}</time> : null}</dd></div></dl>
      <div className={css.recoveryActions}>{!recoveryKeptLocal ? <button type="button" className={css.secondary} disabled={operationBusy || recoveryLoading} onClick={() => setRecoveryKeptLocal(true)}>{t("draftRecoveryKeepLocal")}</button> : null}
        <button type="button" className={css.primary} disabled={!enabled || !active || operationBusy || recoveryLoading} onClick={useServerDraft}>{t("draftRecoveryUseAccount")}</button></div>
    </aside> : null}
    {!scopeReady ? <div className={css.progress} aria-busy="true"><div className={css.loading} role="progressbar" aria-label={t("generationStageDna")} /></div> : null}
    {result && (phase === "form" || phase === "result") ? <button type="button" className={css.textButton} disabled={!enabled || working || !!incomingDraft || pendingDraftWork(draft)} onClick={startFromDna}>{t("newProjectFromDna")}</button> : null}
    {scopeReady && phase === "form" && compositionRequired ? <div className={css.ready}><h2>{t("importComposeTitle")}</h2><p>{t("importComposeLead")}</p>
      <button type="button" className={css.primary} disabled={!enabled || working || generationPending || !draft.enrichmentComplete} onClick={() => void refine(SITE_IMPORTED_COMPOSITION_INSTRUCTION)}>{t("importCompose")} ✦</button><button type="button" className={css.secondary} onClick={() => setPreview(true)} disabled={working}>{t("quickView")}</button>{error ? <p role="alert">{t(error)}</p> : null}</div> : null}
    {scopeReady && phase === "form" && !compositionRequired ? <><header className={css.heading}><span>{t("directProviderLabel")}</span><h2>{t(importedProject ? "importMediaTitle" : "quickTitle")}</h2><p>{t(importedProject ? "importMediaLead" : "quickLead")}</p></header>
      {!importedProject ? <SitePageCountPicker count={quickPageCount(draft)} disabled={!enabled || working || generationPending || Boolean(draft.imagePending) || unresolvedIntent(draft.directIntent)} t={t} onChange={changePageCount} /> : null}
      <div className={importedProject ? css.personalize : css.formBody}>{!importedProject ? <div className={css.directedBrief}>
        <SiteDirectionPicker choice={draft.directionChoice?.visualDirection.endsWith("]") ? draft.directionChoice.preset : undefined} disabled={!enabled || working || pendingDraftWork(draft) || Boolean(result && !draft.enrichmentComplete)} onChange={changeDirection} t={t} />
        <label className={css.instructions}>{t("quickInstructions")}<textarea value={draft.instructions} maxLength={1200} rows={4} placeholder={t("quickInstructionsHint")} onChange={event => update({ instructions: event.target.value })} disabled={working || generationPending || Boolean(draft.imagePending)} /></label>
      </div> : null}
        <div className={css.personalize}><SiteCreateMedia accountId={accountId} enabled={enabled && !busy && !recoveryLoading && !recoveryPending && !generationPending && !draft.imagePending} selected={draft.media} suggestions={{ ...libraryPhotos, excluded: excludedLibraryPhotos, toggle: id => {
          const excluded = draftRef.current.excludedLibraryPhotoIds ?? [];
          update({ excludedLibraryPhotoIds: excluded.includes(id) ? excluded.filter(current => current !== id) : [...excluded.slice(-127), id] });
        } }} onChange={changeMedia} onBusyChange={setMediaBusy} businessContext={importedProject && result ? { title: result.project.title, description: result.project.tagline, services: result.project.pages.find(page => page.id === "services")?.sections.flatMap(section => [section.title, ...section.items]).slice(0, 8) ?? [] } : { title: company, description, services }} /></div></div>
      <footer className={css.footer}><div>{plannedAiPhotos ? <small>{t("quickImageCollectionCost", { count: plannedAiPhotos, credits: plannedAiPhotos * imagePlan.unitCredits })}</small> : <small>{t("quickNoExtraStep")}</small>}<small className={css.newsNote}>{t("siteNewsAutomatic")}</small>{error ? <p role="alert">{t(error)}</p> : null}</div>
        <div>{result ? <button type="button" className={css.secondary} onClick={() => { setPhase("result"); setPreview(true); }} disabled={working}>{t("quickView")}</button> : null}
          <button type="button" className={css.primary} disabled={!enabled || working || libraryPhotos.loading} onClick={() => generate(selectedLibraryPhotos)}>{t(generationPending ? "generationRecoveryResume" : importedProject ? "importMediaApply" : draft.generationJournal?.status === "known_failed" && draft.generationJournal.newAttemptAllowed ? "generationRecoveryNewAttempt" : needsMedia ? "quickResumeMedia" : "quickGenerate")} <span aria-hidden="true">✦</span></button></div></footer></> : null}
    {scopeReady && (phase === "generating" || phase === "launch") ? <div className={css.progress} aria-live="polite"><h2>{t(phase === "launch" ? "quickPublishing" : "quickGenerating")}</h2><p>{stage === "quickStageImages" && imageCollection ? t("quickStageImagesCount", { done: draft.media.images.length + imageCollection.completed.length, total: imageCollection.targetCount }) : t(stage)}</p>
      {queued || phase === "generating" && draft.generationJournal ? <button type="button" className={css.secondary} onClick={()=>{controller.current?.abort();sequence.current+=1;locked.current=false;setBusy(false);setQueued(false);setPhase(draftRef.current.result && draftRef.current.enrichmentComplete ? "result" : "form");}}>{t("generationBack")}</button> : null}
      {error ? <><p role="alert">{t(error)}</p>{phase === "generating" ? <button type="button" className={css.primary} disabled={working} onClick={() => generate()}>{t(needsMedia ? "quickResumeMedia" : "connectionRetry")}</button> : null}
        <button type="button" className={css.secondary} disabled={working} onClick={() => setPhase(result && draft.enrichmentComplete ? "result" : "form")}>{t("generationBack")}</button></> : <div className={css.loading} role="progressbar" aria-label={t(stage)} />}</div> : null}
    {scopeReady && phase === "result" && result ? <div className={css.ready} data-publication-state={domainMatchesPreview ? "matched" : technicalUrl ? publicationMatchesPreview ? "matched" : "recovered" : "draft"}>
      <span>{t("directProviderLabel")}</span><h2>{t(compositionRequired ? "importComposeTitle" : domainMatchesPreview ? "domainLaunchLiveTitle" : technicalUrl ? publicationMatchesPreview ? "directSiteReady" : "quickRecoveredTitle" : "quickReady")}</h2><p>{result.project.title}</p>
      {compositionRequired ? <><p>{t("importComposeLead")}</p><button type="button" className={css.primary} disabled={!enabled || working || generationPending || !draft.enrichmentComplete} onClick={() => void refine(SITE_IMPORTED_COMPOSITION_INSTRUCTION)}>{t("importCompose")} ✦</button></> : null}
      {technicalUrl && !publicationMatchesPreview && !domainMatchesPreview ? <p className={css.recoveredNote}>{t("quickRecoveredHint")}</p> : null}
      {publicPending ? <p role="status">{t("launchQueued")}</p> : null}
      <button type="button" className={compositionRequired ? css.secondary : css.primary} onClick={() => setPreview(true)}>{t("quickView")} ↗</button>{!compositionRequired ? <button type="button" className={css.textButton} onClick={() => setPhase("form")}>{t(importedProject ? "importMediaTitle" : "generationBrief")}</button> : null}
      {!compositionRequired && currentDomainLaunch ? <SiteDomainLaunchStatus launch={currentDomainLaunch} matchesPreview={domainMatchesPreview} busy={working} launchAllowed={domainLaunchAllowed} onContinue={publish} onChooseDomain={chooseDomain} />
        : domain ? <p className={css.domainNote}>{t("quickDomainPending", { domain: domain.domain })}</p> : null}{error ? <p role="alert">{t(error)}</p> : null}
      {!compositionRequired && canShowDomainRegistration(currentDomainLaunch, domain?.mode, domain?.domain) ? <DomainRegistrationPanel accountId={accountId} launchId={currentDomainLaunch!.id} domain={currentDomainLaunch!.domain} active={active} enabled={enabled && !busy} onBusyChange={setMediaBusy} onContinue={publish} /> : null}
      {technicalUrl && !currentDomainLaunch ? <><a className={css.technicalLink} href={technicalUrl} target="_blank" rel="noopener noreferrer">{technicalUrl}</a><p className={css.technicalNote}>{t("directTechnicalNote")}</p>{!compositionRequired ? <button type="button" className={css.textButton} onClick={chooseDomain}>{t("domainOpen")}</button> : null}</> : null}</div> : null}
    {scopeReady && phase === "domain" && result && !compositionRequired ? <DomainSelection accountId={accountId} storageKey={draft.startedFromDna ? null : storageKey} dnaRevision={result.dnaRevision} answers={draft.answers} active={active} enabled={enabled && !busy}
      initialDomain={domain?.domain || ""} initialMode={domain?.mode || "choose"} onClose={() => { setPhase("result"); setPreview(true); }} onSelect={selection => {
        const parsed = parseStoredDomainSelection(selection, accountId); if (!parsed) return; update({ domain: parsed }); domainReadSequence.current += 1; setDomainLaunch(null); setMatchedDomainProject(null); setPhase("result"); setPreview(true);
      }} onBusyChange={setMediaBusy} /> : null}
    {scopeReady && preview && result ? <SiteFullPreview accountId={accountId} project={result.project} busy={working} domain={domain?.domain || null} technicalUrl={technicalUrl} publicationMatchesPreview={publicationMatchesPreview}
      canRefine={(!result.project.id.startsWith("import-") || !!result.project.importSource) && !generationPending}
      compositionRequired={compositionRequired} onCompose={() => refine(SITE_IMPORTED_COMPOSITION_INSTRUCTION)}
      domainLaunch={currentDomainLaunch} domainMatchesPreview={domainMatchesPreview}
      launchAllowed={domainLaunchAllowed || !currentDomainLaunch}
      canContinue={draft.enrichmentComplete && !generationPending} onClose={() => setPreview(false)} onRefine={refine} onChooseDomain={chooseDomain} onPublish={() => { setPreview(false); publish(); }} error={error ? t(error) : null} /> : null}
  </section>;
}
