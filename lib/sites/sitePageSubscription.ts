import "server-only";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getApprovedAccountSubscription } from "@/lib/accountBillingSubscriptionServer";
import { stripeGet, stripePost } from "@/lib/stripeRest";
import { sitePageOptions, sitePagePriceTier, type SitePageTier } from "@/lib/sitePagePrices";
import { SiteApiError, type SiteAccess } from "./access";
import { commercialSubscriptionItems, subscriptionOptionItems, subscriptionOptionItemKind } from "@/lib/subscriptionOptionItems";

type StripeItem = { id: string; current_period_end?:number; quantity?: number; price: { id: string; product: string; recurring?: { interval?: string; interval_count?:number } } };
type StripeInvoice = { id?: string; status?: string; customer?: string; subscription?: string;
  parent?: {subscription_details?: {subscription?:string}}; billing_reason?: string; currency?:string; amount_due?:number; hosted_invoice_url?:string };
type StripeSub = { current_period_end?:number; pause_collection?:unknown; pending_invoice_item_interval?:unknown; billing_thresholds?:unknown; id: string; customer: string; status: string; currency: string; items: { data: StripeItem[]; has_more?: boolean };
  cancel_at_period_end?: boolean; cancel_at?: number; schedule?: unknown; pending_update?: unknown; automatic_tax?: { enabled: boolean }; billing_mode?: {type:string};
  latest_invoice?: StripeInvoice; collection_method?: string };
type Quote = { subscription: string; customer: string; item: string | null; was: SitePageTier; target: SitePageTier;
  price: string | null; date: number; due: number; actor: string; basePrice: string; previousInvoice: string | null; invoiceId?: string; confirmedAt?: number };
type OptionRow = { legacy_pages: number; phase: "idle" | "quoted" | "applying"; quote_id: string | null; quote: Quote | null };
const table = () => supabaseAdmin.from("inrcy_site_page_options");
const unavailable = () => new SiteApiError("SITE_PAGE_BILLING_UNAVAILABLE", 503);
const changed = () => new SiteApiError("SITE_PAGE_QUOTE_CHANGED",409);
const now = () => Math.floor(Date.now()/1000);
const columns = "legacy_pages,phase,quote_id,quote";

async function option(accountId: string): Promise<OptionRow> {
  const { data,error } = await table().select(columns).eq("account_id",accountId).maybeSingle();
  if (error) throw unavailable();
  return data ?? {legacy_pages:4,phase:"idle",quote_id:null,quote:null};
}

async function billingOwner(accountId:string) {
  const owners=await supabaseAdmin.from("inrcy_account_members").select("auth_user_id,is_default")
    .eq("account_id",accountId).eq("role","owner").limit(2);
  if(owners.error||owners.data?.length!==1)throw unavailable();
  const owner=owners.data[0];
  const contract=await getApprovedAccountSubscription(accountId,owner.auth_user_id);
  if(contract)return {id:owner.auth_user_id,contract};
  // Never attach an option for a second establishment to the owner's default contract.
  if(!owner.is_default)return {id:owner.auth_user_id,contract:null};
  const subscription=await supabaseAdmin.from("subscriptions").select("stripe_customer_id,stripe_subscription_id,billing_provider,status")
    .eq("user_id",owner.auth_user_id).maybeSingle();
  if(subscription.error)throw unavailable();
  return {id:owner.auth_user_id,contract:subscription.data};
}

