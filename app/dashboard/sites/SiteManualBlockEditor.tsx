"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import type { SiteGeneratedCtaAction, SiteGeneratedSection } from "@/lib/sites/generationContracts";
import { SITE_LONG_FORM_SECTION_LIMITS } from "@/lib/sites/siteProjectLimits";
import { generatedAccentText } from "@/lib/sites/generatedProject";
import { readableSiteInk } from "@/lib/sites/siteEditionPalette";
import css from "./SiteFullPreview.module.css";

export type SectionColor={colorTarget:"headingColor"|"bodyColor"|"ctaColor"|"background";shade:string};
type SectionCommand=import("@/lib/sites/siteSectionEdit").SiteSectionEdit|SectionColor;
type Props = {
  design?: boolean;
  onCloseDesign?: () => void;
  canvas?:RefObject<HTMLDivElement|null>;selector?:string|null;source?:string;
  paletteText:string; previewColor:(op:SectionColor)=>string; invalidHint:string;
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
const paragraphBreak=/((?:\r?\n[\t ]*){2,})/u;

// Mirror the renderer's colour tokens without remounting the website, closing
// open disclosures or reloading media as the user drags the colour picker.
export function useSiteSurfacePreview(canvas:Props["canvas"],selector:Props["selector"],source:Props["source"],shade:string|null,text:string){
  useLayoutEffect(()=>{
    const node=selector ? canvas?.current?.querySelector<HTMLElement>(selector) : null;
    if(!node || !shade || !/^#[a-f\d]{6}$/iu.test(shade))return;
    const header=node.classList.contains("inrcy-site-header");
    const article=node.classList.contains("inrcy-article");
    const key=header?"--site-header":article?"--article":"--block";
    const local=node.getAttribute("data-local-surface");
    const previous=node.getAttribute("style");
    if(!header)node.setAttribute("data-local-surface","true");
    node.style.setProperty(key+"-bg",shade);
    node.style.setProperty(key+"-text",header?generatedAccentText(shade):readableSiteInk(shade,text));
    if(!article){
      node.style.setProperty("background","var("+key+"-bg)");
      node.style.setProperty("color","var("+key+"-text)");
    }
    return ()=>{
      if(previous===null)node.removeAttribute("style");else node.setAttribute("style",previous);
      if(local===null)node.removeAttribute("data-local-surface");else node.setAttribute("data-local-surface",local);
    };
  },[canvas,selector,source,shade,text]);
}

export default function SiteManualBlockEditor({ section, heading, longForm, busy, design,onCloseDesign,onSave,onDirtyChange,canvas,selector,source,onCommand,canUp,canDown,canAdd,canRemove,canColor,paletteText,previewColor,invalidHint }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const [title, setTitle] = useState(heading);
  const [body, setBody] = useState(section.body);
  const [items, setItems] = useState(section.items.join("\n"));
  const [label, setLabel] = useState(section.cta?.label ?? "");
  const [action, setAction] = useState<SiteGeneratedCtaAction>(section.cta?.action ?? "contact");
  const [status, setStatus] = useState<"working" | "error" | "saved" | null>(null);
  const lines = items.split("\n").map(line => line.trim()).filter(Boolean);
  const maxBody=longForm?SITE_LONG_FORM_SECTION_LIMITS.body:1200;
  const maxItem=longForm?SITE_LONG_FORM_SECTION_LIMITS.item:180;
  const invalidTitle=!title.trim()||title.length>120||Boolean(canColor&&section.type==="hero"&&/[<>\r\n\u202a-\u202e\u2066-\u2069]/u.test(title));
  const invalidItems=lines.length>6||lines.some(line=>line.length>maxItem);
  const valid=!invalidTitle && label.length<=60 && body.length<=maxBody && !invalidItems;
  const changed = title !== heading || body !== section.body || items !== section.items.join("\n") || label !== (section.cta?.label ?? "") || Boolean(label.trim() && action !== section.cta?.action);
  const [change,setChange]=useState<"color"|"remove"|"add"|null>(design?"color":null);
  const [newTitle,setNewTitle]=useState(""), [newBody,setNewBody]=useState("");
  const [colorTarget,setColorTarget]=useState<SectionColor["colorTarget"]>("headingColor");
  const [initialShade,setInitialShade]=useState("#3745bd"), [shade,setShade]=useState("#3745bd");
  const colorChanged=change==="color" && shade!==initialShade;
  const pending=status!=="saved" && (changed || colorChanged || change==="add"&&Boolean(newTitle||newBody));
  useSiteSurfacePreview(canvas,selector,source,colorChanged && colorTarget==="background" ? shade : null,paletteText);
  const chooseColor=(target:SectionColor["colorTarget"])=>{
    const block=selector?canvas?.current?.querySelector(selector):null;
    const node=target==="background"?block:block?.querySelector(target==="headingColor"?"h2,h1":target==="bodyColor"?"p:not(.inrcy-site-kicker)":".inrcy-site-cta,.inrcy-decision-link");
    const style=node && getComputedStyle(node);
    const rgb=style && (target==="background"||target==="ctaColor"?style.backgroundColor:style.color).match(/^rgb\((\d+), (\d+), (\d+)\)$/u);
    const current=section.presentation?.[target]??(rgb?"#"+rgb.slice(1).map(s=>Number(s).toString(16).padStart(2,"0")).join(""):"#3745bd");
    setColorTarget(target);setShade(current.toLowerCase());setInitialShade(current.toLowerCase());
  };
  const initialDesign=useRef(design);
  useLayoutEffect(()=>{
    if(!initialDesign.current)return;
    initialDesign.current=false;
    chooseColor("headingColor");
  });
  const reset=()=>{
    if(design)onCloseDesign?.();
    setChange(null);setStatus(null);setNewTitle("");setNewBody("");
    setTitle(heading);setBody(section.body);setItems(section.items.join("\n"));
    setLabel(section.cta?.label??"");setAction(section.cta?.action??"contact");
  };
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
      if(candidates.length!==1||mapped.has(candidates[0]))return;
      const node=candidates[0];
      mapped.set(node,{field:key,initial:node.textContent??""});
    };
    bind("h1,h2,h3,h4,h5,h6,summary",heading,"title");
    const bodyParts=section.body.split(paragraphBreak);
    // Long form layouts split the body across multiple containers. Only bind
    // a paragraph when its source and rendered node are both unambiguous.
    const bodyQuery="p:not(.inrcy-site-kicker,li p),.inrcy-site-body";
    if(bodyParts.length===1)bind(bodyQuery,section.body,"body");
    else bodyParts.forEach((value,i)=>{
      if(i%2===0 && bodyParts.filter(part=>norm(part)===norm(value)).length===1)bind(bodyQuery,value,"body:"+i);
    });
    let ctaText:HTMLElement|undefined;
    if(section.cta){
      // CTA labels often sit alongside an SVG arrow. Isolate only the label,
      // leaving the link, its destination and the decorative SVG untouched.
      const links=[...block.querySelectorAll("a.inrcy-site-cta,a.inrcy-decision-link")].filter(a=>norm(a.textContent??"")===norm(section.cta!.label));
      const labelNode=links.length===1 && links[0].firstChild;
      if(labelNode && labelNode.nodeType===Node.TEXT_NODE && norm(labelNode.textContent??"")===norm(section.cta.label)){
        ctaText=document.createElement("span");
        labelNode.replaceWith(ctaText);ctaText.append(labelNode);
      }
      bind("a,a span",section.cta.label,"label");
    }
    section.items.forEach((value,i)=>{
      if(section.items.filter(item=>norm(item)===norm(value)).length===1)bind("li,li p,li span,li strong,li h3",value,String(i));
    });
    function input(event:Event){
      const node=event.currentTarget as HTMLElement;
      const key=mapped.get(node)?.field, text=node.textContent??"";
      if(key==="title")setTitle(text);
      else if(key==="body")setBody(text);
      else if(key?.startsWith("body:")){
        const index=Number(key.slice(5));
        setBody(previous=>{
          const parts=previous.split(paragraphBreak);
          if(parts.length!==bodyParts.length)return previous;
          parts[index]=text.replace(/(?:\r?\n[\t ]*){2,}/gu,"\n");
          return parts.join("");
        });
      }
      else if(key==="label")setLabel(text);
      else if(key)setItems(prev=>prev.split("\n").map((item,i)=>i===Number(key)?text.replace(/[\r\n]/gu," "):item).join("\n"));
      setStatus(null);
    }
    const blockDrop=(event:Event)=>event.preventDefault();
    const oneLine=(event:Event)=>{
      if(["insertParagraph","insertLineBreak"].includes((event as InputEvent).inputType))event.preventDefault();
    };
    for(const [node,{field}] of mapped){
      node.dataset.siteInline="true";
      node.setAttribute("contenteditable","plaintext-only");
      node.addEventListener("input",input);
      node.addEventListener("drop",blockDrop);
      if(!field.startsWith("body"))node.addEventListener("beforeinput",oneLine);
    }
    return ()=>{
      for(const [node,{initial}] of mapped){
        delete node.dataset.siteInline;node.removeAttribute("contenteditable");
        node.removeEventListener("input",input);node.removeEventListener("drop",blockDrop);node.removeEventListener("beforeinput",oneLine);
        node.textContent=initial;
      }
      mapped.clear();
      if(ctaText)ctaText.replaceWith(...ctaText.childNodes);
    };
  },[canvas,selector,heading,section,source]);
  useLayoutEffect(()=>{
    const paragraphs=body.split(paragraphBreak);
    const originalParts=section.body.split(paragraphBreak);
    const sameStructure=paragraphs.length===originalParts.length;
    const fullBody=[...bindings.current.values()].filter(item=>item.field.startsWith("body:")).length===(originalParts.length+1)/2;
    for(const [node,{field}] of bindings.current){
      const paragraph=field.startsWith("body:")?Number(field.slice(5)):null;
      const editable = busy || change || status==="working" || paragraph!==null&&!sameStructure ? "false" : "plaintext-only";
      if (node.contentEditable !== editable) node.setAttribute("contenteditable", editable);
      const next=field==="title"?title:field==="body"?body:field==="label"?label:
        paragraph===null?items.split("\n")[Number(field)]??"":
        sameStructure?paragraphs[paragraph]:fullBody?(paragraph===0?body:""):originalParts[paragraph];
      if (node !== document.activeElement && node.textContent !== next) node.replaceChildren(next);
    }
  });
  useLayoutEffect(()=>{
    onDirtyChange?.(pending);
    return ()=>onDirtyChange?.(false);
  },[pending,onDirtyChange]);
  const exec=async (op:SectionCommand)=>{
    if(!onCommand || changed || busy || status==="working")return;
    setStatus("working");
    try{const saved=await onCommand(op);setStatus(saved?null:"error");if(saved){if(design)onCloseDesign?.();setChange(null);setNewTitle("");setNewBody("");}}
    catch{setStatus("error");}
  };
  return <fieldset className={css.manualFields} data-unsaved={pending||undefined} disabled={busy || status === "working"} onChange={() => setStatus(null)}>
    {onCommand && !change && <div className={css.sectionTools}>
      <button type="button" disabled={changed || !canAdd} title={canAdd?t("wpAnotherBlock"):t("wpSectionLimit")} onClick={()=>setChange("add")}>＋ {t("wpAddBlock")}</button>
      {canColor && <button type="button" disabled={changed} onClick={()=>{chooseColor("headingColor");setChange("color");}}>{t("wpColor")}</button>}
      <button type="button" aria-label={t("wpMoveUp")} title={t("wpMoveUp")} disabled={changed||!canUp} onClick={()=>void exec("up")}>↑</button>
      <button type="button" aria-label={t("wpMoveDown")} title={t("wpMoveDown")} disabled={changed||!canDown} onClick={()=>void exec("down")}>↓</button>
      <button type="button" disabled={changed||!canRemove} title={canRemove?t("wpRemoveBlock"):t("wpSectionMinimum")} onClick={()=>setChange("remove")}>{t("wpDelete")}</button>
    </div>}
    {!changed && change==="add" && <div className={css.sectionEditor}>
      <strong>{t("wpAnotherBlock")}</strong>
      <label>{t("wpHeading")}<input maxLength={120} value={newTitle} onChange={e=>setNewTitle(e.target.value)}/></label>
      <label>{t("wpParagraph")}<textarea rows={3} maxLength={1200} value={newBody} onChange={e=>setNewBody(e.target.value)}/></label>
      <button type="button" className={css.primary} disabled={!newTitle.trim()||!newBody.trim()} onClick={()=>void exec({title:newTitle,body:newBody})}>{t("wpAddBlock")}</button>
    </div>}
    {!changed && change==="color" && <div className={css.sectionEditor}>
      {colorChanged && colorTarget!=="background" && <style>{previewColor({colorTarget,shade})}</style>}
      <select aria-label={t("wpColor")} disabled={colorChanged} value={colorTarget} onChange={e=>chooseColor(e.target.value as typeof colorTarget)}>
        <option value="headingColor">{t("workspaceField_title")}</option><option value="bodyColor">{t("wpTextColor")}</option>
        <option value="background">{t("wpBackgroundColor")}</option>{section.cta&&<option value="ctaColor">{t("wpButton")}</option>}
      </select>
      <div className={css.shadeField}><input type="color" aria-label={t("wpColor")} value={shade} onChange={e=>setShade(e.target.value)}/><output>{shade}</output></div>
      <button type="button" className={css.primary} disabled={!colorChanged} onClick={()=>void exec({colorTarget,shade})}>{t("save")}</button>
    </div>}
    {!changed && change==="remove" && <div className={css.sectionEditor}><strong>{heading}</strong><button type="button" onClick={()=>void exec("remove")}>{t("wpRemoveBlock")}</button></div>}
    {!change && <>
    <label>{t("workspaceField_title")}<input value={title} aria-invalid={invalidTitle} required maxLength={120} onChange={event => setTitle(event.target.value)} /></label>
    <label>{t("workspaceField_content")}<textarea aria-label={t("workspaceField_content")} aria-invalid={body.length>maxBody} rows={4} value={body} maxLength={maxBody} onChange={event => setBody(event.target.value)} /></label>
    <details><summary>{t("siteManualItems")}</summary><textarea data-native-paste aria-label={t("siteManualItems")} rows={3} value={items} onChange={event => setItems(event.target.value)} aria-invalid={invalidItems} /></details>
    <details><summary>{t("siteManualActionLabel")}</summary>
      <label>{t("siteManualActionLabel")}<input maxLength={60} value={label} aria-invalid={label.length>60} onChange={event => setLabel(event.target.value)} /></label>
      <label>{t("siteManualActionLink")}<select value={action} onChange={event => setAction(event.target.value as SiteGeneratedCtaAction)}>{(Object.keys(destinations) as SiteGeneratedCtaAction[]).map(key => <option key={key} value={key}>{t(destinations[key])}</option>)}</select></label>
    </details>
    </>}
    {status === "error" && <p role="alert">{t("creationSaveError")}</p>}
    <div className={css.manualActions}>
    {!valid && !change && <small role="alert">{invalidTitle?t("workspaceField_title")+" · "+title.length+"/120":body.length>maxBody?t("workspaceField_content")+" · "+body.length+"/"+maxBody:label.length>60?t("siteManualActionLabel")+" · "+label.length+"/60":t("siteManualItems")+" · "+(lines.length>6?lines.length+"/6":Math.max(...lines.map(line=>line.length))+"/"+maxItem)}. {invalidHint}</small>}
    {(pending||change) && <button type="button" onClick={reset}>{t("workspaceCancel")}</button>}
    {!change && <button type="button" className={css.primary} disabled={!changed || !valid || status==="saved"} onClick={async () => {
      setStatus("working");
      try {
        const saved = await onSave({title:title.trim(), body, items:lines, cta:label.trim() ? {label:label.trim(),action} : null});
        setStatus(saved ? "saved" : "error");
      } catch {
        setStatus("error");
      }
    }}>{t("save")}</button>}
    </div>
  </fieldset>;
}
