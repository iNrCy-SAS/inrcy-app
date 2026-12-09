import "server-only";
import { requireSiteCreationAccess } from "./creationAccess";
import { randomBytes } from "node:crypto";
import { requireSiteAccess, type SiteAccess } from "./access";
import { withWordPressRestSession } from "./wordpress";
import { normalizeSiteDomain } from "./domainName";
import { lookupSiteDomains } from "./domainAvailability";
import { SiteDomainLaunchError, type SiteDomainLaunch } from "./domainLaunchContracts";
import { domainHash, domainRecord, domainUuid, parseDomainLaunchReceipt, publicDomain, type DomainLaunchReceipt } from "./domainLaunchState";
import { beginDomainLaunch, domainContext, domainLaunchDto, domainLaunchScope, domainRevalidate, latestDomainPublication, readCurrentDomainLaunch, readDomainLaunch, saveDomainLaunch, type DomainLaunchRow } from "./domainLaunchStore";
import { assertDomainRoutingBefore, createOvhDomainClient, planDomainRouting, parseDomainRoutingPlan, routingActionApplied, type DomainRouteTarget } from "./ovhDomainRouting";
import { auditDomainPublic, probeDomainBase, resolveDomainOwnership, resolveDomainRouting } from "./domainLaunchNetwork";

