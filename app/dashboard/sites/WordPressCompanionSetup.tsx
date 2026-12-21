"use client";
import {useEffect,useRef,useState} from "react";
import {useLocale,useTranslations} from "next-intl";
import type {SiteWordPressConnection} from "@/lib/sites/contracts";
import type {WordPressCompanionStatus} from "@/lib/sites/wordpressCompanion";
import {confirmInrcy} from "@/lib/inrcyDialog";
import HelpModal from "../_components/HelpModal";
import {requestWordPressJson} from "./wordPressReads";
import {wordPressCompanionCopy,wordPressCompanionDesignCopy,wordPressElementorCopy,wordPressLibraryCopy,wordPressSetupCopy} from "./wordPressElementorCopy";
import css from "./WordPressManagement.module.css";
import guide from "./WordPressCompanionSetup.module.css";

type Action=WordPressCompanionStatus["action"];
type Status=WordPressCompanionStatus["status"];
export type WordPressCompanionSetupProps={accountId:string;connection:SiteWordPressConnection;design?:boolean;library?:boolean;update?:boolean;onDismiss?:()=>void;onRefresh:()=>void|Promise<void>;onInteractionChange?:(value:{dirty:boolean;busy:boolean})=>void};
export function installerLink(siteUrl:string,installed=false){
 try{
  const site=new URL(siteUrl);
  if(site.protocol!=="https:"||site.username||site.password||site.search||site.hash||/\/(?:wp-admin(?:\/.*)?|wp-login\.php)$/iu.test(site.pathname))return null;
  site.pathname=site.pathname.replace(/\/+$/,"")+"/";
  return new URL(installed?"wp-admin/plugins.php":"wp-admin/plugin-install.php?tab=upload",site).href;
 }catch{return null;}
}
export function CompanionDownload({label,compact=false}:{label:string;compact?:boolean}){
 return <a className={compact?guide.download:css.elementorDownload} href="/sites/inrcy-elementor.zip" download="inrcy-site-companion.zip">
  {compact&&<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>}
  {label}
 </a>;
}
export default function WordPressCompanionSetup({accountId,connection,design=false,library=false,update=false,onRefresh,onDismiss,onInteractionChange}:WordPressCompanionSetupProps){
 const locale=useLocale(),t=useTranslations("dashboard.siteWorkspace"),ec=wordPressElementorCopy(locale),c=wordPressCompanionCopy(locale),dc=wordPressCompanionDesignCopy(locale);
 const setup=wordPressSetupCopy(locale);
 const [action,setAction]=useState<Action>("manual"),[checking,setChecking]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const [status,setStatus]=useState<Status>("unverified"),[open,setOpen]=useState(false),[refresh,setRefresh]=useState(0);
 const alive=useRef(true),controller=useRef<AbortController|null>(null),locked=useRef(false);
 useEffect(()=>{alive.current=true;const request=new AbortController();controller.current=request;setChecking(true);setAction("manual");setStatus("unverified");
  const query=new URLSearchParams({connectionId:connection.id,connectionVersion:String(connection.version)});
  requestWordPressJson<WordPressCompanionStatus>("/api/sites/wordpress/companion?"+query,accountId,request.signal).then(result=>{
   if(!alive.current||request.signal.aborted||!["install","activate","manual","active"].includes(result.action))return;
   setAction(result.action);
   setStatus(["active","detected","inactive","missing","update","unverified"].includes(result.status)?result.status
     : result.action==="active"?"active":result.action==="activate"?"inactive":result.action==="install"?"missing":"unverified");
  }).catch(()=>{}).finally(()=>{if(alive.current&&!request.signal.aborted)setChecking(false);});
  return()=>{alive.current=false;request.abort();controller.current?.abort();};
 },[accountId,connection.id,connection.version,refresh]);
 const upgrade=update||status==="update";
 const ready=!upgrade&&(status==="active"||status==="detected");
 useEffect(()=>{
  if(!onDismiss||!ready||open||checking)return;
  const timeout=window.setTimeout(onDismiss,6000);
  return ()=>window.clearTimeout(timeout);
 },[ready,onDismiss,checking,open]);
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
 const installed=!upgrade&&status==="inactive";
 const installer=installerLink(connection.siteUrl,installed);
 const download=<CompanionDownload label={ec.download}/>;
 const openInstaller=installer&&<a href={installer} target="_blank" rel="noopener noreferrer">{installed?setup.manage:ec.install} ↗</a>;
 const steps=<ol><li>{ec.step1}</li><li>{setup.upload}</li><li>{ec.step3}</li></ol>;
 const manual=<>{steps}<div className={css.elementorSetupActions}>{download}{openInstaller}</div></>;
 // The library is a download and help surface only. Never change WordPress here.
 if(library){
  const copy=wordPressLibraryCopy(locale);
  const state=checking?c.checking:update||status==="update"?copy.upgradeLabel:status==="active"?copy.active:setup[status];
  const content=<section className={css.companionGuide} data-wordpress-download>
   <div className={css.companionIdentity}><strong>iNrCy Site Companion · ZIP 1.1.0</strong>
    <span role="status">{checking?c.checking:ready?state:installer?new URL(installer).hostname:null}</span>
   </div>
   <p>{copy.features}</p>
   {!checking&&!ready&&<p>{state}</p>}
   <div className={css.elementorSetupActions}>{!installed&&download}{!checking&&!ready&&openInstaller}</div>
   {!checking&&!ready&&<>{upgrade?<p>{copy.update}</p>:!installed&&steps}
    <button type="button" onClick={()=>{if(onDismiss)setRefresh(value=>value+1);void onRefresh();}}>{copy.check}</button></>}
   <p>{copy.free}</p>
  </section>;
  if(!onDismiss)return content;
  return <div className={guide.status} data-wp-companion-check={checking?"checking":status}>
   <span role="status"><strong>{t("connectionSaved")}</strong> · {state}</span>
   {!checking&&!ready&&<button type="button" className={guide.statusLink} aria-haspopup="dialog" onClick={()=>setOpen(true)}>{upgrade?copy.upgradeLabel:installed?c.activateAction:setup.install}</button>}
   {!ready&&<button type="button" className={guide.statusLink} onClick={onDismiss}>{setup.later}</button>}
   <HelpModal open={open} onClose={()=>setOpen(false)} title={copy.title} nativeLayer variant="guide">{content}</HelpModal>
  </div>;
 }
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
