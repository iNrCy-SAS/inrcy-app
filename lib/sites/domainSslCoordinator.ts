import "server-only";
import { randomBytes } from "node:crypto";
import { domainHash, domainRecord, domainUuid } from "./domainLaunchState";
import { SiteDomainLaunchError } from "./domainLaunchContracts";
import { DomainRoutingMutationError, normalizeDomainAttachment, hostingPath, type DomainRoutingAction, type DomainRoutingPlan, type OvhDomainClient } from "./ovhDomainRouting";

type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type State = { generation: number; attemptState: string; state: string; permitId: string | null; taskId: number | null; effectId?: string; sslTaskId?: number | null };
const taskId = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0 ? Number(v) : null;
function bad(): never { throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED", 503); }
function state(value: unknown): State {
  const row=domainRecord(value);
  if(!row||!Number.isSafeInteger(row.generation)||Number(row.generation)<1||typeof row.attemptState!=="string"||typeof row.state!=="string"||row.permitId!==null&&typeof row.permitId!=="string"||row.taskId!==null&&taskId(row.taskId)===null)bad();
  return row as unknown as State;
}
/** This facade coordinates only an immutable, account-owned domain launch.
 * Read-only reconciliation never borrows a provisioning lease or emits a POST. */
export async function advanceDomainSsl(input: {
  accountId:string;actorId:string;launchId:string;version:number;publicUrl:string;plan:DomainRoutingPlan;action:DomainRoutingAction;
  rpc:Rpc;client:OvhDomainClient;freshProof():Promise<Record<string,unknown>>;now?:()=>number;
  existingEffectId?:string;readOnly?:boolean;
}):Promise<{applied:boolean;waiting:boolean}> {
  const now=input.now??Date.now,action=input.action.key==="attachment"?"attach":input.action.key==="ssl"?"sslcreate":bad();
  const common={p_account_id:input.accountId,p_actor_id:input.actorId,p_launch_id:input.launchId,p_expected_version:input.version,p_action:action};
  if(input.readOnly&&!input.existingEffectId)bad();
  let proof=input.readOnly?{}:await input.freshProof();
  const begun=input.readOnly?{id:input.existingEffectId}:domainRecord(await input.rpc("site_domain_ssl_begin",{...common,p_request_id:randomBytes(16).toString("hex"),p_request_hash:domainHash({launch:input.launchId,action,version:input.version}),p_payload_hash:domainHash(input.action),p_proof:proof}));
  if(!begun||typeof begun.id!=="string")bad();
  const effectId=domainUuid(begun.id),args={...common,p_effect_id:effectId,p_proof:proof},base=hostingPath(input.plan.target),alias=base+"/attachedDomain/"+encodeURIComponent(input.plan.target.domain);
  let current=state(await input.rpc("site_domain_ssl_status",args));
  const readTask=async(id:number|null)=>id===null?null:domainRecord(await input.client.get(base+"/tasks/"+id));
  async function reconcile(){
    current=state(await input.rpc("site_domain_ssl_status",args));
    const rawAttachment=await input.client.get(alias),attachment=normalizeDomainAttachment(rawAttachment),ssl=await input.client.get(alias+"/ssl"),cert=domainRecord(ssl);
    if(attachment&&(attachment.domain!==input.plan.target.domain||attachment.path!==input.plan.target.documentRoot||attachment.cdn!=="none"||attachment.ipLocation!=="FR"))throw new SiteDomainLaunchError("SITE_DOMAIN_ROUTING_CONFLICT");
    const observedAt=new Date(now()).toISOString();
    if(action==="attach"&&attachment?.status==="created"&&current.attemptState!=="not_dispatched"&&current.attemptState!=="known_rejected"){
      const task=await readTask(current.taskId),attachmentTaskDone=task?.id===current.taskId&&task?.status==="done";
      const verified={technicalUrl:input.publicUrl,providerOrigin:"https://api.eu.ovhcloud.com/1.0",source:"scoped_ovh_attachment_and_ssl_read",observedAt,
        attachmentHash:domainHash(attachment),sslHash:domainHash(ssl),attachmentTaskId:current.taskId,attachmentTaskDone,sslTaskId:taskId(cert?.taskId),
        proofHash:domainHash({effectId,attachment,ssl,observedAt,attachmentTaskDone})};
      await input.rpc("site_domain_ssl_attachment_reconcile",{...args,p_expected_generation:current.generation,p_verified_read:verified,p_attachment:attachment,p_ssl:ssl});
    }else if(action==="sslcreate"||attachment===null&&ssl===null&&current.attemptState==="known_rejected"){
      // The persisted ACK task remains the task identity. A certificate task
      // observed during GET is not substituted for an attachment ACK.
      const task=await readTask(current.taskId),taskDone=task?.id===current.taskId&&task?.status==="done";
      const status=ssl===null?"absent":cert?.provider==="LETSENCRYPT"&&cert.status==="created"?"created":cert?.provider==="LETSENCRYPT"&&["creating","regenerating"].includes(String(cert.status))?"creating":"unknown";
      const verified={technicalUrl:input.publicUrl,providerOrigin:"https://api.eu.ovhcloud.com/1.0",source:"scoped_ovh_read",observedAt,status,sourceHash:domainHash(ssl),taskId:current.taskId,taskDone,
        proofHash:domainHash({effectId,ssl,observedAt,taskId:current.taskId,taskDone})};
      await input.rpc("site_domain_ssl_reconcile",{...args,p_expected_generation:current.generation,p_verified_read:verified,p_result:ssl});
    }
    current=state(await input.rpc("site_domain_ssl_status",args));
    return {attachment,ssl};
  }
  if(current.attemptState==="completed")return{applied:true,waiting:false};
  const observed=await reconcile();
  if(current.attemptState==="completed")return{applied:true,waiting:false};
  if(input.readOnly)return{applied:false,waiting:true};
  if(current.attemptState!=="not_dispatched")return{applied:false,waiting:true};
  // An existing exact attachment with no certificate is not a reason to POST
  // it again. Its retained request must reconcile, or be reviewed explicitly.
  if(action==="attach"&&observed.attachment!==null)return{applied:false,waiting:true};
  if(action==="sslcreate"&&observed.ssl!==null)return{applied:false,waiting:true};
  proof=await input.freshProof();args.p_proof=proof;
  const admitted=state(await input.rpc("site_domain_ssl_admit",args));
  if(admitted.state!=="admitted"||!admitted.permitId)return{applied:false,waiting:true};
  let marked=false,settling=false;
  try{
    // The client performs auth/time first. This callback is the final durable
    // check immediately before the single provider POST.
    const result=await input.client.mutate(input.action,async()=>{
      proof=await input.freshProof();args.p_proof=proof;
      if(action==="sslcreate"){
        // Re-read immediately before POST; OVH can auto-issue after attachment.
        const latest=await input.client.get(alias+"/ssl");
        if(latest!==null){await reconcile();throw new SiteDomainLaunchError("SITE_DOMAIN_UNAVAILABLE",503);}
      }
      const dispatch=domainRecord(await input.rpc("site_domain_ssl_dispatch",{...args,p_permit_id:admitted.permitId}));
      if(!dispatch||dispatch.dispatchMarked!==true)throw new SiteDomainLaunchError("SITE_DOMAIN_UNAVAILABLE",503);
      marked=true;
    });
    const response=domainRecord(result),id=taskId(response?.id)??taskId(response?.taskId);
    if(action==="attach"&&id===null)bad();
    const receipt=response?{...response,...(id===null?{}:{taskId:id})}:result;
    settling=true;
    await input.rpc("site_domain_ssl_finish",{...args,p_permit_id:admitted.permitId,p_outcome:"accepted",p_result:receipt,p_safe_failure:null});
  }catch(error){
    if(settling)bad(); // A lost settlement ACK is inspected on the same head.
    current=state(await input.rpc("site_domain_ssl_status",args));
    if(current.attemptState==="completed")return{applied:true,waiting:false};
    if(current.attemptState!=="not_dispatched"&&current.attemptState!=="dispatching")return{applied:false,waiting:true};
    const upstream=error instanceof DomainRoutingMutationError?error:null,dispatched=upstream?upstream.mutationDispatched:marked;
    const reason=!dispatched?"SSL_NOT_DISPATCHED":upstream?.rejectionProof?"SSL_PROVIDER_RATE_LIMITED":"SSL_OUTCOME_UNKNOWN";
    const safe={httpStatus:upstream?.providerStatus??null,retryNotBefore:upstream?.retryNotBefore??null,mutationDispatched:dispatched,reason,...(upstream?.rejectionProof??{}),
      proofHash:upstream?.rejectionProof?.proofHash??domainHash({effectId,dispatched,reason,observedAt:new Date(now()).toISOString()})};
    await input.rpc("site_domain_ssl_finish",{...args,p_permit_id:admitted.permitId,p_outcome:!dispatched?"not_dispatched":upstream?.rejectionProof?"known_rejected":"unknown",p_result:null,p_safe_failure:safe});
    if(upstream?.configurationRequired)throw upstream;
    return{applied:false,waiting:true};
  }
  await reconcile();
  const final=state(await input.rpc("site_domain_ssl_status",args));
  return{applied:final.attemptState==="completed",waiting:final.attemptState!=="completed"};
}
