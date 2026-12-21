import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { modules } from './page-selection.fixture.mjs';
import * as faq from './wordpress-seo-faq.fixture.mjs';

const intro = '<!-- wp:paragraph -->\n<p>Commencez ici.</p>\n<!-- /wp:paragraph -->\n\n';
const heading = '<!-- wp:heading {"level":3} -->\n<h3 class="wp-block-heading" id="services">Nos <em>services</em></h3>\n<!-- /wp:heading -->';
const last = '\n\n<!-- wp:paragraph -->\n<p>Contactez <a href="/contact">notre atelier</a>.</p>\n<!-- /wp:paragraph -->';
const before = intro + heading + last;
const alignedHeading = heading.replace('{"level":3}', '{"level":3,"style":{"typography":{"textAlign":"center"}}}').replace('wp-block-heading"', 'wp-block-heading has-text-align-center"');
const after = intro + alignedHeading + last;
const request = {block:'heading',text:'Nos services',direction:'center'};
const alignment = {operation:{...request,version:1,format:'typography'},reverse:false};
const empty = {title:null,excerpt:null,content:null};
const target = {id:21,kind:'pages'};
const area = {accountId:'owned-account',actorId:'member',connection:{id:'wp'},credentials:{},siteUrl:'https://owned.example'};
const field = value => ({raw:value,rendered:value});
class SiteApiError extends Error {constructor(code,status=400){super(code);this.code=code;this.status=status;}}
class WordPressConnectorError extends Error {}

