"use client";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import Script from "next/script";
import { useLocale, useTranslations } from "next-intl";
import type { SiteBlockTarget, SiteGeneratedPageId, SiteGeneratedProject, SiteGeneratedSection, SiteRefinementMode } from "@/lib/sites/generationContracts";
import type { SiteDomainLaunch } from "@/lib/sites/domainLaunchContracts";
import { renderStaticSiteBody, staticSitePreviewUrls } from "@/lib/sites/siteStaticRenderer";
import { siteSocialLinks, type SiteSocialLink } from "@/lib/sites/siteSocialLinks";
import { siteBlockNamesSharedRegion, siteSurfaceTint } from "@/lib/sites/siteArtDirection";
import { staticSiteStylesFor } from "@/lib/sites/siteStaticStyles";
import { SITE_NEWS_RESIZE_SCRIPT } from "@/lib/sites/siteStaticNewsResizeScript";
import WordPressDictation from "./WordPressDictation";
import {editSiteSection} from "@/lib/sites/siteSectionEdit";
import SiteManualBlockEditor, { useSiteSurfacePreview, type SectionColor } from "./SiteManualBlockEditor";
import { blockAppearanceStyles } from "@/lib/sites/siteBlockAppearance";
import { generatedAccentText } from "@/lib/sites/generatedProject";
import { generatedSiteSeoSummary, readGeneratedSiteSeo } from "@/lib/sites/generatedSiteSeo";
import type { SiteUsageProps } from "./siteUsage";
import SiteEditFeedback from "./SiteEditFeedback";
import SiteLegalEditor from "./SiteLegalEditor";
import SiteBlockPhotoPicker, {type BlockPhotoChoice,type ReadBlockLibrary} from "./SiteBlockPhotoPicker";
import type { SiteLegalProfile } from "@/lib/sites/siteLegalProfile";
import css from "./SiteFullPreview.module.css";
import GeneratedSiteSeo from "./GeneratedSiteSeo";
import { SITE_EDIT_CREDITS, SITE_SEO_CREDITS } from "@/lib/sites/siteCreditPricing";
import { generatedSiteSeoCopy } from "./generatedSiteSeoCopy";
import SiteEditorControls from "./SiteEditorControls";
import { SiteEditorHost } from "./siteEditorHost";
import { wordPressElementorCopy } from "./wordPressElementorCopy";

type Props = Pick<SiteUsageProps,"aiEdits"|"onRecharge"> & { comparison?:{ alternate: SiteGeneratedProject; restored:boolean; onRestore:()=>Promise<boolean> }; initialEditing?:boolean; initialSeo?:boolean; onManualSave?: (source:SiteGeneratedProject,target:SiteBlockTarget,fields:Pick<SiteGeneratedSection,"title"|"body"|"items"|"cta">)=>Promise<boolean>; onManualProject?: (source:SiteGeneratedProject,next:SiteGeneratedProject)=>Promise<boolean>; onBlockPhoto?: (source:SiteGeneratedProject,target:SiteBlockTarget,choice:BlockPhotoChoice)=>Promise<boolean>;readBlockLibrary?:ReadBlockLibrary;onSaveLegal?: (profile: SiteLegalProfile) => Promise<boolean>; publicationChecking?:boolean;canSelectDomain?:boolean;canManageDomains?:boolean;canPublishTechnical?:boolean; accountId?:string;project:SiteGeneratedProject;busy:boolean;domain:string|null;technicalUrl:string|null;error:string|null;publicationMatchesPreview?:boolean;canContinue?:boolean;canRefine?:boolean;
  verifiedPublicUrl?:string|null;domainLaunch?:SiteDomainLaunch|null;domainMatchesPreview?:boolean;launchAllowed?:boolean;
  onClose:()=>void;onRefine:(instruction:string,mode?:SiteRefinementMode,blockTarget?:SiteBlockTarget,onProgress?:(percent:number)=>void)=>Promise<boolean | void>;onChooseDomain:()=>void;onPublish:(refreshPublicationId?:string)=>void };
