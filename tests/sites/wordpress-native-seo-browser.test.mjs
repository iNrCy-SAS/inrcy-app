import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {modules} from './page-selection.fixture.mjs';
import {ACCOUNT,chromium,webkit,site,doc,words,openFixture} from './wordpress-connection.fixture.mjs';
import * as faq from './wordpress-seo-faq.fixture.mjs';

const load=modules();
const {auditWordPressSeo}=load('lib/sites/wordpressSeo.ts');
const {wordPressRankMathCopy,nativeSeoRestriction}=load('app/dashboard/sites/wordPressRankMathCopy.ts');
const copy=wordPressRankMathCopy('fr',true);
const idea={
  title:'Votre communication avec iNrCy',
  description:'Consultez les réponses aux questions fréquentes pour organiser votre communication et préparer vos contenus.',
};
const button=(node,name)=>node.getByRole('button',{name,exact:true});

async function open(browser,{theme=false,unreadable=false,titleSupported=true,native=true,credits=0,failRefresh=false}={}){
  const key=native?'nativeSeo':'rankMath',metadata=faq.metadata();
  const original={title:'',description:'',canUndo:false,...(native?{titleSupported}:{})};
  let current={...doc,siteUrl:new URL(faq.url).origin,url:faq.url,
    permissions:{editContext:true,publish:true},metadata:{seo:{source:native?'unavailable':'rank-math-meta',title:null,description:null}},
    [key]:{...original,revision:'a'.repeat(64)}};
  let counter=1,reads=0;
  const fixture=await openFixture(browser,{...site,siteUrl:current.siteUrl},request=>{
    const base={ok:true,accountId:ACCOUNT};
    if(request.path.endsWith('/pages/12'))return {...base,document:current};
    if(request.path.endsWith('/preview'))return {ok:false,code:'SITE_TIMEOUT'};
    if(request.path.endsWith('/audit')){
      if(failRefresh&&++reads===2)return {ok:false,code:'SITE_TIMEOUT'};
      const description=current[key].description||(theme?metadata.description:null);
      const html={...metadata,title:current[key].title||metadata.title,description,
        headCounts:{...metadata.headCounts,title:1,description:description?1:0}};
      return {...base,document:current,audit:auditWordPressSeo(current,unreadable?undefined:html)};
    }
    if(!request.path.endsWith('/rank-math'))return;
    const {operation,title,description}=request.body;
    if(operation==='suggest')return {...base,...idea};
    const next=operation==='undo'?original:{...current[key],canUndo:true,
      ...(title===undefined?{}:{title}),...(description===undefined?{}:{description})};
    counter++;
    current={...current,revision:String(counter).repeat(64),[key]:{...next,revision:String(counter+3).repeat(64)}};
    // The endpoint's response key stays unchanged for both providers.
    return {...base,rankMath:current[key]};
  },{wallet:'studio',remaining:credits,limit:500,nextEligibleAt:null},true);
  const {page,requests}=fixture;
  await button(page,words.wpOptimize).click();
  const label=wordPressRankMathCopy('fr',native).title;
  await button(page,label).click();
  const panel=page.locator('#wordpress-rank-math-snippet');
  await expect(panel).toBeVisible();
  if(native)await expect(page.locator('body')).not.toContainText('Rank Math');
  const controls=panel.locator('[data-seo-provider="'+(native?'native':'rank-math')+'"]');
  await expect(controls).toBeVisible();
  const writes=()=>requests.filter(req=>req.method!=='GET');
  return {...fixture,panel,controls,writes,title:panel.getByRole('textbox').first(),description:panel.getByRole('textbox').last()};
}

async function confirm(page,action,accept=true){
  await action.click();
  await page.waitForFunction(()=>dialogs.length===1);
  const prompt=await page.evaluate(()=>dialogs[0].options);
  await page.evaluate(value=>dialogs.shift().resolve(value),accept);
  return prompt;
}

