import "server-only";
import type {SiteAccess} from "./access";
import type {DomainRegistrationStore, RegistrationStoredState} from "./domainRegistrationStore";
import {DomainPurchaseError, type DomainOrderRow, type DomainRegistrationBilling, type DomainRegistrationApproval} from "./domainRegistrationContracts";
import {domainHash} from "./domainLaunchState";
import type {DomainRegistrationQuote} from "./domainRegistrationPolicy";

type BillingContract = {subscription:string; customer:string; nextBillingAt:string};
export type DomainBilling = {
  read(access:SiteAccess): Promise<BillingContract|null>;
  send(contract:BillingContract,order:DomainOrderRow):Promise<string|null>;
};
export const registrationBilling:DomainBilling = {
  async read(access) {
    // Reuse the tenant, owner, base subscription, currency and Stripe Tax checks used for paid pages.
    const {readSiteBillingContract}=await import("./sitePageSubscription");
    const {sub,owner,editable}=await readSiteBillingContract(access.accountId);
    if (!editable || owner!==access.actorId || !sub || sub.pause_collection || sub.billing_thresholds || sub.pending_invoice_item_interval) return null;
    const items=sub.items.data;
    const due=items[0]?.current_period_end ?? sub.current_period_end;
    if (!due || !Number.isSafeInteger(due) || items.some(item=>
      item.price.recurring?.interval!=="month" || item.price.recurring.interval_count!==1 ||
      (item.current_period_end ?? sub.current_period_end)!==due)) return null;
    return {subscription:sub.id, customer:sub.customer, nextBillingAt:new Date(due*1000).toISOString()};
  },
  async send(contract,order) {
    const {stripePost}=await import("@/lib/stripeRest");
    const {amountCents}=order.approval;
    const params=new URLSearchParams({customer:contract.customer, subscription:contract.subscription,
      currency:"eur", amount:String(amountCents), tax_behavior:"inclusive", discountable:"false",
      description:"Enregistrement du nom de domaine "+order.domain+" (1 an)",
      "metadata[inrcy_domain_order]":order.id});
    const result=await stripePost("/invoiceitems", params, {idempotencyKey:"inrcy-domain-v1-"+order.id});
    if (result?.object!=="invoiceitem" || typeof result.id!=="string" || !/^ii_[a-zA-Z0-9]+$/u.test(result.id)
      || result.amount!==amountCents || result.currency!=="eur" || result.discountable!==false
      || result.customer!==contract.customer || result.metadata?.inrcy_domain_order!==order.id
      || result.invoice!==null || (result.subscription && result.subscription!==contract.subscription)) return null;
    return result.id;
  },
};

export function billingSummary(order:DomainOrderRow):DomainRegistrationBilling|null {
  const {billingAccepted,amountCents,nextBillingAt}=order.approval;
  if (!billingAccepted) return null;
  const status=order.billing_item_id ? "scheduled" : order.billing_review || order.phase==="needs_attention" ? "review"
    : order.phase==="approved" ? "approved" : "pending";
  return {amountCents,nextBillingAt,status};
}
export function lockBilling(access:SiteAccess,contract:BillingContract|null,approval:DomainRegistrationApproval,quote:DomainRegistrationQuote,now:number) {
  if (!contract || quote.accountId!==access.accountId || quote.currency!=="EUR" || !approval.billingAccepted
    || approval.amountCents!==quote.registrationInclTaxCents || approval.amountCents<=0
    || approval.nextBillingAt!==contract.nextBillingAt || !(Date.parse(contract.nextBillingAt)>now))
    throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_PRICE_CHANGED");
  return domainHash({accountId:access.accountId,actorId:access.actorId,quoteHash:quote.quoteHash,...contract});
}

// Only the persisted, delivered supplier order may schedule an invoice line. Stripe's API v1
// idempotency window is at least 24h. Outside it, an ambiguous request needs reconciliation.
export async function scheduleDomainInvoice(access:SiteAccess,initial:RegistrationStoredState,quote:DomainRegistrationQuote,
  runtime:{billing:DomainBilling;store:DomainRegistrationStore;now:()=>number;revalidate:()=>Promise<void>}) {
  let state=initial;
  let order=state.order!;
  if (order.phase!=="registered" || !order.approval.billingAccepted || order.billing_item_id || order.billing_review) return state;
  if (!order.receipt || order.receipt.orderStatus!=="delivered" || order.receipt.orderId!==order.provider_order_id
    || order.receipt.domain!==order.domain || order.receipt.registrationInclTaxCents!==quote.registrationInclTaxCents
    || order.quote_hash!==quote.quoteHash) throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_CONFLICT");
  await runtime.revalidate();
  state=await runtime.store.billing(order,"start");
  order=state.order!;
  if (order.billing_item_id || order.billing_review) return state;
  const elapsed=runtime.now()-Date.parse(order.billing_started_at??"");
  if (!(elapsed<20*3600000) || !(Date.parse(order.approval.nextBillingAt)>runtime.now())) return runtime.store.billing(order,"review");
  try {
    const contract=await runtime.billing.read(access);
    if (!contract || lockBilling(access,contract,order.approval,quote,runtime.now())!==order.approval.contractHash)
      return runtime.store.billing(order,"review");
    await runtime.revalidate();
    const item=await runtime.billing.send(contract,order);
    return await runtime.store.billing(order,item?"scheduled":"review",item);
  } catch (error) {
    if (error instanceof DomainPurchaseError && error.code==="SITE_DOMAIN_REGISTRATION_PRICE_CHANGED") return runtime.store.billing(order,"review");
    // Delivery stays recorded even when Stripe or the database times out. The recovery job
    // resumes with the same order ID and the same request, without a second OVH checkout.
    return state;
  }
}
