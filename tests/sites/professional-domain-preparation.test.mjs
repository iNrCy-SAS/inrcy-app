import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const ACTOR = randomUUID(), OTHER = randomUUID();
const flags = ['INRCY_SITE_RELEASE_AUDIENCE','INRCY_SITE_PREMIUM_ENABLED','INRCY_SITE_PREMIUM_CREATION_ENABLED',
  'INRCY_SITE_PREMIUM_PUBLICATION_ENABLED','INRCY_SITE_PREMIUM_DOMAINS_ENABLED','INRCY_SITE_PREMIUM_REGISTRATION_ENABLED'];
const original = new Map(flags.map(key=>[key,process.env[key]]));
test.afterEach(()=>{for(const [key,value] of original){if(value===undefined)delete process.env[key];else process.env[key]=value;}});

function fixture(extra={}){
  process.env.INRCY_SITE_RELEASE_AUDIENCE='professional';
  process.env.INRCY_SITE_PREMIUM_ENABLED='true';process.env.INRCY_SITE_PREMIUM_CREATION_ENABLED='true';
  const state={account:ACCOUNT,ready:true,active:true,member:true,limited:false,rate:[],rpc:[],provider:[],afterOffers:null};
  const database={from(table){assert.equal(table,'inrcy_account_members');const filters=[];
    const query={select:()=>query,eq(key,value){filters.push([key,value]);return query;},limit:()=>query,abortSignal(signal){signal.throwIfAborted();return query;},
      then(resolve,reject){const rows=state.member?[{account_id:ACCOUNT,auth_user_id:ACTOR,role:'owner',is_default:true}]:[];
        return Promise.resolve({data:rows.filter(row=>filters.every(([key,value])=>row[key]===value)),error:null}).then(resolve,reject);}};return query;},
    rpc(name,args){state.rpc.push({name,args});assert.equal(args.p_account_id,state.account);assert.equal(args.p_actor_id,ACTOR);
      return{async abortSignal(signal){signal.throwIfAborted();
        if(name==='inrcy_pro_site_creation_ready')return{data:state.ready,error:null};
        if(name==='inrcy_site_workspace_path')return{data:{ok:true,accountId:state.account,path:state.path,revision:1},error:null};
        if(name==='inrcy_site_workspace_generation_window')return{data:{accountId:state.account,available:true,pending:false,nextEligibleAt:null},error:null};
        if(name==='inrcy_site_workspace_edit_window')return{data:{accountId:state.account,limit:50,remaining:50,resetsAt:null},error:null};
        assert.fail('Unexpected write or paid operation: '+name);}};}};
  class UnusedError extends Error{}
  const load=modules({
    '@/lib/multicompte/server':{getCurrentInrcyAccountScope:async()=>({user:{id:ACTOR},scope:{activeAccount:{id:state.account}}})},
    '@/lib/supabaseAdmin':{supabaseAdmin:database},
    '@/lib/accountBillingSubscriptionServer':{getApprovedAccountSubscription:async()=>({plan:'premium',status:state.active?'active':'canceled'})},
    '@/lib/rateLimit':{enforceRateLimit:async input=>{state.rate.push(input);return state.limited?Response.json({ok:false},{status:429}):null;}},
    'next/server':{NextResponse:{json:Response.json}},'./poolContracts':{WordPressPoolError:UnusedError},
    './publishingContracts':{SitePublishError:UnusedError},'./wordpress':{WordPressConnectorError:UnusedError},
    ...extra,
  });
  const request=(body={domains:['atelier-preparation.fr']},route='/api/sites/domains/lookup',overrides={})=>new Request('https://app.example'+route,{method:'POST',
    headers:{origin:'https://app.example','content-type':'application/json','X-Inrcy-Account-Id':ACCOUNT,...overrides},body:JSON.stringify(body)});
  const config={endpoint:'ovh-eu',applicationKey:'test-app-'+randomUUID(),applicationSecret:'test-secret',consumerKey:'test-consumer'};
  const now=Date.now(),cart=randomUUID();
  const options={configuration:config,now:()=>now,fetcher:async(input,init)=>{
    const url=new URL(input);state.provider.push({url,init});assert.equal(url.origin,'https://api.eu.ovhcloud.com');
    assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');
    if(url.pathname==='/1.0/order/cart'){
      assert.equal(init.method,'POST');assert.equal(init.headers['X-Ovh-Consumer'],undefined);
      const body=JSON.parse(init.body);assert.deepEqual(Object.keys(body).sort(),['description','expire','ovhSubsidiary']);
      return Response.json({cartId:cart,items:[],expire:new Date(now+15*60_000).toISOString()});
    }
    assert.equal(init.method,'GET');
    if(url.pathname==='/1.0/auth/time')return Response.json(Math.floor(now/1000));
    assert.equal(url.pathname,`/1.0/order/cart/${cart}/domain`);assert.equal(url.searchParams.get('domain'),'atelier-preparation.fr');
    assert.equal(init.headers['X-Ovh-Consumer'],'test-consumer');
    await state.afterOffers?.();
    return Response.json([{action:'create',orderable:true,pricingMode:'default',phase:'ga'}]);
  }};
  return{state,load,request,options,availability:load('lib/sites/domainAvailability.ts')};
}

