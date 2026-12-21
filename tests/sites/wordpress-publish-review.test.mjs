import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { modules } from './page-selection.fixture.mjs';
import * as faq from './wordpress-seo-faq.fixture.mjs';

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
    assert.equal(args.p_cost,30);
    if(event==='reserve')state.remaining-=args.p_cost;
    if(event==='release'&&previous?.state==='reserved')state.remaining+=args.p_cost;
    operations.set(args.p_key,{state:status,hash:args.p_input_hash,actor:args.p_actor_id});return {data:{state:status,claimed:true}};
  }};}};
  const access={SiteApiError,requireSiteAccess:async()=>area,requireSiteMutation:async()=>null,readSiteBody:request=>request.json(),siteId:value=>value,siteVersion:value=>value,siteJson:value=>Response.json(value)};
  const workspace={revalidateWorkspaceContext:async()=>{},resolveWorkspaceConnection:async()=>area,workspaceTarget:()=>({}),workspaceQueryTarget:()=>({}),siteContentKind:value=>value,siteContentId:value=>value,siteRevision:value=>value,
    workspaceError:error=>Response.json({ok:false,code:error.code},{status:error.status??422}),workspaceErrorCode:error=>error.code==='WP_CONTENT_REVISION_CONFLICT'?'SITE_CONTENT_CHANGED':error.code};
  const connector={WordPressConnectorError,verifyWordPressCompanion:async()=>{
    if(state.deactivated)throw new SiteApiError('SITE_PERMISSION_DENIED',403);
  },withWordPressRestSession:(_credentials,_options,operation)=>operation(session)};
  const load=modules({'./access':access,'@/lib/sites/access':access,'./workspaceAccess':workspace,'@/lib/sites/workspaceAccess':workspace,'./wordpress':connector,'@/lib/sites/wordpress':connector,
    '@/lib/sites/wordpressPreview':{loadWordPressPublicPage:async()=>({metadata:state.publicPage})},
    './siteWordPressStorage':{siteWordPressTable:table},'@/lib/supabaseAdmin':{supabaseAdmin:db},
    '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({}),getAiFeaturePolicy:()=>({maxOutputTokens:1280})},
    '@/lib/aiGatewayClient':{aiGenerateJSON:async options=>{state.models++;state.prompt=JSON.parse(options.input);return typeof state.answer==='function'?state.answer(state.prompt):state.answer;}}});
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

test('one global SEO attempt and its refinement charge once on a verified gain, or release the hold when both fail',async t=>{
  encryption(t);
  const request={mode:'ai',objective:'seo',instruction:'[SEO:all] Optimise cette page.'};
  for(const scenario of ['gain','regression','unchanged','provider-error']){
    const f=fixture();
    Object.assign(f.stored,{content:field(faq.raw),title:field(faq.title),link:faq.url});
    f.state.publicPage=faq.metadata();
    f.state.answer=({pageSignals})=>{
      if(pageSignals.retry && scenario==='provider-error')throw Error('Unavailable');
      const text=scenario==='regression'?faq.improved+' iNrCy'.repeat(50)
        :pageSignals.retry && scenario==='gain'?faq.improved:faq.intro.replace('accompagne','aide');
      return {outcome:'ready',summary:'Introduction clarifiée.',edits:[{key:'p'+faq.raw.indexOf(faq.intro),text}]};
    };
    const result=await f.propose(request);
    assert.equal(f.state.models,2);
    assert.equal(f.state.prompt.pageSignals.retry.reason,scenario==='regression'?'regression':'no_gain');
    if(scenario==='regression')assert.ok(f.state.prompt.pageSignals.retry.checks.some(c=>c.code==='SEO_TEXT_REPETITION'&&c.status!=='pass'));
    assert.deepEqual(f.writes,[]);
    if(scenario==='gain'){
      assert.equal(result.ok,true,JSON.stringify(result));
      assert.deepEqual(result.seoProjection,{before:80,after:100,corrected:['SEO_TOPIC_ALIGNMENT']});
      assert.deepEqual(result.change.patch,{content:faq.raw.replace(faq.intro,faq.improved)});
      assert.equal((await f.propose(request)).replayed,true);
      f.state.deactivated=true;
      assert.equal((await f.propose(request)).code,'SITE_PERMISSION_DENIED');
      assert.equal((await f.review(result.change.id)).code,'SITE_PERMISSION_DENIED');
      assert.equal(f.state.models,2);assert.equal(f.state.remaining,20);assert.equal(f.rows.size,1);
    }else{
      assert.equal(result.code,'SITE_NOTHING_TO_APPLY');
      assert.equal(f.state.remaining,50);assert.equal(f.rows.size,0);
    }
  }
});

