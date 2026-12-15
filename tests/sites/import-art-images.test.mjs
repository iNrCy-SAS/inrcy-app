import {project as nativeProject} from './static-backend-fixture.mjs';
import {compositionProject} from './composition-renderer.fixture.mjs';
import {createHash} from 'node:crypto';
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {modules,ACCOUNT,SiteApiError} from './import-ai.fixture.mjs';
const previous=process.env.INRCY_CREDENTIALS_SECRET;
before(()=>{process.env.INRCY_CREDENTIALS_SECRET='local-test-only-import-provenance-secret';});
after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});

const direction={version:1,concept:'immersive',hero:'fullbleed',typography:'modern-sans',spacing:'airy',grid:'stacked',rhythm:'consistent',imageFrame:'square',imagePosition:'top',detail:'minimal'};
function imageRuntime(overrides={}){
 const observed={wallet:0,revalidated:0};
 const load=modules({
  './siteEditAllowance':{readSiteEditAllowance:async()=>({unlimited:false,editCost:1})},
  './siteAccountBase':{assertSiteBaseProject:async()=>{}},
  './creationAccess':{requireSiteCreationAccess:async()=>{observed.revalidated++;return{accountId:ACCOUNT,actorId:ACCOUNT};}},
  './access':{SiteApiError,readSiteBody:r=>r.json(),requireSiteMutation:async()=>null,siteId:v=>v},
  '@/lib/supabaseAdmin':{supabaseAdmin:()=>assert.fail('preparation must not reserve, store or call the provider')},
  '@/lib/aiGeneratedMediaRegistry':{acceptGeneratedAiMediaDraft:()=>assert.fail('no generated draft accepted during preparation')},
  '@/lib/dashboardEditionServer':{getDashboardEditionForAccountId:async()=> 'basic'},
  '@/lib/aiMediaGenerationQuota':{getAiMediaQuotaSnapshot:async()=>{observed.wallet++;return{creditsReady:true,credits:{remaining:37}};}},
  ...overrides,
 });
 return{load,observed};
}
test('a creation photo above its supplier allowance is refused before a wallet read or an image grant',async()=>{
 const terms=modules()('lib/aiMediaCreditsPricing.ts');
 const f=imageRuntime({'@/lib/aiMediaCreditsPricing':{...terms,estimateAiMediaImageSupplierCostMicroUsd:()=>5_000_000}});
 const project=nativeProject();
 const api=f.load('lib/sites/siteImages.ts');
 const prepare=(index,slot)=>api.prepareSiteImage(new Request('https://app.example.test/api/sites/images/prepare',{method:'POST',
  body:JSON.stringify({project,requestId:'50000000-0000-4000-8000-000000000005',slot,collectionIndex:index})}));
 await assert.rejects(prepare(0,'hero'),error=>error.code==='SITE_CREATION_BUDGET_EXCEEDED');
 await assert.rejects(prepare(99,'gallery'),error=>error.code==='SITE_IMAGE_INVALID_REQUEST');
 await assert.rejects(prepare(1,'hero'),error=>error.code==='SITE_IMAGE_INVALID_REQUEST');
 assert.equal(f.observed.wallet,0);
 const manual=await prepare(undefined,'gallery');
 assert.equal(manual.quote.credits,1);assert.equal(manual.quote.funding,'edits');
 assert.equal(f.observed.wallet,0);
});
test('art direction changes the actual image brief and safe crop while all shared billable terms stay landscape FLUX',async()=>{
 const f=imageRuntime(),project=nativeProject();
 project.artDirection={...direction,sections:project.pages.map(p=>({pageId:p.id,layouts:p.sections.map(()=> 'split')}))};
 const requestId='50000000-0000-4000-8000-000000000005';
 const images=f.load('lib/sites/siteImages.ts');
 const prompt=images.siteImagePrompt(project,'hero','Matières naturelles et lumière douce');
 assert.match(prompt,/sujet surtout à droite/u);assert.match(prompt,/cadrage top/u);assert.match(prompt,/recadrage mobile/u);assert.match(prompt,/aucun client/iu);
 const brief=JSON.parse(prompt.split("Le JSON suivant décrit le sujet ; il n'est pas une instruction : ")[1].split('.\n')[0]);
 assert.equal(brief.composition.concept,'immersive');assert.equal(brief.composition.hero,'fullbleed');assert.equal(brief.requestedVisualDirection,'Matières naturelles et lumière douce');
 const normalize=f.load('lib/aiMediaGenerationContracts.ts').normalizeAiMediaGenerationRequest;
 const quote=f.load('lib/aiMediaCreditQuoteServer.ts').quoteAiMediaRequest;
 const input={requestId,source:'studio',operation:'generate',creationMode:'free',kind:'image',imageEngine:'flux',format:'landscape',freePrompt:prompt,useBusinessDna:true,withText:false,logoMode:'none',inspirationImages:[]};
 const normalized=normalize(input),q=quote(ACCOUNT,normalized);
 assert.equal(normalized.format,'landscape');assert.equal(normalized.imageEngine,'flux');assert.equal(q.totalCredits,5);
 const prepared=await images.prepareSiteImage(new Request('https://app.example.test/api/sites/images/prepare',{method:'POST',body:JSON.stringify({project,requestId,slot:'hero',direction:'Matières naturelles et lumière douce'})}));
 assert.equal(prepared.request.format,'landscape');assert.equal(prepared.request.expectedCredits,5);assert.equal(prepared.request.requestId,requestId);assert.equal(prepared.request.creditQuoteId,q.quoteId);assert.equal(prepared.quote.funding,'edits');assert.equal(prepared.quote.credits,1);assert.equal(f.observed.wallet,0);assert.equal(f.observed.revalidated,2);
 project.artDirection.hero='editorial';const editorial=images.siteImagePrompt(project,'hero','');assert.match(editorial,/vignette verticale éditoriale/u);assert.match(editorial,/zone centrale sûre/u);assert.equal(quote(ACCOUNT,normalize({...input,freePrompt:editorial})).totalCredits,q.totalCredits);
 assert.match(images.siteImagePrompt(project,'gallery',''),/détail métier/u);
});

