"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { generatedSiteSeoSummary } from "@/lib/sites/generatedSiteSeo";
import { useLocale, useTranslations } from "next-intl";
import type { SiteGenerationExperienceProps } from "./SiteGenerationExperience";
import type { CreationAnswers, CreationField } from "./siteCreationDraft";
import type { SiteCreationProjectState } from "@/lib/sites/step4Contracts";
import { isNewSitePageCount, planNewSitePages, SITE_NEW_PAGE_COUNTS } from "@/lib/sites/sitePagePlanning";
import { siteGenerationCredits, siteExtensionCredits, SITE_EDIT_CREDITS } from "@/lib/sites/siteCreditPricing";
import type { SiteProjectRedesign } from "@/lib/sites/siteGenerationJournalContracts";
import type { SiteLegalProfile } from "@/lib/sites/siteLegalProfile";
import SitePageSubscription from "./SitePageSubscription";
import SiteModelGallery from "./SiteModelGallery";
import SiteConstructionProgress from "./SiteConstructionProgress";
import WordPressDictation from "./WordPressDictation";
import { siteDesignIdentityFromDirection, type SiteDesignIdentity } from "@/lib/sites/siteDesignIdentity";
import { siteDesignSystemFor } from "@/lib/sites/siteDesignSystems";
import type { SiteBlockTarget, SiteGeneratedProject, SiteGeneratedSection, SiteRefinementMode } from "@/lib/sites/generationContracts";
import {parseGeneratedSite, withSiteBlockImage} from "@/lib/sites/generatedProject";
import type {BlockPhotoChoice} from "./SiteBlockPhotoPicker";
import type { SiteDomainLaunch } from "@/lib/sites/domainLaunchContracts";
import { isLegacyFileSite } from "@/lib/sites/siteLegacyFileProject";
import DomainRegistrationPanel from "./DomainRegistrationPanel";
import { canShowDomainRegistration } from "./domainRegistrationClient";
import { requestSiteJson, siteConnectionErrorKey, SiteConnectionRequestError } from "./siteConnectionClient";
import { confirmInrcy } from "@/lib/inrcyDialog";
import { generatedSiteStorageKey, parseSiteGenerationResult } from "./siteGeneratedProject";
import { createSiteLaunchIntent, sitePreviewIntent, generatePreview, refinePreview } from "./siteCreateClient";
import { directIntentFromPublication, launchDirectSite, readDirectSiteState, directProjectHash } from "./siteDirectClient";
import { waitForDirectPublicAvailability } from "./siteDirectAvailabilityClient";
import { checkpointSiteDraftPreview, checkpointSitePreflight, savedSitePreflightFromDraft, validateSiteDraftHandoff, type SiteDraftHandoff } from "./sitePreflightDraftClient";
import { abandonSiteGenerationRequest, readSiteGenerationJournal, resumeSiteGeneration, siteGenerationReference, type SiteGenerationRequestJournal, type SiteRecoveredGeneration } from "./siteGenerationRecoveryClient";
import { readSiteDraftRecovery, siteDraftFromRecovery, siteDraftRecoveryDisposition, type SiteDraftRecovery } from "./siteDraftRecoveryClient";
import { startSiteCreationReads, type SiteCreationReads } from "./siteCreationStartup";
import SiteWorkspaceLoading from "./SiteWorkspaceLoading";
import SiteCreateMedia from "./SiteCreateMedia";
import { enrichSiteProjectMedia, fetchSiteCreateMediaLibrary, selectSiteCreateMedia, siteCreationImageCredits, siteCreationMediaPlan, siteCreationMediaPolicy, siteCreationMediaPolicyPlan, siteMediaPolicyMatchesSelection, parseSiteCreateMediaSelection } from "./siteCreateMediaClient";
import SiteFullPreview from "./SiteFullPreview";
import SiteResultThumbnail from "./SiteResultThumbnail";
import { SiteImagesRequestError } from "./siteImagesClient";
import DomainSelection from "./DomainSelection";
import SiteDomainLaunchStatus from "./SiteDomainLaunchStatus";
import { cancelSiteDomainLaunch, launchSiteDomain, readSiteDomainLaunchState, siteDomainMatchesProject } from "./siteDomainLaunchClient";
import { domainSelectionStorageKey, parseStoredDomainSelection } from "./domainSelectionClient";
import { emptySiteQuickDraft, emptySiteCreateMedia, encodeSiteQuickDraft, parseSiteQuickDraft, quickDraftKey, legacyQuickDraftKey, quickInputSignature,
  quickMediaSignature, quickPreferenceAnswers, quickPageCount, quickGenerationPages, quickGenerationDirection, projectMediaSelection, QUICK_DRAFT_LIMIT,
  SITE_DIRECTION_PRESETS, siteDirectionChoice, type SiteDirectionPreset, type SiteQuickDraft } from "./siteQuickCreateDraft";
import SiteDeleteDialog from "./SiteDeleteDialog";
import css from "./SiteQuickCreate.module.css";

import type { SiteUsageProps } from "./siteUsage";

type Props = SiteGenerationExperienceProps & SiteUsageProps & { onDeleted?: () => void; startup?: SiteCreationReads | null; canPublishTechnical?: boolean; canManageDomains?: boolean; canPurchaseDomains?: boolean; canSuggestDomains?: boolean; canSelectDomain?: boolean; incomingDraft?: SiteDraftHandoff | null; onIncomingDraftConsumed?: (draftKey: string) => void };
const unresolvedIntent = (intent: SiteQuickDraft["directIntent"]) => Boolean(intent && intent.status !== "applied");
const pendingGeneration = (journal: SiteGenerationRequestJournal | null | undefined) => Boolean(journal && !["completed", "known_failed"].includes(journal.status));
const sitePhotoFunding = (draft:SiteQuickDraft): "included" | "edits" | undefined => {
  if (draft.imagePending) return "version" in draft.imagePending ? draft.imagePending.photoFunding : undefined;
  if (!draft.result) return "included";
  if (!draft.enrichmentComplete && !draft.mediaSelectionEdited && (draft.generationJournal?.recovery.operation === "generate" || draft.rebuildPhotoJournal)) return "included";
  return "edits";
};
const pendingDraftWork = (draft: SiteQuickDraft) => Boolean(draft.imagePending || draft.mediaRecoveryBlocked || pendingGeneration(draft.generationJournal)
  || unresolvedIntent(draft.directIntent) || (draft.launchJournal?.publication ? draft.launchJournal.publication.status !== "applied" : draft.launchJournal?.preparation?.requestId));
