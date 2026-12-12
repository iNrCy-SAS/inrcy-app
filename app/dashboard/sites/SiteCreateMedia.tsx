"use client";
import {useEffect,useId,useRef,useState} from "react";
import {useTranslations} from "next-intl";
import type {SiteCreateMediaSelection,SiteCreateMediaContext} from "./siteCreateMediaClient";
import {defaultSiteMediaAlt,fetchSiteCreateMediaLibrary,selectSiteCreateMedia,siteLibraryPhotoAlt,uploadSiteCreateMedia} from "./siteCreateMediaClient";
import type {SiteMediaLibraryResult,SiteMediaLibraryItem} from "@/lib/sites/mediaContracts";
import {SiteImagesRequestError} from "./siteImagesClient";
import css from "./SiteCreateMedia.module.css";

export type SiteCreateMediaProps={accountId:string;enabled:boolean;selected:SiteCreateMediaSelection;onChange:(selection:SiteCreateMediaSelection)=>void;onBusyChange:(busy:boolean)=>void;businessContext?:SiteCreateMediaContext;
 reviewPhotos?:SiteCreateMediaSelection["images"]};
export default function SiteCreateMedia({accountId,enabled,selected,onChange,onBusyChange,businessContext,reviewPhotos}:SiteCreateMediaProps){
 const t=useTranslations("dashboard.siteWorkspace"),id=useId(),input=useRef<HTMLInputElement>(null),alive=useRef(true),controller=useRef<AbortController|null>(null),working=useRef(false);
 const[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[drag,setDrag]=useState(false),[library,setLibrary]=useState<SiteMediaLibraryResult|null>(null),[offset,setOffset]=useState(0),[edit,setEdit]=useState<{id:string;alt:string}|null>(null);
 const[page,setPage]=useState(0),[capacity,setCapacity]=useState(8),[progress,setProgress]=useState({done:0,total:0});
 const panel=useRef<HTMLElement>(null);
 const touch=useRef<{x:number;y:number}|null>(null),swiped=useRef(false),latest=useRef({accountId,selected,onChange,onBusyChange});latest.current={accountId,selected,onChange,onBusyChange};
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;controller.current?.abort();latest.current.onBusyChange(false);};},[]);
 useEffect(()=>{latest.current.onBusyChange(busy);},[busy]);
 useEffect(()=>{controller.current?.abort();working.current=false;setBusy(false);setError(null);setLibrary(null);setEdit(null);setPage(0);},[accountId]);
 useEffect(()=>{
  const element=panel.current;if(!element)return;
  const observer=new ResizeObserver(([entry])=>setCapacity(entry.contentRect.width<660?4:8));
  observer.observe(element);return()=>observer.disconnect();
 },[]);
 const change=(next:SiteCreateMediaSelection)=>{latest.current.selected=next;latest.current.onChange(next);};
 const message=(cause:unknown)=>cause instanceof SiteImagesRequestError&&/TOO_LARGE/u.test(cause.code)?"mediaSimpleErrorSize":cause instanceof SiteImagesRequestError&&/INVALID_VIDEO/u.test(cause.code)?"mediaSimpleErrorVideo":"mediaSimpleError";
 const run=async(task:(signal:AbortSignal,valid:()=>boolean)=>Promise<void>)=>{
  if(!enabled||working.current)return;working.current=true;setBusy(true);setError(null);const started=accountId,abort=new AbortController();controller.current=abort;
  const valid=()=>alive.current&&!abort.signal.aborted&&latest.current.accountId===started;
  try{await task(abort.signal,valid);}catch(cause){if(valid())setError(message(cause));}
  finally{if(valid()){working.current=false;setBusy(false);controller.current=null;}}
 };
 const attach=(asset:Awaited<ReturnType<typeof selectSiteCreateMedia>>)=>{
  const current=latest.current.selected;
  if(asset.kind==="video")change({...current,video:asset.video});
  else{if(current.images.some(image=>image.id===asset.image.id)){change({...current,images:current.images.map(image=>image.id===asset.image.id?asset.image:image)});return;}if(current.images.length>=50)throw new SiteImagesRequestError("SITE_IMAGE_GALLERY_FULL");change({...current,images:[...current.images,asset.image]});}
 };
 const movePhoto=(photoId:string,position:number)=>{
  const current=latest.current.selected,images=[...current.images],from=images.findIndex(photo=>photo.id===photoId);
  if(from<0||position<0||position>=images.length||position===from)return;
  const [photo]=images.splice(from,1);images.splice(position,0,photo);
  change({...current,images});setPage(Math.floor(position/capacity));
 };
 const description=()=>defaultSiteMediaAlt(businessContext)||t("mediaSimpleDefaultAlt");
 const add=(files:File[])=>void run(async(signal,valid)=>{
  const planned:File[]=[];let images=latest.current.selected.images.length,videoPlanned=false,limited=false;
  for(const file of files.slice(0,101)){
   if(file.type==="video/mp4"){if(videoPlanned){limited=true;continue;}videoPlanned=true;planned.push(file);}
   else if(images<50){images++;planned.push(file);}else limited=true;
  }
  if(limited)setError("mediaSimpleFull");setProgress({done:0,total:planned.length});let next=0,done=0,toAttach=0;
  const completed=new Map<number,Awaited<ReturnType<typeof uploadSiteCreateMedia>>|null>();
  const worker=async()=>{while(next<planned.length&&valid()){
   const index=next++;
   try{completed.set(index,await uploadSiteCreateMedia(accountId,planned[index],description(),signal));}
   catch(cause){completed.set(index,null);if(valid())setError(message(cause));}
   done++;
   if(valid()){
    while(completed.has(toAttach)){const asset=completed.get(toAttach);completed.delete(toAttach++);if(asset)attach(asset);}
    setProgress({done,total:planned.length});
   }
  }};
  await Promise.all([worker(),worker()]);
 });
 const openLibrary=(next=0)=>void run(async(signal,valid)=>{const result=await fetchSiteCreateMediaLibrary(accountId,next,signal);if(valid()){setLibrary(result);setOffset(next);}});
 const choose=(item:SiteMediaLibraryItem)=>void run(async(signal,valid)=>{const asset=await selectSiteCreateMedia(accountId,item.id,siteLibraryPhotoAlt(item.title,description()),signal);if(valid()){attach(asset);setLibrary(null);}});
 const commitAlt=()=>{
  if(!edit)return;const value=edit.alt.trim();if(!value||value.length>200||/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)){setError("imagesErrorAlt");return;}
  change({...selected,images:selected.images.map(image=>image.id===edit.id?{...image,alt:value}:image),video:selected.video?.id===edit.id?{...selected.video,alt:value}:selected.video});setEdit(null);
 };
 const canAct=enabled&&!busy,assets=[...selected.images.map((image,index)=>({kind:"image"as const,image,index})),...(reviewPhotos??[]).filter(image=>!selected.images.some(item=>item.id===image.id)).map(image=>({kind:"review"as const,image})),...(selected.video?[{kind:"video"as const,video:selected.video}]:[])];
 const pages=Math.max(1,Math.ceil(assets.length/capacity)),currentPage=Math.min(page,pages-1),visible=assets.slice(currentPage*capacity,(currentPage+1)*capacity);
 const move=(delta:number)=>setPage(Math.max(0,Math.min(pages-1,currentPage+delta)));
 return <section ref={panel} className={css.media} data-site-create-media aria-label={t("mediaSimpleTitle")} aria-busy={busy} onDragOver={event=>{event.preventDefault();if(canAct)setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={event=>{event.preventDefault();setDrag(false);if(canAct)add([...event.dataTransfer.files]);}}>
  <header className={css.header}><div><h3>{t("mediaSimpleTitle")}</h3><span className={css.count} title={t("mediaSimpleHint")}>{selected.images.length}/50 · {selected.video?1:0}/1</span></div><div className={css.sources}><button type="button" className={css.libraryButton} onClick={()=>library?setLibrary(null):openLibrary()} disabled={!canAct} aria-expanded={Boolean(library)}>{t(library?"mediaSimpleHideLibrary":"imagesLibrary")}</button><button type="button" className={css.addButton} disabled={!canAct||selected.images.length>=50&&Boolean(selected.video)} onClick={()=>input.current?.click()} aria-label={t("mediaSimpleAttach")} title={t("mediaSimpleAttach")}>＋ {t("mediaGridAdd")}</button></div></header>
  <input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp,image/avif,video/mp4" multiple onChange={event=>{const files=[...event.target.files||[]];event.target.value="";if(files.length)add(files);}}/>
  {edit&&<div id={`${id}-editor`} className={css.altEdit}><label htmlFor={`${id}-alt`}>{t("imagesAlt")}</label><input id={`${id}-alt`} autoFocus disabled={!canAct} value={edit.alt} maxLength={200} onChange={event=>setEdit({...edit,alt:event.target.value})} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();commitAlt();}if(event.key==="Escape")setEdit(null);}}/><button type="button" onClick={()=>setEdit(null)}>{t("creationCancel")}</button><button type="button" onClick={commitAlt} disabled={!canAct}>{t("mediaSimpleConfirm")}</button></div>}
  <div className={css.grid} hidden={Boolean(library)} data-drag={drag||undefined} role="group" tabIndex={0} aria-label={t("mediaGridPages")} onKeyDown={event=>{if(event.target===event.currentTarget&&(event.key==="ArrowLeft"||event.key==="ArrowRight")){event.preventDefault();move(event.key==="ArrowLeft"?-1:1);}}}
   onPointerDown={event=>{swiped.current=false;if(event.pointerType!=="mouse")touch.current={x:event.clientX,y:event.clientY};}} onPointerUp={event=>{const start=touch.current;touch.current=null;if(start&&Math.abs(event.clientX-start.x)>40&&Math.abs(event.clientX-start.x)>Math.abs(event.clientY-start.y)*1.5){swiped.current=true;event.preventDefault();event.stopPropagation();move(event.clientX<start.x?1:-1);}}}>
   {visible.map(asset=>{
    if(asset.kind==="review"){
     const {image}=asset;
     return <button key={image.id} type="button" className={css.suggestion} disabled={!canAct||selected.images.length>=50} aria-label={t("imagesUseNamed",{name:image.alt})} onClick={()=>{if(!swiped.current)attach({kind:"image",image});}}>
      <img src={image.url} width={120} height={120} alt="" loading="lazy" decoding="async" draggable={false}/><strong>{image.alt}</strong><span aria-hidden="true">＋</span>
     </button>;
    }
    const media=asset.kind==="image"?asset.image:asset.video;return <div key={media.id} className={css.thumb} data-main={asset.kind==="image"&&asset.index===0||undefined}>
    {asset.kind==="image"?<button type="button" className={css.pick} disabled={!canAct} aria-label={t("mediaSimpleMakeHero",{name:media.alt})} title={t("mediaSimpleMakeHero",{name:media.alt})} onClick={()=>{if(swiped.current){swiped.current=false;return;}movePhoto(media.id,0);}}><img src={media.url} width={media.width} height={media.height} alt={media.alt} loading="lazy" decoding="async" draggable={false}/>{asset.index===0&&<span className={css.mainBadge}>{t("mediaSimpleHero")}</span>}</button>:<div className={css.pick}><video src={media.url} preload="metadata" playsInline aria-label={media.alt}/><span className={css.mainBadge}>{t("mediaSimpleVideo")}</span></div>}
    <strong className={css.caption} title={media.alt}>{media.alt}</strong>
    <div className={css.tools}>
    {asset.kind==="image"&&selected.images.length>1?<select className={css.position} aria-label={t("createMediaPosition",{name:media.alt})} title={t("createMediaPosition",{name:media.alt})}
      disabled={!canAct} value={asset.index} onChange={event=>movePhoto(media.id,Number(event.target.value))}>
      {selected.images.map((image,index)=><option key={image.id} value={index}>{index+1} / {selected.images.length}</option>)}
    </select>:null}
    <button type="button" className={css.edit} disabled={!canAct} aria-label={t("imagesAlt")+" · "+media.alt} aria-expanded={edit?.id===media.id} aria-controls={edit?.id===media.id?`${id}-editor`:undefined} title={t("imagesAlt")} onClick={()=>setEdit(edit?.id===media.id?null:{id:media.id,alt:media.alt})}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m15 4 5 5M4 20l5-1 12-12a2 2 0 0 0-5-5L4 14z"/></svg></button>
    <button type="button" className={css.remove} disabled={!canAct} aria-label={t("imagesRemoveNamed",{name:media.alt})} title={t("imagesRemoveNamed",{name:media.alt})} onClick={()=>{if(edit?.id===media.id)setEdit(null);change(asset.kind==="image"?{...selected,images:selected.images.filter(item=>item.id!==media.id)}:{...selected,video:null});}}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M8 6V3h8v3M5 6l1 14h12l1-14M10 10v6m4-6v6"/></svg></button>
    </div>
   </div>;})}
   {!assets.length&&<p className={css.empty}>{t("mediaSimpleHint")}</p>}
  </div>
  {pages>1&&<nav className={css.pagination} hidden={Boolean(library)} aria-label={t("mediaGridPages")}><button type="button" disabled={!canAct||currentPage===0} onClick={()=>move(-1)} aria-label={t("imagesPrevious")}>←</button><span aria-live="polite">{t("mediaGridPage",{current:currentPage+1,total:pages})}</span><button type="button" disabled={!canAct||currentPage>=pages-1} onClick={()=>move(1)} aria-label={t("imagesNext")}>→</button></nav>}
  {library&&<div className={css.library}><div>{library.items.map(item=><button type="button" key={item.id} disabled={!canAct||item.kind==="image"&&selected.images.length>=50} onClick={()=>choose(item)} aria-label={t("imagesUseNamed",{name:item.title||description()})}>{item.kind==="image"?<img src={item.previewUrl} width={120} height={120} alt={item.title}/>:<span aria-hidden="true">▷</span>}<small>{item.title||t("mediaSimpleVideo")}</small></button>)}</div><nav aria-label={t("imagesLibraryPages")}><button type="button" disabled={!canAct||offset===0} onClick={()=>openLibrary(Math.max(0,offset-4))} aria-label={t("imagesPrevious")}>←</button><span>{library.items.length?`${offset+1}–${offset+library.items.length}`:t("imagesLibraryEmpty")}</span><button type="button" disabled={!canAct||library.nextOffset===null} onClick={()=>openLibrary(library.nextOffset??0)} aria-label={t("imagesNext")}>→</button></nav></div>}
  <label className={css.ai}><input type="checkbox" checked={selected.useAi} disabled={!canAct} onChange={event=>change({...selected,useAi:event.target.checked})}/><span>{t("mediaAiCollection")}</span></label>
  <p className={css.status} role="status" aria-live="polite">{busy?`${t("mediaSimpleWorking")}${progress.total?` ${progress.done}/${progress.total}`:""}`:error?t(error):t("mediaSimplePublic")}</p>
 </section>;
}
