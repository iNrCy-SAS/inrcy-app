"use client";

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { SiteWordPressDocument, SiteWordPressSeoAudit } from "@/lib/sites/workspaceContracts";
import { wordPressSeoCopy, wordPressSeoQualityCopy, wordPressSeoRequest } from "./wordPressSeoCopy";
import { checkedWordPressSeoQuality, wordPressSeoFindingCategory } from "./wordPressSeoQuality";
import css from "./WordPressSeo.module.css";
import {wordPressRankMathCopy,wordPressRankMathInstallLabel} from "./wordPressRankMathCopy";
import { textWordSegments } from "@/lib/textSegmentation";
import { googleIndexingBlocked } from "@/lib/sites/seoPageQuality";

export type SeoDraft = { revision: string; title: string; description: string };
export type WordPressSeoProps = {
  focus: string;
  onFocusChange: (value: string) => void;
  draft: SeoDraft | null;
  onDraftChange: (value: SeoDraft) => void;
  audit: SiteWordPressSeoAudit;
  document: SiteWordPressDocument;
  pending?: boolean;
  canGenerate: boolean;
  aiPrice?: string;
  onRecommend: (instruction: string, findingCode: string) => void;
  onOpenWordPress?: () => void;
  onOpenCompanion?: () => void;
  rankMathControls?: (draft: SeoDraft) => ReactNode;
};
const plain = (value: string) => value.replace(/<[^>]*>/gu, " ").replace(/&nbsp;/gu, " ").replace(/&amp;/gu, "&").replace(/\s+/gu, " ").trim();
const fold = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
const order = { fail: 0, warning: 1, unknown: 2, pass: 3 };

