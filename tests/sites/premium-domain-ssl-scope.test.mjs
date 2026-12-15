import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database, ACCOUNT, OTHER, ADMIN } from './premium-domain.fixture.mjs';
import { sha } from './domain-registration.fixture.mjs';

test('Premium TLS uses the launch owner without a pilot account and retains global in-flight protection',async()=>{
 const f=await database();
 try {
  const first='atelier-premium.fr',second='atelier-voisin.fr';
  async function prepare(account,domain){
   const {launch}=await f.seed(account,domain);
   const route_plan={fingerprint:sha(domain),sslBudgetScope:domain};
   await f.call('site_static_domain_save',[account,account,launch,1,{
    phase:'routing_requested',ownership_verified_at:new Date().toISOString(),route_plan,
   }]);
   const proof=()=>({domain,routeFingerprint:route_plan.fingerprint,registeredDomain:domain,
     ownershipVerified:true,routingVerified:true,observedAt:new Date().toISOString()});
   const admit=(owner=account)=>f.call('site_static_ssl_admit',[owner,owner,launch,'attachment',sha('attachment-'+domain),proof()]);
   return {admit,proof,launch};
  }
  const a=await prepare(ACCOUNT,first),b=await prepare(OTHER,second);
  await f.db.query("UPDATE public.profiles SET role='user' WHERE user_id=$1",[ADMIN]);
  // All non-professional effect IDs still take the original admin gate.
  await assert.rejects(f.call('site_ssl_network_barrier',[randomUUID()]));
  await assert.rejects(a.admit(OTHER));
  const effect=await a.admit();
  assert.equal(effect.admitted,true);
  for(const role of ['anon','authenticated'])await assert.rejects(f.call('site_ssl_network_barrier',[effect.id],role));
  const busy=await b.admit();
  assert.equal(busy.admitted,false);
  assert.equal(busy.reason,'SSL_WIRE_BUSY');
  const dispatch=owner=>f.call('site_static_ssl_dispatch',[owner,owner,a.launch,effect.id,effect.permit_id,{
    ...a.proof(),providerRead:{effectId:effect.id,generation:effect.generation,hostname:first,
      attachmentAbsent:true,attachmentVerified:false,sslAbsent:true,proofHash:sha('absent'),observedAt:new Date().toISOString()},
  }]);
  await assert.rejects(dispatch(OTHER));
  assert.equal(await dispatch(ACCOUNT),true);
  await assert.rejects(dispatch(ACCOUNT));
  assert.equal((await b.admit()).reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');
  await f.db.query("UPDATE public.inrcy_account_subscriptions SET status='cancelled' WHERE account_id=$1",[ACCOUNT]);
  await assert.rejects(f.call('site_ssl_network_barrier',[effect.id]),/SITE_ACCESS_DENIED/);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM site_admin_pilot.site_static_ssl_dispatches')).rows[0].n,1);
 } finally {await f.db.close();}
});
