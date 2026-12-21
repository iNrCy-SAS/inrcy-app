"use client";
import {useEffect,useRef,useState} from "react";
import {useLocale} from "next-intl";
import {confirmInrcy} from "@/lib/inrcyDialog";
import type {SiteWordPressConnection} from "@/lib/sites/contracts";
import type {SiteWordPressDocument} from "@/lib/sites/workspaceContracts";
import {seoFields} from "@/lib/sites/wordpressRankMathTargets";
import type {SeoControlProps,SeoDraft} from "./WordPressSeo";
import {wordPressSeoCopy} from "./wordPressSeoCopy";
import {siteRequestErrorCode} from "./siteConnectionClient";
import {requestWordPressJson} from "./wordPressReads";
import {wordPressRankMathCopy} from "./wordPressRankMathCopy";
import css from "./WordPressRankMath.module.css";

type State=NonNullable<SiteWordPressDocument["rankMath"]>;
type Props=SeoControlProps & {accountId:string;connection:SiteWordPressConnection;page:SiteWordPressDocument;focus:string;canGenerate:boolean;blocked?:boolean;
 aiPrice?:string;quotaError:string;onDraftChange:(draft:SeoDraft)=>void;onAiEditsRefresh:()=>void;onSpent:()=>void;onWritten:(state:State)=>void;
 onInteractionChange:(value:{dirty:boolean;busy:boolean})=>void;onRefresh:()=>Promise<boolean>};