export default function WordPressSeo({ audit, document, pending = false, canGenerate, aiPrice, onRecommend, onOpenWordPress, onOpenCompanion, focus, onFocusChange, draft, onDraftChange, rankMathControls }: WordPressSeoProps) {
  const locale = useLocale(), t = useTranslations("dashboard.siteWorkspace"), c = wordPressSeoCopy(locale), qc = wordPressSeoQualityCopy(locale);
  const [filter, setFilter] = useState<"issues" | "all">("issues");
  const [copied, setCopied] = useState<string | null>(null);
  const metrics = audit.metrics;
  const rankMath=document.rankMath, rm=wordPressRankMathCopy(locale);
  const snippet = draft?.revision === document.revision ? draft : {
    revision: document.revision,
    title: rankMath?.title || metrics?.title.value || plain(document.title.rendered),
    description: rankMath?.description || metrics?.description.value || plain(document.excerpt.rendered).slice(0, 170),
  };
  const updateSnippet = (field: "title" | "description", value: string) => { setCopied(null); onDraftChange({ ...snippet, [field]: value }); };
  const copy = async (field: "title" | "description") => {
    try { await navigator.clipboard.writeText(snippet[field]); setCopied(field); } catch { setCopied(null); }
  };
  const findings = [...audit.findings].sort((a, b) => order[a.status] - order[b.status]);
  const issues = findings.filter(finding => finding.status !== "pass" && finding.code !== "SEO_INDEXABILITY");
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
  const suggestOpening = () => onRecommend(wordPressSeoRequest(
    "[SEO:content] Réécris uniquement le premier paragraphe éditorial existant pour présenter clairement le sujet. Intègre naturellement l’expression cible dans les 80 premiers mots si elle correspond au contenu. Conserve les faits, le reste de la page, les balises, les liens et la langue. Si la demande n’est pas pertinente, choisis unchanged.",
    focus), "SEO_OPENING");
  const current = audit.contentRevision === document.revision;
  const quality = current ? checkedWordPressSeoQuality(audit.quality) : null;
  const level = quality?.level ?? "unknown";
  const shown = filter === "all" ? findings : [...issues, ...findings.filter(finding => finding.code === "SEO_INDEXABILITY")];
  const known = quality?.known ?? audit.coverage.known, total = quality?.total ?? audit.coverage.total;
  const indexingLabel = metrics?.indexability.indexAllowed === true ? qc.indexingAllowed
    : metrics?.indexability.indexAllowed === false && googleIndexingBlocked(null, metrics.indexability.robots) ? qc.noindex : qc.indexingUnknown;
  const categoryOf = (finding: (typeof findings)[number]) => finding.code === "SEO_INDEXABILITY" ? "information" : finding.category ?? wordPressSeoFindingCategory(finding.code);
  const findingCopy = (code: string) => (qc.findings as Record<string, { title: string; advice: string }>)[code];
  return <section className={css.root} aria-label={c.overview} data-quality={level} data-wordpress-seo-quality>
    <header className={css.hero}>
      <div className={css.score} aria-label={`${quality?.score ?? "—"} / 100`} style={{ "--score": `${quality?.score ?? 0}%` } as CSSProperties}><strong>{quality?.score ?? "—"}</strong><span>/100</span></div>
      <div className={css.heroText}><span className={css.eyebrow}>WORDPRESS · SEO</span><h2>{qc.pageQuality}</h2><p>{audit.publicPage?.checked && audit.publicPage.status === 200 ? c.public : c.fragment}</p>
        <div className={css.coverage}><span>{qc.coverage} · {known}/{total}</span><span>{total - known} {c.unknown}</span></div>
      </div>
    </header>
    <div className={css.qualityBreakdown}>
      <div><span>{qc.technical}</span><strong>{quality?.technicalScore ?? "—"}<small>/100</small></strong><p>{qc.technicalHint}</p></div>
      <div><span>{qc.content}</span><strong>{quality?.contentScore ?? "—"}<small>/100</small></strong><p>{qc.contentHint}</p></div>
      <details><summary>{qc.criteriaTitle}</summary><p>{qc.criteria}</p><p>{c.scoreHint}</p></details>
    </div>
    {(!current || level === "unknown") && <p className={css.unknownNotice} role="status">{current ? qc.unknownHint : qc.stale}</p>}
    {metrics && <div className={css.metrics}>
      {[{ label: c.words, value: metrics.wordCount }, { label: "H1", value: metrics.headingCounts.h1 }, { label: c.images, value: metrics.images.total }, { label: c.links, value: metrics.links.total }].map(item => <div key={item.label}><strong>{item.value}</strong><span>{item.label}</span></div>)}
    </div>}
    <div className={css.layout}>
      <div className={css.plan}>
        <div className={css.tabs} role="group" aria-label={c.overview}>
          <button type="button" aria-pressed={filter === "issues"} onClick={() => setFilter("issues")}>{c.priorities}<span>{issues.length}</span></button>
          <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>{c.all}<span>{findings.length}</span></button>
        </div>
        <div className={css.findings} data-wordpress-findings>
          {filter === "issues" && issues.length === 0 && <div className={css.allGood}>
            <span aria-hidden="true">{level === "good" ? "✓" : "?"}</span><h3>{level === "good" ? c.allGood : qc[level]}</h3><p>{level === "good" ? c.allGoodHint : qc.unknownHint}</p><button type="button" onClick={() => setFilter("all")}>{c.all}</button>
          </div>}
          {(["technical", "content", "information"] as const).map(category => shown.some(finding => categoryOf(finding) === category) && <section key={category} className={css.findingGroup} aria-label={qc[category]}>
            <header><h3>{qc[category]} <small>{shown.filter(finding => categoryOf(finding) === category).length}</small></h3><p>{qc[`${category}Hint`]}</p></header>
          {shown.filter(finding => categoryOf(finding) === category).map(finding => <article key={finding.code} className={css.finding} data-status={finding.code === "SEO_INDEXABILITY" ? "information" : finding.status} data-wordpress-indexing={finding.code === "SEO_INDEXABILITY" ? "true" : undefined}>
            <div className={css.findingTop}><span className={css.dot} aria-hidden="true">{finding.code === "SEO_INDEXABILITY" ? "i" : finding.status === "pass" ? "✓" : finding.status === "unknown" ? "?" : "!"}</span><h3>{finding.code === "SEO_INDEXABILITY" ? qc.googleInformation : findingCopy(finding.code)?.title ?? t(`auditTitle_${finding.code}`)}</h3>{finding.code !== "SEO_INDEXABILITY" && <span className={css.status}>{t(`auditStatus_${finding.status}`)}</span>}</div>
            <p>{rankMath&&["SEO_TITLE","SEO_DESCRIPTION"].includes(finding.code)?rm.active:finding.code === "SEO_INDEXABILITY" ? qc.indexingHint : findingCopy(finding.code)?.advice ?? t(`auditAdvice_${finding.code}`)}</p>
            {finding.code === "SEO_TITLE" && metrics?.title.value && <blockquote>{metrics.title.value}<small>{metrics.title.length} {c.chars}</small></blockquote>}
            {finding.code === "SEO_DESCRIPTION" && <blockquote>{metrics?.description.value || c.empty}<small>{metrics?.description.length ?? 0} {c.chars}</small></blockquote>}
            {finding.code === "SEO_H1" && metrics && <div className={css.measure}><span>{c.headingCount}</span><b>H1 · {metrics.headingCounts.h1}</b></div>}
            {finding.code === "SEO_WORD_COUNT" && metrics && <div className={css.measure}><span>{c.words}</span><b>{metrics.wordCount}</b></div>}
            {finding.code === "SEO_IMAGE_ALT" && metrics && <div className={css.measure}><span>{c.images} · {metrics.images.total}</span><b>{metrics.images.missingAlt} {c.missingAlt}</b></div>}
            {(finding.code === "SEO_LINK_TARGET" || finding.code === "SEO_LINK_TEXT") && metrics && <div className={css.measure}><span>{metrics.links.internal} {c.internal} · {metrics.links.external} {c.external}</span><b>{finding.code === "SEO_LINK_TARGET" ? `${metrics.links.invalid} ${c.invalid}` : `${metrics.links.emptyText} / ${metrics.links.total}`}</b></div>}
            {finding.code === "SEO_CANONICAL" && <blockquote><small>{c.canonical}</small>{metrics?.canonicalUrl || c.empty}</blockquote>}
            {finding.code === "SEO_INDEXABILITY" && <blockquote>{indexingLabel}<small>{document.status}{audit.publicPage ? ` · HTTP ${audit.publicPage.status}` : ""}{metrics?.indexability.robots ? ` · robots: ${metrics.indexability.robots}` : ""}</small><small>{qc.indexingNote}</small></blockquote>}
            {finding.code === "SEO_EDITOR_SUPPORT" && <div className={css.measure}><span>{document.editor.kind === "classic" ? "WordPress" : document.editor.kind === "unknown" ? t("workspaceUnknownEditor") : document.editor.kind}</span><b>{document.editableFields.map(field => t(`workspaceField_${field}`)).join(" · ") || c.empty}</b></div>}
            {finding.code === "SEO_H1" && metrics?.headings.filter(heading => heading.level === 1).map((heading, index) => <blockquote key={index}>{heading.text}</blockquote>)}
            {finding.code === "SEO_HEADING_ORDER" && metrics && metrics.headings.length > 0 && <details><summary>{c.details}</summary><ol className={css.headingList}>{metrics.headings.slice(0, 20).map((heading, index) => <li key={index} style={{ paddingInlineStart: `${Math.min(heading.level - 1, 3) * 10}px` }}><b>H{heading.level}</b>{heading.text}</li>)}</ol></details>}
            {finding.code === "SEO_IMAGE_ALT" && metrics?.images.examples?.length ? <details><summary>{c.details}</summary>{metrics.images.examples.map((image, index) => <p className={css.source} key={index}>{image.src.split("/").at(-1)?.split("?")[0] || c.images} · alt {image.alt === null ? "—" : '""'}</p>)}</details> : null}
            {(findingCopy(finding.code) || finding.code === "SEO_INDEXABILITY") && Array.isArray(finding.evidence) && finding.evidence.length > 0 && <details><summary>{qc.evidence}</summary><ul className={css.evidenceList}>{finding.evidence.map((evidence, index) => <li key={index}>{evidence}</li>)}</ul></details>}
            {finding.status !== "pass" && <div className={css.action}>
              {rankMath&&["SEO_TITLE","SEO_DESCRIPTION"].includes(finding.code)?<button type="button" disabled={pending} onClick={()=>globalThis.document.getElementById("wordpress-rank-math-snippet")?.scrollIntoView({block:"start",behavior:"smooth"})}>Rank Math ↘</button>:finding.action?.kind === "ai" && finding.action.instruction
                ? <><button type="button" disabled={pending || !canGenerate || !current} onClick={() => onRecommend(wordPressSeoRequest(finding.action!.instruction!, focus), finding.code)}><span aria-hidden="true">✦</span> {finding.action.fields.includes("title") ? c.aiTitle : finding.action.fields.includes("excerpt") ? c.aiExcerpt : c.ai}</button>
                  {aiPrice && <small>{aiPrice}</small>}
                  <small>{finding.action.fields.some(field => field === "title" || field === "excerpt") ? c.editorialHint : c.preview}</small>
                  {onOpenWordPress && finding.action.fields.some(field => field === "title" || field === "excerpt") && <button type="button" className={css.native} disabled={pending} onClick={onOpenWordPress}>{c.wordpress} <span aria-hidden="true">↗</span></button>}</>
                : onOpenWordPress && <><button type="button" className={css.native} disabled={pending} onClick={onOpenWordPress}>{finding.status === "unknown" ? c.verify : c.wordpress} <span aria-hidden="true">↗</span></button><small>{c.protected}</small></>}
            </div>}
          </article>)}</section>)}
        </div>
      </div>
      <aside className={css.sidebar}>
        <section className={css.panel}><h3>{c.focus}</h3><input aria-label={c.focus} value={focus} maxLength={120} onChange={event => onFocusChange(event.target.value)} /><p>{c.focusHint}</p><p>{qc.focusScope}</p>{focusSignals.length > 0 && <ul className={css.signals}>{focusSignals.map(signal => <li key={signal.label}><span>{signal.label}</span><b data-found={signal.found}>{signal.found ? c.present : c.missing}</b></li>)}</ul>}
          {openingMissing && document.editableFields.includes("content") && Boolean(document.content.raw?.trim()) &&
            (document.content.raw?.length ?? Infinity) <= 12000 && <div className={css.action}>
              <button type="button" disabled={pending || !canGenerate || !current} onClick={suggestOpening}><span aria-hidden="true">✦</span> {c.ai} · {c.opening}</button>
              {aiPrice && <small>{aiPrice}</small>}
              <small>{c.preview}</small>
            </div>}
        </section>
        <section className={css.panel} id="wordpress-rank-math-snippet"><h3>{c.snippet}</h3><div className={css.google}><span>{document.url ?? document.siteUrl}</span><strong>{snippet.title || c.title}</strong><p>{snippet.description || c.description}</p></div>
          {(["title", "description"] as const).map(field => <label className={css.snippetField} key={field}><span>{field === "title" ? c.title : c.description}<small>{[...snippet[field]].length}{rankMath?`/${field==="title"?70:170}`:""} {c.chars}</small></span><textarea rows={field === "title" ? 2 : 3} disabled={pending} maxLength={field === "title" ? rankMath?70:160 : rankMath?170:400} value={snippet[field]} onChange={event => updateSnippet(field, event.target.value)} /><button type="button" disabled={!snippet[field]} onClick={() => void copy(field)}>{copied === field ? c.copied : c.copy}</button></label>)}
          {rankMath&&<details className={css.rankComparison} open={Boolean(draft?.revision===document.revision)}><summary>{rm.before} / {rm.proposal}</summary><div><strong>{rm.before}</strong><p>{rankMath.title||rm.automatic}</p><p>{rankMath.description||rm.automatic}</p></div><div><strong>{rm.proposal}</strong><p>{snippet.title||rm.automatic}</p><p>{snippet.description||rm.automatic}</p></div></details>}
          {rankMath?rankMathControls?.(snippet):<><p>{c.snippetHint}</p>{document.metadata?.seo.source==="rank-math-meta"&&onOpenCompanion&&<button className={css.open} type="button" disabled={pending} onClick={onOpenCompanion}>{wordPressRankMathInstallLabel(locale)} ↗</button>}{onOpenWordPress && <button className={css.open} type="button" onClick={onOpenWordPress}>{c.wordpress} ↗</button>}</>}
        </section>
      </aside>
    </div>
    <section className={css.auditLimits} aria-label={qc.limitsTitle}><h3>{qc.limitsTitle}</h3><p>{qc.limits}</p></section>
  </section>;
}
