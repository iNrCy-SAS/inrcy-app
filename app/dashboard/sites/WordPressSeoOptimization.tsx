"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { SiteWordPressChange, SiteWordPressDocument, SiteWordPressSeoAudit } from "@/lib/sites/workspaceContracts";
import type { RankMathSeoTarget } from "@/lib/sites/wordpressRankMathTargets";
import { seoTextChanges } from "./sitePreview";
import { wordPressRankMathCopy } from "./wordPressRankMathCopy";
import { wordPressSeoCopy, wordPressSeoOutcomeCopy, wordPressSeoQualityCopy } from "./wordPressSeoCopy";
import { wordPressSeoOptimizationCopy } from "./wordPressSeoOptimizationCopy";
import { automaticWordPressSeoActions } from "./wordPressSeoQuality";
import css from "./wordPressSeoOptimization.module.css";

export type SeoProjection = { before: number; after: number; corrected: string[] };

type Props = {
  audit: SiteWordPressSeoAudit;
  progress: number;
  status: "running" | "unchanged" | "error";
  error?: string;
  rankMath: boolean;
  native: boolean;
  rankTargets?: RankMathSeoTarget[];
  suggestion: string | null;
  onSnippet: (description: string) => void;
  onReturn: () => void;
  onEdit: () => void;
  onHistory?: () => void;
};

// The server reports completed work. 77 is an optional refinement during verification.
const thresholds = [0, 24, 42, 74, 82];

function useFindingLabel() {
  const t = useTranslations("dashboard.siteWorkspace");
  const { findings } = wordPressSeoQualityCopy(useLocale());
  return (code: string) => (findings as Record<string, {title:string}>)[code]?.title ?? t(`auditTitle_${code}`);
}

export function WordPressSeoProjection({ projection }: { projection: SeoProjection }) {
  const copy = wordPressSeoOptimizationCopy(useLocale());
  const label = useFindingLabel();
  return <div data-wp-seo-projection className={css.estimate} role="status">
    <strong>{copy.estimate} <b>{projection.before}/100 → {projection.after}/100</b></strong>
    <span>{projection.corrected.map(label).join(" · ")}</span>
  </div>;
}

type TextEdit = { before: string; after: string };

function EditPair({ edit }: { edit: TextEdit }) {
  const t = useTranslations("dashboard.siteWorkspace");
  return <div className={css.pair}>
    <div><strong>{t("workspaceBefore")}</strong><p dir="auto">{edit.before || "—"}</p></div>
    <div><strong>{t("workspaceAfter")}</strong><p dir="auto">{edit.after}</p></div>
  </div>;
}

export function WordPressSeoEdits({change}: {change: SiteWordPressChange}) {
  const t = useTranslations("dashboard.siteWorkspace");
  const [index, setIndex] = useState(0);
  const edits = useMemo(() => change.changedFields.flatMap(field => {
    const before = change.before[field] ?? "", after = change.patch[field] ?? "";
    if (before === after) return [];
    const pairs = field === "content" ? seoTextChanges(before, after) : [{before,after}];
    return pairs.map(pair => ({...pair, field}));
  }), [change]);
  const edit = edits[index];
  if (!edit) return null;
  return <section className={css.edits} data-wp-seo-edits>
    {edits.length > 1 && <div className={css.nav}>
      <strong>{t(`workspaceField_${edit.field}`)}</strong>
      <button type="button" aria-label={t("workspacePrevious")} disabled={!index} onClick={()=>setIndex(index-1)}>←</button>
      <span aria-live="polite">{index+1} / {edits.length}</span>
      <button type="button" aria-label={t("workspaceNext")} disabled={index+1===edits.length} onClick={()=>setIndex(index+1)}>→</button>
    </div>}
    <EditPair key={index} edit={edit}/>
  </section>;
}

export type RankSuggestion = { title:string; description:string; seoProjection:SeoProjection };
export type RankReview = RankSuggestion & {
  native: boolean;
  before: SiteWordPressSeoAudit;
  original: NonNullable<SiteWordPressDocument["rankMath"]>;
  state: "proposed" | "uncertain" | "saved";
  after?: SiteWordPressSeoAudit | null;
};

