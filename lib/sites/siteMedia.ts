import "server-only";
import { requireSiteCreationAccess } from "./creationAccess";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {buildMediaLibraryContentUrl} from "@/lib/mediaLibraryContentUrl";
import {readSiteBody,siteId,SiteApiError} from "./access";
import {SiteImageError,selectSiteImageWithAccess} from "./siteImages";
import {selectSiteVideo} from "./siteVideos";
import type {SiteMediaLibraryResult,SiteMediaSelectionResult} from "./mediaContracts";
import {enforceRateLimit} from "@/lib/rateLimit";
import type {SiteAccess} from "./access";
import {shortlistSitePhotos} from "./sitePhotoDirection";
import {SITE_IMAGE_MAX_BYTES} from "./siteImagePolicy";
async function mediaMutation(request:Request,access:SiteAccess):Promise<Response|null>{
 let origin:URL;try{origin=new URL(request.headers.get("origin")||"");}catch{throw new SiteApiError("SITE_ORIGIN_REJECTED",403);}
 if(origin.origin!==new URL(request.url).origin||request.headers.get("sec-fetch-site")==="cross-site")throw new SiteApiError("SITE_ORIGIN_REJECTED",403);
 if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")throw new SiteApiError("SITE_INVALID_REQUEST",415);
 return enforceRateLimit({name:"site_media_selection",identifier:`${access.actorId}:${access.accountId}`,limit:80,window:"10 m",fallbackLimit:60,failClosed:true});
}
export async function listSiteMedia(request:Request):Promise<SiteMediaLibraryResult>{
 const access=await requireSiteCreationAccess(request),offsetText=new URL(request.url).searchParams.get("offset")||"0";
 if(new URL(request.url).searchParams.get("selection")==="photos"){
  const result=await supabaseAdmin.from("pro_media_library")
   .select("id,title,tags,width,height,original_file_name,content_hash_sha256")
   .eq("user_id",access.accountId).eq("is_active",true).eq("bucket_name","inrcy-pro-media").eq("media_type","image")
   .in("source",["mediatheque","site_upload","mediatheque_optimization"]).in("mime_type",["image/jpeg","image/png","image/webp","image/avif"])
   .gt("size_bytes",0).lte("size_bytes",SITE_IMAGE_MAX_BYTES).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(80);
  if(result.error)throw new SiteImageError("SITE_IMAGE_UNAVAILABLE",503);
  const current=await requireSiteCreationAccess(request);
  if(current.accountId!==access.accountId||current.actorId!==access.actorId)throw new SiteApiError("SITE_ACCOUNT_CHANGED",409);
  return{ok:true,accountId:access.accountId,nextOffset:null,items:shortlistSitePhotos(result.data??[],8).map(row=>({
   id:row.id,kind:"image",title:(row.title??"").slice(0,180),width:row.width,height:row.height,
   previewUrl:buildMediaLibraryContentUrl(row.id)||"",
  }))};
 }
 if(!/^\d{1,4}$/u.test(offsetText)||Number(offsetText)>1000)throw new SiteImageError("SITE_IMAGE_INVALID_REQUEST");const offset=Number(offsetText);
 const result=await supabaseAdmin.from("pro_media_library").select("id,media_type,title,width,height").eq("user_id",access.accountId).in("media_type",["image","video"]).eq("is_active",true).neq("source","ai_media_generation_draft").or("media_metadata->>site_asset_kind.is.null,media_metadata->>site_asset_kind.neq.brand_logo").order("created_at",{ascending:false}).order("id",{ascending:false}).range(offset,offset+4);
 if(result.error)throw new SiteImageError("SITE_IMAGE_UNAVAILABLE",503);const current=await requireSiteCreationAccess(request);if(current.accountId!==access.accountId||current.actorId!==access.actorId)throw new SiteApiError("SITE_ACCOUNT_CHANGED",409);
 const rows=result.data||[];return{ok:true,accountId:access.accountId,items:rows.slice(0,4).map(row=>({id:row.id,kind:row.media_type as "image"|"video",title:typeof row.title==="string"?row.title.slice(0,180):"",previewUrl:buildMediaLibraryContentUrl(row.id)||"",width:Number.isSafeInteger(row.width)?row.width:null,height:Number.isSafeInteger(row.height)?row.height:null})),nextOffset:rows.length>4&&offset+4<=1000?offset+4:null};
}
export async function selectSiteMedia(request:Request):Promise<SiteMediaSelectionResult|Response>{
 const access=await requireSiteCreationAccess(request),limited=await mediaMutation(request,access);if(limited)return limited;const body=await readSiteBody(request,2048);
 if(Object.keys(body).some(key=>!["mediaId","alt"].includes(key)))throw new SiteImageError("SITE_IMAGE_INVALID_REQUEST");const id=siteId(body.mediaId);
 const existing=await supabaseAdmin.from("pro_media_library").select("id,media_type").eq("user_id",access.accountId).eq("id",id).maybeSingle();if(existing.error)throw new SiteImageError("SITE_IMAGE_UNAVAILABLE",503);if(!existing.data)throw new SiteImageError("SITE_IMAGE_NOT_FOUND",404);
 if(existing.data.media_type==="image"){const result=await selectSiteImageWithAccess(request,access,body);return{...result,kind:"image"};}
 if(existing.data.media_type!=="video")throw new SiteImageError("SITE_IMAGE_INVALID_REQUEST");return{ok:true,accountId:access.accountId,kind:"video",video:await selectSiteVideo(request,access,body)};
}