export default function SiteFullPreview({comparison,initialEditing=false,initialSeo=false,aiEdits,onRecharge,onManualSave,onManualProject,onBlockPhoto,readBlockLibrary,onSaveLegal,publicationChecking=false,canManageDomains=true,canSelectDomain=canManageDomains,canPublishTechnical=true,accountId,project,busy:working,domain:selectedDomain,technicalUrl,error,publicationMatchesPreview=false,canContinue=true,canRefine=true,verifiedPublicUrl=null,domainLaunch=null,domainMatchesPreview=false,launchAllowed=false,onClose,onRefine,onChooseDomain,onPublish}:Props){
 const host=useContext(SiteEditorHost);
 const [folded,setFolded]=useState(()=>Boolean(host && initialEditing && typeof window!=="undefined" && window.matchMedia("(max-width: 800px)").matches));
 const [dictating,setDictating]=useState(false);
 const [zoom,setZoom]=useState(100),[mobile,setMobile]=useState(false),[expanded,setExpanded]=useState(false);
 const designLabel=wordPressElementorCopy(useLocale()).design;
 const [moreOpen,setMoreOpen]=useState(false);
 const [optionsOpen,setOptionsOpen]=useState(false);
 const morePanel=useRef<HTMLDivElement>(null),moreButton=useRef<HTMLButtonElement>(null),optionsButton=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
   if(!moreOpen)return;
   const outside=(event:PointerEvent)=>{
     if(!morePanel.current?.contains(event.target as Node))setMoreOpen(false);
   };
   document.addEventListener("pointerdown",outside,true);
   return()=>document.removeEventListener("pointerdown",outside,true);
 },[moreOpen]);
 const dismissTools=()=>{
   if(moreOpen){setMoreOpen(false);moreButton.current?.focus();return true;}
   if(optionsOpen){setOptionsOpen(false);optionsButton.current?.focus();return true;}
   return false;
 };
 const [feedback,setFeedback]=useState<{key:string;status:"working"|"verified"|"error"}|null>(null);
 const busy=working||dictating||feedback?.status==="working";
 const seoBaseUrl=(domainLaunch?.live?domainLaunch.publicUrl:verifiedPublicUrl||technicalUrl)??undefined;
 const seoIndexable=Boolean(domainLaunch?.live&&domainMatchesPreview);
 const [pageId,setPageId]=useState<SiteGeneratedPageId>(() => {
   if (!initialSeo || !canRefine) return "home";
   const summary=generatedSiteSeoSummary(project,{baseUrl:seoBaseUrl,indexable:seoIndexable});
   return summary.issues && summary.lowestPageId ? summary.lowestPageId : "home";
 });
 const t=useTranslations("dashboard.siteWorkspace"),[editing,setEditing]=useState(initialEditing),[instruction,setInstruction]=useState("");
 const seoCopy=generatedSiteSeoCopy(useLocale()),[seoOpen,setSeoOpen]=useState(initialSeo);
 const [fieldsDirty,setUnsaved]=useState(false);
 const seoToolbar=useRef<HTMLElement>(null),[seoTop,setSeoTop]=useState(64);
 useLayoutEffect(()=>{
  const header=seoToolbar.current;if(!header)return;
  const measure=()=>setSeoTop(header.offsetTop + header.offsetHeight);
  measure();const observer=new ResizeObserver(measure);observer.observe(header);return()=>observer.disconnect();
 },[]);
 const [method,setMethod]=useState<"manual"|"ai">(onManualSave?"manual":"ai");
 const manual=Boolean(onManualSave && method==="manual");
 const [expandedEdit,setExpandedEdit]=useState<SiteGeneratedProject|null>(null);
 const [alternate,setAlternate]=useState<SiteGeneratedProject|null>(null);
 const [restoredVersion,setRestoredVersion]=useState<SiteGeneratedProject|null>(null);
 const comparing=Boolean(editing && comparison && alternate===comparison.alternate);
 const collapsed=Boolean(comparing || comparison && !manual && expandedEdit!==project);
 const visibleProject=comparing && comparison ? comparison.alternate : project;
 const seoAudit=useMemo(()=>editing && canRefine ? readGeneratedSiteSeo(visibleProject,{baseUrl:seoBaseUrl,indexable:seoIndexable}) : null,
   [editing,canRefine,visibleProject,seoBaseUrl,seoIndexable]);
 const seoPage=seoAudit?.pages.find(item=>item.id===pageId);
 const unlimited=aiEdits?.unlimited===true;
 const studio=aiEdits?.wallet==="studio";
 const seoPrice=studio ? SITE_SEO_CREDITS : 1;
 const canAffordSeo=Boolean(aiEdits && (unlimited || aiEdits.remaining>=seoPrice));
 const recharge=onRecharge && <button type="button" aria-haspopup="dialog" className={css.rechargeLink} onClick={onRecharge}>{t("studioRecharge")}</button>;
 const [newsWidget,setNewsWidget]=useState<{accountId:string;accent:string;language:string;url:string}|null>(null);
 const [profiles,setProfiles]=useState<{accountId:string;projectId:string;links:SiteSocialLink[];refreshPublicationId:string|null}|null>(null);
 const [scope,setScope]=useState(initialEditing && onManualSave ? project.pages[0].id+":0" : project.artDirection?.version === 2 ? "" : "site"), [blockPart,setBlockPart]=useState<SiteBlockTarget["part"]>(initialEditing && onManualSave ? "text" : "auto");
 const blockScopes = useMemo(()=>project.pages.flatMap(page => page.sections.map((section, sectionIndex) => ({
   value: `${page.id}:${sectionIndex}`, pageId: page.id, sectionIndex,
   title: project.artDirection?.version===2 && section.type==="hero" ? section.presentation?.heroHeading??page.title : section.title,
 }))),[project]);
 const selectedBlock = blockScopes.find(item => item.value === scope);
 const selectedPage = project.pages.find(page=>page.id===selectedBlock?.pageId);
 const selectedSection = selectedBlock && selectedPage?.sections[selectedBlock.sectionIndex];
 const colorProject=({colorTarget,shade}:SectionColor)=>({...project,pages:project.pages.map(p=>p!==selectedPage?p:{...p,
   sections:p.sections.map((item,index)=>index!==selectedBlock?.sectionIndex?item:{...item,presentation:{...item.presentation,[colorTarget]:shade}})})});
 const sectionTools=useMemo(()=>selectedBlock && manual && onManualProject ? {
   canUp:!!editSiteSection(project,selectedBlock,"up"),canDown:!!editSiteSection(project,selectedBlock,"down"),canRemove:!!editSiteSection(project,selectedBlock,"remove"),
 } : {},[manual,onManualProject,project,selectedBlock]);
 const modern = project.artDirection?.version === 2;
 const headerSelected = scope === "header" && modern, footerSelected = scope === "footer" && modern, newsSelected = scope === "news" && modern;
 const [newsPart,setNewsPart] = useState<"surface"|"title">("surface");
 const [initialNewsTitle,setInitialNewsTitle]=useState("");
 const surfaceSelected = headerSelected || footerSelected || newsSelected && newsPart === "surface";
 const headerBackground = project.artDirection?.version === 2 ? project.artDirection.headerBackground ?? project.palette.background : project.palette.background;
 const regionBackground = (value:string) => value==="footer" ? project.sharedRegions?.footer?.background ?? siteSurfaceTint(project.palette.background,project.palette.accent) : value==="news" ? project.sharedRegions?.news?.background ?? project.palette.background : headerBackground;
 const [headerColor,setHeaderColor] = useState(headerBackground);
 const hasScope = !blockScopes.length || scope === "site" || headerSelected || footerSelected || newsSelected || Boolean(selectedBlock);
 const outsideBlock = Boolean(!manual && selectedBlock && siteBlockNamesSharedRegion(instruction));
 const photos = [...(project.visuals?.hero ? [project.visuals.hero] : []), ...(project.visuals?.gallery ?? [])];
 const hasPhotos = photos.length > 0;
 const [selectedPhoto,setSelectedPhoto]=useState<{project:SiteGeneratedProject;scope:string;choice:BlockPhotoChoice}|null>(null);
 const directPhotos=Boolean(selectedBlock && blockPart==="images" && onBlockPhoto && readBlockLibrary);
 const photoChoice=directPhotos && selectedPhoto?.project===project && selectedPhoto.scope===scope ? selectedPhoto.choice : null;
 const selectedElement = selectedBlock ? `#inrcy-section-${selectedBlock.pageId}-${selectedBlock.sectionIndex + 1}` : headerSelected ? ".inrcy-site-header" : footerSelected ? ".inrcy-site-footer" : newsSelected ? ".inrcy-site-news" : null;
 const [refinementMode,setRefinementMode]=useState<SiteRefinementMode>("auto");
 const seoRequest=!selectedBlock&&!surfaceSelected&&!newsSelected&&refinementMode==="seo";
 const editPrice=studio ? (seoRequest ? SITE_SEO_CREDITS : SITE_EDIT_CREDITS) : 1;
 const noEdits=aiEdits===null || (!unlimited && aiEdits!==undefined && aiEdits.remaining<editPrice);
 const [blockHasAction,setBlockHasAction]=useState(false);
 const submitting=useRef(false);
 const lastScrolledBlock=useRef<string|null>(null);
 const [pickedExample,setPickedExample]=useState<string|null>(null);
 // Allow a typed request to be retargeted until it succeeds. Region text and photo references are local.
 const resumeEditor=()=>{
   setExpandedEdit(project);
   if(feedback?.status==="verified")setInstruction("");
   setFeedback(null);setRestoredVersion(null);
 };
 const chooseScope=(value:string)=>{
   if(collapsed)resumeEditor();
   if(value!==scope){
     setSelectedPhoto(null);
     if(feedback?.status==="verified" || newsSelected || blockPart==="images" || instruction===pickedExample)setInstruction("");
     setFeedback(null);setRestoredVersion(null);
   }
   setScope(value);
 };
 const keyFor=(value:string)=>JSON.stringify([accountId,project.id,value,blockPart,newsPart,refinementMode,surfaceSelected?headerColor:instruction.trim()]);
 const editKey=keyFor(scope);
 const manualRegion=Boolean(manual && onManualProject && (surfaceSelected || newsSelected));
 const aiRequest=!photoChoice&&!manualRegion;
 const unchangedColor=surfaceSelected && headerColor.toLowerCase()===regionBackground(scope).toLowerCase();
 const invalidNewsTitle=Boolean(manualRegion && newsSelected && newsPart==="title" && (!instruction.trim()||/[<>\r\n\u202a-\u202e\u2066-\u2069]/u.test(instruction)));
 const regionDirty=manualRegion && (surfaceSelected?!unchangedColor:instruction!==initialNewsTitle);
 const justSaved=feedback?.status==="verified"&&feedback.key===editKey;
 const pendingSelection=editing && !justSaved && Boolean(regionDirty||photoChoice);
 const unsaved=fieldsDirty||pendingSelection;
 const editorDirty=unsaved || (editing && !manual && aiRequest && !justSaved && Boolean(instruction.trim()));
 useLayoutEffect(()=>{
   host?.onActivity({busy,dirty:editorDirty});
   return ()=>host?.onActivity(null);
 },[host,busy,editorDirty]);
 const cancelSelection=()=>{
   setSelectedPhoto(null);
   if(surfaceSelected)setHeaderColor(regionBackground(scope));
   else if(newsSelected)setInstruction(initialNewsTitle);
   setFeedback(null);
 };
 const canLeave=()=>{
   if(!unsaved)return true;
   if(!window.confirm(seoCopy.discard))return false;
   if(pendingSelection)cancelSelection();
   return true;
 };
 useEffect(()=>{
   if(!unsaved)return;
   const preventLoss=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
   window.addEventListener("beforeunload",preventLoss);
   return()=>window.removeEventListener("beforeunload",preventLoss);
 },[unsaved]);
 const blocked=busy||!canContinue||!canRefine||!hasScope||outsideBlock||justSaved||invalidNewsTitle||unchangedColor
   ||(aiRequest&&(manual||noEdits))||(manualRegion&&!regionDirty)||(!surfaceSelected&&!instruction.trim()&&!photoChoice);
 const submitRefinement=async()=>{
   if(collapsed||submitting.current||blocked)return;
   const requestText=surfaceSelected?(headerSelected?`Mets le header en ${headerColor}`:headerColor):instruction.trim();
   if(!requestText&&!photoChoice)return;
   const mode=headerSelected?"design":footerSelected?"footer_surface":newsSelected?(newsPart==="title"?"news_title":"news_surface"):selectedBlock||refinementMode==="auto"?undefined:refinementMode;
   const target=selectedBlock?{pageId:selectedBlock.pageId,sectionIndex:selectedBlock.sectionIndex,part:blockPart}:undefined;
   submitting.current=true;
   setFeedback({key:editKey,status:"working"});
   try {
     let verified:boolean|void;
     if (manualRegion && onManualProject && project.artDirection?.version===2) {
       const next=headerSelected ? {...project,artDirection:{...project.artDirection,headerBackground:headerColor}}
         : footerSelected ? {...project,sharedRegions:{...project.sharedRegions,footer:{...project.sharedRegions?.footer,background:headerColor}}}
         : {...project,sharedRegions:{...project.sharedRegions,news:{...project.sharedRegions?.news,...(newsPart==="title"?{title:instruction.trim()}:{background:headerColor})}}};
       verified=await onManualProject(project,next);
     } else verified=target && photoChoice && onBlockPhoto ? await onBlockPhoto(project,target,photoChoice) : target?await onRefine(requestText,mode,target):await onRefine(requestText,mode);
     if(verified && photoChoice)setSelectedPhoto(null);
     if(verified && manualRegion && !surfaceSelected)setInitialNewsTitle(instruction.trim());
     setFeedback({key:editKey,status:verified?"verified":"error"});
   } catch {
     setFeedback({key:editKey,status:"error"});
   } finally { submitting.current=false; }
 };
 const panel=useRef<HTMLDivElement>(null),content=useRef<HTMLDivElement>(null),close=useRef<HTMLButtonElement>(null),edit=useRef<HTMLTextAreaElement>(null),modify=useRef<HTMLButtonElement>(null),wasEditing=useRef(false),previousPage=useRef(pageId);
 const openEditor=()=>{
   if(editing && manual && folded){setFolded(false);return;}
   if(!canLeave())return;
   setMoreOpen(false);setOptionsOpen(false);
   setFolded(false);
   setSeoOpen(false);
   setAlternate(null);setFeedback(null);
   if(!editing && onManualSave){
     setMethod("manual");
     if(selectedBlock?.pageId!==pageId) setScope(blockScopes.find(item=>item.pageId===pageId)?.value ?? "");
     setBlockPart("text");
   }
   setEditing(value=>!value);
 };
 const switchMethod=(next:"manual"|"ai")=>{
   setOptionsOpen(false);
   if(busy||next===method||!canLeave())return;setFolded(false);
   setMethod(next);setFeedback(null);setInstruction(newsSelected && newsPart==="title"?initialNewsTitle:"");
   if(surfaceSelected)setHeaderColor(regionBackground(scope));
   if(next==="manual" && !selectedBlock && !newsSelected && !surfaceSelected)setScope(blockScopes.find(item=>item.pageId===pageId)?.value ?? "");
   if(next==="ai")setExpandedEdit(project);
   if(next==="manual")setBlockPart("text");
   else if(modern && selectedBlock){
     setBlockPart("auto");
     lastScrolledBlock.current=null;
   }
 };
 const urls=useMemo(()=>staticSitePreviewUrls(visibleProject),[visibleProject]);
 // The preview shares the application document. Resolve generated breakpoints
 // and viewport widths against the canvas, without touching published CSS.
 const websiteStyles=useMemo(()=>staticSiteStylesFor(visibleProject)
   .replace(/@media\s*(?=\((?:min|max)-width:)/gu,"@container site-preview ")
   .replace(/(\d)vw\b/gu,"$1cqw"),[visibleProject]);
 const websiteHtml=useMemo(()=>renderStaticSiteBody({
   project:visibleProject,pageId,urls,
   socialLinks:profiles && profiles.accountId===accountId && profiles.projectId===project.id ? profiles.links : [],
   newsWidget:newsWidget && newsWidget.accountId===accountId && newsWidget.accent===project.palette.accent && newsWidget.language===project.language ? {url:newsWidget.url} : null,
 }),[project,visibleProject,pageId,urls,accountId,profiles,newsWidget]);
 const websiteContent=useMemo(()=>({__html:websiteHtml}),[websiteHtml]);
 useSiteSurfacePreview(content,selectedElement,websiteHtml,pendingSelection && surfaceSelected && manualRegion ? headerColor : null,project.palette.text);
 useLayoutEffect(()=>{
   if(!pendingSelection || !newsSelected || surfaceSelected || invalidNewsTitle)return;
   const node=content.current?.querySelector("#inrcy-site-news-title");
   if(!node)return;
   const previous=node.textContent;
   node.textContent=instruction.trim();
   return ()=>{node.textContent=previous;};
 },[pendingSelection,newsSelected,surfaceSelected,invalidNewsTitle,instruction,websiteHtml]);
 // The renderer can supply an action even if the section has no explicit CTA.
 useLayoutEffect(()=>{
   const block=editing && modern && selectedElement ? content.current?.querySelector(selectedElement) : null;
   setBlockHasAction(Boolean(block?.querySelector(".inrcy-site-cta, .inrcy-decision-link")));
 },[editing,modern,selectedElement,websiteContent]);
 const suggestions:string[]=[];
 if(!manual && modern && selectedBlock){
   if(blockPart==="auto" || blockPart==="design"){
     suggestions.push(t("siteEditCenterTitle"));
     if(blockHasAction)suggestions.push(t("siteEditBlueButton"));
   }
   if(blockPart==="auto" || blockPart==="text")suggestions.push(t("siteEditShortenText"));
 }
 // Keep a custom request intact when adding an example. Untouched examples can be swapped.
 const exampleValue=(example:string)=>{
   const value=instruction.trim();
   if(!value || instruction===pickedExample)return example;
   return value.split("\n").includes(example) ? instruction : instruction.trimEnd()+"\n"+example;
 };
 const destinationOf=(link: HTMLAnchorElement | null)=>link && project.pages.find(page=>page.id===link.dataset.sitePage && urls[page.id]===link.getAttribute("href"))?.id;
 // innerHTML can replace the anchors on any commit. Mark local controls before the document's capture listener can receive a user click.
 useLayoutEffect(()=>{
  for(const link of content.current?.querySelectorAll<HTMLAnchorElement>("a[data-site-page]") ?? []){
   if(destinationOf(link)) link.dataset.inrcyUnguardedNavigation="true";
  }
 });
 useEffect(()=>{
  if(!accountId)return;
  const accent=project.palette.accent,language=project.language;
  const params=new URLSearchParams({accent,lang:language,profiles:"compare"});
  let pending:AbortController|null=null;
  const refresh=async()=>{
    // A burst of focus events can otherwise keep cancelling the same read.
    if(pending)return;
    const request=new AbortController();pending=request;
    const deadline=window.setTimeout(()=>request.abort(),15000);
    try {
      const response=await fetch("/api/sites/direct/news-widget?"+params,{headers:{"X-Inrcy-Account-Id":accountId},credentials:"same-origin",cache:"no-store",signal:request.signal});
      const data=response.ok?await response.json():null;
      if(request.signal.aborted)return;
      if(!data?.ok||data.accountId!==accountId){setProfiles(null);setNewsWidget(null);return;}
      const links=siteSocialLinks(data.socialLinks),refreshPublicationId=typeof data.refreshPublicationId==="string"?data.refreshPublicationId:null;
      const url=project.artDirection?.version===2 && typeof data.widget?.url==="string" ? data.widget.url : null;
      setProfiles(previous=>previous?.accountId===accountId&&previous.projectId===project.id&&previous.refreshPublicationId===refreshPublicationId
        &&previous.links.length===links.length&&links.every((link,index)=>previous.links[index].channel===link.channel&&previous.links[index].url===link.url)
        ? previous : {accountId,projectId:project.id,links,refreshPublicationId});
      setNewsWidget(previous=>!url?null:previous?.accountId===accountId&&previous.accent===accent&&previous.language===language&&previous.url===url
        ? previous : {accountId,accent,language,url});
    } catch { if(!request.signal.aborted){setProfiles(null);setNewsWidget(null);} }
    finally { window.clearTimeout(deadline);pending=null; }
  };
  void refresh();
  const onReturn=()=>{if(document.visibilityState==="visible")void refresh();};
  window.addEventListener("focus",onReturn);
  return()=>{pending?.abort();window.removeEventListener("focus",onReturn);};
 },[accountId,project.id,project.artDirection?.version,project.palette.accent,project.language]);
 useEffect(()=>{const previous=document.activeElement,overflow=document.body.style.overflow;document.body.style.overflow="hidden";close.current?.focus({preventScroll:true});return()=>{document.body.style.overflow=overflow;if(previous instanceof HTMLElement)previous.focus({preventScroll:true});};},[]);
 useEffect(()=>{if(editing)edit.current?.focus({preventScroll:true});else if(wasEditing.current)modify.current?.focus({preventScroll:true});wasEditing.current=editing;},[editing]);
 useEffect(()=>{if(previousPage.current!==pageId){previousPage.current=pageId;content.current?.querySelector("main")?.focus({preventScroll:true});}},[pageId]);
 // WebKit can leave focus on body after a mouse click on a toolbar button.
 // Keep the modal keyboard boundary even when the target is outside its tree.
 useEffect(()=>{
  const outsideKey=(event:globalThis.KeyboardEvent)=>{
   if(event.target instanceof Element && event.target.closest("dialog[open]"))return;
   if((host&&!expanded)||panel.current?.contains(event.target as Node)||event.defaultPrevented)return;
   if(event.key==="Escape"&&expanded){event.preventDefault();setExpanded(false);return;}
   if(event.key==="Escape"&&!busy){event.preventDefault();if(dismissTools()||!canLeave())return;if(seoOpen)setSeoOpen(false);else if(editing){setAlternate(null);setEditing(false);modify.current?.focus({preventScroll:true});}else onClose();}
   else if(event.key==="Tab"){event.preventDefault();close.current?.focus({preventScroll:true});}
  };
  document.addEventListener("keydown",outsideKey);
  return()=>document.removeEventListener("keydown",outsideKey);
 });
 const closeMenu=()=>{content.current?.querySelectorAll('details[data-site-menu][open]').forEach(menu=>menu.removeAttribute("open"));};
 const dismissEditing=()=>{if(!canLeave())return;setOptionsOpen(false);setAlternate(null);setEditing(false);setFeedback(null);modify.current?.focus({preventScroll:true});};
 const navigate=(id:SiteGeneratedPageId)=>{closeMenu();setPageId(id);content.current?.scrollTo({top:0,behavior:"instant"});};
 const selectSection=(id:SiteGeneratedPageId,index?:number)=>{
   const chosen=blockScopes.find(item=>item.pageId===id && item.sectionIndex===index)??blockScopes.find(item=>item.pageId===id);
   chooseScope(chosen?.value??"");
   setBlockPart("text");setFolded(false);setOptionsOpen(false);
   lastScrolledBlock.current=null;
 };
 const keys=(event:KeyboardEvent)=>{if(event.target instanceof Element && event.target.closest("dialog[open]"))return;if(event.key==="Escape"&&expanded){event.preventDefault();setExpanded(false);return;}if(event.key==="Escape"&&!busy){event.preventDefault();if(dismissTools())return;if(seoOpen){if(canLeave())setSeoOpen(false);return;}const menu=content.current?.querySelector<HTMLDetailsElement>('details[data-site-menu][open]');if(menu){closeMenu();menu.querySelector<HTMLElement>("summary")?.focus();return;}if(editing)dismissEditing();else onClose();}if(host&&!expanded||event.key!=="Tab")return;const nodes=[...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],summary,input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')||[])].filter(item=>item.offsetParent!==null&&!item.closest("[inert]"));if(!nodes.length)return;const first=nodes[0],last=nodes[nodes.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}};
 useLayoutEffect(() => {
   const container=content.current;
   if(!container)return;
   if(collapsed || !editing || !blockScopes.length){
     container.querySelectorAll("[data-preview-edit]").forEach(button=>button.remove());
     container.querySelectorAll("[data-preview-editable]").forEach(node=>node.removeAttribute("data-preview-editable"));
     container.querySelectorAll<HTMLElement>("[data-preview-anchor]").forEach(node=>{node.removeAttribute("id");delete node.dataset.previewAnchor;});return;
   }
   const add=(node:Element|null,value:string,name:string)=>{
     if(!node)return;
     const existing=node.querySelector<HTMLButtonElement>(":scope > [data-preview-edit]");
     if(existing){existing.disabled=busy;existing.setAttribute("aria-pressed",String(scope===value));return;}
     const button=document.createElement("button");
     button.type="button";button.dataset.previewEdit=value;button.disabled=busy;
     button.setAttribute("aria-pressed",String(scope===value));
     button.textContent="✎";button.setAttribute("aria-label",t("quickModify")+" — "+name);
     button.title=t("quickModify")+" — "+name;node.setAttribute("data-preview-editable","");node.append(button);
   };
   if(modern){
     add(container.querySelector(".inrcy-site-header"),"header",t("blockHeaderLabel"));
     add(container.querySelector(".inrcy-site-footer"),"footer",t("blockFooterLabel"));
     add(container.querySelector(".inrcy-site-news"),"news",t("blockNewsLabel"));
   }else{
     // Historical HTML has one direct section per saved block; mark the preview DOM only.
     container.querySelectorAll<HTMLElement>(".inrcy-site-sections > .inrcy-project-section").forEach((node,index)=>{
       node.id=`inrcy-section-${pageId}-${index+1}`;node.dataset.previewAnchor="true";
     });
   }
   for(const block of blockScopes.filter(item=>item.pageId===pageId)){
     add(container.querySelector(`#inrcy-section-${block.pageId}-${block.sectionIndex+1}`),block.value,block.title);
   }
 },[editing,collapsed,busy,modern,blockScopes,pageId,scope,t,websiteContent]);
 useLayoutEffect(() => {
   if (!selectedElement || !editing) { lastScrolledBlock.current=null; return; }
   const node = content.current?.querySelector<HTMLElement>(selectedElement);
   if (!node) return;
   node.dataset.editingBlock="true";
   if(lastScrolledBlock.current!==selectedElement){
     const viewport=content.current?.getBoundingClientRect();
     const top=node.getBoundingClientRect().top;
     if(!viewport||top<viewport.top||top>viewport.bottom-100)node.scrollIntoView({block:"start",behavior:"instant"});
     lastScrolledBlock.current=selectedElement;
   }
   return () => { delete node.dataset.editingBlock; };
 },[selectedElement,editing,websiteContent,manual,collapsed,scope]);
 const refreshPublicationId=profiles?.accountId===accountId && profiles?.projectId===project.id ? profiles.refreshPublicationId : null;
 const domain=canManageDomains?selectedDomain:null;
 const liveUrl=refreshPublicationId?null:domainLaunch?.live&&domainMatchesPreview?domainLaunch.publicUrl:(!domain && publicationMatchesPreview ? verifiedPublicUrl : null);
 const includedUrl=!refreshPublicationId&&technicalUrl&&publicationMatchesPreview&&!domain?technicalUrl:null;
 const recoveredUrl=domainLaunch?.live?(domainMatchesPreview?null:domainLaunch.publicUrl):technicalUrl&&!publicationMatchesPreview?(verifiedPublicUrl || technicalUrl):null;
 const score=unsaved||seoPage?.score==null?"—":seoPage.score+"/100";
 const activePage=visibleProject.pages.find(page=>page.id===pageId);
 const designActive=editing && manual && blockPart==="design" && !seoOpen;
 const openDesign=()=>{
   if(!canLeave())return;
   setMoreOpen(false);setOptionsOpen(false);setSeoOpen(false);setEditing(true);setMethod("manual");
   setAlternate(null); setExpandedEdit(project); setFeedback(null);
   selectSection(pageId,selectedBlock?.pageId===pageId?selectedBlock.sectionIndex:undefined);
   setBlockPart(designActive?"text":"design");
 };
 const seoButton=canRefine && <button type="button" className={css.seoButton} aria-label={seoCopy.title} aria-pressed={seoOpen} aria-describedby={editing?"site-preview-page-score":undefined}
   title={unsaved?seoCopy.unsaved:seoCopy.title} disabled={busy||!canContinue} onClick={()=>{
     if(!canLeave())return;
     setMoreOpen(false);setEditing(false);setAlternate(null);setSeoOpen(value=>!value);
   }}>
   <span>{seoCopy.title}</span>
   {editing && <strong id="site-preview-page-score" data-site-editor-score={pageId} data-level={unsaved?"unknown":seoPage?.quality.level}>{score}</strong>}
 </button>;
 return createPortal(<div ref={panel} className={css.screen} role={host?"region":"dialog"} aria-modal={host?undefined:true} data-hosted={host?true:undefined} data-expanded={expanded||undefined} aria-label={t("quickFullPreview")} data-site-full-preview data-panel={editing&&canRefine ? (manual?folded?"folded":"right":"bottom"):"closed"} data-editing={editing && canRefine || undefined} data-recovered={Boolean(recoveredUrl)} onKeyDown={keys}>
  <header ref={seoToolbar} className={css.toolbar}>
    <button ref={close} className={css.back} onClick={()=>{if(!canLeave())return;if(seoOpen)setSeoOpen(false);else onClose();}} disabled={busy} aria-label={t("generationBack")}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
      <span>{t("generationBack")}</span>
    </button>
    <span className={css.caption} title={activePage?.title}>{activePage?.navLabel || activePage?.title || t("quickFullPreview")}{domain?<small>{t(!launchAllowed&&!domainLaunch?.live?"domainLaunchUnavailable":domainLaunch?.live?"domainLaunchConnected":"quickDomainPending",{domain})}</small>:null}</span>
    <div inert={comparing} className={css.actions}>
      {canRefine && <button type="button" ref={modify} className={css.modify} onClick={designActive?openDesign:openEditor} aria-pressed={editing&&!designActive} disabled={busy||!canContinue} aria-label={t(onManualSave?"siteDraftEdit":"quickModify")}>
        <span>{t(onManualSave?"siteDraftEdit":"quickModify")}</span>
        <span className={css.shortEdit} aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m15 5 4 4M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15z"/></svg>{t("previewModify")}</span>
      </button>}
      {editing && seoButton}
      {liveUrl||includedUrl?<a className={css.primary} href={liveUrl||includedUrl!} target="_blank" rel="noopener noreferrer">{t(liveUrl?"domainLaunchOpen":"launchOpen")} ↗</a>:domainLaunch?.status==="needs_registration"?<button className={css.primary} disabled={publicationChecking||busy||unsaved||!canContinue} onClick={onChooseDomain}>{t("domainOpen")} →</button>:<button className={css.primary} disabled={publicationChecking||busy||unsaved||!canContinue||!canPublishTechnical||Boolean(domain&&!domainLaunch?.live&&!launchAllowed)} title={unsaved?seoCopy.unsaved:domain&&!launchAllowed?t("domainLaunchUnavailable"):undefined} onClick={()=>onPublish(refreshPublicationId ?? undefined)}>{t(domainLaunch&&!domainLaunch.live?"domainLaunchContinue":"quickPublish")} ↗</button>}
        <div ref={morePanel} className={css.morePanel} data-open={moreOpen} onBlur={event=>{
          if(event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))setMoreOpen(false);
        }}>
          <button type="button" ref={moreButton} className={css.moreButton} data-site-more aria-label={t("previewMore")} aria-expanded={moreOpen} aria-controls="site-preview-tools" onClick={()=>setMoreOpen(open=>!open)}>
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
          </button>
          <div className={css.moreList} id="site-preview-tools" onClick={event=>{
            if(event.target instanceof Element && event.target.closest("[data-site-viewport]"))setMoreOpen(false);
          }} role="group" aria-label={t("previewMore")}>
            {domain && <small className={css.menuDomain}>{domain}</small>}
            {!editing && seoButton}
            {modern && canRefine && onManualSave && onManualProject && <button type="button" className={css.design}
              disabled={busy||!canContinue} aria-pressed={designActive} onClick={openDesign}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
                <path d="M12 3a9 9 0 0 0 0 18h1a2 2 0 0 0 1-3.7 1.5 1.5 0 0 1 1-2.8h2a4 4 0 0 0 4-4C21 6.4 17 3 12 3z M7 10h.01M10 6h.01M15 7h.01M6 14h.01"/>
              </svg>{designLabel}
            </button>}
            {!seoOpen && <SiteEditorControls zoom={zoom} setZoom={setZoom} mobile={mobile} setMobile={setMobile}
              expanded={expanded} setExpanded={setExpanded} zoomClass={css.canvasZoom} utilityClass={css.utility} />}
            {canSelectDomain&&!liveUrl&&domainLaunch?.status!=="needs_registration"?<button disabled={publicationChecking||busy||unsaved||!canContinue} onClick={()=>{setMoreOpen(false);onChooseDomain();}}>{!canManageDomains&&selectedDomain?selectedDomain:t("domainOpen")}</button>:null}
            {onSaveLegal && accountId && modern && <SiteLegalEditor key={accountId + project.id} accountId={accountId} initial={project.legalProfile ?? {}} busy={busy || unsaved || !canContinue} onSave={onSaveLegal} />}
            {!canPublishTechnical&&!liveUrl&&!includedUrl?<span role="status">{t("publicationDeploymentPending")}</span>:null}
          </div>
        </div>
    </div>
  </header>
  {recoveredUrl?<aside className={css.recovery} role="status"><div><strong>{t(domainLaunch?.live?"domainLaunchDraftTitle":"quickRecoveredTitle")}</strong><p>{t(domainLaunch?.live?"domainLaunchDraftDiffers":"quickRecoveredHint")}</p></div><a href={recoveredUrl} target="_blank" rel="noopener noreferrer">{recoveredUrl} ↗</a></aside>:null}
  <style>{websiteStyles}</style>
  {newsWidget && <Script id="inrcy-static-news-resize" strategy="afterInteractive">{SITE_NEWS_RESIZE_SCRIPT}</Script>}
  {/* Only the validated, escaping application renderer can supply this HTML. */}
  <div ref={content} className={css.website} inert={seoOpen} aria-busy={busy} data-mobile={mobile || undefined}
   style={{zoom:mobile ? 1 : zoom / 100}} data-pick-block={editing && !collapsed && blockScopes.length>0 || undefined} onClick={event=>{
    setOptionsOpen(false);
    if (!(event.target instanceof Element)) return;
    if(comparing){if(event.target.closest("a"))event.preventDefault();return;}
    const button=event.target.closest<HTMLButtonElement>("[data-preview-edit]");
    if(button && editing && !busy){
      const value=button.dataset.previewEdit!;
      if(value===scope){
        setFolded(false);
        if(!manual)edit.current?.focus({preventScroll:true});
        return;
      }
      if(!canLeave())return;
      setFolded(false);chooseScope(value);setBlockPart(!manual && modern ? "auto" : "text");
      if(["header","footer","news"].includes(value)){setHeaderColor(regionBackground(value));setNewsPart("surface");}
      requestAnimationFrame(()=>{if(["header","footer","news"].includes(value))panel.current?.querySelector<HTMLInputElement>("#quick-site-header-color")?.focus({preventScroll:true});else edit.current?.focus({preventScroll:true});});return;
    }
    if(editing && !collapsed && !busy) {
      const field=event.target.closest<HTMLElement>("h1,h2,h3,h4,h5,h6,li,p,a.inrcy-site-cta,img,summary,[data-site-inline]");
      const owner=field?.closest<HTMLElement>('[id^="inrcy-section-"]');
      const target=owner && blockScopes.find(item=>owner.id==="inrcy-section-"+item.pageId+"-"+(item.sectionIndex+1));
      if(target && field) {
        if(field.closest("a,summary"))event.preventDefault();
        const isImage=field.tagName==="IMG" && modern && (hasPhotos||onBlockPhoto);
        if(scope!==target.value || Boolean(isImage)!==(blockPart==="images")){
          if(!canLeave())return;
          chooseScope(target.value);setBlockPart(isImage?"images":!manual && modern?"auto":"text");
        }
        if(isImage || (host && manual && window.matchMedia("(max-width: 800px)").matches))setFolded(false);
        if(manual && !field.isContentEditable && !isImage)requestAnimationFrame(()=>{
          const node=field.matches("[data-site-inline]") ? field : field.querySelector<HTMLElement>("[data-site-inline]");
          node?.focus({preventScroll:true});
        });
        return;
      }
    }
    const destination=destinationOf(event.target.closest<HTMLAnchorElement>("a[data-site-page]"));
    if(destination){
      event.preventDefault();
      if(editing && pageId!==destination && (selectedBlock || newsSelected)){
        if(busy||!canLeave())return;
        if(manual)selectSection(destination);else chooseScope("");
      }
      navigate(destination);return;
    }
    if (!editing || collapsed || busy || event.target.closest("a,button,summary,input,label,iframe,video")) return;
    const node=event.target.closest<HTMLElement>('[id^="inrcy-section-"]');
    const chosen=node && blockScopes.find(item=>node.id===`inrcy-section-${item.pageId}-${item.sectionIndex+1}`);
    if(chosen){
      if(chosen.value===scope){setFolded(false);return;}
      if(!canLeave())return;
      chooseScope(chosen.value);setBlockPart(!manual && modern ? "auto" : "text");setFolded(false);
    }
  }} dangerouslySetInnerHTML={websiteContent}/>
  {editing && canRefine && manual && <button type="button" className={css.foldTab} aria-label={t(folded?"wpExpand":"wpCollapse")} title={t(folded?"wpExpand":"wpCollapse")} aria-expanded={!folded} onClick={()=>setFolded(v=>!v)}>
    {host && folded && !unsaved && <span>{t("previewModify")}</span>}
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={folded?"m15 6-6 6 6 6":"m9 6 6 6-6 6"}/></svg>
  </button>}
  {editing&&canRefine?<form hidden={manual && folded} className={css.editPanel} data-options={optionsOpen} data-collapsed={collapsed} aria-label={t("quickModify")} onChange={()=>{setRestoredVersion(null);setFeedback(null);}} onSubmit={event=>{
    event.preventDefault();
    void submitRefinement();
  }}>
    <button type="button" className={css.dismiss} onClick={dismissEditing} disabled={busy} aria-label={t("close")}>×</button>
    {comparison && <div className={css.comparison} data-site-comparison>
      <div role="group" aria-label={t("quickFullPreview")}>
        <button type="button" disabled={busy||unsaved} aria-pressed={comparing!==comparison.restored} onClick={()=>{setExpandedEdit(null);setAlternate(comparison.restored?null:comparison.alternate);}}>{t("siteEditBefore")}</button>
        <button type="button" disabled={busy||unsaved} aria-pressed={comparing===comparison.restored} onClick={()=>{setExpandedEdit(null);setAlternate(comparison.restored?comparison.alternate:null);}}>{t("siteEditAfter")}</button>
      </div>
      <button type="button" disabled={busy||unsaved||!canContinue} onClick={async()=>{
        if(submitting.current||unsaved)return;
        submitting.current=true;
        try {
          if(await comparison.onRestore()){
            setRestoredVersion(project);setAlternate(null);setFeedback(null);setInstruction("");
            const surface=comparison.alternate;
            if(selectedBlock){
              const sections=surface.pages.find(item=>item.id===selectedBlock.pageId)?.sections;
              if(sections?.length)setScope(selectedBlock.pageId+":"+Math.min(selectedBlock.sectionIndex,sections.length-1));
            }
            if(newsSelected && newsPart==="title"){
              const title=surface.sharedRegions?.news?.title??"";
              setInstruction(title);setInitialNewsTitle(title);
            }
            if(surfaceSelected && surface.artDirection?.version===2)setHeaderColor(headerSelected ? surface.artDirection.headerBackground??surface.palette.background : footerSelected ? surface.sharedRegions?.footer?.background??siteSurfaceTint(surface.palette.background,surface.palette.accent) : surface.sharedRegions?.news?.background??surface.palette.background);
          }
        } finally { submitting.current=false; }
      }}><span aria-hidden="true">{comparison.restored?"↷":"↶"}</span> {t(comparison.restored?"siteEditRedo":"siteEditUndo")}</button>
      {manual && !collapsed && restoredVersion && restoredVersion!==project && <small role="status">{t("siteEditRestoreDone")}</small>}
      {collapsed && <div className={css.resumeEdit}>
        <small role={error?"alert":"status"}>{error || (comparing ? t(comparison.restored?"siteEditBefore":"siteEditAfter")+" · "+t("siteEditInPreview") : restoredVersion && restoredVersion.id===project.id && restoredVersion!==project ? t("siteEditRestoreDone") : t("siteEditInPreview"))}</small>
        {!manual && <button type="button" disabled={busy||!canContinue||comparing} onClick={()=>{
          resumeEditor();requestAnimationFrame(()=>edit.current?.focus({preventScroll:true}));
        }}>{t("quickModify")} →</button>}
      </div>}
    </div>}
    {!collapsed && <>
    {!manual && <button type="button" ref={optionsButton} data-site-options className={css.optionsToggle}
      disabled={busy} aria-expanded={optionsOpen} aria-label={t("previewOptions")} onClick={()=>setOptionsOpen(value=>!value)}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
        <path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>
      </svg>
      <span>{optionsOpen?t("previewOptions"):selectedBlock ? selectedBlock.title : t(headerSelected?"blockHeaderLabel":footerSelected?"blockFooterLabel":newsSelected?"blockNewsLabel":scope==="site"?"blockScopeGlobal":"blockScopeChoose")}</span>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    </button>}
    {onManualSave && <div className={css.editMethods}>
      <button type="button" aria-pressed={manual} disabled={busy} onClick={()=>switchMethod("manual")}>{t("siteEditManual")}</button>
      {!manual && <button type="button" aria-pressed="true" disabled={busy} onClick={()=>switchMethod("ai")}>{t("siteEditAi")}</button>}
    </div>}
    {!manual && !photoChoice && aiEdits===null && <p className={css.creditStatus} role="status">{t("workspaceErrorQuota")}</p>}
    {!manual && !photoChoice && aiEdits && <p className={css.creditStatus} role="status">{unlimited ? t("siteCreditsUnlimited") : studio ?
      <>{t("studioCost",{cost:editPrice})} · {t("studioBalance",{remaining:aiEdits.remaining})}{noEdits && <> <span>{recharge}</span></>}</>
      : <>{t("siteEditsRemaining",{remaining:aiEdits.remaining,total:aiEdits.limit})} · {t(noEdits ? "siteEditsExhausted" : "siteEditCreditCost")}</>}</p>}
    {blockScopes.length>0?<label className={css.refineMode} htmlFor="quick-site-ai-scope">
      <span>{t("blockScopeLabel")}</span><select id="quick-site-ai-scope" disabled={busy} value={scope} onChange={event=>{
        const value=event.target.value, target=blockScopes.find(item=>item.value===value);
        if(!canLeave())return;
        chooseScope(value);setBlockPart(!manual && modern ? "auto" : "text");if(["header","footer","news"].includes(value)){setHeaderColor(regionBackground(value));setNewsPart("surface");}if(value==="news")navigate("home");if(target)navigate(target.pageId);
      }}>
        <option value="" disabled>{t("blockScopeChoose")}</option>{modern ? <><option value="header">{t("blockHeaderLabel")}</option><option value="footer">{t("blockFooterLabel")}</option><option value="news">{t("blockNewsLabel")}</option></> : null}{!manual && <option value="site">{t("blockScopeGlobal")}</option>}
        {project.pages.map(page=><optgroup key={page.id} label={page.navLabel||page.title}>{blockScopes.filter(item=>item.pageId===page.id).map(item=><option key={item.value} value={item.value}>{item.sectionIndex+1}. {item.title}</option>)}</optgroup>)}
      </select>
    </label>:null}
    {newsSelected?<label className={css.refineMode} htmlFor="quick-site-news-part"><span>{t("refineModeLabel")}</span>
      <select value={newsPart} disabled={busy} id="quick-site-news-part" onChange={event=>{
        if(!canLeave())return;
        const part=event.target.value==="title"?"title":"surface";setNewsPart(part);
        if(part==="title"){
          const title=project.sharedRegions?.news?.title ?? content.current?.querySelector("#inrcy-site-news-title")?.textContent ?? "";
          setInstruction(title);setInitialNewsTitle(title);
        }else setHeaderColor(regionBackground(scope));
      }}>
        <option value="surface">{t("blockSurfaceLabel")}</option><option value="title">{t("blockNewsTitle")}</option>
      </select></label>:null}
    {surfaceSelected?<label data-site-color className={css.refineMode} htmlFor="quick-site-header-color"><span>{t(headerSelected?"blockHeaderColor":"blockSurfaceLabel")}</span>
      <input id="quick-site-header-color" type="color" value={headerColor} disabled={busy} onChange={event=>setHeaderColor(event.target.value)} />
    </label>:newsSelected?null:selectedBlock?<label className={css.refineMode} htmlFor="quick-site-block-mode">
      <span>{t("refineModeLabel")}</span><select id="quick-site-block-mode" value={modern ? blockPart : "text"} disabled={busy || !modern} onChange={event=>{if(!canLeave())return;setBlockPart(event.target.value as SiteBlockTarget["part"]);if(feedback?.status==="verified"||blockPart==="images"||instruction===pickedExample)setInstruction("");}}>
        {modern ? <>{manual && onManualProject && <option value="design">{designLabel}</option>}{!manual && <><option value="auto">{t("refineModeAuto")}</option><option value="design">{t("refineModeDesign")}</option></>}<option value="images" disabled={!hasPhotos&&!onBlockPhoto}>{t("imagesOpen")}</option></>:null}
        <option value="text">{t("refineModeText")}</option>
      </select>
    </label>:<label className={css.refineMode} htmlFor="quick-site-ai-mode">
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
    </label>}
    {directPhotos && readBlockLibrary ? <SiteBlockPhotoPicker key={scope} photos={photos} busy={busy} choice={photoChoice} readLibrary={readBlockLibrary} onChoose={choice=>{setSelectedPhoto(choice?{project,scope,choice}:null);setInstruction("");setFeedback(null);}}/> : selectedBlock && blockPart === "images" && hasPhotos ? <label data-site-photo className={css.refineMode} htmlFor="quick-site-block-photo">
      <span>{t("imagesOpen")}</span><select id="quick-site-block-photo" disabled={busy} value="" onChange={event=>{
        if(event.target.value)setInstruction(t("blockPhotoUse",{number:Number(event.target.value)}));
      }}><option value="" disabled>{t("blockImagesHint")}</option>{photos.map((photo,index)=><option key={photo.id} value={index+1}>{index+1}. {photo.alt}</option>)}</select>
    </label>:null}
    {manual && selectedBlock && selectedPage && selectedSection && blockPart !== "images" && onManualSave &&
      <SiteManualBlockEditor key={JSON.stringify([scope,project.id,selectedSection,designActive])} section={selectedSection} heading={selectedBlock.title}
        design={designActive} onCloseDesign={()=>setBlockPart("text")}
        onDirtyChange={setUnsaved} canvas={content} selector={selectedElement} source={websiteHtml}
        {...sectionTools} canAdd={selectedPage.sections.length<6} canColor={modern} invalidHint={seoCopy.invalid}
        paletteText={project.palette.text} previewColor={op=>blockAppearanceStyles(colorProject(op),generatedAccentText,pageId)}
        onCommand={onManualProject && (async op=>{
          const color=typeof op==="object" && "colorTarget" in op;
          const next=color ? colorProject(op) : editSiteSection(project,selectedBlock,op);
          if(!next)return false;
          setFeedback({key:editKey,status:"working"});
          try{
            if(!await onManualProject(project,next)){setFeedback(null);return false;}
          }catch{setFeedback(null);return false;}
          const nextIndex=selectedBlock.sectionIndex+(color?0:op==="up"?-1:op==="remove"?0:1);
          const newScope=selectedBlock.pageId+":"+Math.min(nextIndex,next.pages.find(p=>p.id===selectedBlock.pageId)!.sections.length-1);
          setScope(newScope);
          setFeedback({key:keyFor(newScope),status:"verified"});return true;
        })}
        longForm={project.editorialVolume==="long-form-v1"} busy={busy||!canContinue}
        onSave={async fields=>{
          setFeedback({key:editKey,status:"working"});
          try {
            const saved=await onManualSave(project,{pageId:selectedBlock.pageId,sectionIndex:selectedBlock.sectionIndex,part:"text"},fields);
            setFeedback(saved ? {key:editKey,status:"verified"} : null);
            return saved;
          } catch { setFeedback(null); return false; }
        }}/>}
    {(!manual || newsSelected) && !surfaceSelected && !photoChoice && <div className={css.requestField}><label htmlFor="quick-site-ai-edit">{t(newsSelected?"blockNewsTitleInstruction":"workspaceInstruction")}</label>
      {suggestions.length>0 && <div className={css.examples} role="group" aria-label={t("siteEditExamples")} data-site-edit-examples>
        {suggestions.map(example=>{
          const value=exampleValue(example);
          return <button key={example} type="button" aria-controls="quick-site-ai-edit" disabled={busy || value.length>1200}
            onClick={()=>{
              setPickedExample(value===example ? example : null);
              setOptionsOpen(false);
              setFeedback(null);setRestoredVersion(null);setInstruction(value);
              requestAnimationFrame(()=>edit.current?.focus({preventScroll:true}));
            }}>{example}</button>;
        })}
      </div>}
      {!manual && <WordPressDictation value={instruction} onChange={value=>{setPickedExample(null);setInstruction(value);setFeedback(null);}} maxLength={newsSelected?120:1200} onBusyChange={setDictating} disabled={busy}/>}
      <textarea ref={edit} id="quick-site-ai-edit" rows={2} maxLength={newsSelected?120:1200} value={instruction} placeholder={newsSelected ? (project.sharedRegions?.news?.title ?? t("blockNewsLabel")) : t(selectedBlock && blockPart !== "auto" ? ({design:"blockDesignHint",text:"blockTextHint",images:"blockImagesHint"} as const)[blockPart] : "quickModifyHint")} onChange={event=>{setPickedExample(null);setInstruction(event.target.value);}} disabled={busy}/>
    </div>}
    {invalidNewsTitle?<p role="alert" className={css.editNotice}>{seoCopy.invalid}</p>
      :outsideBlock?<p className={css.editNotice} role="status">{t("blockRegionUnavailable")}</p>
      :error?<p className={css.editNotice} role="alert">{error}</p>
      :feedback?.key===editKey && feedback.status==="error"?<p className={css.editNotice} role="alert">{t(aiRequest?"siteEditNoChange":"creationSaveError")}</p>
      :unsaved && feedback?.status!=="working"?<p role="status" className={css.editNotice}>{seoCopy.unsaved}</p>
      :feedback?.key===editKey && feedback.status!=="error"?<SiteEditFeedback status={feedback.status} location="preview"/>:null}
    {pendingSelection && <button type="button" disabled={busy} onClick={cancelSelection}>{t("workspaceCancel")}</button>}
    {(!manual || manualRegion || directPhotos) && <button type="submit" className={css.primary} disabled={blocked}>{t(working||feedback?.status==="working"?"quickApplying":manual||photoChoice?"save":"quickApply")}{!manual && !photoChoice && <span aria-hidden="true"> ✦</span>}</button>}
    </>}
  </form>:null}
  {editing && canRefine && manual && <div className={css.aiDock}>
    <button type="button" aria-label={t("siteEditAi")} className={css.primary} disabled={busy||comparing} onClick={()=>switchMethod("ai")}>✦ {t("wpAi")}</button>
    {unsaved&&folded?<button type="button" className={css.restoreEditor} onClick={()=>setFolded(false)}>{seoCopy.unsaved} →</button>:selectedBlock && <span>{selectedBlock.title}</span>}
  </div>}
  {seoOpen&&canRefine&&<GeneratedSiteSeo onDirtyChange={setUnsaved} project={project} initialPageId={pageId} topOffset={seoTop} busy={busy} enabled={canContinue&&canRefine}
    canGenerate={canAffordSeo}
    studioCostLabel={aiEdits===null ? "—" : studio ? unlimited ? t("siteCreditsUnlimited") : t("studioCost",{cost:seoPrice}) : undefined}
    studioHint={aiEdits===null ? t("workspaceErrorQuota") : studio ? unlimited ? t("siteCreditsUnlimited") : t("studioSeoHint",{cost:seoPrice}) : undefined}
    studioStatus={studio && !unlimited && aiEdits && <>{t("studioBalance",{remaining:aiEdits.remaining})}{!canAffordSeo && <> {recharge}</>}</>} onClose={()=>setSeoOpen(false)} onPageChange={navigate}
    baseUrl={seoBaseUrl??null} indexable={seoIndexable}
    onSave={onManualProject} onRefine={(instruction,mode,progress)=>onRefine(instruction,mode,undefined,progress)} onEditContent={(index?:number)=>{
      selectSection(pageId,index);setMethod(onManualSave?"manual":"ai");setSeoOpen(false);setEditing(true);setExpandedEdit(project);
    }}/>}
 </div>,host?.viewport.current ?? document.body);
}