function fixture(raw=before) {
  const rows = new Map(), writes = [], reads = [];
  const stored = {id:21,type:'page',status:'publish',slug:'accueil',title:field('Accueil'),excerpt:field(''),content:field(raw),meta:{}};
  const state = {format:'typography',normalize:false,answer:{outcome:'align',alignment:request,summary:'Centrer le titre Nos services.',patch:empty}};
  const session = {siteUrl:area.siteUrl,capabilities:{editPages:true,publishPages:true},redact:v=>v,containsSecret:()=>false,
    async get(path){
      reads.push(path);
      if (path.startsWith('wp/v2/block-types/core/')) {
        const block=path.split('/').pop();
        return {status:200,data:{name:'core/'+block,...(state.format==='typography'?{supports:{typography:{textAlign:true}}}:state.format==='legacy'?{attributes:{[block==='heading'?'textAlign':'align']:{type:'string'}}}:{})}};
      }
      assert.equal(path,'wp/v2/pages/21');return {status:200,data:structuredClone(stored)};
    },
    async post(path,body) {assert.equal(path,'wp/v2/pages/21');assert.deepEqual(Object.keys(body),['content']);writes.push(body.content);
      const saved=state.normalize?body.content.replace('has-text-align-center',''):body.content;
      stored.content={raw:saved,rendered:saved.replace(/<!--[\s\S]*?-->/gu,'')};
      if(state.stripRendered)stored.content.rendered=stored.content.rendered.replace('has-text-align-center','');
      return {status:200,data:{id:21}};}};
  function table(){
    let payload, id, update=false;
    return {insert(data){payload=data;return this;},update(data){payload=data;update=true;return this;},select(){return this;},in(){return this;},order(){return this;},
      range(){return {data:[],error:null};},eq(key,value){if(key==='id')id=value;return this;},
      single(){const row=update?Object.assign({},rows.get(id),payload):{version:1,restored_from_id:null,after_revision:null,updated_at:new Date().toISOString(),...payload};rows.set(row.id,row);return {data:row};},
      maybeSingle(){return update?this.single():{data:rows.get(id)};}};
  }
  const profile={select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},maybeSingle(){return {data:{},error:null};}};
  const operations=new Map();state.models=0;state.remaining=50;
  const editDatabase={rpc(name,args){assert.equal(name,'inrcy_site_workspace_edit_operation');assert.equal(args.p_account_id,area.accountId);return {abortSignal:async()=>{
    const old=operations.get(args.p_key),event=args.p_event,cost=args.p_cost;
    assert.ok(cost===10||cost===30);
    if(old&&(old.hash!==args.p_input_hash||old.actor!==args.p_actor_id||old.cost!==cost))return {error:{message:'SITE_EDIT_WINDOW_CONFLICT'}};
    if(event==='reserve'&&old)return {data:{state:old.state,claimed:false}};
    if(event==='reserve'&&state.remaining<cost)return {error:{message:'SITE_EDIT_WINDOW_EXHAUSTED'}};
    const value=event==='reserve'?'reserved':event==='complete'?'completed':'released';
    if(!old)state.remaining-=cost;
    if(event==='release'&&old?.state==='reserved')state.remaining+=cost;
    operations.set(args.p_key,{state:value,hash:args.p_input_hash,actor:args.p_actor_id,cost});
    if(event==='reserve')state.onReserve?.();
    return {data:{state:value,claimed:true}};
  }};}};
  const workspace={revalidateWorkspaceContext:async()=>{},resolveWorkspaceConnection:async actor=>({...area,actorId:actor.actorId}),siteContentKind:v=>v,siteContentId:v=>v,siteRevision:v=>v,workspaceTarget:()=>({}),workspaceError:e=>Response.json({error:e.code},{status:e.status||422}),workspaceErrorCode:e=>e.code==='WP_CONTENT_REVISION_CONFLICT'?'SITE_CONTENT_CHANGED':e.code};
  const access={SiteApiError,requireSiteAccess:async()=>({...area,actorId:state.actor??area.actorId}),requireSiteMutation:async()=>null,readSiteBody:req=>req.json(),siteId:v=>v,siteVersion:v=>v,siteJson:v=>Response.json(v)};
  const connector={WordPressConnectorError,verifyWordPressCompanion:async()=>{},withWordPressRestSession:(_credentials,_opts,fn)=>fn(session)};
  const load=modules({'./access':access,'@/lib/sites/access':access,'./workspaceAccess':workspace,'@/lib/sites/workspaceAccess':workspace,'./wordpress':connector,'@/lib/sites/wordpress':connector,
    '@/lib/sites/wordpressPreview':{loadWordPressPublicPage:async()=>({metadata:state.publicPage})},
    './siteWordPressStorage':{siteWordPressTable:table},'@/lib/aiUsageQuota':{reserveAiCredits:async()=>({reservation:{}}),commitAiCredits:async()=>{},rollbackAiCredits:async()=>{}},
    '@/lib/supabaseAdmin':{supabaseAdmin:{from:()=>profile,...editDatabase}},'@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({}),getAiFeaturePolicy:()=>({maxOutputTokens:1280})},
    '@/lib/aiGatewayClient':{aiGenerateJSON:async options=>{state.models++;state.prompt=JSON.parse(options.input);await state.onModel?.();
      assert.ok(options.responseSchema.schema.required.includes(Object.hasOwn(state.prompt,'action')?'action':Object.hasOwn(state.prompt,'text')?'text':state.prompt.pageSignals?.code?'edits':'alignment'));return state.answer;}},
    './wordpressSeo':modules()('lib/sites/wordpressSeo.ts')});
  const api=load('app/api/sites/wordpress/proposals/route.ts'),content=load('lib/sites/wordpressContent.ts'), actions=load('lib/sites/changeActions.ts'),store=load('lib/sites/changeStore.ts');
  const body=data=>new Request('https://app.example/api/sites/wordpress',{method:'POST',body:JSON.stringify(data),signal:state.browserSignal});
  async function propose(custom={}) {
    const doc=await content.readWordPressContent({},target);
    const request=body({kind:'pages',contentId:21,revision:doc.revision,mode:'ai',instruction:'Centre le titre « Nos services »',locale:'fr',...custom});
    if(state.progress)request.headers.set('accept','application/x-ndjson');
    const response=await api.POST(request);
    if(state.progress){
      assert.match(response.headers.get('content-type'),/^application\/x-ndjson/);
      const entries=(await response.text()).trim().split('\n').map(line=>JSON.parse(line));
      const {result}=entries.pop();
      state.progress.push(...entries.map(item=>item.progress));
      return result;
    }
    return response.json();
  }
  return {state,stored,rows,writes,reads,propose,content,actions,store,body,load};
}

test('the normal proposal, apply and restore routes retain adjacent Gutenberg blocks byte-for-byte, across encrypted history',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const f=fixture(), {change}=await f.propose();
  assert.equal((await f.propose()).change.id,change.id);
  f.state.actor='second authorized member';
  assert.equal((await f.propose()).change.id,change.id);
  f.state.actor=area.actorId;
  assert.equal(f.state.remaining,40);assert.equal(f.state.models,1);
  assert.deepEqual(change.patch,{content:after});assert.deepEqual(change.before,{content:before});assert.equal(change.alignment,undefined);
  assert.deepEqual(f.store.decryptSiteChangePayload(f.rows.get(change.id)).alignment,alignment);
  const confirm=()=>f.body({version:f.rows.get(change.id).version,confirmPublished:true});
  await assert.rejects(f.actions.applySiteWordPressChange(f.body({version:1,confirmPublished:false}),change.id),{code:'SITE_PUBLISHED_CONFIRMATION_REQUIRED'});
  const applied=await f.actions.applySiteWordPressChange(confirm(),change.id);
  assert.equal(applied.document.content.raw,after);assert.equal(applied.document.revision,applied.change.afterRevision);
  assert.deepEqual(f.reads.slice(-3),['wp/v2/pages/21','wp/v2/block-types/core/heading','wp/v2/pages/21']);
  await f.actions.applySiteWordPressChange(confirm(),change.id);assert.deepEqual(f.writes,[after]);
  f.stored.title=field('Nouvelle révision');
  await assert.rejects(f.actions.applySiteWordPressChange(confirm(),change.id),{code:'SITE_CONTENT_CHANGED'});
  await assert.rejects(f.actions.restoreSiteWordPressChange(confirm(),change.id),{code:'SITE_CONTENT_CHANGED'});
  f.stored.title=field('Accueil');
  f.stored.content.rendered=f.stored.content.rendered.replace('has-text-align-center','');
  await assert.rejects(f.actions.applySiteWordPressChange(confirm(),change.id),{code:'SITE_CONTENT_CHANGED'});
  const restored=await f.actions.restoreSiteWordPressChange(confirm(),change.id);
  assert.equal(restored.document.content.raw,before);assert.equal(f.rows.get(change.id).status,'reverted');assert.deepEqual(f.writes,[after,before]);
  assert.equal(f.state.remaining,40);
});

