import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {database, access, ACCOUNT, OTHER, ADMIN} from './premium-domain.fixture.mjs';
import {modules,provider,contact,policy} from './domain-registration.fixture.mjs';

const previous=process.env.INRCY_CREDENTIALS_SECRET;
process.env.INRCY_CREDENTIALS_SECRET=Buffer.alloc(32,42).toString('base64');
test.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
const domain='atelier-premium.fr';
const signal=()=>new AbortController().signal;
const approval=s=>({billingAccepted:true,nextBillingAt:s.billing.nextBillingAt,amountCents:s.billing.amountCents,
  quoteHash:s.quote.quote.quoteHash,policyHash:s.quote.policyHash});
const rpc=(data)=>({rpc(){return {async abortSignal(){return {data,error:null};}};}});
async function example(f, mode='choose',actorId=ACCOUNT,accountId=ACCOUNT){
  const {launch}=await f.seed(accountId,domain,mode,actorId);
  const principal={...access,actorId,accountId};
  const ovh=provider(),item=ovh.item,registered=ovh.registeredDomain,serviceInfo=ovh.serviceInfo;
  ovh.item=async()=>{const v=await item();v.settings.domain=domain;return v;};
  ovh.registeredDomain=async()=>({...await registered(),domain});
  ovh.serviceInfo=async()=>({...await serviceInfo(),domain});
  const flags={domains:true,on:true,owner:true,eligible:true,delivered:false};
  const charges=[],alerts=[],owners=[];
  const base=modules(),billing={read:async acc=>flags.eligible && acc.accountId===accountId && acc.actorId===actorId
    ? {subscription:'sub_atelier',customer:'cus_atelier',nextBillingAt:new Date(due).toISOString()}:null,
    send:async(contract,order)=>{charges.push({contract,amount:order.approval.amountCents});return 'ii_123';}};
  const due=(Math.floor(Date.now()/1000)+864000)*1000;
  const operator={contactId:101,organisationName:contact.organisationName,contactEmail:contact.email,representativeConfirmed:true,
    waiveRetractationPeriod:true,acceptedContractHashes:[base('lib/sites/domainLaunchState.ts').domainHash((await ovh.dryRun()).contracts)]};
  ovh.orderStatus=async()=>flags.delivered?'delivered':'notPaid';
  const loader=modules({
    './creationAccess':{
      requireSiteCreationAccess:async()=>principal,
      requireSiteCreationRecoveryAccess:async(account,actor,options)=>{
        assert.equal(options.professionalCreation,true);
        assert.equal(account,accountId);assert.equal(actor,actorId);
        return principal;
      },
    },
    './siteProfessionalDomains':{
      siteProfessionalDomainsEnabled:()=>flags.domains,
      siteProfessionalRegistrationEnabled:()=>flags.domains&&flags.on,
      requireSiteDomainOwner:async(acc,_signal,purchase)=>{
        owners.push(purchase);
        if(!flags.domains||!flags.owner||acc.accountId!==accountId||acc.actorId!==actorId||purchase&&!flags.on)throw Error('NOT_OWNER');
      },
    },
    './siteAdminDatabase':{siteAdminDatabase:f.client},
    './domainRegistrarClient':{createDomainRegistrarClient:()=>ovh},
    './domainRegistrationPolicy':{...base('lib/sites/domainRegistrationPolicy.ts'),readDomainRegistrationPolicy:()=>policy},
    './domainRegistrationOperator':{...base('lib/sites/domainRegistrationOperator.ts'),readDomainOperator:()=>operator},
    './domainRegistrationBilling':{...base('lib/sites/domainRegistrationBilling.ts'),registrationBilling:billing},
    './domainOrderAlert':{sendDomainOrderAlert:async data=>{alerts.push(data);return true;}},
  });
  const service=loader('lib/sites/domainRegistrationService.ts');
  const mutate=(action,body={},launchId=launch)=>service.mutateDomainRegistration(
    new Request('https://studio.example.test/api/sites/direct/domains/registration'),{action,launchId,...body});
  const quote=(id=launch)=>mutate('quote',{idempotencyKey:randomUUID()},id);
  const approve=q=>mutate('approve',{quoteId:q.quote.id,approval:approval(q)});
  return {service,mutate,approve,launch,quote,ovh,flags,charges,alerts,owners};
}

