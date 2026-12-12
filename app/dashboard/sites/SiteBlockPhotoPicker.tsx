"use client";
import {useEffect,useState} from "react";
import {useTranslations} from "next-intl";
import type {SiteGeneratedImage} from "@/lib/sites/generationContracts";
import type {SiteMediaLibraryResult} from "@/lib/sites/mediaContracts";
import css from "./SiteFullPreview.module.css";

export type BlockPhotoChoice = {kind:"project"|"library";id:string;alt:string}|{kind:"remove"};
export type ReadBlockLibrary = (offset:number,signal:AbortSignal)=>Promise<SiteMediaLibraryResult>;
export default function SiteBlockPhotoPicker({photos,onChoose,readLibrary,busy,choice}:{
  photos:SiteGeneratedImage[];onChoose:(photo:BlockPhotoChoice|null)=>void;readLibrary:ReadBlockLibrary;busy:boolean;choice:BlockPhotoChoice|null;
}){
  const t=useTranslations("dashboard.siteWorkspace");
  const [offset,setOffset]=useState<number|null>(null),[result,setResult]=useState<SiteMediaLibraryResult|null>(null),[error,setError]=useState(false);
  useEffect(()=>{
    setResult(null);setError(false);if(offset===null)return;
    const abort=new AbortController();
    void readLibrary(offset,abort.signal).then(data=>{if(!abort.signal.aborted)setResult(data);},()=>{if(!abort.signal.aborted)setError(true);});
    return ()=>abort.abort();
  },[offset,readLibrary]);
  return <div className={css.photoPicker}>
    <label htmlFor="quick-site-block-photo">{t("blockPhotoSelect")}</label>
    <select id="quick-site-block-photo" disabled={busy} value={choice?.kind==="project"?choice.id:choice?.kind==="remove"?"remove":choice?.kind==="library"?"library":""}
      onChange={event=>{const value=event.target.value,photo=photos.find(item=>item.id===value);onChoose(value==="remove"?{kind:"remove"}:photo?{kind:"project",id:photo.id,alt:photo.alt}:null);}}>
      <option value="">{t("blockPhotoSelect")}</option><option value="remove">{t("blockPhotoRemove")}</option>
      {photos.map(photo=><option key={photo.id} value={photo.id}>{photo.alt}</option>)}
      {choice?.kind==="library"?<option value="library">{choice.alt}</option>:null}
    </select>
    <button type="button" disabled={busy} aria-expanded={offset!==null} onClick={()=>setOffset(offset===null?0:null)}>{t(offset===null?"imagesLibrary":"mediaSimpleHideLibrary")}</button>
    {offset!==null?<div className={css.blockLibrary}>
      {result?.items.filter(item=>item.kind==="image").map(item=><button type="button" disabled={busy} key={item.id} aria-label={t("imagesUseNamed",{name:item.title||t("imagesPhoto")})}
        onClick={()=>{onChoose({kind:"library",id:item.id,alt:item.title||t("imagesPhoto")});setOffset(null);}}><img src={item.previewUrl} width={78} height={54} alt=""/><span>{item.title||t("imagesPhoto")}</span></button>)}
      <span role="status">{error?t("mediaSimpleError"):!result?t("mediaSimpleWorking"):!result.items.some(item=>item.kind==="image")?t("imagesLibraryEmpty"):""}</span>
      <nav aria-label={t("imagesLibraryPages")}><button type="button" disabled={busy||offset===0||!result} onClick={()=>setOffset(Math.max(0,offset-4))}>{t("imagesPrevious")}</button>
        <button type="button" disabled={busy||result?.nextOffset==null} onClick={()=>setOffset(result?.nextOffset??offset)}>{t("imagesNext")}</button></nav>
    </div>:null}
  </div>;
}
