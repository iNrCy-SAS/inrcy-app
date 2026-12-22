"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {useLocale,useTranslations} from "next-intl";
import type {SiteWordPressConnection} from "@/lib/sites/contracts";
import type {WordPressCompanionStatus} from "@/lib/sites/wordpressCompanion";
import {confirmInrcy} from "@/lib/inrcyDialog";
import {clearWordPressReads,requestWordPressJson} from "./wordPressReads";
import SiteWorkspaceLoading from "./SiteWorkspaceLoading";
import {SiteConnectionRequestError,siteConnectionErrorKey,siteRequestErrorCode} from "./siteConnectionClient";
import {wordPressCompanionCopy,wordPressCompanionDesignCopy,wordPressElementorCopy,wordPressLibraryCopy,wordPressSetupCopy} from "./wordPressElementorCopy";
import css from "./WordPressManagement.module.css";
import guide from "./WordPressCompanionSetup.module.css";
import panel from "./SiteConnections.module.css";

type Action=WordPressCompanionStatus["action"];
type Status=WordPressCompanionStatus["status"];
export type WordPressCompanionSetupProps={accountId:string;connection:SiteWordPressConnection;design?:boolean;library?:boolean;update?:boolean;onRefresh:()=>void|Promise<void>;onInteractionChange?:(value:{dirty:boolean;busy:boolean})=>void};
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
// A successful credential exchange alone is not proof of companion access.
// The parent mounts the editor only after the server verifies this exact scope.
export function WordPressInstallation({accountId,connection,scope,auto,onReady,onRefresh,disabled}:{
 accountId:string;connection:SiteWordPressConnection;scope:string;auto:boolean;disabled:boolean;
 onReady:(scope:string)=>void;onRefresh:()=>Promise<void>;
}){
 const t=useTranslations("dashboard.siteWorkspace"),locale=useLocale();
 const setup=wordPressSetupCopy(locale),copy=wordPressLibraryCopy(locale),elementor=wordPressElementorCopy(locale);
 const [status,setStatus]=useState<Exclude<Status,"active">|null>(null);
 const [checking,setChecking]=useState(auto);
 const [error,setError]=useState<string|null>(null);
 const controller=useRef<AbortController|null>(null);
 const heading=useRef<HTMLHeadingElement>(null);
 const {id,version,siteUrl}=connection;
 const check=useCallback(async()=>{
  if(controller.current)return;
  const request=new AbortController();
  controller.current=request;setChecking(true);setError(null);
  try{
   // Strict Mode can unmount the initial read before it reaches WordPress.
   await Promise.resolve();
   if(request.signal.aborted)return;
   const query=new URLSearchParams({connectionId:id,connectionVersion:String(version)});
   const result=await requestWordPressJson<WordPressCompanionStatus & {accountId:string}>("/api/sites/wordpress/companion?"+query,accountId,request.signal);
   if(request.signal.aborted)return;
   if(result.accountId!==accountId || !["install","activate","manual","active"].includes(result.action)
    || !["active","missing","inactive","update","unverified","detected"].includes(result.status)
    || (result.status==="active" && result.action!=="active"))throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
   if(result.status==="active"){onReady(scope);return;}
   clearWordPressReads();
   setStatus(result.status);
  }catch(reason){
   if(request.signal.aborted)return;
   clearWordPressReads();
   setError(siteRequestErrorCode(reason));setStatus(null);
  }finally{
   if(controller.current===request){controller.current=null;setChecking(false);}
  }
 },[id,version,scope,accountId,onReady]);
 useEffect(()=>{
  if(auto)void check();
  else heading.current?.focus({preventScroll:true});
  return ()=>{controller.current?.abort();controller.current=null;};
 },[auto,check]);
 const installed=status==="inactive";
 const installer=installerLink(siteUrl,installed);
 const retryConnection=error && ["SITE_ACCOUNT_CHANGED","SITE_CONNECTION_CHANGED","SITE_NOT_CONNECTED","SITE_CONFLICT"].includes(error);
 if(checking && !status)return <div className={css.canvasLoading} data-wp-companion-check="checking">
  <SiteWorkspaceLoading label={setup.testing} detail="WordPress"/>
 </div>;
 return <section role="dialog" aria-labelledby="wordpress-companion-title" className={panel.wpSetup+" "+guide.required}
    data-wp-companion-check={checking?"checking":status??"install"} aria-busy={checking}>
   <div className={guide.requiredBody} data-wordpress-download>
    <div className={guide.step}><b aria-hidden="true">2</b>{copy.title} · 1.3.0</div>
    <h2 tabIndex={-1} ref={heading} id="wordpress-companion-title">{status==="update"?copy.upgradeLabel:installed?wordPressCompanionCopy(locale).activateAction:setup.install}</h2>
    <p>{setup.purpose}</p>
    {status && <p className={guide.reason} role="status">{status==="update"?copy.update:setup[status]}</p>}
    {!installed && status!=="update" && <ol><li>{elementor.step1}</li><li>{setup.upload}</li></ol>}
    <div className={guide.installActions}>
     {!installed&&<CompanionDownload compact label={setup.zip}/>}
     {installer&&<a href={installer} className={guide.help} target="_blank" rel="noopener noreferrer">{installed?setup.manage:elementor.install} ↗</a>}
    </div>
   </div>
   <div className={guide.verify}>
    <div className={guide.step}><b aria-hidden="true">3</b>{setup.testTitle}</div>
    <p>{setup.back}</p>
    {error&&<p role="alert" className={panel.wpNotice}>{t(siteConnectionErrorKey(error))}</p>}
    <button className={panel.wpButton} type="button" disabled={disabled||checking} data-primary="true" onClick={()=>{
     if(retryConnection){setError(null);void onRefresh();}else void check();
    }}>
      {checking?setup.testing:retryConnection?t("connectionRetry"):setup.test}
    </button>
   </div>
 </section>;
}

