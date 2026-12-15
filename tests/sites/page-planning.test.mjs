import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {modules,SiteApiError,ACCOUNT} from './import-ai.fixture.mjs';
import {artisticProject} from './art-direction.fixture.mjs';
import {compositionV2} from './composition-v2.fixture.mjs';
const load=modules(),planning=load('lib/sites/sitePagePlanning.ts'),parser=load('lib/sites/generatedProject.ts'),journal=load('lib/sites/siteGenerationJournalContracts.ts');
const LEGACY=['home','services','about','approach','faq','contact'],PRESETS=[['home','services','contact'],['home','services','area','contact'],['home','services','service2','service3','contact'],['home','services','service2','service3','area','contact'],['home','services','service2','service3','area','faq','contact'],['home','services','service2','service3','area','about','faq','contact']];
const LABEL={home:'Accueil',services:'Audit',service2:'Formation',service3:'Accompagnement',area:'Infos pratiques',about:'Notre activité',approach:'Notre approche',faq:'Vos questions',contact:'Contact'};
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function valueFor(ids){
 const seed=compositionV2(artisticProject('editorial',{media:false})),template=seed.pages[0];
 seed.title='Marque exemple';seed.pages=ids.map(id=>({...structuredClone(template),id,title:LABEL[id],navLabel:LABEL[id],sections:template.sections.map((section,index)=>({...structuredClone(section),type:id==='home'?section.type:index===0?'story':section.type,title:LABEL[id]+' — '+['Votre besoin','La prestation','Des repères utiles','Échanger ensemble'][index],body:LABEL[id]+'. '+['Présentez les besoins de votre projet pour mieux comprendre le conseil.','Découvrez les éléments de cette présentation pour préparer votre réflexion.','Les précisions utiles peuvent être abordées lors de la prise de contact.','Prenez contact pour échanger sur les besoins réels de votre projet.'][index]}))}));
 seed.artDirection.sections=ids.map(id=>({pageId:id,opening:id==='home'?'lead':'compact',layouts:['statement','cards','split','inset'],density:['brief','brief','brief','brief'],media:['none','none','none','none']}));
 seed.seo={pages:ids.map(id=>({id,title:LABEL[id]+' — Marque exemple',description:'Découvrez notre activité de conseil et prenez contact pour préciser les besoins de votre projet.'}))};return seed;
}
const textOnly=project=>Object.fromEntries(['title','tagline','design','artDirection','palette','pages','seo'].map(key=>[key,project[key]]));
function runtime({source={services:['Audit','Formation','Accompagnement'],description:'Audit, formation et accompagnement pour préparer votre projet.'},oldResult=null,alter,preDebit=false}={}){
 const observed={modelCalls:0,builds:0},field=value=>({value}),state={questionnaire:{invalidFields:[],dnaContext:{},fields:{companyName:field('Marque exemple'),description:field(source.description),services:field(source.services),audiences:field([]),serviceAreas:field([]),goal:field('present_business'),callToAction:field('contact'),language:field('fr'),tone:field('warm'),visualDirection:field('editorial'),pages:field(LEGACY),publicEmail:field('contact@example.test'),publicPhone:field(null)}}};
 const stubs={'./access':{SiteApiError,requireSiteMutation:async()=>null,readSiteBody:r=>r.json()},'./creationAccess':{requireSiteCreationAccess:async()=>({accountId:ACCOUNT,actorId:ACCOUNT})},'./siteCreationProject':{parseSiteCreationProjectRequest:body=>({revision:'a'.repeat(64),answers:body.answers??{}}),readSiteCreationGenerationContext:async()=>({state,engine:'mistral'})},'./siteGenerationMultimodel':{selectedSeoPage:()=>null,generateSiteWithModels:async options=>{observed.modelCalls++;observed.input=JSON.parse(options.briefInput);observed.pageIds=options.pageIds;await options.beforeCall();const p=valueFor(observed.input.brief.requestedPages);alter?.(p);return options.validate(textOnly(p));}},'./siteGenerationPipelineStore':{createSitePipelineStore:()=>({})},'./siteBrandIdentity':{loadSiteBrandIdentity:async()=>({version:1,colors:[],hasLogo:false,logoVersion:null})},'./siteImages':{assertSiteProjectImages:()=>assert.fail('no media in these requests')}};
 if(preDebit)stubs['./sitePageSubscription']={requireSitePageEntitlement:async()=>{}};
 if(!oldResult)stubs['./siteGenerationExecution']={runDurableSiteGeneration:async options=>{observed.canonical=options.canonical;if(preDebit)await options.authorizeBeforeDebit({},true);observed.builds++;return options.build(async()=>{},{pipelineIdentity:()=>({})});}};
 else Object.assign(stubs,{'@/lib/supabaseAdmin':{supabaseAdmin:{}},'./siteGenerationJournal':{beginSiteGenerationJournal:async(_access,_recovery,canonical)=>{observed.canonical=canonical;return{execution:null,blockedByOther:false,snapshot:{status:'completed',draft:{project:oldResult},recovery:{dnaRevision:'a'.repeat(64)}}};}},'./siteGenerationJournalCredits':{reserveSiteGenerationCredits:()=>assert.fail('no reservation on replay'),operateSiteGenerationCredits:()=>assert.fail('no credit operation on replay')}});
 return{load:modules(stubs),observed,state};
}
for(const count of [4,6,8])test('actual generation uses the dedicated '+count+'-page plan consistently for prompt schema validation and saved result',async()=>{
 const f=runtime(),ids=planning.planNewSitePages(count).pageIds,before=JSON.stringify(ids),result=await f.load('lib/sites/siteGeneration.ts').generateSiteProject(new Request('https://app.example.test/api/sites/generate',{method:'POST',body:JSON.stringify({answers:{pages:ids}})}));
 assert.deepEqual(result.pages.map(page=>page.id),ids);assert.deepEqual(f.observed.input.brief.requestedPages,ids);assert.deepEqual(f.observed.input.pagePlan.pageIds,ids);assert.equal(f.observed.input.pagePlan.pageCount,count);assert.deepEqual(f.observed.pageIds,ids);assert.equal(f.observed.modelCalls,1);assert.equal(JSON.stringify(ids),before);assert.ok(result.pages.every(page=>page.navLabel.length<=28));assert.ok(parser.parseGeneratedSite(result));
});
for(const count of [3,5,7])test('historical '+count+'-page sizes cannot start a second fresh plan',async()=>{
 const f=runtime(),ids=PRESETS[count-3];
 await assert.rejects(f.load('lib/sites/siteGeneration.ts').generateSiteProject(new Request('https://app.example.test/api/sites/generate',{method:'POST',body:JSON.stringify({answers:{pages:ids}})})),e=>e.code==='SITE_INVALID_REQUEST');
 assert.equal(f.observed.modelCalls,0);
});

