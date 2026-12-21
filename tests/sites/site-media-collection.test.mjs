import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {modules,ROOT,ACCOUNT,OTHER} from './import-ai.fixture.mjs';
import {artisticProject} from './art-direction.fixture.mjs';
import {compositionV2} from './composition-v2.fixture.mjs';
import {action} from './page-selection.fixture.mjs';
const real=modules()('app/dashboard/sites/siteImagesClient.ts');
const uuid=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const asset=(n,source='ai')=>({id:uuid(n),url:`https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/${ACCOUNT}/site-assets/${uuid(n)}.webp`,alt:`Image ${n}`,source,width:1600,height:900});
const project=(count=8)=>{const p=artisticProject('editorial',{media:false}),ids=['home','services','service2','service3','area','about','faq','contact'];p.pages=ids.slice(0,count).map((id,i)=>({...p.pages[0],id,title:`Page ${i+1}`}));return p;};
const selection=(images=[],useAi=true)=>({images,video:null,useAi});
test('editorial photo commissions reach their exact blocks and retain those positions during upgrades',()=>{
 const load=modules(), planning=load('lib/sites/sitePagePlanning.ts'), {siteCreationProgram}=load('lib/sites/siteCreationPrograms.ts');
 const {resolveStaticSiteComposition:compose}=load('lib/sites/siteStaticPresentation.ts');
 const {siteEditorialPhotoSlots}=load('lib/sites/siteEditorialMedia.ts'),{originalSitePhotoBrief}=load('lib/sites/sitePhotoDirection.ts');
 let previous=[];
 for(const size of [4,6,8]){
  const p=validProject(8),template=p.pages[0],style=p.artDirection.sections[0],program=siteCreationProgram(size,2);
  p.pages=planning.planNewSitePages(size).pageIds.map(id=>({...structuredClone(template),id,sections:Array.from({length:6},(_,i)=>({
   title:'Rubrique '+id+' '+i,body:'Description de cette rubrique',items:[],type:id==='home'&&i===0?'hero':'story',cta:null}))}));
  p.artDirection.sections=p.pages.map(page=>({...structuredClone(style),pageId:page.id,layouts:page.sections.map(()=>'split'),density:page.sections.map(()=>'balanced'),media:page.sections.map(()=>'feature')}));
  Object.assign(p,{creationProgram:{version:2,id:program.id},designIdentity:'luxury',designSystem:'luxe-'+size,editorialVolume:'long-form-v1'});
  const slots=siteEditorialPhotoSlots(p),images=slots.map((_,i)=>asset(i+1));
  assert.equal(slots.length,4*size-2);assert.deepEqual(slots.slice(0,previous.length),previous);previous=slots;
  assert.equal(slots.some(s=>s.pageId==='area'&&s.sectionIndex===0||s.pageId==='contact'&&s.sectionIndex===3),false);
  p.visuals={hero:images[0],gallery:images.slice(1)};
  const rendered=new Set();
  for(const [index,slot] of slots.entries()){
   const page=p.pages.find(page=>page.id===slot.pageId), title=page.sections[slot.sectionIndex].title;
   const comp=compose(p,slot.pageId), assigned=comp.heroIndex===slot.sectionIndex?[comp.heroImage]:comp.sections.find(s=>s.index===slot.sectionIndex).images;
   assert.deepEqual(assigned.map(img=>img.id),[images[index].id]);rendered.add(assigned[0].id);
   const brief=originalSitePhotoBrief(p,index,slots.length);assert.ok(brief.direction.includes(title));assert.ok(brief.description.includes(title));
  }
  assert.equal(rendered.size,slots.length);
  p.pages[0].sections[1].presentation={imageIds:[]};
  const changed=compose(p,'home');assert.equal(changed.sections.find(s=>s.index===1).images.length,0);
  assert.equal(changed.sections.find(s=>s.index===2).images[0].id,images[slots.findIndex(s=>s.pageId==='home'&&s.sectionIndex===2)].id);
 }
});
function fixture(options={}){
 const events=[],checkpoints=[],assets=options.ledger?.assets??new Map(),supplier=options.ledger?.supplier??new Map(),generated=options.ledger?.generated??new Map();let sequence=0,balance=options.balance??1000,active=0,peak=0,current=null,logoCalls=0;
 const prepare=async(account,p,slot,direction,_signal,requestId,index,funding,printVersion)=>{
  assert.equal(account,ACCOUNT);events.push(['prepare',slot,direction,funding,p,printVersion,index]);
  const internal=options.credits??5,credits=funding==='included'||funding==='edits'&&options.unlimited?0:funding==='edits'?(options.studio?10:1):internal,id=requestId??uuid(100+sequence),quoteId=String(++sequence).padStart(64,'0');
  const prompt=options.prompt?options.prompt(p,slot,direction,printVersion?index:undefined,printVersion):'Approved image brief';
  return{ok:true,accountId:ACCOUNT,...(funding?{imageGrant:'s2.test.'+'a'.repeat(64)}:{}),suggestedAlt:'A prepared visual',quote:{credits,...(funding==='edits'&&options.unlimited?{unlimited:true}:{}),...(funding?{funding}:{remaining:balance}),tariffVersion:'v1',quoteId},request:{requestId:id,source:'studio',operation:'generate',creationMode:'free',kind:'image',imageEngine:'flux',format:'landscape',freePrompt:prompt,useBusinessDna:true,withText:false,logoMode:'none',inspirationImages:[],expectedCredits:internal,creditTariffVersion:'v1',creditQuoteId:quoteId}};
 };
 const generate=async(account,preparation,_signal,requireUnlimited=false)=>{
  const id=preparation.request.requestId;events.push(['generate',id,requireUnlimited,preparation.request.freePrompt]);assert.equal(current?.preparation?.request.requestId,id,'paid intent must be durable first');
  active++;peak=Math.max(peak,active);await Promise.resolve();active--;
  if(!generated.has(id)){supplier.set(id,(supplier.get(id)??0)+1);const image=asset(1000+generated.size);assets.set(image.id,image);generated.set(id,image.id);balance-=requireUnlimited ? 0 : preparation.quote.credits;}
  if(options.loseGenerationAck===generated.size&&!options.ackLost){options.ackLost=true;throw Error('Generation acknowledgment lost');}
  return generated.get(id);
 };
 const select=async(account,id,description,signal,acceptGenerated)=>{events.push(['select',id]);assert.equal(current?.imageId,id,'selected media id must already be durable');assert.equal(acceptGenerated,true);if(options.loseSelectionAck&&!options.selectionAckLost){options.selectionAckLost=true;throw Error('Selection acknowledgement lost');}return{...assets.get(id),alt:description};};
 const client=modules({'./siteImagesClient':{...real,prepareSiteImageClient:prepare,generateSiteImageClient:generate,selectSiteImageClient:select,fetchSiteBrandLogoClient:async()=>{logoCalls++;if(options.failLogo)throw Error('Logo unavailable');return options.logo??null;}},'@/lib/mediaLibraryUploadClient':{uploadFileToMediaLibrary:()=>assert.fail('NO_UPLOAD')}})('app/dashboard/sites/siteCreateMediaClient.ts');
 let checkpointAttempts=0;
 const persist=pending=>{if(options.failStorage||++checkpointAttempts===options.failOnCheckpoint)throw Error('Storage unavailable');current=pending?structuredClone(pending):null;checkpoints.push(current);if(options.abortAtCompleted===current?.completed?.length)options.controller?.abort();};
 const run=(p=project(),s=selection(),pending)=>client.enrichSiteProjectMedia({accountId:ACCOUNT,project:p,selection:s,signal:options.controller?.signal??AbortSignal.timeout(10000),expectedImageCredits:5,persistPending:persist,pending});
 return{client,events,checkpoints,supplier,generated,ledger:{assets,supplier,generated},get logoCalls(){return logoCalls;},get peak(){return peak;},get current(){return current;},set current(value){current=value;},run,persist};
}
function validProject(count=8){const load=modules(),p=compositionV2(artisticProject('editorial',{media:false})),template=p.pages[0],art=p.artDirection.sections[0],ids=load('lib/sites/sitePagePlanning.ts').planSitePagesForCount(count).pageIds;p.pages=ids.map((id,index)=>({...structuredClone(template),id,title:`Page ${index+1}`,navLabel:`Page ${index+1}`}));p.artDirection.sections=ids.map(id=>({...structuredClone(art),pageId:id}));p.seo.pages=ids.map((id,index)=>({...p.seo.pages[0],id,title:`Page ${index+1}`}));assert.ok(load('lib/sites/generatedProject.ts').parseGeneratedSite(p));return p;}
test('a block photo stays attached when reordering the collection and a reviewed alt survives the next media edit',async()=>{
 const f=fixture(),load=modules(),api=load('app/dashboard/sites/siteQuickCreateDraft.ts');
 const {withSiteBlockImage,parseGeneratedSite}=load('lib/sites/generatedProject.ts');
 const source=validProject(4),blockPhoto=asset(3,'upload');
 source.visuals={hero:asset(1),gallery:[asset(2)]};
 const project=withSiteBlockImage(source,{pageId:'home',sectionIndex:0},blockPhoto);
 assert.ok(project);
 const media=api.projectMediaSelection(project,false);
 assert.deepEqual(media.images.map(photo=>photo.id),[uuid(1),uuid(2)]);
 const revised=structuredClone(project);
 revised.visuals.hero.alt='Porte du cabinet à Lyon';
 const draftRef={current:{...api.emptySiteQuickDraft(ACCOUNT),result:{project},enrichmentComplete:true,
  media,enrichedMediaSignature:api.quickMediaSignature(media)}};
 const update=action('update',{draftRef,scopeReady:true,scopeRef:{current:'key'},cacheKey:'key',
  observedDraft:{current:null},store:()=>true,setDraft(){},projectMediaSelection:api.projectMediaSelection,quickMediaSignature:api.quickMediaSignature});
 update({result:{project:revised}});
 const selected=draftRef.current.media;
 assert.equal(selected.images[0].alt,revised.visuals.hero.alt);
 assert.equal(draftRef.current.enrichedMediaSignature,api.quickMediaSignature(selected));
 const moved=await f.run(revised,selection([...selected.images].reverse(),false));
 assert.ok(parseGeneratedSite(moved));
 assert.deepEqual(moved.visuals.hero,asset(2));
 assert.deepEqual(moved.visuals.gallery,[revised.visuals.hero,blockPhoto]);
 assert.deepEqual(moved.visuals.blockOnlyIds,[blockPhoto.id]);
 assert.deepEqual(moved.pages,project.pages);
 const promoted=await f.run(moved,selection([blockPhoto],false));
 assert.ok(parseGeneratedSite(promoted));
 assert.deepEqual(promoted.visuals.hero,blockPhoto);
 assert.equal(promoted.visuals.blockOnlyIds,undefined);
 assert.equal(f.generated.size,0);
});
test('new collections preserve explicit positions, fill only missing slots with originals and retain a legacy quote on replay',async()=>{
 const f=fixture(),p=validProject(8),screens=selection([asset(1,'upload'),{...asset(3,'upload'),alt:'Capture écran du module Jardin'},asset(2,'upload')]);
 p.creationProgram={version:2,id:'magazine'};p.title='Logiciel de gestion';p.tagline='Tableaux de bord pour les métiers du jardin.';
 const plan=f.client.siteCreationMediaPolicy(8,screens);
 const execute=(policy,pending)=>f.client.enrichSiteProjectMedia({accountId:ACCOUNT,project:p,selection:screens,policy,pending,signal:AbortSignal.timeout(10000),persistPending:f.persist});
 const generated=await execute(plan);assert.deepEqual([generated.visuals.hero,...generated.visuals.gallery].slice(0,3),screens.images);
 assert.equal(f.generated.size,27);assert.ok(f.events.filter(event=>event[0]==='prepare').every(event=>/Aucun écran lisible, capture d’écran, tableau de bord, interface, graphique, texte ni logo simulés/u.test(event[2])));
 const checkpoint=structuredClone(f.current);await execute(plan,checkpoint);assert.equal(f.generated.size,27);
 const prior={...plan};delete prior.placement;assert.equal(f.client.parseSiteCreationMediaPolicy(prior,ACCOUNT).placement,undefined);
 assert.equal(f.client.parseSiteCreationMediaPolicy({...plan,placement:'automatic'},ACCOUNT),null);
});
test('new photo briefs keep the business, exact topic, camera angle, author style and crop inside the endpoint limit',()=>{
 const load=modules(),{originalSitePhotoBrief}=load('lib/sites/sitePhotoDirection.ts');
 const {siteEditorialPhotoSlots}=load('lib/sites/siteEditorialMedia.ts');
 const plan=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(8,2);
 const project=validProject(8);
 Object.assign(project,{title:'Le Volume',tagline:'Architecture intérieure et conseil matières.',creationProgram:{version:2,id:plan.id},
  designSystem:'luxe-8',designIdentity:'luxury',editorialVolume:'long-form-v1',photoStyle:'expert'});
 project.artDirection.imagePosition='top';
 for(const page of project.pages){
  page.sections=Array.from({length:6},(_,n)=>({type:'story',title:'Banquette '+n,items:[],
   body:'La bibliothèque et le banc. '+('Le conseil du jour. '.repeat(30)),cta:null}));
 }
 const slots=siteEditorialPhotoSlots(project);
 const photo=(id,n)=>originalSitePhotoBrief(project,slots.findIndex(s=>s.pageId===id&&s.sectionIndex===n),slots.length,2,'subject-v1');
 const leads=['services','service2','service3'].map(id=>photo(id,0));
 for(const brief of leads){
  assert.ok(brief.direction.length<=400);
  assert.match(brief.direction,/Banquette 0 — La bibliothèque et le banc/u);
  assert.match(brief.direction,/Volumes, matières/u);
  assert.match(brief.direction,/Vue précise, détail fonctionnel lisible/u);
  assert.match(brief.direction,/Silhouette lisible en vignette, point fort en haut\.$/u);
  assert.doesNotMatch(brief.direction,/échange|notes vierges|repères anonymes|cartes vierges/u);
  assert.ok(brief.description.includes('Banquette 0'));
  assert.doesNotMatch(brief.description,/Silhouette|Vue précise/u);
 }
 assert.equal(new Set(leads.map(b=>b.direction)).size,3);
 project.pages.find(page=>page.id==='services').sections[2].body='🪵'.repeat(250);
 project.pages.find(page=>page.id==='services').sections[2].title='木材🪵'.repeat(150);
 project.tagline='Logiciel de gestion pour les architectes.';
 const technical=photo('services',2);
 assert.ok(technical.direction.length<=400&&technical.direction.isWellFormed());
 assert.ok(technical.description.length<=200&&technical.description.isWellFormed());
 assert.match(technical.direction,/écran hors champ/u);
 assert.match(technical.direction,/point fort en haut\.$/u);
 project.tagline='Pâtisserie et levain.';
 assert.match(photo('services',0).direction,/Texture du produit/u);
});
test('multi-offer photos follow the actual service page even for generic headings',()=>{
 const load=modules({'@/lib/supabaseAdmin':{},'@/lib/aiGeneratedMediaRegistry':{},'./creationAccess':{},'./sitePublishedProjectGuard':{},'@/lib/aiMediaCreditQuoteServer':{}});
 const {siteImagePrompt}=load('lib/sites/siteImages.ts');
 const {siteEditorialPhotoSlots}=load('lib/sites/siteEditorialMedia.ts');
 const {planNewSitePages}=load('lib/sites/sitePagePlanning.ts');
 const offers={services:'Cuisine de saison',service2:'Pâtisseries maison',service3:'Traiteur de réception'};
 for(const size of [6,8]){
  const p=validProject(size), template=p.pages[0];
  Object.assign(p,{designSystem:'luxe-'+size,editorialVolume:'long-form-v1'});
  p.pages=planNewSitePages(size).pageIds.map(id=>({...structuredClone(template),id,title:'Notre savoir-faire',navLabel:offers[id]||'Présentation',
   sections:[{type:'story',title:'Notre équipe',items:[],body:'Nos engagements'}]}));
  const slots=siteEditorialPhotoSlots(p);
  for(const [id,offer] of Object.entries(offers)){
   const index=slots.findIndex(s=>s.pageId===id && s.sectionIndex===0);
   assert.ok(index>=0);
   const prompt=siteImagePrompt(p,'gallery','Notre équipe',index,2);
   assert.ok(prompt.includes(offer),size+' pages / '+id);
   for(const other of Object.values(offers)) if(other!==offer) assert.ok(!prompt.includes(other));
   assert.ok(prompt.length<=6000);
  }
  const about=siteImagePrompt(p,'gallery','Notre équipe',slots.findIndex(s=>s.pageId==='about'),2);
  for(const offer of Object.values(offers)) assert.ok(about.includes(offer));
 }
});
test('new signed commissions keep the trade, design inks, source media and idempotent supplier slots across all nine editions',async()=>{
 const load=modules({'@/lib/supabaseAdmin':{},'@/lib/aiGeneratedMediaRegistry':{},'./creationAccess':{},'./sitePublishedProjectGuard':{},'@/lib/aiMediaCreditQuoteServer':{}});
 const {siteImagePrompt}=load('lib/sites/siteImages.ts'),{SITE_DESIGN_SYSTEMS}=load('lib/sites/siteDesignSystems.ts');
 const trades=['Réglage des montres mécaniques','Levain de seigle et fournées','Traduction de notices techniques'];
 const techniques=new Set();
 for(const [i,system] of SITE_DESIGN_SYSTEMS.entries()){
  const p=validProject(system.pages),base=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(system.pages,2);
  const program=load('lib/sites/siteLongFormEditorial.ts').siteInDepthProgram(load('lib/sites/siteEditorialProgram.ts').siteEditorialProgram(base));
  const subject=trades[(i+Math.floor(i/3))%trades.length],source=structuredClone(p.pages[0]);
  Object.assign(p,{title:subject,tagline:subject,creationProgram:{version:2,id:program.id},designIdentity:{luxe:'luxury',dynamique:'dynamic',authentique:'authentic'}[system.style],designSystem:system.id,editorialVolume:'long-form-v1'});
  p.palette.accent=['#bd4354','#3289ce','#8b8b8b'][i%3];
  p.pages=program.pages.map(page=>({...structuredClone(source),id:page.id,title:subject,sections:page.blocks.map((block,n)=>({type:block.type,title:subject+' '+n,body:'Description de '+subject,items:[],cta:null}))}));
  const inks=load('lib/sites/sitePrintPalette.ts').sitePrintPalette(p.palette,system);
  const requests=[],options={prompt:(...args)=>{const text=siteImagePrompt(...args);requests.push(text);return text;}};
  const f=fixture(options),chosen=selection(),policy=f.client.siteCreationMediaPolicy(system.pages,chosen);
  const execute=(selection,policy,pending)=>f.client.enrichSiteProjectMedia({accountId:ACCOUNT,project:p,selection,policy,pending,signal:AbortSignal.timeout(10000),persistPending:f.persist});
  await execute(chosen,policy);
  const drawings=requests.filter(text=>text.startsWith('Crée une seule illustration'));
  assert.equal(drawings.length,2,system.id);
  assert.equal(requests.length,4*system.pages-2);
  assert.equal(requests.filter(text=>text.startsWith('Crée une seule photographie')).length,requests.length-2);
  for(const prompt of drawings){
   const line=prompt.split('\n').find(row=>row.startsWith('Tirage limité'));
   assert.ok(prompt.includes(subject));
   assert.deepEqual(line.match(/#[0-9a-f]{6}/igu),[inks.paper,inks.paperInk,p.palette.accent]);
   assert.doesNotMatch(prompt,/Atelier Silex|architecture intérieure/iu);
   assert.match(prompt,/recadrage mobile/u);
  }
  techniques.add(drawings[0].match(/Technique : ([^\n]+)/u)[1]);
  const final=structuredClone(f.current);
  assert.equal(final.printVersion,2);
  assert.equal(final.photoBrief,'subject-v1');
  const photos=f.events.filter(e=>e[0]==='prepare'&&e[2].startsWith('Illustration originale.'));
  assert.equal(photos.length,requests.length-2);
  for(const [,slot,direction] of photos){
   assert.equal(slot,'gallery');
   assert.ok(direction.includes(subject)&&direction.length<=400);
   assert.match(direction,/point fort (?:au centre|en haut|en bas)\.$/u);
  }
  await execute(chosen,policy,final);
  assert.equal(f.generated.size,requests.length);
  if(i===0){
   const recovery=fixture({prompt:siteImagePrompt,loseGenerationAck:1});
   const resume=(policy,pending)=>recovery.client.enrichSiteProjectMedia({accountId:ACCOUNT,project:p,selection:chosen,policy,pending,
    signal:AbortSignal.timeout(10000),persistPending:recovery.persist});
   await assert.rejects(resume({...policy,printVersion:1}),/acknowledgment lost/i);
   const first=structuredClone(recovery.current);
   assert.match(first.preparation.request.freePrompt,/Encres du site/u);
   await resume(policy,first);
   const retries=recovery.events.filter(e=>e[0]==='generate'&&e[1]===first.preparation.request.requestId);
   assert.deepEqual(retries.map(e=>e[3]),[first.preparation.request.freePrompt,first.preparation.request.freePrompt]);
   assert.equal(recovery.current.printVersion,1);
   assert.ok(recovery.events.filter(e=>e[0]==='prepare').every(e=>e[5]===1));
   assert.ok([...recovery.supplier.values()].every(count=>count===1));
   // Early printVersion 2 collections still use the old photo recipe even when
   // a newer policy is offered at resume. Nothing already prepared is replaced.
   const previous={...policy};delete previous.photoBrief;
   const old=fixture({prompt:siteImagePrompt,loseGenerationAck:2});
   const runOld=(policy,pending)=>old.client.enrichSiteProjectMedia({accountId:ACCOUNT,project:p,selection:chosen,policy,pending,
    signal:AbortSignal.timeout(10000),persistPending:old.persist});
   await assert.rejects(runOld(previous),/acknowledgment lost/i);
   const checkpoint=structuredClone(old.current);
   assert.equal(checkpoint.printVersion,2);assert.equal(checkpoint.photoBrief,undefined);
   await runOld(policy,checkpoint);
   assert.equal(old.current.photoBrief,undefined);
   const oldPrompts=old.events.filter(e=>e[0]==='prepare').map(e=>e[2]);
   assert.deepEqual(oldPrompts,oldPrompts.map((_,n)=>load('lib/sites/sitePhotoDirection.ts').originalSitePhotoBrief(p,n,oldPrompts.length,2).direction));
   assert.ok([...old.supplier.values()].every(count=>count===1));
   assert.equal(old.client.parseSiteCreationMediaPolicy({...policy,photoBrief:'unknown'},ACCOUNT),null);
   assert.equal(old.client.parseSiteMediaEnrichmentPending({...checkpoint,photoBrief:'unknown'},ACCOUNT,p),null);
   // A previous release had no print marker. Remaining requests on its checkpoint keep their photographic direction.
   const snapshot=structuredClone(f.checkpoints.find(q=>q?.completed.length===1 && q.preparation===null));
   delete snapshot.printVersion;
   const before=requests.length;
   await execute(chosen,policy,snapshot);
   assert.ok(requests.slice(before).every(text=>text.startsWith('Crée une seule photographie')));
   assert.ok([...f.supplier.values()].every(count=>count===1));
   const original=asset(70,'upload'),selected=selection([original]),newPolicy=f.client.siteCreationMediaPolicy(system.pages,selected);
   const start=requests.length;
   const result=await execute(selected,newPolicy);
   assert.deepEqual(result.visuals.hero,original);
   assert.equal(requests.slice(start).filter(text=>text.startsWith('Crée une seule illustration')).length,1);
  }
 }
 assert.equal(techniques.size,9);
});

function textJournal(p,status='unknown'){
 const contracts=modules()('lib/sites/siteGenerationJournalContracts.ts'),preferences=contracts.normalizeSiteGenerationPreferences({pages:p.pages.map(page=>page.id)}),input={preferences,instruction:'Une composition artistique',sourceProjectHash:null};
 const recovery={version:1,operation:'generate',draftKey:uuid(800),prepareKey:uuid(800),publicationKey:uuid(801),expectedDraftVersion:0,inputHash:createHash('sha256').update(contracts.canonicalSiteGenerationInput({operation:'generate',accountId:ACCOUNT,dnaRevision:'a'.repeat(64),...input})).digest('hex'),dnaRevision:'a'.repeat(64),publicationExpectedVersion:null};return{version:1,accountId:ACCOUNT,recovery,input,status,newAttemptAllowed:false};
}
function actionRuntime(draft,f,options={}){
 const load=modules(),api=load('app/dashboard/sites/siteQuickCreateDraft.ts'),pending=[],events=[],draftRef={current:draft},signal=options.controller?.signal??AbortSignal.timeout(10000),valid=()=>!signal.aborted;
 const intent={version:1,accountId:ACCOUNT,prepareKey:uuid(800),publicationKey:uuid(801),publicationExpectedVersion:null,preparation:null,publication:null};
 const scope={draftRef,sitePhotoFunding:action('sitePhotoFunding',{}),siteAnswers:{},accountId:ACCOUNT,locale:'fr-FR',SiteConnectionRequestError:load('app/dashboard/sites/siteConnectionClient.ts').SiteConnectionRequestError,
  pendingGeneration:action('pendingGeneration',{}),unresolvedIntent:()=>false,
  run:task=>{const promise=task(signal,valid);pending.push(promise);return promise;},setPhase:value=>events.push(['phase',value]),setStage:()=>{},setConstructionRevision:()=>{},setSavedConstruction:()=>{},setPreview:()=>{},setQueued:()=>{},setTechnicalUrl:()=>{},setPublicationMatchesPreview:()=>{},onAnswersChange:()=>{},
  siteCreationImageCredits:f.client.siteCreationImageCredits,siteCreationMediaPolicy:f.client.siteCreationMediaPolicy,siteMediaPolicyMatchesSelection:f.client.siteMediaPolicyMatchesSelection,
  quickPreferenceAnswers:api.quickPreferenceAnswers,quickInputSignature:api.quickInputSignature,quickMediaSignature:api.quickMediaSignature,quickGenerationDirection:api.quickGenerationDirection,quickGenerationPages:api.quickGenerationPages,quickPageCount:api.quickPageCount,projectMediaSelection:api.projectMediaSelection,
  enrichSiteProjectMedia:async args=>{events.push(['media',args]);return f.client.enrichSiteProjectMedia(args);},savePreviewCopy:async()=>events.push(['save']),
  update:patch=>{const next={...draftRef.current,...patch};const restored=api.parseSiteQuickDraft(JSON.parse(api.encodeSiteQuickDraft(next)),ACCOUNT);assert.ok(restored);draftRef.current=restored;if(Object.hasOwn(patch,'imagePending'))f.persist(patch.imagePending);events.push(['persist',restored]);return restored;},
  unlimited:false,sitePreviewIntent:()=>intent,requestSiteJson:async()=>{events.push(['new-adn']);throw Error('NEW_ADN_READ_MUST_NOT_OCCUR');},generatePreview:async()=>{events.push(['new-text']);throw Error('NEW_TEXT_MUST_NOT_OCCUR');},refine:()=>assert.fail('NO_REFINE'),
  savedSitePreflightFromDraft:async()=>({intent,checkpoint:null}),resumeSiteGeneration:async()=>{events.push(['resume-text']);return options.recovered;},
 };
 scope.resumeGenerated=action('resumeGenerated',scope);return{scope,events,pending,draftRef,api};
}
function editableBrief(f,photos=[]){const p=validProject(3),api=modules()('app/dashboard/sites/siteQuickCreateDraft.ts'),draft=api.emptySiteQuickDraft(ACCOUNT),journal=textJournal(p,'completed');draft.pageCount=3;draft.answers=api.quickPreferenceAnswers({pages:p.pages.map(page=>page.id),goal:'present_business',callToAction:'contact',language:'fr',tone:'warm'});draft.instructions=journal.input.instruction;draft.generatedInstructions=journal.input.instruction;draft.result={ok:true,accountId:ACCOUNT,version:1,dnaRevision:'a'.repeat(64),persisted:true,project:p};draft.generationJournal=journal;draft.media=selection(photos);draft.inputSignature=api.quickInputSignature(ACCOUNT,draft.result.dnaRevision,draft.answers,draft.generatedInstructions);draft.imagePolicy=f.client.siteCreationMediaPolicy(3,draft.media);const runtime=actionRuntime(draft,f);Object.assign(runtime.scope,{planSitePagesForCount:modules()('lib/sites/sitePagePlanning.ts').planSitePagesForCount,parseSiteCreateMediaSelection:f.client.parseSiteCreateMediaSelection});return runtime;}
test('a verified eight-page rebuild keeps three voluntary photos, resumes 27 included slots on the same canonical project and closes its funding',async()=>{
 const chosen=selection([asset(1,'upload'),asset(2,'upload'),asset(3,'upload')]),options={abortAtCompleted:5,controller:new AbortController()},f=fixture(options),api=modules()('app/dashboard/sites/siteQuickCreateDraft.ts');
 const source=validProject(),prior=asset(70,'upload');source.visuals={hero:prior,gallery:[]};
 const base=api.emptySiteQuickDraft(ACCOUNT);base.result={ok:true,accountId:ACCOUNT,version:1,dnaRevision:'a'.repeat(64),persisted:true,project:source};base.enrichmentComplete=true;base.media=selection([prior],false);
 const canonical={...source,tagline:'Une nouvelle présentation validée'},result={...base.result,project:canonical};
 const mode={mode:'rebuild',pageCount:8,designIdentity:'dynamic'},journal=textJournal(source,'prepared');journal.recovery.operation='refine';
 journal.input={...journal.input,redesign:mode,sourceProjectHash:createHash('sha256').update(JSON.stringify(source)).digest('hex')};
 const contracts=modules()('lib/sites/siteGenerationJournalContracts.ts');journal.recovery.inputHash=createHash('sha256').update(contracts.canonicalSiteGenerationInput({accountId:ACCOUNT,operation:'refine',dnaRevision:result.dnaRevision,...journal.input})).digest('hex');
 const completed={...journal,status:'completed'},runtime=actionRuntime(base,f,{controller:options.controller});
 let textCalls=0;
 Object.assign(runtime.scope,{revisionMedia:chosen,maxPages:8,assertCurrentDraft(){},requestSiteJson:async()=>({dnaRevision:result.dnaRevision}),refinePreview:async input=>{
  textCalls++;await input.recovery.persist(journal);await input.recovery.persist(completed);
  return {...result,recoveryDraft:{},generationJournal:completed};
 }});
 const refine=action('refine',runtime.scope);
 await assert.rejects(refine('Refaire le site',undefined,undefined,mode),e=>e.name==='AbortError');
 const saved=api.parseSiteQuickDraft(JSON.parse(api.encodeSiteQuickDraft(runtime.draftRef.current)),ACCOUNT);
 assert.equal(saved.imagePending.photoFunding,'included');assert.equal(saved.imagePending.completed.length,5);assert.equal(saved.mediaRecoveryBlocked,false);
 assert.deepEqual(saved.media.images.map(p=>p.id),chosen.images.map(p=>p.id));assert.equal(saved.result.project.tagline,canonical.tagline);
 const phases=[],finishingRebuild=action('finishingRebuild',{draft:saved,result:saved.result});
 assert.equal(finishingRebuild,true);
 action('returnFromConstruction',{...runtime.scope,constructionRevision:mode,finishingRebuild,controller:{current:options.controller},
  sequence:{current:1},locked:{current:false},setBusy(){},setPhase:value=>phases.push(value)})();
 assert.deepEqual(phases,['form'],'return to the media step after a paid rebuild, never to the full rebuild purchase');
 options.controller=undefined;const next=actionRuntime(saved,f);action('generate',next.scope)();await Promise.all(next.pending);
 assert.equal(textCalls,1);assert.equal(f.generated.size,27);assert.ok([...f.supplier.values()].every(count=>count===1));
 const calls=f.events.filter(e=>e[0]==='prepare');assert.equal(calls.length,27);assert.ok(calls.every(e=>e[3]==='included'&&e[4].tagline===canonical.tagline));
 const finished=next.draftRef.current;assert.equal(finished.rebuildPhotoJournal,undefined);assert.equal(finished.imagePending,null);
 assert.deepEqual([finished.result.project.visuals.hero,...finished.result.project.visuals.gallery].slice(0,3).map(p=>p.id),chosen.images.map(p=>p.id));
 assert.equal(finished.media.images.some(p=>p.id===prior.id),false);assert.equal(next.scope.sitePhotoFunding(finished),'edits');
});
function displayedPlan(runtime,f){return action('imagePlan',{draft:runtime.draftRef.current,generationPending:false,siteMediaPolicyMatchesSelection:f.client.siteMediaPolicyMatchesSelection,siteCreationMediaPolicyPlan:f.client.siteCreationMediaPolicyPlan,siteCreationMediaPlan:f.client.siteCreationMediaPlan,siteCreationMediaPolicy:f.client.siteCreationMediaPolicy,quickPageCount:runtime.api.quickPageCount});}
function creationPlan(){const field=value=>({value});return{dnaRevision:'a'.repeat(64),questionnaire:{fields:{companyName:field('Entreprise exemple'),description:field('Audit, formation et accompagnement.'),services:field(['Audit','Formation','Accompagnement']),goal:field('present_business'),callToAction:field('contact'),language:field('fr'),tone:field('warm'),visualDirection:field(null)}}};}
test('3 to 8 page collections have 10 to 30 images and exact credits after chosen photographs',()=>{
 const{client}=fixture();assert.equal(client.siteCreationImageCredits(),5);
 for(let pages=3;pages<=8;pages++){const target=pages*4-2,empty=client.siteCreationMediaPlan(pages,selection());assert.equal(empty.targetCount,target);assert.equal(empty.imageCount,target);assert.equal(empty.totalCredits,target*5);const chosen=client.siteCreationMediaPlan(pages,selection([asset(1,'upload'),asset(2,'upload')]));assert.equal(chosen.totalCredits,(target-2)*5);assert.equal(client.siteCreationMediaPlan(pages,selection([],false)).totalCredits,0);}
 assert.equal(client.siteCreationMediaPlan(8,selection(Array.from({length:40},(_,i)=>asset(i+1,'upload')))).imageCount,0);
});
test('Studio photo edits persist the ten-credit quote and resume only at the accepted price',async()=>{
 const f=fixture({studio:true,loseGenerationAck:1}),p=validProject(4),chosen=selection();
 const run=(pending,studio=true)=>f.client.enrichSiteProjectMedia({accountId:ACCOUNT,project:p,selection:chosen,
  signal:AbortSignal.timeout(10000),persistPending:f.persist,pending,photoFunding:'edits',studio});
 await assert.rejects(run(),/acknowledgment lost/);
 const saved=structuredClone(f.current),original=saved.preparation.request.requestId;
 assert.equal(saved.unitCredits,10);assert.equal(saved.preparation.quote.credits,10);
 assert.ok(real.parseSiteImagePreparation(saved.preparation,ACCOUNT));
 assert.equal(real.parseSiteImagePreparation({...saved.preparation,quote:{...saved.preparation.quote,credits:3}},ACCOUNT),null);
 const before=f.events.length;
 await assert.rejects(run(saved,false),e=>e.code==='SITE_IMAGE_QUOTE_CHANGED');
 assert.equal(f.events.length,before);
 await run(saved);
 assert.equal(f.current.completed.length,14);
 assert.equal(f.supplier.get(original),1);
 assert.ok(f.checkpoints.every(cp=>!cp||cp.unitCredits===10));
});
test('a partially spent collection resumes the same paid request, then uses verified free quotes, and never raises a free price',async()=>{
 const options={loseGenerationAck:2},f=fixture(options),p=validProject(4),chosen=selection();
 const run=(unlimited,pending)=>f.client.enrichSiteProjectMedia({accountId:ACCOUNT,project:p,selection:chosen,
  signal:AbortSignal.timeout(10000),persistPending:f.persist,pending,photoFunding:'edits',unlimited});
 await assert.rejects(run(false),/acknowledgment lost/);
 const saved=structuredClone(f.current),original=saved.preparation.request.requestId;
 assert.equal(saved.completed.length,1);assert.equal(saved.unitCredits,1);
 options.unlimited=true;
 await run(true,saved);
 assert.equal(f.current.unitCredits,0);assert.equal(f.current.completed.length,14);
 assert.equal(f.supplier.get(original),1);
 assert.deepEqual(f.events.filter(([event,id])=>event==='generate'&&id===original).map(row=>row[2]),[false,true]);
 const free=f.checkpoints.find(cp=>cp?.preparation?.quote?.unlimited===true);
 assert.equal(free.unitCredits,0);const before=f.events.length;
 await assert.rejects(run(false,structuredClone(free)),e=>e.code==='SITE_IMAGE_QUOTE_CHANGED');
 assert.equal(f.events.length,before);
});
test('the eight page flow creates thirty distinct images sequentially in balanced page groups',async()=>{
 const f=fixture(),p=project(),original=structuredClone(p),result=await f.run(p);assert.deepEqual(p,original);assert.equal(result.visuals.gallery.length,29);assert.equal(f.generated.size,30);assert.equal(f.peak,1);assert.equal(f.current.completed.length,30);assert.equal(f.current.preparation,null);assert.ok(f.checkpoints.every(Boolean),'only the parent may clear the durable checkpoint');
 const prepared=f.events.filter(row=>row[0]==='prepare');assert.equal(prepared[0][1],'hero');assert.ok(prepared.slice(1).every(row=>row[1]==='gallery'));assert.equal(new Set(prepared.map(row=>row[2])).size,30);assert.ok(prepared.every(row=>row[2].length<=400));
 const counts=p.pages.map(page=>prepared.filter(row=>row[2].includes('Thème : '+page.title+';')).length);assert.deepEqual(counts,[4,4,4,4,4,4,3,3]);
 assert.ok(f.checkpoints.some(pending=>pending?.completed?.length===30&&pending.preparation===null));for(const field of['title','palette','pages','artDirection','contact'])assert.deepEqual(result[field],original[field]);
});
test('chosen photographs remain first and reduce both image calls and the credit ceiling',async()=>{
 const f=fixture(),chosen=[asset(1,'upload'),asset(2,'upload')],p=project();p.visuals={hero:null,gallery:[],logo:{id:'official-logo-marker'}};
 const result=await f.run(p,selection(chosen));assert.equal(f.generated.size,28);assert.deepEqual(result.visuals.hero,chosen[0]);assert.deepEqual(result.visuals.gallery[0],chosen[1]);assert.deepEqual(result.visuals.logo,p.visuals.logo);assert.ok(f.events.filter(row=>row[0]==='prepare').every(row=>row[1]==='gallery'));
});
test('a selected authentic capture illustrates its named software page while the chosen hero and the retry budget survive a lost response',async()=>{
 const f=fixture({loseGenerationAck:2}),p=validProject(8);
 p.creationProgram={version:1,id:'magazine'};p.title='Logiciel de publication';p.tagline='Programmation et retouche';
 for(const [i,page] of p.pages.entries()){
  page.title=['Accueil','Publication Booster','Retouche Studio','Assistant Agent','Zone','Équipe','Questions','Contact'][i];
  page.navLabel=page.title;
  for(const section of page.sections){section.title=page.title;section.body=p.tagline;section.items=[p.tagline];}
 }
 const hero={...asset(1,'upload'),alt:'Photo choisie pour l’accueil'};
 const capture={...asset(2,'upload'),alt:'Capture d’écran Studio'};
 const selected=selection([hero,capture]);
 await assert.rejects(f.run(p,selected),/acknowledgment lost/);
 const firstIntent=f.current.preparation.request.requestId;
 const result=await f.run(p,selected,structuredClone(f.current));
 assert.equal(result.visuals.hero.id,hero.id);assert.equal(result.visuals.gallery[1].id,capture.id);
 assert.equal(f.supplier.get(firstIntent),1);assert.equal(f.generated.size,28);
 const actual=modules()('lib/sites/siteStaticPresentation.ts').resolveStaticSiteComposition;
 assert.equal(actual(result,'service2').heroImage.id,capture.id);
 assert.ok(f.events.filter(row=>row[0]==='prepare').every(row=>row[2].includes('Aucune interface reconstituée')));
 assert.equal(f.events.filter(row=>row[0]==='prepare').length,28);
});
test('lost paid-generation ACK resumes its exact request without regenerating completed photographs',async()=>{
 const f=fixture({loseGenerationAck:3}),p=project(),s=selection();await assert.rejects(f.run(p,s),/acknowledgment lost/);const checkpoint=structuredClone(f.current);assert.equal(checkpoint.completed.length,2);assert.ok(checkpoint.preparation);assert.equal(checkpoint.imageId,undefined);const requestId=checkpoint.preparation.request.requestId;
 const result=await f.run(p,s,checkpoint);assert.equal(f.generated.size,30);assert.ok([...f.supplier.values()].every(count=>count===1));assert.equal(f.events.filter(row=>row[0]==='generate'&&row[1]===requestId).length,2);assert.equal(result.visuals.gallery.length,29);assert.equal(f.logoCalls,1);
});
test('lost image-selection ACK resumes selection without another paid generate ingress',async()=>{
 const f=fixture({loseSelectionAck:true}),p=project(3);await assert.rejects(f.run(p),/Selection acknowledgement lost/);const checkpoint=structuredClone(f.current);assert.ok(checkpoint.imageId);const requestId=checkpoint.preparation.request.requestId;const result=await f.run(p,selection(),checkpoint);assert.equal(f.events.filter(row=>row[0]==='generate'&&row[1]===requestId).length,1);assert.equal(f.generated.size,10);assert.equal(result.visuals.gallery.length,9);
});
test('a failed completion checkpoint retains the paid image ID and resumes selection with no new generation',async()=>{
 const options={failOnCheckpoint:3},f=fixture(options),p=project(3);await assert.rejects(f.run(p),/Storage unavailable/);const checkpoint=structuredClone(f.current);assert.ok(checkpoint.imageId);assert.equal(checkpoint.completed.length,0);const requestId=checkpoint.preparation.request.requestId;options.failOnCheckpoint=undefined;const result=await f.run(p,selection(),checkpoint);assert.equal(result.visuals.gallery.length,9);assert.equal(f.events.filter(row=>row[0]==='generate'&&row[1]===requestId).length,1);
});
test('cancelling a long collection preserves completed visuals and stops all further paid calls until resume',async()=>{
 const options={abortAtCompleted:5,controller:new AbortController()},f=fixture(options),p=project();await assert.rejects(f.run(p),error=>error.name==='AbortError');assert.equal(f.generated.size,5);const checkpoint=structuredClone(f.current);assert.equal(checkpoint.completed.length,5);options.controller=undefined;const result=await f.run(p,selection(),checkpoint);assert.equal(f.generated.size,30);assert.equal(result.visuals.gallery.length,29);assert.ok([...f.supplier.values()].every(count=>count===1));
});
test('insufficient collection funds, changed quote and failed durable storage dispatch no paid generation',async()=>{
 for(const options of[{balance:149},{credits:6},{failStorage:true}]){const f=fixture(options);await assert.rejects(f.run());assert.equal(f.generated.size,0);assert.equal(f.events.filter(row=>row[0]==='generate').length,0);}
});
test('pending collection rejects account, project, altered selection and malformed completed media',async()=>{
 const f=fixture({loseGenerationAck:2}),p=project();await assert.rejects(f.run(p));const pending=structuredClone(f.current);assert.ok(f.client.parseSiteMediaEnrichmentPending(pending,ACCOUNT,p));
 for(const modified of[{...pending,accountId:OTHER},{...pending,generatedAt:'2020-01-01T00:00:00.000Z'},{...pending,targetCount:8},{...pending,completed:[pending.completed[0],pending.completed[0]]},{...pending,completed:[{...pending.completed[0],source:'upload'}]},{...pending,selectionSignature:'[]'},{...pending,unitCredits:8}])assert.equal(f.client.parseSiteMediaEnrichmentPending(modified,ACCOUNT,p),null);
 const before=f.events.length;await assert.rejects(f.run(p,selection([asset(1,'upload')]),pending),error=>error.code==='SITE_IMAGE_PENDING_CONTEXT_CHANGED');assert.equal(f.events.length,before);
});
test('the last complete checkpoint returns all images with zero new calls',async()=>{
 const f=fixture(),p=project(3);await f.run(p);const completed=f.checkpoints.findLast(pending=>pending?.completed?.length===10&&pending.preparation===null),before=f.events.length;const resumed=await f.run(p,selection(),completed);assert.equal(f.events.length,before);assert.equal(resumed.visuals.gallery.length,9);
});
test('a crash after all thirty images return but before the parent result commit resumes the terminal journal with zero generation',async()=>{
 const f=fixture(),p=project(),s=selection(),returned=await f.run(p,s),persisted=structuredClone(f.current);assert.equal(persisted.completed.length,30);assert.equal(persisted.preparation,null);
 assert.throws(()=>{throw Error('Parent result write failed');},/Parent result write failed/);
 const before=f.events.length,resumed=await f.run(p,s,persisted);assert.equal(f.events.length,before);assert.equal(f.generated.size,30);assert.deepEqual(resumed,returned);assert.equal(f.current.completed.length,30);
});
test('failure writing the thirtieth completed checkpoint retains its paid image ID and resumes without another generation',async()=>{
 const options={failOnCheckpoint:90},f=fixture(options),p=project();await assert.rejects(f.run(p),/Storage unavailable/);const persisted=structuredClone(f.current);assert.equal(f.generated.size,30);assert.equal(persisted.completed.length,29);assert.ok(persisted.imageId);const requestId=persisted.preparation.request.requestId;
 options.failOnCheckpoint=undefined;const before=f.events.filter(row=>row[0]==='generate').length,result=await f.run(p,selection(),persisted);assert.equal(f.generated.size,30);assert.equal(f.events.filter(row=>row[0]==='generate').length,before);assert.equal(f.events.filter(row=>row[0]==='generate'&&row[1]===requestId).length,1);assert.equal(result.visuals.gallery.length,29);assert.equal(f.current.completed.length,30);
});
test('a pre-upgrade single-image request finishes once and never expands its budget',async()=>{
 const f=fixture({loseGenerationAck:1}),p=project();await assert.rejects(f.run(p));const saved=f.current,legacy={accountId:ACCOUNT,projectId:p.id,generatedAt:p.generatedAt,preparation:saved.preparation};f.current=structuredClone(legacy);const before=f.generated.size,result=await f.run(p,selection(),legacy);assert.equal(f.generated.size,before);assert.equal(result.visuals.gallery.length,0);assert.ok(result.visuals.hero);assert.ok(f.current.imageId);
});
test('no-AI and sufficiently illustrated flows make no network calls and keep official logo',async()=>{
 const f=fixture(),p=project();p.visuals={hero:null,gallery:[],logo:{id:'official-logo-marker'}};for(const s of[selection([],false),selection(Array.from({length:40},(_,i)=>asset(i+1,'upload')))]){const result=await f.run(p,s);assert.equal(f.events.length,0);assert.deepEqual(result.visuals.logo,p.visuals.logo);assert.equal(result.visuals.gallery.length,Math.max(0,s.images.length-1));}
});
test('official logo loads without AI credits, is excluded from photo count and survives a collection retry',async()=>{
 const logo=asset(999,'upload'),f=fixture({logo,loseGenerationAck:2}),p=project(3);await assert.rejects(f.run(p));const pending=structuredClone(f.current);assert.deepEqual(pending.brandLogo,logo);const result=await f.run(p,selection(),pending);assert.equal(f.logoCalls,1);assert.deepEqual(result.visuals.logo,logo);assert.equal(f.generated.size,10);assert.equal(result.visuals.gallery.length,9);
 const noAi=fixture({logo}),plain=await noAi.run(p,selection([],false));assert.equal(noAi.generated.size,0);assert.equal(noAi.logoCalls,1);assert.deepEqual(plain.visuals.logo,logo);
 const existing=fixture();p.visuals={hero:null,gallery:[],logo};assert.deepEqual((await existing.run(p,selection([],false))).visuals.logo,logo);assert.equal(existing.logoCalls,0);
});
test('a technical logo outage is surfaced before any paid image call',async()=>{const f=fixture({failLogo:true});await assert.rejects(f.run(),/Logo unavailable/);assert.equal(f.generated.size,0);assert.equal(f.events.length,0);});
test('parallel tabs resuming the same empty index share one provider job and debit per visual',async()=>{
 const options={abortAtCompleted:5,controller:new AbortController()},seed=fixture(options),p=validProject();await assert.rejects(seed.run(p),error=>error.name==='AbortError');const checkpoint=structuredClone(seed.current);assert.equal(checkpoint.preparation,null);const a=fixture({ledger:seed.ledger}),b=fixture({ledger:seed.ledger});const [one,two]=await Promise.all([a.run(p,selection(),structuredClone(checkpoint)),b.run(p,selection(),structuredClone(checkpoint))]);assert.equal(seed.generated.size,30);assert.ok([...seed.supplier.values()].every(count=>count===1));assert.deepEqual(one.visuals,two.visuals);
 const key=await a.client.siteCollectionImageRequestId(ACCOUNT,p,selection(),5);assert.equal(key,await b.client.siteCollectionImageRequestId(ACCOUNT,p,selection(),5));for(const different of[await a.client.siteCollectionImageRequestId(OTHER,p,selection(),5),await a.client.siteCollectionImageRequestId(ACCOUNT,{...p,id:p.id+'-other'},selection(),5),await a.client.siteCollectionImageRequestId(ACCOUNT,p,selection([asset(1,'upload')]),5),await a.client.siteCollectionImageRequestId(ACCOUNT,p,selection(),6)])assert.notEqual(key,different);
});
test('the real create action resumes five paid visuals before any changed ADN or new text request',async()=>{
 const options={abortAtCompleted:5,controller:new AbortController()},f=fixture(options),p=validProject();await assert.rejects(f.run(p),error=>error.name==='AbortError');options.controller=undefined;const load=modules(),api=load('app/dashboard/sites/siteQuickCreateDraft.ts'),draft=api.emptySiteQuickDraft(ACCOUNT);draft.pageCount=8;draft.answers={pages:p.pages.map(page=>page.id)};draft.result={ok:true,accountId:ACCOUNT,version:1,dnaRevision:'a'.repeat(64),persisted:true,project:p};draft.inputSignature=api.quickInputSignature(ACCOUNT,draft.result.dnaRevision,draft.answers,'');draft.imagePolicy=f.client.siteCreationMediaPolicy(8,draft.media);draft.imagePending=structuredClone(f.current);const firstIds=draft.imagePending.completed.map(image=>image.id),runtime=actionRuntime(draft,f);action('generate',runtime.scope)();await Promise.all(runtime.pending);assert.equal(runtime.events.filter(row=>['new-adn','new-text','resume-text'].includes(row[0])).length,0);assert.equal(runtime.draftRef.current.result.project.id,p.id);assert.deepEqual([runtime.draftRef.current.result.project.visuals.hero,...runtime.draftRef.current.result.project.visuals.gallery].slice(0,5).map(image=>image.id),firstIds);assert.equal(f.generated.size,30);assert.ok([...f.supplier.values()].every(count=>count===1));
});
test('real text-result resume restores the accepted signature before five media checkpoints and reload',async()=>{
 const options={abortAtCompleted:5,controller:new AbortController()},f=fixture(options),p=validProject(),api=modules()('app/dashboard/sites/siteQuickCreateDraft.ts'),draft=api.emptySiteQuickDraft(ACCOUNT),journal=textJournal(p);draft.pageCount=8;draft.answers={pages:p.pages.map(page=>page.id)};draft.generationJournal=journal;draft.imagePolicy=f.client.siteCreationMediaPolicy(8,draft.media);const result={ok:true,accountId:ACCOUNT,version:1,dnaRevision:'a'.repeat(64),persisted:true,project:p},runtime=actionRuntime(draft,f,{controller:options.controller,recovered:{result,draft:{},journal:{...journal,status:'completed'}}});await assert.rejects(runtime.scope.resumeGenerated(options.controller.signal,()=>!options.controller.signal.aborted),error=>error.name==='AbortError');const restored=api.parseSiteQuickDraft(JSON.parse(api.encodeSiteQuickDraft(runtime.draftRef.current)),ACCOUNT);assert.equal(restored.mediaRecoveryBlocked,false);assert.equal(restored.imagePending.completed.length,5);assert.equal(restored.generatedInstructions,journal.input.instruction);assert.equal(restored.inputSignature,api.quickInputSignature(ACCOUNT,result.dnaRevision,restored.answers,journal.input.instruction));options.controller=undefined;const resumed=actionRuntime(restored,f);action('generate',resumed.scope)();await Promise.all(resumed.pending);assert.equal(resumed.events.filter(row=>['new-adn','new-text','resume-text'].includes(row[0])).length,0);assert.equal(f.generated.size,30);
});
test('old submitted text keeps its original zero or one-image budget, while a marked new submission keeps its larger ceiling',async()=>{
 for(const [photos,marked,expected]of[[[],false,1],[[asset(1,'upload'),asset(2,'upload')],false,0],[[],true,30]]){
  const f=fixture(),p=validProject(),api=modules()('app/dashboard/sites/siteQuickCreateDraft.ts'),draft=api.emptySiteQuickDraft(ACCOUNT),journal=textJournal(p);draft.pageCount=8;draft.answers={pages:p.pages.map(page=>page.id)};draft.generationJournal=journal;draft.media=selection(photos);if(marked)draft.imagePolicy=f.client.siteCreationMediaPolicy(8,draft.media);const result={ok:true,accountId:ACCOUNT,version:1,dnaRevision:'a'.repeat(64),persisted:true,project:p},runtime=actionRuntime(draft,f,{recovered:{result,draft:{},journal:{...journal,status:'completed'}}});await runtime.scope.resumeGenerated(AbortSignal.timeout(10000),()=>true);assert.equal(f.generated.size,expected);assert.equal(runtime.draftRef.current.imagePolicy.maxGeneratedImages,expected);assert.equal(runtime.draftRef.current.imagePolicy.mode,marked?'collection':'legacy');assert.equal(runtime.draftRef.current.imagePending,null);
 }
});
test('page sizing cannot overwrite the approved site while editing its images',()=>{
 const f=fixture(),runtime=editableBrief(f),previous=structuredClone(runtime.draftRef.current);
 action('changePageCount',runtime.scope)(8);
 assert.deepEqual(runtime.draftRef.current,previous);
 assert.equal(f.generated.size,0);
});
test('the actual media handler allows IA off after a wallet refusal with completed text, updates displayed cost to zero and preserves the accepted copy',async()=>{
 const f=fixture(),runtime=editableBrief(f),oldProject=structuredClone(runtime.draftRef.current.result.project);action('changeMedia',runtime.scope)(selection([],false));assert.equal(runtime.draftRef.current.media.useAi,false);assert.equal(runtime.draftRef.current.imagePolicy.maxGeneratedImages,0);assert.equal(displayedPlan(runtime,f).totalCredits,0);assert.deepEqual(runtime.draftRef.current.result.project,oldProject);runtime.scope.requestSiteJson=async()=>creationPlan();action('generate',runtime.scope)();await Promise.all(runtime.pending);assert.equal(f.generated.size,0);for(const field of['id','pages','palette','artDirection','seo'])assert.deepEqual(runtime.draftRef.current.result.project[field],oldProject[field]);assert.equal(runtime.draftRef.current.enrichmentComplete,true);
});
test('a recovered first media pass retains the journal’s old or absent style despite newer picker and ADN values',async()=>{
 for(const acceptedDirection of [undefined,'Direction originale approuvée']){
  const f=fixture(),runtime=editableBrief(f),draft=runtime.draftRef.current;
  if(acceptedDirection)draft.answers.visualDirection=acceptedDirection;
  draft.generationJournal.input.preferences={...draft.answers};
  draft.inputSignature=runtime.api.quickInputSignature(ACCOUNT,draft.result.dnaRevision,draft.answers,draft.generatedInstructions);
  draft.directionChoice=runtime.api.siteDirectionChoice('Authentic','Nouveau texte du sélecteur');
  action('changeMedia',runtime.scope)(selection([],false));
  const currentPlan=creationPlan();currentPlan.questionnaire.fields.visualDirection.value='Direction actuelle de l’ADN';
  runtime.scope.requestSiteJson=async()=>currentPlan;
  action('generate',runtime.scope)();await Promise.all(runtime.pending);
  assert.equal(runtime.draftRef.current.answers.visualDirection,acceptedDirection);
  assert.equal(runtime.draftRef.current.enrichmentComplete,true);assert.equal(f.generated.size,0);
 }
});
test('explicit photo edits recalculate missing images while no paid image intent exists',()=>{
 const f=fixture(),runtime=editableBrief(f),oldProject=structuredClone(runtime.draftRef.current.result.project);action('changeMedia',runtime.scope)(selection([asset(50,'upload'),asset(51,'upload')]));assert.equal(runtime.draftRef.current.imagePolicy.maxGeneratedImages,8);assert.equal(displayedPlan(runtime,f).totalCredits,40);assert.deepEqual(runtime.draftRef.current.result.project,oldProject);assert.equal(f.generated.size,0);
});
test('queued form edits cannot change media budgets while text or any image checkpoint remains unresolved',()=>{
 for(const pending of['prepared','submitted','processing','unknown','queued','image','terminal-image']){const f=fixture(),runtime=editableBrief(f);if(pending.includes('image'))runtime.draftRef.current.imagePending={version:2,completed:pending==='terminal-image'?Array(10).fill({}):[],preparation:null};else runtime.draftRef.current.generationJournal.status=pending;const before=structuredClone(runtime.draftRef.current);action('changePageCount',runtime.scope)(8);action('changeMedia',runtime.scope)(selection([],false));assert.deepEqual(runtime.draftRef.current,before,pending);assert.equal(runtime.events.length,0);assert.equal(f.generated.size,0);}
});
test('the real browser draft encoder and parser retain the entire partly completed thirty-image collection',async()=>{
 const load=modules(),p=compositionV2(artisticProject('editorial',{media:false})),template=p.pages[0],art=p.artDirection.sections[0],ids=load('lib/sites/sitePagePlanning.ts').planSitePagesForCount(8).pageIds;
 p.pages=ids.map((id,index)=>({...structuredClone(template),id,title:`Page ${index+1}`,navLabel:`Page ${index+1}`}));p.artDirection.sections=ids.map(id=>({...structuredClone(art),pageId:id}));p.seo.pages=ids.map((id,index)=>({...p.seo.pages[0],id,title:`Page ${index+1}`}));assert.ok(load('lib/sites/generatedProject.ts').parseGeneratedSite(p));
 const f=fixture({loseGenerationAck:3});await assert.rejects(f.run(p));const api=load('app/dashboard/sites/siteQuickCreateDraft.ts'),draft=api.emptySiteQuickDraft(ACCOUNT);draft.pageCount=8;draft.answers={pages:ids};draft.result={ok:true,accountId:ACCOUNT,version:1,dnaRevision:'a'.repeat(64),persisted:true,project:p};draft.inputSignature=api.quickInputSignature(ACCOUNT,draft.result.dnaRevision,draft.answers,'');draft.imagePolicy=f.client.siteCreationMediaPolicy(8,draft.media);draft.imagePending=structuredClone(f.current);const restored=api.parseSiteQuickDraft(JSON.parse(api.encodeSiteQuickDraft(draft)),ACCOUNT);assert.deepEqual(restored.imagePending,draft.imagePending);assert.equal(restored.mediaRecoveryBlocked,false);assert.equal(restored.imagePending.completed.length,2);assert.equal(restored.imagePending.targetCount,30);
});
test('all ten locales describe collection completion and show its maximum credit cost',()=>{
 for(const locale of['fr-FR','en-GB','de-DE','es-ES','it-IT','nl-NL','pt-PT','th-TH','zh-CN','tr-TR']){const labels=JSON.parse(fs.readFileSync(path.join(ROOT,'messages',locale,'dashboard.json'),'utf8')).siteWorkspace;assert.ok(labels.mediaAiCollection?.length>20,locale);assert.ok(labels.quickImageCollectionCost.includes('{credits}'),locale);assert.ok(/\{count[,}]/u.test(labels.quickImageCollectionCost),locale);assert.ok(labels.mediaSimpleAi,locale+' legacy label');assert.ok(labels.quickImageCost,locale+' legacy label');}
});
