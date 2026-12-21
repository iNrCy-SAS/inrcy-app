"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {useLocale,useTranslations} from "next-intl";
import {confirmInrcy} from "@/lib/inrcyDialog";
import {buildWordPressSiteOverview} from "@/lib/sites/wordpressSiteOverview";
import type {SiteWorkspaceTarget} from "@/lib/sites/workspaceContracts";
import {siteConnectionErrorKey,siteRequestErrorCode} from "./siteConnectionClient";
import {WordPressSeoEdits} from "./WordPressSeoOptimization";
import {wordPressSeoCopy,wordPressSeoQualityCopy} from "./wordPressSeoCopy";
import {canSuggest,inspectPage,isScopeError,pageKey,publishedInventory,saveSuggestion,sendTechnical,suggestPage,
  type Inspected,type Proposal,type Ref,type SitePlanContext} from "./wordPressSitePlan";
import css from "./WordPressSiteOverview.module.css";

type Props={
  accountId:string;target:SiteWorkspaceTarget;focus:Ref|null;site:string;
  cost:number;remaining?:number;unlimited:boolean;
  onClose:()=>void;onPage:(row:Ref)=>void;onCompanion:()=>void;onRefresh:()=>void;
  onInteractionChange:(interaction:{busy:boolean;dirty:boolean})=>void;
};
type Tab="rows"|"manual"|"ai"|"cross"|"history";
type Progress={stage:"scan"|"ai"|"publish"|"verify";name:string;percent:number;wait?:number};
type Receipt={ref:Ref;score:number|null;after?:number|null;message:string;restore?:Proposal};
const empty="—";
const mark=(score?:number|null)=>score==null?empty:score+"/100";
const tabLabels={rows:"wpOverviewRows",manual:"wpOverviewManual",ai:"wpOverviewAI",cross:"wpOverviewCross",history:"wpOverviewHistory"};
const stageLabels={scan:"wpOverviewScan",ai:"wpOverviewGenerate",publish:"workspacePublishedTitle",verify:"wpOverviewCheck"};
const limit=8;
const hasFix=(p:Inspected)=>!!p.structure?.changes.length;
const compare=(a:Inspected,b:Inspected)=>(a.score??101)-(b.score??101) || b.issues.length-a.issues.length;
const pause=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));

