/* Production orchestrator, SSL client, publisher/store, renderer and SQL. Only
 * account access, DNS, HTTP provider and authenticated host transport are local boundaries. */
import test,{before,after,beforeEach} from 'node:test';import{fileURLToPath}from'node:url';import assert from 'node:assert/strict';
import { modules as clientModules, RequestError } from './page-selection.fixture.mjs';
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {createHash,randomUUID}from'node:crypto';import{EventEmitter}from'node:events';import{Readable}from'node:stream';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT,DOMAIN=BASE,BACKEND=BASE;
const require=createRequire(path.join(BASE,'package.json')),{PGlite}=require('@electric-sql/pglite'),ts=require('typescript'),db=new PGlite(),ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',H=x=>createHash('sha256').update(x).digest('hex');
const pslRequire=require;
const one=async(s,a=[])=>(await db.query(s,a)).rows[0];
const call=(name,args=[])=>db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');return(await tx.query('SELECT site_admin_pilot.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS result',args)).rows[0].result;});
let state,load,domains,publishing,site,initial;
before(async()=>{await db.exec(`CREATE ROLE anon NOLOGIN;CREATE ROLE authenticated NOLOGIN;CREATE ROLE service_role NOLOGIN BYPASSRLS;CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY);CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean);CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text);CREATE TABLE public.subscriptions(user_id uuid PRIMARY KEY,plan text,status text,start_date date,end_date date);CREATE TABLE public.inrcy_account_subscriptions(account_id uuid,auth_user_id uuid,plan text,status text,start_date date,end_date date);GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated;GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.profiles,public.subscriptions,public.inrcy_account_subscriptions TO service_role;`);
 for(const name of fs.readdirSync(path.join(BASE,'supabase/migrations')).filter(n=>n>='20261209185947'&&n<='20261210130020_site_admin_technical_tls_refresh_ahead.sql').sort())await db.exec(fs.readFileSync(path.join(BASE,'supabase/migrations',name),'utf8'));
 await db.exec(fs.readFileSync(path.join(BACKEND,'supabase/migrations',fs.readdirSync(path.join(BACKEND,'supabase/migrations')).filter(n=>n.endsWith('_site_admin_static_site_publications.sql')).sort().at(-1)),'utf8'));
 await db.exec(fs.readFileSync(path.join(DOMAIN,'supabase/migrations',fs.readdirSync(path.join(DOMAIN,'supabase/migrations')).filter(n=>n.endsWith('_site_admin_static_domains.sql')).sort().at(-1)),'utf8'));
 await db.query('INSERT INTO auth.users VALUES($1),($2)',[ADMIN,OTHER]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1),($2)',[ADMIN,OTHER]);await db.query("INSERT INTO public.profiles VALUES($1,'admin')",[ADMIN]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[ADMIN]);
});after(()=>db.close());
function client(){return{rpc(name,args){return{async abortSignal(signal){signal?.throwIfAborted();try{const data=await call(name,Object.values(args));if(name==='site_static_ssl_admit'&&state.existingAfterAdmit&&data?.admitted){state.existingAfterAdmit=false;state.attached={domain:'site.example.com',path:'inrcy/direct/sites/'+site.id+'/current',ssl:true,status:'created',cdn:'none',ipLocation:'FR'};state.ssl=state.existingCertificate?{provider:'LETSENCRYPT',status:'created'}:null;}return{data,error:null};}catch(e){return{data:null,error:{message:e.message}};}}};},from(table){assert.match(table,/^site_static_(?:domain_launches|ssl_effects|publications)$/u);let columns='*',filters=[],args=[],order='',limit='';const b={select(value){assert.match(value,/^[a-z_,]+$/u);columns=value;return b;},eq(k,v){assert.match(k,/^[a-z_]+$/u);args.push(v);filters.push(k+'=$'+args.length);return b;},neq(k,v){args.push(v);filters.push(k+'<>$'+args.length);return b;},in(k,values){args.push(values);filters.push(k+'=ANY($'+args.length+')');return b;},not(k,_op,v){filters.push(k+" NOT IN ('"+v.slice(1,-1).split(',').join("','")+"')");return b;},order(k,{ascending}){assert.match(k,/^[a-z_]+$/u);order=' ORDER BY '+k+(ascending?' ASC':' DESC');return b;},limit(n){limit=' LIMIT '+Number(n);return b;},abortSignal(signal){signal.throwIfAborted();return b;},async maybeSingle(){try{return{data:JSON.parse(JSON.stringify((await db.query('SELECT '+columns+' FROM site_admin_pilot.'+table+' WHERE '+filters.join(' AND ')+order+limit,args)).rows[0]??null)),error:null};}catch(e){return{data:null,error:{message:e.message}};}}};b.then=(resolve,reject)=>db.query('SELECT '+columns+' FROM site_admin_pilot.'+table+' WHERE '+filters.join(' AND ')+order+limit,args).then(result=>resolve({data:result.rows,error:null}),reject);return b;}};}
function runtime(){const cache=new Map(),access={accountId:ADMIN,actorId:ADMIN,canManageInfrastructure:true},hostId='ovh-static-001',hosting='inrcycd.cluster100.hosting.ovh.net';
 const host={id:hostId,hostingKey:hosting,platformRoot:'inrcy',endpoint:'https://s-native-001.inrcy.fr/native.php',getDocumentRoot:id=>'inrcy/direct/sites/'+id+'/current',getAssetsBaseUrl:(id,op)=>'https://s-native-001.inrcy.fr/direct/assets/'+id+'/'+op+'/'};
 const revalidate=async()=>{if(state.revoked)throw Error('ACCESS_REVOKED');return{...access,accountId:state.account,actorId:state.account};};
 const hostClient={async read(scope){const prepared=state.prepared.get(scope.operationId);if(state.current?.operationId===scope.operationId)return{...scope,status:'published',version:state.current.version,receipt:state.current};return{...scope,status:prepared?'prepared':'absent',version:scope.expectedVersion,...(prepared?{manifestHash:prepared}: {})};},async prepare(scope){state.hostPrepare++;state.prepared.set(scope.operationId,scope.manifestHash);return this.read(scope);},async publish(scope){state.hostPublish++;const row=await one('SELECT * FROM site_admin_pilot.site_static_publications WHERE id=$1',[scope.operationId]);state.files=new Map(scope.files.map(f=>[f.path,f.content]));state.current={...scope,hostId,version:row.version,technicalUrl:site.technical_url,projectHash:row.project_hash,baseUrl:row.base_url,indexable:row.indexable,pages:row.pages,observedAt:new Date().toISOString(),files:scope.files.map(f=>({path:f.path,sha256:H(f.content),bytes:Buffer.byteLength(f.content)}))};if(state.loseHostAck){state.loseHostAck=false;throw Error('LOCAL_HOST_ACK_LOST');}return this.read(scope);}};
 const fakeFetch=async(input,init={})=>{const url=new URL(input),p=url.pathname.replace(/^\/1\.0/u,'');const base='/hosting/web/'+hosting,alias=base+'/attachedDomain/site.example.com';if(p==='/auth/time')return Response.json(Math.floor(Date.now()/1000));
  if(init.method==='GET'){if(p===base)return Response.json({serviceName:hosting,cluster:'cluster100',countriesIp:[{country:'FR',ip:'5.135.23.164'}],token:'synthetic-token'});if(p===base+'/attachedDomain/s-native-001.inrcy.fr')return Response.json({domain:'s-native-001.inrcy.fr',path:'inrcy',ssl:true,status:'created',cdn:'none',ipLocation:'FR'});if(p===alias)return state.attached&&!state.hideAttachment?Response.json({...state.attached,path:state.wrongRoot?'foreign-root':state.attached.path}):new Response(null,{status:404});if(p===alias+'/ssl')return state.ssl&&!state.hideSsl?Response.json(state.ssl):new Response(null,{status:404});if(p.startsWith(base+'/tasks/'))return state.purged?new Response(null,{status:404}):Response.json({id:Number(p.split('/').at(-1)),status:'done'});if(p==='/domain/zone')return Response.json([]);throw Error('UNEXPECTED_LOCAL_GET '+p);}
  state.providerPosts.push(p);assert.ok(init.headers['X-Ovh-Signature']);if(p===base+'/attachedDomain'){if(state.rejectAttachOnce){state.rejectAttachOnce=false;return Response.json({class:'Client::TooManyRequests::RateLimited',message:'Local documented refusal',retryAfterSeconds:120,...(state.invalidRefusal?{taskId:999}:{})},{status:429,headers:{'Retry-After':'120'}});}const body=JSON.parse(init.body);assert.equal(body.ssl,false);state.attached={domain:body.domain,path:body.path,ssl:true,status:'created',cdn:'none',ipLocation:'FR'};state.ssl={provider:'LETSENCRYPT',status:state.autoCreated?'created':'creating'};if(state.loseAttachAck){state.loseAttachAck=false;throw Error('LOCAL_ACK_LOST');}return Response.json({id:123,status:'todo'});}if(p===alias+'/ssl'){state.ssl={provider:'LETSENCRYPT',status:'created'};return Response.json({taskId:124});}throw Error('UNEXPECTED_LOCAL_POST '+p);};
 const fakeHttps=(options,callback)=>{assert.equal(options.rejectUnauthorized,true);assert.equal(options.agent,false);assert.equal(options.headers.Authorization,undefined);const request=new EventEmitter();request.end=()=>queueMicrotask(()=>{if(!state.tls){request.emit('error',Object.assign(Error('local TLS wait'),{code:'ERR_TLS_CERT_ALTNAME_INVALID'}));return;}let key=options.path.replace(/^\//u,'');if(key===`direct/assets/${site.id}/${state.current.operationId}/site.css`)key='assets/site.css';if(key.startsWith('direct/sites/'))key=key.split('/').slice(4).join('/');if(!key)key='index.html';if(key.endsWith('/'))key+='index.html';if(key==='direct/sites')key='index.html';let text=state.files.get(key),status=text===undefined?404:200;if(state.tamperManifest&&key==='inrcy-manifest.json')text+=' ';if(state.tamperHtml&&key.endsWith('.html'))text+='<p>tampered</p>';const incoming=Readable.from([Buffer.from(text??'not found')]);incoming.statusCode=status;incoming.headers={'content-type':key.endsWith('.json')?'application/json; charset=utf-8':key.endsWith('.html')?'text/html':key.endsWith('.css')?'text/css; charset=utf-8':key.endsWith('.xml')?'application/xml':'text/plain'};callback(incoming);});return request;};
 const overrides={'./siteSocialChannels':{readSiteSocialChannels:async()=>[]},'./siteAdminDatabase':{siteAdminDatabase:client()},'./creationAccess':{requireSiteCreationAccess:revalidate,requireSiteCreationRecoveryAccess:revalidate},'./siteImages':{assertSiteProjectImages:async()=>{}},'./siteStaticHost':{getStaticHost:()=>host,readStaticHosts:()=>[host],createStaticHostClient:()=>hostClient,selectStaticHost:id=>({...host,technicalUrl:`https://s-native-001.inrcy.fr/direct/sites/${id}/current/`})},'./domainRegistrationService':{readIncludedDomainAttestation:async(access,input,signal)=>{state.registrationReads.push({access:{...access},input:{...input}});signal.throwIfAborted();if(state.registrationError)throw Error('LOCAL_REGISTRAR_UNAVAILABLE');if(!state.registrationProof)return null;return{accountId:ADMIN,launchId:input.launchId,domain:input.domain,orderId:101,contactHash:H('approved holder'),proofHash:H('registered registry proof'),registeredAt:new Date(Date.now()-60000).toISOString(),observedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),...state.registrationProof};}},'./domainLaunchNetwork':{resolveDomainOwnership:async()=>{state.txtReads++;return state.ownership;},resolveDomainRouting:async()=>state.dns},'./adminPilotAccess':{readSiteAdminPilotConfig:()=>({accountId:ADMIN,actorId:ADMIN})},'node:https':{request:fakeHttps},'@/lib/mailNetworkTarget':{resolveMailNetworkTarget:async hostname=>({hostname,address:'5.135.23.164',family:4})}};
 function load(relative){const normalized=relative.replaceAll('\\','/');if(cache.has(normalized))return cache.get(normalized).exports;const filename=[ROOT,DOMAIN,BACKEND,BASE].map(root=>path.join(root,normalized)).find(fs.existsSync);if(!filename)throw Error('SOURCE_MISSING '+relative);const source=fs.readFileSync(filename,'utf8'),result={exports:{}};cache.set(normalized,result);const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;new Function('module','exports','require','fetch',js)(result,result.exports,id=>{if(Object.hasOwn(overrides,id))return overrides[id];if(id==='server-only')return{};if(id==='tldts')return pslRequire(id);if(id.startsWith('@/'))return load(id.slice(2)+'.ts');if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(normalized),id+'.ts')));return require(id);},fakeFetch);return result.exports;}
 const config=load('lib/sites/ovhDomainConfiguration.ts');overrides['./ovhDomainConfiguration']={...config,readOvhDomainConfiguration:()=>({endpoint:'ovh-eu',applicationKey:'synthetic-app',applicationSecret:'synthetic-secret',consumerKey:'synthetic-consumer'})};return load;
}
beforeEach(async()=>{await db.exec('TRUNCATE site_admin_pilot.site_static_sites CASCADE');await db.exec('UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null,local_attempt_limit=50,active_effect_id=null,active_permit_id=null,active_permit_expires_at=null');state={account:ADMIN,registrationProof:null,registrationReads:[],txtReads:0,ownership:false,dns:false,tls:false,providerPosts:[],hostPrepare:0,hostPublish:0,prepared:new Map(),files:new Map(),attached:null,ssl:null,autoCreated:false,purged:false};load=runtime();domains=load('lib/sites/siteStaticDomains.ts');publishing=load('lib/sites/siteStaticPublishing.ts');
 const p={id:'local-domain-review',generatedAt:'2026-12-11T00:00:00.000Z',title:'Atelier local',tagline:'Notre activité de conseil',language:'fr',tone:'warm',palette:{background:'#ffffff',surface:'#eeeeee',text:'#222222',accent:'#264c44'},pages:['home','services','contact'].map(id=>({id,title:id,sections:['hero','services','contact'].map(type=>({type,title:'Notre conseil',body:'Présentez votre projet et vos besoins.',items:[],cta:null}))})),contact:{email:null,phone:null},publicationAllowed:false};
 // Create the real initial row, then exercise the actual publication executor/SQL, not a forged APPLIED row.
 const id=randomUUID();site=await call('site_static_site_ensure',[ADMIN,ADMIN,id,'ovh-static-001',`https://s-native-001.inrcy.fr/direct/sites/${id}/current/`]);const serialized=JSON.stringify(load('lib/sites/generatedProject.ts').parseGeneratedSite(p));initial=await call('site_static_publication_begin',[ADMIN,ADMIN,id,randomUUID(),serialized,H(serialized),0,site.technical_url,false,null]);
 await publishing.executeStaticPublication({access:{accountId:ADMIN,actorId:ADMIN},site,publication:initial,signal:AbortSignal.timeout(20000),revalidate:async()=>{}});site=await one('SELECT * FROM site_admin_pilot.site_static_sites WHERE id=$1',[id]);initial=await one('SELECT * FROM site_admin_pilot.site_static_publications WHERE id=$1',[initial.id]);assert.equal(initial.status,'applied');
});
const req=()=>new Request('https://app.example.test/api/sites/direct/domains');
async function prepare(mode='existing'){return(await domains.prepareStaticDomain(req(),{action:'prepare',mode,domain:'site.example.com',idempotencyKey:randomUUID(),publicationId:initial.id})).launch;}
async function advance(id){return(await domains.advanceStaticDomain(req(),{action:'advance',id})).launch;}
test('real workflow waits DNS/TLS, resumes closed-tab recovery, stages noindex then activates/audits LIVE once',async()=>{
 const launch=await prepare();assert.equal(launch.live,false);assert.equal((await advance(launch.id)).status,'needs_verification');assert.equal(state.providerPosts.length,0);
 const client = clientModules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,requestSiteJson:async (url,account,_signal,method='GET',body)=>{
  assert.equal(url,'/api/sites/direct/domains');assert.equal(account,ADMIN);
  if(method==='GET') return domains.readStaticDomainState(req());
  assert.equal(method,'POST');assert.equal(body.action,'advance');return domains.advanceStaticDomain(req(),body);
 }}})('app/dashboard/sites/siteDomainLaunchClient.ts');
 let retained;
 await client.launchSiteDomain({accountId:ADMIN, selection:{accountId:ADMIN,domain:launch.domain,mode:'existing'},
  publication:{id:initial.id,projectHash:initial.project_hash}, signal:AbortSignal.timeout(20000), persistIntent:value=>{retained=value;}});
 assert.equal(retained.id,launch.id);assert.equal(retained.publicationId,initial.id);
 state.ownership=true;const dns=await advance(launch.id);assert.equal(dns.status,'waiting_dns');assert.equal(state.providerPosts.length,0);
 assert.deepEqual(dns.instructions,[{type:'TXT',name:'ovhcontrol.example.com',value:'synthetic-token'},{type:'A',name:'site.example.com',value:'5.135.23.164'}]);
 state.dns=true;const tls=await advance(launch.id);assert.equal(tls.status,'waiting_tls');assert.deepEqual(tls.instructions,[]);assert.equal(state.providerPosts.length,1);state.ssl.status='created';state.tls=true;
 const result=await domains.recoverStaticDomain(ADMIN,ADMIN,launch.id,AbortSignal.timeout(20000));assert.equal(result.live,true);assert.equal(state.providerPosts.length,1);assert.equal(state.providerPosts.some(p=>p.endsWith('/ssl')),false);
 const publications=(await db.query('SELECT * FROM site_admin_pilot.site_static_publications ORDER BY version')).rows;assert.deepEqual(publications.map(p=>[p.version,p.status,p.indexable]),[[1,'applied',false],[2,'applied',false],[3,'applied',true]]);assert.equal((await advance(launch.id)).live,true);assert.equal(state.hostPublish,3);
 assert.equal(result.publicationId,publications[2].id);assert.notEqual(result.publicationId,retained.publicationId);
 assert.equal(result.projectHash,retained.projectHash);assert.equal(client.isCompletedDomainLaunchIntent(retained,result),true);
 const updated=await publishing.publishStaticSite(req(),{project:{...initial.project,title:'Atelier rénové'},idempotencyKey:randomUUID(),expectedVersion:3});
 const current=(await domains.readStaticDomainState(req())).launch;
 assert.equal(updated.publication.version,4);assert.equal(updated.publication.status,'applied');assert.equal(current.publicationId,updated.publication.id);
 assert.notEqual(current.projectHash,retained.projectHash);assert.equal(client.isCompletedDomainLaunchIntent(retained,current),true);
});
for(const purged of[false,true])test(`attachment ACK lost/task ${purged?'404 purged':'null'} reconciles positive compound without second POST`,async()=>{
 const launch=await prepare();state.ownership=state.dns=true;state.autoCreated=true;state.tls=true;state.loseAttachAck=!purged;state.purged=purged;await advance(launch.id);const before=state.providerPosts.length;const live=await advance(launch.id);assert.equal(live.live,true);assert.equal(state.providerPosts.length,before);const effects=(await db.query('SELECT * FROM site_admin_pilot.site_static_ssl_effects')).rows;assert.equal(effects[0].state,'completed');if(!purged)assert.equal(effects[0].task_id,null);
});
test('wrong hosting root and tampered JSON/HTML never advance to LIVE',async()=>{
 const launch=await prepare();state.ownership=state.dns=state.tls=true;state.autoCreated=true;state.wrongRoot=true;await assert.rejects(advance(launch.id),/ROUTING_CONFLICT/);state.wrongRoot=false;state.tamperManifest=true;assert.equal((await advance(launch.id)).live,false);state.tamperManifest=false;state.tamperHtml=true;await assert.rejects(advance(launch.id),/RECONCILIATION_REQUIRED/);const row=await one('SELECT * FROM site_admin_pilot.site_static_domain_launches WHERE id=$1',[launch.id]);assert.notEqual(row.phase,'live');
});
test('a different account cannot read or advance this launch and obtains no provider/host mutation',async()=>{
 const launch=await prepare(),posts=state.providerPosts.length,writes=state.hostPublish;state.account=OTHER;await assert.rejects(advance(launch.id));assert.equal(state.providerPosts.length,posts);assert.equal(state.hostPublish,writes);
});
test('a resumed offline stage waits for fresh routing before making the domain indexable',async()=>{
 const launch=await prepare();
 state.ownership=state.dns=state.tls=state.autoCreated=true;
 state.tamperHtml=true;
 await assert.rejects(advance(launch.id),/RECONCILIATION_REQUIRED/);
 const phase=async()=>one('SELECT phase FROM site_admin_pilot.site_static_domain_launches WHERE id=$1',[launch.id]);
 assert.equal((await phase()).phase,'staged');
 assert.equal(state.hostPublish,2);
 const posts=state.providerPosts.length;
 state.tamperHtml=false;
 state.dns=false;
 const resume=()=>domains.recoverStaticDomain(ADMIN,ADMIN,launch.id,AbortSignal.timeout(20000));
 const waiting=await resume();
 assert.equal(waiting.live,false);
 assert.equal(waiting.status,'waiting_dns');
 assert.deepEqual(waiting.instructions,[{type:'TXT',name:'ovhcontrol.example.com',value:'synthetic-token'},{type:'A',name:'site.example.com',value:'5.135.23.164'}]);
 assert.equal((await phase()).phase,'staged');
 assert.equal(state.hostPublish,2);
 assert.equal(state.current.indexable,false);
 // The route may also change during the noindex audit itself.
 let reads=0;
 Object.defineProperty(state,'dns',{configurable:true,get:()=>++reads===1});
 assert.equal((await resume()).status,'waiting_dns');
 assert.equal((await phase()).phase,'activating');
 assert.equal(state.hostPublish,2);
 assert.equal((await resume()).status,'waiting_dns');
 assert.equal(state.hostPublish,2);
 Object.defineProperty(state,'dns',{configurable:true,writable:true,value:true});
 const live=await resume();
 assert.equal(live.live,true);
 assert.deepEqual(live.instructions,[]);
 assert.equal(state.hostPublish,3);
 assert.equal(state.providerPosts.length,posts);
});
test('an already created OVH certificate and exact attachment do not cause another provider issuance',async()=>{
 const launch=await prepare();state.ownership=state.dns=state.tls=true;state.attached={domain:launch.domain,path:'inrcy/direct/sites/'+site.id+'/current',ssl:true,status:'created',cdn:'none',ipLocation:'FR'};state.ssl={provider:'LETSENCRYPT',status:'created'};
 assert.equal((await advance(launch.id)).live,true);assert.equal(state.providerPosts.length,0);assert.equal(state.hostPublish,3);
});
test('a lost host publication response is read back canonically, with no second release switch',async()=>{
 const launch=await prepare();state.ownership=state.dns=state.tls=true;state.autoCreated=true;state.loseHostAck=true;
 assert.equal((await advance(launch.id)).live,true);assert.equal(state.hostPublish,3);assert.equal(state.providerPosts.length,1);
});
test('served application/json manifest keeps exact bytes and rejects digest tampering',async()=>{
 state.tls=true;const remote=load('lib/sites/remoteHttp.ts'),audit=load('lib/sites/siteStaticAudit.ts');const response=await remote.requestPublicHttpsJsonText('https://site.example.com/inrcy-manifest.json');assert.equal(response.text,state.files.get('inrcy-manifest.json'));assert.equal(H(response.text),initial.manifest_hash);assert.equal(await audit.verifyStaticDomainIdentity('https://site.example.com/',initial,AbortSignal.timeout(2000)),true);state.tamperManifest=true;assert.equal(await audit.verifyStaticDomainIdentity('https://site.example.com/',initial,AbortSignal.timeout(2000)),false);
});
test('a proved 429 waits Retry-After, then two scoped absence reads allow generation 2 and preserve both immutable attempts',async()=>{
 const launch=await prepare();state.ownership=state.dns=true;state.rejectAttachOnce=true;
 assert.equal((await advance(launch.id)).status,'waiting_tls');const first=await one('SELECT * FROM site_admin_pilot.site_static_ssl_effects WHERE launch_id=$1',[launch.id]);assert.equal(first.state,'known_rejected');assert.equal(first.generation,1);assert.ok(Date.parse(first.retry_not_before)>Date.now()+110000);assert.match(first.rejection_proof.sourceHash,/^[a-f0-9]{64}$/u);
 const ledger=await one('SELECT * FROM site_admin_pilot.site_static_ssl_dispatches WHERE effect_id=$1',[first.id]),before=JSON.stringify(ledger);const count=state.providerPosts.length;assert.equal((await advance(launch.id)).status,'waiting_tls');assert.equal(state.providerPosts.length,count);
 await db.query("UPDATE site_admin_pilot.site_static_ssl_effects SET retry_not_before=clock_timestamp()-interval '1 second' WHERE id=$1",[first.id]);await db.exec('UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null');state.autoCreated=state.tls=true;
 assert.equal((await advance(launch.id)).live,true);assert.equal(state.providerPosts.length,2);const entries=(await db.query('SELECT * FROM site_admin_pilot.site_static_ssl_dispatches WHERE effect_id=$1 ORDER BY generation',[first.id])).rows;assert.deepEqual(entries.map(row=>row.generation),[1,2]);assert.equal(JSON.stringify(entries[0]),before);assert.equal(entries[1].retry_evidence.priorRejection.proofHash,first.rejection_proof.proofHash);
 assert.equal((await one('SELECT count(*)::int AS n FROM site_admin_pilot.site_ssl_all_dispatches')).n,2);
 for(const sql of['UPDATE site_admin_pilot.site_static_ssl_dispatches SET generation=99','DELETE FROM site_admin_pilot.site_static_ssl_dispatches'])await assert.rejects(db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.exec(sql);}),/permission denied|CONFLICT/u);
});
test('UNKNOWN plus double 404 and expired local timing never becomes permission for another POST',async()=>{
 const launch=await prepare();state.ownership=state.dns=true;state.loseAttachAck=state.hideAttachment=state.hideSsl=true;
 assert.equal((await advance(launch.id)).status,'waiting_tls');const e=await one('SELECT * FROM site_admin_pilot.site_static_ssl_effects WHERE launch_id=$1',[launch.id]);assert.equal(e.state,'unknown');await db.exec('UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null');assert.equal((await advance(launch.id)).status,'waiting_tls');assert.equal(state.providerPosts.length,1);assert.equal((await one('SELECT generation FROM site_admin_pilot.site_static_ssl_effects WHERE id=$1',[e.id])).generation,1);
});
for(const certificate of[false,true])test(`an exact owned attachment appearing before POST settles read-only, certificate=${certificate}`,async()=>{
 const launch=await prepare();state.ownership=state.dns=state.tls=true;state.existingAfterAdmit=true;state.existingCertificate=certificate;
 assert.equal((await advance(launch.id)).live,true);assert.equal(state.providerPosts.some(path=>path.endsWith('/attachedDomain')),false);assert.equal(state.providerPosts.length,certificate?0:1);const e=await one("SELECT * FROM site_admin_pilot.site_static_ssl_effects WHERE launch_id=$1 AND action='attachment'",[launch.id]);assert.equal(e.state,'completed');assert.equal(e.existing_only,true);assert.equal(e.task_id,null);assert.equal(e.permit_id,null);
});
test('SQL absence proofs reject stale dates, other generations, incomplete or contradictory reads',async()=>{
 const id=randomUUID(),read={effectId:id,generation:1,hostname:'site.example.com',attachmentAbsent:true,attachmentVerified:false,sslAbsent:true,observedAt:new Date().toISOString(),proofHash:H('exact scoped read')};
 const check=p=>call('site_static_ssl_absence',[p,id,1,'site.example.com','attachment']);assert.equal(await check(read),true);
 for(const patch of[{generation:2},{effectId:randomUUID()},{hostname:'other.example.com'},{sslAbsent:false},{attachmentVerified:true},{observedAt:'2020-01-01T00:00:00Z'},{proofHash:'bad'}])assert.equal(await check({...read,...patch}),false);
});
test('an incomplete refusal envelope remains UNKNOWN and never authorizes a retry',async()=>{
 const launch=await prepare();state.ownership=state.dns=true;state.rejectAttachOnce=true;state.invalidRefusal=true;
 await advance(launch.id);const effect=await one('SELECT * FROM site_admin_pilot.site_static_ssl_effects WHERE launch_id=$1',[launch.id]);assert.equal(effect.state,'unknown');assert.equal(effect.rejection_proof,null);await db.exec('UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null');await advance(launch.id);assert.equal(state.providerPosts.length,1);
});
test('a later positive TLS and exact release can settle a rejected effect without waiting to send another POST',async()=>{
 const launch=await prepare();state.ownership=state.dns=true;state.rejectAttachOnce=true;await advance(launch.id);state.attached={domain:launch.domain,path:'inrcy/direct/sites/'+site.id+'/current',ssl:true,status:'created',cdn:'none',ipLocation:'FR'};state.ssl={provider:'LETSENCRYPT',status:'created'};state.tls=true;
 assert.equal((await advance(launch.id)).live,true);assert.equal(state.providerPosts.length,1);const row=await one('SELECT * FROM site_admin_pilot.site_static_ssl_effects WHERE launch_id=$1',[launch.id]);assert.equal(row.state,'completed');assert.equal(row.generation,1);
});
test('a proved rejection followed by an observed implicit issuance holds the shared barrier without claiming POST acceptance',async()=>{
 const launch=await prepare();state.ownership=state.dns=true;state.rejectAttachOnce=true;await advance(launch.id);state.attached={domain:launch.domain,path:'inrcy/direct/sites/'+site.id+'/current',ssl:true,status:'created',cdn:'none',ipLocation:'FR'};state.ssl={provider:'LETSENCRYPT',status:'creating'};
 assert.equal((await advance(launch.id)).status,'waiting_tls');const observed=await one('SELECT * FROM site_admin_pilot.site_static_ssl_effects WHERE launch_id=$1',[launch.id]);assert.equal(observed.state,'known_rejected');assert.equal(observed.implicit_ssl_seen,true);
 const row=await one('SELECT * FROM site_admin_pilot.site_static_domain_launches WHERE id=$1',[launch.id]),proof={domain:row.domain,routeFingerprint:row.route_plan.fingerprint,registeredDomain:row.route_plan.sslBudgetScope,ownershipVerified:true,routingVerified:true,observedAt:new Date().toISOString()};
 assert.equal((await call('site_static_ssl_admit',[ADMIN,ADMIN,row.id,'ssl',H('another exact scoped action'),proof])).admitted,false);assert.equal((await call('site_ssl_network_barrier',[randomUUID()])).reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');assert.equal(state.providerPosts.length,1);
 state.ssl.status='created';state.tls=true;assert.equal((await advance(launch.id)).live,true);await db.exec('UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null');assert.equal(await call('site_ssl_network_barrier',[randomUUID()]),null);assert.equal(state.providerPosts.length,1);
});

test('a fresh included purchase proves ownership while DNS and TLS still gate the real workflow',async()=>{
 const launch=await prepare('choose');state.registrationProof={};
 assert.equal((await advance(launch.id)).status,'waiting_dns');assert.equal(state.txtReads,0);assert(state.registrationReads.length>0);assert.equal(state.providerPosts.length,0);
 assert(state.registrationReads.every(v=>v.access.accountId===ADMIN&&v.input.launchId===launch.id&&v.input.domain===launch.domain));
 state.dns=true;assert.equal((await advance(launch.id)).status,'waiting_tls');assert.equal(state.providerPosts.length,1);state.ssl.status='created';state.tls=true;
 assert.equal((await domains.recoverStaticDomain(ADMIN,ADMIN,launch.id,AbortSignal.timeout(20000))).live,true);assert.equal(state.providerPosts.length,1);assert.equal(state.hostPublish,3);assert.equal(state.txtReads,0);
});

test('registrar proof must match account, launch, domain, timestamps, expiry, order and hashes exactly',async()=>{
 const launch=await prepare('ai');
 const bad=[{accountId:OTHER},{launchId:randomUUID()},{domain:'foreign.example.com'},{observedAt:new Date(Date.now()-31000).toISOString()},{observedAt:new Date(Date.now()+7000).toISOString()},{observedAt:'bad'},{expiresAt:new Date(Date.now()-1).toISOString()},{expiresAt:null},{orderId:0},{orderId:1.5},{contactHash:'bad'},{proofHash:'bad'},{registeredAt:'bad'}];
 for(const patch of bad){state.registrationProof=patch;assert.equal((await advance(launch.id)).status,'needs_verification');}
 assert.equal(state.providerPosts.length,0);assert.equal(state.hostPublish,1);assert.equal(state.txtReads,bad.length);
 assert.equal((await one('SELECT ownership_verified_at FROM site_admin_pilot.site_static_domain_launches WHERE id=$1',[launch.id])).ownership_verified_at,null);
});

test('an absent, unready or unavailable purchase falls back to actual TXT without manufacturing ownership',async()=>{
 const launch=await prepare('choose');
 // The registrar boundary returns null when delivery/renewal readiness is not proved.
 state.registrationProof=null;assert.equal((await advance(launch.id)).status,'needs_verification');state.registrationError=true;
 assert.equal((await advance(launch.id)).status,'needs_verification');assert.equal(state.providerPosts.length,0);
 state.ownership=true;assert.equal((await advance(launch.id)).status,'waiting_dns');assert(state.txtReads>0);assert.equal(state.providerPosts.length,0);
});

test('an existing external domain always requires TXT even if the purchase boundary could return a positive proof',async()=>{
 const launch=await prepare('existing');state.registrationProof={};assert.equal((await advance(launch.id)).status,'needs_verification');assert.equal(state.registrationReads.length,0);assert.equal(state.providerPosts.length,0);
 state.ownership=true;assert.equal((await advance(launch.id)).status,'waiting_dns');assert.equal(state.registrationReads.length,0);
});