test('one verified SEO repair survives a regressive or unnecessary change, never an unsafe provider response',async t=>{
  encryption(t);
  const second=faq.raw.match(/<p>(Présentez votre entreprise[^<]+)<\/p>/u)[1];
  for(const scenario of ['irrelevant','regression','unsafe','bad-title']){
    const f=fixture();
    Object.assign(f.stored,{content:field(faq.raw),title:field(faq.title),link:faq.url});
    f.state.publicPage=faq.metadata();
    const text=scenario==='irrelevant'?second.replace('votre entreprise','votre activité'):scenario==='regression'?second+' iNrCy'.repeat(50):second+' 59 €';
    const other=scenario==='bad-title'?{key:'title',text:'Aide'}:{key:'p'+faq.raw.indexOf(second),text};
    if(scenario==='bad-title'){
      Object.assign(f.stored,{title:field('Aide iNrCy'),meta:{}});
      f.state.publicPage.title='Aide iNrCy';
    }
    f.state.answer={outcome:'ready',summary:'Plusieurs textes changés.',edits:[other,{key:'p'+faq.raw.indexOf(faq.intro),text:faq.improved}]};
    const result=await f.propose({mode:'ai',objective:'seo',instruction:'[SEO:all] Optimise cette page.'});
    assert.equal(f.state.models,1,scenario);assert.deepEqual(f.writes,[]);
    if(scenario==='unsafe'){
      assert.equal(result.code,'SITE_AI_INVALID_RESPONSE');assert.equal(f.state.remaining,50);assert.equal(f.rows.size,0);
      continue;
    }
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.deepEqual(result.seoProjection.corrected,['SEO_TOPIC_ALIGNMENT']);
    assert.ok(result.seoProjection.after>result.seoProjection.before);
    if(scenario!=='bad-title')assert.deepEqual(result.seoProjection,{before:80,after:100,corrected:['SEO_TOPIC_ALIGNMENT']});
    assert.deepEqual(result.change.patch,{content:faq.raw.replace(faq.intro,faq.improved)});
    assert.match(result.change.summary,/vérification/);
    assert.equal(f.state.remaining,20);assert.equal(f.rows.size,1);
  }
});

test('a fresh click after a released SEO attempt can recover, then replays one saved change at most once',async t=>{
  encryption(t);
  const f=fixture();
  Object.assign(f.stored,{content:field(faq.raw),title:field(faq.title),link:faq.url});
  f.state.publicPage=faq.metadata();
  const request={mode:'ai',objective:'seo',instruction:'[SEO:all] Optimise cette page.'};
  f.state.answer={outcome:'unchanged',summary:'Texte inchangé.',edits:[]};
  assert.equal((await f.propose(request)).code,'SITE_NOTHING_TO_APPLY');
  assert.equal(f.state.remaining,50);
  assert.equal(f.state.models,2);
  f.state.answer={outcome:'ready',summary:'Introduction précisée.',edits:[{key:'p'+faq.raw.indexOf(faq.intro),text:faq.improved}]};
  const next=await f.propose(request);
  assert.equal(next.ok,true,JSON.stringify(next));
  assert.equal(next.seoProjection.after,100);
  const replay=await f.propose(request);
  assert.equal(replay.replayed,true);
  assert.equal(replay.change.id,next.change.id);
  assert.equal(f.state.remaining,20);
  assert.equal(f.state.models,3);
  assert.equal(f.rows.size,1);
  assert.deepEqual(f.writes,[]);
});

