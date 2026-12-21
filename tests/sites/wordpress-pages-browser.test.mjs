import test from 'node:test';
import assert from 'node:assert/strict';
import {ACCOUNT, chromium, webkit, words, site, doc, field, openFixture} from './wordpress-connection.fixture.mjs';

const path = '/api/sites/wordpress/pages';
const draft = {title:'Nos ateliers',excerpt:'Rencontrez notre équipe.',content:'Découvrez nos ateliers.\n\n## Notre métier\n\nDes créations en bois.'};
const saved = {...doc, id:41,status:'draft',title:field(draft.title),content:field('<p>Nos ateliers de menuiserie.</p>'),permissions:{publish:true}};
const quota = {wallet:'studio',remaining:207,limit:500,nextEligibleAt:null};
async function confirm(page, accepted) {
  await page.waitForFunction(()=>window.dialogs.length===1);
  await page.evaluate(value=>window.dialogs.shift().resolve(value),accepted);
}
for (const engine of [chromium,webkit]) test(engine.name()+' page generation is editable before saving and never publishes without consent',async()=>{
  const browser=await engine.launch();
  try {
    let published=false;
    const {page,requests,errors}=await openFixture(browser,site,req=>{
      if(req.path===path) return req.body.mode==='ai' ? {ok:true,accountId:ACCOUNT,draft} : {ok:true,accountId:ACCOUNT,document:saved};
      if(req.path.endsWith('/pages/41') && req.method==='POST') {
        published=true;
        return {ok:true,accountId:ACCOUNT,document:{...saved,status:'publish',revision:'2'.repeat(64)}};
      }
      if(req.path.endsWith('/content')&&published) return {ok:true,accountId:ACCOUNT,kind:'pages',page:1,perPage:10,totalPages:1,
        items:[{id:41,title:draft.title,slug:'ateliers',status:'publish',modifiedAt:'2026-12-01'}]};
    },quota);
    const button=name=>page.getByRole('button',{name,exact:true});
    const box=name=>page.getByRole('textbox',{name,exact:true});
    const writes=()=>requests.filter(req=>req.method!=='GET');
    if(engine===chromium) await page.setViewportSize({width:1366,height:768});
    await button(words.wpPageNew).click();
    assert.equal(await button(words.wpPageSave).isEnabled(),false);
    await box(words.workspaceField_title).fill(draft.title);
    await box(words.wpPageBrief).fill('Présenter le savoir-faire de notre atelier.');
    await page.getByText('200 crédits IA',{exact:true}).waitFor();
    await page.getByRole('button',{name:/Générer avec/}).click();
    await button(words.wpPageUndo).waitFor();
    assert.equal(await box(words.workspaceField_content).inputValue(),draft.content);
    assert.deepEqual(writes().map(r=>r.body.mode),['ai']);
    assert.equal(writes()[0].body.locale,'fr-FR');
    await button(words.wpPagePreview).click();
    await page.getByRole('heading',{name:'Notre métier'}).waitFor();
    assert.equal(await page.locator('[data-wordpress-management]').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
    await button(words.wpEdit).click();
    await box(words.workspaceField_content).fill('Nos ateliers de menuiserie.');
    await button(words.wpPageHeading).click();
    assert.equal(await box(words.workspaceField_content).inputValue(),'## Nos ateliers de menuiserie.');
    await button(words.wpPageHeading).click();
    assert.equal(await box(words.workspaceField_content).inputValue(),'Nos ateliers de menuiserie.');
    await button(words.wpPageSave).click();
    await page.getByText(words.wpPageSaved).waitFor();
    assert.deepEqual(writes().map(r=>r.body.mode),['ai','create']);
    assert.deepEqual(writes()[1].body,{connectionId:site.id,connectionVersion:site.version,mode:'create',...draft,content:'Nos ateliers de menuiserie.'});
    await button(words.wordpressPublish).click();
    await confirm(page,false);
    assert.equal(writes().length,2);
    await button(words.wordpressPublish).click();
    await confirm(page,true);
    await page.getByText(words.wpPagePublished).waitFor();
    assert.deepEqual(writes()[2].body,{connectionId:site.id,connectionVersion:site.version,expectedRevision:saved.revision,confirmPublish:true});
    await button(words.workspaceBack).click();
    await page.getByRole('article',{name:draft.title}).waitFor();
    assert.equal(writes().length,3);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

for (const engine of [chromium, webkit]) test(engine.name()+' can recover a lost paid preview at zero credits only for the original request',async()=>{
  const browser=await engine.launch();
  try {
    const {page,requests,errors}=await openFixture(browser,site,async(req,route)=>{
      if(req.path!==path) return;
      if(req.body.mode==='ai') {await route.abort('failed');return false;}
      return {ok:true,accountId:ACCOUNT,draft,replayed:true};
    },{...quota,remaining:200});
    const button=name=>page.getByRole('button',{name,exact:true});
    const box=name=>page.getByRole('textbox',{name,exact:true});
    await button(words.wpPageNew).click();
    await box(words.workspaceField_title).fill(draft.title);
    await box(words.wpPageBrief).fill('Notre atelier');
    await page.getByRole('button',{name:/Générer avec/}).click();
    await button(words.connectionRetry).waitFor();
    await page.evaluate(q=>window.setQuota(q),{...quota,remaining:0});
    await box(words.wpPageBrief).fill('Autre demande');
    assert.equal(await button(words.connectionRetry).count(),0);
    assert.equal(await page.getByRole('button',{name:/Générer avec/}).isEnabled(),false);
    await box(words.wpPageBrief).fill('Notre atelier');
    await button(words.connectionRetry).click();
    await button(words.wpPageUndo).waitFor();
    assert.equal(await box(words.workspaceField_content).inputValue(),draft.content);
    const writes=requests.filter(req=>req.method!=='GET').map(r=>r.body);
    assert.deepEqual(writes.map(r=>r.mode),['ai','recover']);
    assert.deepEqual(writes[1],{...writes[0],mode:'recover'});
    assert.equal(await page.getByRole('button',{name:/Générer avec/}).isEnabled(),false);
    assert.equal(await button(words.wpPageSave).isEnabled(),true);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('manual draft works with zero credits, guards unsaved work and preserves text on uncertain response',async()=>{
  const browser=await chromium.launch();
  try {
    const {page,requests,errors}=await openFixture(browser,site,req=>{
      if(req.path===path) return {ok:false,code:'SITE_RECONCILIATION_REQUIRED'};
    },{...quota,remaining:0});
    const button=name=>page.getByRole('button',{name,exact:true});
    const box=name=>page.getByRole('textbox',{name,exact:true});
    await button(words.wpPageNew).click();
    await box(words.workspaceField_title).fill(draft.title);
    assert.equal(await page.getByRole('button',{name:/Générer avec/}).isEnabled(),false);
    await box(words.workspaceField_content).fill('<script>');
    assert.equal(await button(words.wpPageSave).isEnabled(),false);
    await box(words.workspaceField_content).fill(draft.content);
    await button(words.workspaceBack).click();
    await confirm(page,false);
    await button(words.wpPageSave).click();
    await page.getByText(words.wpPageUncertain).waitFor();
    assert.equal(await box(words.workspaceField_content).inputValue(),draft.content);
    assert.deepEqual(requests.filter(req=>req.method!=='GET').map(r=>r.body.mode),['create']);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
