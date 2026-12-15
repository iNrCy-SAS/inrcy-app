import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {modules,project} from './static-renderer.fixture.mjs';
import {artisticProject} from './art-direction.fixture.mjs';
import {compositionV2} from './composition-v2.fixture.mjs';
const load=modules(),parser=load('lib/sites/generatedProject.ts'),art=load('lib/sites/siteArtDirection.ts'),quality=load('lib/sites/siteCompositionQuality.ts');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const v2=()=>compositionV2(artisticProject('editorial',{media:false}));

test('V2 composition roundtrips exact finite page plans with two useful sections and no media dependency',()=>{
 const p=v2();p.pages.at(-1).sections=p.pages.at(-1).sections.slice(0,2);for(const key of ['layouts','density','media'])p.artDirection.sections.at(-1)[key]=p.artDirection.sections.at(-1)[key].slice(0,2);
 const parsed=parser.parseGeneratedSite(p);assert.ok(parsed);assert.deepEqual(parsed.artDirection,p.artDirection);assert.equal(parsed.pages.at(-1).sections.length,2);assert.equal(parsed.visuals,undefined);assert.deepEqual(quality.siteCompositionIssues(parsed),[]);
 for(const hero of ['panorama','stacked']){p.artDirection.hero=hero;assert.ok(parser.parseGeneratedSite(p));}
 for(const layout of ['bento','showcase','accordion','contact']){p.artDirection.sections[0].layouts[1]=layout;assert.ok(parser.parseGeneratedSite(p));}
});

test('V1 and absent art keep identical canonical bytes and hashes while their three-section floor stays intact',()=>{
 for(const original of [project(),artisticProject('graphic',{media:false})]){
  const first=parser.parseGeneratedSite(original),second=parser.parseGeneratedSite(first);assert.ok(first);assert.equal(JSON.stringify(first),JSON.stringify(second));assert.equal(hash(first),hash(second));
  if(original.artDirection)assert.equal(JSON.stringify(first.artDirection),JSON.stringify(original.artDirection));else assert.equal(Object.hasOwn(first,'artDirection'),false);
  const short=structuredClone(original);short.pages[0].sections=short.pages[0].sections.slice(0,2);if(short.artDirection)short.artDirection.sections[0].layouts=short.artDirection.sections[0].layouts.slice(0,2);assert.equal(parser.parseGeneratedSite(short),null);
 }
});

test('V2 parser rejects misalignment foreign keys unsafe vocabulary and every missing page-plan field',()=>{
 const bad=[p=>p.artDirection.sections[0].layouts.pop(),p=>p.artDirection.sections[0].density.pop(),p=>p.artDirection.sections[0].media.push('none'),p=>p.artDirection.sections.reverse(),p=>p.artDirection.sections[0].opening='giant',p=>p.artDirection.header='https://other.invalid',p=>p.artDirection.signature='<script>',p=>p.artDirection.sections[0].media[0]='asset-id',p=>p.artDirection.sections[0].density[0]='999',p=>p.artDirection.css='body{}',p=>p.artDirection.sections[0].url='https://other.invalid',p=>p.pages[0].sections=p.pages[0].sections.slice(0,1)];
 for(const key of ['pageId','layouts','opening','density','media'])bad.push(p=>delete p.artDirection.sections[0][key]);
 for(const change of bad){const p=v2();change(p);assert.equal(parser.parseGeneratedSite(p),null);}
 assert.deepEqual(art.SITE_ART_LAYOUTS,['split','cards','statement','steps','inset']);assert.deepEqual(art.SITE_ART_CHOICES.hero,['split','fullbleed','editorial']);
});

test('V2 quality rejects duplicated prose/pages heroes uniform layouts and density overflow without rewriting facts',()=>{
 const rows=[['duplicate_paragraph',p=>p.pages[1].sections[1].body=p.pages[0].sections[1].body],['duplicate_page',p=>p.pages[1].sections=structuredClone(p.pages[0].sections)],['duplicate_hero',p=>p.pages[0].sections[1].type='hero'],['missing_home_hero',p=>p.pages[0].sections[0].type='story'],['uniform_layout',p=>p.artDirection.sections.forEach(plan=>plan.layouts.fill('cards'))],['density_overflow',p=>p.pages[0].sections[1].body='a'.repeat(281)]];
 for(const [code,change]of rows){const p=v2();change(p);const before=JSON.stringify(p);assert.ok(quality.siteCompositionIssues(p).includes(code),code);assert.equal(JSON.stringify(p),before);}
 assert.deepEqual(quality.siteCompositionIssues(artisticProject('editorial',{media:false})),[]);
});

