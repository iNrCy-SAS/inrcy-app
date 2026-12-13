import test from 'node:test';
import assert from 'node:assert/strict';
import { modules, ACCOUNT } from './static-renderer.fixture.mjs';
import { compositionProject } from './composition-renderer.fixture.mjs';

const load=modules(),parser=load('lib/sites/generatedProject.ts').parseGeneratedSite;
const presentation=load('lib/sites/siteStaticPresentation.ts');
const area=load('lib/sites/siteAreaPresentation.ts');
function image(index,account=ACCOUNT){const id='40000000-0000-4000-8000-'+String(index).padStart(12,'0');return{id,url:'https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/'+account+'/site-assets/'+id+'.webp',alt:'Illustration métier '+index,width:1536,height:864,source:'ai'};}
function collection(count=8){const p=compositionProject('graphic',false),ids=['home','services','service2','service3','area','about','faq','contact'].slice(0,count-1).concat('contact');
 p.pages=ids.map((id,index)=>({...structuredClone(p.pages[index%p.pages.length]),id,title:'Page '+id,navLabel:id}));
 const seed=p.artDirection.sections[1];p.artDirection.sections=p.pages.map(page=>({...structuredClone(seed),pageId:page.id,opening:page.id==='home'?'lead':'compact',layouts:page.sections.map(()=> 'split'),density:page.sections.map(()=> 'balanced'),media:page.sections.map(()=> 'none')}));
 const images=Array.from({length:4*count-2},(_,i)=>image(i+1));p.visuals={hero:images[0],gallery:images.slice(1),logo:{...image(99),source:'upload'}};return p;}

test('a complete eight-page photo collection assigns30different assets across3–4perpage, excluding the official logo',()=>{
 const p=collection(),seen=[];assert.ok(parser(p));
 for(const [index,page]of p.pages.entries()){const c=presentation.resolveStaticSiteComposition(p,page.id),images=[c.heroImage,...c.sections.flatMap(section=>section.images)].filter(Boolean);
  assert.equal(images.length,index<6?4:3);assert.equal(new Set(images.map(image=>image.id)).size,images.length);assert.ok(images.every(image=>image.id!==p.visuals.logo.id));seen.push(...images.map(image=>image.id));
 }
 assert.equal(seen.length,30);assert.equal(new Set(seen).size,30,'no duplicate photographs across complete page groups');
});

test('new logo and area facts remain optional and retain strict image ownership and raster rules',()=>{
 const p=collection(),parsed=parser(p);assert.deepEqual(parsed.visuals.logo,p.visuals.logo);assert.ok(!('serviceAreas'in parsed));
 for(const mutate of[p=>p.visuals.logo.source='ai',p=>p.visuals.logo.url='https://example.test/logo.svg',p=>p.visuals.logo=image(98,'90000000-0000-4000-8000-000000000009'),p=>p.visuals.logo=p.visuals.hero]){const value=structuredClone(p);mutate(value);assert.equal(parser(value),null);}
 for(const value of[['<script>alert(1)</script>'],Array(13).fill('Paris'),['a'.repeat(161)],['']])assert.equal(parser({...p,serviceAreas:value}),null);
 const legacy=compositionProject('editorial',false);assert.ok(!('logo'in(parser(legacy).visuals??{})));assert.ok(!('serviceAreas'in parser(legacy)));
});

test('map searches use only explicit public areas, encode query text and never infer an address',()=>{
 const p=collection();assert.equal(area.renderSiteAreaMap(p),'');p.serviceAreas=['Lyon & alentours','Rhône-Alpes'];
 const html=area.renderSiteAreaMap(parser(p));assert.match(html,/Lyon &amp; alentours/);assert.match(html,/q=Lyon%20%26%20alentours/);assert.match(html,/output=embed/);assert.equal((html.match(/<iframe/g)??[]).length,2);
 assert.match(html,/loading="lazy"/);assert.match(html,/referrerpolicy="no-referrer"/);assert.ok(!html.includes(p.contact.email));assert.ok(!/latitude|longitude|API_KEY|api_key/.test(html));
 p.serviceAreas=['Paris &output=javascript:alert(1)'];assert.ok(!area.renderSiteAreaMap(p).includes('q=Paris &output='));
});

