"use client";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { useTranslations } from "next-intl";
import { SITE_IMPORT_ACCEPT, SITE_IMPORT_TARGETS, siteImportStorageKey, type SiteImportAnalysis, type SiteImportMapping, type SiteImportTarget, type SiteImportConversionResult } from "@/lib/sites/siteImportContracts";
import type { SiteGeneratedImage, SiteGeneratedProject, SiteGeneratedPageId } from "@/lib/sites/generationContracts";
import { parseGeneratedSite } from "@/lib/sites/generatedProject";
import { parseSitePreflightCheckpoint } from "@/lib/sites/preflightDraftContracts";
import { parseSiteLaunchIntent } from "./siteCreateClient";
import { checkpointSiteDraftWithoutDomain, type SiteDraftHandoff } from "./sitePreflightDraftClient";
import { uploadSiteCreateMedia } from "./siteCreateMediaClient";
import { fetchSiteBrandLogoClient } from "./siteImagesClient";
import { initialSiteImportMapping, requestSiteFileImport, siteImportAssetFile, validateSiteImportFile } from "./siteImportClient";
import { matchingSiteImportReview, readSiteImportReview, type SiteImportReview } from "./siteImportReviewClient";
import SiteGeneratedPreview from "./SiteGeneratedPreview";
import SitePageSubscription from "./SitePageSubscription";
import css from "./SiteImportWorkspace.module.css";

