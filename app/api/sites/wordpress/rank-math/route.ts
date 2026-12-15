import { createHash } from "node:crypto";
import { requireSiteAccess, requireSiteMutation, readSiteBody, siteJson, SiteApiError } from "@/lib/sites/access";
import { resolveWorkspaceConnection, workspaceTarget, siteContentId, siteContentKind, siteRevision, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
import { readWordPressContent } from "@/lib/sites/wordpressContent";
import { parseRankMathPair, suggestRankMath, writeRankMath } from "@/lib/sites/wordpressRankMath";
import { siteEditOperation } from "@/lib/sites/siteEditAllowance";
import { SITE_SEO_CREDITS } from "@/lib/sites/siteCreditPricing";
import { siteWordPressTable } from "@/lib/sites/siteWordPressStorage";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=90;
export async function POST(request:Request) {
  let release:(()=>Promise<unknown>)|undefined;
  try {
    const access=await requireSiteAccess(request);
    const limited=await requireSiteMutation(request,access);
    if (limited) return limited;
    const body=await readSiteBody(request,8192);
    const ref={kind:siteContentKind(body.kind),id:siteContentId(body.contentId)};
    const operation=body.operation, suggest=operation==="suggest";
    const supported=["connectionId","connectionVersion","contentId","kind","revision","seoRevision","operation",
      ...(suggest ? ["focus","locale","requestId"] : operation==="apply" ? ["title","description","confirm"] : ["confirm"])];
    const pair=operation==="apply" ? parseRankMathPair(body) : null;
    const revision=siteRevision(body.revision);
    const seoRevision=siteRevision(body.seoRevision);
    if (!suggest && operation!=="apply" && operation!=="undo" || Object.keys(body).some(k=>!supported.includes(k))
      || operation==="apply" && !pair) throw new SiteApiError("SITE_INVALID_REQUEST");
    if (!suggest && body.confirm!==true) throw new SiteApiError("SITE_PUBLISHED_CONFIRMATION_REQUIRED",409);
    const context=await resolveWorkspaceConnection(access,workspaceTarget(body));
    const guard=async()=>{
      await revalidateWorkspaceContext(request,context);
      const active=await siteWordPressTable(access.accountId,"changes").select("id").eq("account_id",access.accountId)
        .eq("site_url",context.siteUrl).eq("content_kind",ref.kind).eq("content_id",ref.id).in("status",["applying","reconcile_required"]).limit(1);
      if (active.error) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
      if (active.data?.length) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED",409);
    };
    const document=await readWordPressContent(context.credentials,ref,{signal:request.signal});
    if (document.revision!==revision || document.rankMath?.revision!==seoRevision) throw new SiteApiError("SITE_CONTENT_CHANGED",409);
    if (!document.rankMath || document.redacted || !["publish","draft","pending","private","future"].includes(document.status)) throw new SiteApiError("SITE_CONTENT_UNSUPPORTED",422);
    const ok={ok:true,accountId:access.accountId};
    if (operation==="suggest") {
      const requestId=body.requestId;
      if (typeof requestId!=="string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(requestId)
        || typeof body.focus!=="string" || body.focus.length>120 || /[<>\p{Cc}]/u.test(body.focus) || typeof body.locale!=="string" || !/^[a-z]{2}(?:-[a-z]{2})?$/iu.test(body.locale)) throw new SiteApiError("SITE_INVALID_REQUEST");
      const hash=createHash("sha256").update(JSON.stringify(["wp-rank-math-v1",access.accountId,context.connection.id,context.connection.version,body])).digest("hex");
      const key=[hash.slice(0,8),hash.slice(8,12),"8"+hash.slice(13,16),"8"+hash.slice(17,20),hash.slice(20,32)].join("-");
      const proposal=await suggestRankMath(access.accountId,document,body.focus,body.locale,async()=>{
        await guard();
        request.signal.throwIfAborted();
        const reservation=await siteEditOperation(access,key,hash,"reserve",SITE_SEO_CREDITS);
        if (!reservation.claimed || reservation.state!=="reserved") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT",409);
        release=()=>siteEditOperation(access,key,hash,"release",SITE_SEO_CREDITS);
        request.signal.throwIfAborted();
      });
      await guard();
      request.signal.throwIfAborted();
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