test('Premium approval and cron reconcile once after OVH payment with separate owner and purchase gates',async()=>{
 const f=await database();
 try{
  const x=await example(f);
  const attach=()=>f.call('site_static_domain_save',[ACCOUNT,ACCOUNT,x.launch,1,{ownership_verified_at:new Date().toISOString(),safe_status:'preparing'}]);
  await assert.rejects(attach(),/SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE/);
  x.flags.on=false;
  await assert.rejects(x.quote(),/NOT_OWNER/);
  assert.deepEqual(await x.service.runProfessionalDomainRegistrationRecovery(signal()),{orders:0,retryPending:0});
  x.flags.on=true;x.flags.eligible=false;
  await assert.rejects(x.quote(),/NOT_ELIGIBLE/);
  x.flags.eligible=true;
  const other=await f.seed(OTHER,'autre-domaine.fr','choose');
  await assert.rejects(x.quote(other.launch));
  assert.deepEqual(x.ovh.events,[]);
  const q=await x.quote();
  assert.equal(q.quote.phase,'quoted');
  assert.equal(q.billing.amountCents,2400);
  assert.ok(!JSON.stringify(q).includes(contact.email));
  assert.doesNotMatch(JSON.stringify(q),/cartId|contactId|checkoutHash|cartHash|itemId|offerId|pricingMode|registrant_enc/);
  assert.deepEqual(await f.call('site_domain_professional_order_pending'),[]);
  await assert.rejects(x.mutate('approve',{quoteId:q.quote.id,approval:{...approval(q),amountCents:100}}));
  assert.ok(!x.ovh.events.includes('checkout'));
  const paid=await x.approve(q);
  assert.equal(paid.order.phase,'ordered');
  assert.equal(paid.billing.status,'pending');
  assert.equal(x.alerts[0].status,'notPaid');
  // The pending-payment mail already alerted the operator for this order.
  assert.deepEqual(await f.call('site_domain_order_notice_claim',[randomUUID()]),[]);
  assert.equal((await f.call('site_domain_order_alerts'))[0].domain,domain);
  assert.deepEqual(x.charges,[]);
  await assert.rejects(attach(),/SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE/);
  await assert.rejects(f.db.query("UPDATE site_admin_pilot.site_static_domain_launches SET phase='cancelled' WHERE id=$1",[x.launch]));
  await assert.rejects(f.call('site_domain_registration_state',[OTHER,OTHER,x.launch,null]));
  await assert.rejects(f.call('site_domain_order_cancel',[OTHER,OTHER,paid.order.id,paid.order.version]));
  await assert.rejects(f.call('site_domain_order_recovery_list',[ACCOUNT,ACCOUNT,4]));
  for(const role of ['anon','authenticated']){
    await assert.rejects(f.call('site_domain_professional_order_pending',[],role));
    await assert.rejects(f.call('site_domain_registration_state',[ACCOUNT,ACCOUNT,x.launch,null],role));
  }
  // Pausing purchases must leave a dispatched order visible to its owner.
  x.flags.on=false;
  const read=()=>x.service.readDomainRegistrationState(new Request('https://studio.example.test/api/sites/direct/domains/registration'),x.launch);
  const paused=await read();
  assert.equal(paused.registrationAllowed,false);
  assert.equal(paused.order.phase,'ordered');
  await assert.rejects(x.approve(q),/NOT_OWNER/);
  await assert.rejects(x.mutate('resumeQuote',{quoteId:q.quote.id}),/NOT_OWNER/);
  x.flags.domains=false;
  await assert.rejects(read(),/NOT_OWNER/);
  assert.deepEqual(await x.service.runProfessionalDomainRegistrationRecovery(signal()),{orders:0,retryPending:0});
  x.flags.domains=true;x.flags.owner=false;x.flags.delivered=true;
  await assert.rejects(x.mutate('refresh',{orderId:paid.order.id}),/NOT_OWNER/);
  assert.deepEqual(await x.service.runProfessionalDomainRegistrationRecovery(signal()),{orders:1,retryPending:1});
  assert.equal(x.charges.length,0);
  assert.deepEqual(await f.call('site_domain_professional_order_pending'),[]);
  await f.db.exec("UPDATE site_admin_pilot.site_domain_order_recovery_leases SET claimed_at=now()-interval '61 seconds'");
  x.flags.owner=true;
  assert.deepEqual(await x.service.runProfessionalDomainRegistrationRecovery(signal()),{orders:1,retryPending:0});
  assert.equal(x.charges.length,1);
  assert.equal(x.charges[0].amount,2400);
  assert.equal(x.charges[0].contract.subscription,'sub_atelier');
  const review=await x.mutate('refresh',{orderId:paid.order.id});
  assert.equal(review.billing.status,'scheduled');
  assert.equal(review.registrationAllowed,false);
  assert.equal((await x.mutate('resume',{orderId:paid.order.id})).order.phase,'registered');
  assert.equal(review.order.renewalReady,true);
  assert.equal(x.ovh.events.filter(v=>v==='checkout').length,1);
  assert.equal(x.charges.length,1);assert.equal(x.alerts.length,1);
  assert.deepEqual(await f.call('site_domain_order_alerts'),[]);
  const proof=await x.service.readIncludedDomainAttestation(access,{launchId:x.launch,domain},signal());
  assert.equal(proof.accountId,ACCOUNT);
  assert.equal(proof.domain,domain);
  assert.deepEqual(await f.call('site_domain_professional_launch_pending',[false]),[]);
  assert.deepEqual(await f.call('site_domain_professional_launch_pending',[true]),[{id:x.launch,account_id:ACCOUNT,actor_id:ACCOUNT}]);
  assert.equal(await attach(),2);
  await assert.rejects(f.call('site_static_domain_save',[OTHER,OTHER,other.launch,1,{ownership_verified_at:new Date().toISOString()}]),/SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE/);
  assert.equal(x.owners.at(-1),false);
  assert.equal(await x.service.readIncludedDomainAttestation(access,{launchId:x.launch,domain:'autre.fr'},signal()),null);
 }finally{await f.db.close();}
});

