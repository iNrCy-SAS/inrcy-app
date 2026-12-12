"use client";
import { quoteAiMediaCredits } from "@/lib/aiMediaCreditsPricing";
import { uploadFileToMediaLibrary } from "@/lib/mediaLibraryUploadClient";
import type { SiteGeneratedImage, SiteGeneratedProject, SiteGeneratedVideo } from "@/lib/sites/generationContracts";
import type { SiteCreateMediaSelection, SiteCreateMediaContext, SiteMediaLibraryResult } from "@/lib/sites/mediaContracts";
import type { SiteImagePreparationResult } from "@/lib/sites/imageContracts";
import { isApprovedSiteVideoUrl, SITE_IMAGE_UUID, SITE_VIDEO_MAX_BYTES, SITE_VIDEO_MAX_SECONDS } from "@/lib/sites/siteImagePolicy";
import { fetchSiteBrandLogoClient, generateSiteImageClient, parseSiteImage, parseSiteImagePreparation, prepareSiteImageClient, selectSiteImageClient, SiteImagesRequestError } from "./siteImagesClient";
export type { SiteCreateMediaSelection, SiteCreateMediaContext } from "@/lib/sites/mediaContracts";
type LegacySiteMediaPending = { accountId: string; projectId: string; generatedAt: string; preparation: SiteImagePreparationResult; imageId?: string; brandLoaded?: true; brandLogo?: SiteGeneratedImage | null };
type SiteMediaCollectionPending = { version: 2; accountId: string; projectId: string; generatedAt: string; selectionSignature: string;
 targetCount: number; unitCredits: number; completed: SiteGeneratedImage[]; preparation: SiteImagePreparationResult | null; imageId?: string; brandLoaded: true; brandLogo: SiteGeneratedImage | null };
export type SiteMediaEnrichmentPending = LegacySiteMediaPending | SiteMediaCollectionPending;
export type SiteCreationMediaPolicy = { version:1; mode:"collection"|"legacy"; targetCount:number; maxGeneratedImages:number; unitCredits:number; selectionSignature:string };
const object=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;
const alt=(value:unknown):value is string=>typeof value==="string"&&Boolean(value.trim())&&value.length<=200&&!/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value);
const headers=(accountId:string)=>({"Content-Type":"application/json","X-Inrcy-Account-Id":accountId});
function failure(body:unknown):never{const code=object(body)?.code;throw new SiteImagesRequestError(typeof code==="string"&&/^[A-Za-z0-9_]{1,100}$/u.test(code)?code:"SITE_IMAGE_UNAVAILABLE");}
export function siteCreationImageCredits():number{return quoteAiMediaCredits({kind:"image",operation:"generate",creationMode:"free",imageEngine:"flux",format:"landscape",inspirationImagesCount:0}).totalCredits;}
/** More pages receive a larger visual collection. Chosen photographs always count first. */
export function siteCreationMediaPlan(pageCount:number,selection:Pick<SiteCreateMediaSelection,"images"|"useAi">){
 const targetCount=Number.isInteger(pageCount)&&pageCount>=3&&pageCount<=8?4*pageCount-2:1;
 const imageCount=selection.useAi?Math.max(0,targetCount-selection.images.length):0,unitCredits=siteCreationImageCredits();
 return{targetCount,imageCount,unitCredits,totalCredits:imageCount*unitCredits};
}
const mediaSelectionSignature=(selection:SiteCreateMediaSelection)=>JSON.stringify([selection.images.map(image=>({id:image.id,url:image.url,alt:image.alt.trim(),width:image.width,height:image.height,source:image.source})),
 selection.video?{id:selection.video.id,url:selection.video.url,alt:selection.video.alt.trim(),width:selection.video.width,height:selection.video.height,durationSeconds:Math.round(selection.video.durationSeconds*100)/100,source:selection.video.source}:null,selection.useAi]);