test('planning is finite immutable and count-specific; accepted legacy pages keep their order and meaning',()=>{
 const strategies=new Set();for(let count=3;count<=8;count++){const plan=planning.planSitePagesForCount(count);assert.deepEqual(plan.pageIds,PRESETS[count-3]);strategies.add(plan.strategy);assert.equal(plan.pages.length,count);assert.ok(plan.pages.every(page=>page.sourceNeeds.length));plan.pageIds.pop();assert.equal(planning.planSitePagesForCount(count).pageIds.length,count);}assert.equal(strategies.size,6);
 for(const count of [2,9,3.5,NaN,'3'])assert.equal(planning.planSitePagesForCount(count),null);
 for(const ids of [[],['home','services','services','contact'],['home','projects','contact'],planning.SITE_PAGE_ORDER])assert.equal(planning.planSitePagesForIds(ids),null);
 const old=planning.planSitePagesForIds(LEGACY);assert.deepEqual(old.pageIds,LEGACY);assert.equal(old.servicePages,1);assert.match(old.strategy,/déjà accepté/u);assert.doesNotMatch(old.strategy,/trois offres/u);
});

test('legacy questionnaire DNA revision and generation canonical hash stay byte-identical while new eight-page answers work',()=>{
 const prepare=load('lib/sites/siteCreationPlan.ts'),q=prepare.buildSiteCreationQuestionnaire({dna:{business:{companyName:'Marque exemple',description:'Audit, formation et accompagnement.',services:['Audit','Formation','Accompagnement']}}});
 assert.deepEqual(q.fields.pages.value,LEGACY);const fields=Object.fromEntries(Object.entries(q.fields).filter(([id])=>!['logoAssetId','mediaAssetIds'].includes(id)));assert.equal(hash({version:1,fields,dnaContext:q.dnaContext}),'5ad5cbf4b231a23cdf2020e18a4fedd56233585a336dd229fd40e1688a0de1c4');
 const canonical=journal.canonicalSiteGenerationInput({operation:'generate',accountId:ACCOUNT,dnaRevision:'a'.repeat(64),preferences:{pages:LEGACY},instruction:'',sourceProjectHash:null});assert.equal(createHash('sha256').update(canonical).digest('hex'),'71fb584a93bbebeaa966df96514b1c39a23b53f6cf57669e557e962fab5c4960');
 const eight=prepare.buildSiteCreationQuestionnaire({answers:{pages:PRESETS[5]}});assert.deepEqual(eight.fields.pages.value,PRESETS[5]);assert.deepEqual(journal.normalizeSiteGenerationPreferences({pages:[...PRESETS[5]].reverse()}).pages,PRESETS[5]);
});

