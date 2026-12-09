import "server-only";
import { requireSiteCreationAccess } from "./creationAccess";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {createHash,createHmac,randomUUID,timingSafeEqual} from "node:crypto";
import {mkdtemp,readFile,writeFile,rm,stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {probeVideoSource,resolveVideoNormalizationFfmpegPath,type VideoSourceProbe} from "@/lib/mediaVideoNormalizer";
import {getDirectVideoCompatibility} from "@/lib/mediaVideoSourceCompatibility";
import type {SiteGeneratedVideo} from "./generationContracts";
import type {SiteAccess} from "./access";
import {siteId,SiteApiError} from "./access";
import {SiteImageError,readSiteImageStorage,siteImageAlt} from "./siteImages";
import {SITE_IMAGE_BUCKET,SITE_VIDEO_MAX_BYTES,SITE_VIDEO_MAX_SECONDS,isApprovedSiteVideoUrl,siteVideoPublicUrl,siteVideoStoragePath} from "./siteImagePolicy";
const execFileAsync=promisify(execFile),columns="id,user_id,bucket_name,storage_path,media_type,mime_type,size_bytes,title,width,height,duration_seconds,is_active,media_metadata";
type Row={id:string;user_id:string;bucket_name:string;storage_path:string;media_type:string;mime_type:string;size_bytes:number;title:string;width:number;height:number;duration_seconds:number;is_active:boolean;media_metadata:unknown};
type Proof={version:1;id:string;accountId:string;sourceId:string;path:string;sha256:string;bytes:number;width:number;height:number;durationSeconds:number;source:"upload";signature:string};
const object=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;
function invalid():never{throw new SiteImageError("SITE_IMAGE_INVALID_VIDEO",422);}
function signature(proof:Omit<Proof,"signature">):string{const secret=process.env.INRCY_CREDENTIALS_SECRET;if(!secret||secret.length<24)throw new SiteImageError("SITE_IMAGE_UNAVAILABLE",503);return createHmac("sha256",secret).update(JSON.stringify(["inrcy-site-video-v1",proof.version,proof.accountId,proof.id,proof.sourceId,proof.path,proof.sha256,proof.bytes,proof.width,proof.height,proof.durationSeconds,proof.source])).digest("hex");}
const hash=(buffer:Buffer)=>createHash("sha256").update(buffer).digest("hex");
function proofFor(row:Row,accountId:string):Proof|null{
 const p=object(object(row.media_metadata)?.site_video);if(!p||p.version!==1||p.id!==row.id||p.accountId!==accountId||row.user_id!==accountId||row.media_type!=="video"||row.mime_type!=="video/mp4"||!row.is_active||row.bucket_name!==SITE_IMAGE_BUCKET||row.storage_path!==siteVideoStoragePath(accountId,row.id)||p.path!==row.storage_path||p.source!=="upload"
  ||typeof p.sourceId!=="string"||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(p.sourceId)||typeof p.sha256!=="string"||!/^[a-f0-9]{64}$/u.test(p.sha256)||typeof p.signature!=="string"||!/^[a-f0-9]{64}$/u.test(p.signature)
  ||![p.width,p.height].every(n=>Number.isSafeInteger(n)&&Number(n)>0&&Number(n)<=1920)||typeof p.durationSeconds!=="number"||!Number.isFinite(p.durationSeconds)||p.durationSeconds<=0||p.durationSeconds>SITE_VIDEO_MAX_SECONDS
  ||!Number.isSafeInteger(p.bytes)||Number(p.bytes)<=0||Number(p.bytes)>SITE_VIDEO_MAX_BYTES||p.width!==row.width||p.height!==row.height||p.bytes!==Number(row.size_bytes)||p.durationSeconds!==Number(row.duration_seconds))return null;
 return timingSafeEqual(Buffer.from(p.signature),Buffer.from(signature(p as unknown as Proof)))?p as unknown as Proof:null;
}
function validProbe(probe:VideoSourceProbe,bytes:number):void{
 const compatibility=getDirectVideoCompatibility({mimeType:"video/mp4",name:"site.mp4",containerFormats:probe.containerFormats,sizeBytes:bytes,maxBytes:SITE_VIDEO_MAX_BYTES,videoCodec:probe.videoCodec,audioCodec:probe.audioCodec,hasAudio:probe.hasAudio,frameRate:probe.frameRate,pixelFormat:probe.pixelFormat,requireCodecProof:true});
 if(!compatibility.compatible||probe.probeProvenance!=="server_ffmpeg"||![probe.orientedWidth,probe.orientedHeight].every(n=>Number.isSafeInteger(n)&&n>0&&n<=1920)||!Number.isFinite(probe.durationSeconds)||probe.durationSeconds<=0||probe.durationSeconds>SITE_VIDEO_MAX_SECONDS)invalid();
}
/** Reuse the installed media FFmpeg probe; only a bounded local MP4 reaches it. */
export async function normalizeSiteVideo(buffer:Buffer,signal?:AbortSignal):Promise<{buffer:Buffer;width:number;height:number;durationSeconds:number}>{
 if(!buffer.length||buffer.length>SITE_VIDEO_MAX_BYTES)throw new SiteImageError("SITE_IMAGE_TOO_LARGE",413);
 if(buffer.length<16||buffer.toString("ascii",4,8)!=="ftyp")invalid();
 const base=path.resolve(tmpdir()),directory=await mkdtemp(path.join(base,"inrcy-site-video-"));
 try{
  signal?.throwIfAborted();const input=path.join(directory,"source.mp4"),output=path.join(directory,"site.mp4");await writeFile(input,buffer,{flag:"wx",mode:0o600});
  const ffmpegPath=await resolveVideoNormalizationFfmpegPath(),inputOptions=["-protocol_whitelist","file,pipe","-format_whitelist","mov","-enable_drefs","0"];
  const before=await probeVideoSource({ffmpegPath,inputPath:input,timeoutMs:15_000,inputOptions,signal});validProbe(before,buffer.length);
  await execFileAsync(ffmpegPath,["-hide_banner","-loglevel","error","-nostdin",...inputOptions,"-i",input,"-map","0:v:0","-map","0:a:0?","-map_metadata","-1","-map_metadata:s","-1","-map_chapters","-1","-c","copy","-movflags","+faststart",output],{timeout:30_000,maxBuffer:1024*1024,windowsHide:true,signal});
  const bytes=(await stat(output)).size;if(!bytes||bytes>SITE_VIDEO_MAX_BYTES)throw new SiteImageError("SITE_IMAGE_TOO_LARGE",413);
  const after=await probeVideoSource({ffmpegPath,inputPath:output,timeoutMs:15_000,inputOptions,signal});validProbe(after,bytes);
  if(Math.abs(after.durationSeconds-before.durationSeconds)>.1||after.orientedWidth!==before.orientedWidth||after.orientedHeight!==before.orientedHeight)invalid();
  const durationSeconds=Math.round(after.durationSeconds*100)/100;if(durationSeconds<.01||durationSeconds>SITE_VIDEO_MAX_SECONDS)invalid();
  return{buffer:await readFile(output),width:after.orientedWidth,height:after.orientedHeight,durationSeconds};
 }catch(error){if(error instanceof SiteImageError)throw error;if(signal?.aborted)throw signal.reason;return invalid();}
 finally{const resolved=path.resolve(directory);if(resolved.startsWith(base+path.sep)&&path.basename(resolved).startsWith("inrcy-site-video-"))await rm(resolved,{recursive:true,force:true});}
}
async function revalidate(request:Request,access:SiteAccess){request.signal.throwIfAborted();const current=await requireSiteCreationAccess(request);if(current.accountId!==access.accountId||current.actorId!==access.actorId)throw new SiteApiError("SITE_ACCOUNT_CHANGED",409);request.signal.throwIfAborted();}
async function rowFor(accountId:string,id:string):Promise<Row>{const result=await supabaseAdmin.from("pro_media_library").select(columns).eq("user_id",accountId).eq("id",id).eq("media_type","video").maybeSingle();if(result.error)throw new SiteImageError("SITE_IMAGE_UNAVAILABLE",503);if(!result.data)throw new SiteImageError("SITE_IMAGE_NOT_FOUND",404);return result.data as Row;}
export async function selectSiteVideo(request:Request,access:SiteAccess,body:Record<string,unknown>):Promise<SiteGeneratedVideo>{
 await revalidate(request,access);
 const id=siteId(body.mediaId),alt=siteImageAlt(body.alt),row=await rowFor(access.accountId,id);if(!row.is_active)throw new SiteImageError("SITE_IMAGE_NOT_FOUND",404);
 const existing=proofFor(row,access.accountId);if(existing){await revalidate(request,access);return{id:row.id,url:siteVideoPublicUrl(access.accountId,row.id),alt,width:existing.width,height:existing.height,durationSeconds:existing.durationSeconds,source:"upload"};}
 if(row.bucket_name!=="inrcy-pro-media"||!row.storage_path.startsWith(`users/${access.accountId}/`)||row.mime_type!=="video/mp4")invalid();
 if(Number(row.size_bytes)>SITE_VIDEO_MAX_BYTES)throw new SiteImageError("SITE_IMAGE_TOO_LARGE",413);
 const bucket=await supabaseAdmin.storage.getBucket(SITE_IMAGE_BUCKET);if(bucket.error||bucket.data?.public!==true)throw new SiteImageError("SITE_IMAGE_UNAVAILABLE",503);
 const normalized=await normalizeSiteVideo(await readSiteImageStorage(row.bucket_name,row.storage_path,SITE_VIDEO_MAX_BYTES,request.signal),request.signal);
 const imageId=randomUUID(),storagePath=siteVideoStoragePath(access.accountId,imageId),unsigned:Omit<Proof,"signature">={version:1,id:imageId,accountId:access.accountId,sourceId:row.id,path:storagePath,sha256:hash(normalized.buffer),bytes:normalized.buffer.length,width:normalized.width,height:normalized.height,durationSeconds:normalized.durationSeconds,source:"upload"};
 const proof={...unsigned,signature:signature(unsigned)};await revalidate(request,access);const uploaded=await supabaseAdmin.storage.from(SITE_IMAGE_BUCKET).upload(storagePath,normalized.buffer,{contentType:"video/mp4",cacheControl:"31536000",upsert:false});if(uploaded.error)throw new SiteImageError("SITE_IMAGE_UNAVAILABLE",503);
 try{await revalidate(request,access);}catch(error){await supabaseAdmin.storage.from(SITE_IMAGE_BUCKET).remove([storagePath]).catch(()=>undefined);throw error;}
 const inserted=await supabaseAdmin.from("pro_media_library").insert({id:imageId,user_id:access.accountId,created_by_auth_user_id:access.actorId,bucket_name:SITE_IMAGE_BUCKET,storage_path:storagePath,media_type:"video",mime_type:"video/mp4",size_bytes:normalized.buffer.length,title:alt,tags:["site-web"],source:"site_asset",width:normalized.width,height:normalized.height,duration_seconds:normalized.durationSeconds,is_active:true,original_file_name:`${imageId}.mp4`,content_hash_sha256:proof.sha256,upload_protocol:"server_legacy",upload_status:"uploaded",upload_progress:100,uploaded_at:new Date().toISOString(),pipeline_version:1,media_metadata:{site_video:proof}}).select("id").single();
 if(inserted.error||inserted.data?.id!==imageId){const reread=await supabaseAdmin.from("pro_media_library").select(columns).eq("user_id",access.accountId).eq("id",imageId).maybeSingle();if(reread.error)throw new SiteImageError("SITE_IMAGE_UNAVAILABLE",503);if(!reread.data||!proofFor(reread.data as Row,access.accountId)){if(!reread.data)await supabaseAdmin.storage.from(SITE_IMAGE_BUCKET).remove([storagePath]).catch(()=>undefined);throw new SiteImageError("SITE_IMAGE_UNAVAILABLE",503);}}
 await revalidate(request,access);return{id:imageId,url:siteVideoPublicUrl(access.accountId,imageId),alt,width:normalized.width,height:normalized.height,durationSeconds:normalized.durationSeconds,source:"upload"};
}
export async function assertSiteVideo(accountId:string,video:SiteGeneratedVideo,options:{signal?:AbortSignal}={}):Promise<void>{
 if(!isApprovedSiteVideoUrl(video.url,{accountId,videoId:video.id})||video.source!=="upload")invalid();siteImageAlt(video.alt);const proof=proofFor(await rowFor(accountId,siteId(video.id)),accountId);
 if(!proof||proof.width!==video.width||proof.height!==video.height||proof.durationSeconds!==video.durationSeconds)invalid();
 const bytes=await readSiteImageStorage(SITE_IMAGE_BUCKET,proof.path,SITE_VIDEO_MAX_BYTES,options.signal);if(bytes.length!==proof.bytes||hash(bytes)!==proof.sha256)invalid();
}
