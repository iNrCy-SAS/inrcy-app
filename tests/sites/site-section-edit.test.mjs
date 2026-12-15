import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './static-renderer.fixture.mjs';
import {artisticProject} from './art-direction.fixture.mjs';
import {compositionV2} from './composition-v2.fixture.mjs';
import {STATE} from './generation-pipeline.fixture.mjs';

const load=modules();
const {editSiteSection:edit}=load('lib/sites/siteSectionEdit.ts');
const {parseGeneratedSite}=load('lib/sites/generatedProject.ts');
const {siteCompositionIssues}=load('lib/sites/siteCompositionQuality.ts');
const target=sectionIndex=>({pageId:'home',sectionIndex});
const content={title:'Votre jardin',body:'Présentez votre espace et vos priorités pour un premier échange.'};
function source(version=2) {
  const project=artisticProject();
  if(version===2)return compositionV2(project);
  if(version===0)delete project.artDirection;
  return project;
}

test('moving an editorial section keeps presentation and layout, density and media in lockstep; inverse restores every original byte',()=>{
  const p=source(),plan=p.artDirection.sections[0];
  p.pages[0].sections[1].presentation={headingAlign:'right',headingColor:'#334455'};
  plan.density[1]='detailed';plan.media[2]='gallery';
  const original=JSON.stringify(p);
  const moved=edit(p,target(1),'down');
  assert.ok(parseGeneratedSite(moved));
  assert.equal(moved.pages[0].sections[2],p.pages[0].sections[1]);
  assert.equal(moved.pages[0].sections[1],p.pages[0].sections[2]);
  assert.equal(moved.pages[1],p.pages[1]);
  assert.equal(moved.artDirection.sections[1],p.artDirection.sections[1]);
  for (const key of ['layouts','density','media']) {
    const [a,b,c,d]=plan[key];
    assert.deepEqual(moved.artDirection.sections[0][key],[a,c,b,d]);
  }
  assert.equal(JSON.stringify(p),original);
  assert.equal(JSON.stringify(edit(moved,target(2),'up')),original);
  assert.equal(JSON.stringify(edit(p,target(2),'up')),JSON.stringify(moved));
});

test('adding and removing a section round-trips historical, V1 and V2 projects, without installing defaults',()=>{
  for(const version of [0,1,2]) {
    const p=source(version),before=JSON.stringify(p);
    for (const index of [0,1,3]) {
      const added=edit(p,target(index),content);
      assert.ok(parseGeneratedSite(added));
      const section=added.pages[0].sections[index+1];
      assert.deepEqual(section,{...content,type:'story',cta:null,items:[]});
      if(version)assert.equal(added.artDirection.sections[0].layouts[index+1],'statement');
      if(version===2) {
        assert.equal(added.artDirection.sections[0].density[index+1],'balanced');
        assert.equal(added.artDirection.sections[0].media[index+1],'none');
      }
      assert.equal(JSON.stringify(edit(added,target(index+1),'remove')),before);
      assert.equal(JSON.stringify(p),before);
    }
    const reduced=edit(p,target(1),'remove');
    assert.ok(parseGeneratedSite(reduced));
    const minimum=version===2?edit(reduced,target(1),'remove'):reduced;
    assert.equal(minimum.pages[0].sections.length,version===2?2:3);
    assert.equal(edit(minimum,target(1),'remove'),null);
  }
});

test('manual insertions enforce six sections and apply the correct density at the editorial limits',()=>{
  const p=source();
  for(const length of [650,651,1200]){
    const next=edit(p,target(0),{...content,body:'a'.repeat(length)});
    assert.equal(next.artDirection.sections[0].density[1],length<=650?'balanced':'detailed');
    assert.ok(!siteCompositionIssues(next).includes('density_overflow'));
  }
  const six=edit(edit(p,target(1),content),target(2),content);
  assert.equal(six.pages[0].sections.length,6);
  assert.equal(edit(six,target(1),content),null);
  for (const invalid of [null,'other',{}, {...content,body:''},{...content,title:'\u0000'},{...content,body:'a'.repeat(1201)},{...content,title:'a'.repeat(121)}])
    assert.equal(edit(p,target(1),invalid),null);
});

test('hero and contact stay anchored and stale targets or broken layout tracks cannot be edited',()=>{
  const p=source();p.pages[0].sections[3].type='contact';
  for(const fixed of [0,3])for(const action of ['remove','up','down'])assert.equal(edit(p,target(fixed),action),null);
  assert.equal(edit(p,target(1),'up'),null);assert.equal(edit(p,target(2),'down'),null);
  for(const invalid of [{...target(1),pageId:'unknown'},target(-1),target(1.5),target(4)])assert.equal(edit(p,invalid,content),null);
  for(const key of ['layouts','density','media']){
    const broken=structuredClone(p);broken.artDirection.sections[0][key].pop();
    assert.equal(edit(broken,target(1),content),null);
  }
});

test('refinement endpoint retains the new layout tracks, binds the selected block to the journal and rejects a seventh section before charging',async()=>{
  class SiteApiError extends Error{constructor(code){super(code);this.code=code;}}
  const project=parseGeneratedSite(source()),blockTarget={...target(1),part:'auto'},instruction='Ajoute un bloc sur le conseil.';
  const state=structuredClone(STATE);
  Object.assign(state.questionnaire.fields,{publicEmail:{value:null},publicPhone:{value:null}});
  let charges=0,calls=0;
  const fixture=modules({
    './access':{SiteApiError,requireSiteMutation:async()=>null,readSiteBody:r=>r.json()},
    './creationAccess':{requireSiteCreationAccess:async()=>({accountId:'synthetic'})},
    './siteCreationProject':{parseSiteCreationProjectRequest:()=>({revision:'a'.repeat(64),answers:{}}),readSiteCreationGenerationContext:async()=>({state})},
    './siteAccountBase':{assertSiteBaseProject:async()=>{}},
    './siteGenerationExecution':{runDurableSiteGeneration:async options=>{
      assert.deepEqual(options.canonical.blockTarget,blockTarget);
      assert.equal(options.canonical.instruction,instruction);
      await options.authorizeBeforeDebit({},true);charges++;
      return options.build(async()=>{calls++;},{pipelineIdentity:()=>({})});
    }},
    './siteGenerationMultimodel':{selectedSeoPage:()=>null,generateSiteWithModels:async options=>{
      await options.beforeCall();
      const {siteBlockInsertion}=fixture('lib/sites/siteBlockRefinement.ts');
      return siteBlockInsertion(options.source,options.blockTarget,options.instruction).apply(content,options.validateFragments);
    }},
    './siteGenerationPipelineStore':{createSitePipelineStore:()=>({})},
    './siteBrandIdentity':{loadSiteBrandIdentity:async()=>({version:1,colors:[],hasLogo:false,logoVersion:null})},
    './siteImages':{assertSiteProjectImages:async()=>{}},
  });
  const refine=project=>fixture('lib/sites/siteRefinement.ts').refineSiteProject(new Request('https://app.example.test/api/sites/refine',
    {method:'POST',body:JSON.stringify({project,instruction,blockTarget})}));
  const result=await refine(project);
  assert.deepEqual(result,parseGeneratedSite(edit(project,blockTarget,content)));
  const six=edit(result,blockTarget,{...content,body:'Une autre rubrique.'});
  await assert.rejects(refine(six),error=>error.code==='SITE_REFINEMENT_MODE_REQUIRED');
  assert.equal(charges,1);assert.equal(calls,1);
});
