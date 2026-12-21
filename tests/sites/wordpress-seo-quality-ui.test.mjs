import test from 'node:test';
import assert from 'node:assert/strict';
import {modules,require} from './page-selection.fixture.mjs';

const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const language='fr-FR';
const load=modules({'next-intl':{useLocale:()=>language,useTranslations:()=>key=>key}});
const {wordPressSeoQualityCopy}=load('app/dashboard/sites/wordPressSeoCopy.ts');
const {checkedWordPressSeoQuality,wordPressSeoQualityTone}=load('app/dashboard/sites/wordPressSeoQuality.ts');
const Seo=load('app/dashboard/sites/WordPressSeo.tsx').default;
const field=value=>({raw:value,rendered:value});
const document={id:12,kind:'pages',status:'publish',siteUrl:'https://atelier.example',url:'https://atelier.example/accueil/',revision:'a'.repeat(64),
  title:field('Atelier local'),excerpt:field('Prestations de notre atelier'),content:field('<h1>Atelier local</h1><p>Nos prestations de création.</p>'),
  editor:{kind:'classic'},editableFields:['title','excerpt','content'],metadata:{seo:{source:'unavailable'}}};
const base={version:2,level:'good',score:94,technicalScore:95,contentScore:93,blockers:0,known:16,total:18};
const audit={contentRevision:document.revision,score:94,quality:base,coverage:{known:16,unknown:2,total:18},findings:[]};
const render=(value=audit)=>renderToStaticMarkup(React.createElement(Seo,{audit:value,document,focus:'',draft:null,canGenerate:true,
  onFocusChange(){},onDraftChange(){},onRecommend(){throw Error('Background AI must never run');}}));

test('SEO status and limits explain measured quality rather than treating a raw number as green',()=>{
  const good=render();
  assert.match(good,/data-quality="good"/);assert.match(good,/Qualité de la page/);assert.match(good,/Contrôles techniques/);assert.match(good,/Contrôles du contenu/);
  assert.match(good,/16\/18/);assert.match(good,/data-seo-report/);assert.match(good,/ne recalcule pas l’audit/);
  // The detailed explanation mounts on the report tab, exercised in both browser engines.
  const report=wordPressSeoQualityCopy(language);
  assert.match(report.limits,/Core Web Vitals/);assert.match(report.limits,/sans IA/);
  assert.match(report.criteria,/poids différents/);
  const legacy=render({...audit,quality:undefined,score:100});
  assert.match(legacy,/data-quality="unknown"/);assert.match(legacy,/Non évalué/);assert.doesNotMatch(legacy,/>100<\/strong>/);
  const stale=render({...audit,contentRevision:'b'.repeat(64)});
  assert.match(stale,/data-quality="unknown"/);assert.match(stale,/Le contenu a changé/);
  const noindex=render({...audit,metrics:{title:{value:null},description:{value:null},wordCount:0,indexability:{indexAllowed:false,robots:'noindex,follow'},headings:[],headingCounts:{h1:0},images:{total:0},links:{total:0}},findings:[{code:'SEO_INDEXABILITY',status:'warning',category:'information',blocking:false,evidence:[],action:null}]});
  assert.match(noindex,/data-quality="good"/);assert.match(noindex,/data-status="information"/);assert.match(noindex,/Hors indexation \(noindex\)/);
  assert.match(noindex,/Informations Google/);assert.doesNotMatch(noindex,/Bloqué|data-blocking="true"/);assert.match(noindex,/>94<\/strong>/);
});

test('all supported languages have named grades, honest limits and explanations for every new criterion',()=>{
  for(const locale of ['fr-FR','en-US','de-DE','es-ES','it-IT','nl-NL','pt-PT','tr-TR','zh-CN','th-TH']){
    const copy=wordPressSeoQualityCopy(locale);
    for(const [key,value] of Object.entries(copy)) if(key!=='findings') assert.ok(typeof value==='string'&&value.length>0,`${locale}.${key}`);
    assert.equal(Object.keys(copy.findings).length,12);
    for (const code of ['SEO_MOBILE_VIEWPORT','SEO_INSECURE_RESOURCES','SEO_FRAGMENT_TARGETS','SEO_HEADING_RELEVANCE']) assert.ok(copy.findings[code],code);
    for (const label of [copy.suspect,copy.activity,copy.fixHeadings]) assert.ok(label.trim().length>0,locale);
    for(const [code,item] of Object.entries(copy.findings)) assert.ok(item.title.length>2&&item.advice.length>20,`${locale}.${code}`);
    assert.notEqual(copy.good,copy.blocked);
    assert.notEqual(copy.unknown,copy.good);
  }
});