test('Premium can prepare, generate and select funded photos only while creation access is active', async () => {
  const {state,load,request}=fixture();
  const {requireSiteCreationAccess}=load('lib/sites/creationAccess.ts');
  const photo=(headers={})=>requireSiteCreationAccess(request({},'/api/sites/images/generate',headers));
  for (const route of ['/api/sites/images/prepare','/api/sites/images/generate','/api/sites/images']) {
    assert.deepEqual(await requireSiteCreationAccess(request({},route)),{accountId:ACCOUNT,actorId:ACTOR,canManageInfrastructure:false});
  }
  await assert.rejects(photo({'X-Inrcy-Account-Id':OTHER}),{code:'SITE_ACCOUNT_CHANGED'});
  await assert.rejects(requireSiteCreationAccess(request({},'/api/sites/images/generate/other')),{code:'SITE_ACCESS_DENIED'});
  for (const field of ['member','active','ready']) {
    state[field]=false;
    await assert.rejects(photo(),{code:'SITE_ACCESS_DENIED'});
    state[field]=true;
  }
  delete process.env.INRCY_SITE_PREMIUM_CREATION_ENABLED;
  await assert.rejects(photo(),{code:'SITE_ACCESS_DENIED'});
  assert.ok(state.rpc.every(call=>call.name==='inrcy_pro_site_creation_ready'));
});

test('the existing mutation guard distinguishes pre-admission refusals from lost generation responses',async()=>{
  const {state,load,request}=fixture();
  const {requireSiteMutation}=load('lib/sites/access.ts');
  const access={accountId:ACCOUNT,actorId:ACTOR,canManageInfrastructure:false};
  for(const path of ['/api/sites/generate','/api/sites/refine']){
    await requireSiteMutation(request({},path),access);
    assert.deepEqual(state.rate.at(-1),{name:'site_connection_mutation',identifier:ACTOR+':'+ACCOUNT,
      limit:8,window:'1 m',fallbackLimit:4,code:'SITE_GENERATION_RATE_LIMITED'});
  }
});

