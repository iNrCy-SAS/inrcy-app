import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

const SLUG='inrcy-site-companion', ID=`${SLUG}/${SLUG}`;
const {supportsWordPressCompanion}=modules({'@/lib/sites/remoteHttp':{}})('lib/sites/wordpress.ts');
const plugin=(status='inactive',extra={})=>({plugin:ID,status,name:'iNrCy Site Companion',author:'iNrCy',textdomain:SLUG,network_only:false,version:'1.2.0',...extra});
class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
function fixture({installed=[],caps={activate_plugins:true,install_plugins:true,edit_pages:true},pluginStatus=200,onPost,onGet,proof}={}){
 const calls=[],records=structuredClone(installed);
 const session={async get(path,params){calls.push(['GET',path,params]);if(onGet){const special=await onGet(path,params,calls);if(special)return special;}
   if(path==='wp/v2/users/me')return {status:200,data:{id:4,capabilities:caps,inrcy_site_companion:proof}};
   if(path==='wp/v2/plugins')return {status:pluginStatus,data:structuredClone(records)};
   throw Error('Unexpected read '+path);},
  async post(path,body){calls.push(['POST',path,body]);if(onPost)return onPost(path,body,records);
   if(path==='wp/v2/plugins'){assert.deepEqual(body,{slug:SLUG,status:'inactive'});records.push(plugin());return {status:201,data:plugin()};}
   assert.equal(path,`wp/v2/plugins/${ID}`);assert.deepEqual(body,{status:'active'});records[0].status='active';proof=records[0].version;return {status:200,data:structuredClone(records[0])};}};
 const load=modules({'./access':{SiteApiError},'./wordpress':{supportsWordPressCompanion,withWordPressRestSession:async(_credentials,_options,fn)=>fn(session)}});
 return {helper:load('lib/sites/wordpressCompanion.ts'),calls,records};
}
async function optIn(value,fn){const previous=process.env.INRCY_WP_ORG_COMPANION_SLUG;try{if(value===undefined)delete process.env.INRCY_WP_ORG_COMPANION_SLUG;else process.env.INRCY_WP_ORG_COMPANION_SLUG=value;return await fn();}finally{if(previous===undefined)delete process.env.INRCY_WP_ORG_COMPANION_SLUG;else process.env.INRCY_WP_ORG_COMPANION_SLUG=previous;}}

