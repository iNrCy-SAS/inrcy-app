import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

const REV='a'.repeat(64), PAGE='b'.repeat(64), SITE='c'.repeat(64), NEXT='d'.repeat(64);
const ACCOUNT='account', CONNECTION='connection';
const REQUEST='30000000-0000-4000-8000-000000000003';
class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
class WordPressContentError extends Error{constructor(code,outcome='not-sent',remoteId=null){super(code);this.name='WordPressContentError';this.code=code;this.outcome=outcome;this.remoteId=remoteId;}}
const {palettes,sameDesign}=modules()('lib/sites/wordpressDesign.ts');
const BASE=palettes[0], PROPOSED=palettes[1];
const field=value=>({raw:value,rendered:value,rawTruncated:false,renderedTruncated:false});
const slot=(revision,current=null,previous=null,canUndo=false)=>({revision,current,previous,canUndo});
function page(){return {id:12,kind:'pages',siteUrl:'https://atelier.example',url:'https://atelier.example/services/',status:'publish',revision:REV,
 title:field('Atelier Silex'),excerpt:field('Notre atelier'),content:field('<h1>Nos prestations</h1>'),editor:{kind:'elementor'},
 design:{canPage:true,canSite:true,page:slot(PAGE),site:slot(SITE)}};}
const body=(extra={})=>({connectionId:CONNECTION,connectionVersion:1,kind:'pages',contentId:12,revision:REV,pageRevision:PAGE,siteRevision:SITE,scope:'page',operation:'apply',design:PROPOSED,confirm:true,...extra});
const suggestion=(extra={})=>{const value=body({operation:'suggest',design:BASE,instruction:'Un style lumineux adapté à notre atelier.',locale:'fr-FR',requestId:REQUEST,...extra});delete value.confirm;return value;};

/** Load the real route, design parser and wordpressDesignServer. Only account,
 * persistence, model/public fetch and WordPress I/O boundaries are replaced. */
