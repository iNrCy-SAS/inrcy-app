import test from 'node:test';
import assert from 'node:assert/strict';
import {action,ACCOUNT,REVISION,modules} from './page-selection.fixture.mjs';
import {compositionProject} from './composition-renderer.fixture.mjs';

test('legacy text patches have no style field and keep the original public renderer',()=>{
 const blockLoad=modules({'./access':{SiteApiError:class extends Error{}}});
 const blockEdit=blockLoad('lib/sites/siteBlockRefinement.ts').siteBlockRefinement;
 const source=site(4);delete source.creationProgram;delete source.designIdentity;delete source.sharedRegions;
 const {typography,spacing,grid,rhythm,imageFrame,imagePosition,detail,concept}=source.artDirection;
 source.artDirection={version:1,concept,hero:'split',typography,spacing,grid,rhythm,imageFrame,imagePosition,detail,sections:source.pages.map(p=>({pageId:p.id,layouts:p.sections.map(()=>'split')}))};
 const target={pageId:'home',sectionIndex:0,part:'text'},before=structuredClone(source.pages);
 const patch=blockEdit(source,target),fields=patch.schema.properties.changes.items.anyOf.map(f=>f.properties.field.enum[0]);
 assert.deepEqual(fields.filter(field=>!['title','body','items','ctaLabel'].includes(field)),[]);
 const edited=patch.apply({changes:[{field:'title',value:'Un nouveau titre'}]},()=>{});
 assert.equal(edited.title,'Un nouveau titre');assert.equal(edited.presentation,undefined);
 assert.deepEqual(source.pages,before);assert.equal(source.artDirection.version,1);
 assert.throws(()=>blockEdit(source,{...target,part:'design'}));assert.throws(()=>blockEdit(source,{...target,part:'images'}));
});

const load=modules(), programs=load('lib/sites/siteCreationPrograms.ts'), planning=load('lib/sites/sitePagePlanning.ts');
const {canonicalSiteGenerationInput,normalizeSiteProjectRedesign}=load('lib/sites/siteGenerationJournalContracts.ts');
const {mergeSiteProjectRevision,siteRevisionPages}=load('lib/sites/siteProjectRedesign.ts');
const {parseGeneratedSite}=load('lib/sites/generatedProject.ts');
const drafts=load('app/dashboard/sites/siteQuickCreateDraft.ts');

function site(count,identity='authentic') {
 const recipe=programs.siteCreationProgram(count,2),project=compositionProject('graphic',true);
 project.creationProgram={version:2,id:recipe.id};project.designIdentity=identity;
 project.pages=recipe.pages.map(page=>({id:page.id,title:'Page '+page.id,navLabel:'Voir '+page.id,
  sections:page.blocks.map((block,i)=>({type:block.type,title:'Titre '+i,body:'Description du métier '+page.id,items:[],cta:null}))}));
 project.artDirection.sections=recipe.pages.map(page=>({pageId:page.id,opening:page.opening,layouts:page.blocks.map(b=>b.layout),density:page.blocks.map(b=>b.density),media:page.blocks.map(b=>b.media)}));
 project.seo={pages:project.pages.map(page=>({id:page.id,title:'Titre '+page.id,description:'Description du métier '+page.id}))};
 const normalized=parseGeneratedSite(project);assert.ok(normalized);return normalized;
}

