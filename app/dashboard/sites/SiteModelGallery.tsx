"use client";

import { useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { siteDesignSystemFor, type SiteDesignSystem } from "@/lib/sites/siteDesignSystems";
import type { SiteDesignIdentity } from "@/lib/sites/siteDesignIdentity";
import { SITE_NEW_PAGE_COUNTS, type SiteNewPageCount } from "@/lib/sites/sitePagePlanning";
import { SITE_DIRECTION_PRESETS, type SiteDirectionPreset } from "./siteQuickCreateDraft";
import css from "./SiteModelGallery.module.css";

type Props = {
  count: SiteNewPageCount;
  choice: SiteDesignIdentity;
  maxPages: number | null;
  disabled: boolean;
  onChoose: (pages: SiteNewPageCount, style: SiteDirectionPreset) => void;
};

const design = (count: SiteNewPageCount, style: SiteDirectionPreset) =>
  siteDesignSystemFor(count, style.toLowerCase() as SiteDesignIdentity)!;
const artwork = (model: SiteDesignSystem) => "/sites/design/" + model.id + ".webp";

function ModelImage({ model, description }: { model: SiteDesignSystem; description: string }) {
  const t = useTranslations("dashboard.siteWorkspace");
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  const title = t("generationPreview") + " · " + model.name;
  return <>
    <div className={css.caption}>
      <div aria-live="polite" aria-atomic="true">
        <h3>{model.name}</h3>
        <span>{description}</span>
      </div>
      {!failed && <button type="button" className={css.zoom} aria-pressed={zoom} aria-label={t("siteModelZoom")}
        title={t("siteModelZoom")} onClick={() => {
          region.current?.scrollTo(0, 0);
          setZoom(!zoom);
          if (!zoom) requestAnimationFrame(() => region.current?.focus({ preventScroll: true }));
        }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6M7 10h6" />{!zoom && <path d="M10 7v6" />}
        </svg>
      </button>}
    </div>
    {failed ? <p className={css.unavailable} role="status">{t("siteModelImageError")}</p> :
      <div className={css.frame}>
        <div className={css.canvas} data-zoom={zoom} ref={region}
          role="region" aria-label={title} tabIndex={zoom ? 0 : -1}>
          <img src={artwork(model)} width={1280} height={800} alt={title} onError={() => setFailed(true)} />
        </div>
      </div>}
  </>;
}

/** Browsing a priced format changes only this local preview, never the subscription or draft. */
export default function SiteModelGallery({ count, choice, maxPages, disabled, onChoose }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const selected = SITE_DIRECTION_PRESETS.find(style => style.toLowerCase() === choice)!;
  const [preview, setPreview] = useState<{ pages: SiteNewPageCount; style: SiteDirectionPreset } | null>(null);
  const current = design(count, selected);
  const pages = preview?.pages ?? count, style = preview?.style ?? selected;
  const model = design(pages, style);
  const styleNames = {
    Luxury: t("generationStyleLuxury"), Dynamic: t("generationStyleDynamic"), Authentic: t("generationStyleAuthentic"),
  };
  const styleDescriptions = {
    Luxury: t("createThemeDescriptionLuxury"), Dynamic: t("createThemeDescriptionDynamic"), Authentic: t("createThemeDescriptionAuthentic"),
  };
  const pageLabel = (size: SiteNewPageCount) => t("pageCountOption", { count: size });
  const price = { 4: t("createPagePrice4"), 6: t("createPagePrice6"), 8: t("createPagePrice8") };
  const plan = { 4: t("pagePlan4"), 6: t("pagePlan6"), 8: t("pagePlan8") };
  const access = (size: SiteNewPageCount) => maxPages === null ? t("siteOptionChecking")
    : size <= maxPages ? t("siteModelAvailable") : t("siteModelUpgrade");

  return <>
    <button className={css.open} type="button" disabled={disabled} data-site-model-gallery
      aria-haspopup="dialog" onClick={() => {
        setPreview({ pages: count, style: selected });
        dialog.current?.showModal();
      }}>
      <span className={css.cover} style={{ backgroundImage: "url('" + artwork(current) + "')" }} aria-hidden="true" />
      <span>
        <strong>{t("siteModelGallery")}</strong>
        <small>{current.name} · {styleNames[selected]} · {pageLabel(count)}</small>
      </span>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 4H4v4m12-4h4v4M8 20H4v-4m12 4h4v-4" />
      </svg>
    </button>
    <dialog ref={dialog} className={css.dialog} aria-labelledby={titleId} data-site-model-dialog
      onClose={() => setPreview(null)} onKeyDown={event => event.stopPropagation()}>
      <header>
        <h2 id={titleId}>{t("siteModelGallery")}</h2>
        <button type="button" className={css.close} aria-label={t("close")} onClick={() => dialog.current?.close()}>×</button>
      </header>
      {preview && <div className={css.layout}>
        <section className={css.sample}>
          <ModelImage key={model.id} model={model} description={styleNames[style] + " · " + pageLabel(pages)} />
          <p>{t("siteModelPreviewNote")}</p>
        </section>
        <section className={css.options}>
          <fieldset>
            <legend>{t("pageCountLabel")}</legend>
            <div className={css.sizes}>
              {SITE_NEW_PAGE_COUNTS.map(size =>
                <button type="button" key={size} aria-pressed={pages === size}
                  onClick={() => setPreview({ pages: size, style })}>{pageLabel(size)}</button>)}
            </div>
            <p>{plan[pages]}</p>
          </fieldset>
          <fieldset>
            <legend>{t("generationStyleLabel")}</legend>
            <div className={css.styles}>
              {SITE_DIRECTION_PRESETS.map(option => {
                const sample = design(pages, option);
                return <button type="button" key={option} data-model-option={sample.id}
                  aria-pressed={style === option} onClick={() => setPreview({ pages, style: option })}>
                  <span className={css.cover} style={{ backgroundImage: "url('" + artwork(sample) + "')" }} aria-hidden="true" />
                  <span><strong>{styleNames[option]}</strong><small>{sample.name}</small></span>
                  {style === option && <span className={css.check} aria-hidden="true">✓</span>}
                </button>;
              })}
            </div>
            <p className={css.styleDescription}>{styleDescriptions[style]}</p>
          </fieldset>
          <footer>
            <p aria-live="polite" aria-atomic="true" data-access={maxPages === null ? "unknown" : pages > maxPages ? "upgrade" : "ready"}>
              <strong>{price[pages]}</strong><span>{access(pages)}</span>
            </p>
            <button type="button" disabled={disabled} onClick={() => {
              dialog.current?.close();
              onChoose(pages, style);
            }}>{t("siteModelUse")} <span aria-hidden="true">→</span></button>
          </footer>
        </section>
      </div>}
    </dialog>
  </>;
}
