import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { stripeGet, stripePost } from '@/lib/stripeRest';
import { commercialPriceFromId } from '@/lib/billingCatalog';
import { readSiteBillingContract } from '@/lib/sites/sitePageSubscription';
import { INR_AGENT_DAILY_OPTION_LOOKUP, isInrAgentDailyOptionPrice } from '@/lib/inrAgentDailyOptionPrices';
import { dailyOptionItem, dailyOptionRecord as row, paidInrAgentDailyOptionPeriod } from '@/lib/inrAgentDailyOptionPayment';
import { invoiceSubscriptionId, stripeObjectId as id } from '@/lib/stripeWebhookPayload';
import type { InrAgentDailyOptionQuote, InrAgentDailyOptionState } from '@/lib/inrAgentDailyOptionContracts';

type Access = {accountId: string; actorId: string};
type Quote = {actor: string; subscription: string; customer: string; enabled: boolean; item: string | null; price: string | null;
  date: number; due: number; fingerprint: string; previousInvoice: string | null; invoiceId?: string; confirmedAt?: number; paidUntil: string | null; renewalAt: string | null};
type Option = {account_id: string; phase: 'idle' | 'quoted' | 'applying'; quote_id: string | null; quote: Quote | null;
  owner_id: string | null; subscription_id: string | null; customer_id: string | null; subscription_item_id: string | null;
  price_id: string | null; last_invoice_id: string | null; state: 'inactive' | 'active' | 'canceling'; paid_until: string | null};