test('a targeted native AI change survives encrypted review, explicit publication and restoration without touching sibling blocks',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const f=fixture(), start=before.indexOf('notre atelier'), end=start+'notre atelier'.length;
  const instruction=`[WP:content:${start}:${end}] Précise le libellé.`;
  f.state.answer={outcome:'ready',summary:'Lien de contact précisé.',text:'notre équipe'};
  const {change}=await f.propose({instruction});
  const improved=before.replace('notre atelier','notre équipe');
  assert.deepEqual(change.patch,{content:improved});
  assert.equal(f.state.prompt.text,'notre atelier');
  assert.equal((await f.propose({instruction})).change.id,change.id);
  assert.equal(f.state.models,1);
  assert.equal(f.state.remaining,40);
  assert.deepEqual(f.writes,[]);
  const confirm=()=>f.body({version:f.rows.get(change.id).version,confirmPublished:true});
  await assert.rejects(f.actions.applySiteWordPressChange(f.body({version:1}),change.id),{code:'SITE_PUBLISHED_CONFIRMATION_REQUIRED'});
  const published=await f.actions.applySiteWordPressChange(confirm(),change.id);
  assert.equal(published.document.content.raw,improved);
  const restored=await f.actions.restoreSiteWordPressChange(confirm(),change.id);
  assert.equal(restored.document.content.raw,before);
  assert.deepEqual(f.writes,[improved,before]);
});

test('targeted AI proposals reject stale revisions on both sides of the provider call and return unused credits',async()=>{
  const f=fixture(), start=before.indexOf('services</em>');
  const instruction=`[WP:content:${start}:${start+8}] Reformule ce mot.`;
  f.state.answer={outcome:'ready',summary:'Terme précisé.',text:'prestations'};
  assert.equal((await f.propose({instruction,revision:'b'.repeat(64)})).error,'SITE_CONTENT_CHANGED');
  assert.equal(f.state.models,0);
  f.state.onModel=()=>{f.stored.title=field('Nouvelle révision');};
  assert.equal((await f.propose({instruction})).error,'SITE_CONTENT_CHANGED');
  assert.equal(f.state.models,1);
  assert.equal(f.state.remaining,50);
  assert.equal(f.rows.size,0);
  assert.deepEqual(f.writes,[]);
});

const firstParagraph='<!-- wp:paragraph -->\n<p>Premier paragraphe</p>\n<!-- /wp:paragraph -->';
const secondParagraph='<!-- wp:paragraph -->\n<p>Second paragraphe</p>\n<!-- /wp:paragraph -->';
const originalOrder=firstParagraph+'\n\n'+secondParagraph;
const movedOrder=secondParagraph+'\n\n'+firstParagraph;
const up={kind:'up',start:originalOrder.indexOf(secondParagraph)};
const moveRequest={mode:'manual',patch:{content:movedOrder},instruction:'Monter le paragraphe',blockOperation:up};

