import "server-only";
import { getCurrentInrcyAccountScope } from "@/lib/multicompte/server";
import { getDashboardEditionForAccountId } from "@/lib/dashboardEditionServer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { normalizeAiMediaGenerationRequest } from "@/lib/aiMediaGenerationContracts";
import { getExistingGeneratedAiMedia } from "@/lib/aiGeneratedMediaRegistry";
import { generateAndSaveAiMedia } from "@/lib/aiMediaGenerationServer";
import { readSiteBody, requireSiteMutation, siteJson } from "./access";
import { requireSiteCreationAccess } from "./creationAccess";
import { verifyFundedSiteImageGrant } from "./siteImageGrant";

class PhotoJobError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}

export async function generateSitePhoto(request: Request) {
  const access = await requireSiteCreationAccess(request);
  const limited = await requireSiteMutation(request,access,"site_images");
  if (limited) return limited;
  const body = await readSiteBody(request,24_000);
  const grant = verifyFundedSiteImageGrant(access.accountId,request.headers.get("X-Inrcy-Site-Image-Grant") ?? "",body);
  if (!grant) return siteJson({ok:false,code:"SITE_INVALID_REQUEST"},400);
  const normalized = normalizeAiMediaGenerationRequest(body);
  const [current,edition] = await Promise.all([getCurrentInrcyAccountScope(),getDashboardEditionForAccountId(access.accountId,{strict:true})]);
  if (current?.scope.activeUserId !== access.accountId || current.scope.authUserId !== access.actorId) return siteJson({ok:false,code:"SITE_ACCOUNT_CHANGED"},409);
  // A previously accepted paid quote may be resumed by an administrator only on the free admission path.
  const requireUnlimited = grant.unlimited === true || grant.slot === null && request.headers.get("X-Inrcy-Site-Photo-Unlimited") === "1";
  const transition = async (event: "reserve"|"dispatch"|"release") => {
    const result = await supabaseAdmin.rpc(requireUnlimited ? "inrcy_site_workspace_photo_job_unlimited" : "inrcy_site_workspace_photo_job",{
      p_account_id:access.accountId,p_actor_id:access.actorId,p_request_id:normalized.requestId,p_input_hash:grant.bodyHash,
      p_project_id:grant.projectId,p_project_hash:grant.projectHash,p_slot:grant.slot,p_edition:edition,p_event:event,
    }).abortSignal(AbortSignal.timeout(12000));
    if (result.error) {
      const code=result.error.message;
      if (code==="SITE_EDIT_WINDOW_EXHAUSTED"||code==="SITE_AI_EDITS_EXHAUSTED") throw new PhotoJobError("SITE_AI_EDITS_EXHAUSTED",429);
      if (code==="SITE_CREATION_SLOT_UNAVAILABLE"||code==="SITE_EDIT_WINDOW_CONFLICT"||code==="SITE_WORKSPACE_PATH_CONFLICT") throw new PhotoJobError(code,409);
      if (code==="SITE_ACCESS_DENIED" || code==="SITE_ADMIN_PILOT_SCOPE_DENIED") throw new PhotoJobError(code,403);
      throw new PhotoJobError("SITE_IMAGE_UNAVAILABLE",503);
    }
    const job=result.data;
    if (!job || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(job.jobId) || typeof job.claimed!=="boolean"
      || !["reserved","dispatched","released","completed"].includes(job.state)) throw new PhotoJobError("SITE_IMAGE_UNAVAILABLE",503);
    return job as {jobId:string;claimed:boolean;state:"reserved"|"dispatched"|"released"|"completed"};
  };
  try {
    const job=await transition("reserve");
    if (job.state==="completed") {
      const item=await getExistingGeneratedAiMedia({accountId:access.accountId,jobId:job.jobId});
      return item ? siteJson({ok:true,accountId:access.accountId,item,replayed:true}) : siteJson({ok:false,code:"SITE_IMAGE_UNAVAILABLE"},503);
    }
    if (job.state!=="reserved") return siteJson({ok:false,code:job.state==="released"?"AI_MEDIA_REQUEST_ALREADY_CLOSED":"AI_MEDIA_GENERATION_IN_PROGRESS"},409);
    let dispatched=false;
    try {
      const result=await generateAndSaveAiMedia({supabase:current.supabase,accountId:access.accountId,authUserId:access.actorId,
        jobId:job.jobId,edition,request:normalized,signal:request.signal,
        onBillableWorkStarted:async()=>{
          const claim=await transition("dispatch");
          if (!claim.claimed||claim.state!=="dispatched") throw new PhotoJobError("AI_MEDIA_GENERATION_IN_PROGRESS",409);
          dispatched=true;
        }});
      return siteJson({ok:true,accountId:access.accountId,item:result.item});
    } catch (issue) {
      // The registry commits provenance and the site charge with the output.
      // A broken response after an acknowledged provider call is replay-only.
      const item=await getExistingGeneratedAiMedia({accountId:access.accountId,jobId:job.jobId});
      if (item) return siteJson({ok:true,accountId:access.accountId,item,replayed:true});
      if (!dispatched) await transition("release");
      if (issue instanceof PhotoJobError) throw issue;
      throw new PhotoJobError(dispatched?"AI_MEDIA_GENERATION_IN_PROGRESS":"SITE_IMAGE_UNAVAILABLE",dispatched?409:503);
    }
  } catch (issue) {
    if (issue instanceof PhotoJobError) return siteJson({ok:false,code:issue.code},issue.status);
    throw issue;
  }
}
