"use client";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import type { SiteGeneratedPageId, SiteGeneratedProject, SiteRefinementMode } from "@/lib/sites/generationContracts";
import type { SiteDomainLaunch } from "@/lib/sites/domainLaunchContracts";
import { renderStaticSiteBody, staticSitePreviewUrls } from "@/lib/sites/siteStaticRenderer";
import { staticSiteStylesFor } from "@/lib/sites/siteStaticStyles";
import css from "./SiteFullPreview.module.css";

type Props = { accountId?:string;project:SiteGeneratedProject;busy:boolean;domain:string|null;technicalUrl:string|null;error:string|null;publicationMatchesPreview?:boolean;canContinue?:boolean;canRefine?:boolean;compositionRequired?:boolean;onCompose?:()=>Promise<void>;
  domainLaunch?:SiteDomainLaunch|null;domainMatchesPreview?:boolean;launchAllowed?:boolean;
  onClose:()=>void;onRefine:(instruction:string,mode?:SiteRefinementMode)=>Promise<void>;onChooseDomain:()=>void;onPublish:()=>void };
export default function SiteFullPreview({accountId,project,busy,domain,technicalUrl,error,publicationMatchesPreview=false,canContinue=true,canRefine=true,compositionRequired=false,onCompose,domainLaunch=null,domainMatchesPreview=false,launchAllowed=false,onClose,onRefine,onChooseDomain,onPublish}:Props){
 const t=useTranslations("dashboard.siteWorkspace"),[pageId,setPageId]=useState<SiteGeneratedPageId>("home"),[editing,setEditing]=useState(false),[instruction,setInstruction]=useState("");
 const [newsWidget,setNewsWidget]=useState<{accountId:string;accent:string;language:string;url:string}|null>(null);
 const [refinementMode,setRefinementMode]=useState<SiteRefinementMode>("auto");
 const panel=useRef<HTMLDivElement>(null),content=useRef<HTMLDivElement>(null),close=useRef<HTMLButtonElement>(null),edit=useRef<HTMLTextAreaElement>(null),modify=useRef<HTMLButtonElement>(null),wasEditing=useRef(false),previousPage=useRef(pageId);
 const urls=staticSitePreviewUrls(project);
 const websiteHtml=renderStaticSiteBody({project,pageId,urls,newsWidget:newsWidget&&newsWidget.accountId===accountId&&newsWidget.accent===project.palette.accent&&newsWidget.language===project.language?{url:newsWidget.url}:null});
 const destinationOf=(link: HTMLAnchorElement | null)=>link && project.pages.find(page=>page.id===link.dataset.sitePage && urls[page.id]===link.getAttribute("href"))?.id;
 // innerHTML can replace the anchors on any commit. Mark local controls before the document's capture listener can receive a user click.
 useLayoutEffect(()=>{
  for(const link of content.current?.querySelectorAll<HTMLAnchorElement>("a[data-site-page]") ?? []){
   if(destinationOf(link)) link.dataset.inrcyUnguardedNavigation="true";
  }
 });
 useEffect(()=>{
  if(!accountId||project.artDirection?.version!==2)return;
  const controller=new AbortController(),accent=project.palette.accent,language=project.language;
  const params=new URLSearchParams({accent,lang:language});
  void fetch("/api/sites/direct/news-widget?"+params,{headers:{"X-Inrcy-Account-Id":accountId},credentials:"same-origin",cache:"no-store",signal:controller.signal})
   .then(response=>response.ok?response.json():null)
   .then(data=>{if(!controller.signal.aborted&&data?.ok&&data.accountId===accountId&&typeof data.widget?.url==="string")setNewsWidget({accountId,accent,language,url:data.widget.url});})
   .catch(()=>undefined);
  return()=>controller.abort();
 },[accountId,project.id,project.artDirection?.version,project.palette.accent,project.language]);
 useEffect(()=>{const previous=document.activeElement,overflow=document.body.style.overflow;document.body.style.overflow="hidden";close.current?.focus({preventScroll:true});return()=>{document.body.style.overflow=overflow;if(previous instanceof HTMLElement)previous.focus({preventScroll:true});};},[]);
 useEffect(()=>{if(editing)edit.current?.focus({preventScroll:true});else if(wasEditing.current)modify.current?.focus({preventScroll:true});wasEditing.current=editing;},[editing]);
 useEffect(()=>{if(previousPage.current!==pageId){previousPage.current=pageId;content.current?.querySelector("main")?.focus({preventScroll:true});}},[pageId]);
 // WebKit can leave focus on body after a mouse click on a toolbar button.
 // Keep the modal keyboard boundary even when the target is outside its tree.
 useEffect(()=>{
  const outsideKey=(event:globalThis.KeyboardEvent)=>{
   if(panel.current?.contains(event.target as Node)||event.defaultPrevented)return;
   if(event.key==="Escape"&&!busy){event.preventDefault();if(editing){setEditing(false);modify.current?.focus({preventScroll:true});}else onClose();}
   else if(event.key==="Tab"){event.preventDefault();close.current?.focus({preventScroll:true});}
  };
  document.addEventListener("keydown",outsideKey);
  return()=>document.removeEventListener("keydown",outsideKey);
 },[busy,editing,onClose]);
 const closeMenu=()=>{content.current?.querySelectorAll('details[data-site-menu][open]').forEach(menu=>menu.removeAttribute("open"));};
 const dismissEditing=()=>{setEditing(false);modify.current?.focus({preventScroll:true});};
 const navigate=(id:SiteGeneratedPageId)=>{closeMenu();setPageId(id);content.current?.scrollTo({top:0,behavior:"instant"});};
 const keys=(event:KeyboardEvent)=>{if(event.key==="Escape"&&!busy){event.preventDefault();const menu=content.current?.querySelector<HTMLDetailsElement>('details[data-site-menu][open]');if(menu){closeMenu();menu.querySelector<HTMLElement>("summary")?.focus();return;}if(editing)dismissEditing();else onClose();}if(event.key!=="Tab")return;const nodes=[...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],summary,select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')||[])].filter(item=>item.offsetParent!==null);if(!nodes.length)return;const first=nodes[0],last=nodes[nodes.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}};
 const liveUrl=domainLaunch?.live&&domainMatchesPreview?domainLaunch.publicUrl:null;
 const includedUrl=technicalUrl&&publicationMatchesPreview&&!domain?technicalUrl:null;
 const recoveredUrl=domainLaunch?.live?(domainMatchesPreview?null:domainLaunch.publicUrl):technicalUrl&&!publicationMatchesPreview?technicalUrl:null;
 return createPortal(<div ref={panel} className={css.screen} role="dialog" aria-modal="true" aria-label={t("quickFullPreview")} data-site-full-preview data-recovered={Boolean(recoveredUrl)||compositionRequired} onKeyDown={keys}>
  <header className={css.toolbar}><button ref={close} className={css.back} onClick={onClose} disabled={busy}>← <span>{t("generationBack")}</span></button><span className={css.caption}>{t("quickFullPreview")}{domain?<small>{t(!launchAllowed&&!domainLaunch?.live?"domainLaunchUnavailable":domainLaunch?.live?"domainLaunchConnected":"quickDomainPending",{domain})}</small>:null}</span><div>{canRefine&&!compositionRequired?<button ref={modify} onClick={()=>setEditing(value=>!value)} disabled={busy||!canContinue}>{t("quickModify")}</button>:null}{!compositionRequired&&!liveUrl&&domainLaunch?.status!=="needs_registration"?<button disabled={busy||!canContinue} onClick={onChooseDomain}>{t("domainOpen")}</button>:null}{compositionRequired?<button className={css.primary} disabled={busy||!canContinue||!onCompose} onClick={()=>{void onCompose?.();}}>{t(busy?"quickApplying":"importCompose")} ✦</button>:liveUrl||includedUrl?<a className={css.primary} href={liveUrl||includedUrl!} target="_blank" rel="noopener noreferrer">{t(liveUrl?"domainLaunchOpen":"launchOpen")} ↗</a>:domainLaunch?.status==="needs_registration"?<button className={css.primary} disabled={busy||!canContinue} onClick={onChooseDomain}>{t("domainOpen")} →</button>:<button className={css.primary} disabled={busy||!canContinue||Boolean(domain&&!launchAllowed)} title={domain&&!launchAllowed?t("domainLaunchUnavailable"):undefined} onClick={onPublish}>{t(domainLaunch&&!domainLaunch.live?"domainLaunchContinue":"quickPublish")} ↗</button>}</div></header>
  {recoveredUrl||compositionRequired?<aside className={css.recovery} role="status"><div><strong>{t(compositionRequired?"importComposeTitle":domainLaunch?.live?"domainLaunchDraftTitle":"quickRecoveredTitle")}</strong><p>{t(compositionRequired?"importComposeLead":domainLaunch?.live?"domainLaunchDraftDiffers":"quickRecoveredHint")}</p>{compositionRequired&&error?<p role="alert">{error}</p>:null}</div>{recoveredUrl?<a href={recoveredUrl} target="_blank" rel="noopener noreferrer">{recoveredUrl} ↗</a>:null}</aside>:null}
  <style>{staticSiteStylesFor(project)}</style>
  {/* Only the validated, escaping application renderer can supply this HTML. */}
  <div ref={content} className={css.website} aria-busy={busy} onClick={event=>{const link=event.target instanceof Element?event.target.closest<HTMLAnchorElement>("a[data-site-page]"):null;const destination=destinationOf(link);if(destination){event.preventDefault();navigate(destination);}}} dangerouslySetInnerHTML={{__html:websiteHtml}}/>
  {editing&&canRefine?<form className={css.editPanel} onSubmit={event=>{
    event.preventDefault();
    if(instruction.trim()&&!busy&&canContinue&&canRefine)void onRefine(instruction.trim(),refinementMode==="auto"?undefined:refinementMode);
  }}>
    <label className={css.refineMode} htmlFor="quick-site-ai-mode">
      <span>{t("refineModeLabel")}</span>
      <select id="quick-site-ai-mode" value={refinementMode} disabled={busy} onChange={event=>{
        const mode=event.target.value;
        if(mode==="auto"||mode==="design"||mode==="text"||mode==="seo")setRefinementMode(mode);
      }}>
        <option value="auto">{t("refineModeAuto")}</option>
        <option value="design">{t("refineModeDesign")}</option>
        <option value="text">{t("refineModeText")}</option>
        <option value="seo">{t("refineModeSeo")}</option>
      </select>
    </label>
    <label htmlFor="quick-site-ai-edit">{t("quickModify")}</label>
    <div><textarea ref={edit} id="quick-site-ai-edit" rows={2} maxLength={1200} value={instruction} placeholder={t("quickModifyHint")} onChange={event=>setInstruction(event.target.value)} disabled={busy}/>
      <button type="submit" className={css.primary} disabled={busy||!canContinue||!instruction.trim()}>{t(busy?"quickApplying":"quickApply")} ✦</button>
      <button type="button" className={css.dismiss} onClick={dismissEditing} disabled={busy} aria-label={t("generationBack")}>×</button>
    </div>{error?<p role="alert">{error}</p>:null}
  </form>:null}
 </div>,document.body);
}