test('default is manual; only the exact server opt-in makes a missing companion installable',async()=>{
 for(const [allow,expected] of [[undefined,'manual'],['inrcy-elementor','manual'],[SLUG+' ','manual'],[SLUG,'install']]) await optIn(allow,async()=>{
  const f=fixture();assert.equal(await f.helper.inspectWordPressCompanion({}),expected);assert.equal(f.calls.filter(c=>c[0]==='POST').length,0);
 });
});
test('only exact typed iNrCy metadata in the fixed directory can be activated',async()=>{
 for(const extra of [{author:'Someone else'},{name:'Another plugin'},{textdomain:'other'},{plugin:SLUG+'/other'},{network_only:true},{author:{raw:'iNrCy'}},{version:7},{status:['active']}]){
  const f=fixture({installed:[plugin('inactive',extra)]});assert.equal(await f.helper.inspectWordPressCompanion({}),'manual');
  await assert.rejects(f.helper.enableWordPressCompanion({},'activate'),{code:'SITE_CHANGE_STATE_CONFLICT'});assert.equal(f.calls.filter(c=>c[0]==='POST').length,0);
 }
 const duplicate=fixture({installed:[plugin(),plugin('inactive',{plugin:'other/other'})]});
 assert.equal(await duplicate.helper.inspectWordPressCompanion({}),'manual');
});
test('activation uses the fixed native path once and verifies through a separate read',async()=>{
 const f=fixture({installed:[plugin()]});let guards=0;
 assert.equal(await f.helper.inspectWordPressCompanion({}),'activate');
 assert.equal(await f.helper.enableWordPressCompanion({},'activate',{beforeWrite:async()=>{guards++;}}),'active');
 assert.equal(guards,1);assert.deepEqual(f.calls.filter(c=>c[0]==='POST'),[['POST',`wp/v2/plugins/${ID}`,{status:'active'}]]);
 const write=f.calls.findIndex(c=>c[0]==='POST');assert.ok(f.calls.slice(write+1).some(c=>c[1]==='wp/v2/plugins'));
 assert.ok(f.calls.slice(write+1).some(([,path,params])=>path==='wp/v2/users/me'&&params.context==='edit'&&params._fields.split(',').includes('inrcy_site_companion')));
 assert.equal(await f.helper.enableWordPressCompanion({},'activate'),'active');assert.equal(f.calls.filter(c=>c[0]==='POST').length,1);
});
test('old, malformed or unsupported plugin versions are never activated or reported ready',async()=>{
 for(const version of ['0.1.0','1.1.0','1.2.0-beta','2.0.0','1.2.0000']){
  for(const status of ['inactive','active','network-active']){
   const f=fixture({installed:[plugin(status,{version})],proof:version});
   assert.equal(await f.helper.inspectWordPressCompanion({}),'manual');
   assert.deepEqual(await f.helper.wordPressCompanionStatus({}),{action:'manual',status:['0.1.0','1.1.0'].includes(version)?'update':'unverified'});
   await assert.rejects(f.helper.enableWordPressCompanion({},'activate'),{code:'SITE_CHANGE_STATE_CONFLICT'});
   assert.ok(f.calls.every(([method])=>method==='GET'));
  }
 }
 await optIn(SLUG,async()=>{
  const f=fixture({onPost:()=>({status:201,data:plugin('inactive',{version:'1.1.0'})})});
  await assert.rejects(f.helper.enableWordPressCompanion({},'install'),{code:'SITE_RECONCILIATION_REQUIRED'});
  assert.deepEqual(f.calls.filter(([method])=>method==='POST'),[['POST','wp/v2/plugins',{slug:SLUG,status:'inactive'}]]);
 });
});
test('a successful plugins POST cannot substitute for the private proof, current rights and matching version',async()=>{
 for(const failure of ['missing','other-version','rights','unreachable']){
  const f=fixture({installed:[plugin()],onGet(path,params,calls){
   if(path!=='wp/v2/users/me'||!calls.some(([method])=>method==='POST'))return;
   if(failure==='unreachable')throw Error('Lost read after activation');
   return {status:200,data:{id:4,capabilities:{activate_plugins:true,edit_pages:failure!=='rights'},
    inrcy_site_companion:failure==='other-version'?'1.3.0':failure==='missing'?undefined:'1.2.0'}};
  }});
  await assert.rejects(f.helper.enableWordPressCompanion({},'activate'),{code:'SITE_RECONCILIATION_REQUIRED'});
  assert.equal(f.records[0].status,'active');
  assert.equal(f.calls.filter(([method])=>method==='POST').length,1);
 }
 const missing=fixture({installed:[plugin('active')]});
 await assert.rejects(missing.helper.enableWordPressCompanion({},'activate'),{code:'SITE_CHANGE_STATE_CONFLICT'});
 assert.ok(missing.calls.every(([method])=>method==='GET'));
});
test('approved installation stays inactive until identity verification, then activates without overwrite',async()=>{
 await optIn(SLUG,async()=>{
  const f=fixture();let guards=0;
  assert.equal(await f.helper.enableWordPressCompanion({},'install',{beforeWrite:async()=>{guards++;}}),'active');
  assert.equal(guards,2);
  assert.deepEqual(f.calls.filter(c=>c[0]==='POST'),[['POST','wp/v2/plugins',{slug:SLUG,status:'inactive'}],['POST',`wp/v2/plugins/${ID}`,{status:'active'}]]);
  const existing=fixture({installed:[plugin()]});
  await assert.rejects(existing.helper.enableWordPressCompanion({},'install'),{code:'SITE_CHANGE_STATE_CONFLICT'});
  assert.equal(existing.calls.filter(c=>c[0]==='POST').length,0);
 });
});
test('capabilities are checked explicitly and unavailable plugin management remains manual',async()=>{
 for(const caps of [{},{administrator:true},{activate_plugins:false,install_plugins:true,edit_pages:true},{activate_plugins:'true',install_plugins:true,edit_pages:true},{activate_plugins:true,install_plugins:true,edit_pages:false}]){
  const f=fixture({caps,installed:[plugin()]});assert.equal(await f.helper.inspectWordPressCompanion({}),'manual');
  await assert.rejects(f.helper.enableWordPressCompanion({},'activate'),{code:'SITE_PERMISSION_DENIED'});assert.equal(f.calls.filter(c=>c[0]==='POST').length,0);
 }
 await optIn(SLUG,async()=>{const f=fixture({caps:{activate_plugins:true,install_plugins:false,edit_pages:true}});assert.equal(await f.helper.inspectWordPressCompanion({}),'manual');await assert.rejects(f.helper.enableWordPressCompanion({},'install'),{code:'SITE_PERMISSION_DENIED'});});
 for(const pluginStatus of [403,404])assert.equal(await fixture({pluginStatus}).helper.inspectWordPressCompanion({}),'manual');
});
test('authority guards run after remote preflight and stop stale-account or connection writes',async()=>{
 for(const code of ['SITE_ACCOUNT_CHANGED','SITE_CONNECTION_CHANGED']){
  const f=fixture({installed:[plugin()]});
  await assert.rejects(f.helper.enableWordPressCompanion({},'activate',{beforeWrite:async()=>{throw new SiteApiError(code,409);}}),{code});
  assert.equal(f.calls.filter(c=>c[0]==='POST').length,0);
 }
});
test('failed or uncertain writes are never retried and unverified installations are never activated',async()=>{
 const lost=fixture({installed:[plugin()],onPost(){throw Error('Network lost');}});
 await assert.rejects(lost.helper.enableWordPressCompanion({},'activate'),{code:'SITE_RECONCILIATION_REQUIRED'});assert.equal(lost.calls.filter(c=>c[0]==='POST').length,1);
 const noEcho=fixture({installed:[plugin()],onPost:()=>({status:200,data:plugin('active')})});
 await assert.rejects(noEcho.helper.enableWordPressCompanion({},'activate'),{code:'SITE_RECONCILIATION_REQUIRED'});assert.equal(noEcho.calls.filter(c=>c[0]==='POST').length,1);
 await optIn(SLUG,async()=>{const forged=fixture({onPost:()=>({status:201,data:plugin('inactive',{author:'Unknown'})})});await assert.rejects(forged.helper.enableWordPressCompanion({},'install'),{code:'SITE_RECONCILIATION_REQUIRED'});assert.equal(forged.calls.filter(c=>c[0]==='POST').length,1);});
});