test('Premium can verify and retain preparation only; all domain infrastructure, AI suggestion and ordering endpoints remain denied',async()=>{
  const {state,load,request,options,availability}=fixture();
  const access=await load('lib/sites/creationAccess.ts').readSiteCreationAccessState(request({},'/api/sites/creation-access'));
  assert.equal(access.canSelectDomain,true);assert.equal(access.canManageDomains,false);
  const result=await availability.readSiteDomainAvailability(request(),options);
  assert.equal(result.accountId,ACCOUNT);assert.equal(result.registrationAllowed,false);
  assert.equal(result.results[0].status,'available');assert.equal(result.results[0].registrationAllowed,false);
  assert.equal(state.provider.length,3);assert.equal(state.rate.length,1);
  assert.equal(state.rate[0].identifier,`${ACTOR}:${ACCOUNT}`);assert.equal(state.rate[0].limit,8);assert.equal(state.rate[0].fallbackLimit,4);
  assert.ok(state.rpc.every(v=>['inrcy_pro_site_creation_ready','inrcy_site_workspace_generation_window','inrcy_site_workspace_edit_window'].includes(v.name)));
  const client=load('app/dashboard/sites/domainSelectionClient.ts');
  const retained=client.parseStoredDomainSelection({version:1,accountId:ACCOUNT,mode:'existing',domain:'owned-example.fr',asciiDomain:'owned-example.fr',
    selectedAt:new Date().toISOString(),ownership:'unverified',availability:result.results[0],registrationAllowed:false},ACCOUNT);
  assert.equal(retained.ownership,'unverified');assert.equal(retained.registrationAllowed,false);assert.equal(retained.availability,null);
  assert.equal(client.parseStoredDomainSelection({...retained,accountId:OTHER},ACCOUNT),null);
  for(const path of ['/api/sites/domains/suggest','/api/sites/direct/domains','/api/sites/direct/domains/registration','/api/sites/domains/launch','/api/sites/ovh','/api/sites/pool']){
    await assert.rejects(load('lib/sites/access.ts').requireSiteAccess(request({},path)),{code:'SITE_ACCESS_DENIED'});
  }
  assert.equal(state.provider.length,3);
});

test('order tracking still requires domain access and active Premium membership while new purchases are paused',async()=>{
  const {state,load,request}=fixture();
  process.env.INRCY_SITE_PREMIUM_PUBLICATION_ENABLED='true';
  process.env.INRCY_SITE_PREMIUM_DOMAINS_ENABLED='true';
  process.env.INRCY_SITE_PREMIUM_REGISTRATION_ENABLED='false';
  const track=()=>load('lib/sites/access.ts').requireSiteAccess(request({action:'refresh'},'/api/sites/direct/domains/registration'));
  assert.equal((await track()).accountId,ACCOUNT);
  state.member=false;
  await assert.rejects(track(),{code:'SITE_ACCESS_DENIED'});
  state.member=true;process.env.INRCY_SITE_PREMIUM_DOMAINS_ENABLED='false';
  await assert.rejects(track(),{code:'SITE_ACCESS_DENIED'});
  assert.equal(state.provider.length,0);
});

test('only the Premium owner on the creation path gets AI domain ideas, with all purchase checks enabled',async()=>{
  let owner=true, configured=true;
  const {state,load,request}=fixture({
    './siteAdminDatabase':{siteAdminDatabase:{rpc(name,args){
      assert.equal(name,'site_domain_owner_ready');assert.deepEqual(args,{p_account_id:ACCOUNT,p_actor_id:ACTOR});
      return {async abortSignal(){return {data:owner,error:null};}};
    }}},
    './domainRegistrationOperator':{readDomainOperator:()=>configured?{}:null},
    './domainRegistrationPolicy':{readDomainRegistrationPolicy:()=>({version:2})},
    './domainRegistrarClient':{createDomainRegistrarClient:()=>({})},
  });
  state.path='create';
  for(const key of flags.slice(3))process.env[key]='true';
  const ideas=()=>load('lib/sites/creationAccess.ts').requireSiteCreationAccess(request({},'/api/sites/domains/suggest'));
  assert.deepEqual(await ideas(),{accountId:ACCOUNT,actorId:ACTOR,canManageInfrastructure:false});
  for(const key of flags){
    const active=process.env[key];process.env[key]='false';
    await assert.rejects(ideas(),{code:'SITE_ACCESS_DENIED'},key);
    process.env[key]=active;
  }
  owner=false;await assert.rejects(ideas(),{code:'SITE_ACCESS_DENIED'});
  owner=true;configured=false;await assert.rejects(ideas(),{code:'SITE_ACCESS_DENIED'});
  configured=true;state.path='connect';await assert.rejects(ideas(),{code:'SITE_WORKSPACE_PATH_CONFLICT'});
  state.path='create';state.ready=false;await assert.rejects(ideas(),{code:'SITE_ACCESS_DENIED'});
  assert.equal(state.provider.length,0);
});

