import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database, ACCOUNT, OTHER, ADMIN, access } from './premium-domain.fixture.mjs';
import { modules, policy, sha } from './domain-registration.fixture.mjs';

const domain='atelier-premium.fr';
const challenge=()=>'inrcy-v1='+sha(randomUUID());
const owner=(id=ACCOUNT)=>[id,id];
const request=()=>new Request('https://studio.example.test/api/sites/direct/domains');
const env={
 INRCY_SITE_RELEASE_AUDIENCE:'professional',INRCY_SITE_PREMIUM_ENABLED:'true',
 INRCY_SITE_PREMIUM_CREATION_ENABLED:'true',INRCY_SITE_PREMIUM_PUBLICATION_ENABLED:'true',
 INRCY_SITE_PREMIUM_DOMAINS_ENABLED:'true',INRCY_SITE_PREMIUM_REGISTRATION_ENABLED:'false',
};
const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
test.before(()=>Object.assign(process.env,env));
test.after(()=>{for(const [key,value] of Object.entries(previous)){
 if(value===undefined)delete process.env[key];else process.env[key]=value;
}});

test('Premium purchase availability checks the registrar credentials and endpoint without any OVH call',async t=>{
 const configuration={
  INRCY_SITE_PREMIUM_REGISTRATION_ENABLED:'true',
  INRCY_DOMAIN_REGISTRATION_POLICY:JSON.stringify(policy),
  INRCY_DOMAIN_OPERATOR:JSON.stringify({contactId:1,organisationName:'Example',contactEmail:'test@example.test',
   representativeConfirmed:true,waiveRetractationPeriod:true,acceptedContractHashes:[sha('terms')]}),
  OVH_REGISTRAR_ENDPOINT:'ovh-eu',OVH_REGISTRAR_APPLICATION_KEY:'test-app',
  OVH_REGISTRAR_APPLICATION_SECRET:'test-secret',OVH_REGISTRAR_CONSUMER_KEY:'test-consumer',
  NODE_TLS_REJECT_UNAUTHORIZED:'1',
 };
 const prior=Object.keys(configuration).map(key=>[key,process.env[key]]);
 const fetcher=t.mock.method(globalThis,'fetch',()=>assert.fail('local configuration check only'));
 try {
  const {professionalPurchaseConfigured}=modules({'@/lib/supabaseAdmin':{supabaseAdmin:{}}})('lib/sites/siteProfessionalDomains.ts');
  Object.assign(process.env,configuration);
  assert.equal(await professionalPurchaseConfigured(),true);
  for(const [key,bad] of Object.entries({
   INRCY_SITE_PREMIUM_REGISTRATION_ENABLED:'false',OVH_REGISTRAR_ENDPOINT:'ovh-us',
   OVH_REGISTRAR_APPLICATION_KEY:'',OVH_REGISTRAR_APPLICATION_SECRET:'bad value',
   OVH_REGISTRAR_CONSUMER_KEY:'',NODE_TLS_REJECT_UNAUTHORIZED:'0',
  })){
   process.env[key]=bad;
   assert.equal(await professionalPurchaseConfigured(),false,key);
   process.env[key]=configuration[key];
  }
  assert.equal(fetcher.mock.callCount(),0);
 } finally {
  for(const [key,value] of prior)if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
});

// Keep the real access policy, static store, registrar guard, DTO and SQL.
// The only DNS answers and provider instructions here come from this fixture.
function services(f) {
 const flags={txt:null,plans:0,principal:access,registrarReads:0};
 const from=table=>{
  assert.equal(table,'site_static_domain_launches');
  const filters={},query={
   select:()=>query,
   eq(k,v){assert.ok(['account_id','actor_id','id'].includes(k));filters[k]=v;return query;},
   neq(k,v){assert.equal(k,'phase');assert.equal(v,'cancelled');return query;},
   order:()=>query,limit:()=>query,abortSignal(signal){signal.throwIfAborted();return query;},
   async maybeSingle(){
    assert.ok(filters.account_id&&filters.actor_id);
    const result=await f.db.query("SELECT to_jsonb(l) AS data FROM site_admin_pilot.site_static_domain_launches l WHERE account_id=$1 AND actor_id=$2 AND phase<>'cancelled' AND ($3::uuid IS NULL OR id=$3) ORDER BY created_at DESC LIMIT 1",[filters.account_id,filters.actor_id,filters.id??null]);
    return {data:result.rows[0]?.data??null,error:null};
   },
  };
  return query;
 };
 const loader=modules({
  './siteAdminDatabase':{siteAdminDatabase:{...f.client,from}},
  '@/lib/supabaseAdmin':{supabaseAdmin:f.client},
  './access':{SiteApiError:class extends Error{}},
  './creationAccess':{requireSiteCreationAccess:async()=>flags.principal,
   requireSiteCreationRecoveryAccess:async(accountId,actorId,{professionalCreation})=>{
    assert.equal(professionalCreation,true);
    return {accountId,actorId,canManageInfrastructure:false};
   }},
  './siteStaticHost':{readStaticHosts:()=>['local'],getStaticHost:()=>({
   hostingKey:'local',platformRoot:'inrcy',getDocumentRoot:()=>'/inrcy/',endpoint:'https://s-native-001.inrcy.fr/',
  })},
  './siteStaticPublishing':{},'./siteStaticAudit':{},'./siteStaticSsl':{},
  './ovhDomainConfiguration':{readOvhDomainConfiguration:()=>({})},
  './ovh':{getOvhConfigurationStatus:()=>({ready:true})},
  './domainRegistrationService':{readIncludedDomainAttestation:async()=>{flags.registrarReads++;return null;}},
  './ovhDomainRouting':{
   createOvhDomainClient:()=>({mutate:()=>assert.fail('provider mutation')}),
   planDomainRouting:async target=>{
    flags.plans++;
    return {zone:null,domain:target.domain,ipv4:'192.0.2.1',ipv6:'2001:db8::1',fingerprint:sha(target.domain),
     externalControl:{name:'ovhcontrol.'+target.domain,value:'synthetic-verification'},sslBudgetScope:target.domain,actions:[]};
   },parseDomainRoutingPlan:plan=>plan,
  },
  './domainLaunchNetwork':{resolveDomainOwnership:async(name,value)=>flags.txt?.name===name&&flags.txt?.value===value,
    resolveDomainRouting:async()=>false},
 });
 return {api:loader('lib/sites/siteStaticDomains.ts'),permissions:loader('lib/sites/siteProfessionalDomains.ts'),flags};
}

test('existing domain has a scoped TXT challenge and can be changed only before verification',async()=>{
 const f=await database();
 try {
  const {publicationId,siteId}=await f.seed(ACCOUNT,null);
  const {api,flags}=services(f);
  const input={mode:'existing',domain:'ATELIER-PREMIUM.FR.',idempotencyKey:randomUUID(),publicationId};
  const prepare=(patch={})=>api.prepareStaticDomain(request(),{...input,...patch});
  await assert.rejects(prepare({mode:'choose'}),/SITE_ACCESS_DENIED/);
  await assert.rejects(prepare({mode:'ai'}),/SITE_ACCESS_DENIED/);
  await assert.rejects(prepare({domain:'https://atelier-premium.fr'}),/SITE_DOMAIN_INVALID_REQUEST/);
  await assert.rejects(prepare({domain:'s-native-001.inrcy.fr'}),/SITE_DOMAIN_INVALID_REQUEST/);
  await assert.rejects(prepare({domain:'inrcy.com'}),/SITE_DOMAIN_INVALID_REQUEST/);
  const {launch}=await prepare();
  assert.equal(launch.domain,domain);
  assert.equal(launch.mode,'existing');
  assert.equal(launch.publicationId,publicationId);
  assert.equal(launch.canCancel,true);
  assert.equal(launch.status,'needs_verification');
  assert.equal(launch.verification.name,'_inrcy-verification.'+domain);
  assert.match(launch.verification.value,/^inrcy-v1=[a-f0-9]{64}$/);
  assert.deepEqual((await prepare()).launch,launch);
  await assert.rejects(prepare({domain:'autre.fr'}),/SITE_DOMAIN_CONFLICT/);
  flags.principal={accountId:OTHER,actorId:OTHER,canManageInfrastructure:false};
  assert.equal((await api.readStaticDomainState(request())).launch,null);
  await assert.rejects(api.cancelStaticDomain(request(),{id:launch.id}),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(api.advanceStaticDomain(request(),{id:launch.id}),/SITE_DOMAIN_CONFLICT/);
  flags.principal=access;
  assert.equal((await api.cancelStaticDomain(request(),{id:launch.id})).launch,null);
  assert.equal((await api.readStaticDomainState(request())).launch,null);
  const site=(await f.db.query('SELECT public_domain,domain_state,current_publication_id FROM public.inrcy_pro_site_static_sites WHERE id=$1',[siteId])).rows[0];
  assert.deepEqual(site,{public_domain:null,domain_state:'unconfigured',current_publication_id:publicationId});
  await assert.rejects(prepare(),/SITE_DOMAIN_CONFLICT/);
  const next=(await prepare({idempotencyKey:randomUUID()})).launch;
  assert.notEqual(next.verification.value,launch.verification.value);
  flags.txt=launch.verification;
  assert.equal((await api.advanceStaticDomain(request(),{id:next.id})).launch.ownership,'unverified');
  assert.equal(flags.plans,0);
  flags.txt=next.verification;
  const routed=await api.recoverStaticDomain(ACCOUNT,ACCOUNT,next.id,request().signal);
  assert.equal(routed.status,'waiting_dns');
  assert.equal(routed.live,false);
  assert.equal(routed.canCancel,false);
  assert.equal(routed.ownership,'verified');
  assert.equal(routed.verification,null);
  assert.deepEqual(routed.instructions.map(v=>v.type),['TXT','A','AAAA']);
  assert.equal(flags.plans,1);
  await assert.rejects(api.cancelStaticDomain(request(),{id:next.id}),/SITE_DOMAIN_CONFLICT/);
  // Enabling purchases while DNS propagates must not convert an external
  // launch into an order or allow a missing TXT challenge to go unnoticed.
  const previousRegistration=process.env.INRCY_SITE_PREMIUM_REGISTRATION_ENABLED;
  try {
   process.env.INRCY_SITE_PREMIUM_REGISTRATION_ENABLED='true';
   flags.txt=null;
   const paused=await api.recoverStaticDomain(ACCOUNT,ACCOUNT,next.id,request().signal);
   assert.equal(paused.mode,'existing');
   assert.equal(paused.status,'needs_attention');
   assert.equal(paused.live,false);
   assert.deepEqual(paused.verification,next.verification);
   flags.txt=next.verification;
   const resumed=(await api.advanceStaticDomain(request(),{id:next.id})).launch;
   assert.equal(resumed.status,'waiting_dns');
   assert.deepEqual(resumed.instructions,routed.instructions);
   assert.equal(flags.plans,1);
   assert.equal(flags.registrarReads,0);
  } finally {
   if(previousRegistration===undefined)delete process.env.INRCY_SITE_PREMIUM_REGISTRATION_ENABLED;
   else process.env.INRCY_SITE_PREMIUM_REGISTRATION_ENABLED=previousRegistration;
  }
 } finally {await f.db.close();}
});

test('two unverified TXT challenges may coexist, but the first proof atomically owns the domain',async()=>{
 const f=await database();
 try{
  const a=await f.seed(ACCOUNT,domain),b=await f.seed(OTHER,domain);
  const save=(id,launch,patch,version=1)=>f.call('site_static_domain_save',[...owner(id),launch,version,patch]);
  const cancel=(id,launch,version=1)=>f.call('site_static_domain_cancel',[...owner(id),launch,version]);
  await assert.rejects(save(ACCOUNT,b.launch,{}),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(cancel(OTHER,a.launch),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(save(ACCOUNT,a.launch,{},null),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(cancel(ACCOUNT,a.launch,null),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(save(ACCOUNT,a.launch,{activation_publication_id:b.publicationId}),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(save(ACCOUNT,a.launch,{phase:'routing_requested',route_plan:{}}),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(save(ACCOUNT,a.launch,{route_plan:{}}),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(save(ACCOUNT,a.launch,{route_plan:null}),/SITE_DOMAIN_INVALID_REQUEST/);
  await assert.rejects(save(ACCOUNT,a.launch,{routing_steps:[{key:'ssl'}]}),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(save(ACCOUNT,a.launch,{instructions:[{type:'A'}]}),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(save(ACCOUNT,a.launch,{instructions:null}),/SITE_DOMAIN_INVALID_REQUEST/);
  await assert.rejects(save(ACCOUNT,a.launch,{account_id:OTHER}),/SITE_DOMAIN_INVALID_REQUEST/);
  await assert.rejects(save(ACCOUNT,a.launch,null),/SITE_DOMAIN_INVALID_REQUEST/);
  const proof={ownership_verified_at:new Date().toISOString()};
  const settled=await Promise.allSettled([save(ACCOUNT,a.launch,proof),save(OTHER,b.launch,proof)]);
  assert.equal(settled.filter(v=>v.status==='fulfilled').length,1);
  assert.match(settled.find(v=>v.status==='rejected').reason.message,/SITE_DOMAIN_CONFLICT/);
  const [winner,other]=settled[0].status==='fulfilled'?[[ACCOUNT,a],[OTHER,b]]:[[OTHER,b],[ACCOUNT,a]];
  await assert.rejects(cancel(winner[0],winner[1].launch,2),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(save(winner[0],winner[1].launch,{ownership_verified_at:null},2),/SITE_DOMAIN_CONFLICT/);
  assert.equal(await cancel(other[0],other[1].launch),true);
  const prepare=(name,publicationId=other[1].publicationId,siteId=other[1].siteId)=>f.call('site_static_domain_begin',[
    ...owner(other[0]),siteId,publicationId,randomUUID(),name,'existing',challenge(),
  ]);
  await assert.rejects(prepare(domain),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(prepare('atelier-local.fr'),/SITE_DOMAIN_CONFLICT/);
  await assert.rejects(prepare('autre.fr',winner[1].publicationId),/SITE_DOMAIN_NOT_PREPARED/);
  await assert.rejects(prepare('autre.fr',winner[1].publicationId,winner[1].siteId),/SITE_DOMAIN_NOT_PREPARED/);
  assert.ok(await prepare('a.fr'));
 }finally{await f.db.close();}
});

test('domain role checks apply to both service requests and recovery, preserving private pilot administration',async()=>{
 const f=await database();
 try{
  const site=await f.seed();
  const {api,permissions}=services(f);
  const ready=(id=ACCOUNT,actor=id)=>f.call('site_domain_owner_ready',[id,actor]);
  assert.equal(await ready(),true);
  assert.equal(await ready(ADMIN),true);
  assert.equal(await ready(ACCOUNT,OTHER),false);
  assert.equal(await ready(ADMIN,ACCOUNT),false);
  const args=[...owner(),site.siteId,site.publicationId,randomUUID(),domain,'existing',challenge()];
  for(const role of ['anon','authenticated']){
   await assert.rejects(f.call('site_domain_owner_ready',owner(),role));
   await assert.rejects(f.call('site_static_domain_begin',args,role));
   await assert.rejects(f.call('site_static_domain_cancel',[...owner(),site.launch,1],role));
   await assert.rejects(f.call('site_static_domain_save',[...owner(),site.launch,1,{}],role));
  }
  await assert.rejects(f.call('site_pilot_domain_begin',args));
  assert.equal(await permissions.siteDomainOwnerReady(access,request().signal),true);
  assert.equal(await permissions.siteDomainOwnerReady({...access,canManageInfrastructure:true},request().signal),false);
  process.env.INRCY_SITE_PREMIUM_DOMAINS_ENABLED='false';
  await assert.rejects(api.readStaticDomainState(request()),/SITE_ACCESS_DENIED/);
  process.env.INRCY_SITE_PREMIUM_DOMAINS_ENABLED='true';
  await f.db.query("UPDATE public.inrcy_account_members SET role='admin' WHERE account_id=$1",[ACCOUNT]);
  assert.equal(await ready(),false);
  await assert.rejects(api.readStaticDomainState(request()),/SITE_ACCESS_DENIED/);
  await assert.rejects(api.recoverStaticDomain(ACCOUNT,ACCOUNT,site.launch,request().signal),/SITE_ACCESS_DENIED/);
  await assert.rejects(f.call('site_static_domain_cancel',[...owner(),site.launch,1]),/SITE_ACCESS_DENIED/);
  await f.db.query("UPDATE public.inrcy_account_members SET role='owner' WHERE account_id=$1",[ACCOUNT]);
  await f.db.query("UPDATE public.inrcy_account_subscriptions SET plan='Basic' WHERE account_id=$1",[ACCOUNT]);
  assert.equal(await ready(),false);
  await assert.rejects(api.cancelStaticDomain(request(),{id:site.launch}),/SITE_ACCESS_DENIED/);
  assert.equal(await ready(OTHER),true);
 }finally{await f.db.close();}
});
