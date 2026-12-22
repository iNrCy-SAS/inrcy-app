"use client";

import type { Dispatch, ReactNode, SetStateAction } from "react";
import { useLocale, useTranslations } from "next-intl";
import { designCopy } from "./wordPressDesignCopy";

type Props = {
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  mobile: boolean;
  setMobile: Dispatch<SetStateAction<boolean>>;
  expanded: boolean;
  setExpanded: Dispatch<SetStateAction<boolean>>;
  zoomClass: string;
  utilityClass: string;
  showViewport?: boolean;
  children?: ReactNode;
};

const icons = {
  desktop: "M3 4h18v13H3zM12 17v4M8 21h8",
  mobile: "M6 2h12v20H6zM11 18h2",
  expand: "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
  restore: "M9 4v5H4m11-5v5h5M4 15h5v5m6 0v-5h5",
};

function ViewIcon({name}: {name: keyof typeof icons}) {
  return <svg aria-hidden="true" focusable="false" width="17" height="17" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

export default function SiteEditorControls({zoom, setZoom, mobile, setMobile, expanded, setExpanded,
  zoomClass, utilityClass, showViewport = true, children}: Props) {
  const copy = designCopy(useLocale());
  const t = useTranslations("dashboard.siteWorkspace");
  return <>
    {showViewport && !mobile && <div className={zoomClass} role="group" aria-label={copy.zoom} data-site-zoom>
      <button type="button" data-wp-zoom-out aria-label={copy.zoomOut} title={copy.zoomOut}
        disabled={zoom<=50} onClick={()=>setZoom(value=>Math.max(50,value===125 ? 120 : value-10))}>−</button>
      <button type="button" data-wp-zoom-reset aria-label={copy.resetZoom} title={copy.resetZoom}
        onClick={()=>setZoom(100)}><span aria-live="polite">{zoom} %</span></button>
      <button type="button" data-wp-zoom-in aria-label={copy.zoomIn} title={copy.zoomIn}
        disabled={zoom>=125} onClick={()=>setZoom(value=>Math.min(125,value+10))}>+</button>
    </div>}
    <div data-site-viewport className={utilityClass}>
      {showViewport && <>
        <button type="button" title={t("wpMobile")} aria-label={t("wpMobile")} aria-pressed={mobile}
          onClick={()=>setMobile(v=>!v)}><ViewIcon name={mobile?"desktop":"mobile"}/></button>
        <button type="button" title={t("wpFull")} aria-label={t("wpFull")} aria-pressed={expanded}
          onClick={()=>setExpanded(v=>!v)}><ViewIcon name={expanded?"restore":"expand"}/></button>
      </>}
      {children}
    </div>
  </>;
}
