"use client";

import {useEffect, useMemo, useRef, useState} from "react";
import {useTranslations} from "next-intl";
import type {SiteWordPressDocument} from "@/lib/sites/workspaceContracts";
import {requestSiteJson} from "./siteConnectionClient";
import {sitePreviewDocument} from "./sitePreview";
import {previewMatches, type TextPart} from "./wordPressText";
import css from "./WordPressManagement.module.css";

type Theme = {html:string; revision:string; scriptsDisabled:boolean; elements:{id:string;text:string;elementorKey?:string}[]};
type Props = {
  accountId:string; target:string; page:SiteWordPressDocument; parts:TextPart[];
  selection:number | null; draft:Record<number,string>; onSelect:(index:number)=>void;
};

// The isolated frame can request a selection by ID. It cannot provide replacement
// text, account context or an operation. The only script allowed by its CSP is
// the local click handler, injected after sanitizing the public document.
function connectCanvas(theme:Theme) {
  const nonce = crypto.randomUUID().replaceAll("-","");
  const source = theme.html.replace("script-src 'nonce-__INRCY_INTERNAL_NONCE__'", "script-src 'nonce-"+nonce+"'");
  const script = '<script nonce="'+nonce+'">'+ `
    addEventListener("DOMContentLoaded", () => {
      const nodes = [...document.querySelectorAll("[data-inrcy-wp-id]")];
      const originals = new Map();
      let selected = null;
      nodes.forEach(node => {
        node.addEventListener("click", event => {
          if (!node.hasAttribute("data-inrcy-ready")) return;
          event.stopPropagation();
          parent.postMessage({kind:"inrcy-wp-pick",id:node.dataset.inrcyWpId},"*");
        });
      });
      addEventListener("message", event => {
        if (event.source !== parent || event.data?.kind !== "inrcy-wp-select") return;
        const {id, ids, values} = event.data;
        for (const node of nodes) {
          const key = node.dataset.inrcyWpId;
          if (!ids.includes(key)) continue;
          node.setAttribute("data-inrcy-ready","");
          node.toggleAttribute("data-inrcy-selected",key === id);
          if (typeof values[key] === "string") {
            if (!originals.has(key)) originals.set(key,[...node.childNodes]);
            if (node.textContent !== values[key]) node.textContent = values[key];
          } else if (originals.has(key)) {
            node.replaceChildren(...originals.get(key));
            originals.delete(key);
          }
        }
        if (selected !== id && id) {
          nodes.find(node => node.dataset.inrcyWpId === id)?.scrollIntoView({block:"center"});
        }
        selected=id;
      });
      parent.postMessage({kind:"inrcy-wp-ready"},"*");
    });
  ` + '</script><style>[data-inrcy-ready]{cursor:text!important}[data-inrcy-ready]:hover,[data-inrcy-selected]{outline:2px solid #7565ed!important;outline-offset:4px;background-color:#776afa14!important}</style>';
  return source.replace('content="no-referrer">', match=>match+script);
}

export default function WordPressCanvas({accountId,target,page,parts,selection,draft,onSelect}:Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const frame = useRef<HTMLIFrameElement>(null);
  const [theme,setTheme] = useState<Theme | null>(null);
  const [loading,setLoading] = useState(Boolean(page.url && page.status==="publish"));
  const [ready,setReady] = useState(false);
  useEffect(()=>{
    if (!page.url || page.status !== "publish") return;
    const controller = new AbortController();
    requestSiteJson<{preview:Theme}>(target,accountId,controller.signal).then(({preview})=>{
      if (!controller.signal.aborted && preview?.scriptsDisabled && preview.revision===page.revision && Array.isArray(preview.elements)
        && preview.html.includes("script-src 'nonce-__INRCY_INTERNAL_NONCE__'")) setTheme(preview);
    }).catch(()=>{}).finally(()=>{if (!controller.signal.aborted) setLoading(false);});
    return ()=>controller.abort();
  },[accountId,page.revision,page.status,page.url,target]);
  const matches = useMemo(()=>previewMatches(parts,theme?.elements ?? []),[parts,theme]);
  const emptyLabel = t("wpEmptyField");
  const source = useMemo(()=>theme ? connectCanvas(theme) : sitePreviewDocument(page.content.rendered, page.siteUrl, emptyLabel),[page,theme,emptyLabel]);
  useEffect(()=>{
    if (!theme) return;
    const handle = (event:MessageEvent)=>{
      if (event.source !== frame.current?.contentWindow || event.origin !== "null") return;
      if (event.data?.kind === "inrcy-wp-ready") setReady(true);
      if (event.data?.kind !== "inrcy-wp-pick") return;
      const index = matches.get(event.data.id);
      if (index !== undefined) onSelect(index);
    };
    window.addEventListener("message",handle);
    return ()=>window.removeEventListener("message",handle);
  },[theme,matches,onSelect]);
  useEffect(()=>{
    if (!theme || !ready) return;
    const values:Record<string,string> = {};
    let id = "";
    for (const [key,index] of matches) {
      if (selection === index) id = key;
      if (draft[index] !== undefined && draft[index] !== parts[index].text) values[key] = draft[index];
    }
    frame.current?.contentWindow?.postMessage({kind:"inrcy-wp-select",id,ids:[...matches.keys()],values},"*");
  },[selection,draft,ready,matches,theme,parts]);
  if (loading) return <p role="status" className={css.loading}>{t("workspaceLoading")}</p>;
  const nativeBody = !page.editableFields.includes("content");
  return <div className={css.reader}>
    <iframe key={theme ? "theme" : "content"} ref={frame} title={t("workspacePreviewCurrent")} sandbox={theme ? "allow-scripts" : ""}
      referrerPolicy="no-referrer" {...{credentialless:""}} srcDoc={source} onLoad={()=>{if (theme) setReady(true);}} />
    <span className={css.canvasHint}>
      {nativeBody && page.editor.kind!=="elementor" && <><strong>WordPress</strong> · {t("wordpressProtectedBody")} </>}
      {!theme ? t("workspacePreviewHint") : matches.size ? t("wpCanvasHint") : t("wpThemeHint")}</span>
  </div>;
}
