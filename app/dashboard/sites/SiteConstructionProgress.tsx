"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { SiteDesignIdentity } from "@/lib/sites/siteDesignIdentity";
import type { SiteGeneratedImage, SiteGeneratedProject } from "@/lib/sites/generationContracts";
import { requestSiteJson } from "./siteConnectionClient";
import { siteReadDeadline } from "./siteReadDeadline";
import SiteResultThumbnail from "./SiteResultThumbnail";
import css from "./SiteConstructionProgress.module.css";

const stages = ["direction", "writing", "seo"] as const;
type Stage = typeof stages[number];
const labels = ["constructionBrief", "refineModeDesign", "refineModeText", "refineModeSeo", "imagesOpen", "constructionSave"] as const;
const styles = { luxury: "generationStyleLuxury", dynamic: "generationStyleDynamic", authentic: "generationStyleAuthentic" } as const;

/** Poll only the read-only projection of the request currently on screen. */
function useCompletedStages(accountId: string, draftKey: string | null, watching: boolean) {
  const [last, setLast] = useState<{accountId: string; key: string; values: Stage[]} | null>(null);
  useEffect(() => {
    if (!draftKey || !watching) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      const deadline = siteReadDeadline(abort.signal, 8000);
      try {
        const result = await requestSiteJson<{accountId: string; draftKey: string; completedStages: unknown}>(
          "/api/sites/generation-progress?draftKey=" + encodeURIComponent(draftKey), accountId, deadline.signal);
        const values = result.completedStages;
        if (!deadline.signal.aborted && result.accountId === accountId && result.draftKey === draftKey && Array.isArray(values)
          && values.every(value => stages.includes(value))) {
          // A new server attempt can legitimately have fewer completed checkpoints at this key.
          setLast({ accountId, key: draftKey, values: stages.filter(stage => values.includes(stage)) });
        }
      } catch { /* The generation and its recovery own their own error handling. */ }
      finally { deadline.dispose(); }
      if (!abort.signal.aborted) timer = setTimeout(() => { void read(); }, document.hidden ? 10000 : 3000);
    };
    void read();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [accountId, draftKey, watching]);
  return last && last.key === draftKey && last.accountId === accountId ? last.values : [];
}

type Props = {
  accountId: string; draftKey: string | null; watching?: boolean; identity?: SiteDesignIdentity; pageCount: number; brand: string; subject?: string;
  briefReady: boolean; assembled: boolean; mediaDone: number; mediaTotal: number; visualsReady: boolean;
  project?: SiteGeneratedProject | null; logo?: SiteGeneratedImage | null; photo?: SiteGeneratedImage | null;
  recentPhotos?: readonly SiteGeneratedImage[]; error?: string | null; onBack?: () => void; children?: ReactNode;
};

function PageThumbnail({ index }: { index: number }) {
  return <i className={css.thumb} data-layout={index % 4}><b /><span /><em /></i>;
}

export default function SiteConstructionProgress({ accountId, draftKey, watching = true, identity, pageCount, brand, subject, briefReady, assembled,
  mediaDone, mediaTotal, visualsReady, project, logo, photo, recentPhotos, error, onBack, children }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), heading = useId();
  const dialog = useRef<HTMLDialogElement>(null), title = useRef<HTMLHeadingElement>(null), alert = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    (error ? alert : title).current?.focus();
  }, [error]);
  const checkpoints = useCompletedStages(accountId, draftKey, watching);
  const complete = [briefReady, ...stages.map(stage => assembled || checkpoints.includes(stage)), visualsReady, false];
  const mediaFraction = assembled && !visualsReady && mediaTotal > 0 ? Math.min(mediaDone / mediaTotal, .99) : 0;
  const percent = Math.floor((complete.filter(Boolean).length + mediaFraction) * 100 / complete.length);
  const active = complete.indexOf(false);
  const currentLabel = active === 4 && mediaTotal > 0
    ? t("quickStageImagesCount", { done: mediaDone, total: mediaTotal })
    : t(labels[active]);
  const home = project?.pages.find(page => page.id === "home");
  const visual = photo ?? project?.visuals?.hero, mark = logo ?? project?.visuals?.logo;
  const name = brand || project?.title || t("generationStepSite");
  return <dialog ref={dialog} className={css.construction} aria-modal="true" aria-labelledby={heading}
    onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
    onCancel={event => { event.preventDefault(); onBack?.(); }}
    data-site-construction data-style={identity} data-current={active} data-paused={error ? "true" : undefined}>
    <header className={css.heading}><div><p>{t("generationIdentity")}</p><h2 ref={title} tabIndex={-1} id={heading}>{t(error ? "generationStepSite" : "quickGenerating")}</h2></div>
      <div className={css.meta}>{identity ? <span>{t(styles[identity])}</span> : null}<span>{t("pageCountOption", { count:pageCount })}</span></div></header>
    <div className={css.content}>
      <div className={css.canvas} aria-hidden="true">
        <div className={css.stage}>
          {assembled && project && visualsReady ? <div className={css.rendered}><SiteResultThumbnail project={project} label={t("generationPreview")} /></div> :
          <div className={css.sheet} data-composed={complete[1]} data-written={complete[2]} data-brief-ready={briefReady}>
            <div className={css.masthead}>{mark ? <img src={mark.url} alt="" /> : <b>{name}</b>}<i /><i /><i /></div>
            <div className={css.hero}><div className={css.copy}><strong>{assembled && home ? home.title : subject || name}</strong><i /><i /><b /></div>
              <div className={css.photo}>{visual ? <img src={visual.url} alt="" /> : <div className={css.pictureForm}><i /><b /><em /></div>}</div></div>
            <div className={css.modules}><i /><i /><i /></div>
          </div>}
        </div>
        <div className={css.pageRail}>{assembled && recentPhotos?.length
          ? recentPhotos.slice(-5).map(image => <img key={image.id} src={image.url} alt="" />)
          : Array.from({ length: pageCount }, (_, index) => <PageThumbnail key={index} index={index} />)}</div>
      </div>
      <div className={css.readout}>
        <div className={css.gauge}><div><span className={css.readoutLabel}>{error ? t("constructionProgress") : currentLabel}</span><strong>{percent}<small>%</small></strong></div>
          <div className={css.track} role="progressbar" aria-label={t("constructionProgress")} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><i style={{width:percent+"%"}} /></div>
        </div>
        <ol className={css.checkpoints}>{labels.map((label, index) => <li key={label} data-state={complete[index] ? "done" : index === active ? "active" : "pending"} aria-current={index === active ? "step" : undefined}>
          <span className={css.indicator} aria-hidden="true">{complete[index] ? "✓" : ""}</span><span>{t(label)}</span>
          {index===4 && assembled && mediaTotal>0 && !visualsReady ? <small>{mediaDone}/{mediaTotal}</small> : null}
        </li>)}</ol>
        <span className={css.srOnly} role="status" aria-live="polite" aria-atomic="true">{error ? "" : currentLabel + " · " + percent + "%"}</span>
        {error ? <p ref={alert} tabIndex={-1} className={css.error} role="alert">{error}</p> : null}
        {children ? <div className={css.actions}>{children}</div> : null}
      </div>
    </div>
  </dialog>;
}
