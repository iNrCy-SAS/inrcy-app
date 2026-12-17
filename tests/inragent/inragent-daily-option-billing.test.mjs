import assert from 'node:assert/strict';
import test from 'node:test';
import {modules} from '../sites/static-renderer.fixture.mjs';

const access={accountId:'accountA',actorId:'ownerA'},period=Math.floor(Date.now()/1000)+28*86400;
const price={id:'price_daily3',product:'inrcy_inr_agent_daily3_v1',active:true,lookup_key:'inrcy_inr_agent_daily3_monthly_eur_v1',
  tax_behavior:'exclusive',unit_amount:1000,currency:'eur',recurring:{interval:'month',interval_count:1}};
const daily=()=>({id:'si_daily3',quantity:1,price:{...price},current_period_end:period});
function fixture(){
  const state={row:null,items:[],premium:true,editable:true,amount:645,writes:0,mode:'pay',pending:false,invoice:null,
    events:[],otherApplying:false,providerDown:false,customer:'cus_owner',subscription:'sub_main',owner:'ownerA',invoiceSeq:0,
    basePeriod:period,baseInterval:'month',billingMode:'classic',automaticTax:true,previewLines:true,changeOnClaim:false,stripeStatus:'active'};
  const db={from(name){
    assert.equal(name,'inrcy_inr_agent_daily_options');let update=null;const filters=[];
    const query={select(){return this;},eq(key,value){filters.push(record=>key==='quote->>subscription'?record.quote?.subscription===value:record[key]===value);return this;},
      in(key,values){filters.push(record=>values.includes(record[key]));return this;},update(value){update=value;return this;},
      async upsert(){state.row??={account_id:access.accountId,phase:'idle',quote_id:null,quote:null,state:'inactive',paid_until:null};return {};},
      async maybeSingle(){if(state.row&&filters.every(fn=>fn(state.row))){
        if(update?.phase==='applying'&&state.otherApplying)return {error:{message:'SUBSCRIPTION_OPTION_BUSY'},data:null};
        if(update)Object.assign(state.row,structuredClone(update));
        if(update?.phase==='applying'&&state.changeOnClaim)state.customer='cus_changed';
        return {data:structuredClone(state.row),error:null};}return {data:null,error:null};},
      then(resolve,reject){return this.maybeSingle().then(resolve,reject);}};return query;
  },async rpc(name,args){
    if(name==='inrcy_inr_agent_publication_plan_rights')return {data:[{can_use_high_frequency:state.premium,can_publish_without_validation:true}]};
    if(name==='inrcy_inr_agent_daily_contract_eligible')return {data:state.premium};
    if(name==='inrcy_inr_agent_daily_option_rights')return {data:[{can_use_three_daily:state.premium&&['active','canceling'].includes(state.row?.state)&&Date.parse(state.row.paid_until)>Date.now()}]};
    if(name==='inrcy_block_inr_agent_daily_option'){
      if(state.row?.subscription_id===args.p_subscription_id&&state.row.customer_id===args.p_customer_id&&state.row.last_invoice_id===args.p_invoice_id){state.row.blocked_invoice_id=args.p_invoice_id;state.row.state='inactive';return {data:true};}return {data:false};
    }
    assert.equal(name,'inrcy_sync_inr_agent_daily_option');
    assert.equal(args.p_account_id,access.accountId);state.row??={account_id:access.accountId,phase:'idle',quote_id:null,quote:null};
    if(state.row.observed_at&&state.row.observed_at>args.p_observed_at)return {data:false};
    Object.assign(state.row,{owner_id:args.p_owner_id,subscription_id:args.p_subscription_id,customer_id:args.p_customer_id,
      subscription_item_id:args.p_item_id,price_id:args.p_price_id,last_invoice_id:args.p_invoice_id,paid_until:args.p_paid_until,
      state:state.row.blocked_invoice_id===args.p_invoice_id?'inactive':args.p_state,observed_at:args.p_observed_at});return {data:true};
  }};
  function sub(){return {id:state.subscription,customer:state.customer,status:state.stripeStatus,currency:'eur',current_period_end:state.basePeriod,billing_mode:{type:state.billingMode},
    items:{data:[{id:'si_main',quantity:1,price:{id:'price_main',product:'premium',recurring:{interval:state.baseInterval,interval_count:1}},current_period_end:state.basePeriod},...state.items],has_more:false},
    pending_update:state.pending?{expires_at:period}:null,automatic_tax:{enabled:state.automaticTax},latest_invoice:state.invoice};}
  const get=async path=>{
    if(state.providerDown)throw Error('offline');
    if(path.startsWith('/prices?'))return {data:[price]};
    if(path.startsWith('/charges/'))return {id:'ch_risk',customer:state.customer,payment_intent:'pi_risk'};
    if(path.startsWith('/invoice_payments?'))return {has_more:false,data:[{id:'inpay_risk',status:'paid',invoice:state.invoice.id,payment:{type:'payment_intent',payment_intent:'pi_risk'}}]};
    if(path.startsWith('/events?'))return {data:state.events,has_more:false};
    if(path.startsWith('/invoices/'))return state.invoice;
    if(path.startsWith('/invoices?'))return {data:state.invoice?[state.invoice]:[],has_more:false};
    throw Error('unexpected GET '+path);
  };
  const api=modules({
    '@/lib/supabaseAdmin':{supabaseAdmin:db},
    '@/lib/billingCatalog':{commercialPriceFromId:()=>({plan:state.premium?'Premium':'Standard'})},
    '@/lib/sites/sitePageSubscription':{readSiteBillingContract:async()=>{
      if(state.providerDown)throw Error('offline');return {owner:state.owner,sub:sub(),basePrice:'price_main',editable:state.editable&&!state.pending&&state.automaticTax&&(state.baseInterval==='month'||state.billingMode==='flexible')};}},
    '@/lib/stripeRest':{stripeGet:get,stripePost:async(path,params,options)=>{
      if(path==='/invoices/create_preview')return {currency:'eur',automatic_tax:{status:'complete'},amount_due:state.amount,
        lines:{has_more:false,data:state.previewLines?[{price:'price_daily3',quantity:1,amount:state.amount,period:{start:period-28*86400,end:period}}]:[]}};
      assert.equal(path,'/subscriptions/sub_main');assert.ok(options.idempotencyKey.startsWith('inrcy-agent-daily-'));state.writes++;
      if(state.mode==='lost-before')throw Error('lost before Stripe');
      if(params.get('items[0][deleted]')==='true'){
        assert.equal(params.get('proration_behavior'),'none');assert.equal(params.get('items[0][id]'),'si_daily3');state.items=[];return sub();
      }
      assert.equal(params.get('payment_behavior'),'pending_if_incomplete');assert.equal(params.get('proration_behavior'),'always_invoice');
      assert.equal(params.get('items[0][quantity]'),'1');
      state.pending=state.mode==='pending'||state.mode==='lost-after';
      if(!state.pending)state.items=[daily()];
      state.invoice={id:'in_add'+(++state.invoiceSeq),customer:state.customer,subscription:state.subscription,currency:'eur',amount_due:state.amount,
        status:state.pending?'open':'paid',billing_reason:'subscription_update',hosted_invoice_url:'https://invoice.stripe.com/i/ours',
        lines:{has_more:false,data:[{subscription_item:'si_daily3',price:'price_daily3',quantity:1,amount:state.amount,period:{start:period-28*86400,end:period}}]}};
      state.events.push({id:'evt_add',request:{idempotency_key:options.idempotencyKey},data:{object:sub()}});
      if(state.mode==='lost-after')throw Error('lost response');return sub();
    }},
  })('lib/inrAgentDailyOptionBilling.ts');
  const webhook=()=>api.reconcileInrAgentDailyOptionStripeEvent({type:'customer.subscription.updated',data:{object:{id:state.subscription}}});
  return {state,api,webhook,db,sub};
}

