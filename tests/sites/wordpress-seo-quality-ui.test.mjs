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
const base={level:'good',score:94,technicalScore:95,contentScore:93,blockers:0,known:16,total:18};
const audit={contentRevision:document.revision,score:94,quality:base,coverage:{known:16,unknown:2,total:18},findings:[]};
const render=(value=audit)=>renderToStaticMarkup(React.createElement(Seo,{audit:value,document,focus:'',draft:null,canGenerate:true,
  onFocusChange(){},onDraftChange(){},onRecommend(){throw Error('Background AI must never run');}}));

test('SEO status and limits explain measured quality rather than treating a raw number as green',()=>{
  const good=render();
  assert.match(good,/data-quality="good"/);assert.match(good,/Bon/);assert.match(good,/Contrôles techniques/);assert.match(good,/Contrôles du contenu/);
  assert.match(good,/16\/18/);assert.match(good,/Core Web Vitals/);assert.match(good,/sans IA/);
  assert.match(good,/poids différents/);assert.match(good,/ne recalcule pas l’audit/);
  const legacy=render({...audit,quality:undefined,score:100});
  assert.match(legacy,/data-quality="unknown"/);assert.match(legacy,/Non évalué/);assert.doesNotMatch(legacy,/>100<\/strong>/);
  const stale=render({...audit,contentRevision:'b'.repeat(64)});
  assert.match(stale,/data-quality="unknown"/);assert.match(stale,/Le contenu a changé/);
  const blocked=render({...audit,score:35,quality:{...base,level:'blocked',score:35,blockers:1},findings:[{code:'SEO_INDEXABILITY',status:'fail',category:'technical',blocking:true,evidence:[],action:null}]});
  assert.match(blocked,/data-quality="blocked"/);assert.match(blocked,/data-blocking="true"/);assert.match(blocked,/Bloqué/);
});

test('all supported languages have named grades, honest limits and explanations for every new criterion',()=>{
  for(const locale of ['fr-FR','en-US','de-DE','es-ES','it-IT','nl-NL','pt-PT','tr-TR','zh-CN','th-TH']){
    const copy=wordPressSeoQualityCopy(locale);
    for(const [key,value] of Object.entries(copy)) if(key!=='findings') assert.ok(typeof value==='string'&&value.length>0,`${locale}.${key}`);
    assert.equal(Object.keys(copy.findings).length,8);
    for(const [code,item] of Object.entries(copy.findings)) assert.ok(item.title.length>2&&item.advice.length>20,`${locale}.${code}`);
    assert.notEqual(copy.good,copy.blocked);
    assert.notEqual(copy.unknown,copy.good);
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

test('quality presentation keeps blocked, poor and unknown distinct without trusting incomplete good grades',()=>{
  assert.equal(checkedWordPressSeoQuality(undefined),null);
  assert.equal(checkedWordPressSeoQuality({...base,technicalScore:20}),null);
  assert.equal(checkedWordPressSeoQuality({...base,known:2}),null);
  assert.equal(checkedWordPressSeoQuality({...base,blockers:1}).level,'blocked');
  for(const [level,tone] of [['good','good'],['warning','improve'],['poor','low'],['blocked','low'],['unknown','unknown']]) assert.equal(wordPressSeoQualityTone(level),tone);
});
