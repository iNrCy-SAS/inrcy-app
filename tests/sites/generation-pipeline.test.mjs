/* Actual pipeline + gateway/schema + validators. Only HTTP/account guard and SQL RPC boundary are synthetic. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {runtime, STATE, valid, compositionV2} from './generation-pipeline.fixture.mjs';
import {samplePageCopy} from './long-form-writing.fixture.mjs';
import {verifyTradeDesignMatrix} from './trade-design-matrix.fixture.mjs';
import {modules as refinementModules, ACCOUNT} from './static-renderer.fixture.mjs';
import {compositionProject} from './composition-renderer.fixture.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const BRAND={version:1,colors:['#006050'],hasLogo:true,logoVersion:'b'.repeat(64)};
function artifact(ids=['home','services','contact']){
 const seed=compositionV2(valid()),labels={home:'Accueil',services:'Conseil',service2:'Jardin',service3:'Terrasse',area:'Informations pratiques',about:'Notre activité',approach:'Votre projet',faq:'Vos questions',contact:'Contact'};
 seed.pages=ids.map(id=>({...structuredClone(seed.pages.find(page=>page.id===id)??seed.pages[1]),id,title:labels[id],navLabel:labels[id],sections:seed.pages[0].sections.map((section,i)=>({...structuredClone(section),type:id==='home'&&i===0?'hero':i===0?'story':section.type,title:labels[id]+' — '+['Votre besoin','Le conseil','Préciser le projet','Le contact'][i],body:labels[id]+'. '+['Présentez votre besoin et découvrez le conseil.','Le conseil permet de préciser votre projet.','Prenez contact pour échanger sur les sujets utiles.','Vos besoins orientent la réflexion.'][i]}))}));
 seed.artDirection.sections=seed.pages.map(page=>({pageId:page.id,opening:page.id==='home'?'lead':'compact',layouts:['statement','cards','split','inset'],density:['brief','brief','brief','brief'],media:['none','none','none','none']}));
 seed.seo={pages:seed.pages.map(page=>({id:page.id,title:page.title,description:'Découvrez le conseil et les prestations présentées pour préparer votre projet, puis prenez contact pour préciser vos besoins.'}))};
 seed.palette={background:'#FFFFFF',surface:'#F5F5F5',text:'#111111',accent:'#006050'};return seed;
}
const direction=p=>({design:p.design,artDirection:p.artDirection,palette:p.palette,pages:p.pages.map(page=>({id:page.id,navLabel:page.navLabel,sections:page.sections.map(section=>({type:section.type,purpose:'Présenter les faits attestés utiles au visiteur.'}))}))});
const writing=p=>({title:p.title,tagline:p.tagline,pages:structuredClone(p.pages).map(page=>{delete page.navLabel;return page;})});
// Models can be shared by two stages; the durable stage/schema identity remains distinct.
const stage = request => /^inrcy_sites_(direction|writing|seo)_v1$/u.exec(request.body.text.format.name)?.[1];
function store(now,{lostComplete=false,unknown=false,lostBegin=false}={}){
 const rows=new Map(),events=[];let run,once=false,admitted;
 return {events,rows,get run(){return run;},async open(plan,historical){
  const planHash=hash(JSON.stringify(plan));admitted??=plan;
  run??={planHash,startedAt:new Date(now()).toISOString(),deadlineAt:new Date(now()+(admitted.version===2?660000:240000)).toISOString(),calls:0,reservedOutputTokens:0,repairUsed:false};
  assert.ok(sitePipelineCandidates(plan,historical).some(candidate=>run.planHash===hash(JSON.stringify(candidate))));
  return{run:{...run},stage:null,dispatchAllowed:false};},async stage(stage,event,payload={}){
  events.push({stage,event,payload});let row=rows.get(stage);let dispatchAllowed=false;
  if(event==='begin'){
   if(row?.state==='started'||row?.state==='unknown'||row?.state==='completed')return{run:{...run},stage:row,dispatchAllowed:false};
   assert.ok(run.calls<(admitted.version===2?admitted.stages.length+1:4));assert.ok(run.reservedOutputTokens+payload.outputTokens<=(admitted.version===2?85000:54000));
   if(payload.repair){assert.equal(row?.state,'invalid');assert.equal(run.repairUsed,false);run.repairUsed=true;}
   run.calls++;run.reservedOutputTokens+=payload.outputTokens;
   row={stage,generation:payload.repair?1:0,state:unknown?'unknown':'started',contextHash:payload.contextHash,requestHash:payload.requestHash,model:payload.model,outputSerialized:null,outputHash:null};rows.set(stage,row);dispatchAllowed=!unknown;
   if(lostBegin)throw Error('ACK_LOST');
  }else if(event==='complete'){assert.equal(row.state,'started');Object.assign(row,{state:'completed',outputSerialized:payload.outputSerialized,outputHash:payload.outputHash});if(lostComplete&&!once){once=true;throw Error('ACK_LOST');}}
  else if(event==='invalid'||event==='unknown'){assert.equal(row.state,'started');row.state=event;row.errorCode=payload.errorCode;}
  return{run:{...run},stage:row??null,dispatchAllowed};
 }};
}
function harness({ids=['home','services','contact'],http,storeOptions,overrides}={}){
 const project=artifact(ids),state=structuredClone(STATE);state.questionnaire.fields.services.value=['Conseil','Jardin','Terrasse'];state.questionnaire.fields.description.value='Notre activité de conseil aide à préparer le jardin et la terrasse.';
 const h=runtime({overrides,http:(request,index)=>http?.(request,index,project)??{durationMs:1000,value:stage(request)==='direction'?direction(project):stage(request)==='writing'?writing(project):project.seo}});
 const s=store(h.now,storeOptions),gen=h.load('lib/sites/siteGeneration.ts'),multi=h.load('lib/sites/siteGenerationMultimodel.ts');let before=0;
 const options={accountId:'30000000-0000-4000-8000-000000000003',pageIds:ids,system:gen.siteGenerationPrompt(state,'',ids).system,briefInput:gen.siteGenerationPrompt(state,'',ids).input,instruction:'',brand:BRAND,store:s,signal:new AbortController().signal,beforeCall:async()=>{before++;},validateFragments:strings=>gen.validateSiteTextFragments(strings,state),validate:(value,_editorial,longForm)=>gen.validateSiteGeneratedText(value,state,ids,undefined,true,false,undefined,true,longForm)};
 return{h,s,project,options,multi,get before(){return before;},run:patch=>multi.generateSiteWithModels({...options,...patch})};
}
// Real refinement handler, validators, pipeline and credit settlement. The
// provider, account services, SQL and credit receipts stay entirely local.
function targetedRefinementHarness(){
 class SiteApiError extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
 const state=structuredClone(STATE), access={accountId:ACCOUNT,actorId:ACCOUNT};
 state.questionnaire.fields.publicEmail={value:null};
 state.questionnaire.fields.publicPhone={value:null};
 const events=[],calls=[],failures=[],staged=[];
 let pipeline,reply,options;
 const execution={
  identity:{},pipelineIdentity:()=>({}),markExternal:async()=>events.push('external'),markProvider:async()=>events.push('provider'),bindCredit:async()=>{},
  fail:async value=>failures.push(value),stageResult:async result=>staged.push(result),
  complete:async()=>({status:'completed',draft:{project:staged.at(-1)},recovery:{dnaRevision:'a'.repeat(64)}}),
 };
 const local=refinementModules({
  './access':{SiteApiError,requireSiteMutation:async()=>null,readSiteBody:r=>r.json()},
  './creationAccess':{requireSiteCreationAccess:async()=>access},
  './siteCreationProject':{parseSiteCreationProjectRequest:()=>({revision:'a'.repeat(64),answers:{}}),readSiteCreationGenerationContext:async()=>({state})},
  './siteAccountBase':{assertSiteBaseProject:async()=>events.push('authorize')},
  './siteGenerationJournal':{beginSiteGenerationJournal:async()=>({execution,snapshot:{creditState:options.creditState??'not_started'}})},
  './siteGenerationJournalCredits':{
   reserveSiteGenerationCredits:async()=>{events.push('reserve');return {receipt:{state:options.noQuota?'not_required':'reserved'}};},
   operateSiteGenerationCredits:async(_,action)=>{
    events.push(action);
    if(options.lostRefund && action==='refund')throw Error('ACK_LOST');
    return {state:action==='commit'?'committed':'refunded'};
   },
  },
  './siteGenerationPipelineStore':{pipelineHash:hash,createSitePipelineStore:()=>pipeline},
  './siteBrandIdentity':{loadSiteBrandIdentity:async()=>BRAND},
  './siteImages':{assertSiteProjectImages:async()=>{}},'./sitePublishedProjectGuard':{requirePublishedFileReference:async()=>null},
  '@/lib/supabaseAdmin':{supabaseAdmin:{}},'@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({})},
  '@/lib/aiGatewayClient':{getSiteAiNonDispatchReason:()=>null,aiGenerateJSON:async request=>{calls.push(request);return reply;}},
 });
 const {refineSiteProject}=local('lib/sites/siteRefinement.ts');
 const run=(body,output={},settings={})=>{
  events.length=calls.length=failures.length=staged.length=0;
  pipeline={...store(Date.now),deferFinal:()=>{}};
  reply=output;options=settings;
  return refineSiteProject(new Request('https://app.example/api/sites/refine',{method:'POST',body:JSON.stringify(body)}));
 };
 return {events,calls,failures,staged,run};
}

test('a hero text edit preserves the eyebrow, body, buttons and media on an illustrated four-page site',async()=>{
 const f=targetedRefinementHarness(),load=refinementModules();
 const sample=compositionProject('graphic',true),program=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
 const selected=new Set(program.pages.map(page=>page.id));
 sample.pages=sample.pages.filter(page=>selected.has(page.id));
 sample.artDirection.sections=sample.artDirection.sections.filter(page=>selected.has(page.pageId));
 Object.assign(sample,{creationProgram:{version:2,id:program.id},designIdentity:'dynamic',designSystem:'dynamique-4',editorialVolume:'long-form-v1'});
 const gallery=sample.visuals.gallery[0];
 sample.visuals.gallery=Array.from({length:13},()=>{
  const id=randomUUID();
  return {...gallery,id,url:gallery.url.replace(gallery.id,id)};
 });
 const page=sample.pages[0];
 page.title='Votre communication multicanale, en un espace';
 page.sections[0]={type:'hero',title:'Jusqu’à 14 canaux de visibilité pour les professionnels',
  body:'Artisans, commerçants, indépendants, TPE et PME, vous voulez rester visibles sans y passer vos journées.',
  cta:{label:'Voir les fonctionnalités',action:'services'},items:[]};
 const project=load('lib/sites/generatedProject.ts').parseGeneratedSite(sample);
 assert.ok(project);
 const blockTarget={pageId:'home',sectionIndex:0,part:'text'};
 const replacement='Pilotez votre communication depuis un seul espace';
 const exact='Remplace uniquement le titre de ce bloc par « '+replacement+' ». Conserve le texte, les boutons et le visuel.';
 const free='Réécris le titre de ce bloc avec un ton plus chaleureux. Garde le texte, les boutons et le visuel.';
 const generated='Gardez le fil de vos projets';
 const suggestions=[{field:'body',value:'Un autre texte'},{field:'ctaLabel',value:'En savoir plus'},{field:'items',value:['Autre']}];
 for(const [instruction,changes,expected] of [
  [exact,[{field:'heroHeading',value:replacement}],replacement],
  [exact,[{field:'title',value:generated},...suggestions],replacement],
  [free,[{field:'heroHeading',value:generated},{field:'title',value:'Surtitre'},...suggestions],generated],
  [free,[{field:'title',value:generated}],generated],
 ]){
  const result=await f.run({project,blockTarget,instruction},{changes});
  const wanted=structuredClone(project);
  wanted.pages[0].sections[0].presentation={heroHeading:expected};
  assert.deepEqual(result.project,wanted);
  assert.equal(f.calls.length,1);assert.equal(f.staged.length,1);
  assert.deepEqual(f.events,['authorize','external','reserve','provider','commit']);
  const prompt=f.calls[0];
  assert.equal(JSON.parse(prompt.input).block.heroHeading,page.title);
  assert.match(prompt.system,/heroHeading/u);
  assert.deepEqual(prompt.responseSchema.schema.properties.changes.items.anyOf.map(item=>item.properties.field.enum[0]),
   ['title','body','items','heroHeading','ctaLabel']);
 }
 const revised='Présentez vos projets et informez vos clients avec des messages simples.';
 const body=await f.run({project,blockTarget,instruction:'Reformule le paragraphe de ce bloc. Conserve le titre, le bouton et le visuel.'},
  {changes:[{field:'body',value:revised},{field:'heroHeading',value:generated},{field:'ctaLabel',value:'Contact'}]});
 const expected=structuredClone(project);expected.pages[0].sections[0].body=revised;
 assert.deepEqual(body.project,expected);assert.equal(f.calls.length,1);
 const unsafe='Remplace uniquement le titre de ce bloc par « Prix garanti 987654 € ». Conserve le texte.';
 await assert.rejects(f.run({project,blockTarget,instruction:unsafe},{changes:[{field:'heroHeading',value:generated}]}),{code:'SITE_AI_INVALID_RESPONSE'});
 assert.equal(f.staged.length,0);assert.equal(f.events.at(-1),'refund');
 await assert.rejects(f.run({project,blockTarget,instruction:'Remplace le titre par « <script>test</script> ». Garde le reste.'}),{code:'SITE_INVALID_REQUEST'});
 assert.equal(f.calls.length,0);assert.deepEqual(f.events,[]);
});

test('a preservation list is never an instruction to edit the remaining items',()=>{
 const {requestedBlockChanges:limit}=runtime().load('lib/sites/siteRequestedBlockChanges.ts');
 const all=['title','heroHeading','body','ctaLabel','photos','headingColor'].map(field=>({field,value:field==='photos'?[2]:'Autre'}));
 assert.deepEqual(limit('Modifie seulement le titre. Conserve le texte, les boutons et le visuel.',true,all),[all[1]]);
 assert.deepEqual(limit('Réécris le titre sans changer le texte, les photos ou le bouton.',false,all),[all[0]]);
 assert.deepEqual(limit('Réécris le titre. Garde le texte, le titre et le bouton.',true,all),[]);
 assert.deepEqual(limit('Réécris le titre sans changer les mots.',true,all),[]);
 assert.deepEqual(limit('Conserve le texte, remplace le titre.',true,all),[all[1]]);
 assert.deepEqual(limit('Replace only the title of this block with “Our work”. Keep the text, buttons and pictures.',true,all),
  [{field:'heroHeading',value:'Our work'}]);
});

test('unchanged targeted edits never stage a draft or retry, and only a confirmed credit release settles the journal',async()=>{
 const f=targetedRefinementHarness(),project=compositionProject('graphic',true);
 const page=project.pages[0],block=page.sections[0];
 block.presentation={headingColor:'#AAbb22'};
 project.artDirection.headerBackground='#1122aa';
 const noChange={code:'SITE_NOTHING_TO_APPLY',status:422};
 const body={project,blockTarget:{pageId:'home',sectionIndex:0,part:'auto'},instruction:'Améliore ce bloc'};
 for(const changes of [[],[{field:'heroHeading',value:page.title}],[{field:'body',value:block.body.replace(' ','  ')}],
    [{field:'headingColor',value:'#aabb22'}],[{field:'photos',value:[1]}]]){
  await assert.rejects(f.run(body,{changes}),noChange);
  assert.deepEqual(f.events,['authorize','external','reserve','provider','refund']);
  assert.equal(f.calls.length,1);assert.equal(f.staged.length,0);
  assert.deepEqual(f.failures,[{errorCode:noChange.code,outcome:'known_failed',definitiveFailure:true}]);
 }
 await assert.rejects(f.run({project,instruction:'Mets le header en bleu',refinementMode:'design'},{headerBackground:'#1122AA'}),noChange);
 assert.equal(f.calls.length,1);assert.equal(f.staged.length,0);assert.equal(f.events.at(-1),'refund');
 await assert.rejects(f.run(body,{changes:[]},{lostRefund:true}),noChange);
 assert.equal(f.failures[0].outcome,'unknown');assert.equal(f.staged.length,0);
 await assert.rejects(f.run(body,{changes:[]},{noQuota:true}),noChange);
 assert.deepEqual(f.events,['authorize','external','reserve','provider']);assert.equal(f.failures[0].outcome,'known_failed');
 const result=await f.run(body,{changes:[{field:'heroHeading',value:page.title.toUpperCase()}]});
 assert.equal(result.project.pages[0].sections[0].presentation.heroHeading,page.title.toUpperCase());
 assert.deepEqual(f.events,['authorize','external','reserve','provider','commit']);
 assert.equal(f.calls.length,1);assert.equal(f.staged.length,1);assert.equal(f.failures.length,0);
});

test('exact repeated colours and shared titles stop after account verification before a new reservation',async()=>{
 const f=targetedRefinementHarness(), project=compositionProject('graphic',true);
 project.sharedRegions={news:{title:'Nos actualités',background:'#123AbC'},footer:{background:'#ABC123'}};
 project.artDirection.headerBackground='#1122aa';
 for(const [refinementMode,instruction] of [['design','Mets le header en #1122AA'],['footer_surface','#abc123'],['news_surface','#123abc'],['news_title','Nos  actualités']]){
  await assert.rejects(f.run({project,instruction,refinementMode}),{code:'SITE_NOTHING_TO_APPLY',status:422});
  assert.deepEqual(f.events,['authorize']);assert.equal(f.calls.length,0);assert.equal(f.staged.length,0);
  assert.equal(f.failures[0].outcome,'known_failed');
 }
 // An earlier attempt may already hold a credit. Settle that attempt normally.
 await assert.rejects(f.run({project,instruction:'Mets le header en #1122AA',refinementMode:'design'},
  {headerBackground:'#1122aa'},{creditState:'reserved'}),{code:'SITE_NOTHING_TO_APPLY'});
 assert.deepEqual(f.events,['authorize','external','reserve','provider','refund']);
});

test('automatic photo assignments reach block prompts by number only and previous requests replay unchanged',async()=>{
 for(const [part,sectionIndex,current,next] of [['auto',0,[1],2],['images',1,[2],1],['images',2,[],2]]){
  const calls=[];
  const f=harness({overrides:{'lib/aiGatewayClient.ts':{getSiteAiNonDispatchReason:()=>null,
    aiGenerateJSON:async request=>{calls.push(request);return {changes:[{field:'photos',value:[next]}]};}}}});
  const source=structuredClone(f.project);
  source.visuals=compositionProject('graphic',true).visuals;
  source.artDirection.sections[0].media[1]='feature';
  const options={source,instruction:'Change la photo',blockTarget:{pageId:'home',sectionIndex,part}};
  const result=await f.run(options);
  assert.equal(calls.length,1);
  const {input,system,responseSchema,model,maxOutputTokens}=calls[0], context=JSON.parse(input);
  assert.deepEqual(context.block.selectedPhotos,current);
  assert.equal('appearance' in context,part==='auto');
  assert.deepEqual(result.pages[0].sections[sectionIndex].presentation.imageIds,[(next===1?source.visuals.hero:source.visuals.gallery[0]).id]);
  for(const image of [source.visuals.hero,...source.visuals.gallery]){
    assert.ok(!input.includes(image.id));assert.ok(!input.includes(image.url));
  }
  assert.deepEqual(await f.run(options),result);
  // The earlier prompt lacked selectedPhotos on automatic assignments.
  delete context.block.selectedPhotos;
  const {target,block,authoritative,brandHash}=context;
  assert.equal(f.s.rows.get('direction').contextHash,hash(JSON.stringify({target,block,authoritative,brandHash})));
  f.s.rows.get('direction').requestHash=hash(JSON.stringify({system,input:JSON.stringify(context),schema:responseSchema.schema,model,maxOutputTokens}));
  assert.deepEqual(await f.run(options),result);assert.equal(calls.length,1);
 }
});

test('automatic photos include the three service cards until the professional clears or replaces them',()=>{
 const {load}=runtime(),{siteBlockRefinement,siteBlockChanged}=load('lib/sites/siteBlockRefinement.ts');
 const program=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(8,2);
 const project=artifact(program.pages.map(page=>page.id));
 project.creationProgram={version:2,id:program.id};project.designIdentity='dynamic';project.coverStyle='immersive';
 const photos=Array.from({length:4},(_,i)=>({id:'photo-'+i,alt:'Atelier',source:'upload',width:1200,height:800}));
 project.visuals={hero:photos[0],gallery:photos.slice(1)};
 project.pages[0].sections[1].type='services';
 const target={pageId:'home',sectionIndex:1,part:'images'};
 assert.deepEqual(siteBlockRefinement(project,target).automaticPhotos,[2,3,4]);
 const local=structuredClone(project);
 local.pages[0].sections[1].presentation={imageIds:[]};
 assert.equal(siteBlockChanged(project,local,target),true);
 assert.deepEqual(siteBlockRefinement(local,target).context.selectedPhotos,[]);
 assert.equal(siteBlockRefinement(local,target).automaticPhotos,undefined);
 local.pages[0].sections[1].presentation.imageIds=[photos[1].id,photos[0].id];
 assert.deepEqual(siteBlockRefinement(local,target).context.selectedPhotos,[2,1]);
});

function assertStrict(schema){
 if(!schema||typeof schema!=='object')return;
 if(schema.type==='object'){assert.equal(schema.additionalProperties,false);assert.deepEqual([...schema.required].sort(),Object.keys(schema.properties).sort());}
 if(schema.properties)Object.values(schema.properties).forEach(assertStrict);if(schema.items)assertStrict(schema.items);schema.anyOf?.forEach(assertStrict);
}
function programHarness(program, overrides, editOutput = (_stage, value) => value) {
    const ids=program.pages.map(page=>page.id);
    return harness({ids,overrides,http(request,_i,seed){
      if(stage(request)==='direction')return{durationMs:100,value:editOutput('direction',direction(seed))};
      const currentCopy=JSON.stringify(request.body).includes('ÉDITION DES PAGES v1');
      if(stage(request)==='seo'){
        const seo=structuredClone(seed.seo);
        if(currentCopy) for(const page of seo.pages) page.title+=' | Conseil';
        return{durationMs:100,value:editOutput('seo',seo)};
      }
      const authored=writing(seed);
      const recipe=JSON.stringify(request.body).includes('PARCOURS ÉDITORIAL v1')?siteEditorialProgram(program):program;
      authored.pages=authored.pages.map((page,p)=>({...page,sections:recipe.pages[p].blocks.map((block,i)=>({
        type:block.type,title:page.title+' — '+['Votre demande','Un échange','Les possibilités','Notre approche','La suite'][i],
        body:page.title+'. '+['Votre besoin guide le premier échange.','Nous pouvons préciser votre demande.','Découvrez les possibilités utiles.','Vos questions orientent la discussion.','Prenez contact pour en parler.'][i],items:[],cta:null
      }))}));
      if(currentCopy) for(const page of authored.pages.filter(p=>['services','service2','service3'].includes(p.id))){
        page.sections.at(-1).cta={action:'contact',label:'Échanger sur '+page.title.toLocaleLowerCase('fr')};
      }
      return{durationMs:100,value:editOutput('writing',authored)};
    }});
}
const siteCreationProgram=runtime().load('lib/sites/siteCreationPrograms.ts').siteCreationProgram;
const {sitePipelinePlan,siteLongFormPlan,sitePipelineCandidates}=runtime().load('lib/sites/siteGenerationPipelineContracts.ts');
const {siteEditorialProgram}=runtime().load('lib/sites/siteEditorialProgram.ts');
function longFormHarness(size,edit=(_stage,value)=>value,overrides) {
 const program=siteCreationProgram(size,2), ids=program.pages.map(p=>p.id);
 const editorial=runtime().load('lib/sites/siteLongFormEditorial.ts');
 const recipe=editorial.siteInDepthProgram(siteEditorialProgram(program));
 const f=harness({ids,overrides,http(req,index,seed){
   const checkpoint=/^inrcy_sites_(.+)_v2$/u.exec(req.body.text.format.name)?.[1];
   let value;
   if(checkpoint==='direction') value=direction(seed);
   else if(checkpoint==='seo') value={pages:seed.seo.pages.map(p=>({...p,title:p.title+' | Conseil et projets'}))};
   else {
     const id=checkpoint?.slice(6),i=ids.indexOf(id);assert.notEqual(i,-1);
     const version=JSON.stringify(req.body).match(/RÉDACTION LONGUE PAR PAGE v(\d)/u)?.[1];
     const edition=version==='4'?'brief-v4':version==='3'?'light-v3':version==='2'?'concise-v2':'legacy';
     value={title:seed.title,tagline:seed.tagline,pages:[samplePageCopy(seed.pages[i],recipe.pages[i].blocks,i,edition)]};
   }
   return {durationMs:1100,value:edit(checkpoint,value,index)};
 }});
 const options={...withVisualDirection(f,'[iNrCy design: luxury]'),creationProgramVersion:2,enableLongForm:true};
 return {f,ids,options,editorial};
}
test('nine signed site recipes carry six different businesses from their writing briefs through all published pages', {timeout:240000}, async()=>{
 await verifyTradeDesignMatrix(longFormHarness);
});
test('the current direction cannot split one named service to fill three offer pages',async()=>{
 const state=structuredClone(STATE);
 state.questionnaire.fields.services.value=['Peinture et décoration','Papier peint','Revêtements de sol'];
 state.questionnaire.fields.visualDirection.value='[iNrCy design: luxury]';
 state.questionnaire.fields.description.value='Nous proposons peinture et décoration, papier peint et revêtements de sol.';
 const {f,ids,options}=longFormHarness(6,(stage,value)=>{
   if(stage==='direction')for(const [i,label] of ['Peinture','Décoration','Papier peint'].entries())value.pages[i+1].navLabel=label;
   return value;
 });
 const gen=f.h.load('lib/sites/siteGeneration.ts'),prompt=gen.siteGenerationPrompt(state,'',ids,undefined,true);
 await assert.rejects(f.run({...options,system:prompt.system,briefInput:prompt.input}),e=>e.code==='SITE_AI_INVALID_RESPONSE');
 assert.deepEqual(f.h.requests.map(r=>r.body.text.format.name),Array(2).fill('inrcy_sites_direction_v2'));
});
test('one four-page design adapts its direction, each writing brief, SEO and visual subjects to the profession in Mon entreprise', async()=>{
  const examples = [
    { source:'[[SECTOR:hotel_restaurant]] restaurant', profession:'Restaurant', sector:'Hôtel / Restaurant', question:'Pour quelle occasion' },
    { source:'[[SECTOR:artisan_btp]] electricien', profession:'Électricien', sector:'BTP', question:'contraintes d’accès' },
    { source:'[[SECTOR:sante]] kine', profession:'Kinésithérapeute', sector:'Santé', question:'sans conseil clinique personnalisé' },
    { source:'[[SECTOR:metiers_art]] ebeniste', profession:'Ébéniste', sector:'Métiers d’art / Artisanat spécialisé', question:'comparer une matière' },
    { source:'[[SECTOR:architecture_design]] architecte_interieur', profession:'Architecte d’intérieur', sector:'Architecture / Design intérieur', question:'contraintes changent le choix entre deux implantations' },
  ];
  for(const example of examples) {
    const { f, options } = longFormHarness(4);
    const business = { sector:example.source };
    const profile = f.h.load('lib/aiGenerationProfile.ts').buildNormalizedAiGenerationProfile({business});
    const dna = f.h.load('lib/sites/siteEditorialDna.ts').siteEditorialDna(profile,business);
    const illustration = f.h.load('lib/aiMediaFreeDnaContext.ts').selectAiMediaFreePublicationDna({profile,prompt:'Photo pour présenter le métier'});
    assert.equal(illustration.identite.metier,example.profession);
    assert.equal(illustration.identite.secteur,example.sector);
    const result = await f.run({...options,editorialDna:dna});
    assert.equal(result.designSystem,'luxe-4');
    assert.equal(f.h.requests.length,6);
    for (const request of f.h.requests) {
      const body=JSON.stringify(request.body);
      assert.ok(body.includes(example.profession) && body.includes(example.sector));
      if(request.body.text.format.name.includes('_write_')) {
        assert.ok(body.includes(example.question));
        assert.ok(body.includes('COMPOSITION DES RUBRIQUES'));
        assert.ok(body.includes('LECTURE PAR ÉDITION') && body.includes('une phrase courte par puce'));
        assert.ok(body.includes('Intitulé bref : explication concrète') && body.includes('Sans méthode attestée, garde items vide'));
        assert.ok(body.includes('Ne décris aucun visuel supposé'));
      } else assert.equal(body.includes('COMPOSITION DES RUBRIQUES'),false);
    }
    assert.ok(JSON.stringify(f.h.requests.at(-2).body).includes('exemple de premier message'));
    assert.ok(JSON.stringify(f.h.requests.at(-1).body).includes('recherche distincte'));
  }
});
test('a paid long-form writing checkpoint keeps its original prompt and exact native copy after new component instructions',async()=>{
 const previousModule=runtime().load('lib/sites/siteLongFormEditorial.ts');
 const old=longFormHarness(4,undefined,{'lib/sites/siteLongFormEditorial.ts':{...previousModule,siteNativeBlockWritingGuidance:()=>''}});
 const published=await old.f.run(old.options),fingerprints=[...old.f.s.rows.values()].map(row=>row.requestHash);
 assert.ok(old.f.h.requests.every(request=>!JSON.stringify(request.body).includes('COMPOSITION DES RUBRIQUES')));
 const resumed=longFormHarness(4);
 assert.deepEqual(await resumed.f.run({...resumed.options,store:old.f.s}),published);
 assert.deepEqual([...old.f.s.rows.values()].map(row=>row.requestHash),fingerprints);
 assert.equal(resumed.f.h.requests.length,0);
});
test('paid native blocks replay at their original fingerprint across the editorial list release',async()=>{
 const previousModule=runtime().load('lib/sites/siteLongFormEditorial.ts');
 const old=longFormHarness(4,undefined,{'lib/sites/siteLongFormEditorial.ts':{...previousModule,siteReadingListWritingGuidance:()=>''}});
 await old.f.s.open(siteLongFormPlan(sitePipelinePlan(old.ids,'fresh',undefined,true),'light-v3'));
 const published=await old.f.run(old.options),fingerprints=[...old.f.s.rows.values()].map(row=>row.requestHash);
 const writing=old.f.h.requests.filter(request=>request.body.text.format.name.includes('_write_'));
 assert.ok(writing.length>0 && writing.every(request=>JSON.stringify(request.body).includes('COMPOSITION DES RUBRIQUES') && !JSON.stringify(request.body).includes('LECTURE PAR ÉDITION')));
 const resumed=longFormHarness(4);
 assert.deepEqual(await resumed.f.run({...resumed.options,store:old.f.s}),published);
 assert.deepEqual([...old.f.s.rows.values()].map(row=>row.requestHash),fingerprints);
 assert.equal(resumed.f.h.requests.length,0);
});
test('ten reading languages count lexical words only in actual copy; stuffing and recycled claims cannot reach the editorial minimum',()=>{
 const {editorial}=longFormHarness(4);
 for(const [language,body,count] of [
   ['fr','Planifier le rangement.',3],['en','Prepare the layout.',3],['de','Den Raum planen.',3],
   ['es','Preparar este espacio.',3],['it','Progettare questo spazio.',3],['nl','Plan deze ruimte.',3],
   ['pt','Preparar este espaço.',3],['tr','Işığı ölçerek başlayın.',3],['zh','空间设计需要考虑采光。',5],['th','การออกแบบห้องต้องคำนึงถึงแสง',7],
 ]){
   const page={id:'contact',title:'ignored',sections:[{title:'ignored',body,items:[body,'123 456'],cta:{label:'ignored'}}]};
   assert.equal(editorial.siteVisibleCopyWords(page,language),2*count);
 }
 const blocks=Array.from({length:6},()=>({type:'story'}));
 const good=samplePageCopy({id:'home',title:'Le projet'},blocks,0);
 assert.equal(editorial.siteLongFormCopyIssue(good,'fr'),null);
 assert.equal(editorial.siteLongFormCopyIssue({...good,sections:good.sections.slice(0,5)},'fr'),'block_count');
 const altered=structuredClone(good);
 altered.sections[0].body='Matières '.repeat(280);assert.equal(editorial.siteLongFormCopyIssue(altered,'fr'),'repeated_words');
 altered.sections[0].body=Array.from({length:110},(_,i)=>'terme'+i).join(', ');assert.equal(editorial.siteLongFormCopyIssue(altered,'fr'),'unstructured_prose');
 const copy=samplePageCopy({id:'services',title:'Le passage'},blocks,1);
 copy.sections[0].body=good.sections[0].body;assert.equal(editorial.siteLongFormCopyIssue(copy,'fr',[good]),'recycled_prose');
 copy.sections[0].title=good.sections[0].title;assert.equal(editorial.siteLongFormCopyIssue(copy,'fr',[good]),'repeated_heading');
});
test('new page budgets are inclusive; headings, actions and introductions leave space for the actual sections',()=>{
 const {editorial}=longFormHarness(4);
 for(const id of ['home','services','service2','service3','about','approach','faq','area','contact']){
  const primary=['home','services','service2','service3'].includes(id),min=primary?340:id==='contact'?80:140,max=primary?560:id==='contact'?170:290;
  assert.deepEqual(editorial.sitePageWordTarget(id),{min,target:primary?460:id==='contact'?125:215,max});
  assert.deepEqual(editorial.sitePageWordTarget(id,'light-v3'),primary?{min:650,target:750,max:850}:{min:260,target:330,max:385});
  assert.deepEqual(editorial.sitePageWordTarget(id,'concise-v2'),primary?{min:900,target:1000,max:1100}:{min:400,target:450,max:500});
  for(const [words,issue] of [[min-1,'short_page'],[min,null],[max,null],[max+1,'overlong_page']]){
   const count=editorial.siteEditorialBlockCount(id);
   const sections=Array.from({length:count},(_,i)=>{
    const n=Math.floor(words/count)+(i<words%count?1:0);
    const body=Array.from({length:n},(_,j)=>'sujet'+i+'x'+j+(j%15===14?'.':'')+(j%45===44?'\n\n':' ')).join('').trim();
    return {type:'story',title:'Question '+i,body,items:[],cta:null};
   });
   const page={id,title:'Choisir la finition du bois',sections};
   assert.equal(editorial.siteVisibleCopyWords(page,'fr'),words);
   assert.equal(editorial.siteLongFormCopyIssue(page,'fr'),issue,id+' '+words);
   if(issue || id!=='home')continue;
   const withField=patch=>({...page,sections:[{...sections[0],...patch},...sections.slice(1)]});
   assert.equal(editorial.siteLongFormCopyIssue({...page,title:'titre '.repeat(15)},'fr'),'long_heading');
   assert.equal(editorial.siteLongFormCopyIssue(withField({type:'hero'}),'fr'),'long_opening_or_action');
   assert.equal(editorial.siteLongFormCopyIssue(withField({cta:{label:'mot '.repeat(9),action:'contact'}}),'fr'),'long_action');
   assert.equal(editorial.siteLongFormCopyIssue(withField({body:sections[0].body.replaceAll('\n\n',' ')}),'fr'),'long_introduction');
   const longInterior=structuredClone(page);longInterior.sections[1].body=longInterior.sections[1].body.replaceAll('\n\n',' ');
   if(Math.floor(words/count)>65)assert.equal(editorial.siteLongFormCopyIssue(longInterior,'fr'),'long_paragraph');
  }
 }
});
test('brief-v4 measures list entries separately from body paragraphs, including pasted bullets',()=>{
 const {editorial}=longFormHarness(4);
 const words=(stem,n)=>Array.from({length:n},(_,i)=>stem+i).join(' ');
 const sections=Array.from({length:6},(_,i)=>({type:'story',title:'Question '+i,
   body:words('debut'+i+'x',34)+'.\n\n'+words('suite'+i+'x',35)+'.',items:[],cta:null}));
 const page={id:'home',title:'Choisir la finition du bois',sections};
 const check=patch=>editorial.siteLongFormCopyIssue({...page,sections:[sections[0],{...sections[1],...patch},...sections.slice(2)]},'fr');
 const entries=[words('pin',37),words('stylo',33),words('terre',20)];
 assert.equal(check({body:'Trois points à vérifier.',items:entries}),null);
 assert.equal(check({body:'Trois points à vérifier.\n'+entries.map(text=>'• '+text).join('\n')}),null);
 assert.equal(check({body:words('lettre',65)}),null);
 assert.equal(check({body:words('lettre',66)}),'long_paragraph');
 assert.equal(check({body:words('nom',15),items:[words('lettre',66)]}),'long_paragraph');
 const withButton=label=>check({cta:{action:'contact',label}});
 assert.equal(withButton('Échanger avec notre équipe de création'),null);
 assert.equal(withButton('Échanger avec notre équipe de création artisanale'),'long_action');
});
test('a previously admitted editorial plan resumes its original length even before the first direction checkpoint',async()=>{
 const {f,options,ids,editorial}=longFormHarness(4);
 const old=siteLongFormPlan(sitePipelinePlan(ids,'fresh',undefined,true)),before=await f.s.open(old);
 assert.equal(before.stage,null);assert.equal(before.run.calls,0);
 const result=await f.run(options);
 assert.match(JSON.stringify(f.h.requests[0].body),/ÉDITION LONGUE v1/u);
 for(const page of result.pages){
  const length=editorial.siteVisibleCopyWords(page,'fr'),previous=editorial.sitePageWordTarget(page.id,'legacy');
  assert.ok(length>=previous.min&&length<=previous.max);
  assert.ok(length>editorial.sitePageWordTarget(page.id).max);
 }
 const pins=[...f.s.rows.values()].map(row=>row.requestHash);
 assert.ok(f.h.requests.filter(r=>r.body.text.format.name.includes('_write_')).every(r=>JSON.stringify(r.body).includes('RÉDACTION LONGUE PAR PAGE v1')));
 const resumed=longFormHarness(4);assert.deepEqual(await resumed.f.run({...resumed.options,store:f.s}),result);
 assert.equal(resumed.f.h.requests.length,0);assert.deepEqual([...f.s.rows.values()].map(row=>row.requestHash),pins);
});
for(const [edition,version] of [['concise-v2',2],['light-v3',3]])test('a started '+edition+' generation keeps its exact paid stages across a brief-v4 rollout',async()=>{
 const {f,options,ids,editorial}=longFormHarness(4);
 const plan=siteLongFormPlan(sitePipelinePlan(ids,'fresh',undefined,true),edition);
 await f.s.open(plan);
 const site=await f.run(options);
 assert.ok(JSON.stringify(f.h.requests[0].body).includes('ÉDITION ÉDITORIALE v'+version));
 for(const page of site.pages){
   assert.equal(editorial.siteLongFormCopyIssue(page,'fr',[],edition),null);
   assert.ok(editorial.siteVisibleCopyWords(page,'fr')>editorial.sitePageWordTarget(page.id).max);
 }
 const resumed=longFormHarness(4);
 assert.deepEqual(await resumed.f.run({...resumed.options,store:f.s}),site);
 assert.equal(resumed.f.h.requests.length,0);
});
test('all admissible per-page calls including a repair fit the scoped dollar ceiling; an excessive estimate is refused before dispatch',async()=>{
 const {f,options}=longFormHarness(8,undefined,{'lib/aiGatewayEconomics.ts':{estimateAiGatewayCostMicroUsd:()=>2_545_455}});
 await assert.rejects(f.run(options),error=>error.code==='SITE_CREATION_BUDGET_EXCEEDED');
 assert.equal(f.h.requests.length,0);assert.equal(f.s.run.calls,0);assert.equal(f.h.accounting.reserved,0);
});
test('long-form sites validate each real writer checkpoint, fixed block count, per-role words, bounded budget and free replay for all sizes',async()=>{
 for(const [size,blocks,tokens] of [[4,20,47000],[6,32,67000],[8,41,81000]]){
   const {f,ids,options,editorial}=longFormHarness(size);
   const result=await f.run(options);
   assert.equal(result.editorialVolume,'long-form-v1');assert.equal(result.designSystem,'luxe-'+size);
   assert.equal(result.pages.flatMap(p=>p.sections).length,blocks);
   assert.deepEqual([...f.s.rows.keys()],['direction',...ids.map(id=>'write_'+id),'seo']);
   assert.match(JSON.stringify(f.h.requests[0].body),/ÉDITION ÉDITORIALE v4/u);
   assert.equal(f.s.run.calls,size+2);assert.equal(f.s.run.reservedOutputTokens+9000,tokens);
   assert.ok(f.h.requests.every(r=>r.body.text.format.name.endsWith('_v2')));
   for(const [i,page] of result.pages.entries()){
     const n=editorial.siteVisibleCopyWords(page,'fr'),range=editorial.sitePageWordTarget(page.id);
     assert.ok(n>=range.min&&n<=range.max);assert.equal(page.sections.length,editorial.siteEditorialBlockCount(page.id));
     assert.ok(JSON.stringify(f.h.requests[i+1].body).includes('RÉDACTION LONGUE PAR PAGE'));
     assert.equal(f.h.requests[i+1].body.text.format.schema.properties.pages.maxItems,1);
   }
   assert.deepEqual(await f.run(options),result);assert.equal(f.s.run.calls,size+2);
 }
});
test('insufficient page uses only its own repair once and never settles the whole site; scopes of earlier paid journals stay immutable',async()=>{
 const {f,options}=longFormHarness(4,(stage,value)=>{
   if(stage==='write_services') for(const s of value.pages[0].sections)s.body='Le choix dépend du besoin.';
   return value;
 });
 await assert.rejects(f.run(options),e=>e.code==='SITE_AI_INVALID_RESPONSE');
 assert.deepEqual(f.h.requests.map(r=>r.body.text.format.name),['direction','write_home','write_services','write_services'].map(s=>'inrcy_sites_'+s+'_v2'));
 assert.equal(f.s.rows.get('write_home').state,'completed');assert.equal(f.s.rows.get('write_services').state,'invalid');
 await assert.rejects(f.run(options),e=>e.code==='SITE_AI_INVALID_RESPONSE');assert.equal(f.h.requests.length,4);
 const old=programHarness(siteCreationProgram(4,2));
 const settings={...withVisualDirection(old,'[iNrCy design: luxury]'),creationProgramVersion:2};
 const saved=await old.run(settings),hashes=[...old.s.rows.values()].map(r=>r.requestHash);
 const now=programHarness(siteCreationProgram(4,2));
 assert.deepEqual(await now.run({...settings,store:old.s,enableLongForm:true}),saved);
 assert.deepEqual([...old.s.rows.values()].map(r=>r.requestHash),hashes);assert.equal(now.h.requests.length,0);
 old.s.rows.delete('seo');old.s.run.calls=2;old.s.run.reservedOutputTokens=16500;
 assert.deepEqual(await now.run({...settings,store:old.s,enableLongForm:true}),saved);
 assert.deepEqual(now.h.requests.map(r=>r.body.text.format.name),['inrcy_sites_seo_v1']);assert.equal(old.s.rows.get('seo').requestHash,hashes.at(-1));
});

test('signed editorial plans progress from a compact grouped offer to five useful blocks per magazine offer without rewriting paid journals',async()=>{
 for(const [size,expected] of [[4,[3,4,3,2]],[6,[3,4,4,4,4,2]],[8,[5,5,5,5,3,4,4,2]]]){
  const program=siteCreationProgram(size,2),rich=programHarness(program),options={...withVisualDirection(rich,'[iNrCy design: authentic]'),creationProgramVersion:2};
  const result=await rich.run(options);
  assert.deepEqual(result.pages.map(p=>p.sections.length),expected);
  assert.ok(result.pages.filter(p=>/^services?$|^service[23]$/u.test(p.id)).every(p=>p.sections.at(-1).cta.action==='contact'));
  assert.equal(rich.h.requests.length,3); assert.ok(rich.h.requests.every(r=>JSON.stringify(r.body).includes('PARCOURS ÉDITORIAL v1')));
  const stored=[...rich.s.rows.values()].map(row=>row.requestHash);
  assert.deepEqual(await rich.run(options),result);assert.equal(rich.h.requests.length,3);
  assert.deepEqual([...rich.s.rows.values()].map(row=>row.requestHash),stored);
 }
 const program=siteCreationProgram(6,2),old=programHarness(program,{'lib/sites/siteEditorialProgram.ts':{siteEditorialProgram:()=>null}});
 const options={...withVisualDirection(old,'[iNrCy design: luxury]'),creationProgramVersion:2};
 const accepted=await old.run(options),hashes=[...old.s.rows.values()].map(r=>r.requestHash);
 assert.ok(old.h.requests.every(r=>JSON.stringify(r.body).includes('Le site produit ne possède aucun formulaire')));
 const resumed=programHarness(program);
 assert.deepEqual(await resumed.run({...options,store:old.s}),accepted); assert.equal(resumed.h.requests.length,0);
 old.s.rows.delete('writing');old.s.rows.delete('seo');old.s.run.calls=1;old.s.run.reservedOutputTokens=4000;
 assert.deepEqual(await resumed.run({...options,store:old.s}),accepted);
 assert.deepEqual([...old.s.rows.values()].map(r=>r.requestHash),hashes);
 assert.ok(resumed.h.requests.every(r=>!JSON.stringify(r.body).includes('PARCOURS ÉDITORIAL v1')));
});

test('two account-scoped professional and communication profiles reach the right page plans, public copy and photographic briefs',async()=>{
 const examples=[
  {name:'Atelier Fougère',service:'Ébénisterie',zone:'Anjou',strength:'Assemblages démontables',need:'Aménager une alcôve',style:'coulisses',voice:'je',address:'tu',action:'reserver',palette:'regard documentaire',account:'10000000-0000-4000-8000-000000000001'},
  {name:'Studio Méridien',service:'Conseil éditorial',zone:'Alsace',strength:'Lexiques métier',need:'Harmoniser les publications',style:'expert',voice:'nous',address:'vous',action:'devis',palette:'détail fonctionnel',account:'20000000-0000-4000-8000-000000000002'}];
 for(const e of examples){
  const privateMarker='MARQUEUR_INTERNE_CONFIDENTIEL';
  const rows={business_profiles:{company_name:e.name,business_description:e.service+' pour les professionnels.',services:[e.service],intervention_zones:[e.zone],strengths:[e.strength],
    customer_typologies:['Professionnels'],communication_style:e.style,ai_voice:e.voice,ai_language:'fr',tone:'warm',ai_preferred_angle:'quality',
    address_mode:e.address,ai_liked_example:privateMarker,ai_custom_instructions:privateMarker,ai_channel_ctas:{site_web:{choice:e.action,url:'https://confidentiel.invalid',phone:'0123456789'}}},
   profiles:{},business_ai_memories:{memory:{specialties:[e.service],customerNeeds:[e.need],commitments:[e.strength],forbiddenVocabulary:['Miracle'],
     referenceDocuments:[{name:privateMarker}],campaignCalendar:privateMarker}}};
  const access={actorId:e.account,accountId:e.account};
  const fixture=runtime({overrides:{'lib/sites/creationAccess.ts':{requireSiteCreationAccess:async()=>access},'lib/supabaseAdmin.ts':{supabaseAdmin:{
    from(table){return{select(){return this},eq(column,account){assert.equal(account,e.account);assert.equal(column,table==='business_ai_memories'?'account_id':'user_id');return this},
      order(){return this},limit(){return this},async maybeSingle(){return{data:rows[table],error:null}}}}}}}});
  const read=fixture.load('./lib/sites/siteCreationProject.ts').readSiteCreationGenerationContext;
  const answers={pages:['home','services','about','contact'],visualDirection:'[iNrCy design: authentic]'};
  const current=await read(new Request('https://local.test'),access,answers);
  const {state,editorialDna}=current;
  assert.deepEqual(editorialDna.businessFacts.customerNeeds,[e.need]);assert.deepEqual(editorialDna.businessFacts.commitments,[e.strength]);
  assert.equal(editorialDna.communication.voice,e.voice);assert.equal(editorialDna.communication.websiteAction,e.action);assert.equal(editorialDna.communication.addressMode,e.address);
  assert.deepEqual(state.questionnaire.fields.serviceAreas.value,[e.zone]);assert.deepEqual(state.questionnaire.dnaContext.strengths,[e.strength]);
  const program=siteCreationProgram(4,2),g=programHarness(program,{},(stage,value)=>{
    if(stage==='direction')value.pages[1].navLabel=e.service;
    if(stage==='writing'){value.pages[1].title=e.service;value.pages[1].sections[1].body=e.address==='tu'?'Tu souhaites '+e.need.toLowerCase()+' ? Explique-moi ton usage.':'Vous souhaitez '+e.need.toLowerCase()+' ? Décrivez-nous votre besoin.';
      value.pages[2].sections[0].body=e.strength+' caractérisent notre activité en '+e.zone+'.';}
    return value;
  });
  const gen=g.h.load('lib/sites/siteGeneration.ts'),ids=program.pages.map(p=>p.id),prompt=gen.siteGenerationPrompt(state,'',ids,undefined,true);
  const result=await g.run({enableCreationProgram:true,creationProgramVersion:2,system:prompt.system,briefInput:prompt.input,editorialDna,
    validate:(value,rich)=>gen.validateSiteGeneratedText(value,state,ids,undefined,true,false,rich?editorialDna.businessFacts:undefined),
    validateFragments:(strings,rich)=>gen.validateSiteTextFragments(strings,state,undefined,rich?editorialDna.businessFacts:undefined)});
  assert.equal(g.h.requests.length,3);assert.equal(result.photoStyle,e.style);const json=JSON.stringify(result);
  assert.ok(json.includes(e.need.toLowerCase())&&json.includes(e.strength)&&json.includes(e.zone));
  assert.ok(!json.includes(privateMarker)&&!json.includes('pageSources')&&!json.includes('websiteAction'));
  const other=examples.find(x=>x!==e);assert.ok(!json.includes(other.zone)&&!json.includes(other.strength));
  for(const request of g.h.requests){
    const raw=JSON.stringify(request.body);for(const literal of [e.service,e.zone,e.strength,e.need,e.style,'businessFacts.customerNeeds','brand.strengths','formulaire de contact sur la page Contact'])assert.ok(raw.includes(literal),literal);
    for(const literal of [other.strength,other.zone,privateMarker,'confidentiel.invalid','0123456789','Le site produit ne possède aucun formulaire'])assert.ok(!raw.includes(literal),literal);
  }
  const photo=g.h.load('lib/sites/sitePhotoDirection.ts').originalSitePhotoBrief({...result,language:'fr'},0,14);
  assert.ok(photo.direction.toLowerCase().includes(e.palette));assert.ok(!photo.direction.includes(privateMarker));
  const forbidden='Livraison gratuite sous 48 heures.';assert.throws(()=>gen.validateSiteTextFragments([forbidden],state,undefined,editorialDna.businessFacts));
  const prior=state.dnaRevision; rows.business_profiles.ai_voice=e.voice==='nous'?'je':'nous';
  await assert.rejects(read(new Request('https://local.test'),access,answers,prior),err=>err.code==='SITE_CONFLICT');
 }
});

test('a communication angle, forbidden word or unrelated figure cannot serve as proof of a commercial claim',()=>{
 const h=runtime(),gen=h.load('lib/sites/siteGeneration.ts'),state=structuredClone(STATE);
 state.questionnaire.dnaContext={forbiddenVocabulary:['gratuit','99 €','notre équipe'],brandPersonality:['rapide']};
 const facts={offersAndArguments:'L’offre comprend 99 couleurs. L’étude coûte 49 euros. Sa durée est de 2 jours.'};
 for(const copy of ['Le service est gratuit.','Notre équipe vous accompagne.','Découvrez nos avis clients.','Nous proposons des projets déjà livrés.','Tarif de 99 €','Delivered in 99 days.']){
   assert.throws(()=>gen.validateSiteTextFragments([copy],state,undefined,facts),error=>error.code==='SITE_AI_INVALID_RESPONSE',copy);
 }
 for(const copy of ['L’étude coûte 49 €.','Allow 2 days.','Quel usage souhaitez-vous privilégier ?'])
   assert.doesNotThrow(()=>gen.validateSiteTextFragments([copy],state,undefined,facts));
 const contact='Remplissez le formulaire de contact pour décrire votre demande.';
 assert.doesNotThrow(()=>gen.validateSiteTextFragments([contact],state,undefined,{}));
 assert.throws(()=>gen.validateSiteTextFragments([contact],state),error=>error.code==='SITE_AI_INVALID_RESPONSE');
});

test('paid size changes write the new DNA-led recipe for added pages while retaining every approved source page',async()=>{
 const create=programHarness(siteCreationProgram(4,2));
 const initial=await create.run({...withVisualDirection(create,'[iNrCy design: authentic]'),creationProgramVersion:2});
 let source={...create.project,...initial,language:'fr',tone:'warm'};
 const editorialDna={businessFacts:{customerNeeds:['Choisir les essences']},communication:{communicationStyle:'coulisses'}};
 for(const [size,mode] of [[6,'extend'],[8,'extend'],[8,'rebuild']]){
   const recipe=siteCreationProgram(size,2),f=programHarness(recipe),redesign={mode,pageCount:size,designIdentity:'authentic'};
   const model=await f.run({enableCreationProgram:true,creationProgramVersion:2,source,redesign,editorialDna});
   assert.equal(f.h.requests.length,3);assert.ok(f.h.requests.every(r=>JSON.stringify(r.body).includes('Choisir les essences')));
   const {mergeSiteProjectRevision}=f.h.load('lib/sites/siteProjectRedesign.ts'),merged=mergeSiteProjectRevision(source,redesign,model);
   assert.equal(merged.photoStyle,'coulisses'); assert.equal(merged.designSystem,'authentique-'+size);
   const expected=siteEditorialProgram(recipe);
   for(const page of merged.pages){
     const old=mode==='extend'?source.pages.find(p=>p.id===page.id):null;
     if(old) assert.deepEqual(page,old);
     else assert.deepEqual(page.sections.map(s=>s.type),expected.pages.find(p=>p.id===page.id).blocks.map(b=>b.type));
   }
   source=merged;
 }
});

test('three offers named only in the approved professional offer notes can open their own pages',async()=>{
 const fixture=programHarness(siteCreationProgram(6,2)),state=structuredClone(STATE),gen=fixture.h.load('lib/sites/siteGeneration.ts');
 const ids=fixture.options.pageIds,editorialDna={businessFacts:{offersAndArguments:'Trois prestations sont proposées : Conseil, Jardin et Terrasse.'},communication:{}};
 state.questionnaire.fields.services.value=[];state.questionnaire.fields.description.value=null;state.questionnaire.fields.visualDirection.value='[iNrCy design: dynamic]';
 assert.throws(()=>gen.siteGenerationPrompt(state,'',ids),e=>e.code==='SITE_INVALID_REQUEST');
 const prompt=gen.siteGenerationPrompt(state,'',ids,undefined,true,editorialDna.businessFacts);
 const result=await fixture.run({enableCreationProgram:true,creationProgramVersion:2,editorialDna,system:prompt.system,briefInput:prompt.input,
   validate:(value,rich)=>gen.validateSiteGeneratedText(value,state,ids,undefined,true,false,rich?editorialDna.businessFacts:undefined),
   validateFragments:(strings,rich)=>gen.validateSiteTextFragments(strings,state,undefined,rich?editorialDna.businessFacts:undefined)});
 assert.deepEqual(result.pages.slice(1,4).map(page=>page.navLabel),['Conseil','Jardin','Terrasse']); assert.equal(fixture.h.requests.length,3);
 assert.ok(fixture.h.requests.every(r=>JSON.stringify(r.body).includes('Jardin et Terrasse')));
});

test('new V2 programs use short visible headings, separate search titles and an actionable offer block at every size',async()=>{
 for(const count of [4,6,8]){
  const fixture=programHarness(siteCreationProgram(count,2));
  const options={enableCreationProgram:true,creationProgramVersion:2};
  const result=await fixture.run(options);
  assert.deepEqual(fixture.h.requests.map(stage),['direction','writing','seo']);
  assert.ok(fixture.h.requests.every(r=>JSON.stringify(r.body).includes('ÉDITION DES PAGES v1')));
  const offers=result.pages.filter(p=>['services','service2','service3'].includes(p.id));
  assert.equal(offers.length,count===4?1:3);
  for(const page of offers) assert.ok(page.sections.some(s=>s.cta?.action==='contact' && s.cta.label.includes(page.title.toLowerCase())));
  assert.ok(result.pages.every((page,i)=>page.title.length<=48 && page.title!==result.seo.pages[i].title));
  assert.deepEqual(await fixture.run(options),result); assert.equal(fixture.h.requests.length,3);
 }
});

test('one bounded repair rejects a long H1, an absent or repeated offer CTA, a self link or a search title that repeats the H1',async()=>{
 for(const problem of ['heading','missing','repeated','self','seo']){
  let repaired=false;
  const fixture=programHarness(siteCreationProgram(8,2),{},(stage,value)=>{
   if(repaired || stage!==(problem==='seo'?'seo':'writing')) return value;
   repaired=true;
   if(problem==='heading') value.pages[0].title='Faites circuler vos idées sur plusieurs canaux de communication';
   if(problem==='seo') value.pages[0].title='Accueil !';
   if(problem==='missing') value.pages.find(p=>p.id==='service2').sections.at(-1).cta=null;
   if(problem==='repeated') for(const page of value.pages.filter(p=>['services','service2'].includes(p.id))) page.sections.at(-1).cta.label='Contact';
   if(problem==='self') value.pages.find(p=>p.id==='services').sections.at(-1).cta.action='services';
   return value;
  });
  const options={enableCreationProgram:true,creationProgramVersion:2};
  const result=await fixture.run(options);
  assert.equal(fixture.h.requests.length,4); assert.equal(fixture.s.run.repairUsed,true);
  assert.deepEqual(await fixture.run(options),result); assert.equal(fixture.h.requests.length,4);
 }
});

test('six-page systems select their own opening and preserve completed or interrupted historical direction fingerprints',async()=>{
 const program=siteCreationProgram(6,2), review=runtime().load('lib/sites/siteEditorialReview.ts');
 const old=programHarness(program,{'lib/sites/siteEditorialReview.ts':{...review,SITE_IMMERSIVE_COVER_GUIDANCE:''},'lib/sites/siteDesignSystems.ts':{siteDesignSystemFor:()=>null}});
 const options={...withVisualDirection(old,'[iNrCy design: dynamic]'),creationProgramVersion:2};
 const accepted=await old.run(options);
 assert.equal(accepted.designIdentity,'dynamic');assert.equal(accepted.coverStyle,undefined);assert.equal(accepted.designSystem,undefined);
 const after=programHarness(program);
 assert.deepEqual(await after.run({...options,store:old.s}),accepted);assert.equal(after.h.requests.length,0);
 old.s.rows.delete('writing');old.s.rows.delete('seo');old.s.run.calls=1;old.s.run.reservedOutputTokens=4000;
 assert.deepEqual(await after.run({...options,store:old.s}),accepted);assert.deepEqual(after.h.requests.map(stage),['writing','seo']);
 for(const identity of ['luxury','dynamic','authentic']){
  const fresh=programHarness(program),start={...withVisualDirection(fresh,'[iNrCy design: '+identity+']'),creationProgramVersion:2};
  const result=await fresh.run(start);assert.equal(result.coverStyle,undefined);
  const system=fresh.h.load('lib/sites/siteDesignSystems.ts').siteDesignSystemFor(6,identity);
  const {systemBlockLayout}=fresh.h.load('lib/sites/siteSystemComposition.ts');
  assert.equal(result.artDirection.header,'minimal');
  for(const [p,plan] of result.artDirection.sections.entries()) assert.deepEqual(plan.layouts,siteEditorialProgram(program).pages[p].blocks.map((b,i)=>systemBlockLayout(system,i,b.type,b.layout)));
  assert.equal(result.designSystem,({luxury:'luxe-6',dynamic:'dynamique-6',authentic:'authentique-6'})[identity]);
  assert.deepEqual(await fresh.run(start),result);assert.equal(fresh.h.requests.length,3);
 }
});

test('an accepted V2 direction preserves its original editorial rules and request hashes after an interruption',async()=>{
 const program=siteCreationProgram(8,2),review=runtime().load('lib/sites/siteEditorialReview.ts');
 const earlier=programHarness(program,{'lib/sites/siteEditorialReview.ts':{...review,SITE_PROGRAM_EDITORIAL_GUIDANCE:{}}});
 const options={...withVisualDirection(earlier,'[iNrCy design: dynamic]'),creationProgramVersion:2};
 const first=await earlier.run(options);
 assert.ok(first.pages.find(page=>page.id==='services').sections.every(s=>s.cta===null));
 const hashes=[...earlier.s.rows.values()].map(row=>row.requestHash);
 const current=programHarness(program);
 assert.deepEqual(await current.run({...options,store:earlier.s}),first); assert.equal(current.h.requests.length,0);
 earlier.s.rows.delete('writing'); earlier.s.rows.delete('seo'); earlier.s.run.calls=1; earlier.s.run.reservedOutputTokens=4000;
 assert.deepEqual(await current.run({...options,store:earlier.s}),first);
 assert.deepEqual(current.h.requests.map(stage),['writing','seo']);
 assert.deepEqual([...earlier.s.rows.values()].map(row=>row.requestHash),hashes);
 assert.ok(current.h.requests.every(request=>!JSON.stringify(request.body).includes('ÉDITION DES PAGES v1')));
});

test('short headings count graphemes and offer actions are independent of language and block type',()=>{
 const {validProgramHeadingsAndLinks,distinctFromPageHeading}=runtime().load('lib/sites/siteEditorialReview.ts');
 const check=title=>validProgramHeadingsAndLinks([{id:'services',title,sections:[{type:'story',cta:{action:'contact',label:'詳しく問い合わせる'}}]}]);
 assert.ok(check('ที่'.repeat(48))); assert.equal(check('ที่'.repeat(49)),false);
 assert.ok(check('服务项目')); assert.ok(check('e\u0301'.repeat(48)));
 assert.equal(distinctFromPageHeading('服务项目。','服务项目'),false);
 assert.ok(distinctFromPageHeading('服务项目｜品牌','服务项目'));
});
function withVisualDirection(fixture, visualDirection) {
  const brief = JSON.parse(fixture.options.briefInput);
  brief.brief.visualDirection = visualDirection;
  return {enableCreationProgram:true,briefInput:JSON.stringify(brief)};
}
test('new creations apply six server programs, write the fixed block sequence, send distinct stage briefs, and replay immutably',async()=>{
  for(const count of [3,4,5,6,7,8]){
    const program=siteCreationProgram(count),ids=program.pages.map(page=>page.id),f=programHarness(program);
    const first=await f.run({enableCreationProgram:true});
    assert.deepEqual(first.creationProgram,{version:1,id:program.id});
    assert.equal(first.artDirection.hero,program.hero);assert.equal(first.artDirection.rhythm,program.rhythm);
    assert.deepEqual(first.pages.map(page=>page.sections.map(s=>s.type)),program.pages.map(page=>page.blocks.map(b=>b.type)));
    assert.deepEqual(first.artDirection.sections.map(page=>page.layouts),program.pages.map(page=>page.blocks.map(b=>b.layout)));
    assert.deepEqual(f.h.requests.map(stage),['direction','writing','seo']);assert.equal(f.s.run.repairUsed,false);
    for (const req of f.h.requests) assert.ok(JSON.stringify(req.body).includes('PROGRAMME DE CRÉATION '+program.id+' v1'));
    assert.ok(JSON.stringify(f.h.requests[0].body).includes(program.pages[0].framing));
    assert.ok(JSON.stringify(f.h.requests[1].body).includes(program.pages[0].blocks[0].purpose));
    assert.deepEqual(await f.run({enableCreationProgram:true}),first);assert.equal(f.h.requests.length,3);
    const parse = f.h.load('lib/sites/generatedProject.ts').parseGeneratedSite;
    const saved = parse(JSON.parse(JSON.stringify({ ...first, id: 'program-preview', generatedAt: '2026-12-12T00:00:00Z',
      language: 'fr', tone: 'serious', contact: { email:null, phone:null }, publicationAllowed:false })));
    assert.deepEqual(saved?.creationProgram, first.creationProgram);
    const nextVersion=parse({ ...saved, creationProgram:{version:2,id:program.id} });
    if(count===8)assert.deepEqual(nextVersion.creationProgram,{version:2,id:"magazine"});else assert.equal(nextVersion,null);
    if (count === 8) {
      const patch = harness({ids,http:()=>({durationMs:100,value:{changes:[{field:'title',value:'Votre question'}]}})});
      const result = await patch.run({ source:saved, instruction:'Rédige un nouveau titre.', blockTarget:{pageId:'faq',sectionIndex:3,part:'text'} });
      const refined = parse({...saved,pages:result.pages});
      assert.deepEqual(refined.creationProgram, saved.creationProgram);
      assert.deepEqual(refined.artDirection, saved.artDirection);
      const wanted = structuredClone(saved.pages);
      wanted.find(page=>page.id==='faq').sections[3].title = 'Votre question';
      assert.deepEqual(refined.pages, wanted);
      assert.equal(patch.h.requests.length, 1);
    }
  }
});
test('all eighteen size and identity pairs preserve the commissioned family and brand, guide all three stages, and replay exactly', async () => {
  const profiles = {
    luxury: ['editorial','serif-sans','airy'],
    dynamic: ['bold','architectural','compact'],
    authentic: ['organic','modern-sans','balanced'],
  };
  for (let count = 3; count <= 8; count++) {
    const program = siteCreationProgram(count);
    for (const [identity, expected] of Object.entries(profiles)) {
      const fixture = programHarness(program);
      const options = withVisualDirection(fixture, 'Une présentation fidèle à la marque.\n[iNrCy design: ' + identity + ']');
      const result = await fixture.run(options);
      assert.equal(result.designIdentity, identity);
      assert.deepEqual([result.design,result.artDirection.typography,result.artDirection.spacing], expected);
      assert.equal(result.artDirection.hero, program.hero);
      assert.equal(result.artDirection.rhythm, program.rhythm);
      assert.deepEqual(result.artDirection.sections.map(page => page.layouts), program.pages.map(page => page.blocks.map(block => block.layout)));
      assert.deepEqual(result.palette, fixture.project.palette);
      const parse = fixture.h.load('lib/sites/generatedProject.ts').parseGeneratedSite;
      const saved = parse({...result,id:'created-design',generatedAt:'2026-12-12T00:00:00Z',language:'fr',
        tone:'serious',contact:{email:null,phone:null},publicationAllowed:false});
      assert.equal(saved?.designIdentity, identity);
      assert.equal(parse({...saved,designIdentity:'invented'}), null);
      if (count === 8) {
        const editor = harness({ids:saved.pages.map(page=>page.id),http:()=>({durationMs:100,value:{changes:[{field:'title',value:'Votre question'}]}})});
        const result = await editor.run({source:saved,instruction:'Modifier le titre.',blockTarget:{pageId:'faq',sectionIndex:3,part:'text'}});
        assert.equal(parse({...saved,pages:result.pages}).designIdentity, identity);
        assert.deepEqual(result.artDirection, saved.artDirection);
        assert.equal(editor.h.requests.length,1);
      }
      assert.deepEqual(fixture.h.requests.map(stage), ['direction','writing','seo']);
      for (const request of fixture.h.requests) assert.ok(JSON.stringify(request.body).includes('IDENTITÉ DE DESIGN ' + identity + ' v1'));
      assert.deepEqual(await fixture.run(options), result);
      assert.equal(fixture.h.requests.length,3);
    }
  }
});
test('free prose does not select an identity and historical program fingerprints cannot acquire one during an unfinished run', async () => {
  const program = siteCreationProgram(3), prose = programHarness(program);
  const plain = await prose.run(withVisualDirection(prose,'Une direction luxe, dynamique et authentique.'));
  assert.equal(Object.hasOwn(plain,'designIdentity'), false);
  const original = programHarness(program,{'lib/sites/siteDesignIdentity.ts':{siteDesignIdentityFromDirection:()=>undefined}});
  const options = withVisualDirection(original,'Projet ancien.\n[iNrCy design: luxury]');
  const accepted = await original.run(options);
  assert.equal(Object.hasOwn(accepted,'designIdentity'), false);
  original.s.rows.delete('writing'); original.s.rows.delete('seo');
  original.s.run.calls=1; original.s.run.reservedOutputTokens=4000;
  const current = programHarness(program);
  assert.deepEqual(await current.run({...options,store:original.s}), accepted);
  assert.deepEqual(current.h.requests.map(stage), ['writing','seo']);
  assert.ok(current.h.requests.every(request => !JSON.stringify(request.body).includes('IDENTITÉ DE DESIGN')));
});
test('an accepted pre-program direction keeps its real skeleton on resume, including when writing and SEO still need to run',async()=>{
 const f=harness(),original=await f.run({});
 assert.equal(Object.hasOwn(original,'creationProgram'),false);assert.equal(f.h.requests.length,3);
 assert.deepEqual(await f.run({enableCreationProgram:true}),original);assert.equal(f.h.requests.length,3);
 f.s.rows.delete('writing');f.s.rows.delete('seo');f.s.run.calls=1;f.s.run.reservedOutputTokens=4000;
 const resumed=await f.run({enableCreationProgram:true});
 assert.deepEqual(resumed,original);assert.equal(f.h.requests.length,5);assert.deepEqual(f.h.requests.slice(-2).map(stage),['writing','seo']);
 assert.ok(f.h.requests.slice(-2).every(req=>!JSON.stringify(req.body).includes('PROGRAMME DE CRÉATION')));
});
test('a block refinement sends a closed patch, preserves siblings and reuses the saved checkpoint', async () => {
  const changes = [{ field: 'title', value: 'Le conseil pour votre projet' }, { field: 'background', value: '#162a54' }];
  const f = harness({ http: () => ({ durationMs: 200, value: { changes } }) });
  const source = structuredClone(f.project), expected = structuredClone(source);
  expected.pages[1].sections[1].title = changes[0].value;
  expected.pages[1].sections[1].presentation = { background: changes[1].value };
  const request = { source, blockTarget: {pageId:'services',sectionIndex:1,part:'auto'}, instruction:'Rédige un titre plus court et applique un fond bleu.' };
  assert.deepEqual(await f.run(request), expected);
  assert.deepEqual(await f.run(request), expected);
  assert.deepEqual(source, f.project);
  assert.equal(f.h.requests.length, 1);
  assertStrict(f.h.requests[0].body.text.format.schema);
  assert.equal(f.h.requests[0].body.text.format.schema.properties.changes.items.anyOf.some(form => form.properties.field.enum.includes('palette')), false);
});

test('the v2 SEO model applies to fresh creation and full redesign; extension and old journals keep their model',async()=>{
 const v2=siteCreationProgram(6,2);
 for(const mode of ['fresh','extend','rebuild']){
  const fixture=programHarness(v2),source=artifact(['home','services','about','contact']);
  const patch={enableCreationProgram:true,creationProgramVersion:2,...(mode==='fresh'?{}:{source,redesign:{mode,pageCount:6,designIdentity:'dynamic'}})};
  const result=await fixture.run(patch);
  assert.deepEqual(result.creationProgram,{version:2,id:v2.id});
  assert.equal(result.coverStyle,undefined);
  assert.deepEqual(fixture.h.requests.map(req=>req.body.model),['anthropic/claude-opus-5.5','anthropic/claude-opus-5.5',
   mode==='extend'?'openai/gpt-6.1-sol':'openai/gpt-6.2-sol']);
  assert.deepEqual(await fixture.run(patch),result);assert.equal(fixture.h.requests.length,3);
 }
});

test('block-specific tabs reject cross-tab edits, fabricated photos, global properties and invalid targets', async () => {
  for (const [part, changes] of [['design',[{field:'body',value:'Un texte'}]], ['text',[{field:'palette',value:'#ffffff'}]],
    ['text',[{field:'title',value:'Titre',pageId:'contact'}]], ['auto',[{field:'photos',value:[900]}]]]) {
    const f=harness({http:()=>({durationMs:100,value:{changes}})}), source=structuredClone(f.project);
    await assert.rejects(f.run({source,blockTarget:{pageId:'home',sectionIndex:1,part},instruction:'Modifie ce bloc'}),error=>error.code==='SITE_AI_INVALID_RESPONSE');
    assert.deepEqual(source,f.project);
  }
  const f=harness();
  for (const blockTarget of [{pageId:'home',sectionIndex:5,part:'text'},{pageId:'home',sectionIndex:1,part:'images'}]) {
    await assert.rejects(f.run({source:f.project,blockTarget,instruction:'Modifier'}));
  }
  for (const instruction of ['Colore le pied de page','Rends le widget bleu','Change le header']) {
    await assert.rejects(f.run({source:f.project,blockTarget:{pageId:'home',sectionIndex:1,part:'design'},instruction}),e=>e.code==='SITE_REFINEMENT_MODE_REQUIRED');
  }
  assert.equal(f.h.requests.length,0);
});
test('shared surfaces and news heading use one scoped stage, restore the same result and preserve other regions',async()=>{
  for(const [mode,instruction,output,expected] of [
    ['footer_surface','#112233',{background:'#112233'},{footer:{background:'#112233'},news:{title:'Actualités'}}],
    ['news_surface','#668899',{background:'#668899'},{footer:{background:'#ddeeff'},news:{title:'Actualités',background:'#668899'}}],
    ['news_title','Conseils du studio',{title:'Conseils du studio'},{footer:{background:'#ddeeff'},news:{title:'Conseils du studio'}}]
  ]){
    const f=harness({http:()=>({durationMs:100,value:output})}),source=structuredClone(f.project);
    source.sharedRegions={footer:{background:'#ddeeff'},news:{title:'Actualités'}};
    const request={source,mode,instruction},first=await f.run(request),again=await f.run(request);
    assert.deepEqual({...source,...first},{...source,sharedRegions:expected});
    assert.deepEqual(again,first);assert.equal(f.h.requests.length,1);
    assert.deepEqual(Object.keys(f.h.requests[0].body.text.format.schema.properties),Object.keys(output));
    assert.deepEqual(source.sharedRegions,{footer:{background:'#ddeeff'},news:{title:'Actualités'}});
  }
  for(const [mode,instruction,value] of [['news_title','Infos',{title:'Autre'}],['news_surface','#334455',{background:'#445566'}],['footer_surface','#336699',{background:'#336699',url:'https://example.test/'}]]){
    const f=harness({http:()=>({durationMs:100,value})});await assert.rejects(f.run({source:f.project,mode,instruction}),e=>e.code==='SITE_AI_INVALID_RESPONSE');
  }
});
test('the header colour picker reaches the isolated historical route and enforces the exact chosen RGB',async()=>{
  for (const returned of ['#112255','#556622']) {
    const f=harness({http:()=>({durationMs:100,value:{headerBackground:returned}})});
    const request={source:f.project,instruction:'Mets le header en #112255',mode:'design'};
    if(returned==='#112255') {
      const result=await f.run(request);assert.equal(result.artDirection.headerBackground,returned);
      assert.deepEqual(result.pages,f.project.pages);assert.deepEqual(result.palette,f.project.palette);
    } else await assert.rejects(f.run(request),e=>e.code==='SITE_AI_INVALID_RESPONSE');
    assert.ok(f.h.requests.every(r=>Object.keys(r.body.text.format.schema.properties).join()==='headerBackground'));
  }
});
test('a saved project keeps its scoped presentation and logo through global writing, SEO and rendering', async () => {
  const { project: makeProject } = await import('./static-renderer.fixture.mjs');
  const f = harness(), seo = harness(), source = { ...makeProject({ media: true, count: 3 }), ...structuredClone(f.project) };
  const parse = f.h.load('lib/sites/generatedProject.ts').parseGeneratedSite;
  const render = f.h.load('lib/sites/siteStaticRenderer.ts').renderStaticSiteBody;
  const logoId = '70000000-0000-4000-8000-000000000007', photo = source.visuals.gallery[0];
  source.visuals.logo = { ...photo, id: logoId, url: photo.url.replace(photo.id, logoId), logoSurface: '#ffffff' };
  source.pages[0].sections[0].presentation = { heroHeading: 'Le conseil pour votre projet', heroLayout: 'stacked', imageIds: [] };
  source.pages[0].sections[1].presentation = { background: '#442211', layout: 'carousel', density: 'detailed', imageIds: [photo.id, source.visuals.hero.id] };
  const saved = parse(JSON.parse(JSON.stringify(source)));
  const text = await f.run({ source: saved, instruction: 'Reformule les textes', mode: 'text' });
  const rewritten = parse(JSON.parse(JSON.stringify({ ...saved, ...text })));
  const metadata = await seo.run({ source: rewritten, instruction: 'Optimise le référencement', mode: 'seo' });
  const final = parse(JSON.parse(JSON.stringify({ ...rewritten, ...metadata })));
  for (const project of [rewritten, final]) {
    assert.deepEqual(project.pages[0].sections.map(s => s.presentation), saved.pages[0].sections.map(s => s.presentation));
    assert.deepEqual(project.visuals, saved.visuals);
    const body = render({ project, pageId: 'home' });
    assert.match(body, /<h1>Le conseil pour votre projet<\/h1>/u);
    assert.match(body, /id="inrcy-section-home-2"[^>]+data-photo-flow="carousel"[^>]+--block-bg:#442211/u);
    assert.ok(body.includes(saved.visuals.logo.url));
  }
  assert.deepEqual(final.pages, rewritten.pages, 'SEO may not change public copy or block overrides');
});
test('creation costs include each photo slot, all three models and one possible repair for each site size', async () => {
  const { siteCreationBudget } = runtime().load('lib/sites/siteCreationBudget.ts');
  for (const [index, amount] of [10, 15, 20, 25, 30, 35].entries()) {
    const plan = siteCreationBudget(index + 3);
    assert.equal(plan.totalMicroUsd, amount * 1_000_000);
    assert.equal(plan.imageSlots, 4 * (index + 3) - 2);
    assert.ok(4 * plan.maxModelCallMicroUsd + plan.imageSlots * plan.maxImageMicroUsd <= plan.totalMicroUsd);
  }
  for (const count of [2, 9, 3.5, NaN]) assert.equal(siteCreationBudget(count), null);
  const f = harness({overrides:{'lib/aiGatewayEconomics.ts':{estimateAiGatewayCostMicroUsd:()=>2_000_001}}});
  await assert.rejects(f.run(), error => error.code === 'SITE_CREATION_BUDGET_EXCEEDED');
  assert.equal(f.h.requests.length, 0);
  assert.equal(f.before, 0);
  assert.equal(f.s.run.calls, 0);
});

test('only the writing stage retries when different pages recycle a long sentence inside distinct paragraphs', async () => {
  const boilerplate = 'Avant de préparer votre projet de conseil, découvrez les différentes possibilités présentées et les informations nécessaires pour préciser votre demande.';
  let writingAttempts = 0;
  const f = harness({http(request, _index, project) {
    if (stage(request) !== 'writing') return;
    const output = writing(project);
    if (++writingAttempts === 1) {
      for (const page of output.pages.slice(0, 2)) page.sections[1].body += ' ' + boilerplate;
    }
    return {durationMs:100, value:output};
  }});
  const result = await f.run();
  assert.deepEqual(f.h.requests.map(stage), ['direction','writing','writing','seo']);
  assert.ok(result.pages.every(page => page.sections.every(section => !section.body.includes(boilerplate))));
});

test('a duplicated search result retries SEO alone and retains design and copy', async () => {
  let attempts = 0;
  const f = harness({http(request, _index, project) {
    if (stage(request) !== 'seo') return;
    const seo = structuredClone(project.seo);
    if (++attempts === 1) seo.pages[1] = {...seo.pages[0], id:seo.pages[1].id};
    return {durationMs:100, value:seo};
  }});
  const result = await f.run();
  assert.deepEqual(f.h.requests.map(stage), ['direction','writing','seo','seo']);
  assert.deepEqual(result.seo, f.project.seo);
});
test('brand overrides require affirmative palette instructions, including against a stored preference', async () => {
  const { siteBrandIntent } = runtime().load('lib/sites/siteBrandIntent.ts');
  for (const instruction of ['Ne change pas les couleurs du logo', 'Do not change the brand palette', 'Garde la charte']) {
    assert.equal(siteBrandIntent(instruction, 'Change la palette').paletteChange, false, instruction);
  }
  assert.equal(siteBrandIntent('Change la couleur du texte').paletteChange, false);
  assert.equal(siteBrandIntent('Change the brand palette').paletteChange, true);
  const f = harness({ http(request, _index, project) {
    const output = direction(project);
    output.palette = { ...project.palette, accent: '#FF00FF' };
    return { durationMs: 100, value: output };
  } });
  await assert.rejects(f.run({ instruction: 'Ne change pas les couleurs du logo' }), e => e.code === 'SITE_AI_INVALID_RESPONSE');
  assert.equal(f.h.requests.length, 2);
  assert.ok(f.h.requests.every(r => stage(r)==='direction'));
});

test('dark, white and negated background phrases are recognized separately from text color', () => {
  const { siteBrandIntent } = runtime().load('lib/sites/siteBrandIntent.ts');
  for (const [instruction, expected] of [
    ['Fond blanc, jamais de fond noir', 'white'], ['Pas de fond noir', 'avoid-dark'],
    ['Fond noir interdit', 'avoid-dark'], ['Use a white background instead of a black background', 'white'],
    ['Dark text, keep the white background', 'white'], ['Rends le texte noir', null],
    ['Je veux un fond noir', 'dark'], ['Give the site a dark background', 'dark'],
    ['Usa un fondo oscuro', 'dark'], ['Sfondo nero', 'dark'], ['Fundo escuro', 'dark'],
    ['Dunkler Hintergrund', 'dark'], ['Een donkere achtergrond', 'dark'],
    ['使用深色背景', 'dark'], ['不要黑色背景', 'avoid-dark'], ['พื้นหลังสีดำ', 'dark'],
    ['Fond #121212', '#121212'], ['Fond : noir', 'dark'], ['Un site noir et blanc', null],
  ]) assert.equal(siteBrandIntent(instruction).background, expected, instruction);
  assert.equal(siteBrandIntent('Jamais de fond noir', 'Fond noir').background, 'avoid-dark');
});

test('direction enforces requested and inherited background tone even with a valid contrast', async () => {
  const dark = { background: '#111111', surface: '#222222', text: '#FFFFFF', accent: '#006050' };
  const light = { background: '#FFFFFF', surface: '#F5F5F5', text: '#111111', accent: '#006050' };
  for (const [instruction, proposed, previous, accepted] of [
    ['Fond blanc, jamais de fond noir', dark, null, false],
    ['Je veux un fond noir', light, null, false],
    ['Change uniquement la typographie, conserve le fond blanc', dark, light, false],
    ['Change la typographie', light, dark, false], ['Change la typographie', dark, dark, true],
    ['Utilise un fond noir', dark, light, true], ['Utilise un fond blanc', light, dark, true],
    ['Choisis un fond clair', { ...light, text: '#AAAAAA' }, null, false],
  ]) {
    const f = harness({ http(request, _index, p) {
      const value = stage(request)==='direction' ? direction(p) : stage(request)==='writing' ? writing(p) : p.seo;
      if (stage(request)==='direction') { value.palette = proposed; if (previous) delete value.pages; }
      return { durationMs: 100, value };
    } });
    const source = previous && { ...f.project, palette: previous, id: 'preview', generatedAt: '2026-12-11T00:00:00Z',
      language: 'fr', tone: 'serious', contact: { email: null, phone: null }, publicationAllowed: false };
    const attempt = f.run({ instruction, ...(source ? { source, mode: 'design' } : {}) });
    if (accepted) assert.equal((await attempt).palette.background, proposed.background);
    else {
      await assert.rejects(attempt, e => e.code === 'SITE_AI_INVALID_RESPONSE', instruction);
      assert.equal(f.h.requests.length, 2);
      assert.ok(f.h.requests.every(r => stage(r)==='direction'));
    }
  }
});

test('fresh3..8 uses three exact premium model stages and strict fact/plan schemas with one shared bounded budget',async()=>{
 const idsByCount=[['home','services','contact'],['home','services','area','contact'],['home','services','service2','service3','contact'],['home','services','service2','service3','area','contact'],['home','services','service2','service3','area','faq','contact'],['home','services','service2','service3','area','about','faq','contact']];
 for(const ids of idsByCount){const f=harness({ids}),result=await f.run();assert.deepEqual(result.pages.map(p=>p.id),ids);assert.equal(result.artDirection.version,2);assert.equal(f.before,3);assert.equal(f.s.run.calls,3);assert.deepEqual([...f.s.rows.keys()],['direction','writing','seo']);assert.deepEqual(f.h.requests.map(stage),['direction','writing','seo']);assert.ok(f.s.run.reservedOutputTokens<=30000);assert.deepEqual(f.h.requests.map(r=>r.body.model),['anthropic/claude-opus-5.5','anthropic/claude-opus-5.5','openai/gpt-6.1-sol']);assert.ok(f.h.requests.every(r=>r.timeoutMs<=110000));assert.equal(new Set(f.h.requests.map(r=>r.deadlineAt)).size,1);for(const r of f.h.requests){assertStrict(r.body.text.format.schema);assert.equal(r.body.text.format.strict,true);}}
});
test('a completed checkpoint replay validates immutable outputs and sends zero additional provider requests',async()=>{
 const f=harness(),first=await f.run(),calls=f.h.requests.length,events=f.s.events.length,second=await f.run();assert.deepEqual(second,first);assert.equal(f.h.requests.length,calls);assert.ok(f.s.events.slice(events).every(e=>e.event==='read'));
});

test('completed stages from the previous release replay with their original prompt and schema fingerprints', async () => {
  const f = harness();
  const expected = await f.run();
  // Captured from the same three-page fixture at e3c53d8 before adding block compositions.
  const prior = {
    direction:'c3fb10bf3a1fa50e47a532e10efe3e0aa41f97afbceec6b37ee38640bc439667',
    writing:'504ea823f64fd0e5253af4362c8b33ea2c7d84e5bf29ad4701db0f7d94f80cdc',
    seo:'823c296587ca3c3c7b4904ed126a6d341dcf179d0aeca3591e3ffccec21d88ef',
  };
  for (const [name, digest] of Object.entries(prior)) f.s.rows.get(name).requestHash = digest;
  assert.deepEqual(await f.run(), expected);
  assert.equal(f.h.requests.length, 3);
  f.s.rows.get('direction').requestHash = '0'.repeat(64);
  await assert.rejects(f.run(), error => error.code === 'SITE_AI_PIPELINE_RECOVERY_REQUIRED');
  assert.equal(f.h.requests.length, 3);
});
test('one invalid writing step repairs only Opus, preserving direction and all4 calls under54k',async()=>{
 let writingCalls=0;const f=harness({http:(r,_i,p)=>{if(stage(r)==='writing'){const value=writing(p);if(!writingCalls++)value.pages[0].sections[0].body='Une équipe certifiée depuis 1999.';return{durationMs:1000,value};}return{durationMs:1000,value:stage(r)==='direction'?direction(p):p.seo};}});
 await f.run();assert.equal(f.s.run.calls,4);assert.equal(f.s.run.repairUsed,true);assert.ok(f.s.run.reservedOutputTokens<=54000);assert.deepEqual(f.h.requests.map(r=>r.body.model.split('/')[1]),['claude-opus-5.5','claude-opus-5.5','claude-opus-5.5','gpt-6.1-sol']);assert.equal(f.s.rows.get('direction').generation,0);assert.equal(f.s.rows.get('writing').generation,1);
});
test('slow stage work and its sole repair share the original240s deadline and reserved output ceiling',async()=>{
 let writingCalls=0;const f=harness({ids:['home','services','service2','service3','area','about','faq','contact'],http:(r,_i,p)=>{
  if(stage(r)==='direction')return{durationMs:44000,value:direction(p)};
  if(stage(r)==='writing'){const value=writing(p),first=!writingCalls++;if(first)value.pages[0].sections[0].body='Une équipe certifiée depuis 1999.';return{durationMs:first?94000:44000,value};}
  return{durationMs:39000,value:p.seo};
 }});await f.run();assert.equal(f.h.elapsed(),221000);assert.equal(f.s.run.calls,4);assert.equal(f.s.run.reservedOutputTokens,48000);assert.equal(new Set(f.h.requests.map(r=>r.deadlineAt)).size,1);assert.ok(f.h.requests.every(r=>r.timeoutMs<=110000));
});
test('bad navigation is repaired on direction before writing and no second invalid stage earns another repair',async()=>{
 let directionCalls=0;const f=harness({ids:['home','services','service2','service3','contact'],http:(r,_i,p)=>{
  const value=stage(r)==='direction'?direction(p):stage(r)==='writing'?writing(p):p.seo;
  if(stage(r)==='direction'&&!directionCalls++)value.pages[2].navLabel='Offre inventée';
  if(stage(r)==='writing')value.pages[0].sections[0].body='Une équipe certifiée depuis 1999.';
  return{durationMs:1000,value};
 }});await assert.rejects(f.run(),e=>e.code==='SITE_AI_INVALID_RESPONSE');assert.deepEqual(f.h.requests.map(r=>r.body.model.split('/')[1]),['claude-opus-5.5','claude-opus-5.5','claude-opus-5.5']);assert.equal(f.s.rows.get('direction').generation,1);assert.equal(f.s.rows.get('writing').generation,0);assert.equal(f.s.rows.has('seo'),false);
});
test('network failures are unknown with0 fallback or retry, and a later read never recalls that stage',async()=>{
 const f=harness({http:()=>({durationMs:1000,status:503})});await assert.rejects(f.run(),e=>e.code==='SITE_AI_PIPELINE_RECOVERY_REQUIRED');assert.equal(f.h.requests.length,1);assert.equal(f.s.rows.get('direction').state,'unknown');await assert.rejects(f.run(),e=>e.code==='SITE_AI_PIPELINE_RECOVERY_REQUIRED');assert.equal(f.h.requests.length,1);
});
test('lost begin ACK permits only read and no provider; lost completed ACK reconciles without repeating a call',async()=>{
 const before=harness({storeOptions:{lostBegin:true}});await assert.rejects(before.run(),e=>e.code==='SITE_AI_PIPELINE_RECOVERY_REQUIRED');assert.equal(before.h.requests.length,0);assert.deepEqual(before.s.events.map(e=>e.event),['read','begin','read']);
 const after=harness({storeOptions:{lostComplete:true}});await after.run();assert.equal(after.h.requests.length,3);assert.equal(after.s.rows.get('direction').state,'completed');
});
test('eight-page Design with a preservation list runs only direction and keeps all page copy and SEO',async()=>{
 const ids=['home','services','service2','service3','area','about','faq','contact'];
 const f=harness({ids,http:(_request,_index,p)=>({durationMs:1000,value:{design:'precise',palette:p.palette,artDirection:p.artDirection}})});
 const source={...f.project,id:'preview',generatedAt:'2026-12-11T00:00:00Z',language:'fr',tone:'serious',contact:{email:null,phone:null},publicationAllowed:false};
 const instruction='Donne au site une direction plus contemporaine et adaptée à une plateforme numérique : typographie sans empattement, compositions aérées et cartes de prestations structurées. Conserve le fond blanc, la palette issue de mon logo, les huit pages et tous les textes.';
 const result=await f.run({source,mode:'design',instruction});
 assert.equal(result.design,'precise');assert.deepEqual(result.pages,source.pages);assert.deepEqual(result.seo,source.seo);
 assert.deepEqual(f.h.requests.map(request=>request.body.model),['anthropic/claude-opus-5.5']);
 await assert.rejects(f.run({source,mode:'design',instruction:instruction+' Réécris la page de contact.'}),e=>e.code==='SITE_REFINEMENT_MODE_REQUIRED');
 assert.equal(f.h.requests.length,1);
});
test('eight-page Design rejects active writing and SEO inside a preservation clause before any dispatch',async()=>{
 const f=harness({ids:['home','services','service2','service3','area','about','faq','contact'],http:()=>assert.fail('unexpected provider call')});
 const source={...f.project,id:'preview',generatedAt:'2026-12-11T00:00:00Z',language:'fr',tone:'serious',contact:{email:null,phone:null},publicationAllowed:false};
 for(const instruction of [
  'Change la typographie et conserve le sens en reformulant les phrases.',
  'Change the layout and retain the meaning while rewriting the copy.',
  'Change la typographie et conserve les textes tout en améliorant le SEO.',
 ]) {
  await assert.rejects(f.run({source,mode:'design',instruction}),e=>e.code==='SITE_REFINEMENT_MODE_REQUIRED' && e.status===422);
 }
 assert.equal(f.h.requests.length,0);
});
test('pure SEO preserves navigation, copy and art exactly; text preserves art and SEO; design preserves every copy byte',async()=>{
 for(const mode of ['seo','text','design']){const f=harness({http:(r,_i,p)=>({durationMs:1000,value:mode==='design'?{design:'precise',palette:p.palette,artDirection:{...p.artDirection,signature:'quiet'}}:mode==='text'?{...writing(p),tagline:'Le conseil pour votre jardin et votre terrasse'}:{pages:p.seo.pages.map(page=>({...page,title:page.title+' — Conseil'}))}})}),source={...f.project,id:'preview',generatedAt:'2026-12-11T00:00:00Z',language:'fr',tone:'serious',contact:{email:'private@example.test',phone:null},publicationAllowed:false};
  const result=await f.run({source,mode,instruction:mode==='seo'?'Améliorer le SEO':mode==='text'?'Reformuler les textes':'Changer la typographie'});assert.equal(f.h.requests.length,1);assert.equal(f.h.requests[0].body.model,mode==='seo'?'openai/gpt-6.1-sol':mode==='text'?'anthropic/claude-opus-5.5':'anthropic/claude-opus-5.5');
  if(mode==='seo'){assert.deepEqual(result.pages,source.pages);assert.deepEqual(result.artDirection,source.artDirection);}if(mode==='text'){assert.deepEqual(result.artDirection,source.artDirection);assert.deepEqual(result.seo,source.seo);}if(mode==='design'){assert.deepEqual(result.pages,source.pages);assert.deepEqual(result.seo,source.seo);assert.equal(result.design,'precise');}
  assert.ok(f.h.requests.every(r=>!JSON.stringify(r.body).includes('private@example.test')));
 }
});
test('mixed recomposition may add a section on an accepted page but cannot create or rename a page',async()=>{
 const next=artifact();next.pages[1].sections.push({type:'story',title:'Avant de prendre contact',body:'Vous pouvez préciser les questions utiles à votre réflexion lors du contact.',items:[],cta:null});next.artDirection.sections[1].layouts.push('accordion');next.artDirection.sections[1].density.push('brief');next.artDirection.sections[1].media.push('none');
 const f=harness({http:r=>({durationMs:1000,value:stage(r)==='direction'?direction(next):stage(r)==='writing'?writing(next):next.seo})}),source={...f.project,id:'preview',generatedAt:'2026-12-11T00:00:00Z',language:'fr',tone:'serious',contact:{email:null,phone:null},publicationAllowed:false};
 const result=await f.run({source,mode:'auto',instruction:'Ajoute une FAQ dans cette page et améliore le SEO'});assert.equal(f.h.requests.length,3);assert.deepEqual(result.pages.map(p=>p.id),source.pages.map(p=>p.id));assert.equal(result.pages[1].sections.length,5);assert.equal(source.pages[1].sections.length,4);
 await assert.rejects(f.run({source,mode:'design',instruction:'Ajoute une FAQ'}),e=>e.code==='SITE_REFINEMENT_MODE_REQUIRED');assert.equal(f.h.requests.length,3);
});
test('read-only design and SEO keep approved imported copy while contacts and URLs never enter model inputs',async()=>{
 for(const mode of ['design','seo']){const f=harness({http:(r,_i,p)=>({durationMs:1000,value:stage(r)==='direction'?{design:p.design,artDirection:p.artDirection,palette:p.palette}:p.seo})}),source={...f.project,id:'import-local-fixture',generatedAt:'2026-12-11T00:00:00Z',language:'fr',tone:'serious',contact:{email:'private@example.test',phone:'+33 4 11 22 33 44'},publicationAllowed:false};source.pages.at(-1).sections[0].body='Contact privé private@example.test ou +33 4 11 22 33 44 : https://private.example.test/';
  const result=await f.run({source,mode,instruction:mode==='design'?'Changer la typographie':'Améliorer le SEO'});assert.equal(result.pages.at(-1).sections[0].body,source.pages.at(-1).sections[0].body);assert.doesNotMatch(JSON.stringify(f.h.requests.map(r=>r.body)),/private@example|33 4 11|private\.example/u);assert.equal(f.h.requests.length,1);
 }
});
test('a new design edit can upgrade V1 to V2 without rewriting historical copy or manufacturing navigation labels',async()=>{
 const original=valid(),ids=original.pages.map(page=>page.id),f=harness({ids,http:(r,_i,p)=>({durationMs:1000,value:{design:p.design,artDirection:p.artDirection,palette:p.palette}})}),source={...original,id:'old-preview',generatedAt:'2026-12-11T00:00:00Z',language:'fr',tone:'serious',contact:{email:null,phone:null},publicationAllowed:false};
 const result=await f.run({source,mode:'design',instruction:'Changer le design'});assert.equal(result.artDirection.version,2);assert.deepEqual(result.pages,source.pages);assert.deepEqual(result.seo,source.seo);assert.ok(result.pages.every(page=>!Object.hasOwn(page,'navLabel')));assert.equal(f.h.requests.length,1);
 const parser=f.h.load('lib/sites/generatedProject.ts');assert.ok(parser.parseGeneratedSite({...source,...result}));
});
test('text-only V1 refinement calls only Opus and retains exact V1 style navigation and SEO',async()=>{
 const original=valid(),ids=original.pages.map(page=>page.id),f=harness({ids,http:()=>({durationMs:1000,value:{...writing(original),tagline:'Du conseil pour préciser votre projet'}})}),source={...original,id:'old-preview',generatedAt:'2026-12-11T00:00:00Z',language:'fr',tone:'serious',contact:{email:null,phone:null},publicationAllowed:false},before=JSON.stringify(source),generation=f.h.load('lib/sites/siteGeneration.ts');
 const result=await f.run({source,mode:'text',instruction:'Reformule les textes',validate:value=>generation.validateSiteGeneratedText(value,STATE,ids)});assert.equal(result.artDirection.version,1);assert.deepEqual(result.artDirection,source.artDirection);assert.deepEqual(result.palette,source.palette);assert.deepEqual(result.seo,source.seo);assert.deepEqual(result.pages.map(p=>p.id),ids);assert.ok(result.pages.every(page=>!Object.hasOwn(page,'navLabel')));assert.equal(JSON.stringify(source),before);assert.equal(f.h.requests.length,1);assert.equal(f.h.requests[0].body.model,'anthropic/claude-opus-5.5');
});
test('white default and official palette are enforced before writing; an explicit dark request permits a dark direction',async()=>{
 const f=harness({http:(r,_i,p)=>{const value=stage(r)==='direction'?direction(p):stage(r)==='writing'?writing(p):p.seo;if(stage(r)==='direction'){value.palette.background='#111111';value.palette.surface='#222222';value.palette.text='#FFFFFF';}return{durationMs:1000,value};}});
 await assert.rejects(f.run(),e=>e.code==='SITE_AI_INVALID_RESPONSE');assert.equal(f.h.requests.length,2);assert.ok(f.h.requests.every(r=>stage(r)==='direction'));
 const dark=harness({http:(r,_i,p)=>{const value=stage(r)==='direction'?direction(p):stage(r)==='writing'?writing(p):p.seo;if(stage(r)==='direction')value.palette={background:'#111111',surface:'#222222',text:'#FFFFFF',accent:'#006050'};return{durationMs:1000,value};}});assert.equal((await dark.run({instruction:'Je souhaite un fond noir'})).palette.background,'#111111');
});
test('a monochrome brand stays neutral, no-logo permits a coherent accent and changed requests stay read-only',async()=>{
 const mono={version:1,colors:[],hasLogo:true,logoVersion:'d'.repeat(64)},f=harness();await assert.rejects(f.run({brand:mono}),e=>e.code==='SITE_AI_INVALID_RESPONSE');assert.equal(f.h.requests.length,2);
 const neutral=harness({http:(r,_i,p)=>{const value=stage(r)==='direction'?direction(p):stage(r)==='writing'?writing(p):p.seo;if(stage(r)==='direction')value.palette.accent='#333333';return{durationMs:1000,value};}});assert.equal((await neutral.run({brand:mono})).palette.accent,'#333333');const count=neutral.h.requests.length;await assert.rejects(neutral.run({brand:mono,system:neutral.options.system+' Changed instructions'}),e=>e.code==='SITE_AI_PIPELINE_RECOVERY_REQUIRED');assert.equal(neutral.h.requests.length,count);
 const noLogo=harness();assert.equal((await noLogo.run({brand:{version:1,colors:[],hasLogo:false,logoVersion:null}})).palette.accent,'#006050');
});
test('black text does not authorize a dark background and negated dark backgrounds remain white',async()=>{
 for(const instruction of ['Texte noir sur fond blanc','Pas de fond noir','Sans fond sombre','Avoid black background']){const f=harness({http:(r,_i,p)=>{const value=stage(r)==='direction'?direction(p):stage(r)==='writing'?writing(p):p.seo;if(stage(r)==='direction')value.palette={background:'#111111',surface:'#222222',text:'#FFFFFF',accent:'#006050'};return{durationMs:1000,value};}});await assert.rejects(f.run({instruction}),e=>e.code==='SITE_AI_INVALID_RESPONSE');assert.equal(f.h.requests.length,2);}
 const f=harness({http:(r,_i,p)=>{const value=stage(r)==='direction'?direction(p):stage(r)==='writing'?writing(p):p.seo;if(stage(r)==='direction')value.palette={background:'#111111',surface:'#222222',text:'#FFFFFF',accent:'#006050'};return{durationMs:1000,value};}});assert.equal((await f.run({instruction:'Please use a dark background'})).palette.background,'#111111');
});
test('new premium models stay Sites-only and unspecified auto preserves the exact legacy canonical hash',()=>{
 const f=harness(),policy=f.h.load('lib/aiGatewayPolicy.ts'),contracts=f.h.load('lib/sites/siteGenerationJournalContracts.ts');
 for(const model of ['anthropic/claude-sonnet-5.5','anthropic/claude-opus-5.5','openai/gpt-6.2-sol','openai/gpt-6.1-sol']){assert.doesNotThrow(()=>policy.assertAllowedAiGatewayModel(model,'','sites.generate'));assert.throws(()=>policy.assertAllowedAiGatewayModel(model,'','agent.publish'));assert.throws(()=>policy.assertAllowedAiGatewayModel(model));}
 const input={operation:'refine',accountId:f.options.accountId,dnaRevision:'a'.repeat(64),preferences:{},instruction:'Corriger',sourceProjectHash:'c'.repeat(64)},legacy=contracts.canonicalSiteGenerationInput(input);assert.equal(contracts.canonicalSiteGenerationInput({...input,refinementMode:'auto'}),legacy);assert.notEqual(contracts.canonicalSiteGenerationInput({...input,refinementMode:'seo'}),legacy);assert.throws(()=>contracts.normalizeSiteRefinementMode('paid-model'));
});
test('historical/refinement provider schemas use closed V1/V2 page branches rather than optional strict properties',async()=>{
 const h=runtime();await h.reviewed();assert.equal(h.requests.length,1);const schema=h.requests[0].body.text.format.schema;assertStrict(schema);
 assert.equal(schema.properties.pages.items.anyOf.length,2);assert.equal(Object.hasOwn(schema.properties.pages.items.anyOf[0].properties,'navLabel'),false);assert.ok(schema.properties.pages.items.anyOf[1].required.includes('navLabel'));
});
test('auto intent classification distinguishes metadata-only SEO and an ambiguous edit without a paid classifier',()=>{
 const f=harness(),router=f.h.load('lib/sites/siteGenerationPipelineContracts.ts');assert.deepEqual(router.resolveSiteRefinementStages('Optimise les titres SEO et metaDescription').stages,['seo']);assert.deepEqual(router.resolveSiteRefinementStages('Améliore cet aperçu').stages,['direction','writing','seo']);assert.deepEqual(router.resolveSiteRefinementStages('Réorganise les sections et reformule les textes').stages,['direction','writing']);assert.deepEqual(router.resolveSiteRefinementStages('Rewrite this text and fix grammar').stages,['writing']);assert.deepEqual(router.resolveSiteRefinementStages('Change the font and layout colours').stages,['direction']);
});
test('revocation before the next stage leaves all completed outputs intact and sends no next request',async()=>{
 const f=harness();let before=0;await assert.rejects(f.run({beforeCall:async()=>{if(++before===2)throw Object.assign(Error('revoked'),{code:'SITE_ACCESS_DENIED'});}}),e=>e.code==='SITE_ACCESS_DENIED');assert.equal(f.h.requests.length,1);assert.equal(f.s.rows.get('direction').state,'completed');assert.equal(f.s.rows.has('writing'),false);
});

test('public ADN free text and personalization never send embedded contacts or URLs to any of the three models',async()=>{
 const f=harness(),brief=JSON.parse(f.options.briefInput);
 brief.brief.description+=' Contact privé secret-person@example.test, +33 1 98 76 54 32 et https://private.example.test/agenda.';
 brief.personalization='Message à other-person@example.test';
 await f.run({briefInput:JSON.stringify(brief),instruction:'Soigne la présentation. Écrire à instruction-person@example.test ; https://private.example.test/autre ou +33 1 87 65 43 21.'});
 assert.equal(f.h.requests.length,3);
 for(const request of f.h.requests){const sent=JSON.stringify(request.body);for(const privateValue of['secret-person@example.test','other-person@example.test','instruction-person@example.test','private.example.test','98 76 54 32','87 65 43 21'])assert.ok(!sent.includes(privateValue),request.body.model+' '+privateValue);}
});

test('text refinement of a valid V1 without SEO preserves metadata absence and accepts a 71-character page title',async()=>{
 const original=valid();delete original.seo;original.pages[0].title='A'.repeat(71);
 const ids=original.pages.map(page=>page.id),f=harness({ids,http:()=>({durationMs:1000,value:{...writing(original),tagline:'Du conseil pour préciser votre projet'}})});
 const source={...original,id:'old-no-seo',generatedAt:'2026-12-11T00:00:00Z',language:'fr',tone:'serious',contact:{email:null,phone:null},publicationAllowed:false};
 const gen=f.h.load('lib/sites/siteGeneration.ts'),parser=f.h.load('lib/sites/generatedProject.ts');assert.ok(parser.parseGeneratedSite(source));
 const result=await f.run({source,mode:'text',instruction:'Reformule la tagline',validate:value=>gen.validateSiteGeneratedText(value,STATE,ids)});
 assert.equal(f.h.requests.length,1);assert.equal(Object.hasOwn(result,'seo'),false);
 const normalized=parser.parseGeneratedSite({...source,...result});assert.ok(normalized);assert.equal(Object.hasOwn(normalized,'seo'),false);assert.equal(normalized.pages[0].title,source.pages[0].title);
});


test('exclusive header colour uses one minimal direction call and preserves every other approved field',async()=>{
 for(const instruction of ['fais moi un header bleu','Mets le header en bleu','Conserve les textes, fais un header bleu']){
  const f=harness({http:()=>({durationMs:100,value:{headerBackground:'#2244AA'}})});
  const source={...structuredClone(f.project),id:'header-local',generatedAt:'2026-12-12T00:00:00Z',language:'fr',tone:'serious',contact:{email:'private@example.invalid',phone:'+33 4 11 22 33 44'},visuals:{hero:{id:'approved-photo',url:'https://private.example.invalid/approved-photo'},gallery:[]},publicationAllowed:false};
  source.pages[0].sections[0].body='Approved-copy-marker must stay on the server.';
  const before=JSON.stringify(source), result=await f.run({source,instruction});
  assert.equal(f.h.requests.length,1);assert.deepEqual(f.h.requests.map(stage),['direction']);
  assert.equal(f.h.requests[0].body.model,'anthropic/claude-opus-5.5');
  const schema=f.h.requests[0].body.text.format.schema;assertStrict(schema);
  assert.deepEqual(Object.keys(schema.properties),['headerBackground']);
  assert.doesNotMatch(JSON.stringify(f.h.requests[0].body),/Approved-copy-marker|private@example|private\.example|33 4 11/u);
  assert.equal(result.artDirection.headerBackground,'#2244AA');
  const combined={...source,...result}, expected=structuredClone(source);expected.artDirection.headerBackground='#2244AA';
  assert.deepEqual(combined,expected);assert.equal(JSON.stringify(source),before);
 }
});

test('local header checkpoint replays and a lost completion ACK never dispatches another call',async()=>{
 const f=harness({storeOptions:{lostComplete:true},http:()=>({durationMs:100,value:{headerBackground:'#2244AA'}})});
 const source={...f.project,id:'header-resume',generatedAt:'2026-12-12T00:00:00Z',language:'fr',tone:'serious',contact:{email:null,phone:null},publicationAllowed:false};
 const first=await f.run({source,instruction:'Mets le header en bleu'}),second=await f.run({source,instruction:'Mets le header en bleu'});
 assert.deepEqual(first,second);assert.equal(f.h.requests.length,1);assert.equal(f.s.run.calls,1);assert.equal(f.h.accounting.committed,1);
 assert.deepEqual(JSON.parse(f.s.rows.get('direction').outputSerialized),{headerBackground:'#2244AA'});
});

test('a header response cannot smuggle a global palette or any unrelated property',async()=>{
 for(const extra of [{palette:{accent:'#2244AA'}},{pages:[]},{css:'body{background:blue}'},{headerForeground:'#FFFFFF'}]){
  const f=harness({http:()=>({durationMs:100,value:{headerBackground:'#2244AA',...extra}})});
  const source={...f.project,id:'header-injection',generatedAt:'2026-12-12T00:00:00Z'},before=JSON.stringify(source);
  await assert.rejects(f.run({source,instruction:'Fais moi un header bleu'}),error=>error.code==='SITE_AI_INVALID_RESPONSE');
  assert.equal(f.h.requests.length,2);assert.ok(f.h.requests.every(request=>stage(request)==='direction'));
  assert.equal(JSON.stringify(source),before);assert.equal(f.s.run.repairUsed,true);
 }
});

test('later text or SEO edits preserve an accepted local header colour',async()=>{
 for(const mode of ['text','seo']){
  const f=harness();const source={...structuredClone(f.project),id:'header-following-edit',generatedAt:'2026-12-12T00:00:00Z'};
  source.artDirection.headerBackground='#2244AA';
  const result=await f.run({source,mode,instruction:mode==='text'?'Reformule les textes':'Améliore le SEO'});
  assert.equal(result.artDirection.headerBackground,'#2244AA');assert.deepEqual(result.artDirection,source.artDirection);assert.deepEqual(result.palette,source.palette);
  assert.equal(f.h.requests.length,1);
 }
});

test('legacy header colour is refused before dispatch instead of recolouring its whole palette',async()=>{
 const f=harness(),source={...valid(),id:'legacy-header',generatedAt:'2026-12-12T00:00:00Z'};
 await assert.rejects(f.run({source,instruction:'Fais un header bleu'}),error=>error.code==='SITE_REFINEMENT_MODE_REQUIRED');
 assert.equal(f.h.requests.length,0);assert.equal(f.before,0);assert.equal(source.artDirection.version,1);
});


test('a later general DA edit accepts and preserves a previously approved local header colour',async()=>{
 for(const explicit of [false,true]){
  const f=harness({http(_request,_index,p){const value=direction(p);delete value.pages;if(explicit)value.artDirection.headerBackground='#2244AA';return{durationMs:100,value};}});
  const source={...structuredClone(f.project),id:'header-next-da',generatedAt:'2026-12-12T00:00:00Z'};source.artDirection.headerBackground='#2244AA';
  const result=await f.run({source,instruction:'Change la typographie'});
  assert.equal(result.artDirection.headerBackground,'#2244AA');assert.deepEqual(result.palette,source.palette);assert.deepEqual(result.pages,source.pages);assert.deepEqual(result.seo,source.seo);assert.equal(f.h.requests.length,1);
 }
 const f=harness({http(_request,_index,p){const value=direction(p);delete value.pages;value.artDirection.headerBackground='#FF00FF';return{durationMs:100,value};}});
 const source={...structuredClone(f.project),id:'header-next-da-invalid',generatedAt:'2026-12-12T00:00:00Z'};source.artDirection.headerBackground='#2244AA';
 await assert.rejects(f.run({source,instruction:'Change la typographie'}),error=>error.code==='SITE_AI_INVALID_RESPONSE');assert.equal(f.h.requests.length,2);
});
test('a signed cover or header arrangement uses a single design pass while a pure header colour keeps its strict target',()=>{
  const {resolveSiteRefinementStages,resolveSiteRefinementTarget}=runtime().load('lib/sites/siteGenerationPipelineContracts.ts');
  for(const request of ['Modifier l’agencement du header','Modifier la disposition de la couverture','Change the hero arrangement']) {
    assert.deepEqual(resolveSiteRefinementStages(request,'auto',true),{scope:'design',stages:['direction'],recompose:false});
    assert.equal(resolveSiteRefinementTarget(request),null);
  }
  assert.deepEqual(resolveSiteRefinementTarget('Mets le header en #515151'),{target:'header-color'});
  assert.equal(resolveSiteRefinementStages('Modifier l’agencement du header').scope,'mixed');
});

test('the accepted block patch keeps only requested fields on first run and replay', async () => {
  const title={field:'title',value:'Un conseil pour votre projet'};
  const background={field:'background',value:'#ffffff'};
  const body={field:'body',value:'Un conseil pour votre projet.'};
  for (const [instruction,expected] of [
    ['Choisis un fond #162A54 sans modifier le texte.',{presentation:{background:'#162a54'}}],
    ['Change uniquement le titre, conserve le fond.',{title:title.value}],
    ['Garde le titre et raccourcis le paragraphe.',{body:body.value}],
    ['Shorten the paragraph without changing the title.',{body:body.value}],
    ['Réécris le titre et le paragraphe.',{title:title.value,body:body.value}],
  ]) {
    const f=harness({http:()=>({durationMs:200,value:{changes:[title,body,background]}})});
    const source=structuredClone(f.project),saved=structuredClone(source);
    Object.assign(saved.pages[1].sections[1],expected);
    const request={source,blockTarget:{pageId:'services',sectionIndex:1,part:'auto'},instruction};
    assert.deepEqual(await f.run(request),saved,instruction);
    assert.deepEqual(await f.run(request),saved);
    assert.deepEqual(source,f.project);
    assert.equal(f.h.requests.length,1);
  }
});

test('adding a block inserts a single new section and matching layout tracks after the selection on first use and journal replay',async()=>{
  const content={title:'Votre jardin',body:'Présentez votre projet de jardin pour préciser vos besoins.'};
  const f=harness({http:()=>({durationMs:200,value:content})});
  const source=structuredClone(f.project),blockTarget={pageId:'services',sectionIndex:1,part:'auto'};
  source.pages[1].sections[1].presentation={headingColor:'#112233',background:'#ffffff'};
  const previous=structuredClone(source),expected=structuredClone(source);
  expected.pages[1].sections.splice(2,0,{type:'story',...content,items:[],cta:null});
  const track=expected.artDirection.sections[1];
  track.layouts.splice(2,0,'statement');track.density.splice(2,0,'balanced');track.media.splice(2,0,'none');
  const request={source,blockTarget,instruction:'Ajoute un bloc sur les projets de jardin après cette sélection.'};
  assert.deepEqual(await f.run(request),expected);
  assert.deepEqual(await f.run(request),expected);
  assert.deepEqual(source,previous);
  assert.deepEqual(f.h.requests.map(stage),['writing']);
  const schema=f.h.requests[0].body.text.format.schema;
  assertStrict(schema);assert.deepEqual(schema.required,['title','body']);assert.equal(schema.properties.body.maxLength,650);
  assert.deepEqual(JSON.parse(f.s.rows.get('writing').outputSerialized),content);
  await assert.rejects(f.run({...request,blockTarget:{...blockTarget,sectionIndex:0}}),e=>e.code==='SITE_AI_PIPELINE_RECOVERY_REQUIRED');
  assert.equal(f.h.requests.length,1);
});

test('block insertion requires explicit intent and never expands a field edit to a structural operation',()=>{
  const {requestsSiteBlockInsertion:insert}=runtime().load('lib/sites/siteBlockRefinement.ts');
  for(const request of ['Ajoute un bloc de texte','Peux-tu créer une nouvelle section ?','Add another block','Füge einen neuen Block ein',
    'Añade una sección','Aggiungi un blocco','Voeg een blok toe','Adicione uma secção','Yeni bir blok ekle','เพิ่มบล็อก','添加一个新的区块']) assert.ok(insert(request),request);
  for(const request of ['Ajoute un paragraphe au bloc','Ajoute de la couleur au bloc','Change le titre du bloc','Ne crée pas de bloc',
    'Set the title to “Add a block”','Add a picture to this block','Ajoute une image à cette section'])assert.equal(insert(request),false,request);
});

test('block insertion refuses over-capacity pages before dispatch, and rejects invented claims or field replacement on retry',async()=>{
  const request={blockTarget:{pageId:'home',sectionIndex:0,part:'auto'},instruction:'Ajoute une section sur le jardin.'};
  const cap=harness(),source=structuredClone(cap.project);
  source.pages[0].sections.push(...structuredClone(source.pages[0].sections.slice(1,3)));
  await assert.rejects(cap.run({...request,source}),e=>e.code==='SITE_REFINEMENT_MODE_REQUIRED');
  assert.equal(cap.h.requests.length,0);assert.equal(cap.before,0);
  for (const value of [{title:'Le jardin',body:'Depuis 1873, notre conseil vous accompagne.'},{changes:[{field:'title',value:'Remplacement'}]},
    {title:'Le jardin',body:'Un conseil.',position:0},{title:'Le jardin',body:' '}]) {
    const f=harness({http:()=>({durationMs:200,value})});
    await assert.rejects(f.run({...request,source:f.project}),e=>e.code==='SITE_AI_INVALID_RESPONSE');
    assert.equal(f.h.requests.length,2);
    assert.equal(f.s.rows.get('writing').state,'invalid');
  }
});

test('the visible hero title never replaces its eyebrow and returning only unrelated fields cannot succeed',async()=>{
  const title={field:'title',value:'Votre projet'},heroHeading={field:'heroHeading',value:'Un conseil pour votre projet'};
  const f=harness({http:()=>({durationMs:200,value:{changes:[title,heroHeading]}})});
  const source=structuredClone(f.project),blockTarget={pageId:'home',sectionIndex:0,part:'text'};
  const result=await f.run({source,blockTarget,instruction:'Raccourcis le titre.'});
  assert.deepEqual(result.pages[0].sections[0],{...source.pages[0].sections[0],presentation:{heroHeading:heroHeading.value}});
  const bad=harness({http:()=>({durationMs:200,value:{changes:[title]}})});
  await assert.rejects(bad.run({source,blockTarget,instruction:'Réécris le paragraphe.'}),e=>e.code==='SITE_AI_INVALID_RESPONSE');
});

test('AI changes only the requested visual property and replays its exact accepted value',async()=>{
  for (const [instruction,expected] of [
    ['Centre le titre',{headingAlign:'center'}],
    ['Remplace le titre par « Notre conseil, votre projet »',{heroHeading:'Notre conseil, votre projet'}],
    ['Change la couleur du titre en #225599 et la position du texte à droite',{headingColor:'#225599',bodyAlign:'right'}],
    ['Agrandis le titre',{headingSize:'large'}],
    ['Mets le bouton en bleu',{ctaColor:'#1122cc'}],
    ['Mets le fond du bouton en #C02E54 sans modifier le texte',{ctaColor:'#c02e54'}],
    ['Aligne le bouton à droite',{ctaAlign:'right'}],
    ['Décale le texte à droite',{bodyAlign:'right'}],
    ['Change la couleur du titre en #FFAA00',{headingColor:'#ffaa00'}],
    ['Centre le titre et mets le bouton en bleu',{headingAlign:'center',ctaColor:'#1122cc'}],
    ['Mets le texte en #CC0000, le titre en #085EA2',{bodyColor:'#cc0000',headingColor:'#085ea2'}],
  ]) {
    const suggestions={heroHeading:'Votre projet',title:'Le conseil',body:'Le conseil pour votre projet.',background:'#abcdef',headingColor:'#aaaaaa',headingSize:'large',headingAlign:'left',bodyAlign:'left',bodyColor:'#222222',ctaColor:'#1122cc',ctaAlign:'center'};
    const changes=Object.entries(suggestions).map(([field,value])=>({field,value}));
    const f=harness({http:()=>({durationMs:200,value:{changes}})});
    const source=structuredClone(f.project),saved=structuredClone(source);
    saved.pages[0].sections[0].presentation=expected;
    const request={source,blockTarget:{pageId:'home',sectionIndex:0,part:'auto'},instruction};
    assert.deepEqual(await f.run(request),saved,instruction);
    assert.deepEqual(await f.run(request),saved);
    assert.deepEqual(source,f.project);
    assert.equal(f.h.requests.length,1);
    assertStrict(f.h.requests[0].body.text.format.schema);
  }
});
test('multiple revisions respect existing choices and moving a photo keeps its source',()=>{
  const {requestedBlockChanges:limit}=runtime().load('lib/sites/siteRequestedBlockChanges.ts');
  const extra={field:'photos',value:[2]};
  assert.deepEqual(limit("Place l’image à gauche du texte",false,[extra,{field:'body',value:'non'},{field:'mediaSide',value:'right'}]),[{field:'mediaSide',value:'left'}]);
  const {siteBlockRefinement:edit}=runtime().load('lib/sites/siteBlockRefinement.ts');
  const project=artifact(),section=project.pages[1].sections[1];
  project.visuals={hero:{id:'portrait'},gallery:[{id:'atelier'}]};
  section.presentation={imageIds:['portrait'],headingColor:'#334455',background:'#ffffff'};
  const target={pageId:'services',sectionIndex:1,part:'design'};
  const after=edit(project,target).apply({changes:[{field:'mediaSide',value:'left'}]},()=>{});
  assert.deepEqual(after,{...section,presentation:{...section.presentation,mediaSide:'left'}});
});
test('visual patches reject CSS, arbitrary positions and edits to a different tab',async()=>{
  for (const [part,field,value] of [['design','headingAlign','absolute'],['design','headingColor','#abcdef;}x{'],['text','ctaColor','#556677']]){
    const f=harness({http:()=>({durationMs:200,value:{changes:[{field,value}]}})});
    await assert.rejects(f.run({source:f.project,blockTarget:{pageId:'home',sectionIndex:0,part},instruction:'Modifie ce bloc'}),e=>e.code==='SITE_AI_INVALID_RESPONSE');
  }
});

test('Turkish requests target exact block changes, preserving casing and avoiding unintended changes',()=>{
  const {load}=runtime();
  const {requestedBlockChanges:limit}=load('lib/sites/siteRequestedBlockChanges.ts');
  const changes=['body','ctaLabel','title','heroHeading','bodyColor','headingColor','ctaColor','headingAlign','mediaSide','background'].map(field=>({field,value:'other'}));
  for (const [command,field,value] of [
    ['Başlığı ortala','headingAlign','center'],['Düğmeyi mavi yap','ctaColor','other'],['Metni kısalt','body','other'],
    ['Metni değiştirmeden başlığı sağa hizala','headingAlign','right'],['Görseli sola taşı','mediaSide','left'],
    ['Arka planı #FFCC88 yap','background','#ffcc88'],['Başlığı “İstanbul’da Işık” olarak değiştir','heroHeading','İstanbul’da Işık'],
    ['Düğme metnini “Bize ulaşın” yap','ctaLabel','Bize ulaşın'],
  ]) assert.deepEqual(limit(command,true,changes),[{field,value}],command);
  const {siteBlockNamesSharedRegion}=load('lib/sites/siteArtDirection.ts');
  assert.equal(siteBlockNamesSharedRegion('Alt bilgiyi değiştir'),true);
  assert.equal(siteBlockNamesSharedRegion('Üst bilgiyi değiştirmeden başlığı ortala'),false);
  const {resolveSiteRefinementStages:stages,resolveSiteRefinementTarget:target}=load('lib/sites/siteGenerationPipelineContracts.ts');
  for(const [command,scope] of [['Başlığı ortala','design'],['Düğmeyi mavi yap','design'],['Metni kısalt','text'],['SEO başlığını düzenle','seo']]) assert.equal(stages(command).scope,scope,command);
  assert.deepEqual(target('Üst bilgiyi mavi yap'),{target:'header-color'});
  assert.equal(target('Üst bilgiyi mavi yap ve metni kısalt'),null);
});

test('Turkish briefs retain the professional preference from creation through the generation prompt',()=>{
  const {load}=runtime();
  const {buildSiteCreationQuestionnaire,SITE_CREATION_QUESTIONS}=load('lib/sites/siteCreationPlan.ts');
  const {siteGenerationPreferenceAnswers,siteGenerationPrompt}=load('lib/sites/siteGeneration.ts');
  assert.ok(SITE_CREATION_QUESTIONS.find(item=>item.id==='language').options.includes('tr'));
  assert.deepEqual(siteGenerationPreferenceAnswers({language:'tr'}),{language:'tr'});
  const {fields}=buildSiteCreationQuestionnaire({dna:{preferences:{language:'tr'}}});
  const state=structuredClone(STATE);state.questionnaire.fields.language=fields.language;
  const prompt=siteGenerationPrompt(state);
  assert.equal(prompt.brief.language,'tr');assert.match(prompt.system,/tr-TR/u);
});

test('targeted SEO limits AI to one metadata pair and leaves other pages unchanged',async()=>{
 const entry={id:'home',title:'Conseil pour votre jardin',description:'Préparez vos projets de jardin et de terrasse avec les conseils de notre équipe et découvrez les services proposés.'};
 const f=harness({http:()=>({durationMs:1000,value:{pages:[entry]}})});
 const source=structuredClone(f.project);
 const result=await f.run({source,mode:'seo',instruction:'[GENERATED_SEO:home:metadata] Clarifier le titre et la description de notre activité de conseil.'});
 assert.equal(f.h.requests.length,1);
 const schema=f.h.requests[0].body.text.format.schema.properties.pages;
 assert.equal(schema.maxItems,1);assert.deepEqual(schema.items.properties.id.enum,['home']);
 assert.deepEqual(result.seo.pages,[entry,...source.seo.pages.slice(1)]);
 assert.deepEqual(result.pages,source.pages);
 for(const instruction of ['[GENERATED_SEO:offre:metadata] titre','[GENERATED_SEO:home:metadata]','[GENERATED_SEO:home:text] texte']){
  await assert.rejects(f.run({source,mode:'seo',instruction}),e=>e.code==='SITE_INVALID_REQUEST');
 }
 assert.equal(f.h.requests.length,1);
});
test('audit recommendation uses one scoped SEO call with one validated description, never an entire site',async()=>{
 const values=['Préparez vos projets de jardin et de terrasse avec les conseils de notre équipe et découvrez les services proposés.'];
 const f=harness({http:()=>({durationMs:1000,value:{values}})});
 const source={...structuredClone(f.project),id:'preview',generatedAt:'2026-12-11T00:00:00Z',language:'fr',tone:'serious',
   contact:{email:null,phone:null},publicationAllowed:false};
 const result=await f.run({source,mode:'seo',instruction:'[GENERATED_SEO:home:description] Reformuler uniquement la description en double.'});
 assert.equal(f.h.requests.length,1);
 assert.deepEqual(result.correction,{field:'description',values});
 assert.deepEqual(result.pages,source.pages);
 assert.deepEqual(Object.keys(f.h.requests[0].body.text.format.schema.properties),['values']);
 const bad=harness({http:()=>({durationMs:1000,value:{values:['<script>test</script>']}})});
 await assert.rejects(bad.run({source,mode:'seo',instruction:'[GENERATED_SEO:home:title] Corriger le titre.'}));
});