test('rollout, creation schema readiness, membership, subscription, account and origin are checked before any provider I/O',async()=>{
  for(const deny of [state=>{state.ready=false;},state=>{state.member=false;},state=>{state.active=false;},()=>{delete process.env.INRCY_SITE_PREMIUM_CREATION_ENABLED;},()=>{delete process.env.INRCY_SITE_RELEASE_AUDIENCE;}]){
    const {state,availability,request,options}=fixture();deny(state);
    await assert.rejects(availability.readSiteDomainAvailability(request(),options),{code:'SITE_ACCESS_DENIED'});assert.equal(state.provider.length,0);
  }
  const {state,availability,request,options}=fixture();
  await assert.rejects(availability.readSiteDomainAvailability(request(undefined,undefined,{'X-Inrcy-Account-Id':OTHER}),options),{code:'SITE_ACCOUNT_CHANGED'});
  await assert.rejects(availability.readSiteDomainAvailability(request(undefined,undefined,{origin:'https://foreign.example'}),options),{code:'SITE_ORIGIN_REJECTED'});
  state.limited=true;assert.equal((await availability.readSiteDomainAvailability(request(),options)).status,429);assert.equal(state.provider.length,0);
});

test('malformed, over-budget or injected preparation never reaches the provider; uncertain provider evidence stays unknown',async()=>{
  for(const body of [{domains:[]},{domains:Array(6).fill('atelier.fr')},{domains:['https://atelier.fr/']},{domains:['localhost']},{domains:['127.0.0.1']},{domains:['atelier.fr'],action:'buy'},{domains:['atelier.fr'],registrationAllowed:true}]){
    const {state,availability,request,options}=fixture();
    await assert.rejects(availability.readSiteDomainAvailability(request(body),options),{code:'SITE_INVALID_REQUEST'});assert.equal(state.provider.length,0);
  }
  const {availability,request,options}=fixture();
  const result=await availability.readSiteDomainAvailability(request(),{...options,fetcher:async()=>new Response(null,{status:503})});
  assert.equal(result.results[0].status,'unknown');assert.equal(result.results[0].registrationAllowed,false);
});

test('a standard .fr creation remains available beside a disabled transfer, never beside an active or ambiguous transfer',()=>{
  const {availability}=fixture(),now=Date.now();
  const domain={domain:'atelier-preparation.fr',asciiDomain:'atelier-preparation.fr'};
  const create={action:'create',orderable:true,pricingMode:'create-default',phase:'ga'};
  const disabled={action:'transfer',orderable:false,pricingMode:'transfer-default',phase:'ga'};
  const active={...disabled,orderable:true};
  const interpret=offers=>availability.interpretDomainRegistrarOffers(offers,domain,now);
  for(const offers of [[create],[create,disabled],[disabled,create]]){
    const result=interpret(offers);
    assert.equal(result.status,'available');assert.equal(result.reason,'registrable');
    assert.equal(result.evidence,'registrar_offer');assert.equal(result.registrationAllowed,false);
  }
  for(const offers of [[create,active],[create,disabled,active],[active,disabled,create],[create,{...active,orderable:null}]]){
    const result=interpret(offers);
    assert.equal(result.status,'unknown');assert.equal(result.evidence,null);
  }
  assert.equal(interpret([active]).status,'unavailable');
  assert.equal(interpret([{...create,orderable:false}]).status,'unknown');
});

