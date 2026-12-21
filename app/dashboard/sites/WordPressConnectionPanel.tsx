"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { confirmInrcy } from "@/lib/inrcyDialog";
import type { SiteWordPressState as Snapshot, SiteWordPressMutationResult } from "@/lib/sites/contracts";
import type { SiteCreationAccessState } from "@/lib/sites/creationAccess";
import { SiteConnectionRequestError, siteConnectionErrorKey, siteRequestErrorCode } from "./siteConnectionClient";
import { clearWordPressReads, requestWordPressJson, wordPressReadScope, recentWordPressState, rememberWordPressState } from "./wordPressReads";
import HelpModal from "../_components/HelpModal";
import WordPressManagement from "./WordPressManagement";
import WordPressCompanionSetup, { CompanionDownload, installerLink } from "./WordPressCompanionSetup";
import { wordPressElementorCopy, wordPressLibraryCopy, wordPressSetupCopy } from "./wordPressElementorCopy";
import css from "./SiteConnections.module.css";
import guide from "./WordPressCompanionSetup.module.css";

type Interaction = { dirty: boolean; busy: boolean };
type Props = { headerHost?: HTMLDivElement | null; accountId: string; viewerId?: string; aiEdits: SiteCreationAccessState["aiEdits"]; onAiEditsRefresh: () => void; onInteractionChange: (value: Interaction) => void };

