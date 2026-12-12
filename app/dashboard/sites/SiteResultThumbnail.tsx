"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import { renderStaticSiteBody, staticSitePreviewUrls } from "@/lib/sites/siteStaticRenderer";
import { staticSiteStylesFor } from "@/lib/sites/siteStaticStyles";
import css from "./SiteQuickCreate.module.css";

const canvasWidth = 1000;

export default function SiteResultThumbnail({ project, label }: { project: SiteGeneratedProject; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setScale(node.clientWidth / canvasWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const document = useMemo(() => {
    const html = renderStaticSiteBody({ project, pageId: "home", urls: staticSitePreviewUrls(project) });
    const policy = "default-src 'none'; script-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src data:; frame-src 'none'; form-action 'none'; base-uri 'none'";
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${staticSiteStylesFor(project)}html,body{margin:0;overflow:hidden!important}</style></head><body>${html}</body></html>`;
  }, [project]);
  return <div ref={box} className={css.resultThumbnail} data-site-result-thumbnail aria-hidden="true" inert>
    {scale > 0 && <iframe title={label} tabIndex={-1} sandbox="" referrerPolicy="no-referrer" srcDoc={document}
      style={{ width: canvasWidth, height: 675, transform: `scale(${scale})` }} />}
  </div>;
}