function runtime(response){
 const observed={calls:0,images:0},field=value=>({value}),ids=['home','services','about','approach','faq','contact'];
 const state={questionnaire:{invalidFields:[],dnaContext:{},fields:{companyName:field('Ligne & Jardin'),description:field('Le conseil aide à préparer le projet.'),services:field(['Conseil']),audiences:field([]),serviceAreas:field([]),goal:field('present_business'),callToAction:field('contact'),language:field('fr'),tone:field('warm'),visualDirection:field('editorial'),pages:field(ids),publicEmail:field('contact@example.test'),publicPhone:field(null)}}};
 class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
 const modulesFor=modules({'./access':{SiteApiError,requireSiteMutation:async()=>null,readSiteBody:r=>r.json()},'./creationAccess':{requireSiteCreationAccess:async()=>({accountId:'30000000-0000-4000-8000-000000000003',actorId:'30000000-0000-4000-8000-000000000003'})},'./siteCreationProject':{parseSiteCreationProjectRequest:()=>({revision:'a'.repeat(64),answers:{}}),readSiteCreationGenerationContext:async()=>({state,engine:'mistral'})},'./siteGenerationJournalContracts':{normalizeSiteGenerationPreferences:()=>({}),normalizeSiteRefinementMode:()=>undefined},'./siteGenerationExecution':{runDurableSiteGeneration:async options=>{observed.canonical=options.canonical;return options.build(async()=>{observed.calls++;},{pipelineIdentity:()=>({})});}},'./siteGenerationMultimodel':{selectedSeoPage:()=>null,generateSiteWithModels:async options=>{observed.system=options.system;observed.pageIds=options.pageIds;await options.beforeCall();return options.validate(response);}},'./siteGenerationPipelineStore':{createSitePipelineStore:()=>({})},'./siteBrandIdentity':{loadSiteBrandIdentity:async()=>({version:1,colors:[],hasLogo:false,logoVersion:null})},'./siteImages':{assertSiteProjectImages:async()=>{observed.images++;}}});
 return{load:modulesFor,state,observed};
}
test('new generation requires V2 and preserves schema factual contrast and action boundaries',async()=>{
 const response=v2();delete response.id;delete response.generatedAt;delete response.language;delete response.tone;delete response.contact;delete response.publicationAllowed;
 response.pages=response.pages.filter(page=>['home','services','about','contact'].includes(page.id));response.artDirection.sections=response.artDirection.sections.filter(page=>['home','services','about','contact'].includes(page.pageId));response.seo.pages=response.seo.pages.filter(page=>['home','services','about','contact'].includes(page.id));
 const f=runtime(response),generation=f.load('lib/sites/siteGeneration.ts');
 const prompt=generation.siteGenerationPrompt(f.state,'Une présentation calme');assert.match(prompt.system,/artDirection.version=2/u);assert.match(prompt.system,/deux à six sections/u);assert.match(prompt.system,/aucun identifiant, URL, recherche, génération ou achat d.image/iu);
 const result=await generation.generateSiteProject(new Request('https://app.example.test/api/sites/generate',{method:'POST',body:'{}'}));assert.equal(result.artDirection.version,2);assert.equal(f.observed.calls,1);assert.equal(f.observed.canonical.operation,'generate');assert.equal(result.publicationAllowed,false);
 const ids=['home','services','about','contact'],legacy=structuredClone(response);legacy.artDirection=artisticProject('editorial',{media:false}).artDirection;legacy.artDirection.sections=legacy.artDirection.sections.filter(page=>ids.includes(page.pageId));assert.doesNotThrow(()=>generation.validateSiteGeneratedText(legacy,f.state,ids));assert.throws(()=>generation.validateSiteGeneratedText(legacy,f.state,ids,undefined,true),e=>e.code==='SITE_AI_INVALID_RESPONSE');
 for(const mutate of[p=>p.palette.text=p.palette.background,p=>p.pages[0].sections[0].body='Une équipe certifiée depuis 1999.',p=>p.pages[0].sections[0].body='Nous proposons un devis gratuit.',p=>p.pages[0].sections[0].cta={label:'Réserver',action:'booking'}]){const p=structuredClone(response);mutate(p);assert.throws(()=>generation.validateSiteGeneratedText(p,f.state,ids),e=>e.code==='SITE_AI_INVALID_RESPONSE');}
});

