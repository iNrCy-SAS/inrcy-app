import "server-only";
import {randomUUID} from "node:crypto";
import {encryptToken,decryptToken} from "@/lib/oauthCrypto";
import {requireSiteCreationAccess,requireSiteCreationRecoveryAccess} from "./creationAccess";
import type {SiteAccess} from "./access";
import {domainHash} from "./domainLaunchState";
import {readDomainRegistrationPolicy,assertDomainRegistrationApproval,type IncludedDomainRegistrationPolicy} from "./domainRegistrationPolicy";
import {createDomainRegistrarClient,type DomainRegistrarClient} from "./domainRegistrarClient";
import {createDomainRegistrationStore,listProfessionalDomainOrders,type DomainRegistrationStore,type RegistrationStoredState} from "./domainRegistrationStore";
import {isSiteAdminPilotAccount} from "./siteAdminPilotPrincipal";
import {buildIncludedRegistrationQuote,exactRegistrarCart,standardRegistrarOffer,registrationCheckoutHash,registrationContracts,type IncludedDomainQuote} from "./domainRegistrationQuote";
import {DomainPurchaseError,parseDomainRegistrant,registrationObject,registrationUuid,registrationHash,type DomainQuoteRow,type DomainRegistrationStep,type DomainRegistrationApproval,type DomainRegistrationState,type DomainRegistrationReceipt} from "./domainRegistrationContracts";
import {registrationBilling,lockBilling,billingSummary,scheduleDomainInvoice,type DomainBilling} from "./domainRegistrationBilling";
import {readDomainOperator,readOperatorContact,requireDomainOperator,type DomainOperator} from "./domainRegistrationOperator";
type Notify=typeof import("./domainOrderAlert").sendDomainOrderAlert;
type Runtime={operator:DomainOperator|null;notify:Notify;billing:DomainBilling;store:DomainRegistrationStore;provider:DomainRegistrarClient;policy:IncludedDomainRegistrationPolicy;now:()=>number;revalidate:()=>Promise<void>};
function fail(code:ConstructorParameters<typeof DomainPurchaseError>[0]="SITE_DOMAIN_REGISTRATION_CONFLICT",status=409):never{throw new DomainPurchaseError(code,status);}
const id=(v:unknown)=>registrationUuid(v)?v.toLowerCase():fail("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);
const positive=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>0?Number(v):fail("SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED",503);
function currentPolicy():IncludedDomainRegistrationPolicy{const p=readDomainRegistrationPolicy();if(p?.version!==2)fail("SITE_DOMAIN_REGISTRATION_UNAVAILABLE",503);return p;}
function registrant(q:DomainQuoteRow){try{const envelope=JSON.parse(decryptToken(q.registrant_enc));if(envelope.version!==1||envelope.purpose!=="included-domain-registrant"||envelope.accountId!==q.account_id||envelope.hash!==q.registrant_hash)throw Error();const parsed=parseDomainRegistrant(envelope.registrant);if(domainHash(parsed)!==q.registrant_hash)throw Error();return parsed;}catch{fail("SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED",503);}}
function quote(q:DomainQuoteRow):IncludedDomainQuote{const value=q.quote as IncludedDomainQuote|null;if(!value||value.policyVersion!==2||!registrationHash(value.cartHash))fail();const{quoteHash,...body}=value;if(domainHash(body)!==quoteHash||value.id!==q.id||value.accountId!==q.account_id||value.launchId!==q.launch_id||value.domain!==q.domain||value.registrantHash!==q.registrant_hash)fail();return value;}
// OVH can issue a distinct owner contact for each registered domain. The
// receipt keeps the approved cart contact. Verify the actual registry record
// against the full approved identity before invoicing, renewal or DNS.
async function verifiedDomainOwner(q:DomainQuoteRow,domain:unknown,provider:DomainRegistrarClient){
 if(!q.contact_id||!registrationObject(domain)||domain.domain!==q.domain||!registrationObject(domain.contactOwner))return false;
 const owner=domain.contactOwner.id;
 if(typeof owner!=="string"||!/^\d+$/.test(owner)||owner!==domain.whoisOwner||
    !Number.isSafeInteger(Number(owner))||Number(owner)<=0||String(Number(owner))!==owner)return false;
 const contact=await provider.contact(Number(owner));
 if(!registrationObject(contact)||contact.id!==Number(owner)||!registrationObject(contact.address))return false;
 const address=contact.address;if(Object.keys(address).some(k=>!["line1","line2","city","zip","country"].includes(k)&&address[k]!=null))return false;
 try{const actual=parseDomainRegistrant({legalForm:contact.legalForm,firstName:contact.firstName,lastName:contact.lastName,organisationName:contact.organisationName??null,email:contact.email,phone:contact.phone,language:contact.language,address:{line1:address.line1,line2:address.line2??null,city:address.city,zip:address.zip,country:address.country},
  nationalIdentificationNumber:(contact.legalForm==="individual"?contact.nationalIdentificationNumber:contact.companyNationalIdentificationNumber)??null,vat:contact.vat??null,legalAge:true,authorisedRepresentative:true,accuracyConfirmed:true});return domainHash(actual)===q.registrant_hash;}catch{return false;}
}
async function alertPending(state:RegistrationStoredState,r:Runtime,status:string) {
 const o=state.order;
 if(!o || !o.approval.billingAccepted) return;
 try {
  const claim=randomUUID();
  if(!await r.store.alert(o,status,claim))return;
  const accepted=await r.notify({id:o.id,domain:o.domain,providerOrderId:o.provider_order_id,amountCents:o.approval.amountCents,status});
  if(accepted)await r.store.alert(o,status,claim,true);
 }catch{ /* Durable order remains in the admin queue. Recovery retries after the mail lease. */ }
}
function publicQuote(value:DomainQuoteRow["quote"]) {
 if(!value)return null;
 const {version,id,accountId,launchId,domain,duration,currency,quotedAt,expiresAt,registrationInclTaxCents,
  registrationExclTaxCents,taxCents,renewalExclTaxCents,quoteHash,contractsHash,registrantHash}=value;
 return {version,id,accountId,launchId,domain,duration,currency,quotedAt,expiresAt,registrationInclTaxCents,
  registrationExclTaxCents,taxCents,renewalExclTaxCents,quoteHash,contractsHash,registrantHash};
}
function publicReceipt(receipt:DomainRegistrationReceipt|null) {
 if(!receipt)return null;
 const {contactId,...safe}=receipt;
 return contactId ? safe : null;
}
async function dto(access:SiteAccess,s:RegistrationStoredState,allowed=true,billing:DomainBilling=registrationBilling):Promise<DomainRegistrationState>{
 if(allowed&&!access.canManageInfrastructure)allowed=(await import("./siteProfessionalDomains")).siteProfessionalRegistrationEnabled();
 const delivered=s.order&&s.order.phase!=="cancelled"?s.order:null;
 const current=!delivered && allowed && s.quote?.phase==="quoted" && s.quote.quote ? await billing.read(access).catch(()=>null) : null;
 return{ok:true,billing:delivered?billingSummary(delivered):current&&s.quote?.quote?{nextBillingAt:current.nextBillingAt,amountCents:s.quote.quote.registrationInclTaxCents,status:"quoted"}:null,accountId:access.accountId,registrationAllowed:allowed,quote:s.quote?{id:s.quote.id,launchId:s.quote.launch_id,domain:s.quote.domain,idempotencyKey:s.quote.idempotency_key,phase:s.quote.inflight_step?"unknown":s.quote.phase,quote:publicQuote(s.quote.quote),policyHash:s.quote.policy_hash}:null,
 order:s.order?{id:s.order.id,quoteId:s.order.quote_id,launchId:s.order.launch_id,domain:s.order.domain,phase:s.order.phase,version:s.order.version,orderId:s.order.provider_order_id,receipt:publicReceipt(s.order.receipt),renewalReady:s.order.renewal_state==="ready",renewalState:s.order.renewal_state}:null};
}
export function createDomainRegistrationRuntime(access:SiteAccess,signal:AbortSignal,revalidate:()=>Promise<void>,overrides:Partial<Omit<Runtime,"revalidate">>={}):Runtime{
 return{operator:overrides.operator===undefined?readDomainOperator():overrides.operator,
  notify:overrides.notify??(async input=>(await import("./domainOrderAlert")).sendDomainOrderAlert(input)),
  billing:overrides.billing??registrationBilling,store:overrides.store??createDomainRegistrationStore(access,signal),provider:overrides.provider??createDomainRegistrarClient(signal),policy:overrides.policy??currentPolicy(),now:overrides.now??Date.now,revalidate};
}
function policyMatches(q:DomainQuoteRow,r:Runtime){if(q.policy_hash!==domainHash(r.policy))fail("SITE_DOMAIN_REGISTRATION_PRICE_CHANGED");}
function assertApproval(q:IncludedDomainQuote,approval:Parameters<typeof assertDomainRegistrationApproval>[1],r:Runtime){try{assertDomainRegistrationApproval(q,approval,r.policy,r.now());}catch{fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE");}}
async function readConfigurations(q:DomainQuoteRow,item:unknown,r:Runtime){if(!registrationObject(item)||!Array.isArray(item.configurations)||![2,3].includes(item.configurations.length))fail("SITE_DOMAIN_REGISTRATION_CONTACT_INVALID",400);return Promise.all(item.configurations.map(v=>r.provider.configuration(q.cart_id!,q.item_id!,positive(v))));}
export async function buildDomainRegistrationQuote(access:SiteAccess,launchId:string,key:string,signal:AbortSignal,r:Runtime):Promise<DomainRegistrationState>{
 await r.revalidate();
 if(!access.canManageInfrastructure){
  // Reject a foreign launch or a non-monthly plan before creating any OVH cart.
  await r.store.read(id(launchId));
  const contract=await r.billing.read(access);
  if(!contract||!(Date.parse(contract.nextBillingAt)>r.now()))fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE");
  await r.revalidate();
 }
 const parsed=await readOperatorContact(r.provider,requireDomainOperator(r.operator)),hash=domainHash(parsed);await r.revalidate();
 let state=await r.store.begin({id:randomUUID(),key:id(key),launchId:id(launchId),registrantHash:hash,registrantEnc:encryptToken(JSON.stringify({version:1,purpose:"included-domain-registrant",accountId:access.accountId,hash,registrant:parsed})),policyHash:domainHash(r.policy)});
 state=await continueQuote(state,signal,r);return dto(access,state,true,r.billing);
}
async function continueQuote(initial:RegistrationStoredState,signal:AbortSignal,r:Runtime){
 let state=initial,q=state.quote!;policyMatches(q,r);const contact=registrant(q);if(q.phase!=="building"||q.inflight_step)return state;
 const operator=requireDomainOperator(r.operator);
 if(q.contact_id!==null && q.contact_id!==operator.contactId)fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE");
 await readOperatorContact(r.provider,operator,q.registrant_hash);
 const deadline=r.now()+90000;
 async function step(name:DomainRegistrationStep,payload:unknown,work:(before:()=>Promise<void>)=>Promise<unknown>,result:(value:unknown)=>Record<string,unknown>){
  if(q.done_steps.includes(name))return;signal.throwIfAborted();if(r.now()>deadline-15000)return;
  const hash=domainHash({name,payload});let marked=false;
  const value=await work(async()=>{await r.revalidate();policyMatches(q,r);state=await r.store.step(q,name,hash,null);q=state.quote!;marked=true;});
  if(!marked)fail();state=await r.store.step(q,name,hash,result(value));q=state.quote!;
 }
 await step("cart",{description:"iNrCy domain "+q.id},before=>r.provider.createCart("iNrCy domain "+q.id,new Date(r.now()+15*60000).toISOString(),before),value=>{if(!registrationObject(value)||!registrationUuid(value.cartId)||!Array.isArray(value.items)||value.items.length||!Number.isFinite(Date.parse(String(value.expire)))||Date.parse(String(value.expire))<=r.now())fail();return{cartId:value.cartId};});
 if(!q.cart_id)return state;
 await step("assign",{cart:q.cart_id},before=>r.provider.assign(q.cart_id!,before),()=>({acknowledged:true}));
 if(!q.done_steps.includes("assign"))return state;
 if(!q.done_steps.includes("contact")){await r.revalidate();await r.provider.checkContact(q.domain,contact);}
 // Reuse the verified corporate contact. The customer never supplies or creates an OVH identity.
 await step("contact",{registrantHash:q.registrant_hash,contactId:operator.contactId},async before=>{await before();return{id:operator.contactId};},v=>{if(!registrationObject(v))fail();return{id:positive(v.id)};});
 if(!q.contact_id)return state;
 if(!q.done_steps.includes("item")){const offer=standardRegistrarOffer(await r.provider.offers(q.cart_id,q.domain));if(offer.renewal>r.policy.maxRenewalExclTaxCents)fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE");await step("item",{domain:q.domain,duration:"P1Y",quantity:1,pricingMode:offer.pricingMode},before=>r.provider.addDomain(q.cart_id!,q.domain,offer.pricingMode,before),v=>{if(!registrationObject(v)||v.cartId!==q.cart_id)fail();return{id:positive(v.itemId)};});}
 if(!q.item_id)return state;
 const required=await r.provider.required(q.cart_id,q.item_id);
 if(!Array.isArray(required)||required.length>20||required.some(v=>!registrationObject(v)||
    (!["OWNER_CONTACT","OWNER_LEGAL_AGE","ADMIN_ACCOUNT","TECH_ACCOUNT","DNS"].includes(String(v.label))
     &&!(v.required===false&&(v.label==="zone_file"||v.label==="zone_records")))))fail("SITE_DOMAIN_REGISTRATION_CONTACT_INVALID",400);
 await step("owner",{contactId:q.contact_id},before=>r.provider.configure(q.cart_id!,q.item_id!,"OWNER_CONTACT","/me/contact/"+q.contact_id,before),v=>{if(!registrationObject(v)||v.label!=="OWNER_CONTACT"||v.value!=="/me/contact/"+q.contact_id)fail();return{acknowledged:true};});
 await step("age",{legalAge:true},before=>r.provider.configure(q.cart_id!,q.item_id!,"OWNER_LEGAL_AGE","true",before),v=>{if(!registrationObject(v)||v.label!=="OWNER_LEGAL_AGE"||v.value!=="true")fail();return{acknowledged:true};});
 if(q.done_steps.length!==6)return state;
 await r.revalidate();const[offers,cart,item,checkout]=await Promise.all([r.provider.offers(q.cart_id,q.domain),r.provider.cart(q.cart_id),r.provider.item(q.cart_id,q.item_id),r.provider.dryRun(q.cart_id)]);signal.throwIfAborted();
 const configurations=await readConfigurations(q,item,r),built=buildIncludedRegistrationQuote(q,r.policy,offers,cart,item,checkout,r.now(),configurations);requireDomainOperator(operator,built.contractsHash);await r.revalidate();return r.store.complete(q,built,registrationContracts(checkout));
}
export async function resumeDomainRegistrationQuote(access:SiteAccess,launchId:string,quoteId:string,signal:AbortSignal,r:Runtime){await r.revalidate();let state=await r.store.read(id(launchId),id(quoteId));state=await continueQuote(state,signal,r);return dto(access,state,true,r.billing);}
function approvalInput(v:unknown,expected:IncludedDomainQuote,r:Runtime):DomainRegistrationApproval {
 if(!registrationObject(v)||Object.keys(v).sort().join(",")!=="amountCents,billingAccepted,nextBillingAt,policyHash,quoteHash"
   ||!registrationHash(v.quoteHash)||!registrationHash(v.policyHash)||v.billingAccepted!==true
   ||!Number.isSafeInteger(v.amountCents)||typeof v.nextBillingAt!=="string")fail("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);
 const operator=requireDomainOperator(r.operator,expected.contractsHash);
 return {quoteHash:v.quoteHash,policyHash:v.policyHash,billingAccepted:true,amountCents:Number(v.amountCents),nextBillingAt:v.nextBillingAt,
  registrarApprovalSource:"operator-v1",registrantHash:expected.registrantHash,contractsHash:expected.contractsHash,
  contractsAccepted:true,waiveRetractationPeriod:operator.waiveRetractationPeriod,holderConfirmed:operator.representativeConfirmed};
}
async function verifyOperator(q:DomainQuoteRow,expected:IncludedDomainQuote,r:Runtime) {
 const operator=requireDomainOperator(r.operator,expected.contractsHash);
 if(q.contact_id!==operator.contactId)fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE");
 await readOperatorContact(r.provider,operator,q.registrant_hash);
}
export async function approveDomainRegistration(access:SiteAccess,launchId:string,quoteId:string,approval:unknown,signal:AbortSignal,r:Runtime){
 await r.revalidate();const before=await r.store.read(id(launchId),id(quoteId)),q=before.quote!;policyMatches(q,r);const value=quote(q),approved=approvalInput(approval,value,r);
 await verifyOperator(q,value,r);
 assertApproval(value,{...approved,accountId:access.accountId,launchId:q.launch_id},r);if(approved.contractsHash!==value.contractsHash)fail();
 const contractHash=lockBilling(access,await r.billing.read(access),approved,value,r.now());
 await r.revalidate();const state=await r.store.approve(q.id,{...approved,contractHash},r.policy.maxRegistrationExclTaxCents,r.policy.maxRenewalExclTaxCents);return executeOrder(access,state,signal,r);
}
async function executeOrder(access:SiteAccess,initial:RegistrationStoredState,signal:AbortSignal,r:Runtime):Promise<DomainRegistrationState>{
 let state=initial,o=state.order!;const q=state.quote!;if(!o||o.quote_id!==q.id)fail();await r.revalidate();if(o.phase==="registered")return completeRegisteredOrder(access,state,r);if(o.phase==="needs_attention")await alertPending(state,r,"needs_attention");
 if(["cancelled","needs_attention"].includes(o.phase))return dto(access,state,true,r.billing);
 const expected=quote(q);
 if(o.phase==="approved"){
  if(o.approval.registrarApprovalSource!=="operator-v1")fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE");
  await verifyOperator(q,expected,r);
  policyMatches(q,r);assertApproval(expected,{...o.approval,accountId:access.accountId,launchId:q.launch_id},r);
  const[cart,item,checkout]=await Promise.all([r.provider.cart(q.cart_id!),r.provider.item(q.cart_id!,q.item_id!),r.provider.dryRun(q.cart_id!)]);
  const configurations=await readConfigurations(q,item,r);
  if(domainHash(exactRegistrarCart(q,cart,item,configurations))!==expected.cartHash||registrationCheckoutHash(checkout)!==expected.checkoutHash||!registrationObject(checkout)||checkout.orderId!=null)fail("SITE_DOMAIN_REGISTRATION_PRICE_CHANGED");
  if(!Object.hasOwn(o,"billing_started_at")||!o.approval.billingAccepted||lockBilling(access,await r.billing.read(access),o.approval,expected,r.now())!==o.approval.contractHash)fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE");
  let dispatchAuthorized=false;
  try{
   const ack=await r.provider.checkout(q.cart_id!,async()=>{
    await r.revalidate();state=await r.store.markCheckout(o);o=state.order!;dispatchAuthorized=true;
   });
   if(!registrationObject(ack)||!Number.isSafeInteger(ack.orderId)||Number(ack.orderId)<1)fail("SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED",503);
   if(registrationCheckoutHash(ack)!==expected.checkoutHash){state=await r.store.observe(o,"needs_attention",positive(ack.orderId));await alertPending(state,r,"needs_attention");return dto(access,state,true,r.billing);}
   state=await r.store.observe(o,"ordered",positive(ack.orderId));o=state.order!;
  }catch(error){
   // A concurrent/failed mark cannot authorize a second checkout. Its persisted state is authoritative.
   state=await r.store.read(q.launch_id,q.id);o=state.order!;
   if(o.phase==="approved")throw error;
   // Another request may still be awaiting OVH. Do not invalidate its version or
   // report an uncertain purchase merely because this caller lost the lock.
   if(!dispatchAuthorized)return dto(access,state,true,r.billing);
   if(o.phase==="checkout_requested")state=await r.store.observe(o,"unknown",o.provider_order_id);
   await alertPending(state,r,"unknown");return dto(access,state,true,r.billing);
  }
 }
 if(!state.order?.provider_order_id){
  // GET checkout may expose a previously generated order. Only an exact positive link is adopted.
  let observed:unknown;try{observed=await r.provider.dryRun(q.cart_id!);}catch{await alertPending(state,r,"unavailable");return dto(access,state,true,r.billing);}
  if(!registrationObject(observed)||!Number.isSafeInteger(observed.orderId)||Number(observed.orderId)<1||registrationCheckoutHash(observed)!==expected.checkoutHash){await alertPending(state,r,"unknown");return dto(access,state,true,r.billing);}
  await r.revalidate();state=await r.store.observe(state.order!,"ordered",positive(observed.orderId));
 }
 o=state.order!;signal.throwIfAborted();await r.revalidate();const status=await r.provider.orderStatus(o.provider_order_id!).catch(()=>"unavailable");
 if(status!=="delivered"){
  const known=typeof status==="string"&&["notPaid","checking","delivering","documentsRequested","cancelling","cancelled","unknown","unavailable"].includes(status)?status:"unknown";
  if(known!=="delivering"&&(known!=="checking"||r.now()-Date.parse(o.created_at)>900000))await alertPending(state,r,known);
  return dto(access,state,true,r.billing);
 }
 const domain=await r.provider.registeredDomain(q.domain);
 if(!registrationObject(domain)||domain.domain!==q.domain||domain.state!=="ok"||domain.suspensionState!=="not_suspended"
  ||typeof domain.expirationDate!=="string"||!Number.isFinite(Date.parse(domain.expirationDate))||Date.parse(domain.expirationDate)<=r.now()||!await verifiedDomainOwner(q,domain,r.provider)){await alertPending(state,r,"needs_attention");return dto(access,state,true,r.billing);}
 const body={version:1 as const,domain:q.domain,orderId:o.provider_order_id!,contactId:q.contact_id!,orderStatus:"delivered"as const,observedAt:new Date(r.now()).toISOString(),registrationExclTaxCents:expected.registrationExclTaxCents,registrationInclTaxCents:expected.registrationInclTaxCents,taxCents:expected.taxCents,renewalQuotedExclTaxCents:expected.renewalExclTaxCents,expiresAt:domain.expirationDate};
 const receipt:DomainRegistrationReceipt={...body,proofHash:domainHash({...body,registrantHash:q.registrant_hash,quoteHash:expected.quoteHash})};await r.revalidate();state=await r.store.observe(o,"registered",o.provider_order_id,receipt);return completeRegisteredOrder(access,state,r);
}
async function completeRegisteredOrder(access:SiteAccess,state:RegistrationStoredState,r:Runtime) {
 const scheduled=await scheduleDomainInvoice(access,state,quote(state.quote!),r);
 return dto(access,await ensureManualRenewal(scheduled,r),true,r.billing);
}
function exactManual(domain:unknown,service:unknown,q:DomainQuoteRow){return registrationObject(domain)&&registrationObject(service)&&domain.domain===q.domain&&service.domain===q.domain&&Number.isSafeInteger(service.serviceId)&&service.serviceId===domain.serviceId&&service.status==="ok"&&domain.renewalState==="manual_renew"&&registrationObject(service.renew)
 &&service.renew.automatic===false&&service.renew.manualPayment===true&&service.renew.forced===false&&service.renew.deleteAtExpiration===false;}
async function ensureManualRenewal(initial:RegistrationStoredState,r:Runtime){
 let state=initial,o=state.order!;const q=state.quote!;if(o.renewal_state==="ready")return state;
 const sameActiveService=(domain:unknown,service:unknown)=>registrationObject(domain)&&registrationObject(service)
  &&domain.domain===q.domain&&service.domain===q.domain&&Number.isSafeInteger(service.serviceId)&&Number(service.serviceId)>0
  &&service.serviceId===domain.serviceId&&service.status==="ok"&&domain.state==="ok"&&domain.suspensionState==="not_suspended"
  &&typeof domain.expirationDate==="string"&&Date.parse(domain.expirationDate)>r.now();
 await r.revalidate();let[domain,service]=await Promise.all([r.provider.registeredDomain(q.domain),r.provider.serviceInfo(q.domain)]);
 if(!sameActiveService(domain,service)||!await verifiedDomainOwner(q,domain,r.provider))return state;
 if(!exactManual(domain,service,q)&&o.renewal_state==="pending"&&registrationObject(domain)&&registrationObject(service)&&domain.domain===q.domain&&service.domain===q.domain&&service.serviceId===domain.serviceId
  &&registrationObject(service.renew)&&service.renew.automatic===true&&service.renew.forced===false&&service.renew.deleteAtExpiration===false&&(service.renew.period===null||Number.isSafeInteger(service.renew.period))){
  try{await r.provider.manualRenew(q.domain,service.renew.period as number|null,async()=>{await r.revalidate();state=await r.store.markRenewal(o);o=state.order!;});}catch{/* The setting may have changed. Reconcile only; never submit this mutation twice. */}
  [domain,service]=await Promise.all([r.provider.registeredDomain(q.domain),r.provider.serviceInfo(q.domain)]);
  if(!sameActiveService(domain,service)||!await verifiedDomainOwner(q,domain,r.provider))return state;
 }
 if(exactManual(domain,service,q)&&registrationObject(domain)&&registrationObject(service)&&registrationObject(service.renew)){
  const body={domain:q.domain,serviceId:service.serviceId,renewalState:domain.renewalState,automatic:false,manualPayment:true,forced:false,deleteAtExpiration:false,observedAt:new Date(r.now()).toISOString()};
  await r.revalidate();state=await r.store.observeRenewal(o,{...body,proofHash:domainHash({...body,orderId:o.provider_order_id,contactHash:q.registrant_hash})});
 }return state;
}
export async function refreshDomainRegistrationOrder(access:SiteAccess,launchId:string,orderId:string,signal:AbortSignal,r:Runtime){
 await r.revalidate();
 const state=await r.store.read(id(launchId));
 if(state.order?.id!==id(orderId)||!state.order.checkout_requested_at||state.order.phase==="approved")fail();
 return executeOrder(access,state,signal,r);
}
export async function resumeDomainRegistrationOrder(access:SiteAccess,launchId:string,orderId:string,signal:AbortSignal,r:Runtime){await r.revalidate();const state=await r.store.read(id(launchId));if(state.order?.id!==id(orderId))fail();return executeOrder(access,state,signal,r);}
export async function cancelDomainRegistrationOrder(access:SiteAccess,launchId:string,orderId:string,expectedVersion:unknown,r:Runtime){await r.revalidate();const state=await r.store.read(id(launchId));if(state.order?.id!==id(orderId)||state.order.version!==expectedVersion)fail();return dto(access,await r.store.cancel(state.order),true,r.billing);}
async function assertRegistrarPrincipal(access:SiteAccess,signal:AbortSignal,purchase=true){
 signal.throwIfAborted();
 if(isSiteAdminPilotAccount(access.accountId)){
  if(!access.canManageInfrastructure||access.actorId!==access.accountId)fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE",403);
  return;
 }
 if(access.canManageInfrastructure)fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE",403);
 const {requireSiteDomainOwner}=await import("./siteProfessionalDomains");
 await requireSiteDomainOwner(access,signal,purchase);
}
async function httpRuntime(request:Request,intent:"track"|"resume"|"purchase"){
 const access=await requireSiteCreationAccess(request),signal=AbortSignal.any([request.signal,AbortSignal.timeout(105000)]);
 // A resume may finish renewal on a delivered order or send an approved order.
 // When purchases are paused it must go through the post-dispatch guard below.
 const purchase=intent==="purchase"||intent==="resume"&&(access.canManageInfrastructure||
   (await import("./siteProfessionalDomains")).siteProfessionalRegistrationEnabled());
 await assertRegistrarPrincipal(access,signal,purchase);
 const revalidate=async()=>{
  signal.throwIfAborted();
  const fresh=await requireSiteCreationAccess(request);
  if(fresh.accountId!==access.accountId||fresh.actorId!==access.actorId)fail();
  await assertRegistrarPrincipal(fresh,signal,purchase);
 };
 return {access,signal,revalidate,purchase};
}
export async function readDomainRegistrationState(request:Request,launchId:string){const{access,signal}=await httpRuntime(request,"track");let allowed=true;try{currentPolicy();requireDomainOperator(readDomainOperator());createDomainRegistrarClient(signal);}catch{allowed=false;}return dto(access,await createDomainRegistrationStore(access,signal).read(id(launchId)),allowed);}
export async function mutateDomainRegistration(request:Request,body:Record<string,unknown>){
 const intent=body.action==="refresh"||body.action==="cancel"?"track":body.action==="resume"?"resume":"purchase";
 const{access,signal,revalidate,purchase}=await httpRuntime(request,intent),launch=id(body.launchId),runtime=()=>createDomainRegistrationRuntime(access,signal,revalidate);
 const exact=(keys:string[])=>{if(Object.keys(body).sort().join(",")!==["action","launchId",...keys].sort().join(","))fail("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);};
 if(body.action==="quote"){exact(["idempotencyKey"]);return buildDomainRegistrationQuote(access,launch,id(body.idempotencyKey),signal,runtime());}
 if(body.action==="resumeQuote"){exact(["quoteId"]);return resumeDomainRegistrationQuote(access,launch,id(body.quoteId),signal,runtime());}
 if(body.action==="approve"){exact(["quoteId","approval"]);return approveDomainRegistration(access,launch,id(body.quoteId),body.approval,signal,runtime());}
 if(body.action==="refresh"||body.action==="resume"&&!purchase){exact(["orderId"]);return refreshDomainRegistrationOrder(access,launch,id(body.orderId),signal,runtime());}
 if(body.action==="resume"){exact(["orderId"]);return resumeDomainRegistrationOrder(access,launch,id(body.orderId),signal,runtime());}
 if(body.action==="cancel"){exact(["orderId","expectedVersion"]);return cancelDomainRegistrationOrder(access,launch,id(body.orderId),body.expectedVersion,runtime());}return fail("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);
}
export async function recoverIncludedDomainOrder(accountId:string,actorId:string,launchId:string,orderId:string,signal:AbortSignal){const revalidate=async()=>{await requireSiteCreationRecoveryAccess(accountId,actorId,{signal,infrastructureOnly:true});},access=await requireSiteCreationRecoveryAccess(accountId,actorId,{signal,infrastructureOnly:true});return resumeDomainRegistrationOrder(access,launchId,orderId,signal,createDomainRegistrationRuntime(access,signal,revalidate));}
/** Only explicit persisted approvals enter this account-bound queue. Drafts and quote preparation never do. */
export async function runIncludedDomainRegistrationRecovery(accountId:string,actorId:string,signal:AbortSignal){const access=await requireSiteCreationRecoveryAccess(accountId,actorId,{signal,infrastructureOnly:true}),rows=await createDomainRegistrationStore(access,signal).listRecovery(),results:{id:string;status:string}[]=[];
 for(const row of rows){signal.throwIfAborted();try{const result=await recoverIncludedDomainOrder(accountId,actorId,row.launchId,row.id,AbortSignal.any([signal,AbortSignal.timeout(45000)]));results.push({id:row.id,status:result.order?.phase??"waiting"});}catch{signal.throwIfAborted();results.push({id:row.id,status:"waiting"});}}
 return{status:rows.length?"processed":"idle",orders:results};
}
async function professionalRecoveryAccess(accountId:string,actorId:string,signal:AbortSignal){
 if(isSiteAdminPilotAccount(accountId))fail("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE",403);
 const fresh=await requireSiteCreationRecoveryAccess(accountId,actorId,{signal,professionalCreation:true});
 if(fresh.accountId!==accountId||fresh.actorId!==actorId)fail();
 await assertRegistrarPrincipal(fresh,signal,false);
 return fresh;
}

/** A worker can only refresh an existing checkout. Only a user action can send
 * the first OVH order, even after a crash immediately following approval. */
export async function runProfessionalDomainRegistrationRecovery(parentSignal:AbortSignal){
 const {siteProfessionalDomainsEnabled}=await import("./siteProfessionalDomains");
 if(!siteProfessionalDomainsEnabled())return {orders:0,retryPending:0};
 const signal=AbortSignal.any([parentSignal,AbortSignal.timeout(45000)]);
 const rows=await listProfessionalDomainOrders(signal);
 const results=await Promise.allSettled(rows.map(async ({accountId,actorId,launchId,id})=>{
  const revalidate=async()=>{await professionalRecoveryAccess(accountId,actorId,signal);};
  const access=await professionalRecoveryAccess(accountId,actorId,signal);
  const runtime=createDomainRegistrationRuntime(access,signal,revalidate);
  const result=await refreshDomainRegistrationOrder(access,launchId,id,signal,runtime);
  return result.order?.phase==="registered" && result.order.renewalReady && result.billing?.status==="scheduled";
 }));
 parentSignal.throwIfAborted();
 return {orders:results.length,retryPending:results.filter(result=>result.status==="rejected"||!result.value).length};
}

export async function readIncludedDomainAttestation(access:SiteAccess,input:{launchId:string;domain:string},signal:AbortSignal,dependencies?:{store:DomainRegistrationStore;provider:DomainRegistrarClient;revalidate:()=>Promise<void>;now?:()=>number}){
 const revalidate=dependencies?.revalidate??(async()=>{
  if(isSiteAdminPilotAccount(access.accountId))await requireSiteCreationRecoveryAccess(access.accountId,access.actorId,{signal,infrastructureOnly:true});
  else await professionalRecoveryAccess(access.accountId,access.actorId,signal);
 });
 const now=dependencies?.now??Date.now;await revalidate();const s=await(dependencies?.store??createDomainRegistrationStore(access,signal)).read(id(input.launchId)),o=s.order,q=s.quote;
 if(!o||!q||o.phase!=="registered"||o.renewal_state!=="ready"||q.domain!==input.domain||!o.receipt)return null;
 const provider=dependencies?.provider??createDomainRegistrarClient(signal),domain=await provider.registeredDomain(q.domain);
 if(!await verifiedDomainOwner(q,domain,provider))return null;
 await revalidate();
 if(!registrationObject(domain)||domain.domain!==q.domain||domain.state!=="ok"||domain.suspensionState!=="not_suspended"||domain.renewalState!=="manual_renew"||!Number.isFinite(Date.parse(String(domain.expirationDate)))||Date.parse(String(domain.expirationDate))<=now())return null;
 const body={accountId:access.accountId,launchId:q.launch_id,domain:q.domain,orderId:o.provider_order_id!,contactHash:q.registrant_hash,registeredAt:o.receipt.observedAt,observedAt:new Date(now()).toISOString(),expiresAt:String(domain.expirationDate)};
 return{...body,proofHash:domainHash({...body,registrationProofHash:o.receipt.proofHash})};
}
