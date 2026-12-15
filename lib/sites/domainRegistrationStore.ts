import "server-only";
import {siteAdminDatabase} from "./siteAdminDatabase";
import {isSiteAdminPilotAccount} from "./siteAdminPilotPrincipal";
import type {SiteAccess} from "./access";
import {registrationObject,registrationUuid,registrationHash,DomainPurchaseError,type DomainQuoteRow,type DomainOrderRow,type DomainRegistrationStep,type DomainRegistrationApproval,type DomainRegistrationReceipt} from "./domainRegistrationContracts";
import type {DomainRegistrationQuote} from "./domainRegistrationPolicy";
type Client={rpc(name:string,args:Record<string,unknown>):{abortSignal(signal:AbortSignal):PromiseLike<{data:unknown;error:{message?:string}|null}>}};
export type RegistrationStoredState={quote:DomainQuoteRow|null;order:DomainOrderRow|null};

/** The database returns identifiers only. No account or provider data may be passed by the caller. */
export async function listProfessionalDomainOrders(signal:AbortSignal,client:Client=siteAdminDatabase as unknown as Client) {
 const result=await client.rpc("site_domain_professional_order_pending",{}).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(10000)]));
 if(result.error||!Array.isArray(result.data)||result.data.length>2)
  throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_UNAVAILABLE",503);
 const seen=new Set<string>();
 return result.data.map((row:unknown)=>{
  if(!registrationObject(row)||!registrationUuid(row.id)||seen.has(row.id)||!registrationUuid(row.launch_id)
    ||!registrationUuid(row.actor_id)||!registrationUuid(row.account_id)||isSiteAdminPilotAccount(row.account_id.toLowerCase()))
   throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_CONFLICT");
  seen.add(row.id);
  return {id:row.id,launchId:row.launch_id,actorId:row.actor_id,accountId:row.account_id};
 });
}
export function createDomainRegistrationStore(access:SiteAccess,signal:AbortSignal,client:Client=siteAdminDatabase as unknown as Client){
 const scoped={p_account_id:access.accountId,p_actor_id:access.actorId};
 const parse=(v:unknown):RegistrationStoredState=>{
  if(!registrationObject(v)||!Object.hasOwn(v,"quote")||!Object.hasOwn(v,"order"))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED",503);
  for(const name of["quote","order"]as const){const row=v[name];if(row!==null&&(!registrationObject(row)||!registrationUuid(row.id)||row.account_id!==access.accountId||row.actor_id!==access.actorId||!registrationUuid(row.launch_id)||!registrationUuid(row.site_id)||!Number.isSafeInteger(row.version)||Number(row.version)<1))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED",503);}
  const q=v.quote as DomainQuoteRow|null,o=v.order as DomainOrderRow|null;
  if(q&&(!registrationHash(q.registrant_hash)||!registrationHash(q.policy_hash)||typeof q.registrant_enc!=="string"||!Array.isArray(q.done_steps)||!Array.isArray(q.contracts)||q.contracts.length>16||!["building","quoted","unknown","failed"].includes(q.phase)))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED",503);
  if(o&&(!q||o.quote_id!==q.id||o.launch_id!==q.launch_id||o.site_id!==q.site_id||o.domain!==q.domain||!["approved","checkout_requested","unknown","ordered","registered","cancelled","needs_attention"].includes(o.phase)))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED",503);
  return{quote:q,order:o};
 };
 async function rpc(name:string,args:Record<string,unknown>){const result=await client.rpc(name,{...scoped,...args}).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(15000)]));
  if(result.error){const allowed=["SITE_DOMAIN_REGISTRATION_CONFLICT","SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE","SITE_DOMAIN_REGISTRATION_INVALID_REQUEST"],code=allowed.includes(result.error.message??"")?result.error.message as ConstructorParameters<typeof DomainPurchaseError>[0]:"SITE_DOMAIN_REGISTRATION_UNAVAILABLE";throw new DomainPurchaseError(code,code==="SITE_DOMAIN_REGISTRATION_INVALID_REQUEST"?400:code==="SITE_DOMAIN_REGISTRATION_UNAVAILABLE"?503:409);}return parse(result.data);}
 return{
  async read(launchId:string,quoteId:string|null=null){
   const state=await rpc("site_domain_registration_state",{p_launch_id:launchId,p_quote_id:quoteId});
   if(state.quote && state.quote.launch_id!==launchId || quoteId && state.quote?.id!==quoteId)
    throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_CONFLICT");
   return state;
  },
  begin:(v:{id:string;key:string;launchId:string;registrantHash:string;registrantEnc:string;policyHash:string})=>rpc("site_domain_quote_begin",{p_id:v.id,p_key:v.key,p_launch_id:v.launchId,p_registrant_hash:v.registrantHash,p_registrant_enc:v.registrantEnc,p_policy_hash:v.policyHash}),
  step:(q:DomainQuoteRow,step:DomainRegistrationStep,payloadHash:string,result:Record<string,unknown>|null)=>rpc("site_domain_quote_step",{p_id:q.id,p_version:q.version,p_step:step,p_payload_hash:payloadHash,p_result:result}),
  complete:(q:DomainQuoteRow,quote:DomainRegistrationQuote,contracts:{name:string;url:string}[])=>rpc("site_domain_quote_complete",{p_id:q.id,p_version:q.version,p_quote:quote,p_contracts:contracts}),
  approve:(quoteId:string,approval:DomainRegistrationApproval & {contractHash:string},maxPurchase:number,maxRenewal:number)=>rpc("site_domain_order_approve",{p_quote_id:quoteId,p_approval:approval,p_max_purchase:maxPurchase,p_max_renewal:maxRenewal}),
  billing:(o:DomainOrderRow,action:"start"|"scheduled"|"review",item:string|null=null)=>rpc("site_domain_order_billing",{p_id:o.id,p_action:action,p_item:item}),
  markCheckout:(o:DomainOrderRow)=>rpc("site_domain_order_mark_checkout",{p_id:o.id,p_version:o.version}),
  observe:(o:DomainOrderRow,phase:"unknown"|"ordered"|"registered"|"needs_attention",orderId:number|null,receipt:DomainRegistrationReceipt|null=null)=>rpc("site_domain_order_observe",{p_id:o.id,p_version:o.version,p_phase:phase,p_order_id:orderId,p_receipt:receipt}),
  cancel:(o:DomainOrderRow)=>rpc("site_domain_order_cancel",{p_id:o.id,p_version:o.version}),
  markRenewal:(o:DomainOrderRow)=>rpc("site_domain_order_manual_renew_mark",{p_id:o.id,p_version:o.version}),
  observeRenewal:(o:DomainOrderRow,proof:Record<string,unknown>)=>rpc("site_domain_order_manual_renew_observe",{p_id:o.id,p_version:o.version,p_proof:proof}),
  async alert(order:DomainOrderRow,status:string,claim:string,sent=false) {
   const result=await client.rpc("site_domain_order_alert",{...scoped,p_id:order.id,p_status:status,p_claim:claim,p_sent:sent})
     .abortSignal(AbortSignal.any([signal,AbortSignal.timeout(10000)]));
   return !result.error && result.data===true;
  },
  async listRecovery(){const result=await client.rpc("site_domain_order_recovery_list",{...scoped,p_limit:4}).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(15000)]));
   if(result.error||!Array.isArray(result.data)||result.data.length>4||result.data.some(v=>!registrationObject(v)||!registrationUuid(v.id)||!registrationUuid(v.launch_id)))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_UNAVAILABLE",503);
   return result.data.map(v=>({id:String(v.id),launchId:String(v.launch_id)}));},
 };
}
export type DomainRegistrationStore=ReturnType<typeof createDomainRegistrationStore>;