const table = () => supabaseAdmin.from('inrcy_inr_agent_daily_options');
const columns = 'account_id,phase,quote_id,quote,owner_id,subscription_id,customer_id,subscription_item_id,price_id,last_invoice_id,state,paid_until';
const now = () => Math.floor(Date.now() / 1000);
const iso = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? new Date(value * 1000).toISOString() : null;
const base = {monthlyAmountExTaxCents:1000 as const,currency:'eur' as const,taxBehavior:'exclusive' as const};
export class InrAgentDailyOptionError extends Error {
  constructor(readonly code = 'DAILY_OPTION_UNAVAILABLE', readonly status = 503) {super(code);}
}
const changed = () => new InrAgentDailyOptionError('DAILY_OPTION_CHANGED',409);
const unavailable = () => new InrAgentDailyOptionError();
async function option(accountId: string): Promise<Option | null> {
  const result = await table().select(columns).eq('account_id',accountId).maybeSingle();
  if (result.error) throw unavailable();
  return result.data as Option | null;
}
async function finish(accountId: string, token: string) {
  const result = await table().update({phase:'idle',quote_id:null,quote:null}).eq('account_id',accountId).eq('quote_id',token);
  if (result.error) throw unavailable();
}
function fingerprint(sub: Record<string, unknown>) {
  const items = row(sub.items), data = Array.isArray(items.data) ? items.data : [];
  return createHash('sha256').update(JSON.stringify({items:data.map(value => {const item=row(value);return {id:item.id,quantity:item.quantity,price:row(item.price),period:item.current_period_end};})
    .sort((a,b)=>String(a.id).localeCompare(String(b.id))),automaticTax:sub.automatic_tax,discounts:sub.discounts,
    billingMode:sub.billing_mode,cancelAt:sub.cancel_at,cancelAtPeriodEnd:sub.cancel_at_period_end,schedule:sub.schedule})).digest('hex');
}
async function context(accountId: string) {
  const current = await readSiteBillingContract(accountId), sub = current.sub ? row(current.sub) : null;
  const eligible = Boolean(sub && sub.status === 'active' && commercialPriceFromId(current.basePrice)?.plan === 'Premium');
  const binding = sub ? await supabaseAdmin.rpc('inrcy_inr_agent_daily_contract_eligible',{
    p_account_id:accountId,p_owner_id:current.owner,p_subscription_id:String(sub.id),p_customer_id:String(sub.customer)}) : null;
  if (binding?.error) throw unavailable();
  const premium = eligible && binding?.data === true;
  const dailyItem=sub ? dailyOptionItem(sub) : null;
  const canStop=Boolean(dailyItem && sub && !sub.schedule && !sub.pending_update && !['canceled','incomplete_expired'].includes(String(sub.status)));
  return {...current,sub,premium,dailyItem,canStop};
}
async function paidRights(accountId: string) {
  const result = await supabaseAdmin.rpc('inrcy_inr_agent_daily_option_rights',{p_account_id:accountId});
  const value = Array.isArray(result.data) ? row(result.data[0]) : {};
  if (result.error || typeof value.can_use_three_daily !== 'boolean') throw unavailable();
  return value.can_use_three_daily === true;
}
function invoiceForQuote(value: unknown,q: Quote) {
  const invoice = row(value);
  return /^in_[A-Za-z0-9]+$/u.test(String(invoice.id)) && invoice.id !== q.previousInvoice && id(invoice.customer) === q.customer
    && invoiceSubscriptionId(invoice) === q.subscription && invoice.billing_reason === 'subscription_update' ? invoice : null;
}
function paymentUrl(value: unknown,q: Quote) {
  const invoice = invoiceForQuote(value,q);
  if (!invoice || invoice.status !== 'open' || invoice.currency !== 'eur' || invoice.amount_due !== q.due || typeof invoice.hosted_invoice_url !== 'string') return null;
  try {const url=new URL(invoice.hosted_invoice_url);return url.protocol==='https:' && url.hostname==='invoice.stripe.com' && !url.port && !url.username && !url.password ? url.href : null;}
  catch {return null;}
}
async function recoverInvoice(q: Quote,token: string) {
  const query = new URLSearchParams({type:'customer.subscription.updated',limit:'100','created[gte]':String((q.confirmedAt ?? q.date)-5),'created[lte]':String((q.confirmedAt ?? q.date)+600)});
  for (let page=0;page<3;page++) {
    const events = await stripeGet('/events?'+query);
    if (!Array.isArray(events.data)) return null;
    for (const raw of events.data) {
      const event=row(raw),sub=row(row(event.data).object);
      if (row(event.request).idempotency_key !== 'inrcy-agent-daily-'+token || sub.id !== q.subscription || id(sub.customer) !== q.customer) continue;
      const invoiceId = id(sub.latest_invoice);
      if (invoiceId && /^in_[A-Za-z0-9]+$/u.test(invoiceId) && invoiceId !== q.previousInvoice) return invoiceId;
    }
    if (!events.has_more || !id(events.data.at(-1))) break;
    query.set('starting_after',id(events.data.at(-1))!);
  }
  return null;
}
async function pendingPayment(access: Access,state: Option,current: Awaited<ReturnType<typeof context>>) {
  const q = state.quote,token=state.quote_id;
  if (state.phase !== 'applying' || !q || !token || q.actor !== access.actorId) return {pending:null,url:null};
  if (current.sub && (current.sub.id !== q.subscription || id(current.sub.customer) !== q.customer)) {
    await finish(access.accountId,token);return {pending:null,url:null};
  }
  let invoiceId=q.invoiceId;
  if (!invoiceId && current.sub && id(current.sub.latest_invoice) !== q.previousInvoice) {
    invoiceId = await recoverInvoice(q,token) ?? undefined;
    if (invoiceId) {
      const saved = await table().update({quote:{...q,invoiceId}}).eq('account_id',access.accountId).eq('phase','applying').eq('quote_id',token);
      if (saved.error) throw unavailable();
    }
  }
  const invoice = invoiceId ? await stripeGet('/invoices/'+encodeURIComponent(invoiceId)) : null;
  if (current.sub && !current.sub.pending_update && invoiceForQuote(invoice,q)?.status === 'void') {
    await finish(access.accountId,token);return {pending:null,url:null};
  }
  return {pending:token,url:current.sub?.pending_update ? paymentUrl(invoice,q) : null};
}
export async function readInrAgentDailyOption(access: Access): Promise<InrAgentDailyOptionState> {
  const plan=await supabaseAdmin.rpc('inrcy_inr_agent_publication_plan_rights',{p_user_id:access.accountId});
  const premium=Array.isArray(plan.data) && row(plan.data[0]).can_use_high_frequency === true;
  const fallback: InrAgentDailyOptionState={ok:true,accountId:access.accountId,...base,eligible:premium,canManage:false,active:false,
    hasSubscriptionItem:false,willRenew:false,canStop:false,
    maxPublicationsPerDay:premium?2:1,status:'unavailable',paidUntil:null,renewalAt:null,pendingQuoteId:null,paymentUrl:null,billingUnavailable:true};
  try {
    const [state,current,active]=await Promise.all([option(access.accountId),context(access.accountId),paidRights(access.accountId)]);
    const pending=state ? await pendingPayment(access,state,current) : {pending:null,url:null};
    const canceling=active && (state?.state==='canceling' || !current.dailyItem);
    const billingUnavailable=premium && (!current.sub || !current.premium || !current.editable) && !current.canStop && !pending.pending;
    return {...fallback,eligible:premium,canManage:access.actorId===current.owner && (current.premium && current.editable || current.canStop),
      hasSubscriptionItem:Boolean(current.dailyItem),willRenew:Boolean(current.dailyItem && current.sub && !current.sub.cancel_at_period_end && !current.sub.cancel_at),
      canStop:access.actorId===current.owner && current.canStop,
      active,maxPublicationsPerDay:active?3:premium?2:1,status:pending.pending?'payment_pending':billingUnavailable?'unavailable':active?canceling?'canceling':'active':'inactive',
      paidUntil:active?state?.paid_until ?? null:null,renewalAt:current.dailyItem ? iso(current.dailyItem.current_period_end):null,
      pendingQuoteId:pending.pending,paymentUrl:pending.url,billingUnavailable,unavailableReason:billingUnavailable?'contract_not_editable':null};
  } catch {return fallback;}
}
async function targetPrice() {
  const result=await stripeGet('/prices?active=true&limit=2&lookup_keys%5B%5D='+INR_AGENT_DAILY_OPTION_LOOKUP);
  const price=Array.isArray(result.data) && result.data.length===1 ? result.data[0] : null;
  if (!isInrAgentDailyOptionPrice(price,{requireActiveLookup:true}) || !id(price)) throw unavailable();
  return id(price)!;
}
async function dueFor(q: Quote) {
  if (!q.enabled) return {amount:0,renewalAt:q.renewalAt};
  const params=new URLSearchParams({subscription:q.subscription,customer:q.customer,
    'subscription_details[proration_behavior]':'always_invoice','subscription_details[proration_date]':String(q.date),'automatic_tax[enabled]':'true'});
  params.set('subscription_details[items][0][price]',q.price!);params.set('subscription_details[items][0][quantity]','1');
  const invoice=await stripePost('/invoices/create_preview',params);
  if (invoice.currency!=='eur' || row(invoice.automatic_tax).status!=='complete' || !Number.isSafeInteger(invoice.amount_due) || invoice.amount_due<0) throw unavailable();
  const lines=row(invoice.lines);
  if (lines.has_more || !Array.isArray(lines.data)) throw unavailable();
  const ends=lines.data.flatMap(raw=>{
    const line=row(raw),linePrice=id(row(row(line.pricing).price_details).price ?? line.price),period=row(line.period);
    return linePrice===q.price && line.quantity===1 && typeof line.amount==='number' && line.amount>=0
      && typeof period.start==='number' && typeof period.end==='number' && Number.isSafeInteger(period.start) && Number.isSafeInteger(period.end)
      && period.start<period.end && period.end>q.date ? [period.end] : [];
  });
  if (!ends.length) throw unavailable();
  return {amount:invoice.amount_due as number,renewalAt:iso(Math.min(...ends))};
}
export async function quoteInrAgentDailyOption(access: Access,enabled: boolean): Promise<InrAgentDailyOptionQuote> {
  const [state,current]=await Promise.all([option(access.accountId),context(access.accountId)]);
  if (current.owner!==access.actorId) throw new InrAgentDailyOptionError('DAILY_OPTION_OWNER_REQUIRED',403);
  if (!current.sub || (enabled ? !current.premium || !current.editable : !current.canStop)) throw new InrAgentDailyOptionError(enabled?'DAILY_OPTION_PREMIUM_REQUIRED':'DAILY_OPTION_CONTRACT_NOT_EDITABLE',403);
  if (state?.phase==='applying' || Boolean(current.dailyItem)===enabled) throw changed();
  if (enabled && state?.state==='canceling' && state.paid_until && Date.parse(state.paid_until)>Date.now()) throw changed();
  const q: Quote={actor:access.actorId,subscription:String(current.sub.id),customer:String(current.sub.customer),enabled,item:id(current.dailyItem),
    price:enabled?await targetPrice():id(row(current.dailyItem).price),date:now(),due:0,fingerprint:fingerprint(current.sub),
    previousInvoice:id(current.sub.latest_invoice),paidUntil:await paidRights(access.accountId) ? state?.paid_until ?? null : null,renewalAt:current.dailyItem ? iso(current.dailyItem.current_period_end) : null};
  const preview=await dueFor(q);q.due=preview.amount;q.renewalAt=preview.renewalAt;
  const token=randomUUID(),inserted=await table().upsert({account_id:access.accountId},{onConflict:'account_id',ignoreDuplicates:true});
  if (inserted.error) throw unavailable();
  const stored=await table().update({phase:'quoted',quote_id:token,quote:q}).eq('account_id',access.accountId).in('phase',['idle','quoted']).select('quote_id').maybeSingle();
  if (stored.error || stored.data?.quote_id!==token) throw changed();
  return {ok:true,accountId:access.accountId,...base,quoteId:token,enabled,amountDueCents:q.due,paidUntil:q.paidUntil,
    renewalAt:q.renewalAt,expiresAt:new Date((q.date+600)*1000).toISOString()};
}
export async function confirmInrAgentDailyOption(access: Access,token: string) {
  const state=await option(access.accountId),q=state?.quote;
  if (!state || !q || state.quote_id!==token || q.actor!==access.actorId) throw changed();
  if (state.phase==='applying') return readInrAgentDailyOption(access);
  const current=await context(access.accountId);
  if (current.owner!==access.actorId || (q.enabled ? !current.premium || !current.editable : !current.canStop) || !current.sub || current.sub.id!==q.subscription || id(current.sub.customer)!==q.customer
    || state.phase!=='quoted' || now()-q.date>600 || fingerprint(current.sub)!==q.fingerprint || Boolean(current.dailyItem)===q.enabled
    || (q.enabled && await targetPrice()!==q.price)) throw changed();
  const preview=await dueFor(q);
  if (preview.amount!==q.due || preview.renewalAt!==q.renewalAt || now()-q.date>600) throw changed();
  q.confirmedAt=now();
  const claimed=await table().update({phase:'applying',quote:q}).eq('account_id',access.accountId).eq('quote_id',token).eq('phase','quoted').select('quote_id').maybeSingle();
  if (claimed.error || !claimed.data) throw changed();
  // The first snapshot may precede another completed change. Verify again while this subscription is reserved.
  try {
    const reserved=await context(access.accountId),reservedPreview=await dueFor(q);
    if (reserved.owner!==access.actorId || (q.enabled ? !reserved.premium || !reserved.editable : !reserved.canStop) || !reserved.sub || reserved.sub.id!==q.subscription
      || id(reserved.sub.customer)!==q.customer || fingerprint(reserved.sub)!==q.fingerprint || Boolean(reserved.dailyItem)===q.enabled
      || reservedPreview.amount!==q.due || reservedPreview.renewalAt!==q.renewalAt || now()-q.date>600) throw changed();
  } catch (error) {await finish(access.accountId,token);throw error;}
  const params=new URLSearchParams(q.enabled ? {payment_behavior:'pending_if_incomplete',proration_behavior:'always_invoice',proration_date:String(q.date),'expand[]':'latest_invoice'}
    : {proration_behavior:'none','expand[]':'latest_invoice'});
  if (q.item) params.set('items[0][id]',q.item);
  if (q.enabled) {params.set('items[0][price]',q.price!);params.set('items[0][quantity]','1');}
  else params.set('items[0][deleted]','true');
  let result;
  try {result=await stripePost('/subscriptions/'+q.subscription,params,{idempotencyKey:'inrcy-agent-daily-'+token});}
  catch (error) {
    const failure=error as {stripeStatus?:number;stripeType?:string;stripeCode?:string};
    if (failure.stripeStatus===400 && failure.stripeType==='invalid_request_error'
      && ['resource_missing','parameter_missing','parameter_unknown','parameter_invalid_empty','parameter_invalid_integer','parameter_invalid_string_empty'].includes(failure.stripeCode??'')) await finish(access.accountId,token);
    throw error;
  }
  const invoice=invoiceForQuote(result?.latest_invoice,q);
  if (result?.id===q.subscription && id(result.customer)===q.customer && invoice) {
    const saved=await table().update({quote:{...q,invoiceId:String(invoice.id)}}).eq('account_id',access.accountId).eq('phase','applying').eq('quote_id',token);
    if (saved.error) throw unavailable();
  }
  // Only the signed webhook may project the paid entitlement or finish the intention.
  return readInrAgentDailyOption(access);
}

