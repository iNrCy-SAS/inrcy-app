import test from 'node:test';
import assert from 'node:assert/strict';
import { compositionProject, modules } from './composition-renderer.fixture.mjs';
const load=modules();
const { parseGeneratedSite }=load('lib/sites/generatedProject.ts');
const { canonicalSiteGenerationInput }=load('lib/sites/siteGenerationJournalContracts.ts');
const { resolveStaticSiteComposition }=load('lib/sites/siteStaticPresentation.ts');
const { renderStaticSiteBody }=load('lib/sites/siteStaticRenderer.ts');
test('target and part participate in durable input identity without changing historical replay',()=>{
  const input={operation:'refine',accountId:'30000000-0000-4000-8000-000000000003',sourceProjectHash:'a'.repeat(64),dnaRevision:'b'.repeat(64),instruction:'Raccourcis le texte',preferences:{}};
  const historical=canonicalSiteGenerationInput(input);
  assert.equal(canonicalSiteGenerationInput({...input,blockTarget:undefined}),historical);
  assert.ok(!historical.includes('blockTarget'));
  const target={pageId:'home',sectionIndex:1,part:'text'}, canonical=canonicalSiteGenerationInput({...input,blockTarget:target});
  for(const blockTarget of [{...target,sectionIndex:2},{...target,part:'auto'},{...target,pageId:'services'}]) assert.notEqual(canonicalSiteGenerationInput({...input,blockTarget}),canonical);
  for(const blockTarget of [{...target,sectionIndex:-1},{...target,sectionIndex:'1'},{...target,pageId:['home']},{...target,part:['design']},{...target,pageId:'nope'},{...target,css:'body{}'}]) assert.throws(()=>canonicalSiteGenerationInput({...input,blockTarget}));
  assert.throws(()=>canonicalSiteGenerationInput({...input,operation:'generate',sourceProjectHash:null,blockTarget:target}));
});
test('shared chrome roundtrips without changing news source, article settings, or other region markup',()=>{
  const base=parseGeneratedSite(compositionProject('graphic')), newsWidget={url:'https://app.inrcy.com/embed/actus?'+new URLSearchParams({site:'10000000-0000-4000-8000-000000000001',token:'s2.'+'A'.repeat(43),source:'site_web',layout:'carousel',design:'elegant',theme:'custom',accent:'#264c44',limit:'3',frameId:'inrcy-site-news'})};
  const render=(project,id='home')=>renderStaticSiteBody({project,pageId:id,newsWidget});
  const before=render(base), p=structuredClone(base);
  p.sharedRegions={footer:{background:'#112233'}};assert.deepEqual(parseGeneratedSite(p),p);
  const footer=render(p);assert.equal(footer.split('<footer')[0],before.split('<footer')[0]);
  assert.match(footer,/<footer[^>]+--block-bg:#112233/);
  const servicePage=render(p,'services');
  p.sharedRegions.news={title:'Actualités & projets',background:'#bbedcc'};
  const news=render(p);assert.equal(render(p,'services'),servicePage);
  assert.equal(news.split('<footer')[1],footer.split('<footer')[1]);
  assert.match(news,/inrcy-site-news"[^>]+--block-bg:#bbedcc/);
  assert.match(news,/id="inrcy-site-news-title">Actualités &amp; projets<\/h2>/);
  assert.equal(news.match(/iframe id="inrcy-site-news" src="([^"]+)"/)[1],before.match(/iframe id="inrcy-site-news" src="([^"]+)"/)[1]);
  for(const invalid of [{news:{url:'https://invalid.test'}},{news:{title:'<b>News</b>'}},{footer:{background:'red'}},{feed:[]}]) assert.equal(parseGeneratedSite({...p,sharedRegions:invalid}),null);
});
test('local layout, photo and colour survive storage and render without redistributing sibling media',()=>{
  const base=parseGeneratedSite(compositionProject('graphic')), changed=structuredClone(base);
  changed.pages[0].sections[1].presentation={background:'#132856',layout:'carousel',density:'detailed',imageIds:[base.visuals.gallery[0].id,base.visuals.hero.id]};
  assert.deepEqual(parseGeneratedSite(changed),changed);
  const before=resolveStaticSiteComposition(base,'home'), after=resolveStaticSiteComposition(changed,'home');
  assert.deepEqual(after.heroImage,before.heroImage);
  assert.deepEqual(after.sections.filter(s=>s.index!==1),before.sections.filter(s=>s.index!==1));
  assert.equal(after.sections.find(s=>s.index===1).layout,'carousel');
  assert.deepEqual(after.sections.find(s=>s.index===1).images.map(x=>x.id),changed.pages[0].sections[1].presentation.imageIds);
  assert.equal(renderStaticSiteBody({project:base,pageId:'services'}),renderStaticSiteBody({project:changed,pageId:'services'}));
  const html=renderStaticSiteBody({project:changed,pageId:'home'});
  assert.equal((html.match(/data-local-surface="true"/g)||[]).length,1);
  assert.match(html,/id="inrcy-section-home-2"[^>]+data-layout="carousel"[^>]+--block-bg:#132856/);
  changed.pages[0].sections[0].presentation={heroLayout:'stacked',imageIds:[],background:'#001122'};
  const hero=resolveStaticSiteComposition(changed,'home');
  assert.equal(hero.heroImage,null);assert.deepEqual(hero.sections,after.sections);
  assert.match(renderStaticSiteBody({project:changed,pageId:'home'}),/data-hero-layout="stacked"/);
  for(const value of [{background:'url(https://example.test)'},{layout:'<script>'},{imageIds:['https://example.test/photo']},{outOfScope:true}]){
    changed.pages[0].sections[1].presentation=value; assert.equal(parseGeneratedSite(changed),null);
  }
});
