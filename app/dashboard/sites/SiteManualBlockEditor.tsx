"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import type { SiteGeneratedCtaAction, SiteGeneratedSection } from "@/lib/sites/generationContracts";
import { SITE_LONG_FORM_SECTION_LIMITS } from "@/lib/sites/siteProjectLimits";
import css from "./SiteFullPreview.module.css";

type SectionCommand=import("@/lib/sites/siteSectionEdit").SiteSectionEdit|{colorTarget:"headingColor"|"bodyColor"|"ctaColor"|"background";shade:string};
type Props = {
  canvas?:RefObject<HTMLDivElement|null>;selector?:string|null;source?:string;
  onCommand?:(op:SectionCommand)=>Promise<boolean>;canUp?:boolean;canDown?:boolean;canAdd?:boolean;canRemove?:boolean;canColor?:boolean;
  section: SiteGeneratedSection;
  heading: string;
  longForm: boolean;
  busy: boolean;
  onDirtyChange?: (dirty:boolean)=>void;
  onSave: (fields: Pick<SiteGeneratedSection, "title" | "body" | "items" | "cta">) => Promise<boolean>;
};

const destinations = {
  contact: "creationOption_contact",
  services: "creationOption_services",
  quote: "creationOption_request_quote",
  booking: "creationOption_book",
} as const;

