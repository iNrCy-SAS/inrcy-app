import { createHash } from "node:crypto";
import { requireSiteAccess, requireSiteMutation, readSiteBody, siteJson, SiteApiError, type SiteAccess } from "@/lib/sites/access";
import { resolveWorkspaceConnection, workspaceTarget, siteContentId, siteContentKind, siteRevision, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
import { readWordPressContent } from "@/lib/sites/wordpressContent";
import { assertNativeSeoFields, parseRankMathPatch, suggestMeasuredRankMath, suggestRankMath, writeRankMath } from "@/lib/sites/wordpressRankMath";
import type { RankMathSeoTarget } from "@/lib/sites/wordpressRankMathTargets";
import { siteEditOperation } from "@/lib/sites/siteEditAllowance";
import { SITE_SEO_CREDITS } from "@/lib/sites/siteCreditPricing";
import { siteWordPressTable } from "@/lib/sites/siteWordPressStorage";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=90;
function validTargets(value:unknown):value is RankMathSeoTarget[] {
  return Array.isArray(value) && value.length>0 && value.length<=2 && new Set(value).size===value.length
    && value.every(code=>code==="SEO_TITLE" || code==="SEO_DESCRIPTION");
}
export async function POST(request:Request) {
  try {
    const access=await requireSiteAccess(request);
    const limited=await requireSiteMutation(request,access);
    if (limited) return limited;
    const body=await readSiteBody(request,8192);
    if (body.operation!=="suggest" || body.measured!==true || request.headers.get("accept")!=="application/x-ndjson")
      return processRequest(request,access,body,request.signal);
    const cancellation=new AbortController();
    const signal=AbortSignal.any([request.signal,cancellation.signal]);
    const encoder=new TextEncoder();
    const stream=new ReadableStream<Uint8Array>({
      cancel(){cancellation.abort();},
      async start(controller){
        const send=(value:unknown)=>{
          if (!cancellation.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(value)+"\n"));
        };
        try {
          const response=await processRequest(request,access,body,signal,progress=>send({progress}));
          send({result:await response.json()});
        } catch {send({result:{ok:false,code:"SITE_REQUEST_FAILED"}});}
        finally {if (!cancellation.signal.aborted) controller.close();}
      },
    });
    return new Response(stream,{headers:{
      "Content-Type":"application/x-ndjson; charset=utf-8","Cache-Control":"private, no-store, no-transform",
      "X-Accel-Buffering":"no","Vary":"Accept, Cookie",
    }});
  } catch(error) {return workspaceError(error);}
}

