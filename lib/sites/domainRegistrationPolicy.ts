import "server-only";
import { domainHash, domainRecord, domainSha, domainUuid, publicDomain } from "./domainLaunchState";
export class DomainRegistrationError extends Error { constructor(readonly code:"DOMAIN_REGISTRATION_POLICY_REQUIRED"|"DOMAIN_REGISTRATION_NOT_ELIGIBLE"|"DOMAIN_REGISTRATION_QUOTE_INVALID"|"DOMAIN_REGISTRATION_PRICE_CHANGED"|"DOMAIN_REGISTRATION_REGISTRANT_REQUIRED"|"DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED"|"DOMAIN_REGISTRATION_UNAVAILABLE"){super(code);} }
type LegacyDomainRegistrationPolicy={version:1;approvedAt:string;currency:"EUR";allowedTlds:string[];maxRegistrationInclTaxCents:number;maxRenewalExclTaxCents:number;allowAutomaticPayment:true};
export type IncludedDomainRegistrationPolicy={version:2;approvedAt:string;currency:"EUR";allowedTlds:string[];maxRegistrationExclTaxCents:number;maxRenewalExclTaxCents:number;allowAutomaticPayment:true};
export type DomainRegistrationPolicy=LegacyDomainRegistrationPolicy|IncludedDomainRegistrationPolicy;
export type DomainRegistrationQuote={version:1;id:string;accountId:string;launchId:string;domain:string;cartId:string;itemId:number;duration:"P1Y";pricingMode:"default"|"create-default";offerId:string|null;registrantHash:string;
  registrationInclTaxCents:number;registrationExclTaxCents:number;taxCents:number;renewalExclTaxCents:number;currency:"EUR";quotedAt:string;expiresAt:string;contractsHash:string;checkoutHash:string;quoteHash:string};
