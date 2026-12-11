import "server-only";
import {createHash} from "node:crypto";
import {registrationObject,registrationUuid,DomainPurchaseError,type DomainRegistrant} from "./domainRegistrationContracts";
import {publicDomain} from "./domainLaunchState";
const ORIGIN="https://api.eu.ovhcloud.com/1.0";
type Before=()=>Promise<void>;
export type DomainRegistrarClient={
 createCart(description:string,expiresAt:string,before:Before):Promise<unknown>;assign(cart:string,before:Before):Promise<unknown>;
 createContact(contact:DomainRegistrant,before:Before):Promise<unknown>;offers(cart:string,domain:string):Promise<unknown>;
 addDomain(cart:string,domain:string,pricingMode:"default"|"create-default",before:Before):Promise<unknown>;
 configure(cart:string,item:number,label:"OWNER_CONTACT"|"OWNER_LEGAL_AGE",value:string,before:Before):Promise<unknown>;
 required(cart:string,item:number):Promise<unknown>;configuration(cart:string,item:number,configuration:number):Promise<unknown>;checkContact(domain:string,contact:DomainRegistrant):Promise<unknown>;
 cart(cart:string):Promise<unknown>;item(cart:string,item:number):Promise<unknown>;dryRun(cart:string):Promise<unknown>;
 checkout(cart:string,before:Before):Promise<unknown>;orderStatus(id:number):Promise<unknown>;registeredDomain(domain:string):Promise<unknown>;
 contact(id:number):Promise<unknown>;serviceInfo(domain:string):Promise<unknown>;manualRenew(domain:string,period:number|null,before:Before):Promise<unknown>;
};
export class DomainRegistrarTransportError extends DomainPurchaseError{constructor(readonly dispatched:boolean,readonly providerStatus:number|null){super(dispatched?"SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED":"SITE_DOMAIN_REGISTRATION_UNAVAILABLE",503);}}
export function createDomainRegistrarClient(signal:AbortSignal,options:{environment?:Record<string,string|undefined>;fetcher?:typeof fetch;now?:()=>number}={}):DomainRegistrarClient{
 const env=options.environment??process.env,fetcher=options.fetcher??fetch,now=options.now??Date.now;
 if(env.NODE_TLS_REJECT_UNAUTHORIZED==="0"||env.OVH_REGISTRAR_ENDPOINT!=="ovh-eu")throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_UNAVAILABLE",503);
 const keys=[env.OVH_REGISTRAR_APPLICATION_KEY,env.OVH_REGISTRAR_APPLICATION_SECRET,env.OVH_REGISTRAR_CONSUMER_KEY];
 if(keys.some(v=>!v||v.length>1024||/[\u0000-\u0020\u007f]/u.test(v)))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_UNAVAILABLE",503);
 const[applicationKey,secret,consumerKey]=keys as[string,string,string];let offset:number|null=null;
 const cid=(v:string)=>{if(!registrationUuid(v))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);return v.toLowerCase();};
 const number=(v:number)=>{if(!Number.isSafeInteger(v)||v<1)throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);return String(v);};
 const cp=(v:string)=>"/order/cart/"+cid(v),ip=(v:string,id:number)=>cp(v)+"/item/"+number(id);
 async function bounded(r:Response):Promise<unknown>{
  if([204,205].includes(r.status))return null;const reader=r.body?.getReader();if(!reader)return null;let size=0;const chunks:Uint8Array[]=[];
  try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>1048576){void reader.cancel().catch(()=>{});throw Error();}chunks.push(part.value);}}finally{reader.releaseLock();}
  const text=Buffer.concat(chunks).toString("utf8");return text.trim()?JSON.parse(text):null;
 }
 async function call(method:"GET"|"POST"|"PUT",path:string,body:Record<string,unknown>|null,before?:Before,read404=false):Promise<unknown>{
  let dispatched=false,status:number|null=null;const deadline=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
  try{
   if(offset===null){const r=await fetcher(ORIGIN+"/auth/time",{method:"GET",redirect:"error",cache:"no-store",signal:deadline});if(!r.ok)throw Error();const stamp=await bounded(r);if(!Number.isSafeInteger(stamp)||Math.abs(Number(stamp)-now()/1000)>90)throw Error();offset=Number(stamp)-Math.floor(now()/1000);}
   const url=ORIGIN+path,payload=body===null?"":JSON.stringify(body),timestamp=String(Math.floor(now()/1000)+offset),headers:Record<string,string>={Accept:"application/json","User-Agent":"iNrCyRegistrar/1.0","X-Ovh-Application":applicationKey,"X-Ovh-Consumer":consumerKey,"X-Ovh-Timestamp":timestamp,
    "X-Ovh-Signature":"$1$"+createHash("sha1").update([secret,consumerKey,method,url,payload,timestamp].join("+")).digest("hex")};
   if(body!==null)headers["Content-Type"]="application/json";
   // The durable single-dispatch/CAS barrier follows clock I/O, immediately before this mutation.
   if(before)await before();deadline.throwIfAborted();dispatched=method!=="GET";
   const r=await fetcher(url,{method,headers,...(body===null?{}:{body:payload}),credentials:"omit",redirect:"error",cache:"no-store",signal:deadline});status=r.status;
   if(read404&&r.status===404){void r.body?.cancel().catch(()=>{});return null;}
   if(!r.ok){void r.body?.cancel().catch(()=>{});throw Error();}return await bounded(r);
  }catch(error){if(!dispatched&&error instanceof DomainPurchaseError)throw error;throw new DomainRegistrarTransportError(dispatched,status);}
 }
 const owner=(contact:DomainRegistrant)=>Object.fromEntries(Object.entries({legalForm:contact.legalForm,firstName:contact.firstName,lastName:contact.lastName,organisationName:contact.organisationName,email:contact.email,phone:contact.phone,language:contact.language,address:contact.address,vat:contact.vat,
  ...(contact.legalForm==="individual"?{nationalIdentificationNumber:contact.nationalIdentificationNumber}:{companyNationalIdentificationNumber:contact.nationalIdentificationNumber})}).filter(([,v])=>v!==null));
 return{
  createCart(description,expiresAt,before){if(!/^iNrCy domain [a-f0-9-]{36}$/u.test(description)||!Number.isFinite(Date.parse(expiresAt)))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);return call("POST","/order/cart",{ovhSubsidiary:"FR",description,expire:expiresAt},before);},
  assign:(cart,before)=>call("POST",cp(cart)+"/assign",null,before),
  createContact:(contact,before)=>call("POST","/domain/contact",owner(contact),before),
  offers:(cart,domain)=>call("GET",cp(cart)+"/domain?domain="+encodeURIComponent(publicDomain(domain)),null),
  addDomain:(cart,domain,pricingMode,before)=>{if(!["default","create-default"].includes(pricingMode))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);return call("POST",cp(cart)+"/domain",{domain:publicDomain(domain),duration:"P1Y",quantity:1,planCode:publicDomain(domain).split(".").at(-1),pricingMode},before);},
  configure:(cart,item,label,value,before)=>{if(!["OWNER_CONTACT","OWNER_LEGAL_AGE"].includes(label)||label==="OWNER_LEGAL_AGE"&&value!=="true"||label==="OWNER_CONTACT"&&!/^\/me\/contact\/[1-9][0-9]*$/u.test(value))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);return call("POST",ip(cart,item)+"/configuration",{label,value},before);},
  required:(cart,item)=>call("GET",ip(cart,item)+"/requiredConfiguration",null),
  configuration:(cart,item,configuration)=>call("GET",ip(cart,item)+"/configuration/"+number(configuration),null),
  checkContact:(domain,contact)=>call("POST","/domain/configurationRule/check?action=create&domain="+encodeURIComponent(publicDomain(domain)),{owner:owner(contact)}),
  cart:cart=>call("GET",cp(cart),null),item:(cart,item)=>call("GET",ip(cart,item),null),dryRun:cart=>call("GET",cp(cart)+"/checkout",null),
  checkout:(cart,before)=>call("POST",cp(cart)+"/checkout",{autoPayWithPreferredPaymentMethod:true,waiveRetractationPeriod:true},before),
  orderStatus:id=>call("GET","/me/order/"+number(id)+"/status",null),
  registeredDomain:domain=>call("GET","/domain/"+encodeURIComponent(publicDomain(domain)),null,undefined,true),
  contact:id=>call("GET","/domain/contact/"+number(id),null),serviceInfo:domain=>call("GET","/domain/"+encodeURIComponent(publicDomain(domain))+"/serviceInfos",null),
  manualRenew:(domain,period,before)=>{if(period!==null&&(!Number.isSafeInteger(period)||period<1||period>120))throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);return call("PUT","/domain/"+encodeURIComponent(publicDomain(domain))+"/serviceInfos",{renew:{automatic:false,deleteAtExpiration:false,forced:false,manualPayment:true,period}},before);},
 };
}
/** Registry check HTTP200 may legitimately be JSON null. It creates no registry resource. */
export const isRegistrarObject=registrationObject;