test('one owner can register for a second establishment without a cross-account read or invoice',async()=>{
 const f=await database();
 try{
  await f.db.query("UPDATE public.inrcy_account_members SET auth_user_id=$2,is_default=false WHERE account_id=$1",[ACCOUNT,OTHER]);
  await f.db.query("UPDATE public.inrcy_account_subscriptions SET auth_user_id=$2 WHERE account_id=$1",[ACCOUNT,OTHER]);
  assert.equal(await f.call('site_domain_owner_ready',[ACCOUNT,OTHER]),true);
  assert.equal(await f.call('site_domain_owner_ready',[ACCOUNT,ACCOUNT]),false);
  const x=await example(f,'ai',OTHER);
  const q=await x.quote();
  assert.equal(q.quote.quote.accountId,ACCOUNT);
  await x.approve(q);
  await assert.rejects(f.call('site_domain_registration_state',[OTHER,OTHER,x.launch,null]));
  await assert.rejects(f.call('site_domain_registration_state',[ACCOUNT,ACCOUNT,x.launch,null]));
  x.flags.delivered=true;
  assert.deepEqual(await x.service.runProfessionalDomainRegistrationRecovery(signal()),{orders:1,retryPending:0});
  assert.equal(x.charges.length,1);
  assert.equal(x.charges[0].contract.subscription,'sub_atelier');
  const state=await f.call('site_domain_registration_state',[ACCOUNT,OTHER,x.launch,null]);
  assert.equal(state.order.account_id,ACCOUNT);
  assert.equal(state.order.actor_id,OTHER);
  assert.equal(state.order.billing_item_id,'ii_123');
 }finally{await f.db.close();}
});

