import test from 'node:test';
import assert from 'node:assert/strict';
import {ACCOUNT,chromium,webkit,site,doc,words,openFixture} from './wordpress-connection.fixture.mjs';
import {modules} from './page-selection.fixture.mjs';
const load=modules(),c=load('app/dashboard/sites/wordPressRankMathCopy.ts').wordPressRankMathCopy('fr-FR');
const {auditWordPressSeo}=load('lib/sites/wordpressSeo.ts');
const {sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
const button=(page,name)=>page.getByRole('button',{name,exact:true});
function fixture({bridge=true,failWrite=false,status='publish'}={}) {
 const page={...doc,status,url:'https://atelier.example/accueil/',rankMath:bridge?{revision:'a'.repeat(64),title:'Atelier local — savoir-faire',description:'Découvrez nos prestations dans notre atelier local et contactez notre équipe pour votre projet.',canUndo:true}:undefined,
 metadata:{seo:{source:'rank-math-meta',title:null,description:null,canonicalUrl:null,robotsIndex:null}}};
 let counter=1;
 return request=>{
  if(request.path.endsWith('/pages/12'))return {ok:true,accountId:ACCOUNT,document:page};
  if(request.path.endsWith('/audit'))return {ok:true,accountId:ACCOUNT,audit:auditWordPressSeo(page),...(request.query.get('includeDocument')==='1'?{document:page}:{})};
  if(request.path.endsWith('/preview'))return {ok:true,accountId:ACCOUNT,preview:{...sanitizeWordPressPreview('<!doctype html><html><head></head><body><h1>Atelier local</h1></body></html>',page.url),revision:page.revision,scriptsDisabled:true}};
  if(request.path.endsWith('/rank-math')){
   if(request.body.operation==='suggest')return {ok:true,accountId:ACCOUNT,title:'Artisan local — votre projet sur mesure',description:'Découvrez les prestations de notre atelier local. Contactez notre équipe pour étudier un projet adapté à vos besoins.'};
   if(failWrite===true)return {ok:false,code:'SITE_RECONCILIATION_REQUIRED'};
   counter++;page.rankMath={revision:String(counter).repeat(64),title:request.body.operation==='undo'?'%title%':request.body.title,description:request.body.operation==='undo'?'':request.body.description,canUndo:request.body.operation!=='undo'};
   page.revision=String(counter+3).repeat(64);
   if(failWrite==='lost-ack')return {ok:false,code:'SITE_RECONCILIATION_REQUIRED'};
   return {ok:true,accountId:ACCOUNT,rankMath:page.rankMath};
  }
 };
}
async function open(browser,options={},quota){const state=await openFixture(browser,site,fixture(options),quota,true);await button(state.page,words.wpOptimize).first().click();await button(state.page,options.bridge===false?'Google':'Rank Math').click();await state.page.locator('#wordpress-rank-math-snippet').waitFor();return state;}
for(const engine of [chromium,webkit])test(engine.name()+' Rank Math suggests without writing, compares, confirms and reloads exact page after apply/undo',async()=>{
 const browser=await engine.launch();
 try{
  const {page,requests,errors}=await open(browser);
  await page.setViewportSize({width:1440,height:1050});
  await page.getByLabel('Expression cible',{exact:true}).fill('artisan local');
  await button(page,'✦ '+c.suggest).click();await page.getByText(c.suggested,{exact:true}).waitFor();
  const posts=()=>requests.filter(req=>req.path.endsWith('/rank-math'));
  assert.equal(posts().length,1);assert.equal(posts()[0].body.operation,'suggest');assert.equal(posts()[0].body.focus,'artisan local');assert.equal(posts()[0].body.confirm,undefined);
  assert.equal(posts()[0].body.connectionId,site.id);assert.equal(posts()[0].body.revision,doc.revision);assert.equal(posts()[0].body.seoRevision,'a'.repeat(64));
  await page.getByText(c.before,{exact:true}).waitFor();assert.equal(await page.locator('#wordpress-rank-math-snippet textarea').first().inputValue(),'Artisan local — votre projet sur mesure');
  await button(page,c.apply).click();await page.waitForFunction(()=>dialogs.length===1);assert.equal(posts().length,1);await page.evaluate(()=>dialogs.shift().resolve(false));
  await button(page,c.apply).click();await page.waitForFunction(()=>dialogs.length===1);assert.equal(posts().length,1);await page.evaluate(()=>dialogs.shift().resolve(true));
  await page.getByText(c.saved,{exact:true}).waitFor();assert.equal(posts()[1].body.operation,'apply');assert.equal(posts()[1].body.confirm,true);assert.equal(posts()[1].body.title,'Artisan local — votre projet sur mesure');
  await page.waitForFunction(()=>!document.querySelector('[data-rank-math-controls] button')?.disabled);
  assert.ok(requests.filter(req=>req.path.endsWith('/audit')).length>=2);
  if(engine===chromium&&process.env.INRCY_RANK_MATH_SCREENSHOTS){await page.screenshot({path:process.env.INRCY_RANK_MATH_SCREENSHOTS+'/wordpress-rank-math-desktop.png'});await page.setViewportSize({width:390,height:844});await page.locator('#wordpress-rank-math-snippet').scrollIntoViewIfNeeded();await page.screenshot({path:process.env.INRCY_RANK_MATH_SCREENSHOTS+'/wordpress-rank-math-mobile.png'});}
  await button(page,'↶ '+c.undo).click();await page.waitForFunction(()=>dialogs.length===1);assert.equal(posts().length,2);await page.evaluate(()=>dialogs.shift().resolve(true));
  await page.waitForFunction(()=>!document.querySelector('[data-rank-math-controls] button')?.disabled);await page.getByText(c.automatic,{exact:true}).first().waitFor({state:'attached'});
  assert.equal(posts()[2].body.operation,'undo');assert.equal(posts()[2].body.confirm,true);assert.equal(posts()[2].body.seoRevision,'2'.repeat(64));
  const reads=requests.filter(req=>req.path.endsWith('/pages/12'));
  assert.ok(reads.length<=1&&reads.every(req=>req.method==='GET'&&req.prefetch),'only the optional list prefetch may read the standalone document');
  const audits=requests.filter(req=>req.path.endsWith('/pages/12/audit'));
  assert.equal(audits.length,3,'open, apply and undo each refresh the audit exactly once');
  assert.ok(audits.every(req=>req.method==='GET'&&req.query.get('includeDocument')==='1'),'each audit includes the document');
  assert.deepEqual(posts().map(req=>req.body.operation),['suggest','apply','undo']);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1),true);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('iNrStudio Rank Math uses 30 credits only for suggestion, preserving manual publication at zero balance',async()=>{
 const browser=await chromium.launch();
 try {
  const {page,requests,errors}=await openFixture(browser,site,fixture(),{wallet:'studio',remaining:30,limit:500,nextEligibleAt:null});
  await button(page,words.wpOptimize).first().click();
  await button(page,'Rank Math').click();
  const panel=page.locator('[data-rank-math-controls]');
  const price=n=>words.studioCost.replace('{cost}','30')+' · '+words.studioBalance.replace('{remaining}',String(n));
  await panel.getByText(price(30),{exact:true}).waitFor();
  const suggest=button(page,'✦ '+c.suggest);
  await suggest.click();
  await panel.getByText(price(0),{exact:true}).waitFor();
  assert.ok(await suggest.isDisabled());
  assert.ok(await button(page,c.apply).isEnabled());
  assert.equal(requests.filter(req=>req.method==='POST').length,1);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
for(const failWrite of [true,'lost-ack'])test('uncertain Rank Math write blocks retries until explicit reload and does not claim saved: '+(failWrite===true?'unchanged revision':'write applied but acknowledgement lost'),async()=>{
 const browser=await chromium.launch();try{
  const {page,requests,errors}=await open(browser,{failWrite});
  await page.locator('#wordpress-rank-math-snippet textarea').first().fill('Nouveau titre local');await button(page,c.apply).click();await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(true));
  await page.getByText(c.uncertain,{exact:true}).waitFor();assert.equal(await button(page,c.apply).count(),0);assert.equal(await page.getByText(c.saved,{exact:true}).count(),0);
  assert.equal(requests.filter(req=>req.path.endsWith('/rank-math')).length,1);
  await button(page,c.reload).click();
  await button(page,c.apply).waitFor();
  assert.ok(await button(page,c.apply).isDisabled());
  assert.equal(await page.locator('#wordpress-rank-math-snippet textarea').first().inputValue(),failWrite===true?'Atelier local — savoir-faire':'Nouveau titre local');
  assert.equal(requests.filter(req=>req.path.endsWith('/pages/12/audit')&&req.query.get('includeDocument')==='1').length,2);
  assert.equal(requests.filter(req=>req.method==='POST').length,1,'reload never retries the write');
  assert.equal(await page.getByText(c.saved,{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('zero AI credit keeps manual Rank Math apply available for drafts, with 70/170 input bounds',async()=>{
 const browser=await chromium.launch();try{
  const {page,requests,errors}=await open(browser,{status:'draft'},{limit:50,remaining:0,nextEligibleAt:null});
  assert.ok(await button(page,'✦ '+c.suggest).isDisabled());const fields=page.locator('#wordpress-rank-math-snippet textarea');assert.equal(await fields.nth(0).getAttribute('maxlength'),'70');assert.equal(await fields.nth(1).getAttribute('maxlength'),'170');
  await fields.nth(0).fill('Nouveau titre manuel');assert.ok(await button(page,c.apply).isEnabled());assert.equal(requests.filter(req=>req.path.endsWith('/rank-math')).length,0);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('without compatible bridge Rank Math has no direct write and opens the plugin download inside SEO',async()=>{
 const browser=await chromium.launch();try{
  const {page,requests,errors}=await open(browser,{bridge:false});assert.equal(await page.locator('[data-rank-math-controls]').count(),0);
  await button(page,load('app/dashboard/sites/wordPressRankMathCopy.ts').wordPressRankMathInstallLabel('fr')+' ↗').click();
  await page.locator('[data-wordpress-download] a[download]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#wordpress-rank-math-snippet').waitFor();
  assert.equal(requests.filter(req=>req.path.endsWith('/rank-math')).length,0);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('Rank Math translations cover all ten locales and lengths reject markup/empty fields',()=>{
 for(const locale of ['fr','en','de','es','it','nl','pt','tr','zh','th'])for(const [key,value] of Object.entries(load('app/dashboard/sites/wordPressRankMathCopy.ts').wordPressRankMathCopy(locale)))assert.ok(value?.trim(),`${locale}.${key}`);
 const {validRankMathPair}=modules({'next-intl':{useLocale:()=> 'fr'}})('app/dashboard/sites/WordPressRankMath.tsx');
 assert.ok(validRankMathPair({title:'Titre',description:'Description locale'}));
 for(const pair of [{title:'',description:'Texte'},{title:'Titre',description:'x'.repeat(171)},{title:'x'.repeat(71),description:'Texte'},{title:'<b>Titre</b>',description:'Texte'},{title:'Titre',description:'Texte\n'}])assert.equal(validRankMathPair(pair),false);
});
