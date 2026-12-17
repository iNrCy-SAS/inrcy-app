import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

const preview = modules()('lib/sites/wordpressPreviewDocument.ts');
test('full frontend preview retains layout assets and extracts real head SEO while stripping active content and navigation', () => {
  const result = preview.sanitizeWordPressPreview(`<!doctype html><html lang="fr"><head><title>Le vrai titre</title><meta name="description" content="Description publique"><meta name="robots" content="noindex,follow"><link rel="canonical" href="/services"><link rel="stylesheet" href="/wp-content/theme.css"><meta http-equiv="refresh" content="0;url=https://evil.example"><style>.hero{background:url('../hero.jpg')} @import 'https://evil.example/a.css';</style></head><body onload="alert(1)"><header>Mon thème</header><main><h1>Services</h1><p>Texte à corriger</p><img src="/image.jpg" onerror="alert(1)"><a href="https://evil.example" target="_top">Sortir</a><script nonce="__INRCY_INTERNAL_NONCE__">evil()</script><iframe src="https://evil.example"></iframe><form action="https://evil.example"><input name="password"><p>Formulaire</p></form></main></body></html>`, 'https://atelier.example/services', { editableHtml:'<p>Texte à corriger</p>', title:'Services' });
  assert.equal(result.metadata.title,'Le vrai titre'); assert.equal(result.metadata.description,'Description publique');
  assert.equal(result.metadata.robots,'noindex,follow'); assert.equal(result.metadata.canonicalUrl,'https://atelier.example/services');
  assert.equal(result.metadata.lang,'fr'); assert.deepEqual(result.metadata.headings,[{level:1,text:'Services'}]);
  assert.match(result.html,/https:\/\/atelier.example\/wp-content\/theme.css/); assert.match(result.html,/background:url\(&quot;|background:url\("/);
  assert.match(result.html,/<header>Mon thème<\/header>/); assert.match(result.html,/data-inrcy-wp-id="wp-text-/);
  assert.deepEqual(result.elements.map(e=>e.text),['Services','Texte à corriger']);
  assert.doesNotMatch(result.html,/<script|<iframe|<form|<input|onload|onerror|http-equiv="refresh"|@import|href="https:\/\/evil/);
  assert.equal((result.html.match(/__INRCY_INTERNAL_NONCE__/gu)??[]).length,1);
});

test('preview blocks foreign asset hosts, javascript URLs, forged edit IDs and empty image requests',()=>{
  const result=preview.sanitizeWordPressPreview('<p data-inrcy-wp-id="forged">Hello</p><img src="javascript:alert(1)"><img src="http://127.0.0.1/x"><link rel="stylesheet" href="https://evil.example/a.css"><svg><a xlink:href="javascript:alert(1)">X</a></svg>', 'https://atelier.example/page');
  assert.doesNotMatch(result.html,/javascript:|127\.0\.0\.1|evil\.example|forged|src=""/); assert.deepEqual(result.elements,[]);
});

test('public page cannot switch sites, escape a subdirectory or fetch a private/draft URL',async()=>{
  const calls=[];
  const load=modules({'./remoteHttp':{validatePublicHttpsUrl:input=>new URL(input),requestPublicHttpsText:async url=>{calls.push(url);return {status:200,headers:new Headers(),text:'<p>Hello</p>'};}}});
  const api=load('lib/sites/wordpressPreview.ts'); const doc={id:12,siteUrl:'https://atelier.example/blog/',url:'https://atelier.example/blog/page',status:'publish',content:{rendered:'<p>Hello</p>'},title:{rendered:'Title'},revision:'a'.repeat(64)};
  for(const custom of [{url:'https://evil.example/blog/page'},{url:'https://atelier.example/blogger/page'},{url:'https://atelier.example/blog/page?p=13'},{status:'private'},{status:'draft'}]) await assert.rejects(api.loadWordPressPublicPage({...doc,...custom}));
  assert.equal(calls.length,0); assert.equal((await api.loadWordPressPublicPage(doc)).metadata.status,200); assert.equal(calls.length,1);
});

function trashFixture({capability=true,reply=200,alreadyTrashed=false,echo=true}={}) {
  const stored={id:12,type:'page',status:alreadyTrashed?'trash':'publish',title:{raw:'Accueil',rendered:'Accueil'},content:{raw:'<p>Hello</p>',rendered:'<p>Hello</p>'},excerpt:{raw:'',rendered:''},meta:{}};
  const calls=[];
  class WordPressConnectorError extends Error{constructor(code){super(code);this.code=code;}}
  const session={siteUrl:'https://atelier.example/',capabilities:{deletePages:capability},redact:v=>v,containsSecret:()=>false,
    get:async()=>({status:200,data:structuredClone(stored)}),trash:async path=>{calls.push(path);if(echo&&reply===200)stored.status='trash';return {status:reply,data:reply===200?structuredClone(stored):{code:'rest_trash_not_supported'}};}};
  const load=modules({'@/lib/sites/wordpress':{WordPressConnectorError,withWordPressRestSession:(_c,_o,fn)=>fn(session)}});
  const api=load('lib/sites/wordpressContent.ts'); return {api,calls,stored,ref:{id:12,kind:'pages'}};
}
test('trash checks rights/revision and verifies a native reversible result without accepting already-trashed content',async()=>{
  const f=trashFixture(); const doc=await f.api.readWordPressContent({},f.ref);
  await assert.rejects(f.api.trashWordPressContent({},{...f.ref,expectedRevision:'b'.repeat(64)}),{code:'WP_CONTENT_REVISION_CONFLICT'});assert.equal(f.calls.length,0);
  const result=await f.api.trashWordPressContent({},{...f.ref,expectedRevision:doc.revision}); assert.equal(result.status,'trash'); assert.equal(result.verified,true);assert.equal(f.calls.length,1);
  const trashed=await f.api.readWordPressContent({},f.ref);await assert.rejects(f.api.trashWordPressContent({},{...f.ref,expectedRevision:trashed.revision}),{code:'WP_CONTENT_REVISION_CONFLICT'});assert.equal(f.calls.length,1);
});
test('disabled trash, insufficient rights and uncertain verification never cause force-delete or retry',async()=>{
  for(const options of [{capability:false},{reply:501},{echo:false}]){
    const f=trashFixture(options),doc=await f.api.readWordPressContent({},f.ref);
    await assert.rejects(f.api.trashWordPressContent({},{...f.ref,expectedRevision:doc.revision})); assert.equal(f.calls.length,options.capability===false?0:1);
  }
});
test('authenticated transport always uses native DELETE with force=false and refuses arbitrary paths',async()=>{
  const calls=[];
  const remote={validatePublicHttpsUrl:input=>new URL(input),requestPublicHttpsJson:async(url,options)=>{
    const target=new URL(url); calls.push({target,options});
    const data=target.pathname.endsWith('/users/me/application-passwords/introspect')?{uuid:'10000000-0000-4000-8000-000000000001'}
      :target.pathname.endsWith('/users/me')?{id:1,capabilities:{delete_pages:true}}
      :target.pathname.endsWith('/pages/12')?{id:12,status:'trash'}:{namespaces:['wp/v2']};
    return {status:200,data,headers:new Headers()};
  }};
  remote.createPublicHttpsJsonSession=()=>({requestJson:remote.requestPublicHttpsJson,close(){}});
  const api=modules({'@/lib/sites/remoteHttp':remote})('lib/sites/wordpress.ts');
  await api.withWordPressRestSession({siteUrl:'https://atelier.example/',username:'editor',applicationPassword:'a'.repeat(24)},{},async session=>{
    await assert.rejects(session.trash('wp/v2/pages/12?force=true'));
    await session.trash('wp/v2/pages/12');
  });
  const write=calls.filter(c=>c.options.method==='DELETE');assert.equal(write.length,1);assert.equal(write[0].target.searchParams.get('force'),'false');assert.equal(write[0].options.json,undefined);
});

test('audit counts blank or unsupported link targets even when stripped from the preview',()=>{
  const result = preview.sanitizeWordPressPreview('<a href="">A</a><a href="javascript:noop()">B</a><a href="tel:12345">C</a><a href="/news">D</a>', 'https://atelier.example/');
  assert.deepEqual(result.metadata.links.map(x=>x.href),["","","tel:","https://atelier.example/news"]);
  assert.doesNotMatch(result.html,/javascript:|12345|href=/);
});

test('the themed Elementor review uses the correct instance of a repeated CTA and never touches foreign templates',()=>{
  const keys=['aaa:text:0','bbb:text:0'];
  const widget=id=>'<div data-id="'+id+'"><a href="/contact"><span class="elementor-button-text">Parler de mon projet</span></a></div>';
  const html='<div data-elementor-id="777">'+widget('bbb')+'</div><main data-elementor-id="21">'+widget('aaa')+widget('bbb')+'</main>';
  const data=preview.sanitizeWordPressPreview(html,'https://atelier.example/',{elementor:{id:21,items:keys.map(key=>({key,text:'Parler de mon projet'}))}});
  assert.deepEqual(data.elements.map(e=>e.elementorKey),keys);
  const changes=[{key:keys[1],text:'Me contacter & échanger'}];
  const result=preview.elementorReviewPages(data,changes);
  assert.equal((result.before.match(/Parler de mon projet/gu)??[]).length,3);
  assert.equal((result.after.match(/Parler de mon projet/gu)??[]).length,2);
  assert.ok(result.after.includes('Me contacter &amp; échanger'));
  assert.doesNotMatch(result.after,/<script|href=|onclick/iu);
  assert.equal(preview.elementorReviewPages({...data,elements:[...data.elements,data.elements[1]]},changes),null);
  assert.equal(preview.elementorReviewPages(data,[...changes,{key:'absent:title:0',text:'Faux positif'}]),null);
});