test('the visible-heading recheck recovers from two old releases without double spending or unbounded retries',async t=>{
  encryption(t);
  const request={mode:'ai',objective:'seo',instruction:'[SEO:all] Optimise cette page.'};
  for(const improve of [true,false]){
    const f=fixture();
    Object.assign(f.stored,{content:field(faq.raw),title:field(faq.title),link:faq.url});
    f.state.publicPage=faq.metadata();
    f.state.answer={outcome:'unchanged',summary:'',edits:[]};
    for(let i=0;i<2;i++)assert.equal((await f.propose(request)).code,'SITE_NOTHING_TO_APPLY');
    assert.equal(f.state.remaining,50);
    if(improve)f.state.answer={outcome:'ready',summary:'Sujet précisé.',edits:[{key:'p'+faq.raw.indexOf(faq.intro),text:faq.improved}]};
    const last=await f.propose(request),replayed=await f.propose(request);
    if(improve){
      assert.equal(last.seoProjection.after,100);
      assert.equal(replayed.replayed,true);assert.equal(replayed.change.id,last.change.id);
    }else{
      assert.equal(last.code,'SITE_NOTHING_TO_APPLY');assert.equal(replayed.code,last.code);
    }
    assert.equal(f.state.models,improve?5:6);
    assert.equal(f.state.remaining,improve?20:50);
    assert.equal(f.rows.size,improve?1:0);assert.deepEqual(f.writes,[]);
  }
});

test('one global SEO request repairs compatible title, excerpt, visible body and duplicate paragraphs together with one reviewed publication',async t=>{
  encryption(t);
  const f=fixture(), title='Aide iNrCy', excerpt='Préparez vos contenus.';
  const more='Le tableau de bord regroupe les outils de création et de suivi. Vous pouvez sélectionner les réseaux qui correspondent aux habitudes de vos clients et adapter les publications aux particularités de chaque support. Pour préparer vos prochaines campagnes, conservez vos visuels, classez vos idées et définissez un calendrier éditorial adapté à votre rythme.';
  const body=faq.raw.replace('<a href=', '<p>'+more+'</p><a href=');
  Object.assign(f.stored,{content:field(body),title:field(title),excerpt:field(excerpt),link:faq.url,meta:{}});
  f.state.publicPage={...faq.metadata(body),title,description:excerpt};
  const updatedTitle='Préparer ses contenus et ses publications avec iNrCy';
  const updatedExcerpt='Organisez vos publications, préparez vos contenus et choisissez les réseaux adaptés à vos clients avec iNrCy.';
  const replacement='Pour planifier une campagne, conservez les visuels que vous souhaitez publier et classez les idées par sujet. Le calendrier éditorial vous aide ensuite à choisir le moment de diffusion de chaque texte.';
  const bodyEdit=body.replace(faq.intro,faq.improved).replace('<p>'+more+'</p><a','<p>'+replacement+'</p><a');
  f.state.answer={outcome:'ready',summary:'Titre, extrait, introduction et conseils précisés.',edits:[
    {key:'title',text:updatedTitle},{key:'excerpt',text:updatedExcerpt},
    {key:'p'+body.indexOf(faq.intro),text:faq.improved},{key:'p'+body.lastIndexOf(more),text:replacement},
  ]};
  const request={mode:'ai',objective:'seo',instruction:'[SEO:all] Optimise cette page.'};
  const result=await f.propose(request);
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.deepEqual(new Set(f.state.prompt.pageSignals.checks.map(item=>item.code)),new Set(['SEO_TITLE','SEO_DESCRIPTION','SEO_TOPIC_ALIGNMENT','SEO_PARAGRAPH_DUPLICATION']));
  assert.deepEqual(result.change.patch,{title:updatedTitle,excerpt:updatedExcerpt,content:bodyEdit});
  assert.deepEqual(f.writes,[]);
  assert.equal((await f.propose(request)).change.id,result.change.id);
  assert.equal(f.state.remaining,20);
  assert.equal(f.state.models,1);
  assert.equal((await f.apply(result.change,false)).code,'SITE_PUBLISHED_CONFIRMATION_REQUIRED');
  const applied=await f.apply(result.change,true);
  assert.deepEqual(f.writes,[result.change.patch]);
  assert.equal(applied.ok,true);
  assert.equal((await f.restore(applied.change)).ok,true);
  assert.deepEqual(f.writes[1],{title,excerpt,content:body});
  assert.equal(f.state.remaining,20);
});

