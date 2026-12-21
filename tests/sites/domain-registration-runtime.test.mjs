import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {database,modules,provider,contact,policy,access,ADMIN,OTHER} from './domain-registration.fixture.mjs';
const previousSecret=process.env.INRCY_CREDENTIALS_SECRET;process.env.INRCY_CREDENTIALS_SECRET=Buffer.alloc(32,9).toString('base64');test.after(()=>{if(previousSecret===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previousSecret;});
const nextBillingAt=new Date((Math.floor(Date.now()/1000)+864000)*1000).toISOString();
const contract={customer:'cus_local',subscription:'sub_local',nextBillingAt};
async function fixture(options={}){const f=await database(),load=modules({'./siteAdminDatabase':{siteAdminDatabase:f.client},'./creationAccess':{requireSiteCreationAccess:async()=>access,requireSiteCreationRecoveryAccess:async()=>access}}),service=load('lib/sites/domainRegistrationService.ts'),store=load('lib/sites/domainRegistrationStore.ts').createDomainRegistrationStore(access,new AbortController().signal,f.client),p=provider(options),signal=new AbortController().signal;let revoked=false;
 const sent=[],alerts=[];
 const operator={contactId:101,organisationName:contact.organisationName,contactEmail:contact.email,representativeConfirmed:true,waiveRetractationPeriod:true,acceptedContractHashes:[load('lib/sites/domainLaunchState.ts').domainHash((await p.dryRun()).contracts)]};
 const billing={read:async()=>contract,send:async(c,o)=>{sent.push({c,o});return 'ii_987';}};
 const runtime=service.createDomainRegistrationRuntime(access,signal,async()=>{if(revoked)throw Error('LOCAL_REVOKED');},{store,provider:p,policy,billing,operator,notify:async item=>{alerts.push(item);return true;}});return{...f,alerts,sent,service,store,p,signal,runtime,revoke(){revoked=true;},async quote(key=randomUUID()){return service.buildDomainRegistrationQuote(access,f.launch,key,signal,runtime);}};}
const approval=s=>({billingAccepted:true,nextBillingAt,amountCents:s.quote.quote.registrationInclTaxCents,quoteHash:s.quote.quote.quoteHash,policyHash:s.quote.policyHash});
test('OVH optional zone fields and automatic domain stay read-only and bound to the quote',async()=>{
 for(const required of [false,true]){
  const f=await fixture();
  try{
   const {item,configuration}=f.p;
   f.p.required=async()=>[{label:'zone_file',required},{label:'zone_records',required}];
   f.p.item=async()=>({...await item(),configurations:[501,503,502]});
   f.p.configuration=async(c,i,id)=>id===503?{id,label:'domain',value:'atelier-local.fr'}:configuration(c,i,id);
   if(required)await assert.rejects(f.quote(),{code:'SITE_DOMAIN_REGISTRATION_CONTACT_INVALID'});
   else{
    const q=await f.quote();
    assert.equal(q.quote.phase,'quoted');
    assert.equal((await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime)).order.phase,'registered');
   }
  }finally{await f.db.close();}
 }
});
test('a suspended or unidentified service cannot change renewal settings after delivery',async()=>{
 const f=await fixture({automatic:true});
 try{
   const q=await f.quote(),read=f.p.serviceInfo;
   f.p.serviceInfo=async (...args)=>({...await read(...args),status:'suspended'});
   const initial=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime);
   assert.equal(initial.order.phase,'registered');
   assert.equal(initial.order.renewalReady,false);
   const resume=()=>f.service.resumeDomainRegistrationOrder(access,f.launch,initial.order.id,f.signal,f.runtime);
   f.p.serviceInfo=async (...args)=>({...await read(...args),serviceId:undefined});
   assert.equal((await resume()).order.renewalReady,false);
   assert.ok(!f.p.events.includes('manualRenew'));
   f.p.serviceInfo=read;
   assert.equal((await resume()).order.renewalReady,true);
   assert.equal(f.p.events.filter(x=>x==='checkout').length,1);
   assert.equal(f.p.events.filter(x=>x==='manualRenew').length,1);
   assert.equal(f.sent.length,1);
 }finally{await f.db.close();}
});

