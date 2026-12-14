import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {readFileSync} from 'node:fs';import path from 'node:path';
import {modules,project,input,BASE,require} from './static-renderer.fixture.mjs';
const load=modules(),{buildStaticSiteBundle}=load('lib/sites/siteStaticBundle.ts'),renderer=load('lib/sites/siteStaticRenderer.ts'),styles=load('lib/sites/siteStaticStyles.ts');
const sha=value=>createHash('sha256').update(value).digest('hex');
test('one immutable project produces deterministic real page files and a complete verifiable manifest',()=>{
 for(const count of[3,6]){const data=input({project:project({count,media:true})}),before=JSON.stringify(data),a=buildStaticSiteBundle(data),b=buildStaticSiteBundle(data);assert.deepEqual(a,b);assert.equal(JSON.stringify(data),before);
  assert.equal(a.pages.length,count);assert.equal(a.files.length,count+4);assert.equal(a.pages[0].path,'index.html');const files=new Map(a.files.map(f=>[f.path,f.content]));assert.equal(files.size,a.files.length);
  const manifest=JSON.parse(files.get('inrcy-manifest.json'));assert.equal(sha(files.get('inrcy-manifest.json')),a.manifestHash);assert.equal(manifest.projectHash,sha(JSON.stringify(renderer.staticSiteProject(data.project))));
  for(const entry of manifest.files){assert.equal(sha(files.get(entry.path)),entry.sha256);assert.equal(Buffer.byteLength(files.get(entry.path)),entry.bytes);assert.ok(entry.bytes<=262144);}
  assert.equal(manifest.files.length,a.files.length-1);assert.ok(a.files.reduce((sum,f)=>sum+Buffer.byteLength(f.content),0)<1048576);
  for(const page of a.pages){assert.ok(files.has(page.path));const html=files.get(page.path);assert.equal((html.match(/<h1>/gu)||[]).length,1);assert.ok(html.includes(`href="${page.url}"`));assert.ok(html.includes(`content="${manifest.projectHash}"`));assert.doesNotMatch(html,/wp-json|wp-content|wp-sitemap|<script(?! type="application\/ld\+json")|\bon[a-z]+=/u);}
 }});
test('staging stays noindex and unadvertised; live canonical, OpenGraph, JSON-LD and sitemap agree',()=>{
 for(const indexable of[false,true]){const data=input({indexable,project:project({media:true})}),bundle=buildStaticSiteBundle(data),files=new Map(bundle.files.map(f=>[f.path,f.content]));
  for(const page of bundle.pages){const html=files.get(page.path);assert.match(html,new RegExp(`name="robots" content="${indexable?'index, follow':'noindex, nofollow'}"`));assert.ok(html.includes(`<link rel="canonical" href="${page.url}">`));assert.ok(html.includes(`property="og:url" content="${page.url}"`));
   const graph=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/su)[1]);assert.equal(graph['@graph'][2].url,page.url);assert.equal(graph['@graph'][0].name,data.project.title);assert.equal(graph['@graph'][1].inLanguage,'fr');}
  const locations=[...files.get('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/gu)].map(m=>m[1]);assert.deepEqual(locations,indexable?bundle.pages.map(p=>p.url):[]);assert.equal(files.get('robots.txt').includes('Sitemap:'),indexable);
 }});
