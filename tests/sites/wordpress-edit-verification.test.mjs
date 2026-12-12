import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

const accountId = 'owned-test-account';
const siteUrl = 'https://atelier.example';
const field = value => ({raw:value,rendered:value});
const target = {id:12,kind:'pages'};
class SiteApiError extends Error { constructor(code,status) { super(code); this.code=code; this.status=status; } }
class WordPressConnectorError extends Error {}

function fixture({initialStatus='proposed',currentTitle='Accueil',echo=true}={}) {
  const calls = [];
  const stored = {id:12,type:'page',status:'publish',slug:'accueil',title:field(currentTitle),excerpt:field(''),
    content:field('<p>Nos prestations</p>'),modified_gmt:'2026-12-01T10:00:00',meta:{}};
  const row = {id:'change',version:1,account_id:accountId,site_url:siteUrl,content_kind:'pages',content_id:12,
    status:initialStatus,before_status:'publish',source:'ai',updated_at:new Date().toISOString()};
  const patch = {title:'Bienvenue'};
  const session = {siteUrl,capabilities:{editPages:true,publishPages:true},redact:value=>value,containsSecret:()=>false,
    async get(path) {calls.push(['GET',path]);return {status:200,data:structuredClone(stored)};},
    async post(path,body) {calls.push(['POST',path]);assert.deepEqual(body,patch);if(echo)stored.title=field(patch.title);return {status:200,data:{id:12}};}};
  const context = {accountId,siteUrl,credentials:{}};
  const load = modules({
    '@/lib/sites/wordpress':{WordPressConnectorError,withWordPressRestSession:(_credentials,_opts,fn)=>fn(session)},
    './wordpress':{WordPressConnectorError},
    './access':{SiteApiError,requireSiteAccess:async()=>({}),requireSiteMutation:async()=>null,readSiteBody:req=>req.json(),siteId:id=>id,siteVersion:n=>n},
    './workspaceAccess':{resolveWorkspaceConnection:async()=>context,workspaceTarget:()=>({}),revalidateWorkspaceContext:async()=>{},siteRevision:v=>v,workspaceErrorCode:e=>e.code},
    './changeStore':{readSiteChange:async()=>row,claimSiteChange:async()=>({...row,status:'applying'}),
      decryptSiteChangePayload:()=>({patch,before:{title:'Accueil'}}),siteChangeDto:v=>({...v,patch}),
      finishSiteChange:async(_ctx,_row,status,afterRevision)=>Object.assign(row,{status,after_revision:afterRevision})},
  });
  const connector=load('lib/sites/wordpressContent.ts'), actions=load('lib/sites/changeActions.ts');
  const request = confirmPublished => new Request('https://app.example/apply',{method:'POST',body:JSON.stringify({version:1,confirmPublished})});
  return {calls,row,stored,connector,actions,request};
}

test('a published edit checks consent and the source revision, writes once and verifies through a separate WordPress read',async()=>{
  const f=fixture();
  f.row.base_revision=(await f.connector.readWordPressContent({},target)).revision;
  f.calls.length=0;
  await assert.rejects(f.actions.applySiteWordPressChange(f.request(false),'change'),{code:'SITE_PUBLISHED_CONFIRMATION_REQUIRED'});
  assert.deepEqual(f.calls,[]);
  const result=await f.actions.applySiteWordPressChange(f.request(true),'change');
  assert.equal(result.change.status,'applied');
  assert.equal(result.document.title.raw,'Bienvenue');
  assert.deepEqual(f.calls.map(([verb])=>verb),['GET','POST','GET']);
  await f.actions.applySiteWordPressChange(f.request(true),'change');
  assert.deepEqual(f.calls.map(([verb])=>verb),['GET','POST','GET','GET']);
  f.stored.title=field('Nouvelle modification WordPress');
  await assert.rejects(f.actions.reconcileSiteWordPressChange(f.request(true),'change'),{code:'SITE_CONTENT_CHANGED'});
  assert.equal(f.calls.filter(([verb])=>verb==='POST').length,1);
});

test('a successful WordPress POST whose content does not match the proposal stays unverified and is never resent during reconciliation',async()=>{
  const f=fixture({echo:false});
  f.row.base_revision=(await f.connector.readWordPressContent({},target)).revision;
  await assert.rejects(f.actions.applySiteWordPressChange(f.request(true),'change'),{code:'SITE_RECONCILIATION_REQUIRED'});
  assert.equal(f.row.status,'reconcile_required');
  const result=await f.actions.reconcileSiteWordPressChange(f.request(true),'change');
  assert.equal(result.change.status,'reconcile_required');
  assert.equal(result.document.title.raw,'Accueil');
  assert.equal(f.calls.filter(([verb])=>verb==='POST').length,1);
});

test('AI distinguishes unclear and unsupported instructions, preserves quoted titles and refuses unrelated fields',async()=>{
  const f=fixture(),doc=await f.connector.readWordPressContent({},target);
  const query={select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},async maybeSingle(){return {data:{},error:null};}};
  let answer;
  const load=modules({
    '@/lib/supabaseAdmin':{supabaseAdmin:{from:()=>query}},
    '@/lib/aiGatewayClient':{aiGenerateJSON:async options=>{
      assert.deepEqual(JSON.parse(options.input).allowedFields,['title']);
      assert.ok(options.responseSchema.schema.required.includes('outcome'));return answer;
    }},
    '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({}),getAiFeaturePolicy:()=>({maxOutputTokens:1280})},
    './access':{SiteApiError}, './siteWordPressStorage':{}, '@/lib/oauthCrypto':{},
    '@/lib/sites/wordpress':{WordPressConnectorError}, './wordpressSeo':{auditWordPressSeo:()=>({findings:[]})},
  });
  const model=load('lib/sites/siteImprovementAi.ts');
  for(const [outcome,title,content,code] of [
    ['clarify',null,null,'SITE_WORDPRESS_REQUEST_UNCLEAR'],['unsupported',null,null,'SITE_WORDPRESS_REQUEST_UNSUPPORTED'],
    ['ready','Un autre titre',null,'SITE_AI_INVALID_RESPONSE'],['ready','Bienvenue','<p>Autre texte</p>','SITE_AI_INVALID_RESPONSE'],
    ['unchanged',null,null,'SITE_NOTHING_TO_APPLY'],['ready','Bienvenue',null,null],
  ]){
    answer={outcome,summary:'Titre d’accueil',patch:{title,content,excerpt:null}};
    const operation=model.generateSiteImprovement(accountId,doc,'Change le titre en « Bienvenue »','fr');
    if(code) await assert.rejects(operation,{code});
    else assert.deepEqual((await operation).patch,{title:'Bienvenue'});
  }
});