test('a per-domain OVH contact must match the approved company before billing, renewal and DNS',async()=>{
 for(const valid of [true,false]){
  const f=await fixture({automatic:true});
  try{
   const q=await f.quote(),originalDomain=f.p.registeredDomain,originalContact=f.p.contact;
   let changed=!valid;
   f.p.registeredDomain=async(...args)=>{
    const domain=await originalDomain(...args);
    return domain?{...domain,contactOwner:{id:'902'},whoisOwner:'902'}:null;
   };
   f.p.contact=async id=>({...await originalContact(id),id,...(id===902?{phone:'+33123456789'}:{}),...(id===902&&changed?{organisationName:'Autre société'}:{})});
   const result=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime);
   assert.equal(result.order.phase==='registered',valid);
   assert.equal(f.sent.length,valid?1:0);
   assert.equal(f.p.events.includes('manualRenew'),valid);
   const proof=()=>f.service.readIncludedDomainAttestation(access,{launchId:f.launch,domain:'atelier-local.fr'},f.signal,f.runtime);
   assert.equal(Boolean(await proof()),valid);
   changed=true;
   assert.equal(await proof(),null);
  }finally{await f.db.close();}
 }
});
const storedApproval=s=>({...approval(s),registrarApprovalSource:'operator-v1',registrantHash:s.quote.quote.registrantHash,contractsHash:s.quote.quote.contractsHash,contractsAccepted:true,waiveRetractationPeriod:true,holderConfirmed:true});
test('real service/store/SQL accepts exact HT quote and explicit approval once, proves delivery and manual renewal',async()=>{const f=await fixture({automatic:true});try{const q=await f.quote();assert.equal(q.quote.phase,'quoted');assert.equal(q.quote.quote.registrationExclTaxCents,2000);assert.equal(q.quote.quote.registrationInclTaxCents,2400);assert(!f.p.events.includes('checkout'));assert.deepEqual(await f.store.listRecovery(),[]);
 const first=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime);assert.equal(first.billing.status,"scheduled");assert.equal(f.sent.length,1);assert.equal(f.sent[0].o.approval.amountCents,2400);assert.equal(first.order.phase,'registered');assert.equal(first.order.renewalReady,true);assert.equal(f.p.events.filter(x=>x==='checkout').length,1);assert.equal(f.p.events.filter(x=>x==='manualRenew').length,1);
 const replay=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime);assert.equal(f.sent.length,1);assert.equal(replay.order.id,first.order.id);assert.equal(f.p.events.filter(x=>x==='checkout').length,1);assert.equal((await f.db.query('SELECT count(*)::int AS n FROM site_admin_pilot.site_domain_orders')).rows[0].n,1);assert.deepEqual(await f.store.listRecovery(),[]);
 }finally{await f.db.close();}});
test('a lost checkout ACK reconciles by GET only; an unresolved outcome never checks out a second time',async()=>{for(const unknownCheckout of[false,true]){const f=await fixture({loseCheckout:true,unknownCheckout});try{const q=await f.quote(),s=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime);assert.equal(s.order.phase,'unknown');const resumed=await f.service.resumeDomainRegistrationOrder(access,f.launch,s.order.id,f.signal,f.runtime);assert.equal(resumed.order.phase,unknownCheckout?'unknown':'registered');assert.equal(f.p.events.filter(x=>x==='checkout').length,1);}finally{await f.db.close();}}});
test('changing price, contacts, approval, role or foreign account cannot cause a debit',async()=>{const f=await fixture();try{const q=await f.quote();await assert.rejects(f.service.approveDomainRegistration(access,f.launch,q.quote.id,{...approval(q),holderConfirmed:false},f.signal,f.runtime));
 f.p.state.price=2100;await assert.rejects(f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime),e=>e.code==='SITE_DOMAIN_REGISTRATION_PRICE_CHANGED');assert(!f.p.events.includes('checkout'));
 await assert.rejects(f.call('site_domain_order_mark_checkout',[OTHER,OTHER,randomUUID(),1]));f.revoke();await assert.rejects(f.service.resumeDomainRegistrationOrder(access,f.launch,(await f.store.read(f.launch)).order.id,f.signal,f.runtime),/LOCAL_REVOKED/);assert(!f.p.events.includes('checkout'));
 }finally{await f.db.close();}});