test('link labels report generic and missing names with their destinations, independently of target validity',()=>{
  const {auditWordPressSeo}=load('lib/sites/wordpressSeo.ts');
  const {sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
  const readable={...document,metadata:{seo:{source:'unavailable',title:null,description:null,canonicalUrl:null,robotsIndex:null}}};
  const check=links=>auditWordPressSeo(readable,sanitizeWordPressPreview('<html><body><main>'+links+'</main></body></html>',document.url).metadata);
  const only=(value,code='SEO_LINK_TEXT')=>render({...value,findings:value.findings.filter(f=>f.code===code)});
  const generic='<a href="/maconnerie-a-valenciennes/?source=private-query#private-fragment">En savoir plus</a>';
  const named='<a href="/atelier/">Notre atelier</a>';
  const external='<a href="https://partner.example/">Nos partenaires</a>';
  const home=check(generic+named.repeat(102)+external.repeat(7)+'<a href="tel:123">Appeler notre équipe</a>'.repeat(11));
  assert.equal(home.metrics.links.emptyText,0);
  const html=only(home);
  assert.match(html,/Liens · À améliorer/);
  assert.match(html,/>1 \/ 121</);
  assert.match(html,/En savoir plus<small>\/maconnerie-a-valenciennes\/<\/small>/);
  assert.doesNotMatch(html,/0 \/ 121|103 internes|7 externes|private-query|private-fragment/);
  assert.match(only({...home,metrics:{...home.metrics,linkLabels:undefined}}),/>1 \/ 121</,'older reports still account for generic labels');
  const many=check('<a href="/services/"></a>'+generic.repeat(12)+named);
  assert.equal(many.metrics.linkLabels.examples.length,10);
  assert.match(only(many),/>13 \/ 14</,'the issue count includes missing labels and goes beyond the example limit');
  assert.match(only(many),/<small>\/services\/<\/small>/);
  assert.doesNotMatch(only({...many,metrics:{...many.metrics,linkLabels:undefined}}),/11 \/ 14/,'a truncated legacy sample is not an exact total');
  const broken=only(check(named+external+'<a href="">Nos actualités</a>'),'SEO_LINK_TARGET');
  assert.match(broken,/1 internes · 1 externes/);
  assert.match(broken,/1 invalides/);
});

test('a public HTTP 403 without a Google noindex instruction stays unconfirmed and preserves the HTTP evidence',()=>{
  const {auditWordPressSeo}=load('lib/sites/wordpressSeo.ts');
  const {sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
  const readable={...document,metadata:{seo:{source:'unavailable',title:null,description:null,canonicalUrl:null,robotsIndex:null}}};
  for(const xRobotsTag of [null,'bingbot: noindex']){
    const preview=sanitizeWordPressPreview('<html><body>Access denied</body></html>',document.url,{status:403,xRobotsTag});
    const value=auditWordPressSeo(readable,preview.metadata);
    assert.equal(value.metrics.indexability.indexAllowed,false,'HTTP denial is separate from a robots instruction');
    const html=render(value);
    assert.match(html,/Consigne d’indexation non confirmée/);
    assert.doesNotMatch(html,/Hors indexation \(noindex\)/);
    assert.doesNotMatch(html,/Page publique analysée/);
    assert.match(html,/HTTP 403/);assert.match(html,/HTTP: 403/);
  }
});

test('legacy findings without an evidence array keep the SEO form readable while valid evidence remains available',()=>{
  for(const code of ['SEO_INDEXABILITY','SEO_TOPIC_ALIGNMENT']){
    for(const evidence of [undefined,null,'legacy text',{length:1}]){
      const finding={code,status:'warning',...(evidence===undefined?{}:{evidence})};
      const html=render({...audit,quality:undefined,findings:[finding]});
      assert.match(html,/Expression cible/);assert.match(html,/Aperçu dans les résultats Google/);
      assert.match(html,/data-quality="unknown"/);
      assert.doesNotMatch(html,/Éléments lus/,'malformed legacy evidence does not produce an empty or broken disclosure');
    }
  }
  const html=render({...audit,findings:[{code:'SEO_INDEXABILITY',status:'warning',evidence:['HTML robots: index,follow','HTTP X-Robots-Tag: noindex']}]});
  assert.match(html,/Éléments lus/);assert.match(html,/HTML robots: index,follow/);assert.match(html,/HTTP X-Robots-Tag: noindex/);
});

test('quality presentation rejects old models and incomplete good grades without reviving an indexing penalty',()=>{
  assert.equal(checkedWordPressSeoQuality(undefined),null);
  assert.equal(checkedWordPressSeoQuality({...base,version:1}),null);
  assert.equal(checkedWordPressSeoQuality({...base,version:undefined}),null);
  assert.equal(checkedWordPressSeoQuality({...base,technicalScore:20}),null);
  assert.equal(checkedWordPressSeoQuality({...base,known:2}),null);
  assert.equal(checkedWordPressSeoQuality({...base,blockers:1}),null);
  for(const [level,tone] of [['good','good'],['warning','improve'],['poor','low'],['blocked','low'],['unknown','unknown']]) assert.equal(wordPressSeoQualityTone(level),tone);
});