export default function WordPressSiteOverview({accountId,target,focus,site,cost,remaining,unlimited,onClose,onPage,onCompanion,onRefresh,onInteractionChange}:Props) {
  const t=useTranslations("dashboard.siteWorkspace"),locale=useLocale(),seo=wordPressSeoCopy(locale);
  const titles=wordPressSeoQualityCopy(locale).findings as Record<string,{title:string}>;
  const [scope,setScope]=useState(focus);
  const [read,setRead]=useState(0);
  const [rows,setRows]=useState<Inspected[]>([]);
  const [missing,setMissing]=useState<Ref[]>([]);
  const [complete,setComplete]=useState(false);
  const [tab,setTab]=useState<Tab>(focus?"manual":"rows");
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [cursor,setCursor]=useState(0);
  const [progress,setProgress]=useState<Progress|null>({stage:"scan",name:"",percent:0});
  const [message,setMessage]=useState("");
  const [plans,setPlans]=useState<Proposal[]>([]);
  const [textFirst,setTextFirst]=useState(false);
  const [includeFixes,setIncludeFixes]=useState<Set<string>>(new Set());
  const [receipts,setReceipts]=useState<Receipt[]>([]);
  const [feedback,setFeedback]=useState<Record<string,string>>({});
  const abort=useRef<AbortController|null>(null),stop=useRef(false),locked=useRef(false);
  const sent=useRef<number[]>([]);
  const dirty=plans.length>0, busy=!!progress && progress.stage!=="scan";
  useEffect(()=>{onInteractionChange({busy,dirty});},[busy,dirty,onInteractionChange]);
  useEffect(()=>()=>onInteractionChange({busy:false,dirty:false}),[onInteractionChange]);
  useEffect(()=>{
    const controller=new AbortController(),signal=controller.signal;
    abort.current=controller;
    const context={accountId,target,signal};
    async function scan() {
      const inventory=scope?{refs:[scope],complete:false}:await publishedInventory(context);
      signal.throwIfAborted();
      const found:Inspected[]=[],skipped:Ref[]=[];
      let i=0;
      const worker=async()=>{
        while (i<inventory.refs.length) {
          const ref=inventory.refs[i++];
          try {found.push(await inspectPage(context,ref));}
          catch(error) {
            if(signal.aborted || isScopeError(error)) throw error;
            skipped.push(ref);
          }
          signal.throwIfAborted();
          setProgress({stage:"scan",name:ref.title,percent:Math.round((found.length+skipped.length)*100/inventory.refs.length)});
        }
      };
      await Promise.all([worker(),worker()]);
      signal.throwIfAborted();
      setRows(found.sort(compare));setMissing(skipped);
      setComplete(inventory.complete && !skipped.length);
      const aiFirst=scope && scope.focus!==undefined && found.some(canSuggest);
      if(aiFirst)setTab("ai");
      setSelected(new Set(found.filter(aiFirst?canSuggest:hasFix).map(pageKey)));
      setProgress(null);
    }
    void scan().catch(error=>{
      if(signal.aborted)return;
      controller.abort();
      setMessage(siteConnectionErrorKey(siteRequestErrorCode(error)));setProgress(null);
    });
    return ()=>controller.abort();
  },[accountId,target,scope,read]);
  const report=useMemo(()=>buildWordPressSiteOverview(rows,complete && rows.every(r=>!r.incomplete && r.score!==null)),[rows,complete]);
  const byId=new Map(rows.map(row=>[pageKey(row),row]));
  const technical=rows.filter(hasFix);
  const candidates=rows.filter(canSuggest);
  const restorable=rows.filter(row=>row.structure?.undo);
  const prepared=plans.map(p=>p.source);
  const available=tab==="ai" ? (dirty?prepared:candidates) : tab==="manual"?technical:[];
  const chosen=available.filter(r=>selected.has(pageKey(r)));
  const total=chosen.length*cost;
  const enough=unlimited || (remaining??0)>=total;
  const count=tab==="rows"?rows.length+missing.length:tab==="history"?receipts.length+restorable.length:tab==="cross"?report.findings.length:available.length;
  const pages=Math.max(1,Math.ceil(count/limit)),index=Math.min(cursor,pages-1),start=index*limit;
  const slice=<T,>(list:T[])=>list.slice(start,start+limit);
  const switchTab=(next:Tab)=>{
    if (progress || tab===next)return;
    setCursor(0);setTab(next);
    setSelected(new Set((next==="manual"?technical:next==="ai"?(dirty?prepared:candidates):[]).map(pageKey)));
  };
  const reset=(next:Ref|null)=>{
    setScope(next);setCursor(0);setTab(next?"manual":"rows");setRows([]);setMissing([]);setComplete(false);setFeedback({});setSelected(new Set());setMessage("");
    setProgress({stage:"scan",name:"",percent:0});setRead(n=>n+1);
  };
  const toggle=(key:string)=>setSelected(prev=>{
    const next=new Set(prev);
    if(next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const control=(row:Inspected)=>(
    <input type="checkbox" checked={selected.has(pageKey(row))} aria-label={t("wpOverviewSelectPage")+" · "+row.title}
      onChange={()=>toggle(pageKey(row))} disabled={!!progress}/>
  );
  const open=(row:Ref)=> <button type="button" disabled={!!progress || dirty} onClick={()=>onPage(row)}>{t("wpOverviewAudit")} ↗</button>;
  const operation=async(action:(ctx:SitePlanContext)=>Promise<void>)=>{
    const signal=abort.current?.signal;
    if (!signal || signal.aborted || locked.current || progress) return;
    locked.current=true;stop.current=false;setMessage("");
    try {await action({accountId,target,signal});}
    catch(error) {
      if(signal.aborted)return;
      if (isScopeError(error)) {
        setRows([]);setPlans([]);setMissing([]);setReceipts([]);setComplete(false);abort.current?.abort();
      }
      setMessage(siteConnectionErrorKey(siteRequestErrorCode(error)));
    } finally {
      if (!signal.aborted || abort.current?.signal===signal) {
        setProgress(null);
        if (stop.current) setMessage("wpOverviewPaused");
      }
      locked.current=false;
    }
  };
  // Stay within the connection writer's four-request fallback window.
  // Stop between requests. Never cancel and replay a mutation on timeout.
  const beforePost=async(ctx:SitePlanContext,info:Progress)=>{
    while(true) {
      ctx.signal.throwIfAborted();
      if(stop.current)return false;
      const now=Date.now();
      sent.current=sent.current.filter(time=>now-time<61_000);
      if(sent.current.length<4) {sent.current.push(now);setProgress(info);return true;}
      setProgress({...info,wait:Math.ceil((sent.current[0]+61_000-now)/1000)});
      await pause(1000);
    }
  };
  const generate=()=>operation(async ctx=>{
    if (!chosen.length || !enough || dirty)return;
    const list:Proposal[]=[];
    setFeedback({});setIncludeFixes(new Set());
    try {
      for(const [i,row] of chosen.entries()) {
        const info={stage:"ai" as const,name:row.title,percent:Math.floor(100*i/chosen.length)};
        if (!await beforePost(ctx,info))break;
        try {
          const plan=await suggestPage(ctx,row,locale,value=>setProgress({...info,percent:Math.floor((i*100+value)/chosen.length)}),scope?.focus,textFirst);
          list.push(plan);
          if (plan.type==="meta" && hasFix(row)) setIncludeFixes(prev=>new Set([...prev,pageKey(row)]));
          setPlans([...list]);
        } catch(error) {
          if (siteRequestErrorCode(error)!=="SITE_NOTHING_TO_APPLY")throw error;
          setFeedback(prev=>({...prev,[pageKey(row)]:"wpOverviewNoChange"}));
        }
      }
      if (!list.length && !stop.current)setMessage("wpOverviewNoChange");
    } finally {
      if(!ctx.signal.aborted){
        setSelected(new Set(list.map(p=>pageKey(p.source))));
        setCursor(0);onRefresh();
      }
    }
  });
  const publish=(batch:Inspected[],mode:"apply"|"restore"|"ai"|"undoAI",inverse?:Proposal)=>operation(async ctx=>{
    if(!batch.length)return;
    const undo=mode==="restore"||mode==="undoAI";
    const combined=mode==="ai" && batch.some(row=>includeFixes.has(pageKey(row)));
    const confirm=await confirmInrcy({
      title:t(undo?"workspaceRestoreTitle":"workspacePublishedTitle"),
      message:[site,t(undo?"workspaceRestoreMessage":"workspacePublishedMessage"),t("wpOverviewSelected")+" · "+batch.length,
        ...(combined?[t("wpOverviewOne")+" · "+batch.filter(r=>includeFixes.has(pageKey(r))).length]:[]),
        ...batch.slice(0,6).map(row=>row.title),...(batch.length>6?["…"]:[])].join("\n"),
      confirmLabel:t(undo?"workspaceRestore":"wordpressPublish"), cancelLabel:t("workspaceCancel"),variant:"warning",
    });
    if(!confirm || ctx.signal.aborted)return;
    const ai=mode==="ai"||mode==="undoAI",width=ai?1:4;
    const done=new Set<string>();
    const errorRows=new Set<string>();
    const receiptsNow:Receipt[]=[];
    for (let i=0;i<batch.length;i+=width){
      const group=batch.slice(i,i+width),row=group[0];
      const info={stage:"publish" as const,name:row.title,percent:Math.floor(i*100/batch.length)};
      if (!await beforePost(ctx,info))break;
      let saved:Proposal|undefined;
      let additional:string|undefined;
      let results:string[];
      try {
        if (ai) {
          const plan=inverse??plans.find(p=>pageKey(p.source)===pageKey(row));
          if(!plan)throw Error();
          saved=await saveSuggestion(ctx,plan,undo);
          results=["verified"];
          if(combined && saved.type==="meta" && includeFixes.has(pageKey(row)) && hasFix(row)) {
            if(await beforePost(ctx,info)) {
              try {additional=(await sendTechnical(ctx,[row],false))[0];}
              catch(error){if(ctx.signal.aborted || isScopeError(error))throw error;additional="uncertain";}
            } else additional="stopped";
          }
        } else results=await sendTechnical(ctx,group,undo);
      } catch(error) {
        if (ctx.signal.aborted || isScopeError(error))throw error;
        results=group.map(()=>"uncertain");
      }
      for(const [j,item] of group.entries()){
        const key=pageKey(item),ok=results[j]==="verified";
        done.add(key);
        if(!ok || additional && additional!=="verified")errorRows.add(key);
        setProgress({stage:"verify",name:item.title,percent:Math.floor((i+j+0.7)*100/batch.length)});
        let current:Inspected|undefined;
        try {current=await inspectPage(ctx,item);}
        catch(error){if(ctx.signal.aborted || isScopeError(error))throw error;}
        // No write, including an uncertain one, is automatically repeated.
        const refreshed=current;
        setRows(list=>list.map(p=>pageKey(p)!==key?p:refreshed??{...p,score:null,structure:null,meta:null,editorial:false,links:undefined}));
        if (additional && additional!=="verified") receiptsNow.push({ref:{...item,title:item.title+" · "+t("wpOverviewOne")},score:null,
          message:additional==="stopped"?"wpOverviewPaused":additional==="conflict"?"workspaceErrorChanged":"wpOverviewFailed"});
        // A structural write can bump the post timestamps in the SEO provider's
        // revision. A stale undo must be reviewed from the fresh page instead.
        const restorablePlan=saved?.type!=="meta" || (saved.source.meta?.revision===current?.meta?.revision
          && saved.source.revision===current?.revision) ? saved : undefined;
        receiptsNow.push({ref:item,score:item.score,after:current?.score,message:ok?(undo?"workspaceRestored":"wpOverviewStored"):
          results[j]==="conflict"?"workspaceErrorChanged":"wpOverviewFailed",restore:ok&&!undo?restorablePlan:undefined});
        if (inverse) setReceipts(prev=>prev.map(r=>r.restore===inverse?{...r,restore:undefined}:r));
      }
      if(errorRows.size)break;
    }
    if(!ctx.signal.aborted) {
      setPlans(prev=>prev.filter(plan=>!done.has(pageKey(plan.source))));
      setReceipts(prev=>[...receiptsNow,...prev]);setSelected(new Set());setCursor(0);setTab("history");
      if (errorRows.size || done.size<batch.length) setMessage("wpOverviewPaused");
    }
  });

  const comparison=(label:string,before:string,after:string)=><div className={css.pair} key={label}>
    <strong>{label}</strong>
    <div><del>{before||empty}</del><span aria-hidden>→</span><ins>{after}</ins></div>
  </div>;
  const progressText=progress?(progress.wait?t("wpOverviewWait",{seconds:progress.wait}):t(stageLabels[progress.stage]))+" · "+progress.percent+" %":"";
  const history=receipts.map((r,i)=><article key={"receipt"+i} className={css.row}>
    <div className={css.name}><strong>{r.ref.title}</strong><small>{t(r.message)}</small></div>
    <span>{t("wpOverviewPublic")} · {mark(r.score)} → {mark(r.after)}</span>
    {r.restore && <button type="button" disabled={!!progress || dirty} onClick={()=>void publish([r.restore!.source],"undoAI",r.restore)}>{t("workspaceRestore")}</button>}
    {open(r.ref)}
  </article>);
  const tabs:Tab[]=scope?["manual","ai","history"]:["rows","manual","ai","cross","history"];
  const badge={rows:rows.length+missing.length,manual:technical.length,ai:dirty?plans.length:candidates.length,cross:report.findings.length,history:receipts.length};
  const scan=progress?.stage==="scan";
  const partial=missing.length>0 || !scope&&!complete || report.scored<rows.length;
  const noAccess=rows.some(r=>r.access==="install" || r.access==="unavailable");
  return <section className={css.overview} data-wp-overview>
    <header className={css.header}>
      <button type="button" aria-label={t("workspaceBack")} disabled={busy} onClick={onClose}>←</button>
      <div className={css.name}><strong>{t(scope?"wordpressImproveSeo":"wpOverview")}</strong><small>{scope?.title || site}</small></div>
      {scope && <button type="button" disabled={!!progress||dirty} onClick={()=>reset(null)}>{t("wpOverviewSite")}</button>}
      <button type="button" disabled={!!progress||dirty} onClick={()=>reset(scope)}>{t("wpOverviewRefresh")}</button>
    </header>
    {progress && <div role="status" className={css.progress}>
      <strong>{progressText}</strong>
      <progress max={100} value={progress.percent}/>
      <small>{progress.name||t("wpOverviewIntro")}</small>
      {busy && <button type="button" onClick={()=>{stop.current=true;}}>{t("wpOverviewStop")}</button>}
    </div>}
    {!progress && <>
      <div className={css.summary}>
        <div><span className={css.ring} style={{background:"conic-gradient(var(--grade) "+(report.mean??0)+"%,var(--wp-line) 0)"}}>
          <strong>{report.mean??empty}<small>/100</small></strong></span>
          <div className={css.name}><strong>{t(scope?"wpOverviewPublic":"wpOverviewAverage")}</strong>
          <small>{t("wpOverviewCoverage")} · {report.scored}/{rows.length+missing.length}</small></div>
        </div>
        <div className={css.stat}><strong>{technical.reduce((sum,r)=>sum+(r.structure?.changes.length??0),0)}</strong><small>{t("wpOverviewOne")}</small></div>
        <div className={css.stat}><strong>{candidates.length}</strong><small>{t("wpOverviewAI")}</small></div>
        {tab==="rows" && (technical.length || candidates.length ? <button className={css.primary} type="button" onClick={()=>switchTab(technical.length?"manual":"ai")}>{t("wpOverviewFix")} →</button>:null)}
      </div>
      <nav className={css.tabs}>{tabs.map(key=><button type="button" key={key} aria-pressed={tab===key} onClick={()=>switchTab(key)}>
        {t(tabLabels[key])}{badge[key]>0 && <span>{badge[key]}</span>}
      </button>)}</nav>
      {(message || partial || noAccess) && <div role="status" className={css.info}>
        {message && <span>{t(message)}</span>}
        {partial && <span>{t("wpOverviewPartial")}</span>}
        {noAccess && <><span>{t("wpOverviewInstall")}</span><button type="button" disabled={dirty} onClick={onCompanion}>iNrCy ↗</button></>}
      </div>}
    </>}
    {!progress && <div className={css.body} key={tab+index}>
      {tab==="rows" && <>
        <p>{t("wpOverviewIntro")}</p>
        {slice([...rows.map(row=><article className={css.row} key={pageKey(row)}>
          <b className={css.score} data-good={row.score!==null && row.score>=85}>{mark(row.score)}</b>
          <div className={css.name}><strong>{row.title}</strong><small>{t(`workspace_${row.kind}`)} · {row.issues.length} {t("wpOverviewItems").toLocaleLowerCase(locale)}
            {row.issues.slice(0,2).map(code=>" · "+(titles[code]?.title??t(`auditTitle_${code}`)))}</small></div>
          {row.access==="read"?<small>{t("wpOverviewAccessible")}</small>:<>
            {hasFix(row) && <span className={css.pill}>{row.structure!.changes.length} · {t("wpOverviewManual")}</span>}
            {canSuggest(row) && <span className={css.pill}>{t("wpOverviewAI")}</span>}
          </>}
          {open(row)}
        </article>), ...missing.map(row=><article className={css.row} key={pageKey(row)}><div className={css.name}><strong>{row.title}</strong><small>{t("wpOverviewNotRead")}</small></div>{open(row)}</article>)])}
      </>}
      {tab==="cross" && <>
        <p>{t("wpOverviewPairs")}</p>
        {slice(report.findings).map((finding,i)=>{
          const a=byId.get(finding.source),b=finding.target?byId.get(finding.target):null;
          return a && <article className={css.row} key={i}>
            <div className={css.name}><strong>{t(`wpOverview_${finding.kind}`)}</strong>
              <small>{a.title}{b?" → "+b.title:finding.label?" · "+finding.label:""}</small></div>
            {b && <button type="button" disabled={dirty} onClick={()=>onPage(b)}>{b.title} ↗</button>}
            {open(a)}
          </article>;
        })}
      </>}
      {(tab==="manual" || tab==="ai") && <>
        <div className={css.note}>
          {count>0 && <label><input type="checkbox" checked={chosen.length===available.length} onChange={()=>setSelected(chosen.length===available.length?new Set():new Set(available.map(pageKey)))}/>{t("wpOverviewAll")}</label>}
          <span>{t(tab==="manual"?"wpOverviewFree":dirty?"wpOverviewReview":"wpOverviewPaid")}</span>
        </div>
        {tab==="ai" && !dirty && candidates.some(row=>row.meta?.targets.length && row.editorial) && <div className={css.note}>
          <button type="button" aria-pressed={!textFirst} onClick={()=>setTextFirst(false)}>{t("wpOverviewMetaKind")}</button>
          <button type="button" aria-pressed={textFirst} onClick={()=>setTextFirst(true)}>{t("wpOverviewAIKind")}</button>
        </div>}
        {slice(available).map(row=>{
          const key=pageKey(row), plan=tab==="ai"?plans.find(p=>pageKey(p.source)===key):null;
          const projection=plan?.type==="meta"?plan.suggestion.seoProjection:plan?.projection;
          return <article className={css.card} key={key} data-selected={selected.has(key)}>
            <label>{control(row)}<strong>{row.title}</strong><span>{mark(row.score)}</span>
              {projection && <span className={css.pill}>{t("wpOverviewEstimate")} · {mark(projection.after)}</span>}
            </label>
            {tab==="manual" ? row.structure?.changes.map(change=><div key={change.key}>
              {comparison(change.label,change.type==="heading"?change.before.toUpperCase():change.before,change.type==="heading"?change.after.toUpperCase():change.after)}
            </div>) : plan?.type==="copy"? <WordPressSeoEdits change={plan.change}/> : plan?.type==="meta" ?
              plan.suggestion.seoProjection.corrected.map(code=>code==="SEO_TITLE"?
                comparison(seo.title,row.seoTitle||empty,plan.suggestion.title):
                comparison(seo.description,row.description||empty,plan.suggestion.description))
              : <small>{t(feedback[key] || (row.meta?.targets.length && !(textFirst && row.editorial)?"wpOverviewMetaKind":"wpOverviewAIKind"))}</small>}
            {plan?.type==="meta" && hasFix(row) && <>
              <label className={css.extra}><input type="checkbox" disabled={!selected.has(key)} checked={selected.has(key) && includeFixes.has(key)}
                onChange={()=>setIncludeFixes(prev=>{const next=new Set(prev);if(next.has(key))next.delete(key);else next.add(key);return next;})}/>
                <strong>{t("wpOverviewOne")}</strong></label>
              {row.structure?.changes.map(change=><div key={change.key}>{comparison(change.label,change.before,change.after)}</div>)}
            </>}
          </article>;
        })}
      </>}
      {tab==="history" && <>
        <p>{t("wpOverviewWaitPublic")}</p>
        {slice([...history,...restorable.map(row=><article className={css.row} key={pageKey(row)}>
          <div className={css.name}><strong>{row.title}</strong><small>{t("wpOverviewOne")}</small></div>
          <button type="button" disabled={dirty} onClick={()=>void publish([row],"restore")}>{t("workspaceRestore")}</button>
        </article>)])}
      </>}
      {!count && <p className={css.empty}>{t(tab==="rows"?"workspaceNoContent":tab==="history"?"workspaceNoHistory":tab==="cross"?"wpOverviewNoPairs":"wpOverviewNone")}</p>}
    </div>}
    {!scan && <footer className={css.footer}>
      {!progress && pages>1 && <div>
        <button type="button" aria-label={t("workspacePrevious")} disabled={!index} onClick={()=>setCursor(index-1)}>←</button>
        <span>{index+1} / {pages}</span>
        <button type="button" aria-label={t("workspaceNext")} disabled={index>=pages-1} onClick={()=>setCursor(index+1)}>→</button>
      </div>}
      {progress ? <button type="button" disabled className={css.primary}>{progressText}</button> :
        tab==="history" && restorable.length>1 ? <button type="button" disabled={dirty} onClick={()=>void publish(restorable,"restore")}>{t("wpOverviewRestore")} · {restorable.length}</button>
        : tab==="manual" && chosen.length ? <button type="button" disabled={dirty} className={css.primary} onClick={()=>void publish(chosen,"apply")}>{t("wordpressPublish")} · {chosen.length}</button>
        : tab==="ai" && count>0 ? <>
          {!dirty && <span>{unlimited?t("siteCreditsUnlimited"):t("wpOverviewLimit")+" · "+total+" "+t("wpOverviewCreditUnit")+" / "+(remaining??empty)}</span>}
          {dirty && <button type="button" onClick={()=>{setPlans([]);setSelected(new Set());setCursor(0);}}>{t("workspaceCancel")}</button>}
          <button className={css.primary} type="button" disabled={!chosen.length || !dirty&&!enough} onClick={()=>void (dirty?publish(chosen,"ai"):generate())}>
            {t(dirty?"wordpressPublish":"wpOverviewGenerate")} · {chosen.length}
          </button>
        </> : dirty ? <button type="button" onClick={()=>switchTab("ai")}>{t("wpOverviewReviewAgain")}</button> : null}
    </footer>}
  </section>;
}
