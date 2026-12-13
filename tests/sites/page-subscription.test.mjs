import assert from 'node:assert/strict';
import test from 'node:test';
import {modules} from './static-renderer.fixture.mjs';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';

const access={accountId:'account-A',actorId:'owner-A'};
function fixture(){
  const state={row:null,due:1230,writes:0,pending:false,tier:4,mode:'pay',billingDown:false,provider:'stripe',
    basePrice:'price_main',invoice:null,invoices:new Map(),events:[],binding:true};
  const price=n=>({id:'price_'+n,product:'inrcy_site_pages_premium_v1',active:true,lookup_key:'inrcy_site_'+n+'_monthly_eur_v1',
    tax_behavior:'exclusive',unit_amount:n===6?2000:3000,currency:'eur',recurring:{interval:'month',interval_count:1}});
  const db={async rpc(name,args){assert.equal(name,'inrcy_site_page_contract_owned');assert.equal(args.p_subscription_id,'sub_main');return {data:state.binding};},from(name){
    if(name==='inrcy_account_members')return {select(){return this;},eq(){return this;},limit:async()=>({data:[{auth_user_id:'owner-A',is_default:true}]})};
    assert.equal(name,'inrcy_site_page_options');
    let update=null;const filters=[];
    return { select(){return this;},eq(k,v){if(k!=='account_id')filters.push(row=>row[k]===v);return this;},
      in(k,vs){filters.push(row=>vs.includes(row[k]));return this;},update(v){update=v;return this;},
      async upsert(){state.row??={legacy_pages:4,phase:'idle',quote_id:null,quote:null};return {};},
      async maybeSingle(){if(state.row&&filters.every(f=>f(state.row))){if(update)Object.assign(state.row,update);return {data:structuredClone(state.row)};}return {data:null};},
      then(resolve,reject){return this.maybeSingle().then(resolve,reject);}
    };
  }};
  class SiteApiError extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
  const api=modules({'./access':{SiteApiError},'@/lib/supabaseAdmin':{supabaseAdmin:db},
    '@/lib/accountBillingSubscriptionServer':{getApprovedAccountSubscription:async()=>({billing_provider:state.provider,stripe_customer_id:'cus_owner',stripe_subscription_id:'sub_main'})},
    '@/lib/stripeRest':{
      async stripeGet(path){
        if(state.billingDown)throw Error('offline');
        if(path.startsWith('/events?'))return {data:state.events,has_more:false};
        if(path.startsWith('/invoices?'))return {data:[...state.invoices.values()],has_more:false};
        if(path.startsWith('/invoices/'))return state.invoices.get(path.split('/').pop());
        if(path.startsWith('/prices?'))return {data:[price(path.includes('_6_')?6:8)]};
        assert.ok(path.startsWith('/subscriptions/sub_main'));
        const items=[{id:'si_main',quantity:1,price:{id:state.basePrice,product:'base',recurring:{interval:'month'}}}];
        if(state.tier!==4)items.unshift({id:'si_site',quantity:1,price:price(state.tier)});
        return {id:'sub_main',customer:'cus_owner',currency:'eur',status:'active',collection_method:'charge_automatically',
          items:{data:items},automatic_tax:{enabled:true},pending_update:state.pending||null,
          latest_invoice:state.invoice};
      },
      async stripePost(path,p,options){
        if(path==='/invoices/create_preview')return {currency:'eur',automatic_tax:{status:'complete'},amount_due:state.due};
        assert.equal(path,'/subscriptions/sub_main');assert.equal(p.get('payment_behavior'),'pending_if_incomplete');
        assert.ok(options.idempotencyKey.startsWith('inrcy-site-pages-'));state.writes++;
        if(state.mode==='missing')throw Error('lost before Stripe');
        if(state.mode==='invalid')throw Object.assign(Error('invalid price'),{stripeType:'invalid_request_error',stripeCode:'resource_missing',stripeStatus:400});
        state.pending=state.mode==='pending'||state.mode==='lost';
        if(!state.pending)state.tier=p.get('items[0][deleted]')==='true'?4:Number(p.get('items[0][price]').split('_')[1]);
        const id='in_test'+state.writes;
        state.invoice={id,status:state.pending?'open':'paid',customer:'cus_owner',billing_reason:'subscription_update',currency:'eur',amount_due:state.due,
          parent:{subscription_details:{subscription:'sub_main'}},hosted_invoice_url:'https://invoice.stripe.com/i/'+id};
        state.invoices.set(id,state.invoice);
        state.events.push({id:'evt_test'+state.writes,request:{idempotency_key:options.idempotencyKey},data:{object:{id:'sub_main',customer:'cus_owner',latest_invoice:id}}});
        if(state.mode==='lost')throw Error('lost response');
        return {id:'sub_main',customer:'cus_owner',latest_invoice:state.invoice};
      }
    }})('lib/sites/sitePageSubscription.ts');
  return {state,api};
}

