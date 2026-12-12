"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { hasPremiumDashboardAccess } from "@/lib/dashboardEdition";
import { confirmInrcy } from "@/lib/inrcyDialog";
import DashboardWorkspaceHeader from "../_components/DashboardWorkspaceHeader";
import { useDashboardEdition } from "../_components/DashboardEditionProvider";
import { useDashboardViewerAccess } from "../_components/DashboardViewerAccessProvider";
import { useInrAssistantScreen } from "../_components/DashboardAssistantScreenContext";
import HelpModal from "../_components/HelpModal";
import BusinessDnaIcon from "../_components/BusinessDnaIcon";
import AiConfigurationIcon from "../_components/AiConfigurationIcon";
import { useUnsavedExitGuard } from "../_hooks/useUnsavedExitGuard";
import SiteWorkspaceMark from "./SiteWorkspaceMark";
import WordPressConnectionPanel from "./WordPressConnectionPanel";
import SiteCreationWorkspace, { type CreationSaveState } from "./SiteCreationWorkspace";
import { EMPTY_SITE_PREPARATION, SITE_PATHS, SITE_PREPARATION_NOTES_LIMIT, parseSitePreparation, sitePreparationStorageKey, type SitePath, type SitePreparation } from "./sitePreparation";
import css from "./sites.module.css";
import SiteImportWorkspace from "./SiteImportWorkspace";
import type { SiteDraftHandoff } from "./sitePreflightDraftClient";
import type { SiteCreationAccessState } from "@/lib/sites/creationAccess";
import { requestSiteJson } from "./siteConnectionClient";

function Icon({ kind }: { kind: "help" | "save" | "close" }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "help" ? <><circle cx="12" cy="12" r="9" /><path d="M9.6 8.5a2.5 2.5 0 0 1 4.8 1c0 1.8-2.4 2-2.4 3.5m0 3h.01" /></> : null}
    {kind === "save" ? <path d="m19 21 2-2V7l-4-4H5L3 5v14l2 2h14ZM7 3v6h10V3M7 21v-8h10v8" /> : null}
    {kind === "close" ? <path d="m6 6 12 12M6 18 18 6" /> : null}
  </svg>;
}