/** Called only after webhook signature verification. No browser path calls this writer. */
export async function reconcileInrAgentDailyOptionStripeEvent(event: {type?: unknown; data?: {object?: unknown}}) {
  const type=String(event.type??''),object=row(event.data?.object);
  if (['charge.refunded','charge.dispute.created','radar.early_fraud_warning.created'].includes(type)) return reconcileDailyOptionRisk(type,object);
  if (type==='credit_note.created') {
    const invoiceId=id(object.invoice);
    if (!invoiceId || !/^in_[A-Za-z0-9]+$/u.test(invoiceId)) return false;
    const invoice=row(await stripeGet('/invoices/'+encodeURIComponent(invoiceId))),subscriptionId=invoiceSubscriptionId(invoice),customerId=id(invoice.customer);
    if (id(invoice)!==invoiceId || (id(object.customer) && id(object.customer)!==customerId)) throw unavailable();
    if (!subscriptionId || !customerId || (Number(invoice.post_payment_credit_notes_amount ?? 0)<=0 && object.type!=='post_payment')) return false;
    return blockInvoice(subscriptionId,customerId,invoiceId);
  }
  const subscriptionId=type.startsWith('customer.subscription.') ? id(object.id) : type.startsWith('invoice.') ? invoiceSubscriptionId(object) : null;
  if (!subscriptionId || !/^sub_[A-Za-z0-9]+$/u.test(subscriptionId)) return false;
  let result=await table().select(columns).eq('subscription_id',subscriptionId).maybeSingle();
  if (result.error) throw unavailable();
  if (!result.data) result=await table().select(columns).eq('phase','applying').eq('quote->>subscription',subscriptionId).maybeSingle();
  if (result.error) throw unavailable();
  const previous=result.data as Option | null;
  if (!previous) return false;
  const observedAt=new Date().toISOString(),current=await context(previous.account_id),sub=current.sub;
  if (!sub || sub.id!==subscriptionId || (previous.customer_id && id(sub.customer)!==previous.customer_id)) throw unavailable();
  const invoice=type==='invoice.paid' || type==='invoice.payment_succeeded'
    ? await stripeGet('/invoices/'+encodeURIComponent(String(object.id))) : row(sub.latest_invoice);
  if (id(invoice)===previous.last_invoice_id && (row(invoice).status!=='paid' || Number(row(invoice).post_payment_credit_notes_amount ?? 0)>0)) {
    await blockInvoice(subscriptionId,String(sub.customer),String(previous.last_invoice_id));
  }
  const proof=current.premium ? paidInrAgentDailyOptionPeriod(sub,invoice) : null;
  const same=previous.subscription_id===subscriptionId && previous.customer_id===id(sub.customer);
  const paidUntil=proof?.paidUntil ?? (same && current.premium && sub.status==='active' ? previous.paid_until : null);
  const active=Boolean(paidUntil && Date.parse(paidUntil)>Date.now());
  const saved=await supabaseAdmin.rpc('inrcy_sync_inr_agent_daily_option',{
    p_account_id:previous.account_id,p_owner_id:current.owner,p_subscription_id:subscriptionId,p_customer_id:String(sub.customer),
    p_item_id:proof?.itemId ?? previous.subscription_item_id,p_price_id:proof?.priceId ?? previous.price_id,
    p_invoice_id:proof?.invoiceId ?? previous.last_invoice_id,p_paid_until:paidUntil,
    p_state:active ? current.dailyItem ? 'active':'canceling':'inactive',p_observed_at:observedAt});
  if (saved.error) throw unavailable();
  if (saved.data===true && previous.phase==='applying' && previous.quote_id && previous.quote
    && (previous.quote.enabled ? active && Boolean(current.dailyItem) : !current.dailyItem)) await finish(previous.account_id,previous.quote_id);
  else if (previous.phase==='applying' && previous.quote?.enabled && !current.dailyItem && !sub.pending_update) {
    // An expired pending update can close its exact void invoice without waiting for a browser reopening.
    await pendingPayment({accountId:previous.account_id,actorId:previous.quote.actor},previous,current);
  }
  return true;
}