for(const engine of [chromium,webkit]){
  test(engine.name()+' suggests, confirms and undoes native WordPress SEO without requiring Rank Math',async()=>{
    const browser=await engine.launch();
    try{
      const {page,controls,writes,title,description,requests,errors}=await open(browser,{credits:30});
      await page.setViewportSize({width:1440,height:960});
      await button(controls,'✦ '+copy.suggest).click();
      await expect(title).toHaveValue(idea.title);
      await expect(description).toHaveValue(idea.description);
      const apply=button(controls,copy.apply);
      const prompt=await confirm(page,apply,false);
      assert.ok(prompt.message.includes(faq.url)&&prompt.message.includes(idea.title)&&prompt.message.includes(idea.description));
      assert.doesNotMatch(JSON.stringify(prompt),/Rank Math/);
      assert.equal(writes().length,1);
      await confirm(page,apply);
      const undo=button(controls,'↶ '+copy.undo);
      await expect(undo).toBeEnabled();
      await expect(controls).toContainText(copy.saved);
      const restore=await confirm(page,undo);
      assert.doesNotMatch(JSON.stringify(restore),/Rank Math/);
      await expect(undo).toHaveCount(0);
      await expect(title).toHaveValue(faq.publicTitle);
      await expect(description).toHaveValue('');
      assert.deepEqual(writes().map(req=>req.body.operation),['suggest','apply','undo']);
      assert.ok(writes().every(req=>req.path==='/api/sites/wordpress/rank-math'&&req.body.provider==='native'));
      assert.equal(writes()[0].body.confirm,undefined);
      assert.ok(writes()[1].body.confirm&&writes()[2].body.confirm);
      assert.equal(writes()[2].body.seoRevision,'5'.repeat(64));
      assert.equal(requests.filter(req=>req.path.endsWith('/audit')&&req.query.get('includeDocument')==='1').length,3);
      assert.deepEqual(errors,[]);
    }finally{await browser.close();}
  });

  test(engine.name()+' preserves a theme description and saves just the native title',async()=>{
    const browser=await engine.launch();
    try{
      const {page,panel,controls,writes,title,description,errors}=await open(browser,{theme:true,credits:30});
      await expect(description).toBeDisabled();
      await expect(description).toHaveValue(faq.metadata().description);
      await expect(panel).toContainText(nativeSeoRestriction('fr',true));
      await expect(button(controls,'✦ '+copy.suggest)).toBeDisabled();
      const apply=button(controls,copy.apply);
      await expect(apply).toBeDisabled();
      await title.fill(idea.title);
      const prompt=await confirm(page,apply);
      assert.ok(prompt.message.includes(idea.title)&&!prompt.message.includes(faq.metadata().description));
      await expect(button(controls,'↶ '+copy.undo)).toBeEnabled();
      assert.equal(writes().length,1);
      const body=writes()[0].body;
      assert.equal(body.provider,'native');
      assert.equal(body.title,idea.title);
      assert.equal(Object.hasOwn(body,'description'),false);
      await expect(description).toBeDisabled();
      await expect(description).toHaveValue(faq.metadata().description);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      assert.deepEqual(errors,[]);
    }finally{await browser.close();}
  });
}

test('manual description changes do not freeze an automatic public title, even at zero credits',async()=>{
  const browser=await chromium.launch();
  try{
    for(const native of [true,false]){
      const {page,controls,writes,title,description,errors}=await open(browser,{titleSupported:false,native});
      const labels=wordPressRankMathCopy('fr',native);
      await expect(title).toHaveValue(faq.publicTitle);
      if(native)await expect(title).toBeDisabled();
      await expect(button(controls,'✦ '+labels.suggest)).toBeDisabled();
      await description.fill(idea.description);
      await confirm(page,button(controls,labels.apply));
      await expect(button(controls,'↶ '+labels.undo)).toBeEnabled();
      assert.equal(writes().length,1);
      const body=writes()[0].body;
      assert.equal(body.provider,native?'native':undefined);
      assert.equal(body.description,idea.description);
      assert.equal(Object.hasOwn(body,'title'),false);
      assert.deepEqual(errors,[]);
      await page.close();
    }
  }finally{await browser.close();}
});

test('native controls stay read-only if the public audit could not be verified',async()=>{
  const browser=await chromium.launch();
  try{
    const {controls,writes,title,description,errors}=await open(browser,{unreadable:true,credits:30});
    await expect(title).toBeDisabled();
    await expect(description).toBeDisabled();
    await expect(button(controls,copy.apply)).toBeDisabled();
    await expect(button(controls,'✦ '+copy.suggest)).toBeDisabled();
    assert.deepEqual(writes(),[]);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('a failed refresh never enables native writes from a cached audit',async()=>{
  const browser=await chromium.launch();
  try{
    const {page,controls,writes,title,description,requests,errors}=await open(browser,{failRefresh:true,credits:30});
    await expect(title).toBeEditable();
    await button(page,words.wpEdit).click();
    await button(page,words.workspaceAudit).click();
    const retry=button(page.getByRole('alert'),words.connectionRetry);
    await expect(retry).toBeEnabled();
    await button(page,copy.title).click();
    await expect(title).toBeDisabled();
    await expect(description).toBeDisabled();
    await expect(button(controls,'✦ '+copy.suggest)).toBeDisabled();
    await retry.click();
    await expect(title).toBeEditable();
    const audits=requests.filter(req=>req.path.endsWith('/audit'));
    assert.equal(audits.length,3);
    assert.ok(audits.every(req=>req.query.get('includeDocument')==='1'));
    assert.deepEqual(writes(),[]);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('native WordPress SEO labels never direct users to a third-party plugin',()=>{
  for(const locale of ['fr','en','de','es','it','nl','pt','tr','zh','th']){
    const labels=wordPressRankMathCopy(locale,true);
    assert.ok(Object.values(labels).every(text=>text.trim()&&!text.includes('Rank Math')),locale);
    assert.ok(nativeSeoRestriction(locale,true)&&nativeSeoRestriction(locale,false));
  }
});