test('navLabel is V2-only plain bounded data and generated labels cannot fabricate the three services',()=>{
 const generation=runtime().load('lib/sites/siteGeneration.ts'),state=runtime().state,p=valueFor(PRESETS[5]);assert.doesNotThrow(()=>generation.validateSiteGeneratedText(textOnly(p),state,PRESETS[5],undefined,true));
 for(const alter of [p=>delete p.pages[0].navLabel,p=>p.pages[0].navLabel='x'.repeat(29),p=>p.pages[0].navLabel='<script>',p=>p.pages[0].navLabel='https://other.invalid',p=>p.pages[2].navLabel='Service fictif',p=>p.pages[2].navLabel='Audit']){const bad=structuredClone(p);alter(bad);assert.throws(()=>generation.validateSiteGeneratedText(textOnly(bad),state,PRESETS[5],undefined,true),e=>e.code==='SITE_AI_INVALID_RESPONSE');}
 const v1=artisticProject('editorial',{media:false}),before=parser.parseGeneratedSite(v1);v1.pages[0].navLabel='ignored historical extension';assert.equal(hash(parser.parseGeneratedSite(v1)),hash(before));
 const nine=valueFor(planning.SITE_PAGE_ORDER);assert.equal(parser.parseGeneratedSite(nine),null);
});

test('rich descriptions may attest three services without a three-item array; genuinely absent facts stop before the model',async()=>{
 const rich=runtime({source:{services:[],description:'Notre activité propose audit, formation et accompagnement.'}});const request=()=>new Request('https://app.example.test/api/sites/generate',{method:'POST',body:JSON.stringify({answers:{pages:planning.planNewSitePages(6).pageIds}})});const result=await rich.load('lib/sites/siteGeneration.ts').generateSiteProject(request());assert.equal(result.pages.length,6);assert.equal(rich.observed.modelCalls,1);
 const bare=runtime({source:{services:['Audit'],description:null}});await assert.rejects(bare.load('lib/sites/siteGeneration.ts').generateSiteProject(request()),e=>e.code==='SITE_SERVICES_DETAILS_REQUIRED'&&e.status===422);assert.equal(bare.observed.modelCalls,0);assert.match(planning.sitePageSourceNeed(planning.planSitePagesForCount(5),{services:['Audit'],description:null}).message,/trois prestations distinctes/u);
});

test('one or two actual offers cannot become three billable pages just because their brief contains prose or cities',async()=>{
 const evidence=load('lib/sites/siteOfferEvidence.ts');
 const incomplete=[
   {services:[],description:'Électricien à Tours.'},
   {services:['Peinture et décoration'],description:'Nous proposons peinture et décoration.'},
   {services:['Peinture et décoration','Papier peint'],description:'Nous proposons une prestation de peinture et décoration.'},
   {services:['Peinture et décoration'],description:'À Paris, Lyon et Lille.'},
   {services:['Peinture et décoration'],description:'Nos services à Paris, Lyon et Lille.'},
   {services:['Diagnostic','Ateliers collectifs'],description:'Consultant à Lille.'},
   {services:['Installation','Installation','Installation'],description:'Électricien à Tours.'},
 ];
 for(const source of incomplete)for(const count of [6,8]){
   const f=runtime({source,preDebit:true}),pages=planning.planNewSitePages(count).pageIds;
   await assert.rejects(f.load('lib/sites/siteGeneration.ts').generateSiteProject(new Request('https://app.example.test/api/sites/generate',{method:'POST',body:JSON.stringify({answers:{pages}})})),e=>e.code==='SITE_SERVICES_DETAILS_REQUIRED'&&e.status===422);
   assert.equal(f.observed.builds,0);assert.equal(f.observed.modelCalls,0);
   assert.equal(planning.sitePageSourceNeed(planning.planNewSitePages(4),source),null);
 }
 const named=['Peinture et décoration','Revêtements de sol','Papier peint'];
 const slots=evidence.siteOfferEvidence({services:named,description:'Nous proposons peinture et décoration, revêtements de sol et papier peint.'});
 assert.equal(evidence.distinctSiteOfferLabels(named,slots),true);
 assert.equal(evidence.distinctSiteOfferLabels(named,evidence.siteOfferEvidence({services:named.slice(0,2),description:named.join(', ')})),true);
 assert.equal(evidence.distinctSiteOfferLabels(['Peinture','Décoration','Papier peint'],slots),false);
 assert.equal(evidence.distinctSiteOfferLabels(['Craft','Lighting','Mural design'],evidence.siteOfferEvidence({description:'We offer craft, lighting and mural design.'})),true);
 assert.equal(evidence.distinctSiteOfferLabels(['审计','培训','咨询'],evidence.siteOfferEvidence({description:'提供审计、培训和咨询。'})),true);
 assert.equal(evidence.distinctSiteOfferLabels(['Conseil','Jardin','Terrasse'],evidence.siteOfferEvidence({services:[],description:'Entreprise à Tours.',offerNotes:'Conseil, Jardin et Terrasse.'})),true);
 assert.deepEqual(evidence.siteOfferEvidence({serviceAreas:['Paris','Lyon','Lille'],description:'Paris, Lyon et Lille.'}),[]);
});