export function WordPressRankReview({review, busy, onApply, onReload, onReturn}: {
  review: RankReview; busy:boolean; onApply:()=>void; onReload:()=>void; onReturn:()=>void;
}) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale();
  const rm = wordPressRankMathCopy(locale,review.native), c = wordPressSeoCopy(locale);
  const copy = wordPressSeoOptimizationCopy(locale), outcome = wordPressSeoOutcomeCopy(locale);
  const {before,after,state,seoProjection} = review;
  const saved = state === "saved";
  return <section className={css.canvas} data-wp-seo-rank-review={state}>
    <div className={css.body}>
      <div className={css.kicker}>{review.native ? rm.title : "WordPress SEO · "+rm.title}</div>
      <h2 aria-live="polite">{saved ? t("workspaceApplied") : state==="uncertain" ? rm.confirmTitle : rm.proposal}</h2>
      {state === "proposed" && <WordPressSeoProjection projection={seoProjection}/>}
      {saved && <strong role="status" data-wordpress-seo-result>{after === undefined ? outcome.checking
        : after?.quality.score == null ? t("workspaceAuditUnavailable")
        : <>SEO · {seoProjection.before}/100 → {after.quality.score}/100
          {seoProjection.before === after.quality.score && <> · {outcome.unchanged}</>}</>}</strong>}
      <div className={css.rankEdits} data-wp-seo-edits>
        {seoProjection.corrected.map(code => {
          const field = code === "SEO_TITLE" ? "title" : "description";
          return <div key={code}><h3>{c[field]}</h3>
            <EditPair edit={{before:before.metrics[field].value || review.original[field] || rm.automatic,after:review[field]}}/>
          </div>;
        })}
      </div>
      <p className={css.hint}>{saved ? rm.note : state === "uncertain" ? rm.uncertain : copy.preserved}</p>
      <div className={css.actions}>
        {state !== "uncertain" && <button type="button" disabled={busy} onClick={onReturn}>← {saved ? rm.title : t("workspaceAudit")}</button>}
        {state === "proposed"
          ? <button type="button" data-wp-seo-rank-apply disabled={busy} onClick={onApply}>{rm.apply} →</button>
          : <button type="button" disabled={busy} onClick={onReload}>{saved ? outcome.retry : rm.reload}</button>}
      </div>
    </div>
  </section>;
}

export default function WordPressSeoOptimization(props: Props) {
  const { audit, progress, status, suggestion } = props;
  const locale = useLocale(), t = useTranslations("dashboard.siteWorkspace");
  const copy = wordPressSeoOptimizationCopy(locale), c = wordPressSeoCopy(locale);
  const label = useFindingLabel();
  const running = status === "running", unchanged = status === "unchanged";
  const active = thresholds.filter(value => progress >= value).length - 1;
  const targets = automaticWordPressSeoActions(audit, props.rankMath);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [status]);
  const score = audit.quality?.score ?? audit.score;
  const current = progress === 77 ? copy.retry : copy.stages[active];
  const topic = audit.metrics?.topicAlignment;
  const topicCheck = unchanged && targets.some(item => item.code === "SEO_TOPIC_ALIGNMENT");
  const hasDraft = unchanged && Boolean(suggestion);
  return <section className={css.canvas} data-wp-seo-optimization={status}>
    <div className={css.body}>
      <div className={css.emblem} aria-hidden="true">
        <svg viewBox="0 0 32 32" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="13" cy="13" r="10"/><path d="m20 20 9 9M7 16l5-5 3 3 4-5"/>
        </svg>
      </div>
      <div className={css.kicker}>iNrCy · WordPress SEO {score != null && <span>{copy.current} <b>{score}/100</b></span>}</div>
      <h2 tabIndex={-1} ref={heading} aria-live="polite">{running ? current : hasDraft ? copy.draft : unchanged ? copy.noGain : copy.failed}</h2>
      {running ? <>
        <p>{props.rankTargets?.length ? wordPressRankMathCopy(locale,props.native).title+" · " + props.rankTargets.map(label).join(" · ")
          : targets.length ? targets.map(item => label(item.code)).join(" · ") : c.overview}</p>
        <div className={css.progress}>
          <div className={css.track} role="progressbar" aria-label={t("wordpressImproveSeo")} aria-valuenow={progress}
            aria-valuemin={0} aria-valuemax={100} aria-valuetext={current+" · "+progress+" %"}>
            <span style={{width:progress+"%"}}/>
          </div>
          <button type="button" disabled>{t("workspaceGenerating")} {progress} %</button>
        </div>
        <ol className={css.stages}>
          {copy.stages.map((name,index) => <li key={name} data-state={index === active ? "active" : index < active ? "done" : "pending"}
            aria-current={index === active ? "step" : undefined}>
            <span aria-hidden="true">{index < active ? "✓" : index + 1}</span>{name}
          </li>)}
        </ol>
        <p className={css.hint}>{copy.preserved}</p>
      </> : <>
        <p role={unchanged ? "status" : "alert"}>{unchanged ? wordPressSeoOutcomeCopy(locale).noGain : props.error}</p>
        {topicCheck && topic && <div className={css.signals}>
          {[{name:c.title, value:topic.title}, {name:"H1", value:topic.h1}].map(({name,value}) => value?.terms > 0 &&
            <span key={name}>{name} · {value.matched}/{value.terms} {wordPressSeoOutcomeCopy(locale).terms}</span>)}
        </div>}
        {unchanged && suggestion && <div className={css.snippet} data-wp-seo-suggestion>
          <strong>{c.description}</strong>
          <span>{audit.metrics.description.length ?? 0} → {[...suggestion].length} {c.chars}</span>
          <p>{suggestion}</p>
          {!props.rankMath && <small>{c.snippetHint}</small>}
        </div>}
        <div className={css.actions}>
          <button type="button" data-wp-seo-return onClick={props.onReturn}>← {t("workspaceAudit")}</button>
          {unchanged && <button type="button" data-wp-seo-edit onClick={props.onEdit}>{t("wpEdit")}</button>}
          {unchanged && suggestion && <button type="button" data-wp-seo-snippet onClick={()=>props.onSnippet(suggestion)}>{copy.use} →</button>}
          {props.onHistory && <button type="button" onClick={props.onHistory}>{t("workspaceHistory")}</button>}
        </div>
      </>}
    </div>
  </section>;
}