function masonryFixture(elementor=true) {
  const f=fixture(), title='Maçon à Bruay-sur-l’Escaut';
  const pieces=['Pourquoi choisir un Paysagiste de confiance','à Bruay-sur-l’Escaut','pour votre jardin ?'];
  const items=pieces.map((text,index)=>({key:'abc:title:'+index,text}));
  const paragraph='Nos maçons interviennent à Bruay-sur-l’Escaut. Nous maîtrisons l’ensemble des travaux essentiels de maçonnerie, des fondations en béton aux murs et aux dalles de votre maison.';
  const body='<h2>'+pieces.join(' ')+'</h2><h3>Une expertise complète en maçonnerie</h3><p>'+paragraph+'</p>';
  Object.assign(f.stored,{content:field(body),title:field(title),link:faq.url});
  const publicPage=faq.metadata(body);
  f.state.publicPage={...publicPage,title,headings:publicPage.headings.map(h=>h.level===1?{...h,text:title}:h),
    content:{...publicPage.content,text:publicPage.content.text.replace(faq.h1,title)}};
  if(elementor)f.stored.inrcy_elementor={version:1,revision:'a'.repeat(64),items:[...items,{key:'def:editor:0',text:paragraph}]};
  return {f,body,pieces,items};
}

test('SEO repairs a split Elementor heading in place, keeping the town and the adjacent widget, before any write',async t=>{
  encryption(t);
  const {f,items}=masonryFixture();
  const before=await f.content.readWordPressContent({},ref);
  f.state.answer={outcome:'ready',summary:'Titre adapté au métier de maçon.',edits:[
    {key:items[0].key,text:'Pourquoi choisir un maçon de confiance'},{key:items[2].key,text:'pour vos travaux de maçonnerie ?'}]};
  const result=await f.propose({mode:'ai',objective:'seo',instruction:'[SEO:content] SEO_HEADING_RELEVANCE Corrige le titre.'});
  assert.equal(result.ok,true,JSON.stringify({result,signals:f.state.prompt?.pageSignals}));
  const {allowedKeys,pageSignals}=f.state.prompt;
  assert.deepEqual(allowedKeys,items.map(item=>item.key));
  assert.deepEqual(pageSignals.headingTopics[0].keys,allowedKeys);
  assert.deepEqual(pageSignals.headingTopics[0].unsupported,['Paysagiste','jardin']);
  assert.deepEqual(result.change.patch,{content:before.content.raw.replace('Paysagiste','maçon').replace('pour votre jardin','pour vos travaux de maçonnerie')});
  assert.equal(f.writes.length,0);
});

test('SEO can repair a native heading, rejects a generic replacement and leaves ambiguous Elementor owners alone',async t=>{
  encryption(t);
  const {f,body,pieces}=masonryFixture(false);
  const request={mode:'ai',objective:'seo',instruction:'[SEO:content] SEO_HEADING_RELEVANCE Corrige le titre.'};
  const replacement='Pourquoi choisir un maçon de confiance à Bruay-sur-l’Escaut pour vos travaux de maçonnerie ?';
  f.state.answer={outcome:'ready',summary:'Intertitre précisé.',edits:[{key:'h2'+body.indexOf(pieces[0]),text:replacement}]};
  const result=await f.propose(request);
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.deepEqual(result.change.patch,{content:body.replace(pieces.join(' '),replacement)});
  for(const ambiguous of [true,false]){
    const {f,items}=masonryFixture();
    if(ambiguous)f.stored.inrcy_elementor.items.push({key:'xyz:title:0',text:pieces.join(' ')});
    f.state.answer={outcome:'ready',summary:'Titre raccourci.',edits:[{key:items[0].key,text:'En savoir plus'},{key:items[2].key,text:'dès maintenant'}]};
    const rejected=await f.propose(request);
    assert.equal(rejected.ok,false);
    assert.equal(f.state.models,ambiguous?0:1);
    assert.equal(f.state.remaining,50);
    assert.equal(f.writes.length,0);
  }
});