export { live as readSiteBillingContract };
async function live(accountId:string) {
  const owner=await billingOwner(accountId),contract=owner.contract;
  const subscription=contract?.stripe_subscription_id,customer=contract?.stripe_customer_id;
  if(typeof subscription!=="string"||!/^sub_[a-zA-Z0-9]+$/.test(subscription)||typeof customer!=="string"||!/^cus_[a-zA-Z0-9]+$/.test(customer)||
     ["app_store","play_store","google_play"].includes(String(contract?.billing_provider).trim().toLowerCase()))return {owner:owner.id,sub:null,item:null,pages:4 as SitePageTier,editable:false,basePrice:null};
  const binding=await supabaseAdmin.rpc("inrcy_site_page_contract_owned",{p_account_id:accountId,p_owner_id:owner.id,p_subscription_id:subscription});
  if(binding.error || binding.data!==true)throw unavailable();
  const sub:StripeSub=await stripeGet("/subscriptions/"+subscription+"?expand%5B%5D=latest_invoice");
  if(sub.id!==subscription||sub.customer!==customer||sub.items.has_more||!Array.isArray(sub.items.data))throw unavailable();
  const options=sub.items.data.filter(it=>subscriptionOptionItemKind(it)==='site_pages');
  const base=commercialSubscriptionItems(sub) as StripeItem[] | null;
  if(!subscriptionOptionItems(sub)||!base||options.length>1||base.length!==1||options.some(it=>!sitePagePriceTier(it.price)||it.quantity!==1))throw unavailable();
  const item=options[0]??null;
  const pages:SitePageTier=sub.status==="active"&&item?sitePagePriceTier(item.price)??4:4;
  const editable=sub.status==="active"&&!sub.cancel_at_period_end&&!sub.cancel_at&&!sub.schedule&&!sub.pending_update&&
    typeof base[0].price.id==="string"&&(!sub.latest_invoice||sub.latest_invoice.status==="paid"||sub.latest_invoice.status==="void")&&
    sub.currency==="eur"&&sub.automatic_tax?.enabled===true&&sub.collection_method==="charge_automatically"&&
    (base[0].price.recurring?.interval==="month"||sub.billing_mode?.type==="flexible");
  return {owner:owner.id,sub,item,pages,editable,basePrice:base[0].price.id};
}

export async function requireSitePageEntitlement(accountId:string,pages:number) {
  if(!Number.isInteger(pages)||pages<1||pages>8)throw new SiteApiError("SITE_INVALID_REQUEST");
  if(pages<=4)return;
  const state=await option(accountId);
  if(state.legacy_pages>=pages)return;
  if((await live(accountId)).pages<pages)throw new SiteApiError("SITE_PAGE_OPTION_REQUIRED",403);
}

function hostedInvoice(invoice:StripeInvoice|null,q:Quote) {
  const raw=invoice?.hosted_invoice_url;
  if(!raw||invoice?.status!=="open"||invoice.amount_due!==q.due||invoice.currency!=="eur")return null;
  try { const url=new URL(raw);return url.protocol==="https:"&&url.hostname==="invoice.stripe.com"&&!url.port&&!url.username&&!url.password?url.href:null; }
  catch { return null; }
}

function belongsToQuote(invoice:StripeInvoice|undefined,q:Quote) {
  return Boolean(invoice?.id && /^in_[A-Za-z0-9]+$/u.test(invoice.id) && invoice.id!==q.previousInvoice
    && invoice.customer===q.customer && (invoice.parent?.subscription_details?.subscription??invoice.subscription)===q.subscription
    && invoice.billing_reason==="subscription_update");
}

async function rememberInvoice(accountId:string,token:string,q:Quote,invoiceId:string) {
  const saved=await table().update({quote:{...q,invoiceId}}).eq("account_id",accountId).eq("phase","applying").eq("quote_id",token);
  if(saved.error)throw unavailable();
}

/** Match a lost Stripe response using its request idempotency key before displaying a payment link. */
async function recoverInvoiceId(q:Quote,token:string) {
  const start=q.confirmedAt??q.date;
  const params=new URLSearchParams({type:"customer.subscription.updated",limit:"100","created[gte]":String(start-5),"created[lte]":String(start+600)});
  for(let page=0;page<3;page++){
    const events=await stripeGet("/events?"+params);
    if(!Array.isArray(events.data))return null;
    for (const event of events.data) {
      const sub=event.data?.object;
      if(event.request?.idempotency_key!=="inrcy-site-pages-"+token||sub?.id!==q.subscription||sub?.customer!==q.customer)continue;
      const id=typeof sub.latest_invoice==="string"?sub.latest_invoice:sub.latest_invoice?.id;
      if(typeof id==="string"&&/^in_[A-Za-z0-9]+$/u.test(id)&&id!==q.previousInvoice)return id;
    }
    if(!events.has_more||typeof events.data.at(-1)?.id!=="string")break;
    params.set("starting_after",events.data.at(-1).id);
  }
  return null;
}

