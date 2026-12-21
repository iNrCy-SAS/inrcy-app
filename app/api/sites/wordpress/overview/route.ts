import { readSiteBody, requireSiteAccess, requireSiteMutation, SiteApiError, siteJson } from "@/lib/sites/access";
import { inspectSitePage, parseStructureJobs, writeStructure } from "@/lib/sites/wordpressSiteActions";
import { siteWordPressTable } from "@/lib/sites/siteWordPressStorage";
import { resolveWorkspaceConnection, revalidateWorkspaceContext, siteContentId, siteContentKind, workspaceError, workspaceQueryTarget, workspaceTarget } from "@/lib/sites/workspaceAccess";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=120;

export async function GET(request:Request) {
  try {
    const access=await requireSiteAccess(request);
    const query=new URL(request.url).searchParams;
    const ref={kind:siteContentKind(query.get("kind")),id:siteContentId(query.get("id"))};
    const context=await resolveWorkspaceConnection(access,workspaceQueryTarget(request));
    const page=await inspectSitePage(context,ref,request.signal);
    await revalidateWorkspaceContext(request,context);
    return siteJson({ok:true,accountId:access.accountId,page});
  } catch (error) { return workspaceError(error); }
}

export async function POST(request:Request) {
  try {
    const access=await requireSiteAccess(request);
    const limited=await requireSiteMutation(request,access);
    if (limited) return limited;
    const body=await readSiteBody(request);
    const jobs=parseStructureJobs(body);
    const context=await resolveWorkspaceConnection(access,workspaceTarget(body));
    const results=[];
    for (const job of jobs) {
      request.signal.throwIfAborted();
      const guard=async()=>{
        await revalidateWorkspaceContext(request,context);
        const active=await siteWordPressTable(access.accountId,"changes").select("id")
          .eq("account_id",access.accountId).eq("site_url",context.siteUrl)
          .eq("content_kind",job.kind).eq("content_id",job.id).in("status",["applying","reconcile_required"]).limit(1);
        if (active.error) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
        if (active.data?.length) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED",409);
      };
      const outcome=await writeStructure(context,job,request.signal,guard);
      results.push({kind:job.kind,id:job.id,outcome});
      if (outcome==="uncertain" || outcome==="refused") break;
    }
    await revalidateWorkspaceContext(request,context);
    return siteJson({ok:true,accountId:access.accountId,results});
  } catch (error) { return workspaceError(error); }
}
