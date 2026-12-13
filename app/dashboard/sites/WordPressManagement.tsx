"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { SiteWordPressConnection } from "@/lib/sites/contracts";
import type { SiteCreationAccessState } from "@/lib/sites/creationAccess";
import type { SiteContentKind, SiteContentList, SiteContentDetail, SiteContentAudit, SiteWordPressDocument, SiteWordPressSeoAudit, SiteWordPressChange, SiteChangeResult, SiteApplyResult, SiteHistoryResult, SiteReconcileResult } from "@/lib/sites/workspaceContracts";
import { wordPressImprovementFields } from "@/lib/sites/wordpressImprovementCapabilities";
import { confirmInrcy } from "@/lib/inrcyDialog";
import HelpModal from "../_components/HelpModal";
import SiteEditFeedback from "./SiteEditFeedback";
import { requestSiteJson, siteConnectionErrorKey, siteRequestErrorCode } from "./siteConnectionClient";
import { plainSiteText, sitePreviewDocument } from "./sitePreview";
import css from "./WordPressManagement.module.css";

type Screen = "list" | "detail" | "audit" | "proposal" | "review" | "history";
type Pending = "list" | "detail" | "audit" | "history" | "change" | "proposal" | "apply" | "restore" | "reconcile" | null;
type Props = {
  accountId: string;
  connection: SiteWordPressConnection;
  aiEdits: SiteCreationAccessState["aiEdits"];
  onAiEditsRefresh: () => void;
  onInteractionChange: (value: { dirty: boolean; busy: boolean }) => void;
};
const listRows = 10;
const priority = { fail: 0, warning: 1, unknown: 2, pass: 3 };
const icons = {
  page: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h4",
  post: "M4 5h16v14H4z M7 9h10 M7 12h4 M7 15h4 M14 12h3v3h-3z",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0z M16 16l5 5",
  back: "M19 12H5m7-7-7 7 7 7",
  next: "M9 5l7 7-7 7",
  clear: "M6 6l12 12M6 18 18 6",
  spark: "M10 3c0 6-2 9-8 9 6 0 8 3 8 9 0-6 2-9 8-9-6 0-8-3-8-9z M19 2v6 M16 5h6",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6 M12 7v5l3 2",
  send: "M3 10l18-7-7 18-3-8z M11 13 21 3",
  link: "M14 4h6v6 M20 4l-9 9 M17 14v5H5V7h5",
};
function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" focusable="false" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

function previewHtml(document: SiteWordPressDocument, change: SiteWordPressChange | null, after: boolean, field: "title" | "excerpt" | "content") {
  const original = change?.before[field] ?? document[field].raw ?? document[field].rendered;
  const value = after ? change?.patch[field] ?? original : original;
  return field === "title" ? `<h1>${plainSiteText(value).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</h1>` : value;
}
function canApplyAfterReview(change: SiteWordPressChange, document: SiteWordPressDocument): boolean {
  if (change.baseRevision !== document.revision || change.contentId !== document.id || change.kind !== document.kind) return false;
  if (change.status === "proposed") return true;
  // A failed preflight preserves the paid edit. Keeping the current version after
  // an uncertain write also records a failure, but must never re-enable sending.
  return change.status === "failed" && change.source === "ai" && change.restoredFromId === null
    && change.afterRevision === null && Boolean(change.lastErrorCode) && change.lastErrorCode !== "SITE_RECONCILIATION_REQUIRED";
}

function confirmedEdit({ change, document }: SiteApplyResult | SiteReconcileResult, expected: SiteWordPressChange, restore = false): boolean {
  const patch = restore ? expected.before : expected.patch;
  return change.status === "applied" && (restore ? change.restoredFromId === expected.id : change.id === expected.id)
    && expected.contentId === document.id && expected.kind === document.kind && change.contentId === document.id && change.kind === document.kind
    && expected.changedFields.length > 0 && change.changedFields.length === expected.changedFields.length && expected.changedFields.every(field =>
      change.changedFields.includes(field) && typeof patch[field] === "string" && patch[field] === change.patch[field]
        && !document[field].rawTruncated && document[field].raw === patch[field]);
}

