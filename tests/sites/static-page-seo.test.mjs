import test from 'node:test';
import assert from 'node:assert/strict';
import {compositionProject} from './composition-renderer.fixture.mjs';
import {input, modules, project as legacyProject} from './static-renderer.fixture.mjs';

const load=modules(), {buildStaticSiteBundle:build}=load('lib/sites/siteStaticBundle.ts');
const {staticSiteMetadata:meta}=load('lib/sites/siteStaticRenderer.ts');
const graph=html=>JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/u)[1])['@graph'];
const named=(html,name)=>Array.from(html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)">/gu)).filter(m=>m[1]===name).map(m=>m[2]);

function signed(media,size=4,identity='dynamic'){
  const p=compositionProject('graphic',media), recipe=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(size,2);
  p.creationProgram={version:2,id:recipe.id};p.designIdentity=identity;p.designSystem=load('lib/sites/siteDesignSystems.ts').siteDesignSystemFor(size,identity).id;
  const pages=p.pages, plans=p.artDirection.sections;
  const labels={services:'Conseil',service2:'Plans',service3:'Matières',home:'Accueil',about:'L’atelier',contact:'Contact',area:'Territoire',faq:'Vos questions'};
  p.pages=recipe.pages.map(({id})=>({...structuredClone(pages.find(page=>page.id===id)??pages[1]),id,navLabel:labels[id]}));
  p.artDirection.sections=recipe.pages.map(({id})=>({...structuredClone(plans.find(page=>page.pageId===id)??plans[1]),pageId:id}));
  return p;
}

test('native pages publish truthful, page-specific sharing cards and breadcrumbs on canonical live and preview paths',()=>{
  const project=signed(true);
  const home=project.pages[0], offer=project.pages[1], contact=project.pages.at(-1), photo=project.visuals.gallery[0];
  home.navLabel='Découvrir';
  offer.navLabel='Conseil & études';
  offer.sections[0].presentation={imageIds:[photo.id]};
  for(const section of contact.sections)section.presentation={imageIds:[]};
  for(const indexable of [true,false]){
    const baseUrl='https://atelier.example.test/fr/site/', bundle=build(input({project,baseUrl,indexable})), files=new Map(bundle.files.map(f=>[f.path,f.content]));
    const titles=new Set(), descriptions=new Set();
    for(const page of bundle.pages){
      const html=files.get(page.path), nodes=graph(html), webpage=nodes[2], breadcrumb=nodes.find(node=>node['@type']==='BreadcrumbList');
      assert.deepEqual(named(html,'og:url'),[page.url]);assert.ok(html.includes('<link rel="canonical" href="'+page.url+'">'));
      assert.deepEqual(named(html,'robots'),[indexable?'index, follow':'noindex, nofollow']);
      assert.deepEqual(named(html,'twitter:title'),named(html,'og:title'));
      assert.deepEqual(named(html,'twitter:description'),named(html,'description'));
      titles.add(webpage.name); descriptions.add(webpage.description);
      if(page.key==='home'){assert.equal(breadcrumb,undefined);assert.equal(webpage.breadcrumb,undefined);}
      else{
        assert.deepEqual(breadcrumb.itemListElement.map(item=>[item.position,item.item]),[[1,baseUrl],[2,page.url]]);
        assert.equal(breadcrumb.itemListElement[0].name,home.navLabel);
        assert.deepEqual(webpage.breadcrumb,{'@id':page.url+'#breadcrumb'});
      }
      if(page.key==='services'){
        assert.equal(breadcrumb.itemListElement[1].name,offer.navLabel);
        assert.deepEqual(named(html,'og:image'),[photo.url]);assert.deepEqual(named(html,'twitter:image'),[photo.url]);
        assert.deepEqual(named(html,'twitter:image:alt'),[photo.alt]);assert.deepEqual(named(html,'twitter:card'),['summary_large_image']);
        assert.equal(webpage.primaryImageOfPage.contentUrl,photo.url);assert.ok(html.includes('<img src="'+photo.url+'"'));
      }
      if(page.key==='contact'){
        assert.deepEqual(named(html,'og:image'),[]);assert.deepEqual(named(html,'twitter:image'),[]);
        assert.deepEqual(named(html,'twitter:card'),['summary']);assert.equal(webpage.primaryImageOfPage,undefined);
      }
      assert.doesNotMatch(JSON.stringify(nodes),/aggregateRating|reviewCount|priceRange/u);
    }
    assert.equal(titles.size,bundle.pages.length);assert.equal(descriptions.size,bundle.pages.length);
    assert.deepEqual(Array.from(files.get('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/gu),m=>m[1]),indexable?bundle.pages.map(p=>p.url):[]);
    assert.equal(files.get('robots.txt').includes('Sitemap: '+baseUrl+'sitemap.xml'),indexable);
  }
});

test('repeated or missing search text uses approved page copy and localized roles; distinct approved fields survive',()=>{
  const project=signed(false);
  project.language='en';
  project.seo={pages:project.pages.map(page=>({id:page.id,title:'Same page title',description:'The same description of the practice.'}))};
  project.pages.forEach(page=>{page.title='The practice';page.navLabel='Overview';});
  const contact=project.pages.at(-1);
  contact.sections.at(-1).body='Send the workshop a short note about the timber you have chosen.';
  project.seo.pages[1].title='Wood and joinery | Our workshop';
  project.seo.pages[1].description='Explore the workshop’s timber and joinery services.';
  assert.deepEqual(meta(project,'services'),{title:project.seo.pages[1].title,description:project.seo.pages[1].description});
  const listings=project.pages.map(p=>meta(project,p.id));
  assert.equal(new Set(listings.map(m=>m.title)).size,project.pages.length);
  assert.equal(new Set(listings.map(m=>m.description)).size,project.pages.length);
  assert.match(listings.at(-1).description,/Contact.*timber/u);
  assert.ok(listings.every(m=>Array.from(m.title).length<=70&&Array.from(m.description).length<=170));
});

test('historical editions keep their original head, sharing image and graph',()=>{
  const project=legacyProject({media:true}), bundle=build(input({project}));
  const original=load('lib/sites/siteStaticRendererV1.ts').staticSiteMetadata;
  for(const page of bundle.pages){
    const html=bundle.files.find(f=>f.path===page.path).content;
    assert.deepEqual(meta(project,page.key),original(project,page.key));assert.equal(graph(html).length,3);
    assert.deepEqual(named(html,'og:image'),[project.visuals.hero.url]);assert.doesNotMatch(html,/BreadcrumbList|twitter:card|primaryImageOfPage/u);
  }
});

test('all 54 pages of the nine signed editions expose one canonical page and one distinct search listing',()=>{
  let count=0;
  for(const size of [4,6,8])for(const identity of ['luxury','dynamic','authentic']){
    const project=signed(false,size,identity), bundle=build(input({project,indexable:true}));
    const names=new Set(), descriptions=new Set();
    for(const page of bundle.pages){
      const html=bundle.files.find(f=>f.path===page.path).content, nodes=graph(html);
      assert.equal((html.match(/<link rel="canonical"/gu)??[]).length,1);
      assert.equal(nodes[2].url,page.url);
      assert.equal(nodes.filter(n=>n['@type']==='BreadcrumbList').length,page.key==='home'?0:1);
      names.add(nodes[2].name);descriptions.add(nodes[2].description);count++;
    }
    assert.equal(names.size,size);assert.equal(descriptions.size,size);
  }
  assert.equal(count,54);
});