test('AI structural proposals are encrypted, billed once, require confirmation and roll back exactly',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const start=originalOrder.indexOf('Second paragraphe');
  const instruction='[WP:content:'+start+':'+(start+17)+'] Monte ce paragraphe.';
  const f=fixture(originalOrder);
  f.state.answer={outcome:'ready',summary:'Le second paragraphe passe en premier.',action:'up',text:null,color:null};
  const {change}=await f.propose({instruction});
  assert.equal(change.source,'ai');
  assert.equal(change.blockProof,undefined);
  assert.deepEqual(change.patch,{content:movedOrder});
  assert.equal((await f.propose({instruction})).change.id,change.id);
  const proof=id=>f.store.decryptSiteChangePayload(f.rows.get(id)).blockProof;
  assert.deepEqual(proof(change.id),{operation:up,reverse:false});
  assert.equal(f.state.models,1);
  assert.equal(f.state.remaining,40);
  assert.deepEqual(f.writes,[]);
  const confirm=()=>f.body({version:f.rows.get(change.id).version,confirmPublished:true});
  await assert.rejects(f.actions.applySiteWordPressChange(f.body({version:1}),change.id),{code:'SITE_PUBLISHED_CONFIRMATION_REQUIRED'});
  const applied=await f.actions.applySiteWordPressChange(confirm(),change.id);
  assert.equal(applied.document.content.raw,movedOrder);
  const restored=await f.actions.restoreSiteWordPressChange(confirm(),change.id);
  assert.equal(restored.document.content.raw,originalOrder);
  assert.deepEqual(proof(restored.change.id),{operation:up,reverse:true});
  assert.deepEqual(f.writes,[movedOrder,originalOrder]);
  assert.equal(f.state.remaining,40);
});

test('a different AI action or stale block request never incurs a charge or writes to WordPress',async()=>{
  const f=fixture(originalOrder);
  f.state.answer={outcome:'ready',summary:'Suppression.',action:'remove',text:null,color:null};
  assert.equal((await f.propose({instruction:'[BLOCK:0] Supprime ce bloc'.padEnd(2000,' ')+'sauf le titre'})).error,'SITE_WORDPRESS_REQUEST_UNCLEAR');
  assert.equal((await f.propose({instruction:'[BLOCK:0] Déplace ce bloc vers le bas.'})).error,'SITE_AI_INVALID_RESPONSE');
  assert.equal(f.state.remaining,50);
  assert.equal((await f.propose({instruction:'[BLOCK:0] Supprime ce bloc.',revision:'b'.repeat(64)})).error,'SITE_CONTENT_CHANGED');
  assert.equal(f.state.models,1);
  f.state.onModel=()=>{f.stored.title=field('Nouvelle révision');};
  assert.equal((await f.propose({instruction:'[BLOCK:0] Supprime ce bloc.'})).error,'SITE_CONTENT_CHANGED');
  assert.equal(f.state.remaining,50);
  assert.equal(f.rows.size,0);
  assert.deepEqual(f.writes,[]);
});

test('a manual Gutenberg move is proved before saving, encrypted, applied once and reversed from history',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const f=fixture(originalOrder), {change}=await f.propose(moveRequest);
  assert.equal(change.source,'manual');
  assert.deepEqual(change.before,{content:originalOrder});
  assert.deepEqual(change.patch,{content:movedOrder});
  assert.equal(change.blockProof,undefined);
  const proof=id=>f.store.decryptSiteChangePayload(f.rows.get(id)).blockProof;
  assert.deepEqual(proof(change.id),{operation:up,reverse:false});
  assert.deepEqual(f.writes,[]);
  const confirm=()=>f.body({version:f.rows.get(change.id).version,confirmPublished:true});
  await assert.rejects(f.actions.applySiteWordPressChange(f.body({version:1}),change.id),{code:'SITE_PUBLISHED_CONFIRMATION_REQUIRED'});
  const applied=await f.actions.applySiteWordPressChange(confirm(),change.id);
  assert.equal(applied.document.content.raw,movedOrder);
  await f.actions.applySiteWordPressChange(confirm(),change.id);
  assert.deepEqual(f.writes,[movedOrder]);
  f.stored.title=field('Révision concurrente');
  await assert.rejects(f.actions.applySiteWordPressChange(confirm(),change.id),{code:'SITE_CONTENT_CHANGED'});
  await assert.rejects(f.actions.restoreSiteWordPressChange(confirm(),change.id),{code:'SITE_CONTENT_CHANGED'});
  f.stored.title=field('Accueil');
  const restored=await f.actions.restoreSiteWordPressChange(confirm(),change.id);
  assert.equal(restored.document.content.raw,originalOrder);
  assert.deepEqual(proof(restored.change.id),{operation:up,reverse:true});
  assert.equal(f.rows.get(change.id).status,'reverted');
  assert.deepEqual(f.writes,[movedOrder,originalOrder]);
  assert.equal(f.state.models,0);
  assert.equal(f.state.remaining,50);
});