async function processRequest(request:Request,access:SiteAccess,body:Record<string,unknown>,signal:AbortSignal,progress?:(value:number)=>void) {
  let release:(()=>Promise<unknown>)|undefined;
  const deadlineAt=Date.now()+60_000;
  try {
    const ref={kind:siteContentKind(body.kind),id:siteContentId(body.contentId)};
    const operation=body.operation, suggest=operation==="suggest";
    const native=body.provider==="native";
    const supported=["connectionId","connectionVersion","contentId","kind","revision","seoRevision","operation",...(native?["provider"]:[]),
      ...(suggest ? ["focus","locale","requestId","measured","expectedTargets"] : operation==="apply" ? ["title","description","confirm"] : ["confirm"])];
    const pair=operation==="apply" ? parseRankMathPatch(body) : null;
    const revision=siteRevision(body.revision);
    const seoRevision=siteRevision(body.seoRevision);
    if (!suggest && operation!=="apply" && operation!=="undo" || Object.keys(body).some(k=>!supported.includes(k))
      || body.measured!==undefined && body.measured!==true || operation==="apply" && !pair) throw new SiteApiError("SITE_INVALID_REQUEST");
    if (!suggest && body.confirm!==true) throw new SiteApiError("SITE_PUBLISHED_CONFIRMATION_REQUIRED",409);
    const context=await resolveWorkspaceConnection(access,workspaceTarget(body));
    const guard=async()=>{
      await revalidateWorkspaceContext(request,context);
      const active=await siteWordPressTable(access.accountId,"changes").select("id").eq("account_id",access.accountId)
        .eq("site_url",context.siteUrl).eq("content_kind",ref.kind).eq("content_id",ref.id).in("status",["applying","reconcile_required"]).limit(1);
      if (active.error) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
      if (active.data?.length) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED",409);
    };
    progress?.(12);
    const document=await readWordPressContent(context.credentials,ref,{signal});
    const active=native ? document.nativeSeo : document.rankMath;
    if (document.revision!==revision || active?.revision!==seoRevision) throw new SiteApiError("SITE_CONTENT_CHANGED",409);
    if (!active || document.redacted || !["publish","draft","pending","private","future"].includes(document.status)) throw new SiteApiError("SITE_CONTENT_UNSUPPORTED",422);
    if (native && (document.permissions.publish!==true || document.status!=="publish")) throw new SiteApiError("SITE_PERMISSION_DENIED",403);
    progress?.(24);
    const ok={ok:true,accountId:access.accountId};
    if (operation==="suggest") {
      const requestId=body.requestId,expectedTargets=body.expectedTargets;
      if (expectedTargets!==undefined && (body.measured!==true || !validTargets(expectedTargets))) throw new SiteApiError("SITE_INVALID_REQUEST");
      if (typeof requestId!=="string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(requestId)
        || typeof body.focus!=="string" || body.focus.length>120 || /[<>\p{Cc}]/u.test(body.focus) || typeof body.locale!=="string" || !/^[a-z]{2}(?:-[a-z]{2})?$/iu.test(body.locale)) throw new SiteApiError("SITE_INVALID_REQUEST");
      // The client-side scope assertion does not create another paid operation.
      const payload=body.measured===true ? supported.filter(key=>key!=="expectedTargets").map(key=>body[key]) : body;
      const hash=createHash("sha256").update(JSON.stringify([native?"wp-native-seo-v1":"wp-rank-math-v1",access.accountId,context.connection.id,context.connection.version,payload])).digest("hex");
      const key=[hash.slice(0,8),hash.slice(8,12),"8"+hash.slice(13,16),"8"+hash.slice(17,20),hash.slice(20,32)].join("-");
      const reserve=async()=>{
        await guard();
        signal.throwIfAborted();
        const reservation=await siteEditOperation(access,key,hash,"reserve",SITE_SEO_CREDITS);
        if (!reservation.claimed || reservation.state!=="reserved") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT",409);
        release=()=>siteEditOperation(access,key,hash,"release",SITE_SEO_CREDITS);
        signal.throwIfAborted();
      };
      if (native && body.measured!==true) await assertNativeSeoFields(document,["title","description"],signal);
      const proposal=body.measured===true
        ? await suggestMeasuredRankMath(access.accountId,document,body.focus,body.locale,reserve,signal,deadlineAt,progress,expectedTargets)
        : await suggestRankMath(access.accountId,document,body.focus,body.locale,reserve);
      if (body.measured===true || native) {
        signal.throwIfAborted();
        const current=await readWordPressContent(context.credentials,ref,{signal});
        const latest=native ? current.nativeSeo : current.rankMath;
        if (current.revision!==revision || latest?.revision!==seoRevision || current.redacted || current.permissions.publish!==true
          || native && current.nativeSeo?.titleSupported!==document.nativeSeo?.titleSupported)
          throw new SiteApiError("SITE_CONTENT_CHANGED",409);
        progress?.(92);
      }
      await guard();
      signal.throwIfAborted();
      progress?.(97);
      release=undefined;
      await siteEditOperation(access,key,hash,"complete",SITE_SEO_CREDITS);
      return siteJson({...ok,...proposal});
    }
    await guard();
    const rankMath=await writeRankMath(context.credentials,document,operation,pair,request.signal,guard);
    await revalidateWorkspaceContext(request,context);
    return siteJson({...ok,rankMath});
  } catch(error) {
    if (release) try {await release();} catch (accountingError) { return workspaceError(accountingError); }
    return workspaceError(error);
  }
}