test('companion inspection separates activation, upgrade and absent states without serializing plugin metadata',async()=>{
 for(const [installed,status] of [
   [[], 'missing'], [[plugin('inactive',{version:'1.2.0'})],'inactive'],
   [[plugin('active',{version:'1.0.1'})],'update'], [[plugin('network-active',{version:'1.1.0'})],'update'],
   [[plugin('network-active',{version:'1.2.0'})],'unverified'],
   [[plugin('active',{version:'1.10.0'})],'unverified'], [[plugin('active',{version:'untrusted version'})],'unverified'],
   [[plugin('active',{author:'Unknown'})],'unverified'],
 ]){
   const f=fixture({installed});
   const response=await f.helper.wordPressCompanionStatus({});
   assert.equal(response.status,status);
   assert.deepEqual(Object.keys(response).sort(),['action','status']);
   assert.ok(f.calls.every(call=>call[0]==='GET'));
 }
});
test('only the private companion proof enables the workspace without requesting plugin administrator privileges',async()=>{
 const load=modules({'./access':{SiteApiError},'./wordpress':{withWordPressRestSession:async(_credentials,_options,fn)=>fn({companionReady:true})}});
 assert.deepEqual(await load('lib/sites/wordpressCompanion.ts').wordPressCompanionStatus({}),{action:'active',status:'active'});
 const previous=modules({'./access':{SiteApiError},'./wordpress':{withWordPressRestSession:async(_credentials,_options,fn)=>fn({companionReady:true,companionWidgetUpdate:true})}});
 assert.deepEqual(await previous('lib/sites/wordpressCompanion.ts').wordPressCompanionStatus({}),{action:'active',status:'active',widgetUpdate:true});
});
test('an editor can verify the companion REST capability without gaining installation privileges',async()=>{
 const native='/inrcy-elementor/v1/native-seo/(?P<id>[1-9][0-9]{0,14})';
 for(const [namespace,methods,status] of [['inrcy-elementor/v1',['POST'],'detected'],['other',['POST'],'unverified'],['inrcy-elementor/v1',['GET'],'unverified']]){
   const f=fixture({caps:{edit_pages:true},onGet(path){
     if(path==='inrcy-elementor/v1')return {status:200,data:{namespace,routes:{[native]:{methods}}}};
   }});
   assert.deepEqual(await f.helper.wordPressCompanionStatus({}),{action:'manual',status});
   assert.deepEqual(f.calls.map(call=>call.slice(0,2)),[['GET','wp/v2/users/me'],['GET','inrcy-elementor/v1']]);
 }
});