function fixture(options={}){
 const events=[],billing=[],state=structuredClone(options.page??page());let reads=0,guards=0;
 const access={actorId:'actor',accountId:ACCOUNT};
 const context={...access,connection:{id:CONNECTION,version:1},credentials:{siteUrl:state.siteUrl},siteUrl:state.siteUrl};
 const profile={business:{companyName:'Atelier Silex',description:'Un atelier de proximité.',services:['Nos prestations']},preferences:{engine:'test-engine',tone:'précis'},memory:{targetAudiences:['Clients locaux'],brandPersonality:['sobre']}};
 const read=async()=>{
  events.push({type:'read'});reads++;
  if(reads>1 && options.readbackError)throw Error('Remote unavailable');
  const result=structuredClone(state);
  if(reads>1 && options.badReadback)options.badReadback(result);
  return result;
 };
 const guard=async()=>{events.push({type:'guard'});guards++;if(options.guardFailureAt===guards)throw new SiteApiError(options.guardCode??'SITE_ACCOUNT_CHANGED',409);};
 const session={async post(path,payload){
  events.push({type:'write',path,payload:structuredClone(payload)});
  if(options.writeThrows)throw Error('Lost WordPress response');
  if(options.writeStatus)return {status:options.writeStatus,data:{code:'remote_error'}};
  assert.equal(path,'inrcy-elementor/v1/pages/12/design');
  const target=state.design[payload.scope];
  const current=target.current;
  if(state.design.renderer===2){
    const renderer=target.currentRenderer;
    target.currentRenderer=payload.operation==='undo'?target.previousRenderer:payload.renderer??1;
    target.previousRenderer=renderer;
  }
  target.current=payload.operation==='apply'?structuredClone(payload.design):payload.operation==='undo'?structuredClone(target.previous):null;
  target.previous=current;target.canUndo=true;target.revision=NEXT;
  if(options.afterWrite)options.afterWrite(state);
  return {status:200,data:{ok:true,id:12,revision:NEXT}};
 }};
 const table={select(){return this;},eq(){return this;},in(){return this;},async limit(){return {data:options.pendingChange?[{id:'pending'}]:[],error:options.storageError?{code:'error'}:null};}};
 const errorResponse=error=>{
  const unknown=error instanceof WordPressContentError && ['unknown','applied-unverified'].includes(error.outcome);
  return Response.json({ok:false,code:unknown?'SITE_RECONCILIATION_REQUIRED':error.code??'SITE_UNAVAILABLE'},{status:unknown?409:error.status??503});
 };
 const accessTools={SiteApiError,requireSiteAccess:async()=>{if(options.denied)throw new SiteApiError('SITE_ACCESS_DENIED',403);return access;},requireSiteMutation:async()=>options.limited?Response.json({ok:false,code:'RATE_LIMITED'},{status:429}):null,readSiteBody:req=>req.json(),siteJson:value=>Response.json(value)};
 let mappedError;
 const load=modules({
  '@/lib/sites/access':accessTools,'./access':{SiteApiError,siteError:errorResponse},'./credentials':{},'./store':{},
  '@/lib/sites/workspaceAccess':{resolveWorkspaceConnection:async(_access,target)=>{if(target.connectionId!==CONNECTION || target.connectionVersion!==1)throw new SiteApiError('SITE_CONNECTION_CHANGED',409);return context;},workspaceTarget:input=>input,
    siteContentId:value=>{if(!Number.isSafeInteger(value)||value<1)throw new SiteApiError('SITE_INVALID_REQUEST');return value;},siteContentKind:value=>{if(!['pages','posts'].includes(value))throw new SiteApiError('SITE_INVALID_REQUEST');return value;},siteRevision:value=>{if(typeof value!=='string'||!/^[a-f0-9]{64}$/u.test(value))throw new SiteApiError('SITE_INVALID_REQUEST');return value;},revalidateWorkspaceContext:guard,workspaceError:error=>mappedError(error)},
  '@/lib/sites/wordpressContent':{readWordPressContent:read},'./wordpressContent':{readWordPressContent:read,WordPressContentError},
  '@/lib/sites/siteEditAllowance':{siteEditOperation:async(_access,key,hash,operation,cost)=>{assert.equal(cost,10);events.push({type:'billing',operation});billing.push({operation,key,hash});return options.reservationDenied&&operation==='reserve'?{claimed:false,state:'reserved'}:{claimed:true,state:operation==='reserve'?'reserved':operation};}},
  '@/lib/sites/siteWordPressStorage':{siteWordPressTable:()=>table},
  './siteImprovementAi':{loadWordPressAiProfile:async()=>profile},
  './wordpressPreview':{loadWordPressPublicPage:async()=>{events.push({type:'preview'});if(options.previewError)throw new SiteApiError('SITE_CONTENT_UNAVAILABLE',404);return {html:'<main style="color:#121e40">Atelier</main>',metadata:{title:'Nos prestations',headings:[{level:1,text:'Nos prestations'}],images:[],links:[]}};}},
  '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({})},
  '@/lib/aiGatewayClient':{aiGenerateJSON:async request=>{events.push({type:'ai',request});if(options.aiError)throw Error('Provider failed');return options.aiOutput??{summary:'Une palette claire et des titres sobres pour cet atelier.',design:PROPOSED};}},
  './wordpress':{withWordPressRestSession:async(_credentials,_options,fn)=>{try{return await fn(session);}catch(error){if(error?.name==='WordPressContentError')throw error;throw Error('Provider exception sanitized');}}},
 });
 mappedError=load('lib/sites/workspaceAccess.ts').workspaceError;
 const route=load('app/api/sites/wordpress/design/route.ts');
 return {events,billing,state,server:load('lib/sites/wordpressDesignServer.ts'),async post(value){const response=await route.POST(new Request('https://app.example/api/sites/wordpress/design',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value)}));return {status:response.status,data:await response.json()};}};
}
const writes=f=>f.events.filter(e=>e.type==='write');

