import assert from 'node:assert/strict';
import test from 'node:test';
import {expect} from '@playwright/test';
import {ACCOUNT,chromium,webkit,site,doc,words,openFixture} from './wordpress-connection.fixture.mjs';

for(const engine of [chromium,webkit])test(engine.name()+' hard reload retains six scoped metadata rows through timeout and removes them on confirmed refusal',async()=>{
  const browser=await engine.launch();
  try{
    let hold=false,failure=null,scoreFailure=null,release;
    const warmups=[],reads=[];
    const items=Array.from({length:6},(_,index)=>({id:12+index,title:'Page '+(index+1),slug:'page-'+index,status:'publish',modifiedAt:'2026-12-17T10:00:00Z'}));
    const {page,requests,errors}=await openFixture(browser,site,async(request,route)=>{
      if(request.prefetch)warmups.push(route.request());
      if(request.path.endsWith('/content')){
        if(hold)await new Promise(resolve=>{release=resolve;});
        if(failure){
          const code=failure;
          if(code==='SITE_PERMISSION_DENIED')await new Promise(resolve=>setTimeout(resolve,300));
          return {ok:false,code};
        }
        return {ok:true,accountId:ACCOUNT,kind:request.query.get('kind'),page:1,perPage:10,total:6,totalPages:1,nextPage:null,items};
      }
      if(request.path.endsWith('/seo-scores')&&scoreFailure)return {ok:false,code:scoreFailure};
      if(request.path.endsWith('/seo-scores'))return {ok:true,accountId:ACCOUNT,kind:'pages',connectionId:site.id,connectionVersion:site.version,
        scores:items.map((item,index)=>({...item,revision:doc.revision,score:index?80:100,
          quality:{version:2,level:index?'warning':'good',score:index?80:100,technicalScore:index?80:100,contentScore:index?80:100,blockers:0,known:18,total:18}}))};
    },undefined,false,page=>{
      page.on('request',request=>{
        if(new URL(request.url()).pathname.startsWith('/api/sites/wordpress'))reads.push(request);
      });
    });
    const rows=()=>page.locator('[data-wordpress-list] article');
    await expect(rows()).toHaveCount(6);
    await page.locator('[data-wordpress-seo-score="12"]').filter({hasText:'100/100'}).waitFor();
    await expect.poll(()=>warmups.length).toBe(1);
    const response=await warmups[0].response();await response.finished();
    const script=await page.locator('script').last().textContent(),quota=await page.evaluate(()=>window.initialQuota);
    const scoreCalls=requests.filter(request=>request.path.endsWith('/seo-scores')).length;
    const reboot=async()=>{
      // WebKit can expose the UI result before its response transport finishes.
      // Finish the previous scenario's reads before destroying its document.
      await Promise.all(reads.splice(0).map(async request=>{
        const response=await request.response();if(response)await response.finished();
      }));
      await page.reload();await page.evaluate(value=>{window.initialQuota=value;window.fullShell=false;},quota);
      await page.addScriptTag({content:script});
    };
    hold=true;await reboot();
    await expect.poll(()=>Boolean(release)).toBe(true);
    assert.equal(await rows().count(),6,'rows come from retained metadata before the held list request can respond');
    assert.equal(await page.locator('[data-wordpress-seo-score="12"]').textContent(),'100/100');
    assert.equal(requests.filter(request=>request.path.endsWith('/seo-scores')).length,scoreCalls,'a stale retained list never starts another score batch');
    failure='SITE_TIMEOUT';hold=false;release();
    await page.getByText(words.connectionErrorTimeout,{exact:true}).waitFor();
    assert.equal(await rows().count(),6,'a transient timeout preserves the last verified list through a hard reload');
    const saved=await page.evaluate(()=>localStorage.getItem('inrcy.wordpress-list-summaries.v1'));
    assert.ok(saved);assert.doesNotMatch(saved,/"(?:content|excerpt|raw|rendered|authorization|applicationPassword)"\s*:/);
    failure=null;scoreFailure='SITE_PERMISSION_DENIED';
    const generation=await page.evaluate(()=>load('wordPressReads').wordPressReadsGeneration());
    await page.clock.setFixedTime(new Date(Date.now()+60_000));
    await page.getByRole('button',{name:words.connectionRetry,exact:true}).click();
    await page.getByText(words.connectionErrorPermissions,{exact:true}).waitFor();
    await expect(rows()).toHaveCount(0);
    assert.ok(await page.evaluate(previous=>load('wordPressReads').wordPressReadsGeneration()>previous,generation),'a score refusal invalidates the read generation and cancels optional work');
    assert.equal(warmups.length,1,'no warmup restarts after the confirmed score refusal');
    scoreFailure=null;
    failure='SITE_PERMISSION_DENIED';await reboot();
    await page.getByText(words.connectionErrorPermissions,{exact:true}).waitFor();
    await expect(rows()).toHaveCount(0);
    await expect.poll(()=>page.evaluate(()=>localStorage.getItem('inrcy.wordpress-list-summaries.v1'))).toBe(null);
    failure='SITE_TIMEOUT';await reboot();
    await page.getByText(words.connectionErrorTimeout,{exact:true}).waitFor();
    assert.equal(await rows().count(),0,'a later timeout cannot resurrect metadata invalidated by a refusal');
    assert.equal(requests.filter(request=>request.method!=='GET').length,0);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