function routeFixture({stale=false}={}){
 const calls=[];let authorityChecks=0;
 const access={accountId:'account',actorId:'actor'},context={...access,connection:{id:'connection',version:1},credentials:{}};
 const json=value=>Response.json(value);
 const load=modules({
  '@/lib/sites/access':{SiteApiError,requireSiteAccess:async()=>access,requireSiteMutation:async()=>null,readSiteBody:req=>req.json(),siteJson:json},
  '@/lib/sites/workspaceAccess':{resolveWorkspaceConnection:async(_access,target)=>{if(target.connectionVersion!==1)throw new SiteApiError('SITE_CONNECTION_CHANGED',409);return context;},workspaceTarget:body=>body,workspaceQueryTarget:request=>({connectionVersion:Number(new URL(request.url).searchParams.get('connectionVersion'))}),revalidateWorkspaceContext:async()=>{authorityChecks++;if(stale)throw new SiteApiError('SITE_ACCOUNT_CHANGED',409);},workspaceError:error=>Response.json({ok:false,code:error.code},{status:error.status??500})},
  '@/lib/sites/wordpressCompanion':{wordPressCompanionStatus:async()=>{calls.push('inspect');return {action:'manual',status:'detected'};},enableWordPressCompanion:async(_credentials,action,options)=>{await options.beforeWrite();calls.push(action);return 'active';}},
 });
 return {route:load('app/api/sites/wordpress/companion/route.ts'),calls,checks:()=>authorityChecks};
}
test('the read-only status endpoint checks the active account after inspecting the companion',async()=>{
 const request=new Request('https://app.example/api/sites/wordpress/companion?connectionVersion=1');
 const ok=routeFixture();
 assert.deepEqual(await (await ok.route.GET(request)).json(),{ok:true,accountId:'account',action:'manual',status:'detected'});
 assert.deepEqual(ok.calls,['inspect']);assert.equal(ok.checks(),1);
 const stale=routeFixture({stale:true});
 assert.equal((await stale.route.GET(request)).status,409);
});
test('route requires explicit confirmation, rejects arbitrary slugs/URLs and rechecks account before writes',async()=>{
 const request=body=>new Request('https://app.example/api/sites/wordpress/companion',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 for(const body of [{action:'activate'}, {action:'activate',confirm:false},{action:'activate',confirm:true,slug:'other'},{action:'install',confirm:true,url:'https://evil.example/x.zip'},{action:'delete',confirm:true}]){
  const f=routeFixture();assert.equal((await f.route.POST(request({connectionId:'connection',connectionVersion:1,...body}))).status,400);assert.deepEqual(f.calls,[]);
 }
 const stale=routeFixture({stale:true});const response=await stale.route.POST(request({connectionId:'connection',connectionVersion:1,action:'activate',confirm:true}));
 assert.equal(response.status,409);assert.deepEqual(stale.calls,[]);
 const okay=routeFixture();assert.deepEqual(await(await okay.route.POST(request({connectionId:'connection',connectionVersion:1,action:'activate',confirm:true}))).json(),{ok:true,accountId:'account',action:'active'});assert.equal(okay.checks(),2);
 const replaced=routeFixture();assert.equal((await replaced.route.GET(new Request('https://app.example/api/sites/wordpress/companion?connectionVersion=2'))).status,409);assert.deepEqual(replaced.calls,[]);
});