type LiveState=Awaited<ReturnType<typeof live>>;
async function noOutstandingUpdateInvoice(q:Quote) {
  const start=q.confirmedAt??q.date;
  const params=new URLSearchParams({subscription:q.subscription,customer:q.customer,limit:"100","created[gte]":String(start-5),"created[lte]":String(start+24*3600)});
  const result=await stripeGet("/invoices?"+params);
  return Array.isArray(result.data)&&result.has_more===false&&result.data.every((invoice:StripeInvoice)=>
    invoice.billing_reason!=="subscription_update"||invoice.status==="void");
}

async function paymentState(accountId:string,token:string,q:Quote,current:LiveState) {
  if(current.sub&&(current.sub.id!==q.subscription||current.sub.customer!==q.customer)) {
    // The old intention can never dispatch again. A new contract requires its own quote and consent.
    await finish(accountId,token);return {pending:false,url:null};
  }
  if(!current.sub)return {pending:true,url:null};
  if(current.pages===q.target){await finish(accountId,token);return {pending:false,url:null};}
  let invoiceId=q.invoiceId;
  if(!invoiceId&&current.sub.latest_invoice?.id&&current.sub.latest_invoice.id!==q.previousInvoice) {
    try { invoiceId=(await recoverInvoiceId(q,token))??undefined; } catch { /* A missing read must not expose an unrelated invoice. */ }
    if(invoiceId)await rememberInvoice(accountId,token,q,invoiceId);
  }
  const candidate:StripeInvoice|undefined=invoiceId
    ? current.sub.latest_invoice?.id===invoiceId ? current.sub.latest_invoice : await stripeGet("/invoices/"+encodeURIComponent(invoiceId))
    : undefined;
  const invoice=candidate?.id===invoiceId&&belongsToQuote(candidate,q)?candidate:null;
  const expired=now()-(q.confirmedAt??q.date)>24*3600;
  if(!current.sub.pending_update&&(invoice?.status==="void"
    || expired&&current.pages===q.was&&!invoice&&await noOutstandingUpdateInvoice(q))) {
    await finish(accountId,token);return {pending:false,url:null};
  }
  return {pending:true,url:current.sub.pending_update?hostedInvoice(invoice??null,q):null};
}

export async function readSitePageSubscription(access:SiteAccess) {
  const state=await option(access.accountId);
  let current:Awaited<ReturnType<typeof live>>;
  try { current=await live(access.accountId); }
  catch { return {ok:true,accountId:access.accountId,maxPages:state.legacy_pages,paidPages:4,canManage:false,pending:null,invoice:null,billingUnavailable:true}; }
  const isOwner=access.actorId===current.owner;
  const q=state.quote;
  const awaiting=isOwner&&q?.actor===access.actorId&&state.phase==="applying"&&state.quote_id
    ? await paymentState(access.accountId,state.quote_id,q,current) : null;
  return {ok:true,accountId:access.accountId,maxPages:Math.max(state.legacy_pages,current.pages),paidPages:current.pages,
    canManage:isOwner&&current.editable,pending:awaiting?.pending?state.quote_id:null,invoice:awaiting?.url??null};
}

async function targetPrice(tier:6|8) {
  const prices=await stripeGet("/prices?active=true&limit=2&lookup_keys%5B%5D="+sitePageOptions[tier].lookup);
  const p=Array.isArray(prices.data)&&prices.data.length===1?prices.data[0]:null;
  if(!p||p.lookup_key!==sitePageOptions[tier].lookup||sitePagePriceTier(p)!==tier||p.active!==true||typeof p.id!=="string")throw unavailable();
  return p.id as string;
}

function itemChange(params:URLSearchParams,prefix:string,q:Quote) {
  if(q.item)params.set(prefix+"[id]",q.item);
  if(q.target===4)params.set(prefix+"[deleted]","true");
  else { params.set(prefix+"[price]",q.price!);params.set(prefix+"[quantity]","1"); }
}

async function amountDue(q:Quote) {
  const params=new URLSearchParams({subscription:q.subscription,customer:q.customer,"subscription_details[proration_behavior]":"always_invoice",
    "subscription_details[proration_date]":String(q.date),"automatic_tax[enabled]":"true"});
  itemChange(params,"subscription_details[items][0]",q);
  const invoice=await stripePost("/invoices/create_preview",params);
  if(invoice.currency!=="eur"||invoice.automatic_tax?.status!=="complete"||!Number.isSafeInteger(invoice.amount_due)||invoice.amount_due<0)throw unavailable();
  return invoice.amount_due as number;
}