test('one entitlement per account and domain is transactional; checkout mark is single-use and browser roles denied',async()=>{const f=await fixture();try{const q=await f.quote(),approve={...storedApproval(q),contractHash:"1".repeat(64)};const stored=await f.store.approve(q.quote.id,approve,3000,3000);const outcomes=await Promise.allSettled([f.store.markCheckout(stored.order),f.store.markCheckout(stored.order)]);assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
 const state=await f.store.read(f.launch);assert.equal(state.order.phase,'checkout_requested');await assert.rejects(f.store.cancel(state.order));await assert.rejects(f.quote(randomUUID()));
 for(const role of['anon','authenticated']){await assert.rejects(f.call('site_domain_registration_state',[ADMIN,ADMIN,f.launch,null],role),e=>e.code==='42501');await assert.rejects(f.db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE '+role);await tx.query('SELECT * FROM site_admin_pilot.site_domain_registrants');}),e=>e.code==='42501');}
 }finally{await f.db.close();}});
test('a lost preparatory ACK remains a consumed effect without checkout or another contact/cart creation',async()=>{const f=await fixture({loseStep:'item'});try{const key=randomUUID();await assert.rejects(f.quote(key));const s=await f.store.read(f.launch);assert.equal(s.quote.inflight_step,'item');const resumed=await f.service.resumeDomainRegistrationQuote(access,f.launch,s.quote.id,f.signal,f.runtime);assert.equal(resumed.quote.phase,'unknown');assert.equal(f.p.events.filter(x=>x==='item').length,1);assert(!f.p.events.includes('checkout'));}finally{await f.db.close();}});
test('a delivered order with a foreign holder is never registration proof',async()=>{const f=await fixture({wrongOwner:true});try{const q=await f.quote(),s=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime);assert.equal(f.sent.length,0);assert.equal(s.order.phase,'ordered');assert.equal(s.order.receipt,null);}finally{await f.db.close();}});
test('fresh registrar ownership attestation preserves registration time and refuses holder data drift or revocation',async()=>{const f=await fixture();try{const q=await f.quote(),s=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime),dependencies={store:f.store,provider:f.p,revalidate:f.runtime.revalidate};const before=f.p.events.length;
 const proof=await f.service.readIncludedDomainAttestation(access,{launchId:f.launch,domain:'atelier-local.fr'},f.signal,dependencies);assert.equal(proof.registeredAt,s.order.receipt.observedAt);assert.equal(proof.contactHash,q.quote.quote.registrantHash);assert.equal(proof.orderId,s.order.orderId);assert(proof.observedAt);assert.equal(f.p.events.length,before);
 f.p.state.manual=false;assert.equal(await f.service.readIncludedDomainAttestation(access,{launchId:f.launch,domain:'atelier-local.fr'},f.signal,dependencies),null);f.p.state.manual=true;
 const original=f.p.contact;f.p.contact=async()=>({...await original(),email:'foreign@example.test'});assert.equal(await f.service.readIncludedDomainAttestation(access,{launchId:f.launch,domain:'atelier-local.fr'},f.signal,dependencies),null);
 f.revoke();await assert.rejects(f.service.readIncludedDomainAttestation(access,{launchId:f.launch,domain:'atelier-local.fr'},f.signal,dependencies),/LOCAL_REVOKED/);
 }finally{await f.db.close();}});
test('private SQL rejects null versions, missing prices and weaker approvals; cancellation allows a new human quote only before checkout',async()=>{const f=await fixture();try{
 let captured;const original=f.runtime.store.complete;f.runtime.store.complete=async(q,value,contracts)=>{captured={q,value,contracts};return f.store.read(f.launch,q.id);};const building=await f.quote();f.runtime.store.complete=original;
 for(const patch of[{registrationExclTaxCents:null},{renewalExclTaxCents:null},{registrationExclTaxCents:3001},{renewalExclTaxCents:3001},{policyVersion:1},{currency:'USD'},{duration:'P2Y'},{expiresAt:new Date(Date.now()-1000).toISOString()}])await assert.rejects(f.call('site_domain_quote_complete',[ADMIN,ADMIN,captured.q.id,captured.q.version,{...captured.value,...patch},captured.contracts]));
 await assert.rejects(f.call('site_domain_quote_complete',[ADMIN,ADMIN,captured.q.id,null,captured.value,captured.contracts]));assert.equal((await f.store.read(f.launch)).quote.version,captured.q.version);
 const q=await f.store.complete(captured.q,captured.value,captured.contracts),data={...building,quote:{...building.quote,quote:captured.value}};
 for(const patch of[{registrarApprovalSource:null},{waiveRetractationPeriod:false},{contractsAccepted:null},{holderConfirmed:false},{registrantHash:'f'.repeat(64)}])await assert.rejects(f.store.approve(q.quote.id,{...storedApproval(data),contractHash:"1".repeat(64),...patch},3000,3000));
 const approved=await f.store.approve(q.quote.id,{...storedApproval(data),contractHash:"1".repeat(64)},3000,3000);await assert.rejects(f.call('site_domain_order_mark_checkout',[ADMIN,ADMIN,approved.order.id,null]));
 await assert.rejects(f.service.refreshDomainRegistrationOrder(access,f.launch,approved.order.id,f.signal,f.runtime));const cancelled=await f.service.cancelDomainRegistrationOrder(access,f.launch,approved.order.id,approved.order.version,f.runtime);assert.equal(cancelled.order.phase,'cancelled');assert.equal(cancelled.order.quoteId,q.quote.id);const fresh=await f.quote();assert.notEqual(fresh.quote.id,q.quote.id);assert.equal(fresh.order,null);assert(!f.p.events.includes('checkout'));
 }finally{await f.db.close();}});