export function SitePageCountPicker({ count, available = SITE_NEW_PAGE_COUNTS, sampleStyle, maxPages, creditPrice, disabled, onChange, t }: {
  count: number;
  creditPrice?: (pages: number) => string;
  available?: readonly (typeof SITE_NEW_PAGE_COUNTS)[number][];
  sampleStyle?: SiteDesignIdentity;
  maxPages?: number | null;
  disabled: boolean;
  onChange: (count: number) => void;
  t: (key: string, values?: { count: number }) => string;
}) {
  const offers = {
    4: { name: t("siteProgramName4"), price: t("createPagePrice4"), seo: t("createSeo4") },
    6: { name: t("siteProgramName6"), price: t("createPagePrice6"), seo: t("createSeo6") },
    8: { name: t("siteProgramName8"), price: t("createPagePrice8"), seo: t("createSeo8") },
  } satisfies Record<(typeof SITE_NEW_PAGE_COUNTS)[number], { name: string; price: string; seo: string }>;
  // Recovered drafts can display the plan of a former three-, five- or seven-page format.
  const plans: Partial<Record<number, string>> = {
    3: t("pagePlan3"), 4: t("pagePlan4"), 5: t("pagePlan5"),
    6: t("pagePlan6"), 7: t("pagePlan7"), 8: t("pagePlan8"),
  };
  const active = sampleStyle && (count === 4 || count === 6 || count === 8) ? offers[count] : undefined;
  const preview = active && siteDesignSystemFor(count, sampleStyle);
  return <fieldset className={css.pagePicker} disabled={disabled} data-site-page-picker>
    <legend>{t("pageCountLabel")} <small>{t("pageCountIncluded")}</small></legend>
    <div className={active ? css.formatChooser : undefined}>{available.map((value, index) => {
      const size = t("pageCountOption", { count: value }), offer = offers[value];
      const sample = !active && sampleStyle && siteDesignSystemFor(value, sampleStyle);
      return <button key={value} type="button" className={css.secondary} data-page-format={value} style={active ? {order:index*2} : undefined} aria-label={size} aria-describedby={`site-program-description-${value} site-program-seo-${value}${creditPrice ? " site-program-credits-"+value : ""}`} aria-pressed={count === value} onClick={() => onChange(value)}>
        <span className={css.formatCount}>{size}{creditPrice && <span className={css.formatCredit} id={`site-program-credits-${value}`}>{creditPrice(value)}</span>}</span>
        {sample && <span className={css.formatPreview} aria-hidden="true" style={{ backgroundImage: "url('/sites/design/" + sample.id + ".webp')" }} />}
        <strong id={`site-program-description-${value}`}>
          {active && value === 8 && <span className={css.visibilityBadge}><span aria-hidden="true">✦</span> {t("createSeoRecommended")}</span>}
          <span className={css.formatName}>{offer.name}</span><small>{offer.price}</small>
          {maxPages != null && <span className={css.formatAccess} data-available={value <= maxPages}>{t(value <= maxPages ? "siteModelAvailable" : "siteModelUpgrade")}</span>}
        </strong>
        <small id={`site-program-seo-${value}`} className={css.seoCoverage}><span>{t("createSeoCoverage")}</span>{offer.seo}</small>
      </button>;
    })}
    {active && <section className={css.formatDetail} data-format-detail={count} aria-live="polite" aria-atomic="true"
      style={{order:available.findIndex(value => value === count)*2+1}}>
      <div className={css.formatExplanation}>
        <div><small>{t("pageCountOption",{count})}</small><h3>{active.name}</h3></div>
        <p role="status">{plans[count]}</p>
        <div className={css.formatSearch}>
          <small><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>{t("createSeoCoverage")}</small>
          <strong>{active.seo}</strong>
          <p>{t("createSeoNote")}</p>
        </div>
      </div>
      {preview && <div className={css.formatArtwork} aria-hidden="true">
        <span style={{backgroundImage:"url('/sites/design/"+preview.id+".webp')"}} />
      </div>}
    </section>}
    </div>
    {!active && <><p role="status">{plans[count]}</p><p>{t("createSeoNote")}</p></>}
    <details><summary aria-label={t("siteCompositionHelpTitle")}>ⓘ</summary><p>{t("siteCompositionHelp")}</p></details>
  </fieldset>;
}
function SiteDirectionPicker({ count, choice, disabled, t, onChange }: { count: number; choice?: SiteDesignIdentity; disabled: boolean; t: (key: string) => string; onChange: (value: SiteDirectionPreset) => void }) {
  const group = useId();
  const styles = {
    Luxury: { name: t("generationStyleLuxury"), description: t("createThemeDescriptionLuxury") },
    Dynamic: { name: t("generationStyleDynamic"), description: t("createThemeDescriptionDynamic") },
    Authentic: { name: t("generationStyleAuthentic"), description: t("createThemeDescriptionAuthentic") },
  } satisfies Record<SiteDirectionPreset, { name: string; description: string }>;
  return <fieldset className={css.directionPicker} disabled={disabled} aria-describedby={group + "-hint"} data-site-direction-picker>
    <legend>{t("generationStyleLabel")}</legend>
    <p className={css.directionHint} id={group + "-hint"}>{t("createThemeBrandHint")}</p>
    <div>{SITE_DIRECTION_PRESETS.map(value => {
      const system = siteDesignSystemFor(count, value.toLowerCase() as SiteDesignIdentity);
      return <label key={value} data-preset={value} data-design-system={system?.id}>
      <span className={css.compositionSample} style={system ? { backgroundImage: "url('/sites/design/" + system.id + ".webp')" } : undefined} aria-hidden="true" />
      <strong id={group + value + "-name"}>{styles[value].name}</strong>
      <small id={group + value}>{system ? <b>{system.name} · </b> : null}{styles[value].description}</small>
      <input type="radio" name={group} value={value} checked={value.toLowerCase() === choice} aria-labelledby={group + value + "-name"} aria-describedby={group + value} onChange={() => onChange(value)} />
    </label>; })}</div>
  </fieldset>;
}
export default function SiteQuickCreate({ startup, generationWindow, aiEdits, onAiEditsRefresh, onRecharge, onDeleted, canPublishTechnical = true, canManageDomains = true, canPurchaseDomains = canManageDomains, canSuggestDomains = false, canSelectDomain = canManageDomains, accountId, preparation, answers: siteAnswers = {}, enabled, active, storageKey, onAnswersChange, onBusyChange, onProjectChange, incomingDraft, onIncomingDraftConsumed }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale();
  const [draft, setDraft] = useState<SiteQuickDraft>(() => emptySiteQuickDraft(accountId)), draftRef = useRef(draft);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const [pageAccess, setPageAccess] = useState<{accountId: string; maxPages: number | null} | null>(null);
  const onPageAccessChange = useCallback((maxPages: number | null) => setPageAccess({ accountId, maxPages }), [accountId]);
  const maxPages = pageAccess?.accountId === accountId ? pageAccess.maxPages : null;
  const [phase, setPhase] = useState<"form" | "generating" | "result" | "domain" | "launch" | "revision">("form");
  const stepProgress=useRef<HTMLOListElement>(null);
  const [revisionStep, setRevisionStep] = useState<NonNullable<SiteQuickDraft["creationStep"]>>("format");
  const [revision, setRevision] = useState<SiteProjectRedesign>({ mode: "extend", pageCount: 6, designIdentity: "authentic" });
  const [revisionNotes, setRevisionNotes] = useState("");
  const [dictating, setDictating] = useState(false), instructionId = useId();
  const [revisionMedia,setRevisionMedia] = useState(emptySiteCreateMedia);
  const [constructionRevision, setConstructionRevision] = useState<SiteProjectRedesign | null>(null);
  const [savedConstruction, setSavedConstruction] = useState<SiteGeneratedProject | null>(null);
  const [stage, setStage] = useState("quickStageSite"), [busy, setBusy] = useState(false), [mediaBusy, setMediaBusy] = useState(false);
  // One reversible AI change, scoped to the exact saved draft and account. Never persisted as another generation.
  const [lastEdit,setLastEdit] = useState<{accountId:string;before:SiteGeneratedProject;after:SiteGeneratedProject;current:SiteGeneratedProject;restored:boolean}|null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [preview, setPreview] = useState<boolean | "edit" | "seo">(false), [error, setError] = useState<string | null>(null);
  const [queued,setQueued] = useState(false);
  const [publicationRead, setPublicationRead] = useState<{ project: SiteGeneratedProject; state: "checked" | "queued" | "unavailable"; publicationId?: string } | null>(null);
  const [publicationAttempt, setPublicationAttempt] = useState(0);
  const openingReads = useRef<SiteCreationReads | null>(null);
  const [recoveryCandidate, setRecoveryCandidate] = useState<SiteDraftRecovery | null>(null), [recoveryKeptLocal, setRecoveryKeptLocal] = useState(false);
  const [recoveryReadKey, setRecoveryReadKey] = useState<string | null>(null), recoveryCheckedKey = useRef<string | null>(null);
  const [recoveryFailure, setRecoveryFailure] = useState<string | null>(null), [readAttempt, setReadAttempt] = useState(0);
  const restoredPreview = useRef<{ accountId: string; project: SiteGeneratedProject; direct: ReturnType<typeof readDirectSiteState> } | null>(null);
  const [verifiedDomain, setVerifiedDomain] = useState<{domain:string;publicUrl:string;technicalUrl:string}|null>(null);
  const [technicalUrl, setTechnicalUrl] = useState<string | null>(null), [publicationMatchesPreview, setPublicationMatchesPreview] = useState(false);
  const [publishedRecovery,setPublishedRecovery] = useState<SiteDraftRecovery | null>(null);
  const [retiredPublication,setRetiredPublication] = useState<SiteDraftRecovery | null>(null);
  const [publishedFile,setPublishedFile] = useState<{accountId:string;id:string} | null>(null);
  const pendingFileCopy = useRef<SiteQuickDraft | null>(null);
  const [domainLaunch, setDomainLaunch] = useState<SiteDomainLaunch | null>(null), [matchedDomainProject, setMatchedDomainProject] = useState<SiteGeneratedProject | null>(null);
  const [domainLaunchAllowed, setDomainLaunchAllowed] = useState(false);
  const [workspace, setWorkspace] = useState<{ step: "pick" | "review" | "technical" | "cancel"; from: typeof preview; refreshId?: string } | null>(null);
  const domainDialog = useRef<HTMLDialogElement | null>(null);
  const controller = useRef<AbortController | null>(null), alive = useRef(true), sequence = useRef(0), locked = useRef(false);
  const mediaBusyRef = useRef(mediaBusy); mediaBusyRef.current = mediaBusy;
  const domainReadSequence = useRef(0);
  const recoverySequence = useRef(0), consumedHandoff = useRef<string | null>(null);
  const cacheKey = quickDraftKey(storageKey), legacyKey = legacyQuickDraftKey(storageKey), localKey = generatedSiteStorageKey(storageKey), domainKey = domainSelectionStorageKey(storageKey);
  const scopeRef = useRef(cacheKey); scopeRef.current = cacheKey;
  const observedDraft = useRef<{ key: string; raw: string | null; storageKey?: string; watch?: "current" | "conflict" } | null>(null);
  const [conflictKey, setConflictKey] = useState<string | null>(null);
  const scopeReady = Boolean(cacheKey && hydratedKey === cacheKey && draft.accountId === accountId && conflictKey !== cacheKey);
  const result = scopeReady ? draft.result : null, domain = scopeReady && canSelectDomain ? draft.domain : null;
  const publishedFileProjectId = publishedFile?.accountId===accountId ? publishedFile.id : undefined;
  const editableProject = result && (!isLegacyFileSite(result.project) || result.project.id===publishedFileProjectId) ? result.project : null;
  const revisionSizes = result && revision.mode === "extend" ? SITE_NEW_PAGE_COUNTS.filter(count => count > result.project.pages.length) : SITE_NEW_PAGE_COUNTS;
  const currentDomainLaunch = canManageDomains && domainLaunch?.domain === domain?.domain ? domainLaunch : null;
  const registration = currentDomainLaunch && canShowDomainRegistration(currentDomainLaunch,domain?.mode,domain?.domain) ? currentDomainLaunch : null;
  const publicationProject = canPublishTechnical && draft.enrichmentComplete ? result?.project : undefined;
  const publicPending = Boolean(publicationProject && publicationProject !== publicationRead?.project);
  const publicState = publicPending ? "checking" : publicationProject ? publicationRead?.state : undefined;
  const confirmedUrl = publicState === "checked" ? technicalUrl : null;
  const publishedDomain = confirmedUrl && verifiedDomain?.technicalUrl === confirmedUrl ? verifiedDomain : null;
  const publishedUrl = publishedDomain?.publicUrl || confirmedUrl;
  const domainMatchesPreview = Boolean(currentDomainLaunch?.live && publishedDomain?.domain === currentDomainLaunch.domain && result?.project === matchedDomainProject);
  const operationBusy = busy || mediaBusy || dictating || deleteOpen, recoveryPending = Boolean(recoveryCandidate && !recoveryKeptLocal);
  const generationPending = scopeReady && pendingGeneration(draft.generationJournal);
  const seoBaseUrl = publishedUrl ?? undefined;
  const seoIndexable = Boolean(currentDomainLaunch?.live && domainMatchesPreview);
  const seoSummary = useMemo(() => active && phase === "result" && !preview && editableProject && !generationPending && recoveryReadKey === cacheKey
    ? generatedSiteSeoSummary(editableProject, { baseUrl: seoBaseUrl, indexable: seoIndexable }) : null,
    [active, phase, preview, editableProject, generationPending, recoveryReadKey, cacheKey, seoBaseUrl, seoIndexable]);
  const imagePlan = draft.imagePolicy && siteMediaPolicyMatchesSelection(draft.imagePolicy, draft.media)
    && (draft.imagePolicy.mode === "legacy" || draft.imagePolicy.targetCount === siteCreationMediaPlan(quickPageCount(draft), draft.media).targetCount) ? siteCreationMediaPolicyPlan(draft.imagePolicy)
    : generationPending ? siteCreationMediaPolicyPlan(siteCreationMediaPolicy(quickPageCount(draft), draft.media, true)) : siteCreationMediaPlan(quickPageCount(draft), draft.media);
  const imageCollection = draft.imagePending && "version" in draft.imagePending ? draft.imagePending : null;
  const recoveryLoading = scopeReady && active && recoveryReadKey !== cacheKey, working = operationBusy || recoveryPending || recoveryLoading;
  const photoFunding = sitePhotoFunding(draft);
  const completedPhotos = imageCollection?.completed.length ?? 0;
  const plannedAiPhotos = Math.max(0, imagePlan.imageCount - completedPhotos);
  const unlimited = aiEdits?.unlimited === true;
  const studio = aiEdits?.wallet === "studio";
  const photoCredits = plannedAiPhotos * (studio ? SITE_EDIT_CREDITS : 1);
  const newPhotoEditsBlocked = !unlimited && !draft.imagePending && photoFunding === "edits" && plannedAiPhotos > 0
    && (aiEdits === null || (aiEdits !== undefined && photoCredits > aiEdits.remaining));
  const value = (field: CreationField): unknown => preparation.questionnaire.fields[field].value;
  const company = typeof value("companyName") === "string" ? value("companyName") as string : "";
  const description = typeof value("description") === "string" ? value("description") as string : "";
  const services = Array.isArray(value("services")) ? value("services") as string[] : [];
  const acceptedPagesRef = useRef<SiteGeneratedProject["pages"][number]["id"][] | undefined>(undefined);
  const preparedPages = preparation.questionnaire.fields.pages;
  acceptedPagesRef.current = preparedPages.source === "answer" && Array.isArray(preparedPages.value) ? preparedPages.value as SiteGeneratedProject["pages"][number]["id"][] : undefined;

  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); sequence.current += 1; locked.current = false; }; }, []);
  useEffect(() => { onBusyChange(operationBusy); return () => onBusyChange(false); }, [operationBusy, onBusyChange]);
  useEffect(() => { onProjectChange?.(editableProject); }, [editableProject, onProjectChange]);
  useEffect(() => {
    controller.current?.abort(); sequence.current += 1; domainReadSequence.current += 1; locked.current = false; setBusy(false); setQueued(false); setPublicationRead(null); setMediaBusy(false); setWorkspace(null); setDeleteOpen(false); setPreview(false); setTechnicalUrl(null); setVerifiedDomain(null); setPublicationMatchesPreview(false); setDomainLaunch(null); setMatchedDomainProject(null); setDomainLaunchAllowed(false); setError(null);
    setRecoveryCandidate(null); setRecoveryKeptLocal(false); setRetiredPublication(null); setPublishedFile(null); pendingFileCopy.current=null; setRecoveryReadKey(null); recoveryCheckedKey.current = null;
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
          const media = parsed && parseSiteCreateMediaSelection(projectMediaSelection(parsed.project, true, true), accountId) ? projectMediaSelection(parsed.project) : null;
          if (parsed && media) restored = { ...restored, directionChoice: undefined, result: parsed, pageCount: parsed.project.pages.length, answers: { pages: parsed.project.pages.map(page => page.id) }, media, enrichmentComplete: media.images.length > 0, enrichedMediaSignature: media.images.length ? quickMediaSignature(media) : null };
        }
      }
      if (isLegacyFileSite(restored.result?.project) && !restored.imagePending && !pendingGeneration(restored.generationJournal)
        && !unresolvedIntent(restored.directIntent) && !(restored.launchJournal?.publication ? restored.launchJournal.publication.status !== "applied"
          : restored.launchJournal?.preparation?.requestId) && !restored.domainLaunchIntent?.id) {
        // The archived file may be the only copy on this device. Write subsequent
        // native work in its own slot, without deleting or rewriting the file.
        const nativeKey = cacheKey && cacheKey + ":native";
        const raw = nativeKey ? localStorage.getItem(nativeKey) : null;
        pendingFileCopy.current=restored;
        restored = emptySiteQuickDraft(accountId, acceptedPagesRef.current, "Authentic");
        if (nativeKey && cacheKey) observedDraft.current = {key:cacheKey,storageKey:nativeKey,raw};
        const native = raw && raw.length <= QUICK_DRAFT_LIMIT ? parseSiteQuickDraft(JSON.parse(raw), accountId) : null;
        if (native && isLegacyFileSite(native.result?.project)) pendingFileCopy.current=native;
        else if (native) restored = native;
      } else if (!restored.startedFromDna && !restored.domain) restored.domain = parseStoredDomainSelection(read(domainKey), accountId);
    } catch { /* A missing/corrupt browser draft never starts a request or becomes provider proof. */ }
    draftRef.current = restored; setDraft(restored); setPhase(restored.result && restored.enrichmentComplete ? "result" : "form"); setHydratedKey(cacheKey);
  }, [accountId, cacheKey, legacyKey, localKey, domainKey]);

  useEffect(() => {
    if (!scopeReady || !active) return;
    // On return the original one-shot reads may already have been consumed.
    // Share the next direct GET between local preview and account recovery too.
    const abort = new AbortController();
    openingReads.current = startup?.availableFor(accountId, canPublishTechnical) ? startup
      : startSiteCreationReads(accountId, abort.signal, canPublishTechnical);
    return () => { abort.abort(); openingReads.current = null; restoredPreview.current = null; };
  }, [scopeReady, active, accountId, cacheKey, startup, canPublishTechnical]);

  // A local domain selection does not change the publication. Its authoritative
  // launch record is checked again by publish() before any domain operation.
  useEffect(() => {
    if (!scopeReady || !active || !publicationProject) return;
    const abort = new AbortController(), scopedKey = cacheKey, project = publicationProject, revision = ++domainReadSequence.current;
    const valid = () => alive.current && !abort.signal.aborted && scopeRef.current === scopedKey && revision === domainReadSequence.current;
    setPublicationMatchesPreview(false); setPublishedRecovery(null); setMatchedDomainProject(null); setTechnicalUrl(null); setPublicationRead(null);
    setDomainLaunch(null); setDomainLaunchAllowed(false); setVerifiedDomain(null);
    const restored = restoredPreview.current;
    restoredPreview.current = null;
    const direct = restored?.accountId === accountId && restored.project === project ? restored.direct
      : openingReads.current?.directForPreview(accountId) ?? readDirectSiteState(accountId, abort.signal);
    const domains = canManageDomains ? readSiteDomainLaunchState(accountId, abort.signal) : Promise.resolve({launch:null, launchAllowed:false});
    const proof = direct.then(async ({ site, publication }) => {
      if (!valid()) return;
      if (!site && !publication) return { state: "checked" as const };
      if (publication?.status === "pending") return { state: "queued" as const };
      if (!site || !publication || publication.status !== "applied" || site.publicationId !== publication.id || site.version !== publication.version)
        return { state: "unavailable" as const };
      const [sameProject] = await Promise.all([
        directProjectHash(project).then(hash => hash === publication.projectHash),
        waitForDirectPublicAvailability({ accountId, publication, signal: abort.signal }),
      ]);
      return { state: "checked" as const, site, publication, sameProject };
    });
    void Promise.allSettled([domains, proof]).then(async ([domainResult, verified]) => {
      if (!valid()) return;
      if (domainResult.status === "fulfilled") {
        const { launch, launchAllowed } = domainResult.value; setDomainLaunch(launch); setDomainLaunchAllowed(launchAllowed);
      }
      const checked = verified.status === "fulfilled" ? verified.value : null;
      if (checked?.site) {
        const { site, publication, sameProject } = checked;
        const matchesDomain = domainResult.status === "fulfilled" && await siteDomainMatchesProject(domainResult.value.launch, project);
        if (!valid()) return;
        if (!sameProject) setPublishedRecovery({ project:publication.projectSnapshot,directIntent:directIntentFromPublication(accountId,publication),
          ...(isLegacyFileSite(publication.projectSnapshot)?{publishedFileProjectId:publication.projectSnapshot.id}:{}),
          intent:createSiteLaunchIntent(accountId),publicationRequested:true,domain:null,checkpoint:null,savedAt:null });
        setVerifiedDomain(site.domainState === "live" && site.publicDomain && site.publicUrl ? { domain: site.publicDomain, publicUrl: site.publicUrl, technicalUrl: site.technicalUrl } : null);
        setTechnicalUrl(site.technicalUrl);
        if (sameProject) setPublicationMatchesPreview(true);
        if (matchesDomain) setMatchedDomainProject(project);
      }
      setPublicationRead({ project, state: checked?.state ?? "unavailable", publicationId: checked?.publication?.id });
    }).catch(() => { if (valid()) setPublicationRead({ project, state: "unavailable" }); });
    return () => abort.abort();
  }, [accountId, active, cacheKey, canManageDomains, publicationProject, scopeReady, startup, publicationAttempt]);

  const assertCurrentDraft = useCallback(() => {
    const seen = observedDraft.current;
    if (!cacheKey || scopeRef.current !== cacheKey || !seen || seen.key !== cacheKey) throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE");
    if (seen.watch === "conflict") throw new SiteConnectionRequestError("SITE_LOCAL_DRAFT_CHANGED");
    let raw: string | null;
    try { raw = localStorage.getItem(seen.storageKey ?? cacheKey); }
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
      const storageKey = observedDraft.current?.storageKey;
      localStorage.setItem(storageKey ?? cacheKey, raw); observedDraft.current = { key: cacheKey, raw, watch, storageKey }; return true;
    } catch (issue) {
      if (issue instanceof SiteConnectionRequestError && (strict || serverBacked)) throw issue;
      if (issue instanceof SiteConnectionRequestError && issue.code === "SITE_LOCAL_DRAFT_CHANGED") return false;
      if(!serverBacked)setError("quickDraftStorageError"); if (strict) throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE"); return false;
    }
  },[cacheKey,accountId,assertCurrentDraft]);
  const update = (patch: Partial<SiteQuickDraft>, strict = false, serverBacked = false) => {
    if (!scopeReady || scopeRef.current !== cacheKey) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
    const next = { ...draftRef.current, ...patch }, watching = Boolean(observedDraft.current?.watch);
    // Keep an accepted alt edit or its undo in the collection used by the next media edit.
    if (patch.result && !patch.media && next.enrichmentComplete && !next.imagePending && !next.rebuildPhotoJournal &&
      patch.result.project.visuals !== draftRef.current.result?.project.visuals) {
      next.media = projectMediaSelection(patch.result.project, next.media.useAi);
      next.enrichedMediaSignature = quickMediaSignature(next.media);
      next.imagePolicy = null;
    }
    if (watching && !store(next, strict, serverBacked) && observedDraft.current?.watch === "conflict") return draftRef.current;
    draftRef.current = next; setDraft(next);
    if (!watching) store(next, strict, serverBacked);
    return next;
  };
  const extending = phase === "revision" && revision.mode === "extend" && result;
  const targetPages = phase === "revision" ? revision.pageCount : quickPageCount(draft);
  const creditsForPages = (pages:number) => extending
    ? siteExtensionCredits(extending.project.pages.length, pages) : siteGenerationCredits(pages);
  const creditPrice = studio && !unlimited ? (pages:number) => t("studioCost",{cost:creditsForPages(pages)}) : undefined;
  const generationCredits = studio ? creditsForPages(targetPages) : aiEdits?.generationCost;
  const shortOnCredits = Boolean(!unlimited && aiEdits && generationCredits != null && aiEdits.remaining < generationCredits);
  const missingQuote = aiEdits === null || generationWindow === null;
  const fullGenerationLocked = missingQuote || (unlimited ? !generationWindow || generationWindow.pending : generationWindow?.available === false || shortOnCredits);
  // Extending a site only consumes the additional pages. A full generation's
  // cooldown and minimum balance do not apply to this operation.
  const revisionLocked = missingQuote || (revision.mode === "extend" ? studio && (shortOnCredits || generationWindow?.pending) : fullGenerationLocked);
  const generationPrice = missingQuote ? null : studio && generationCredits != null ? t("studioCost",{cost:generationCredits}) : t("siteGlobalCreditCost");
  const studioBalance = studio && !unlimited ? t("studioBalance",{remaining:aiEdits.remaining}) : null;
  const formatDate = (iso: string) => new Intl.DateTimeFormat(locale, {dateStyle:"medium", timeStyle:"short"}).format(new Date(iso));
  const retryQuote = <p role="status">{t("creationAccessUnavailable")} <button type="button" className={css.rechargeLink} onClick={onAiEditsRefresh}>{t("connectionRetry")}</button></p>;
  const domainVisible = Boolean(active && workspace && !recoveryPending && scopeReady && result && !preview);
  useEffect(() => {
    const dialog = domainDialog.current;
    if (!dialog || !domainVisible) return;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, [domainVisible]);

  const usageStatus = missingQuote ? <div className={css.usageStatus} data-site-usage>{retryQuote}</div> : studio && !unlimited ? <div className={css.usageStatus} data-site-usage aria-live="polite">
    <p>{studioBalance}</p>
    {generationWindow?.pending ? <p>{t("siteGlobalGenerationPending")}</p> : (!result || phase==="revision") && (
      shortOnCredits ? <p>{t("studioInsufficient")} {onRecharge && <button type="button" className={css.rechargeLink} aria-haspopup="dialog" onClick={onRecharge}>{t("studioRecharge")}</button>}</p> : !extending && generationWindow?.nextEligibleAt && !generationWindow.available
        ? <p>{t("siteGlobalGenerationNext",{date:formatDate(generationWindow.nextEligibleAt)})}</p> : null)}
  </div> : <div className={css.usageStatus} data-site-usage>
    <p>{t(generationWindow?.pending ? "siteGlobalGenerationPending" : unlimited && generationWindow ? "siteGlobalUnlimitedReady" : shortOnCredits ? "siteGlobalInsufficientCredits" : generationWindow?.available ? "siteGlobalGenerationReady" : generationWindow?.nextEligibleAt ? "siteGlobalGenerationNext" : "siteGlobalGenerationUnavailable", {date:!unlimited && generationWindow?.nextEligibleAt ? formatDate(generationWindow.nextEligibleAt) : ""})}</p>
    {unlimited ? <p>{t("siteCreditsUnlimited")}</p> : aiEdits && <p>{t("siteEditsRemaining", {remaining:aiEdits.remaining,total:aiEdits.limit})}{aiEdits.nextEligibleAt && <> · {t("siteEditsRecharge", {date:formatDate(aiEdits.nextEligibleAt)})}</>}</p>}
  </div>;
  const changePageCount = (count: number) => {
    const current = draftRef.current;
    if (current.result || current.imagePending || pendingGeneration(current.generationJournal)) return;
    const plan = planNewSitePages(count);
    if (plan && count === quickPageCount(current) && Array.isArray(current.answers.pages) && current.answers.pages.join(",") === plan.pageIds.join(",")) return;
    if (plan) update({ pageCount: count, answers: { ...current.answers, pages: plan.pageIds }, imagePolicy: siteCreationMediaPolicy(count, current.media) });
  };
  const changeDirection = (preset: SiteDirectionPreset) => {
    const current = draftRef.current;
    if (current.result || pendingDraftWork(current)) return;
    const prompts = {
      Luxury: t("generationStylePromptLuxury"),
      Dynamic: t("generationStylePromptDynamic"),
      Authentic: t("generationStylePromptAuthentic"),
    } satisfies Record<SiteDirectionPreset, string>;
    update({ directionChoice: siteDirectionChoice(preset, prompts[preset]) });
  };
  const changeMedia = (selection: unknown) => {
    const current = draftRef.current;
    if (current.imagePending || current.rebuildPhotoJournal || pendingGeneration(current.generationJournal)) return;
    const media = parseSiteCreateMediaSelection(selection, accountId);
    if (!media || quickMediaSignature(media) === quickMediaSignature(current.media)) return;
    const count = current.result?.project.pages.length ?? quickPageCount(current);
    update({ media, manualMedia: true, ...(current.reviewPhotos ? {reviewPhotos: current.reviewPhotos.filter(photo => !media.images.some(chosen => chosen.id === photo.id))} : {}),
      ...(current.result ? { mediaSelectionEdited: true } : {}), imagePolicy: siteCreationMediaPolicy(count, media),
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
        if (code === "SITE_GENERATION_WINDOW_ACTIVE" || code === "SITE_GENERATION_CREDITS_INSUFFICIENT" || code === "SITE_AI_EDITS_EXHAUSTED") onAiEditsRefresh?.();
        setError(code === "SITE_NOTHING_TO_APPLY" ? "siteEditNoChange" : code === "SITE_TIMEOUT" ? "connectionErrorTimeout" : code === "SITE_REBUILD_MODE_REQUIRED" ? (unlimited || studio ? "siteUnlimitedRebuildMode" : "siteRebuildModeRequired") : code === "SITE_GENERATION_CREDITS_INSUFFICIENT" ? (unlimited ? "siteGlobalGenerationUnavailable" : studio ? "studioInsufficient" : "siteGlobalInsufficientCredits") : code === "SITE_GENERATION_WINDOW_ACTIVE" ? (unlimited ? "siteGlobalGenerationPending" : studio ? "siteGlobalGenerationUnavailable" : "siteGlobalGenerationPeriod") : code === "SITE_AI_EDITS_EXHAUSTED" ? (unlimited ? "workspaceErrorQuota" : studio ? "studioInsufficient" : "siteEditsExhausted") : code === "SITE_BASE_ALREADY_EXISTS" ? "siteBaseAlreadyExists" : code === "SITE_PAGE_OPTION_REQUIRED" ? "createFormatEntitlementRequired" : code === "SITE_CREATION_BUDGET_EXCEEDED" ? "creationBudgetExceeded" : code === "SITE_IMAGE_GALLERY_FULL" ? "mediaSimpleFull" : code === "SITE_IMAGE_QUOTA_REACHED" ? (studio && !unlimited ? "studioInsufficient" : "mediaCollectionQuota") : code === "SITE_IMAGE_QUOTE_CHANGED" ? "mediaCollectionPriceChanged" : code === "SITE_IMAGE_PENDING_CONTEXT_CHANGED" ? "mediaCollectionContextChanged" : code?.startsWith("SITE_IMAGE_") ? "mediaCollectionInterrupted" : code === "SITE_SQL_CAPACITY_UNAVAILABLE" ? siteConnectionErrorKey(code) : code === "SITE_SERVICES_DETAILS_REQUIRED" ? "pageServicesDetailsRequired" : code === "SITE_REFINEMENT_MODE_REQUIRED" ? "refinementModeRequired" : code === "SITE_AI_PIPELINE_RECOVERY_REQUIRED" ? "generationPipelineRecovery" : code === "SITE_CREATION_BRIEF_REQUIRED" ? "quickNeedsDna" : code === "SITE_LOCAL_DRAFT_CHANGED" ? "workspaceErrorChanged" : code === "SITE_CREATE_STORAGE_UNAVAILABLE" ? "quickDraftStorageError" : code === "SITE_GENERATION_RECOVERY_PENDING" ? "generationRecoveryPending" : code === "SITE_GENERATION_ATTEMPT_FAILED" ? "generationRecoveryFailed" : code === "SITE_PUBLISH_RECONCILIATION_REQUIRED" ? "draftRecoveryPublicationPending" : code?.startsWith("SITE_DOMAIN_") ? "domainLaunchError" : code?.startsWith("SITE_STATIC_") ? "directPublishError" : "generationError");
        if (code === "SITE_CREATION_BRIEF_REQUIRED" || code === "SITE_SERVICES_DETAILS_REQUIRED") {
          // A rejected extension needs a format choice, not the existing site's photo editor.
          const current = draftRef.current;
          if (current.result && current.generationJournal?.input?.redesign) {
            setRevisionStep("format");
            setPhase("revision");
          } else {
            if (!current.result && current.creationStep && current.creationStep !== "format") update({ creationStep: "format" });
            setPhase("form");
          }
        }
      }
    } finally { if (revision === sequence.current && alive.current && scopeRef.current === scopedKey) { setBusy(false); setQueued(false); locked.current = false; } }
  };
  const adoptRecovery = useCallback((saved: SiteDraftRecovery) => {
    if (!enabled || !active || !scopeReady || !alive.current || scopeRef.current !== cacheKey || locked.current || mediaBusyRef.current || saved.intent.accountId !== accountId) return;
    if(isLegacyFileSite(saved.project)) {
      if(saved.publishedFileProjectId!==saved.project.id)return;
      setPublishedFile({accountId,id:saved.project.id});
    }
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
    recoveryCheckedKey.current = null; setRecoveryReadKey(null); setRecoveryFailure(null);
    let failed = false;
    const valid = () => alive.current && !abort.signal.aborted && scopeRef.current === scopedKey && recoverySequence.current === revision;
    const initial = openingReads.current?.takeRecovery(accountId);
    const recovery = initial?.recovery ?? Promise.allSettled([
      readSiteDraftRecovery(accountId, abort.signal, canPublishTechnical ? undefined : null),
      readSiteGenerationJournal(accountId, abort.signal),
    ]);
    void recovery.then(async results => {
      if (!valid()) return;
      for (const result of results) {
        if (result.status !== "rejected" || !(result.reason instanceof SiteConnectionRequestError)) continue;
        if (result.reason.code === "SITE_ACCOUNT_CHANGED" || result.reason.code === "SITE_TIMEOUT") {
          failed = true;
          setRecoveryFailure(result.reason.code === "SITE_TIMEOUT" ? "connectionErrorTimeout" : "connectionErrorConflict");
          return;
        }
      }
      let saved = results[0].status === "fulfilled" ? results[0].value : null;
      const journal = results[1].status === "fulfilled" ? results[1].value : null;
      if (!saved && journal?.status === "completed" && journal.draft && !isLegacyFileSite(journal.draft.project)) saved = { ...await savedSitePreflightFromDraft(journal.draft, accountId), publicationRequested: false };
      if (!valid()) return;
      if (saved && isLegacyFileSite(saved.project) && saved.publishedFileProjectId!==saved.project.id) {
        // A server-accepted publication can be reconciled with its existing key.
        // Its snapshot is never a candidate for either editing copy.
        if (saved.directIntent?.publicationId && saved.directIntent.status !== "applied") setRetiredPublication(saved);
        saved = null;
      }
      if (saved) {
        if (saved.publishedFileProjectId===saved.project.id) {
          setPublishedFile({accountId,id:saved.project.id});
          const local=pendingFileCopy.current;
          if (!draftRef.current.result && local?.accountId===accountId && local.result?.project.id===saved.project.id) {
            draftRef.current=local;setDraft(local);setPhase(local.enrichmentComplete?"result":"form");
          }
          pendingFileCopy.current=null;
        }
        const disposition = siteDraftRecoveryDisposition(draftRef.current, saved);
        if (disposition === "empty" && enabled && !locked.current && !mediaBusyRef.current) adoptRecovery(saved);
        else if (disposition !== "same" && (!isLegacyFileSite(draftRef.current.result?.project) || draftRef.current.result?.project.id===saved.publishedFileProjectId)) { setRecoveryCandidate(saved); setRecoveryKeptLocal(false); }
        // The cloud copy may have opened the first preview after both reads started.
        // Only that exact object can use the initial publication state.
        const restored = draftRef.current.result?.project;
        if (restored && initial?.direct) restoredPreview.current = { accountId, project: restored, direct: initial.direct };
      }
      if (journal && (["processing", "unknown"].includes(journal.status) || draftRef.current.generationJournal?.recovery.draftKey === journal.recovery.draftKey)) {
        const next = { ...draftRef.current, generationJournal: siteGenerationReference(accountId, journal, draftRef.current.generationJournal) };
        draftRef.current = next; setDraft(next); store(next, false, true);
      }
    }).catch(() => { /* Keep both the local project and any previously read cloud candidate on a failed read. */ })
      .finally(() => { if (valid() && !failed) { recoveryCheckedKey.current = scopedKey; setRecoveryReadKey(scopedKey); } });
    return () => { abort.abort(); recoveryCheckedKey.current = null; };
  }, [scopeReady, active, accountId, cacheKey, adoptRecovery, enabled, store, startup, canPublishTechnical, readAttempt]);
  useEffect(() => {
    if (!incomingDraft || !scopeReady || !enabled || !active || operationBusy || incomingDraft.accountId !== accountId || isLegacyFileSite(incomingDraft.project)) return;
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
        const saved = snapshot.status === "completed" && snapshot.draft && !isLegacyFileSite(snapshot.draft.project) ? { ...await savedSitePreflightFromDraft(snapshot.draft, accountId), publicationRequested: false } : null;
        if (!valid()) return;
        const journal = siteGenerationReference(accountId, snapshot, local);
        if (JSON.stringify(journal) !== JSON.stringify(local)) { const next = { ...draftRef.current, generationJournal: journal }; draftRef.current = next; setDraft(next); store(next, false, true); }
        if (saved) {
          const disposition = siteDraftRecoveryDisposition(draftRef.current, saved);
          if (disposition === "empty" && enabled && !locked.current && !mediaBusyRef.current) adoptRecovery(saved);
          else if (disposition !== "same" && !isLegacyFileSite(draftRef.current.result?.project)) { setRecoveryCandidate(saved); setRecoveryKeptLocal(false); }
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
  const savePreviewCopy = async (project: SiteGeneratedProject, signal: AbortSignal, valid: () => boolean, checkCurrent?: () => void, preparingRevision = false) => {
    if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
    if (!preparingRevision) setStage("creationSaving");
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
    if (valid()) setSavedConstruction(project);
  };
  const resumeGenerated = async (signal: AbortSignal, valid: () => boolean, completed?:SiteRecoveredGeneration) => {
    const current = draftRef.current, journal = current.generationJournal; if (!journal) return;
    setConstructionRevision(journal.input?.redesign ?? null);
    setPhase("generating"); setStage("generationRecoveryPending");
    const recovered = completed ?? await resumeSiteGeneration({ accountId, signal, persist: state => {
      if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
      if (current.rebuildPhotoJournal && current.result && (!state || state.status === "known_failed")) {
        const media=projectMediaSelection(current.result.project,false);
        update({generationJournal:state,media,enrichmentComplete:true,enrichedMediaSignature:quickMediaSignature(media),imagePolicy:null,rebuildPhotoJournal:undefined},false,true);
      } else if (state?.status !== "completed") update({ generationJournal: state }, false, true);
    }, onWaiting: () => { if (valid()) setQueued(true); } }, journal, current.result?.project);
    const saved = await savedSitePreflightFromDraft(recovered.draft, accountId); if (!valid()) return;
    const rebuild = current.rebuildPhotoJournal === recovered.journal.recovery.draftKey + "/" + recovered.journal.recovery.inputHash && journal.input?.redesign?.mode === "rebuild";
    if (journal.recovery.operation === "refine" && !rebuild || !journal.input) {
      // A completed edit already contains its exact photographs. A remote-only creation has no accepted local media order.
      const project = recovered.result.project;
      const media = projectMediaSelection(project, journal.recovery.operation === "refine" && current.result?.project.id === project.id && current.media.useAi);
      update({ result: recovered.result, pageCount: project.pages.length, answers: { ...current.answers, pages: project.pages.map(page => page.id) },
        media, enrichedMediaSignature: quickMediaSignature(media), enrichmentComplete: true, imagePolicy: null, imagePending: null, mediaRecoveryBlocked: false,
        launchJournal: saved.intent, preflightDraft: saved.checkpoint, domain: current.domain ?? saved.domain, generationJournal: recovered.journal }, false, true);
      setSavedConstruction(project); setQueued(false); setTechnicalUrl(null); setPublicationMatchesPreview(false); setPhase("result"); return;
    }
    const selected = current.media;
    const imagePolicy = current.imagePolicy ?? siteCreationMediaPolicy(recovered.result.project.pages.length, selected, !rebuild);
    const acceptedAnswers = { ...quickPreferenceAnswers(journal.input.preferences), pages: recovered.result.project.pages.map(page => page.id) };
    const generatedInstructions = journal.input.instruction;
    update({ result: recovered.result, pageCount: recovered.result.project.pages.length, answers: acceptedAnswers,
      generatedInstructions, inputSignature: quickInputSignature(accountId, recovered.result.dnaRevision, acceptedAnswers, generatedInstructions),
      launchJournal: saved.intent, preflightDraft: saved.checkpoint, generationJournal: recovered.journal, imagePolicy, enrichmentComplete: false }, false, true);
    const project = await enrichSiteProjectMedia({ accountId, unlimited, studio, project: recovered.result.project, photoFunding: current.imagePending ? sitePhotoFunding(current) : "included", selection: selected, signal, policy: imagePolicy, pending: current.imagePending,
      expectedImageCredits: siteCreationImageCredits(), onStage: () => { if (valid()) setStage("quickStageImages"); }, persistPending: pending => {
        if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); if (pending) update({ imagePending: pending }, true);
      } });
    if (!valid()) return; const media = projectMediaSelection(project, selected.useAi);
    await savePreviewCopy(project, signal, valid);
    if (valid()) {
      update({ result: { ...recovered.result, project }, media, imagePending: null, enrichmentComplete: true, enrichedMediaSignature: quickMediaSignature(media), mediaRecoveryBlocked: false, rebuildPhotoJournal:undefined }, false, true);
      setQueued(false); setTechnicalUrl(null); setPublicationMatchesPreview(false); setPhase("result");
    }
  };
  const resumeGeneration = () => void run(resumeGenerated, true, true).finally(() => onAiEditsRefresh?.());
  const editExistingSite = () => {
    const source = draftRef.current.result?.project;
    if (!source || pendingDraftWork(draftRef.current)) return;
    const nextSize = SITE_NEW_PAGE_COUNTS.find(count => count > source.pages.length);
    setRevisionMedia({...emptySiteCreateMedia(),video:source.video ?? null});
    setRevision({ mode: nextSize ? "extend" : "rebuild", pageCount: nextSize ?? 8, designIdentity: source.designIdentity ?? "authentic" });
    setRevisionNotes(""); setError(null); setPreview(false); setPhase("revision");
  };
  const abandonGeneration = () => void run(async (signal, valid) => {
    const journal = draftRef.current.generationJournal; if (!journal?.abandonAllowed) return;
    const confirmed = await confirmInrcy({ title: t("generationRecoveryAbandon"), message: t("generationRecoveryAbandonConfirm"), confirmLabel: t("generationRecoveryAbandon"), cancelLabel: t("creationCancel"), variant: "warning" });
    if (!confirmed || !valid()) return;
    const next = await abandonSiteGenerationRequest({ accountId, signal, acknowledged: true, persist: state => {
      if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); update({ generationJournal: state }, false, true);
    } }, journal);
    if (valid()) { setPhase("form"); setPreview(false); setError(next.newAttemptAllowed ? "generationRecoveryFailed" : "generationRecoveryPending"); }
  }, true, true).finally(() => onAiEditsRefresh?.());
  const generate = () => {
    const snapshot = draftRef.current;
    if (!snapshot.mediaSelectionEdited && snapshot.generationJournal?.status === "completed" && !snapshot.enrichmentComplete && snapshot.generationJournal.recovery?.operation === "refine" && !(snapshot.rebuildPhotoJournal && snapshot.imagePending)) {
      return void run(resumeGenerated, true, true).finally(() => onAiEditsRefresh?.());
    }
    return void run(async (signal, valid) => {
    const accepted = draftRef.current;
    setConstructionRevision(null);
    if (!accepted.result && !pendingGeneration(accepted.generationJournal)) { setStage("generationStageDna"); setPhase("generating"); }
    if (accepted.imagePending) {
      // Paid visual work belongs to this accepted preview. A newer ADN revision must never replace it.
      if (!accepted.result || accepted.mediaRecoveryBlocked || pendingGeneration(accepted.generationJournal)) throw new SiteConnectionRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
      if (unresolvedIntent(accepted.directIntent)) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
      setPhase("generating"); setStage("quickStageImages");
      const project = await enrichSiteProjectMedia({ accountId, unlimited, studio, project: accepted.result.project, photoFunding:sitePhotoFunding(accepted), selection: accepted.media, signal, policy: accepted.imagePolicy, pending: accepted.imagePending,
        expectedImageCredits: siteCreationImageCredits(), onStage: () => { if (valid()) setStage("quickStageImages"); }, persistPending: pending => {
          if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); if (pending) update({ imagePending: pending }, true);
        } });
      if (!valid()) return; const media = projectMediaSelection(project, accepted.media.useAi);
      await savePreviewCopy(project, signal, valid); if (!valid()) return;
      update({ result: { ...accepted.result, project }, media, imagePending: null, enrichmentComplete: true, enrichedMediaSignature: quickMediaSignature(media), mediaRecoveryBlocked: false, rebuildPhotoJournal:undefined }, false, true);
      setQueued(false); setTechnicalUrl(null); setPublicationMatchesPreview(false); setPhase("result"); return;
    }
    if (pendingGeneration(draftRef.current.generationJournal)) { await resumeGenerated(signal, valid); return; }
    const savedDraft = draftRef.current;
    if (savedDraft.result) {
      const signature = quickMediaSignature(savedDraft.media);
      if (unresolvedIntent(savedDraft.directIntent)) {
        if (!savedDraft.enrichmentComplete || savedDraft.enrichedMediaSignature !== signature) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
        setPhase("result"); return;
      }
      if (savedDraft.mediaRecoveryBlocked && savedDraft.media.useAi) throw new SiteConnectionRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
      const imagePolicy = savedDraft.imagePolicy && siteMediaPolicyMatchesSelection(savedDraft.imagePolicy, savedDraft.media) ? savedDraft.imagePolicy : siteCreationMediaPolicy(savedDraft.result.project.pages.length, savedDraft.media);
      update({ imagePolicy }, false, true);
      setPhase("generating"); setStage("quickStageImages");
      const project = await enrichSiteProjectMedia({ accountId, unlimited, studio, project: savedDraft.result.project, photoFunding:sitePhotoFunding(savedDraft), selection: savedDraft.media, signal, policy: imagePolicy, pending: savedDraft.imagePending,
        expectedImageCredits: siteCreationImageCredits(), onStage: () => { if (valid()) setStage("quickStageImages"); }, persistPending: pending => {
          if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); if (pending) update({ imagePending: pending }, true);
        } });
      if (!valid()) return; const media = projectMediaSelection(project, savedDraft.media.useAi);
      update({ result: { ...savedDraft.result, project }, media, mediaSelectionEdited: undefined, imagePending: null, enrichmentComplete: true, enrichedMediaSignature: quickMediaSignature(media), mediaRecoveryBlocked: false }, false, true);
      await savePreviewCopy(project, signal, valid); if (!valid()) return;
      setTechnicalUrl(null); setPublicationMatchesPreview(false); setPhase("result"); return;
    }
    setPhase("generating"); setStage("generationStageDna");
    const current = await requestSiteJson<SiteCreationProjectState>("/api/sites/creation-plan", accountId, signal), f = current.questionnaire.fields;
    if (!f.companyName.value || !f.description.value && !f.services.value?.length) throw new SiteConnectionRequestError("SITE_CREATION_BRIEF_REQUIRED");
    const activeDraft = draftRef.current;
    const visualDirection = quickGenerationDirection(activeDraft, f.visualDirection.value);
    const next: CreationAnswers = quickPreferenceAnswers({ pages: quickGenerationPages(activeDraft),
      goal: siteAnswers.goal || activeDraft.answers.goal || f.goal.value || "generate_contacts",
      callToAction: siteAnswers.callToAction || activeDraft.answers.callToAction || f.callToAction.value || "contact",
      language: f.language.value || locale.split("-")[0], tone: f.tone.value || "serious", ...(visualDirection ? { visualDirection } : {}) });
    if (!valid()) return; onAnswersChange(next); setStage("quickStageSite");
    const snapshot = draftRef.current, signature = quickInputSignature(accountId, current.dnaRevision, next, snapshot.instructions);
    let generated = snapshot.result;
    const reuseText = generated !== null && snapshot.inputSignature === signature && snapshot.generationJournal?.status !== "known_failed";
    if (unresolvedIntent(snapshot.directIntent) && (!reuseText || !snapshot.enrichmentComplete || snapshot.enrichedMediaSignature !== quickMediaSignature(snapshot.media))) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
    if (snapshot.mediaRecoveryBlocked && !snapshot.inputSignature && snapshot.media.useAi) throw new SiteConnectionRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
    if (!reuseText) {
      if (!isNewSitePageCount(quickPageCount(snapshot)) || maxPages === null || quickPageCount(snapshot) > maxPages) throw new SiteConnectionRequestError("SITE_PAGE_OPTION_REQUIRED");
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
    const project = await enrichSiteProjectMedia({ accountId, unlimited, studio, project: base.project, photoFunding:"included", selection: selected, signal, policy: imagePolicy, pending: draftRef.current.imagePending,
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
    }, true, true).finally(() => onAiEditsRefresh?.());
  };
  const readBlockLibrary = useCallback((offset:number,signal:AbortSignal)=>fetchSiteCreateMediaLibrary(accountId,offset,signal),[accountId]);
  const saveBlockPhoto = async (source:SiteGeneratedProject,target:SiteBlockTarget,choice:BlockPhotoChoice) => {
    let saved=false;
    await run(async(signal,valid)=>{
      const current=draftRef.current,result=current.result;
      if (!result || result.project!==source || !current.enrichmentComplete || unresolvedIntent(current.directIntent)) return;
      assertCurrentDraft();
      let photo=null;
      if(choice.kind==="library"){
        const selected=await selectSiteCreateMedia(accountId,choice.id,choice.alt,signal);
        if(selected.kind!=="image")throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
        photo=selected.image;
      }else if(choice.kind==="project"){
        photo=[source.visuals?.hero,...(source.visuals?.gallery??[])].find(image=>image?.id===choice.id);
        if(!photo)throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
      }
      if(!valid()||draftRef.current.result?.project!==source)return;
      const project=withSiteBlockImage(source,target,photo);
      if(!project)throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
      await savePreviewCopy(project,signal,valid,assertCurrentDraft);
      if(!valid())return;
      update({result:{...result,project}},false,true);setPublicationMatchesPreview(false);setMatchedDomainProject(null);saved=true;
      setLastEdit({ accountId, before: source, after: project, current: project, restored: false });
    },"verify-current");
    return saved;
  };
  const saveManualProject = async (source:SiteGeneratedProject, next:SiteGeneratedProject, restore?:boolean) => {
    let saved = false;
    await run(async (signal, valid) => {
      const current = draftRef.current, result = current.result;
      if (!result || result.project !== source || !current.enrichmentComplete || unresolvedIntent(current.directIntent)) return;
      const project = parseGeneratedSite(next);
      if (!project || project.id !== source.id || JSON.stringify(project) === JSON.stringify(source)) return;
      await savePreviewCopy(project,signal,valid,assertCurrentDraft);
      if (!valid()) return;
      update({result:{...result,project}},false,true);
      if (restore !== undefined) setLastEdit(edit => edit?.current === source && edit.accountId === accountId ? {...edit,current:project,restored:restore} : null);
      else setLastEdit({ accountId, before: source, after: project, current: project, restored: false });
      setPublicationMatchesPreview(false); setMatchedDomainProject(null); saved = true;
    }, "verify-current");
    return saved;
  };
  const saveManualBlock = (source:SiteGeneratedProject, target:SiteBlockTarget, fields:Pick<SiteGeneratedSection,"title"|"body"|"items"|"cta">) => {
    const pages = source.pages.map(page => page.id !== target.pageId ? page : {...page, sections:page.sections.map((section, index) => {
      if (index !== target.sectionIndex) return section;
      const isHero = section.type === "hero" && source.artDirection?.version === 2;
      const heading = isHero ? section.presentation?.heroHeading ?? page.title : section.title;
      const hideDefaultCta = source.designSystem && section.cta && !fields.cta;
      const localHeading = isHero && heading !== fields.title;
      return {...section, ...fields, title: isHero ? section.title : fields.title,
        ...(localHeading || hideDefaultCta ? {presentation:{...section.presentation,...(localHeading ? {heroHeading:fields.title} : {}),...(hideDefaultCta ? {hideDefaultCta:true as const} : {})}} : {})};
    })});
    return saveManualProject(source, {...source,pages});
  };
  const saveLegal = async (legalProfile: SiteLegalProfile) => {
    let saved = false;
    await run(async (signal, valid) => {
      const current = draftRef.current, result = current.result;
      if (!result || !current.enrichmentComplete || unresolvedIntent(current.directIntent)) return;
      const project = { ...result.project, legalProfile };
      await savePreviewCopy(project, signal, valid, assertCurrentDraft);
      if (!valid()) return;
      update({ result: { ...result, project } }, false, true);
      setPublicationMatchesPreview(false); setMatchedDomainProject(null);
      saved = true;
    }, "verify-current");
    return saved;
  };
  const refine = async (instruction: string, refinementMode?: SiteRefinementMode, blockTarget?: SiteBlockTarget, redesign?: SiteProjectRedesign, onProgress?: (percent: number) => void) => {
    let verified = false;
    await run(async (signal, valid) => {
      const current = draftRef.current; if (!current.result || !current.enrichmentComplete) return;
      if (isLegacyFileSite(current.result.project) && current.result.project.id!==publishedFileProjectId) throw new SiteConnectionRequestError("SITE_IMPORT_REFINEMENT_UNAVAILABLE");
      if (unresolvedIntent(current.directIntent)) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
      const intent = sitePreviewIntent(current.launchJournal, accountId);
      update({ launchJournal: intent }, false, true);
      let dnaRevision: string;
      if (redesign) {
        if (redesign.pageCount > (maxPages ?? 0) || (redesign.mode === "extend" && redesign.pageCount <= current.result.project.pages.length)) return;
        assertCurrentDraft();
        setConstructionRevision(redesign); setPreview(false); setStage("generationStageDna"); setPhase("generating");
        await savePreviewCopy(current.result.project, signal, valid, assertCurrentDraft, true);
        if (!valid()) return;
        dnaRevision = (await requestSiteJson<SiteCreationProjectState>("/api/sites/creation-plan", accountId, signal)).dnaRevision;
        if (!valid()) return;
        setStage("quickStageSite");
      } else {
        // A fresh edit uses the reviewed Personnaliser revision. Replays keep their signed journal input.
        dnaRevision = preparation.dnaRevision;
      }
      // Milestones refer to verified steps, not elapsed time or a prediction of provider latency.
      const report = refinementMode === "seo" ? onProgress : undefined;
      report?.(20);
      const next = await refinePreview({ accountId, dnaRevision, answers: current.answers, project: current.result.project,
        ...(isLegacyFileSite(current.result.project) ? {publishedFileProjectId} : {}),
        ...(redesign ? { redesign } : {}), instructions: instruction, ...(blockTarget ? { blockTarget } : {}), ...(refinementMode && refinementMode !== "auto" ? { refinementMode } : {}), signal,
        recovery: { intent, previous: current.generationJournal, persist: journal => {
          if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
          if (journal?.status === "submitted") report?.(40);
          const newRebuild = redesign?.mode === "rebuild" && journal?.input?.redesign?.mode === "rebuild" && journal.status === "prepared" && journal.recovery.draftKey !== current.generationJournal?.recovery.draftKey;
          if (newRebuild) {
            update({ generationJournal:journal,rebuildPhotoJournal:journal.recovery.draftKey + "/" + journal.recovery.inputHash,
              media:revisionMedia,mediaSelectionEdited:undefined,enrichmentComplete:false,imagePending:null,
              imagePolicy:siteCreationMediaPolicy(redesign.pageCount,revisionMedia),mediaRecoveryBlocked:false },true);
          } else if (draftRef.current.rebuildPhotoJournal && (!journal || journal.status === "known_failed" || draftRef.current.rebuildPhotoJournal !== journal.recovery.draftKey + "/" + journal.recovery.inputHash)) {
            update({generationJournal:journal,rebuildPhotoJournal:undefined,media:current.media,enrichmentComplete:true,enrichedMediaSignature:current.enrichedMediaSignature,imagePolicy:current.imagePolicy},false,true);
          } else update({generationJournal:journal},false,true);
        } } });
      if (redesign?.mode==="rebuild" && next.generationJournal && next.recoveryDraft && draftRef.current.rebuildPhotoJournal === next.generationJournal.recovery.draftKey + "/" + next.generationJournal.recovery.inputHash) {
        await resumeGenerated(signal,valid,{result:next,draft:next.recoveryDraft,journal:next.generationJournal});
        if (valid()) { verified=true;setPreview(true); }
        return;
      }
      if (!valid()) return;
      report?.(60);
      const saved = next.recoveryDraft ? await savedSitePreflightFromDraft(next.recoveryDraft, accountId) : null;
      if (!valid()) return; update({ result: next, ...(redesign ? { pageCount: next.project.pages.length, answers: { ...current.answers, pages: next.project.pages.map(page => page.id) }, imagePolicy: null } : {}), ...(saved ? { launchJournal: saved.intent, preflightDraft: saved.checkpoint, generationJournal: next.generationJournal } : {}) }, false, true);
      report?.(80);
      await savePreviewCopy(next.project, signal, valid); if (valid()) {
        const previous = current.result.project;
        const changed = blockTarget ? JSON.stringify(previous.pages) !== JSON.stringify(next.project.pages)
          : JSON.stringify({ ...previous, id: next.project.id, generatedAt: next.project.generatedAt }) !== JSON.stringify(next.project);
        if (changed && !redesign) setLastEdit({accountId,before:{...previous,id:next.project.id,generatedAt:next.project.generatedAt},after:next.project,current:next.project,restored:false});
        if (changed) { verified = true; setPublicationMatchesPreview(false); if (redesign) { setPhase("result"); setPreview(true); } }
        else { setError(blockTarget ? "blockNoChange" : "siteEditNoChange"); if (redesign) setPhase("revision"); }
      }
    }, redesign ? "verify-current" : false);
    onAiEditsRefresh?.();
    return verified;
  };
  const publish = (refreshPublicationId?:string) => void run(async (signal, valid) => {
    if (!canPublishTechnical || publicPending) return;
    const technical = workspace?.step === "technical";
    const current = canManageDomains && !technical ? draftRef.current : { ...draftRef.current, domain: null, domainLaunchIntent: null };
    if (!current.result || !current.enrichmentComplete || (technical && (domainLaunch || draftRef.current.domainLaunchIntent))) return;
    if (current.domain && !currentDomainLaunch && !canPurchaseDomains && current.domain.mode !== "existing") {
      setError("registrationUnavailable"); return;
    }
    if (isLegacyFileSite(current.result.project) && current.result.project.id !== publishedFileProjectId) return;
    domainReadSequence.current += 1;
    setPhase("launch"); setStage("directStagePublishing");
    const remember = (launch: SiteDomainLaunch | null, verifiedUrl?: string | null) => {
      if (!valid()) return; setDomainLaunch(launch); setMatchedDomainProject(null);
      if (launch?.live && verifiedUrl) setVerifiedDomain({domain:launch.domain,publicUrl:launch.publicUrl,technicalUrl:verifiedUrl});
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
      setStage("domainLaunchPreparing");
      // DNS/TLS progress does not replace the proven technical release. A
      // different release must never inherit the current preview's match.
      if (!confirmedUrl || publicationRead?.publicationId !== previousDomain.publicationId) setPublicationMatchesPreview(false);
      await launchSiteDomain({ accountId, selection: current.domain, publication: { id: previousDomain.publicationId, projectHash: previousDomain.projectHash }, signal,
        intent: current.domainLaunchIntent, persistIntent: persistDomainIntent, onState: launch => remember(launch,confirmedUrl) });
      if (valid()) setPhase(workspace ? "domain" : "result"); return;
    }
    // If the request loses its acknowledgement, the previous public proof is
    // no longer authoritative. Leave the user an explicit, read-only retry.
    setPublicationRead({project:current.result.project,state:"unavailable"});
    const launched = await launchDirectSite({ accountId, project: current.result.project, signal, intent: current.directIntent, refreshPublicationId,
      persistIntent: async journal => { if (!valid()) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); const next={...draftRef.current,directIntent:journal};draftRef.current=next;setDraft(next);return store(next,false,true); },
      onStage: launchStage => { if (valid()) {setQueued(launchStage==="queued");setStage(launchStage==="queued"?"launchQueued":"directStagePublishing");} } });
    if (!valid()) return;
    setTechnicalUrl(launched.technicalUrl); setPublicationMatchesPreview(launched.projectMatchesPublication);
    setVerifiedDomain(launched.site.domainState === "live" && launched.site.publicDomain && launched.site.publicUrl
      ? {domain:launched.site.publicDomain,publicUrl:launched.site.publicUrl,technicalUrl:launched.technicalUrl} : null);
    setPublicationRead({project:current.result.project,state:"checked",publicationId:launched.publication.id});
    if (!current.domain) { setWorkspace(null); setPhase("result"); return; }
    setPhase(workspace ? "domain" : "result");
    if (!launched.projectMatchesPublication) { setError("quickRecoveredHint"); return; }
    if (previousDomain?.live) { remember((await readSiteDomainLaunchState(accountId, signal)).launch); return; }
    await launchSiteDomain({ accountId, selection: current.domain, publication: launched.publication, signal, intent: current.domainLaunchIntent,
      persistIntent: persistDomainIntent, onState: launch => remember(launch,launched.technicalUrl) });
  },true);
  const chooseDomain = (refreshId?: string) => {
    if (!canSelectDomain || !editableProject || working || !active || publicPending) return;
    // A server-side launch survives a lost browser draft. Do not start a second order.
    if (canManageDomains && domainLaunch?.mode && (domainLaunch.domain !== domain?.domain || domainLaunch.mode !== domain?.mode)) {
      const restored = parseStoredDomainSelection({ version: 1, accountId, domain: domainLaunch.domain, asciiDomain: domainLaunch.domain,
        mode: domainLaunch.mode, selectedAt: domainLaunch.updatedAt, ownership: "unverified", registrationAllowed: false }, accountId);
      if (!restored) { setError("domainLaunchError"); return; }
      update({ domain: restored, domainLaunchIntent: null });
    }
    const review = canManageDomains && (domainLaunch || domain && (domain.mode === "existing" || canPurchaseDomains));
    setWorkspace({ step: review ? "review" : "pick", from: preview, refreshId });
    setError(null); setPreview(false); setPhase("domain");
  };
  const leaveDomain = () => {
    if (busy || mediaBusy) return;
    setPreview(workspace?.from ?? false); setWorkspace(null); setPhase("result"); setError(null);
  };
  const cancelPendingDomain = () => void run(async (signal, valid) => {
    if (!currentDomainLaunch?.canCancel || !workspace) return;
    domainReadSequence.current += 1;
    await cancelSiteDomainLaunch(accountId, currentDomainLaunch.id, signal);
    if (!valid()) return;
    setDomainLaunch(null); setMatchedDomainProject(null);
    if (domainKey && !draftRef.current.startedFromDna) {
      try {
        const previous = localStorage.getItem(domainKey);
        if (previous && previous.length <= 12000 && parseStoredDomainSelection(JSON.parse(previous), accountId)?.domain === currentDomainLaunch.domain)
          localStorage.removeItem(domainKey);
      } catch { /* The cancelled launch is authoritative even when storage is disabled. */ }
    }
    update({ domain: null, domainLaunchIntent: null, preflightDraft: null });
    setWorkspace({ ...workspace, step: "pick" });
  }, true);
  const resumeRetiredPublication = () => void run(async (signal,valid) => {
    const saved=retiredPublication;
    if (!saved?.directIntent?.publicationId || saved.intent.accountId!==accountId) return;
    const launched=await launchDirectSite({accountId,project:saved.project,intent:saved.directIntent,signal,persistIntent:()=>true});
    if (!valid()) return;
    const confirmed={...saved,project:launched.publication.projectSnapshot,directIntent:launched.intent,publishedFileProjectId:saved.project.id};
    setPublishedFile({accountId,id:confirmed.project.id});setTechnicalUrl(launched.technicalUrl);setRetiredPublication(null);
    if (draftRef.current.result?.project.id===confirmed.project.id) {
      update({directIntent:launched.intent},false,true);setPhase("result");
    } else if (siteDraftRecoveryDisposition(draftRef.current,confirmed)==="empty") {
      const restored=siteDraftFromRecovery(accountId,preparation.dnaRevision,confirmed);
      draftRef.current=restored;setDraft(restored);store(restored,false,true);setPhase("result");
    } else {setRecoveryCandidate(confirmed);setRecoveryKeptLocal(false);}
  },true,true);
  const finishingRebuild = Boolean(result && draft.rebuildPhotoJournal && draft.generationJournal?.status === "completed" && !draft.enrichmentComplete);
  const needsMedia = finishingRebuild || Boolean(result && draft.inputSignature && !draft.enrichmentComplete && draft.instructions.trim() === draft.generatedInstructions.trim());
  const assembled = !!result && (stage === "quickStageImages" || stage === "creationSaving");
  const constructionIdentity = constructionRevision?.designIdentity ?? siteDesignIdentityFromDirection(draft.directionChoice?.visualDirection) ?? result?.project.designIdentity;
  const progressKey = draft.generationJournal && ["submitted", "processing", "unknown"].includes(draft.generationJournal.status) ? draft.generationJournal.recovery.draftKey : null;
  const canLeaveConstruction = Boolean(error || queued || progressKey);
  const returnFromConstruction = () => {
    controller.current?.abort(); sequence.current += 1; locked.current = false; setBusy(false); setQueued(false);
    setPhase(constructionRevision && !finishingRebuild ? "revision" : draftRef.current.result && draftRef.current.enrichmentComplete ? "result" : "form");
  };
  const firstCreation = !result && (!draft.generationJournal || draft.generationJournal.status === "known_failed" && draft.generationJournal.newAttemptAllowed)
    && !draft.imagePending && !unresolvedIntent(draft.directIntent);
  const revising = phase === "revision", instruction = revising ? revisionNotes : draft.instructions;
  const updateInstruction = (text: string) => revising ? setRevisionNotes(text) : update({ instructions: text });
  const instructionLocked = working || (!revising && (generationPending || Boolean(draft.imagePending)));
  const instructions = <div className={css.instructions}>
    <label htmlFor={instructionId}>{t("quickInstructions")}</label>
    <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
      <textarea id={instructionId} value={instruction} maxLength={1200} rows={revising || firstCreation ? 3 : 4}
        placeholder={revising ? undefined : t("quickInstructionsHint")} style={{ minWidth: 0 }}
        onChange={event => updateInstruction(event.target.value)} disabled={instructionLocked} />
      {active && <WordPressDictation key={cacheKey} value={instruction} maxLength={1200} onChange={updateInstruction}
        disabled={!enabled || instructionLocked} onBusyChange={setDictating} />}
    </div>
  </div>;
  const optionalInstructions = <details className={css.preparationAdvanced} open={instruction.trim() ? true : undefined}>
    <summary onClick={event => { if (dictating) event.preventDefault(); }}>{t("quickInstructions")}</summary>
    {instructions}
  </details>;
  const step = firstCreation ? draft.creationStep ?? "format" : "media";
  const selectedPages = quickPageCount(draft);
  const selectedStyle = siteDesignIdentityFromDirection(quickGenerationDirection(draft, preparation.questionnaire.fields.visualDirection?.value));
  const moveCreationStep = (next:NonNullable<SiteQuickDraft["creationStep"]>) => {
    if (revising) setRevisionStep(next);
    else update({creationStep:next});
    requestAnimationFrame(()=>stepProgress.current?.focus());
  };
  const activeStep = revising ? revisionStep : step;
  const activeStyle = revising ? revision.designIdentity : selectedStyle;
  const activePhotos = revising ? revisionMedia.images.length : draft.media.images.length;
  const preparationError = error === "pageServicesDetailsRequired" && targetPages <= 4 ? null : error;
  const steps = <ol className={css.steps} ref={stepProgress} tabIndex={-1} aria-label={t("creationSteps")} data-site-create-step={activeStep}>
    {(["format","theme","media"] as const).map(item=><li key={item} aria-current={activeStep===item?"step":undefined}>
      <button type="button" aria-current={activeStep===item?"step":undefined}
        disabled={working || !revising && item!=="format" && selectedPages>(maxPages??0)} onClick={()=>moveCreationStep(item)}>
        <span>{t(item==="format"?"pageCountLabel":item==="theme"?"generationStyleLabel":"siteMediaTitle")}</span>
        <small>{item==="format"?t("pageCountOption",{count:revising ? revision.pageCount : selectedPages}):item==="theme"?t(activeStyle==="luxury"?"generationStyleLuxury":activeStyle==="dynamic"?"generationStyleDynamic":"generationStyleAuthentic"):activePhotos>0?String(activePhotos):"✦"}</small>
      </button>
    </li>)}
  </ol>;
  if (cacheKey && conflictKey === cacheKey) return <section className={css.quick} data-site-quick-create hidden={!active}>
    <aside className={css.recovery} data-site-draft-conflict>
      <p role="alert">{t("workspaceErrorChanged")}</p>
      <button type="button" className={css.primary} onClick={() => window.location.reload()}>{t("creationConfirm")}</button>
    </aside>
  </section>;
  // Keep the locally restored wizard mounted while checking the account.
  // Its controls stay locked by working until recovery finishes.
  const resumingWizard = firstCreation && step !== "format";
  if (active && cacheKey && (!scopeReady || recoveryLoading && !resumingWizard && !recoveryFailure && !preview && !operationBusy))
    return <SiteWorkspaceLoading label={t("draftRecoveryLoading")} />;
  if (scopeReady && (retiredPublication || isLegacyFileSite(result?.project) && !editableProject)) return <section className={css.quick} data-site-quick-create hidden={!active}>
    <aside className={css.recovery} data-site-retired-work>
      <p role="status">{t(generationPending || draft.imagePending ? "generationRecoveryPending" : "draftRecoveryPublicationPending")}</p>
      {retiredPublication ? <button type="button" className={css.secondary} disabled={!enabled || working} onClick={resumeRetiredPublication}>{t("generationRecoveryResume")}</button>
        : generationPending ? <button type="button" className={css.secondary} disabled={!enabled || working} onClick={resumeGeneration}>{t("generationRecoveryResume")}</button>
        : draft.imagePending && !draft.mediaRecoveryBlocked ? <button type="button" className={css.secondary} disabled={!enabled || working} aria-haspopup="dialog" onClick={generate}>{t("quickResumeMedia")}</button>
        : unresolvedIntent(draft.directIntent) || draft.domainLaunchIntent?.id ? <button type="button" className={css.secondary} disabled={!enabled || working} onClick={()=>publish()}>{t("generationRecoveryResume")}</button>
        : null}
      {technicalUrl ? <a href={publishedUrl || technicalUrl} target="_blank" rel="noopener noreferrer">{t("quickOpenPublishedSite")}</a> : null}
      {error ? <p role="alert">{t(error)}</p> : null}
    </aside>
  </section>;
  if (scopeReady && result && !preview && workspace && active && !recoveryPending) {
    const setStep = (step: NonNullable<typeof workspace>["step"]) => { setError(null); setWorkspace({ ...workspace, step }); };
    const pending = currentDomainLaunch?.canCancel && !currentDomainLaunch.live;
    const publishSelection = () => publish(workspace.refreshId);
    const disabled = !enabled || working || !draft.enrichmentComplete || generationPending || publicPending;
    const publishing = phase === "launch" && busy;
    const technical = workspace.step === "technical";
    const cancel = workspace.step === "cancel" && pending;
    const picking = workspace.step === "pick" && !currentDomainLaunch;
    return <dialog ref={domainDialog} className={css.domainDialog} aria-label={t("domainPublishTitle")} data-site-quick-create data-site-domain-workspace
      data-site-registration-page={registration && !cancel ? true : undefined}
      onCancel={event => { event.preventDefault(); leaveDomain(); }}>
      {publishing ? <div className={css.progress} aria-live="polite">
        <h2>{t("quickPublishing")}</h2><p>{t(stage)}</p><div className={css.loading} role="progressbar" aria-label={t(stage)} />
        {queued && <button className={css.secondary} onClick={() => { controller.current?.abort(); sequence.current++; locked.current=false; setBusy(false); setQueued(false); setPhase("domain"); }}>{t("generationBack")}</button>}
      </div> : picking ? <>
        <DomainSelection accountId={accountId} storageKey={draft.startedFromDna ? null : storageKey} transferKey={storageKey ? `${storageKey}:project:${result.project.id}` : null}
          dnaRevision={result.dnaRevision} answers={draft.answers} active={active} enabled={enabled && !busy && !publicPending} aiEnabled={canManageDomains && canPurchaseDomains && canSuggestDomains}
          canPurchaseDomains={canPurchaseDomains} preparationOnly={!canManageDomains} meteredSuggestions={!unlimited}
          initialDomain={domain?.domain || ""} initialMode={domain?.mode || "choose"} onClose={leaveDomain} onSelect={selection => {
            const parsed = parseStoredDomainSelection(selection, accountId);
            if (!parsed || domainLaunch) return;
            update({ domain: parsed, domainLaunchIntent: null });
            setMatchedDomainProject(null);
            if (canManageDomains) setStep("review");
            else { setWorkspace(null); setPhase("result"); setPreview(workspace.from); }
          }} onBusyChange={setMediaBusy} />
        {/* Social links are published with the footer but aren't part of the draft hash. */}
        {canPublishTechnical && !domainLaunch && !draft.domainLaunchIntent && (!publicationMatchesPreview || workspace.refreshId) &&
          <button type="button" className={css.technicalChoice} disabled={disabled} onClick={() => setStep("technical")}>{t("domainTechnicalChoice")}</button>}
      </> : registration && !cancel ? <DomainRegistrationPanel key={registration.id} accountId={accountId} launchId={registration.id}
        domain={registration.domain} active={active} enabled={enabled && !busy && !recoveryLoading && !publicPending} onBusyChange={setMediaBusy}
        onBack={leaveDomain} onCancelLaunch={pending ? () => setStep("cancel") : undefined} onContinue={publishSelection} />
      : <section className={css.domainReview}>
        <header><h2>{t("domainPublishTitle")}</h2><button className={css.secondary} type="button" disabled={busy} onClick={leaveDomain}>{t("generationBack")}</button></header>
        <div className={css.domainCard} key={workspace.step}>
          {cancel ? <>
            <h3>{t("domainCancelPending")}</h3>
            <p>{t("domainCancelPendingConfirm",{domain:currentDomainLaunch.domain})}</p>
            <div className={css.domainActions}>
              <button className={css.secondary} disabled={working} onClick={() => setStep("review")}>{t("generationBack")}</button>
              <button className={css.primary} disabled={disabled} onClick={cancelPendingDomain}>{t("domainCancelPending")}</button>
            </div>
          </> : currentDomainLaunch ? <>
            <SiteDomainLaunchStatus launch={currentDomainLaunch} matchesPreview={domainMatchesPreview} busy={disabled} launchAllowed={domainLaunchAllowed} onContinue={publishSelection} onChooseDomain={publishSelection} />
            {pending && <button type="button" className={css.technicalChoice} disabled={disabled} onClick={() => setStep("cancel")}>{t("domainCancelPending")}</button>}
          </> : <>
            <small>{result.project.title}</small><h3>{technical ? t("domainTechnicalChoice") : domain?.domain}</h3>
            <p>{t(technical ? "directTechnicalNote" : domain?.mode === "existing" ? "domainExistingNoOrder" : "domainReviewTechnical")}</p>
            {!technical && domain?.mode === "existing" && <p>{t("directTechnicalNote")}</p>}
            <div className={css.domainActions}>
              <button className={css.secondary} type="button" disabled={working} onClick={() => setStep("pick")}>{t("domainEditSelection")}</button>
              <button className={css.primary} type="button" disabled={disabled || !canPublishTechnical || !technical && !domain} onClick={publishSelection}>
                {technical ? t("quickPublish") : t("domainConfirmSelection",{domain:domain?.domain || ""})}
              </button>
            </div>
          </>}
        </div>
      </section>}
      {error && <p className={css.domainError} role="alert">{t(error)}</p>}
    </dialog>;
  }
  return <section className={css.quick} data-site-quick-create data-site-preparation={scopeReady && (phase === "form" && !result || revising) && !recoveryPending ? true : undefined} data-site-media-form={scopeReady && phase === "form" && result && !recoveryPending ? true : undefined} hidden={!active}>
    {recoveryLoading && recoveryFailure ? <aside className={css.recovery} role="alert">
      <p>{t(recoveryFailure)}</p>
      <button type="button" className={css.secondary} onClick={() => setReadAttempt(n => n + 1)}>{t("connectionRetry")}</button>
    </aside> : recoveryLoading ? <p role="status" className={css.recoveryLoading}>{t("draftRecoveryLoading")}</p> : null}
    {scopeReady && generationPending && !busy && !recoveryPending ? <aside className={css.recovery} data-site-generation-recovery>
      <p role="status">{t("generationRecoveryPending")}</p><button type="button" className={css.secondary} disabled={!enabled || working} onClick={resumeGeneration}>{t("generationRecoveryResume")}</button>
      {draft.generationJournal?.abandonAllowed ? <button type="button" className={css.secondary} disabled={!enabled || working} onClick={abandonGeneration}>{t("generationRecoveryAbandon")}</button> : null}
    </aside> : null}
    {scopeReady && recoveryCandidate && !recoveryKeptLocal ? <aside className={css.recovery} aria-label={t("draftRecoveryTitle")} data-site-draft-recovery>
      <h3>{t("draftRecoveryTitle")}</h3><p>{t("draftRecoveryChoice")}</p>
      <dl><div><dt>{t("draftRecoveryLocal")}</dt><dd>{result?.project.title || t("draftRecoveryUntitled")}</dd>
        <dd className={css.copyAction}><button type="button" className={css.secondary} disabled={operationBusy || recoveryLoading} onClick={() => setRecoveryKeptLocal(true)}>{t("draftRecoveryKeepLocal")}</button></dd></div>
        <div><dt>{t("draftRecoveryAccount")}</dt><dd>{recoveryCandidate.project.title}{recoveryCandidate.domain ? <small>{recoveryCandidate.domain.domain}</small> : null}
          {recoveryCandidate.savedAt ? <time dateTime={recoveryCandidate.savedAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(recoveryCandidate.savedAt))}</time> : null}</dd>
        <dd className={css.copyAction}><button type="button" className={css.primary} disabled={!enabled || !active || operationBusy || recoveryLoading} onClick={useServerDraft}>{t("draftRecoveryUseAccount")}</button></dd></div></dl>
    </aside> : null}
    {scopeReady && recoveryCandidate && recoveryKeptLocal && <details className={css.recoveryOption}><summary>{t("draftRecoveryKept")}</summary><button type="button" className={css.secondary} disabled={operationBusy || recoveryLoading} onClick={useServerDraft}>{t("draftRecoveryUseAccount")}</button></details>}
    {!recoveryPending && <>
    {!scopeReady ? <div className={css.progress} aria-busy="true"><div className={css.loading} role="progressbar" aria-label={t("generationStageDna")} /></div> : null}
    {scopeReady && phase === "revision" && result ? <div className={css.revisionPanel}>
      <header className={css.heading}><h2>{t("newProjectFromDna")}</h2><p>{t("createRevisionHelp")}</p>
        {revision.mode === "rebuild" && active && isNewSitePageCount(revision.pageCount) &&
          <SiteModelGallery count={revision.pageCount} choice={revision.designIdentity} maxPages={maxPages} disabled={!enabled || working}
            onChoose={(pageCount, preset) => {
              setRevision(previous => ({ ...previous, pageCount, designIdentity: preset.toLowerCase() as SiteDesignIdentity }));
              if (pageCount !== revision.pageCount || pageCount > (maxPages ?? 0)) moveCreationStep("format");
            }} />}
      </header>
      {usageStatus}<div className={css.revisionModes}>{(["extend","rebuild"] as const).map(mode => <label key={mode}>
        <input type="radio" name="site-revision-mode" checked={revision.mode === mode} disabled={working || (mode === "extend" && result.project.pages.length >= 8)}
          onChange={() => {
            setRevisionStep("format");
            setRevision(previous => ({ ...previous, mode, ...(mode === "extend" ? { pageCount: SITE_NEW_PAGE_COUNTS.find(size => size > result.project.pages.length) ?? 8, designIdentity: result.project.designIdentity ?? previous.designIdentity } : {}) }));
          }} />
        {t(mode === "extend" ? "createExtendMode" : "createRebuildMode")}</label>)}</div>
      {revision.mode === "rebuild" && steps}
      <div className={css.revisionContent} data-revision-step={revisionStep}>
      <div className={css.formatStep} hidden={revisionStep!=="format"}>
        <SitePageCountPicker creditPrice={creditPrice} count={revision.pageCount} available={revisionSizes} sampleStyle={revision.mode==="rebuild" ? revision.designIdentity : undefined} maxPages={maxPages} disabled={working} t={t} onChange={count => { if (isNewSitePageCount(count) && revisionSizes.includes(count)) setRevision(previous => ({ ...previous, pageCount: count })); }} />
        <SitePageSubscription accountId={accountId} selectedPages={revision.pageCount} upgradeOnly={revision.mode === "extend"} onAccessChange={onPageAccessChange} active={active && enabled && revisionSizes.includes(revision.pageCount)} />
      </div>
      {revisionStep === "theme" && <SiteDirectionPicker count={revision.pageCount} choice={revision.designIdentity} disabled={working} t={t} onChange={preset => setRevision(previous => ({ ...previous, designIdentity: preset.toLowerCase() as SiteDesignIdentity }))} />}
      {(revision.mode === "extend" || revisionStep === "theme") && instructions}
      {revisionStep === "media" && <div className={css.personalize}>
        {optionalInstructions}
        <SiteCreateMedia accountId={accountId} enabled={enabled && !busy && !dictating} selected={revisionMedia} onChange={setRevisionMedia}
          reviewPhotos={projectMediaSelection(result.project).images.filter(photo=>!revisionMedia.images.some(selected=>selected.id===photo.id))}
          onBusyChange={setMediaBusy} businessContext={{title:result.project.title,description:result.project.tagline}} />
        {revisionMedia.useAi && <small>{t("siteCollectionIncluded",{count:siteCreationMediaPlan(revision.pageCount,revisionMedia).imageCount})}</small>}
      </div>}
      </div>
      <div className={css.revisionActions}><button type="button" className={css.secondary} onClick={() => setPhase("result")} disabled={working}>{t("creationCancel")}</button>
        <button type="button" aria-haspopup="dialog" className={css.primary} disabled={!enabled || working || generationPending || revisionLocked || revision.pageCount > (maxPages ?? 0) || (revision.mode === "extend" && revision.pageCount <= result.project.pages.length)}
          onClick={() => void refine(revisionNotes.trim() || t(revision.mode === "extend" ? "createExtendMode" : "createRebuildMode"), undefined, undefined, revision)}><span>{t("createRevisionApply")}{(studio || revision.mode === "rebuild") && !unlimited && <span className={css.actionCreditPrice}>{generationPrice}</span>}</span></button></div>
      {preparationError ? <p role="alert">{t(preparationError)}</p> : null}
    </div> : null}
    {scopeReady && phase === "form" ? <><header className={css.heading}>
      {!result&&<div className={css.preparationIdentity}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 20V8l8-5 8 5v12H4zM9 20v-6h6v6M8 9h1m6 0h1"/></svg><span>{company || t("generationStepDna")}</span><small>{t("generationStyleDna")}</small></div>}
      <h2>{t(result ? "siteMediaTitle" : "quickTitle")}</h2>
      <p>{t(result ? "siteMediaLead" : firstCreation ? "siteModelLead" : "quickLead")}</p>
      {active && firstCreation && isNewSitePageCount(selectedPages) && selectedStyle &&
        <SiteModelGallery count={selectedPages} choice={selectedStyle} maxPages={maxPages}
          disabled={!enabled || working || pendingDraftWork(draft)} onChoose={(pages, preset) => {
            if (working || pendingDraftWork(draftRef.current)) return;
            if (pages !== selectedPages) changePageCount(pages);
            if (preset.toLowerCase() !== selectedStyle) changeDirection(preset);
            if (step !== "format" && (pages !== selectedPages || maxPages !== null && pages > maxPages)) moveCreationStep("format");
          }} />}
    </header>
      {firstCreation && (step === "format" || unlimited && step === "media") && usageStatus}
      {firstCreation && steps}
      {firstCreation && step !== "format" && maxPages !== null && selectedPages > maxPages &&
        <button type="button" className={css.secondary} disabled={working} onClick={() => moveCreationStep("format")}>
          {t("pageCountOption", { count: selectedPages })} · {t("siteModelUpgrade")} — {t("pageCountLabel")} →
        </button>}
      {!result ? <div className={css.formatStep} hidden={firstCreation && step!=="format"}><SitePageCountPicker creditPrice={creditPrice} count={selectedPages} sampleStyle={firstCreation ? selectedStyle : undefined} maxPages={maxPages} disabled={!enabled || working || generationPending || Boolean(draft.imagePending) || unresolvedIntent(draft.directIntent)} t={t} onChange={changePageCount} />
        <SitePageSubscription accountId={accountId} selectedPages={quickPageCount(draft)} active={active && enabled} onAccessChange={onPageAccessChange} /></div> : null}
      {!result&&(!firstCreation||step==="theme") ? <div className={css.directedBrief}>
        <SiteDirectionPicker count={selectedPages} choice={selectedStyle} disabled={!enabled || working || pendingDraftWork(draft) || Boolean(result && !draft.enrichmentComplete)} onChange={changeDirection} t={t} />
        {firstCreation ? optionalInstructions : instructions}
      </div> : null}
      {firstCreation && step === "media" && optionalInstructions}
      {step==="media"&&<div className={css.personalize}><SiteCreateMedia accountId={accountId} enabled={enabled && !busy && !dictating && !recoveryLoading && !recoveryPending && !generationPending && !draft.imagePending} selected={draft.media} reviewPhotos={!result && !draft.generationJournal ? draft.reviewPhotos : undefined} onChange={changeMedia} onBusyChange={setMediaBusy} businessContext={result && isLegacyFileSite(editableProject) ? { title: result.project.title, description: result.project.tagline, services: result.project.pages.find(page => page.id === "services")?.sections.flatMap(section => [section.title, ...section.items]).slice(0, 8) ?? [] } : { title: company, description, services }} /></div>}
      {firstCreation&&step!=="media"?<footer className={css.stepActions}>
        {preparationError && <p role="alert">{t(preparationError)}</p>}
        {step==="theme"&&<button type="button" className={css.secondary} disabled={working} onClick={()=>moveCreationStep("format")}>{t("creationPrevious")}</button>}
        <button type="button" className={css.primary} disabled={!enabled||working||quickPageCount(draft)>(maxPages??0)} onClick={()=>moveCreationStep(step==="format"?"theme":"media")}>{t("creationNext")}</button>
      </footer>:<>
      <footer className={css.footer}><div>
        {studioBalance && <small>{studioBalance}</small>}
        {missingQuote && !generationPending && (!result || newPhotoEditsBlocked) ? retryQuote
          : studio && !unlimited && (newPhotoEditsBlocked || (!result && !generationPending && shortOnCredits)) && <small role="status">{t("studioInsufficient")} {onRecharge && <button type="button" className={css.rechargeLink} aria-haspopup="dialog" onClick={onRecharge}>{t("studioRecharge")}</button>}</small>}
        {missingQuote && photoFunding === "edits" ? null : plannedAiPhotos ? <small>{photoFunding === "included" || unlimited && photoFunding === "edits"
          ? t("siteCollectionIncluded", {count:plannedAiPhotos})
          : photoFunding === "edits" ? studio
            ? <>{t("imagesCreateAi")} × {plannedAiPhotos} · {t("studioCost",{cost:photoCredits})}</>
            : t("siteCollectionEditsCost", {count:plannedAiPhotos,credits:photoCredits})
          : unlimited ? t("imagesErrorPending") : t("quickImageCollectionCost", {count:plannedAiPhotos,credits:plannedAiPhotos * imagePlan.unitCredits})}</small>
          : !result ? <small>{t("quickNoExtraStep")}</small> : null}
        {!result&&<small className={css.newsNote}>{t("siteNewsAutomatic")}</small>}{preparationError ? <p role="alert">{t(preparationError)}</p> : null}</div>
        <div>{firstCreation&&<button type="button" className={css.secondary} disabled={working} onClick={()=>moveCreationStep("theme")}>{t("creationPrevious")}</button>}{result ? <button type="button" className={css.secondary} onClick={() => { setPhase("result"); setPreview(true); }} disabled={working}>{t("quickFullPreview")}</button> : null}
          <button type="button" className={css.primary} disabled={!enabled || working || newPhotoEditsBlocked || (!result && !generationPending && (fullGenerationLocked || quickPageCount(draft) > (maxPages ?? 0)))} aria-haspopup="dialog" onClick={generate}><span>{t(generationPending ? "generationRecoveryResume" : result && !needsMedia ? "siteMediaApply" : draft.generationJournal?.status === "known_failed" && draft.generationJournal.newAttemptAllowed ? "generationRecoveryNewAttempt" : needsMedia ? "quickResumeMedia" : "quickGenerate")}{!result && !generationPending && !unlimited && <span className={css.actionCreditPrice}>{generationPrice}</span>}</span> <span aria-hidden="true">✦</span></button></div></footer></>}</> : null}
    {scopeReady && active && phase === "generating" ? <SiteConstructionProgress accountId={accountId} draftKey={progressKey} watching={active && busy && !assembled} identity={constructionIdentity}
      pageCount={constructionRevision?.pageCount ?? quickPageCount(draft)} brand={company || result?.project.title || ""}
      briefReady={stage !== "generationStageDna"} assembled={assembled} project={assembled ? result?.project : null} subject={services[0]}
      logo={imageCollection?.brandLogo ?? result?.project.visuals?.logo} photo={draft.media.images[0] ?? imageCollection?.completed[0]}
      recentPhotos={imageCollection?.completed}
      mediaDone={draft.media.images.length + (imageCollection?.completed.length ?? 0)} mediaTotal={imageCollection?.targetCount ?? 0}
      visualsReady={assembled && draft.enrichmentComplete}
      onBack={canLeaveConstruction ? returnFromConstruction : undefined} error={error ? t(error) : null}>
      {error && (!constructionRevision || finishingRebuild) ? <button type="button" className={css.primary} disabled={working} onClick={() => generate()}>{t(needsMedia ? "quickResumeMedia" : "connectionRetry")}</button> : null}
      {canLeaveConstruction ? <button type="button" className={css.secondary} onClick={returnFromConstruction}>{t("generationBack")}</button> : null}
    </SiteConstructionProgress> : null}
    {scopeReady && phase === "launch" ? <div className={css.progress} aria-live="polite"><h2>{t("quickPublishing")}</h2><p>{t(stage)}</p>
      {error ? <p role="alert">{t(error)}</p> : <div className={css.loading} role="progressbar" aria-label={t(stage)} />}
      {queued || error ? <button type="button" className={css.secondary} onClick={()=>{controller.current?.abort();sequence.current+=1;locked.current=false;setBusy(false);setQueued(false);setPhase(result && draft.enrichmentComplete ? "result" : "form");}}>{t("generationBack")}</button> : null}</div> : null}
    {scopeReady && phase === "result" && result ? <div className={css.resultCard} data-publication-state={
      publicState && publicState !== "checked" ? publicState : domainMatchesPreview ? "matched" : confirmedUrl ? publicationMatchesPreview ? "matched" : "recovered" : "draft"}>
      <div className={css.resultPreview}>
        <SiteResultThumbnail project={result.project} label={t("generationPreview")} />
        <button type="button" aria-label={t("quickFullPreview")} onClick={() => setPreview(true)}><span>{t("generationPreview")} <span aria-hidden="true">⤢</span></span></button>
      </div>
      <div className={css.resultContent}>
      <h2 aria-live="polite">{t(publicPending ? "workspaceVerifying" : publicState === "unavailable" ? "workspaceVerify" : publicState === "queued" ? "directStagePublishing"
        : domainMatchesPreview ? "domainLaunchLiveTitle" : confirmedUrl ? publicationMatchesPreview ? "directSiteReady" : "quickRecoveredTitle" : "quickReady")}</h2>
      <p className={css.resultName}>{result.project.title}</p>
      <div className={css.resultActions}>
        <button type="button" className={css.primary} onClick={() => setPreview("edit")}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 6H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-8M9 15l1-4L19 2l3 3-9 9-4 1Zm7-10 3 3"/></svg>
          {t("siteDraftEdit")}
        </button>
        {editableProject && <button type="button" className={css.secondary} onClick={() => setPreview("seo")}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3v18h18M7 15l5-6 3 3 6-7m0 5V5h-5"/></svg>
          {t("wpOptimize")} SEO
          {seoSummary?.score != null && <span className={css.resultScore} data-site-seo-score={seoSummary.score}
            data-tone={seoSummary.score >= 80 ? "good" : "review"}>{seoSummary.score}/100</span>}
        </button>}
        {editableProject && canSelectDomain && <button type="button" className={css.secondary} disabled={working || !enabled || publicPending} onClick={() => chooseDomain()}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5c-5.5 4-5.5 15 0 19 5.5-4 5.5-15 0-19Z"/></svg>
          {t("domainPublishTitle")}
        </button>}
      </div>
      <div className={css.resultTools}>
        <button type="button" className={css.textButton} onClick={() => setPhase("form")}>{t("siteMediaTitle")}</button>
        <button type="button" className={css.textButton} disabled={!enabled || working || !!incomingDraft || pendingDraftWork(draft)} onClick={()=>{setRevisionStep("format");editExistingSite();}}>{t("newProjectFromDna")}</button>
      </div>
      {publicPending && <div className={css.pendingLink} aria-hidden="true" />}
      {publishedUrl && <a className={css.secondary} href={publishedUrl} target="_blank" rel="noopener noreferrer">{t("sitePublishedOpen")} ↗</a>}
      {publicState === "unavailable" && <p role="status">{t("launchError")}</p>}
      {publicState === "unavailable" || publicState === "queued" ? <button type="button" className={css.secondary} disabled={working}
        onClick={() => setPublicationAttempt(value => value + 1)}>{t("connectionRetry")}</button> : null}
      {publishedDomain && <p className={css.resultDomain}>{publishedDomain.domain}</p>}
      {domain && !publishedDomain && !publicPending && <p className={css.resultDomain}>{t("domainRetained")} · {domain.domain}</p>}
      {confirmedUrl && !publicationMatchesPreview && !domainMatchesPreview ? <p className={css.recoveredNote}>{t("quickRecoveredHint")}</p> : null}
      {confirmedUrl && publishedRecovery?.intent.accountId === accountId && !publicationMatchesPreview && !domainMatchesPreview ? <button type="button" className={css.secondary}
          disabled={!enabled || !active || operationBusy || recoveryLoading || generationPending || !!draft.imagePending}
          onClick={() => adoptRecovery(publishedRecovery)}>{t("quickOpenPublishedSite")}</button> : null}
      {confirmedUrl && !publishedDomain && !currentDomainLaunch ? <p className={css.technicalNote}>{t("directTechnicalNote")}</p> : null}
      {result.project === savedConstruction && draft.enrichmentComplete && !confirmedUrl ? <small role="status">{t("constructionSaved")} · 100%</small> : null}
      {error ? <p role="alert">{t(error)}</p> : null}
      <div className={css.resultFooter}>
        {usageStatus}
        {editableProject && onDeleted && <button type="button" className={css.deleteProject} data-delete-generated-site
          disabled={!enabled || !active || working || publicPending || pendingDraftWork(draft)} onClick={() => setDeleteOpen(true)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7" /></svg>
          {t("siteDeleteOpen")}</button>}</div>
      </div></div> : null}
    {scopeReady && active && phase === "result" && result && storageKey && onDeleted && deleteOpen &&
      <SiteDeleteDialog key={storageKey + result.project.id} accountId={accountId} storageKey={storageKey}
        title={result.project.title} projectId={result.project.id} unlimited={unlimited} assertCurrentDraft={assertCurrentDraft}
        enabled={enabled && !busy && !mediaBusy && !recoveryPending && !recoveryLoading && !publicPending && !pendingDraftWork(draft)}
        onDeleted={onDeleted} onClose={() => setDeleteOpen(false)} />}
    {scopeReady && preview && result ? <SiteFullPreview initialEditing={preview==="edit"} initialSeo={preview==="seo"}
      comparison={lastEdit && lastEdit.accountId===accountId && lastEdit.current===result.project ? {
        alternate:lastEdit.restored ? lastEdit.after : lastEdit.before, restored:lastEdit.restored,
        onRestore:()=>saveManualProject(lastEdit.current,lastEdit.restored ? lastEdit.after : lastEdit.before,!lastEdit.restored),
      } : undefined}
      aiEdits={aiEdits} onRecharge={onRecharge} onManualSave={saveManualBlock} onManualProject={saveManualProject} onBlockPhoto={saveBlockPhoto} readBlockLibrary={readBlockLibrary} onSaveLegal={saveLegal} verifiedPublicUrl={publishedDomain?.publicUrl ?? null} canPublishTechnical={canPublishTechnical} canManageDomains={canManageDomains} canSelectDomain={canSelectDomain} accountId={accountId} project={result.project} busy={working} domain={domain?.domain || null} technicalUrl={confirmedUrl} publicationChecking={publicPending} publicationMatchesPreview={Boolean(confirmedUrl) && publicationMatchesPreview}
      canRefine={Boolean(editableProject) && !generationPending}
      domainLaunch={currentDomainLaunch?.live && currentDomainLaunch.domain !== publishedDomain?.domain ? null : currentDomainLaunch} domainMatchesPreview={domainMatchesPreview}
      launchAllowed={domainLaunchAllowed || !currentDomainLaunch}
      canContinue={draft.enrichmentComplete && !generationPending} onClose={() => setPreview(false)} onRefine={(instruction,mode,target,progress)=>refine(instruction,mode,target,undefined,progress)} onChooseDomain={() => chooseDomain()} onPublish={refreshPublicationId => {
        if (canSelectDomain && editableProject) chooseDomain(refreshPublicationId);
        else { setPreview(false); publish(refreshPublicationId); }
      }} error={error ? t(error) : null} /> : null}
    </>}
  </section>;
}
