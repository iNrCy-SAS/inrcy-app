"use client";

import { useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { SiteWordPressDocument, SiteWordPressSeoAudit } from "@/lib/sites/workspaceContracts";
import { nativeSeoFieldAllowed, seoFields } from "@/lib/sites/wordpressRankMathTargets";
import { wordPressSeoCopy, wordPressSeoOutcomeCopy, wordPressSeoQualityCopy, wordPressSeoRequest } from "./wordPressSeoCopy";
import { checkedWordPressSeoQuality, wordPressSeoFindingCategory } from "./wordPressSeoQuality";
import { wordPressSeoOptimizationCopy } from "./wordPressSeoOptimizationCopy";
import css from "./WordPressSeo.module.css";
import {nativeSeoRestriction,wordPressRankMathCopy,wordPressRankMathInstallLabel} from "./wordPressRankMathCopy";
import {wordPressLibraryCopy} from "./wordPressElementorCopy";
import { textWordSegments } from "@/lib/textSegmentation";
import { googleIndexingBlocked, seoScoreBreakdown } from "@/lib/sites/seoPageQuality";

export function seoDraftContext(page:SiteWordPressDocument) {
  return {revision:page.revision, seoRevision:seoFields(page)?.revision, native:Boolean(!page.rankMath && page.nativeSeo)};
}
export type SeoDraft = ReturnType<typeof seoDraftContext> & { title: string; description: string };
export function matchesSeoDraft(draft: SeoDraft | null,page:SiteWordPressDocument):draft is SeoDraft {
  const context=seoDraftContext(page);
  return !!draft && draft.revision===context.revision && draft.seoRevision===context.seoRevision && draft.native===context.native;
}
export type SeoControlProps = {
  draft:SeoDraft;
  initial:SeoDraft;
  allowed:Record<"title"|"description",boolean>;
  hasDraft:boolean;
};
export type WordPressSeoProps = {
  focus: string;
  onFocusChange: (value: string) => void;
  draft: SeoDraft | null;
  onDraftChange: (value: SeoDraft) => void;
  initialSnippet?: boolean;
  suggestion?: string | null;
  onSnippet?: (description: string) => void;
  audit: SiteWordPressSeoAudit;
  document: SiteWordPressDocument;
  pending?: boolean;
  writing?: boolean;
  progress?: number;
  optimizingFinding?: string;
  canGenerate: boolean;
  aiPrice?: string;
  onRecommend: (instruction: string, findingCode: string) => void;
  onOpenWordPress?: () => void;
  onOpenCompanion?: () => void;
  onTechnical?: () => void;
  rankMathControls?: (controls: SeoControlProps) => ReactNode;
};
const plain = (value: string) => value.replace(/<[^>]*>/gu, " ").replace(/&nbsp;/gu, " ").replace(/&amp;/gu, "&").replace(/\s+/gu, " ").trim();
const fold = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
const order = { fail: 0, warning: 1, unknown: 2, pass: 3 };

export default function WordPressSeo({ audit, document, pending = false, writing = false, progress, optimizingFinding, canGenerate, aiPrice, onRecommend, onOpenWordPress, onOpenCompanion, onTechnical, focus, onFocusChange, draft, onDraftChange, rankMathControls, initialSnippet, suggestion, onSnippet }: WordPressSeoProps) {
  const locale = useLocale(), t = useTranslations("dashboard.siteWorkspace"), c = wordPressSeoCopy(locale), qc = wordPressSeoQualityCopy(locale);
  const [filter, setFilter] = useState<"issues" | "all" | "snippet" | "report">(initialSnippet ? "snippet" : "issues");
  const [showFocusHelp, setShowFocusHelp] = useState(false);
  const focusHelpId = useId();
  const scrollArea = useRef<HTMLDivElement>(null);
  const showStart = () => { if (scrollArea.current) scrollArea.current.scrollTop = 0; };
  const showTab = (next: typeof filter) => { setFilter(next); showStart(); };
  const showChecks = filter === "issues" || filter === "all";
  const optimize = onRecommend;
  const buttonProgress = (code: string) => progress !== undefined && code === optimizingFinding ? <span role="status">{progress} %</span> : null;
  const [copied, setCopied] = useState<string | null>(null);
  const metrics = audit.metrics;
  // Older reports kept only the first ten generic labels, without a total.
  const labelIssues = metrics?.linkLabels?.issues ?? (metrics?.genericLinks && metrics.genericLinks.length < 10
    ? metrics.links.emptyText + metrics.genericLinks.length : null);
  const topic = metrics?.topicAlignment;
  const matches = (signal?: { matched: number; terms: number }) =>
    signal?.terms ? ` · ${signal.matched}/${signal.terms} ${wordPressSeoOutcomeCopy(locale).terms}` : "";
  const context=seoDraftContext(document), rankMath=seoFields(document), rm=wordPressRankMathCopy(locale,context.native);
  const allowed = {
    title: !context.native || nativeSeoFieldAllowed(document,audit,"title"),
    description: !context.native || nativeSeoFieldAllowed(document,audit,"description"),
  };
  const initial = {
    ...context,
    title: rankMath?.title || metrics?.title.value || plain(document.title.rendered),
    description: rankMath?.description || metrics?.description.value || plain(document.excerpt.rendered).slice(0, 170),
  };
  const hasDraft=matchesSeoDraft(draft,document);
  const snippet=hasDraft?draft:initial;
  const updateSnippet = (field: "title" | "description", value: string) => {
    if(!allowed[field])return;
    setCopied(null); onDraftChange({ ...snippet, [field]: value });
  };
  const copy = async (field: "title" | "description") => {
    try { await navigator.clipboard.writeText(snippet[field]); setCopied(field); } catch { setCopied(null); }
  };
  const findings = [...audit.findings].sort((a, b) => order[a.status] - order[b.status]);
  const issues = findings.filter(finding => (finding.status === "warning" || finding.status === "fail") && finding.category !== "information" && finding.code !== "SEO_INDEXABILITY");
  const opening = useMemo(() => {
    const body = plain(document.content.rendered);
    const words = textWordSegments(body, locale);
    let count = 0;
    for (const word of words) {
      if (word.isWordLike && ++count > 80) return body.slice(0, word.index);
    }
    return body;
  }, [document.content.rendered,locale]);
  const focusSignals = useMemo(() => {
    const phrase = fold(focus.trim());
    if (!phrase) return [];
    return [
      { label: c.title, value: snippet.title }, { label: c.description, value: snippet.description },
      { label: c.headings, value: metrics?.headings.map(heading => heading.text).join(" ") ?? "" },
      { label: c.opening, value: opening },
      { label: c.words, value: plain(document.content.rendered) },
    ].map(signal => ({ ...signal, found: fold(signal.value).includes(phrase) }));
  }, [focus, opening, c.opening, snippet.title, snippet.description, metrics?.headings, document.content.rendered, c.title, c.description, c.headings, c.words]);
  const openingMissing = focusSignals.some(signal => signal.label === c.opening && !signal.found);
  const suggestOpening = () => optimize(wordPressSeoRequest(
    "[SEO:content] Réécris uniquement le premier paragraphe éditorial existant pour présenter clairement le sujet. Intègre naturellement l’expression cible dans les 80 premiers mots si elle correspond au contenu. Conserve les faits, le reste de la page, les balises, les liens et la langue. Si la demande n’est pas pertinente, choisis unchanged.",
    focus), "SEO_OPENING");
  const current = audit.contentRevision === document.revision;
  const quality = current ? checkedWordPressSeoQuality(audit.quality) : null;
  const calculation = quality && seoScoreBreakdown(findings, quality.technicalScore, quality.contentScore);
  const checks = metrics?.publicChecks;
  const level = quality?.level ?? "unknown";
  const shown = filter === "all" ? findings : issues;
  const indexing = findings.find(f => f.code === "SEO_INDEXABILITY");
  const known = quality?.known ?? audit.coverage.known, total = quality?.total ?? audit.coverage.total;
  const indexingLabel = metrics?.indexability.indexAllowed === true ? qc.indexingAllowed
    : metrics?.indexability.indexAllowed === false && googleIndexingBlocked(null, metrics.indexability.robots) ? qc.noindex : qc.indexingUnknown;
  const categoryOf = (finding: (typeof findings)[number]) => finding.code === "SEO_INDEXABILITY" ? "information" : finding.category ?? wordPressSeoFindingCategory(finding.code);
  const findingCopy = (code: string) => (qc.findings as Record<string, { title: string; advice: string }>)[code];
  const findingTitle = (code: string) => findingCopy(code)?.title ?? t(`auditTitle_${code}`);
  return <section className={css.root} aria-label={c.overview} data-quality={level} data-wordpress-seo-quality data-panel={filter}>
    <header className={css.hero}>
      <div className={css.score} aria-label={`${quality?.score ?? "—"} / 100`} style={{ "--score": `${quality?.score ?? 0}%` } as CSSProperties}><strong>{quality?.score ?? "—"}</strong><span>/100</span></div>
      <div className={css.heroText}><span className={css.eyebrow}>WORDPRESS · SEO</span><h2>{qc.pageQuality}</h2><p>{audit.publicPage?.checked && audit.publicPage.status === 200 ? c.public : c.fragment}</p>
        <div className={css.coverage}><span>{qc.coverage} · {known}/{total}</span><span>{total - known} {c.unknown}</span></div>
      </div>
      <div className={css.focusField}>
        <label htmlFor={focusHelpId + "-input"}>{c.focus}</label>
        <input id={focusHelpId + "-input"} disabled={writing} placeholder={t("creationOptional")}
          value={focus} maxLength={120} onChange={event => { onFocusChange(event.target.value); showStart(); }} />
        <button type="button" aria-label={c.focusHint} title={c.focusHint} aria-expanded={showFocusHelp}
          aria-controls={focusHelpId} onClick={() => {setShowFocusHelp(!showFocusHelp); showStart();}}>
          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <circle cx="10" cy="10" r="8" /><path d="M10 9v5M10 6v.25" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <div className={css.qualityBreakdown}>
        <div><span>{qc.technical}</span><strong>{quality?.technicalScore ?? "—"}<small>/100</small></strong><p>{qc.technicalHint}</p></div>
        <div><span>{qc.content}</span><strong>{quality?.contentScore ?? "—"}<small>/100</small></strong><p>{qc.contentHint}</p></div>
      </div>
    </header>
    {(!current || level === "unknown") && <p className={css.unknownNotice} role="status">{current ? qc.unknownHint : qc.stale}</p>}
    <div className={css.tabs} role="group" aria-label={c.overview}>
      <button type="button" aria-pressed={filter === "issues"} onClick={() => showTab("issues")}>{c.priorities}<span>{issues.length}</span></button>
      <button type="button" aria-pressed={filter === "all"} onClick={() => showTab("all")}>{c.all}<span>{findings.length}</span></button>
      <button type="button" aria-pressed={filter === "snippet"} onClick={() => showTab("snippet")}>{rankMath ? rm.title : "Google"}</button>
      <button type="button" data-seo-report aria-pressed={filter === "report"} onClick={() => showTab("report")}>{t("workspaceDetails")}</button>
    </div>
    <div className={css.layout} ref={scrollArea} data-wordpress-findings={showChecks || undefined}>
      <div className={css.focusHelp} id={focusHelpId} hidden={!showFocusHelp}>
        <p>{c.focusHint}</p><p>{qc.focusScope}</p>
      </div>
      {focusSignals.length > 0 && <div className={css.focusResults}>
        <ul className={css.signals}>{focusSignals.map(signal => <li key={signal.label}><span>{signal.label}</span><b data-found={signal.found}>{signal.found ? c.present : c.missing}</b></li>)}</ul>
        {openingMissing && document.editableFields.includes("content") && Boolean(document.content.raw?.trim()) &&
          (document.content.raw?.length ?? Infinity) <= 12000 && <div className={css.action}>
            <button type="button" disabled={pending || !canGenerate || !current} onClick={suggestOpening}><span aria-hidden="true">✦</span> {c.ai} · {c.opening} {buttonProgress("SEO_OPENING")}</button>
            {aiPrice && <small>{aiPrice}</small>}
            <small>{c.preview}</small>
          </div>}
      </div>}
      <div key={filter} className={css.findings} hidden={!showChecks}>
          {filter === "issues" && indexing &&
            <details className={css.indexNote} data-wordpress-indexing="true" data-status="information">
              <summary>{qc.googleInformation} · {indexingLabel}</summary><p>{qc.indexingNote}</p>
              {audit.publicPage && <small>HTTP {audit.publicPage.status}</small>}
              {Array.isArray(indexing.evidence) && indexing.evidence.length > 0 && <>
                <p>{qc.evidence}</p><ul className={css.evidenceList}>{indexing.evidence.map((evidence, index) => <li key={index}>{evidence}</li>)}</ul>
              </>}
            </details>}
          {filter === "issues" && issues.length === 0 && <div className={css.allGood}>
            <span aria-hidden="true">{level === "good" ? "✓" : "?"}</span><h3>{level === "good" ? c.allGood : qc[level]}</h3><p>{level === "good" ? c.allGoodHint : qc.unknownHint}</p><button type="button" onClick={() => showTab("all")}>{c.all}</button>
          </div>}
          {(["technical", "content", "information"] as const).map(category => shown.some(finding => categoryOf(finding) === category) && <section key={category} className={css.findingGroup} aria-label={qc[category]}>
            <header><h3>{qc[category]} <small>{shown.filter(finding => categoryOf(finding) === category).length}</small></h3><p>{qc[`${category}Hint`]}</p></header>
          {shown.filter(finding => categoryOf(finding) === category).map(finding => <article key={finding.code} className={css.finding} data-status={finding.code === "SEO_INDEXABILITY" ? "information" : finding.status} data-wordpress-indexing={finding.code === "SEO_INDEXABILITY" ? "true" : undefined}>
            <div className={css.findingTop}><span className={css.dot} aria-hidden="true">{finding.code === "SEO_INDEXABILITY" ? "i" : finding.status === "pass" ? "✓" : finding.status === "unknown" ? "?" : "!"}</span><h3>{finding.code === "SEO_INDEXABILITY" ? qc.googleInformation : findingCopy(finding.code)?.title ?? t(`auditTitle_${finding.code}`)}</h3>{finding.code !== "SEO_INDEXABILITY" && <span className={css.status}>{t(`auditStatus_${finding.status}`)}</span>}</div>
            <p>{rankMath&&["SEO_TITLE","SEO_DESCRIPTION"].includes(finding.code)?rm.active:finding.code === "SEO_INDEXABILITY" ? qc.indexingHint : findingCopy(finding.code)?.advice ?? t(`auditAdvice_${finding.code}`)}</p>
            {finding.code === "SEO_TITLE" && metrics?.title.value && <blockquote>{metrics.title.value}<small>{metrics.title.length} {c.chars}</small></blockquote>}
            {finding.code === "SEO_DESCRIPTION" && <blockquote>{metrics?.description.value || c.empty}<small>{metrics?.description.length ?? 0} {c.chars}</small></blockquote>}
            {metrics?.headCounts && (finding.code === "SEO_TITLE" || finding.code === "SEO_DESCRIPTION" || finding.code === "SEO_CANONICAL") && <small>{finding.code === "SEO_TITLE" ? "title" : finding.code === "SEO_DESCRIPTION" ? "meta description" : "canonical"} × {metrics.headCounts[finding.code === "SEO_TITLE" ? "title" : finding.code === "SEO_DESCRIPTION" ? "description" : "canonical"]}</small>}
            {finding.code === "SEO_LINK_TEXT" && metrics && <>
              {labelIssues !== null && metrics.links.total > 0 && <div className={css.measure}><span>{c.links} · {c.priorities}</span><b>{labelIssues} / {metrics.links.total}</b></div>}
              {metrics.linkLabels ? metrics.linkLabels.examples.map((example, index) => <blockquote key={index}>
                {example.text || <span aria-label={c.empty}>“”</span>}{example.destination && <small>{example.destination}</small>}
              </blockquote>) : metrics.genericLinks?.length ? <blockquote>{metrics.genericLinks.join(" · ")}</blockquote> : null}
            </>}
            {finding.code === "SEO_MOBILE_VIEWPORT" && checks && <blockquote>viewport × {checks.viewport.count}</blockquote>}
            {finding.code === "SEO_INSECURE_RESOURCES" && checks?.resources.checked ? <blockquote>
              HTTPS · {checks.resources.checked - checks.resources.insecure}/{checks.resources.checked}
              {checks.resources.insecure > 0 && <small>{checks.resources.examples.join(" · ")}</small>}
            </blockquote> : null}
            {finding.code === "SEO_FRAGMENT_TARGETS" && checks?.fragments.checked ? <blockquote>
              {c.links} · {checks.fragments.checked - checks.fragments.missing}/{checks.fragments.checked}
              {checks.fragments.missing > 0 && <small>{checks.fragments.examples.join(" · ")}</small>}
            </blockquote> : null}
            {finding.code === "SEO_HEADING_RELEVANCE" && metrics?.headingRelevance?.map(issue => <blockquote key={issue.index}>
              <strong>H{issue.level} · {issue.text}</strong>
              <small>{qc.suspect} · {issue.unsupported.join(", ")}</small>
              <small>{qc.activity} · {issue.topic.join(", ")}</small>
              {issue.support.length > 0 && <details><summary>{qc.evidence}</summary>{issue.support.map(text => <p key={text}>{text}</p>)}</details>}
            </blockquote>)}
            {finding.code === "SEO_HEADING_ORDER" && metrics?.repeatedHeadings?.length ? <blockquote>{metrics.repeatedHeadings.map(label => "×2 · " + label).join(" / ")}</blockquote> : null}
            {finding.code === "SEO_HEADING_ORDER" && metrics?.placeholderHeadings?.length ? <blockquote>{metrics.placeholderHeadings.join(" · ")}</blockquote> : null}
            {finding.code === "SEO_HEADING_ORDER" && metrics?.emptyHeadings ? <blockquote>{c.empty} × {metrics.emptyHeadings}</blockquote> : null}
            {finding.code === "SEO_H1" && metrics && <div className={css.measure}><span>{c.headingCount}</span><b>H1 · {metrics.headingCounts.h1}</b></div>}
            {finding.code === "SEO_WORD_COUNT" && metrics && <div className={css.measure}><span>{c.words}</span><b>{metrics.wordCount}</b></div>}
            {finding.code === "SEO_IMAGE_ALT" && metrics && <div className={css.measure}><span>{c.images} · {metrics.images.total}</span><b>{metrics.images.missingAlt} {c.missingAlt}</b></div>}
            {finding.code === "SEO_LINK_TARGET" && metrics && <div className={css.measure}><span>{metrics.links.internal} {c.internal} · {metrics.links.external} {c.external}</span><b>{metrics.links.invalid} {c.invalid}</b></div>}
            {finding.code === "SEO_CANONICAL" && <blockquote><small>{c.canonical}</small>{metrics?.canonicalUrl || c.empty}</blockquote>}
            {finding.code === "SEO_INDEXABILITY" && <blockquote>{indexingLabel}<small>{document.status}{audit.publicPage ? ` · HTTP ${audit.publicPage.status}` : ""}{metrics?.indexability.robots ? ` · robots: ${metrics.indexability.robots}` : ""}</small><small>{qc.indexingNote}</small></blockquote>}
            {finding.code === "SEO_EDITOR_SUPPORT" && <div className={css.measure}><span>{document.editor.kind === "classic" ? "WordPress" : document.editor.kind === "unknown" ? t("workspaceUnknownEditor") : document.editor.kind}</span><b>{document.editableFields.map(field => t(`workspaceField_${field}`)).join(" · ") || c.empty}</b></div>}
            {finding.code === "SEO_H1" && metrics?.headings.filter(heading => heading.level === 1).map((heading, index) => <blockquote key={index}>{heading.text}</blockquote>)}
            {finding.code === "SEO_TOPIC_ALIGNMENT" && metrics && finding.status === "warning" && <>
              {metrics.title.value && <blockquote><small>{c.title}{matches(topic?.title)}</small>{metrics.title.value}</blockquote>}
              {metrics.headings.filter(heading => heading.level === 1).map((heading, index) => <blockquote key={index}><small>H1{index === 0 && matches(topic?.h1)}</small>{heading.text}</blockquote>)}
            </>}
            {finding.code === "SEO_HEADING_ORDER" && metrics && metrics.headings.length > 0 && <details><summary>{c.details}</summary><ol className={css.headingList}>{metrics.headings.slice(0, 20).map((heading, index) => <li key={index} style={{ paddingInlineStart: `${Math.min(heading.level - 1, 3) * 10}px` }}><b>H{heading.level}</b>{heading.text}</li>)}</ol></details>}
            {finding.code === "SEO_IMAGE_ALT" && metrics && !!(metrics.images.genericAlt || metrics.images.repeatedAlt) && <div className={css.measure}><span>ALT · {c.priorities}</span><b>{(metrics.images.genericAlt??0)+(metrics.images.repeatedAlt??0)}</b></div>}
            {finding.code === "SEO_IMAGE_ALT" && metrics?.images.examples?.length ? <details><summary>{c.details}</summary>{metrics.images.examples.map((image, index) => <p className={css.source} key={index}>{image.src.split("/").at(-1)?.split("?")[0] || c.images} · alt {image.alt === null ? "—" : image.alt || '""'}</p>)}</details> : null}
            {finding.code !== "SEO_HEADING_RELEVANCE" && (findingCopy(finding.code) || finding.code === "SEO_INDEXABILITY") && Array.isArray(finding.evidence) && finding.evidence.length > 0 && <details><summary>{qc.evidence}</summary><ul className={css.evidenceList}>{finding.evidence.map((evidence, index) => <li key={index}>{evidence}</li>)}</ul></details>}
            {finding.status !== "pass" && <div className={css.action}>
              {onTechnical && ["SEO_HEADING_ORDER","SEO_IMAGE_ALT","SEO_LINK_TARGET","SEO_INSECURE_RESOURCES"].includes(finding.code) &&
                <button type="button" disabled={pending || !current} onClick={onTechnical}>{t("wpOverviewTechHint")} →</button>}
              {finding.code === "SEO_DESCRIPTION" && suggestion && onSnippet && finding.action?.automatic !== true
                ? <button type="button" disabled={pending || !current} onClick={()=>{onSnippet(suggestion); showTab("snippet");}}>{wordPressSeoOptimizationCopy(locale).use} →</button>
                : ["SEO_TITLE","SEO_DESCRIPTION"].includes(finding.code) && (rankMath || finding.action?.kind === "ai" && finding.action.automatic === false)
                ? <button type="button" disabled={pending} onClick={()=>showTab("snippet")}>{rankMath ? rm.title : c.snippet} ↗</button>
                : finding.action?.kind === "ai" && finding.action.instruction
                ? <><button type="button" disabled={pending || !canGenerate || !current} onClick={() => optimize(wordPressSeoRequest(finding.action!.instruction!, focus), finding.code)}><span aria-hidden="true">✦</span> {finding.code === "SEO_HEADING_RELEVANCE" ? qc.fixHeadings : finding.action.fields.includes("title") ? c.aiTitle : finding.action.fields.includes("excerpt") ? c.aiExcerpt : c.ai} {buttonProgress(finding.code)}</button>
                  {aiPrice && <small>{aiPrice}</small>}
                  <small>{finding.action.fields.some(field => field === "title" || field === "excerpt") ? c.editorialHint : c.preview}</small>
                  {onOpenWordPress && finding.action.fields.some(field => field === "title" || field === "excerpt") && <button type="button" className={css.native} disabled={pending} onClick={onOpenWordPress}>{c.wordpress} <span aria-hidden="true">↗</span></button>}</>
                : onOpenWordPress && <><button type="button" className={css.native} disabled={pending} onClick={onOpenWordPress}>{finding.status === "unknown" ? c.verify : c.wordpress} <span aria-hidden="true">↗</span></button>{category !== "content" && <small>{c.protected}</small>}</>}
            </div>}
          </article>)}</section>)}
      </div>
      <section className={css.panel} hidden={filter!=="snippet"} id="wordpress-rank-math-snippet">
        <h3>{c.snippet}</h3>
        <div className={css.google}><span>{document.url ?? document.siteUrl}</span><strong>{snippet.title || c.title}</strong><p>{snippet.description || c.description}</p></div>
        {(["title", "description"] as const).map(field => {
          const label = field === "title" ? c.title : c.description;
          const fieldId = focusHelpId + "-" + field;
          const limit = field === "title" ? rankMath ? 70 : 160 : rankMath ? 170 : 400;
          return <div className={css.snippetField} key={field}>
            <div>
              <label htmlFor={fieldId}>{label}</label>
              <small id={fieldId+"-count"}>{[...snippet[field]].length}{rankMath ? `/${limit}` : ""} {c.chars}</small>
              <button type="button" disabled={!snippet[field]} aria-label={`${copied === field ? c.copied : c.copy} · ${label}`}
                onClick={() => void copy(field)}>{copied === field ? c.copied : c.copy}</button>
            </div>
            <textarea id={fieldId} aria-describedby={fieldId+"-count"+(allowed[field]?"":" "+fieldId+"-locked")} rows={field === "title" ? 1 : 2}
              disabled={writing || !allowed[field]} maxLength={limit} value={snippet[field]} onChange={event => updateSnippet(field, event.target.value)} />
            {!allowed[field] && <small id={fieldId+"-locked"}>{nativeSeoRestriction(locale,field==="description" && !rankMath?.description
              && metrics?.description?.source==="public-html-head" && Boolean(metrics?.headCounts?.description))}</small>}
          </div>;
        })}
          {rankMath&&<details className={css.rankComparison} open={hasDraft}><summary>{rm.before} / {rm.proposal}</summary><div><strong>{rm.before}</strong><p>{rankMath.title||rm.automatic}</p><p>{rankMath.description||rm.automatic}</p></div><div><strong>{rm.proposal}</strong><p>{snippet.title===initial.title&&!rankMath.title?rm.automatic:snippet.title||rm.automatic}</p><p>{snippet.description===initial.description&&!rankMath.description?rm.automatic:snippet.description||rm.automatic}</p></div></details>}
          {rankMath?rankMathControls?.({draft:snippet,initial,allowed,hasDraft}):<>
            <p>{c.snippetHint}</p>
            {document.seoAccess && document.seoAccess!=="update" ? <p>{nativeSeoRestriction(locale,false)}</p>
              : onOpenCompanion && (document.seoAccess==="update" || document.metadata?.seo.source==="rank-math-meta" || document.metadata?.seo.source==="unavailable" && !document.design && !document.elementor) &&
                <button className={css.open} type="button" disabled={pending} onClick={onOpenCompanion}>
                  {document.seoAccess==="update" ? wordPressLibraryCopy(locale).upgradeLabel : document.metadata?.seo.source==="rank-math-meta" ? wordPressRankMathInstallLabel(locale) : wordPressLibraryCopy(locale).title} ↗
                </button>}
            {onOpenWordPress && <button className={css.open} type="button" onClick={onOpenWordPress}>{c.wordpress} ↗</button>}
          </>}
        </section>
      {filter === "report" && metrics && <div className={css.metrics}>
        {[{ label: c.words, value: metrics.wordCount }, { label: "H1", value: metrics.headingCounts.h1 }, { label: c.images, value: metrics.images.total }, { label: c.links, value: metrics.links.total }].map(item => <div key={item.label}><strong>{item.value}</strong><span>{item.label}</span></div>)}
      </div>}
      {filter === "report" && <section className={css.auditLimits} aria-label={qc.limitsTitle}>
        <h3>{qc.criteriaTitle}</h3>
        {calculation && quality && calculation.score !== null && calculation.score === quality.score &&
          <div className={css.calculation} data-seo-calculation>
            <div><span>{qc.technical} · {quality.technicalScore ?? "—"} &nbsp; + &nbsp; {qc.content} · {quality.contentScore ?? "—"}</span>
              <strong>{quality.technicalScore !== null && quality.contentScore !== null ? "÷ 2 → " : ""}{calculation.initial}/100</strong></div>
            {calculation.steps.map((step, index) => {
              const from = index ? calculation.steps[index - 1].score : calculation.initial!;
              return <div key={index}><span>{step.causes.map(f => findingTitle(f.code)).join(" · ")}</span>
                <strong>{from} − {from - step.score} → {step.score}/100</strong></div>;
            })}
          </div>}
        <p>{qc.criteria}</p><p>{c.scoreHint}</p>
        <h3>{qc.limitsTitle}</h3><p>{qc.limits}</p>
      </section>}
    </div>
  </section>;
}
