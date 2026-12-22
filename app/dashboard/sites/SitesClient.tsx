"use client";

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { hasPremiumDashboardAccess } from "@/lib/dashboardEdition";
import { confirmInrcy } from "@/lib/inrcyDialog";
import DashboardWorkspaceHeader from "../_components/DashboardWorkspaceHeader";
import { MediaCreditRechargeButton } from "../_components/VideoCreditRecharge";
import { useDashboardEdition } from "../_components/DashboardEditionProvider";
import { useDashboardViewerAccess } from "../_components/DashboardViewerAccessProvider";
import { useInrAssistantScreen } from "../_components/DashboardAssistantScreenContext";
import BusinessDnaIcon from "../_components/BusinessDnaIcon";
import { useUnsavedExitGuard } from "../_hooks/useUnsavedExitGuard";
import SiteWorkspaceMark from "./SiteWorkspaceMark";
import SiteWorkspaceOverview from "./SiteWorkspaceOverview";
import { SiteEditorHost, type EditorActivity } from "./siteEditorHost";
import SiteWorkspaceLoading from "./SiteWorkspaceLoading";
import type { CreationSaveState } from "./SiteCreationWorkspace";
import { isSitePath, sitePreparationStorageKey, type SitePath } from "./sitePreparation";
import css from "./sites.module.css";
import wp from "./SiteConnections.module.css";
import type { SiteCreationAccessState } from "@/lib/sites/creationAccess";
import { requestSiteJson, siteRequestErrorCode } from "./siteConnectionClient";

const loadCreation = () => import("./SiteCreationWorkspace");
const loadWordPress = () => import("./WordPressConnectionPanel");
const SiteCreationWorkspace = lazy(loadCreation);
const WordPressConnectionPanel = lazy(loadWordPress);
function prepareWorkspace(path: SitePath | null) {
  // Warm only the selected bundle, never an editor request or account data.
  if (path) void (path === "create" ? loadCreation() : loadWordPress()).catch(() => undefined);
}
const PersonalizationOverlay = lazy(() => import("../personnalisation/PersonalizationOverlay"));

function Icon({ kind }: { kind: "reset" | "save" }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "reset" ? <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6" /> : null}
    {kind === "save" ? <path d="m19 21 2-2V7l-4-4H5L3 5v14l2 2h14ZM7 3v6h10V3M7 21v-8h10v8" /> : null}
  </svg>;
}

export default function SitesClient() {
  const edition = useDashboardEdition();
  const { actorUserId, activeAccountId, paidActionsLocked } = useDashboardViewerAccess();
  const router = useRouter();
  const allowed = hasPremiumDashboardAccess(edition);
  useEffect(() => { if (!allowed) router.replace("/dashboard?panel=contact&premium=required"); }, [allowed, router]);
  if (!allowed) return null;
  const storageKey = sitePreparationStorageKey(actorUserId, activeAccountId);
  return <SiteWorkspace key={storageKey || "unresolved"} storageKey={storageKey} accountId={activeAccountId} actorUserId={actorUserId} connectionEnabled={Boolean(storageKey) && !paidActionsLocked} />;
}

type PathState = { accountId: string; path: SitePath | null; revision: number };
// A navigation hint only. Never reuse permissions, site content or the wallet across mounts.
let recentPath: { key: string; state: PathState; until: number } | null = null;
const denied = (error: unknown) => ["SITE_ACCESS_DENIED", "SITE_ACCOUNT_CHANGED", "SITE_AUTH_REQUIRED"].includes(siteRequestErrorCode(error));

