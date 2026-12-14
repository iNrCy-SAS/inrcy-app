import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

class SiteApiError extends Error { constructor(code,status){super(code);this.code=code;this.status=status;} }
const field=value=>({raw:value,rendered:value,rawTruncated:false,renderedTruncated:false});
const pure=modules(), {serializeElementorItems,elementorChanges}=pure('lib/sites/wordpressElementor.ts');
const item=(key,text)=>({key,text});
function document(items=[item('abc:title:0','Nos services'),item('def:editor:0','Un savoir-faire de proximité.')]) {
 return {id:12,kind:'pages',siteUrl:'https://atelier.example',url:'https://atelier.example/service/',slug:'service',status:'publish',revision:'a'.repeat(64),
 title:field('Atelier Silex'),excerpt:field('Un atelier à votre écoute.'),content:{...field(serializeElementorItems(items)),rendered:items.map(x=>`<h2>${x.text}</h2>`).join('')},
 editor:{kind:'elementor',confidence:'confirmed',evidence:['bridge']},editableFields:['title','excerpt','content'],elementor:{revision:'b'.repeat(64),items},
 permissions:{editContext:true,publish:true},metadata:{seo:{source:'unavailable',title:null,description:null,canonicalUrl:null,robotsIndex:null}}};
}
function fixture(answer) {
 const calls=[], query={select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},async maybeSingle(){return {data:{},error:null};}};
 const load=modules({
  '@/lib/supabaseAdmin':{supabaseAdmin:{from:()=>query}},
  '@/lib/aiGatewayClient':{aiGenerateJSON:async options=>{calls.push(options);return typeof answer==='function'?answer(options):answer;}},
  '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({}),getAiFeaturePolicy:()=>({maxOutputTokens:1280})},
  './access':{SiteApiError}, './siteWordPressStorage':{}, '@/lib/oauthCrypto':{},
  '@/lib/sites/wordpress':{WordPressConnectorError:class extends Error{}},'./wordpressDesign':{readDesignState:()=>undefined},
 });
 return {calls,ai:load('lib/sites/siteImprovementAi.ts'),fields:load('lib/sites/wordpressImprovementCapabilities.ts').wordPressImprovementFields,
   audit:load('lib/sites/wordpressSeo.ts').auditWordPressSeo};
}
const ready=edits=>({outcome:'ready',summary:'Texte clarifié, à relire avant publication.',edits});

test('a selected Elementor leaf sends one plain text to AI and safely merges into the complete review projection',async()=>{
 const page=document(),f=fixture(ready([item('abc:title:0','Notre savoir-faire')]));let reserved=0;
 const result=await f.ai.generateSiteImprovement('account',page,'[ELEMENTOR:abc:title:0] Rends ce titre plus précis.','fr',undefined,async()=>{reserved++;});
 assert.deepEqual(Object.keys(result.patch),['content']);
 assert.deepEqual(elementorChanges(page.elementor.items,result.patch.content),[item('abc:title:0','Notre savoir-faire')]);
 assert.equal(reserved,1);assert.equal(f.calls.length,1);
 const input=JSON.parse(f.calls[0].input);
 assert.deepEqual(input.allowedKeys,['abc:title:0']);assert.deepEqual(input.texts,[page.elementor.items[0]]);
 assert.equal(input.request,'Rends ce titre plus précis.');
 assert.ok(!f.calls[0].input.includes('_elementor_data'));
 assert.equal(f.calls[0].feature,'sites.improve');
});

test('selected edits reject extra keys, duplicate edits, HTML and mixed post fields',async()=>{
 const page=document();
 for(const response of [ready([item('def:editor:0','Un autre texte')]),ready([item('abc:title:0','Un titre'),item('abc:title:0','Un autre')]),
   ready([item('abc:title:0','<script>alert(1)</script>')]),{...ready([item('abc:title:0','Un titre')]),patch:{title:'Autre site'}},
   ready([item('abc:title:0','字'.repeat(3000))])]) {
   const f=fixture(response);
   await assert.rejects(f.ai.generateSiteImprovement('account',page,'[ELEMENTOR:abc:title:0] Améliore ce texte.'),{code:'SITE_AI_INVALID_RESPONSE'});
 }
});