test('designed systems draw declared areas locally and show no third-party map notices',()=>{
 const project={...collection(), designSystem:'dynamique-8',language:'fr',pages:[{id:'area'}],serviceAreas:['Lyon & alentours','Rhône-Alpes']};
 const html=area.renderSiteAreaMap(project);
 assert.match(html,/<svg /);assert.match(html,/Lyon &amp; alentours/);assert.match(html,/Rhône-Alpes/);assert.doesNotMatch(html,/iframe|google|latitude|longitude/i);
 assert.match(area.renderSiteAreaMap({...project,serviceAreas:['France entière']}),/France entière/);
 assert.notEqual(html.match(/<svg[\s\S]*?<\/svg>/u)[0],area.renderSiteAreaMap({...project,serviceAreas:['France entière']}).match(/<svg[\s\S]*?<\/svg>/u)[0]);
 assert.equal(area.renderSiteAreaMap({...project,serviceAreas:[]}),"");
});
test('nationwide coverage searches for France while preserving the original label and other place names',()=>{
 const project=collection();
 for(const [label,query] of [
  ['France entière','France'],
  ['Toute la France','France'],
  ['FRANCE ENTIERE','France'],
  ['France entie\u0300re','France'],
  ['Lyon','Lyon'],
  ['France métropolitaine','France métropolitaine'],
  ['France entière hors Corse','France entière hors Corse'],
  ['Paris &q=Rome#centre "nord"','Paris &q=Rome#centre "nord"'],
 ]){
  const html=area.renderSiteAreaMap({...project,serviceAreas:[label]});
  const visible=label.replaceAll('&','&amp;').replaceAll('"','&quot;');
  const url='https://www.google.com/maps?q='+encodeURIComponent(query);
  assert.ok(html.includes('</span>'+visible+'<span'),label);
  assert.ok(html.includes('title="'+visible+' — Google Maps"'),label);
  assert.ok(html.includes('<iframe src="'+url+'&amp;output=embed"'),label);
  assert.ok(html.includes('<a href="'+url+'"'),label);
 }
});
test('only explicit French administrative areas receive the correct licensed vector geometry, including overseas',()=>{
  const project={...collection(),designSystem:'luxe-8'};
  project.serviceAreas=["Île-de-France","Finistère (29)","Département de la Réunion","Région de Bretagne","Vienne","Brest (29)","Autour de Lyon"];
  const html=area.renderSiteAreaMap(project);
  const geography=[...html.matchAll(/data-territory-kind="([^"]+)" data-territory-code="([^"]+)"/g)].map(m=>m.slice(1));
  assert.deepEqual(geography,[['region','11'],['department','29'],['department','974'],['region','53']]);
  assert.match(html,/IGN ADMIN EXPRESS COG 2018/);
  assert.match(html,/Licence Ouverte/);
  for (const label of project.serviceAreas) assert.ok(html.includes('<li>'+label+'</li>'));
  assert.match(html,/Illustration schématique/);
  const single=label=>area.renderSiteAreaMap({...project,serviceAreas:[label]});
  assert.match(single('Département de la Vienne'),/data-territory-code="86"/);
  assert.match(single('Région 94'),/data-territory-kind="region" data-territory-code="94"/);
  assert.match(single('Département 2A'),/data-territory-code="2A"/);
  assert.doesNotMatch(single('Commune de Bretagne'),/data-territory-code/);
  assert.doesNotMatch(single('Finistère (75)'),/data-territory-code/);
  assert.doesNotMatch(single('Nord de la France'),/data-territory-code/);
  assert.doesNotMatch(single('Lyon & ses alentours'),/data-territory-code|iframe/);
  assert.doesNotMatch(single('Région Bretagne'),/Illustration schématique/);
  assert.notEqual(single('Finistère').match(/<path d="(M[\d ]+Z[^"]*)"/)?.[1],single('Corse').match(/<path d="(M[\d ]+Z[^"]*)"/)?.[1]);
});
