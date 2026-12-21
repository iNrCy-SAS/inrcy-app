"use client";

import {useEffect,useRef,useState} from "react";
import {useLocale,useTranslations} from "next-intl";
import {confirmInrcy} from "@/lib/inrcyDialog";
import {parseWidgetStyle,styleWidgetId,supportsWidgetFont,widgetFonts,type WidgetStyle} from "@/lib/sites/wordpressWidgetStyle";
import {appearanceCommand,appearanceFields} from "@/lib/sites/wordpressAppearanceIntent";
import {contrast,designOptions} from "@/lib/sites/wordpressDesign";
import {designCopy} from "./wordPressDesignCopy";
import type {SiteWordPressDocument} from "@/lib/sites/workspaceContracts";
import {requestWordPressJson} from "./wordPressReads";
import type {TextPart} from "./wordPressText";
import {siteConnectionErrorKey,siteRequestErrorCode,SiteConnectionRequestError} from "./siteConnectionClient";
import css from "./WordPressManagement.module.css";

const gaps=[0,8,16,24,32,48,64];
export type BlockSpace={widget:string;gap?:number;source?:"ai"|"local";appearance?:boolean;style?:WidgetStyle|null;before?:boolean;settingsRevision?:string};
export type SpacingPreview={page:number;companion?:string;keys:string[];values?:Record<string,number>;styles?:Record<string,WidgetStyle>;widget?:string;gap?:number;style?:WidgetStyle|null};
export type LayoutReport={widget?:string;gap?:number;current:"missing"|"ok"|"overlap";collisions:string[]};
export type SpaceSuggestion={accountId:string;widget:string;settingsRevision:string;gap:number};
export type LookSuggestion={accountId:string;widget:string;settingsRevision:string;style:WidgetStyle};
export function spacingWidget(part?:TextPart,companion?:string){
  return styleWidgetId(part?.elementorKey??"",companion,part?.widgetType);
}
export function spacingBlocks(parts:TextPart[],companion?:string){
  const blocks=new Map<string,{index:number;text:string;fields:Map<string,string>}>();
  parts.forEach((part,index)=>{
    const widget=spacingWidget(part,companion);
    if(!widget)return;
    const block=blocks.get(widget)??{index,text:"",fields:new Map<string,string>()};
    const field=part.elementorKey!.split(":")[1];
    block.fields.set(field,[block.fields.get(field),part.text].filter(Boolean).join(" "));
    block.text=[block.text,part.text].filter(Boolean).join(" ");
    blocks.set(widget,block);
  });
  return blocks;
}