test('four pages are included, an option needs an owner quote then actual Stripe confirmation',async()=>{
  const {state,api}=fixture();
  await api.requireSitePageEntitlement(access.accountId,4);
  await assert.rejects(api.requireSitePageEntitlement(access.accountId,6),/OPTION_REQUIRED/);
  await assert.rejects(api.requireSitePageEntitlement(access.accountId,8),/OPTION_REQUIRED/);
  await assert.rejects(api.quoteSitePages({...access,actorId:'member'},8),/ACCESS_DENIED/);
  const q=await api.quoteSitePages(access,6);
  assert.equal(q.amountDue,1230);assert.equal(state.writes,0);
  assert.equal((await api.confirmSitePages(access,q.quoteId)).paidPages,6);
  await api.requireSitePageEntitlement(access.accountId,6);
  await assert.rejects(api.requireSitePageEntitlement(access.accountId,8),/OPTION_REQUIRED/);
  await api.requireSitePageEntitlement(access.accountId,5);
  await assert.rejects(api.requireSitePageEntitlement(access.accountId,7),/OPTION_REQUIRED/);
  const q8=await api.quoteSitePages(access,8);state.due++;
  await assert.rejects(api.confirmSitePages(access,q8.quoteId),/QUOTE_CHANGED/);assert.equal(state.writes,1);
});
test('a pending or interrupted payment never grants eight pages or creates a second subscription item',async()=>{
  const {state,api}=fixture();state.mode='pending';
  const q=await api.quoteSitePages(access,8);
  const outcomes=await Promise.allSettled([api.confirmSitePages(access,q.quoteId),api.confirmSitePages(access,q.quoteId)]);
  assert.equal(state.writes,1);assert.ok(outcomes.some(v=>v.status==='fulfilled'&&v.value.maxPages===4));
  assert.equal((await api.readSitePageSubscription(access)).pending,q.quoteId);
  await api.confirmSitePages(access,q.quoteId);assert.equal(state.writes,1);
  state.pending=false;state.tier=8;state.invoice.status='paid';
  assert.equal((await api.confirmSitePages(access,q.quoteId)).maxPages,8);assert.equal(state.row.phase,'idle');
  state.mode='pay';const lower=await api.quoteSitePages(access,4);assert.equal((await api.confirmSitePages(access,lower.quoteId)).paidPages,4);
  state.billingDown=true;
  assert.equal((await api.readSitePageSubscription(access)).maxPages,4);
});

test('a known expired pending invoice releases its quote without a second write and permits a fresh consent',async()=>{
  const {state,api}=fixture();state.mode='pending';const q=await api.quoteSitePages(access,6);
  const expected=await api.confirmSitePages(access,q.quoteId);
  assert.equal(expected.invoice,'https://invoice.stripe.com/i/in_test1');
  state.pending=false;state.invoice.status='void';
  const updated=await api.readSitePageSubscription(access);
  assert.equal(updated.pending,null);assert.equal(updated.maxPages,4);assert.equal(state.writes,1);
  assert.notEqual((await api.quoteSitePages(access,6)).quoteId,q.quoteId);
});

