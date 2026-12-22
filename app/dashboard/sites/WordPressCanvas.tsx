"use client";

import {useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {useTranslations} from "next-intl";
import {designOptions} from "@/lib/sites/wordpressDesign";
import {widgetProfiles} from "@/lib/sites/wordpressWidgetStyle";
import type {SiteWordPressDocument} from "@/lib/sites/workspaceContracts";
import {invalidatesWordPressRead,recentWordPressTheme,readWordPressTheme,wordPressThemeUnavailable, type WordPressPreviewQualityHandler, type WordPressTheme as Theme} from "./wordPressReads";
import {siteRequestErrorCode} from "./siteConnectionClient";
import {sitePreviewDocument} from "./sitePreview";
import SiteWorkspaceLoading from "./SiteWorkspaceLoading";
import {previewMatches, type TextPart} from "./wordPressText";
import type {LayoutReport, SpacingPreview} from "./WordPressSpacing";
import css from "./WordPressManagement.module.css";

type Props = {
  accountId:string; target:string; page:SiteWordPressDocument; parts:TextPart[];
  selection:number | null; draft:Record<number,string>; onSelect:(index:number)=>void;
  onText:(index:number,value:string)=>void; onImage:(start:number)=>void; image:number|null;
  disabled:boolean; lockedField?:"content"|"meta"; zoom?:number;
  onPreviewQuality?:WordPressPreviewQualityHandler;
  spacing?:SpacingPreview;
  onLayoutReport?:(report:LayoutReport)=>void;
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
      // The sanitized frame cannot replace media. Index each source once
      // rather than scanning every image on every keystroke or selection.
      const bySrc=new Map();
      for(const img of images) bySrc.set(img.src,bySrc.has(img.src)?null:img);
      const send = (kind,id,value) => parent.postMessage({kind,id,value},"*");
      // Measure rendered text in the opaque frame. Report only known widget
      // identifiers and geometry, never markup or commands to the parent.
      const sheet=document.createElement("style");
      document.head.append(sheet);
      const fonts=${JSON.stringify(designOptions.font)};
      const profiles=${JSON.stringify(widgetProfiles)};
      const classic=["heading","text-editor","icon-box","image-box"];
      const types=new Map();
      let spacing=null, tracked=[], lastLayout="", tick=0;
      const widgetId=id=>typeof id==="string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !Object.hasOwn(Object.prototype,id);
      const label=(element,last)=>{
        const profile=profiles[types.get(element.getAttribute("data-id"))];
        if(!profile)return element.querySelector(".elementor-icon-box-title,.elementor-heading-title,h1,h2,h3,h4,h5,h6,p")||element;
        const labels=[...element.querySelectorAll(profile.text)].filter(node=>node.closest(".elementor-widget")===element
          && node.closest("[data-elementor-id]")===element.closest("[data-elementor-id]") && node.getClientRects().length);
        return last?labels.at(-1):labels[0];
      };
      const readLayout=()=>{
        tick=0;
        if(!spacing)return;
        let current="missing";
        const collisions=[];
        for(const [id,element] of tracked){
          const currentWidget=id===spacing.widget;
          const title=label(element,true);
          if(!title||!element.getClientRects().length)continue;
          if(currentWidget)current="ok";
          const next=element.nextElementSibling;
          if(!next?.matches(".elementor-widget:not([data-elementor-id])"))continue;
          const after=label(next,false)||next;
          const r=title.getBoundingClientRect(),s=after.getBoundingClientRect();
          if(r.width && s.width && r.height && s.height && Math.min(r.right,s.right)>Math.max(r.left,s.left)+2
            && Math.min(r.bottom,s.bottom)>Math.max(r.top,s.top)+2){
            if(currentWidget)current="overlap";
            if(collisions.length<12)collisions.push(id);
          }
        }
        const report={widget:spacing.widget,gap:spacing.gap,current,collisions};
        const stamp=JSON.stringify(report);
        if(stamp!==lastLayout){lastLayout=stamp;send("inrcy-wp-layout",String(spacing.page),report);}
      };
      const measure=()=>{if(!tick)tick=requestAnimationFrame(readLayout);};
      const observer=typeof ResizeObserver==="function"?new ResizeObserver(measure):null;
      addEventListener("resize",measure);
      document.fonts?.ready.then(measure);
      const layout=value=>{
        if(!value||!Number.isSafeInteger(value.page)||value.page<1)return;
        const owner='[data-elementor-id="'+value.page+'"]';
        const selector=id=>{
          const kind=types.get(id),s=owner+' .elementor-widget[data-id="'+id+'"]:not('+owner+' [data-elementor-id] *)';
          return profiles[kind]?s+".elementor-widget-"+kind+":not([data-elementor-id],"+owner+" .elementor-widget .elementor-widget)":s;
        };
        if(!spacing||spacing.page!==value.page||spacing.companion!==value.companion||spacing.keys.join(",")!==value.keys.join(",")){
          const allow=new Set(value.keys.filter(widgetId)), found=new Map();
          const extended=typeof value.companion==="string"&&/^1[.](?:[3-9]|[1-9][0-9])[.][0-9]{1,3}$/.test(value.companion);
          const supported=extended?[...classic,...Object.keys(profiles)]:classic;
          const match=owner+" .elementor-widget[data-id]:not([data-elementor-id],"+owner+" [data-elementor-id] *,"+owner+" .elementor-widget .elementor-widget)";
          types.clear();
          for(const node of document.querySelectorAll(match)){
            const id=node.getAttribute("data-id");
            if(!widgetId(id))continue;
            const kinds=supported.filter(type=>node.classList.contains("elementor-widget-"+type));
            const valid=!found.has(id)&&kinds.length===1;
            found.set(id,valid?node:null);
            if(valid)types.set(id,kinds[0]);else types.delete(id);
          }
          tracked=[...found].filter(([id,node])=>node&&allow.has(id));
          observer?.disconnect();
          observer?.observe(document.body);
          for(const [,element] of tracked)observer?.observe(element);
        }
        const rules={...value.values};
        if(widgetId(value.widget)&&value.gap!==undefined)rules[value.widget]=value.gap;
        const published=document.querySelector("style#inrcy-elementor-spacing-inline-css");
        if(published?.sheet)published.sheet.disabled=!!value.values;
        const appearance=document.querySelector("style#inrcy-elementor-appearance-inline-css");
        if(appearance?.sheet)appearance.sheet.disabled=!!value.styles;
        // Keep these rules identical to INRCY_Spacing::enqueue. Replacing
        // the verified map also previews reset/undo of a published rule.
        let css="";
        for(const [id,gap] of Object.entries(rules)){
          if(!types.has(id)||![8,16,24,32,48,64].includes(gap))continue;
          const s=selector(id);
          css+=s+"{margin-bottom:"+gap+"px!important;margin-block-end:"+gap+"px!important;height:auto!important;max-height:none!important}";
          css+=s+">.elementor-widget-container{height:auto!important;max-height:none!important}";
          css+=s+"+.elementor-widget:not([data-elementor-id]){margin-top:0!important;margin-block-start:0!important}";
        }
        const styles={...value.styles};
        if(widgetId(value.widget)&&value.style!==undefined)styles[value.widget]=value.style;
        for(const [id,style] of Object.entries(styles)){
          if(!types.has(id)||!style||typeof style!=="object"||Array.isArray(style))continue;
          const s=selector(id),color=/^#[a-fA-F0-9]{6}$/;
          const profile=profiles[types.get(id)];
          const background=typeof style.background==="string"&&color.test(style.background);
          if(!profile&&background)css+=s+","+s+">.elementor-widget-container{background-color:"+style.background+"!important}";
          let text="";
          if(typeof style.color==="string"&&color.test(style.color))text+="color:"+style.color+"!important;";
          if(Number.isInteger(style.fontSize)&&style.fontSize>=12&&style.fontSize<=96)text+="font-size:"+style.fontSize+"px!important;";
          if(["left","center","right"].includes(style.align))text+="text-align:"+style.align+"!important;";
          if(Number.isInteger(style.lineHeight)&&style.lineHeight>=100&&style.lineHeight<=220)text+="line-height:"+style.lineHeight+"%!important;";
          if(typeof style.font==="string"&&Object.hasOwn(fonts,style.font))text+="font-family:"+fonts[style.font]+"!important;";
          text=text.slice(0,-1);
          if(profile){
            const scope=":not([data-elementor-id],"+owner+" [data-elementor-id] *,"+owner+" .elementor-widget .elementor-widget *)";
            const child=targets=>s+" :is("+targets+")"+scope;
            if(background)css+=child(profile.surface)+"{background-color:"+style.background+"!important}";
            if(text){
              const labels=child(profile.text+",:is("+profile.text+") :is(a,span,strong,b,em,u,small,mark,p,li)");
              const skip=":not(.elementor-icon,.elementor-icon *,.elementor-button-icon,.elementor-button-icon *,.elementor-accordion-icon,.elementor-accordion-icon *,.elementor-toggle-icon,.elementor-toggle-icon *,svg,svg *,.elementor-screen-only)";
              css+=labels+skip+"{"+text+"}";
            }
            if(["left","center","right"].includes(style.align)){
              if(profile.align)css+=child(profile.align)+"{text-align:"+style.align+"!important}";
              if(profile.justify)css+=child(profile.justify)+"{justify-content:"+({left:"flex-start",center:"center",right:"flex-end"})[style.align]+"!important}";
            }
          }else if(text)css+=s+","+s+" :is(.elementor-widget-container,.elementor-heading-title,.elementor-icon-box-title,.elementor-icon-box-description,.elementor-image-box-title,.elementor-image-box-description,p,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,span,a,strong,b,em,u,small,mark):not(.elementor-icon-box-icon,.elementor-icon-box-icon *,.elementor-image-box-img,.elementor-image-box-img *):not("+owner+" [data-elementor-id] *){"+text+"}";
        }
        if(sheet.textContent!==css)sheet.textContent=css;
        if(value.widget && value.widget!==spacing?.widget)tracked.find(pair=>pair[0]===value.widget)?.[1].scrollIntoView({block:"center"});
        spacing=value;
        measure();
      };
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
        layout(event.data.spacing);
      });
      // Reveal the themed frame as soon as styles settle, without waiting
      // for every offscreen image or indefinitely blocking on a remote CSS.
      const styles = [...document.querySelectorAll('link[rel="stylesheet"]')].filter(el=>!el.sheet);
      if (!styles.length) send("inrcy-wp-ready");
      else {
        const ready=()=>send("inrcy-wp-ready");
        Promise.race([
          Promise.all(styles.map(el=>new Promise(done=>{
            el.addEventListener("load",done,{once:true});
            el.addEventListener("error",done,{once:true});
          }))),
          new Promise(done=>setTimeout(done,1500))
        ]).then(ready);
      }
    });
  ` + '</script><style>[data-inrcy-ready],[data-inrcy-image]{pointer-events:auto!important;cursor:text!important;user-select:text!important;-webkit-user-select:text!important;caret-color:currentColor!important;outline:1px dashed #7160de77!important;outline-offset:3px;border-radius:3px}[data-inrcy-ready]:empty{display:inline-block;min-width:2em;min-height:1em}[data-inrcy-image]{cursor:pointer!important}[data-inrcy-ready]:hover,[data-inrcy-image]:hover,[data-inrcy-selected],[data-inrcy-ready]:focus{outline:2px solid #7762f8!important;outline-offset:4px;background-color:#776afa14!important}[data-inrcy-ready]::selection{background:#7565ed;color:#fff}</style>';
  return source.replace('content="no-referrer">', match=>match+script);
}

export function WordPressCanvasLoading({rendering=false}:{rendering?:boolean}) {
  const t = useTranslations("dashboard.siteWorkspace");
  return <div className={css.canvasLoading} data-wordpress-canvas-loading>
    <SiteWorkspaceLoading label={"WordPress · "+t("workspaceLoading")} detail={rendering ? t("workspacePreviewCurrent") : undefined}/>
  </div>;
}

export default function WordPressCanvas(props:Props) {
  const {accountId,target,page}=props;
  return <Canvas key={JSON.stringify([accountId,target,page.kind,page.id,page.revision,page.status,page.url])} {...props}/>;
}

function Canvas({accountId,target,page,parts,selection,draft,onSelect,onText,onImage,image,disabled,lockedField,zoom=1,onPreviewQuality,spacing,onLayoutReport}:Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const frame = useRef<HTMLIFrameElement>(null);
  const published=Boolean(page.url && page.status==="publish");
  // undefined = still loading, null = private page or confirmed theme failure.
  // Never construct the simplified document as a temporary public preview.
  const [theme,setTheme] = useState<Theme | null | undefined>(()=>!published ? null
    : recentWordPressTheme(page,target,accountId) ?? (wordPressThemeUnavailable(page,target,accountId) ? null : undefined));
  const [attempt,setAttempt] = useState(0);
  const [blocked,setBlocked] = useState(false);
  const [ready,setReady] = useState(false);
  const draftInProgress=selection!==null || image!==null || Object.entries(draft).some(([index,value])=>value!==parts[Number(index)]?.text);
  const editing=useRef(draftInProgress);
  useLayoutEffect(()=>{editing.current=draftInProgress;},[draftInProgress]);
  useEffect(()=>{
    if (!published || !attempt && wordPressThemeUnavailable(page,target,accountId)) return;
    const controller = new AbortController();
    readWordPressTheme(page,target,accountId,controller.signal,false,onPreviewQuality).then(preview=>{
      if (!controller.signal.aborted) setTheme(previous => previous !== undefined && editing.current ? previous : preview);
    }).catch(error=>{
      if (controller.signal.aborted) return;
      if (invalidatesWordPressRead(siteRequestErrorCode(error))) {
        setBlocked(true);
      } else if (!recentWordPressTheme(page,target,accountId)) {
        setTheme(previous => previous && editing.current ? previous : null);
      }
    });
    return ()=>controller.abort();
  },[accountId,page,target,published,attempt,onPreviewQuality]);
  const emptyLabel=t("wpEmptyField"), label=t("wpText");
  const preview=useMemo(()=>theme === null ? fallback(page,emptyLabel) : theme,[theme,page,emptyLabel]);
  const matches = useMemo(()=>previewMatches(parts,preview?.elements ?? []),[parts,preview]);
  const html=preview?.html;
  const source = useMemo(()=>html ? connectCanvas(html) : "",[html]);
  useLayoutEffect(()=>setReady(false),[source]);

  const media=useMemo(()=>{
    const list=page.content.blockMap?.media ?? [];
    const images=list.flatMap(({start,src})=>{
      try {return [{start,src:new URL(src,page.url || page.siteUrl).href}];} catch {return [];}
    });
    // A duplicated URL can't identify an editable image unambiguously.
    const counts=new Map<string,number>();
    for (const {src} of images) counts.set(src,(counts.get(src) ?? 0)+1);
    return images.filter(({src})=>counts.get(src)===1);
  },[page]);
  useLayoutEffect(()=>{
    const handle = (event:MessageEvent)=>{
      if (event.source !== frame.current?.contentWindow || event.origin !== "null") return;
      const {kind,id,value}=event.data ?? {};
      if(kind==="inrcy-wp-ready") setReady(true);
      if(kind==="inrcy-wp-layout" && spacing && id===String(page.id) && value && Array.isArray(value.collisions)
        && value.collisions.length<=12 && value.collisions.every((key:unknown)=>typeof key==="string" && spacing.keys.includes(key))
        && value.widget===spacing.widget && value.gap===spacing.gap && ["missing","ok","overlap"].includes(value.current)){
        onLayoutReport?.({widget:value.widget,gap:value.gap,current:value.current,collisions:value.collisions});
        return;
      }
      if(disabled || typeof id!=="string") return;
      if(kind==="inrcy-wp-image" && media.some(i=>String(i.start)===id)) { onImage(Number(id)); return; }
      const index = matches.get(id);
      if(index===undefined || lockedField===(parts[index].field==="content"?"content":"meta")) return;
      if(kind==="inrcy-wp-pick") onSelect(index);
      if(kind==="inrcy-wp-input" && typeof value==="string" && value.length<=262144) onText(index,value);
    };
    window.addEventListener("message",handle);
    return ()=>window.removeEventListener("message",handle);
  },[matches,onSelect,onText,onImage,disabled,parts,media,lockedField,page.id,spacing,onLayoutReport]);
  useEffect(()=>{
    if (!ready) return;
    const values:Record<string,string> = {};
    let id = "";
    for (const [key,index] of matches) {
      if (selection === index) id = key;
      if(lockedField!==(parts[index].field==="content"?"content":"meta")) values[key] = draft[index] ?? parts[index].text;
    }
    frame.current?.contentWindow?.postMessage({kind:"inrcy-wp-select",id,values,media,image,disabled,label,spacing},"*");
  },[selection,draft,ready,matches,parts,media,image,disabled,label,lockedField,spacing]);
  const nativeBody = !page.editableFields.includes("content");
  if (blocked) return <p className={css.workspaceEmpty} role="alert">{t("workspaceErrorChanged")}</p>;
  if (!preview) return <WordPressCanvasLoading/>;
  const simplified=published && !theme;
  // Keep the frame and its editing session alive. Its document reflows to
  // the inverse viewport before the browser scales painting and hit testing.
  const scale=Number.isFinite(zoom) ? Math.min(1.25,Math.max(.5,zoom)) : 1;
  const extent=(100/scale)+"%";
  return <div className={css.reader}>
    {!ready && <WordPressCanvasLoading rendering/>}
    <div className={css.canvasViewport} data-wordpress-viewport data-wordpress-canvas={theme?"theme":"content"} aria-busy={!ready}>
      <iframe key={theme ? "theme" : "content"} ref={frame} title={t("workspacePreviewCurrent")} sandbox="allow-scripts"
        style={{width:extent,height:extent,transform:"scale("+scale+")"}}
        referrerPolicy="no-referrer" {...{credentialless:""}} srcDoc={source} onLoad={()=>setReady(true)} />
    </div>
    {simplified ? <div className={css.canvasFallback}>
      <span>{t("workspacePreviewHint")}</span>
      <button type="button" disabled={disabled || draftInProgress} onClick={()=>{
        setTheme(undefined);setAttempt(current=>current+1);
      }}>{t("connectionRetry")}</button>
    </div> : <span className={css.canvasHint}>
      {nativeBody && page.editor.kind!=="elementor" && <><strong>WordPress</strong> · {t("wordpressProtectedBody")} </>}
      {matches.size ? t("wpCanvasHint") : theme ? t("wpThemeHint") : t("workspacePreviewHint")}</span>}
  </div>;
}