function manualEditorLink(connection: SiteWordPressConnection, contentId: number) {
  if (!Number.isSafeInteger(contentId) || contentId <= 0) return null;
  try {
    const url = new URL(connection.siteUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    url.pathname = url.pathname.replace(/\/+$/, "") + "/wp-admin/post.php";
    url.search = new URLSearchParams({ post: String(contentId), action: "edit" }).toString();
    return url.href;
  } catch { return null; }
}

export default function WordPressManagement({ accountId, connection, aiEdits, onAiEditsRefresh, onInteractionChange }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale();
  const [searchText, setSearchText] = useState(""), [searchQuery, setSearchQuery] = useState("");
  const [readField, setReadField] = useState<"title" | "excerpt" | "content">("content");
  const [kind, setKind] = useState<SiteContentKind>("pages"), [screen, setScreen] = useState<Screen>("list");
  const [list, setList] = useState<SiteContentList | null>(null), [page, setPage] = useState(1);
  const [document, setDocument] = useState<SiteWordPressDocument | null>(null);
  const [audit, setAudit] = useState<SiteWordPressSeoAudit | null>(null);
  const [change, setChange] = useState<SiteWordPressChange | null>(null);
  const [history, setHistory] = useState<SiteHistoryResult | null>(null), [historyPage, setHistoryPage] = useState(1);
  const [instruction, setInstruction] = useState(""), [reviewed, setReviewed] = useState(false);
  const [after, setAfter] = useState(true), [previewField, setPreviewField] = useState<"title" | "excerpt" | "content">("content");
  const [previewCurrent, setPreviewCurrent] = useState(false), [verifiedRevision, setVerifiedRevision] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null), [confirming, setConfirming] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<{ run: () => void; history: boolean } | null>(null);
  const [quotaUpdate, setQuotaUpdate] = useState<{ snapshot: Props["aiEdits"]; remaining: number } | null>(null);
  const remaining = quotaUpdate && aiEdits === quotaUpdate.snapshot ? quotaUpdate.remaining : aiEdits?.remaining;
  const unlimited = aiEdits?.unlimited === true;
  const canGenerate = unlimited || typeof remaining === "number" && remaining > 0;
  const alive = useRef(true), controller = useRef<AbortController | null>(null), sequence = useRef(0), mutating = useRef(false), approvalPending = useRef(false);
  const dirty = screen === "proposal" && Boolean(instruction.trim()), busy = ["proposal", "apply", "restore", "reconcile"].includes(pending || "") || confirming;
  const context = useMemo(() => ({ connectionId: connection.id, connectionVersion: connection.version }), [connection.id, connection.version]);
  const query = useCallback((values: Record<string, string | number>) => new URLSearchParams(Object.entries({ ...context, ...values }).map(([key, value]) => [key, String(value)])).toString(), [context]);

  useEffect(() => { onInteractionChange({ dirty, busy }); }, [busy, dirty, onInteractionChange]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); onInteractionChange({ dirty: false, busy: false }); }; }, [onInteractionChange]);

  const perform = useCallback(async <T,>(path: string, operation: Exclude<Pending, null>, commit: (value: T) => void, body?: unknown, recoverHistory?: () => void): Promise<T | undefined> => {
    controller.current?.abort(); const request = new AbortController(); controller.current = request; const revision = ++sequence.current;
    mutating.current = ["proposal", "apply", "restore", "reconcile"].includes(operation); setPending(operation); setErrorCode(null); setNotice(null); setRecovery(null);
    try {
      const result = await requestSiteJson<T>(path, accountId, request.signal, body === undefined ? "GET" : "POST", body);
      if (alive.current && !request.signal.aborted && revision === sequence.current) { commit(result); return result; }
    } catch (error) {
      if (alive.current && !request.signal.aborted && revision === sequence.current) {
        const code = siteRequestErrorCode(error);
        setErrorCode(code);
        if (code === "SITE_AI_EDITS_EXHAUSTED") setQuotaUpdate({ snapshot: aiEdits, remaining: 0 });
        if (body === undefined) setRecovery({ run: () => void perform(path, operation, commit), history: false });
        else if (recoverHistory && (["apply", "restore"].includes(operation) || ["SITE_REQUEST_FAILED", "SITE_TIMEOUT", "SITE_RECONCILIATION_REQUIRED", "SITE_CHANGE_STATE_CONFLICT", "SITE_CONTENT_CHANGED"].includes(code))) {
          setReviewed(false);
          if (operation === "apply" || operation === "restore") { setChange(null); setScreen("detail"); }
          setRecovery({ run: recoverHistory, history: true });
        }
      }
    }
    finally { if (alive.current && revision === sequence.current) { mutating.current = false; setPending(null); } }
  }, [accountId, aiEdits]);

  const loadList = useCallback((requestedPage: number) => perform<SiteContentList>(`/api/sites/wordpress/content?${query({ kind, page: requestedPage, perPage: listRows, ...(searchQuery ? { search: searchQuery } : {}) })}`, "list", setList), [kind, searchQuery, perform, query]);
  useEffect(() => { if (screen === "list") void loadList(page); }, [loadList, page, screen]);

  const guard = async (action: () => void) => {
    if (mutating.current || approvalPending.current) return;
    approvalPending.current = true;
    try {
      if (dirty) { setConfirming(true); if (!await confirmInrcy({ title: t("sensitiveExitTitle"), message: t("workspaceUnsavedInstruction"), confirmLabel: t("sensitiveExitConfirm"), cancelLabel: t("sensitiveExitCancel"), variant: "warning" })) return; }
      if (!alive.current) return; setInstruction(""); action();
    } finally { approvalPending.current = false; if (alive.current) setConfirming(false); }
  };
  const openDocument = (id: number) => void guard(() => {
    setReadField("content"); setScreen("detail"); setDocument(null); setAudit(null); setChange(null); setReviewed(false); setVerifiedRevision(null); setPreviewCurrent(false);
    void perform<SiteContentDetail>(`/api/sites/wordpress/content/${kind}/${id}?${query({})}`, "detail", result => setDocument(result.document));
  });
  const openScreen = (next: Screen) => void guard(() => {
    // A late history or detail response must not reopen an abandoned view.
    controller.current?.abort(); sequence.current++; setPending(null); setRecovery(null);
    setReviewed(false); setScreen(next); setErrorCode(null); setNotice(null);
    if (!document) return;
    if (next === "audit") { setAudit(null); void perform<SiteContentAudit>(`/api/sites/wordpress/content/${kind}/${document.id}/audit?${query({})}`, "audit", result => setAudit(result.audit)); }
    if (next === "history") loadHistory(1);
  });
  const loadHistory = (requestedPage: number) => {
    if (!document) return; setHistoryPage(requestedPage); setHistory(null);
    void perform<SiteHistoryResult>(`/api/sites/wordpress/history?${query({ kind, contentId: document.id, page: requestedPage })}`, "history", setHistory);
  };
  const recoverHistory = () => { setScreen("history"); loadHistory(1); };
  const improvementFields = document ? wordPressImprovementFields(document) : [];
  const canImprove = improvementFields.length > 0;
  const prepareReview = (result: SiteChangeResult) => {
    const target = result.change;
    setChange(target);
    setPreviewField(target.changedFields.includes("content") ? "content" : target.changedFields[0] || "title");
    setInstruction(""); setReviewed(false); setVerifiedRevision(null); setPreviewCurrent(false); setAfter(true); setScreen("review");
  };
  const generate = async (objective: "content" | "seo") => {
    const seo = objective === "seo";
    const request = seo ? t("wordpressSeoInstruction") : instruction.trim();
    if (!document || !request || !canImprove || !canGenerate || mutating.current || approvalPending.current || recovery?.history) return;
    if (seo && (!audit || audit.contentRevision !== document.revision)) return;
    const prepared = await perform<SiteChangeResult>("/api/sites/wordpress/proposals", "proposal", prepareReview, {
      ...context, kind, contentId: document.id, revision: document.revision,
      mode: "ai", instruction: request, locale, ...(seo ? { objective: "seo" } : {}),
    }, recoverHistory);
    if (!alive.current) return;
    if (prepared?.change.status === "proposed" && !unlimited && remaining !== undefined) {
      setQuotaUpdate({ snapshot: aiEdits, remaining: Math.max(0, remaining - 1) });
    }
    onAiEditsRefresh();
  };
  const openChange = (id: string) => {
    void perform<SiteChangeResult>(`/api/sites/wordpress/changes/${encodeURIComponent(id)}?${query({})}`, "change", prepareReview);
  };
  const publishLabel = document?.status === "publish" ? "wordpressPublish" : document?.status === "draft" ? "wordpressSaveDraft" : "wordpressUpdate";
  const updateDocument = (next: SiteWordPressDocument) => {
    setDocument(next); setAudit(null); setReviewed(false);
    setList(current => current?.kind === next.kind ? { ...current, items: current.items.map(item => item.id === next.id
      ? { ...item, title: next.title.raw ?? next.title.rendered, status: next.status, modifiedAt: next.modifiedAt } : item) } : current);
  };
  const apply = async (restore = false) => {
    const target = change;
    if (!document || !target || target.kind !== kind || target.contentId !== document.id || approvalPending.current || mutating.current || recovery?.history) return;
    if (!target.changedFields.length || target.changedFields.some(field => !document.editableFields.includes(field))) return;
    if (restore ? target.status !== "applied" : !reviewed || !canApplyAfterReview(target, document)) return;
    approvalPending.current = true; setConfirming(true);
    try {
      const published = document.status !== "draft" || target.requiresPublishedConfirmation;
      if (restore || published) {
        const confirmed = await confirmInrcy({ title: t(restore ? "workspaceRestoreTitle" : "workspacePublishedTitle"), message: t(restore ? "workspaceRestoreMessage" : "workspacePublishedMessage"), confirmLabel: t(restore ? "workspaceRestore" : publishLabel), cancelLabel: t("workspaceCancel"), variant: "warning" });
        if (!confirmed || !alive.current) { if (alive.current) setReviewed(false); return; }
      }
      await perform<SiteApplyResult>(`/api/sites/wordpress/changes/${encodeURIComponent(target.id)}/${restore ? "restore" : "apply"}`, restore ? "restore" : "apply", result => {
        setChange(result.change); updateDocument(result.document); setVerifiedRevision(null); setPreviewCurrent(false);
        if (confirmedEdit(result, target, restore)) setNotice(restore ? "workspaceRestored" : "workspaceApplied");
        else { setErrorCode(result.change.lastErrorCode || "SITE_RECONCILIATION_REQUIRED"); setRecovery({ run: recoverHistory, history: true }); }
      }, { ...context, version: target.version, confirmPublished: published }, recoverHistory);
    } finally { approvalPending.current = false; if (alive.current) setConfirming(false); }
  };
  const reconcile = async (acceptCurrent = false) => {
    if (!document || !change || approvalPending.current || mutating.current) return;
    if (!["applying", "reconcile_required"].includes(change.status)) return;
    if (acceptCurrent && (!reviewed || verifiedRevision !== document.revision)) return;
    approvalPending.current = true; setConfirming(true);
    try {
      if (acceptCurrent && !await confirmInrcy({ title: t("workspaceKeepCurrentTitle"), message: t("workspaceKeepCurrentMessage"), confirmLabel: t("workspaceKeepCurrent"), cancelLabel: t("workspaceCancel"), variant: "warning" })) return;
      if (!alive.current) return;
      await perform<SiteReconcileResult>(`/api/sites/wordpress/changes/${encodeURIComponent(change.id)}/reconcile`, "reconcile", result => {
        setChange(result.change); updateDocument(result.document);
        if (confirmedEdit(result, change)) { setVerifiedRevision(null); setPreviewCurrent(false); setNotice("workspaceVerified"); }
        else if (result.change.status === "applied") { setVerifiedRevision(null); setPreviewCurrent(true); setErrorCode("SITE_CONTENT_CHANGED"); setRecovery({ run: recoverHistory, history: true }); }
        else if (result.change.status === "reconcile_required") { setVerifiedRevision(result.document.revision); setPreviewCurrent(true); }
        else { setVerifiedRevision(null); setPreviewCurrent(true); setNotice("workspaceCurrentKept"); }
      }, { ...context, version: change.version, ...(acceptCurrent ? { acceptCurrentRevision: verifiedRevision } : {}) }, recoverHistory);
    } finally { approvalPending.current = false; if (alive.current) setConfirming(false); }
  };
  const fieldNames = new Intl.ListFormat(locale, { type: "conjunction" })
    .format(improvementFields.map(field => t(`workspaceField_${field}`)));
  const capabilityHint = document && <p className={css.compactHint} id="wordpress-capabilities">
    {canImprove ? t("wordpressAvailableFields", { fields: fieldNames }) : t("wordpressNoFields")}{" "}
    {document.editor.kind === "elementor" || document.editor.kind === "unknown" ? t("wordpressProtectedBody") + " " : null}
    {t("wordpressFieldLimits")}
  </p>;
  const unsupportedChange = Boolean(change && document && change.changedFields.some(field => !document.editableFields.includes(field)));
  const currentPreview = useMemo(() => document && (screen === "detail" || screen === "proposal")
    ? sitePreviewDocument(document[readField].rendered, document.siteUrl) : "", [document, readField, screen]);
  const comparison = useMemo(() => {
    if (!document || !change || screen !== "review") return null;
    return {
      before: sitePreviewDocument(previewHtml(document, change, false, previewField), document.siteUrl),
      after: sitePreviewDocument(previewHtml(document, change, true, previewField), document.siteUrl),
      current: previewCurrent ? sitePreviewDocument(document[previewField].rendered, document.siteUrl) : "",
    };
  }, [change, document, previewCurrent, previewField, screen]);
  const title = document ? plainSiteText(document.title.raw ?? document.title.rendered) || t("workspaceUntitled") : "";
  const displayedList = list?.page === page && list.kind === kind && list.perPage === listRows ? list : null;
  const errorKey = errorCode === "SITE_AI_EDITS_EXHAUSTED" ? (unlimited ? "workspaceErrorQuota" : "siteEditsExhausted") : errorCode ? siteConnectionErrorKey(errorCode) : null;
  const date = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat(locale, { dateStyle: "short" }).format(new Date(value)) : "—";
  const status = (value: string) => t(({ publish: "workspacePublished", draft: "workspaceDraft", private: "workspacePrivate", pending: "workspacePending", future: "workspaceScheduled" } as Record<string, string>)[value] || "workspaceOtherStatus");
  const manualHref = document && screen !== "list" ? manualEditorLink(connection, document.id) : null;
  const seoOutdated = Boolean(audit && document && audit.contentRevision !== document.revision);
  const reviewOutdated = Boolean(document && change && ["proposed", "failed"].includes(change.status) && change.baseRevision !== document.revision);
  const loading = pending && !busy ? <p className={css.loading} role="status">{t("workspaceLoading")}</p> : null;
  const cost = !unlimited && <span className={css.cost}>{t("siteEditCreditCost")}</span>;
  const library = (nextKind: SiteContentKind, nextPage: number, search: string) => void guard(() => {
    controller.current?.abort(); sequence.current++;
    setPending(null); setRecovery(null); setErrorCode(null); setNotice(null);
    setScreen("list"); setDocument(null); setChange(null); setReviewed(false);
    setKind(nextKind); setPage(nextPage); setSearchText(search); setSearchQuery(search);
    if (kind !== nextKind || page !== nextPage || search !== searchQuery) setList(null);
    else if (screen === "list") void loadList(nextPage);
  });
  const reader = document && <div className={css.reader}>
    <div className={css.fieldBar} role="group" aria-label={t("workspacePreviewCurrent")}>
      {(["content", "excerpt", "title"] as const).map(field =>
        <button type="button" key={field} aria-pressed={field === readField} onClick={() => setReadField(field)}>{t(`workspaceField_${field}`)}</button>)}
      <span>{document.editor.kind === "classic" ? t("workspaceClassic") : document.editor.kind === "unknown" ? t("workspaceUnknownEditor") : document.editor.kind === "elementor" ? "Elementor" : "Gutenberg"}</span>
    </div>
    <iframe title={t("workspacePreviewCurrent")} sandbox="" referrerPolicy="no-referrer" srcDoc={currentPreview} />
    <p className={css.compactHint}>{t("workspacePreviewHint")}</p>
  </div>;

  return <section className={css.workspace} data-wordpress-management data-view={screen}>
    <div className={css.editAccess}>
      <div role="status">
        {unlimited ? <strong>{t("siteCreditsUnlimited")}</strong> : aiEdits && remaining !== undefined ? <>
          <strong>{t("siteEditsRemaining", { remaining, total: aiEdits.limit })}</strong>
          {aiEdits.nextEligibleAt ? <span>{t("siteEditsRecharge", { date: date(aiEdits.nextEligibleAt) })}</span> : null}
          {remaining === 0 && !errorKey ? <span>{t("siteEditsExhausted")}</span> : null}
        </> : <span>{t("workspaceErrorQuota")}</span>}
      </div>
      {manualHref ? <a href={manualHref} target="_blank" rel="noopener noreferrer">{t("siteEditManual")} <Icon name="link" /></a> : null}
    </div>
    {errorKey ? <div className={css.workspaceAlert} role="alert">
      <span>{t(errorKey)}{recovery?.history ? " " + t("wordpressRecoveryHistory") : ""}</span>
      <button type="button" onClick={() => setDetails(errorKey)}>{t("workspaceDetails")}</button>
      {recovery ? <button type="button" disabled={busy} onClick={recovery.run}>{t(recovery.history ? "workspaceHistory" : "connectionRetry")}</button> : null}
    </div> : null}
    {pending === "apply" || pending === "restore" || pending === "reconcile" ? <SiteEditFeedback location="wordpress" status="working" /> : null}
    {notice === "workspaceApplied" || notice === "workspaceRestored" || notice === "workspaceVerified" ? <SiteEditFeedback location="wordpress" status="verified" /> : notice ? <p className={css.workspaceAlert} role="status">{t(notice)}</p> : null}

    <div className={css.panes} data-selected={screen !== "list"}>
      <div className={css.library}>
        <div className={css.libraryToolbar}>
          <div className={css.kindTabs}>
            {(["pages", "posts"] as const).map(item =>
              <button key={item} type="button" aria-pressed={kind === item} disabled={busy} onClick={() => item !== kind && library(item, 1, "")}>
                <Icon name={item === "pages" ? "page" : "post"} />{t(`workspace_${item}`)}
              </button>)}
          </div>
          <form className={css.search} role="search" onSubmit={event => { event.preventDefault(); library(kind, 1, searchText.replace(/\p{C}/gu, "").trim()); }}>
            <input type="search" aria-label={t("wordpressSearch")} placeholder={t("wordpressSearch")} maxLength={100} value={searchText}
              disabled={busy} onChange={event => setSearchText(event.target.value)} />
            {searchText || searchQuery ? <button type="button" disabled={busy} aria-label={t("wordpressClearSearch")} onClick={() => library(kind, 1, "")}><Icon name="clear" /></button> : null}
            <button type="submit" disabled={busy || pending === "list"} aria-label={t("wordpressSearch")}><Icon name="search" /></button>
          </form>
        </div>
        {screen === "list" ? <h3>{t("wordpressChooseContent")}</h3> : null}
        <div className={css.list} key={JSON.stringify([kind, page, searchQuery])} data-wordpress-list>
          {screen === "list" && loading}
          {!pending && displayedList && !displayedList.items.length ? <p className={css.workspaceEmpty}>{t("workspaceNoContent")}</p> : null}
          {displayedList?.items.map(item => {
            const name = plainSiteText(item.title) || t("workspaceUntitled");
            return <button type="button" key={item.id} className={css.listItem} onClick={() => openDocument(item.id)} disabled={busy}
              aria-current={screen !== "list" && item.id === document?.id ? "page" : undefined}>
              <span className={css.contentIcon}><Icon name={kind === "pages" ? "page" : "post"} /></span>
              <span className={css.itemIdentity}><strong title={name}>{name}</strong><small>/{item.slug}</small></span>
              <span className={css.itemStatus} data-status={item.status}>{status(item.status)}</span>
              <time>{date(item.modifiedAt)}</time><Icon name="next" />
            </button>;
          })}
        </div>
        <footer className={css.pager}>
          <span>{t("workspacePage")} {page}{displayedList?.totalPages ? ` / ${displayedList.totalPages}` : ""}</span>
          <div>
            <button type="button" aria-label={t("workspacePrevious")} disabled={busy || Boolean(pending) || page <= 1} onClick={() => library(kind, page - 1, searchQuery)}><Icon name="back" /></button>
            <button type="button" aria-label={t("workspaceNext")} disabled={busy || Boolean(pending) || !displayedList?.nextPage} onClick={() => library(kind, displayedList?.nextPage || page, searchQuery)}><Icon name="next" /></button>
          </div>
        </footer>
      </div>
      {screen !== "list" ? <div className={css.editor}>
        <header className={css.toolbar}>
          <button type="button" aria-label={t("workspaceBack")} disabled={busy} onClick={() => openScreen("list")}><Icon name="back" /></button>
          <h3 title={title}>{title || t("workspaceLoading")}</h3>
          {document ? <span className={css.itemStatus} data-status={document.status}>{status(document.status)}</span> : null}
        </header>
        {document ? <div className={css.tools} role="group" aria-label={t("workspaceView")}>
          <button type="button" aria-pressed={screen === "detail"} disabled={busy} onClick={() => screen !== "detail" && openScreen("detail")}>{t("workspaceDetail")}</button>
          <button type="button" aria-pressed={screen === "proposal"} disabled={busy || !canImprove || !canGenerate} aria-describedby={screen === "detail" || screen === "proposal" ? "wordpress-capabilities" : undefined}
            onClick={() => screen !== "proposal" && openScreen("proposal")}><Icon name="spark" />{t("wordpressEditContent")}</button>
          <button type="button" aria-pressed={screen === "audit"} disabled={busy} onClick={() => screen !== "audit" && openScreen("audit")}><Icon name="search" />{t("workspaceAudit")}</button>
          <button type="button" aria-pressed={screen === "history"} disabled={busy} onClick={() => screen !== "history" && openScreen("history")}><Icon name="history" />{t("workspaceHistory")}</button>
          {change ? <button type="button" aria-pressed={screen === "review"} disabled={busy} onClick={() => screen !== "review" && openScreen("review")}>{t("workspaceReview")}</button> : null}
        </div> : null}
        {loading}
        {document && screen === "detail" ? <div className={css.previewView}>
          {reader}
          {capabilityHint}
        </div> : null}
        {document && screen === "proposal" ? <div className={css.proposalView}>
          {reader}
          <div className={css.composer}>
            <div className={css.composerBody}>
              <label htmlFor="wordpress-ai-instruction">{t("workspaceInstruction")}</label>
              <textarea id="wordpress-ai-instruction" aria-describedby="wordpress-capabilities wordpress-request-help" value={instruction}
                maxLength={2000} onChange={event => setInstruction(event.target.value)} placeholder={t("workspaceInstructionPlaceholder")} disabled={busy || !canImprove} />
              {capabilityHint}
              {document.editor.kind === "gutenberg" && improvementFields.includes("content") ? <p className={css.compactHint}>{t("wordpressGutenbergAlign")}</p> : null}
              <p className={css.compactHint} id="wordpress-request-help">{t("wordpressReviewFlow")}</p>
            </div>
            <footer className={css.actions}>
              {cost}
              <button type="button" className={css.ctaButton} disabled={busy || Boolean(recovery?.history) || !instruction.trim() || !canImprove || !canGenerate} onClick={() => void generate("content")}>
                <Icon name="spark" />{t(pending === "proposal" ? "workspaceGenerating" : "workspaceGenerate")}
              </button>
            </footer>
          </div>
        </div> : null}
        {document && screen === "audit" ? <div className={css.auditView}>{audit ? <>
          <div className={css.auditSummary}>
            <strong>{audit.score === null ? "—" : `${audit.score}/100`}</strong>
            <span>{t("workspaceIndicativeScore")} · {audit.coverage.known}/{audit.coverage.total}</span>
            <button type="button" onClick={() => setDetails("workspaceAuditLimits")}>{t("workspaceDetails")}</button>
          </div>
          <div className={css.findings} data-wordpress-findings>
            {[...audit.findings].sort((a, b) => priority[a.status] - priority[b.status]).map(finding => <article key={finding.code} className={css.finding} data-status={finding.status}>
              <div><strong>{t(`auditTitle_${finding.code}`)}</strong><span>{t(`auditStatus_${finding.status}`)}</span></div>
              <p>{t(`auditAdvice_${finding.code}`)}</p>
            </article>)}
          </div>
          <footer className={css.actions}>
            <div className={css.compactHint}>
              {seoOutdated ? t("workspaceErrorChanged") : canImprove ? t("wordpressSeoHint") : t("wordpressNoFields")}
              {canImprove && !seoOutdated && cost}
            </div>
            <button type="button" className={css.ctaButton} disabled={busy || Boolean(recovery?.history) || !canImprove || !canGenerate || seoOutdated}
              onClick={() => void generate("seo")}><Icon name="spark" />{t(pending === "proposal" ? "workspaceGenerating" : "wordpressImproveSeo")}</button>
          </footer>
        </> : !pending ? <p className={css.workspaceEmpty}>{t("workspaceAuditUnavailable")}</p> : null}</div> : null}

        {document && screen === "review" && change && comparison ? <div className={css.reviewView}>
          <div className={css.previewControls}>
            <div className={css.fieldBar} role="group" aria-label={t("workspaceField")}>
              {change.changedFields.map(field => <button key={field} type="button" aria-pressed={field === previewField} onClick={() => setPreviewField(field)}>{t(`workspaceField_${field}`)}</button>)}
            </div>
            {change.summary && <span className={css.changeSummary} title={change.summary}>{change.summary}</span>}
            <span className={css.itemStatus} data-status={change.status}>{t(`changeState_${change.status}`)}</span>
          </div>
          <div className={css.compare} data-paired={!verifiedRevision && !previewCurrent}>
            <div className={css.compareSwitch}>
              <button type="button" aria-pressed={!after && !previewCurrent} onClick={() => { setAfter(false); setPreviewCurrent(false); }}>{t("workspaceBefore")}</button>
              <button type="button" aria-pressed={after && !previewCurrent} onClick={() => { setAfter(true); setPreviewCurrent(false); }}>{t("workspaceAfter")}</button>
              {verifiedRevision || previewCurrent ? <button type="button" aria-pressed={previewCurrent} onClick={() => setPreviewCurrent(true)}>{t("workspaceCurrent")}</button> : null}
            </div>
            {previewCurrent ? <div className={css.snapshot}>
              <iframe title={t("workspacePreviewLive")} sandbox="" referrerPolicy="no-referrer" srcDoc={comparison.current} />
            </div> : <>
              <div className={css.snapshot} data-hidden={after}>
                <span>{t("workspaceBefore")}</span><iframe title={t("workspacePreviewBefore")} sandbox="" referrerPolicy="no-referrer" srcDoc={comparison.before} />
              </div>
              <div className={css.snapshot} data-hidden={!after}>
                <span>{t("workspaceAfter")}</span><iframe title={t("workspacePreviewAfter")} sandbox="" referrerPolicy="no-referrer" srcDoc={comparison.after} />
              </div>
            </>}
          </div>
          {unsupportedChange ? <p className={css.compactHint}>{t("workspaceEditorProtected")}</p> : null}
          <footer className={css.actions}>
            {reviewOutdated ? <p>{t("workspaceErrorChanged")}</p>
              : canApplyAfterReview(change, document) ? <>
                <label><input type="checkbox" checked={reviewed} disabled={busy || unsupportedChange || Boolean(recovery?.history)} onChange={event => setReviewed(event.target.checked)} />{t("workspaceReviewed")}</label>
                <button type="button" className={css.ctaButton} disabled={!reviewed || busy || Boolean(recovery?.history) || unsupportedChange} onClick={() => void apply()}>
                  <Icon name="send" />{t(pending === "apply" ? "workspaceApplying" : publishLabel)}
                </button>
              </> : change.status === "applied" ? <button type="button" disabled={busy || Boolean(recovery?.history) || unsupportedChange} onClick={() => void apply(true)}>
                {t(pending === "restore" ? "workspaceRestoring" : "workspaceRestore")}
              </button> : ["applying", "reconcile_required"].includes(change.status) ? <>
                {verifiedRevision ? <label><input type="checkbox" checked={reviewed} disabled={busy} onChange={event => setReviewed(event.target.checked)} />{t("workspaceCurrentReviewed")}</label> : <p>{t("workspaceVerifyHint")}</p>}
                <button type="button" disabled={busy || Boolean(verifiedRevision) && !reviewed} onClick={() => void reconcile(Boolean(verifiedRevision))}>
                  {t(pending === "reconcile" ? "workspaceVerifying" : verifiedRevision ? "workspaceKeepCurrent" : "workspaceVerify")}
                </button>
              </> : <p>{t(`changeState_${change.status}`)}</p>}
          </footer>
        </div> : null}

        {document && screen === "history" ? <div className={css.historyView}>
          <div className={css.list} key={historyPage}>
            {!pending && history && !history.items.length ? <p className={css.workspaceEmpty}>{t("workspaceNoHistory")}</p> : null}
            {history?.items.map(item => <button type="button" className={css.listItem} key={item.id} disabled={busy} onClick={() => openChange(item.id)}>
              <span className={css.itemIdentity}><strong title={item.summary || item.contentTitle}>{item.summary || item.contentTitle}</strong><small>{date(item.createdAt)}</small></span>
              <span className={css.itemStatus} data-status={item.status}>{t(`changeState_${item.status}`)}</span><Icon name="next" />
            </button>)}
          </div>
          <footer className={css.pager}>
            <span>{t("workspacePage")} {historyPage}</span>
            <div>
              <button type="button" disabled={Boolean(pending) || historyPage <= 1} onClick={() => loadHistory(historyPage - 1)}>{t("workspacePrevious")}</button>
              <button type="button" disabled={Boolean(pending) || !history?.hasMore} onClick={() => loadHistory(historyPage + 1)}>{t("workspaceNext")}</button>
            </div>
          </footer>
        </div> : null}
      </div> : null}
    </div>
    <HelpModal open={Boolean(details)} onClose={() => setDetails(null)} title={t("workspaceDetails")} nativeLayer variant="guide">
      <p className={css.modalContent}>{details ? t(details) : null}</p>
    </HelpModal>
  </section>;
}