type Props = { accountId: string; storageKey: string | null; enabled: boolean; onInteractionChange: (state: { dirty: boolean; busy: boolean }) => void; onContinue: (draft: SiteDraftHandoff) => void };
type PendingDraft = Omit<SiteDraftHandoff, "savedAt"> & { savedAt: string | null; mediaComplete: boolean };
const importErrorKey = (issue: unknown): string => {
  const code = issue && typeof issue === "object" && "code" in issue ? String(issue.code) : "";
  if (code === "SITE_BASE_ALREADY_EXISTS") return "siteBaseAlreadyExists";
  if (code === "SITE_PAGE_OPTION_REQUIRED") return "createFormatEntitlementRequired";
  if (["SITE_PRESTIGE_REQUIRED", "SITE_ACCESS_DENIED", "SITE_ACCOUNT_CHANGED"].includes(code)) return "creationPrestigeRequired";
  if (/FILE_TOO_LARGE|ARCHIVE_TOO_LARGE|BODY_TOO_LARGE/u.test(code)) return "fileImportSizeError";
  if (/UNSAFE_PATH|INVALID_ZIP|ZIP_UNSUPPORTED/u.test(code)) return "fileImportArchiveError";
  if (/UNSUPPORTED_FILE/u.test(code)) return "fileImportUnsupportedError";
  if (code === "SITE_IMPORT_EMPTY_FILE") return "fileImportEmptyFile";
  if (/INVALID_HTML|HTML_TOO_COMPLEX|NO_PAGES/u.test(code)) return "fileImportHtmlError";
  if (code === "SITE_IMPORT_MAPPING_TOO_LARGE") return "fileImportFitError";
  if (code === "SITE_IMPORT_SOURCE_CHANGED") return "fileImportChangedError";
  if (/STORAGE|DRAFT|CONFLICT|ENCRYPTION/u.test(code)) return "fileImportSaveError";
  return "fileImportRequestError";
};
function parsePending(value: unknown, accountId: string): PendingDraft | null {
  if (!value || typeof value !== "object") return null; const row = value as PendingDraft;
  const project = parseGeneratedSite(row.project), intent = parseSiteLaunchIntent(row.intent, accountId), checkpoint = parseSitePreflightCheckpoint(row.checkpoint);
  if (row.accountId !== accountId || !project || !project.id.startsWith("import-") || project.importSource && project.importSource.accountId !== accountId || !intent || !checkpoint || typeof row.mediaComplete !== "boolean" || !(row.savedAt === null || typeof row.savedAt === "string" && Number.isFinite(Date.parse(row.savedAt)))) return null;
  const images = [project.visuals?.hero, ...(project.visuals?.gallery || []), project.visuals?.logo].filter((v): v is SiteGeneratedImage => !!v);
  if (images.some(image => !image.url.includes(`/${accountId}/site-assets/`))) return null;
  return { accountId, project, intent, checkpoint, savedAt: row.savedAt, mediaComplete: row.mediaComplete };
}
export default function SiteImportWorkspace({ accountId, storageKey, enabled, onInteractionChange, onContinue }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), key = siteImportStorageKey(storageKey), input = useRef<HTMLInputElement>(null), selected = useRef<File | null>(null);
  const scope = `${accountId}:${key ?? "memory"}`, currentScope = useRef(scope); currentScope.current = scope;
  const [hydratedScope, setHydratedScope] = useState<string | null>(null), scopeReady = hydratedScope === scope;
  const [analysis, setAnalysis] = useState<SiteImportAnalysis | null>(null), [mapping, setMapping] = useState<SiteImportMapping | null>(null), [draft, setDraft] = useState<PendingDraft | null>(null);
  const [busy, setBusy] = useState(false), [stage, setStage] = useState("fileImportAnalyzing"), [error, setError] = useState<string | null>(null), [dragging, setDragging] = useState(false), [ready, setReady] = useState(false);
  const [pageId, setPageId] = useState<SiteGeneratedPageId>("home"), [sectionIndex, setSectionIndex] = useState(0);
  const [detailFile,setDetailFile] = useState(""), [reattach,setReattach] = useState("");
  const review = useRef<SiteImportReview | null>(null), resultHeading = useRef<HTMLHeadingElement>(null), reviewHeading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true), sequence = useRef(0), locked = useRef(false), controller = useRef<AbortController | null>(null), pending = useRef<PendingDraft | null>(null);
  const invalidate = useCallback(() => { sequence.current++; controller.current?.abort(); }, []);
  const remember = useCallback((value: PendingDraft) => { pending.current = value; setDraft(value); if (key) try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* The server checkpoint remains authoritative after a confirmed save. */ } }, [key]);
  const rememberReview = (value: SiteImportReview) => {
    review.current = value;
    if (key) try { localStorage.setItem(key + ":review", JSON.stringify(value)); } catch { /* The current tab still owns the file and decisions. */ }
  };
  const finish = () => {
    setReady(true); setReattach(""); setPageId("home"); setSectionIndex(0);
    if (key) try { localStorage.removeItem(key + ":review"); } catch { /* A confirmed draft can be recovered on the account. */ }
  };
  useEffect(() => {
    alive.current = true; invalidate(); controller.current = null; locked.current = false; selected.current = null; pending.current = null; review.current = null;
    setDetailFile(""); setReattach("");
    setBusy(false); setDraft(null); setAnalysis(null); setMapping(null); setReady(false); setError(null); setDragging(false); setPageId("home"); setSectionIndex(0);
    if (input.current) input.current.value = "";
    if (key) try {
      review.current = readSiteImportReview(localStorage.getItem(key + ":review"), accountId);
      if (review.current) setReattach(review.current.sourceName);
      const raw = localStorage.getItem(key), restored = raw && raw.length <= 1_200_000 ? parsePending(JSON.parse(raw), accountId) : null;
      if (restored && (!review.current || review.current.projectId === restored.project.id)) {
        pending.current = restored; setDraft(restored); setReady(!!restored.savedAt && restored.mediaComplete);
      }
    } catch { /* A local draft never grants access. */ }
    setHydratedScope(scope);
    return () => { alive.current = false; invalidate(); };
  }, [key, accountId, scope, invalidate]);
  useEffect(() => { if (ready) resultHeading.current?.focus(); }, [ready]);
  useEffect(() => { if (analysis) reviewHeading.current?.focus(); }, [analysis]);
  useEffect(() => { onInteractionChange({ busy: scopeReady && busy, dirty: scopeReady && (!!analysis && !ready || !!draft && !draft.savedAt) }); return () => onInteractionChange({ dirty: false, busy: false }); }, [busy, analysis, draft, ready, scopeReady, onInteractionChange]);
  const run = async (action: (signal: AbortSignal, valid: () => boolean) => Promise<void>) => {
    if (!enabled || !scopeReady || locked.current) return; locked.current = true; const revision = ++sequence.current, requestScope = scope; const request = new AbortController(); controller.current?.abort(); controller.current = request; setBusy(true); setError(null);
    const valid = () => alive.current && currentScope.current === requestScope && revision === sequence.current && !request.signal.aborted;
    try { await action(request.signal, valid); } catch (issue) { if (valid()) setError(importErrorKey(issue)); } finally { if (revision === sequence.current) { locked.current = false; if (alive.current) setBusy(false); } }
  };
  const choose = (files: File[]) => {
    if (!enabled || busy || files.length !== 1) { if (files.length > 1) { setDetailFile(files.map(item=>item.name).join(", ").slice(0,240)); setError("fileImportOneFile"); } return; }
    const file = files[0]; setDetailFile(file.name);
    try { validateSiteImportFile(file); } catch (issue) { setError(importErrorKey(issue)); return; }
    void run(async (signal, valid) => { setStage("fileImportAnalyzing"); const result = await requestSiteFileImport({ accountId, file, action: "analyze", signal }) as SiteImportAnalysis;
      if (!valid()) return;
      const previous = matchingSiteImportReview(review.current,result);
      const restored = previous ?? {accountId,sourceName:result.sourceName,mapping:initialSiteImportMapping(result),projectId:null,uploads:{}};
      if (!previous || previous.projectId !== pending.current?.project.id) { pending.current = null; setDraft(null); }
      selected.current = file; rememberReview(restored); setReattach(""); setAnalysis(result); setMapping(restored.mapping); setReady(false); setPageId("home"); setSectionIndex(0);
    });
  };
  const drop = (event: DragEvent) => { event.preventDefault(); setDragging(false); if (enabled && !busy) choose([...event.dataTransfer.files]); };
  const omitted = mapping ? mapping.choices.filter(choice => choice.target === "skip").length + mapping.assetChoices.filter(choice => !choice.include).length : 0;
  const missing = mapping ? ["home", "services", "contact"].filter(target => !mapping.choices.some(choice => choice.target === target)) : [];
  const pageCount = new Set(["home","services","contact",...(mapping?.choices.filter(choice => choice.target !== "skip").map(choice => choice.target) ?? [])]).size;
  const optionPages = pageCount > 6 ? 8 : pageCount > 4 ? 6 : 4;
  const onOptionChange = useCallback((pages: number | null) => {
    if (pages !== null && pages >= optionPages) setError(value => value === "createFormatEntitlementRequired" ? null : value);
  },[optionPages]);
  const canConvert = enabled && !busy && !!mapping?.title.trim() && mapping.acknowledgements.adaptation && mapping.acknowledgements.contact && (!omitted || mapping.acknowledgements.omissions) && mapping.choices.some(choice => choice.target !== "skip");
  const change = (next: SiteImportMapping) => {
    if (busy || !review.current) return;
    rememberReview({...review.current,mapping:next,projectId:null}); setMapping(next); setReady(false); setError(null);
    if (draft) { pending.current=null; setDraft(null); }
  };
  const checkpoint = async (project: SiteGeneratedProject, signal: AbortSignal, valid: () => boolean, mediaComplete = false) => {
    const current = pending.current;
    const state = await checkpointSiteDraftWithoutDomain({ accountId, project, intent: current?.intent, checkpoint: current?.checkpoint, signal,
      persist(value) { if (!valid()) throw Error("SITE_ACCOUNT_CHANGED"); remember({ accountId, project, ...value, savedAt: null, mediaComplete }); } });
    if (!valid()) throw Error("SITE_ACCOUNT_CHANGED"); const confirmed = { accountId, project, ...state, mediaComplete }; remember(confirmed); return confirmed;
  };
  const convert = () => void run(async (signal, valid) => {
    if (!selected.current || !analysis || !mapping || !review.current) return; setDetailFile(analysis.sourceName); setStage("fileImportConverting");
    const converted = await requestSiteFileImport({ accountId, file: selected.current, action: "convert", mapping, signal }) as SiteImportConversionResult<SiteGeneratedProject>;
    if (!valid()) return;
    rememberReview({...review.current,projectId:converted.project.id});
    if (pending.current?.project.id !== converted.project.id || !pending.current.savedAt) {
      setStage("fileImportSaving"); await checkpoint(converted.project, signal, valid);
    }
    const images: SiteGeneratedImage[] = [];
    for (const assetId of converted.selectedAssetIds) {
      if (!valid()) return; setStage("fileImportUploading"); const asset = analysis.assets.find(item => item.id === assetId); if (!asset?.normalized) throw Error("SITE_IMPORT_INVALID_FILE");
      setDetailFile(asset.path);
      let image = review.current.uploads[assetId];
      if (!image) {
        const alt = analysis.pages.flatMap(page => page.images).find(item => item.path === asset.path)?.alt || mapping.title;
        const result = await uploadSiteCreateMedia(accountId, siteImportAssetFile(asset), alt, signal); if (!valid()) return;
        if (result.kind !== "image") throw Error("SITE_IMPORT_INVALID_FILE"); image = result.image;
        rememberReview({...review.current,uploads:{...review.current.uploads,[assetId]:image}});
      }
      images.push(image);
    }
    setDetailFile(analysis.sourceName);
    const logo = await fetchSiteBrandLogoClient(accountId, signal);
    if (!valid()) return;
    const project = parseGeneratedSite({ ...converted.project, ...((images.length || logo) ? { visuals: { hero: images[0] ?? null, gallery: images.slice(1), ...(logo ? { logo } : {}) } } : {}) });
    if (!project) throw Error("SITE_IMPORT_INVALID_FILE");
    setStage("fileImportSaving"); await checkpoint(project, signal, valid, true); if (valid()) finish();
  });
  const resumeSave = () => void run(async (signal, valid) => { if (!pending.current?.mediaComplete) return; setStage("fileImportSaving"); await checkpoint(pending.current.project, signal, valid, true); if (valid()) finish(); });
  const readyMissing = draft?.project.pages.filter(page => !page.sections.some(section => section.body.trim())).map(page => page.id) || [];
  if (!scopeReady) return <section className={css.workspace} data-site-file-import aria-busy="true"><p role="status">{t("connectionLoading")}</p></section>;
  return <section className={css.workspace} data-site-file-import aria-busy={busy}>
    <header className={css.heading}><span>HTML · ZIP → iNrCy</span><h2>{t("fileImportTitle")}</h2><p>{t("fileImportLead")}</p></header>
    <div className={css.body}>
      <div className={css.dropzone} data-dragging={dragging || undefined} onDragOver={event => { event.preventDefault(); if (enabled && !busy) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
        <strong>{t("fileImportDrop")}</strong><p>{t("fileImportExactLimits")}</p>
        {reattach && !ready ? <p role="status">{t("fileImportReattach", {name:reattach})}</p> : null}
        <button type="button" className={css.primary} disabled={!enabled || busy} onClick={() => input.current?.click()}>{t(analysis || draft ? "fileImportChangeFile" : "fileImportChoose")}</button>
        <input ref={input} type="file" accept={SITE_IMPORT_ACCEPT} hidden disabled={!enabled || busy} aria-label={t("fileImportChoose")} onChange={event => { const files = [...event.target.files || []]; event.target.value = ""; if (files.length) choose(files); }} />
      </div>
      {busy ? <p className={css.status} role="status">{t(stage)} {detailFile && <bdi>{detailFile}</bdi>}</p> : null}
      {error ? <p className={css.error} role="alert">{detailFile && <bdi>{detailFile} · </bdi>}{t(error)}</p> : null}
      {error === "createFormatEntitlementRequired" && <SitePageSubscription accountId={accountId} selectedPages={optionPages} active={enabled} onAccessChange={onOptionChange}/>}
      {analysis && mapping ? <div className={css.analysis}>
        <div className={css.summary}><h3 ref={reviewHeading} tabIndex={-1}>{analysis.sourceName}</h3><span>{t("fileImportInventory", { pages: analysis.pages.length, images: analysis.assets.length })}</span><small>{t("fileImportNoCredit")}</small></div>
        <div className={css.fields}><label>{t("fileImportProjectTitle")}<input value={mapping.title} maxLength={120} disabled={busy} onChange={event => change({ ...mapping, title: event.target.value })} /></label><label>{t("creationField_language")}<select value={mapping.language} disabled={busy} onChange={event => change({ ...mapping, language: event.target.value as SiteImportMapping["language"] })}>{["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh"].map(language => <option key={language} value={language}>{language.toUpperCase()}</option>)}</select></label></div>
        <h3>{t("fileImportMapping")}</h3><p className={css.hint}>{t("fileImportMappingHint")}</p>
        {analysis.pages.map(page => { const decisions = mapping.choices.filter(choice => choice.pageId === page.id), target = new Set(decisions.map(choice => choice.target)).size === 1 ? decisions[0]?.target : "mixed"; return <details className={css.page} key={page.id} open={analysis.pages.length === 1}><summary><strong>{page.title}</strong><span>{page.path} · {page.characters.toLocaleString()} {t("fileImportCharacters")}</span></summary><label className={css.pageTarget}>{t("fileImportWholePage")}<select value={target} disabled={busy} onChange={event => change({ ...mapping, choices: mapping.choices.map(choice => choice.pageId === page.id ? { ...choice, target: event.target.value as SiteImportTarget | "skip" } : choice) })}><option value="mixed" disabled>{t("fileImportMixed")}</option>{[...SITE_IMPORT_TARGETS, "skip"].map(id => <option key={id} value={id}>{id === "skip" ? t("fileImportSkip") : t(`creationOption_${id}`)}</option>)}</select></label><div className={css.sections}>{page.sections.map(section => <div key={section.id}><label><span>{section.title}<small>{section.characters.toLocaleString()} {t("fileImportCharacters")}</small></span><select aria-label={`${t("fileImportSectionTarget")} — ${section.title}`} value={mapping.choices.find(choice => choice.sectionId === section.id && choice.pageId === page.id)?.target} disabled={busy} onChange={event => change({ ...mapping, choices: mapping.choices.map(choice => choice.pageId === page.id && choice.sectionId === section.id ? { ...choice, target: event.target.value as SiteImportTarget | "skip" } : choice) })}>{[...SITE_IMPORT_TARGETS, "skip"].map(id => <option key={id} value={id}>{id === "skip" ? t("fileImportSkip") : t(`creationOption_${id}`)}</option>)}</select></label>{section.paragraphs.length > 0 && <details className={css.extracted}><summary>{t("fileImportReadContent")}</summary>{section.paragraphs.map((text,index) => <p key={index}>{text}</p>)}</details>}</div>)}</div></details>; })}
        {missing.length ? <p className={css.warning}>{t("fileImportMissingContent", { pages: missing.map(id => t(`creationOption_${id}`)).join(", ") })}</p> : null}
        {analysis.assets.length ? <><h3>{t("fileImportImages")}</h3><div className={css.assets}>{analysis.assets.map(asset => <label key={asset.id}><input type="checkbox" disabled={busy || !asset.normalized} checked={mapping.assetChoices.find(choice => choice.assetId === asset.id)?.include || false} onChange={event => change({ ...mapping, assetChoices: mapping.assetChoices.map(choice => choice.assetId === asset.id ? { ...choice, include: event.target.checked } : choice) })} />{asset.normalized ? <img src={`data:image/webp;base64,${asset.normalized.base64}`} width={64} height={48} alt="" decoding="async" /> : <span aria-hidden="true">×</span>}<span>{asset.path}<small>{asset.normalized ? t("fileImportImageReady") : t("fileImportImageUnavailable")}</small></span></label>)}</div></> : null}
        {analysis.issues.length ? <aside className={css.warnings}><h3>{t("fileImportAdaptations")}</h3>
          {[...new Set(analysis.issues.map(issue => issue.path))].map(path => <details key={path ?? "archive"}><summary>{path ?? analysis.sourceName}</summary>
            <ul>{analysis.issues.filter(issue => issue.path === path).map((issue,index) => <li key={index}>{t(`fileImportIssue_${issue.code}`)} × {issue.count}</li>)}</ul>
          </details>)}</aside> : null}
        <h3>{t("fileImportContacts")}</h3><p className={css.hint}>{t("fileImportContactsHint")}</p><div className={css.fields}><label>{t("creationField_publicEmail")}<input type="email" value={mapping.contact.email || ""} maxLength={254} disabled={busy} onChange={event => change({ ...mapping, contact: { ...mapping.contact, email: event.target.value || null } })} /></label><label>{t("creationField_publicPhone")}<input type="tel" value={mapping.contact.phone || ""} maxLength={40} disabled={busy} onChange={event => change({ ...mapping, contact: { ...mapping.contact, phone: event.target.value || null } })} /></label></div>
        <div className={css.confirmations}><label><input type="checkbox" checked={mapping.acknowledgements.adaptation} disabled={busy} onChange={event => change({ ...mapping, acknowledgements: { ...mapping.acknowledgements, adaptation: event.target.checked } })} /><span>{t("fileImportConfirmAdaptation")}</span></label><label><input type="checkbox" checked={mapping.acknowledgements.contact} disabled={busy} onChange={event => change({ ...mapping, acknowledgements: { ...mapping.acknowledgements, contact: event.target.checked } })} /><span>{t("fileImportConfirmContacts")}</span></label>{omitted ? <label><input type="checkbox" checked={mapping.acknowledgements.omissions} disabled={busy} onChange={event => change({ ...mapping, acknowledgements: { ...mapping.acknowledgements, omissions: event.target.checked } })} /><span>{t("fileImportConfirmOmissions", { count: omitted })}</span></label> : null}</div>
        {!ready && !draft?.mediaComplete ? <button type="button" className={css.primary} disabled={!canConvert} onClick={convert}>{t("fileImportConvert")}</button> : null}
      </div> : null}
      {draft ? <section className={css.result} data-import-saved={!!draft.savedAt}><h3 ref={resultHeading} tabIndex={-1}>{t(draft.savedAt ? "fileImportSaved" : "fileImportSavePending")}</h3><p>{draft.project.title}</p>{!draft.mediaComplete ? <p className={css.warning}>{t("fileImportMediaPending")}</p> : null}{readyMissing.length ? <p className={css.warning}>{t("fileImportMissingContent", { pages: readyMissing.map(id => t(`creationOption_${id}`)).join(", ") })}</p> : null}
        <div className={css.previewNav}><label>{t("generationPage")}<select value={pageId} onChange={event => { setPageId(event.target.value as SiteGeneratedPageId); setSectionIndex(0); }}>{draft.project.pages.map(page => <option key={page.id} value={page.id}>{t(`creationOption_${page.id}`)}</option>)}</select></label><label>{t("fileImportSectionTarget")}<select value={sectionIndex} onChange={event => setSectionIndex(Number(event.target.value))}>{(draft.project.pages.find(page => page.id === pageId) || draft.project.pages[0]).sections.map((section, index) => <option key={index} value={index}>{section.title}</option>)}</select></label></div>
        <SiteGeneratedPreview project={draft.project} pageId={pageId} sectionIndex={sectionIndex} onPageChange={id => { setPageId(id); setSectionIndex(0); }} mode="preview" device="desktop" />
        <p className={css.hint}>{t("fileImportContinueHint")}</p>{!ready || !draft.savedAt ? draft.mediaComplete ? <button type="button" className={css.primary} disabled={!enabled || busy} onClick={resumeSave}>{t("fileImportRetrySave")}</button> : null : <button type="button" className={css.primary} disabled={!enabled || busy || readyMissing.length > 0} onClick={() => { if (draft.savedAt) onContinue({ accountId: draft.accountId, project: draft.project, intent: draft.intent, checkpoint: draft.checkpoint, savedAt: draft.savedAt }); }}>{t("fileImportContinue")}</button>}
      </section> : null}
    </div>
  </section>;
}