function SiteWorkspace({ storageKey, accountId, actorUserId, connectionEnabled }: { storageKey: string | null; accountId: string; actorUserId: string; connectionEnabled: boolean }) {
  const t = useTranslations("dashboard.siteWorkspace"), router = useRouter();
  const hero = useTranslations("dashboard.hero");
  const [personalizationOpen, setPersonalizationOpen] = useState(false);
  const [siteDeleted, setSiteDeleted] = useState(false);
  const [selection, setSelection] = useState<PathState | null>(() =>
    connectionEnabled && recentPath?.key === storageKey && recentPath.until > Date.now() ? recentPath.state : null);
  const lastRevision = useRef(selection?.revision ?? -1);
  const pathRequest = useRef(0), lastPathRead = useRef(0), lastAccessRead = useRef(0);
  const [pathError, setPathError] = useState(false), [changing, setChanging] = useState(false);
  const [creationAccess, setCreationAccess] = useState<SiteCreationAccessState | null>(null), [accessError, setAccessError] = useState(false);
  const [headerHost, setHeaderHost] = useState<HTMLDivElement | null>(null);
  const [rechargeButton, setRechargeButton] = useState<HTMLButtonElement | null>(null);
  const openRecharge = useCallback(() => rechargeButton?.click(), [rechargeButton]);
  const [mode, setMode] = useState<"questionnaire" | "plan">("questionnaire");
  const [interaction, setInteraction] = useState({ dirty: false, busy: false });
  const [creationSave, setCreationSave] = useState<CreationSaveState>({ save: null, canSave: false });
  const lifetime = useRef<AbortController | null>(null), mutations = useRef(false), channel = useRef<BroadcastChannel | null>(null);
  const exitTarget = useRef("/dashboard"), navPending = useRef(false), overviewTitle = useRef<HTMLHeadingElement>(null), content = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<EditorActivity | null>(null);
  const editorHost = useMemo(() => ({ viewport: content, onActivity: setEditor }), []);
  const activePath = selection?.path ?? null, busy = changing || interaction.busy || Boolean(editor?.busy);
  const dirty = interaction.dirty || Boolean(editor?.dirty);
  const overviewReady = selection !== null && activePath === null;
  const applySelection = useCallback((state: PathState) => {
    if (state.accountId !== accountId || !(state.path === null || isSitePath(state.path)) || !Number.isSafeInteger(state.revision) || state.revision < 0) throw Error("SITE_INVALID_RESPONSE");
    if (state.revision < lastRevision.current) return;
    if (state.path === "create" && state.revision !== lastRevision.current) prepareWorkspace(state.path);
    lastRevision.current = state.revision;
    lastPathRead.current = Date.now();
    if (storageKey) recentPath = { key: storageKey, state, until: Date.now() + 60_000 };
    setSelection(previous => previous?.revision === state.revision && previous.path === state.path ? previous : state);
    setPathError(false);
  }, [accountId, storageKey]);
  const reload = useCallback(async () => {
    const signal = lifetime.current?.signal;
    if (!storageKey || !signal || signal.aborted) return;
    const request = ++pathRequest.current;
    try {
      const state = await requestSiteJson<PathState>("/api/sites/workspace-path", accountId, signal);
      if (!signal.aborted && request === pathRequest.current) applySelection(state);
    } catch (error) {
      if (signal.aborted || request !== pathRequest.current) return;
      if (denied(error)) { recentPath = null; setSelection(null); setCreationAccess(null); }
      setPathError(true);
    }
  }, [accountId, storageKey, applySelection]);
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    const notices = typeof BroadcastChannel === "function" ? new BroadcastChannel("inrcy.site.path." + accountId) : null;
    channel.current = notices;
    if (notices) notices.onmessage = () => { void reload(); };
    const onFocus = () => { if (!mutations.current && Date.now() - lastPathRead.current > 10_000) void reload(); };
    void reload(); window.addEventListener("focus", onFocus);
    return () => { controller.abort(); notices?.close(); channel.current = null; window.removeEventListener("focus", onFocus); };
  }, [accountId, reload]);
  useEffect(() => {
    setInteraction({ dirty: false, busy: false }); setCreationSave({ save: null, canSave: false }); setMode("questionnaire");
    if (activePath) content.current?.focus({ preventScroll: true });
    else if (overviewReady) overviewTitle.current?.focus({ preventScroll: true });
  }, [activePath, overviewReady]);
  const accessSequence = useRef(0);
  const refreshAccess = useCallback(async () => {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || !connectionEnabled) return;
    const sequence = ++accessSequence.current;
    try {
      const access = await requestSiteJson<SiteCreationAccessState>("/api/sites/creation-access", accountId, signal);
      if (signal.aborted || sequence !== accessSequence.current) return;
      if (access.accountId !== accountId) throw Error("SITE_INVALID_RESPONSE");
      lastAccessRead.current = Date.now();
      setCreationAccess(access); setAccessError(false);
    } catch (error) {
      if (signal.aborted || sequence !== accessSequence.current) return;
      if (denied(error)) { recentPath = null; setCreationAccess(null); }
      setAccessError(true);
    }
  }, [accountId, connectionEnabled]);
  useEffect(() => {
    // Both endpoints verify the current account independently. Do not wait for the path
    // before reading the wallet and the publication rights.
    if (!connectionEnabled) { accessSequence.current++; setCreationAccess(null); return; }
    void refreshAccess();
    const onFocus = () => { if (Date.now() - lastAccessRead.current > 5_000 && !document.querySelector("dialog[open]")) void refreshAccess(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [connectionEnabled, refreshAccess]);
  useEffect(() => {
    if (creationAccess?.aiEdits?.unlimited === true) return;
    const now = Date.now();
    const deadlines = [creationAccess?.generationWindow?.nextEligibleAt, creationAccess?.aiEdits?.nextEligibleAt]
      .flatMap(value => value && Date.parse(value) > now ? [Date.parse(value)] : []);
    if (!deadlines.length) return;
    const next = Math.min(...deadlines);
    const timer = window.setTimeout(() => { void refreshAccess(); }, Math.min(next - now + 250, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [creationAccess, refreshAccess]);
  useInrAssistantScreen({ step: "project", pendingChanges: dirty });
  const { confirmExit } = useUnsavedExitGuard({ active: true, shouldBlock: dirty || busy,
    onBlockedExit: busy ? async () => false : undefined, onConfirmExit: () => router.push(exitTarget.current),
    eyebrow: t("title"), title: t(activePath === "connect" ? "sensitiveExitTitle" : "creationExitTitle"),
    message: t(activePath === "connect" ? "sensitiveExitMessage" : "creationExitMessage"), confirmLabel: t("exitConfirm"), cancelLabel: t("exitCancel"),
  });
  const navigate = (target: string) => {
    if (navPending.current || busy) return;
    navPending.current = true; exitTarget.current = target;
    void confirmExit().finally(() => { navPending.current = false; exitTarget.current = "/dashboard"; });
  };
  const afterDeletion = () => {
    // The deletion transaction already reset the path. Read its new revision
    // and the unchanged generation window instead of issuing a second mutation.
    recentPath = null;
    setSelection(null); setCreationAccess(null); setSiteDeleted(true);
    void reload(); void refreshAccess();
    channel.current?.postMessage("deleted");
  };
  const changePath = async (path: SitePath | null) => {
    const signal = lifetime.current?.signal;
    if (!selection || !signal || signal.aborted || !connectionEnabled || busy || mutations.current || (path ? activePath !== null : activePath === null)) return;
    mutations.current = true; setChanging(true);
    prepareWorkspace(path);
    try {
      if (!path) {
        const confirmed = await confirmInrcy({ title: t("sitePathResetTitle"), message: t("sitePathResetMessage") + (dirty ? " " + t("creationExitMessage") : ""),
          confirmLabel: t("sitePathReset"), cancelLabel: t("creationCancel"), variant: "warning" });
        if (!confirmed || signal.aborted) return;
      }
      const state = await requestSiteJson<PathState>("/api/sites/workspace-path", accountId, signal, "POST",
        path ? { action: "select", path, expectedRevision: selection.revision } : { action: "reset", expectedRevision: selection.revision });
      if (!signal.aborted) {
        pathRequest.current++;
        setSiteDeleted(false); applySelection(state); channel.current?.postMessage(state.revision);
        if (path && Date.now() - lastAccessRead.current > 15_000) void refreshAccess();
      }
    } catch {
      if (!signal.aborted) { await reload(); if (!signal.aborted) setPathError(true); }
    } finally { mutations.current = false; if (!signal.aborted) setChanging(false); }
  };
  return <main className={css.page} data-site-workspace data-overview={!activePath || undefined} data-active-path={activePath ?? "overview"}>
    <DashboardWorkspaceHeader logo={<SiteWorkspaceMark />} title={t("title")} mobileTitle={t("title")} subtitle={t("subtitle")} responsiveTwoRow
      navigation={activePath === "connect" ? <div ref={setHeaderHost} className={wp.wpHeaderSlot} /> : undefined}
      status={activePath ? <>
        {connectionEnabled && creationAccess?.aiEdits?.wallet === "studio" && !creationAccess.aiEdits.unlimited &&
          <MediaCreditRechargeButton buttonRef={setRechargeButton} buttonLabel={t("studioRecharge")} className={css.resetIcon} onRefresh={refreshAccess}
            icon={<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="6" width="18" height="15" rx="3"/><path d="M3 9V6a3 3 0 0 1 3-3h12M9 13.5h6M12 10.5v6"/></svg>} />}
        <button type="button" className={css.resetIcon} data-reset-site-path
        disabled={busy || !connectionEnabled} title={t("sitePathReset")} aria-label={t("sitePathReset")}
        onClick={() => void changePath(null)}><Icon kind="reset" /><span>{t("sitePathReset")}</span></button></> : undefined}
      actions={[
      { label: hero("personalizeApplicationLabel"), onClick: () => setPersonalizationOpen(true), disabled: busy, mobileBare: true, tone: "violet", mobileIcon: <BusinessDnaIcon size={28} /> },
      ...(activePath === "create" && !editor && creationSave.canSave ? [{ label: t("save"), onClick: () => creationSave.save?.(), disabled: busy, mobileIcon: <Icon kind="save" /> }] : []),
      { label: t("close"), onClick: () => navigate("/dashboard"), disabled: busy, mobileBare: true, tone: "neutral", mobileIcon: "×" },
    ]} />
    {!selection || !activePath ? <div className={css.pathLanding}>
      {siteDeleted && <p role="status">{t("siteDeleteDone")}</p>}
      {selection && !activePath && <SiteWorkspaceOverview headingRef={overviewTitle} busy={busy || !connectionEnabled} onSelect={path => void changePath(path)} />}
      {!selection && !pathError && (storageKey ? <SiteWorkspaceLoading label={t("title")} detail={t("workspaceLoading")} /> : <p role="status">{t("creationAccessUnavailable")}</p>)}
      {selection && !connectionEnabled && <p role="status">{t("creationAccessUnavailable")}</p>}
      {pathError && <p className={css.pathError} role="alert">{t("sitePathReadError")} <button type="button" onClick={() => void reload()}>{t("connectionRetry")}</button></p>}
    </div> : <>
      <span id="active-site-path" className={css.srOnly} data-site-path={activePath}>{t(activePath === "connect" ? "overviewConnectTitle" : "overviewCreateTitle")}</span>
      <div ref={content} role="region" aria-labelledby="active-site-path" tabIndex={-1} className={css.content} data-editor-open={editor ? true : undefined}>
        {pathError && <p className={css.pathError} role="alert">{t("sitePathReadError")} <button type="button" onClick={() => void reload()}>{t("connectionRetry")}</button></p>}
        {!connectionEnabled ? <p role="status">{t("creationAccessUnavailable")}</p>
          : activePath === "connect" ? <Suspense fallback={<SiteWorkspaceLoading label="WordPress" detail={t("connectionLoading")} />}><WordPressConnectionPanel viewerId={actorUserId} headerHost={headerHost} aiEdits={creationAccess?.aiEdits ?? null} onAiEditsRefresh={refreshAccess} accountId={accountId} onInteractionChange={setInteraction} /></Suspense>
          : creationAccess?.allowed && connectionEnabled ? <SiteEditorHost.Provider value={editorHost}><Suspense fallback={<SiteWorkspaceLoading label={t("creationLoading")} />}><SiteCreationWorkspace personalizationOpen={personalizationOpen} generationWindow={creationAccess.generationWindow} aiEdits={creationAccess.aiEdits} onAiEditsRefresh={refreshAccess} accountId={accountId} storageKey={storageKey} enabled active mode={mode}
            onRecharge={rechargeButton ? openRecharge : undefined} canSelectDomain={creationAccess.canSelectDomain === true || creationAccess.reason === "internal_admin"} canPublishTechnical={creationAccess.canPublishTechnical === true || creationAccess.reason === "internal_admin"} canPurchaseDomains={creationAccess.canPurchaseDomains === true || creationAccess.reason === "internal_admin"} canManageDomains={creationAccess.canManageDomains === true || creationAccess.reason === "internal_admin"}
            canSuggestDomains={creationAccess.reason === "internal_admin" || (creationAccess.canManageDomains === true && creationAccess.canPurchaseDomains === true)}
            onDeleted={afterDeletion} onModeChange={setMode} onInteractionChange={setInteraction} onSaveStateChange={setCreationSave} /></Suspense></SiteEditorHost.Provider>
          : accessError ? <p className={css.pathError} role="alert">{t("creationAccessUnavailable")} <button type="button" onClick={() => void refreshAccess()}>{t("connectionRetry")}</button></p>
          : !creationAccess ? <SiteWorkspaceLoading label={t("creationLoading")} detail={t("creationAccessChecking")} />
          : <p role="status">{t(creationAccess.reason === "deployment_pending" ? "creationDeploymentPending" : "creationPrestigeDescription")}</p>}
      </div>
    </>}
    {personalizationOpen && <Suspense fallback={<span role="status" className={css.srOnly}>{t("connectionLoading")}</span>}><PersonalizationOverlay startSection="company" onClose={() => setPersonalizationOpen(false)} /></Suspense>}
  </main>;
}
