"use client";

import {useEffect, useMemo, useRef, useState} from "react";
import {useTranslations} from "next-intl";
import type {SiteWordPressDocument} from "@/lib/sites/workspaceContracts";
import {requestSiteJson} from "./siteConnectionClient";
import {sitePreviewDocument} from "./sitePreview";
import {previewMatches, type TextPart} from "./wordPressText";
import css from "./WordPressManagement.module.css";

type Theme = {html:string; revision:string; scriptsDisabled:boolean; elements:{id:string;text:string;elementorKey?:string;sourceStart?:number;field?:"title"|"content"}[]};
type Props = {
  accountId:string; target:string; page:SiteWordPressDocument; parts:TextPart[];
  selection:number | null; draft:Record<number,string>; onSelect:(index:number)=>void;
  onText:(index:number,value:string)=>void; onImage:(start:number)=>void; image:number|null;
  disabled:boolean; lockedField?:"content"|"meta";
};

// A draft or blocked public page still gets editable text. Start from the
// sanitized reader, remove any author-supplied markers, bind only text leaves.
function fallback(page:SiteWordPressDocument,empty:string) {
  const clean=sitePreviewDocument(page.content.rendered,page.siteUrl,empty);
  const elements:Theme["elements"]=[];
  if(typeof DOMParser==="undefined") return {html:clean,elements};
  const doc=new DOMParser().parseFromString(clean,"text/html");
  doc.querySelectorAll("*").forEach(el=>{
    for(const attr of [...el.attributes]) if (/^(?:data-inrcy|contenteditable|nonce|autofocus)/iu.test(attr.name)) el.removeAttribute(attr.name);
  });
  if(page.elementor?.items.length){
    const paragraphs=page.elementor.items.map(({text,key})=>{
      const p=doc.createElement("p");p.textContent=text;p.dataset.inrcyElementor=key;return p;
    });
    doc.body.replaceChildren(...paragraphs);
  }
  const walker=doc.createTreeWalker(doc.body,NodeFilter.SHOW_TEXT);
  const runs:Text[]=[];
  while(walker.nextNode() && runs.length<2000) {
    const node=walker.currentNode as Text;
    if(node.data.trim() && !node.parentElement?.closest("script,style,noscript,template,textarea,pre,code,select")) runs.push(node);
  }
  for(const node of runs) {
    const id="local-"+elements.length;
    const container=node.parentElement!;
    const span=doc.createElement("span");
    const direct=container!==doc.body && container.childNodes.length===1;
    if(!direct) { node.replaceWith(span); span.append(node); }
    (direct ? container : span).setAttribute("data-inrcy-wp-id",id);
    const key=container.closest("[data-inrcy-elementor]")?.getAttribute("data-inrcy-elementor");
    elements.push({id,text:node.data.trim(),field:"content",...(key ? {elementorKey:key} : {})});
  }
  return {html:"<!doctype html>"+doc.documentElement.outerHTML.replace("script-src 'none'", "script-src 'nonce-__INRCY_INTERNAL_NONCE__'"),elements};
}

// The opaque frame sends only draft text and selections. No message can submit
// a proposal or publish. Never interpolate a remote string in this script.
function connectCanvas(html:string) {
  const nonce = crypto.randomUUID().replaceAll("-","");
  const source = html.replace("script-src 'nonce-__INRCY_INTERNAL_NONCE__'", "script-src 'nonce-"+nonce+"'");
  const script = '<script nonce="'+nonce+'">'+ `
    addEventListener("DOMContentLoaded", () => {
      const nodes = [...document.querySelectorAll("[data-inrcy-wp-id]")];
      const images = [...document.images].filter(el=>!el.closest("nav,header,footer,aside"));
      const send = (kind,id,value) => parent.postMessage({kind,id,value},"*");
      let selected = null, composing = false, pickedImage=null;
      const select = node => {
        if (!node.hasAttribute("data-inrcy-ready")) return;
        selected=node.dataset.inrcyWpId;
        send("inrcy-wp-pick",selected);
      };
      document.addEventListener("click", event=>{
        if(event.target.closest("a,button")) event.preventDefault();
        const editable=event.target.closest("[data-inrcy-ready]");
        if(editable) {select(editable);return;}
        const anchor=event.target.closest("a,button");
        const label=anchor?.querySelector("[data-inrcy-ready]");
        if(label) {label.focus();select(label);}
      });
      document.addEventListener("drop",e=>e.preventDefault());
      document.addEventListener("dragstart",e=>e.preventDefault());
      for (const node of nodes) {
        node.addEventListener("focus",()=>select(node));
        node.addEventListener("beforeinput",e=>{
          if(["insertParagraph","insertLineBreak","insertFromDrop"].includes(e.inputType)) e.preventDefault();
        });
        node.addEventListener("keydown",e=>{
          if(!e.isComposing && (e.key==="Enter" || e.key==="Escape")){e.preventDefault();node.blur();}
        });
        const edit=()=>{
          if(composing || !node.isContentEditable)return;
          send("inrcy-wp-input",node.dataset.inrcyWpId,node.textContent.replaceAll("\\u00a0"," "));
        };
        node.addEventListener("compositionstart",()=>{composing=true;});
        node.addEventListener("compositionend",()=>{composing=false;edit();});
        node.addEventListener("input",edit);
      }
      for(const img of images) {
        const pick=()=>{if(img.dataset.inrcyImage){pickedImage=Number(img.dataset.inrcyImage);send("inrcy-wp-image",img.dataset.inrcyImage);}};
        img.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();pick();});
        img.addEventListener("keydown",e=>{if(e.key==="Enter" || e.key===" "){e.preventDefault();pick();}});
      }
      addEventListener("message", event => {
        if (event.source !== parent || event.data?.kind !== "inrcy-wp-select") return;
        const {id, values, media, image, disabled, label} = event.data;
        for (const node of nodes) {
          const key = node.dataset.inrcyWpId, value=values[key];
          const active=typeof value==="string" && !disabled;
          if(active!==node.hasAttribute("data-inrcy-ready")) {
            node.toggleAttribute("data-inrcy-ready",active);
            node.contentEditable=active?"plaintext-only":"false";
            node.tabIndex=active?0:-1;
            node.setAttribute("role","textbox");
            node.setAttribute("aria-label",label+" · "+node.textContent.slice(0,64));
          }
          node.toggleAttribute("data-inrcy-selected",key === id);
          if (typeof value==="string" && node!==document.activeElement && node.textContent!==value) node.textContent=value;
        }
        const bySrc=new Map();
        for(const img of images) bySrc.set(img.src,bySrc.has(img.src)?null:img);
        for(const item of media) {
          const img=bySrc.get(item.src);
          if(!img) continue;
          if(disabled) {delete img.dataset.inrcyImage;img.tabIndex=-1;}
          else {img.dataset.inrcyImage=String(item.start);img.tabIndex=0;}
          img.toggleAttribute("data-inrcy-selected",item.start===image);
          if(item.start===image && image!==pickedImage)img.scrollIntoView({block:"center"});
        }
        if (selected !== id && id) {
          const chosen=nodes.find(node=>node.dataset.inrcyWpId===id);
          chosen?.scrollIntoView({block:"center"});
        }
        selected=id; pickedImage=image;
      });
      send("inrcy-wp-ready");
    });
  ` + '</script><style>[data-inrcy-ready],[data-inrcy-image]{pointer-events:auto!important;cursor:text!important;user-select:text!important;-webkit-user-select:text!important;caret-color:currentColor!important;outline:1px dashed #7160de77!important;outline-offset:3px;border-radius:3px}[data-inrcy-ready]:empty{display:inline-block;min-width:2em;min-height:1em}[data-inrcy-image]{cursor:pointer!important}[data-inrcy-ready]:hover,[data-inrcy-image]:hover,[data-inrcy-selected],[data-inrcy-ready]:focus{outline:2px solid #7762f8!important;outline-offset:4px;background-color:#776afa14!important}[data-inrcy-ready]::selection{background:#7565ed;color:#fff}</style>';
  return source.replace('content="no-referrer">', match=>match+script);
}

