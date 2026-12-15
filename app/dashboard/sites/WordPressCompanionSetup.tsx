"use client";
import {useEffect,useRef,useState} from "react";
import {useLocale,useTranslations} from "next-intl";
import type {SiteWordPressConnection} from "@/lib/sites/contracts";
import {confirmInrcy} from "@/lib/inrcyDialog";
import {requestWordPressJson} from "./wordPressReads";
import {wordPressCompanionCopy,wordPressCompanionDesignCopy,wordPressElementorCopy} from "./wordPressElementorCopy";
import css from "./WordPressManagement.module.css";

type Action="install"|"activate"|"manual"|"active";
export type WordPressCompanionSetupProps={accountId:string;connection:SiteWordPressConnection;design?:boolean;onRefresh:()=>void|Promise<void>;onInteractionChange?:(value:{dirty:boolean;busy:boolean})=>void};
function installerLink(siteUrl:string){
 try{const site=new URL(siteUrl);if(site.protocol!=="https:"||site.username||site.password||site.search||site.hash)return null;site.pathname=site.pathname.replace(/\/+$/,"")+"/";return new URL("wp-admin/plugin-install.php?tab=upload",site).href;}catch{return null;}
}
export default function WordPressCompanionSetup({accountId,connection,design=false,onRefresh,onInteractionChange}:WordPressCompanionSetupProps){
 const locale=useLocale(),t=useTranslations("dashboard.siteWorkspace"),ec=wordPressElementorCopy(locale),c=wordPressCompanionCopy(locale),dc=wordPressCompanionDesignCopy(locale);
 const [action,setAction]=useState<Action>("manual"),[checking,setChecking]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const alive=useRef(true),controller=useRef<AbortController|null>(null),locked=useRef(false);
 useEffect(()=>{alive.current=true;const request=new AbortController();controller.current=request;setChecking(true);
  const query=new URLSearchParams({connectionId:connection.id,connectionVersion:String(connection.version)});
  requestWordPressJson<{action:Action}>("/api/sites/wordpress/companion?"+query,accountId,request.signal).then(result=>{if(alive.current&&!request.signal.aborted&&["install","activate","manual","active"].includes(result.action))setAction(result.action);}).catch(()=>{}).finally(()=>{if(alive.current&&!request.signal.aborted)setChecking(false);});
  return()=>{alive.current=false;request.abort();controller.current?.abort();};
 },[accountId,connection.id,connection.version]);
 useEffect(()=>{onInteractionChange?.({dirty:false,busy});return()=>onInteractionChange?.({dirty:false,busy:false});},[busy,onInteractionChange]);
 const install=async()=>{
  if(locked.current||!['install','activate'].includes(action))return;locked.current=true;setBusy(true);setError(false);
  try{
   if(!await confirmInrcy({title:design?dc.designConfirmTitle:c.confirmTitle,message:design?dc.designConfirmMessage:c.confirmMessage,confirmLabel:action==='install'?c.installAction:c.activateAction,cancelLabel:t('workspaceCancel'),variant:'warning'})||!alive.current)return;
   const request=new AbortController();controller.current=request;
   const result=await requestWordPressJson<{action:Action}>('/api/sites/wordpress/companion',accountId,request.signal,'POST',{connectionId:connection.id,connectionVersion:connection.version,confirm:true,action});
   if(!alive.current||request.signal.aborted)return;
   if(result.action!=='active')throw Error('Unconfirmed installation');setAction('active');await onRefresh();
  }catch{if(alive.current){setError(true);setAction('manual');}}
  finally{locked.current=false;if(alive.current)setBusy(false);}
 };
 const installer=installerLink(connection.siteUrl);
 const manual=<><ol><li>{ec.step1}</li><li>{ec.step2}</li><li>{ec.step3}</li></ol><div className={css.elementorSetupActions}>
   <a className={css.elementorDownload} href="/sites/inrcy-elementor.zip" download="inrcy-site-companion.zip">{ec.download}</a>
   {installer&&<a href={installer} target="_blank" rel="noopener noreferrer">{ec.install} ↗</a>}
  </div></>;
 return <aside className={css.elementorSetup} data-wordpress-companion>
  <div className={css.elementorSetupHeading}><span aria-hidden="true">{design?"✦":"E"}</span><div><h4>{design?dc.designTitle:ec.setupTitle}</h4><p>{design?dc.designIntro:ec.setupIntro}</p></div></div>
  {checking&&<p role="status">{c.checking}</p>}
  {!checking&&action==='active'&&<p role="status">{design?dc.designActive:c.active}</p>}
  {!checking&&action==='manual'&&manual}
  {error&&<p role="alert" className={css.elementorWarning}>{c.uncertain}</p>}
  <div className={css.elementorSetupActions}>
   {['install','activate'].includes(action)&&<button type="button" className={css.ctaButton} disabled={busy||checking} onClick={()=>void install()}>{busy?t('workspaceLoading'):action==='install'?c.installAction:c.activateAction}</button>}
   <button type="button" disabled={busy} onClick={()=>void onRefresh()}>{ec.reload}</button>
  </div>
  {!checking&&['install','activate'].includes(action)&&<details style={{marginTop:10,fontSize:12}}><summary style={{cursor:"pointer"}}>{dc.manualLabel}</summary>{manual}</details>}
 </aside>;
}