function fail(code:ConstructorParameters<typeof DomainRegistrationError>[0]):never{throw new DomainRegistrationError(code);}
const checkoutFingerprint=(value:Record<string,unknown>)=>domainHash({contracts:value.contracts,details:value.details,prices:value.prices});
export function readDomainRegistrationPolicy(environment:Record<string,string|undefined>=process.env):DomainRegistrationPolicy|null{
  const raw=environment.INRCY_DOMAIN_REGISTRATION_POLICY;if(!raw||raw.length>4096)return null;
  try { const s=domainRecord(JSON.parse(raw)); if(s?.version===2){
    if(s.currency!=="EUR"||s.allowAutomaticPayment!==true||typeof s.approvedAt!=="string"||!Number.isFinite(Date.parse(s.approvedAt))||Date.parse(s.approvedAt)>Date.now()+5000
      ||!Array.isArray(s.allowedTlds)||s.allowedTlds.length!==4||new Set(s.allowedTlds).size!==4||s.allowedTlds.some(v=>![".fr",".com",".net",".org"].includes(String(v)))
      ||!Number.isSafeInteger(s.maxRegistrationExclTaxCents)||Number(s.maxRegistrationExclTaxCents)<1||Number(s.maxRegistrationExclTaxCents)>3000
      ||!Number.isSafeInteger(s.maxRenewalExclTaxCents)||Number(s.maxRenewalExclTaxCents)<1||Number(s.maxRenewalExclTaxCents)>3000)return null;
    return{version:2,approvedAt:s.approvedAt,currency:"EUR",allowedTlds:[...s.allowedTlds as string[]].sort(),maxRegistrationExclTaxCents:Number(s.maxRegistrationExclTaxCents),maxRenewalExclTaxCents:Number(s.maxRenewalExclTaxCents),allowAutomaticPayment:true};
  }}catch{return null;}
  try{const source=domainRecord(JSON.parse(raw));if(!source||source.version!==1||source.currency!=="EUR"||source.allowAutomaticPayment!==true||typeof source.approvedAt!=="string"||!Number.isFinite(Date.parse(source.approvedAt))||!Array.isArray(source.allowedTlds)||!source.allowedTlds.length||source.allowedTlds.length>12||source.allowedTlds.some(tld=>typeof tld!=="string"||!/^\.[a-z]{2,20}$/u.test(tld))||!Number.isSafeInteger(source.maxRegistrationInclTaxCents)||Number(source.maxRegistrationInclTaxCents)<1||Number(source.maxRegistrationInclTaxCents)>100000||!Number.isSafeInteger(source.maxRenewalExclTaxCents)||Number(source.maxRenewalExclTaxCents)<1||Number(source.maxRenewalExclTaxCents)>100000)return null;
    return{version:1,approvedAt:source.approvedAt,currency:"EUR",allowedTlds:[...new Set(source.allowedTlds as string[])].sort(),maxRegistrationInclTaxCents:Number(source.maxRegistrationInclTaxCents),maxRenewalExclTaxCents:Number(source.maxRenewalExclTaxCents),allowAutomaticPayment:true};
  }catch{return null;}
}
/** Price text is presentation only. Both numerical representations must agree exactly to a cent. */
export function registrarPriceCents(value:unknown):number{
  const p=domainRecord(value);if(!p||p.currencyCode!=="EUR"||typeof p.value!=="number"||!Number.isFinite(p.value)||p.value<0||p.value>1000000)fail("DOMAIN_REGISTRATION_QUOTE_INVALID");const cents=Math.round(p.value*100);if(Math.abs(p.value*100-cents)>1e-6)fail("DOMAIN_REGISTRATION_QUOTE_INVALID");
  if(p.priceInUcents!==undefined&&p.priceInUcents!==null&&(!Number.isSafeInteger(p.priceInUcents)||p.priceInUcents!==cents*1000000))fail("DOMAIN_REGISTRATION_QUOTE_INVALID");return cents;
}
export function buildDomainRegistrationQuote(input:{id:string;accountId:string;launchId:string;domain:string;cartId:string;itemId:number;registrantHash:string;offers:unknown;checkout:unknown;now:number;expiresAt:number}):DomainRegistrationQuote{
  const domain=publicDomain(input.domain);if(!Array.isArray(input.offers)||input.offers.length>32)fail("DOMAIN_REGISTRATION_QUOTE_INVALID");const offers=input.offers.map(domainRecord),eligible=offers.filter(o=>o?.action==="create"&&o.orderable===true&&o.phase==="ga"&&["default","create-default"].includes(String(o.pricingMode)));
  if(eligible.length!==1||offers.some(o=>o?.action==="transfer"&&o.orderable===true))fail("DOMAIN_REGISTRATION_NOT_ELIGIBLE");const offer=eligible[0]!;
  if(!Array.isArray(offer.duration)||!offer.duration.includes("P1Y")||!Array.isArray(offer.prices))fail("DOMAIN_REGISTRATION_QUOTE_INVALID");const renew=offer.prices.map(domainRecord).filter(p=>p?.label==="RENEW");if(renew.length!==1)fail("DOMAIN_REGISTRATION_QUOTE_INVALID");
  const checkout=domainRecord(input.checkout),prices=domainRecord(checkout?.prices);if(!checkout||!prices||checkout.orderId!==null&&checkout.orderId!==undefined||!Array.isArray(checkout.details)||!checkout.details.length||checkout.details.length>8||!Array.isArray(checkout.contracts)||checkout.contracts.length>16)fail("DOMAIN_REGISTRATION_QUOTE_INVALID");
  const details=checkout.details.map(domainRecord);if(details.some(item=>!item||item.domain!==domain||item.cartItemID!==input.itemId||item.quantity!==1))fail("DOMAIN_REGISTRATION_QUOTE_INVALID");
  const total=registrarPriceCents(prices.withTax),without=registrarPriceCents(prices.withoutTax),tax=registrarPriceCents(prices.tax);if(total!==without+tax||!Number.isSafeInteger(input.itemId)||input.itemId<1||input.expiresAt<=input.now||input.expiresAt>input.now+15*60000)fail("DOMAIN_REGISTRATION_QUOTE_INVALID");
  const body={version:1 as const,id:domainUuid(input.id),accountId:domainUuid(input.accountId),launchId:domainUuid(input.launchId),domain,cartId:domainUuid(input.cartId),itemId:input.itemId,duration:"P1Y"as const,pricingMode:offer.pricingMode as"default"|"create-default",offerId:typeof offer.offerId==="string"?offer.offerId:null,registrantHash:domainSha(input.registrantHash),registrationInclTaxCents:total,registrationExclTaxCents:without,taxCents:tax,renewalExclTaxCents:registrarPriceCents(renew[0]!.price),currency:"EUR"as const,quotedAt:new Date(input.now).toISOString(),expiresAt:new Date(input.expiresAt).toISOString(),contractsHash:domainHash(checkout.contracts),checkoutHash:checkoutFingerprint(checkout)};
  return{...body,quoteHash:domainHash(body)};
}
export function assertDomainRegistrationApproval(quote:DomainRegistrationQuote,approval:{quoteHash:string;policyHash:string;accountId:string;launchId:string;registrantHash:string},policy:DomainRegistrationPolicy|null,now=Date.now()):void{
  if(!policy)fail("DOMAIN_REGISTRATION_POLICY_REQUIRED");const{quoteHash,...body}=quote;if(domainHash(body)!==quoteHash||approval.quoteHash!==quoteHash||approval.policyHash!==domainHash(policy)||approval.accountId!==quote.accountId||approval.launchId!==quote.launchId||approval.registrantHash!==quote.registrantHash||!Number.isFinite(Date.parse(quote.expiresAt))||!Number.isFinite(Date.parse(quote.quotedAt))||Date.parse(quote.expiresAt)<=now||Date.parse(quote.quotedAt)>now+60000)fail("DOMAIN_REGISTRATION_QUOTE_INVALID");
  if(!policy.allowedTlds.some(tld=>quote.domain.endsWith(tld)&&quote.domain.slice(0,-tld.length).split(".").length===1)||quote.currency!==policy.currency
    ||(policy.version===2?quote.registrationExclTaxCents>policy.maxRegistrationExclTaxCents:quote.registrationInclTaxCents>policy.maxRegistrationInclTaxCents)
    ||quote.renewalExclTaxCents>policy.maxRenewalExclTaxCents)fail("DOMAIN_REGISTRATION_NOT_ELIGIBLE");
}
export type DomainPurchaseJournal={id:string;accountId:string;launchId:string;quote:DomainRegistrationQuote;approval:{quoteHash:string;policyHash:string;accountId:string;launchId:string;registrantHash:string};phase:"approved"|"checkout_requested"|"ordered"|"registered"|"needs_attention";orderId:number|null};
export type DomainPurchaseRuntime={policy:DomainRegistrationPolicy|null;now():number;read(id:string):Promise<DomainPurchaseJournal>;save(journal:DomainPurchaseJournal):Promise<void>;revalidate(accountId:string,launchId:string):Promise<void>;
  readCheckout(cartId:string):Promise<unknown>;checkout(cartId:string):Promise<unknown>;readOrder(orderId:number):Promise<unknown>;registeredDomain(domain:string,orderId:number):Promise<boolean>};
