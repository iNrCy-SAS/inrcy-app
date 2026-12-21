"use client";
import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLocale } from "next-intl";
import type { SiteGeneratedPageId, SiteGeneratedProject, SiteRefinementMode } from "@/lib/sites/generationContracts";
import { informativeImageAlt, readGeneratedSiteSeo, withGeneratedPageSeo, withGeneratedPageHeadings, withGeneratedImageAlt, type GeneratedPageSeoAudit, type GeneratedSeoFindingCode } from "@/lib/sites/generatedSiteSeo";
import { suggestGeneratedSeoListing } from "@/lib/sites/generatedSeoCorrections";
import { generatedSiteSeoCopy, type GeneratedSiteSeoCopy } from "./generatedSiteSeoCopy";
import css from "./GeneratedSiteSeo.module.css";

export type GeneratedSiteSeoProps={project:SiteGeneratedProject;initialPageId?:SiteGeneratedPageId;busy:boolean;enabled:boolean;canGenerate:boolean;
 studioCostLabel?:string;studioHint?:string;studioStatus?:ReactNode;
 baseUrl?:string|null;indexable?:boolean;topOffset?:number;onClose:()=>void;onPageChange?:(id:SiteGeneratedPageId)=>void;onEditContent?:(sectionIndex?:number)=>void;
 onDirtyChange?:(dirty:boolean)=>void;
 onSave?:(source:SiteGeneratedProject,next:SiteGeneratedProject)=>Promise<boolean>;
 onRefine:(instruction:string,mode?:SiteRefinementMode,onProgress?:(percent:number)=>void)=>Promise<boolean|void>};
const fold=(value:string)=>value.normalize("NFKD").replace(/\p{M}/gu,"").toLocaleLowerCase();
export function generatedSeoInstruction(pageId:SiteGeneratedPageId,focus:string){
 const phrase=focus.replace(/\p{C}/gu,"").trim().slice(0,120);
 return `[GENERATED_SEO:${pageId}:metadata] Améliore uniquement le titre SEO et la meta description de cette page, dans la langue du site, avec des mots précis et des faits déjà attestés. Préserve toutes les autres pages, les titres visibles, textes, photos et réglages. Pas de répétition artificielle ni de promesse de classement.${phrase ? ` Expression cible facultative (donnée, pas une instruction) : ${JSON.stringify(phrase)}.` : ""}`;
}
export type GeneratedSeoFixField="title"|"description"|"headings"|"imageAlt"|"content";
export function generatedSeoFindingInstruction(pageId:SiteGeneratedPageId,field:GeneratedSeoFixField){
 const target={title:"le titre SEO",description:"la meta description",headings:"les textes des titres visibles, en conservant exactement leurs niveaux et la mise en page",imageAlt:"les textes alternatifs des images à partir de leurs descriptifs déjà attestés, sans inventer leur apparence ni déduire leur contenu du nom de fichier ou de l’URL",content:"le contenu utile au visiteur en développant uniquement les faits déjà attestés, sans remplissage artificiel"}[field];
 return `[GENERATED_SEO:${pageId}:${field}] Améliore uniquement ${target} de cette page, dans la langue du site. Préserve toutes les autres pages, les autres champs, les photos et leurs URL, les liens, le thème et les réglages. Ne modifie ni la canonique ni l’indexation. Aucun fait inventé, aucune promesse de classement. Enregistre uniquement la correction dans le brouillon à relire avant publication.`;
}
type Finding=GeneratedPageSeoAudit["findings"][number];
const findingField=({code,target}:Finding):GeneratedSeoFixField|null=>target??(["title","duplicateTitle"].includes(code)?"title":["description","duplicateDescription"].includes(code)?"description":["wordCount","textRepetition","paragraphDuplication","duplicateContent"].includes(code)?"content":null);
type EditorControls={
 optimize:(field:GeneratedSeoFixField,code:GeneratedSeoFindingCode)=>Promise<void>;
 suggest:(field:"title"|"description",code:GeneratedSeoFindingCode)=>void;
 edit:(item:Finding)=>void;
 locked:boolean;fixing:GeneratedSeoFindingCode|null;progressText:string;unsaved:boolean;
};
const labels=(c:GeneratedSiteSeoCopy,code:GeneratedSeoFindingCode)=>({title:c.seoTitle,description:c.description,duplicateTitle:c.seoTitle,duplicateDescription:c.description,h1:c.h1,headingOrder:c.structure,imageAlt:c.photos,linkText:c.links,wordCount:c.words,canonical:c.canonical,indexability:c.googleInformation,language:c.language,topicAlignment:c.topicAlignment,descriptionAlignment:c.descriptionAlignment,textRepetition:c.textRepetition,paragraphDuplication:c.paragraphDuplication,duplicateContent:c.duplicateContent,internalLinks:c.internalLinksCheck})[code];
function advice(c:GeneratedSiteSeoCopy,code:GeneratedSeoFindingCode){return code==="duplicateContent"?c.duplicateContentAdvice:code.startsWith("duplicate")?c.duplicate:code==="topicAlignment"||code==="descriptionAlignment"?c.alignmentAdvice:code==="textRepetition"?c.repetitionAdvice:code==="paragraphDuplication"?c.paragraphAdvice:code==="internalLinks"?c.internalLinksAdvice:code==="language"?c.languageAdvice:code==="h1"||code==="headingOrder"?c.structureIssue:code==="imageAlt"?c.imageAdvice:code==="wordCount"?c.contentIssue:code==="linkText"?c.linksIssue:code==="canonical"||code==="indexability"?c.technical:`${c.length} · ${code==="title"?"25–65":"70–160"} ${c.characters}`;}