test('a Gutenberg operation cannot smuggle a second edit, a reverse proof, a different field or an AI request',async()=>{
  const f=fixture(originalOrder);
  for (const invalid of [{mode:'ai'},{blockOperation:null},{blockOperation:[up]},{blockOperation:{...up,start:-1}},
    {blockProof:{operation:up,reverse:true}},{alignment},{patch:{title:'Autre'}},{patch:{title:'Accueil',content:movedOrder}},
    {patch:{content:movedOrder.replace('Premier','Autre')}},{patch:{content:movedOrder+'<p>Autre</p>'}}]) {
    const result=await f.propose({...moveRequest,...invalid});
    assert.ok(['SITE_INVALID_REQUEST','SITE_INVALID_PATCH','WP_CONTENT_MARKUP_CHANGE_REFUSED','WP_CONTENT_EDITOR_UNSUPPORTED'].includes(result.error),JSON.stringify(result));
  }
  assert.equal(f.rows.size,0);
  assert.equal(f.state.models,0);
  assert.equal(f.state.remaining,50);
  assert.deepEqual(f.writes,[]);
});

test('collaborators submitting the same revision concurrently share one charge, model call and recoverable proposal',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const f=fixture(), started=Promise.withResolvers(), finish=Promise.withResolvers();
  f.state.onModel=()=>{started.resolve();return finish.promise;};
  const first=f.propose();
  await started.promise;
  f.state.actor='second authorized member';
  try { assert.equal((await f.propose()).error,'SITE_CHANGE_STATE_CONFLICT'); }
  finally { finish.resolve(); }
  const {change}=await first;
  assert.equal((await f.propose()).change.id,change.id);
  assert.equal(f.state.remaining,40);assert.equal(f.state.models,1);
  assert.equal(f.rows.size,1);assert.deepEqual(f.writes,[]);
});

test('exhaustion refuses the WordPress provider while manual proposal creation remains available',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const f=fixture();f.state.remaining=0;
  assert.equal((await f.propose()).error,'SITE_AI_EDITS_EXHAUSTED');
  const saved=await f.propose({mode:'manual',patch:{title:'Un titre manuel'}});
  assert.equal(saved.change.patch.title,'Un titre manuel');assert.equal(f.state.models,0);assert.equal(f.rows.size,1);
});

test('a definitive refusal releases the credits, while a lost provider reply retains its reservation and never dispatches twice',async()=>{
  for(const [outcome,code] of [['clarify','SITE_WORDPRESS_REQUEST_UNCLEAR'],['unsupported','SITE_WORDPRESS_REQUEST_UNSUPPORTED'],['unchanged','SITE_NOTHING_TO_APPLY']]){
    const f=fixture();f.state.answer={outcome,alignment:null,summary:'Une précision est nécessaire.',patch:empty};
    assert.equal((await f.propose()).error,code);
    assert.equal(f.state.remaining,50);assert.equal(f.rows.size,0);assert.deepEqual(f.writes,[]);
  }
  const f=fixture();f.state.onModel=()=>{throw Error('response lost after dispatch');};
  assert.equal((await f.propose()).error,'SITE_AI_UNAVAILABLE');
  assert.equal((await f.propose()).error,'SITE_CHANGE_STATE_CONFLICT');
  assert.equal(f.state.remaining,40);assert.equal(f.state.models,1);
});

test('a proved browser cancellation before dispatch releases the credits; a lost browser after dispatch can recover the same stored proposal',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const early=fixture(),earlyBrowser=new AbortController();early.state.browserSignal=earlyBrowser.signal;early.state.onReserve=()=>earlyBrowser.abort();
  await early.propose();assert.equal(early.state.remaining,50);assert.equal(early.state.models,0);assert.equal(early.rows.size,0);
  const late=fixture(),lateBrowser=new AbortController();late.state.browserSignal=lateBrowser.signal;late.state.onModel=()=>lateBrowser.abort();
  const accepted=await late.propose();late.state.browserSignal=undefined;
  assert.ok(accepted.change);assert.equal((await late.propose()).change.id,accepted.change.id);
  assert.equal(late.state.remaining,40);assert.equal(late.state.models,1);assert.equal(late.writes.length,0);
});

test('the typed adapter supports legacy blocks, a modern block with a width, and native headings inside groups',()=>{
  const {load}=fixture(), {alignWordPressBlock}=load('lib/sites/wordpressBlockAlignment.ts');
  const paragraph='<!-- wp:paragraph {"align":"right"} -->\n<p class="has-text-align-right">A &amp; B</p>\n<!-- /wp:paragraph -->';
  const operation={version:1,format:'legacy',block:'paragraph',text:'A & B',direction:'left'};
  assert.equal(alignWordPressBlock(paragraph,operation),paragraph.replaceAll('right','left'));
  const wide='<!-- wp:paragraph {"align":"wide"} --><p class="alignwide">A &amp; B</p><!-- /wp:paragraph -->';
  assert.equal(alignWordPressBlock(wide,{...operation,format:'typography'}),wide.replace('"wide"}','"wide","style":{"typography":{"textAlign":"left"}}}').replace('alignwide"','alignwide has-text-align-left"'));
  const group='<!-- wp:group --><div class="wp-block-group">'+before+'</div><!-- /wp:group -->';
  assert.equal(alignWordPressBlock(group,alignment.operation),group.replace(heading,alignedHeading));
});

