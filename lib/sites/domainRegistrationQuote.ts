import "server-only";
import {domainHash} from "./domainLaunchState";
import {registrarPriceCents,type DomainRegistrationQuote,type IncludedDomainRegistrationPolicy} from "./domainRegistrationPolicy";
import {registrationObject,DomainPurchaseError,type DomainQuoteRow} from "./domainRegistrationContracts";
export type IncludedDomainQuote=DomainRegistrationQuote&{policyVersion:2;cartHash:string};
function bad():never{throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE");}
export function exactRegistrarCart(q:DomainQuoteRow,cart:unknown,item:unknown,configurations:unknown){
 if(!registrationObject(cart)||cart.cartId!==q.cart_id||!Array.isArray(cart.items)||cart.items.length!==1||cart.items[0]!==q.item_id||!registrationObject(item)||item.cartId!==q.cart_id||item.itemId!==q.item_id||item.duration!=="P1Y"
  ||!registrationObject(item.settings)||item.settings.domain!==q.domain||item.settings.quantity!==1||!["default","create-default"].includes(String(item.settings.pricingMode))||!Array.isArray(item.options)||item.options.length
  ||!Array.isArray(item.configurations)||![2,3].includes(item.configurations.length)||new Set(item.configurations).size!==item.configurations.length||!Array.isArray(configurations)||configurations.length!==item.configurations.length)bad();
 const ids=item.configurations;
 // OVH may insert the domain itself as a third, read-only configuration.
 const expected=new Map([["OWNER_CONTACT","/me/contact/"+q.contact_id],["OWNER_LEGAL_AGE","true"]]);
 if(ids.length===3)expected.set("domain",q.domain);
 const seenIds=new Set<number>();
 const facts=configurations.map(c=>{
  if(!registrationObject(c)||typeof c.id!=="number"||!ids.includes(c.id)||seenIds.has(c.id)
   ||typeof c.label!=="string"||!expected.has(c.label)||c.value!==expected.get(c.label))bad();
  seenIds.add(c.id);
  return{label:c.label,value:String(c.value)};
 }).sort((a,b)=>a.label.localeCompare(b.label));
 if(new Set(facts.map(v=>v.label)).size!==expected.size)bad();
 return{cartId:q.cart_id,itemId:q.item_id,domain:q.domain,duration:"P1Y",quantity:1,pricingMode:item.settings.pricingMode,options:[],configurations:facts};
}
export const registrationCheckoutHash=(v:unknown)=>{if(!registrationObject(v))bad();return domainHash({contracts:v.contracts,details:v.details,prices:v.prices});};
export function registrationContracts(v:unknown){
 if(!registrationObject(v)||!Array.isArray(v.contracts)||v.contracts.length<1||v.contracts.length>16)bad();
 return v.contracts.map(x=>{if(!registrationObject(x)||typeof x.name!=="string"||!x.name.trim()||x.name.length>255||/[\u0000-\u001f<>]/u.test(x.name)||typeof x.url!=="string"||x.url.length>2048)bad();
  let url:URL;try{url=new URL(x.url);}catch{bad();}
  const ovhStorage=url.hostname==="storage.gra.cloud.ovh.net"&&!url.search&&/^\/v1\/AUTH_325716a587c64897acbef9a4a4726e38\/contracts\/[A-Za-z0-9._-]+\.pdf$/u.test(url.pathname);
  const ovhSite=["ovh.com","ovhcloud.com"].some(h=>url.hostname===h||url.hostname.endsWith("."+h));
  if(url.protocol!=="https:"||url.username||url.password||url.port||url.hash||(!ovhStorage&&!ovhSite))bad();
  return{name:x.name,url:url.href};
 });
}
export function standardRegistrarOffer(value:unknown){
 if(!Array.isArray(value)||value.length>32)bad();const offers=value.filter(registrationObject),good=offers.filter(o=>o.action==="create"&&o.orderable===true&&o.phase==="ga"&&["default","create-default"].includes(String(o.pricingMode)));
 if(good.length!==1||offers.some(o=>o.action==="transfer"&&o.orderable===true))bad();const offer=good[0];if(!Array.isArray(offer.duration)||!offer.duration.includes("P1Y")||!Array.isArray(offer.prices))bad();
 const renew=offer.prices.filter(registrationObject).filter(p=>p.label==="RENEW");if(renew.length!==1)bad();return{pricingMode:offer.pricingMode as"default"|"create-default",renewal:registrarPriceCents(renew[0].price),offerId:typeof offer.offerId==="string"?offer.offerId:null};
}
export function buildIncludedRegistrationQuote(q:DomainQuoteRow,policy:IncludedDomainRegistrationPolicy,offers:unknown,cart:unknown,item:unknown,checkout:unknown,now:number,configurations:unknown):IncludedDomainQuote{
 const facts=exactRegistrarCart(q,cart,item,configurations),offer=standardRegistrarOffer(offers),contracts=registrationContracts(checkout);
 if(!registrationObject(cart)||!registrationObject(checkout)||checkout.orderId!=null||!Array.isArray(checkout.details)||!checkout.details.length||checkout.details.length>32||!registrationObject(checkout.prices))bad();
 // OVH includes an automatic DNS-zone detail under aliases such as *001.001.
 // The authoritative cart/item above proves the sole actual product; no second domain is accepted.
 for(const d of checkout.details){if(!registrationObject(d)||d.quantity!==1||d.cartItemID!=null&&d.cartItemID!==q.item_id||typeof d.domain!=="string"||d.domain!==q.domain&&!/^\*[0-9]{3}(?:\.[0-9]{3})?$/u.test(d.domain))bad();}
 const ht=registrarPriceCents(checkout.prices.withoutTax),tax=registrarPriceCents(checkout.prices.tax),ttc=registrarPriceCents(checkout.prices.withTax),expires=Math.min(Date.parse(String(cart.expire)),now+15*60000);
 if(ht+tax!==ttc||ht>policy.maxRegistrationExclTaxCents||offer.renewal>policy.maxRenewalExclTaxCents||!Number.isFinite(expires)||expires<=now||facts.pricingMode!==offer.pricingMode||contracts.length<1)bad();
 const body={version:1 as const,policyVersion:2 as const,id:q.id,accountId:q.account_id,launchId:q.launch_id,domain:q.domain,cartId:q.cart_id!,itemId:q.item_id!,duration:"P1Y"as const,pricingMode:offer.pricingMode,offerId:offer.offerId,registrantHash:q.registrant_hash,
  registrationInclTaxCents:ttc,registrationExclTaxCents:ht,taxCents:tax,renewalExclTaxCents:offer.renewal,currency:"EUR"as const,quotedAt:new Date(now).toISOString(),expiresAt:new Date(expires).toISOString(),contractsHash:domainHash(checkout.contracts),checkoutHash:registrationCheckoutHash(checkout),cartHash:domainHash(facts)};
 return{...body,quoteHash:domainHash(body)};
}
