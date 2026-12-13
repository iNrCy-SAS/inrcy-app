"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { confirmInrcy } from "@/lib/inrcyDialog";
import type { SiteWordPressState as Snapshot, SiteWordPressMutationResult } from "@/lib/sites/contracts";
import type { SiteCreationAccessState } from "@/lib/sites/creationAccess";
import { requestSiteJson, siteConnectionErrorKey, siteRequestErrorCode } from "./siteConnectionClient";
import HelpModal from "../_components/HelpModal";
import WordPressManagement from "./WordPressManagement";
import css from "./SiteConnections.module.css";

type Interaction = { dirty: boolean; busy: boolean };
type Props = { accountId: string; aiEdits: SiteCreationAccessState["aiEdits"]; onAiEditsRefresh: () => void; onInteractionChange: (value: Interaction) => void };
const CAPABILITIES = ["readPages", "editPages", "publishPages", "uploadMedia", "manageOptions"] as const;
const CAPABILITY_KEYS = { readPages: "connectionCapabilityPages", editPages: "connectionCapabilityEdit", publishPages: "connectionCapabilityPublish", uploadMedia: "connectionCapabilityUpload", manageOptions: "connectionCapabilitySettings" };

function SmallIcon({ kind }: { kind: "refresh" | "eye" | "hide" | "check" | "remove" }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "refresh" ? <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" /> : null}
    {kind === "eye" || kind === "hide" ? <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{kind === "hide" ? <path d="m3 3 18 18" /> : null}</> : null}
    {kind === "check" ? <path d="m5 12 4 4L19 6" /> : null}
    {kind === "remove" ? <path d="M6 7h12M9 7V4h6v3m-8 0 1 13h8l1-13M10 10v7m4-7v7" /> : null}
  </svg>;
}