const fields=["title","description"] as const;
function validField(field:typeof fields[number],text:string){
 return typeof text==="string" && !!text.trim() && text===text.trim() && [...text].length<=(field==="title"?70:170)
   && !/[\p{C}<>[\]]|\{\{|\}\}|&(?:lt|gt|#0*(?:60|62)|#x0*3[ce]);/iu.test(text);
}
export function validRankMathPair(value:{title:string;description:string}){
 return fields.every(field=>validField(field,value[field]));
}
export function validRankMathState(value:unknown):value is State{if(!value||typeof value!=="object")return false;const state=value as State;return typeof state.revision==="string"&&/^[a-f0-9]{64}$/u.test(state.revision)&&typeof state.title==="string"&&state.title.length<=2000&&typeof state.description==="string"&&state.description.length<=4000&&typeof state.canUndo==="boolean";}

export default function WordPressRankMath(props:Props){
 const {page,draft,initial,allowed,onInteractionChange,hasDraft}=props;
 const native=Boolean(!page.rankMath&&page.nativeSeo);
 const locale=useLocale(),c=wordPressRankMathCopy(locale,native);
 const [busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),[message,setMessage]=useState<"saved"|"suggested"|"failed"|"quota"|null>(null);
 const request=useRef<AbortController|null>(null),alive=useRef(true);
 const active=seoFields(page);
 // The editor shows the public fallback for automatic fields. Do not copy
 // that fallback into a saved override when only its neighbour was edited.
 const changed=fields.filter(field=>hasDraft && draft[field]!==initial[field] && draft[field]!==active?.[field]);
 const different=changed.length>0;
 const canApply=different && changed.every(field=>allowed[field]&&validField(field,draft[field]));
 const canSuggest=props.canGenerate&&allowed.title&&allowed.description;
 const canUndo=active?.canUndo&&(allowed.title||allowed.description);
 useEffect(()=>{onInteractionChange({dirty:hasDraft&&different,busy});return()=>onInteractionChange({dirty:false,busy:false});},[onInteractionChange,hasDraft,different,busy]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;request.current?.abort();};},[]);
 if(!active)return null;
 const run=async(operation:"suggest"|"apply"|"undo")=>{
  if(request.current||busy||props.blocked||uncertain||operation==="suggest"&&!canSuggest||operation==="apply"&&!canApply||operation==="undo"&&!canUndo)return;
  const pending=new AbortController();request.current=pending;setBusy(true);setMessage(null);
  try{
   if(operation!=="suggest"){
    const labels=wordPressSeoCopy(locale);
    const message=[page.url||page.title.rendered,...(operation==="undo"?[c.confirmUndo]:changed.map(field=>labels[field]+" · "+draft[field]))].join("\n\n");
    if(!await confirmInrcy({title:c.confirmTitle,message,confirmLabel:operation==="undo"?c.undo:c.apply,cancelLabel:c.cancel,variant:"warning"}))return;
   }
   if(!alive.current||pending.signal.aborted)return;
   const base={connectionId:props.connection.id,connectionVersion:props.connection.version,kind:page.kind,contentId:page.id,revision:page.revision,seoRevision:active.revision,operation,...(native?{provider:"native"}:{})};
   if(operation==="suggest"){
    const result=await requestWordPressJson<{title:string;description:string}>("/api/sites/wordpress/rank-math",props.accountId,pending.signal,"POST",{...base,requestId:crypto.randomUUID(),locale,focus:props.focus.trim().slice(0,120)});
    if(!alive.current||pending.signal.aborted)return;
    if(!validRankMathPair(result))throw Error("INVALID_PAIR");
    props.onDraftChange({...initial,title:result.title,description:result.description});props.onSpent();setMessage("suggested");
   }else{
    const patch=operation==="apply"?Object.fromEntries(changed.map(field=>[field,draft[field]])):{};
    const result=await requestWordPressJson<{rankMath:State}>("/api/sites/wordpress/rank-math",props.accountId,pending.signal,"POST",{...base,confirm:true,...patch});
    if(!alive.current||pending.signal.aborted)return;
    if(!validRankMathState(result.rankMath)||result.rankMath.revision===active.revision||
      operation==="apply"&&fields.some(field=>result.rankMath[field]!== (changed.includes(field)?draft[field]:active[field]))){setUncertain(true);return;}
    props.onWritten(result.rankMath);setMessage("saved");
    if(!await props.onRefresh()&&native&&alive.current)setUncertain(true);
   }
  }catch(error){
   if(alive.current&&!pending.signal.aborted){
    const code=siteRequestErrorCode(error);
    if(operation!=="suggest"&&["SITE_REQUEST_FAILED","SITE_TIMEOUT","SITE_RECONCILIATION_REQUIRED","SITE_CONTENT_CHANGED","SITE_CONNECTION_CHANGED","SITE_ACCOUNT_CHANGED","SITE_INVALID_RESPONSE"].includes(code))setUncertain(true);
    else setMessage(code==="SITE_AI_EDITS_EXHAUSTED"?"quota":"failed");
   }
  }finally{if(operation==="suggest")props.onAiEditsRefresh();if(alive.current){request.current=null;setBusy(false);}}
 };
 const reload=async()=>{if(request.current||busy||props.blocked)return;setBusy(true);try{if(await props.onRefresh()){setUncertain(false);setMessage(null);}}catch{if(alive.current)setMessage("failed");}finally{if(alive.current)setBusy(false);}};
 return <section className={css.panel} aria-label={c.title} data-rank-math-controls data-seo-provider={native?"native":"rank-math"}>
  <div className={css.heading}><strong>{c.title}</strong>{!native&&<span>WordPress</span>}</div>
  {uncertain?<div className={css.alert} role="alert"><p>{c.uncertain}</p><button type="button" disabled={busy||props.blocked} onClick={()=>void reload()}>{c.reload}</button></div>:<>
   {message&&<p role={message==="failed"||message==="quota"?"alert":"status"} className={css.notice}>{message==="quota"?props.quotaError:c[message]}</p>}
   <div className={css.actions}><button type="button" disabled={busy||props.blocked||!canSuggest} onClick={()=>void run("suggest")}>✦ {c.suggest}</button><button type="button" className={css.primary} disabled={busy||props.blocked||!canApply} onClick={()=>void run("apply")}>{c.apply}</button>{active.canUndo&&<button type="button" disabled={busy||props.blocked||!canUndo} onClick={()=>void run("undo")}>↶ {c.undo}</button>}</div>
   <p>{props.aiPrice ?? c.credit}</p><p>{c.note}</p>
  </>}
 </section>;
}