test('ambiguous targets, external builders, locked or bound blocks, absent registration and untrusted markup cannot prepare a design write',async()=>{
  for(const [raw,code] of [[before+heading,'SITE_WORDPRESS_REQUEST_UNCLEAR'],[before.replace('Nos <em>services','Nos autres <em>services'),'SITE_WORDPRESS_REQUEST_UNCLEAR'],
    ['<!-- wp:group {"templateLock":"contentOnly"} --><div>'+before+'</div><!-- /wp:group -->','SITE_WORDPRESS_REQUEST_UNSUPPORTED'],
    [before.replace('"level":3','"level":3,"metadata":{"bindings":{"content":{"source":"core/post-meta"}}}'),'SITE_WORDPRESS_REQUEST_UNSUPPORTED'],
    ['<!-- wp:vendor/card --><div>'+heading+'</div><!-- /wp:vendor/card -->','SITE_WORDPRESS_REQUEST_UNSUPPORTED'],
    ['<div class="elementor-element">Nos services</div>','SITE_WORDPRESS_REQUEST_UNSUPPORTED'],
    ['[et_pb_section]Nos services[/et_pb_section]','SITE_WORDPRESS_REQUEST_UNSUPPORTED'],
    [alignedHeading,'SITE_NOTHING_TO_APPLY']]){
    const f=fixture(raw);assert.equal((await f.propose()).error,code);assert.deepEqual(f.writes,[]);assert.equal(f.rows.size,0);
  }
  let f=fixture();f.state.format=null;assert.equal((await f.propose()).error,'SITE_WORDPRESS_REQUEST_UNSUPPORTED');
  f=fixture();f.state.answer.patch={...empty,content:after};assert.equal((await f.propose()).error,'SITE_AI_INVALID_RESPONSE');
  f=fixture();f.state.answer.alignment={...request,direction:'justify'};assert.equal((await f.propose()).error,'SITE_AI_INVALID_RESPONSE');
  f=fixture();f.state.answer.alignment={...request,direction:'right'};assert.equal((await f.propose()).error,'SITE_AI_INVALID_RESPONSE');
  f=fixture();f.state.answer={outcome:'ready',summary:'Texte',patch:{...empty,title:'Autre'}};assert.equal((await f.propose()).error,'SITE_AI_INVALID_RESPONSE');
  f.state.answer={outcome:'align',summary:'Titre',patch:empty};
  f.state.answer.alignment=request;assert.equal((await f.propose({instruction:'Centre le titre'})).error,'SITE_WORDPRESS_REQUEST_UNCLEAR');
  const doc=await f.content.readWordPressContent({},target);
  assert.throws(()=>f.content.validateWordPressContentPatch(doc,{content:after}),{code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'});
  assert.throws(()=>f.content.validateWordPressContentPatch(doc,{content:after.replace('Commencez','Autre')},alignment),{code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'});
  assert.throws(()=>f.content.validateWordPressContentPatch(doc,{content:after,title:'Autre'},alignment),{code:'WP_CONTENT_EDITOR_UNSUPPORTED'});
});

test('a concurrent content change, changed block registration or a provider rewrite never confirms an alignment',async()=>{
  const f=fixture(), initial=await f.content.readWordPressContent({},target);
  const update=()=>f.content.updateWordPressContent({},{...target,expectedRevision:initial.revision,patch:{content:after},allowPublishedUpdate:true},{alignment});
  f.stored.content=field(before+' ');await assert.rejects(update(),{code:'WP_CONTENT_REVISION_CONFLICT'});
  f.stored.content=field(before);f.state.format='legacy';await assert.rejects(update(),{code:'WP_CONTENT_EDITOR_UNSUPPORTED'});assert.deepEqual(f.writes,[]);
  f.state.format='typography';f.state.normalize=true;await assert.rejects(update(),{code:'WP_CONTENT_VERIFICATION_FAILED',outcome:'applied-unverified'});
  assert.deepEqual(f.writes,[after]);
});

test('a failed preflight reuses the saved edit and its credit, checks the new version and never repeats a verified write',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const f=fixture(),{change}=await f.propose();
  const apply=(version,confirmPublished=true)=>f.actions.applySiteWordPressChange(f.body({version,confirmPublished}),change.id);
  f.state.format='legacy';
  await assert.rejects(apply(change.version),{code:'WP_CONTENT_EDITOR_UNSUPPORTED'});
  f.state.format='typography';
  const {change:saved}=await f.propose();
  assert.equal(saved.id,change.id);assert.equal(saved.status,'failed');assert.ok(saved.version>change.version);
  assert.equal(saved.baseRevision,change.baseRevision);
  await assert.rejects(apply(change.version),{code:'SITE_CHANGE_STATE_CONFLICT'});
  await assert.rejects(apply(saved.version,false),{code:'SITE_PUBLISHED_CONFIRMATION_REQUIRED'});
  assert.deepEqual(f.writes,[]);
  assert.equal((await apply(saved.version)).change.status,'applied');
  await apply(saved.version);
  assert.deepEqual(f.writes,[after]);assert.equal(f.state.remaining,40);assert.equal(f.state.models,1);
});

test('a provider filter that strips the class in rendered HTML prevents verification even when the saved source matches',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const f=fixture(),{change}=await f.propose();f.state.stripRendered=true;
  const confirm=()=>f.body({version:f.rows.get(change.id).version,confirmPublished:true});
  await assert.rejects(f.actions.applySiteWordPressChange(confirm(),change.id),{code:'SITE_RECONCILIATION_REQUIRED'});
  const pending=await f.actions.reconcileSiteWordPressChange(confirm(),change.id);
  assert.equal(pending.document.content.raw,after);assert.equal(pending.change.status,'reconcile_required');
  f.stored.content.rendered=after.replace(/<!--[\s\S]*?-->/gu,'');
  const verified=await f.actions.reconcileSiteWordPressChange(confirm(),change.id);
  assert.equal(verified.change.status,'applied');assert.deepEqual(f.writes,[after]);
});

test('SEO uses the current audit, requires user review and posts only the verified WordPress text once',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const f=fixture(), instruction='Améliore le référencement des services de cet atelier.';
  const improved=before.replace('Commencez ici.', 'Découvrez les services de notre atelier.');
  f.state.answer={outcome:'ready',summary:'Présentation des services',alignment:null,patch:{...empty,content:improved}};
  const {change}=await f.propose({instruction,objective:'seo'});
  assert.equal(f.state.prompt.objective,'seo');
  assert.equal(f.state.prompt.pageSignals.headingCounts.h3,1);
  assert.equal(f.state.prompt.pageSignals.pluginFieldsWritable,false);
  assert.equal(f.state.prompt.pageSignals.links.internal,1);
  assert.equal(change.status,'proposed');
  assert.deepEqual(change.patch,{content:improved});
  const replay=await f.propose({instruction,objective:'seo'});
  assert.equal(replay.change.id,change.id);
  assert.equal(replay.replayed,true);
  assert.equal(f.state.models,1);
  assert.equal(f.state.remaining,20);
  assert.notEqual((await f.propose({instruction})).change.id,change.id);
  assert.equal(f.state.remaining,10);
  assert.deepEqual(f.writes,[]);
  await assert.rejects(f.actions.applySiteWordPressChange(f.body({version:1,confirmPublished:false}),change.id),{code:'SITE_PUBLISHED_CONFIRMATION_REQUIRED'});
  assert.deepEqual(f.writes,[]);
  const confirm=()=>f.body({version:f.rows.get(change.id).version,confirmPublished:true});
  const result=await f.actions.applySiteWordPressChange(confirm(),change.id);
  assert.equal(result.document.content.raw,improved);
  assert.equal(result.document.status,'publish');
  await f.actions.applySiteWordPressChange(confirm(),change.id);
  assert.deepEqual(f.writes,[improved]);
});

test('SEO never changes prices, links, layout or plugin settings, and releases unusable proposals',async()=>{
  for (const [outcome,content] of [['ready','<p>Prix 500 €</p>'],['ready','<p><a href="/news">Prix 50 €</a></p>'],['align',null]]){
    const f=fixture('<p>Prix 50 €</p>');
    f.state.answer={outcome,summary:'Tarifs',alignment:null,patch:{...empty,content}};
    const r=await f.propose({instruction:'Optimiser le référencement',objective:'seo'});
    assert.equal(r.error,'SITE_AI_INVALID_RESPONSE');
    assert.equal(f.state.remaining,50);
    assert.deepEqual(f.writes,[]);
  }
  const f=fixture();
  assert.equal((await f.propose({mode:'manual',objective:'seo'})).error,'SITE_INVALID_REQUEST');
  assert.equal((await f.propose({objective:'theme'})).error,'SITE_INVALID_REQUEST');
  assert.equal((await f.propose({objective:'seo',cost:5})).error,'SITE_INVALID_REQUEST');
  assert.equal((await f.propose({instruction:'[SEO:title] Améliore le titre'})).error,'SITE_INVALID_REQUEST');
  f.state.remaining=29;
  assert.equal((await f.propose({objective:'seo',instruction:'[SEO:title] Améliore le titre'})).error,'SITE_AI_EDITS_EXHAUSTED');
  assert.equal(f.state.remaining,29);
  assert.equal(f.state.models,0);
});

test('a public 80/100 FAQ targets visible paragraphs, rejects cosmetic edits for free and verifies the unchanged title and H1',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  for(const scenario of ['no-op','stale','gain']){
    const f=fixture(faq.raw);
    f.stored.title=field(faq.title);
    f.stored.link=faq.url;
    f.state.publicPage=faq.metadata();
    const doc=await f.content.readWordPressContent({},target), audit=faq.inspect(doc);
    assert.ok(doc.content.editableRanges.length);
    assert.deepEqual([audit.score,audit.quality.technicalScore,audit.quality.contentScore],[80,100,87]);
    assert.deepEqual(audit.metrics.topicAlignment,{title:{status:'pass',matched:2,terms:3},h1:{status:'warning',matched:0,terms:3}});
    const priority=f.load('app/dashboard/sites/wordPressSeoQuality.ts').primaryWordPressSeoAction(audit,false);
    assert.equal(priority.code,'SEO_TOPIC_ALIGNMENT');
    assert.deepEqual(priority.action.fields,['content']);
    const request={objective:'seo',instruction:scenario==='gain'?'[SEO:all] Optimise la page':priority.action.instruction};
    if(scenario==='gain')f.state.progress=[];
    const replacement=scenario==='no-op'?faq.intro.replace('accompagne','aide'):faq.improved;
    f.state.answer={outcome:'ready',summary:'Précision du sujet',edits:[{key:'p'+faq.raw.indexOf(faq.intro),text:replacement}]};
    if(scenario==='stale')f.state.publicPage=faq.metadata(faq.raw.replace(faq.intro,faq.improved));
    const result=await f.propose(request);
    if(scenario!=='gain'){
      assert.equal(result.error,'SITE_NOTHING_TO_APPLY');
      assert.equal(f.state.models,scenario==='stale'?0:1);
      assert.equal(f.state.remaining,50);
      assert.equal(f.rows.size,0);
      assert.deepEqual(f.writes,[]);
      continue;
    }
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.deepEqual(f.state.progress,[12,24,32,42,48,74,82,84,92,97]);
    assert.equal(f.state.prompt.pageSignals.title,faq.publicTitle);
    assert.deepEqual(f.state.prompt.pageSignals.h1,[faq.h1]);
    assert.ok(!JSON.stringify(f.state.prompt).includes('Texte protégé'));
    assert.ok(!JSON.stringify(f.state.prompt).includes('<!-- wp:html'));
    const expected=faq.raw.replace(faq.intro,faq.improved);
    assert.deepEqual(result.change.patch,{content:expected});
    assert.equal((await f.propose(request)).replayed,true);
    assert.equal(f.state.remaining,20);
    assert.equal(f.state.models,1);
    assert.deepEqual(f.writes,[]);
    const applied=await f.actions.applySiteWordPressChange(f.body({version:1,confirmPublished:true}),result.change.id);
    assert.deepEqual(f.writes,[expected]);
    assert.equal(applied.document.title.raw,faq.title);
    assert.equal(faq.inspect(applied.document,applied.document.content.raw).score,100);
    assert.equal(faq.inspect(applied.document,faq.raw).score,80,'a stale public cache cannot claim a gain');
  }
});

