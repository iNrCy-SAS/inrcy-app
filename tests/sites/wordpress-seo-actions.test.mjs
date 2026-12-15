import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

const { auditWordPressSeo } = modules()('lib/sites/wordpressSeo.ts');
const field = value => ({raw:value,rendered:value,rawTruncated:false,renderedTruncated:false});
const doc = {id:12,kind:'pages',siteUrl:'https://atelier.example',url:'https://atelier.example/service/',status:'publish',revision:'a'.repeat(64),
 title:field('Atelier Silex'),excerpt:field(''),content:field('<h2>Nos prestations</h2><p>Notre savoir-faire.</p><img src="/work.jpg"><a href="/contact">Contact</a>'),
 editor:{kind:'classic',confidence:'confirmed'},editableFields:['title','excerpt','content'],metadata:{seo:{source:'unavailable',title:null,description:null,canonicalUrl:null,robotsIndex:null}}};
const snapshot = {title:'Un titre public précis pour les services de Silex',description:null,robots:'noindex,follow',canonicalUrl:'https://atelier.example/service/',
 headings:[{level:1,text:'Services Silex'},{level:3,text:'Prestations'}],images:[{src:'/work.jpg',alt:null},{src:'/decor.jpg',alt:''}],
 links:[{href:'/contact',text:'Nous contacter'},{href:'javascript:alert(1)',text:''}],lang:'fr',status:200,finalUrl:doc.url,xRobotsTag:null};

test('direct SEO returns the audited document on request only, after revalidating the active account and connection',async()=>{
  const calls=[];
  let allowed=true;
  const {GET}=modules({
    '@/lib/sites/access':{requireSiteAccess:async()=>({accountId:'account'}),siteJson:value=>Response.json(value)},
    '@/lib/sites/workspaceAccess':{
      siteContentId:Number,siteContentKind:kind=>kind,workspaceQueryTarget:()=>({}),
      resolveWorkspaceConnection:async()=>({credentials:{}}),
      revalidateWorkspaceContext:async()=>{calls.push('recheck');if(!allowed)throw Error('changed');},
      workspaceError:()=>Response.json({ok:false,code:'SITE_ACCOUNT_CHANGED'},{status:409}),
    },
    '@/lib/sites/wordpressContent':{readWordPressContent:async(_credentials,target)=>{
      assert.deepEqual(target,{id:doc.id,kind:doc.kind});calls.push('read');return doc;
    }},
    '@/lib/sites/wordpressPreview':{loadWordPressPublicPage:async()=>({metadata:snapshot})},
  })('app/api/sites/wordpress/content/[kind]/[id]/audit/route.ts');
  const call=async query=>(await GET(new Request('https://app.example/audit'+query),{params:Promise.resolve({kind:doc.kind,id:String(doc.id)})})).json();
  const result=await call('?includeDocument=1');
  assert.deepEqual(calls,['read','recheck']);
  assert.deepEqual(result.document,doc);
  assert.equal(result.audit.contentRevision,result.document.revision);
  assert.equal((await call('')).document,undefined);
  allowed=false;
  assert.deepEqual(await call('?includeDocument=1'),{ok:false,code:'SITE_ACCOUNT_CHANGED'});
});

test('public HTML confirms absent metadata while a fragment keeps it unknown',()=>{
 const fragment=auditWordPressSeo(doc), full=auditWordPressSeo(doc,snapshot);
 assert.equal(fragment.findings.find(f=>f.code==='SEO_DESCRIPTION').status,'unknown');
 assert.equal(full.findings.find(f=>f.code==='SEO_DESCRIPTION').status,'warning');
 assert.equal(full.metrics.title.value,snapshot.title);
 assert.equal(full.metrics.title.source,'public-html-head');
 assert.equal(full.metrics.headingCounts.h1,1);
 assert.equal(full.metrics.indexability.indexAllowed,false);
 assert.equal(full.metrics.links.invalid,1);
 assert.equal(full.metrics.images.missingAlt,1);
 assert.equal(full.metrics.images.emptyAlt,1);
 assert.equal(full.findings.find(f=>f.code==='SEO_HEADING_ORDER').status,'warning');
});
test('AI actions target only supported editorial fields while protected metadata remains native',()=>{
 const audit=auditWordPressSeo(doc,snapshot);
 const content=audit.findings.find(f=>f.code==='SEO_WORD_COUNT').action;
 assert.equal(content.kind,'ai');assert.deepEqual(content.fields,['content']);assert.ok(content.instruction.startsWith('[SEO:content]'));
 for(const [code,field] of [['SEO_TITLE','title'],['SEO_DESCRIPTION','excerpt']]) {
   const action=audit.findings.find(f=>f.code===code).action;
   assert.equal(action.kind,'ai');assert.deepEqual(action.fields,[field]);assert.ok(action.instruction.startsWith(`[SEO:${field}]`));
   assert.match(action.instruction,/métadonnées/);
 }
 for(const code of ['SEO_IMAGE_ALT','SEO_CANONICAL','SEO_INDEXABILITY']) assert.equal(audit.findings.find(f=>f.code===code).action.kind,'wordpress');
 const protectedAudit=auditWordPressSeo({...doc,editor:{kind:'elementor',confidence:'confirmed'},editableFields:['title','excerpt']});
 assert.equal(protectedAudit.findings.find(f=>f.code==='SEO_WORD_COUNT').action.kind,'wordpress');
 const locked=auditWordPressSeo({...doc,editableFields:[]},snapshot);
 for(const code of ['SEO_TITLE','SEO_DESCRIPTION']) assert.equal(locked.findings.find(f=>f.code===code).action.kind,'wordpress');
 const longExcerpt=auditWordPressSeo({...doc,excerpt:field('a'.repeat(4001))},snapshot);
 assert.equal(longExcerpt.findings.find(f=>f.code==='SEO_DESCRIPTION').action.kind,'wordpress');
});
test('decorative empty alt is not an error and x-robots-tag noindex is respected',()=>{
 const result=auditWordPressSeo(doc,{...snapshot,robots:null,xRobotsTag:'noindex',images:[{src:'/decoration.jpg',alt:''}]});
 assert.equal(result.metrics.indexability.indexAllowed,false);
 assert.equal(result.findings.find(f=>f.code==='SEO_IMAGE_ALT').status,'pass');
});
test('word counting supports Chinese content without whitespace',()=>{
 const result=auditWordPressSeo({...doc,content:field('<p>我们提供专业的网站设计服务。</p>')});
 assert.ok(result.metrics.wordCount>3);
});
test('optional focus keyphrases reach every targeted request without replacing its routing prefix',()=>{
 const {wordPressSeoRequest,wordPressSeoCopy}=modules()('app/dashboard/sites/wordPressSeoCopy.ts');
 for(const field of ['title','excerpt','content']) {
   const instruction=`[SEO:${field}] Improve only this field.`;
   assert.equal(wordPressSeoRequest(instruction,'   '),instruction);
   const result=wordPressSeoRequest(instruction,'réparation \u0000"locale"');
   assert.ok(result.startsWith(instruction));assert.ok(result.includes(JSON.stringify('réparation "locale"')));
   assert.ok(!result.includes('\u0000'));
 }
 for(const locale of ['fr','en','de','es','it','nl','pt','tr','th','zh']) {
   const copy=wordPressSeoCopy(locale);
   for(const [key,value] of Object.entries(copy)) assert.ok(typeof value==='string' && value.trim(),`${locale}.${key}`);
   assert.ok(copy.aiTitle && copy.aiExcerpt && copy.editorialHint && copy.allGood);
 }
});
