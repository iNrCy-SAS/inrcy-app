import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { stripeGet, stripePost } from '@/lib/stripeRest';

export class SubscriptionMutationReservationError extends Error {
  constructor(readonly code: string,readonly status: number) {super('Une modification de facturation attend sa vérification avant toute nouvelle confirmation.');}
}
/** Use the same durable subscription reservation as both paid options. */
export async function beginPlanMutationReservation(ownerId: string,subscriptionId: string) {
  const token=randomUUID();
  const claimed=await supabaseAdmin.rpc('inrcy_claim_plan_change',{p_owner_id:ownerId,p_subscription_id:subscriptionId,p_quote_id:token});
  if (claimed.error) throw new SubscriptionMutationReservationError('BILLING_RESERVATION_UNAVAILABLE',503);
  if (claimed.data!==true) throw new SubscriptionMutationReservationError('SUBSCRIPTION_OPTION_BUSY',409);
  let uncertain=false;
  return {
    async post(...args: Parameters<typeof stripePost>) {
      if (args[0]==='/invoices/create_preview') return stripePost(...args);
      const requestKey=args[2]?.idempotencyKey ?? 'inrcy-plan-locked-'+token+'-'+createHash('sha256').update(args[0]+'?'+args[1].toString()).digest('hex').slice(0,20);
      const recorded=await supabaseAdmin.rpc('inrcy_record_plan_change_request',{
        p_owner_id:ownerId,p_subscription_id:subscriptionId,p_quote_id:token,p_path:args[0],p_key:requestKey,p_started_at:new Date().toISOString()});
      if (recorded.error || recorded.data!==true) throw new SubscriptionMutationReservationError('BILLING_RESERVATION_UNAVAILABLE',503);
      try {return await stripePost(args[0],args[1],{...args[2],idempotencyKey:requestKey});}
      catch (error) {
        const status=(error as {stripeStatus?:number})?.stripeStatus;
        if (args[0]!=='/invoices/create_preview' && ![400,401,403,404].includes(status??0)) uncertain=true;
        throw error;
      }
    },
    async finish() {
      // Lost provider outcomes keep their reservation. They require reconciliation, never a new random request.
      if (uncertain) return;
      const released=await supabaseAdmin.rpc('inrcy_release_plan_change',{p_owner_id:ownerId,p_subscription_id:subscriptionId,p_quote_id:token});
      if (released.error || released.data!==true) throw new SubscriptionMutationReservationError('BILLING_RECONCILIATION_REQUIRED',503);
    },
  };
}

const record=(value: unknown): Record<string,unknown>=>value && typeof value==='object' ? value as Record<string,unknown> : {};
const id=(value: unknown)=>typeof value==='string'?value:typeof record(value).id==='string'?String(record(value).id):null;
/** Prove the exact lost request from Stripe's event log. This path never repeats a provider mutation. */
export async function reconcilePlanMutationReservation(ownerId: string,subscriptionId: string,customerId: string) {
  const pending=await supabaseAdmin.rpc('inrcy_read_plan_change_reservation',{p_owner_id:ownerId,p_subscription_id:subscriptionId});
  if (pending.error) throw new SubscriptionMutationReservationError('BILLING_RECONCILIATION_REQUIRED',503);
  const value=Array.isArray(pending.data)?record(pending.data[0]):{};
  if (!value.quote_id || typeof value.request_key!=='string' || typeof value.request_path!=='string' || typeof value.request_started_at!=='string') return false;
  const path=value.request_path;
  // A schedule creation is only the first step of a downgrade. Never claim that its full configuration was applied.
  if (path==='/subscription_schedules') return false;
  const subscriptionPath='/subscriptions/'+subscriptionId;
  const schedule=path.match(/^\/subscription_schedules\/(sub_sched_[A-Za-z0-9]+)(\/release)?$/u);
  if (path!==subscriptionPath && !schedule) return false;
  const type=path===subscriptionPath?'customer.subscription.updated':schedule?.[2]?'subscription_schedule.released':'subscription_schedule.updated';
  const start=Math.floor(Date.parse(value.request_started_at)/1000);
  if (!Number.isSafeInteger(start)) return false;
  const query=new URLSearchParams({type,limit:'100','created[gte]':String(start-5),'created[lte]':String(start+600)});
  for (let page=0;page<3;page++) {
    const events=await stripeGet('/events?'+query);
    if (!Array.isArray(events.data)) throw new SubscriptionMutationReservationError('BILLING_RECONCILIATION_REQUIRED',503);
    for (const raw of events.data) {
      const event=record(raw),object=record(record(event.data).object);
      if (record(event.request).idempotency_key!==value.request_key || id(object.customer)!==customerId) continue;
      if (path===subscriptionPath ? id(object.id)!==subscriptionId : id(object.id)!==schedule?.[1] || id(object.subscription ?? object.released_subscription)!==subscriptionId) continue;
      const released=await supabaseAdmin.rpc('inrcy_release_plan_change',{p_owner_id:ownerId,p_subscription_id:subscriptionId,p_quote_id:String(value.quote_id)});
      if (released.error) throw new SubscriptionMutationReservationError('BILLING_RECONCILIATION_REQUIRED',503);
      return released.data===true;
    }
    if (!events.has_more) break;
    const cursor=id(events.data.at(-1));if (!cursor) break;query.set('starting_after',cursor);
  }
  return false;
}
