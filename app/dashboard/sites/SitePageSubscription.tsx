"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { requestSiteJson } from "./siteConnectionClient";
import css from "./SitePageSubscription.module.css";

type State = {accountId:string;maxPages:number;paidPages:number;canManage:boolean;pending:string|null;invoice:string|null;billingUnavailable?:boolean};
type Quote = {accountId:string;quoteId:string;target:number;amountDue:number};
const endpoint="/api/sites/page-subscription";
export default function SitePageSubscription({accountId,selectedPages,active,onAccessChange,upgradeOnly=false}:{
  accountId:string;selectedPages:number;active:boolean;onAccessChange:(pages:number|null)=>void;upgradeOnly?:boolean;
}) {
  const t=useTranslations("dashboard.siteWorkspace"),locale=useLocale();
  const [state,setState]=useState<State|null>(null),[quote,setQuote]=useState<Quote|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(false),[refresh,setRefresh]=useState(0);
  const operation=useRef<AbortController|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    operation.current?.abort();operation.current=null;
    setState(null);setQuote(null);setError(false);setBusy(false);onAccessChange(null);
    if(active)void requestSiteJson<State>(endpoint,accountId,controller.signal).then(result=>{
      if(controller.signal.aborted||result.accountId!==accountId)return;
      setState(result);onAccessChange(result.maxPages);
    }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>{controller.abort();operation.current?.abort();};
  },[active,accountId,refresh,onAccessChange]);
  useEffect(()=>{setQuote(null);},[selectedPages]);
  const act=async(action:"quote"|"confirm")=>{
    if(operation.current||!state||state.accountId!==accountId)return;
    if(upgradeOnly&&selectedPages<=state.paidPages)return;
    if(action==="confirm"&&(!quote||quote.target!==selectedPages||quote.accountId!==accountId||state.pending))return;
    const controller=new AbortController();operation.current=controller;setBusy(true);setError(false);
    try {
      if(action==="quote"){
        const answer=await requestSiteJson<Quote>(endpoint,accountId,controller.signal,"POST",{action,pages:selectedPages});
        if(!controller.signal.aborted&&answer.accountId===accountId)setQuote(answer);
      }else{
        const answer=await requestSiteJson<State>(endpoint,accountId,controller.signal,"POST",{action,quoteId:quote?.quoteId});
        if(!controller.signal.aborted&&answer.accountId===accountId){setState(answer);setQuote(null);onAccessChange(answer.maxPages);}
      }
    }catch{if(!controller.signal.aborted)setError(true);}
    finally{if(!controller.signal.aborted){operation.current=null;setBusy(false);}}
  };
  if(!active)return null;
  const fmt=(cents:number)=>new Intl.NumberFormat(locale,{style:"currency",currency:"EUR"}).format(cents/100);
  const visibleQuote=quote?.target===selectedPages&&quote.accountId===accountId?quote:null;
  const needsOption=!!state&&(selectedPages>state.maxPages||!upgradeOnly&&selectedPages<state.paidPages);
  if(state&&!needsOption&&!state.pending&&!error)return null;
  return <aside className={css.option} aria-busy={busy}>
    {error||state?.billingUnavailable?<><p role="alert">{t("siteOptionError")}</p><button type="button" disabled={busy} onClick={()=>setRefresh(value=>value+1)}>{t("connectionRetry")}</button></>
      :!state?<p role="status">{t("siteOptionChecking")}</p>
      :state.pending?<><p role="status">{t("siteOptionPending")}</p>{state.invoice&&<a href={state.invoice} target="_blank" rel="noopener noreferrer">{t("siteOptionPay")}</a>}
        <button type="button" disabled={busy} onClick={()=>setRefresh(value=>value+1)}>{t("siteOptionCheck")}</button></>
      :visibleQuote?<><p>{t("siteOptionQuote",{pages:selectedPages,monthly:fmt(selectedPages===8?3000:selectedPages===6?2000:0),due:fmt(visibleQuote.amountDue)})}</p>
        <button type="button" disabled={busy} onClick={()=>void act("confirm")}>{t("siteOptionConfirm")}</button>
        <button type="button" disabled={busy} onClick={()=>setQuote(null)}>{t("creationCancel")}</button></>
      :state.canManage?<button type="button" disabled={busy} onClick={()=>void act("quote")}>{t("siteOptionReview")}</button>
      :<p>{t("siteOptionManaged")}</p>}
  </aside>;
}