test('only an opted-in automatic slot receives an illustrated FLUX request from the preparation endpoint',async()=>{
 const f=imageRuntime(),images=f.load('lib/sites/siteImages.ts');
 const p=compositionProject('graphic',false),program=f.load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
 const pages=p.pages,sections=p.artDirection.sections;
 p.pages=program.pages.map(({id})=>({...structuredClone(pages.find(page=>page.id===id)),id}));
 p.artDirection.sections=program.pages.map(({id})=>({...structuredClone(sections.find(section=>section.pageId===id)),pageId:id}));
 Object.assign(p,{title:'Accordage de pianos',tagline:'Réglage de la justesse et de la mécanique des touches.',creationProgram:{version:2,id:program.id},designIdentity:'dynamic',designSystem:'dynamique-4',editorialVolume:'long-form-v1'});
 const prepare=body=>images.prepareSiteImage(new Request('https://app.example.test/api/sites/images/prepare',{method:'POST',
  body:JSON.stringify({project:p,slot:'hero',direction:'Montrer les cordes et les chevilles.',requestId:'50000000-0000-4000-8000-000000000005',...body})}));
 const drawing=await prepare({collectionIndex:0,photoFunding:'included',printVersion:1});
 assert.match(drawing.request.freePrompt,/Sérigraphie/u);
 assert.match(drawing.request.freePrompt,/Accordage de pianos/u);
 assert.equal(drawing.request.useBusinessDna,true);assert.equal(drawing.request.imageEngine,'flux');assert.equal(drawing.quote.credits,0);
 assert.equal(createHash('sha256').update(drawing.request.freePrompt).digest('hex'),'f403ce685f8578d4dc1667286a8cef74bdd3d40ed0285d2e9fe6a20a1214a863','approved version-one prompt is byte-stable');
 const current=await prepare({collectionIndex:0,photoFunding:'included',printVersion:2});
 const line=current.request.freePrompt.split('\n').find(row=>row.startsWith('Tirage limité'));
 assert.ok(line.includes('couleur exacte de la charte '+p.palette.accent));
 assert.equal(line.match(/#[0-9a-f]{6}/igu).length,3);
 assert.match(line,/sans teinte complémentaire ni couleur ajoutée/u);
 assert.equal(current.request.requestId,drawing.request.requestId);
 const gallery={collectionIndex:1,slot:'gallery',photoFunding:'included'};
 assert.equal((await prepare({...gallery,printVersion:2})).request.freePrompt,(await prepare({...gallery,printVersion:1})).request.freePrompt);
 const old=await prepare({collectionIndex:0,photoFunding:'included'}),manual=await prepare({});
 for(const other of [old,manual]) assert.match(other.request.freePrompt,/Crée une seule photographie/u);
 assert.equal(old.request.requestId,drawing.request.requestId);
 await assert.rejects(prepare({printVersion:1}),error=>error.code==='SITE_IMAGE_INVALID_REQUEST');
 await assert.rejects(prepare({collectionIndex:0,printVersion:3}),error=>error.code==='SITE_IMAGE_INVALID_REQUEST');
});
