import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { modules } from './page-selection.fixture.mjs';

const original='<!-- wp:heading {"level":2} -->\n<h2 class="wp-block-heading">Nos prestations</h2>\n<!-- /wp:heading -->\n\n<!-- wp:paragraph -->\n<p>Nous réalisons vos meubles.</p>\n<!-- /wp:paragraph -->';
const revised=original.replace('Nous réalisons vos meubles.','Nous réalisons vos meubles sur mesure.');
const area={accountId:'30000000-0000-4000-8000-000000000003',actorId:'member',connection:{id:'wp-connection',version:1},credentials:{},siteUrl:'https://owned.example/'};
const ref={id:21,kind:'pages'};
const field=raw=>({raw,rendered:raw.replace(/<!--[\s\S]*?-->/gu,'')});
class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
class WordPressConnectorError extends Error{}

// Only external boundaries are simulated: authenticated WP transport, durable
// database rows, identity context and model provider. Proposal parsing, encrypted
// snapshots, change claiming, patch guards and write/readback are production code.
function fixture(){
  const rows=new Map(),events=[],writes=[];
  const stored={id:21,type:'page',status:'publish',slug:'accueil',title:field('Atelier Horizon'),excerpt:field('Notre atelier'),content:field(original),modified_gmt:'2026-12-14T09:00:00',meta:{rank_math_title:'Atelier Horizon | Créations',rank_math_description:'Des créations originales.'}};
  const state={remaining:50,models:0,echo:true,answer:{outcome:'ready',summary:'Titre plus précis',alignment:null,patch:{title:'Atelier Horizon – Ébénisterie sur mesure',excerpt:null,content:null}}};
  const session={siteUrl:area.siteUrl,capabilities:{editPages:true,publishPages:true},redact:value=>value,containsSecret:()=>false,
    async get(path){assert.equal(path,'wp/v2/pages/21');events.push('WP_GET');return {status:200,data:structuredClone(stored)};},
    async post(path,patch){assert.equal(path,'wp/v2/pages/21');events.push('WP_POST');writes.push(structuredClone(patch));
      assert.ok(Object.keys(patch).every(key=>['title','excerpt','content'].includes(key)),'no status, metadata, slug or layout writes');
      if(state.echo){for(const [key,value]of Object.entries(patch))stored[key]=field(value);stored.modified_gmt='2026-12-14T09:01:00';}
      return {status:200,data:{id:21}};}};
  function table(){
    let payload,updating=false;const filters=[];
    const matches=row=>filters.every(([key,value])=>row[key]===value);
    return {insert(value){payload=value;return this;},update(value){updating=true;payload=value;return this;},select(){return this;},order(){return this;},
      eq(key,value){filters.push([key,value]);return this;},in(key,values){this.statuses={key,values};return this;},
      range(){return {data:[...rows.values()].filter(matches),error:null};},
      single(){
        const existing=updating?[...rows.values()].find(matches):null;
        if(updating&&(!existing||this.statuses&&!this.statuses.values.includes(existing[this.statuses.key])))return {data:null,error:null};
        const row=existing?{...existing,...payload}:{version:1,restored_from_id:null,after_revision:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString(),...payload};
        rows.set(row.id,row);return {data:structuredClone(row),error:null};
      },
      maybeSingle(){return updating?this.single():{data:structuredClone([...rows.values()].find(matches)??null),error:null};}};
  }
  const profile={select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},maybeSingle(){return {data:{},error:null};}};
  const operations=new Map();
  const db={from:()=>profile,rpc(name,args){assert.equal(name,'inrcy_site_workspace_edit_operation');assert.equal(args.p_account_id,area.accountId);return {abortSignal:async()=>{
    const previous=operations.get(args.p_key),event=args.p_event;
    if(previous&&(previous.hash!==args.p_input_hash||previous.actor!==args.p_actor_id))return {error:{message:'SITE_EDIT_WINDOW_CONFLICT'}};
    if(event==='reserve'&&previous)return {data:{state:previous.state,claimed:false}};
    const status=event==='reserve'?'reserved':event==='complete'?'completed':'released';
    assert.equal(args.p_cost,20);
    if(event==='reserve')state.remaining-=args.p_cost;
    if(event==='release'&&previous?.state==='reserved')state.remaining+=args.p_cost;
    operations.set(args.p_key,{state:status,hash:args.p_input_hash,actor:args.p_actor_id});return {data:{state:status,claimed:true}};
  }};}};
  const access={SiteApiError,requireSiteAccess:async()=>area,requireSiteMutation:async()=>null,readSiteBody:request=>request.json(),siteId:value=>value,siteVersion:value=>value,siteJson:value=>Response.json(value)};
  const workspace={revalidateWorkspaceContext:async()=>{},resolveWorkspaceConnection:async()=>area,workspaceTarget:()=>({}),workspaceQueryTarget:()=>({}),siteContentKind:value=>value,siteContentId:value=>value,siteRevision:value=>value,
    workspaceError:error=>Response.json({ok:false,code:error.code},{status:error.status??422}),workspaceErrorCode:error=>error.code==='WP_CONTENT_REVISION_CONFLICT'?'SITE_CONTENT_CHANGED':error.code};
  const connector={WordPressConnectorError,withWordPressRestSession:(_credentials,_options,operation)=>operation(session)};
  const load=modules({'./access':access,'@/lib/sites/access':access,'./workspaceAccess':workspace,'@/lib/sites/workspaceAccess':workspace,'./wordpress':connector,'@/lib/sites/wordpress':connector,
    './siteWordPressStorage':{siteWordPressTable:table},'@/lib/supabaseAdmin':{supabaseAdmin:db},
    '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({}),getAiFeaturePolicy:()=>({maxOutputTokens:1280})},
    '@/lib/aiGatewayClient':{aiGenerateJSON:async options=>{state.models++;state.prompt=JSON.parse(options.input);return state.answer;}}});
  const proposals=load('app/api/sites/wordpress/proposals/route.ts'),review=load('app/api/sites/wordpress/changes/[id]/route.ts'),apply=load('app/api/sites/wordpress/changes/[id]/apply/route.ts'),content=load('lib/sites/wordpressContent.ts');
  const request=(body,path='proposals')=>new Request('https://app.example/api/sites/wordpress/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const route=id=>({params:Promise.resolve({id})});
  return {state,stored,rows,events,writes,content,session,
    async restore(change){const restore=load('app/api/sites/wordpress/changes/[id]/restore/route.ts');return (await restore.POST(request({connectionId:area.connection.id,connectionVersion:1,version:change.version,confirmPublished:true},'changes/'+change.id+'/restore'),route(change.id))).json();},
    async propose(input){const document=await content.readWordPressContent({},ref);return (await proposals.POST(request({connectionId:area.connection.id,connectionVersion:1,...ref,contentId:ref.id,revision:document.revision,locale:'fr-FR',...input}))).json();},
    async review(id){return (await review.GET(new Request('https://app.example/api/sites/wordpress/changes/'+id),route(id))).json();},
    async apply(change,confirmPublished){return (await apply.POST(request({connectionId:area.connection.id,connectionVersion:1,version:change.version,confirmPublished},'changes/'+change.id+'/apply'),route(change.id))).json();},
  };
}
function encryption(t){const old=process.env.INRCY_CREDENTIALS_SECRET;process.env.INRCY_CREDENTIALS_SECRET=randomBytes(32).toString('base64');t.after(()=>{if(old===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=old;});}

test('a manual Gutenberg text edit remains a review proposal until confirmation, then publishes and verifies by independent readback',async t=>{
  encryption(t);const f=fixture(),meta=structuredClone(f.stored.meta);
  const response=await f.propose({mode:'manual',patch:{content:revised}});assert.equal(response.ok,true);
  const {change}=await f.review(response.change.id);assert.equal(change.status,'proposed');assert.equal(change.source,'manual');
  assert.equal(change.requiresPublishedConfirmation,true);assert.deepEqual(change.before,{content:original});assert.deepEqual(change.patch,{content:revised});
  assert.deepEqual(f.writes,[]);assert.equal(f.stored.content.raw,original);assert.equal(f.state.models,0);assert.equal(f.state.remaining,50);
  assert.equal((await f.apply(change,false)).code,'SITE_PUBLISHED_CONFIRMATION_REQUIRED');assert.deepEqual(f.writes,[]);
  f.events.length=0;const applied=await f.apply(change,true);
  assert.equal(applied.ok,true);assert.equal(applied.change.status,'applied');assert.equal(applied.document.status,'publish');assert.equal(applied.document.editor.kind,'gutenberg');
  assert.equal(applied.document.content.raw,revised);assert.deepEqual(f.writes,[{content:revised}]);assert.deepEqual(f.events,['WP_GET','WP_POST','WP_GET']);assert.deepEqual(f.stored.meta,meta);
  const readback=await f.content.readWordPressContent({},ref);assert.equal(readback.content.raw,revised);assert.equal(readback.revision,applied.change.afterRevision);
  assert.equal((await f.apply(change,true)).change.status,'applied');assert.equal(f.writes.length,1,'replay never republishes');
});

test('targeted AI SEO [SEO:title] publishes only the reviewed editorial title and leaves Gutenberg content and plugin metadata unchanged',async t=>{
  encryption(t);const f=fixture(),meta=structuredClone(f.stored.meta);
  const response=await f.propose({mode:'ai',objective:'seo',instruction:'[SEO:title] Précise le titre éditorial avec le métier de cet atelier, sans modifier le contenu.'});
  assert.equal(response.ok,true);assert.deepEqual(f.state.prompt.allowedFields,['title']);assert.equal(f.state.prompt.objective,'seo');
  const {change}=await f.review(response.change.id);assert.equal(change.status,'proposed');assert.equal(change.source,'ai');assert.equal(change.requiresPublishedConfirmation,true);
  assert.deepEqual(change.patch,{title:f.state.answer.patch.title});assert.deepEqual(change.changedFields,['title']);assert.deepEqual(f.writes,[]);
  assert.equal((await f.apply(change,false)).code,'SITE_PUBLISHED_CONFIRMATION_REQUIRED');assert.deepEqual(f.writes,[]);
  f.events.length=0;const applied=await f.apply(change,true);assert.equal(applied.ok,true);assert.equal(applied.change.status,'applied');
  assert.equal(applied.document.title.raw,f.state.answer.patch.title);assert.equal(applied.document.content.raw,original);assert.deepEqual(f.stored.meta,meta);
  assert.deepEqual(f.writes,[{title:f.state.answer.patch.title}]);assert.deepEqual(f.events,['WP_GET','WP_POST','WP_GET']);
  assert.equal(f.state.models,1);assert.equal(f.state.remaining,30);assert.equal((await f.content.readWordPressContent({},ref)).title.raw,f.state.answer.patch.title);
  await f.apply(change,true);assert.equal(f.writes.length,1);assert.equal(f.state.models,1);assert.equal(f.state.remaining,30);
});

test('a title-only SEO request rejects a provider content patch, leaves no publishable proposal and releases its credit',async t=>{
  encryption(t);const f=fixture();f.state.answer.patch.content=revised;
  const response=await f.propose({mode:'ai',objective:'seo',instruction:'[SEO:title] Optimise uniquement le titre de la page.'});
  assert.equal(response.ok,false);assert.equal(response.code,'SITE_AI_INVALID_RESPONSE');assert.deepEqual(f.state.prompt.allowedFields,['title']);
  assert.equal(f.rows.size,0);assert.deepEqual(f.writes,[]);assert.equal(f.stored.content.raw,original);assert.equal(f.stored.title.raw,'Atelier Horizon');assert.equal(f.state.remaining,50);
});

test('a successful remote response with a mismatching readback never becomes a verified publication',async t=>{
  encryption(t);const f=fixture();const {change}=await f.propose({mode:'manual',patch:{content:revised}});f.state.echo=false;
  const applied=await f.apply(change,true);assert.equal(applied.ok,false);assert.equal(applied.code,'SITE_RECONCILIATION_REQUIRED');
  assert.equal(f.rows.get(change.id).status,'reconcile_required');assert.equal(f.writes.length,1);assert.equal(f.stored.content.raw,original);
  await f.apply({...change,version:f.rows.get(change.id).version},true);assert.equal(f.writes.length,1,'uncertain publication is never dispatched again');
});

test('native Elementor text changes pass encrypted review, write only the requested leaf, verify independently and restore through the companion',async t=>{
  encryption(t);
  const f=fixture(), before=f.stored.content.raw;
  const items=[{key:'abc:title:0',text:'Sur mesure & local'},{key:'bcd:editor:0',text:'Notre promesse'}];
  f.stored.inrcy_elementor={version:1,revision:'a'.repeat(64),items};
  f.session.post=async(path,payload)=>{
    assert.equal(path,'inrcy-elementor/v1/pages/21');
    assert.deepEqual(Object.keys(payload).sort(),['changes','revision']);
    assert.equal(payload.revision,f.stored.inrcy_elementor.revision);
    f.writes.push(payload.changes);
    f.stored.inrcy_elementor={version:1,revision:(f.writes.length===1?'b':'c').repeat(64),items:[payload.changes[0],items[1]]};
    return {status:200,data:{id:21,ok:true}};
  };
  const page=await f.content.readWordPressContent({},ref);
  assert.equal(page.editor.kind,'elementor');
  assert.match(page.content.raw,/Sur mesure &amp; local/);
  const proposal=await f.propose({mode:'manual',patch:{content:page.content.raw.replace('Sur mesure &amp; local','Bois &amp; lumière')}});
  assert.equal(proposal.ok,true,JSON.stringify(proposal));
  assert.equal(f.writes.length,0);assert.doesNotMatch(JSON.stringify([...f.rows.values()]),/Bois &amp; lumière/);
  const saved=await f.apply(proposal.change,true);
  assert.equal(saved.ok,true,JSON.stringify(saved));
  assert.deepEqual(f.writes,[[{key:'abc:title:0',text:'Bois & lumière'}]]);
  assert.equal(f.stored.content.raw,before);
  const restored=await f.restore(saved.change);
  assert.equal(restored.ok,true,JSON.stringify(restored));
  assert.equal(f.writes.length,2);
  assert.deepEqual(f.writes[1],[items[0]]);
  assert.equal(f.stored.content.raw,before);
  assert.equal(f.state.remaining,50);
});

test('missing bridge, stale revision, ID substitution, extra markup or mixed fields cannot write a synthetic body',async t=>{
  encryption(t);const f=fixture();
  f.stored.inrcy_elementor={version:1,revision:'a'.repeat(64),items:[{key:'abc:title:0',text:'Choix'}]};
  const page=await f.content.readWordPressContent({},ref), content=page.content.raw.replace('Choix','Autre');
  const write=(patch,expectedRevision=page.revision)=>f.content.updateWordPressContent({},{...ref,expectedRevision,patch,allowPublishedUpdate:true});
  for(const patch of [{content:content.replace('abc:','x:')},{content:content.replace('Autre','<b>Autre</b>')},{content,title:'Autre'},{content:content+' '},{content:content.replace('Autre','[gallery]')}]){
    await assert.rejects(write(patch),{code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'});
  }
  f.stored.inrcy_elementor.revision='c'.repeat(64);
  await assert.rejects(write({content}),{code:'WP_CONTENT_REVISION_CONFLICT'});
  delete f.stored.inrcy_elementor;
  await assert.rejects(write({content}),{code:'WP_CONTENT_REVISION_CONFLICT'});
  await assert.rejects(write({content},(await f.content.readWordPressContent({},ref)).revision),{code:'WP_CONTENT_MARKUP_CHANGE_REFUSED'});
  assert.deepEqual(f.writes,[]);
});

test('Elementor changes require readback from WordPress even when companion POST returns success',async t=>{
  encryption(t);const f=fixture();
  f.stored.inrcy_elementor={version:1,revision:'a'.repeat(64),items:[{key:'abc:title:0',text:'Avant'}]};
  const page=await f.content.readWordPressContent({},ref);
  f.session.post=async()=>({status:200,data:{id:21,ok:true}});
  await assert.rejects(f.content.updateWordPressContent({},{...ref,expectedRevision:page.revision,patch:{content:page.content.raw.replace('Avant','Après')},allowPublishedUpdate:true}),{code:'WP_CONTENT_VERIFICATION_FAILED',outcome:'applied-unverified'});
});