test('all generated text, attributes and JSON-LD are inert, including script-closing text',()=>{
 const p=project();p.title='Atelier </script><script>alert(1)</script>';p.pages[0].sections[0].body='<img src=x onerror="alert(1)"> & texte';p.contact.email='" onmouseover="alert(1)';
 const bundle=buildStaticSiteBundle(input({project:p})),html=bundle.files.find(f=>f.path==='index.html').content;
 assert.doesNotMatch(html,/<img src=x|<script>alert|\sonmouseover="alert/u);assert.match(html,/&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/u);assert.equal((html.match(/<script /gu)||[]).length,1);
 const schema=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/su)[1]);assert.equal(schema['@graph'][0].name,p.title);
 const contact=bundle.files.find(f=>f.path==='contact/index.html').content;assert.doesNotMatch(contact,/href="mailto:/u);assert.match(contact,/href="tel:\+33123456789"/u);
});
test('unsafe origins, traversal, palettes, media and publication identities are rejected before export',()=>{
 for(const baseUrl of['http://atelier.test/','https://user:pass@atelier.test/','https://atelier.test:8443/','https://atelier.test/../','https://atelier.test/%2e%2e/','https://atelier.test/?token=x','https://atelier.test/#x','https://atelier.test/\\x','//atelier.test/','javascript:alert(1)'])assert.throws(()=>buildStaticSiteBundle(input({baseUrl})),/SITE_STATIC_INVALID_URL/u,baseUrl);
 for(const override of[{siteId:'bad'},{publicationId:'bad'},{version:0},{version:1.5},{indexable:'true'}])assert.throws(()=>buildStaticSiteBundle(input(override)),/SITE_STATIC_INVALID_PUBLICATION/u);
 let p=project();p.palette.accent='red;background:url(https://evil.test)';assert.throws(()=>buildStaticSiteBundle(input({project:p})),/SITE_STATIC_INVALID_PROJECT/u);
 p=project({media:true});p.visuals.hero.url='javascript:alert(1)';assert.throws(()=>buildStaticSiteBundle(input({project:p})),/SITE_STATIC_INVALID_PROJECT/u);
 p=project({media:true});p.video.url='https://evil.test/movie.mp4';assert.throws(()=>buildStaticSiteBundle(input({project:p})),/SITE_STATIC_INVALID_PROJECT/u);
 assert.throws(()=>renderer.renderStaticSiteBody({project:project(),pageId:'home',urls:{home:'//evil.test/'}}),/SITE_STATIC_INVALID_URL/u);
});
test('existing optional fields, ten site languages, five designs and contrast keep working',()=>{
 for(const [design,tone]of Object.entries({editorial:'premium',organic:'warm',bold:'fun',precise:'direct',studio:'serious'})){const p=project({design});const html=renderer.renderStaticSiteBody({project:p,pageId:'home'});assert.match(html,new RegExp(`data-tone="${tone}"`));}
 for(const language of['fr','en','de','es','it','nl','pt','th','zh','tr']){const p=project();p.language=language;assert.ok(renderer.renderStaticSiteBody({project:p,pageId:'contact'}).includes(`lang="${language}"`));}
 const p=project();delete p.design;p.palette.background='#ffffff';p.palette.surface='#000000';p.palette.text='#ffffff';const html=renderer.renderStaticSiteBody({project:p,pageId:'home'});assert.match(html,/data-tone="warm"/u);assert.match(html,/--site-text:#000000;--site-card-text:#ffffff/u);assert.match(html,/class="inrcy-site-skip" href="#inrcy-site-main"/u);
 const bundle=buildStaticSiteBundle(input({project:p,baseUrl:'https://atelier.test/site/'}));assert.equal(bundle.pages.find(p=>p.key==='contact').url,'https://atelier.test/site/contact/');
});
test('shared styles preserve every current visual rule and mobile breakpoint',()=>{
 assert.equal(styles.SITE_STATIC_BASE_CSS,readFileSync(path.join(BASE,'app/dashboard/sites/SiteGeneratedWebsite.css'),'utf8').replaceAll('\r\n','\n'));
 assert.ok(styles.SITE_STATIC_CSS.includes('.inrcy-site-video video'));assert.doesNotMatch(styles.SITE_STATIC_CSS,/@import|url\(/u);
});
test('publication-scoped CSS URLs remain immutable across versions and reject another publication scope',()=>{
 const first=input(),second=input({publicationId:'70000000-0000-4000-8000-000000000007',version:2});
 const a=buildStaticSiteBundle(first),b=buildStaticSiteBundle(second),css=bundle=>bundle.files[0].content.match(/rel="stylesheet" href="([^"]+)"/u)[1];
 assert.notEqual(css(a),css(b));assert.ok(css(a).includes(first.publicationId));assert.ok(css(b).includes(second.publicationId));
 const assetsBaseUrl=`https://s-native-001.example.test/direct/assets/${first.siteId}/${first.publicationId}/`;
 const explicit=buildStaticSiteBundle({...first,assetsBaseUrl});assert.equal(css(explicit),assetsBaseUrl+'site.css');
 assert.throws(()=>buildStaticSiteBundle({...second,assetsBaseUrl}),/SITE_STATIC_INVALID_URL/u);
});
test('the actual full preview uses the same escaped page body and keeps publish permission gating',()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const Preview=modules({'react-dom':{createPortal:children=>children},'next-intl':{useLocale:()=> 'fr',useTranslations:()=>key=>key}})('app/dashboard/sites/SiteFullPreview.tsx').default;
 const prior=globalThis.document;globalThis.document={body:{}};
 try{for(const launchAllowed of[true,false]){const p=project(),html=renderToStaticMarkup(React.createElement(Preview,{project:p,busy:false,domain:'atelier.test',technicalUrl:null,error:null,launchAllowed,onClose(){},async onRefine(){},onChooseDomain(){},onPublish(){}}));
  assert.ok(html.includes(renderer.renderStaticSiteBody({project:p,pageId:'home'})));const button=html.match(/<button[^>]*>quickPublish[^<]*<\/button>/u)?.[0];assert.ok(button);assert.equal(/disabled/u.test(button),!launchAllowed);
 }}finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});

test('published Turkish pages carry native navigation, accessible labels and consistent structured data',()=>{
 const p=project();p.language='tr';p.title='Işık Tasarım';
 const bundle=buildStaticSiteBundle(input({project:p,indexable:true}));
 for (const {path} of bundle.pages) {
  const html=bundle.files.find(f=>f.path===path).content;
  for (const label of ['lang="tr"','İçeriğe geç','Ana sayfa','Hizmetler','Sık sorulan sorular','İletişim']) assert.ok(html.includes(label),label);
  const graph=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/su)[1])['@graph'];
  assert.equal(graph[0].name,p.title);assert.equal(graph[1].inLanguage,'tr');assert.equal(graph[2].inLanguage,'tr');
 }
});
