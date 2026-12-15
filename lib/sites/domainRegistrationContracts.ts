import type { DomainRegistrationQuote } from "./domainRegistrationPolicy";
export type DomainRegistrant={legalForm:"individual"|"corporation"|"association"|"other";firstName:string;lastName:string;organisationName:string|null;
  email:string;phone:string;language:"fr_FR"|"en_GB";address:{line1:string;line2:string|null;city:string;zip:string;country:string};
  nationalIdentificationNumber:string|null;vat:string|null;legalAge:true;authorisedRepresentative:true;accuracyConfirmed:true};
export type DomainRegistrationStep="cart"|"assign"|"contact"|"item"|"owner"|"age";
export type DomainQuoteRow={id:string;account_id:string;actor_id:string;site_id:string;launch_id:string;domain:string;idempotency_key:string;
  registrant_hash:string;registrant_enc:string;policy_hash:string;phase:"building"|"quoted"|"unknown"|"failed";version:number;
  inflight_step:DomainRegistrationStep|null;done_steps:DomainRegistrationStep[];cart_id:string|null;contact_id:number|null;item_id:number|null;quote:DomainRegistrationQuote|null;contracts:{name:string;url:string}[];last_error_code:string|null;created_at:string};
export type DomainOrderRow={id:string;account_id:string;actor_id:string;quote_id:string;site_id:string;launch_id:string;domain:string;
  quote_hash:string;registrant_hash:string;policy_hash:string;phase:"approved"|"checkout_requested"|"unknown"|"ordered"|"registered"|"cancelled"|"needs_attention";
  provider_order_id:number|null;version:number;approval:DomainRegistrationApproval & {contractHash?:string};receipt:DomainRegistrationReceipt|null;created_at:string;checkout_requested_at:string|null;
  billing_started_at:string|null;billing_item_id:string|null;billing_review:boolean;
  renewal_state:"pending"|"requested"|"ready"|"needs_configuration";renewal_requested_at:string|null;renewal_proof:Record<string,unknown>|null};
// The customer only approves the price and billing date. Registrar terms belong to the operator.
export type DomainPaymentApproval={quoteHash:string;policyHash:string;billingAccepted:true;amountCents:number;nextBillingAt:string};
export type DomainRegistrationApproval=DomainPaymentApproval & {registrantHash:string;contractsHash:string;contractsAccepted:true;waiveRetractationPeriod:true;holderConfirmed:true;registrarApprovalSource:"operator-v1"};
export type DomainRegistrationReceipt={version:1;domain:string;orderId:number;contactId:number;orderStatus:"delivered";observedAt:string;
  registrationExclTaxCents:number;registrationInclTaxCents:number;taxCents:number;renewalQuotedExclTaxCents:number;expiresAt:string|null;proofHash:string};
export type DomainRegistrationBilling={nextBillingAt:string;amountCents:number;status:"quoted"|"approved"|"pending"|"scheduled"|"review"};
export type PublicDomainQuote=Pick<DomainRegistrationQuote,
  "version"|"id"|"accountId"|"launchId"|"domain"|"duration"|"currency"|"quotedAt"|"expiresAt"|
  "registrationInclTaxCents"|"registrationExclTaxCents"|"taxCents"|"renewalExclTaxCents"|
  "quoteHash"|"contractsHash"|"registrantHash">;
export type DomainRegistrationState={ok:true;billing?:DomainRegistrationBilling|null;accountId:string;registrationAllowed:boolean;quote:null|{id:string;launchId:string;domain:string;idempotencyKey:string;phase:DomainQuoteRow["phase"];quote:PublicDomainQuote|null;policyHash:string};
  order:null|{id:string;quoteId:string;launchId:string;domain:string;phase:DomainOrderRow["phase"];version:number;orderId:number|null;receipt:Omit<DomainRegistrationReceipt,"contactId">|null;renewalReady:boolean;renewalState:DomainOrderRow["renewal_state"]}};
export class DomainPurchaseError extends Error{constructor(readonly code:"SITE_DOMAIN_REGISTRATION_INVALID_REQUEST"|"SITE_DOMAIN_REGISTRATION_UNAVAILABLE"|"SITE_DOMAIN_REGISTRATION_CONFLICT"|"SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE"|"SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED"|"SITE_DOMAIN_REGISTRATION_PRICE_CHANGED"|"SITE_DOMAIN_REGISTRATION_CONTACT_INVALID",readonly status=409){super(code);}}
export const registrationObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export const registrationUuid=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
export const registrationHash=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/u.test(v);
export function parseDomainRegistrant(v:unknown):DomainRegistrant{
 const bad=():never=>{throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_CONTACT_INVALID",400);};
 const text=(x:unknown,max=255):string=>{if(typeof x!=="string"||!x.trim()||x!==x.trim()||x.length>max||/[\u0000-\u001f\u007f<>]/u.test(x))bad();return x as string;};
 if(!registrationObject(v)||Object.keys(v).some(k=>!["legalForm","firstName","lastName","organisationName","email","phone","language","address","nationalIdentificationNumber","vat","legalAge","authorisedRepresentative","accuracyConfirmed"].includes(k))
   ||!["individual","corporation","association","other"].includes(String(v.legalForm))||!["fr_FR","en_GB"].includes(String(v.language))||v.legalAge!==true||v.authorisedRepresentative!==true||v.accuracyConfirmed!==true||!registrationObject(v.address))bad();
 const source=v as Record<string,unknown>,a=source.address as Record<string,unknown>;
 if(Object.keys(a).some(k=>!["line1","line2","city","zip","country"].includes(k)))bad();
 // OVH returns French numbers in E.164 as well as its dotted API format.
 // Canonicalise both before comparing the cart and registry identities.
 const email=text(source.email,254),country=text(a.country,2);
 const phone=text(source.phone,32).replace(/^\+33([1-9]\d{8})$/u,"+33.$1");
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)||!/^\+[1-9][0-9]{0,2}\.[0-9]{4,14}$/u.test(phone)||!/^[A-Z]{2}$/u.test(country))bad();
 const organisationName=source.organisationName==null?null:text(source.organisationName);if(source.legalForm!=="individual"&&!organisationName)bad();
 return{legalForm:source.legalForm as DomainRegistrant["legalForm"],firstName:text(source.firstName),lastName:text(source.lastName),organisationName,email,phone,language:source.language as DomainRegistrant["language"],
  address:{line1:text(a.line1),line2:a.line2==null?null:text(a.line2),city:text(a.city),zip:text(a.zip,32),country},nationalIdentificationNumber:source.nationalIdentificationNumber==null?null:text(source.nationalIdentificationNumber,128),vat:source.vat==null?null:text(source.vat,64),legalAge:true,authorisedRepresentative:true,accuracyConfirmed:true};
}
