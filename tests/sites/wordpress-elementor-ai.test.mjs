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
function fixture(answer,metadata,preview) {
 const calls=[], query={select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},async maybeSingle(){return {data:{},error:null};}};
 const load=modules({
  '@/lib/supabaseAdmin':{supabaseAdmin:{from:()=>query}},
  '@/lib/sites/wordpressPreview':{loadWordPressPublicPage:async()=>preview??{metadata}},
  '@/lib/aiGatewayClient':{aiGenerateJSON:async options=>{calls.push(options);return typeof answer==='function'?answer(options):answer;}},
  '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({}),getAiFeaturePolicy:()=>({maxOutputTokens:1280})},
  './access':{SiteApiError}, './siteWordPressStorage':{}, '@/lib/oauthCrypto':{},
  '@/lib/sites/wordpress':{WordPressConnectorError:class extends Error{}},'./wordpressDesign':{readDesignState:()=>undefined},
 });
 return {calls,ai:load('lib/sites/siteImprovementAi.ts'),fields:load('lib/sites/wordpressImprovementCapabilities.ts').wordPressImprovementFields,
   audit:load('lib/sites/wordpressSeo.ts').auditWordPressSeo};
}
const ready=edits=>({outcome:'ready',summary:'Texte clarifié, à relire avant publication.',edits});

function legalNotice() {
 const intro=item('first:editor:2','La publication du site est assurée par l’Atelier Silex, immatriculé sous le numéro 123 456 789.');
 const revised=item(intro.key,'Ces mentions légales présentent l’éditeur du site. '+intro.text);
 const page=document([item('title:title:0','Mentions légales'),item('first:editor:0','Adresse du siège'),item('first:editor:1','4 rue des Lilas'),intro,
   item('second:editor:0','Pour joindre la rédaction, vous pouvez écrire à contact@atelier.example.')]);
 page.slug='mentions-legales';
 page.url=page.siteUrl+'/mentions-legales/';
 page.title=field('Mentions légales');
 const {sanitizeWordPressPreview}=pure('lib/sites/wordpressPreviewDocument.ts');
 const metadata=(text=intro.text)=>sanitizeWordPressPreview('<html lang="fr"><head><title>Mentions légales | Atelier Silex</title>'
   +'<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Retrouvez les coordonnées de la rédaction, de l’éditeur et de l’hébergeur du site de l’Atelier Silex.">'
   +'<link rel="canonical" href="'+page.url+'"></head><body><main><h1>Mentions légales</h1>'
   +'<p><strong>Adresse du siège</strong><br>4 rue des Lilas</p><p>'+text+'</p><p>'+page.elementor.items.at(-1).text+'</p>'
   +'<p>La rédaction tient les coordonnées de l’hébergeur à disposition des visiteurs. La consultation du catalogue permet de découvrir les créations réalisées dans notre atelier. Le formulaire de contact est accessible depuis le menu principal du site.</p>'
   +'<p>Lorsque vous transmettez une demande, précisez le sujet de votre message pour faciliter son traitement et son orientation vers le bon interlocuteur. Vous pouvez également utiliser cette adresse pour signaler toute erreur rencontrée sur les pages du catalogue en indiquant le nom de la rubrique correspondante et le détail du problème constaté.</p>'
   +'<a href="/contact/">Joindre la rédaction</a></main></body></html>',page.url).metadata;
 return {page,intro,revised,metadata};
}

test('a legal notice with a split Elementor opening gets one safe retry and a measured projection on an intact paragraph',async()=>{
 const {page,intro,revised,metadata}=legalNotice();
 for(const [first,reason] of [
   [{outcome:'unchanged',summary:'Aucun changement.',edits:[]},'unchanged'],
   [ready([intro]),'unchanged'],
   [ready([item(intro.key,'Cette rubrique présente la rédaction du site. '+intro.text)]),'no_gain'],
 ]){
   let reservations=0,attempt=0;
   const f=fixture(()=>++attempt===1?first:ready([revised]),metadata());
   const before=f.audit(page,metadata()), after=f.audit(page,metadata(revised.text));
   const progress=[];
   const result=await f.ai.generateSiteImprovement('account',page,'[SEO:all] Optimise cette page.','tr-TR',undefined,async()=>{reservations++;},'seo',undefined,n=>progress.push(n));
   assert.equal(reservations,1);assert.equal(f.calls.length,2);
   assert.equal(f.calls[1].budget,f.calls[0].budget,'both calls share one bounded operation');
   assert.ok(f.calls[1].deadlineAt<=Date.now()+15000);
   assert.deepEqual(progress,[32,42,74,77,80,82]);
   const firstInput=JSON.parse(f.calls[0].input), secondInput=JSON.parse(f.calls[1].input);
   assert.equal(firstInput.language,'tr');
   assert.equal(firstInput.pageSignals.pageLanguage,'fr');
   assert.equal(firstInput.pageSignals.legalIntroKey,intro.key);
   assert.deepEqual(firstInput.allowedKeys,[intro.key]);
   assert.deepEqual(firstInput.pageSignals.missingTerms.find(h=>h.field==='h1').missing,['Mentions','légales']);
   assert.deepEqual(secondInput.texts,firstInput.texts,'a second attempt must start from the original page');
   assert.equal(secondInput.pageSignals.retry.reason,reason);
   assert.match(secondInput.pageSignals.retry.checks.find(c=>c.code==='SEO_TOPIC_ALIGNMENT').evidence.join(' '),/H1 terms.*0\/2/);
   assert.deepEqual(elementorChanges(page.elementor.items,result.patch.content),[revised]);
   assert.ok(after.score>before.score);
   assert.deepEqual(result.seoProjection,{before:before.score,after:after.score,corrected:['SEO_TOPIC_ALIGNMENT']});
 }
});

