/* Actual pipeline + gateway/schema + validators. Only HTTP/account guard and SQL RPC boundary are synthetic. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runtime, STATE, valid, compositionV2} from './generation-pipeline.fixture.mjs';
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
 const rows=new Map(),events=[];let run,once=false;
 return {events,rows,get run(){return run;},async open(plan){const planHash=hash(JSON.stringify(plan));run??={planHash,startedAt:new Date(now()).toISOString(),deadlineAt:new Date(now()+240000).toISOString(),calls:0,reservedOutputTokens:0,repairUsed:false};assert.equal(run.planHash,planHash);return{run:{...run},stage:null,dispatchAllowed:false};},async stage(stage,event,payload={}){
  events.push({stage,event,payload});let row=rows.get(stage);let dispatchAllowed=false;
  if(event==='begin'){
   if(row?.state==='started'||row?.state==='unknown'||row?.state==='completed')return{run:{...run},stage:row,dispatchAllowed:false};
   assert.ok(run.calls<4);assert.ok(run.reservedOutputTokens+payload.outputTokens<=54000);
   if(payload.repair){assert.equal(row?.state,'invalid');assert.equal(run.repairUsed,false);run.repairUsed=true;}
   run.calls++;run.reservedOutputTokens+=payload.outputTokens;
   row={stage,generation:payload.repair?1:0,state:unknown?'unknown':'started',contextHash:payload.contextHash,requestHash:payload.requestHash,model:payload.model,outputSerialized:null,outputHash:null};rows.set(stage,row);dispatchAllowed=!unknown;
   if(lostBegin)throw Error('ACK_LOST');
  }else if(event==='complete'){assert.equal(row.state,'started');Object.assign(row,{state:'completed',outputSerialized:payload.outputSerialized,outputHash:payload.outputHash});if(lostComplete&&!once){once=true;throw Error('ACK_LOST');}}
  else if(event==='invalid'||event==='unknown'){assert.equal(row.state,'started');row.state=event;row.errorCode=payload.errorCode;}
  return{run:{...run},stage:row??null,dispatchAllowed};
 }};
}
function harness({ids=['home','services','contact'],http,storeOptions}={}){
 const project=artifact(ids),state=structuredClone(STATE);state.questionnaire.fields.services.value=['Conseil','Jardin','Terrasse'];state.questionnaire.fields.description.value='Notre activité de conseil aide à préparer le jardin et la terrasse.';
 const h=runtime({http:(request,index)=>http?.(request,index,project)??{durationMs:1000,value:stage(request)==='direction'?direction(project):stage(request)==='writing'?writing(project):project.seo}});
 const s=store(h.now,storeOptions),gen=h.load('lib/sites/siteGeneration.ts'),multi=h.load('lib/sites/siteGenerationMultimodel.ts');let before=0;
 const options={accountId:'30000000-0000-4000-8000-000000000003',pageIds:ids,system:gen.siteGenerationPrompt(state,'',ids).system,briefInput:gen.siteGenerationPrompt(state,'',ids).input,instruction:'',brand:BRAND,store:s,signal:new AbortController().signal,beforeCall:async()=>{before++;},validateFragments:strings=>gen.validateSiteTextFragments(strings,state),validate:value=>gen.validateSiteGeneratedText(value,state,ids,undefined,true)};
 return{h,s,project,options,multi,get before(){return before;},run:patch=>multi.generateSiteWithModels({...options,...patch})};
}
function assertStrict(schema){
 if(!schema||typeof schema!=='object')return;
 if(schema.type==='object'){assert.equal(schema.additionalProperties,false);assert.deepEqual([...schema.required].sort(),Object.keys(schema.properties).sort());}
 if(schema.properties)Object.values(schema.properties).forEach(assertStrict);if(schema.items)assertStrict(schema.items);schema.anyOf?.forEach(assertStrict);
}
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