test('a pending purchase quote cannot hold another owner’s domain or proceed after a TXT proof',async()=>{
 const f=await database();
 try {
  const x=await example(f);
  const q=await x.quote();
  const other=await f.seed(OTHER,domain,'existing');
  const proof=()=>f.call('site_static_domain_save',[OTHER,OTHER,other.launch,1,{ownership_verified_at:new Date().toISOString()}]);
  // An approval temporarily reserves the name. Cancelling before the first
  // dispatch must release that reservation without invalidating the TXT proof.
  x.ovh.checkout=async()=>{throw Error('BEFORE_CHECKOUT');};
  await assert.rejects(x.approve(q),/BEFORE_CHECKOUT/);
  await assert.rejects(proof(),/SITE_DOMAIN_CONFLICT/);
  const {order}=await f.call('site_domain_registration_state',[ACCOUNT,ACCOUNT,x.launch,null]);
  await x.mutate('cancel',{orderId:order.id,expectedVersion:order.version});
  const fresh=await x.quote();
  assert.equal(await proof(),2);
  await assert.rejects(x.approve(fresh),/SITE_DOMAIN_REGISTRATION_CONFLICT/);
  await assert.rejects(x.quote(),/SITE_DOMAIN_REGISTRATION_CONFLICT/);
  assert.equal(x.ovh.events.filter(v=>v==='checkout').length,0);
  assert.equal((await f.db.query("SELECT count(*)::int AS n FROM site_admin_pilot.site_domain_orders WHERE phase<>'cancelled'")).rows[0].n,0);
 } finally {await f.db.close();}
});

test('one internal notification after a real checkout, with a durable lease independent of billing',async()=>{
 const f=await database();
 try {
  const x=await example(f);
  const mail=[];
  const run=modules({
    './siteAdminDatabase':{siteAdminDatabase:f.client},
    './domainOrderAlert':{sendDomainOrderNotification:async data=>{mail.push(data);return mail.length>1;}},
  })('lib/sites/domainOrderNotices.ts').runDomainOrderNotices;
  const q=await x.quote();
  await f.seed(OTHER,'demo.example.org','existing');
  const empty={sent:0,pending:0};
  assert.deepEqual(await run(signal()),empty);
  for(const role of ['anon','authenticated']){
    await assert.rejects(f.call('site_domain_order_notice_claim',[randomUUID()],role));
    await assert.rejects(f.call('site_domain_order_notice_sent',[randomUUID(),randomUUID()],role));
  }
  x.ovh.orderStatus=async()=>'delivering';
  const {order}=await x.approve(q);
  assert.equal(order.phase,'ordered');
  assert.deepEqual(await run(signal()),{sent:0,pending:1});
  assert.deepEqual(mail,[{id:order.id,domain,providerOrderId:order.orderId,amountCents:2400,status:'ordered'}]);
  assert.equal(await f.call('site_domain_order_notice_sent',[order.id,randomUUID()]),false);
  assert.deepEqual(await run(signal()),empty);
  assert.equal(x.charges.length,0);
  x.ovh.orderStatus=async()=>'delivered';
  assert.equal((await x.mutate('refresh',{orderId:order.id})).order.phase,'registered');
  await f.db.exec("UPDATE site_admin_pilot.site_domain_order_notices SET claimed_at=now()-interval '11 minutes'");
  const runs=await Promise.all([run(signal()),run(signal())]);
  assert.equal(runs.reduce((n,r)=>n+r.sent,0),1);
  assert.equal(mail[1].status,'registered');
  await f.db.exec("UPDATE site_admin_pilot.site_domain_order_notices SET claimed_at=now()-interval '1 day'");
  assert.deepEqual(await run(signal()),empty);
  assert.equal(mail.length,2);
  assert.equal(x.alerts.length,0);
  assert.equal(x.charges.length,1);
  assert.equal(x.ovh.events.filter(v=>v==='checkout').length,1);
 } finally {await f.db.close();}
});

