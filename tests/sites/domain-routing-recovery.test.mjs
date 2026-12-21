import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ACCOUNT, modules, RequestError } from './page-selection.fixture.mjs';

test('external routing distinguishes an absent AAAA from a failed lookup and accepts equivalent IPv6 notation',async()=>{
  const plan={target:{domain:'www.example.fr'},ipv4:'192.0.2.1',ipv6:'2001:0db8:0:0:0:0:0:1',externalControl:{name:'ovhcontrol.example.fr',value:'dns-proof'}};
  let answer='ENODATA', proof='dns-proof',ipv4=[plan.ipv4];
  class Resolver {
    async resolve4(name){assert.equal(name,plan.target.domain);return ipv4;}
    async resolve6(name){
      assert.equal(name,plan.target.domain);
      if(Array.isArray(answer))return answer;
      throw Object.assign(new Error(),{code:answer});
    }
    async resolveTxt(name){assert.equal(name,plan.externalControl.name);return [[proof]];}
  }
  const {resolveDomainRouting}=modules({'node:dns/promises':{Resolver},'./remoteHttp':{}})('lib/sites/domainLaunchNetwork.ts');
  const check=()=>resolveDomainRouting(plan,new AbortController().signal);
  assert.equal(await check(),true);
  for(ipv4 of [[],['192.0.2.2'],[plan.ipv4,'192.0.2.2']])assert.equal(await check(),false);
  ipv4=[plan.ipv4];
  for(answer of ['ETIMEOUT','ESERVFAIL','ENOTFOUND',['2001:db8::2'],[plan.ipv6,'2001:db8::2']])assert.equal(await check(),false);
  answer=['2001:db8::1'];assert.equal(await check(),true);
  proof='wrong';assert.equal(await check(),false);
});

test('a new static purchase opens its quote before advancing, then accepts only its own HTTPS activation',async()=>{
  const publication={id:randomUUID(),projectHash:'a'.repeat(64)},domain='atelier-local.fr';
  const pending={id:randomUUID(),domain,publicUrl:'https://'+domain+'/',projectHash:publication.projectHash,
    publicationId:publication.id,status:'needs_verification',updatedAt:new Date().toISOString(),ownership:'unverified',
    live:false,verification:{type:'TXT',name:'_inrcy-verification.'+domain,value:'dns-proof'},instructions:[]};
  const live={...pending,publicationId:randomUUID(),status:'live',ownership:'verified',live:true,verification:null};
  const calls=[],states=[];let current=null,intent=null,activation=live;
  const client=modules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,
    async requestSiteJson(_url,account,_signal,method='GET',body){
      assert.equal(account,ACCOUNT);calls.push(body?.action??method);
      if(body?.action==='prepare')current=pending;
      return {ok:true,accountId:ACCOUNT,launch:body?.action==='advance'?activation:current};
    }}})('app/dashboard/sites/siteDomainLaunchClient.ts');
  const launch=()=>client.launchSiteDomain({accountId:ACCOUNT,selection:{accountId:ACCOUNT,domain,mode:'choose'},
    publication,signal:new AbortController().signal,intent,persistIntent(value){intent=value;},onState(value){states.push(value);}});
  assert.equal((await launch()).id,pending.id);assert.deepEqual(calls,['GET','prepare']);
  activation={...live,id:randomUUID()};
  await assert.rejects(launch(),{code:'SITE_DOMAIN_RECONCILIATION_REQUIRED'});
  assert.equal(states.some(value=>value?.live),false);
  activation=live;assert.equal((await launch()).publicationId,live.publicationId);
  assert.equal(states.at(-1).live,true);assert.equal(calls.filter(action=>action==='prepare').length,1);
  current=live;assert.equal((await launch()).publicationId,live.publicationId);
  assert.equal(calls.at(-1),'GET');
});
