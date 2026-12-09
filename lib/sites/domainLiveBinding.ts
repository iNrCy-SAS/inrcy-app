import "server-only";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import type { SiteAccess } from "./access";
import type { SitePublicationLiveBinding } from "./publishingContracts";
import { SitePublishError } from "./publishingContracts";
/** Called only after resolving the account's assigned connection. Client URL/ownership flags are ignored. */
export async function readDomainLiveBinding(access:SiteAccess,assignmentId:string,projectHash:string):Promise<SitePublicationLiveBinding|null>{
  const result=await supabaseAdmin.from("site_domain_launches").select("id,account_id,assignment_id,public_url,phase,proof_hash,verification_hash").eq("account_id",access.accountId).eq("assignment_id",assignmentId).eq("phase","live").maybeSingle();
  // The domain migration can be staged before it is deployed. Old technical publication remains available.
  if(result.error){if(result.error.code==="42P01"||result.error.code==="PGRST205")return null;throw new SitePublishError("SITE_PUBLISH_UNAVAILABLE",503);}
  const row=result.data as{ id:string;account_id:string;assignment_id:string;public_url:string;phase:string;proof_hash:string|null;verification_hash:string|null }|null;
  if(!row)return null;
  if(row.account_id!==access.accountId||row.assignment_id!==assignmentId||row.phase!=="live"||!row.proof_hash||!row.verification_hash||!/^[a-f0-9]{64}$/u.test(projectHash)||!/^[a-f0-9]{64}$/u.test(row.proof_hash)||!/^[a-f0-9]{64}$/u.test(row.verification_hash))throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
  let url:URL;try{url=new URL(row.public_url);}catch{throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED");}
  if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash||url.port||url.pathname!=="/")throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
  return{operationId:row.id,assignmentId,publicUrl:url.href,projectHash};
}
