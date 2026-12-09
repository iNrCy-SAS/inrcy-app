import "server-only";
import { createHash } from "node:crypto";
import { invoiceSubscriptionId } from "@/lib/stripeWebhookPayload";

export const FOUNDER_OPTION_STRIPE_VERSION="2026-11-18.endive";
export class FounderSiteOptionError extends Error {
  constructor(readonly code:string,readonly status=409){super(code);}
}
export type FounderOptionContract={accountId:string;ownerId:string;customerId:string|null;subscriptionId:string|null};
export type VerifiedFounderOptionPayment={amountHtCents:number;validFrom:string;validUntil:string;paymentSettledAt:string;paymentProofHash:string;billingReference:string;optionLineId:string};
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
const id=(value:unknown)=>typeof value==="string"?value:typeof object(value).id==="string"?String(object(value).id):null;
const integer=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0;
const failure=()=>new FounderSiteOptionError("SITE_ENTITLEMENT_PAYMENT_UNVERIFIED",422);
const timestamp=(value:unknown,now:number)=>integer(value)&&value>0&&value<=Math.floor(now/1000)?value:null;

/** Read-only Stripe verification. An invoice's total or editable request metadata never identifies an option. */
export async function verifyFounderStripeOptionPayment(input:{contract:FounderOptionContract;invoiceId:string;optionLineId:string;agreementProofHash:string},deps:{get(path:string):Promise<unknown>;now?:()=>number}):Promise<VerifiedFounderOptionPayment>{
  const {contract,invoiceId,optionLineId,agreementProofHash}=input,now=(deps.now??Date.now)();
  if(!/^in_[A-Za-z0-9]{2,120}$/u.test(invoiceId)||!/^il_[A-Za-z0-9_]{2,160}$/u.test(optionLineId)||!/^[a-f0-9]{64}$/u.test(agreementProofHash)||!contract.customerId||!contract.subscriptionId)throw failure();
  const invoice=object(await deps.get(`/invoices/${encodeURIComponent(invoiceId)}`));
  if(id(invoice)!==invoiceId||id(invoice.customer)!==contract.customerId||invoiceSubscriptionId(invoice)!==contract.subscriptionId||invoice.status!=="paid"||invoice.currency!=="eur"||!integer(invoice.amount_paid)||invoice.amount_paid<=0||invoice.amount_remaining!==0)throw failure();
  if(invoice.total!==invoice.amount_paid||invoice.amount_due!==invoice.total
    ||[invoice.starting_balance,invoice.ending_balance,invoice.pre_payment_credit_notes_amount,invoice.post_payment_credit_notes_amount].some(value=>value!=null&&value!==0)
    ||[invoice.discounts,invoice.total_discount_amounts,invoice.total_pretax_credit_amounts].some(value=>Array.isArray(value)&&value.length>0))throw failure();
  const paidAt=timestamp(object(invoice.status_transitions).paid_at,now);if(paidAt===null)throw failure();
  const lines=object(await deps.get(`/invoices/${encodeURIComponent(invoiceId)}/lines?limit=100`));
  if(!Array.isArray(lines.data)||lines.has_more!==false)throw failure();
  const matching=lines.data.map(object).filter(line=>id(line)===optionLineId);if(matching.length!==1)throw failure();
  const line=matching[0],metadata=object(line.metadata),period=object(line.period);
  if(line.invoice!=null&&id(line.invoice)!==invoiceId||line.currency!=="eur"||metadata.inrcy_kind!=="founder_site_option"||metadata.inrcy_account_id!==contract.accountId||metadata.agreement_proof_hash!==agreementProofHash||!integer(period.start)||!integer(period.end)||period.end<=period.start||period.end<=Math.floor(now/1000))throw failure();
  if(!integer(line.amount)||line.amount<=0||Array.isArray(line.discounts)&&line.discounts.length>0||Array.isArray(line.discount_amounts)&&line.discount_amounts.length>0)throw failure();
  let amountHtCents:number;
  const explicitInvoiceItem=object(line.parent).type==="invoice_item_details"||line.type==="invoiceitem";
  if(integer(line.amount_excluding_tax)&&line.amount_excluding_tax>0)amountHtCents=line.amount_excluding_tax;
  else{
    const priceId=id(object(object(line.pricing).price_details).price)??id(line.price);
    if(!priceId||!/^price_[A-Za-z0-9]{2,120}$/u.test(priceId))throw failure();
    const price=object(await deps.get(`/prices/${encodeURIComponent(priceId)}`));
    if(id(price)!==priceId||price.currency!=="eur"||price.tax_behavior!=="exclusive"||!explicitInvoiceItem&&object(price.metadata).inrcy_kind!=="founder_site_option")throw failure();
    amountHtCents=line.amount;
  }
  if(!explicitInvoiceItem&&integer(line.amount_excluding_tax)){
    const priceId=id(object(object(line.pricing).price_details).price)??id(line.price);if(!priceId||!/^price_[A-Za-z0-9]{2,120}$/u.test(priceId))throw failure();
    const price=object(await deps.get(`/prices/${encodeURIComponent(priceId)}`));if(id(price)!==priceId||object(price.metadata).inrcy_kind!=="founder_site_option")throw failure();
  }
  if(amountHtCents>2147483647||amountHtCents>invoice.amount_paid)throw failure();
  const verifiedCharges:string[]=[];
  const verifyCharge=async(chargeId:string,allocated:number)=>{
    if(!/^ch_[A-Za-z0-9]{2,120}$/u.test(chargeId))throw failure();
    const charge=object(await deps.get(`/charges/${encodeURIComponent(chargeId)}`));
    if(id(charge)!==chargeId||id(charge.customer)!==contract.customerId||charge.currency!=="eur"||charge.status!=="succeeded"||charge.paid!==true||charge.captured!==true||charge.refunded!==false||charge.disputed!==false||charge.amount_refunded!==0||!integer(charge.amount)||charge.amount<allocated||charge.amount_captured!=null&&(!integer(charge.amount_captured)||charge.amount_captured<allocated)||charge.invoice!=null&&id(charge.invoice)!==invoiceId)throw failure();
    verifiedCharges.push(chargeId);
  };
  const verifyIntent=async(intentId:string,allocated:number)=>{
    if(!/^pi_[A-Za-z0-9]{2,120}$/u.test(intentId))throw failure();
    const intent=object(await deps.get(`/payment_intents/${encodeURIComponent(intentId)}`));
    if(id(intent)!==intentId||id(intent.customer)!==contract.customerId||intent.currency!=="eur"||intent.status!=="succeeded"||!integer(intent.amount_received)||intent.amount_received<allocated)throw failure();
    const chargeId=id(intent.latest_charge);if(!chargeId)throw failure();await verifyCharge(chargeId,allocated);
  };
  const legacyCharge=id(invoice.charge),legacyIntent=id(invoice.payment_intent);
  if(legacyCharge)await verifyCharge(legacyCharge,invoice.amount_paid);
  else if(legacyIntent)await verifyIntent(legacyIntent,invoice.amount_paid);
  else{
    const payments=object(await deps.get(`/invoice_payments?invoice=${encodeURIComponent(invoiceId)}&status=paid&limit=100`));
    if(!Array.isArray(payments.data)||payments.has_more!==false||!payments.data.length||payments.data.length>8)throw failure();
    let allocated=0;const byIntent=new Map<string,number>();
    for(const entry of payments.data){
      const payment=object(entry),source=object(payment.payment);
      if(id(payment.invoice)!==invoiceId||payment.status!=="paid"||payment.currency!=="eur"||!integer(payment.amount_paid)||payment.amount_paid<=0||source.type!=="payment_intent")throw failure();
      const intentId=id(source.payment_intent);if(!intentId)throw failure();byIntent.set(intentId,(byIntent.get(intentId)??0)+payment.amount_paid);allocated+=payment.amount_paid;
    }
    if(!Number.isSafeInteger(allocated)||allocated!==invoice.amount_paid)throw failure();
    for(const [intentId,amount]of byIntent)await verifyIntent(intentId,amount);
  }
  const validFrom=new Date(period.start*1000).toISOString(),validUntil=new Date(period.end*1000).toISOString(),paymentSettledAt=new Date(paidAt*1000).toISOString();
  const proof={version:1,purpose:"paid_founder_site_option",accountId:contract.accountId,ownerId:contract.ownerId,customerId:contract.customerId,subscriptionId:contract.subscriptionId,invoiceId,optionLineId,amountHtCents,currency:"EUR",validFrom,validUntil,paymentSettledAt,agreementProofHash,charges:[...new Set(verifiedCharges)].sort()};
  return{amountHtCents,validFrom,validUntil,paymentSettledAt,paymentProofHash:createHash("sha256").update(JSON.stringify(proof)).digest("hex"),billingReference:`${invoiceId}/${optionLineId}`,optionLineId};
}
