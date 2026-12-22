import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter} from 'node:events';import {Readable} from 'node:stream';import fs from 'node:fs';import path from 'node:path';
import {modules,project,ROOT,BASE,require} from './static-renderer.fixture.mjs';
const ts=require('typescript'),ACCOUNT='30000000-0000-4000-8000-000000000003',OTHER='40000000-0000-4000-8000-000000000004',SITE='10000000-0000-4000-8000-000000000001',PUB='20000000-0000-4000-8000-000000000002',KEY='50000000-0000-4000-8000-000000000005';
const URL=`https://s-native-001.inrcy.fr/direct/sites/${SITE}/current/`,access={accountId:ACCOUNT,actorId:ACCOUNT,canManageInfrastructure:true};
class AccessError extends Error{constructor(code,status=403){super(code);this.code=code;this.status=status;}}
function fixture(){const p=modules()('lib/sites/generatedProject.ts').parseGeneratedSite(project({count:3})),bundle=modules()('lib/sites/siteStaticBundle.ts').buildStaticSiteBundle({project:p,baseUrl:URL,indexable:false,siteId:SITE,publicationId:PUB,version:1}),manifest=JSON.parse(bundle.files.find(f=>f.path==='inrcy-manifest.json').content);
 const site={id:SITE,account_id:ACCOUNT,actor_id:ACCOUNT,version:1,current_publication_id:PUB,technical_url:URL};
 const publication={id:PUB,site_id:SITE,account_id:ACCOUNT,actor_id:ACCOUNT,project:p,project_hash:manifest.projectHash,version:1,expected_version:0,status:'applied',phase:'applied',manifest_hash:bundle.manifestHash,base_url:URL,indexable:false,pages:bundle.pages,receipt:{privateTransport:'never-return-this'}};
 const dto={id:PUB,siteId:SITE,idempotencyKey:KEY,projectHash:publication.project_hash,expectedVersion:0,version:1,status:'applied',phase:'applied',manifestHash:bundle.manifestHash,technicalUrl:URL,baseUrl:URL,indexable:false,pages:bundle.pages,projectSnapshot:p};
 const wire={ok:true,accountId:ACCOUNT,site:{id:SITE,accountId:ACCOUNT,provider:'ovh_static',hostId:'ovh-static-001',version:1,publicationId:PUB,technicalUrl:URL,state:'ready',publicDomain:null,publicUrl:null,domainState:'unconfigured'},publication:dto};
 return{site,publication,dto,wire,bundle,proof:verified=>({ok:true,accountId:ACCOUNT,publicVerified:verified,siteId:SITE,publicationId:PUB,projectHash:publication.project_hash,version:1,manifestHash:bundle.manifestHash,baseUrl:URL})};}
function runtime(){const f=fixture(),state={requests:[],auth:0,fresh:0,reads:0,deny:false,revoke:false,changed:false,tls:false,override:new Map(),cssMime:'text/css; charset=utf-8'};
 const https={request(options,callback){const request=new EventEmitter();request.end=()=>queueMicrotask(()=>{state.requests.push(options);assert.equal(options.method,'GET');assert.equal(options.rejectUnauthorized,true);assert.equal(options.agent,false);assert.equal(options.headers.Authorization,undefined);if(state.tls){request.emit('error',Object.assign(Error('local TLS failure'),{code:'ERR_TLS_CERT_ALTNAME_INVALID'}));return;}let key=options.path.slice(new globalThis.URL(URL).pathname.length);if(!key||key.endsWith('/'))key+='index.html';if(options.path===`/direct/assets/${SITE}/${PUB}/site.css`)key='assets/site.css';const file=f.bundle.files.find(file=>file.path===key),body=state.override.has(key)?state.override.get(key):file?.content;const incoming=Readable.from([Buffer.isBuffer(body)?body:Buffer.from(body??'not found')]);incoming.statusCode=body===undefined?404:200;incoming.headers={'content-type':key==='assets/site.css'?state.cssMime:key.endsWith('.json')?'application/json':key.endsWith('.html')?'text/html':key.endsWith('.xml')?'application/xml':'text/plain'};callback(incoming);});return request;}};
 const load=modules({'@/lib/sites/access':{siteJson:(value,status=200)=>Response.json(value,{status}),siteError:error=>Response.json({ok:false,code:error.code??'SITE_UNAVAILABLE'},{status:error.status??503})},'./creationAccess':{requireSiteCreationAccess:async()=>{state.auth++;if(state.deny)throw new AccessError('SITE_ACCESS_DENIED');return access;},requireSiteCreationRecoveryAccess:async()=>{state.fresh++;if(state.revoke)throw new AccessError('SITE_ACCESS_DENIED');return access;}},'./siteStaticStore':{staticHttpsUrl:value=>typeof value==='string'&&value.startsWith('https://'),readStaticState:async()=>{state.reads++;return{site:f.site,publication:state.changed&&state.reads>1?{...f.publication,manifest_hash:'f'.repeat(64)}:f.publication};}},'node:https':https,'@/lib/mailNetworkTarget':{resolveMailNetworkTarget:async hostname=>({hostname,address:'5.135.23.164',family:4})}});
 return{...f,state,load,verify:signal=>load('lib/sites/siteStaticAvailability.ts').verifyStaticSiteAvailability(new Request(`https://app.example.test/api/sites/direct/verify?publicationId=${PUB}`,{signal}))};}
