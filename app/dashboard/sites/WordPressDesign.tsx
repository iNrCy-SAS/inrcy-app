"use client";

import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import WordPressDictation from "./WordPressDictation";
import {useLocale,useTranslations} from "next-intl";
import {confirmInrcy} from "@/lib/inrcyDialog";
import type {SiteWordPressConnection} from "@/lib/sites/contracts";
import type {SiteWordPressDocument} from "@/lib/sites/workspaceContracts";
import {palettes,designOptions,optionKeys,designCss,parseDesign,sameDesign,type Design,type WordPressDesignState} from "@/lib/sites/wordpressDesign";
import {siteConnectionErrorKey,siteRequestErrorCode} from "./siteConnectionClient";
import {recentWordPressTheme,readWordPressTheme,requestWordPressJson,wordPressThemeUnavailable,type WordPressPreviewQualityHandler} from "./wordPressReads";
import WordPressCompanionSetup from "./WordPressCompanionSetup";
import SiteWorkspaceLoading from "./SiteWorkspaceLoading";
import {designCopy} from "./wordPressDesignCopy";
import css from "./WordPressDesign.module.css";

export type DesignProposal={scope:"page"|"site";design:Design;summary:string};
type Props={
  proposal?:DesignProposal;
  accountId:string;connection:SiteWordPressConnection;page:SiteWordPressDocument;
  onPreviewQuality?:WordPressPreviewQualityHandler;
  canGenerate:boolean;aiPrice?:string;quotaError:string;onSpent:()=>void;onAiEditsRefresh:()=>void;
  onInteractionChange:(interaction:{busy:boolean;dirty:boolean})=>void;onRefresh:()=>Promise<boolean>;
};
type Action="apply"|"undo"|"reset";

