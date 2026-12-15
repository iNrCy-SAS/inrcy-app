import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {modules,sha} from './static-backend-fixture.mjs';
import {database,ACCOUNT,OTHER,ADMIN} from './premium-domain.fixture.mjs';

const pending='site_domain_professional_launch_pending';
function cron(client) {
  const launches=[],orders=[],flags={domains:true,registration:true,hosts:true,unavailable:false};
  const load=modules({
    './adminPilotAccess':{readSiteAdminPilotConfig:()=>null},
    './creationAccess':{},
    './siteAdminDatabase':{siteAdminDatabase:client},
    './siteStaticHost':{readStaticHosts:()=>flags.hosts?[{}]:[]},
    './siteProfessionalPublicationPolicy':{siteProfessionalPublicationEnabled:()=>true},
    './siteProfessionalPublicationCron':{recoverProfessionalStaticPublications:async()=>({publications:1,retryPending:0})},
    './siteProfessionalDomains':{siteProfessionalDomainsEnabled:()=>flags.domains,siteProfessionalRegistrationEnabled:()=>flags.registration},
    './siteStaticPublishing':{},
    './siteStaticDomains':{recoverStaticDomain:async(account,actor,id,signal)=>{
      signal.throwIfAborted();
      launches.push([account,actor,id]);
      return {live:account===ACCOUNT};
    }},
    './domainRegistrationService':{runProfessionalDomainRegistrationRecovery:async signal=>{
      signal.throwIfAborted();
      orders.push('refresh');
      if(flags.unavailable)throw Error('REGISTRAR_UNAVAILABLE');
      return {orders:2,retryPending:1};
    }},
  });
  const {runStaticSiteCron}=load('lib/sites/siteStaticCron.ts');
  return {run:(signal=new AbortController().signal)=>runStaticSiteCron(signal),flags,launches,orders};
}

test('Premium recovery rotates existing domains once per minute, leaves unconfirmed purchases alone and respects owner changes', {timeout:90000}, async()=>{
  const {db,client,call,seed}=await database();
  try {
    const app=cron(client);
    const existing=await seed();
    const chosen=await seed(OTHER,'nouvel-atelier.fr','choose');
    const current=async id=>(await db.query('SELECT version,recovery_claimed_at FROM site_admin_pilot.site_static_domain_launches WHERE id=$1',[id])).rows[0];
    for (const role of ['anon','authenticated'])await assert.rejects(call(pending,[true],role),/permission denied/);
    app.flags.domains=false;
    assert.equal((await app.run()).domains,0);
    app.flags.domains=true;app.flags.hosts=false;
    assert.equal((await app.run()).domains,0);
    assert.equal((await current(existing.launch)).recovery_claimed_at,null);
    assert.deepEqual(app.orders,[]);

    app.flags.hosts=true;
    assert.deepEqual(await app.run(),{status:'processed',domains:1,registrations:2,publications:1,retryPending:1});
    assert.deepEqual(app.launches,[[ACCOUNT,ACCOUNT,existing.launch]]);
    assert.deepEqual(app.orders,['refresh']);
    assert.equal((await current(existing.launch)).version,1);
    assert.equal((await current(chosen.launch)).recovery_claimed_at,null);
    assert.deepEqual(await call(pending,[true]),[]);
    await db.query("UPDATE site_admin_pilot.site_static_domain_launches SET recovery_claimed_at=now()-interval '61 seconds' WHERE id=$1",[existing.launch]);
    await db.query("UPDATE public.inrcy_account_subscriptions SET status='canceled' WHERE account_id=$1",[ACCOUNT]);
    assert.deepEqual(await call(pending,[true]),[]);
    await db.query("UPDATE public.inrcy_account_subscriptions SET status='active' WHERE account_id=$1",[ACCOUNT]);
    await db.query("UPDATE public.inrcy_account_members SET role='admin' WHERE account_id=$1",[ACCOUNT]);
    assert.deepEqual(await call(pending,[true]),[]);
    await db.query("UPDATE public.inrcy_account_members SET role='owner' WHERE account_id=$1",[ACCOUNT]);
    app.flags.unavailable=true;
    assert.deepEqual(await app.run(),{status:'processed',domains:1,registrations:0,publications:1,retryPending:1});

    // Neither a failed registrar refresh nor a stale pointer should prevent
    // cancelling an untouched choice, then reconnecting an external name.
    await call('site_static_domain_cancel',[OTHER,OTHER,chosen.launch,1]);
    assert.deepEqual(await call(pending,[true]),[]);
    const launch=await call('site_static_domain_begin',[OTHER,OTHER,chosen.siteId,chosen.publicationId,randomUUID(),
      'autre-atelier.fr','existing','inrcy-v1='+sha(randomUUID())]);
    app.flags.registration=false;
    app.flags.unavailable=false;
    assert.deepEqual(await app.run(),{status:'processed',domains:1,registrations:2,publications:1,retryPending:2});
    assert.deepEqual(app.launches.at(-1),[OTHER,OTHER,launch]);
    assert.equal(app.orders.length,3);
    assert.equal((await current(chosen.launch)).recovery_claimed_at,null);
    assert.equal((await current(launch)).version,1);
    await call('site_static_domain_cancel',[OTHER,OTHER,launch,1]);
    assert.equal((await call('inrcy_pro_site_static_state',[OTHER,OTHER])).site.domain_state,'unconfigured');
  } finally {await db.close();}
});

test('the professional cron never dispatches invalid or pilot candidates and refuses oversized batches and aborted requests',async()=>{
  const rows=[{id:randomUUID(),account_id:ADMIN,actor_id:ADMIN},{id:'invalid',account_id:ACCOUNT,actor_id:ACCOUNT}];
  const {run,launches}=cron({rpc(){return {async abortSignal(){return {data:rows,error:null};}};}});
  assert.equal((await run()).retryPending,3);
  rows.push({id:randomUUID(),account_id:ACCOUNT,actor_id:ACCOUNT});
  await assert.rejects(run(),/SITE_STATIC_RETRY_PENDING/);
  rows.splice(0,2);
  rows.push({...rows[0]});
  await assert.rejects(run(),/SITE_STATIC_RETRY_PENDING/);
  rows.pop();
  await assert.rejects(run(AbortSignal.abort()),/SITE_STATIC_RETRY_PENDING/);
  assert.deepEqual(launches,[]);
});