test('a refused reservation cannot dispatch any SEO generation, and a legal notice cannot be rewritten or retried indefinitely',async()=>{
 const {page,intro,revised,metadata}=legalNotice();
 const run=(f,reserve,signal)=>f.ai.generateSiteImprovement('account',page,'[SEO:all] Optimise cette page.','fr',undefined,reserve,'seo',signal);
 const refused=fixture(ready([revised]),metadata()), released=new SiteApiError('SITE_NOTHING_TO_APPLY',422);
 await assert.rejects(run(refused,async()=>{throw released;}),error=>error===released);
 assert.equal(refused.calls.length,0);
 for(const [answer,code,count] of [
   [ready([item(intro.key,revised.text.replace('Silex','Quartz'))]),'SITE_AI_INVALID_RESPONSE',1],
   [ready([item(intro.key,revised.text.replace('123','124'))]),'SITE_AI_INVALID_RESPONSE',1],
   [{outcome:'unsupported',summary:'Modification impossible.',edits:[]},'SITE_WORDPRESS_REQUEST_UNSUPPORTED',1],
   [ready([]),'SITE_NOTHING_TO_APPLY',2],
 ]){
   const f=fixture(answer,metadata());let reservations=0;
   await assert.rejects(run(f,async()=>{reservations++;}),{code});
   assert.equal(reservations,1);assert.equal(f.calls.length,count);
 }
 const controller=new AbortController(),cancelled=fixture(()=>{controller.abort();return ready([]);},metadata());
 await assert.rejects(run(cancelled,undefined,controller.signal),{code:'SITE_NOTHING_TO_APPLY'});
 assert.equal(cancelled.calls.length,1);
});

function fragmentedNotice({widget='notice',owner=12,tag='',lang='fr-FR',title='Mentions légales | Atelier Silex',sections=true,later=false}={}) {
 const intro=item('notice:editor:0','Ce site est édité par');
 const late=item('late:editor:0','Les demandes relatives aux données personnelles peuvent être transmises à la rédaction.');
 const page=document([item('title:title:0','Mentions légales'),intro,item('notice:editor:1','Atelier Silex'),
   item('notice:editor:2',', immatriculé sous le numéro 123 456 789.'),item('notice:editor:3','4 rue des Lilas'),
   item('notice:editor:4','Contact'),item('notice:editor:5','contact@atelier.example'),...(later?[late]:[])]);
 page.slug='mentions-legales';page.url=page.siteUrl+'/mentions-legales/';page.title=field('Mentions légales');
 const {sanitizeWordPressPreview}=pure('lib/sites/wordpressPreviewDocument.ts');
 const render=(text=intro.text)=>sanitizeWordPressPreview('<html lang="'+lang+'"><head><title>'+title+'</title>'
   +'<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Retrouvez les coordonnées de la rédaction, de l’éditeur et les renseignements sur le site de l’Atelier Silex.">'
   +'<link rel="canonical" href="'+page.url+'"></head><body><main><div data-elementor-id="'+owner+'"><h1>Mentions légales</h1>'
   +'<div data-id="'+widget+'">'+(sections?'<h2>Éditeur du site</h2>':'<h2>Présentation</h2>')
   +'<p>'+(tag?'<'+tag+'>'+text+'</'+tag+'>':text)+' <strong>Atelier Silex</strong>, immatriculé sous le numéro 123 456 789.</p>'
   +(sections?'<h3>Siège social</h3>':'')+'<p><b>4 rue des Lilas</b><br>59000 Lille</p>'
   +(sections?'<h3>Contact</h3>':'')+'<p>Pour joindre la rédaction, veuillez écrire à <a href="mailto:contact@atelier.example">contact@atelier.example</a>.</p></div></div>'
   +(later?'<div data-elementor-id="12"><div data-id="late"><h3>Données personnelles</h3><p>'+late.text+'</p></div></div>':'')
   +'<p>La rédaction tient les coordonnées de l’hébergeur à disposition des visiteurs. La consultation du catalogue permet de découvrir les créations réalisées dans notre atelier. Le formulaire de contact est accessible depuis le menu principal du site.</p>'
   +'<p>Lorsque vous transmettez une demande, précisez le sujet de votre message pour faciliter son traitement et son orientation vers le bon interlocuteur. Vous pouvez également utiliser cette adresse pour signaler toute erreur rencontrée sur les pages du catalogue en indiquant le nom de la rubrique correspondante et le détail du problème constaté.</p>'
   +'<a href="/contact/">Joindre la rédaction</a></main><footer><h2>Hébergement</h2><h2>Directeur de la publication</h2></footer></body></html>',
   page.url,{elementor:{id:page.id,items:page.elementor.items},title:page.title.rendered});
 return {page,intro,late,render};
}