test('Turkish WordPress alignment preserves the literal target including dotted and dotless I',()=>{
  const {quotedAlignmentRequest:parse}=modules()('lib/sites/wordpressBlockAlignment.ts');
  assert.deepEqual(parse('“İç mekânda ışık” başlığını ortala.'),{block:'heading',text:'İç mekânda ışık',direction:'center'});
  assert.deepEqual(parse('Paragrafı “Isparta’dan İzmir’e” sağa hizala'),{block:'paragraph',text:'Isparta’dan İzmir’e',direction:'right'});
  assert.equal(parse('“İç mekânda ışık” başlığını ortala ve metni değiştir'),undefined);
});

test('Turkish WordPress proposal accepts tr-TR, preserving an exact title and keeping publication explicit',async t=>{
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');
  t.after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});
  const title='Isparta’dan İzmir’e', instruction='Başlığı “'+title+'” olarak değiştir';
  const f=fixture();
  f.state.answer={outcome:'ready',summary:'Başlık değiştirildi.',alignment:null,patch:{...empty,title}};
  const {change}=await f.propose({instruction,locale:'tr-TR'});
  assert.equal(f.state.prompt.language,'tr');
  assert.deepEqual(f.state.prompt.allowedFields,['title']);
  assert.equal(change.status,'proposed');assert.deepEqual(change.patch,{title});assert.deepEqual(f.writes,[]);
  const g=fixture();g.state.answer={...f.state.answer,patch:{...empty,title:'Başka başlık'}};
  assert.equal((await g.propose({instruction,locale:'tr-TR'})).error,'SITE_AI_INVALID_RESPONSE');
});