export default function WordPressCanvas({accountId,target,page,parts,selection,draft,onSelect,onText,onImage,image,disabled,lockedField}:Props) {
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
  const emptyLabel=t("wpEmptyField"), label=t("wpText");
  const preview=useMemo(()=>theme ?? fallback(page,emptyLabel),[theme,page,emptyLabel]);
  const matches = useMemo(()=>previewMatches(parts,preview.elements),[parts,preview]);
  const source = useMemo(()=>connectCanvas(preview.html),[preview]);

  const media=useMemo(()=>{
    const list=page.content.blockMap?.media ?? [];
    const images=list.flatMap(({start,src})=>{
      try {return [{start,src:new URL(src,page.url || page.siteUrl).href}];} catch {return [];}
    });
    return images.filter(i=>images.filter(j=>j.src===i.src).length===1);
  },[page]);
  useEffect(()=>{
    const handle = (event:MessageEvent)=>{
      if (event.source !== frame.current?.contentWindow || event.origin !== "null") return;
      const {kind,id,value}=event.data ?? {};
      if(kind==="inrcy-wp-ready") setReady(true);
      if(disabled || typeof id!=="string") return;
      if(kind==="inrcy-wp-image" && media.some(i=>String(i.start)===id)) { onImage(Number(id)); return; }
      const index = matches.get(id);
      if(index===undefined || lockedField===(parts[index].field==="content"?"content":"meta")) return;
      if(kind==="inrcy-wp-pick") onSelect(index);
      if(kind==="inrcy-wp-input" && typeof value==="string" && value.length<=262144) onText(index,value);
    };
    window.addEventListener("message",handle);
    return ()=>window.removeEventListener("message",handle);
  },[matches,onSelect,onText,onImage,disabled,parts,media,lockedField]);
  useEffect(()=>{
    if (!ready) return;
    const values:Record<string,string> = {};
    let id = "";
    for (const [key,index] of matches) {
      if (selection === index) id = key;
      if(lockedField!==(parts[index].field==="content"?"content":"meta")) values[key] = draft[index] ?? parts[index].text;
    }
    frame.current?.contentWindow?.postMessage({kind:"inrcy-wp-select",id,values,media,image,disabled,label},"*");
  },[selection,draft,ready,matches,parts,media,image,disabled,label,lockedField]);
  if (loading) return <p role="status" className={css.loading}>{t("workspaceLoading")}</p>;
  const nativeBody = !page.editableFields.includes("content");
  return <div className={css.reader}>
    <iframe key={theme ? "theme" : "content"} ref={frame} title={t("workspacePreviewCurrent")} sandbox="allow-scripts"
      referrerPolicy="no-referrer" {...{credentialless:""}} srcDoc={source} onLoad={()=>setReady(true)} />
    <span className={css.canvasHint}>
      {nativeBody && page.editor.kind!=="elementor" && <><strong>WordPress</strong> · {t("wordpressProtectedBody")} </>}
      {matches.size ? t("wpCanvasHint") : theme ? t("wpThemeHint") : t("workspacePreviewHint")}</span>
  </div>;
}