test('a fully fragmented legal notice can gain an introduction from its visible sections without replacing the paragraph or its inline content',async()=>{
 const {page,intro,render}=fragmentedNotice();
 const preview=render(),f=fixture(ready([]),undefined,preview);
 const before=f.audit(page,preview.metadata);
 const proposed='Ces mentions légales regroupent les informations sur l’éditeur du site, le siège social et les moyens de contact. '+intro.text;
 let reservations=0;
 const result=await f.ai.generateSiteImprovement('account',page,'[SEO:all] Optimise cette page.','fr',undefined,async()=>{reservations++;},'seo');
 assert.equal(reservations,1);assert.equal(f.calls.length,2);
 assert.deepEqual(JSON.parse(f.calls[0].input).allowedKeys,[intro.key]);
 assert.deepEqual(elementorChanges(page.elementor.items,result.patch.content),[item(intro.key,proposed)]);
 const actual=f.audit(page,render(proposed).metadata);
 assert.deepEqual(result.seoProjection,{before:before.score,after:actual.score,corrected:['SEO_TOPIC_ALIGNMENT']});
 assert.ok(actual.score>before.score);assert.equal(actual.metrics.wordCount-before.metrics.wordCount,proposed.slice(0,-intro.text.length).trim().split(' ').length);
 assert.match(result.summary,/texte d’origine/);
 assert.doesNotMatch(result.patch.content,/hébergement|directeur de la publication/iu);
});

test('a later editable privacy section cannot steal the introduction from a verified opening or become a fallback for an unsafe opening',async()=>{
 for(const tag of ['','strong']){
   const {page,intro,late,render}=fragmentedNotice({later:true,tag});
   const preview=render(),f=fixture(ready([]),undefined,preview);
   assert.ok(preview.elements.some(element=>element.elementorKey===late.key));
   const proposal=f.ai.generateSiteImprovement('account',page,'[SEO:all] Optimise cette page.','fr',undefined,undefined,'seo');
   if(tag){
     await assert.rejects(proposal,{code:'SITE_NOTHING_TO_APPLY'});
     assert.equal(f.calls.length,0);
   }else{
     const result=await proposal;
     assert.deepEqual(JSON.parse(f.calls[0].input).allowedKeys,[intro.key]);
     assert.deepEqual(elementorChanges(page.elementor.items,result.patch.content).map(edit=>edit.key),[intro.key]);
     assert.ok(result.patch.content.includes(late.text));
   }
 }
});