async function blockInvoice(subscriptionId: string,customerId: string,invoiceId: string) {
  const result=await supabaseAdmin.rpc('inrcy_block_inr_agent_daily_option',{
    p_subscription_id:subscriptionId,p_customer_id:customerId,p_invoice_id:invoiceId});
  if (result.error) throw unavailable();
  return result.data===true;
}
/** Resolve risk through Stripe resources, never customer email or caller metadata. */
async function reconcileDailyOptionRisk(type: string,object: Record<string,unknown>) {
  let charge=type==='charge.refunded' ? object : null;
  if (!charge && id(object.charge)) charge=row(await stripeGet('/charges/'+encodeURIComponent(id(object.charge)!)));
  const paymentIntent=id(object.payment_intent) ?? id(charge?.payment_intent);
  const invoices=new Set<string>();
  const legacyInvoice=id(charge?.invoice);
  if (legacyInvoice) invoices.add(legacyInvoice);
  if (paymentIntent) {
    const query=new URLSearchParams({'payment[type]':'payment_intent','payment[payment_intent]':paymentIntent,status:'paid',limit:'100'});
    let complete=false;
    for (let page=0;page<3;page++) {
      const payments=await stripeGet('/invoice_payments?'+query);
      if (!Array.isArray(payments.data)) throw unavailable();
      for (const raw of payments.data) {
        const payment=row(raw);
        if (payment.status!=='paid' || row(payment.payment).type!=='payment_intent' || id(row(payment.payment).payment_intent)!==paymentIntent) throw unavailable();
        const invoice=id(payment.invoice);if (invoice) invoices.add(invoice);
      }
      if (!payments.has_more) {complete=true;break;}
      const cursor=id(payments.data.at(-1));if (!cursor) throw unavailable();query.set('starting_after',cursor);
    }
    if (!complete) throw unavailable();
  }
  let handled=false;
  for (const invoiceId of invoices) {
    if (!/^in_[A-Za-z0-9]+$/u.test(invoiceId)) throw unavailable();
    const invoice=row(await stripeGet('/invoices/'+encodeURIComponent(invoiceId))),subscriptionId=invoiceSubscriptionId(invoice),customerId=id(invoice.customer);
    if (id(invoice)!==invoiceId || (id(charge?.customer) && id(charge?.customer)!==customerId)) throw unavailable();
    if (!subscriptionId || !customerId) continue;
    // This blocks only the exact invoice currently proving this add-on. An unrelated or old refund cannot revoke a newer paid term.
    handled=await blockInvoice(subscriptionId,customerId,invoiceId) || handled;
  }
  return handled;
}