test('Premium needs quote, explicit owner consent, applied payment AND webhook before a third publication',async()=>{
  const {state,api,webhook}=fixture();
  assert.equal((await api.readInrAgentDailyOption(access)).maxPublicationsPerDay,2);
  await assert.rejects(api.quoteInrAgentDailyOption({...access,actorId:'member'},true),/OWNER_REQUIRED/);
  const q=await api.quoteInrAgentDailyOption(access,true);assert.equal(q.amountDueCents,645);assert.equal(q.monthlyAmountExTaxCents,1000);assert.equal(state.writes,0);
  const after=await api.confirmInrAgentDailyOption(access,q.quoteId);assert.equal(state.writes,1);assert.equal(after.maxPublicationsPerDay,2);assert.equal(after.status,'payment_pending');
  await webhook();const ready=await api.readInrAgentDailyOption(access);assert.equal(ready.maxPublicationsPerDay,3);assert.equal(ready.active,true);assert.equal(state.row.phase,'idle');
});
test('Standard never buys this option; changed quote amount, owner and contract cannot charge',async()=>{
  const {state,api}=fixture();state.premium=false;
  assert.equal((await api.readInrAgentDailyOption(access)).maxPublicationsPerDay,1);
  await assert.rejects(api.quoteInrAgentDailyOption(access,true),/PREMIUM_REQUIRED/);state.premium=true;
  const q=await api.quoteInrAgentDailyOption(access,true);state.amount++;
  await assert.rejects(api.confirmInrAgentDailyOption(access,q.quoteId),/CHANGED/);state.amount--;
  state.customer='cus_other';await assert.rejects(api.confirmInrAgentDailyOption(access,q.quoteId),/CHANGED/);state.customer='cus_owner';
  state.owner='ownerB';await assert.rejects(api.confirmInrAgentDailyOption(access,q.quoteId),/CHANGED/);assert.equal(state.writes,0);
});
test('concurrent consent sends once, pending/SCA never grants, payment link stays scoped to exact invoice',async()=>{
  const {state,api,webhook}=fixture();state.mode='pending';const q=await api.quoteInrAgentDailyOption(access,true);
  const attempts=await Promise.allSettled([api.confirmInrAgentDailyOption(access,q.quoteId),api.confirmInrAgentDailyOption(access,q.quoteId)]);
  assert.ok(attempts.some(v=>v.status==='fulfilled'));assert.equal(state.writes,1);await webhook();
  let view=await api.readInrAgentDailyOption(access);assert.equal(view.maxPublicationsPerDay,2);assert.equal(view.paymentUrl,'https://invoice.stripe.com/i/ours');
  state.invoice.customer='cus_foreign';view=await api.readInrAgentDailyOption(access);assert.equal(view.paymentUrl,null);state.invoice.customer='cus_owner';
  state.invoice.hosted_invoice_url='https://invoice.stripe.com.attacker.test/pay';assert.equal((await api.readInrAgentDailyOption(access)).paymentUrl,null);
  await api.confirmInrAgentDailyOption(access,q.quoteId);assert.equal(state.writes,1);
});
test('a shared reservation blocks another option and a lost response never sends again',async()=>{
  const {state,api}=fixture();const q=await api.quoteInrAgentDailyOption(access,true);state.otherApplying=true;
  await assert.rejects(api.confirmInrAgentDailyOption(access,q.quoteId),/CHANGED/);assert.equal(state.writes,0);state.otherApplying=false;state.mode='lost-after';
  await assert.rejects(api.confirmInrAgentDailyOption(access,q.quoteId),/lost response/);
  const view=await api.confirmInrAgentDailyOption(access,q.quoteId);assert.equal(state.writes,1);assert.equal(view.paymentUrl,'https://invoice.stripe.com/i/ours');
});
test('an interleaved contract change before the claim is rechecked while reserved and never dispatches an obsolete consent',async()=>{
  const {state,api}=fixture();const q=await api.quoteInrAgentDailyOption(access,true);state.changeOnClaim=true;
  await assert.rejects(api.confirmInrAgentDailyOption(access,q.quoteId),/CHANGED/);assert.equal(state.writes,0);assert.equal(state.row.phase,'idle');
});
test('stopping only removes the option with no proration and preserves its paid term while Premium remains',async()=>{
  const {state,api,webhook}=fixture();const add=await api.quoteInrAgentDailyOption(access,true);await api.confirmInrAgentDailyOption(access,add.quoteId);await webhook();
  const paid=state.row.paid_until;const remove=await api.quoteInrAgentDailyOption(access,false);assert.equal(remove.amountDueCents,0);
  await api.confirmInrAgentDailyOption(access,remove.quoteId);assert.equal(state.items.length,0);await webhook();
  let view=await api.readInrAgentDailyOption(access);assert.equal(view.status,'canceling');assert.equal(view.maxPublicationsPerDay,3);assert.equal(view.paidUntil,paid);assert.equal(view.renewalAt,null);
  state.premium=false;await webhook();view=await api.readInrAgentDailyOption(access);assert.equal(view.maxPublicationsPerDay,1);assert.equal(view.active,false);
});
test('an unrelated paid invoice cannot extend rights, and billing failure cannot invent a paid right',async()=>{
  const {state,api,webhook}=fixture();const add=await api.quoteInrAgentDailyOption(access,true);await api.confirmInrAgentDailyOption(access,add.quoteId);await webhook();
  const paid=state.row.paid_until;state.invoice={...state.invoice,id:'in_other',lines:{has_more:false,data:[]}};await webhook();assert.equal(state.row.paid_until,paid);
  state.providerDown=true;const view=await api.readInrAgentDailyOption(access);assert.equal(view.billingUnavailable,true);assert.equal(view.maxPublicationsPerDay,2);assert.equal(state.writes,1);
});
test('payment evidence rejects wrong customer/price/item, pending update, unexpanded/paginated lines and credit notes',()=>{
  const {paidInrAgentDailyOptionPeriod:proof}=modules()('lib/inrAgentDailyOptionPayment.ts');
  const sub={id:'sub_main',customer:'cus_owner',status:'active',items:{data:[daily()],has_more:false}};
  const invoice={id:'in_paid',customer:'cus_owner',subscription:'sub_main',status:'paid',currency:'eur',lines:{has_more:false,data:[
    {parent:{subscription_item_details:{subscription_item:'si_daily3'}},pricing:{price_details:{price:'price_daily3'}},quantity:1,amount:1000,period:{start:period-86400,end:period}},
  ]}};
  assert.equal(proof(sub,invoice).paidUntil,new Date(period*1000).toISOString());
  for(const mutate of [s=>{s.customer='cus_other';},s=>{s.pending_update={};},s=>{s.items.has_more=true;}]){const next=structuredClone(sub);mutate(next);assert.equal(proof(next,invoice),null);}
  for(const mutate of [i=>{i.status='open';},i=>{i.lines.has_more=true;},i=>{i.lines.data[0].pricing.price_details.price='price_foreign';},
    i=>{i.lines.data[0].parent.subscription_item_details.subscription_item='si_foreign';},i=>{i.post_payment_credit_notes_amount=1;}]){const next=structuredClone(invoice);mutate(next);assert.equal(proof(sub,next),null);}
});
test('annual flexible quotes use the option period from Stripe; classic annual and historical tax are left unchanged',async()=>{
  const {state,api}=fixture();state.baseInterval='year';state.basePeriod=period+300*86400;
  await assert.rejects(api.quoteInrAgentDailyOption(access,true),/PREMIUM_REQUIRED/);
  state.billingMode='flexible';const q=await api.quoteInrAgentDailyOption(access,true);
  assert.equal(q.renewalAt,new Date(period*1000).toISOString());assert.notEqual(q.renewalAt,new Date(state.basePeriod*1000).toISOString());
  state.previewLines=false;await assert.rejects(api.quoteInrAgentDailyOption(access,true),/UNAVAILABLE/);state.previewLines=true;
  state.automaticTax=false;await assert.rejects(api.quoteInrAgentDailyOption(access,true),/PREMIUM_REQUIRED/);assert.equal(state.writes,0);
  const view=await api.readInrAgentDailyOption(access);assert.equal(view.unavailableReason,'contract_not_editable');assert.equal(view.eligible,true);assert.equal(view.maxPublicationsPerDay,2);
});
for(const type of ['charge.refunded','charge.dispute.created','radar.early_fraud_warning.created'])test(type+' blocks only the exact paid invoice and stale paid webhooks cannot restore it',async()=>{
  const {state,api,webhook}=fixture();const add=await api.quoteInrAgentDailyOption(access,true);await api.confirmInrAgentDailyOption(access,add.quoteId);await webhook();
  await api.reconcileInrAgentDailyOptionStripeEvent({type,data:{object:type==='charge.refunded'
    ?{id:'ch_risk',customer:state.customer,payment_intent:'pi_risk',amount_refunded:1}
    :{id:'risk_test',charge:'ch_risk',payment_intent:'pi_risk'}}});
  assert.equal((await api.readInrAgentDailyOption(access)).maxPublicationsPerDay,2);await webhook();
  assert.equal((await api.readInrAgentDailyOption(access)).maxPublicationsPerDay,2);
});
test('a credited paid invoice explicitly invalidates its previous paidUntil instead of retaining the right',async()=>{
  const {state,api,webhook}=fixture();const add=await api.quoteInrAgentDailyOption(access,true);await api.confirmInrAgentDailyOption(access,add.quoteId);await webhook();
  state.invoice.post_payment_credit_notes_amount=100;await webhook();assert.equal((await api.readInrAgentDailyOption(access)).active,false);
});
test('credit_note.created re-reads the exact credited invoice and blocks its current paid proof',async()=>{
  const {state,api,webhook}=fixture();const add=await api.quoteInrAgentDailyOption(access,true);await api.confirmInrAgentDailyOption(access,add.quoteId);await webhook();
  state.invoice.post_payment_credit_notes_amount=100;
  await api.reconcileInrAgentDailyOptionStripeEvent({type:'credit_note.created',data:{object:{id:'cn_test',invoice:state.invoice.id,customer:state.customer,type:'post_payment'}}});
  assert.equal((await api.readInrAgentDailyOption(access)).active,false);await webhook();assert.equal((await api.readInrAgentDailyOption(access)).active,false);
});
test('pending_update_expired releases the exact void invoice intention without a browser return or new charge',async()=>{
  const {state,api}=fixture();state.mode='pending';const q=await api.quoteInrAgentDailyOption(access,true);await api.confirmInrAgentDailyOption(access,q.quoteId);
  state.pending=false;state.invoice.status='void';
  await api.reconcileInrAgentDailyOptionStripeEvent({type:'customer.subscription.pending_update_expired',data:{object:{id:state.subscription}}});
  assert.equal(state.row.phase,'idle');assert.equal(state.writes,1);assert.equal((await api.readInrAgentDailyOption(access)).maxPublicationsPerDay,2);
});
for(const reason of ['expired','refund','renewal_failed','standard'])test('an existing billed item can be stopped without a new purchase after '+reason,async()=>{
  const {state,api,webhook}=fixture();const add=await api.quoteInrAgentDailyOption(access,true);await api.confirmInrAgentDailyOption(access,add.quoteId);await webhook();
  if(reason==='expired')state.row.paid_until='2020-01-01T00:00:00Z';
  if(reason==='refund'){state.row.blocked_invoice_id=state.row.last_invoice_id;state.row.state='inactive';}
  if(reason==='renewal_failed'){state.stripeStatus='past_due';state.row.state='inactive';state.invoice.status='open';}
  if(reason==='standard'){state.premium=false;state.row.state='inactive';}
  const before=await api.readInrAgentDailyOption(access);assert.equal(before.active,false);assert.equal(before.hasSubscriptionItem,true);assert.equal(before.canStop,true);assert.equal(before.willRenew,true);
  await assert.rejects(api.quoteInrAgentDailyOption(access,true));
  const stop=await api.quoteInrAgentDailyOption(access,false);assert.equal(stop.amountDueCents,0);await api.confirmInrAgentDailyOption(access,stop.quoteId);await webhook();
  const after=await api.readInrAgentDailyOption(access);assert.equal(after.hasSubscriptionItem,false);assert.equal(after.willRenew,false);assert.equal(state.writes,2);
});