export default function SiteManualBlockEditor({ section, heading, longForm, busy, onSave,onDirtyChange,canvas,selector,source,onCommand,canUp,canDown,canAdd,canRemove,canColor }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const [title, setTitle] = useState(heading);
  const [body, setBody] = useState(section.body);
  const [items, setItems] = useState(section.items.join("\n"));
  const [label, setLabel] = useState(section.cta?.label ?? "");
  const [action, setAction] = useState<SiteGeneratedCtaAction>(section.cta?.action ?? "contact");
  const [status, setStatus] = useState<"working" | "error" | "saved" | null>(null);
  const lines = items.split("\n").map(line => line.trim()).filter(Boolean);
  const valid = title.length<=120 && label.length<=60 && body.length<=(longForm?SITE_LONG_FORM_SECTION_LIMITS.body:1200) && title.trim().length > 0 && lines.length <= 6 && lines.every(line => line.length <= (longForm ? SITE_LONG_FORM_SECTION_LIMITS.item : 180));
  const changed = title !== heading || body !== section.body || items !== section.items.join("\n") || label !== (section.cta?.label ?? "") || Boolean(label.trim() && action !== section.cta?.action);
  // Bind only exact text inside the selected section of our escaped renderer.
  // Never read HTML back into the project. Text, links and layout stay separate.
  const bindings=useRef(new Map<HTMLElement,{field:string;initial:string}>());
  useLayoutEffect(()=>{
    const root=canvas?.current;
    const block=root && selector ? root.querySelector<HTMLElement>(selector) : null;
    const mapped=bindings.current;
    if(!block)return;
    const norm=(s:string)=>s.trim().replace(/\s+/gu," ");
    const bind=(query:string,value:string,key:string)=>{
      if(!value.trim())return;
      const candidates=[...block.querySelectorAll<HTMLElement>(query)].filter(n=>!n.children.length && norm(n.textContent||"")===norm(value));
      if(candidates.length!==1)return;
      const node=candidates[0];
      mapped.set(node,{field:key,initial:node.textContent??""});
    };
    bind("h1,h2,h3,h4,h5,h6,summary",heading,"title");
    bind("p,.inrcy-site-body",section.body,"body");
    if(section.cta)bind("a,a span",section.cta.label,"label");
    section.items.forEach((value,i)=>bind("li,li p,li span,li strong,li h3",value,String(i)));
    function input(event:Event){
      const node=event.currentTarget as HTMLElement;
      const key=mapped.get(node)?.field, text=node.textContent??"";
      if(key==="title")setTitle(text);
      else if(key==="body")setBody(text);
      else if(key==="label")setLabel(text);
      else if(key)setItems(prev=>prev.split("\n").map((item,i)=>i===Number(key)?text.replace(/[\r\n]/gu," "):item).join("\n"));
      setStatus(null);
    }
    const blockDrop=(event:Event)=>event.preventDefault();
    for(const node of mapped.keys()){
      node.dataset.siteInline="true";
      node.setAttribute("contenteditable","plaintext-only");
      node.addEventListener("input",input);
      node.addEventListener("drop",blockDrop);
    }
    return ()=>{
      for(const [node,{initial}] of mapped){
        delete node.dataset.siteInline;node.removeAttribute("contenteditable");
        node.removeEventListener("input",input);node.removeEventListener("drop",blockDrop);
        node.textContent=initial;
      }
      mapped.clear();
    };
  },[canvas,selector,heading,section,source]);
  useLayoutEffect(()=>{
    for(const [node,{field}] of bindings.current){
      const editable = busy ? "false" : "plaintext-only";
      if (node.contentEditable !== editable) node.setAttribute("contenteditable", editable);
      const next=field==="title"?title:field==="body"?body:field==="label"?label:items.split("\n")[Number(field)]??"";
      if (node !== document.activeElement && node.textContent !== next) node.replaceChildren(next);
    }
  });
  const [change,setChange]=useState<"color"|"remove"|"add"|null>(null);
  const [newTitle,setNewTitle]=useState(""), [newBody,setNewBody]=useState("");
  const pending=changed&&status!=="saved" || change==="add"&&Boolean(newTitle.trim()||newBody.trim());
  useLayoutEffect(()=>{
    onDirtyChange?.(pending);
    return ()=>onDirtyChange?.(false);
  },[pending,onDirtyChange]);
  const [shade,setShade]=useState("#3745bd");
  const [colorTarget,setColorTarget]=useState<"headingColor"|"bodyColor"|"ctaColor"|"background">("headingColor");
  const exec=async (op:SectionCommand)=>{
    if(!onCommand || changed || busy || status==="working")return;
    setStatus("working");
    try{const saved=await onCommand(op);setStatus(saved?null:"error");if(saved){setChange(null);setNewTitle("");setNewBody("");}}
    catch{setStatus("error");}
  };
  return <fieldset className={css.manualFields} data-unsaved={pending||undefined} disabled={busy || status === "working"} onChange={() => setStatus(null)}>
    {onCommand && <div className={css.sectionTools}>
      <button type="button" disabled={changed || !canAdd} title={canAdd?t("wpAnotherBlock"):t("wpSectionLimit")} aria-pressed={change==="add"} onClick={()=>setChange(change==="add"?null:"add")}>＋ {t("wpAddBlock")}</button>
      {canColor && <button type="button" disabled={changed} aria-pressed={change==="color"} onClick={()=>setChange(change==="color"?null:"color")}>{t("wpColor")}</button>}
      <button type="button" aria-label={t("wpMoveUp")} title={t("wpMoveUp")} disabled={changed||!canUp} onClick={()=>void exec("up")}>↑</button>
      <button type="button" aria-label={t("wpMoveDown")} title={t("wpMoveDown")} disabled={changed||!canDown} onClick={()=>void exec("down")}>↓</button>
      <button type="button" disabled={changed||!canRemove} title={canRemove?t("wpRemoveBlock"):t("wpSectionMinimum")} aria-pressed={change==="remove"} onClick={()=>setChange(change==="remove"?null:"remove")}>{t("wpDelete")}</button>
    </div>}
    {!changed && change==="add" && <div className={css.sectionEditor}>
      <strong>{t("wpAnotherBlock")}</strong>
      <label>{t("wpHeading")}<input maxLength={120} value={newTitle} onChange={e=>setNewTitle(e.target.value)}/></label>
      <label>{t("wpParagraph")}<textarea rows={3} maxLength={1200} value={newBody} onChange={e=>setNewBody(e.target.value)}/></label>
      <button type="button" className={css.primary} disabled={!newTitle.trim()||!newBody.trim()} onClick={()=>void exec({title:newTitle,body:newBody})}>{t("wpAddBlock")}</button>
    </div>}
    {!changed && change==="color" && <div className={css.sectionEditor}>
      <select aria-label={t("wpColor")} value={colorTarget} onChange={e=>setColorTarget(e.target.value as typeof colorTarget)}>
        <option value="headingColor">{t("workspaceField_title")}</option><option value="bodyColor">{t("wpTextColor")}</option>
        <option value="background">{t("wpBackgroundColor")}</option>{section.cta&&<option value="ctaColor">{t("wpButton")}</option>}
      </select>
      <input type="color" aria-label={t("wpColor")} value={shade} onChange={e=>setShade(e.target.value)}/>
      <button type="button" className={css.primary} onClick={()=>void exec({colorTarget,shade})}>{t("save")}</button>
    </div>}
    {!changed && change==="remove" && <div className={css.sectionEditor}><strong>{heading}</strong><button type="button" onClick={()=>void exec("remove")}>{t("wpRemoveBlock")}</button></div>}
    <label>{t("workspaceField_title")}<input value={title} required maxLength={120} onChange={event => setTitle(event.target.value)} /></label>
    <label>{t("workspaceField_content")}<textarea aria-label={t("workspaceField_content")} rows={4} value={body} maxLength={longForm ? SITE_LONG_FORM_SECTION_LIMITS.body : 1200} onChange={event => setBody(event.target.value)} /></label>
    <details><summary>{t("siteManualItems")}</summary><textarea aria-label={t("siteManualItems")} rows={3} value={items} onChange={event => setItems(event.target.value)} aria-invalid={!valid && Boolean(title.trim())} /></details>
    <details><summary>{t("siteManualActionLabel")}</summary>
      <label>{t("siteManualActionLabel")}<input maxLength={60} value={label} onChange={event => setLabel(event.target.value)} /></label>
      <label>{t("siteManualActionLink")}<select value={action} onChange={event => setAction(event.target.value as SiteGeneratedCtaAction)}>{(Object.keys(destinations) as SiteGeneratedCtaAction[]).map(key => <option key={key} value={key}>{t(destinations[key])}</option>)}</select></label>
    </details>
    {status === "error" && <p role="alert">{t("workspaceErrorContent")}</p>}
    <button type="button" className={css.primary} disabled={!changed || !valid || status==="saved"} onClick={async () => {
      setStatus("working");
      try {
        const saved = await onSave({title:title.trim(), body, items:lines, cta:label.trim() ? {label:label.trim(),action} : null});
        setStatus(saved ? "saved" : "error");
      } catch {
        setStatus("error");
      }
    }}>{t("save")}</button>
  </fieldset>;
}