function PathArtwork({ path }: { path: SitePath }) {
  return <svg viewBox="0 0 64 64" width="64" height="64" fill="none" aria-hidden="true"><rect x="7.5" y="10.5" width="49" height="43" rx="10" fill="currentColor" fillOpacity=".07" stroke="currentColor" strokeOpacity=".45" /><path d="M8 22h48" stroke="currentColor" strokeOpacity=".3" /><circle cx="15" cy="16.5" r="1.1" fill="currentColor" /><circle cx="20" cy="16.5" r="1.1" fill="currentColor" /><circle cx="25" cy="16.5" r="1.1" fill="currentColor" />{path === "connect" ? <g stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m29 34 3-3a6 6 0 0 1 8.5 8.5l-4 4A6 6 0 0 1 28 44m7-7-3 3a6 6 0 0 1-8.5-8.5l4-4a6 6 0 0 1 8.5-.5" /></g> : path === "import" ? <g stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 36h22m-7-7 7 7-7 7M22 28h-3v17h5" /></g> : <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m35 27 2.7 6.7 7.3 2.8-7.3 2.8L35 46l-2.7-6.7-7.3-2.8 7.3-2.8L35 27ZM20 28v8m-4-4h8" /></g>}</svg>;
}

export default function SitesClient() {
  const edition = useDashboardEdition();
  const { actorUserId, activeAccountId, paidActionsLocked } = useDashboardViewerAccess();
  const router = useRouter();
  const allowed = hasPremiumDashboardAccess(edition);
  useEffect(() => { if (!allowed) router.replace("/dashboard?panel=contact&premium=required"); }, [allowed, router]);
  if (!allowed) return null;
  const storageKey = sitePreparationStorageKey(actorUserId, activeAccountId);
  return <SiteWorkspace key={storageKey || "unresolved"} storageKey={storageKey} accountId={activeAccountId} connectionEnabled={Boolean(storageKey) && !paidActionsLocked} />;
}

function SiteWorkspace({ storageKey, accountId, connectionEnabled }: { storageKey: string | null; accountId: string; connectionEnabled: boolean }) {
  const t = useTranslations("dashboard.siteWorkspace");
  const router = useRouter();
  const [creationAccess, setCreationAccess] = useState<SiteCreationAccessState | null>(null);
  const [creationAccessFailed, setCreationAccessFailed] = useState(false);
  const [preparation, setPreparation] = useState<SitePreparation>(EMPTY_SITE_PREPARATION);
  const [savedSnapshot, setSavedSnapshot] = useState(JSON.stringify(EMPTY_SITE_PREPARATION));
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [restored, setRestored] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(true);
  const [preparationView, setPreparationView] = useState<"notes" | "checklist" | "questionnaire" | "plan">("notes");
  const [wordpressInteraction, setWordpressInteraction] = useState({ dirty: false, busy: false });
  const [creationInteraction, setCreationInteraction] = useState({ dirty: false, busy: false });
  const [importInteraction, setImportInteraction] = useState({ dirty: false, busy: false });
  const [incomingDraft, setIncomingDraft] = useState<SiteDraftHandoff | null>(null);
  const [creationSave, setCreationSave] = useState<CreationSaveState>({ save: null, canSave: false });
  const exitTarget = useRef("/dashboard");
  const navigationPending = useRef(false);
  const pathPending = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const overviewTitleRef = useRef<HTMLHeadingElement>(null);
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const activePath = preparation.path ?? "connect";
  const creationAllowed = connectionEnabled && creationAccess?.allowed === true;
  useEffect(() => {
    if (!connectionEnabled) return;
    let alive = true; const controller = new AbortController();
    const refresh = async () => {
      try {
        const state = await requestSiteJson<SiteCreationAccessState>("/api/sites/creation-access", accountId, controller.signal);
        if (state.accountId !== accountId) throw new Error("SITE_ACCOUNT_CHANGED");
        if (alive) { setCreationAccess(state); setCreationAccessFailed(false); }
      } catch { if (alive && !controller.signal.aborted) { setCreationAccess(null); setCreationAccessFailed(true); } }
    };
    void refresh();
    const onFocus = () => { void refresh(); }; window.addEventListener("focus", onFocus);
    return () => { alive = false; controller.abort(); window.removeEventListener("focus", onFocus); };
  }, [accountId, connectionEnabled]);
  const snapshot = JSON.stringify(preparation);
  const dirty = snapshot !== savedSnapshot;
  const sensitiveDirty = wordpressInteraction.dirty;
  const connectionBusy = wordpressInteraction.busy || creationInteraction.busy || importInteraction.busy;
  const creationAdvanced = activePath === "create" && (preparationView === "questionnaire" || preparationView === "plan");
  const displayedPreparationView = activePath === "import" && !["notes", "checklist"].includes(preparationView) ? "notes" : preparationView;

  useEffect(() => {
    if (!storageKey) return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      const draft = raw && raw.length <= 10000 ? parseSitePreparation(JSON.parse(raw)) : null;
      if (!draft) return;
      setPreparation(draft); setSavedSnapshot(JSON.stringify(draft)); setSaved(true); setRestored(true);
    } catch { /* Local draft failures never block the workspace. */ }
  }, [storageKey]);

  useInrAssistantScreen({ step: "project", pendingChanges: dirty || sensitiveDirty || creationInteraction.dirty || importInteraction.dirty });
  const { confirmExit } = useUnsavedExitGuard({ active: true, shouldBlock: dirty || sensitiveDirty || creationInteraction.dirty || importInteraction.dirty || connectionBusy,
    onBlockedExit: connectionBusy ? async () => false : undefined,
    onConfirmExit: () => { router.push(exitTarget.current); exitTarget.current = "/dashboard"; },
    eyebrow: t("title"), title: t(sensitiveDirty ? "sensitiveExitTitle" : creationInteraction.dirty ? "creationExitTitle" : "exitTitle"), message: t(sensitiveDirty ? "sensitiveExitMessage" : creationInteraction.dirty ? "creationExitMessage" : "exitMessage"),
    confirmLabel: t(sensitiveDirty ? "sensitiveExitConfirm" : creationInteraction.dirty ? "creationExitConfirm" : "exitConfirm"), cancelLabel: t(sensitiveDirty ? "sensitiveExitCancel" : "exitCancel"),
  });

  const navigate = (destination: string) => {
    if (navigationPending.current) return;
    navigationPending.current = true; exitTarget.current = destination;
    void confirmExit().finally(() => { exitTarget.current = "/dashboard"; navigationPending.current = false; });
  };
  const selectPath = async (path: SitePath, focusTab = false) => {
    if (connectionBusy || pathPending.current || !overviewOpen && path === activePath && preparation.path !== null) return;
    pathPending.current = true;
    try {
      if (path !== "connect" && activePath === "connect" && sensitiveDirty) {
        const confirmed = await confirmInrcy({ title: t("connectionFormExitTitle"), message: t("connectionFormExitMessage"), confirmLabel: t("connectionFormExitConfirm"), cancelLabel: t("connectionFormExitCancel"), variant: "warning" });
        if (!confirmed) return;
      }
      if (path !== "import" && activePath === "import" && importInteraction.dirty) {
        const confirmed = await confirmInrcy({ title: t("creationExitTitle"), message: t("creationExitMessage"), confirmLabel: t("creationExitConfirm"), cancelLabel: t("creationCancel"), variant: "warning" });
        if (!confirmed) return;
      }
      if (path !== "create" && activePath === "create" && creationInteraction.dirty) {
        const confirmed = await confirmInrcy({ title: t("creationExitTitle"), message: t("creationExitMessage"), confirmLabel: t("creationExitConfirm"), cancelLabel: t("creationCancel"), variant: "warning" });
        if (!confirmed) return;
      }
      setPreparation(current => ({ ...current, path })); setSaveError(false); setRestored(false); setOverviewOpen(false);
      if (path === "create") setPreparationView("questionnaire");
      requestAnimationFrame(() => focusTab ? document.getElementById(`site-tab-${path}`)?.focus({ preventScroll: true }) : contentRef.current?.focus({ preventScroll: true }));
    } finally { pathPending.current = false; }
  };
  const openOverview = async () => {
    if (connectionBusy || pathPending.current) return;
    pathPending.current = true;
    try {
      if (sensitiveDirty || creationInteraction.dirty || importInteraction.dirty) {
        const confirmed = await confirmInrcy({ title: t(sensitiveDirty ? "connectionFormExitTitle" : "creationExitTitle"), message: t(sensitiveDirty ? "connectionFormExitMessage" : "creationExitMessage"), confirmLabel: t(sensitiveDirty ? "connectionFormExitConfirm" : "creationExitConfirm"), cancelLabel: t("creationCancel"), variant: "warning" });
        if (!confirmed) return;
      }
      setOverviewOpen(true); requestAnimationFrame(() => overviewTitleRef.current?.focus({ preventScroll: true }));
    } finally { pathPending.current = false; }
  };
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === "ArrowRight" ? (index + 1) % 3 : event.key === "ArrowLeft" ? (index + 2) % 3 : event.key === "Home" ? 0 : event.key === "End" ? 2 : null;
    if (next === null) return;
    event.preventDefault(); void selectPath(SITE_PATHS[next], true);
  };
  const onSwipeStart = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch" || !event.isPrimary || (event.target as Element).closest("input,textarea,button,a,select,iframe,[role=dialog]")) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX - bounds.left < 24 || bounds.right - event.clientX < 24) return;
    swipe.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  };
  const onSwipeEnd = (event: PointerEvent<HTMLDivElement>) => {
    const start = swipe.current; swipe.current = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    const next = SITE_PATHS.indexOf(activePath) + (dx < 0 ? 1 : -1);
    if (next >= 0 && next < SITE_PATHS.length) void selectPath(SITE_PATHS[next]);
  };
  const savePreparation = useCallback(() => {
    if (!storageKey || !preparation.path) return;
    try { window.localStorage.setItem(storageKey, snapshot); setSavedSnapshot(snapshot); setSaveError(false); setSaved(true); setRestored(false); }
    catch { setSaveError(true); }
  }, [preparation.path, snapshot, storageKey]);

  return <main className={css.page} data-site-workspace data-overview={overviewOpen || undefined} data-active-path={overviewOpen ? "overview" : activePath}>
    <DashboardWorkspaceHeader logo={<SiteWorkspaceMark />} title={t("title")} mobileTitle={t("title")} subtitle={t("subtitle")} responsiveTwoRow actions={[
      { label: t("help"), onClick: () => setHelpOpen(true), mobileIcon: <Icon kind="help" /> },
      { label: t("openDna"), onClick: () => navigate("/dashboard/personnalisation?section=company"), disabled: connectionBusy, mobileIcon: <BusinessDnaIcon size={22} /> },
      { label: t("aiSettings"), onClick: () => navigate("/dashboard/personnalisation?section=communication"), disabled: connectionBusy, mobileIcon: <AiConfigurationIcon size={22} /> },
      { label: t("save"), onClick: () => { savePreparation(); if (activePath === "create" && creationSave.canSave) creationSave.save?.(); }, disabled: connectionBusy || activePath === "import" || !storageKey || !(preparation.path && dirty || activePath === "create" && creationSave.canSave), tone: "violet", mobileIcon: <Icon kind="save" /> },
      { label: t("close"), onClick: () => navigate("/dashboard"), disabled: connectionBusy, mobileIcon: <Icon kind="close" /> },
    ]} />
    {overviewOpen ? <section className={css.overview} aria-labelledby="site-overview-title" data-site-overview><div className={css.overviewHeading}><span>{t("overviewEyebrow")}</span><h2 id="site-overview-title" ref={overviewTitleRef} tabIndex={-1}>{t("overviewTitle")}</h2><p>{t("overviewDescription")}</p></div><div className={css.overviewCards} aria-label={t("overviewNavigation")}>{SITE_PATHS.map(path => { const name = path === "connect" ? "Connect" : path === "import" ? "Import" : "Create"; return <button type="button" key={path} className={css.overviewCard} data-site-choice={path} aria-labelledby={`site-choice-title-${path}`} aria-describedby={`site-choice-description-${path}`} disabled={connectionBusy} onClick={() => void selectPath(path)}><span className={css.overviewArtwork} data-path={path}><PathArtwork path={path} /></span><span className={css.overviewCardBody}><strong id={`site-choice-title-${path}`}>{t(`overview${name}Title`)}</strong><span id={`site-choice-description-${path}`}>{t(`overview${name}Description`)}</span>{path === "create" ? <span>{t("creationPrestigePrice")}</span> : null}</span><span className={css.overviewAction}>{t(`overview${name}Action`)}<span aria-hidden="true">↗</span></span></button>; })}</div><p className={css.overviewHint}>{t("overviewHint")}</p></section> : <><div className={css.tabBar}><button type="button" className={css.overviewReturn} aria-label={t("overviewNavigation")} disabled={connectionBusy} onClick={() => void openOverview()}><span aria-hidden="true">‹</span><span>{t("overviewReturn")}</span></button><div role="tablist" aria-label={t("workspacePaths")} className={css.tabs}>{SITE_PATHS.map((path, index) => <button key={path} id={`site-tab-${path}`} type="button" role="tab" aria-selected={activePath === path} aria-controls="site-active-content" tabIndex={activePath === path ? 0 : -1} disabled={connectionBusy} onKeyDown={event => onTabKey(event, index)} onClick={() => void selectPath(path)} data-site-path={path}><span className={css.tabNumber} aria-hidden="true">0{index + 1}</span>{t(`tab_${path}`)}</button>)}</div><span className={css.premium}>Premium</span></div>
    <div id="site-active-content" ref={contentRef} role="tabpanel" aria-labelledby={`site-tab-${activePath}`} tabIndex={-1} className={css.content} onPointerDown={onSwipeStart} onPointerUp={onSwipeEnd} onPointerCancel={() => { swipe.current = null; }}>
      {activePath === "connect" ? connectionEnabled ? <WordPressConnectionPanel accountId={accountId} onInteractionChange={setWordpressInteraction} /> : <p className={css.empty}>{t("connectionLoading")}</p> : !creationAllowed ? <section className={css.preparation} data-creation-access="locked"><div className={css.preparationHeading}><div><span className={css.eyebrow}>Premium</span><h2>{t("creationPrestigeRequired")}</h2><p>{t("creationPrestigePrice")}</p></div></div><div className={css.preparationBody}><p role="status">{creationAccessFailed ? t("creationAccessUnavailable") : !creationAccess ? t("creationAccessChecking") : creationAccess.reason === "deployment_pending" ? t("creationDeploymentPending") : t("creationPrestigeDescription")}</p>{creationAccess?.reason === "deployment_pending" ? <button type="button" className={css.primaryButton} onClick={() => void selectPath("connect")}>{t("overviewConnectAction")}</button> : null}</div></section> : activePath === "import" ? <div className={css.importContainer} data-import-integration><SiteImportWorkspace accountId={accountId} storageKey={storageKey} enabled={creationAllowed} onInteractionChange={setImportInteraction} onContinue={draft => { if (draft.accountId !== accountId) return; setIncomingDraft(draft); setPreparation(current => ({ ...current, path: "create" })); setPreparationView("questionnaire"); }} /></div> : <section className={css.preparation} data-preparation-path={activePath} data-advanced={creationAdvanced || undefined}>
        <div className={css.preparationHeading}><div><span className={css.eyebrow}>{t(`${activePath}Tag`)}</span><h2>{t(`${activePath}Title`)}</h2><p>{t(`${activePath}Description`)}</p></div><span className={css.preparing}>{t("workspaceComingSoon")}</span></div>
        <div className={css.preparationNav} aria-label={t("draftLabel")}><button type="button" aria-pressed={displayedPreparationView === "notes"} onClick={() => setPreparationView("notes")}>{t("workspaceNotes")}</button><button type="button" aria-pressed={displayedPreparationView === "checklist"} onClick={() => setPreparationView("checklist")}>{t("workspaceChecklist")}</button>{activePath === "create" ? <><button type="button" data-creation-entry aria-pressed={preparationView === "questionnaire"} onClick={() => setPreparationView("questionnaire")}>{t("overviewCreateStudio")}</button><button type="button" aria-pressed={preparationView === "plan"} onClick={() => setPreparationView("plan")}>{t("creationPlan")}</button></> : null}</div>
        <div className={css.preparationBody}>{displayedPreparationView === "notes" ? <><label htmlFor="site-project-notes" className={css.notesLabel}>{t("notesLabel")}</label><textarea id="site-project-notes" className={css.notes} maxLength={SITE_PREPARATION_NOTES_LIMIT} value={preparation.notes} onChange={event => { setPreparation(current => ({ ...current, path: activePath, notes: event.target.value })); setSaveError(false); setRestored(false); }} placeholder={t("notesPlaceholder")} aria-describedby="site-notes-hint" /><div className={css.notesHint}><small id="site-notes-hint">{t("notesHint")}</small><span>{preparation.notes.length}/{SITE_PREPARATION_NOTES_LIMIT}</span></div></> : displayedPreparationView === "checklist" ? <ol className={css.checklist}>{[1, 2, 3].map(step => <li key={`${activePath}-${step}`}><span aria-hidden="true">{step}</span><p>{t(`${activePath}Step${step}`)}</p></li>)}</ol> : null}{activePath === "create" ? <SiteCreationWorkspace canPublishTechnical={creationAccess?.canPublishTechnical === true || creationAccess?.reason === "internal_admin"} canManageDomains={creationAccess?.canManageDomains === true || creationAccess?.reason === "internal_admin"} incomingDraft={incomingDraft} onIncomingDraftConsumed={draftKey => setIncomingDraft(current => current?.checkpoint.draftKey === draftKey ? null : current)} accountId={accountId} storageKey={storageKey} enabled={creationAllowed} active={creationAdvanced && creationAllowed} mode={preparationView === "plan" ? "plan" : "questionnaire"} onModeChange={setPreparationView} onInteractionChange={setCreationInteraction} onSaveStateChange={setCreationSave} /> : null}</div>
        {!creationAdvanced ? <footer className={css.preparationFooter}><span className={css.saveStatus} role={saveError ? "alert" : "status"} aria-live="polite" title={saveError ? t("saveError") : undefined}>{saveError ? t("saveError") : restored ? t("draftRestored") : dirty ? t("unsaved") : saved ? t("saved") : t("workspaceLocalPreparation")}</span><button className={css.primaryButton} type="button" onClick={savePreparation} disabled={!storageKey || !dirty || !preparation.path}><Icon kind="save" />{t("savePreparation")}</button></footer> : null}
      </section>}
    </div></>}
    <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} title={t("helpTitle")} nativeLayer variant="guide"><div className={css.helpContent}><p>{t("workspaceHelpIntro")}</p><ol><li>{t("helpConnect")}</li><li>{t("helpImport")}</li><li>{t("helpCreate")}</li></ol><p>{t("helpAvailability")}</p></div></HelpModal>
  </main>;
}