test('a decorative emoji, company details in bold, and mixed Elementor labels can be kept intact while repairing subject alignment',async()=>{
 const intro=item('w17:editor:0','Le présent site est édité par la société');
 const page=document([item('title:title:0','🔹 Mentions légales'),item('w16:title:0','Éditeur du site'),intro,
   ...['Atelier Silex',', société par actions simplifiée (SAS) au capital de','500 €',', immatriculée au Registre du Commerce et des Sociétés d’Arras sous le numéro',
     '123 456 789','.','Siège social :','4 rue des Lilas','SIRET :','123 456 789 00000','TVA intracommunautaire :','FR00123456789',
     'Activité :','macon Valenciennes','Contact :','Email :','contact@atelier.example','Téléphone :','03 00 00 00 00',
   ].map((text,index)=>item('w17:editor:'+(index+1),text))]);
 page.slug='mentions-legales';page.url=page.siteUrl+'/mentions-legales/';page.title=field('Mentions légales');
 const {sanitizeWordPressPreview}=pure('lib/sites/wordpressPreviewDocument.ts');
 const render=(text=intro.text)=>sanitizeWordPressPreview('<html lang="fr-FR"><head><title>Mentions légales macon Valenciennes</title>'
   +'<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Mentions légales macon Valenciennes et informations obligatoires.">'
   +'<link rel="canonical" href="'+page.url+'"></head><body><main><div data-elementor-id="12"><h1>🔹 Mentions légales</h1>'
   +'<div data-id="w16"><h3>Éditeur du site</h3></div><div data-id="w17">'
   +'<p>'+text+' <strong>Atelier Silex</strong>, société par actions simplifiée (SAS) au capital de <strong>500 €</strong>, immatriculée au Registre du Commerce et des Sociétés d’Arras sous le numéro <strong>123 456 789</strong>.</p>'
   +'<p><strong>Siège social :</strong><br>4 rue des Lilas</p>'
   +'<p><strong>SIRET :</strong> 123 456 789 00000<br><strong>TVA intracommunautaire :</strong> FR00123456789</p>'
   +'<p><strong>Activité :</strong> macon Valenciennes</p>'
   +'<p><strong>Contact :</strong><br>Email : <a href="mailto:contact@atelier.example">contact@atelier.example</a><br>Téléphone : 03 00 00 00 00</p>'
   +'</div></div><h3>Données personnelles</h3><p>Avant toute demande, veuillez préciser le sujet de votre message. La rédaction peut ainsi vous orienter vers le bon interlocuteur et vous apporter une réponse adaptée. Pensez à indiquer le nom de la rubrique correspondante et le détail du problème constaté.</p>'
   +'<p>La consultation du catalogue permet de découvrir les créations réalisées dans notre atelier. Le formulaire de contact est accessible depuis le menu principal du site.</p>'
   +'<a href="/contact/">Joindre la rédaction</a></main></body></html>',page.url,{elementor:{id:page.id,items:page.elementor.items},title:page.title.rendered});
 const preview=render(),f=fixture({outcome:'unchanged',summary:'',edits:[]},undefined,preview),before=f.audit(page,preview.metadata);
 const originalIssue=before.findings.find(check=>check.code==='SEO_TOPIC_ALIGNMENT');
 assert.match(originalIssue.evidence[0],/2\/4/);assert.match(originalIssue.evidence[1],/0\/2/);
 const result=await f.ai.generateSiteImprovement('account',page,'[SEO:all] Optimise cette page.','fr',undefined,undefined,'seo');
 const proposed='Ces mentions légales regroupent les informations sur l’éditeur du site, le siège social et les moyens de contact. '+intro.text;
 assert.equal(f.calls.length,2);
 assert.deepEqual(JSON.parse(f.calls[0].input).allowedKeys,[intro.key]);
 assert.doesNotMatch(f.calls[0].input,/123 456 789|500 €|rue des Lilas|contact@atelier/);
 assert.deepEqual(elementorChanges(page.elementor.items,result.patch.content),[item(intro.key,proposed)]);
 const actual=f.audit(page,render(proposed).metadata);
 assert.equal(result.seoProjection.before,before.score);assert.equal(result.seoProjection.after,actual.score);
 assert.ok(actual.score>before.score);assert.ok(result.seoProjection.corrected.includes('SEO_TOPIC_ALIGNMENT'));
 assert.equal(actual.findings.find(c=>c.code==='SEO_TOPIC_ALIGNMENT').status,'pass');
 assert.equal(actual.findings.find(c=>c.code==='SEO_HEADING_ORDER').status,before.findings.find(c=>c.code==='SEO_HEADING_ORDER').status);
});

test('no legal fallback for a link, styled fragment, foreign widget, unknown sections, another language or unchanged score',async()=>{
 for(const [options,expected] of [
   [{tag:'a'},0],[{tag:'strong'},0],[{owner:99},0],[{widget:'different'},0],
   [{lang:'en-US'},2],[{sections:false},2],[{title:'La fabrication de meubles anciens en bois massif et chêne'},2],
 ]){
   const {page,render}=fragmentedNotice(options),f=fixture(ready([]),undefined,render());
   let reservations=0;
   await assert.rejects(f.ai.generateSiteImprovement('account',page,'[SEO:all] Optimise cette page.','fr',undefined,async()=>{reservations++;},'seo'),{code:'SITE_NOTHING_TO_APPLY'});
   assert.equal(f.calls.length,expected,JSON.stringify(options));assert.equal(reservations,expected?1:0);
 }
});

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