test('an explicit refinement may upgrade V1 to V2 with the same source hash media contacts and no extra operation',async()=>{
 const original=artisticProject('editorial',{media:true}),response=v2(),f=runtime(Object.fromEntries(['title','tagline','design','artDirection','palette','pages','seo'].map(key=>[key,response[key]]))),before=hash(parser.parseGeneratedSite(original));
 const result=await f.load('lib/sites/siteRefinement.ts').refineSiteProject(new Request('https://app.example.test/api/sites/refine',{method:'POST',body:JSON.stringify({project:original,instruction:'Recomposer la présentation'})}));
 assert.equal(result.artDirection.version,2);assert.equal(f.observed.canonical.sourceProjectHash,before);assert.equal(f.observed.calls,1);assert.equal(f.observed.images,1);assert.deepEqual(result.visuals,original.visuals);assert.deepEqual(result.contact,original.contact);assert.equal(hash(parser.parseGeneratedSite(original)),before);
});
test('refinement of an accepted V2 project refuses a V1 downgrade without altering its source',async()=>{
 const original=v2(),response=artisticProject('editorial',{media:false});response.seo=original.seo;
 const f=runtime(Object.fromEntries(['title','tagline','design','artDirection','palette','pages','seo'].map(key=>[key,response[key]]))),before=JSON.stringify(original);
 await assert.rejects(f.load('lib/sites/siteRefinement.ts').refineSiteProject(new Request('https://app.example.test/api/sites/refine',{method:'POST',body:JSON.stringify({project:original,instruction:'Modifier le titre'})})),e=>e.code==='SITE_AI_INVALID_RESPONSE');
 assert.equal(JSON.stringify(original),before);assert.equal(f.observed.calls,1);
});
test('real durable replay returns the accepted historical project without build conversion or credit reservation',async()=>{
 const original=artisticProject('editorial',{media:false}),before=JSON.stringify(original),accountId='30000000-0000-4000-8000-000000000003',access={accountId,actorId:accountId};
 class SiteApiError extends Error{}
 const runtime=modules({'@/lib/supabaseAdmin':{supabaseAdmin:{}},'./access':{SiteApiError},'./creationAccess':{requireSiteCreationAccess:async()=>access},'./siteGenerationJournal':{beginSiteGenerationJournal:async()=>({execution:null,blockedByOther:false,snapshot:{status:'completed',draft:{project:original},recovery:{dnaRevision:'a'.repeat(64)}}})},'./siteGenerationJournalCredits':{reserveSiteGenerationCredits:()=>assert.fail('replay never reserves credits'),operateSiteGenerationCredits:()=>assert.fail('replay never changes credits')}});
 const result=await runtime('lib/sites/siteGenerationExecution.ts').runDurableSiteGeneration({request:new Request('https://app.example.test/api/sites/generate'),access,recovery:{},canonical:{},assertCurrent:()=>assert.fail('replay does not recreate a generation'),build:()=>assert.fail('accepted result must not be composed again')});
 assert.equal(result.project,original);assert.equal(JSON.stringify(result.project),before);assert.equal(result.project.artDirection.version,1);assert.equal(result.persisted,true);
});

test('refinement removes a former territory when it is cleared from the authoritative ADN',async()=>{
 const original=v2();original.serviceAreas=['Lyon'];
 const response=Object.fromEntries(['title','tagline','design','artDirection','palette','pages','seo'].map(key=>[key,original[key]]));
 for(const areas of [[],['Nantes']]){
  const f=runtime(response);f.state.questionnaire.fields.serviceAreas.value=areas;
  const result=await f.load('lib/sites/siteRefinement.ts').refineSiteProject(new Request('https://app.example.test/api/sites/refine',{method:'POST',body:JSON.stringify({project:original,instruction:'Recomposer la présentation'})}));
  assert.deepEqual(result.serviceAreas,areas);assert.deepEqual(original.serviceAreas,['Lyon']);
  const map=f.load('lib/sites/siteAreaPresentation.ts').renderSiteAreaMap(result);
  assert.ok(!map.includes('Lyon'));if(!areas.length)assert.equal(map,'');else assert.match(map,/Nantes/);
  assert.equal(f.observed.calls,1);
 }
});