test('one SEO proposal repairs generic links and duplicate headings alongside a paragraph, preserving the destination and SEO plugin data',async t=>{
  encryption(t);
  const f=fixture(),meta=structuredClone(f.stored.meta);
  const heading='Par où débuter ?', label='En savoir plus';
  const body=faq.raw.replace('<p>Le tableau','<h2>'+heading+'</h2><p>Le tableau')
    .replace('Contacter notre équipe<span aria-hidden="true">↗</span>',label);
  Object.assign(f.stored,{content:field(body),link:faq.url});
  f.state.publicPage={...faq.metadata(body),title:'Aide iNrCy'};
  f.state.answer={outcome:'ready',summary:'Présentation des outils et lien de contact précisés.',edits:[
    {key:'h2'+body.lastIndexOf(heading),text:'Quels outils pour vos campagnes ?'},
    {key:'a'+body.indexOf(label),text:'Contacter notre équipe'},
    {key:'p'+body.indexOf(faq.intro),text:faq.improved},
  ]};
  const result=await f.propose({mode:'ai',objective:'seo',instruction:'[SEO:all] Optimise cette page.'});
  assert.equal(result.ok,true,JSON.stringify({result,signals:f.state.prompt?.pageSignals,allowed:f.state.prompt?.allowedKeys}));
  assert.deepEqual(new Set(f.state.prompt.pageSignals.checks.map(item=>item.code)),new Set(['SEO_HEADING_ORDER','SEO_LINK_TEXT','SEO_TOPIC_ALIGNMENT']));
  assert.equal(f.state.prompt.texts.find(item=>item.tag==='A').destination,'/contact/');
  assert.equal(f.state.prompt.allowedKeys.includes('title'),false);
  assert.deepEqual(result.change.patch,{content:body.replace(heading+'</h2><p>Le tableau','Quels outils pour vos campagnes ?</h2><p>Le tableau')
    .replace(label,'Contacter notre équipe').replace(faq.intro,faq.improved)});
  assert.equal((await f.apply(result.change,true)).ok,true);
  assert.deepEqual(f.stored.meta,meta);
  assert.equal(f.state.remaining,20);
});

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
  assert.equal(f.state.models,1);assert.equal(f.state.remaining,20);assert.equal((await f.content.readWordPressContent({},ref)).title.raw,f.state.answer.patch.title);
  await f.apply(change,true);assert.equal(f.writes.length,1);assert.equal(f.state.models,1);assert.equal(f.state.remaining,20);
});