test('a repeated Elementor label can only be rewritten by its stable row key, never by ordinal or duplicate text',async()=>{
 const entries=['rowA','rowB'].map((id,index)=>({...item('list:text__'+id+':0','Consulter'),widgetType:'icon-list',row:index+1}));
 const page=document(entries),replacement=item(entries[1].key,'Consulter nos services');
 const request='[ELEMENTOR:list:text__rowB:0] Précise le libellé de nos services.';
 const f=fixture(ready([replacement]));
 await assert.rejects(f.ai.generateSiteImprovement('account',page,request.replace('rowB','2')),{code:'SITE_WORDPRESS_REQUEST_UNCLEAR'});
 assert.equal(f.calls.length,0);
 const result=await f.ai.generateSiteImprovement('account',page,request);
 assert.deepEqual(JSON.parse(f.calls[0].input).allowedKeys,[entries[1].key]);
 assert.deepEqual(elementorChanges(entries,result.patch.content),[replacement]);
 const wrong=fixture(ready([item(entries[0].key,replacement.text)]));
 await assert.rejects(wrong.ai.generateSiteImprovement('account',page,request),{code:'SITE_AI_INVALID_RESPONSE'});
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

test('city page SEO addresses repeated places, near-duplicate copy and generic H2/H3 together, keeping unrelated Elementor widgets intact',async()=>{
 const service='À Roubaix, nous fabriquons à la demande des bibliothèques et des rangements en bois sur mesure pour les particuliers de Roubaix';
 const overuse=' Roubaix'.repeat(18);
 const items=[item('aaa:title:0','Votre titre ici'),item('bbb:editor:0',service+overuse+'.'),item('ccc:title:0','Sans titre'),item('ddd:editor:0',service+overuse+' !'),item('eee:title:0','Contacter notre atelier')];
 const edits=[item('aaa:title:0','Des bibliothèques en bois sur mesure'),item('bbb:editor:0','À Roubaix, nous fabriquons des bibliothèques en bois sur mesure pour les particuliers qui souhaitent adapter leurs meubles à leur intérieur.'),
   item('ccc:title:0','Des rangements à la demande'),item('ddd:editor:0','Vous souhaitez aménager votre intérieur à Roubaix ? Nous réalisons aussi des rangements en bois selon votre demande, pour que chaque meuble corresponde à votre projet.')];
 const page=document(items),title='Bibliothèques et rangements en bois à Roubaix';
 page.title=field(title);
 const preview=values=>pure('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview(
   '<html lang="fr"><head><title>'+title+'</title><meta name="description" content="Des rangements et des bibliothèques sur mesure pour les particuliers de Roubaix."></head><body><main><h1>'+title+'</h1>'
   +['h2','p','h3','p','h2'].map((tag,index)=>'<'+tag+'>'+values[index].text+'</'+tag+'>').join('')
   +'<p>Pour présenter votre projet, précisez ce que vous souhaitez ranger et les dimensions de votre pièce. Indiquez la hauteur disponible, la largeur du mur et le passage nécessaire pour accéder aux étagères. Vous pouvez également décrire les meubles déjà présents et le type de bois recherché.</p>'
   +'<p>Vous pouvez joindre notre atelier pour parler de vos besoins. Votre message peut comporter un croquis de votre intérieur et les mesures utiles à la réalisation de votre meuble.</p></main></body></html>',page.url).metadata;
 const input=preview(items),f=fixture(ready(edits),input);
 const result=await f.ai.generateSiteImprovement('account',page,'[SEO:all] Optimise cette page.','fr',undefined,undefined,'seo');
 assert.equal(f.calls.length,1);
 const {pageSignals,allowedKeys}=JSON.parse(f.calls[0].input);
 assert.deepEqual(pageSignals.repeatedTerms,['roubaix']);
 assert.deepEqual(new Set(allowedKeys),new Set(edits.map(edit=>edit.key)));
 assert.deepEqual(pageSignals.sections,[{headingKey:'aaa:title:0',paragraphKey:'bbb:editor:0'},{headingKey:'ccc:title:0',paragraphKey:'ddd:editor:0'}]);
 assert.match(f.calls[0].system,/zone desservie ne prouve aucune implantation/u);
 assert.deepEqual(new Set(result.seoProjection.corrected),new Set(['SEO_HEADING_ORDER','SEO_TEXT_REPETITION','SEO_PARAGRAPH_DUPLICATION']));
 assert.deepEqual(result.patch,{content:serializeElementorItems([...edits,items[4]])});
 assert.equal(f.audit(page,preview([...edits,items[4]])).score,result.seoProjection.after);
});
