"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
const subscribeViewport = (notify: () => void) => { window.addEventListener("resize", notify); return () => window.removeEventListener("resize", notify); };
const getRows = () => window.innerHeight <= 520 ? 1 : window.innerWidth <= 640 ? 3 : 6;
const defaultRows = () => 6;

function previewHtml(document: SiteWordPressDocument, change: SiteWordPressChange | null, after: boolean, field: "title" | "excerpt" | "content") {
  const original = change?.before[field] ?? document[field].raw ?? document[field].rendered;
  const value = after ? change?.patch[field] ?? original : original;
  return field === "title" ? `<h1>${plainSiteText(value).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</h1>` : value;
}
function canApplyAfterReview(change: SiteWordPressChange, document: SiteWordPressDocument): boolean {
  if (change.status === "proposed") return true;
  // A failed preflight preserves the paid edit. Keeping the current version after
  // an uncertain write also records a failure, but must never re-enable sending.
  return change.status === "failed" && change.source === "ai" && change.restoredFromId === null
    && change.afterRevision === null && Boolean(change.lastErrorCode) && change.lastErrorCode !== "SITE_RECONCILIATION_REQUIRED"
    && change.kind === document.kind && change.contentId === document.id && change.baseRevision === document.revision;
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
  const rows = useSyncExternalStore(subscribeViewport, getRows, defaultRows);
  const listRows = rows === 3 ? 6 : rows;
  const [kind, setKind] = useState<SiteContentKind>("pages"), [screen, setScreen] = useState<Screen>("list");
  const [list, setList] = useState<SiteContentList | null>(null), [page, setPage] = useState(1);
  const [document, setDocument] = useState<SiteWordPressDocument | null>(null);
  const [audit, setAudit] = useState<SiteWordPressSeoAudit | null>(null), [auditPage, setAuditPage] = useState(0);
  const [change, setChange] = useState<SiteWordPressChange | null>(null);
  const [history, setHistory] = useState<SiteHistoryResult | null>(null), [historyPage, setHistoryPage] = useState(1), [historyOffset, setHistoryOffset] = useState(0);
  const [instruction, setInstruction] = useState(""), [reviewed, setReviewed] = useState(false);
  const [after, setAfter] = useState(true), [previewField, setPreviewField] = useState<"title" | "excerpt" | "content">("content");
  const [previewCurrent, setPreviewCurrent] = useState(false), [verifiedRevision, setVerifiedRevision] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null), [confirming, setConfirming] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<{ run: () => void; history: boolean } | null>(null);
  const [direct, setDirect] = useState(false);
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
        else if (recoverHistory && (operation === "apply" || ["SITE_REQUEST_FAILED", "SITE_TIMEOUT", "SITE_RECONCILIATION_REQUIRED", "SITE_CHANGE_STATE_CONFLICT", "SITE_CONTENT_CHANGED"].includes(code))) {
          setReviewed(false);
          setRecovery({ run: recoverHistory, history: true });
        }
      }
    }
    finally { if (alive.current && revision === sequence.current) { mutating.current = false; setPending(null); } }
  }, [accountId, aiEdits]);

  const loadList = useCallback((requestedPage: number) => perform<SiteContentList>(`/api/sites/wordpress/content?${query({ kind, page: requestedPage, perPage: listRows })}`, "list", setList), [kind, listRows, perform, query]);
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
    setScreen("detail"); setDocument(null); setAudit(null); setChange(null); setReviewed(false); setVerifiedRevision(null); setPreviewCurrent(false);
    void perform<SiteContentDetail>(`/api/sites/wordpress/content/${kind}/${id}?${query({})}`, "detail", result => setDocument(result.document));
  });
  const openScreen = (next: Screen) => void guard(() => {
    // A late history or detail response must not reopen an abandoned view.
    controller.current?.abort(); sequence.current++; setPending(null); setRecovery(null);
    setScreen(next); setErrorCode(null); setNotice(null);
    if (!document) return;
    if (next === "audit") { setAuditPage(0); void perform<SiteContentAudit>(`/api/sites/wordpress/content/${kind}/${document.id}/audit?${query({})}`, "audit", result => setAudit(result.audit)); }
    if (next === "history") loadHistory(1);
  });
  const loadHistory = (requestedPage: number) => {
    if (!document) return; setHistoryPage(requestedPage); setHistoryOffset(0); setHistory(null);
    void perform<SiteHistoryResult>(`/api/sites/wordpress/history?${query({ kind, contentId: document.id, page: requestedPage })}`, "history", setHistory);
  };
  const recoverHistory = () => { setScreen("history"); loadHistory(1); };
  const improvementFields = document ? wordPressImprovementFields(document) : [];
  const canImprove = improvementFields.length > 0;
  const generate = async (applyImmediately: boolean) => {
    if (!document || !instruction.trim() || !canImprove || !canGenerate || mutating.current || recovery?.history) return;
    setDirect(applyImmediately);
    try {
      const prepared = await perform<SiteChangeResult>("/api/sites/wordpress/proposals", "proposal", result => { setChange(result.change); setPreviewField(result.change.changedFields.includes("content") ? "content" : result.change.changedFields[0] || "title"); setInstruction(""); setReviewed(false); setVerifiedRevision(null); setPreviewCurrent(false); setAfter(true); setScreen("review"); }, { ...context, kind, contentId: document.id, revision: document.revision, mode: "ai", instruction: instruction.trim(), locale }, recoverHistory);
      if (alive.current && prepared?.change.status === "proposed" && !unlimited && remaining !== undefined) setQuotaUpdate({ snapshot: aiEdits, remaining: Math.max(0, remaining - 1) });
      if (alive.current) onAiEditsRefresh();
      if (alive.current && applyImmediately && prepared) await apply(false, prepared.change);
    } finally { if (alive.current) setDirect(false); }
  };
  const openChange = (id: string) => {
    void perform<SiteChangeResult>(`/api/sites/wordpress/changes/${encodeURIComponent(id)}?${query({})}`, "change", result => { setChange(result.change); setPreviewField(result.change.changedFields.includes("content") ? "content" : result.change.changedFields[0] || "title"); setReviewed(false); setVerifiedRevision(null); setPreviewCurrent(false); setAfter(true); setScreen("review"); });
  };
  const apply = async (restore = false, prepared?: SiteWordPressChange) => {
    const target = prepared ?? change;
    if (!document || !target || target.kind !== kind || target.contentId !== document.id || approvalPending.current || mutating.current || recovery?.history) return;
    if (!target.changedFields.length || target.changedFields.some(field => !document.editableFields.includes(field))) return;
    if (restore) {
      if (target.status !== "applied") return;
    } else if (prepared) {
      // The direct workflow can receive a previous attempt for the same instruction.
      if (target.status !== "proposed") return;
    } else if (!reviewed || !canApplyAfterReview(target, document)) return;
    approvalPending.current = true; setConfirming(true);
    try {
      const published = document.status !== "draft" || target.requiresPublishedConfirmation;
      if (restore || published) {
        const confirmed = await confirmInrcy({ title: t(restore ? "workspaceRestoreTitle" : "workspacePublishedTitle"), message: t(restore ? "workspaceRestoreMessage" : "workspacePublishedMessage"), confirmLabel: t(restore ? "workspaceRestore" : "workspaceApply"), cancelLabel: t("workspaceCancel"), variant: "warning" });
        if (!confirmed || !alive.current) return;
      }
      await perform<SiteApplyResult>(`/api/sites/wordpress/changes/${encodeURIComponent(target.id)}/${restore ? "restore" : "apply"}`, restore ? "restore" : "apply", result => {
        setChange(result.change); setDocument(result.document); setAudit(null); setReviewed(false); setVerifiedRevision(null); setPreviewCurrent(false);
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
        setChange(result.change); setDocument(result.document); setAudit(null); setReviewed(false);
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
  const iframe = useMemo(() => document && (screen === "detail" || screen === "review") ? sitePreviewDocument(screen === "review" ? previewCurrent ? document[previewField].rendered : previewHtml(document, change, after, previewField) : document.content.rendered, document.siteUrl) : "", [after, change, document, previewCurrent, previewField, screen]);
  const documentTitle = document ? plainSiteText(document.title.raw ?? document.title.rendered) : "";
  const visibleFindings = audit?.findings.slice(auditPage * rows, (auditPage + 1) * rows) || [];
  const displayedList = list?.page === page && list.kind === kind && list.perPage === listRows ? list : null;
  const historyItems = history?.items.slice(historyOffset, historyOffset + listRows) || [];
  const errorKey = errorCode === "SITE_AI_EDITS_EXHAUSTED" ? (unlimited ? "workspaceErrorQuota" : "siteEditsExhausted") : errorCode ? siteConnectionErrorKey(errorCode) : null;
  const date = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat(locale, { dateStyle: "short" }).format(new Date(value)) : "—";
  const status = (value: string) => t(({ publish: "workspacePublished", draft: "workspaceDraft", private: "workspacePrivate", pending: "workspacePending", future: "workspaceScheduled" } as Record<string, string>)[value] || "workspaceOtherStatus");
  const manualHref = document && screen !== "list" ? manualEditorLink(connection, document.id) : null;

  return <section className={css.workspace} data-wordpress-management data-view={screen}>
    <header className={css.toolbar}>{screen === "list" ? <div className={css.kindTabs}>{(["pages", "posts"] as const).map(item => <button key={item} type="button" aria-pressed={kind === item} disabled={busy} onClick={() => item !== kind && void guard(() => { setKind(item); setPage(1); setList(null); })}>{t(`workspace_${item}`)}</button>)}</div> : <><button type="button" className={css.back} aria-label={t("workspaceBack")} disabled={busy} onClick={() => openScreen("list")}>← <span>{t("workspaceBack")}</span></button><h3 title={documentTitle}>{documentTitle || t("workspaceLoading")}</h3><select aria-label={t("workspaceView")} value={screen === "review" ? "review" : screen} disabled={busy || !document} onChange={event => openScreen(event.target.value as Screen)}><option value="detail">{t("workspaceDetail")}</option><option value="audit">{t("workspaceAudit")}</option><option value="proposal" disabled={!canImprove || !canGenerate}>{t("workspaceAi")}</option>{change ? <option value="review">{t("workspaceReview")}</option> : null}<option value="history">{t("workspaceHistory")}</option></select></>}</header>
    <div className={css.editAccess}>
      <div role="status">
        {unlimited ? <strong>{t("siteCreditsUnlimited")}</strong> : aiEdits && remaining !== undefined ? <>
          <strong>{t("siteEditsRemaining", { remaining, total: aiEdits.limit })}</strong>
          {aiEdits.nextEligibleAt ? <span>{t("siteEditsRecharge", { date: date(aiEdits.nextEligibleAt) })}</span> : null}
          {remaining === 0 && !errorKey ? <span>{t("siteEditsExhausted")}</span> : null}
        </> : <span>{t("workspaceErrorQuota")}</span>}
      </div>
      {manualHref ? <a href={manualHref} target="_blank" rel="noopener noreferrer">{t("siteEditManual")}</a> : null}
    </div>
    {errorKey ? <div className={css.notice} role="alert"><span>{t(errorKey)}{recovery?.history ? " " + t("wordpressRecoveryHistory") : ""}</span><button type="button" onClick={() => setDetails(errorKey)}>{t("workspaceDetails")}</button>{recovery ? <button type="button" disabled={busy} onClick={recovery.run}>{t(recovery.history ? "workspaceHistory" : "connectionRetry")}</button> : null}</div> : null}
    {direct && pending === "proposal" || pending === "apply" || pending === "restore" || pending === "reconcile" ? <SiteEditFeedback location="wordpress" status="working" /> : null}
    {notice === "workspaceApplied" || notice === "workspaceRestored" || notice === "workspaceVerified" ? <SiteEditFeedback location="wordpress" status="verified" /> : notice ? <p className={css.notice} role="status">{t(notice)}</p> : null}
    {pending && !busy ? <p className={css.loading} role="status">{t("workspaceLoading")}</p> : null}
    {screen === "list" ? <div className={css.listView}><div className={css.list}>{!pending && displayedList && !displayedList.items.length ? <p className={css.empty}>{t("workspaceNoContent")}</p> : displayedList?.items.map(item => <button type="button" key={item.id} className={css.listItem} onClick={() => openDocument(item.id)} disabled={busy}><span className={css.contentIcon} aria-hidden="true">{kind === "pages" ? "▤" : "▥"}</span><span className={css.itemIdentity}><strong>{plainSiteText(item.title) || t("workspaceUntitled")}</strong><small>/{item.slug}</small></span><span className={css.itemStatus}>{status(item.status)}</span><time>{date(item.modifiedAt)}</time><span aria-hidden="true">→</span></button>)}</div><footer className={css.pager}><span>{t("workspacePage")} {page}{displayedList?.totalPages ? ` / ${displayedList.totalPages}` : ""}</span><div><button type="button" disabled={Boolean(pending) || page <= 1} onClick={() => setPage(current => current - 1)}>{t("workspacePrevious")}</button><button type="button" disabled={Boolean(pending) || !displayedList?.nextPage} onClick={() => setPage(displayedList?.nextPage || page)}>{t("workspaceNext")}</button></div></footer></div> : null}
    {document && screen === "detail" ? <div className={css.previewView}><div className={css.documentMeta}><span>{document.editor.kind === "classic" ? t("workspaceClassic") : document.editor.kind === "unknown" ? t("workspaceUnknownEditor") : document.editor.kind === "elementor" ? "Elementor" : "Gutenberg"}</span><span>{status(document.status)}</span><button type="button" disabled={!canImprove || !canGenerate || busy} aria-describedby="wordpress-capabilities" onClick={() => openScreen("proposal")}>{t("workspaceAi")}</button></div>{capabilityHint}<iframe title={t("workspacePreviewCurrent")} sandbox="" referrerPolicy="no-referrer" srcDoc={iframe} /><p className={css.compactHint}>{t("workspacePreviewHint")}</p></div> : null}
    {document && screen === "proposal" ? <div className={css.proposalView}>
      <label htmlFor="wordpress-ai-instruction">{t("workspaceInstruction")}</label>
      {!unlimited && <p className={css.compactHint}>{t("siteEditCreditCost")}</p>}
      {capabilityHint}
      <textarea id="wordpress-ai-instruction" aria-describedby="wordpress-capabilities wordpress-request-help" value={instruction}
        maxLength={2000} onChange={event => setInstruction(event.target.value)} placeholder={t("workspaceInstructionPlaceholder")} disabled={busy || !canImprove} />
      <p className={css.compactHint} id="wordpress-request-help">
        {document.editor.kind === "gutenberg" && improvementFields.includes("content") ? <>{t("wordpressGutenbergAlign")}<br /></> : null}
        {t(document.status === "draft" ? "wordpressDraftFlow" : "wordpressConfirmedFlow")}
      </p>
      <footer>
        <button type="button" className={css.button} disabled={busy || Boolean(recovery?.history) || !instruction.trim() || !canImprove || !canGenerate} onClick={() => void generate(false)}>{t(pending === "proposal" && !direct ? "workspaceGenerating" : "workspaceGenerate")}</button>
        <button type="button" className={css.primary} disabled={busy || Boolean(recovery?.history) || !instruction.trim() || !canImprove || !canGenerate} onClick={() => void generate(true)}>{t("wordpressApplyRequest")}</button>
      </footer>
    </div> : null}
    {document && screen === "audit" ? <div className={css.auditView}>{audit ? <><div className={css.auditSummary}><strong>{audit.score === null ? "—" : `${audit.score}/100`}</strong><span>{t("workspaceIndicativeScore")} · {audit.coverage.known}/{audit.coverage.total}</span><button type="button" onClick={() => setDetails("workspaceAuditLimits")}>{t("workspaceDetails")}</button></div><div className={css.findings}>{visibleFindings.map(finding => <article key={finding.code} className={css.finding} data-status={finding.status}><div><strong>{t(`auditTitle_${finding.code}`)}</strong><span>{t(`auditStatus_${finding.status}`)}</span></div><p>{t(`auditAdvice_${finding.code}`)}</p></article>)}</div><footer className={css.pager}><span>{auditPage + 1} / {Math.max(1, Math.ceil(audit.findings.length / rows))}</span><div><button type="button" disabled={!auditPage} onClick={() => setAuditPage(current => current - 1)}>{t("workspacePrevious")}</button><button type="button" disabled={(auditPage + 1) * rows >= audit.findings.length} onClick={() => setAuditPage(current => current + 1)}>{t("workspaceNext")}</button></div></footer></> : !pending ? <p className={css.empty}>{t("workspaceAuditUnavailable")}</p> : null}</div> : null}
    {document && screen === "review" && change ? <div className={css.reviewView}><div className={css.previewControls}><div><button type="button" aria-pressed={!after && !previewCurrent} onClick={() => { setAfter(false); setPreviewCurrent(false); }}>{t("workspaceBefore")}</button><button type="button" aria-pressed={after && !previewCurrent} onClick={() => { setAfter(true); setPreviewCurrent(false); }}>{t("workspaceAfter")}</button>{verifiedRevision || previewCurrent ? <button type="button" aria-pressed={previewCurrent} onClick={() => setPreviewCurrent(true)}>{t("workspaceCurrent")}</button> : null}</div><select aria-label={t("workspaceField")} value={previewField} onChange={event => setPreviewField(event.target.value as typeof previewField)}>{(["title", "excerpt", "content"] as const).map(field => <option key={field} value={field}>{t(`workspaceField_${field}`)}{change.changedFields.includes(field) ? " •" : ""}</option>)}</select><span>{t(`changeState_${change.status}`)}</span></div><iframe title={t(previewCurrent ? "workspacePreviewLive" : after ? "workspacePreviewAfter" : "workspacePreviewBefore")} sandbox="" referrerPolicy="no-referrer" srcDoc={iframe} />{unsupportedChange ? <p className={css.compactHint}>{t("workspaceEditorProtected")}</p> : null}
      <footer className={css.reviewFooter}>
        {canApplyAfterReview(change, document) ? <>
          <label><input type="checkbox" checked={reviewed} disabled={busy || unsupportedChange} onChange={event => setReviewed(event.target.checked)} />{t("workspaceReviewed")}</label>
          <button type="button" className={css.primary} disabled={!reviewed || busy || Boolean(recovery?.history) || unsupportedChange} onClick={() => void apply()}>{t(pending === "apply" ? "workspaceApplying" : "workspaceApply")}</button>
        </> : change.status === "applied" ? <button type="button" className={css.button} disabled={busy || Boolean(recovery?.history) || unsupportedChange} onClick={() => void apply(true)}>{t(pending === "restore" ? "workspaceRestoring" : "workspaceRestore")}</button>
        : ["applying", "reconcile_required"].includes(change.status) ? <>{verifiedRevision ? <label><input type="checkbox" checked={reviewed} disabled={busy} onChange={event => setReviewed(event.target.checked)} />{t("workspaceCurrentReviewed")}</label> : <p>{t("workspaceVerifyHint")}</p>}<button type="button" className={css.button} disabled={busy || Boolean(verifiedRevision) && !reviewed} onClick={() => void reconcile(Boolean(verifiedRevision))}>{t(pending === "reconcile" ? "workspaceVerifying" : verifiedRevision ? "workspaceKeepCurrent" : "workspaceVerify")}</button></> : <p>{t(`changeState_${change.status}`)}</p>}
      </footer>
    </div> : null}
    {document && screen === "history" ? <div className={css.listView}><div className={css.list}>{!pending && history && !history.items.length ? <p className={css.empty}>{t("workspaceNoHistory")}</p> : historyItems.map(item => <button type="button" className={css.listItem} key={item.id} disabled={busy} onClick={() => openChange(item.id)}><span className={css.itemIdentity}><strong>{item.summary || item.contentTitle}</strong><small>{date(item.createdAt)}</small></span><span className={css.itemStatus}>{t(`changeState_${item.status}`)}</span><span aria-hidden="true">→</span></button>)}</div><footer className={css.pager}><span>{t("workspacePage")} {historyPage}{history && history.items.length > listRows ? ` · ${Math.floor(historyOffset / listRows) + 1}` : ""}</span><div><button type="button" disabled={Boolean(pending) || !historyOffset && historyPage <= 1} onClick={() => historyOffset ? setHistoryOffset(current => Math.max(0, current - listRows)) : loadHistory(historyPage - 1)}>{t("workspacePrevious")}</button><button type="button" disabled={Boolean(pending) || !(history && historyOffset + listRows < history.items.length || history?.hasMore)} onClick={() => history && historyOffset + listRows < history.items.length ? setHistoryOffset(current => current + listRows) : loadHistory(historyPage + 1)}>{t("workspaceNext")}</button></div></footer></div> : null}
    <HelpModal open={Boolean(details)} onClose={() => setDetails(null)} title={t("workspaceDetails")} nativeLayer variant="guide"><p className={css.modalContent}>{details ? t(details) : null}</p></HelpModal>
  </section>;
}
