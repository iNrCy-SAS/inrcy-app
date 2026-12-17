import assert from 'node:assert/strict';
import test from 'node:test';
import {modules} from '../sites/static-renderer.fixture.mjs';

function fixture(){
  const calls=[],state={account:'accountA',actor:'ownerA',authenticated:true,limited:false};
  class InrAgentDailyOptionError extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
  const api=modules({'next/server':{NextResponse:{json:(value,init)=>Response.json(value,init)}},
    '@/lib/requireUser':{requireUser:async()=>state.authenticated?{activeUserId:state.account,user:{id:state.actor}}:{errorResponse:Response.json({error:'auth'},{status:401})}},
    '@/lib/rateLimit':{enforceRateLimit:async()=>state.limited?Response.json({error:'limit'},{status:429}):null},
    '@/lib/inrAgentDailyOptionBilling':{InrAgentDailyOptionError,
      readInrAgentDailyOption:async access=>{calls.push({action:'read',access});return {ok:true,accountId:access.accountId};},
      quoteInrAgentDailyOption:async(access,enabled)=>{calls.push({action:'quote',access,enabled});return {ok:true,quoteId:'quote'};},
      confirmInrAgentDailyOption:async(access,token)=>{calls.push({action:'confirm',access,token});return {ok:true};},
    }})('app/api/billing/inr-agent-daily-option/route.ts');
  const request=(value,{method='POST',origin='https://app.example.test',account='accountA',contentType='application/json',site='same-origin'}={})=>new Request('https://app.example.test/api/billing/inr-agent-daily-option',{
    method,headers:{Origin:origin,'Content-Type':contentType,'Sec-Fetch-Site':site,'X-Inrcy-Expected-Account-Id':account},
    ...(method==='POST'?{body:typeof value==='string'?value:JSON.stringify(value)}:{}),
  });return {state,calls,api,request};
}
test('daily option API authenticates active membership and pins GET/POST to expected account',async()=>{
  const {state,calls,api,request}=fixture();
  assert.equal((await api.GET(request(null,{method:'GET',account:'foreign'}))).status,409);assert.equal(calls.length,0);
  state.authenticated=false;assert.equal((await api.POST(request({action:'quote',enabled:true}))).status,401);state.authenticated=true;
  assert.equal((await api.GET(request(null,{method:'GET'}))).status,200);
  state.account='accountB';assert.equal((await api.POST(request({action:'quote',enabled:true}))).status,409);assert.equal(calls.length,1);
});
test('daily option API requires same origin, bounded JSON, exact server-controlled action shape and rate limit',async()=>{
  const {state,calls,api,request}=fixture();
  for(const options of [{origin:'https://attacker.test'},{site:'cross-site'}])assert.equal((await api.POST(request({action:'quote',enabled:true},options))).status,403);
  assert.equal((await api.POST(request({action:'quote',enabled:true},{contentType:'text/plain'}))).status,415);
  assert.equal((await api.POST(request(' '.repeat(1025)))).status,413);
  for(const value of [{action:'quote',enabled:3},{action:'quote',enabled:true,priceId:'price_attacker'},
    {action:'confirm',quoteId:'invalid'},{action:'confirm',quoteId:'11111111-1111-4111-8111-111111111111',accountId:'foreign'}])assert.equal((await api.POST(request(value))).status,400);
  state.limited=true;assert.equal((await api.POST(request({action:'quote',enabled:true}))).status,429);assert.equal(calls.length,0);
});
test('daily option API forwards only authenticated account/actor and explicit quote/confirm intentions',async()=>{
  const {calls,api,request}=fixture();const token='11111111-1111-4111-8111-111111111111';
  for(const enabled of [true,false])assert.equal((await api.POST(request({action:'quote',enabled}))).status,200);
  const response=await api.POST(request({action:'confirm',quoteId:token}));assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store, private');
  assert.deepEqual(calls,[{action:'quote',access:{accountId:'accountA',actorId:'ownerA'},enabled:true},
    {action:'quote',access:{accountId:'accountA',actorId:'ownerA'},enabled:false},{action:'confirm',access:{accountId:'accountA',actorId:'ownerA'},token}]);
});
test('a third publication requires the fresh paid server entitlement, even for an administrator',async()=>{
  const state={premium:true,paid:false,broken:false,admin:false},calls=[];
  const api=modules({'@/lib/inrAgentAdminOptionsServer':{canUseInrAgentAdminOptions:async()=>state.admin}})('lib/inrAgentPublicationOptionAccessServer.ts');
  const client={async rpc(name,args){calls.push({name,args});
    if(name==='inrcy_inr_agent_publication_plan_rights')return {data:[{can_use_high_frequency:state.premium,can_publish_without_validation:true}]};
    assert.equal(name,'inrcy_inr_agent_daily_option_rights');if(state.broken)throw Error('offline');return {data:[{can_use_three_daily:state.paid}]};}};
  const identity={accountId:'accountA',actorAuthUserId:'ownerA'};
  assert.equal((await api.resolveInrAgentPublicationOptionAccess(client,identity)).maxPublicationsPerDay,2);
  state.paid=true;assert.equal((await api.resolveInrAgentPublicationOptionAccess(client,identity)).maxPublicationsPerDay,3);
  state.broken=true;state.admin=true;assert.equal((await api.resolveInrAgentPublicationOptionAccess(client,identity)).maxPublicationsPerDay,2);
  state.broken=false;state.premium=false;state.admin=false;assert.equal((await api.resolveInrAgentPublicationOptionAccess(client,identity)).maxPublicationsPerDay,1);
  assert.ok(calls.filter(call=>call.name==='inrcy_inr_agent_daily_option_rights').every(call=>call.args.p_account_id==='accountA'));
});