test('only the fixed offer GET uses the registrar identity, never an injected transport, a mutation or a retry',async t=>{
  const {availability,request,options}=fixture();
  const env={OVH_REGISTRAR_ENDPOINT:'ovh-eu',OVH_REGISTRAR_APPLICATION_KEY:'offers-'+randomUUID(),
    OVH_REGISTRAR_APPLICATION_SECRET:'secret-'+randomUUID(),OVH_REGISTRAR_CONSUMER_KEY:'consumer-'+randomUUID(),
    OVH_ENDPOINT:'ovh-eu',OVH_APPLICATION_KEY:'stock',OVH_APPLICATION_SECRET:'stock-secret',OVH_CONSUMER_KEY:'stock-consumer'};
  const saved=new Map(Object.keys(env).map(key=>[key,process.env[key]]));
  t.after(()=>{for(const [key,value] of saved){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
  Object.assign(process.env,env);
  const calls=[],cart=randomUUID();
  t.mock.method(console,'warn',()=>{});
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    calls.push([url,init]);
    if(url.endsWith('/order/cart'))return Response.json({cartId:cart,items:[],expire:new Date(Date.now()+900000).toISOString()});
    if(url.endsWith('/auth/time'))return Response.json(Math.floor(Date.now()/1000));
    if(url.endsWith('already.fr'))return new Response(null,{status:403});
    return Response.json([{action:'create',orderable:true,pricingMode:'create-default',phase:'ga'}]);
  });
  const lookup=(payload,transport)=>availability.readSiteDomainAvailability(request(payload),transport);
  const protectedResult=await lookup(undefined,{fetcher:options.fetcher});
  assert.equal(protectedResult.results[0].status,'unknown');
  delete process.env.OVH_REGISTRAR_CONSUMER_KEY;
  assert.equal((await lookup()).results[0].status,'unknown');
  assert.equal(calls.length,0);
  Object.assign(process.env,env);
  const result=await lookup();
  assert.equal(result.results[0].status,'available');
  assert.equal(result.results[0].registrationAllowed,false);
  assert.equal((await lookup({domains:['already.fr']})).results[0].status,'unknown');
  assert.equal(calls.length,5);
  const root='https://api.eu.ovhcloud.com/1.0';
  assert.deepEqual(calls.map(([url,init])=>[url,init.method]),[
    [root+'/order/cart','POST'],[root+'/auth/time','GET'],
    [root+'/order/cart/'+cart+'/domain?domain=atelier-preparation.fr','GET'],[root+'/auth/time','GET'],
    [root+'/order/cart/'+cart+'/domain?domain=already.fr','GET']]);
  for(const [,init] of calls.filter(([url])=>!url.includes('/domain?')))assert.equal(Object.keys(init.headers).some(key=>key.toLowerCase().startsWith('x-ovh-')),false);
  for(const [,init] of calls.filter(([url])=>url.includes('/domain?'))){
    assert.equal(init.headers['X-Ovh-Application'],env.OVH_REGISTRAR_APPLICATION_KEY);
    assert.equal(init.headers['X-Ovh-Consumer'],env.OVH_REGISTRAR_CONSUMER_KEY);
    assert.equal(init.redirect,'error');assert.equal(init.body,undefined);
  }
  for(const privateValue of [cart,env.OVH_REGISTRAR_APPLICATION_KEY,env.OVH_REGISTRAR_APPLICATION_SECRET,env.OVH_REGISTRAR_CONSUMER_KEY])assert.ok(!JSON.stringify(result).includes(privateValue));
});

test('availability diagnostics expose only a fixed step, cause, HTTP status and configuration flag on failures',async t=>{
  const {availability,options}=fixture();
  const logged=[];
  t.mock.method(console,'warn',(...args)=>logged.push(args));
  const domain={domain:'atelier-preparation.fr',asciiDomain:'atelier-preparation.fr'};
  const second={domain:'autre-atelier.fr',asciiDomain:'autre-atelier.fr'};
  const secret='secret '+domain.asciiDomain+' '+randomUUID();
  const create={action:'create',orderable:true,pricingMode:'create-default',phase:'ga'};
  const transfer={action:'transfer',orderable:true,pricingMode:'transfer-default',phase:'ga'};
  const check=async(step,reply,expectedCode,status,reason='provider_unavailable',domains=[domain])=>{
    logged.length=0;
    const configuration={...options.configuration,applicationKey:step==='configuration'?'':randomUUID()};
    const runtime={...options,configuration,fetcher:async(url,init)=>{
      const path=new URL(url).pathname;
      const phase=path.endsWith('/cart')?'cart':path.endsWith('/time')?'time':'offers';
      return phase===step?reply():options.fetcher(url,init);
    }};
    const results=await availability.lookupSiteDomains(domains,runtime);
    assert.ok(results.every(item=>item.status==='unknown'&&item.reason===reason&&item.registrationAllowed===false));
    assert.equal(logged.length,1);assert.equal(logged[0].length,1);
    assert.deepEqual(JSON.parse(logged[0][0]),{event:'site_domain_availability_failure',step,status,code:expectedCode,configured:step!=='configuration'});
    if(step!=='configuration'){
      assert.deepEqual(await availability.lookupSiteDomains(domains,runtime),results);
      assert.equal(logged.length,1,'returning a cached failure must not create another diagnostic');
    }
  };
  await check('configuration',()=>assert.fail('provider called'),'configuration',null);
  await check('cart',()=>new Response(secret,{status:403}),'http',403,'provider_unavailable',[domain,second]);
  await check('cart',()=>Response.json({cartId:randomUUID(),items:[],expire:'expired'}),'cart_expiry',200);
  await check('time',()=>Response.json(secret),'invalid_timestamp',200);
  await check('offers',()=>new Response(secret,{status:404}),'http',404,'unsupported');
  await check('offers',()=>new Response(secret,{status:403}),'http',403);
  await check('time',()=>Response.json(Math.floor(options.now()/1000)-300),'invalid_timestamp',200);
  await check('offers',()=>new Response(secret),'invalid_json',200);
  await check('offers',()=>new Response(secret.repeat(1500)),'oversize',200);
  await check('offers',()=>{throw new Error(secret);},'network',null);
  await check('offers',()=>Response.json([]),'no_offers',200,'unsupported');
  await check('offers',()=>Response.json([create,transfer]),'conflicting_offers',200);
  await check('offers',()=>Response.json([{...create,orderable:false}]),'not_orderable',200,'not_orderable');
  await check('offers',()=>Response.json([{message:secret}]),'unknown_offer',200);
  logged.length=0;
  for(const [offer,status] of [[create,'available'],[transfer,'unavailable']]){
    const result=await availability.lookupSiteDomains([domain],{...options,configuration:{...options.configuration,applicationKey:randomUUID()},
      fetcher:(url,init)=>url.includes('/domain?')?Promise.resolve(Response.json([offer])):options.fetcher(url,init)});
    assert.equal(result[0].status,status);
  }
  assert.deepEqual(logged,[],'ordinary available and taken results should remain silent');
});

test('revocation or changing establishment while registrar evidence is pending never discloses a previous account result',async()=>{
  for(const change of [state=>{state.ready=false;},state=>{state.account=OTHER;}]){
    const {state,availability,request,options}=fixture();state.afterOffers=()=>change(state);
    await assert.rejects(availability.readSiteDomainAvailability(request(),options),error=>['SITE_ACCESS_DENIED','SITE_ACCOUNT_CHANGED'].includes(error.code));
    assert.equal(state.provider.length,3);
  }
});