test('public proof audits real manifest, HTML, SEO and immutable CSS; only the safe exact tuple is returned',async()=>{const f=runtime(),result=await f.verify();assert.deepEqual(result,f.proof(true));assert.equal(f.state.auth,1);assert.equal(f.state.fresh,1);assert.equal(f.state.reads,2);assert.equal(f.state.requests.length,7);assert.ok(f.state.requests.some(r=>r.path===`/direct/assets/${SITE}/${PUB}/site.css`&&r.headers.Accept==='text/css'));assert.doesNotMatch(JSON.stringify(result),/privateTransport|never-return|projectSnapshot|receipt|lease|fence/u);});
test('the real GET route returns only safe proof and refuses revoked access before any public request',async()=>{const f=runtime(),route=f.load('app/api/sites/direct/verify/route.ts'),request=()=>new Request(`https://app.example.test/api/sites/direct/verify?publicationId=${PUB}`);assert.equal(route.POST,undefined);const result=await route.GET(request());assert.equal(result.status,200);assert.deepEqual(await result.json(),f.proof(true));f.state.requests.length=0;f.state.deny=true;const denied=await route.GET(request());assert.equal(denied.status,403);assert.deepEqual(await denied.json(),{ok:false,code:'SITE_ACCESS_DENIED'});assert.equal(f.state.requests.length,0);});
test('applied filesystem with old HTML, wrong CSS, invalid CSS MIME or TLS is pending rather than ready',async()=>{for(const configure of[f=>f.state.override.set('index.html','old html'),f=>f.state.override.set('assets/site.css','old css'),f=>f.state.cssMime='text/html',f=>f.state.tls=true]){const f=runtime();configure(f);assert.equal((await f.verify()).publicVerified,false);assert.equal(f.state.fresh,1);}});
test('fresh authorization precedes audit and revocation or a changed current tuple cannot return a proof',async()=>{const denied=runtime();denied.state.deny=true;await assert.rejects(denied.verify(),e=>e.code==='SITE_ACCESS_DENIED');assert.equal(denied.state.requests.length,0);assert.equal(denied.state.reads,0);const foreign=runtime();foreign.site.account_id=OTHER;await assert.rejects(foreign.verify(),e=>e.code==='SITE_STATIC_CONFLICT');assert.equal(foreign.state.requests.length,0);const revoked=runtime();revoked.state.revoke=true;await assert.rejects(revoked.verify(),e=>e.code==='SITE_ACCESS_DENIED');const changed=runtime();changed.state.changed=true;await assert.rejects(changed.verify(),e=>e.code==='SITE_STATIC_CONFLICT');});
test('verify query accepts one publication UUID only and cannot select a forged URL or non-current publication',async()=>{for(const query of[`publicationId=${PUB}&publicationId=${PUB}`,`publicationId=${PUB}&baseUrl=https://evil.example/`,'publicationId=bad','']){const f=runtime();await assert.rejects(f.load('lib/sites/siteStaticAvailability.ts').verifyStaticSiteAvailability(new Request('https://app.example.test/api/sites/direct/verify?'+query)),e=>e.code==='SITE_STATIC_INVALID_REQUEST');assert.equal(f.state.requests.length,0);}const f=runtime();f.site.current_publication_id=OTHER;await assert.rejects(f.verify(),e=>e.code==='SITE_STATIC_CONFLICT');assert.equal(f.state.requests.length,0);});
test('cancelled authorization ignores its late read and never starts an audit or metadata lookup',async()=>{const f=runtime(),controller=new AbortController();let resolve;const promise=f.load('lib/sites/siteStaticAvailability.ts').verifyStaticSiteAvailability(new Request(`https://app.example.test/api/sites/direct/verify?publicationId=${PUB}`,{signal:controller.signal}),{access:()=>new Promise(done=>{resolve=done;}),fresh:async()=>access,read:async()=>assert.fail('NO_READ_AFTER_ABORT'),audit:async()=>assert.fail('NO_AUDIT_AFTER_ABORT')});await new Promise(setImmediate);controller.abort();await assert.rejects(promise,e=>e.code==='SITE_STATIC_UNAVAILABLE');resolve(access);await new Promise(setImmediate);assert.equal(f.state.requests.length,0);});
test('the CSS transport keeps exact UTF-8 bytes and rejects non-CSS and malformed UTF-8',async()=>{const f=runtime(),remote=f.load('lib/sites/remoteHttp.ts'),url=`https://s-native-001.inrcy.fr/direct/assets/${SITE}/${PUB}/site.css`,text='/* accent é */\nbody{color:red}\n';f.state.override.set('assets/site.css',text);assert.equal((await remote.requestPublicHttpsCssText(url)).text,text);f.state.cssMime='text/plain';await assert.rejects(remote.requestPublicHttpsCssText(url),e=>e.code==='REMOTE_RESPONSE_INVALID');f.state.cssMime='text/css';f.state.override.set('assets/site.css',Buffer.from([0xc3,0x28]));await assert.rejects(remote.requestPublicHttpsCssText(url),e=>e.code==='REMOTE_RESPONSE_INVALID');});
async function fetched(handler,work){const old=globalThis.fetch,calls=[];globalThis.fetch=async(url,init)=>{calls.push({url:String(url),method:init.method});return Response.json(await handler(String(url),init));};try{return await work(calls);}finally{globalThis.fetch=old;}}
test('the actual client waits through stale public responses and emits ready only after proof, with zero POSTs',async()=>{const f=fixture(),client=modules()('app/dashboard/sites/siteDirectClient.ts'),events=[];let checks=0;await fetched((url,init)=>{assert.equal(init.method,'GET');if(url.startsWith('/api/sites/direct/verify?'))return f.proof(++checks>=3);return f.wire;},async calls=>{const result=await client.launchDirectSite({accountId:ACCOUNT,project:f.publication.project,signal:AbortSignal.timeout(2000),persistIntent:()=>{},onStage:stage=>events.push({stage,checks}),waitForPublicVerification:async()=>{}});assert.equal(result.publication.id,PUB);assert.equal(checks,3);assert.ok(events.some(e=>e.stage==='queued'&&e.checks<3));assert.deepEqual(events.filter(e=>e.stage==='ready'),[{stage:'ready',checks:3}]);assert.ok(calls.every(c=>c.method==='GET'));});});
test('a wrong manifest tuple, bounded pending outcome or cancellation cannot become public readiness',async()=>{const f=fixture(),client=modules()('app/dashboard/sites/siteDirectAvailabilityClient.ts');await fetched(()=>({...f.proof(true),manifestHash:'f'.repeat(64)}),()=>assert.rejects(client.readDirectPublicAvailability(ACCOUNT,f.dto,new AbortController().signal),e=>e.code==='SITE_INVALID_RESPONSE'));await fetched(()=>f.proof(false),async calls=>{await assert.rejects(client.waitForDirectPublicAvailability({accountId:ACCOUNT,publication:f.dto,signal:new AbortController().signal,maxAttempts:2,wait:async()=>{}}),e=>e.code==='SITE_STATIC_RECONCILIATION_REQUIRED');assert.equal(calls.length,2);});const stop=new AbortController();await fetched(()=>f.proof(false),async calls=>{await assert.rejects(client.waitForDirectPublicAvailability({accountId:ACCOUNT,publication:f.dto,signal:stop.signal,wait:async()=>stop.abort()}));assert.equal(calls.length,1);});});
test('publication availability and navigation cancellation support older AbortSignal implementations',async()=>{
 const f=fixture(),client=modules()('app/dashboard/sites/siteDirectAvailabilityClient.ts');
 const descriptors=['any','timeout'].map(name=>[name,Object.getOwnPropertyDescriptor(AbortSignal,name)]);
 for(const[name]of descriptors)Object.defineProperty(AbortSignal,name,{configurable:true,value:undefined});
 try{
  await fetched(()=>f.proof(true),async calls=>{
   const result=await client.waitForDirectPublicAvailability({accountId:ACCOUNT,publication:f.dto,signal:new AbortController().signal});
   assert.equal(result.publicVerified,true);assert.equal(calls.length,1);
  });
  const stop=new AbortController();
  await fetched(()=>f.proof(false),async calls=>{
   await assert.rejects(client.waitForDirectPublicAvailability({accountId:ACCOUNT,publication:f.dto,signal:stop.signal,wait:async()=>stop.abort()}));
   assert.equal(calls.length,1);
  });
 }finally{for(const[name,descriptor]of descriptors){if(descriptor)Object.defineProperty(AbortSignal,name,descriptor);else Reflect.deleteProperty(AbortSignal,name);}}
});
function effectScope(name,scope){const file=[ROOT,BASE].map(root=>path.join(root,'app/dashboard/sites/'+name)).find(fs.existsSync),source=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let selected;function visit(n){if(ts.isCallExpression(n)&&n.expression.getText(ast)==='useEffect'&&n.arguments[0]?.getText(ast).includes('waitForDirectPublicAvailability('))selected=n.arguments[0];ts.forEachChild(n,visit);}visit(ast);assert.ok(selected);return new Function(...Object.keys(scope),ts.transpileModule('const selected='+selected.getText(ast),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText+'return selected;')(...Object.values(scope));}
function previewEffect(f,probe,canManageDomains=true,failDomains=false){
  const events=[],checks=[];
  let domainReads=0;
  const links={domain:{live:true},allowed:true};
  const scope={
    restoredPreview:{current:null},openingReads:{current:null},canManageDomains,scopeReady:true,active:true,
    publicationProject:f.publication.project,cacheKey:'account-scope',scopeRef:{current:'account-scope'},
    alive:{current:true},domainReadSequence:{current:0},accountId:ACCOUNT,
    setPublicationMatchesPreview:v=>events.push(['match',v]),
    setPublishedRecovery:value=>assert.equal(value,null,'the matching local project needs no recovery prompt'),
    setMatchedDomainProject:()=>{},setVerifiedDomain:v=>events.push(['domain',v]),setTechnicalUrl:v=>events.push(['url',v]),
    setPublicationRead:next=>checks.push(next?.state??null),setDomainLaunch:value=>links.domain=value,setDomainLaunchAllowed:value=>links.allowed=value,
    readSiteDomainLaunchState:async()=>{domainReads++;if(failDomains)throw Error('offline');return {launch:null,launchAllowed:true};},
    readDirectSiteState:async()=>f.wire,waitForDirectPublicAvailability:probe,
    directProjectHash:async()=>f.publication.project_hash,siteDomainMatchesProject:async()=>false,
  };
  const cleanup=effectScope('SiteQuickCreate.tsx',scope)();
  return {events,checks,domainReads,links,cleanup};
}
test('the actual initial QuickCreate effect exposes no ready URL until its exact public proof succeeds',async()=>{
  const f=fixture(),proof=Promise.withResolvers();
  const {events,checks,cleanup,domainReads}=previewEffect(f,()=>proof.promise);
  assert.equal(domainReads,1);
  await new Promise(setImmediate);
  assert.deepEqual(events,[['match',false],['url',null],['domain',null]]);
  assert.deepEqual(checks,[null]);
  proof.resolve(f.proof(true));
  await new Promise(setImmediate);
  assert.ok(events.some(e=>e[0]==='domain'&&e[1]===null),'the unconfigured domain stays unverified');
  assert.ok(events.some(e=>e[0]==='url'&&e[1]===URL));
  assert.ok(events.some(e=>e[0]==='match'&&e[1]===true));
  assert.deepEqual(checks,[null,'checked']);
  cleanup();
});
test('an aborted or failed public proof never claims draft or live status and a non-manager never reads domains',async()=>{
  const f=fixture();
  for(const cancelled of [false,true]){
    const proof=Promise.withResolvers();
    const {events,checks,cleanup,domainReads}=previewEffect(f,()=>proof.promise,false);
    await new Promise(setImmediate);
    assert.equal(domainReads,0);
    if(cancelled){cleanup();proof.resolve(f.proof(true));}
    else proof.reject(Error('offline'));
    await new Promise(setImmediate);
    assert.deepEqual(events,[['match',false],['url',null],['domain',null]]);
    assert.deepEqual(checks,cancelled?[null]:[null,'unavailable']);
    cleanup();
  }
});
test('a failed domain read drops the old live link when the direct site has no configured domain',async()=>{
  const f=fixture();
  const {events,checks,links,cleanup}=previewEffect(f,async()=>f.proof(true),true,true);
  await new Promise(setImmediate);
  assert.deepEqual(checks,[null,'checked']);
  assert.deepEqual(links,{domain:null,allowed:false});
  assert.deepEqual(events.filter(([name])=>name==='domain').at(-1),['domain',null]);
  assert.deepEqual(events.filter(([name])=>name==='url').at(-1),['url',URL]);
  cleanup();
});
