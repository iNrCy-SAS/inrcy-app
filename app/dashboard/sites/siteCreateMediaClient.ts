"use client";
import { quoteAiMediaCredits } from "@/lib/aiMediaCreditsPricing";
import { uploadFileToMediaLibrary } from "@/lib/mediaLibraryUploadClient";
import type { SiteGeneratedImage, SiteGeneratedProject, SiteGeneratedVideo } from "@/lib/sites/generationContracts";
import type { SiteCreateMediaSelection, SiteCreateMediaContext, SiteMediaLibraryResult } from "@/lib/sites/mediaContracts";
import type { SiteImagePreparationResult } from "@/lib/sites/imageContracts";
import { isApprovedSiteVideoUrl, SITE_IMAGE_UUID, SITE_VIDEO_MAX_BYTES, SITE_VIDEO_MAX_SECONDS } from "@/lib/sites/siteImagePolicy";
import { generateSiteImageClient, parseSiteImage, parseSiteImagePreparation, prepareSiteImageClient, selectSiteImageClient, SiteImagesRequestError } from "./siteImagesClient";
export type { SiteCreateMediaSelection, SiteCreateMediaContext } from "@/lib/sites/mediaContracts";
export type SiteMediaEnrichmentPending = { accountId: string; projectId: string; generatedAt: string; preparation: SiteImagePreparationResult; imageId?: string };
const object=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;
const alt=(value:unknown):value is string=>typeof value==="string"&&Boolean(value.trim())&&value.length<=200&&!/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value);
const headers=(accountId:string)=>({"Content-Type":"application/json","X-Inrcy-Account-Id":accountId});
function failure(body:unknown):never{const code=object(body)?.code;throw new SiteImagesRequestError(typeof code==="string"&&/^[A-Za-z0-9_]{1,100}$/u.test(code)?code:"SITE_IMAGE_UNAVAILABLE");}
export function siteCreationImageCredits():number{return quoteAiMediaCredits({kind:"image",operation:"generate",creationMode:"free",imageEngine:"flux",format:"landscape",inspirationImagesCount:0}).totalCredits;}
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
 const preparation=parseSiteImagePreparation(row.preparation,accountId);if(!preparation)return null;
 return{accountId,projectId:project.id,generatedAt:project.generatedAt,preparation,...(row.imageId?{imageId:row.imageId as string}:{})};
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
 pending?:SiteMediaEnrichmentPending|null;expectedImageCredits?:number}):Promise<SiteGeneratedProject>{
 const selection=parseSiteCreateMediaSelection(args.selection,args.accountId);if(!selection)failure(null);
 args.signal.throwIfAborted();args.onStage?.("images");
 let images=selection.images;
 if(!images.length&&selection.useAi){
  let pending=args.pending?parseSiteMediaEnrichmentPending(args.pending,args.accountId,args.project):null;const preparation=pending?.preparation;
  if(args.pending&&!pending)throw new SiteImagesRequestError("SITE_IMAGE_PENDING_CONTEXT_CHANGED");
  if(!preparation){const next=await prepareSiteImageClient(args.accountId,args.project,"hero","",args.signal);pending={accountId:args.accountId,projectId:args.project.id,generatedAt:args.project.generatedAt,preparation:next};args.persistPending?.(pending);}
  if(!pending)failure(null);
  if(args.expectedImageCredits!==undefined&&args.expectedImageCredits!==pending.preparation.quote.credits)throw new SiteImagesRequestError("SITE_IMAGE_QUOTE_CHANGED");
  args.signal.throwIfAborted();args.onStage?.("image_generation");
  const imageId=pending.imageId||await generateSiteImageClient(args.accountId,pending.preparation,args.signal);pending={...pending,imageId};args.persistPending?.(pending);
  args.signal.throwIfAborted();args.onStage?.("image_selection");
  const image=await selectSiteImageClient(args.accountId,imageId,pending.preparation.suggestedAlt,args.signal,true);images=[image];args.persistPending?.(null);
 }
 args.signal.throwIfAborted();return{...args.project,visuals:{hero:images[0]??null,gallery:images.slice(1)},video:selection.video};
}