test('completed historical six-page generation replays through the real execution path without new planning model or credits',async()=>{
 const original=artisticProject('editorial',{media:false}),before=JSON.stringify(original),f=runtime({oldResult:original});const result=await f.load('lib/sites/siteGeneration.ts').generateSiteProject(new Request('https://app.example.test/api/sites/generate',{method:'POST',body:JSON.stringify({answers:{pages:LEGACY}})}));
 assert.equal(result.project,original);assert.equal(JSON.stringify(result.project),before);assert.equal(result.project.pages.length,6);assert.equal(result.project.artDirection.version,1);assert.equal(f.observed.modelCalls,0);assert.equal(f.observed.builds,0);assert.deepEqual(f.observed.canonical.preferences.pages,LEGACY);
});

test('refinement preserves accepted eight-page IDs even when preparation now selects three',async()=>{
 const original=valueFor(PRESETS[5]),before=hash(original),f=runtime();const result=await f.load('lib/sites/siteRefinement.ts').refineSiteProject(new Request('https://app.example.test/api/sites/refine',{method:'POST',body:JSON.stringify({project:original,answers:{pages:PRESETS[0]},instruction:'Repenser la présentation'})}));
 assert.deepEqual(result.pages.map(page=>page.id),PRESETS[5]);assert.deepEqual(f.observed.input.brief.requestedPages,PRESETS[5]);assert.equal(f.observed.canonical.sourceProjectHash,hash(parser.parseGeneratedSite(original)));assert.equal(hash(original),before);assert.equal(f.observed.modelCalls,1);
});
test('the public missing-services error is finite readable and never echoes provider text',async()=>{
 class PoolError extends Error{}class PublishError extends Error{}class ConnectorError extends Error{}
 const runtime=modules({'next/server':{NextResponse:{json:(body,options)=>Response.json(body,options)}},'./adminPilotAccess':{},'./siteProjectLimits':{SITE_PROJECT_HTTP_MAX_BYTES:1048576},'@/lib/multicompte/server':{},'@/lib/supabaseAdmin':{},'@/lib/roles':{ADMIN_USER_IDS:[]},'@/lib/dashboardEditionServer':{},'@/lib/dashboardEdition':{},'@/lib/accountSubscriptionAccess':{},'@/lib/reviewerAccess':{},'@/lib/rateLimit':{},'./poolContracts':{WordPressPoolError:PoolError},'./publishingContracts':{SitePublishError:PublishError},'./wordpress':{WordPressConnectorError:ConnectorError}});
 const access=runtime('lib/sites/access.ts'),response=access.siteError(new access.SiteApiError('SITE_SERVICES_DETAILS_REQUIRED',422));assert.equal(response.status,422);const body=await response.json();assert.equal(body.code,'SITE_SERVICES_DETAILS_REQUIRED');assert.match(body.error,/Précisez les trois prestations distinctes/u);
 const unknown=await access.siteError(new Error('DO_NOT_LEAK_PROVIDER_DETAIL')).json();assert.equal(unknown.code,'SITE_UNAVAILABLE');assert.doesNotMatch(JSON.stringify(unknown),/DO_NOT_LEAK/u);
});