test('the three new programs and the six archived programs retain their versioned page order',()=>{
 for(const size of [3,4,5,6,7,8]){
  const old=programs.siteCreationProgram(size,1);assert.deepEqual(old.pages.map(p=>p.id),planning.planSitePagesForCount(size).pageIds);
  const recipe=programs.siteCreationProgram(size,2),plan=planning.planNewSitePages(size);
  if(size%2){assert.equal(recipe,null);assert.equal(plan,null);continue;}
  assert.deepEqual(recipe.pages.map(p=>p.id),plan.pageIds);
  assert.deepEqual(programs.parseSiteProgramReference({version:2,id:recipe.id},plan.pageIds),{version:2,id:recipe.id});
 }
});
test('extending to 6 and 8 retains every approved block, SEO, assigned photo, brand and region',()=>{
 for(const [from,to] of [[4,6],[4,8],[6,8]]){
  const source=site(from),candidate=site(to,'dynamic');
  const first=source.pages[0].sections[0];
  first.presentation={background:'#442200',heroLayout:'stacked'};
  source.sharedRegions={news:{title:'Journal de l’atelier'}};
  source.artDirection.headerBackground='#426359';
  source.pages[0].title='Mon accueil';source.seo.pages[0].title='Mon titre SEO';
  const revision={mode:'extend',pageCount:to,designIdentity:'dynamic'};
  const merged=parseGeneratedSite(mergeSiteProjectRevision(source,revision,candidate));
  assert.ok(merged);assert.equal(merged.id,source.id);assert.equal(merged.designIdentity,source.designIdentity);
  for(const origin of source.pages){
   assert.deepEqual(merged.pages.find(page=>page.id===origin.id),origin);
   assert.deepEqual(merged.artDirection.sections.find(p=>p.pageId===origin.id),source.artDirection.sections.find(p=>p.pageId===origin.id));
   assert.deepEqual(merged.seo.pages.find(p=>p.id===origin.id),source.seo.pages.find(p=>p.id===origin.id));
  }
  for(const field of ['tagline','contact','visuals','video','palette','sharedRegions'])assert.deepEqual(merged[field],source[field]);
  assert.equal(merged.artDirection.headerBackground,'#426359');assert.equal(merged.pages.length,to);
 }
});
test('an extension retains a nonstandard historic role, while an explicit redesign installs the entire new recipe on the existing site',()=>{
 const source=site(4);source.pages[2].id='approach';source.artDirection.sections[2].pageId='approach';source.seo.pages[2].id='approach';
 delete source.creationProgram;delete source.designIdentity;assert.ok(parseGeneratedSite(source));
 const small={mode:'extend',pageCount:4,designIdentity:'dynamic'};
 assert.equal(siteRevisionPages(source,small),null);
 const extended=parseGeneratedSite(mergeSiteProjectRevision(source,{...small,pageCount:6},site(6)));
 assert.deepEqual(extended.pages.find(p=>p.id==='approach'),source.pages[2]);assert.equal(extended.pages.length,6);
 const candidate=site(8,'dynamic');candidate.title='Nouvelle rédaction';candidate.palette.accent='#755533';
 const rebuilt=parseGeneratedSite(mergeSiteProjectRevision(source,{...small,mode:'rebuild',pageCount:8},candidate));
 assert.equal(rebuilt.title,candidate.title);assert.equal(rebuilt.designIdentity,'dynamic');
 assert.deepEqual(rebuilt.pages,candidate.pages);assert.equal(rebuilt.palette.accent,source.palette.accent);
 for(const key of ['id','contact','visuals','video'])assert.deepEqual(rebuilt[key],source[key]);
});
test('a long-form upgrade keeps the existing site and short approved pages, including a historical approach, while accepting the full new offer',()=>{
 const legacy=site(4);legacy.pages[2].id='approach';legacy.artDirection.sections[2].pageId='approach';legacy.seo.pages[2].id='approach';
 delete legacy.creationProgram;delete legacy.designIdentity;delete legacy.designSystem;
 const candidate=site(6,'dynamic');candidate.editorialVolume='long-form-v1';
 const offer=candidate.pages.find(page=>page.id==='service2');
 offer.sections[0].body='Préparer les priorités de chaque espace. '.repeat(50).trim();
 const extend={mode:'extend',pageCount:6,designIdentity:'dynamic'};
 const merged=parseGeneratedSite(mergeSiteProjectRevision(legacy,extend,candidate));
 assert.ok(merged);assert.equal(merged.id,legacy.id);assert.equal(merged.designSystem,undefined);
 assert.equal(merged.editorialVolume,'long-form-v1');
 for(const p of legacy.pages)assert.deepEqual(merged.pages.find(page=>page.id===p.id),p);
 assert.equal(merged.pages.find(page=>page.id==='service2').sections[0].body,offer.sections[0].body);
 assert.equal(parseGeneratedSite(mergeSiteProjectRevision(legacy,{...extend,mode:'rebuild'},candidate)).editorialVolume,'long-form-v1');
 delete candidate.editorialVolume;
 assert.equal(parseGeneratedSite(mergeSiteProjectRevision(legacy,extend,candidate)),null);
});
test('extending retains the original cover; only a newly signed dynamic rebuild can install it',()=>{
 const legacy=site(4,'dynamic'),immersive={...legacy,coverStyle:'immersive'},generated=site(6,'dynamic');
 const extend={mode:'extend',pageCount:6,designIdentity:'dynamic'};
 assert.equal(parseGeneratedSite(mergeSiteProjectRevision(legacy,extend,{...generated,coverStyle:'immersive'})).coverStyle,undefined);
 assert.equal(parseGeneratedSite(mergeSiteProjectRevision(immersive,extend,generated)).coverStyle,'immersive');
 const rebuild={...extend,mode:'rebuild'};
 assert.equal(parseGeneratedSite(mergeSiteProjectRevision(legacy,rebuild,{...generated,coverStyle:'immersive'})).coverStyle,'immersive');
 assert.equal(parseGeneratedSite(mergeSiteProjectRevision(immersive,{...rebuild,designIdentity:'luxury'},site(6,'luxury'))).coverStyle,undefined);
});
test('journal hashes bind mode, format, identity, instruction and original source; legacy requests keep their canonical form',()=>{
 const input={operation:'refine',accountId:ACCOUNT,dnaRevision:REVISION,instruction:'Mon instruction',preferences:{},sourceProjectHash:'b'.repeat(64)};
 const revision={mode:'extend',pageCount:6,designIdentity:'authentic'};
 assert.equal(JSON.parse(canonicalSiteGenerationInput(input)).redesign,undefined);
 const variants=[revision,{...revision,mode:'rebuild'},{...revision,pageCount:8},{...revision,designIdentity:'dynamic'}];
 const identities=variants.map(redesign=>canonicalSiteGenerationInput({...input,redesign}));
 assert.equal(new Set(identities).size,4);
 assert.throws(()=>normalizeSiteProjectRedesign({...revision,pageCount:5}));
 assert.throws(()=>canonicalSiteGenerationInput({...input,redesign:revision,refinementMode:'text'}));
 assert.throws(()=>canonicalSiteGenerationInput({...input,operation:'generate',sourceProjectHash:null,redesign:revision}));
});
test('opening the form peeks at the next size and never clears the approved site or pays for an operation',()=>{
 const draft={...drafts.emptySiteQuickDraft(ACCOUNT),result:{project:site(4,'luxury')}},before=structuredClone(draft);
 const trace=[],scope={draftRef:{current:draft},SITE_NEW_PAGE_COUNTS:[4,6,8],pendingDraftWork:()=>false,
  setRevision:value=>trace.push(value),setRevisionNotes:()=>{},setError:()=>{},setPreview:()=>{},setPhase:value=>trace.push(value)};
 action('editExistingSite',scope)();assert.deepEqual(trace,[{mode:'extend',pageCount:6,designIdentity:'luxury'},'revision']);
 assert.deepEqual(draft,before);scope.pendingDraftWork=()=>true;action('editExistingSite',scope)();assert.equal(trace.length,2);
});