function SmallIcon({ kind }: { kind: "refresh" | "eye" | "hide" | "check" | "remove" | "lock" | "key" }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "refresh" ? <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" /> : null}
    {kind === "eye" || kind === "hide" ? <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{kind === "hide" ? <path d="m3 3 18 18" /> : null}</> : null}
    {kind === "check" ? <path d="m5 12 4 4L19 6" /> : null}
    {kind === "remove" ? <path d="M6 7h12M9 7V4h6v3m-8 0 1 13h8l1-13M10 10v7m4-7v7" /> : null}
    {kind === "lock" ? <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3" /></> : null}
    {kind === "key" ? <><path d="M14 4a5 5 0 0 0-5 7L3 17v4h4l1-2h2v-2l3-3a5 5 0 1 0 1-10Z" /><circle cx="16" cy="8" r="1" /></> : null}
  </svg>;
}

function isConnection(value: Snapshot["connection"]): value is NonNullable<Snapshot["connection"]> {
  return Boolean(value && value.id && Number.isInteger(value.version) && value.siteUrl?.startsWith("https://") && URL.canParse(value.siteUrl)
    && (value.status === "connected" || value.status === "needs_attention") && value.totals && value.capabilities);
}

type Credentials = { siteUrl: string; username: string; applicationPassword: string };
type FormField = keyof Credentials;
const fields = { siteUrl: "wordpress-site-url", username: "wordpress-username", applicationPassword: "wordpress-application-password" };

// Only check obvious input mistakes here. The server verifies the public host,
// certificate, WordPress API, application password and actual user permissions.
function fieldError(values: Credentials): { field: FormField; key: string } | null {
  for (const field of Object.keys(fields) as FormField[]) {
    if (!values[field].trim()) return { field, key: "connectionRequired" };
  }
  try {
    const url = new URL(values.siteUrl.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash
      || /\/(?:wp-admin(?:\/.*)?|wp-login\.php)$/iu.test(url.pathname)) throw new Error();
  } catch { return { field: "siteUrl", key: "connectionErrorInvalidUrl" }; }
  if (/[:\p{C}]/u.test(values.username.trim())) return { field: "username", key: "connectionErrorAuth" };
  const secret = values.applicationPassword.replace(/\s/gu, "");
  if (!/^[a-zA-Z0-9]{24}$/u.test(secret) || values.applicationPassword.length > 128) {
    return { field: "applicationPassword", key: "wordpressAccessPasswordFormat" };
  }
  return null;
}

function PasswordInstructions() {
  const t = useTranslations("dashboard.siteWorkspace");
  return <ol className={css.wpSteps}>
    {(["wordpressAccessProfile", "wordpressAccessCreate", "wordpressAccessPaste"] as const).map((key, index) =>
      <li key={key}><span aria-hidden="true">{index + 1}</span><p>{t(key)}</p></li>)}
  </ol>;
}

function ConnectionForm({ locked, checking, onConnect, onDirty, onChange, errorKey, feedback }: {
  locked: boolean; checking: boolean;
  onConnect: (values: Credentials) => void;
  onDirty: (dirty: boolean) => void; onChange: () => void;
  errorKey: string | null; feedback: React.ReactNode;
}) {
  const t = useTranslations("dashboard.siteWorkspace");
  const [help, setHelp] = useState(false);
  const locale=useLocale(),setup=wordPressSetupCopy(locale),plugin=wordPressLibraryCopy(locale),ec=wordPressElementorCopy(locale);
  const [installHelp,setInstallHelp]=useState(false);
  const [installer,setInstaller]=useState<string|null>(null);
  const [visible, setVisible] = useState(false);
  const [invalid, setInvalid] = useState<ReturnType<typeof fieldError>>(null);
  const form = useRef<HTMLFormElement>(null);
  const invalidField = invalid?.field ?? (errorKey === "connectionErrorAuth" || errorKey === "connectionErrorAppPassword"
    ? "applicationPassword" : errorKey && ["connectionErrorInvalidUrl","connectionErrorTls","connectionErrorRedirect"].includes(errorKey) ? "siteUrl" : null);
  const report = (element: HTMLFormElement) => {
    const data = element.elements;
    const value = (key: FormField) => (data.namedItem(fields[key]) as HTMLInputElement).value;
    onDirty(Boolean(value("siteUrl")) || Boolean(value("username") || value("applicationPassword")));
  };
  const change = (event: FormEvent<HTMLFormElement>) => {
    setInvalid(null); onChange(); report(event.currentTarget);
  };
  useEffect(() => {
    if (invalidField && !locked) form.current?.querySelector<HTMLInputElement>("#" + fields[invalidField])?.focus();
  }, [invalidField, locked]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (locked) return;
    const data = event.currentTarget.elements;
    const field = (key: FormField) => data.namedItem(fields[key]) as HTMLInputElement;
    const password = field("applicationPassword");
    const values = { siteUrl: field("siteUrl").value.trim(), username: field("username").value.trim(), applicationPassword: password.value };
    const issue = fieldError(values);
    // Keep the secret out of React state, URL parameters and drafts. Clear the
    // input before any request, even when the response might never arrive.
    if (!issue || issue.field === "applicationPassword") {
      password.value = ""; setVisible(false); report(event.currentTarget);
    }
    setInvalid(issue);
    if (issue) { field(issue.field).focus(); return; }
    onConnect(values);
  };
  const validation = (key: FormField) => invalidField === key ? { "aria-invalid": true, "aria-errormessage": invalid ? "wordpress-input-error" : "wordpress-request-error" } : {};
  return <div className={css.wpSetup+" "+guide.setup}>
    <section className={guide.install} data-wp-companion-start aria-labelledby="wordpress-companion-title">
      <div className={guide.step}><b aria-hidden="true">1</b>{setup.install} · 1.1.0</div>
      <h3 id="wordpress-companion-title">iNrCy Site Companion</h3>
      <p>{setup.purpose}</p>
      <div className={guide.installActions}>
        <CompanionDownload compact label={setup.zip}/>
        <button type="button" className={guide.help} aria-haspopup="dialog" onClick={()=>{
          setVisible(false);
          setInstaller(installerLink(form.current?.querySelector<HTMLInputElement>("#"+fields.siteUrl)?.value.trim()??""));
          setInstallHelp(true);
        }}>{setup.help}</button>
      </div>
      <p className={guide.desktop}>{setup.upload}</p>
      <aside className={css.wpGuide+" "+guide.password} aria-labelledby="wordpress-guide-title">
        <h3 id="wordpress-guide-title">{t("workspacePasswordHelp")}</h3>
        <PasswordInstructions />
      </aside>
    </section>
    <form className={css.wpForm} ref={form} onSubmit={submit} onInput={change} autoComplete="off" noValidate aria-busy={checking}>
      <div className={css.wpHeading}>
        <span className={css.wpMark} aria-hidden="true" />
        <h2 id="wordpress-connection-title">2 · {t("overviewConnectTitle")}</h2>
      </div>
      <div className={css.wpField}>
        <label htmlFor={fields.siteUrl}>{t("connectUrl")}</label>
        <input {...validation("siteUrl")} id={fields.siteUrl} type="url" inputMode="url" placeholder="https://"
          aria-describedby="wordpress-url-help" autoCapitalize="none" spellCheck={false} autoComplete="off" required maxLength={2048} disabled={locked} />
        <small id="wordpress-url-help">{t("connectUrlHint")}</small>
      </div>
      <div className={css.wpField}>
        <label htmlFor={fields.username}>{t("connectUsername")}</label>
        <input {...validation("username")} id={fields.username} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={250} disabled={locked} />
      </div>
      <div className={css.wpField}>
        <label htmlFor={fields.applicationPassword}>{t("connectPassword")}</label>
        <div className={css.wpPassword}>
          <input {...validation("applicationPassword")} id={fields.applicationPassword} type={visible ? "text" : "password"} autoComplete="new-password"
            aria-describedby="wordpress-secret-help" autoCapitalize="none" spellCheck={false} required maxLength={200} disabled={locked} />
          <button type="button" disabled={locked} aria-controls={fields.applicationPassword} aria-pressed={visible}
            aria-label={t(visible ? "hidePassword" : "showPassword")} onClick={() => setVisible(value => !value)}><SmallIcon kind={visible ? "hide" : "eye"} /></button>
        </div>
        <button type="button" className={css.wpHelpButton} onClick={() => {setVisible(false);setHelp(true);}}>{t("workspacePasswordHelp")}</button>
        <small id="wordpress-secret-help"><SmallIcon kind="lock" />{t("connectSecretHint")}</small>
      </div>
      {invalid ? <p id="wordpress-input-error" className={css.wpNotice} role="alert">{t(invalid.key)}</p> : feedback}
      <footer className={css.wpFormActions}>
        <button type="submit" className={css.wpButton} data-primary="true" disabled={locked}>
          <SmallIcon kind={checking ? "refresh" : "check"} />{t(checking ? "connectBusy" : "wpConnect")}
        </button>
      </footer>
      <p className={css.wpReadOnly}>{t("connectReadOnlyHint")}</p>
    </form>
    <HelpModal open={installHelp} onClose={()=>setInstallHelp(false)} title={plugin.title} nativeLayer variant="guide">
      <div className={guide.instructions}>
        <strong>iNrCy Site Companion · ZIP 1.1.0</strong>
        <p>{plugin.features}</p>
        <ol><li>{ec.step1}</li><li>{setup.upload}</li><li>{setup.back}</li></ol>
        <div className={guide.installActions}>
          <CompanionDownload compact label={setup.zip}/>
          {installer&&<a href={installer} target="_blank" rel="noopener noreferrer">{ec.install} ↗</a>}
        </div>
        <p>{plugin.free}</p>
      </div>
    </HelpModal>
    <HelpModal open={help} onClose={() => setHelp(false)} title={t("workspacePasswordHelp")} nativeLayer variant="guide">
      <div className={css.wpDetails}><PasswordInstructions /></div>
    </HelpModal>
  </div>;
}

export default function WordPressConnectionPanel(props: Props) {
  return <ConnectionPanel key={JSON.stringify([props.viewerId, props.accountId])} {...props} />;
}

function ConnectionPanel({ headerHost, accountId, viewerId, aiEdits, onAiEditsRefresh, onInteractionChange }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const cacheScope = wordPressReadScope(viewerId, accountId);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => recentWordPressState(cacheScope));
  const activeSnapshot=useRef(snapshot);activeSnapshot.current=snapshot;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshWarning, setRefreshWarning] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<"connectionRemoved" | null>(null);
  const [newConnection,setNewConnection]=useState<string|null>(null);
  const dismissIntro=useCallback(()=>setNewConnection(null),[]);
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const [managementInteraction, setManagementInteraction] = useState({ dirty: false, busy: false });
  const alive = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const operation = useRef(false);
  const focusContent = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const previous = useRef<Snapshot["connection"]>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const dirty = formDirty || managementInteraction.dirty;
  const connection = snapshot?.connection ?? null;

  useEffect(() => { onInteractionChange({ dirty, busy: Boolean(busy) || managementInteraction.busy }); }, [busy, dirty, managementInteraction.busy, onInteractionChange]);
  useEffect(() => () => { onInteractionChange({ dirty: false, busy: false }); }, [onInteractionChange]);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    setLoading(true); setLoadError(null); setRefreshWarning(false); setErrorCode(null); setNotice(null);
    try {
      const result = await requestWordPressJson<Snapshot>("/api/sites/wordpress", accountId, request.signal);
      if (!alive.current || request.signal.aborted) return;
      if (result.accountId !== accountId || typeof result.persistence?.ready !== "boolean"
        || (result.connection !== null && !isConnection(result.connection))) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
      setSnapshot(result);
      rememberWordPressState(cacheScope,result);
      // A retry is a read. Never resubmit the credentials after an unknown result.
      const needsReview = result.connection?.status === "needs_attention" || !result.persistence.ready;
      if (needsReview || !result.connection) clearWordPressReads();
      setFormDirty(false);
      if (result.connection?.id !== previous.current?.id || result.connection?.version !== previous.current?.version) {
        focusContent.current = !needsReview && Boolean(previous.current && result.connection);
      }
      previous.current = result.connection;
      setUnconfirmed(false);
    } catch (error) {
      if (!alive.current || request.signal.aborted) return;
      const code=siteRequestErrorCode(error), active=activeSnapshot.current, known=recentWordPressState(cacheScope);
      // Only a retained snapshot for this exact viewer/account and unchanged
      // connection can survive a temporary read failure. Refusals still clear it.
      if ((["SITE_TIMEOUT","SITE_NETWORK_UNAVAILABLE"].includes(code) || (code==="SITE_REQUEST_FAILED" && error instanceof TypeError))
        && active?.accountId===accountId && known?.accountId===accountId
        && active.persistence.ready && known.persistence.ready
        && active.connection?.status==="connected" && known.connection?.status==="connected"
        && active.connection.id===known.connection.id && active.connection.version===known.connection.version
        && active.connection.siteUrl===known.connection.siteUrl) {
        setErrorCode(code);setRefreshWarning(true);return;
      }
      clearWordPressReads();
      setSnapshot(null);
      setLoadError(code);
    } finally { if (alive.current && !request.signal.aborted) setLoading(false); }
  }, [accountId,cacheScope]);

  useEffect(() => {
    alive.current = true; void refresh();
    return () => { alive.current = false; controller.current?.abort(); };
  }, [refresh]);

  useEffect(() => {
    if (focusContent.current && !busy && !loading && connection?.status === "connected") {
      window.document.querySelector<HTMLButtonElement>("[data-wordpress-list] button")?.focus({ preventScroll: true });
      focusContent.current = false;
    }
  }, [busy, connection, loading]);

  const mutate = async (action: "connect" | "disconnect", credentials?: Credentials) => {
    if (operation.current || managementInteraction.busy || loading || loadError || !snapshot || unconfirmed) return;
    if (action === "connect" && (!credentials || snapshot.connection)) return;
    operation.current = true; setBusy(action); setErrorCode(null); setNotice(null);
    const existing = snapshot.connection;
    if (action === "disconnect") {
      const confirmed = await confirmInrcy({ eyebrow: t("title"), title: t("connectionDisconnectTitle"), message: t("connectionDisconnectMessage") + (dirty ? " " + t("sensitiveExitMessage") : ""), confirmLabel: t("connectionDisconnectConfirm"), cancelLabel: t("connectionDisconnectCancel"), variant: "warning" });
      if (!confirmed || !alive.current) { operation.current = false; if (alive.current) setBusy(null); return; }
    }
    controller.current?.abort(); const request = new AbortController(); controller.current = request;
    const body = action === "connect"
      ? { ...credentials, expectedConnectionId: null, expectedVersion: null }
      : { id: existing?.id, version: existing?.version };
    try {
      if (action === "disconnect") {
        const result = await requestWordPressJson<{ ok: true; disconnected: true }>("/api/sites/wordpress", accountId, request.signal, "DELETE", body);
        if (!alive.current || request.signal.aborted) return;
        if (result.disconnected !== true) throw new Error();
        setSnapshot(current => current ? { ...current, connection: null } : current); setNotice("connectionRemoved");
        previous.current = null;setNewConnection(null);
      } else {
        const result = await requestWordPressJson<SiteWordPressMutationResult>("/api/sites/wordpress", accountId, request.signal, "POST", body);
        if (!alive.current || request.signal.aborted) return;
        if (!isConnection(result.connection)) throw new Error();
        setSnapshot(current => current ? { ...current, connection: result.connection } : current);
        previous.current = result.connection;
        if (result.connection.status === "connected") {
          setNewConnection(result.connection.id+":"+result.connection.version);
          focusContent.current = true;
        } else { setErrorCode(result.connection.lastErrorCode || "SITE_VERIFICATION_FAILED"); }
      }
      setFormDirty(false);
    } catch (error) {
      if (!alive.current || request.signal.aborted) return;
      const code = siteRequestErrorCode(error);
      setErrorCode(code);
      if (["SITE_REQUEST_FAILED", "SITE_TIMEOUT", "SITE_CONFLICT", "SITE_CONNECTION_CHANGED", "SITE_ACCOUNT_CHANGED", "SITE_NOT_CONNECTED"].includes(code)) setUnconfirmed(true);
    } finally { operation.current = false; if (alive.current && !request.signal.aborted) setBusy(null); }
  };

  const ready = !loadError && snapshot !== null;
  const persistenceBlocked = ready && !snapshot.persistence.ready;
  const showForm = ready && !connection;
  const showPages = ready && connection?.status === "connected" && !persistenceBlocked;
  const displayErrorCode = errorCode || (connection?.status === "needs_attention" ? connection.lastErrorCode || "SITE_VERIFICATION_FAILED" : null);
  const errorKey = unconfirmed ? "wordpressConnectionRecovery" : displayErrorCode ? siteConnectionErrorKey(displayErrorCode) : null;
  const needsAttention = connection?.status !== "connected" || unconfirmed || persistenceBlocked;
  const locked = loading || Boolean(busy) || persistenceBlocked || unconfirmed;
  const retry = <button type="button" className={css.wpButton} disabled={Boolean(busy)} onClick={() => void refresh()}>
    <SmallIcon kind="refresh" />{t("connectionRetry")}
  </button>;
  const feedback = persistenceBlocked || errorKey ? (
    <div className={css.wpNotice} role="alert" id="wordpress-request-error">
      <p>{t(persistenceBlocked ? "connectionErrorStorage" : errorKey!)}</p>
      {persistenceBlocked || unconfirmed || refreshWarning ? retry : null}
    </div>
  ) : null;

  const actions = ready && connection ? <header className={css.wpRail} data-wp-rail>
    <div className={css.siteIdentity}>
      <h2 id="wordpress-connection-title" title={connection.siteName || connection.siteUrl}>{connection.siteName || connection.siteUrl}</h2>
      <a href={connection.siteUrl} title={connection.siteUrl} target="_blank" rel="noreferrer">{new URL(connection.siteUrl).hostname}</a>
    </div>
    <span className={css.wpStatus} data-review={needsAttention || undefined}>{t(needsAttention ? "connectionStatusReview" : "connectionStatusConnected")}</span>
    <div className={css.railActions}>
      <button type="button" className={css.disconnect} disabled={loading || Boolean(busy) || managementInteraction.busy || unconfirmed}
        onClick={() => void mutate("disconnect")}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 3v9M6 6a9 9 0 1 0 12 0"/></svg>
        {t("wpDisconnect")}
      </button>
    </div>
  </header> : null;

  return <section className={css.panel} aria-labelledby="wordpress-connection-title" data-wordpress-connection data-wp-screen={showPages ? "pages" : ready && connection ? "error" : "setup"}>
    {headerHost && actions ? createPortal(actions, headerHost) : actions}
    {!actions && !showForm ? <h2 id="wordpress-connection-title" className={css.srOnly}>{t("overviewConnectTitle")}</h2> : null}
    {loading && !snapshot && <p className={css.wpEmpty} role="status"><SmallIcon kind="refresh" />{t("connectionLoading")}</p>}
    {loadError && <div className={css.wpEmpty}><p role="alert">{t("connectionLoadError")}</p>{retry}</div>}
    {notice && <p className={css.wpSuccess} role="status"><SmallIcon kind="check" />{t(notice)}</p>}
    {showPages && <>
      {feedback}
      {newConnection===connection.id+":"+connection.version&&<WordPressCompanionSetup key={"companion:"+newConnection} library
        accountId={accountId} connection={connection} onDismiss={dismissIntro}
        onRefresh={()=>clearWordPressReads({preserveListSummaries:true,preserveSeoSummaries:true})}/>}
      <WordPressManagement key={connection.id + ":" + connection.version} accountId={accountId} viewerId={viewerId} connection={connection}
        aiEdits={aiEdits} onAiEditsRefresh={onAiEditsRefresh} onInteractionChange={setManagementInteraction} />
    </>}
    {ready && connection && !showPages && feedback}
    {showForm && <ConnectionForm locked={locked} checking={busy === "connect"}
      errorKey={errorKey} feedback={feedback} onConnect={values => void mutate("connect", values)} onDirty={setFormDirty}
      onChange={() => { setErrorCode(null); setNotice(null); }} />}
  </section>;
}