const same = (left:unknown,right:unknown) => domainHash(left) === domainHash(right);
async function safeDto(access:SiteAccess,row:DomainLaunchRow):Promise<SiteDomainLaunch>{return domainLaunchDto(row,row.phase==="live"?await latestDomainPublication(access,row.assignment_id):null);}
async function domainCreationRevalidate(request:Request,access:SiteAccess){const current=await requireSiteCreationAccess(request);if(current.accountId!==access.accountId||current.actorId!==access.actorId)throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT");await domainRevalidate(request,access);}
function exactBody(input:Record<string,unknown>,keys:string[]){if(Object.keys(input).some(key=>!keys.includes(key)))throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST",400);}
export async function readSiteDomainLaunch(request:Request):Promise<SiteDomainLaunch|null>{
  const access=await requireSiteAccess(request),row=await readCurrentDomainLaunch(access);await domainRevalidate(request,access);return row?await safeDto(access,row):null;
}
export async function prepareSiteDomainLaunch(request:Request,input:Record<string,unknown>):Promise<SiteDomainLaunch>{
  exactBody(input,["action","idempotencyKey","domain","mode"]);const access=await requireSiteCreationAccess(request),domain=publicDomain(input.domain),key=domainUuid(input.idempotencyKey);
  if(input.mode!=="existing"&&input.mode!=="choose"&&input.mode!=="ai")throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST",400);
  await domainCreationRevalidate(request,access);const row=await beginDomainLaunch(access,{domain,mode:input.mode,idempotencyKey:key});await domainCreationRevalidate(request,access);return safeDto(access,row);
}
/** One durable intent only. Network ambiguity always reads the same operation before another write. */
export async function advanceSiteDomainLaunch(request:Request,input:Record<string,unknown>):Promise<SiteDomainLaunch>{
  exactBody(input,["action","id"]);const access=await requireSiteCreationAccess(request);let row=await readDomainLaunch(access,domainUuid(input.id));
  const update=async(patch:Parameters<typeof saveDomainLaunch>[2])=>{await domainCreationRevalidate(request,access);row=await saveDomainLaunch(access,row,patch);return row;};
  const context=()=>domainContext(access,row);
  const authority=async()=>{await domainCreationRevalidate(request,access);await context();};
  const own=()=>resolveDomainOwnership(row.challenge_name,row.challenge_value,request.signal);
  const contextValue=await context(),route:DomainRouteTarget={serviceName:contextValue.route.ovh_service_name,documentRoot:contextValue.route.document_root,technicalUrl:row.technical_url,domain:row.domain};
  const client=createOvhDomainClient(route,undefined,{signal:request.signal});
  async function wordpress(probe=false):Promise<{receipt:DomainLaunchReceipt;probe:{nonce:string;publicUrl:string;proof:string}|null}>{
    const current=await context(),nonce=probe?randomBytes(16).toString("hex"):null;
    const response=await withWordPressRestSession(current.credentials,{signal:request.signal},session=>session.get("inrcy/v1/domain",nonce?{probeNonce:nonce,probeUrl:row.public_url}:{_inrcyDomain:String(Date.now())}));
    if(response.status!==200)throw new SiteDomainLaunchError("SITE_DOMAIN_CONFIGURATION_REQUIRED");
    const receipt=parseDomainLaunchReceipt(response.data,domainLaunchScope(row),current.route.base_identity),rawProbe=domainRecord(domainRecord(response.data)?.probe);
    let resultProbe:null|{nonce:string;publicUrl:string;proof:string}=null;
    if(nonce){if(!rawProbe||rawProbe.nonce!==nonce||rawProbe.publicUrl!==row.public_url||typeof rawProbe.proof!=="string"||!/^[a-f0-9]{64}$/u.test(rawProbe.proof))throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");resultProbe={nonce,publicUrl:row.public_url,proof:rawProbe.proof};}
    await authority();return{receipt,probe:resultProbe};
  }
  async function postWordpress(action:"stage"|"activate"):Promise<DomainLaunchReceipt>{
    const current=await context();
    const response=await withWordPressRestSession(current.credentials,{signal:request.signal},async session=>{
      await authority();if(!await own())throw new SiteDomainLaunchError("SITE_DOMAIN_OWNERSHIP_REQUIRED");
      return session.post("inrcy/v1/domain",{action,...domainLaunchScope(row),...(action==="activate"?{verificationHash:row.verification_hash}:{} )});
    });
    if(response.status!==200)throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
    const parsed=parseDomainLaunchReceipt(response.data,domainLaunchScope(row),current.route.base_identity),observed=(await wordpress()).receipt;
    if(!same(parsed,observed))throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");return observed;
  }
  async function verifyPublic(receipt:DomainLaunchReceipt,indexable:boolean){
    const current=await context();
    if(receipt.publisher.version!==current.publication.expected_remote_version+1||receipt.publisher.projectHash!==current.publication.project_hash)throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT");
    return auditDomainPublic(domainLaunchScope(row),current.route.base_identity,receipt,current.publication.project,indexable,request.signal);
  }
  try{
    let remote=(await wordpress()).receipt;
    if(row.phase==="live"){
      if(remote.domain?.status!=="live"||remote.domain.verificationHash!==row.verification_hash)throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
      await verifyPublic(remote,true);return safeDto(access,row);
    }
    if(remote.domain?.status==="live"){
      if(!row.verification_hash||remote.domain.verificationHash!==row.verification_hash)throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
      const verified=await verifyPublic(remote,true);if(verified!==row.verification_hash)throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
      await update({phase:"live",safe_status:"live",instructions:[]});return safeDto(access,row);
    }
    if(remote.domain?.status!=="staged"&&(remote.publisher.version!==row.expected_remote_version||remote.publisher.projectHash!==row.project_hash))throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT");
    if(!await own()){
      if(row.ownership_verified_at)throw new SiteDomainLaunchError("SITE_DOMAIN_OWNERSHIP_REQUIRED");
      const normalized=normalizeSiteDomain(row.domain)!;const lookup=(await lookupSiteDomains([normalized],{signal:request.signal}))[0];await authority();
      await update({safe_status:lookup?.status==="available"?"needs_registration":"needs_verification"});return safeDto(access,row);
    }
    if(!row.ownership_verified_at)await update({phase:"ownership_verified",ownership_verified_at:new Date().toISOString(),safe_status:"preparing"});
    if(!row.route_plan){const planned=await planDomainRouting(route,client);await authority();await update({route_plan:planned,phase:"routing_requested",safe_status:"preparing"});}
    const plan=parseDomainRoutingPlan(row.route_plan!,route);
    if(!plan.zone){
      const instructions:SiteDomainLaunch["instructions"]=[{type:"A",name:row.domain,value:plan.ipv4},...(plan.ipv6?[{type:"AAAA"as const,name:row.domain,value:plan.ipv6}]:[]),...(plan.externalControl?[{type:"TXT"as const,...plan.externalControl}]:[])];
      if(!await resolveDomainRouting(plan,request.signal)){await update({safe_status:"waiting_dns",instructions});return safeDto(access,row);}
    }
    for(const action of plan.actions){
      if(action.key==="ssl"&&!await resolveDomainRouting(plan,request.signal)){await update({safe_status:"waiting_dns"});return safeDto(access,row);}
      const requestHash=domainHash(action),step=row.routing_steps.find(step=>step.key===action.key);
      if(step){
        if(step.requestHash!==requestHash)throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
        if(step.status==="applied")continue;
        if(!await routingActionApplied(action,plan,client))throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
        await update({routing_steps:row.routing_steps.map(step=>step.key===action.key?{...step,status:"applied"}:step)});continue;
      }
      await authority();if(!await own())throw new SiteDomainLaunchError("SITE_DOMAIN_OWNERSHIP_REQUIRED");
      await assertDomainRoutingBefore(action,plan,client);
      await update({phase:"routing_requested",safe_status:"preparing",routing_steps:[...row.routing_steps,{key:action.key,requestHash,status:"requested"}]});
      await authority();if(!await own())throw new SiteDomainLaunchError("SITE_DOMAIN_OWNERSHIP_REQUIRED");await client.mutate(action);await authority();
      if(action.key!=="refresh"&&!await routingActionApplied(action,plan,client))return safeDto(access,row);
      await update({routing_steps:row.routing_steps.map(step=>step.key===action.key?{...step,status:"applied"}:step)});
    }
    if(!await resolveDomainRouting(plan,request.signal)){await update({safe_status:"waiting_dns"});return safeDto(access,row);}
    const probe=await wordpress(true);
    if(!probe.probe||!await probeDomainBase(row.public_url,contextValue.route.base_identity,probe.probe,request.signal)){await update({safe_status:"waiting_tls"});return safeDto(access,row);}
    if(!row.proof_hash){const proofHash=domainHash({version:1,accountId:row.account_id,operationId:row.id,assignmentId:row.assignment_id,baseIdentity:contextValue.route.base_identity,routeFingerprint:plan.fingerprint,ownershipChallengeHash:domainHash([row.challenge_name,row.challenge_value])});await update({phase:"routing_verified",proof_hash:proofHash,safe_status:"preparing",instructions:[]});}
    remote=(await wordpress()).receipt;
    if(!remote.domain){
      await update({phase:"wordpress_staging",safe_status:"preparing"});
      remote=await postWordpress("stage");
    }
    if(remote.domain?.status!=="staged")throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
    if(row.phase!=="activation_requested")await update({phase:"wordpress_staged",safe_status:"preparing"});
    const verificationHash=await verifyPublic(remote,false);
    if(row.verification_hash&&row.verification_hash!==verificationHash)throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
    await update({phase:"activation_requested",safe_status:"preparing",verification_hash:verificationHash});
    remote=await postWordpress("activate");
    if(remote.domain?.status!=="live"||remote.domain.verificationHash!==verificationHash||await verifyPublic(remote,true)!==verificationHash)throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
    await update({phase:"live",safe_status:"live",instructions:[]});return safeDto(access,row);
  }catch(error){
    if(!request.signal.aborted&&row.phase!=="live"){
      const configuration=error instanceof SiteDomainLaunchError&&error.code==="SITE_DOMAIN_CONFIGURATION_REQUIRED";
      try{await update({safe_status:configuration?"needs_configuration":"needs_attention"});}catch{/* Preserve the durable requested step if account/authority/storage changed. */}
    }
    throw error instanceof SiteDomainLaunchError?error:new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED",503);
  }
}
