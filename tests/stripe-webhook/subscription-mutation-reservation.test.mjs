import assert from 'node:assert/strict';
import test from 'node:test';
import {modules} from '../sites/static-renderer.fixture.mjs';
function fixture(){
  const state={held:null,releases:0,writes:0,mode:'pay',journal:null,events:[]};
  const api=modules({'@/lib/supabaseAdmin':{supabaseAdmin:{async rpc(name,args){
    assert.equal(args.p_owner_id,'ownerA');assert.equal(args.p_subscription_id,'sub_main');
    if(name==='inrcy_claim_plan_change'){if(state.held)return {data:false};state.held=args.p_quote_id;return {data:true};}
    if(name==='inrcy_record_plan_change_request'){assert.equal(args.p_quote_id,state.held);state.journal={quote_id:args.p_quote_id,request_key:args.p_key,request_path:args.p_path,request_started_at:args.p_started_at};return {data:true};}
    if(name==='inrcy_read_plan_change_reservation')return {data:state.journal?[state.journal]:[]};
    assert.equal(name,'inrcy_release_plan_change');assert.equal(args.p_quote_id,state.held);state.held=null;state.releases++;return {data:true};
  }}},'@/lib/stripeRest':{stripeGet:async path=>{assert.ok(path.startsWith('/events?'));return {data:state.events,has_more:false};},stripePost:async()=>{
    state.writes++;if(state.mode==='lost')throw Error('response lost');
    if(state.mode==='invalid')throw Object.assign(Error('rejected'),{stripeStatus:400});return {id:'sub_main'};
  }}})('lib/subscriptionMutationReservation.ts');return {state,api};
}
test('a concurrent plan mutation cannot share the durable reservation and a known outcome releases it',async()=>{
  const {state,api}=fixture();const first=await api.beginPlanMutationReservation('ownerA','sub_main');
  await assert.rejects(api.beginPlanMutationReservation('ownerA','sub_main'),/vérification/);
  await first.post('/subscriptions/sub_main',new URLSearchParams());await first.finish();assert.equal(state.writes,1);assert.equal(state.releases,1);
  const next=await api.beginPlanMutationReservation('ownerA','sub_main');await next.finish();assert.equal(state.releases,2);
});
test('a later read releases a lost update only with the exact Stripe request event and customer identity, without another dispatch',async()=>{
  const {state,api}=fixture();state.mode='lost';const first=await api.beginPlanMutationReservation('ownerA','sub_main');
  await assert.rejects(first.post('/subscriptions/sub_main',new URLSearchParams()),/lost/);await first.finish();
  assert.equal(await api.reconcilePlanMutationReservation('ownerA','sub_main','cus_owner'),false);assert.equal(state.writes,1);
  state.events=[{request:{idempotency_key:'foreign'},data:{object:{id:'sub_main',customer:'cus_owner'}}}];
  assert.equal(await api.reconcilePlanMutationReservation('ownerA','sub_main','cus_owner'),false);
  state.events[0].request.idempotency_key=state.journal.request_key;state.events[0].data.object.customer='cus_foreign';
  assert.equal(await api.reconcilePlanMutationReservation('ownerA','sub_main','cus_owner'),false);
  state.events[0].data.object.customer='cus_owner';
  assert.equal(await api.reconcilePlanMutationReservation('ownerA','sub_main','cus_owner'),true);assert.equal(state.writes,1);assert.equal(state.held,null);
});
test('a lost Stripe mutation outcome keeps its reservation and prevents a blind second dispatch',async()=>{
  const {state,api}=fixture();state.mode='lost';const first=await api.beginPlanMutationReservation('ownerA','sub_main');
  await assert.rejects(first.post('/subscriptions/sub_main',new URLSearchParams()),/lost/);await first.finish();
  assert.ok(state.held);assert.equal(state.releases,0);await assert.rejects(api.beginPlanMutationReservation('ownerA','sub_main'),/vérification/);assert.equal(state.writes,1);
});
test('a rejected request or failed preview can release without treating the subscription as modified',async()=>{
  const {state,api}=fixture();state.mode='invalid';const first=await api.beginPlanMutationReservation('ownerA','sub_main');
  await assert.rejects(first.post('/subscriptions/sub_main',new URLSearchParams()),/rejected/);await first.finish();assert.equal(state.releases,1);
  state.mode='lost';const next=await api.beginPlanMutationReservation('ownerA','sub_main');
  await assert.rejects(next.post('/invoices/create_preview',new URLSearchParams()),/lost/);await next.finish();assert.equal(state.releases,2);
});
