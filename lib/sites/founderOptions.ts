import "server-only";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { requireSiteAccess, siteId, SiteApiError, type SiteAccess } from "./access";
import { FounderSiteOptionError } from "./founderOptionPayments";
const invalid=()=>new FounderSiteOptionError("SITE_ENTITLEMENT_INVALID_REQUEST",400);
const unavailable=()=>new FounderSiteOptionError("SITE_ENTITLEMENT_UNAVAILABLE",503);
function version(value:unknown,minimum=0):number{if(!Number.isSafeInteger(value)||Number(value)<minimum||Number(value)>2147483646)throw invalid();return Number(value);}
function date(value:unknown):string{if(typeof value!=="string"||value.length>64||!Number.isFinite(Date.parse(value)))throw invalid();return new Date(value).toISOString();}
async function rpc(name:string,args:Record<string,unknown>){const result=await supabaseAdmin.rpc(name,args).abortSignal(AbortSignal.timeout(20000));if(result.error)throw unavailable();return result.data;}
async function revalidate(request:Request,expected:SiteAccess){const current=await requireSiteAccess(request,true);if(current.accountId!==expected.accountId||current.actorId!==expected.actorId)throw new SiteApiError("SITE_ACCOUNT_CHANGED",409);request.signal.throwIfAborted();}
export type FounderOptionAdminState={targetAccountId:string;founderActive:boolean;creationAllowed:false;version:number;option:null|{state:"active"|"suspended"|"revoked";active:boolean;historicalActive:boolean;validFrom:string;validUntil:string;amountHtCents:number;currency:"EUR";billingProvider:"stripe"|"invoice"|"bank_transfer"}};
export async function readFounderOption(request:Request,target:unknown):Promise<FounderOptionAdminState>{
 const access=await requireSiteAccess(request,true),accountId=siteId(target);
 const [active,row]=await Promise.all([
  rpc("site_creation_entitlement_founder_active",{p_account_id:accountId}),
  supabaseAdmin.from("site_creation_entitlements").select("account_id,state,version,valid_from,valid_until,amount_ht_cents,currency,billing_provider").eq("account_id",accountId).abortSignal(AbortSignal.timeout(15000)).maybeSingle(),
 ]);
 if(row.error||typeof active!=="boolean")throw unavailable();await revalidate(request,access);
 if(!row.data)return{targetAccountId:accountId,founderActive:active,creationAllowed:false,version:0,option:null};
 const data=row.data;
 if(data.account_id!==accountId||!["active","suspended","revoked"].includes(String(data.state))||data.currency!=="EUR"||!["stripe","invoice","bank_transfer"].includes(String(data.billing_provider))||!Number.isSafeInteger(data.amount_ht_cents)||data.amount_ht_cents<=0)throw unavailable();
 const validFrom=date(data.valid_from),validUntil=date(data.valid_until);
 return{targetAccountId:accountId,founderActive:active,creationAllowed:false,version:version(data.version,1),option:{state:data.state,active:false,historicalActive:active&&data.state==="active"&&Date.parse(validFrom)<=Date.now()&&Date.parse(validUntil)>Date.now(),validFrom,validUntil,amountHtCents:data.amount_ht_cents,currency:"EUR",billingProvider:data.billing_provider}};
}
/** Historical receipts remain readable, but no command can grant a Founder exception. */
export async function changeFounderOption(request:Request,body:Record<string,unknown>){
 await requireSiteAccess(request,true);request.signal.throwIfAborted();void body;
 throw new FounderSiteOptionError("SITE_ENTITLEMENT_GRANTS_CLOSED",409);
}