/** Exact quote approval and durable request precede checkout. A lost checkout response is NEVER retried. */
export async function executeIncludedDomainPurchase(id:string,runtime:DomainPurchaseRuntime):Promise<DomainPurchaseJournal>{
  let journal=await runtime.read(domainUuid(id));const quote=journal.quote;if(journal.accountId!==quote.accountId||journal.launchId!==quote.launchId)fail("DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED");await runtime.revalidate(journal.accountId,journal.launchId);
  if(journal.phase==="registered")return journal;
  if(journal.phase==="checkout_requested"||journal.phase==="needs_attention"){
    if(!journal.orderId)fail("DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED");
  }else if(journal.phase==="approved"){
    assertDomainRegistrationApproval(quote,journal.approval,runtime.policy,runtime.now());const checkout=await runtime.readCheckout(quote.cartId);
    const checkoutRecord=domainRecord(checkout);if(!checkoutRecord||checkoutFingerprint(checkoutRecord)!==quote.checkoutHash)fail("DOMAIN_REGISTRATION_PRICE_CHANGED");await runtime.revalidate(journal.accountId,journal.launchId);
    journal={...journal,phase:"checkout_requested"};await runtime.save(journal);await runtime.revalidate(journal.accountId,journal.launchId);
    let order:Record<string,unknown>|null;try{order=domainRecord(await runtime.checkout(quote.cartId));}catch{await runtime.save({...journal,phase:"needs_attention"});fail("DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED");}
    if(!order||!Number.isSafeInteger(order.orderId)||Number(order.orderId)<1){await runtime.save({...journal,phase:"needs_attention"});fail("DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED");}
    if(checkoutFingerprint(order)!==quote.checkoutHash){await runtime.save({...journal,phase:"needs_attention",orderId:Number(order.orderId)});fail("DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED");}
    journal={...journal,phase:"ordered",orderId:Number(order.orderId)};await runtime.save(journal);
  }
  if(!journal.orderId)fail("DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED");await runtime.revalidate(journal.accountId,journal.launchId);
  const order=domainRecord(await runtime.readOrder(journal.orderId));if(!order||order.orderId!==journal.orderId||!Array.isArray(order.details)||!order.details.length||order.details.some(value=>domainRecord(value)?.domain!==quote.domain))fail("DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED");
  if(await runtime.registeredDomain(quote.domain,journal.orderId)){await runtime.revalidate(journal.accountId,journal.launchId);journal={...journal,phase:"registered"};await runtime.save(journal);}return journal;
}