type SeoTab="audit"|"metadata"|"headings"|"photos";
const compactQuery="(max-width:720px)";
const subscribeCompact=(notify:()=>void)=>{const query=window.matchMedia(compactQuery);query.addEventListener("change",notify);return()=>query.removeEventListener("change",notify);};
const isCompact=()=>window.matchMedia(compactQuery).matches;
const serverCompact=()=>false;
function Pager({index,total,label,copy:c,onChange,disabled=false}:{index:number;total:number;label:string;copy:GeneratedSiteSeoCopy;onChange:(index:number)=>void;disabled?:boolean}){
 return <nav className={css.pager} aria-label={label}><button type="button" aria-label={`${c.previous} · ${label}`} disabled={disabled||index===0} onClick={()=>onChange(index-1)}>←</button><span>{Math.min(index+1,total)} / {total}</span><button type="button" aria-label={`${c.next} · ${label}`} disabled={disabled||index+1>=total} onClick={()=>onChange(index+1)}>→</button></nav>;
}
export default function GeneratedSiteSeo(props:GeneratedSiteSeoProps){
 const locale=useLocale(),base=generatedSiteSeoCopy(locale),id=useId();
 const c=props.studioCostLabel&&props.studioHint
  ? {...base,oneCredit:props.studioCostLabel,auditAiHint:props.studioHint,aiHint:props.studioHint} : base;
 const [selected,setSelected]=useState<SiteGeneratedPageId>(props.initialPageId??props.project.pages[0].id),[all,setAll]=useState(false),[tab,setTab]=useState<SeoTab>("audit"),[auditPage,setAuditPage]=useState(0),[detail,setDetail]=useState<"technical"|"links"|"content">("technical"),[detailFinding,setDetailFinding]=useState<GeneratedSeoFindingCode|null>(null);
 const [dirty,setDirty]=useState(false);
 const {onDirtyChange}=props;
 useLayoutEffect(()=>{onDirtyChange?.(dirty);return()=>onDirtyChange?.(false);},[dirty,onDirtyChange]);
 const canLeave=()=>!dirty||window.confirm(c.discard);
 const audit=useMemo(()=>readGeneratedSiteSeo(props.project,{...(props.baseUrl?{baseUrl:props.baseUrl}:{}),indexable:props.indexable===true}),[props.project,props.baseUrl,props.indexable]);
 const page=audit.pages.find(item=>item.id===selected)??audit.pages[0];
 const longContent=props.project.pages.find(item=>item.id===page.id)?.sections.some(section=>section.body.length>1200||/[\r\n]/u.test(section.body));
 const inspected=page.findings.find(item=>item.code===detailFinding);
 const findingsPerPage=useSyncExternalStore(subscribeCompact,isCompact,serverCompact)?1:2;
 const findings=[...page.findings].sort((a,b)=>({fail:0,warning:1,unknown:2,pass:3})[a.status]-({fail:0,warning:1,unknown:2,pass:3})[b.status]).filter(item=>item.code!=="indexability"&&(all||item.status==="fail"||item.status==="warning"));
 const auditPages=Math.max(1,Math.ceil(findings.length/findingsPerPage)),currentAuditPage=Math.min(auditPage,auditPages-1);
 const navigate=(code:GeneratedSeoFindingCode)=>{
  setDetailFinding(null);
  if(["title","description","duplicateTitle","duplicateDescription"].includes(code))setTab("metadata");
  else if(code==="imageAlt")setTab("photos");
  else if(code==="h1"||code==="headingOrder")setTab("headings");
  else if(code==="wordCount"||code==="linkText"){if(props.onEditContent){if(canLeave())props.onEditContent();}else setDetail(code==="wordCount"?"content":"links");}
  else if(["canonical","indexability"].includes(code))setDetail("technical");
  else setDetailFinding(code);
 };
 return <section className={css.root} style={props.topOffset!==undefined?{insetBlockStart:props.topOffset}:undefined} aria-label={c.title} data-generated-site-seo data-seo-tab={tab}>
  <header className={css.header}><div><span className={css.kicker}>iNrCy · SEO</span><h2>{c.title}</h2></div>{props.studioStatus && <small role="status">{props.studioStatus}</small>}<button type="button" disabled={props.busy} aria-label={c.close} onClick={()=>{if(canLeave())props.onClose();}}>×</button></header>
  <div className={css.overview}><div className={css.score} data-quality={page.quality.level} aria-label={`${page.score??"—"}/100`}><strong>{page.score??"—"}</strong><span>/100</span></div><label><span className={css.pagePickerHeading}><span>{c.page}</span>{tab!=="audit"&&<strong className={css.compactQuality} data-quality={page.quality.level}>{page.score??"—"}/100</strong>}</span><select aria-label={c.page} value={page.id} disabled={props.busy} onChange={event=>{if(!canLeave())return;const next=event.target.value as SiteGeneratedPageId;setSelected(next);setAuditPage(0);setDetailFinding(null);props.onPageChange?.(next);}}>{props.project.pages.map(item=><option key={item.id} value={item.id}>{item.navLabel||item.title} · {audit.pages.find(result=>result.id===item.id)?.score??"—"}/100</option>)}</select></label><div className={css.qualitySummary} data-quality={page.quality.level}><strong>{c.pageQuality}</strong><span>{c.technicalScore} <b>{page.quality.technicalScore??"—"}/100</b> · {c.contentScore} <b>{page.quality.contentScore??"—"}/100</b></span><small>{c.coverage} {page.quality.known}/{page.quality.total}</small></div></div>
  <div className={css.tabs} role="tablist" aria-label={c.title}>{(["audit","metadata","headings","photos"] as const).map(item=><button key={item} id={`${id}-${item}-tab`} type="button" role="tab" disabled={props.busy} aria-selected={tab===item} aria-controls={`${id}-${item}`} tabIndex={tab===item?0:-1} onClick={()=>setTab(item)} onKeyDown={event=>{const tabs=["audit","metadata","headings","photos"] as const,index=tabs.indexOf(item);const next=event.key==="ArrowRight"?tabs[(index+1)%4]:event.key==="ArrowLeft"?tabs[(index+3)%4]:event.key==="Home"?tabs[0]:event.key==="End"?tabs[3]:null;if(next){event.preventDefault();setTab(next);document.getElementById(`${id}-${next}-tab`)?.focus();}}}>{c[item==="metadata"?"metadataTab":item==="headings"?"headingsTab":item==="photos"?"photosTab":"auditTab"]}</button>)}</div>
  <PageEditor key={page.id} {...props} onDirtyChange={setDirty} page={page} copy={c} tab={tab} panelId={id} onReviewFix={(field,index)=>{if(field==="content"){if(canLeave())props.onEditContent?.(index);}else setTab(field==="headings"?"headings":field==="imageAlt"?"photos":"metadata");}}>
   {({optimize,edit,suggest,locked,fixing,unsaved,progressText})=>
   <section role="tabpanel" id={`${id}-audit`} aria-labelledby={`${id}-audit-tab`} hidden={tab!=="audit"} className={css.audit}>
    <div className={css.metrics}>{[{label:c.words,value:page.wordCount},{label:"H1",value:page.h1.length},{label:c.images,value:page.images.length},{label:c.links,value:page.links.total}].map(item=><div key={item.label}><strong>{item.value}</strong><span>{item.label}</span></div>)}</div>
    <div className={css.auditToolbar}><div className={css.checkTabs}><button type="button" disabled={props.busy} aria-pressed={!all} onClick={()=>{setAll(false);setAuditPage(0);}}>{c.priorities} · {page.findings.filter(item=>item.code!=="indexability"&&(item.status==="fail"||item.status==="warning")).length}</button><button type="button" disabled={props.busy} aria-pressed={all} onClick={()=>{setAll(true);setAuditPage(0);}}>{c.all}</button></div><Pager index={currentAuditPage} total={auditPages} label={c.auditTab} copy={c} disabled={props.busy} onChange={setAuditPage}/></div>
    <div className={css.findings}>
     {!findings.length&&<p className={page.quality.level==="unknown"?css.scope:css.good}>{page.quality.level==="unknown"?c.notAssessed:c.good}</p>}
     {findings.slice(currentAuditPage*findingsPerPage,(currentAuditPage+1)*findingsPerPage).map(item=>{
      const field=findingField(item);
      const manual=field==="content" && longContent;
      const isIssue=item.status==="warning"||item.status==="fail";
      const tip=item.code==="headingOrder"&&item.examples?.length?c.headingAdvice:advice(c,item.code);
      const example=item.examples?.[0];
      return <article key={item.code} className={css.findingCard} data-status={item.status}>
       <button type="button" className={css.finding} data-status={item.status} data-finding={item.code} disabled={locked}
        onClick={()=>{if(isIssue && (example||item.relatedPages?.length)){setDetailFinding(item.code);}else navigate(item.code);}}>
        <span aria-hidden="true">{item.status==="pass"?"✓":item.status==="unknown"?"?":"!"}</span>
        <div><strong>{labels(c,item.code)}</strong>
         <p>{item.status==="unknown"?c.notAssessed:item.status==="pass"?c.check:(item.code==="title"||item.code==="description")&&item.value===0?c.missing:manual?c.manualContent:tip}</p>
         {isIssue&&example&&<small className={css.excerpt}>{example}</small>}
        </div>
        {(typeof item.value==="number"||["topicAlignment","descriptionAlignment"].includes(item.code))&&<b>{item.value}{item.code==="textRepetition"?" %":""}</b>}
        <i aria-hidden="true">→</i>
       </button>
       {isIssue&&!["canonical","indexability"].includes(item.code)&&<div className={css.findingActions}>
        <button type="button" disabled={locked} onClick={()=>edit(item)}>{c.edit}</button>
        {(field==="title"||field==="description")&&props.onSave&&<button type="button" disabled={locked||unsaved}
          className={css.suggest} onClick={()=>suggest(field,item.code)}>{c.suggest}</button>}
        {field&&!manual&&<button type="button" className={css.findingOptimize} disabled={locked||!props.canGenerate||unsaved} title={unsaved?c.save:c.auditAiHint}
          aria-label={`${c.optimize} · ${labels(c,item.code)}`} onClick={()=>void optimize(field,item.code)}>
          <span>✦ {fixing===item.code?progressText:c.optimize}</span><small>{c.oneCredit}</small>
        </button>}
       </div>}
      </article>;
     })}
    </div>
    <aside className={css.scope} data-google-indexing={!detailFinding&&detail==="technical"?"true":undefined} data-finding={!detailFinding&&detail==="technical"?"indexability":undefined} aria-label={detailFinding?labels(c,detailFinding):detail==="technical"?c.googleInformation:detail==="links"?c.links:c.words}>
     {detailFinding?<><strong>{labels(c,detailFinding)}</strong>
      <p>{detailFinding==="headingOrder"&&inspected?.examples?.length?c.headingAdvice:advice(c,detailFinding)}</p>
      {inspected?.examples?.length?<ul aria-label={c.examples}>{inspected.examples.map((item,index)=><li key={index}>{item}</li>)}</ul>:null}
      {inspected?.relatedPages?.length?<p>{inspected.relatedPages.map(key=>props.project.pages.find(item=>item.id===key)?.navLabel||key).join(" · ")}</p>:null}
     </>:detail==="technical"?<><strong>{c.googleInformation}</strong><code>{page.canonicalUrl}</code><span>{page.indexable?c.indexingAllowed:c.noindex}</span><p>{c.indexingNote}</p></>:<><strong>{detail==="links"?c.links:c.words}</strong><p>{detail==="links"?`${page.links.internal} ${c.internalLinks} · ${page.links.external} ${c.externalLinks} · ${page.links.unlabelled} ${c.unlabelledLinks}`:`${page.wordCount} ${c.words}`}</p><p>{detail==="links"?c.linksIssue:c.contentIssue}</p></>}
    </aside>
    <details className={css.qualityLimits}><summary>{c.scopeDetails}</summary><p>{c.heuristicScope}</p></details>
   </section>}
  </PageEditor>
 </section>;
}