test('paid purchase requires explicit exact gross consent and the same active monthly contract before checkout', async()=>{
 const f=await fixture();try {
  const q=await f.quote(),approve=patch=>f.service.approveDomainRegistration(access,f.launch,q.quote.id,{...approval(q),...patch},f.signal,f.runtime);
  assert.deepEqual(q.billing,{nextBillingAt,amountCents:2400,status:'quoted'});
  for(const patch of [{amountCents:2000},{amountCents:0},{billingAccepted:false},{nextBillingAt:new Date().toISOString()},{contractHash:"1".repeat(64)}])await assert.rejects(approve(patch));
  f.runtime.billing.read=async()=>null;
  await assert.rejects(approve({}));
  assert.equal((await f.store.read(f.launch)).order,null);
  let reads=0;
  f.runtime.billing.read=async()=>++reads===1?contract:{...contract,subscription:'sub_changed'};
  await assert.rejects(approve({}));
  assert.equal(f.p.events.includes('checkout'),false);
  assert.equal(f.sent.length,0);
 }finally{await f.db.close();}
});

test('lost Stripe response resumes the very same delivered order, not a second supplier purchase',async()=>{
 const f=await fixture();try {
  const q=await f.quote(), items=new Map(),calls=[];
  f.runtime.billing.send=async(c,order)=>{
   const key=order.id;calls.push(key);assert.equal(order.phase,'registered');assert.equal(order.receipt.orderStatus,'delivered');
   if (!items.has(key)) {items.set(key,'ii_only');throw Error('timeout after delivery');}
   return items.get(key);
  };
  const initial=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime);
  assert.equal(initial.billing.status,'pending');
  assert.equal((await f.store.listRecovery())[0].id,initial.order.id);
  const retry=await f.service.resumeDomainRegistrationOrder(access,f.launch,initial.order.id,f.signal,f.runtime);
  assert.equal(retry.billing.status,'scheduled');assert.equal(items.size,1);assert.deepEqual(calls,[initial.order.id,initial.order.id]);
  assert.equal(f.p.events.filter(x=>x==='checkout').length,1);assert.deepEqual(await f.store.listRecovery(),[]);
  for(const role of ['anon','authenticated'])await assert.rejects(f.call('site_domain_order_billing',[ADMIN,ADMIN,initial.order.id,'start',null],role));
 }finally{await f.db.close();}
});

test('after the bounded retry window uncertain billing goes to review without another Stripe request',async()=>{
 const f=await fixture();try {
  const q=await f.quote();let calls=0;
  f.runtime.billing.send=async()=>{calls++;throw Error('timeout');};
  const initial=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime);
  f.runtime.now=()=>Date.now()+25*3600000;
  const retry=await f.service.resumeDomainRegistrationOrder(access,f.launch,initial.order.id,f.signal,f.runtime);
  assert.equal(retry.billing.status,'review');assert.equal(calls,1);assert.deepEqual(await f.store.listRecovery(),[]);
 }finally{await f.db.close();}
});

