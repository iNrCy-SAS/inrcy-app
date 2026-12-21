import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './page-selection.fixture.mjs';

const load=modules();
const {auditWordPressSeo}=load('lib/sites/wordpressSeo.ts');
const {sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
const {assessSeoPageQuality,googleIndexingBlocked,seoTopicAlignment,SEO_PAGE_QUALITY_VERSION}=load('lib/sites/seoPageQuality.ts');
const field=value=>({raw:value,rendered:value,rawTruncated:false,renderedTruncated:false});
const paragraphs=[
  "Notre atelier de réparation de vélos à Arras accueille les cyclistes qui souhaitent retrouver une conduite confortable. Nous examinons les roues, les freins et la transmission avant de présenter un diagnostic. Le technicien explique les pièces concernées, les solutions possibles et les étapes de l’intervention. Chaque entretien tient compte de l’usage quotidien et des observations apportées par le propriétaire.",
  "Un rendez-vous permet de décrire les bruits, les difficultés de changement de vitesse ou les signes d’usure. Nous vérifions ensuite le serrage des composants, la pression des pneus et l’état des câbles. Les opérations proposées sont discutées avant leur réalisation. Vous pouvez nous contacter pour préparer votre visite et connaître les conditions de prise en charge.",
  "Après les réglages, un contrôle complète la préparation. Nous partageons des conseils adaptés au rangement, au nettoyage et aux prochaines vérifications utiles. Cette approche aide à comprendre comment préserver le fonctionnement du matériel entre deux passages. Notre équipe reste disponible pour expliquer les recommandations et orienter les besoins particuliers vers le service correspondant.",
];
const title='Réparation de vélos à Arras dans notre atelier';
const description='Notre atelier de réparation de vélos à Arras vérifie les freins, les roues et la transmission. Contactez notre équipe pour préparer votre visite.';
const body=`<h1>Réparation de vélos à Arras</h1>${paragraphs.map(p=>`<p>${p}</p>`).join('')}<h2>Préparer votre visite</h2><a href="/contact">Contacter notre atelier</a><img src="/atelier.jpg" alt="Technicien réglant les freins d’un vélo">`;
const document={id:12,kind:'pages',siteUrl:'https://atelier.example',url:'https://atelier.example/reparation/',status:'publish',revision:'a'.repeat(64),
  title:field(title),excerpt:field(''),content:field(body),editor:{kind:'classic',confidence:'confirmed'},editableFields:['title','excerpt','content'],
  metadata:{seo:{source:'unavailable',title:null,description:null,canonicalUrl:null,robotsIndex:null}}};
const html=({head='',main=body,pageTitle=title,pageDescription=description,canonical=document.url,language='fr'}={})=>`<!doctype html><html lang="${language}"><head><title>${pageTitle}</title><meta name="description" content="${pageDescription}"><link rel="canonical" href="${canonical}">${head}</head><body><main>${main}</main></body></html>`;
function audit(options={},override={}){
  const doc={...document,...override};
  return auditWordPressSeo(doc,sanitizeWordPressPreview(html(options),doc.url).metadata);
}
const finding=(result,code)=>result.findings.find(item=>item.code===code);

test('ALT quality distinguishes decoration, placeholders and duplicate labels on distinct WordPress assets',()=>{
  const image=(src,label)=>`<img src="/${src}" alt="${label}">`;
  const decorative='<img role="presentation" src="/separator.png"><img alt="" src="/deco.jpg">';
  const label='Réparation des freins';
  const sizes=['freins.jpg','freins-300x200.jpg','freins-scaled.jpg','freins.jpg?size=large'].map(src=>image(src,label)).join('');
  const healthy=audit({main:body+decorative+sizes});
  assert.equal(finding(healthy,'SEO_IMAGE_ALT').status,'pass');
  assert.equal(healthy.metrics.images.emptyAlt,1);
  assert.equal(healthy.metrics.images.missingAlt,0);
  const poor=audit({main:body+decorative+sizes+image('b.jpg',label)+image('c.jpg',label)+image('x.png','IMG_4096.jpg')+image('y.webp','Photo 12')});
  assert.equal(finding(poor,'SEO_IMAGE_ALT').status,'warning');
  assert.equal(poor.metrics.images.genericAlt,2);
  assert.equal(poor.metrics.images.repeatedAlt,2);
  assert.equal(poor.metrics.images.examples.some(item=>item.alt===label),true);
  assert.ok(poor.score<healthy.score);
  assert.equal(finding(poor,'SEO_IMAGE_ALT').action.kind,'wordpress');
});

test('hidden duplicates, named anchors and decorative images cannot create false issues',()=>{
  const extra='<section hidden><h1>Titre fantôme</h1><h6>Saut</h6><img src="/bad"><a href="">Lien</a></section>'+
    '<div aria-hidden="true"><img src="/icon"><h3>Votre titre ici</h3></div><a id="local">Ancre</a>';
  const result=audit({main:extra+body});
  assert.deepEqual(result.quality,audit().quality);
  assert.equal(result.metrics.images.total,1);
  assert.equal(result.metrics.links.total,1);
  assert.equal(result.metrics.headingCounts.h1,1);
});

test('identical labels for three distinct paths need review, unlike menu copies, fragments and tracking variants',()=>{
  const link=path=>`<a href="/${path}">Voir la prestation</a>`;
  const same=body+link('roues')+link('roues/?utm_source=test')+link('roues#detail')+link('roues/');
  assert.equal(finding(audit({main:same}),'SEO_LINK_TEXT').status,'pass');
  const mixed=audit({main:body+link('roues')+link('freins')+link('cadres/?private=value#private')});
  assert.equal(finding(mixed,'SEO_LINK_TEXT').status,'warning');
  assert.equal(mixed.metrics.linkLabels.ambiguous,3);
  assert.equal(mixed.metrics.linkLabels.issues,3);
  assert.doesNotMatch(JSON.stringify(mixed.metrics.linkLabels),/private/u);
  assert.ok(mixed.score<audit({main:same}).score);
  const downloads='<a href="/documentation.pdf">Télécharger le catalogue</a><a href="#detail">Résumé</a>';
  assert.equal(finding(audit({main:downloads}),'SEO_INTERNAL_LINKS').status,'warning');
});

test('missing samples and incomplete snapshots do not grant passing marks for unobserved data',()=>{
  const empty=audit({main:'<h1>Notre atelier</h1><p>Une courte introduction</p>'});
  for(const key of ['SEO_IMAGE_ALT','SEO_LINK_TEXT','SEO_LINK_TARGET'])assert.equal(finding(empty,key).status,'unknown',key);
  const page=sanitizeWordPressPreview(html(),document.url).metadata;
  const partial=auditWordPressSeo(document,{...page,links:[],content:{...page.content,truncated:true}});
  for(const key of ['SEO_IMAGE_ALT','SEO_H1','SEO_HEADING_ORDER','SEO_WORD_COUNT','SEO_INTERNAL_LINKS'])assert.equal(finding(partial,key).status,'unknown',key);
});

test('small punctuation variations do not conceal copied paragraphs, placeholder headings or repetitive search snippets',()=>{
  const repeated=paragraphs[0].replaceAll('’',"'").replace(/\.$/u,' !');
  const main=body+`<p>${repeated}</p><h2>Préparer votre visite :</h2><h3>Ajoutez votre titre ici</h3>`;
  const pageTitle='Réparation de vélos | Réparation de vélos';
  const pageDescription='Notre atelier répare vos vélos à Arras. Notre atelier répare vos vélos à Arras.';
  const poor=audit({main,pageTitle,pageDescription});
  for(const key of ['SEO_PARAGRAPH_DUPLICATION','SEO_HEADING_ORDER','SEO_TITLE','SEO_DESCRIPTION'])assert.equal(finding(poor,key).status,'warning',key);
  assert.deepEqual(poor.metrics.repeatedHeadings,['Préparer votre visite :']);
  assert.deepEqual(poor.metrics.placeholderHeadings,['Ajoutez votre titre ici']);
  assert.ok(poor.score<audit().score);
  assert.equal(finding(audit({main:'<h3>Rendez-vous</h3><p>Un texte</p>'}),'SEO_HEADING_ORDER').status,'warning');
});

test('terms supplied for rewriting use the audit repetition thresholds and ignore sparse samples',()=>{
  const {seoRepeatedTerms,seoTextRepetition}=load('lib/sites/seoPageQuality.ts');
  assert.deepEqual(seoRepeatedTerms('vélo '.repeat(29),'fr'),[]);
  assert.deepEqual(seoRepeatedTerms(paragraphs.join(' '),'fr'),[]);
  const repeated='vélo '.repeat(18)+'cadre '.repeat(15)+'roue '.repeat(4);
  assert.equal(seoTextRepetition(repeated,'fr').status,'fail');
  assert.deepEqual(seoRepeatedTerms(repeated,'fr'),['velo','cadre']);
});

test('lazy-loaded WordPress emoji markup and hidden text cannot pollute the H1 or mask a real improvement',()=>{
  const icon='<img decoding="async" class="emoji" role="img" src="https://s.w.org/images/core/emoji/16.0.1/svg/1f539.svg" alt="🔹">';
  const heading='<h1>'+icon+'<noscript>'+icon+'</noscript><span hidden>WordPress HTML</span><span aria-hidden="true">icon</span>Mentions<br>légales</h1>';
  const content='<p>Le site présente notre atelier de réparation de vélos à Arras, les horaires de notre équipe, les coordonnées du propriétaire, du responsable de la publication et de la société chargée de son hébergement.</p>';
  const source=heading+content+'<p>'+paragraphs[1]+'</p>';
  const first=audit({main:source});
  assert.equal(first.metrics.headings[0].text,'Mentions légales');
  assert.equal(first.metrics.topicAlignment.h1.terms,2);
  assert.equal(first.metrics.topicAlignment.h1.matched,0);
  assert.equal(finding(first,'SEO_TOPIC_ALIGNMENT').status,'warning');
  const second=audit({main:source.replace('<p>','<p>Ces mentions légales présentent l’éditeur et l’hébergeur du site. ')});
  assert.equal(second.metrics.topicAlignment.h1.matched,2);
  assert.equal(finding(second,'SEO_TOPIC_ALIGNMENT').status,'pass');
  assert.ok(second.score>first.score);
});

test('public technical checks require complete HTML and observable inputs, including old and truncated snapshots',()=>{
  const checks=['SEO_MOBILE_VIEWPORT','SEO_INSECURE_RESOURCES','SEO_FRAGMENT_TARGETS'];
  const fragments=['','<p>Ordinary post fragment</p>',html().split('</body>')[0],
    html({main:'<div>'.repeat(140)+'<a href="#missing">Jump</a>'+'</div>'.repeat(140)}),
    html({main:'<p>'+'a'.repeat(150001)+'</p>'})];
  for(const snapshot of [undefined,...fragments.map(input=>sanitizeWordPressPreview(input,document.url).metadata),
    sanitizeWordPressPreview(html(),document.url,{status:403}).metadata,
    {...sanitizeWordPressPreview(html(),document.url).metadata,publicChecks:undefined}]){
    const audit=auditWordPressSeo(document,snapshot);
    for(const code of checks)assert.equal(finding(audit,code).status,'unknown',code);
    assert.equal(audit.metrics.publicChecks,undefined);
  }
  const empty=audit({main:'<a href="http://external.example/">External link</a>'});
  assert.equal(finding(empty,'SEO_FRAGMENT_TARGETS').status,'unknown');
  assert.equal(finding(empty,'SEO_INSECURE_RESOURCES').status,'unknown');
  for(const code of checks){
    const item=finding(empty,code);
    assert.equal(item.category,'technical');assert.ok(item.weight>0);
    assert.equal(item.action.kind,'wordpress');
  }
});

test('viewport checks recognize adaptable sizing and distinguish fixed, missing and contradictory hints',()=>{
  const viewport=value=>'<meta name="VIEWPORT" content="'+value+'">';
  const status=head=>finding(audit({head}),'SEO_MOBILE_VIEWPORT').status;
  assert.equal(status(''),'warning');
  assert.equal(status(viewport('width = DEVICE-WIDTH, initial-scale=1')),'pass');
  assert.equal(status(viewport('initial-scale=1.0')),'pass');
  assert.equal(status(viewport('width=980, initial-scale=1')),'warning');
  assert.equal(status(viewport('width=980')+viewport('width=device-width')),'unknown');
  assert.ok(audit({head:viewport('width=device-width')}).score>audit({head:viewport('width=980')}).score);
});

test('HTTP resource evidence comes from HTML before preview sanitization and never fetches or discloses a resource URI',async()=>{
  let requests=0;
  const input=html({
    head:'<link rel="stylesheet" href="http://cdn.example/theme.css?token=hidden-value"><link rel="alternate" href="http://skip.example/feed"><script src="http://cdn.example/track.js"></script>',
    main:body+'<a href="http://outside.example/#link">Visit</a><script>var example="http://skip.example";</script>'
      +'<picture><source srcset="data:image/gif;base64,abc 1x, http://cdn.example/photo.jpg 2x"><img src="//cdn.example/secure.jpg" alt="Photo"></picture>'
      +'<iframe src="http://player.example/hidden-path"></iframe><video poster="http://cdn.example/cover.jpg"></video>',
  });
  const {loadWordPressPublicPage}=modules({'./remoteHttp':{
    validatePublicHttpsUrl:url=>new URL(url),
    requestPublicHttpsText:async url=>{assert.equal(url,document.url);requests++;return {status:200,text:input,headers:new Headers()};},
  }})('lib/sites/wordpressPreview.ts');
  const page=await loadWordPressPublicPage(document,{auditOnly:true});
  const actual=auditWordPressSeo(document,page.metadata);
  assert.equal(requests,1);
  assert.equal(finding(actual,'SEO_INSECURE_RESOURCES').status,'warning');
  assert.deepEqual([actual.metrics.publicChecks.resources.checked,actual.metrics.publicChecks.resources.insecure],[7,5]);
  assert.doesNotMatch(JSON.stringify(finding(actual,'SEO_INSECURE_RESOURCES').evidence),/hidden-|skip\.example|outside\.example/);
  assert.doesNotMatch(page.html,/hidden-value|hidden-path|track\.js/);
  const secure=auditWordPressSeo(document,sanitizeWordPressPreview(input.replaceAll('http://','https://'),document.url).metadata);
  assert.equal(finding(secure,'SEO_INSECURE_RESOURCES').status,'pass');
  assert.ok(secure.score>actual.score);
});

test('same-page anchor checks respect the real base URL, query string, decoded IDs, legacy names and technical fragments',()=>{
  const main=body+'<h2 id="réglages">Réglages</h2><a name="legacy"></a>'
    +['#r%C3%A9glages','#legacy','#Missing','#Missing','/reparation/#réglages','/other/#wrong','?p=1#wrong',
      '#','#!','#!/route','#/app','#top','#:~:text=partie','#elementor-action%3Aaction%3Dpopup','#t=20','#invalid%'].map(href=>'<a href="'+href+'">Lien</a>').join('')
    +'<a role="button" href="#toggle">Ouvrir</a><a href="#modal" data-bs-toggle="modal">Ouvrir</a>';
  const result=audit({main});
  assert.deepEqual(result.metrics.publicChecks.fragments,{checked:3,missing:1,examples:['#Missing']});
  assert.equal(finding(result,'SEO_FRAGMENT_TARGETS').status,'warning');
  const repaired=audit({main:main+'<div id="Missing"></div>'});
  assert.equal(finding(repaired,'SEO_FRAGMENT_TARGETS').status,'pass');
  assert.ok(repaired.score>result.score);
  assert.equal(finding(audit({head:'<base href="https://elsewhere.example/">',main}),'SEO_FRAGMENT_TARGETS').status,'unknown');
});

test('page quality separates observed technical and content evidence, with informational editor checks outside the score',()=>{
  const result=audit();
  assert.equal(result.quality.level,'good');
  assert.equal(SEO_PAGE_QUALITY_VERSION,2);assert.equal(result.quality.version,SEO_PAGE_QUALITY_VERSION);
  assert.equal(result.quality.blockers,0);
  assert.equal(result.score,result.quality.score);
  assert.ok(result.quality.contentScore>=85);
  assert.ok(result.quality.technicalScore>=85);
  assert.equal(finding(result,'SEO_STRUCTURED_DATA').status,'unknown','JSON-LD is not a universal requirement');
  const editor=audit({}, {editor:{kind:'unknown',confidence:'unknown'}});
  assert.equal(finding(editor,'SEO_EDITOR_SUPPORT').status,'warning');
  assert.deepEqual(editor.quality,result.quality,'an editing capability does not improve the SEO score');
  assert.equal(result.coverage.total,result.findings.filter(item=>item.weight>0).length);
});

test('different observable defects produce distinct justified scores instead of a fixed high grade',()=>{
  const healthy=audit(), badCanonical=audit({canonical:'https://atelier.example/other-page/'});
  const short=audit({main:'<h1>Réparation de vélos à Arras</h1><p>Notre atelier règle vos freins.</p>'});
  const outsideIndex=audit({head:'<meta name="robots" content="noindex,follow">'});
  assert.equal(finding(badCanonical,'SEO_CANONICAL_TARGET').status,'warning');
  assert.equal(badCanonical.quality.level,'warning');
  assert.ok(badCanonical.score<healthy.score);
  assert.equal(finding(short,'SEO_WORD_COUNT').status,'warning');
  assert.notEqual(short.score,healthy.score);
  assert.equal(outsideIndex.metrics.indexability.indexAllowed,false);
  assert.deepEqual(outsideIndex.quality,healthy.quality,'indexing eligibility cannot alter page quality');
  assert.notDeepEqual(healthy.metrics,short.metrics);
});

test('generic and Googlebot exclusions are aggregated with restrictive precedence, regardless of tag order',()=>{
  for(const head of [
    '<meta name="googlebot" content="noindex">',
    '<meta name="robots" content="index,follow"><meta name="robots" content="noindex">',
    '<meta name="ROBOTS" content="noindex"><meta name="Googlebot" content="index">',
    '<meta name="googlebot-news" content="index"><meta name="googlebot" content="none">',
  ]){
    const result=audit({head});
    assert.equal(result.metrics.indexability.indexAllowed,false);
    const indexability=finding(result,'SEO_INDEXABILITY');
    assert.equal(indexability.status,'warning');assert.equal(indexability.category,'information');
    assert.equal(indexability.weight,0);assert.equal(indexability.blocking,false);assert.equal(indexability.severity,'info');
    assert.deepEqual(result.quality,audit().quality,'a readable noindex page keeps the same quality score');
    assert.ok(indexability.evidence.some(value=>/noindex|none/u.test(value)),'the exclusion remains visible as evidence');
  }
  assert.equal(audit({head:'<meta name="googlebot-news" content="noindex">'}).metrics.indexability.indexAllowed,true,'Google News alone does not exclude regular Web Search');
  for(const header of ['index, noindex','googlebot: noindex, otherbot: index','otherbot: index, googlebot: none'])assert.equal(googleIndexingBlocked(null,header),true);
  assert.equal(googleIndexingBlocked(null,'otherbot: noindex, googlebot: index'),false);
});

test('a deliberately private draft keeps noindex and is never offered as an indexing repair',()=>{
  const result=audit({head:'<meta name="robots" content="noindex">'},{status:'draft'});
  assert.equal(result.quality.blockers,0);
  assert.equal(finding(result,'SEO_INDEXABILITY').status,'pass');
  assert.notEqual(result.quality.level,'blocked');
  assert.match(finding(result,'SEO_INDEXABILITY').recommendation,/Do not remove noindex automatically/);
});

test('a successfully read public head is authoritative when REST robots metadata disagrees or is stale',()=>{
  const restNoindex={...document,metadata:{seo:{source:'yoast-head',title,description,canonicalUrl:document.url,robotsIndex:'noindex,follow'}}};
  const observed=sanitizeWordPressPreview(html(),document.url).metadata;
  const publicAudit=auditWordPressSeo(restNoindex,observed);
  assert.equal(observed.robots,null);assert.equal(publicAudit.metrics.indexability.indexAllowed,true);
  assert.equal(publicAudit.quality.blockers,0);assert.equal(finding(publicAudit,'SEO_INDEXABILITY').status,'pass');
  assert.ok(finding(publicAudit,'SEO_INDEXABILITY').evidence.includes('Robots: not specified'));
  assert.ok(finding(publicAudit,'SEO_INDEXABILITY').evidence.includes('Robots source: public-html-and-http-header'));
  assert.ok(!finding(publicAudit,'SEO_INDEXABILITY').evidence.some(value=>value.includes('noindex')),'no invisible REST directive is attributed to the public HTML');
  const restOnly=auditWordPressSeo(restNoindex);
  assert.equal(restOnly.metrics.indexability.indexAllowed,false);assert.equal(restOnly.quality.level,'unknown');
  assert.ok(finding(restOnly,'SEO_INDEXABILITY').evidence.some(value=>value.includes('noindex')),'REST remains evidence when no public response was read');
  assert.ok(finding(restOnly,'SEO_INDEXABILITY').evidence.includes('Robots source: wordpress-readable-metadata'));
  const publicNoindex=auditWordPressSeo(document,sanitizeWordPressPreview(html({head:'<meta name="robots" content="noindex">'}),document.url).metadata);
  assert.equal(publicNoindex.metrics.indexability.indexAllowed,false);assert.deepEqual(publicNoindex.quality,publicAudit.quality);
});

test('independent HTTP robots fields retain their scopes while incomplete indexing evidence stays separate from quality',async()=>{
 const cases=[
  {lines:['bingbot: nofollow','noindex'],blocked:true,truncated:false},
  {lines:['bingbot: noindex, nofollow','googlebot: index'],blocked:false,truncated:false},
  {lines:['bingbot: noindex','googlebot: noindex'],blocked:true,truncated:false},
  {lines:['bingbot: noindex','index'],blocked:false,truncated:true},
  {lines:['noindex',...Array(15).fill('index')],blocked:true,truncated:true},
 ];
 for(const sample of cases){
  const {loadWordPressPublicPage}=modules({'./remoteHttp':{
   validatePublicHttpsUrl:value=>new URL(value),
   requestPublicHttpsText:async()=>({status:200,text:html(),headers:new Headers({'x-robots-tag':sample.lines.join(', ')}),robotsHeaders:{lines:sample.lines,truncated:sample.truncated}}),
  }})('lib/sites/wordpressPreview.ts');
  const page=await loadWordPressPublicPage(document,{auditOnly:true}),result=auditWordPressSeo(document,page.metadata);
  assert.deepEqual(page.metadata.xRobotsTagLines,sample.lines);assert.equal(page.metadata.xRobotsTagTruncated,sample.truncated);
  assert.equal(result.metrics.indexability.indexAllowed,sample.blocked?false:sample.truncated?null:true,JSON.stringify(sample));
  assert.equal(result.quality.blockers,0);assert.deepEqual(result.quality,audit().quality);
  if(sample.truncated&&!sample.blocked){assert.equal(finding(result,'SEO_INDEXABILITY').status,'unknown');assert.ok(finding(result,'SEO_INDEXABILITY').evidence.some(value=>value.includes('safety limit')));}
  if(sample.blocked)assert.equal(finding(result,'SEO_INDEXABILITY').status,'warning');
 }
});

test('main-page repetition and mismatched text cannot receive a good score through valid metadata',()=>{
  const repetitive=audit({main:`<h1>Réparation de vélos à Arras</h1><p>${'banane '.repeat(160)}</p>`});
  assert.equal(finding(repetitive,'SEO_TOPIC_ALIGNMENT').status,'warning');
  assert.equal(finding(repetitive,'SEO_TEXT_REPETITION').status,'fail');
  assert.equal(repetitive.quality.level,'poor');
  assert.ok(repetitive.score<65);
  const duplicated=audit({main:`<h1>Réparation de vélos à Arras</h1>${Array(5).fill(`<p>${paragraphs[0]}</p>`).join('')}`});
  assert.equal(finding(duplicated,'SEO_PARAGRAPH_DUPLICATION').status,'fail');
  assert.notEqual(duplicated.quality.level,'good');
  assert.ok(duplicated.score<audit().score);
});

test('menus, scripts, hidden elements and footers cannot manufacture useful main text or repeated paragraphs',()=>{
  const markup=html({main:'<h1>Réparation de vélos</h1><p>Un rendez-vous pour votre vélo.</p>'})
    .replace('<main>',`<nav>${paragraphs.join(' ')}</nav><main>`)
    .replace('</main>',`<script>${paragraphs.join(' ')}</script><p hidden>${paragraphs[0]}</p></main><footer>${paragraphs.join(' ')}</footer>`);
  const snapshot=sanitizeWordPressPreview(markup,document.url).metadata;
  const result=auditWordPressSeo(document,snapshot);
  assert.equal(snapshot.content.source,'main');
  assert.equal(snapshot.content.paragraphs.length,1);
  assert.ok(result.metrics.wordCount<20);
  assert.equal(finding(result,'SEO_WORD_COUNT').status,'warning');
  assert.ok(!snapshot.content.text.includes('transmission'));
});

test('unknown observations stay explicit and cannot become a green grade',()=>{
  const result=auditWordPressSeo(document);
  assert.equal(result.quality.level,'unknown');
  assert.equal(finding(result,'SEO_INDEXABILITY').status,'unknown');
  assert.equal(finding(result,'SEO_LANGUAGE').status,'unknown');
  assert.ok(result.quality.known<result.quality.total);
  const noData=assessSeoPageQuality([{status:'unknown',category:'technical',weight:20}]);
  assert.deepEqual(noData,{version:2,level:'unknown',score:null,technicalScore:null,contentScore:null,blockers:0,known:0,total:1});
});

test('lexical consistency tolerates basic French inflections and stays advisory for ambiguous short names',()=>{
  const prose='La réparation automobile commence par une vérification des composants. Notre équipe examine le véhicule et présente les interventions proposées. Le client reçoit les explications utiles avant le démarrage des travaux. '+paragraphs[1];
  assert.equal(seoTopicAlignment('Réparations automobiles',prose,'fr').status,'pass');
  assert.equal(seoTopicAlignment('DS 3',prose,'fr').status,'unknown');
  assert.equal(seoTopicAlignment('Réparation automobile','La boulangerie prépare quotidiennement du pain. '+paragraphs[2],'fr').status,'warning');
});

test('a descriptive H1 cannot validate an unrelated search title and the opposite mismatch stays visible too',()=>{
  const unrelated='Boulangerie artisanale pains frais croissants pâtisserie Paris';
  const unrelatedTitle=audit({pageTitle:unrelated});
  assert.equal(finding(unrelatedTitle,'SEO_TOPIC_ALIGNMENT').status,'warning');
  assert.ok(finding(unrelatedTitle,'SEO_TOPIC_ALIGNMENT').evidence.some(value=>value.startsWith('Lexical title terms')&&value.includes('0/')));
  assert.notEqual(unrelatedTitle.quality.level,'good');
  const unrelatedHeading=audit({main:body.replace('<h1>Réparation de vélos à Arras</h1>',`<h1>${unrelated}</h1>`)});
  assert.equal(finding(unrelatedHeading,'SEO_TOPIC_ALIGNMENT').status,'warning');
  assert.ok(finding(unrelatedHeading,'SEO_TOPIC_ALIGNMENT').evidence.some(value=>value.startsWith('Lexical H1 terms')&&value.includes('0/')));
  assert.notEqual(unrelatedHeading.quality.level,'good');
});

test('JSON-LD syntax, language and canonical checks report only what was actually inspected',()=>{
  const valid=audit({head:'<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Atelier"}</script>'});
  assert.equal(finding(valid,'SEO_STRUCTURED_DATA').status,'pass');
  assert.equal(finding(audit({head:'<script type="application/ld+json">{broken}</script>'}),'SEO_STRUCTURED_DATA').status,'warning');
  assert.equal(finding(audit({language:''}),'SEO_LANGUAGE').status,'unknown');
  assert.equal(finding(audit({language:'bad_language'}),'SEO_LANGUAGE').status,'warning');
  const original=JSON.stringify(document);
  const canonical=audit({canonical:'https://atelier.example/canonical-choice/'});
  assert.equal(finding(canonical,'SEO_CANONICAL_TARGET').blocking,false);
  assert.match(finding(canonical,'SEO_CANONICAL_TARGET').recommendation,/deliberate duplicate-page/);
  assert.equal(JSON.stringify(document),original,'an audit cannot alter a deliberate canonical or other content');
});

test('a failed public HTTP response preserves the indexing observation and makes page quality explicitly partial',()=>{
  const metadata=sanitizeWordPressPreview('',document.url,{status:404,xRobotsTag:null}).metadata;
  const result=auditWordPressSeo(document,metadata);
  assert.equal(result.publicPage.status,404);
  assert.equal(result.metrics.indexability.indexAllowed,false);
  assert.equal(result.quality.level,'unknown');assert.equal(result.quality.blockers,0);
  assert.equal(finding(result,'SEO_TITLE').status,'unknown');
  assert.equal(finding(result,'SEO_CANONICAL').status,'unknown');
});

test('only an audit preserves failed HTTP evidence while the preview retains its original rejection',async()=>{
  let requests=0;
  const {loadWordPressPublicPage}=modules({'./remoteHttp':{
    validatePublicHttpsUrl:value=>new URL(value),
    requestPublicHttpsText:async(url,options)=>{
      assert.equal(url,document.url);assert.equal(options.timeoutMs,12000);assert.equal(options.maxBytes,2*1024*1024);
      requests++;return {status:403,text:'<h1>Access denied</h1>',headers:new Headers({'x-robots-tag':'noindex'})};
    },
  }})('lib/sites/wordpressPreview.ts');
  await assert.rejects(loadWordPressPublicPage(document),{code:'WP_CONTENT_FIELD_UNAVAILABLE'});
  const observed=await loadWordPressPublicPage(document,{auditOnly:true});
  assert.equal(observed.metadata.status,403);
  assert.equal(observed.metadata.xRobotsTag,'noindex');
  assert.ok(!observed.html.includes('Access denied'),'the error page is not substituted for the actual document');
  assert.equal(auditWordPressSeo(document,observed.metadata).quality.level,'unknown');
  assert.equal(requests,2);
});

test('model two scores actual quality defects without an indexing veto or a constant blocked grade',()=>{
  const healthy=assessSeoPageQuality([{status:'fail',blocking:true,category:'technical',weight:20},{status:'pass',category:'technical',weight:20},{status:'pass',category:'content',weight:20}]);
  const poor=assessSeoPageQuality([{status:'fail',blocking:true,category:'technical',weight:20},{status:'warning',category:'technical',weight:20},{status:'warning',category:'content',weight:20}]);
  assert.equal(healthy.level,'poor');assert.equal(poor.level,'poor');
  assert.equal(healthy.blockers,0);assert.equal(poor.blockers,0);
  assert.ok(healthy.score>poor.score);
  assert.notEqual(healthy.technicalScore,poor.technicalScore);
});

test('indexation never changes quality differences or invents a pass on poorly readable pages',()=>{
  const noindex='<meta name="robots" content="noindex,follow">',before=JSON.stringify(document);
  const good=audit({head:noindex}),canonical=audit({head:noindex,canonical:'https://atelier.example/elsewhere/'});
  const repeatedMain=`<h1>Réparation de vélos à Arras</h1><p>${'banane '.repeat(160)}</p>`;
  const repetitive=audit({head:noindex,main:repeatedMain}),indexableRepetitive=audit({main:repeatedMain});
  assert.ok(good.score>canonical.score);assert.ok(canonical.score>repetitive.score);
  assert.deepEqual(repetitive.quality,indexableRepetitive.quality);
  const information={status:'fail',category:'information',weight:100,blocking:true};
  const signals=[{status:'pass',category:'technical',weight:10},{status:'pass',category:'content',weight:10}];
  assert.deepEqual(assessSeoPageQuality([...signals,information]),assessSeoPageQuality(signals));
  const restDocument={...document,metadata:{seo:{source:'yoast-head',title,description,canonicalUrl:document.url,robotsIndex:null}}};
  const unavailable=auditWordPressSeo(restDocument,sanitizeWordPressPreview('',document.url,{status:403}).metadata);
  assert.equal(unavailable.quality.level,'unknown','a rich REST response does not prove that the public HTML was inspected');
  assert.equal(JSON.stringify(document),before,'neither robots directives nor page fields are edited by scoring');
});