async function finish(accountId:string,token:string) {
  const {error}=await table().update({phase:"idle",quote_id:null,quote:null}).eq("account_id",accountId).eq("quote_id",token);
  if(error)throw unavailable();
}

export async function quoteSitePages(access:SiteAccess,target:SitePageTier) {
  const [state,current]=await Promise.all([option(access.accountId),live(access.accountId)]);
  if(current.owner!==access.actorId)throw new SiteApiError("SITE_ACCESS_DENIED",403);
  if(state.phase==="applying"&&state.quote_id&&state.quote){
    if ((await paymentState(access.accountId,state.quote_id,state.quote,current)).pending)throw changed();
  }
  if(!current.editable||!current.sub||!current.basePrice)throw unavailable();
  if(current.pages===target)throw changed();
  const q:Quote={actor:access.actorId,customer:current.sub.customer,subscription:current.sub.id,item:current.item?.id??null,
    was:current.pages,target,price:target===4?null:await targetPrice(target),date:now(),due:0,
    basePrice:current.basePrice,previousInvoice:current.sub.latest_invoice?.id??null};
  q.due=await amountDue(q);
  const token=randomUUID();
  const inserted=await table().upsert({account_id:access.accountId},{onConflict:"account_id",ignoreDuplicates:true});
  if(inserted.error)throw unavailable();
  // Replace only an unconfirmed quote. A payment with an unknown outcome keeps its own key.
  const stored=await table().update({phase:"quoted",quote_id:token,quote:q}).eq("account_id",access.accountId)
    .in("phase",["idle","quoted"]).select("quote_id").maybeSingle();
  if(stored.error||stored.data?.quote_id!==token)throw changed();
  return {ok:true,accountId:access.accountId,quoteId:token,target,amountDue:q.due};
}

export async function confirmSitePages(access:SiteAccess,token:string) {
  const state=await option(access.accountId),q=state.quote;
  if(!q||!state.quote_id||state.quote_id!==token||q.actor!==access.actorId)throw changed();
  const current=await live(access.accountId);
  if(current.owner!==access.actorId||current.sub?.id!==q.subscription||current.sub.customer!==q.customer)throw changed();
  if(state.phase==="applying")return readSitePageSubscription(access);
  if(current.pages===q.target){await finish(access.accountId,token);return readSitePageSubscription(access);}
  if(state.phase!=="quoted"||now()-q.date>600||!current.editable||current.pages!==q.was||(current.item?.id??null)!==q.item
    ||current.basePrice!==q.basePrice||(current.sub.latest_invoice?.id??null)!==q.previousInvoice)throw changed();
  if(q.target!==4&&await targetPrice(q.target)!==q.price)throw changed();
  if(await amountDue(q)!==q.due||now()-q.date>600)throw changed();
  q.confirmedAt=now();
  const claim=await table().update({phase:"applying",quote:q}).eq("account_id",access.accountId).eq("quote_id",token).eq("phase","quoted").select("quote_id").maybeSingle();
  if(claim.error||!claim.data)throw changed();
  const params=new URLSearchParams({payment_behavior:"pending_if_incomplete",proration_behavior:"always_invoice",proration_date:String(q.date),"expand[]":"latest_invoice"});
  itemChange(params,"items[0]",q);
  let result;
  try { result=await stripePost("/subscriptions/"+q.subscription,params,{idempotencyKey:"inrcy-site-pages-"+token}); }
  catch(error) {
    const rejection=error as {stripeStatus?:number;stripeType?:string;stripeCode?:string}|null;
    if(rejection?.stripeStatus===400&&rejection.stripeType==="invalid_request_error"&&
      ["resource_missing","parameter_missing","parameter_unknown","parameter_invalid_empty","parameter_invalid_integer","parameter_invalid_string_empty"].includes(rejection.stripeCode??"")) {
      await finish(access.accountId,token);
    }
    throw error;
  }
  if(result?.id===q.subscription&&result.customer===q.customer&&belongsToQuote(result.latest_invoice,q)) {
    await rememberInvoice(access.accountId,token,q,result.latest_invoice.id);
  }
  return readSitePageSubscription(access);
}
