"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { hasPremiumDashboardAccess } from "@/lib/dashboardEdition";
import { confirmInrcy } from "@/lib/inrcyDialog";
import DashboardWorkspaceHeader from "../_components/DashboardWorkspaceHeader";
import { useDashboardEdition } from "../_components/DashboardEditionProvider";
import { useDashboardViewerAccess } from "../_components/DashboardViewerAccessProvider";
import { useInrAssistantScreen } from "../_components/DashboardAssistantScreenContext";
import BusinessDnaIcon from "../_components/BusinessDnaIcon";
import AiConfigurationIcon from "../_components/AiConfigurationIcon";
import { useUnsavedExitGuard } from "../_hooks/useUnsavedExitGuard";
import SiteWorkspaceMark from "./SiteWorkspaceMark";
import SiteWorkspaceOverview from "./SiteWorkspaceOverview";
import WordPressConnectionPanel from "./WordPressConnectionPanel";
import SiteCreationWorkspace, { type CreationSaveState } from "./SiteCreationWorkspace";
import { isSitePath, sitePreparationStorageKey, type SitePath } from "./sitePreparation";
import css from "./sites.module.css";
import wp from "./SiteConnections.module.css";
import type { SiteCreationAccessState } from "@/lib/sites/creationAccess";
import { requestSiteJson } from "./siteConnectionClient";

function Icon({ kind }: { kind: "reset" | "save" | "close" }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "reset" ? <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6" /> : null}
    {kind === "save" ? <path d="m19 21 2-2V7l-4-4H5L3 5v14l2 2h14ZM7 3v6h10V3M7 21v-8h10v8" /> : null}
    {kind === "close" ? <path d="m6 6 12 12M6 18 18 6" /> : null}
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
  return <SiteWorkspace key={storageKey || "unresolved"} storageKey={storageKey} accountId={activeAccountId} connectionEnabled={Boolean(storageKey) && !paidActionsLocked} />;
}

type PathState = { accountId: string; path: SitePath | null; revision: number };

