"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { confirmInrcy } from "@/lib/inrcyDialog";
import type { SiteWordPressState as Snapshot, SiteWordPressMutationResult } from "@/lib/sites/contracts";
import type { SiteCreationAccessState } from "@/lib/sites/creationAccess";
import { requestSiteJson, siteConnectionErrorKey, siteRequestErrorCode } from "./siteConnectionClient";
import HelpModal from "../_components/HelpModal";
import WordPressManagement from "./WordPressManagement";
import css from "./SiteConnections.module.css";

type Interaction = { dirty: boolean; busy: boolean };
type Props = { headerHost?: HTMLDivElement | null; accountId: string; aiEdits: SiteCreationAccessState["aiEdits"]; onAiEditsRefresh: () => void; onInteractionChange: (value: Interaction) => void };
const CAPABILITIES = ["readPages", "editPages", "publishPages", "uploadMedia", "manageOptions"] as const;
const CAPABILITY_KEYS = { readPages: "connectionCapabilityPages", editPages: "connectionCapabilityEdit", publishPages: "connectionCapabilityPublish", uploadMedia: "connectionCapabilityUpload", manageOptions: "connectionCapabilitySettings" };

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

function ConnectionForm({ replacing, initialUrl, locked, checking, onConnect, onCancel, onDirty, onChange, errorKey, feedback }: {
  replacing: boolean; initialUrl: string; locked: boolean; checking: boolean;
  onConnect: (values: Credentials) => void; onCancel: () => void;
  onDirty: (dirty: boolean) => void; onChange: () => void;
  errorKey: string | null; feedback: React.ReactNode;
}) {
  const t = useTranslations("dashboard.siteWorkspace");
  const [help, setHelp] = useState(false);
  const [visible, setVisible] = useState(false);
  const [invalid, setInvalid] = useState<ReturnType<typeof fieldError>>(null);
  const form = useRef<HTMLFormElement>(null);
  const invalidField = invalid?.field ?? (errorKey === "connectionErrorAuth" || errorKey === "connectionErrorAppPassword"
    ? "applicationPassword" : errorKey && ["connectionErrorInvalidUrl","connectionErrorTls","connectionErrorRedirect"].includes(errorKey) ? "siteUrl" : null);
  const report = (element: HTMLFormElement) => {
    const data = element.elements;
    const value = (key: FormField) => (data.namedItem(fields[key]) as HTMLInputElement).value;
    onDirty(value("siteUrl") !== initialUrl || Boolean(value("username") || value("applicationPassword")));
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
  return <div className={css.wpSetup}>
    <form className={css.wpForm} ref={form} onSubmit={submit} onInput={change} autoComplete="off" noValidate aria-busy={checking}>
      <div className={css.wpHeading}>
        <span className={css.wpMark} aria-hidden="true" />
        <h2 id={replacing ? undefined : "wordpress-connection-title"}>{t(replacing ? "connectionReplace" : "wordpressAccessTitle")}</h2>
      </div>
      <div className={css.wpField}>
        <label htmlFor={fields.siteUrl}>{t("connectUrl")}</label>
        <input {...validation("siteUrl")} id={fields.siteUrl} type="url" inputMode="url" placeholder="https://" defaultValue={initialUrl}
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
        {replacing && <button type="button" className={css.wpButton} disabled={checking} onClick={onCancel}>{t("workspaceCancel")}</button>}
        <button type="submit" className={css.wpButton} data-primary="true" disabled={locked}>
          <SmallIcon kind={checking ? "refresh" : "check"} />{t(checking ? "connectBusy" : "wpConnect")}
        </button>
      </footer>
      <p className={css.wpReadOnly}>{t("connectReadOnlyHint")}</p>
    </form>
    <aside className={css.wpGuide} aria-labelledby="wordpress-guide-title">
      <SmallIcon kind="key" />
      <h3 id="wordpress-guide-title">{t("workspacePasswordHelp")}</h3>
      <PasswordInstructions />
    </aside>
    <HelpModal open={help} onClose={() => setHelp(false)} title={t("workspacePasswordHelp")} nativeLayer variant="guide">
      <div className={css.wpDetails}><PasswordInstructions /></div>
    </HelpModal>
  </div>;
}

function AccessCounts({ connection, locale }: { connection: NonNullable<Snapshot["connection"]>; locale: string }) {
  const t = useTranslations("dashboard.siteWorkspace");
  const labels = { pages: t("connectionTotal_pages"), posts: t("connectionTotal_posts"), media: t("connectionTotal_media") };
  return <dl className={css.wpCounts}>{(["pages", "posts", "media"] as const).map(kind => {
    const value = connection.totals[kind];
    return <div key={kind}><dt>{labels[kind]}</dt><dd>{value == null ? t("infrastructureUnknown") : new Intl.NumberFormat(locale).format(value)}</dd></div>;
  })}</dl>;
}

export default function WordPressConnectionPanel({ headerHost, accountId, aiEdits, onAiEditsRefresh, onInteractionChange }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const locale = useLocale();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<"connectionSaved" | "connectionTested" | "connectionRemoved" | null>(null);
  const [busy, setBusy] = useState<"connect" | "test" | "disconnect" | null>(null);
  const [editing, setEditing] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [verificationFailed, setVerificationFailed] = useState(false);
  const [connectionView, setConnectionView] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [managementInteraction, setManagementInteraction] = useState({ dirty: false, busy: false });
  const alive = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const operation = useRef(false);
  const contentButton = useRef<HTMLButtonElement>(null);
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
    setLoading(true); setLoadError(null); setErrorCode(null); setNotice(null); setVerificationFailed(false);
    try {
      const result = await requestSiteJson<Snapshot>("/api/sites/wordpress", accountId, request.signal);
      if (!alive.current || request.signal.aborted) return;
      if (result.accountId !== accountId || typeof result.persistence?.ready !== "boolean"
        || (result.connection !== null && !isConnection(result.connection))) throw new Error();
      setSnapshot(result);
      // A retry is a read. Never resubmit the credentials after an unknown result.
      const needsReview = result.connection?.status === "needs_attention" || !result.persistence.ready;
      if (needsReview) setConnectionView(true);
      setFormDirty(false);
      if (result.connection?.id !== previous.current?.id || result.connection?.version !== previous.current?.version) {
        setEditing(false);
        if (!needsReview) {
          setConnectionView(false); focusContent.current = Boolean(previous.current && result.connection);
        }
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

  useEffect(() => {
    if (focusContent.current && !busy && !loading && !connectionView && connection?.status === "connected") {
      (contentButton.current ?? window.document.querySelector<HTMLButtonElement>("[data-wordpress-list] button"))?.focus({ preventScroll: true });
      focusContent.current = false;
    }
  }, [busy, connection, connectionView, loading]);

  const mutate = async (action: "connect" | "test" | "disconnect", credentials?: Credentials) => {
    if (operation.current || managementInteraction.busy || loading || loadError || !snapshot || unconfirmed) return;
    if (action === "connect" && !credentials) return;
    operation.current = true; setBusy(action); setErrorCode(null); setNotice(null);
    const existing = snapshot.connection;
    if (action === "disconnect") {
      const confirmed = await confirmInrcy({ eyebrow: t("title"), title: t("connectionDisconnectTitle"), message: t("connectionDisconnectMessage") + (dirty ? " " + t("sensitiveExitMessage") : ""), confirmLabel: t("connectionDisconnectConfirm"), cancelLabel: t("connectionDisconnectCancel"), variant: "warning" });
      if (!confirmed || !alive.current) { operation.current = false; if (alive.current) setBusy(null); return; }
    }
    controller.current?.abort(); const request = new AbortController(); controller.current = request;
    const body = action === "connect"
      ? { ...credentials, expectedConnectionId: existing?.id ?? null, expectedVersion: existing?.version ?? null }
      : { id: existing?.id, version: existing?.version };
    try {
      if (action === "disconnect") {
        const result = await requestSiteJson<{ ok: true; disconnected: true }>("/api/sites/wordpress", accountId, request.signal, "DELETE", body);
        if (!alive.current || request.signal.aborted) return;
        if (result.disconnected !== true) throw new Error();
        setSnapshot(current => current ? { ...current, connection: null } : current); setNotice("connectionRemoved");
        setConnectionView(false); previous.current = null;
      } else {
        const result = await requestSiteJson<SiteWordPressMutationResult>(action === "test" ? "/api/sites/wordpress/test" : "/api/sites/wordpress", accountId, request.signal, "POST", body);
        if (!alive.current || request.signal.aborted) return;
        if (!isConnection(result.connection)) throw new Error();
        setSnapshot(current => current ? { ...current, connection: result.connection } : current);
        previous.current = result.connection;
        setVerificationFailed(false);
        if (result.connection.status === "connected") {
          setNotice(action === "connect" ? "connectionSaved" : "connectionTested");
          setConnectionView(false); focusContent.current = true;
        } else { setErrorCode(result.connection.lastErrorCode || "SITE_VERIFICATION_FAILED"); setConnectionView(true); }
      }
      setEditing(false); setFormDirty(false);
    } catch (error) {
      if (!alive.current || request.signal.aborted) return;
      const code = siteRequestErrorCode(error);
      setErrorCode(code);
      if (["SITE_REQUEST_FAILED", "SITE_TIMEOUT", "SITE_CONFLICT", "SITE_CONNECTION_CHANGED", "SITE_ACCOUNT_CHANGED", "SITE_NOT_CONNECTED"].includes(code)) setUnconfirmed(true);
      if (action === "test") setVerificationFailed(true);
    } finally { operation.current = false; if (alive.current && !request.signal.aborted) setBusy(null); }
  };

  const checkedAt = connection?.checkedAt && Number.isFinite(Date.parse(connection.checkedAt)) ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(connection.checkedAt)) : t("infrastructureUnknown");
  const ready = !loading && !loadError && snapshot !== null;
  const persistenceBlocked = ready && !snapshot.persistence.ready;
  const showForm = ready && (!connection || editing);
  const showAccess = ready && connection !== null && connectionView && !editing;
  const showPages = ready && connection?.status === "connected" && !connectionView;
  const displayErrorCode = errorCode || (!editing && connection?.status === "needs_attention" ? connection.lastErrorCode || "SITE_VERIFICATION_FAILED" : null);
  const errorKey = unconfirmed ? "wordpressConnectionRecovery" : displayErrorCode ? siteConnectionErrorKey(displayErrorCode) : null;
  const needsAttention = connection?.status !== "connected" || verificationFailed || unconfirmed || persistenceBlocked;
  const locked = Boolean(busy) || persistenceBlocked || unconfirmed;
  const chooseView = async (next: boolean) => {
    if (busy || managementInteraction.busy || next === connectionView) return;
    if (dirty) {
      const confirmed = await confirmInrcy({ title: t("sensitiveExitTitle"), message: t("sensitiveExitMessage"), confirmLabel: t("sensitiveExitConfirm"), cancelLabel: t("sensitiveExitCancel"), variant: "warning" });
      if (!confirmed) return;
    }
    if (!next) {
      setEditing(false); setFormDirty(false); setErrorCode(null); focusContent.current = true;
    }
    setNotice(null);
    setConnectionView(next);
  };

  const retry = <button type="button" className={css.wpButton} disabled={Boolean(busy)} onClick={() => void refresh()}>
    <SmallIcon kind="refresh" />{t("connectionRetry")}
  </button>;
  const feedback = persistenceBlocked || errorKey ? (
    <div className={css.wpNotice} role="alert" id="wordpress-request-error">
      <p>{t(persistenceBlocked ? "connectionErrorStorage" : errorKey!)}</p>
      {persistenceBlocked || unconfirmed ? retry : null}
    </div>
  ) : null;

  const actions = ready && connection ? <header className={css.wpRail} data-wp-rail>
    <div className={css.siteIdentity}>
      <h2 id="wordpress-connection-title" title={connection.siteName || connection.siteUrl}>{connection.siteName || connection.siteUrl}</h2>
      <a href={connection.siteUrl} title={connection.siteUrl} target="_blank" rel="noreferrer">{new URL(connection.siteUrl).hostname}</a>
    </div>
    <span className={css.wpStatus} data-review={needsAttention || undefined}>{t(needsAttention ? "connectionStatusReview" : "connectionStatusConnected")}</span>
    <div className={css.railActions}>
      {connectionView && <button type="button" ref={contentButton} disabled={Boolean(busy) || managementInteraction.busy || needsAttention}
        onClick={() => void chooseView(false)}>{t("workspaceContent")}</button>}
      {!connectionView && <button type="button" aria-label={t("wordpressAccessTitle")} title={t("wordpressAccessTitle")}
        disabled={Boolean(busy) || managementInteraction.busy} onClick={() => void chooseView(true)}><SmallIcon kind="key" /></button>}
      <button type="button" className={css.disconnect} disabled={Boolean(busy) || managementInteraction.busy || unconfirmed}
        onClick={() => void mutate("disconnect")}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 3v9M6 6a9 9 0 1 0 12 0"/></svg>
        {t("wpDisconnect")}
      </button>
    </div>
  </header> : null;

  return <section className={css.panel} aria-labelledby="wordpress-connection-title" data-wordpress-connection data-wp-screen={showPages ? "pages" : showAccess ? "access" : "setup"}>
    {headerHost && actions ? createPortal(actions, headerHost) : actions}
    {!actions && !showForm ? <h2 id="wordpress-connection-title" className={css.srOnly}>{t("wordpressAccessTitle")}</h2> : null}
    {loading && <p className={css.wpEmpty} role="status"><SmallIcon kind="refresh" />{t("connectionLoading")}</p>}
    {loadError && <div className={css.wpEmpty}><p role="alert">{t("connectionLoadError")}</p>{retry}</div>}
    {notice && <p className={css.wpSuccess} role="status"><SmallIcon kind="check" />{t(notice)}</p>}
    {showPages && <>
      {feedback}
      <WordPressManagement key={connection.id + ":" + connection.version} accountId={accountId} connection={connection}
        aiEdits={aiEdits} onAiEditsRefresh={onAiEditsRefresh} onInteractionChange={setManagementInteraction} />
    </>}
    {showAccess && <div className={css.accessView}>
      <div className={css.wpHeading}>
        <span className={css.wpMark} aria-hidden="true" />
        <div><h3>{t("wordpressAccessTitle")}</h3>
          <p>{t("connectUsername")} · <strong>{connection.connectedAs}</strong></p>
          <p>{t("connectionLastChecked")} · {checkedAt}</p>
        </div>
      </div>
      {feedback}
      {!needsAttention && <AccessCounts connection={connection} locale={locale} />}
      <div className={css.accessActions}>
        <button type="button" className={css.wpButton} disabled={locked} aria-busy={busy === "test"} data-primary={needsAttention}
          onClick={() => void mutate("test")}><SmallIcon kind="refresh" />{t(busy === "test" ? "connectionRetesting" : "connectionRetest")}</button>
        <button type="button" className={css.wpButton} disabled={Boolean(busy)} onClick={() => setDetailsOpen(true)}>{t("workspacePermissionDetails")}</button>
        {!needsAttention && <button type="button" className={css.wpButton} data-primary="true" disabled={Boolean(busy)}
          onClick={() => void chooseView(false)}>{t("wordpressAccessPages")}<span aria-hidden="true">→</span></button>}
      </div>
      <div className={css.accessOptions}>
        <button type="button" className={css.wpButton} disabled={locked} onClick={() => {setErrorCode(null); setEditing(true);}}>{t("connectionReplace")}</button>
      </div>
    </div>}
    {showForm && <ConnectionForm replacing={editing} initialUrl={connection?.siteUrl ?? ""} locked={locked} checking={busy === "connect"}
      errorKey={errorKey} feedback={feedback} onConnect={values => void mutate("connect", values)} onDirty={setFormDirty}
      onChange={() => { setErrorCode(null); setNotice(null); }}
      onCancel={() => { setEditing(false); setFormDirty(false); setErrorCode(null); }} />}
    <HelpModal open={detailsOpen} onClose={() => setDetailsOpen(false)} title={t("workspacePermissionDetails")} nativeLayer variant="guide">
      <div className={css.wpDetails}>
        <p>{t("connectionLastChecked")} · {checkedAt}</p>
        <ul className={css.capabilityList}>{CAPABILITIES.map(capability => {
          const available = connection?.capabilities[capability] === true;
          return <li key={capability} data-available={available}>
            {available ? <SmallIcon kind="check" /> : <span aria-hidden="true">—</span>}{t(CAPABILITY_KEYS[capability])}
            {!available && <span className={css.srOnly}> · {t("connectionCapabilityUnavailable")}</span>}
          </li>;
        })}</ul>
        <p>{t("connectionRevokeHint")}</p>
      </div>
    </HelpModal>
  </section>;
}