test('identical WordPress editorial SEO suggestions release the hold, even when the provider marks them ready',async t=>{
  encryption(t);
  for(const field of ['title','excerpt','content']){
    const f=fixture();
    f.state.answer.patch={title:null,excerpt:null,content:null,[field]:f.stored[field].raw};
    const response=await f.propose({mode:'ai',objective:'seo',instruction:'[SEO:'+field+'] Précise le texte de la page.'});
    assert.equal(response.code,'SITE_NOTHING_TO_APPLY');
    assert.equal(f.state.models,1);
    assert.equal(f.state.remaining,50);
    assert.equal(f.rows.size,0);
    assert.deepEqual(f.writes,[]);
  }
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

test('one reviewed SEO batch fixes styled Gutenberg headings, a paragraph and all three ambiguous destinations, preserving protected text and URLs',async t=>{
  encryption(t);
  const f=fixture(), title='Ajoutez votre titre ici', label='Découvrir les outils';
  const links=[['calendrier','Voir le calendrier éditorial'],['publications','Préparer mes publications'],['suivi','Suivre mes publications']];
  const directions=links.map(([name])=>'<a href="/'+name+'/?tracking=private">'+label+'</a>').join(' ');
  const raw=faq.raw.replace('Par où débuter ?','<span><strong>'+title+'</strong></span>')
    .replace(faq.intro,'<em>'+faq.intro+'</em>').replace('</section>',directions+'</section>')
    .replace('<p>Texte protégé.</p>', '<h2>Section confidentielle</h2><p>Texte protégé.</p>');
  Object.assign(f.stored,{content:field(raw),link:faq.url});
  f.state.publicPage=faq.metadata(raw);
  const newTitle='Choisir ses canaux de communication';
  let expected=raw.replace(title,newTitle).replace(faq.intro,faq.improved);
  f.state.answer=({texts})=>({outcome:'ready',summary:'Titre, introduction et liens précisés.',edits:texts.flatMap(source=>{
    if(source.tag==='A'){
      const text=links.find(([name])=>source.destination==='/'+name+'/')?.[1];
      expected=expected.replace(label,text);
      return [{key:source.key,text}];
    }
    if(source.text===title||source.text===faq.intro)return [{key:source.key,text:source.text===title?newTitle:faq.improved}];
    return [];
  })});
  const result=await f.propose({mode:'ai',objective:'seo',instruction:'[SEO:all] Optimise cette page.'});
  assert.equal(result.ok,true,JSON.stringify({result,signals:f.state.prompt?.pageSignals}));
  const prompt=f.state.prompt;
  assert.deepEqual(prompt.pageSignals.sections,[{headingKey:'h2'+raw.indexOf(title),paragraphKey:'p'+raw.indexOf(faq.intro)}]);
  assert.deepEqual(prompt.texts.filter(item=>item.tag==='A').map(item=>item.destination),links.map(([name])=>'/'+name+'/'));
  assert.doesNotMatch(JSON.stringify(prompt),/tracking=|Texte protégé|Section confidentielle|<strong>/u);
  assert.deepEqual(new Set(result.seoProjection.corrected),new Set(['SEO_HEADING_ORDER','SEO_LINK_TEXT','SEO_TOPIC_ALIGNMENT']));
  assert.deepEqual(result.change.patch,{content:expected});
  assert.equal(f.state.models,1);
  assert.deepEqual(f.writes,[]);
  assert.equal(f.state.remaining,20);
  const applied=await f.apply(result.change,true);
  assert.equal(applied.ok,true);
  assert.equal(faq.inspect(applied.document,expected).score,result.seoProjection.after);
  assert.equal((await f.restore(applied.change)).ok,true);
  assert.deepEqual(f.writes,[{content:expected},{content:raw}]);
});

test('global SEO leaves room for late headings and links on large pages while retaining a strict source budget',()=>{
  const {seoContentTargets}=modules()('lib/sites/wordpressSeoOptimization.ts');
  const paragraphs=Array.from({length:110},(_,index)=>({tag:'P',key:'p'+index,index,text:'Paragraphe utile. '.repeat(15)+index}));
  const heading={tag:'H2',key:'h2',index:0,text:'Votre titre ici'},link={tag:'A',key:'a',index:0,text:'Ici'};
  const last={tag:'P',key:'last',index:110,text:'Ébénisterie à Roubaix. '.repeat(6)};
  const targets=seoContentTargets([...paragraphs,heading,last,link],['SEO_TOPIC_ALIGNMENT','SEO_TEXT_REPETITION','SEO_HEADING_ORDER','SEO_LINK_TEXT'],['roubaix'],12000);
  assert.deepEqual(targets.slice(-3),[heading,last,link]);
  assert.equal(targets[0],paragraphs[0]);
  assert.ok(targets.length<=98);
  assert.ok(targets.reduce((sum,source)=>sum+source.text.length,0)<=12000);
  assert.deepEqual(seoContentTargets([...paragraphs,heading,last,link],['SEO_LINK_TEXT'],[],12000),[link]);
});