function SiteWorkspace({ storageKey, accountId, connectionEnabled }: { storageKey: string | null; accountId: string; connectionEnabled: boolean }) {
  const t = useTranslations("dashboard.siteWorkspace"), router = useRouter();
  const [selection, setSelection] = useState<PathState | null>(null);
  const [pathError, setPathError] = useState(false), [changing, setChanging] = useState(false);
  const [creationAccess, setCreationAccess] = useState<SiteCreationAccessState | null>(null), [accessError, setAccessError] = useState(false);
  const [headerHost, setHeaderHost] = useState<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<"questionnaire" | "plan">("questionnaire");
  const [interaction, setInteraction] = useState({ dirty: false, busy: false });
  const [creationSave, setCreationSave] = useState<CreationSaveState>({ save: null, canSave: false });
  const lifetime = useRef<AbortController | null>(null), mutations = useRef(false), channel = useRef<BroadcastChannel | null>(null);
  const exitTarget = useRef("/dashboard"), navPending = useRef(false), overviewTitle = useRef<HTMLHeadingElement>(null), content = useRef<HTMLDivElement>(null);
  const activePath = selection?.path ?? null, busy = changing || interaction.busy;
  const applySelection = useCallback((state: PathState) => {
    if (state.accountId !== accountId || !(state.path === null || isSitePath(state.path)) || !Number.isSafeInteger(state.revision) || state.revision < 0) throw Error("SITE_INVALID_RESPONSE");
    setSelection(previous => previous && previous.revision > state.revision ? previous : state);
    setPathError(false);
  }, [accountId]);
  const reload = useCallback(async () => {
    const signal = lifetime.current?.signal;
    if (!storageKey || !signal || signal.aborted) return;
    try {
      const state = await requestSiteJson<PathState>("/api/sites/workspace-path", accountId, signal);
      if (!signal.aborted) applySelection(state);
    } catch { if (!signal.aborted) setPathError(true); }
  }, [accountId, storageKey, applySelection]);
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    const notices = typeof BroadcastChannel === "function" ? new BroadcastChannel("inrcy.site.path." + accountId) : null;
    channel.current = notices;
    if (notices) notices.onmessage = () => { void reload(); };
    void reload(); window.addEventListener("focus", reload);
    return () => { controller.abort(); notices?.close(); channel.current = null; window.removeEventListener("focus", reload); };
  }, [accountId, reload]);
  useEffect(() => {
    setInteraction({ dirty: false, busy: false }); setCreationSave({ save: null, canSave: false }); setMode("questionnaire");
    if (activePath) content.current?.focus({ preventScroll: true });
    else overviewTitle.current?.focus({ preventScroll: true });
  }, [activePath]);
  const accessSequence = useRef(0);
  const refreshAccess = useCallback(async () => {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || !connectionEnabled || !activePath) return;
    const sequence = ++accessSequence.current;
    try {
      const access = await requestSiteJson<SiteCreationAccessState>("/api/sites/creation-access", accountId, signal);
      if (!signal.aborted && sequence === accessSequence.current && access.accountId === accountId) {
        setCreationAccess(access); setAccessError(false);
      }
    } catch { if (!signal.aborted && sequence === accessSequence.current) setAccessError(true); }
  }, [activePath, accountId, connectionEnabled]);
  useEffect(() => {
    void refreshAccess();
    window.addEventListener("focus", refreshAccess);
    return () => window.removeEventListener("focus", refreshAccess);
  }, [refreshAccess]);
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
  useInrAssistantScreen({ step: "project", pendingChanges: interaction.dirty });
  const { confirmExit } = useUnsavedExitGuard({ active: true, shouldBlock: interaction.dirty || busy,
    onBlockedExit: busy ? async () => false : undefined, onConfirmExit: () => router.push(exitTarget.current),
    eyebrow: t("title"), title: t(activePath === "connect" ? "sensitiveExitTitle" : "creationExitTitle"),
    message: t(activePath === "connect" ? "sensitiveExitMessage" : "creationExitMessage"), confirmLabel: t("exitConfirm"), cancelLabel: t("exitCancel"),
  });
  const navigate = (target: string) => {
    if (navPending.current || busy) return;
    navPending.current = true; exitTarget.current = target;
    void confirmExit().finally(() => { navPending.current = false; exitTarget.current = "/dashboard"; });
  };
  const changePath = async (path: SitePath | null) => {
    const signal = lifetime.current?.signal;
    if (!selection || !signal || signal.aborted || !connectionEnabled || busy || mutations.current || (path ? activePath !== null : activePath === null)) return;
    mutations.current = true; setChanging(true);
    try {
      if (!path) {
        const confirmed = await confirmInrcy({ title: t("sitePathResetTitle"), message: t("sitePathResetMessage") + (interaction.dirty ? " " + t("creationExitMessage") : ""),
          confirmLabel: t("sitePathReset"), cancelLabel: t("creationCancel"), variant: "warning" });
        if (!confirmed || signal.aborted) return;
      }
      const state = await requestSiteJson<PathState>("/api/sites/workspace-path", accountId, signal, "POST",
        path ? { action: "select", path, expectedRevision: selection.revision } : { action: "reset", expectedRevision: selection.revision });
      if (!signal.aborted) { applySelection(state); channel.current?.postMessage(state.revision); }
    } catch {
      if (!signal.aborted) { await reload(); if (!signal.aborted) setPathError(true); }
    } finally { mutations.current = false; if (!signal.aborted) setChanging(false); }
  };
  return <main className={css.page} data-site-workspace data-overview={!activePath || undefined} data-active-path={activePath ?? "overview"}>
    <DashboardWorkspaceHeader logo={<SiteWorkspaceMark />} title={t("title")} mobileTitle={t("title")} subtitle={t("subtitle")} responsiveTwoRow
      navigation={activePath === "connect" ? <div ref={setHeaderHost} className={wp.wpHeaderSlot} /> : undefined}
      status={activePath === "connect" ? <button type="button" className={css.resetIcon} data-reset-site-path
        disabled={busy || !connectionEnabled} title={t("sitePathReset")} aria-label={t("sitePathReset")}
        onClick={() => void changePath(null)}><Icon kind="reset" /></button> : undefined}
      actions={[
      ...(activePath && creationAccess?.aiEdits?.wallet==="studio" && !creationAccess.aiEdits.unlimited ? [{
        label:t("studioRecharge"), onClick:()=>{window.open("/dashboard/boutique/recharges","_blank","noopener,noreferrer");},
        mobileIcon:<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="6" width="18" height="15" rx="3"/><path d="M3 9V6a3 3 0 0 1 3-3h12M9 13.5h6M12 10.5v6"/></svg>
      }] : []),
      { label: t("openDna"), onClick: () => navigate("/dashboard/personnalisation?section=company"), disabled: busy, mobileIcon: <BusinessDnaIcon size={22} /> },
      { label: t("aiSettings"), onClick: () => navigate("/dashboard/personnalisation?section=communication"), disabled: busy, mobileIcon: <AiConfigurationIcon size={22} /> },
      ...(activePath === "create" && creationSave.canSave ? [{ label: t("save"), onClick: () => creationSave.save?.(), disabled: busy, mobileIcon: <Icon kind="save" /> }] : []),
      { label: t("close"), onClick: () => navigate("/dashboard"), disabled: busy, mobileIcon: <Icon kind="close" /> },
    ]} />
    {!selection || !activePath ? <div className={css.pathLanding}>
      {selection && !activePath && <SiteWorkspaceOverview headingRef={overviewTitle} busy={busy || !connectionEnabled} onSelect={path => void changePath(path)} />}
      {!selection && !pathError && <p role="status">{t(storageKey ? "connectionLoading" : "creationAccessUnavailable")}</p>}
      {selection && !connectionEnabled && <p role="status">{t("creationAccessUnavailable")}</p>}
      {pathError && <p className={css.pathError} role="alert">{t("sitePathReadError")} <button type="button" onClick={() => void reload()}>{t("connectionRetry")}</button></p>}
    </div> : <>
      {activePath === "connect" ? <span id="active-site-path" className={css.srOnly} data-site-path="connect">{t("overviewConnectTitle")}</span> : <div className={css.pathBar}><strong id="active-site-path" data-site-path={activePath}>{t("overviewCreateTitle")}</strong>
        <button type="button" data-reset-site-path disabled={busy || !connectionEnabled} onClick={() => void changePath(null)}>{t("sitePathReset")}</button></div>}
      <div ref={content} role="region" aria-labelledby="active-site-path" tabIndex={-1} className={css.content}>
        {pathError && <p className={css.pathError} role="alert">{t("sitePathReadError")} <button type="button" onClick={() => void reload()}>{t("connectionRetry")}</button></p>}
        {!connectionEnabled ? <p role="status">{t("creationAccessUnavailable")}</p>
          : activePath === "connect" ? <WordPressConnectionPanel headerHost={headerHost} aiEdits={creationAccess?.aiEdits ?? null} onAiEditsRefresh={refreshAccess} accountId={accountId} onInteractionChange={setInteraction} />
          : creationAccess?.allowed && connectionEnabled ? <SiteCreationWorkspace generationWindow={creationAccess.generationWindow} aiEdits={creationAccess.aiEdits} onAiEditsRefresh={refreshAccess} accountId={accountId} storageKey={storageKey} enabled active mode={mode}
            canSelectDomain={creationAccess.allowed} canPublishTechnical={creationAccess.canPublishTechnical === true || creationAccess.reason === "internal_admin"} canManageDomains={creationAccess.canManageDomains === true || creationAccess.reason === "internal_admin"}
            onModeChange={setMode} onInteractionChange={setInteraction} onSaveStateChange={setCreationSave} />
          : <p role="status">{t(accessError ? "creationAccessUnavailable" : !creationAccess ? "creationAccessChecking" : creationAccess.reason === "deployment_pending" ? "creationDeploymentPending" : "creationPrestigeDescription")}</p>}
      </div>
    </>}
  </main>;
}