test('AI suggestion uses the real design model path, reserves once and never writes to WordPress',async()=>{
 const f=fixture(),result=await f.post(suggestion({design:BASE}));
 assert.equal(result.status,200);assert.deepEqual(result.data.design,PROPOSED);assert.match(result.data.summary,/atelier/);
 assert.equal(writes(f).length,0);assert.deepEqual(f.billing.map(e=>e.operation),['reserve','complete']);
 assert.equal(f.billing[0].key,f.billing[1].key);assert.equal(f.billing[0].hash,f.billing[1].hash);
 const ai=f.events.findIndex(e=>e.type==='ai'),reserve=f.events.findIndex(e=>e.type==='billing'&&e.operation==='reserve');assert.ok(reserve<ai);
 const request=f.events[ai].request;assert.equal(request.feature,'sites.improve');assert.equal(request.maxOutputTokens,1200);
 assert.equal(JSON.parse(request.input).scope,'page');assert.deepEqual(f.state.design.page.current,null);
});
test('a site-wide style suggestion is one 5-credit edit and refuses a price set by the client',async()=>{
 const f=fixture();
 assert.equal((await f.post(suggestion({scope:'site',cost:1}))).data.code,'SITE_INVALID_REQUEST');
 assert.deepEqual(f.billing,[]);
 const result=await f.post(suggestion({scope:'site'}));
 assert.equal(result.status,200);
 assert.deepEqual(f.billing.map(e=>e.operation),['reserve','complete']);
 assert.equal(JSON.parse(f.events.find(e=>e.type==='ai').request.input).scope,'site');
 assert.equal(writes(f).length,0);
});
test('invalid AI tokens, unsafe summaries and unchanged suggestions release the credit without writing',async()=>{
 for(const [output,expected] of [
  [{summary:'Palette',design:{...PROPOSED,accent:'javascript:alert(1)'}},'SITE_AI_INVALID_RESPONSE'],
  [{summary:'<script>bad</script>',design:PROPOSED},'SITE_AI_INVALID_RESPONSE'],
  [{summary:'Même style',design:BASE},'SITE_NOTHING_TO_APPLY'],
 ]){
  const f=fixture({aiOutput:output}),result=await f.post(suggestion({design:BASE}));
  assert.equal(result.data.code,expected);assert.deepEqual(f.billing.map(e=>e.operation),['reserve','release']);assert.equal(writes(f).length,0);
 }
});
test('provider and post-generation authority failures release the reservation; denied reservations never call AI',async()=>{
 const failure=fixture({aiError:true});assert.equal((await failure.post(suggestion())).data.code,'SITE_AI_UNAVAILABLE');assert.deepEqual(failure.billing.map(e=>e.operation),['reserve','release']);
 const changed=fixture({guardFailureAt:2});assert.equal((await changed.post(suggestion())).data.code,'SITE_ACCOUNT_CHANGED');assert.deepEqual(changed.billing.map(e=>e.operation),['reserve','release']);
 const denied=fixture({reservationDenied:true});assert.equal((await denied.post(suggestion())).data.code,'SITE_CHANGE_STATE_CONFLICT');assert.ok(!denied.events.some(e=>e.type==='ai'));assert.equal(writes(denied).length,0);
 const preview=fixture({previewError:true});await preview.post(suggestion());assert.deepEqual(preview.billing,[]);assert.ok(!preview.events.some(e=>e.type==='ai'));
});
test('apply requires explicit confirmation and rejects arbitrary CSS, scope, fields and stale revisions before writing',async()=>{
 for(const request of [body({confirm:false}),body({scope:'global'}),body({css:'body{display:none}'}),body({design:{...PROPOSED,font:'url(https://evil.example)'}}),body({contentId:-1})]){
  const f=fixture(),result=await f.post(request);assert.ok(result.status>=400);assert.equal(writes(f).length,0);assert.deepEqual(f.billing,[]);
 }
 for(const extra of [{revision:'e'.repeat(64)},{pageRevision:'e'.repeat(64)},{siteRevision:'e'.repeat(64)},{connectionVersion:2}]){
  const f=fixture(),result=await f.post(body(extra));assert.equal(result.status,409);assert.equal(writes(f).length,0);
 }
});
test('page apply writes only validated design tokens, then independently verifies current, previous and both scopes',async()=>{
 const f=fixture(),result=await f.post(body());assert.equal(result.status,200);
 assert.deepEqual(result.data.state.page.current,PROPOSED);assert.equal(result.data.state.page.revision,NEXT);assert.equal(result.data.state.site.revision,SITE);
 assert.deepEqual(writes(f).map(e=>e.payload),[{scope:'page',operation:'apply',confirm:true,pageRevision:PAGE,siteRevision:SITE,design:PROPOSED}]);
 const write=f.events.findIndex(e=>e.type==='write');assert.equal(f.events[write-1].type,'guard');assert.ok(f.events.slice(write+1).some(e=>e.type==='read'));assert.deepEqual(f.billing,[]);
});
test('the extended stylesheet is opt-in and undo restores the renderer associated with the previous design',async()=>{
 const doc=page();doc.design.renderer=2;doc.design.page=slot(PAGE,BASE);
 for(const item of [doc.design.page,doc.design.site])Object.assign(item,{currentRenderer:1,previousRenderer:1});
 const f=fixture({page:structuredClone(doc)});const result=await f.post(body());
 assert.equal(result.status,200);assert.equal(writes(f)[0].payload.renderer,2);
 assert.equal(result.data.state.page.currentRenderer,2);assert.equal(result.data.state.page.previousRenderer,1);
 const applied=structuredClone(doc);
 Object.assign(applied.design.page,slot(PAGE,PROPOSED,BASE,true),{currentRenderer:2,previousRenderer:1});
 const undo=fixture({page:applied}),request=body({operation:'undo'});delete request.design;
 const restored=await undo.post(request);
 assert.equal(restored.status,200);assert.ok(sameDesign(restored.data.state.page.current,BASE));
 assert.equal(restored.data.state.page.currentRenderer,1);assert.equal(restored.data.state.page.previousRenderer,2);
 const bad=fixture({page:doc,afterWrite:state=>{state.design.page.currentRenderer=1;}});
 assert.equal((await bad.post(body())).data.code,'SITE_RECONCILIATION_REQUIRED');
});
test('site scope requires permission and no active page override; it preserves the page slot',async()=>{
 for(const patch of [{canSite:false},{page:slot(PAGE,BASE)}]){
  const doc=page();Object.assign(doc.design,patch);const f=fixture({page:doc});const result=await f.post(body({scope:'site'}));assert.equal(result.status,403);assert.equal(writes(f).length,0);
 }
 const f=fixture(),result=await f.post(body({scope:'site'}));assert.equal(result.status,200);assert.deepEqual(result.data.state.site.current,PROPOSED);assert.equal(result.data.state.page.revision,PAGE);
 const doc=page();doc.design.canPage=false;const blocked=fixture({page:doc});assert.equal((await blocked.post(body())).status,403);assert.equal(writes(blocked).length,0);
});
test('undo restores the previous validated design, reset clears the current scope and neither consumes AI credits',async()=>{
 const doc=page();doc.design.page=slot(PAGE,PROPOSED,BASE,true);
 const undo=fixture({page:doc}),undoBody=body({operation:'undo'});delete undoBody.design;
 const restored=await undo.post(undoBody);assert.equal(restored.status,200);assert.ok(sameDesign(restored.data.state.page.current,BASE));assert.ok(sameDesign(restored.data.state.page.previous,PROPOSED));assert.deepEqual(undo.billing,[]);
 const reset=fixture({page:doc}),resetBody=body({operation:'reset'});delete resetBody.design;
 const cleared=await reset.post(resetBody);assert.equal(cleared.status,200);assert.equal(cleared.data.state.page.current,null);assert.ok(sameDesign(cleared.data.state.page.previous,PROPOSED));assert.deepEqual(reset.billing,[]);
 const empty=fixture(),invalid=body({operation:'undo'});delete invalid.design;assert.equal((await empty.post(invalid)).status,400);assert.equal(writes(empty).length,0);
});
test('uncertain writes and mismatched read-back require reconciliation and are never retried',async()=>{
 for(const options of [
  {writeThrows:true},{readbackError:true},
  {badReadback:doc=>{doc.design.page.current=BASE;}},
  {badReadback:doc=>{doc.design.page.previous=BASE;}},
  {badReadback:doc=>{doc.design.page.canUndo=false;}},
  {badReadback:doc=>{doc.design.site.revision='e'.repeat(64);}},
  {badReadback:doc=>{doc.revision='e'.repeat(64);}},
 ]){
  const f=fixture(options),result=await f.post(body());assert.equal(result.data.code,'SITE_RECONCILIATION_REQUIRED');assert.equal(writes(f).length,1);assert.deepEqual(f.billing,[]);
 }
});
test('native conflict/permission errors and stale authority retain their fixed errors without any retry',async()=>{
 for(const [writeStatus,code] of [[409,'SITE_CONTENT_CHANGED'],[403,'SITE_PERMISSION_DENIED'],[401,'SITE_PERMISSION_DENIED']]){
  const f=fixture({writeStatus}),result=await f.post(body());assert.equal(result.data.code,code);assert.equal(writes(f).length,1);
 }
 const stale=fixture({guardFailureAt:2,guardCode:'SITE_CONNECTION_CHANGED'});assert.equal((await stale.post(body())).data.code,'SITE_ACCOUNT_CHANGED');assert.equal(writes(stale).length,0);
});
test('unresolved content writes, unavailable storage, private pages and access restrictions prevent design mutations',async()=>{
 for(const [options,request,code] of [
  [{pendingChange:true},body(),'SITE_RECONCILIATION_REQUIRED'],[{pendingChange:true},suggestion(),'SITE_RECONCILIATION_REQUIRED'],
  [{storageError:true},body(),'SITE_STORAGE_UNAVAILABLE'],[{page:{...page(),status:'draft'}},body(),'SITE_CONTENT_UNSUPPORTED'],
  [{denied:true},body(),'SITE_ACCESS_DENIED'],[{limited:true},body(),'RATE_LIMITED'],
 ]){
  const f=fixture(options),result=await f.post(request);assert.equal(result.data.code,code);assert.equal(writes(f).length,0);assert.deepEqual(f.billing,[]);
 }
});
