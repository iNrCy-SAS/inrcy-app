import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {ACCOUNT,chromium,webkit,site,openFixture,words} from './wordpress-connection.fixture.mjs';

const rev=n=>String(n).repeat(64);
const doc=(id,kind,done=false)=>({id,kind,title:['','Nos travaux','Maçon à Anzin','Maçon à Denain'][id],url:site.siteUrl+'/'+id+'/',
  status:'publish',score:done?92:72,revision:rev(1),issues:done?[]:['SEO_HEADING_ORDER'],description:'Une description commune sur deux pages du site',
  seoTitle:'Les travaux '+id,links:[site.siteUrl+'/1/'],text:'Réalisations haut de gamme',access:'ready',
  structure:{revision:rev(done?5:3),undo:done?rev(6):null,changes:done?[]:[{type:'heading',key:'heading:0',before:'h3',after:'h2',label:'Nos chantiers'}]},
  editorial:false,meta:id!==1||done?null:{native:true,revision:rev(2),title:'Travaux',description:'Court',targets:['SEO_DESCRIPTION']}});
async function confirm(page,yes=true) {
  await page.waitForFunction(()=>dialogs.length===1);
  await page.evaluate(ok=>dialogs.shift().resolve(ok),yes);
}
async function fixture(browser,conflict=false) {
  const saved=new Set();
  return openFixture(browser,site,({path,body,method,query})=>{
    if (path.endsWith('/content')){
      const kind=query.get('kind'),page=Number(query.get('page')),items=kind==='pages'?[doc(page,kind)]:[doc(3,kind)];
      return {ok:true,accountId:ACCOUNT,kind,page,items,perPage:+query.get('perPage'),totalPages:kind==='pages'?2:1,nextPage:kind==='pages'&&page===1?2:null};
    }
    if (path.endsWith('/overview')&&method==='GET'){
      const id=Number(query.get('id'));
      return {ok:true,accountId:ACCOUNT,page:doc(id,query.get('kind'),saved.has(id))};
    }
    if(path.endsWith('/overview')){
      assert.equal(body.confirm,true);
      return {ok:true,accountId:ACCOUNT,results:body.jobs.map(job=>{
        if(conflict&&job.id===2)return {...job,outcome:'conflict'};
        if(job.undo){assert.equal(job.undo,rev(6));saved.delete(job.id);}
        else {assert.deepEqual(job.keys,['heading:0']);saved.add(job.id);}
        return {...job,outcome:'verified'};
      })};
    }
    if(path.endsWith('/rank-math')){
      assert.equal(body.provider,'native');
      if(body.operation==='suggest')return {ok:true,accountId:ACCOUNT,title:'Travaux',description:'Une nouvelle description de notre métier et de nos projets.',seoProjection:{before:72,after:79,corrected:['SEO_DESCRIPTION']}};
      assert.equal(body.confirm,true);
      if(body.operation==='apply')saved.add(1);else saved.delete(1);
      return {ok:true,accountId:ACCOUNT,rankMath:{revision:rev(body.operation==='apply'?4:7),title:'Travaux',description:body.description??'Court',canUndo:true}};
    }
  },{wallet:'studio',remaining:90,limit:90,nextEligibleAt:null});
}
for(const engine of [chromium,webkit])test(engine.name()+' full audit, confirmed multi-page technical edits, real rescore and undo',async()=>{
  const browser=await engine.launch();
  try{
    for(const width of [1440,390,320]) {
      const {page,requests,errors}=await fixture(browser,width===320);
      await page.setViewportSize({width,height:width===320?690:845});
      await page.locator('[data-wp-overview-open]').click();
      const overview=page.locator('[data-wp-overview]');
      await expect(overview).toContainText('3/3');
      assert.equal(requests.filter(r=>r.path.endsWith('/overview')).length,3);
      await overview.getByRole('button',{name:/Liens et doublons/}).click();
      await expect(overview).toContainText(words.wpOverview_duplicateDescription);
      await overview.getByRole('button',{name:/^Corrections/}).click();
      await expect(overview).toContainText('H3');
      assert.equal(requests.filter(r=>r.method==='POST').length,0);
      assert.ok(await overview.evaluate(el=>el.scrollWidth-el.clientWidth<2&&document.documentElement.scrollWidth<=innerWidth+1));
      await overview.getByRole('button',{name:/Publier sur WordPress/}).click();
      await confirm(page,false);
      assert.equal(requests.filter(r=>r.method==='POST').length,0);
      await overview.getByRole('button',{name:/Publier sur WordPress/}).click();
      await confirm(page);
      await expect(overview).toContainText('72/100 → 92/100');
      if(width===320)await expect(overview).toContainText(words.workspaceErrorChanged);
      const writes=requests.filter(r=>r.method==='POST');
      assert.equal(writes.length,1);assert.equal(writes[0].body.jobs.length,3);
      await overview.getByRole('button',{name:/Restaurer les dernières/}).click();
      await confirm(page);
      await expect(overview).toContainText('92/100 → 72/100');
      assert.equal(requests.filter(r=>r.method==='POST')[1].body.jobs.length,width===320?2:3);
      assert.deepEqual(errors,[]);
      await page.close();
    }
  }finally{await browser.close();}
});
test('AI estimate and copy are reviewed before applying, public score replaces projection',async()=>{
  const browser=await chromium.launch();
  try{
    const {page,requests,errors}=await fixture(browser);
    await page.locator('[data-wp-overview-open]').click();
    const overview=page.locator('[data-wp-overview]');
    await overview.getByRole('button',{name:/Optimisation IA/}).click();
    await expect(overview).toContainText('30 crédits');
    await overview.getByRole('button',{name:/Préparer avec/}).click();
    await expect(overview).toContainText('Une nouvelle description');
    await expect(overview).toContainText('79/100');
    assert.deepEqual(requests.filter(r=>r.method==='POST').map(r=>r.body.operation),['suggest']);
    await overview.getByRole('button',{name:/Publier sur WordPress/}).click();
    await confirm(page);
    await expect(overview).toContainText('72/100 → 92/100');
    assert.deepEqual(requests.filter(r=>r.method==='POST').map(r=>r.body.operation??r.body.jobs[0].keys[0]),['suggest','apply','heading:0']);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
