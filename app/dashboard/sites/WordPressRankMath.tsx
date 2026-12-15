"use client";
import {useEffect,useRef,useState} from "react";
import {useLocale} from "next-intl";
import {confirmInrcy} from "@/lib/inrcyDialog";
import type {SiteWordPressConnection} from "@/lib/sites/contracts";
import type {SiteWordPressDocument} from "@/lib/sites/workspaceContracts";
import type {SeoDraft} from "./WordPressSeo";
import {siteRequestErrorCode} from "./siteConnectionClient";
import {requestWordPressJson} from "./wordPressReads";
import {wordPressRankMathCopy} from "./wordPressRankMathCopy";
import css from "./WordPressRankMath.module.css";

type State=NonNullable<SiteWordPressDocument["rankMath"]>;
type Props={accountId:string;connection:SiteWordPressConnection;page:SiteWordPressDocument;draft:SeoDraft;hasDraft:boolean;focus:string;canGenerate:boolean;blocked?:boolean;
 aiPrice?:string;quotaError:string;onDraftChange:(draft:SeoDraft)=>void;onAiEditsRefresh:()=>void;onSpent:()=>void;onWritten:(state:State)=>void;
 onInteractionChange:(value:{dirty:boolean;busy:boolean})=>void;onRefresh:()=>Promise<boolean>};
export function validRankMathPair(value:{title:string;description:string}){
 return [[value.title,70],[value.description,170]].every(([text,max])=>typeof text==="string"&&!!text.trim()&&text===text.trim()&&text.length<=Number(max)&&!/[<>\p{C}]/u.test(text));
}
function validState(value:unknown):value is State{if(!value||typeof value!=="object")return false;const state=value as State;return typeof state.revision==="string"&&/^[a-f0-9]{64}$/u.test(state.revision)&&typeof state.title==="string"&&state.title.length<=2000&&typeof state.description==="string"&&state.description.length<=4000&&typeof state.canUndo==="boolean";}

export default function WordPressRankMath(props:Props){
 const locale=useLocale(),c=wordPressRankMathCopy(locale),{page,draft,onInteractionChange,hasDraft}=props;
 const [busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),[message,setMessage]=useState<"saved"|"suggested"|"failed"|"quota"|null>(null);
 const request=useRef<AbortController|null>(null),alive=useRef(true);
 const active=page.rankMath;
 const different=Boolean(active&&(draft.title!==active.title||draft.description!==active.description));
 useEffect(()=>{onInteractionChange({dirty:hasDraft&&different,busy});return()=>onInteractionChange({dirty:false,busy:false});},[onInteractionChange,hasDraft,different,busy]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;request.current?.abort();};},[]);
 if(!active)return null;
 const run=async(operation:"suggest"|"apply"|"undo")=>{
  if(request.current||busy||props.blocked||uncertain||operation==="suggest"&&!props.canGenerate||operation==="apply"&&(!different||!validRankMathPair(draft))||operation==="undo"&&!active.canUndo)return;
  const pending=new AbortController();request.current=pending;setBusy(true);setMessage(null);
  try{
   if(operation!=="suggest"&&!await confirmInrcy({title:c.confirmTitle,message:operation==="undo"?c.confirmUndo:c.confirmApply,confirmLabel:operation==="undo"?c.undo:c.apply,cancelLabel:c.cancel,variant:"warning"}))return;
   if(!alive.current||pending.signal.aborted)return;
   const base={connectionId:props.connection.id,connectionVersion:props.connection.version,kind:page.kind,contentId:page.id,revision:page.revision,seoRevision:active.revision,operation};
   if(operation==="suggest"){
    const result=await requestWordPressJson<{title:string;description:string}>("/api/sites/wordpress/rank-math",props.accountId,pending.signal,"POST",{...base,requestId:crypto.randomUUID(),locale,focus:props.focus.trim().slice(0,120)});
    if(!alive.current||pending.signal.aborted)return;
    if(!validRankMathPair(result))throw Error("INVALID_PAIR");
    props.onDraftChange({revision:page.revision,title:result.title,description:result.description});props.onSpent();setMessage("suggested");
   }else{
    const result=await requestWordPressJson<{rankMath:State}>("/api/sites/wordpress/rank-math",props.accountId,pending.signal,"POST",{...base,confirm:true,...(operation==="apply"?{title:draft.title,description:draft.description}:{})});
    if(!alive.current||pending.signal.aborted)return;
    if(!validState(result.rankMath)||result.rankMath.revision===active.revision||operation==="apply"&&(result.rankMath.title!==draft.title||result.rankMath.description!==draft.description)){setUncertain(true);return;}
    props.onWritten(result.rankMath);setMessage("saved");await props.onRefresh();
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
 return <section className={css.panel} aria-label="Rank Math" data-rank-math-controls>
  <div className={css.heading}><strong>Rank Math</strong><span>WordPress</span></div>
  {uncertain?<div className={css.alert} role="alert"><p>{c.uncertain}</p><button type="button" disabled={busy||props.blocked} onClick={()=>void reload()}>{c.reload}</button></div>:<>
   {message&&<p role={message==="failed"||message==="quota"?"alert":"status"} className={css.notice}>{message==="quota"?props.quotaError:c[message]}</p>}
   <div className={css.actions}><button type="button" disabled={busy||props.blocked||!props.canGenerate} onClick={()=>void run("suggest")}>✦ {c.suggest}</button><button type="button" className={css.primary} disabled={busy||props.blocked||!different||!validRankMathPair(draft)} onClick={()=>void run("apply")}>{c.apply}</button>{active.canUndo&&<button type="button" disabled={busy||props.blocked} onClick={()=>void run("undo")}>↶ {c.undo}</button>}</div>
   <p>{props.aiPrice ?? c.credit}</p><p>{c.note}</p>
  </>}
 </section>;
}
