import test from 'node:test';
import assert from 'node:assert/strict';
import {modules} from './page-selection.fixture.mjs';

const load=modules();
const {auditWordPressSeo}=load('lib/sites/wordpressSeo.ts');
const {isRelevantHeadingRepair}=load('lib/sites/wordpressHeadingRelevance.ts');
const {sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
const {assessSeoPageQuality}=load('lib/sites/seoPageQuality.ts');
const field=value=>({raw:value,rendered:value,rawTruncated:false,renderedTruncated:false});
const url='https://atelier.example/bruay/';
const title='Maçon à Bruay-sur-l’Escaut';
const pieces=['Pourquoi choisir un Paysagiste de confiance','à Bruay-sur-l’Escaut','pour votre jardin ?'];
const bad=pieces.join(' ');
const good='Pourquoi choisir un maçon de confiance à Bruay-sur-l’Escaut pour vos travaux de maçonnerie ?';
const card='✅ Une expertise complète en maçonnerie';
const work='Nous maîtrisons l’ensemble des travaux essentiels : gros œuvre, rénovation, murs, dalles, béton, extensions et finitions. Cette polyvalence garantit une réalisation soignée.';
const description='Notre entreprise de maçonnerie intervient à Bruay-sur-l’Escaut pour vos travaux de rénovation et de construction.';
const code='SEO_HEADING_RELEVANCE';
const finding=audit=>audit.findings.find(item=>item.code===code);
function fixture({heading=bad,level=2,mainTitle=title,pageTitle=title,language='fr-FR',
  before='',after='',section='<h3>'+card+'</h3><p>'+work+'</p>',theme='',suffix='',hide='',htmlHeading=heading}={}){
  const content='<h1>'+mainTitle+'</h1>'+before+'<h'+level+' '+hide+'>'+htmlHeading+'</h'+level+'>'+section+after;
  const html='<html lang="'+language+'"><head><title>'+pageTitle+'</title><meta name="description" content="'+description+'"><link rel="canonical" href="'+url+'"></head><body>'+
    theme+'<main>'+content+'</main>'+suffix+'</body></html>';
  const document={id:12,kind:'pages',status:'publish',revision:'a'.repeat(64),siteUrl:'https://atelier.example',url,
    title:field(mainTitle),excerpt:field(''),content:field(content),editor:{kind:'classic',confidence:'confirmed'},editableFields:['title','excerpt','content'],
    metadata:{seo:{source:'unavailable',title:null,description:null,canonicalUrl:null,robotsIndex:null}}};
  const page=sanitizeWordPressPreview(html,url).metadata;
  return {document,page,audit:auditWordPressSeo(document,page)};
}

test('a split Elementor H2 promising a different trade lowers the public grade despite a matching place name',()=>{
  const htmlHeading=pieces[0]+' <span>'+pieces[1]+'</span><span> '+pieces[2]+'</span><br>';
  const {audit,page}=fixture({htmlHeading,theme:'<header><h2>Présentation</h2></header>'});
  assert.ok(page.content.text.includes(bad),'the intertitle itself is part of the rendered main text');
  const issue=finding(audit);
  assert.equal(issue.status,'warning');
  assert.equal(issue.category,'content');
  assert.equal(issue.weight,10);
  const [detail]=audit.metrics.headingRelevance;
  assert.equal(detail.index,2);
  assert.equal(page.headings[detail.index].text,bad);
  assert.equal(detail.level,2);
  assert.equal(detail.text,bad);
  assert.ok(detail.topic.includes('Maçon'));
  assert.ok(detail.topic.includes('maçonnerie'));
  assert.deepEqual(detail.unsupported,['Paysagiste','jardin']);
  assert.ok(detail.support[0].includes(card));
  assert.ok(detail.support.some(text=>text.includes('béton')));
  assert.match(issue.evidence.join(' '),/Paysagiste.+Maçon.+maçonnerie/u);
  assert.doesNotMatch(issue.recommendation,/paysagiste|jardin/iu);
  const healthy=fixture({heading:good,theme:'<header><h2>Présentation</h2></header>'}).audit;
  assert.equal(finding(healthy).status,'pass');
  assert.equal(finding(healthy).weight,0);
  assert.deepEqual(healthy.quality,assessSeoPageQuality(healthy.findings.filter(item=>item.code!==code)));
  assert.ok(audit.score<healthy.score);
});

test('only an exact writable H2 can receive a heading repair, including one title split across several Elementor leaves',()=>{
  const {serializeElementorItems}=load('lib/sites/wordpressElementor.ts');
  const {wordPressSeoSources,sourceMatchesFinding}=load('lib/sites/wordpressSeoOptimization.ts');
  const {document,page}=fixture();
  const build=items=>({...document,editor:{kind:'elementor',confidence:'confirmed'},
    content:field(serializeElementorItems(items)),elementor:{revision:'b'.repeat(64),items}});
  const items=pieces.map((text,index)=>({key:'header:title:'+index,text}));
  items.push({key:'lower:title_text:0',text:card},{key:'lower:description_text:0',text:work});
  const editable=build(items);
  const audit=auditWordPressSeo(editable,page);
  assert.equal(finding(audit).action.kind,'ai');
  assert.match(finding(audit).action.instruction,/^\[SEO:content\] SEO_HEADING_RELEVANCE /u);
  const targets=wordPressSeoSources(editable,page.content,page.headings,page.links,audit.metrics.headingRelevance);
  assert.deepEqual(targets.filter(source=>sourceMatchesFinding(source,code)).map(source=>[source.index,source.key]),
    [[1,'header:title:0'],[1,'header:title:1'],[1,'header:title:2']]);
  const mixed=build(items.map((item,index)=>index===2?{...item,key:'other:title:0'}:item));
  assert.equal(finding(auditWordPressSeo(mixed,page)).action.kind,'wordpress');
  assert.equal(finding(auditWordPressSeo({...document,editableFields:['title']},page)).action.kind,'wordpress');
});

test('genuine heading repairs require the supported trade and reject an extra or disguised occupation',()=>{
  const [issue]=fixture().audit.metrics.headingRelevance;
  for(const next of [good,'Pourquoi faire appel à un maçon à Bruay-sur-l’Escaut ?','Notre expertise en maçonnerie','Nos maçons à Bruay-sur-l’Escaut']){
    assert.equal(isRelevantHeadingRepair(issue,next),true,next);
  }
  for(const next of [bad,'Nos services',bad+' Maçonnerie','Un maçon pour votre jardin','Maçon et jardinier',
    'Votre maçon paysagiste','Nos maçons et plombiers','Votre expert en maçonnerie et en astrophysique','Un électricien à Bruay-sur-l’Escaut','']){
    assert.equal(isRelevantHeadingRepair(issue,next),false,next);
  }
});

test('H2/H3 use their own section including child headings, and report exact zero-based positions for distinct unsupported claims',()=>{
  const second='Votre plombier à Bruay-sur-l’Escaut pour vos canalisations';
  const {audit}=fixture({before:'<h2>Un accompagnement local</h2><p>Notre entreprise de maçonnerie travaille sur rendez-vous.</p>',
    after:'<h2>Nos conseils</h2><h3>'+second+'</h3><p>Un maçon vérifie les murs et les fondations.</p>'});
  assert.deepEqual(audit.metrics.headingRelevance.map(({index,level,text})=>[index,level,text]),[[2,2,bad],[5,3,second]]);
  const noLocalEvidence=fixture({before:'<p>Notre activité de maçonnerie est détaillée ci-dessous, étape par étape et selon le projet que vous avez en tête.</p>',
    section:'<p>Contactez nos équipes locales.</p><h2>Notre savoir-faire</h2><p>Nos maçons rénovent les murs.</p>'}).audit;
  assert.equal(finding(noLocalEvidence).status,'pass','a neighbouring H2 is not evidence about the previous section');
});

test('the signal is independent of the original town and profession, handles accents and does not rely on an exact headline',()=>{
  const {audit}=fixture({mainTitle:'Artisan plombier à Roubaix',pageTitle:'Plomberie à Roubaix',heading:'Contactez votre ÉLECTRICIEN pour votre éclairage',level:3,
    section:'<p>Notre plombier répare les fuites et débouche les canalisations de votre logement à Roubaix.</p>'});
  assert.equal(finding(audit).status,'warning');
  assert.deepEqual(audit.metrics.headingRelevance[0].unsupported,['ÉLECTRICIEN','éclairage']);
  const english=fixture({language:'en-GB',mainTitle:'Roofing in Leeds',pageTitle:'Your local roofer in Leeds',heading:'Why choose a plumber in Leeds for your pipes?',
    section:'<p>Our experienced roofer inspects damaged tiles and repairs the roof after storms and high winds.</p>'}).audit;
  assert.equal(finding(english).status,'warning');
  assert.equal(isRelevantHeadingRepair(english.metrics.headingRelevance[0],'Why choose a local roofer in Leeds?'),true);
});

test('legitimate services, surrounding prose, ambiguous theme duplicates and unrelated templates never trigger a penalty',()=>{
  for(const options of [
    {heading:'Nos travaux de maçonnerie pour votre jardin'},
    {heading:'Nos partenaires paysagistes pour votre jardin'},
    {heading:'Pourquoi choisir un maçon ou un paysagiste ?'},
    {heading:'Terrasses, murs de jardin et accès extérieurs'},
    {heading:'Prestations extérieures',before:'<p>'+bad+'</p>'},
    {heading:'Nos services',theme:'<header><h2>'+bad+'</h2></header>',suffix:'<footer><h2>'+bad+'</h2></footer>'},
    {before:'<p>Notre paysagiste intervient également pour la création de jardins.</p>'},
    {before:'<p>Nous proposons la tonte et les plantations de haies.</p>'},
    {before:'<h2>Nos prestations de jardinage</h2>'},
    {pageTitle:'Maçonnerie et paysagisme à Bruay-sur-l’Escaut'},
    {mainTitle:'Maçon et jardinier à Bruay-sur-l’Escaut'},
    {theme:'<header><h2>'+bad+'</h2></header>'},
    {suffix:'<footer><h2>'+bad+'</h2></footer>'},
    {hide:'aria-hidden="true"'},
  ]){
    const {audit}=fixture(options);
    assert.ok(!audit.metrics.headingRelevance?.length,JSON.stringify(options));
    assert.deepEqual(audit.quality,assessSeoPageQuality(audit.findings.filter(item=>item.code!==code)));
  }
});

test('insufficient evidence, divergent H1 and title, truncated or unavailable pages keep the original controls and score',()=>{
  const {document,page}=fixture();
  for(const audit of [
    fixture({section:'<h3>'+card+'</h3>'}).audit,
    fixture({pageTitle:'Bienvenue à Bruay-sur-l’Escaut'}).audit,
    fixture({mainTitle:'Les services de notre équipe'}).audit,
    fixture({before:'<h1>Autre métier</h1>'}).audit,
    fixture({section:'<p>Notre entreprise dispose de plusieurs équipes professionnelles et intervient sur rendez-vous pour vous conseiller.</p>'}).audit,
    auditWordPressSeo(document),
    auditWordPressSeo(document,{...page,status:404}),
    auditWordPressSeo(document,{...page,content:{...page.content,truncated:true}}),
    auditWordPressSeo(document,{...page,headCounts:{...page.headCounts,title:2}}),
  ]){
    assert.equal(finding(audit),undefined);
    assert.equal(audit.findings.length,23);
    assert.equal(audit.score,assessSeoPageQuality(audit.findings).score);
  }
});