const normalize=(value:string)=>value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
// A global appearance is never inferred from the presence of a selected
// paragraph alone. Require a site-wide direction before offering site scope.
export function visualRequest(instruction:string,selected:boolean){
  const command=appearanceCommand(instruction);
  const mentionsStyle=appearanceFields(instruction).length>0;
  const text=/\b(?:reecri\w*|reformul\w*|redig\w*|tradui\w*|raccourci\w*|enrichi\w*|orthographe|grammaire|remplace le (?:mot|texte|titre) .{0,30}par|rewrite|rephrase|translate|redacta|umschreiben|traduc\w*)\b/u.test(command);
  const theme=/\b(?:themes?|charte graphique|direction artistique|identite visuelle|ambiance|palette|design|relook\w*|refonte visuelle|look|habillage|style (?:du site|de (?:cette|la) page)|apparence|typographie|polices?|modernis\w*|dark mode|mode (?:clair|sombre)|tema|thema|estilo|farbpalette)\b|主题|ธีม/u.test(command);
  const site=/\b(?:tout (?:mon |le |ce )?site|(?:du|sur le|sur mon|pour le|de mon|de ce|mon|le) site|toutes (?:mes|les) pages|site entier|site[- ]wide|whole site|entire site|all pages|todo el sitio|tutto il sito|ganze website|gesamte website)\b|全站/u.test(command);
  const page=/\b(?:cette page|de la page|la page|this page|page background|toutes les sections|les sections|all sections)\b/u.test(command);
  const single=/\b(?:ce|cet|cette|un|une|le|la|this|the) (?:titre|texte|bloc|paragraphe|heading|paragraph|block|bouton|button|liste|list|temoignage|testimonial|alerte|appel a l action|encadre|widget)\b/u.test(command)
    || (selected || /["“«「]/u.test(instruction)) && /\b(?:police|typographie)\b/u.test(command) && !/\b(?:theme|titres|textes|blocs|paragraphes|boutons|sections)\b/u.test(command);
  const broad=theme || mentionsStyle || /\b(?:espacement|espacer|spacing|aer[er]\w*|espace|rythme)\b/u.test(command);
  const design=!text && broad && (site || (page&&!single) || (theme&&!single) || (!selected && /\b(?:(?:les|des|mes) (?:boutons|titres|sections)|all buttons|all headings)\b/u.test(command)));
  return {design:design?(site?"site" as const:"page" as const):null,appearance:!text && mentionsStyle && !design,text};
}
// Route layout instructions separately from paid text rewriting. The quote
// may refer to a different widget than the one the user happened to click.
export function spacingIntent(instruction:string,blocks:ReturnType<typeof spacingBlocks>,selected:string|undefined,collisions:string[],appearance=false){
  const quotes=[...instruction.matchAll(/["“«「]([^"”»」]+)["”»」]/gu)].map(match=>normalize(match[1]));
  const command=normalize(instruction.replace(/["“«「][^"”»」]+["”»」]/gu," "));
  const overlap=/\b(?:chevauch\w*|superpos\w*|empiet\w*|passe\w* (?:au |par )?dessus|se recouvr\w*|trop (?:haut|bas|pres|serre|colle)\w*|overlap\w*|superpon\w*|solap\w*|sovrapp\w*|sobrepo\w*|uberlapp\w*|ortus\w*)\b|重叠|ซ้อนทับ/u.test(command);
  if(!appearance && !overlap && !/\b(?:remont(?:e|ez|er|es)|espac(?:ez|er|ement\w*)|espace (?:un peu |davantage |sous |entre |apres |avant |le |les |ce |ces )|aere[rz]? |decal\w* (?:le |ce )?titre|marge\w*|spacing|margin|move (?:it |the title )?up|abstand|spaziatura|espaciado)\b/u.test(command))return null;
  const ids=[...blocks.keys()];
  // Match a quoted label within one field, never across adjacent list rows.
  const contains=(id:string,quote:string)=>[...blocks.get(id)!.fields.values()].some(text=>(" "+normalize(text)+" ").includes(" "+quote+" "));
  const matches=quotes.length?ids.filter(id=>quotes.some(quote=>contains(id,quote))):[];
  const collision=!appearance && overlap && collisions.length===1 && blocks.has(collisions[0]) ? collisions[0] : undefined;
  const widget=quotes.length ? (matches.length===1 && quotes.every(quote=>quote.length>=5 && contains(matches[0],quote))?matches[0]:undefined)
    :collision && (!selected || ids.indexOf(selected)===ids.indexOf(collision)+1)?collision:selected;
  const size=Number(/(?:^|\s)(\d{1,3})\s*px\b/u.exec(command)?.[1]);
  return {widget,quoted:quotes.length>0,gap:gaps.includes(size)&&size>0?size:16,appearance};
}

type Settings={version:1;revision:string;values:Record<string,number|WidgetStyle>;canUndo:boolean};
type Props={
  accountId:string;context:{connectionId:string;connectionVersion:number};page:SiteWordPressDocument;
  block:BlockSpace;label:string;report?:LayoutReport;busy:boolean;
  onClose:()=>void;onBusy:(busy:boolean)=>void;onCompanion:()=>void;
  onDraft:(draft:BlockSpace)=>void;onVerified:(values:Settings["values"],appearance:boolean)=>void;
};
type Response={ok:true;accountId:string;documentRevision?:string;spacing?:Settings;appearance?:Settings};
function checked(result:Response,accountId:string,appearance:boolean){
  const state=appearance?result.appearance:result.spacing;
  if(result.accountId!==accountId||state?.version!==1||!/^[a-f0-9]{64}$/u.test(state.revision)
    ||typeof state.canUndo!=="boolean"||!state.values||Array.isArray(state.values)||typeof state.values!=="object"||Object.keys(state.values).length>100
    ||Object.entries(state.values).some(([id,value])=>!/^[A-Za-z0-9_-]{1,64}$/u.test(id)||Object.hasOwn(Object.prototype,id)
      || (appearance?!parseWidgetStyle(value):typeof value!=="number"||!gaps.includes(value)||!value)))
    throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return state;
}
export function sameWidgetStyle(a:unknown,b:unknown){
  const left=parseWidgetStyle(a),right=parseWidgetStyle(b);
  return (["color","background","fontSize","align","lineHeight","font"] as const).every(k=>left?.[k]===right?.[k]);
}
function AppearanceControls({style,change,disabled,fonts}:{style:WidgetStyle|null;change:(style:WidgetStyle|null)=>void;disabled:boolean;fonts:boolean}){
  const t=useTranslations("dashboard.siteWorkspace"),copy=designCopy(useLocale());
  const set=(key:keyof WidgetStyle,value?:string|number)=>{
    const next={...style};
    if(value===undefined)delete next[key];
    else Object.assign(next,{[key]:value});
    change(parseWidgetStyle(next));
  };
  return <fieldset className={css.appearance} disabled={disabled}>
    {(["color","background"] as const).map(key=><div key={key}>
      <label>{t(key==="color"?"wpTextColor":"wpBackgroundColor")}
        <input type="color" value={style?.[key]??(key==="color"?"#16233a":"#ffffff")} onChange={event=>set(key,event.currentTarget.value)}/>
      </label>
      <button type="button" disabled={!style?.[key]} onClick={()=>set(key)} title={t("wpSpaceReset")}>{style?.[key]??t("wpSpaceReset")}{style?.[key]&&" ×"}</button>
    </div>)}
    {fonts && <label>{t("wpLookFont")}
      <select value={style?.font??""} onChange={event=>set("font",event.currentTarget.value||undefined)}>
        <option value="">{t("wpSpaceReset")}</option>
        {widgetFonts.map(font=><option key={font} value={font} style={{fontFamily:designOptions.font[font]}}>{copy[font]}</option>)}
      </select>
    </label>}
    {(["fontSize","lineHeight"] as const).map(key=>{
      const size=key==="fontSize",min=size?12:100,max=size?96:220;
      return <label key={key}>{t(size?"wpLookSize":"wpLookLine")}
        <select value={style?.[key]??""} onChange={event=>set(key,event.target.value?Number(event.target.value):undefined)}>
          <option value="">{t("wpSpaceReset")}</option>
          {Array.from({length:max-min+1},(_,i)=><option key={i} value={min+i}>{min+i}{size?" px":" %"}</option>)}
        </select>
      </label>;
    })}
    <label>{t("wpLookAlign")}
      <select value={style?.align??""} onChange={e=>set("align",e.target.value||undefined)}>
        <option value="">{t("wpSpaceReset")}</option>
        <option value="left">{t("wpLookLeft")}</option><option value="center">{t("wpLookCenter")}</option><option value="right">{t("wpLookRight")}</option>
      </select>
    </label>
    <button type="button" disabled={!style} onClick={()=>change(null)}>{t("wpSpaceReset")}</button>
  </fieldset>;
}

export default function SpacingPanel({accountId,context,page,block,label,report,busy,onClose,onBusy,onCompanion,onDraft,onVerified}:Props){
  const t=useTranslations("dashboard.siteWorkspace"),copy=designCopy(useLocale());
  const [state,setState]=useState<Settings|null>(null);
  const [requestError,setError]=useState("");
  const stale=!!state && block.source==="ai" && block.settingsRevision!==state.revision;
  const error=stale?"SITE_CONTENT_CHANGED":requestError;
  const [attempt,setAttempt]=useState(0);
  const [done,setDone]=useState(false);
  const lock=useRef(false),active=useRef<AbortController|null>(null);
  const {kind,id,siteCompanion,revision}=page;
  const fonts=supportsWidgetFont(siteCompanion);
  const {widget,appearance=false}=block;
  const endpoint="/api/sites/wordpress/"+(appearance?"appearance":"spacing");
  const original=state?.values[widget];
  const gap=block.gap??(typeof original==="number"?original:0);
  const style=block.style===undefined?parseWidgetStyle(original):block.style;
  const lowContrast=!!(style?.color && style.background && contrast(style.color,style.background)<4.5);
  const status=report?.widget===widget && !block.before && report.gap===block.gap ? report.current : null;
  const title=t(appearance?"wpLook":"wpSpaceAfter");
  const preview=t(appearance?"wpLookPreview":"wpSpacePreview");
  useEffect(()=>{
    const request=new AbortController();
    active.current=request;
    setError("");setState(null);setDone(false);
    if(siteCompanion){
      const params=new URLSearchParams({connectionId:context.connectionId,connectionVersion:String(context.connectionVersion),kind,id:String(id)});
      void Promise.resolve().then(async()=>{
        if(request.signal.aborted)return;
        const result=await requestWordPressJson<Response>(endpoint+"?"+params,accountId,request.signal);
        if(request.signal.aborted)return;
        if(result.documentRevision!==revision)throw new SiteConnectionRequestError("SITE_CONTENT_CHANGED");
        const next=checked(result,accountId,appearance);
        setState(next);onVerified(next.values,appearance);
      }).catch(failure=>{if(!request.signal.aborted)setError(siteRequestErrorCode(failure));});
    }
    return ()=>request.abort();
  },[accountId,context,kind,id,revision,siteCompanion,widget,attempt,onVerified,appearance,endpoint]);

  const change=(value:number|WidgetStyle|null)=>{
    setDone(false);
    onDraft(typeof value==="number"?{widget,gap:value}:{widget,appearance:true,style:value});
  };
  const changed=appearance?!sameWidgetStyle(original,style):gap!==(original??0);
  const allowed=!!state && !busy && !error && changed && !lowContrast && (!style?.font || fonts) && status!==null && status!=="missing"
    && (status!=="overlap"||(appearance?!style:gap===0));
  const save=async(undo=false)=>{
    const request=active.current;
    if(lock.current||!request||request.signal.aborted||busy||error||!state||(undo?!state.canUndo:!allowed))return;
    lock.current=true;onBusy(true);
    try{
      const confirm=await confirmInrcy({title:undo?t("wpSpaceUndo"):title,
        message:t(appearance?(undo?"wpLookUndo":"wpLookSave"):(undo?"wpSpaceUndoConfirm":"wpSpaceConfirm"))+" "+page.siteUrl+" · "+page.title.rendered.slice(0,100)
          +(undo?"":" · "+label.slice(0,140)+(appearance?"":" · "+(gap?gap+" px":t("wpSpaceReset")))),
        confirmLabel:t(undo?"workspaceRestore":"wpSpaceSave"),cancelLabel:t("workspaceCancel"),variant:"warning"});
      if(!confirm||request.signal.aborted)return;
      const result=await requestWordPressJson<Response>(endpoint,accountId,request.signal,"POST",{
        ...context,kind,id,revision:state.revision,confirm:true,...(undo?{undo:true}:appearance?{widget,style}:{widget,gap})
      });
      if(request.signal.aborted)return;
      const next=checked(result,accountId,appearance);
      if(next.revision===state.revision || (!undo && (appearance?!sameWidgetStyle(next.values[widget],style):(next.values[widget]??0)!==gap)))
        throw new SiteConnectionRequestError("SITE_RECONCILIATION_REQUIRED");
      setState(next);onVerified(next.values,appearance);onDraft({widget,appearance});setDone(true);
    }catch(failure){
      if(!request.signal.aborted){
        const code=siteRequestErrorCode(failure);
        setError(["SITE_INVALID_RESPONSE","SITE_REQUEST_FAILED","SITE_TIMEOUT"].includes(code)?"SITE_RECONCILIATION_REQUIRED":code);
      }
    }finally{
      lock.current=false;
      if(!request.signal.aborted)onBusy(false);
    }
  };
  return <section className={css.spacing} aria-label={preview} data-wordpress-spacing={appearance?"appearance":"spacing"} data-check={status}>
    <strong>{title}</strong>
    {!done && block.source && <small>{t(block.source==="ai"?(appearance?"wpLookAi":"wpSpaceAi"):"wpSpaceLocal")}</small>}
    <p>{label.slice(0,190)}{label.length>190?"…":""}</p>
    {changed && <div>
      <button type="button" disabled={busy} aria-pressed={!!block.before} onClick={()=>onDraft({...block,before:true})}>{t("workspaceBefore")}</button>
      <button type="button" disabled={busy} aria-pressed={!block.before} onClick={()=>onDraft({...block,before:false})}>{t("workspaceAfter")}</button>
    </div>}
    {appearance?<AppearanceControls style={style} fonts={fonts} change={change} disabled={busy || stale || !!siteCompanion&&!state}/>:
      <div role="group" aria-label={title}>
        {gaps.map(size=><button type="button" key={size} disabled={busy || !!siteCompanion&&(!state || !!error)} aria-pressed={gap===size} onClick={()=>change(size)}>
          {size?size+" px":t("wpSpaceReset")}
        </button>)}
      </div>}
    {lowContrast&&<small role="alert">{copy.contrast}</small>}
    {status==="missing" ? <small role="alert">{t("wpSpaceMissing")}</small>
      :status==="overlap"?<><small role="alert">{t("wpSpaceOverlap")}</small>
        {!appearance && gap<64&&<button type="button" disabled={busy || !!siteCompanion&&(!state || !!error)} onClick={()=>change(gaps.find(size=>size>gap && size>=16)??64)}>{t("wpSpaceFix")}</button>}</>
      :done?<small role="status">{t(appearance?"wpLookApplied":"wpSpaceApplied")}</small>:<small role="status">{preview}</small>}
    {appearance && siteCompanion && !fonts && <button type="button" onClick={onCompanion} aria-haspopup="dialog">
      {t("wpLookFont")} · iNrCy Site Companion 1.2.0
    </button>}
    {!siteCompanion?<><small>{t(appearance?"wpLookUpdate":"wpSpaceUpdate")}</small>
      <button type="button" onClick={onCompanion} aria-haspopup="dialog">iNrCy Site Companion · 1.3.0</button></>
      :error?<><small role="alert">{t(error==="SITE_RECONCILIATION_REQUIRED"?(appearance?"wpLookVerify":"wpSpaceVerify"):error==="SITE_CONTENT_UNSUPPORTED"?"wpSpaceMissing":siteConnectionErrorKey(error))}</small>
        {!stale&&<button type="button" onClick={()=>setAttempt(value=>value+1)}>{t("connectionRetry")}</button>}</>
      :!state?<small role="status">{t("workspaceLoading")}</small>
      :<>
        <button type="button" disabled={!allowed} className={css.ctaButton} onClick={()=>void save()}>{t("wpSpaceSave")}</button>
        {state.canUndo&&<button type="button" disabled={busy} onClick={()=>void save(true)}>{t("wpSpaceUndo")}</button>}
      </>}
    <button type="button" disabled={busy} onClick={onClose}>{t(done?"workspaceBack":"workspaceCancel")}</button>
  </section>;
}