export default function WordPressCompanionSetup({accountId,connection,design=false,library=false,update=false,onRefresh,onInteractionChange}:WordPressCompanionSetupProps){
 const locale=useLocale(),t=useTranslations("dashboard.siteWorkspace"),ec=wordPressElementorCopy(locale),c=wordPressCompanionCopy(locale),dc=wordPressCompanionDesignCopy(locale);
 const setup=wordPressSetupCopy(locale);
 const [action,setAction]=useState<Action>("manual"),[checking,setChecking]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const [status,setStatus]=useState<Status>("unverified");
 const [widgetUpdate,setWidgetUpdate]=useState(false);
 const alive=useRef(true),controller=useRef<AbortController|null>(null),locked=useRef(false);
 useEffect(()=>{alive.current=true;const request=new AbortController();controller.current=request;setChecking(true);setAction("manual");setStatus("unverified");
  const query=new URLSearchParams({connectionId:connection.id,connectionVersion:String(connection.version)});
  requestWordPressJson<WordPressCompanionStatus>("/api/sites/wordpress/companion?"+query,accountId,request.signal).then(result=>{
   if(!alive.current||request.signal.aborted||!["install","activate","manual","active"].includes(result.action))return;
   setAction(result.action);
   setWidgetUpdate(result.status==="active" && result.widgetUpdate===true);
   setStatus(["active","detected","inactive","missing","update","unverified"].includes(result.status)?result.status:"unverified");
  }).catch(()=>{}).finally(()=>{if(alive.current&&!request.signal.aborted)setChecking(false);});
  return()=>{alive.current=false;request.abort();controller.current?.abort();};
 },[accountId,connection.id,connection.version]);
 const upgrade=update||status==="update"||library&&widgetUpdate;
 const ready=!upgrade&&status==="active"&&action==="active";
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
  const state=checking?c.checking:upgrade?copy.upgradeLabel:status==="active"?copy.active:setup[status];
  return <section className={css.companionGuide} data-wordpress-download>
   <div className={css.companionIdentity}><strong>iNrCy Site Companion · ZIP 1.3.0</strong>
    <span role="status">{checking?c.checking:ready?state:installer?new URL(installer).hostname:null}</span>
   </div>
   <p>{copy.features}</p>
   {!checking&&!ready&&<p>{state}</p>}
   <div className={css.elementorSetupActions}>{!installed&&download}{!checking&&!ready&&openInstaller}</div>
   {!checking&&!ready&&<>{upgrade?<p>{copy.update}</p>:!installed&&steps}
    <button type="button" onClick={()=>void onRefresh()}>{copy.check}</button></>}
   {!checking&&!ready&&!upgrade&&<p>{copy.required}</p>}
  </section>;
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
