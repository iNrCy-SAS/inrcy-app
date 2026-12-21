import test from 'node:test';
import assert from 'node:assert/strict';
import {ACCOUNT,chromium,webkit,site,doc,field,words,openFixture} from './wordpress-connection.fixture.mjs';
import {modules} from './page-selection.fixture.mjs';

const load=modules(),{auditWordPressSeo}=load('lib/sites/wordpressSeo.ts'),{sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
const modifiedAt='2026-12-01T10:00:00Z';
const document={...doc,id:13,modifiedAt,url:'https://atelier.example/services/',title:field('Les services de notre atelier local'),
  metadata:{seo:{source:'unavailable',title:null,description:null,canonicalUrl:null,robotsIndex:null}}};
const preview=sanitizeWordPressPreview('<!doctype html><html lang="fr"><head><title>Les services de notre atelier local</title><meta name="robots" content="noindex,follow"><link rel="canonical" href="https://atelier.example/services/"></head><body><main><h1>Les services de notre atelier local</h1><p>Notre atelier accompagne vos projets de création avec des prestations adaptées à chaque demande.</p><a href="/contact">Contacter notre atelier</a></main></body></html>',document.url);
const audit=auditWordPressSeo(document,preview.metadata);

for(const engine of [chromium,webkit])test(engine.name()+' WordPress badges show numbers only and separate noindex from page quality without a paid request',async()=>{
  const browser=await engine.launch();
  try{
    const {page,requests,errors}=await openFixture(browser,site,request=>{
      if(request.path.endsWith('/content'))return {ok:true,accountId:ACCOUNT,kind:'pages',page:1,perPage:10,totalPages:1,total:3,
        items:[12,13,14].map(id=>({id,title:`Page ${id}`,slug:`page-${id}`,status:'publish',modifiedAt}))};
      if(request.path.endsWith('/seo-scores'))return {ok:true,accountId:ACCOUNT,kind:'pages',connectionId:site.id,connectionVersion:site.version,scores:[
        {id:12,status:'publish',modifiedAt,revision:doc.revision,score:94,quality:{version:2,level:'good',score:94,technicalScore:95,contentScore:93,blockers:0,known:16,total:18}},
        {id:13,status:'publish',modifiedAt,revision:document.revision,score:audit.score,quality:audit.quality},
        {id:14,status:'publish',modifiedAt,revision:doc.revision,score:96},
      ]};
      if(request.path.endsWith('/pages/13/audit'))return {ok:true,accountId:ACCOUNT,audit,document};
      if(request.path.endsWith('/pages/13'))return {ok:true,accountId:ACCOUNT,document};
      if(request.path.endsWith('/pages/13/preview'))return {ok:true,accountId:ACCOUNT,preview:{...preview,revision:document.revision,scriptsDisabled:true}};
    });
    const good=page.locator('[data-wordpress-seo-score="12"]'),blocked=page.locator('[data-wordpress-seo-score="13"]'),legacy=page.locator('[data-wordpress-seo-score="14"]');
    await page.waitForFunction(()=>document.querySelector('[data-wordpress-seo-score="12"]')?.textContent==='94/100');
    assert.equal(await good.getAttribute('data-tone'),'good');assert.equal(await good.textContent(),'94/100');
    assert.equal(await blocked.textContent(),`${audit.score}/100`);assert.notEqual(await blocked.getAttribute('data-quality'),'blocked');
    assert.equal(await legacy.getAttribute('data-tone'),'unknown');assert.equal(await legacy.textContent(),'—');
    const average = page.locator('[data-seo-average]');
    assert.equal(await average.locator('strong').innerText(),Math.round((94+audit.score)/2)+'/100');
    assert.match(await average.innerText(),/2\/3/);
    for(const badge of [good,blocked,legacy]){assert.equal(await badge.getAttribute('title'),null);assert.equal(await badge.getAttribute('aria-label'),await badge.textContent());}
    await blocked.locator('..').getByRole('button',{name:words.wpOptimize,exact:true}).click();
    const overview=page.locator('[data-wordpress-seo-quality]');await overview.waitFor();
    assert.equal(await overview.getAttribute('data-quality'),audit.quality.level);assert.notEqual(audit.quality.level,'blocked');
    assert.equal(await overview.locator('[data-blocking="true"]').count(),0);
    assert.match(await overview.locator('[data-wordpress-indexing]').textContent(),/Hors indexation \(noindex\)/);
    assert.doesNotMatch(await overview.textContent(),/Bloqué/);
    await overview.getByRole('button',{name:/Tous les contrôles/}).click();
    assert.ok(await overview.getByRole('heading',{name:'Cohérence du sujet',exact:true}).count()>0);
    assert.ok(await overview.getByRole('heading',{name:'Données structurées',exact:true}).count()>0);
    await overview.locator('button[data-seo-report]').click();
    for(const viewport of [{width:1440,height:1050},{width:390,height:844}]){
      await page.setViewportSize(viewport);
      const limits=overview.getByRole('region',{name:'Périmètre et limites'});await limits.scrollIntoViewIfNeeded();
      assert.equal(await limits.isVisible(),true);assert.match(await limits.textContent(),/Core Web Vitals/);
      assert.match(await limits.innerText(),/sans IA/);assert.match(await limits.innerText(),/poids différents/);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'the layout must fit the viewport');
    }
    const posts=()=>requests.filter(request=>request.method!=='GET');
    assert.equal(posts().length,0);
    await overview.getByRole('button',{name:/Tous les contrôles/}).click();
    await overview.getByRole('textbox',{name:'Expression cible',exact:true}).fill('atelier local');
    assert.equal(posts().length,0,'typing a phrase must not trigger AI or a paid change');
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