export default function WordPressDesign(props:Props) {
  return <Studio key={[props.accountId,props.connection.id,props.connection.version,props.page.kind,props.page.id,props.page.revision].join("/")} {...props}/>;
}
function Studio({accountId,connection,page,canGenerate,aiPrice,quotaError,onSpent,onAiEditsRefresh,onInteractionChange,onRefresh,onPreviewQuality,proposal}:Props) {
  const locale=useLocale(), c=designCopy(locale), t=useTranslations("dashboard.siteWorkspace");
  const previewPath = `/api/sites/wordpress/content/${page.kind}/${page.id}/preview?${new URLSearchParams({connectionId:connection.id,connectionVersion:String(connection.version)})}`;
  const [scope,setScope]=useState<"page"|"site">(proposal?.scope??"page");
  const [state,setState]=useState(page.design);
  const [theme,setTheme]=useState<string|null>(()=>recentWordPressTheme(page,previewPath,accountId)?.html ?? null);
  const [loading,setLoading]=useState(!theme),[painted,setPainted]=useState(false);
  const [mobile,setMobile]=useState(false),[after,setAfter]=useState(!!proposal);
  const [zoom,setZoom]=useState(100),[previewSize,setPreviewSize]=useState({width:1024,height:740});
  const previewViewport=useRef<HTMLDivElement|null>(null);
  const [brief,setBrief]=useState(""),[summary,setSummary]=useState(proposal?.summary??""),[notice,setNotice]=useState("");
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
  const [install,setInstall]=useState({dirty:false,busy:false});
  const [draft,setDraft]=useState<Design|null>(proposal?.design??null),[operation,setOperation]=useState<Action>("apply");
  const [reload,setReload]=useState(0);
  const controller=useRef<AbortController|null>(null);
  const context=useMemo(()=>({connectionId:connection.id,connectionVersion:connection.version}),[connection.id,connection.version]);
  const active=state ?? page.design;
  const current=active?.page.current ?? active?.site.current ?? null;
  const target=active?.[scope];
  const pending=operation!=="apply" || !!draft;
  const effective=operation==="undo" ? target?.previous : operation==="reset" ? null : draft;
  const previewStyle=(pending ? effective ?? (scope==="page" ? active?.site.current : null) : current) ?? null;
  const previewRenderer=!pending ? (active?.page.current ? active.page : active?.site)?.currentRenderer
    : !effective ? active?.site.currentRenderer
    : operation==="undo" ? target?.previousRenderer : active?.renderer;
  const sample=draft ?? current ?? palettes[0];
  const valid=!draft || !!parseDesign(draft);
  const allowed=scope==="site" ? active?.canSite && !active.page.current : active?.canPage;
  const [dictating,setDictating]=useState(false),[folded,setFolded]=useState(false);
  const locked=busy || install.busy || dictating;
  const dirty=!!brief.trim() || pending;
  const editing=useRef(dirty);
  useLayoutEffect(()=>{editing.current=dirty;},[dirty]);
  useEffect(()=>{
    onInteractionChange({dirty,busy:locked});
    return ()=>onInteractionChange({dirty:false,busy:false});
  },[dirty,locked,onInteractionChange]);
  useEffect(()=>()=>{controller.current?.abort();},[]);
  useLayoutEffect(()=>{
    const viewport=previewViewport.current;if(!viewport)return;
    const resize=()=>{const bounds=viewport.getBoundingClientRect(),width=Math.floor(bounds.width),height=Math.floor(bounds.height);if(width&&height)setPreviewSize(current=>current.width===width&&current.height===height?current:{width,height});};
    resize();const observer=new ResizeObserver(resize);observer.observe(viewport);return()=>observer.disconnect();
  },[loading,theme]);
  useEffect(()=>{
    const request=new AbortController();
    async function read() {
      if (!page.url || page.status!=="publish" || !reload && wordPressThemeUnavailable(page,previewPath,accountId)) {
        setLoading(false);return;
      }
      try {
        const preview=await readWordPressTheme(page,previewPath,accountId,request.signal,false,onPreviewQuality);
        if (!request.signal.aborted) setTheme(previous=>previous && editing.current?previous:preview.html);
      } catch { if (!request.signal.aborted && !recentWordPressTheme(page,previewPath,accountId)) {setTheme(null);setPainted(false);} }
      finally {if (!request.signal.aborted) setLoading(false);}
    }
    void read();
    return ()=>request.abort();
  },[previewPath,page,accountId,reload,onPreviewQuality]);
  const source=useMemo(()=>{
    if (!theme) return "";
    // Use the sanitized snapshot, disable every script and replace only our own style.
    // Avoid parsing untrusted markup in the application's live document.
    const clean=theme.replace(/<style\b[^>]*\bid="inrcy-design-inline-css"[^>]*>[\s\S]*?<\/style>/giu,"");
    const style=previewStyle ? designCss(previewStyle,previewRenderer) : "";
    return clean.replace("</head>",()=>"<style>"+style+"</style></head>");
  },[theme,previewStyle,previewRenderer]);
  const setChoice=(next:Design|null,op:Action="apply")=>{
    setDraft(next);setOperation(op);setAfter(!!next || op!=="apply");setError("");setNotice("");setSummary("");
  };
  const submit=async(suggest:boolean)=>{
    if (controller.current || locked || !theme || !valid || uncertain || suggest && !canGenerate) return;
    const pendingRequest=new AbortController();
    controller.current=pendingRequest; setBusy(true);setError("");setNotice("");
    const signal=pendingRequest.signal;
    const body={...context,kind:page.kind,contentId:page.id,revision:page.revision,scope,
      pageRevision:active?.page.revision,siteRevision:active?.site.revision};
    try {
      if (suggest) {
        const result=await requestWordPressJson<{design:Design;summary:string}>("/api/sites/wordpress/design",accountId,signal,"POST",{
          ...body,operation:"suggest",design:draft ?? current,instruction:brief.trim(),locale,requestId:crypto.randomUUID()});
        if (signal.aborted) return;
        const proposal=parseDesign(result.design);
        if (!proposal) throw new Error();
        setFolded(false);setChoice(proposal);setSummary(result.summary);setBrief("");
        onSpent();
      } else {
        const confirmLabel=operation==="undo"?c.undo:operation==="reset"?c.reset:scope==="site"?c.all:c.apply;
        if (!await confirmInrcy({title:scope==="site"?c.confirmSite:c.confirmPage,
          message:connection.siteUrl+" · "+confirmLabel+"\n"+(scope==="site"?c.whole:c.local),confirmLabel,cancelLabel:t("workspaceCancel"),variant:"warning"}) || signal.aborted) return;
        const result=await requestWordPressJson<{state:WordPressDesignState}>("/api/sites/wordpress/design",accountId,signal,"POST",{
          ...body,operation,confirm:true,...(operation==="apply"?{design:draft}:{})});
        if (signal.aborted) return;
        setState(result.state);setChoice(null);setBrief("");setNotice(c.ready);
        await onRefresh();
      }
    } catch (reason) {
      if (signal.aborted) return;
      const code=siteRequestErrorCode(reason);
      if (!suggest && ["SITE_RECONCILIATION_REQUIRED","SITE_REQUEST_FAILED","SITE_TIMEOUT","SITE_CONNECTION_CHANGED","SITE_ACCOUNT_CHANGED","SITE_CONTENT_CHANGED","SITE_INVALID_RESPONSE"].includes(code)) {
        setUncertain(true);setError(c.stale);
      } else {
        if (suggest) setFolded(false);
        setError(code==="SITE_AI_EDITS_EXHAUSTED" ? quotaError : t(siteConnectionErrorKey(code)));
      }
    } finally {
      if (!signal.aborted) {setBusy(false);if (suggest) onAiEditsRefresh();}
      controller.current=null;
    }
  };
  const reloadPage=async()=>{
    if (locked) return;
    setBusy(true);
    try {
      if (!await onRefresh()) return;
      setState(undefined);
      if (uncertain) {setChoice(null);setUncertain(false);}
    } finally {setBusy(false);}
  };
  if (loading) return <SiteWorkspaceLoading label={t("workspaceLoading")} detail={t("workspacePreviewCurrent")}/>;
  if (!theme) return <div className={css.empty}><p>{c.limited}</p>
    {page.status==="publish" && <button type="button" onClick={()=>{setLoading(true);setReload(v=>v+1);}}>{c.reload}</button>}
    {active ? <p>{c.notice}</p> : <WordPressCompanionSetup design accountId={accountId} connection={connection} onRefresh={reloadPage} onInteractionChange={setInstall}/>}</div>;
  const caption=operation==="undo" ? c.undo : operation==="reset" ? c.reset : scope==="site" ? c.all : c.apply;
  const frameWidth=mobile?Math.min(390,previewSize.width):previewSize.width;
  const scale=zoom/100;
  return <div className={css.studio} data-folded={folded}>
    <section className={css.canvas}>
      <div className={css.strip}>
        <div className={css.switcher}>
          <button type="button" aria-pressed={!after} onClick={()=>setAfter(false)}>{t("workspaceBefore")}</button>
          <button type="button" aria-pressed={after} disabled={!pending || !valid} onClick={()=>setAfter(true)}>{t("workspaceAfter")}</button>
        </div>
        <div className={css.previewTools}>
        <button type="button" className={css.toggle} aria-label={t(folded?"wpExpand":"wpCollapse")} title={t(folded?"wpExpand":"wpCollapse")} aria-expanded={!folded} onClick={()=>setFolded(v=>!v)}>{folded?"◧":"◨"}</button>
        <div className={css.zoom} role="group" aria-label={c.zoom}>
          <button type="button" aria-label={c.zoomOut} title={c.zoomOut} disabled={zoom<=50} onClick={()=>setZoom(value=>Math.max(50,value-25))}>−</button>
          <button type="button" aria-label={c.resetZoom} title={c.resetZoom} onClick={()=>setZoom(100)}><output aria-live="polite">{zoom} %</output></button>
          <button type="button" aria-label={c.zoomIn} title={c.zoomIn} disabled={zoom>=200} onClick={()=>setZoom(value=>Math.min(200,value+25))}>+</button>
        </div>
        <div className={css.switcher}>
          <button type="button" aria-pressed={!mobile} aria-label={c.desktop} title={c.desktop} onClick={()=>setMobile(false)}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M12 17v4M7 21h10"/></svg>
          </button>
          <button type="button" aria-pressed={mobile} aria-label={t("wpMobile")} title={t("wpMobile")} onClick={()=>setMobile(true)}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 19h2"/></svg>
          </button>
        </div>
        </div>
      </div>
      <div className={css.viewport} ref={previewViewport} data-design-viewport>
        {!painted && <SiteWorkspaceLoading className={css.loading} label={t("workspaceLoading")} detail={t("workspacePreviewCurrent")}/>}
        <div className={css.pageSurface} aria-busy={!painted} style={{width:frameWidth*scale,height:previewSize.height*scale}}>
          <iframe onLoad={()=>setPainted(true)} referrerPolicy="no-referrer" sandbox="" {...{credentialless:""}} title={after?c.compare:c.original}
            data-preview-zoom={zoom} style={{width:frameWidth,height:previewSize.height,transform:`scale(${scale})`}} srcDoc={after && valid?source:theme}/>
        </div>
      </div>
      <div className={css.voiceRow}>
        <textarea disabled={locked||uncertain} maxLength={1200} aria-label={c.brief} placeholder={c.brief} value={brief} onChange={event=>setBrief(event.target.value)} rows={2}/>
        <WordPressDictation value={brief} onChange={setBrief} onBusyChange={setDictating} disabled={locked||uncertain} maxLength={1200}/>
        <button type="button" className={css.ai} onClick={()=>void submit(true)} disabled={locked||uncertain||!canGenerate || !valid}
          aria-label={busy?t("workspaceLoading"):c.ai} aria-describedby="wp-design-ai-quote">
          <span aria-hidden="true">✦</span> <span>{busy?t("workspaceLoading"):c.ai}<br/><small id="wp-design-ai-quote">{aiPrice ?? c.cost}</small></span>
        </button>
      </div>
    </section>
    <aside hidden={folded} className={css.controls} aria-label={c.title}>
      <fieldset disabled={locked || uncertain}>
        <div className={css.strip}><h3>{c.title}</h3></div>
        <div className={css.scopes} role="group" aria-label={c.scope}>
          <button type="button" aria-pressed={scope==="page"} onClick={()=>{setScope("page");if(operation!=="apply")setChoice(null);}}>{c.page}</button>
          <button type="button" aria-pressed={scope==="site"} disabled={!!active?.page.current || active?.canSite===false} onClick={()=>{setScope("site");if(operation!=="apply")setChoice(null);}}>{c.site}</button>
        </div>
        <p>{scope==="site"?c.whole:active?.page.current?c.protected:c.local}</p>
        {summary && <p className={css.summary}>{summary}</p>}
        <div className={css.cards}>{palettes.map((palette,i)=><button type="button" key={palette.ink}
          aria-pressed={sameDesign(draft,palette)} onClick={()=>setChoice(palette)} style={{background:palette.paper,color:palette.ink}}>
          <span aria-hidden="true" style={{fontFamily:designOptions.font[palette.font]}}>Aa<i style={{background:palette.accent}}/></span>
          {[c.preset1,c.preset2,c.preset3][i]}</button>)}</div>
        <div className={css.colors}>{(["paper","ink","accent"] as const).map(key=><label key={key}>
          <input type="color" value={sample[key]} onChange={e=>setChoice({...sample,[key]:e.target.value})}/>{c[key]}</label>)}</div>
        {!valid && <strong role="alert">{c.contrast}</strong>}
        <div className={css.fields}>{optionKeys.map(key=><label key={key}>{c[key]}
          <select value={sample[key]} onChange={e=>setChoice({...sample,[key]:e.target.value})}>
            {Object.keys(designOptions[key]).map(id=><option key={id} value={id}>{c[id as keyof typeof c]}</option>)}
          </select></label>)}</div>
        <p>{c.notice}</p>
        <div className={css.actions}>
          {target?.canUndo && <button type="button" onClick={()=>setChoice(null,"undo")}>{c.undo}</button>}
          {target?.current && <button type="button" onClick={()=>setChoice(null,"reset")}>{c.reset}</button>}
        </div>
      </fieldset>
      {!active && <WordPressCompanionSetup design accountId={accountId} connection={connection} onRefresh={reloadPage} onInteractionChange={setInstall}/>}
      {active && !allowed && <p>{c.forbidden}</p>}
      {error && <strong role="alert">{error}</strong>}
      {uncertain && <button type="button" disabled={locked} onClick={()=>void reloadPage()}>{c.reload}</button>}
      {notice && <p role="status" className={css.summary}>{notice}</p>}
      {pending && <div className={css.commit}>
        <button type="button" disabled={locked} onClick={()=>setChoice(null)}>{t("workspaceCancel")}</button>
        {allowed && <button type="button" className={css.apply} disabled={!after || !valid || locked || uncertain || sameDesign(effective ?? null,target?.current ?? null)} onClick={()=>void submit(false)}>{caption}</button>}
      </div>}
    </aside>
  </div>;
}