test('Stripe adapter schedules the exact non-discountable VAT-inclusive amount only on the linked subscription',async()=>{
 const calls=[],order={id:randomUUID(),domain:'atelier-local.fr',approval:{amountCents:2400}};
 const sub={id:contract.subscription,customer:contract.customer,items:{data:[{current_period_end:Date.parse(nextBillingAt)/1000,price:{recurring:{interval:'month',interval_count:1}}}]}};
 const loaded=modules({'./sitePageSubscription':{readSiteBillingContract:async()=>({owner:ADMIN,editable:true,sub})},
 '@/lib/stripeRest':{stripePost:async(path,params,options)=>{calls.push({path,body:Object.fromEntries(params),options});return{object:'invoiceitem',id:'ii_local',invoice:null,amount:2400,currency:'eur',discountable:false,customer:contract.customer,metadata:{inrcy_domain_order:order.id}};}}})('lib/sites/domainRegistrationBilling.ts');
 const billing=loaded.registrationBilling;
 assert.deepEqual(await billing.read(access),contract);
 assert.equal(await billing.read({...access,actorId:OTHER}),null);
 sub.items.data[0].price.recurring.interval='year';assert.equal(await billing.read(access),null);
 assert.equal(await billing.send(contract,order),'ii_local');assert.equal(await billing.send(contract,order),'ii_local');
 assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].path,'/invoiceitems');assert.equal(calls[0].options.idempotencyKey,'inrcy-domain-v1-'+order.id);
 const {body}=calls[0];assert.equal(body.tax_behavior,'inclusive');assert.equal(body.amount,'2400');assert.equal(body.discountable,'false');
 assert.equal(body.subscription,contract.subscription);assert.equal(body.customer,contract.customer);assert.equal(body.invoice,undefined);assert.equal(body.currency,'eur');
});
test('only the configured company can register, client only confirms domain quote and charge',async()=>{
 const f=await fixture();try{
  const {operator}=f.runtime;
  f.runtime.operator=null;await assert.rejects(f.quote());
  f.runtime.operator={...operator,organisationName:'Other'};await assert.rejects(f.quote());
  assert.equal(f.p.events.length,0);
  f.runtime.operator=operator;
  const q=await f.quote();assert(!('registrant' in q.quote));assert(!('contracts' in q.quote));
  assert(!JSON.stringify(q).includes(contact.email));assert(!f.p.events.includes('contact'));
  const buy=patch=>f.service.approveDomainRegistration(access,f.launch,q.quote.id,{...approval(q),...patch},f.signal,f.runtime);
  await assert.rejects(buy({registrantHash:q.quote.quote.registrantHash}));
  f.runtime.operator={...operator,acceptedContractHashes:[]};await assert.rejects(buy({}));
  f.runtime.operator=operator;
  const original=f.p.contact;f.p.contact=async()=>({...await original(),email:'other@example.test'});
  await assert.rejects(buy({}));assert(!f.p.events.includes('checkout'));
 } finally{await f.db.close();}
});
test('notPaid is actionable once, refresh reconciles OVH delivery without any duplicate order or invoice',async()=>{
 const f=await fixture();try{
  const q=await f.quote();f.p.orderStatus=async()=>'notPaid';
  f.p.registeredDomain=async()=>{throw Error('domain not created yet')};
  const first=await f.service.approveDomainRegistration(access,f.launch,q.quote.id,approval(q),f.signal,f.runtime);
  const poll=()=>f.service.refreshDomainRegistrationOrder(access,f.launch,first.order.id,f.signal,f.runtime);
  assert.equal(first.order.phase,'ordered');assert.equal(f.sent.length,0);
  await Promise.all([poll(),poll()]);assert.equal(f.alerts.length,1);assert.equal(f.alerts[0].status,'notPaid');assert.equal(f.alerts[0].providerOrderId,303);
  const admin=role=>f.db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE '+role);return (await tx.query('select public.site_domain_order_alerts() as a')).rows[0].a;});
  for(const role of ['anon','authenticated'])await assert.rejects(admin(role));
  const rows=await admin('service_role');assert.equal(rows.length,1);assert.equal(rows[0].amount_cents,2400);assert.equal(rows[0].domain,'atelier-local.fr');
  f.p.orderStatus=async()=>'delivered';f.p.registeredDomain=async()=>({domain:'atelier-local.fr',state:'ok',suspensionState:'not_suspended',contactOwner:{id:'101'},whoisOwner:'101',expirationDate:new Date(Date.now()+1e10).toISOString(),serviceId:404,renewalState:'manual_renew'});
  const done=await poll();assert.equal(done.order.phase,'registered');assert.equal(done.billing.status,'scheduled');assert(!('contactId' in done.order.receipt));
  await poll();assert.deepEqual(await admin('service_role'),[]);assert.equal(f.sent.length,1);assert.equal(f.p.events.filter(x=>x==='checkout').length,1);
 }finally{await f.db.close();}
});