/** Captured before submitting the text job. Recharging never enlarges this accepted media budget. */
export function siteCreationMediaPolicy(pageCount:number,selection:SiteCreateMediaSelection,legacy=false):SiteCreationMediaPolicy{
 const plan=siteCreationMediaPlan(pageCount,selection),maxGeneratedImages=legacy?(selection.useAi&&!selection.images.length?1:0):plan.imageCount;
 return{version:1,mode:legacy?"legacy":"collection",targetCount:legacy?Math.max(selection.images.length,maxGeneratedImages):plan.targetCount,
  maxGeneratedImages,unitCredits:plan.unitCredits,selectionSignature:mediaSelectionSignature(selection)};
}
export const siteCreationMediaPolicyPlan=(policy:SiteCreationMediaPolicy)=>({targetCount:policy.targetCount,imageCount:policy.maxGeneratedImages,unitCredits:policy.unitCredits,totalCredits:policy.maxGeneratedImages*policy.unitCredits});
export const siteMediaPolicyMatchesSelection=(policy:SiteCreationMediaPolicy,selection:SiteCreateMediaSelection)=>policy.selectionSignature===mediaSelectionSignature(selection);
export function parseSiteCreationMediaPolicy(value:unknown,accountId:string):SiteCreationMediaPolicy|null{
 const row=object(value);if(!row||row.version!==1||!["collection","legacy"].includes(String(row.mode))||typeof row.selectionSignature!=="string"||row.selectionSignature.length>50000
  ||![row.targetCount,row.maxGeneratedImages,row.unitCredits].every(Number.isSafeInteger)||Number(row.targetCount)<0||Number(row.targetCount)>50||Number(row.maxGeneratedImages)<0||Number(row.maxGeneratedImages)>30||Number(row.unitCredits)<1||Number(row.unitCredits)>1000)return null;
 let selection:SiteCreateMediaSelection|null=null;try{const signature=JSON.parse(row.selectionSignature);if(Array.isArray(signature)&&signature.length===3)selection=parseSiteCreateMediaSelection({images:signature[0],video:signature[1],useAi:signature[2]},accountId);}catch{return null;}
 if(!selection||row.selectionSignature!==mediaSelectionSignature(selection))return null;
 const expected=row.mode==="legacy"?(selection.useAi&&!selection.images.length?1:0):(selection.useAi?Math.max(0,Number(row.targetCount)-selection.images.length):0);
 if(row.maxGeneratedImages!==expected||row.mode==="legacy"&&row.targetCount!==Math.max(selection.images.length,expected)||row.mode==="collection"&&![10,14,18,22,26,30].includes(Number(row.targetCount)))return null;
 return{version:1,mode:row.mode as SiteCreationMediaPolicy["mode"],targetCount:Number(row.targetCount),maxGeneratedImages:Number(row.maxGeneratedImages),unitCredits:Number(row.unitCredits),selectionSignature:row.selectionSignature};
}
/** Two tabs resuming the same empty index share one provider job and one debit. */
export async function siteCollectionImageRequestId(accountId:string,project:SiteGeneratedProject,selection:SiteCreateMediaSelection,index:number):Promise<string>{
 const encoded=new TextEncoder().encode(JSON.stringify(["inrcy.site-collection-image.v1",accountId,project.id,project.generatedAt,mediaSelectionSignature(selection),index]));
 const hex=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",encoded)),byte=>byte.toString(16).padStart(2,"0")).join("");
 return hex.slice(0,8)+"-"+hex.slice(8,12)+"-8"+hex.slice(13,16)+"-a"+hex.slice(17,20)+"-"+hex.slice(20,32);
}
export function siteMediaPendingMatchesSelection(pending:SiteMediaEnrichmentPending,selection:SiteCreateMediaSelection):boolean{
 return "version"in pending&&pending.selectionSignature===mediaSelectionSignature(selection);
}
const safeVisualText=(value:string)=>value.replace(/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu," ").replace(/\s+/gu," ").trim();
function collectionVisualBrief(project:SiteGeneratedProject,index:number){
 const count=project.pages.length,target=siteCreationMediaPlan(count,{images:[],useAi:true}).targetCount;
 const base=Math.floor(target/count),extra=target%count;let position=index,pageIndex=0;
 // Match publication's contiguous, balanced page groups: four images on the first pages, three on the last.
 for(;pageIndex<count-1;pageIndex++){const size=base+(pageIndex<extra?1:0);if(position<size)break;position-=size;}
 const page=project.pages[pageIndex]??project.pages[0];
 const subjects=["Ouverture éditoriale ample et lumineuse", "Gros plan du geste, des matières et du savoir-faire", "Scène d’usage du service, angle immersif", "Composition graphique de marque, lumière et textures"];
 const topic=safeVisualText(page?.title??project.title).slice(0,100),detail=safeVisualText(page?.sections.find(section=>section.type!=="hero")?.title??"").slice(0,65),subject=subjects[position%subjects.length];
 return{direction:(subject+'. Thème : '+topic+'; '+detail+'. Visuel distinct, palette de marque. Illustration éditoriale : jamais de réalisation client, équipe, lieu ou résultat présenté comme réel.').slice(0,400),
  description:(topic+' — '+safeVisualText(project.title)+' · '+(position+1)).slice(0,200)};
}
export function defaultSiteMediaAlt(context?:SiteCreateMediaContext):string{
 const clean=(value:string)=>value.replace(/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu," ").replace(/\s+/gu," ").trim();
 const first=clean(context?.services?.[0]||""),title=clean(context?.title||"");const chars=Array.from(first&&title&&first!==title?`${first} — ${title}`:first||title).slice(0,200);while(chars.join("").length>200)chars.pop();return chars.join("").trim();
}
export function parseSiteVideo(value:unknown,accountId:string):SiteGeneratedVideo|null{
 const row=object(value);if(!row||typeof row.id!=="string"||!SITE_IMAGE_UUID.test(row.id)||!isApprovedSiteVideoUrl(row.url,{accountId,videoId:row.id})||!alt(row.alt)||row.source!=="upload"
  ||![row.width,row.height].every(n=>Number.isSafeInteger(n)&&Number(n)>0&&Number(n)<=1920)||typeof row.durationSeconds!=="number"||!Number.isFinite(row.durationSeconds)||row.durationSeconds<.01||row.durationSeconds>SITE_VIDEO_MAX_SECONDS)return null;
 return{id:row.id,url:row.url,alt:row.alt.trim(),width:Number(row.width),height:Number(row.height),durationSeconds:Math.round(row.durationSeconds*100)/100,source:"upload"};
}
export function parseSiteCreateMediaSelection(value:unknown,accountId:string):SiteCreateMediaSelection|null{
 const row=object(value);if(!row||!Array.isArray(row.images)||row.images.length>50||typeof row.useAi!=="boolean"||!(row.video===null||object(row.video)))return null;
 const images:SiteGeneratedImage[]=[];const ids=new Set<string>();for(const raw of row.images){const image=parseSiteImage(raw,accountId);if(!image||ids.has(image.id))return null;ids.add(image.id);images.push(image);}
 const video=row.video===null?null:parseSiteVideo(row.video,accountId);if(row.video!==null&&!video||video&&ids.has(video.id))return null;return{images,video,useAi:row.useAi};
}
export function parseSiteMediaEnrichmentPending(value:unknown,accountId:string,project:SiteGeneratedProject):SiteMediaEnrichmentPending|null{
 const row=object(value);if(!row||row.accountId!==accountId||row.projectId!==project.id||row.generatedAt!==project.generatedAt
  ||row.imageId!==undefined&&(typeof row.imageId!=="string"||!SITE_IMAGE_UUID.test(row.imageId)))return null;
 const brandLogo=row.brandLogo==null?null:parseSiteImage(row.brandLogo,accountId);if(row.brandLogo!=null&&!brandLogo||row.brandLoaded!==undefined&&row.brandLoaded!==true)return null;
 if(row.version===2){
  if(row.brandLoaded!==true||row.brandLogo===undefined||typeof row.selectionSignature!=="string"||row.selectionSignature.length>50000||!Number.isSafeInteger(row.targetCount)||Number(row.targetCount)<1||Number(row.targetCount)>30
   ||row.targetCount!==siteCreationMediaPlan(project.pages.length,{images:[],useAi:true}).targetCount
   ||!Number.isSafeInteger(row.unitCredits)||Number(row.unitCredits)<1||Number(row.unitCredits)>1000||!Array.isArray(row.completed)||row.completed.length>30
   ||row.preparation!==null&&!object(row.preparation)||row.imageId!==undefined&&row.preparation===null)return null;
  let selected:SiteCreateMediaSelection|null=null;try{const signature=JSON.parse(row.selectionSignature);if(Array.isArray(signature)&&signature.length===3)selected=parseSiteCreateMediaSelection({images:signature[0],video:signature[1],useAi:signature[2]},accountId);}catch{return null;}
  if(!selected||!selected.useAi||mediaSelectionSignature(selected)!==row.selectionSignature||selected.images.length>=Number(row.targetCount)
   ||row.completed.length+selected.images.length>Number(row.targetCount))return null;
  const completed:SiteGeneratedImage[]=[],seen=new Set(selected.images.map(image=>image.id));
  for(const raw of row.completed){const image=parseSiteImage(raw,accountId);if(!image||image.source!=="ai"||seen.has(image.id))return null;seen.add(image.id);completed.push(image);}
  const preparation=row.preparation===null?null:parseSiteImagePreparation(row.preparation,accountId);if(row.preparation!==null&&!preparation||preparation&&preparation.quote.credits!==row.unitCredits)return null;
  if(preparation&&selected.images.length+completed.length>=Number(row.targetCount))return null;
  return{version:2,accountId,projectId:project.id,generatedAt:project.generatedAt,selectionSignature:row.selectionSignature,targetCount:Number(row.targetCount),unitCredits:Number(row.unitCredits),completed,preparation,brandLoaded:true,brandLogo,...(row.imageId?{imageId:row.imageId as string}:{})};
 }
 // A pre-upgrade paid intent finishes its original single image, without expanding its budget.
 if(row.version!==undefined)return null;
 const preparation=parseSiteImagePreparation(row.preparation,accountId);if(!preparation)return null;
 return{accountId,projectId:project.id,generatedAt:project.generatedAt,preparation,...(row.brandLoaded===true?{brandLoaded:true as const,brandLogo}:{}),...(row.imageId?{imageId:row.imageId as string}:{})};
}
export async function fetchSiteCreateMediaLibrary(accountId:string,offset:number,signal:AbortSignal):Promise<SiteMediaLibraryResult>{
 const response=await fetch(`/api/sites/media?offset=${offset}`,{credentials:"include",cache:"no-store",headers:headers(accountId),signal});const raw:unknown=await response.json().catch(()=>null),body=object(raw);
 if(!response.ok||body?.ok!==true||body.accountId!==accountId||!Array.isArray(body.items)||body.items.length>4||!(body.nextOffset===null||Number.isSafeInteger(body.nextOffset)))failure(body);
 for(const rawItem of body.items){const item=object(rawItem);if(!item||typeof item.id!=="string"||!SITE_IMAGE_UUID.test(item.id)||!["image","video"].includes(String(item.kind))||typeof item.title!=="string"||item.title.length>180||typeof item.previewUrl!=="string"||!new RegExp(`^/api/media-library/items/${item.id}/content\\?token=[A-Za-z0-9_-]+$`,"u").test(item.previewUrl))failure(null);}
 return body as unknown as SiteMediaLibraryResult;
}
export async function selectSiteCreateMedia(accountId:string,mediaId:string,description:string,signal:AbortSignal):Promise<{kind:"image";image:SiteGeneratedImage}|{kind:"video";video:SiteGeneratedVideo}>{
 const response=await fetch("/api/sites/media",{method:"POST",credentials:"include",cache:"no-store",headers:headers(accountId),signal,body:JSON.stringify({mediaId,alt:description})});const raw:unknown=await response.json().catch(()=>null),body=object(raw);
 if(!response.ok||body?.ok!==true||body.accountId!==accountId)failure(body);
 if(body.kind==="image"){const image=parseSiteImage(body.image,accountId);if(!image)failure(null);return{kind:"image",image};}
 const video=parseSiteVideo(body.video,accountId);if(body.kind!=="video"||!video)failure(null);return{kind:"video",video};
}
export async function uploadSiteCreateMedia(accountId:string,file:File,description:string,signal:AbortSignal){
 const video=file.type==="video/mp4",image=["image/jpeg","image/png","image/webp","image/avif"].includes(file.type);
 if(!video&&!image)throw new SiteImagesRequestError("SITE_IMAGE_INVALID_FILE");if(!file.size||file.size>(video?SITE_VIDEO_MAX_BYTES:12*1024*1024))throw new SiteImagesRequestError("SITE_IMAGE_TOO_LARGE");
 const row=await uploadFileToMediaLibrary(file,{accountId,signal,source:"site_upload",title:description,tags:["site-web"]});if(typeof row.id!=="string"||!SITE_IMAGE_UUID.test(row.id))failure(null);return selectSiteCreateMedia(accountId,row.id,description,signal);
}
export async function enrichSiteProjectMedia(args:{accountId:string;project:SiteGeneratedProject;selection:SiteCreateMediaSelection;signal:AbortSignal;
 onStage?:(stage:"images"|"image_generation"|"image_selection")=>void;persistPending?:(pending:SiteMediaEnrichmentPending|null)=>void;
 pending?:SiteMediaEnrichmentPending|null;expectedImageCredits?:number;policy?:SiteCreationMediaPolicy|null}):Promise<SiteGeneratedProject>{
 const selection=parseSiteCreateMediaSelection(args.selection,args.accountId);if(!selection)failure(null);
 args.signal.throwIfAborted();args.onStage?.("images");
 let images=selection.images;
 let saved=args.pending?parseSiteMediaEnrichmentPending(args.pending,args.accountId,args.project):null;
 const policy=args.policy?parseSiteCreationMediaPolicy(args.policy,args.accountId):null;
 if(args.policy&&!policy||policy&&!siteMediaPolicyMatchesSelection(policy,selection))throw new SiteImagesRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
 if(args.pending&&!saved)throw new SiteImagesRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
 const logo=args.project.visuals?.logo??(saved?.brandLoaded?saved.brandLogo:await fetchSiteBrandLogoClient(args.accountId,args.signal));
 args.signal.throwIfAborted();
 if(!saved&&policy?.mode==="legacy"){
  if(policy.maxGeneratedImages===0)return{...args.project,visuals:{...args.project.visuals,...(logo?{logo}:{}),hero:images[0]??null,gallery:images.slice(1)},video:selection.video};
  const requestId=await siteCollectionImageRequestId(args.accountId,args.project,selection,0);args.signal.throwIfAborted();
  const preparation=await prepareSiteImageClient(args.accountId,args.project,"hero","",args.signal,requestId);
  if(preparation.quote.credits!==policy.unitCredits)throw new SiteImagesRequestError("SITE_IMAGE_QUOTE_CHANGED");
  saved={accountId:args.accountId,projectId:args.project.id,generatedAt:args.project.generatedAt,preparation,brandLoaded:true,brandLogo:logo??null};
  if(!args.persistPending)throw new SiteImagesRequestError("SITE_CREATE_STORAGE_UNAVAILABLE");args.persistPending(saved);
 }
 if(saved&&!("version"in saved)){
  if(!images.length&&selection.useAi){
   if(args.expectedImageCredits!==undefined&&args.expectedImageCredits!==saved.preparation.quote.credits)throw new SiteImagesRequestError("SITE_IMAGE_QUOTE_CHANGED");
   args.onStage?.("image_generation");
   const branded={...saved,brandLoaded:true as const,brandLogo:logo??null};args.persistPending?.(branded);
   const imageId=saved.imageId||await generateSiteImageClient(args.accountId,saved.preparation,args.signal),pending={...branded,imageId};args.persistPending?.(pending);
   args.signal.throwIfAborted();args.onStage?.("image_selection");
   images=[await selectSiteImageClient(args.accountId,imageId,pending.preparation.suggestedAlt,args.signal,true)];
  }
 }else{
  const plan=policy?siteCreationMediaPolicyPlan(policy):siteCreationMediaPlan(args.project.pages.length,selection),signature=mediaSelectionSignature(selection);
  if(policy?.mode==="collection"&&plan.targetCount!==siteCreationMediaPlan(args.project.pages.length,selection).targetCount)throw new SiteImagesRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
  if(saved&&saved.selectionSignature!==signature)throw new SiteImagesRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
  if(saved||plan.imageCount){
   if(!args.persistPending)throw new SiteImagesRequestError("SITE_CREATE_STORAGE_UNAVAILABLE");
   let pending:SiteMediaCollectionPending=saved??{version:2,accountId:args.accountId,projectId:args.project.id,generatedAt:args.project.generatedAt,
    selectionSignature:signature,targetCount:plan.targetCount,unitCredits:plan.unitCredits,completed:[],preparation:null,brandLoaded:true,brandLogo:logo??null};
   if(pending.unitCredits!==plan.unitCredits||args.expectedImageCredits!==undefined&&args.expectedImageCredits!==pending.unitCredits)throw new SiteImagesRequestError("SITE_IMAGE_QUOTE_CHANGED");
   images=[...selection.images,...pending.completed];
   while(images.length<pending.targetCount){
    args.signal.throwIfAborted();
    const brief=collectionVisualBrief(args.project,images.length);
    if(!pending.preparation){
     const requestId=await siteCollectionImageRequestId(args.accountId,args.project,selection,images.length);args.signal.throwIfAborted();
     const preparation=await prepareSiteImageClient(args.accountId,args.project,images.length?"gallery":"hero",brief.direction,args.signal,requestId);
     if(preparation.quote.credits!==pending.unitCredits)throw new SiteImagesRequestError("SITE_IMAGE_QUOTE_CHANGED");
     // Admit the whole remaining collection before its first paid call. Other concurrent use still goes through the server wallet.
     if(preparation.quote.remaining<(pending.targetCount-images.length)*pending.unitCredits)throw new SiteImagesRequestError("SITE_IMAGE_QUOTA_REACHED");
     pending={...pending,preparation};args.persistPending(pending);
    }
    const preparation=pending.preparation;
    if(!preparation)throw new SiteImagesRequestError("SITE_IMAGE_INVALID_RESPONSE");
    args.signal.throwIfAborted();args.onStage?.("image_generation");
    const imageId=pending.imageId||await generateSiteImageClient(args.accountId,preparation,args.signal);
    pending={...pending,imageId};args.persistPending(pending);
    args.signal.throwIfAborted();args.onStage?.("image_selection");
    const image=await selectSiteImageClient(args.accountId,imageId,brief.description||preparation.suggestedAlt,args.signal,true);
    if(images.some(item=>item.id===image.id))throw new SiteImagesRequestError("SITE_IMAGE_INVALID_RESPONSE");
    images=[...images,image];
    pending={...pending,completed:[...pending.completed,image],preparation:null};delete pending.imageId;
    args.persistPending(pending);
   }
   // The terminal collection remains durable. Only the parent atomically saves
   // the enriched result, enrichmentComplete=true and imagePending=null together.
  }
 }
 args.signal.throwIfAborted();return{...args.project,visuals:{...args.project.visuals,...(logo?{logo}:{}),hero:images[0]??null,gallery:images.slice(1)},video:selection.video};
}