test('invalid targets, unsupported leaves and changed projection fail before any paid provider call',async()=>{
 const page=document(), f=fixture(ready([]));let reserved=0;
 for(const [doc,instruction,code] of [
  [page,'[ELEMENTOR:unknown:title:0] Améliore','SITE_WORDPRESS_REQUEST_UNCLEAR'],
  [page,'[ELEMENTOR:abc title:0] Améliore','SITE_WORDPRESS_REQUEST_UNCLEAR'],
  [page,'[ELEMENTOR:abc:title:0] ','SITE_WORDPRESS_REQUEST_UNCLEAR'],
  [{...page,content:field('altered')},'[ELEMENTOR:abc:title:0] Améliore','SITE_CONTENT_CHANGED'],
  [{...page,editableFields:['title','excerpt']},'[ELEMENTOR:abc:title:0] Améliore','SITE_EDITOR_UNSUPPORTED'],
  [document([item('abc:title:0','Voir https://atelier.example')]),'[ELEMENTOR:abc:title:0] Améliore','SITE_WORDPRESS_REQUEST_UNSUPPORTED'],
 ]) await assert.rejects(f.ai.generateSiteImprovement('account',doc,instruction,'fr',undefined,async()=>{reserved++;}),{code});
 assert.equal(f.calls.length,0);assert.equal(reserved,0);
});

test('a large Elementor page permits a selected leaf but requires selection for oversized groups',async()=>{
 const page=document(Array.from({length:10},(_,i)=>item(`widget${i}:editor:0`,'Un texte utile. '.repeat(130).trim())));
 const f=fixture(ready([item('widget0:editor:0','Un texte plus clair.')]));
 assert.ok(page.content.raw.length>12000);assert.ok(f.fields(page).includes('content'));
 await assert.rejects(f.ai.generateSiteImprovement('account',page,'Améliore tous ces textes.'),{code:'SITE_CONTENT_TOO_LARGE'});
 assert.equal(f.calls.length,0);
 const result=await f.ai.generateSiteImprovement('account',page,'[ELEMENTOR:widget0:editor:0] Raccourcis ce texte.');
 assert.equal(elementorChanges(page.elementor.items,result.patch.content).length,1);assert.equal(f.calls.length,1);
});

test('group SEO improvements preserve numeric facts per leaf and keep unsupported settings protected',async()=>{
 const page=document([item('abc:title:0','Prestation à 40 €'),item('def:editor:0','Notre atelier vous accueille.')]);
 const f=fixture(ready([item('abc:title:0','Notre prestation à 40 €'),item('def:editor:0','Découvrez notre atelier.') ]));
 const result=await f.ai.generateSiteImprovement('account',page,'[SEO:content] Clarifie les textes.','fr',undefined,undefined,'seo');
 assert.equal(elementorChanges(page.elementor.items,result.patch.content).length,2);
 assert.equal(f.audit(page).findings.find(x=>x.code==='SEO_EDITOR_SUPPORT').status,'pass');
 assert.equal(f.audit(page).findings.find(x=>x.code==='SEO_WORD_COUNT').action.kind,'ai');
 const invented=fixture(ready([item('abc:title:0','Notre prestation à 30 €')]));
 await assert.rejects(invented.ai.generateSiteImprovement('account',page,'[SEO:content] Clarifie.','fr',undefined,undefined,'seo'),{code:'SITE_AI_INVALID_RESPONSE'});
});

test('title and excerpt requests stay separate from Elementor body with existing review patches',async()=>{
 for(const field of ['title','excerpt']) {
  const f=fixture({outcome:'ready',summary:'Précision éditoriale.',alignment:null,patch:{title:null,excerpt:null,content:null,[field]:'Notre atelier à votre écoute'}});
  const result=await f.ai.generateSiteImprovement('account',document(),`[SEO:${field}] Améliore ce champ uniquement.`,'fr',undefined,undefined,'seo');
  assert.deepEqual(Object.keys(result.patch),[field]);
  assert.deepEqual(JSON.parse(f.calls[0].input).allowedFields,[field]);
 }
});

test('provider reservation precedes AI and non-ready outcomes preserve existing no-proposal error codes',async()=>{
 let reserved=0;
 for(const [outcome,code] of [['clarify','SITE_WORDPRESS_REQUEST_UNCLEAR'],['unsupported','SITE_WORDPRESS_REQUEST_UNSUPPORTED'],['unchanged','SITE_NOTHING_TO_APPLY']]) {
  const f=fixture({outcome,summary:'Aucune proposition.',edits:[]});
  await assert.rejects(f.ai.generateSiteImprovement('account',document(),'[ELEMENTOR:abc:title:0] Améliore.','fr',undefined,async()=>{reserved++;}),{code});
  assert.equal(f.calls.length,1);
 }
 assert.equal(reserved,3);
 const blocked=fixture(ready([item('abc:title:0','Un autre titre')]));
 await assert.rejects(blocked.ai.generateSiteImprovement('account',document(),'[ELEMENTOR:abc:title:0] Améliore.','fr',undefined,async()=>{throw new SiteApiError('SITE_CHANGE_STATE_CONFLICT',409);}),{code:'SITE_CHANGE_STATE_CONFLICT'});
 assert.equal(blocked.calls.length,0);
});