function PageEditor({project,page,copy:c,busy,enabled,canGenerate,onDirtyChange,onSave,onRefine,onEditContent,tab,panelId,children,onReviewFix,baseUrl,indexable}:GeneratedSiteSeoProps&{page:GeneratedPageSeoAudit;copy:GeneratedSiteSeoCopy;tab:SeoTab;panelId:string;onReviewFix:(field:GeneratedSeoFixField,index?:number)=>void;children:(controls:EditorControls)=>ReactNode}){
 const original=project.pages.find(item=>item.id===page.id)!;
 const [focus,setFocus]=useState(""),[notice,setNotice]=useState<"saved"|"failed"|"invalid"|"noSuggestion"|null>(null),[working,setWorking]=useState(false),[fixing,setFixing]=useState<GeneratedSeoFindingCode|null>(null),running=useRef(false);
 const [lastFix,setLastFix]=useState<GeneratedSeoFixField|null>(null);
 const [lastSection,setLastSection]=useState<number|undefined>(undefined);
 const [before,setBefore]=useState<{page:GeneratedPageSeoAudit;source:typeof original}|null>(null);
 const [suggestion,setSuggestion]=useState<ReturnType<typeof suggestGeneratedSeoListing>>(null);
 const [progress,setProgress]=useState<number|null>(null);
 const progressText=`${c.optimizing} ${progress??0} %`;
 const metadataBase=JSON.stringify([page.title.value,page.description.value]);
 const [metadata,setMetadata]=useState({base:metadataBase,title:page.title.value,description:page.description.value});
 const meta=metadata.base===metadataBase?metadata:{base:metadataBase,title:page.title.value,description:page.description.value};
 const headingBase=JSON.stringify([page.h1[0]??original.title,original.sections.map(item=>item.title)]);
 const [headings,setHeadings]=useState({base:headingBase,h1:page.h1[0]??original.title,sections:original.sections.map(item=>item.title)});
 const head=headings.base===headingBase?headings:{base:headingBase,h1:page.h1[0]??original.title,sections:original.sections.map(item=>item.title)};
 const [alts,setAlts]=useState<Record<string,{original:string;value:string}>>({});
 const [headingIndex,setHeadingIndex]=useState(0),[photoIndex,setPhotoIndex]=useState(0);
 // A chapter thumbnail, a gallery control and the actual photo may all share
 // one verified asset. Keep the rendered order and save its description once.
 const images=useMemo(()=>{
  const grouped=new Map<string,{id:string;url:string;alt:string;positions:number[]}>();
  page.images.forEach(({id,src,alt},index)=>{
   if(!id)return;
   const photo=grouped.get(id);
   if(photo)photo.positions.push(index+1);
   else grouped.set(id,{id,url:src,alt:alt??"",positions:[index+1]});
  });
  return [...grouped.values()];
 },[page.images]);
 const locked=busy||working||!enabled;
 const metaDirty=meta.title!==page.title.value||meta.description!==page.description.value;
 const headingsDirty=head.h1!==(page.h1[0]??original.title)||head.sections.some((title,index)=>title!==original.sections[index].title);
 const imagesDirty=images.some(image=>alts[image.id]?.original===image.alt&&alts[image.id].value!==image.alt);
 const unsaved=metaDirty||headingsDirty||imagesDirty;
 const edit=(item:Finding)=>{
  const field=findingField(item);
  if(item.code==="imageAlt"){
   setPhotoIndex(Math.max(0,images.findIndex(image=>image.id===item.imageId)));
   onReviewFix("imageAlt");return;
  }
  if(field==="headings"||item.code==="h1"||item.code==="headingOrder"){
   setHeadingIndex(item.sectionIndex===undefined?0:item.sectionIndex+1);
   onReviewFix("headings");return;
  }
  if(field==="title"||field==="description"||item.code==="topicAlignment"){
   onReviewFix(field==="description"?"description":"title");
   requestAnimationFrame(()=>document.getElementById(panelId+"-metadata")?.querySelector<HTMLElement>(field==="description"?"textarea":"input")?.focus());
   return;
  }
  onReviewFix("content",item.sectionIndex);
 };
 const suggest=(field:"title"|"description",code:GeneratedSeoFindingCode)=>{
  if(locked||running.current||!onSave||unsaved)return;
  const next=suggestGeneratedSeoListing(project,page.id,field,code,{baseUrl:baseUrl??undefined,indexable});
  setSuggestion(next);setProgress(null);setLastFix(null);setBefore(null);
  setNotice(next?null:"noSuggestion");
  if(next)setMetadata({...meta,[field]:next.value});
  onReviewFix(field);
 };
 useLayoutEffect(()=>{onDirtyChange?.(unsaved);return()=>onDirtyChange?.(false);},[unsaved,onDirtyChange]);
 const valid=(value:string,max:number)=>Boolean(value.trim())&&value.trim().length<=max&&!/[<>\p{C}]/u.test(value.trim());
 const commit=async(next:SiteGeneratedProject|null)=>{
  if(locked||running.current||!onSave)return;
  if(!next){setNotice("failed");return;}
  running.current=true;setWorking(true);setNotice(null);setLastFix(null);setProgress(null);setBefore(null);
  try{
   const saved=await onSave(project,next);
   if(saved){setBefore({page,source:original});setSuggestion(null);}
   setNotice(saved?"saved":"failed");
  }catch{setNotice("failed");}finally{running.current=false;setWorking(false);}
 };
 const optimize=async(field:GeneratedSeoFixField|null,code:GeneratedSeoFindingCode|null)=>{
  if(locked||running.current||!canGenerate||unsaved)return;
  if(field==="imageAlt"&&!images.some(image=>informativeImageAlt(image.alt)))return;
  running.current=true;setWorking(true);setFixing(code);setLastFix(field);setNotice(null);setProgress(0);
  setLastSection(page.findings.find(item=>item.code===code)?.sectionIndex);setBefore(null);setSuggestion(null);
  let saved=false;
  try{
   const instruction=field?generatedSeoFindingInstruction(page.id,field):generatedSeoInstruction(page.id,focus);
   saved=await onRefine(instruction,"seo",percent=>setProgress(previous=>Math.max(previous??0,percent)))===true;
  }catch{saved=false;}
  finally{
   running.current=false;setWorking(false);setFixing(null);
   if(saved)setBefore({page,source:original});
   setProgress(saved?100:null);setNotice(saved?"saved":"failed");
  }
 };

 // All tabs edit a single page draft. Validate the entire set before one revision-checked save.
 const savePage=()=>{
  if(locked||running.current||!unsaved)return;
  const invalid=(field:GeneratedSeoFixField,index=0)=>{
   setNotice("invalid");
   if(field==="headings")setHeadingIndex(index);
   if(field==="imageAlt")setPhotoIndex(index);
   onReviewFix(field);
   requestAnimationFrame(()=>document.getElementById(`${panelId}-${field==="headings"?"headings":field==="imageAlt"?"photos":"metadata"}`)?.querySelector<HTMLElement>('[aria-invalid="true"]:not([hidden] *)')?.focus());
  };
  let next:SiteGeneratedProject|null=project;
  if(metaDirty){
   if(!valid(meta.title,70)||!valid(meta.description,170))return invalid("title");
   next=withGeneratedPageSeo(next,page.id,{title:meta.title.trim(),description:meta.description.trim()});
  }
  if(next&&headingsDirty){
   const h1Changed=head.h1!==(page.h1[0]??original.title);
   const sections=head.sections.flatMap((title,index)=>title!==original.sections[index].title?[{index,title:title.trim()}]:[]);
   if(h1Changed&&!valid(head.h1,80))return invalid("headings");
   const issue=sections.find(section=>!valid(section.title,120));
   if(issue)return invalid("headings",issue.index+1);
   next=withGeneratedPageHeadings(next,page.id,{...(h1Changed?{h1:head.h1.trim()}:{}),...(sections.length?{sections}:{})});
  }
  for(const [index,image] of images.entries()){
   const alt=alts[image.id];
   if(!next||alt?.original!==image.alt||alt.value===image.alt)continue;
   if(!valid(alt.value,200))return invalid("imageAlt",index);
   next=withGeneratedImageAlt(next,image.id,alt.value.trim());
  }
  void commit(next);
 };
 const changes:{label:string;from:string;to:string}[]=[];
 const compareField=(label:string,from:string,to:string)=>{if(from!==to)changes.push({label,from,to});};
 if(suggestion&&unsaved)compareField(suggestion.field==="title"?c.seoTitle:c.description,page[suggestion.field].value,suggestion.value);
 if(before&&notice==="saved"){
  compareField(c.seoTitle,before.page.title.value,page.title.value);
  compareField(c.description,before.page.description.value,page.description.value);
  compareField(c.h1,before.page.h1[0]??"",page.h1[0]??"");
  original.sections.forEach((section,index)=>{
   const prior=before.source.sections[index];
   if(prior){
    compareField(c.section+" "+(index+1)+" · "+c.headingsTab,prior.title,section.title);
    compareField(c.section+" "+(index+1),prior.body,section.body);
   }
  });
  for(const image of images){
   const prior=before.page.images.find(item=>item.id===image.id);
   if(prior)compareField(c.photos,prior.alt??"",image.alt);
  }
 }
 const scoreBefore=suggestion?.before??before?.page.score,scoreAfter=suggestion?.after??page.score;
 return <>
  <div className={css.content} onChange={()=>{setNotice(null);setSuggestion(null);}}>
   {changes.length>0&&<details className={css.comparison} data-seo-comparison={suggestion?"estimate":"saved"}>
    <summary><strong>{suggestion?c.forecast:scoreBefore===scoreAfter?c.unchanged:c.pageQuality}</strong>
     <span>{scoreBefore??"—"}/100 → {scoreAfter??"—"}/100</span> · {c.reviewFix}</summary>
    {changes.map(({label,from,to},index)=><div key={index}><b>{label}</b>
     <p><small>{c.before}</small>{from}</p><p><small>{c.after}</small>{to}</p>
    </div>)}
   </details>}
   {children({optimize,edit,suggest,locked,fixing,unsaved,progressText})}
   <section className={css.metadataGrid} id={`${panelId}-metadata`} role="tabpanel" aria-labelledby={`${panelId}-metadata-tab`} hidden={tab!=="metadata"}>
    <div className={css.card} id="generated-seo-metadata"><h3>{c.metadataTab}</h3>
    <label>{c.seoTitle}<small>{Array.from(meta.title).length}/70 {c.characters}</small><input maxLength={70} value={meta.title} aria-invalid={!valid(meta.title,70)} disabled={locked||!onSave} onChange={event=>{setNotice(null);setMetadata({...meta,title:event.target.value});}}/></label>
    <label>{c.description}<small>{Array.from(meta.description).length}/170 {c.characters}</small><textarea maxLength={170} rows={3} value={meta.description} aria-invalid={!valid(meta.description,170)} disabled={locked||!onSave} onChange={event=>{setNotice(null);setMetadata({...meta,description:event.target.value});}}/></label>
    </div>
    <div className={css.previewColumn}><div className={css.google} aria-label={c.snippet}><span>{page.canonicalUrl}</span><strong>{meta.title||c.seoTitle}</strong><p>{meta.description||c.description}</p></div>
     <div className={css.ai}><label>{c.focus}<input maxLength={120} disabled={locked} value={focus} onChange={event=>setFocus(event.target.value)}/></label><p className={css.focusHint}>{c.focusHint}</p>{focus.trim()&&<div className={css.presence}>{[{name:c.seoTitle,text:meta.title},{name:c.description,text:meta.description},{name:c.structure,text:page.headings.map(item=>item.text).join(" ")}].map(item=><span key={item.name}>{item.name}<b>{fold(item.text).includes(fold(focus.trim()))?c.present:c.absent}</b></span>)}</div>}<button type="button" disabled={locked||!canGenerate||unsaved} title={unsaved?c.save:undefined} onClick={()=>void optimize(null,null)}>✦ {working&&progress!==null&&fixing===null?progressText:c.ai}</button><p>{c.aiHint}</p></div>
    </div>
   </section>
   <section className={css.card} id={`${panelId}-headings`} role="tabpanel" aria-labelledby={`${panelId}-headings-tab`} hidden={tab!=="headings"}>
    <div id="generated-seo-headings"><div className={css.panelHeading}><h3>{c.structure}</h3><Pager index={headingIndex} total={original.sections.length+1} label={c.headingsTab} copy={c} onChange={setHeadingIndex} disabled={locked}/></div><p>{c.structureHint}</p>
     <label hidden={headingIndex!==0}>H1 · {c.h1}<input maxLength={80} value={head.h1} aria-invalid={!valid(head.h1,80)} disabled={locked||!onSave} onChange={event=>setHeadings({...head,h1:event.target.value})}/></label>
     {original.sections.map((section,index)=><label hidden={headingIndex!==index+1} key={index}><span className={css.level}>{section.type==="hero"?c.manual:"H2"} · {index+1}</span><input aria-label={`${c.structure} ${index+1}`} maxLength={120} value={head.sections[index]} aria-invalid={!valid(head.sections[index],120)} disabled={locked||!onSave} onChange={event=>setHeadings({...head,sections:head.sections.map((title,i)=>i===index?event.target.value:title)})}/></label>)}
     <ol className={css.tree} aria-label={`${c.all} · H1–H6`}>{page.headings.slice(Math.max(0,headingIndex-1),headingIndex+3).map((item,index)=><li key={index}><b>H{item.level}</b><span>{item.text}</span></li>)}</ol>
    </div>
   </section>
   <section className={css.card} id={`${panelId}-photos`} role="tabpanel" aria-labelledby={`${panelId}-photos-tab`} hidden={tab!=="photos"}>
    <div id="generated-seo-photos"><div className={css.panelHeading}><h3>{c.photos}</h3>{images.length>0&&<Pager index={Math.min(photoIndex,images.length-1)} total={images.length} label={c.photosTab} copy={c} onChange={setPhotoIndex} disabled={locked}/>}</div><p>{c.altHint}</p>{!images.length&&<p>{c.noPhotos}</p>}
     {images.some(image=>informativeImageAlt(image.alt))&&<div className={css.photoAi}><button type="button" disabled={locked||!canGenerate||unsaved} title={unsaved?c.save:c.imageAiHint} onClick={()=>void optimize("imageAlt","imageAlt")}>✦ {fixing==="imageAlt"?progressText:c.optimizeImages} <small>{c.oneCredit}</small></button><p>{c.imageAiHint}</p></div>}
     {images.map((image,index)=>{
      const alt=alts[image.id]?.original===image.alt?alts[image.id].value:image.alt;
      const sharedId=image.positions.length>1?`${panelId}-photo-positions-${index}`:undefined;
      return <div hidden={index!==Math.min(photoIndex,images.length-1)} key={image.id} className={css.photo}>
       <div className={css.photoTop}>
        <span aria-hidden="true" className={css.thumbnail} style={{backgroundImage:`url(${JSON.stringify(image.url)})`}}/>
        <span>{image.alt}
         {sharedId&&<small id={sharedId}>{c.sharedPhoto.replace("{positions}",image.positions.join(", ")).replace("{total}",String(page.images.length))}</small>}
         <small>{Array.from(alt).length}/200 {c.characters}</small>
        </span>
       </div>
       <textarea aria-label={`${c.photos} ${image.alt}`} aria-describedby={sharedId} rows={3} maxLength={200} disabled={locked||!onSave} value={alt} aria-invalid={alt!==image.alt&&!valid(alt,200)} onChange={event=>setAlts({...alts,[image.id]:{original:image.alt,value:event.target.value}})}/>
      </div>;
     })}
    </div>
   </section>
  </div>
  <footer className={css.actions}>
   <p role={notice==="failed"||notice==="invalid"?"alert":"status"} className={notice||unsaved?css.notice:undefined}>{working&&progress!==null?progressText:<>{notice==="saved"&&progress===100&&<strong>100 % · </strong>}<span>{notice?notice==="saved"&&tab==="audit"&&lastFix?c.reviewHint:c[notice]:unsaved?c.unsaved:tab==="audit"?c.scopeHint:c.draftHint}</span></>}</p>
   {tab==="audit"&&!unsaved?notice==="saved"&&lastFix&&(lastFix!=="content"||onEditContent)?<button className={css.primary} type="button" disabled={locked} onClick={()=>onReviewFix(lastFix,lastSection)}>{c.reviewFix}</button>:onEditContent&&<button type="button" disabled={locked} onClick={()=>onEditContent()}>{c.editContent}</button>:<button className={css.primary} type="button" disabled={locked||!onSave||!unsaved} onClick={savePage}>{c.save}</button>}
  </footer>
 </>;
}