export default function WordPressConnectionPanel({ accountId, aiEdits, onAiEditsRefresh, onInteractionChange }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const locale = useLocale();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<"connectionSaved" | "connectionTested" | "connectionRemoved" | null>(null);
  const [busy, setBusy] = useState<"connect" | "test" | "disconnect" | null>(null);
  const [siteUrl, setSiteUrl] = useState("");
  const [username, setUsername] = useState("");
  const [applicationPassword, setApplicationPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [editing, setEditing] = useState(false);
  const [formTouched, setFormTouched] = useState(false);
  const [verificationFailed, setVerificationFailed] = useState(false);
  const [connectionView, setConnectionView] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [helpMessage, setHelpMessage] = useState<string | null>(null);
  const [managementInteraction, setManagementInteraction] = useState({ dirty: false, busy: false });
  const alive = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const operation = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const previous = useRef<Snapshot["connection"]>(null);
  const formDirty = formTouched && Boolean(siteUrl || username || applicationPassword);
  const dirty = formDirty || managementInteraction.dirty;
  const connection = snapshot?.connection ?? null;

  useEffect(() => { onInteractionChange({ dirty, busy: Boolean(busy) || managementInteraction.busy }); }, [busy, dirty, managementInteraction.busy, onInteractionChange]);
  useEffect(() => () => { onInteractionChange({ dirty: false, busy: false }); }, [onInteractionChange]);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    setLoading(true); setLoadError(null); setErrorCode(null); setNotice(null); setVerificationFailed(false);
    try {
      const result = await requestSiteJson<Snapshot>("/api/sites/wordpress", accountId, request.signal);
      if (!alive.current || request.signal.aborted) return;
      setSnapshot(result);
      if (result.connection?.status === "needs_attention") setConnectionView(true);
      if (result.connection?.id !== previous.current?.id || result.connection?.version !== previous.current?.version) {
        setEditing(false); setSiteUrl(""); setUsername(""); setApplicationPassword(""); setShowPassword(false); setFormTouched(false);
      }
      previous.current = result.connection;
      setUnconfirmed(false);
    } catch (error) {
      if (!alive.current || request.signal.aborted) return;
      setLoadError(siteRequestErrorCode(error));
    } finally { if (alive.current && !request.signal.aborted) setLoading(false); }
  }, [accountId]);

  useEffect(() => {
    alive.current = true; void refresh();
    return () => { alive.current = false; controller.current?.abort(); };
  }, [refresh]);

  const mutate = async (action: "connect" | "test" | "disconnect") => {
    if (operation.current || loading || loadError || !snapshot || unconfirmed) return;
    if (action === "connect" && (!siteUrl.trim() || !username.trim() || !applicationPassword.trim())) { setErrorCode("SITE_FORM_REQUIRED"); return; }
    if (action === "connect") {
      try { const url = new URL(siteUrl); if (url.protocol !== "https:" || url.username || url.password) throw new Error("invalid"); }
      catch { setErrorCode("SITE_INVALID_URL"); return; }
    }
    operation.current = true; setBusy(action); setErrorCode(null); setNotice(null);
    const existing = snapshot.connection;
    if (action === "disconnect") {
      const confirmed = await confirmInrcy({ eyebrow: t("title"), title: t("connectionDisconnectTitle"), message: t("connectionDisconnectMessage"), confirmLabel: t("connectionDisconnectConfirm"), cancelLabel: t("connectionDisconnectCancel"), variant: "warning" });
      if (!confirmed || !alive.current) { operation.current = false; if (alive.current) setBusy(null); return; }
    }
    controller.current?.abort(); const request = new AbortController(); controller.current = request;
    const body = action === "connect" ? { siteUrl: siteUrl.trim(), username: username.trim(), applicationPassword, expectedConnectionId: existing?.id ?? null, expectedVersion: existing?.version ?? null } : { id: existing?.id, version: existing?.version };
    if (action === "connect") { setApplicationPassword(""); setShowPassword(false); }
    try {
      if (action === "disconnect") {
        await requestSiteJson<{ ok: true; disconnected: true }>("/api/sites/wordpress", accountId, request.signal, "DELETE", body);
        if (!alive.current || request.signal.aborted) return;
        setSnapshot(current => current ? { ...current, connection: null } : current); setNotice("connectionRemoved");
        previous.current = null;
      } else {
        const result = await requestSiteJson<SiteWordPressMutationResult>(action === "test" ? "/api/sites/wordpress/test" : "/api/sites/wordpress", accountId, request.signal, "POST", body);
        if (!alive.current || request.signal.aborted) return;
        setSnapshot(current => current ? { ...current, connection: result.connection } : current);
        previous.current = result.connection;
        setVerificationFailed(false);
        if (result.connection.status === "connected") setNotice(action === "connect" ? "connectionSaved" : "connectionTested");
        else { setErrorCode(result.connection.lastErrorCode || "SITE_VERIFICATION_FAILED"); setConnectionView(true); }
        if (action === "connect" && result.connection.status === "connected") setConnectionView(false);
      }
      setEditing(false); setSiteUrl(""); setUsername(""); setFormTouched(false);
    } catch (error) {
      if (!alive.current || request.signal.aborted) return;
      const code = siteRequestErrorCode(error);
      setErrorCode(code);
      if (["SITE_REQUEST_FAILED", "SITE_TIMEOUT", "SITE_CONFLICT", "SITE_CONNECTION_CHANGED"].includes(code)) setUnconfirmed(true);
      if (action === "test") setVerificationFailed(true);
    } finally { operation.current = false; if (alive.current && !request.signal.aborted) setBusy(null); }
  };

  const onSubmit = (event: FormEvent) => { event.preventDefault(); void mutate("connect"); };
  const checkedAt = connection?.checkedAt && Number.isFinite(Date.parse(connection.checkedAt)) ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(connection.checkedAt)) : t("infrastructureUnknown");
  const persistenceBlocked = snapshot && !snapshot.persistence.ready;
  const showForm = !loading && !loadError && snapshot && (!connection || editing);
  const displayErrorCode = errorCode || (connection?.status === "needs_attention" ? connection.lastErrorCode : null);
  const needsAttention = connection?.status !== "connected" || verificationFailed;
  const chooseView = async (next: boolean) => {
    if (busy || managementInteraction.busy || next === connectionView) return;
    if (dirty) {
      const confirmed = await confirmInrcy({ title: t("sensitiveExitTitle"), message: t("sensitiveExitMessage"), confirmLabel: t("sensitiveExitConfirm"), cancelLabel: t("sensitiveExitCancel"), variant: "warning" });
      if (!confirmed) return;
    }
    if (!next) { setEditing(false); setSiteUrl(""); setUsername(""); setApplicationPassword(""); setShowPassword(false); setFormTouched(false); }
    setConnectionView(next);
  };

  return <section className={css.panel} aria-labelledby="wordpress-connection-title" data-wordpress-connection>
    {connection && !loading && !loadError ? <header className={css.connectionBar}>
      <div className={css.siteIdentity}><h2 id="wordpress-connection-title">{connection.siteName || connection.siteUrl}</h2><a href={connection.siteUrl} target="_blank" rel="noreferrer">{connection.siteUrl}</a></div>
      <span className={css.status} data-status={needsAttention ? "review" : "connected"}>{t(needsAttention ? "connectionStatusReview" : "connectionStatusConnected")}</span>
      <div className={css.viewActions}><button type="button" className={css.button} aria-pressed={!connectionView} disabled={Boolean(busy) || managementInteraction.busy || connection.status !== "connected"} onClick={() => void chooseView(false)}>{t("workspaceContent")}</button><button type="button" className={css.button} aria-pressed={connectionView} disabled={Boolean(busy) || managementInteraction.busy} onClick={() => void chooseView(true)}>{t("workspaceConnection")}</button></div>
    </header> : <header className={css.heading}><span className={css.mark} aria-hidden="true"><b>W</b></span><div><h2 id="wordpress-connection-title">{t("connectTitle")}</h2><p>{t("connectionsDescription")}</p></div></header>}
    {loading ? <p className={css.empty} role="status">{t("connectionLoading")}</p> : null}
    {loadError ? <div className={css.empty}><p role="alert">{t("connectionLoadError")}</p><button className={css.button} type="button" onClick={() => void refresh()}>{t("connectionRetry")}</button></div> : null}
    {persistenceBlocked ? <div className={css.notice} role="status"><p title={t("connectionErrorStorage")}>{t("connectionErrorStorage")}</p><button type="button" onClick={() => setHelpMessage("connectionErrorStorage")}>{t("workspaceDetails")}</button></div> : null}
    {displayErrorCode ? <div className={css.notice} data-tone="error" role="alert"><p>{t(unconfirmed ? "wordpressConnectionRecovery" : displayErrorCode === "SITE_FORM_REQUIRED" ? "connectionRequired" : siteConnectionErrorKey(displayErrorCode))}</p><button type="button" onClick={() => setHelpMessage(displayErrorCode === "SITE_FORM_REQUIRED" ? "connectionRequired" : siteConnectionErrorKey(displayErrorCode))}>{t("workspaceDetails")}</button>{unconfirmed || /ACCOUNT|CONFLICT|VERSION|NOT_CONNECTED/.test(displayErrorCode) ? <button type="button" disabled={Boolean(busy)} onClick={() => void refresh()}>{t("connectionRetry")}</button> : null}</div> : null}
    {notice ? <p className={css.success} role="status">{t(notice)}</p> : null}
    {connection?.status === "connected" && !loading && !loadError && !connectionView ? <WordPressManagement key={`${connection.id}:${connection.version}`} accountId={accountId} connection={connection} aiEdits={aiEdits} onAiEditsRefresh={onAiEditsRefresh} onInteractionChange={setManagementInteraction} /> : null}
    {connection && !loading && !loadError && connectionView && !editing ? <div className={css.accessView}>
      <div className={css.accessIdentity}><span className={css.mark} aria-hidden="true"><b>W</b></span><div><h3>{t("workspaceConnection")}</h3><p>{t("connectUsername")} · {connection.connectedAs}</p><p>{t("connectionLastChecked")} · {checkedAt}</p></div></div>
      <div className={css.accessActions}><button type="button" className={css.button} disabled={Boolean(busy) || Boolean(persistenceBlocked) || unconfirmed} onClick={() => void mutate("test")}><SmallIcon kind="refresh" />{t(busy === "test" ? "connectionRetesting" : "connectionRetest")}</button><button type="button" className={css.button} onClick={() => setDetailsOpen(true)}>{t("workspacePermissionDetails")}</button><button type="button" className={css.button} disabled={Boolean(busy) || Boolean(persistenceBlocked) || unconfirmed} onClick={() => { setEditing(true); setSiteUrl(connection.siteUrl); setUsername(""); }}>{t("connectionReplace")}</button><button type="button" className={css.button} data-danger="true" disabled={Boolean(busy) || unconfirmed} onClick={() => void mutate("disconnect")}><SmallIcon kind="remove" />{t("connectionDisconnect")}</button></div>
    </div> : null}
    {showForm ? <form className={css.form} onSubmit={onSubmit} autoComplete="off">
      <div className={css.field}><label htmlFor="wordpress-site-url">{t("connectUrl")}</label><input aria-describedby="wordpress-url-help" id="wordpress-site-url" className={css.input} type="url" inputMode="url" placeholder="https://" autoComplete="off" required maxLength={2048} value={siteUrl} disabled={Boolean(busy) || Boolean(persistenceBlocked) || unconfirmed} onChange={event => { setSiteUrl(event.target.value); setFormTouched(true); }} /><small id="wordpress-url-help" className={css.hint}>{t("connectUrlHint")}</small></div>
      <div className={css.field}><label htmlFor="wordpress-username">{t("connectUsername")}</label><input id="wordpress-username" className={css.input} type="text" autoComplete="off" spellCheck={false} required maxLength={150} value={username} disabled={Boolean(busy) || Boolean(persistenceBlocked) || unconfirmed} onChange={event => { setUsername(event.target.value); setFormTouched(true); }} /></div>
      <div className={`${css.field} ${css.fullWidth}`}><label htmlFor="wordpress-application-password">{t("connectPassword")}</label><div className={css.passwordWrap}><input id="wordpress-application-password" className={css.input} type={showPassword ? "text" : "password"} autoComplete="new-password" spellCheck={false} required maxLength={200} value={applicationPassword} disabled={Boolean(busy) || Boolean(persistenceBlocked) || unconfirmed} onChange={event => { setApplicationPassword(event.target.value); setFormTouched(true); }} /><button type="button" className={css.passwordToggle} disabled={Boolean(busy)} aria-controls="wordpress-application-password" aria-pressed={showPassword} aria-label={t(showPassword ? "hidePassword" : "showPassword")} onClick={() => setShowPassword(value => !value)}><SmallIcon kind={showPassword ? "hide" : "eye"} /></button></div></div>
      <div className={css.formHelp}><button type="button" onClick={() => setHelpMessage("connectPasswordHint")}>{t("workspacePasswordHelp")}</button><span>{t("connectReadOnlyHint")}</span></div>
      <footer className={css.formActions}><p className={css.hint}>{t("connectSecretHint")}</p>{editing ? <button type="button" className={css.button} disabled={Boolean(busy) || unconfirmed} onClick={() => { setEditing(false); setSiteUrl(""); setUsername(""); setApplicationPassword(""); setShowPassword(false); setFormTouched(false); setErrorCode(null); }}>{t("workspaceCancel")}</button> : null}<button type="submit" className={css.button} data-primary="true" disabled={Boolean(busy) || Boolean(persistenceBlocked) || unconfirmed}>{t(busy === "connect" ? "connectBusy" : "connectAction")}</button></footer>
    </form> : null}
    <HelpModal open={detailsOpen} onClose={() => setDetailsOpen(false)} title={t("workspacePermissionDetails")} nativeLayer variant="guide"><div className={css.detailsContent}><p>{t("connectionLastChecked")} · {checkedAt}</p><ul className={css.capabilityList}>{CAPABILITIES.map(capability => <li key={capability} data-available={connection?.capabilities[capability] === true}>{connection?.capabilities[capability] === true ? <SmallIcon kind="check" /> : <span aria-hidden="true">—</span>}{t(CAPABILITY_KEYS[capability])}{connection?.capabilities[capability] === true ? null : <span className={css.srOnly}> · {t("connectionCapabilityUnavailable")}</span>}</li>)}</ul><dl className={css.metrics}>{(["pages", "posts", "media"] as const).map(kind => <div key={kind}><dt>{t(`connectionTotal_${kind}`)}</dt><dd>{connection?.totals[kind] == null ? t("infrastructureUnknown") : new Intl.NumberFormat(locale).format(connection.totals[kind]!)}</dd></div>)}</dl><p>{t("connectionRevokeHint")}</p></div></HelpModal>
    <HelpModal open={Boolean(helpMessage)} onClose={() => setHelpMessage(null)} title={t("workspaceDetails")} nativeLayer variant="guide"><p className={css.detailsContent}>{helpMessage ? t(helpMessage) : null}</p></HelpModal>
  </section>;
}