test('two establishments can compare quotes but at most one approval may reach OVH',async()=>{
 const f=await database();
 try {
  const a=await example(f);
  const b=await example(f,'ai',OTHER,OTHER);
  const qa=await a.quote(),qb=await b.quote();
  const settled=await Promise.allSettled([a.approve(qa),b.approve(qb)]);
  assert.equal(settled.filter(v=>v.status==='fulfilled').length,1);
  assert.match(settled.find(v=>v.status==='rejected').reason.message,/SITE_DOMAIN_REGISTRATION_CONFLICT/);
  assert.equal([...a.ovh.events,...b.ovh.events].filter(v=>v==='checkout').length,1);
  const claimed=await f.db.query('SELECT id FROM site_admin_pilot.site_static_domain_launches WHERE purchase_claimed');
  assert.equal(claimed.rows.length,1);
  assert.equal(claimed.rows[0].id,settled.find(v=>v.status==='fulfilled').value.order.launchId);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM site_admin_pilot.site_domain_orders')).rows[0].n,1);
 } finally {await f.db.close();}
});

test('two simultaneous approvals cannot invalidate the active checkout or issue a second order',async()=>{
 const f=await database();
 try{
  const x=await example(f);
  const q=await x.quote();
  const checkout=x.ovh.checkout;
  let first,second,release;
  const both=new Promise(resolve=>{second=resolve;});
  const marked=new Promise(resolve=>{first=resolve;});
  const dispatched=new Promise(resolve=>{release=resolve;});
  let calls=0;
  x.ovh.checkout=async(cart,before)=>{
   if(++calls===1){
    await both;
    await before();
    first();
    await dispatched;
    return checkout(cart,async()=>{});
   }
   second();
   await marked;
   return checkout(cart,before);
  };
  const approvals=[x.approve(q),x.approve(q)];
  const duplicate=await Promise.race(approvals);
  release();
  const results=await Promise.all(approvals);
  assert.equal(duplicate.order.phase,'checkout_requested');
  assert.ok(results.some(result=>result.order.phase==='ordered'));
  assert.equal(x.ovh.events.filter(v=>v==='checkout').length,1);
  assert.deepEqual(x.alerts.map(v=>v.status),['notPaid']);
 }finally{await f.db.close();}
});

test('a delivered domain with a changed subscription stays visible to staff and never auto-bills a different contract',async()=>{
 const f=await database();
 try{
  const x=await example(f);
  const pending=await x.approve(await x.quote());
  x.flags.delivered=true;x.flags.eligible=false;
  const result=await x.mutate('refresh',{orderId:pending.order.id});
  assert.equal(result.order.phase,'registered');
  assert.equal(result.billing.status,'review');
  const alerts=await f.call('site_domain_order_alerts');
  assert.equal(alerts.length,1);
  assert.equal(alerts[0].status,'billing_review');
  assert.equal(alerts[0].domain,domain);
  assert.equal(alerts[0].amount_cents,2400);
  assert.deepEqual(Object.keys(alerts[0]).sort(),['amount_cents','created_at','domain','id','provider_order_id','status']);
  for(const role of ['anon','authenticated'])await assert.rejects(f.call('site_domain_order_alerts',[],role));
  x.flags.eligible=true;
  assert.deepEqual(await x.service.runProfessionalDomainRegistrationRecovery(signal()),{orders:0,retryPending:0});
  await x.mutate('refresh',{orderId:pending.order.id});
  assert.equal(x.charges.length,0);
  assert.equal(x.ovh.events.filter(v=>v==='checkout').length,1);
 }finally{await f.db.close();}
});