test('a lost Stripe response matches only the original request event, invoice, customer, amount and subscription',async()=>{
  const {state,api}=fixture();state.mode='lost';const q=await api.quoteSitePages(access,8);
  await assert.rejects(api.confirmSitePages(access,q.quoteId),/lost response/);
  const original=state.invoice;state.invoice={...original,id:'in_other',hosted_invoice_url:'https://invoice.stripe.com/i/foreign'};
  const ownEvent=state.events[0];state.events=[{...ownEvent,request:{idempotency_key:'unrelated'}}];
  assert.equal((await api.readSitePageSubscription(access)).invoice,null);
  state.events=[ownEvent];assert.equal((await api.confirmSitePages(access,q.quoteId)).invoice,original.hosted_invoice_url);
  original.amount_due++;assert.equal((await api.readSitePageSubscription(access)).invoice,null);original.amount_due--;
  original.customer='cus_other';assert.equal((await api.readSitePageSubscription(access)).invoice,null);
  assert.equal(state.writes,1);
});

test('an unacknowledged request is never resent by verification; a settled unchanged subscription allows a new quote after the recovery window',async()=>{
  const {state,api}=fixture();state.mode='missing';const q=await api.quoteSitePages(access,6);
  await assert.rejects(api.confirmSitePages(access,q.quoteId),/lost before Stripe/);
  state.due++;
  assert.equal((await api.confirmSitePages(access,q.quoteId)).pending,q.quoteId);assert.equal(state.writes,1);
  state.row.quote.confirmedAt-=25*3600;
  assert.equal((await api.readSitePageSubscription(access)).pending,null);
  const next=await api.quoteSitePages(access,6);assert.equal(next.amountDue,state.due);assert.notEqual(next.quoteId,q.quoteId);
  assert.equal(state.writes,1);
});

test('a Play or App Store contract with historical Stripe IDs, overlapping binding or changed base price cannot charge',async()=>{
  const {state,api}=fixture();
  for(const provider of ['play_store','app_store']) {state.provider=provider;await assert.rejects(api.quoteSitePages(access,8),/BILLING_UNAVAILABLE/);}
  state.provider='stripe';state.binding=false;
  await assert.rejects(api.quoteSitePages(access,8),/BILLING_UNAVAILABLE/);
  state.binding=true;const q=await api.quoteSitePages(access,8);
  state.basePrice='price_other';await assert.rejects(api.confirmSitePages(access,q.quoteId),/QUOTE_CHANGED/);
  assert.equal(state.writes,0);
});

test('a provider validation rejection releases the quote immediately; the customer must approve a new one',async()=>{
  const {state,api}=fixture();state.mode='invalid';
  const q=await api.quoteSitePages(access,6);
  await assert.rejects(api.confirmSitePages(access,q.quoteId),/invalid price/);
  assert.equal(state.row.phase,'idle');assert.equal(state.writes,1);
  await assert.rejects(api.confirmSitePages(access,q.quoteId),/QUOTE_CHANGED/);
  assert.notEqual((await api.quoteSitePages(access,6)).quoteId,q.quoteId);
});

