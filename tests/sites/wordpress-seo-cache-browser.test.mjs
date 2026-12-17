import assert from 'node:assert/strict';
import test from 'node:test';
import {expect} from '@playwright/test';
import {ACCOUNT,chromium,webkit,site,doc,openFixture} from './wordpress-connection.fixture.mjs';

const modifiedAt='2026-12-01T10:00:00Z';
const qualityFor=score=>({version:2,level:'good',score,technicalScore:score,contentScore:score,blockers:0,known:18,total:18});

for(const engine of [chromium,webkit])test(engine.name()+' keeps numeric scores through full reload and stale background revalidation without an unanalysed flash',async()=>{
  const browser=await engine.launch();
  try{
    let score=94,hold=false,release;
    const warmups=[];
    const {page,requests,errors}=await openFixture(browser,site,async(request,route)=>{
      if(request.prefetch&&(request.path.endsWith('/content')||request.path.endsWith('/pages/12'))){
        warmups.push(route.request());
        // Keep real fixture reads pending long enough to exercise reload ordering.
        await new Promise(resolve=>setTimeout(resolve,300));
      }
      if(request.path.endsWith('/content'))return {ok:true,accountId:ACCOUNT,kind:request.query.get('kind'),page:1,perPage:10,totalPages:1,
        items:request.query.get('kind')==='posts'?[]:[{id:12,title:'Accueil',slug:'accueil',status:'publish',modifiedAt}]};
      if(request.path.endsWith('/seo-scores')){
        if(hold)await new Promise(resolve=>{release=resolve;});
        return {ok:true,accountId:ACCOUNT,kind:'pages',connectionId:site.id,connectionVersion:site.version,
          scores:[{id:12,status:'publish',modifiedAt,revision:doc.revision,score,quality:qualityFor(score)}]};
      }
    });
    const badge=()=>page.locator('[data-wordpress-seo-score="12"]');
    await badge().filter({hasText:'94/100'}).waitFor();
    const script=await page.locator('script').last().textContent();
    const quota=await page.evaluate(()=>window.initialQuota);
    const initialCalls=requests.filter(request=>request.path.endsWith('/seo-scores')).length;
    const finishWarmups=async()=>{
      await expect.poll(()=>warmups.length).toBe(2);
      const current=warmups.splice(0);
      assert.deepEqual(current.map(request=>{
        const url=new URL(request.url());
        return url.pathname.endsWith('/content')?`list:${url.searchParams.get('kind')}`:'page:12';
      }).sort(),['list:posts','page:12']);
      await Promise.all(current.map(async request=>{
        const response=await request.response();
        assert.ok(response,'the fixture warmup must respond before navigation');
        await response.finished();
        assert.equal(request.failure(),null);
      }));
      assert.equal(current.every(request=>request.timing().responseEnd>=0),true,'a reload must not interrupt a fixture warmup');
    };
    const reboot=async()=>{
      await finishWarmups();
      await page.reload();
      await page.evaluate(value=>{
        window.initialQuota=value;window.fullShell=false;window.observedSeo=[];
        new MutationObserver(()=>{
          const element=document.querySelector('[data-wordpress-seo-score="12"]');
          if(element)window.observedSeo.push(element.textContent);
        }).observe(document.documentElement,{subtree:true,childList:true,characterData:true});
      },quota);
      await page.addScriptTag({content:script});
    };
    await reboot();
    await page.getByRole('article',{name:'Accueil',exact:true}).waitFor();
    assert.equal(await badge().textContent(),'94/100','persisted score is visible as soon as its current list row appears');
    assert.equal(requests.filter(request=>request.path.endsWith('/seo-scores')).length,initialCalls,'fresh reload does not recalculate scores');
    assert.ok((await page.evaluate(()=>window.observedSeo)).every(value=>value==='94/100'));
    // Age only the verified summary; preserve its exact scope/content identity.
    await page.evaluate(()=>{
      const key='inrcy.wordpress-seo-scores.v2',saved=JSON.parse(localStorage.getItem(key));
      for(const entry of saved.entries)entry.savedAt-=60_000;
      localStorage.setItem(key,JSON.stringify(saved));
    });
    hold=true;await reboot();
    await page.getByRole('article',{name:'Accueil',exact:true}).waitFor();
    assert.equal(await badge().textContent(),'94/100');
    await page.waitForFunction(()=>window.observedSeo.length>0);
    assert.ok((await page.evaluate(()=>window.observedSeo)).every(value=>value==='94/100'),'stale results never flash a dash, unavailable or unanalysed label');
    while(!release)await new Promise(resolve=>setTimeout(resolve,10));
    score=92;hold=false;release();
    await badge().filter({hasText:'92/100'}).waitFor();
    await finishWarmups();
    assert.equal(requests.filter(request=>request.method!=='GET').length,0,'cache warmup and revalidation cannot launch a paid operation');
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