test('a checkout interruption before dispatch leaves the approved order for the owner, never for the worker',async()=>{
 const f=await database();
 try{
  const x=await example(f);
  const q=await x.quote();
  x.ovh.checkout=async()=>{throw Error('BEFORE_CHECKOUT');};
  await assert.rejects(x.approve(q),/BEFORE_CHECKOUT/);
  const {order}=await f.call('site_domain_registration_state',[ACCOUNT,ACCOUNT,x.launch,null]);
  assert.equal(order.phase,'approved');
  assert.equal(order.checkout_requested_at,null);
  x.flags.on=false;
  x.ovh.checkout=async()=>{x.ovh.events.push('checkout');throw Error('MUST_NOT_DISPATCH');};
  assert.deepEqual(await x.service.runProfessionalDomainRegistrationRecovery(signal()),{orders:0,retryPending:0});
  await assert.rejects(x.mutate('refresh',{orderId:order.id}));
  await assert.rejects(x.mutate('resume',{orderId:order.id}),/CONFLICT/);
  const cancelled=await x.mutate('cancel',{orderId:order.id,expectedVersion:order.version});
  assert.equal(cancelled.registrationAllowed,false);
  assert.equal(cancelled.order.phase,'cancelled');
  assert.equal(x.charges.length,0);
  assert.equal(x.alerts.length,0);
  assert.ok(!x.ovh.events.includes('checkout'));
 }finally{await f.db.close();}
});

test('registration never purchases an existing name and SQL rechecks the owner and live Premium contract',async()=>{
 const f=await database();
 try{
  const x=await example(f,'existing');
  await assert.rejects(x.quote());assert.deepEqual(x.ovh.events,[]);
  assert.equal(await f.call('site_static_domain_save',[ACCOUNT,ACCOUNT,x.launch,1,{ownership_verified_at:new Date().toISOString()}]),2);
  const other=await f.seed(OTHER,'autre.fr','ai');
  await assert.rejects(f.call('site_static_domain_save',[OTHER,OTHER,other.launch,1,{ownership_verified_at:new Date().toISOString()}]),/SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE/);
  await assert.rejects(f.call('site_domain_registration_state',[OTHER,ACCOUNT,other.launch,null]));
  await f.db.query("UPDATE public.inrcy_account_subscriptions SET status='cancelled' WHERE account_id=$1",[OTHER]);
  await assert.rejects(f.call('site_domain_registration_state',[OTHER,OTHER,other.launch,null]));
  const pilot=await f.call('site_domain_registration_state',[ADMIN,ADMIN,f.launch,null]);
  assert.deepEqual(pilot,{quote:null,order:null});
 }finally{await f.db.close();}
});

test('leased orders reject an invalid, pilot, duplicated or foreign-scoped response', async()=>{
 const load=modules({'./siteAdminDatabase':{siteAdminDatabase:{}}}),api=load('lib/sites/domainRegistrationStore.ts');
 const row={id:randomUUID(),account_id:ACCOUNT,actor_id:ACCOUNT,launch_id:randomUUID()};
 for(const rows of [[row,row],[{...row,account_id:ADMIN}],[{...row,actor_id:42}],null,[row,row,row]])
  await assert.rejects(api.listProfessionalDomainOrders(signal(),rpc(rows)));
 const quote={id:randomUUID(),account_id:ACCOUNT,actor_id:ACCOUNT,site_id:randomUUID(),launch_id:randomUUID(),registrant_hash:'f'.repeat(64),
   policy_hash:'a'.repeat(64),registrant_enc:'encrypted',done_steps:[],contracts:[],phase:'building',version:1};
 await assert.rejects(api.createDomainRegistrationStore(access,signal(),rpc({quote,order:null})).read(row.launch_id));
});