test('a transferred lookup key preserves the existing option, the base price and the two scheduled phases',()=>{
  const load=modules();
  const {singleCommercialItem,downgradeScheduleParams}=load('lib/subscriptionPlanChange.ts');
  const {sitePagePriceTier}=load('lib/sitePagePrices.ts');
  const option={id:'si_site',price:{id:'price_history',product:'inrcy_site_pages_premium_v1',lookup_key:null,unit_amount:3000,
    currency:'eur',tax_behavior:'exclusive',recurring:{interval:'month',interval_count:1}},quantity:1};
  const base={id:'si_base',price:{id:'price_premium',recurring:{interval:'year',interval_count:1}},quantity:1};
  assert.equal(sitePagePriceTier(option.price),8);
  assert.equal(singleCommercialItem({items:{data:[option,base]}}).priceId,'price_premium');
  const end=Math.floor(Date.now()/1000)+86400;
  const config={schedule:{phases:[{start_date:end-172800,end_date:end,items:[{price:option.price.id,quantity:1},{price:base.price.id,quantity:1}]}]},
    siteOptionPriceId:option.price.id,currentPriceId:base.price.id,nextPriceId:'price_basic',periodEndUnix:end,userId:'owner',nextPlan:'Basic'};
  const params=downgradeScheduleParams(config);
  assert.equal(params.get('phases[0][items][1][price]'),option.price.id);assert.equal(params.get('phases[1][items][0][price]'),'price_basic');
  assert.equal(params.has('phases[1][items][1][price]'),false);
  config.schedule.phases[0].items[1].discounts=[{coupon:'custom'}];
  assert.equal(downgradeScheduleParams(config),null);
});

test('Postgres permits one exact payer and establishment binding and rejects a conflicting confirmation atomically',async()=>{
  const {PGlite}=createRequire(import.meta.url)('@electric-sql/pglite'),db=new PGlite();
  const a=randomUUID(),b=randomUUID(),owner=randomUUID();
  try {
    await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY);
      CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean);
      CREATE TABLE public.subscriptions(user_id uuid,stripe_subscription_id text);
      CREATE TABLE public.inrcy_account_subscriptions(account_id uuid,auth_user_id uuid,stripe_subscription_id text);
      CREATE SCHEMA site_admin_pilot;
      CREATE TABLE site_admin_pilot.site_static_sites(account_id uuid,current_publication_id uuid);
      CREATE TABLE site_admin_pilot.site_static_publications(id uuid,account_id uuid,status text,project_serialized text);
      GRANT SELECT,UPDATE ON public.inrcy_account_members TO service_role;
      GRANT SELECT ON public.inrcy_account_subscriptions,public.subscriptions TO service_role;`);
    await db.exec(readFileSync(new URL('../../supabase/migrations/20261212134500_site_page_subscription_options.sql',import.meta.url),'utf8'));
    await db.query('INSERT INTO public.inrcy_accounts VALUES($1),($2)',[a,b]);
    await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$3,'owner',true),($2,$3,'owner',false)",[a,b,owner]);
    await db.query("INSERT INTO public.subscriptions VALUES($1,'sub_main')",[owner]);
    const binding=async(account,sub='sub_main')=>(await db.query('SELECT public.inrcy_site_page_contract_owned($1,$2,$3) AS owned',[account,owner,sub])).rows[0].owned;
    assert.equal(await binding(a),true);assert.equal(await binding(b),false);
    const token=randomUUID();
    await db.query("INSERT INTO public.inrcy_site_page_options(account_id,quote_id,quote,phase) VALUES($1,$2,$3,'quoted')",[a,token,{actor:owner,subscription:'sub_main'}]);
    await db.query("INSERT INTO public.inrcy_account_subscriptions VALUES($1,$2,'sub_main')",[b,owner]);
    assert.equal(await binding(a),false);assert.equal(await binding(b),false);
    const claim=()=>db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.query("UPDATE public.inrcy_site_page_options SET phase='applying' WHERE account_id=$1",[a]);});
    await assert.rejects(claim(),/SITE_PAGE_QUOTE_CHANGED/);
    await db.query("UPDATE public.inrcy_account_subscriptions SET stripe_subscription_id='sub_second' WHERE account_id=$1",[b]);
    assert.equal(await binding(b,'sub_second'),true);await claim();
    assert.equal((await db.query('SELECT phase FROM public.inrcy_site_page_options WHERE account_id=$1',[a])).rows[0].phase,'applying');
    await assert.rejects(db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE authenticated');await tx.query("SELECT public.inrcy_site_page_contract_owned($1,$2,'sub_main')",[a,owner]);}),/permission denied/);
  }finally{await db.close();}
});
