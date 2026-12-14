import test from 'node:test';
import assert from 'node:assert/strict';
import {ACCOUNT,chromium,webkit,site,doc,field,proposal,words,openFixture} from './wordpress-connection.fixture.mjs';
import {modules} from './page-selection.fixture.mjs';
const copy=modules()('app/dashboard/sites/wordPressElementorCopy.ts').wordPressElementorCopy('fr-FR');
const items=[{key:'widgetA:title:0',text:'Texte répété'},{key:'widgetB:title:0',text:'Texte répété'}];
const projection=items.map(item=>'<p data-inrcy-elementor="'+item.key+'">'+item.text+'</p>').join('\n');
const elementor={...doc,url:'https://atelier.example/services',editor:{kind:'elementor'},elementor:{revision:'b'.repeat(64),items},content:field(projection)};
const theme={html:'<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-__INRCY_INTERNAL_NONCE__\'; style-src \'unsafe-inline\'"><meta name="referrer" content="no-referrer"></head><body><h2 data-inrcy-wp-id="first">Texte répété</h2><h2 data-inrcy-wp-id="second">Texte répété</h2></body></html>',revision:doc.revision,scriptsDisabled:true,elements:[{id:'first',text:items[0].text,elementorKey:items[0].key},{id:'second',text:items[1].text,elementorKey:items[1].key}]};
const changed={...proposal,changedFields:['content'],before:{content:projection},patch:{content:projection.replace('Texte répété','Texte amélioré')}};
function handler(document=elementor){return req=>{
 if(req.path.endsWith('/pages/12'))return {ok:true,accountId:ACCOUNT,document};
 if(req.path.endsWith('/preview'))return {ok:true,accountId:ACCOUNT,preview:theme};
 if(req.path.endsWith('/proposals'))return {ok:true,accountId:ACCOUNT,change:changed};
};}
for(const engine of[chromium,webkit])test(engine.name()+' edits Elementor projection manually without touching title, excerpt or adjacent widgets',async()=>{
 const browser=await engine.launch();try{
  const {page,requests,errors}=await openFixture(browser,site,handler());
  await page.getByRole('button',{name:/Accueil/}).click();
  await page.getByRole('button',{name:words.wpText,exact:true}).click();
  await page.getByRole('textbox',{name:words.wpText,exact:true}).fill('Nouveau & précis');
  await page.getByRole('button',{name:words.workspaceReview,exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-wordpress-management]')?.getAttribute('data-view')==='review');
  const write=requests.find(req=>req.path.endsWith('/proposals'));
  assert.deepEqual(Object.keys(write.body.patch),['content']);
  assert.equal(write.body.patch.content,'<p data-inrcy-elementor="widgetA:title:0">Nouveau &amp; précis</p>\n<p data-inrcy-elementor="widgetB:title:0">Texte répété</p>');
  assert.equal(write.body.mode,'manual');assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,0);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('canvas targets duplicate Elementor text by verified key and starts a scoped AI instruction',async()=>{
 const browser=await chromium.launch();try{
  const {page,requests,errors}=await openFixture(browser,site,handler());
  await page.getByRole('button',{name:/Accueil/}).click();
  const frame=page.locator('iframe[title="'+words.workspacePreviewCurrent+'"]').contentFrame();
  await frame.locator('[data-inrcy-wp-id="second"][data-inrcy-ready]').click();
  await page.getByRole('button',{name:copy.selectedAi,exact:true}).click();
  const input=page.getByRole('textbox',{name:words.workspaceInstruction,exact:true});
  assert.equal(await input.inputValue(),'');
  assert.match(await page.locator('#wordpress-request-help').innerText(),/Texte répété/);
  assert.equal(await page.getByRole('button',{name:new RegExp(words.workspaceGenerate)}).isDisabled(),true);
  await input.fill('Raccourcis ce texte.');
  await page.getByRole('button',{name:new RegExp(words.workspaceGenerate)}).click();
  await page.waitForFunction(()=>document.querySelector('[data-wordpress-management]')?.getAttribute('data-view')==='review');
  assert.equal(requests.find(req=>req.path.endsWith('/proposals')).body.instruction,'[ELEMENTOR:widgetB:title:0] Raccourcis ce texte.');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('switching from an unsaved Elementor body to the editorial title or Design requires confirmation',async()=>{
 const browser=await chromium.launch();try{
  const {page,requests}=await openFixture(browser,site,handler());
  await page.getByRole('button',{name:/Accueil/}).click();await page.getByRole('button',{name:words.wpText,exact:true}).click();
  await page.getByRole('textbox',{name:words.wpText,exact:true}).fill('Modification conservée');
  const fields=page.getByRole('combobox',{name:words.workspaceField});await fields.selectOption('0');
  await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(false));
  assert.equal(await page.getByRole('textbox',{name:words.wpText,exact:true}).inputValue(),'Modification conservée');
  await page.getByRole('button',{name:copy.design,exact:true}).click();await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(false));
  assert.equal(await page.locator('[data-wordpress-management]').getAttribute('data-view'),'detail');
  assert.equal(await page.getByRole('textbox',{name:words.wpText,exact:true}).inputValue(),'Modification conservée');
  assert.equal(requests.filter(req=>req.method==='POST').length,0);
 }finally{await browser.close();}
});
test('without the companion the download and native installer remain available, with no automatic installation',async()=>{
 const browser=await chromium.launch();try{
  const protectedPage={...elementor,elementor:undefined,editableFields:['title','excerpt'],content:field('')};
  const {page,requests,errors}=await openFixture(browser,site,handler(protectedPage));
  await page.getByRole('button',{name:/Accueil/}).click();
  await page.getByRole('heading',{name:copy.setupTitle}).waitFor();
  assert.equal(await page.getByRole('link',{name:copy.download,exact:true}).getAttribute('href'),'/sites/inrcy-elementor.zip');
  const installer=page.getByRole('link',{name:new RegExp(copy.install)});
  assert.equal(await installer.getAttribute('href'),'https://atelier.example/wp-admin/plugin-install.php?tab=upload');assert.equal(await installer.getAttribute('target'),'_blank');
  await page.waitForFunction(()=>!document.querySelector('[data-wordpress-companion] [role="status"]'));
  assert.equal(requests.filter(req=>req.method==='POST').length,0);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('optional one-click companion install confirms once and reloads the document after verified activation',async()=>{
 const browser=await chromium.launch();try{
  let installed=false;
  const protectedPage={...elementor,elementor:undefined,editableFields:['title','excerpt'],content:field('')};
  const {page,requests,errors}=await openFixture(browser,site,req=>{
   if(req.path.endsWith('/companion')){if(req.method==='POST'){installed=true;return {ok:true,accountId:ACCOUNT,action:'active'};}return {ok:true,accountId:ACCOUNT,action:'install'};}
   return handler(installed?elementor:protectedPage)(req);
  });
  await page.getByRole('button',{name:/Accueil/}).click();
  const c=modules()('app/dashboard/sites/wordPressElementorCopy.ts').wordPressCompanionCopy('fr-FR');
  await page.getByRole('button',{name:c.installAction,exact:true}).click();await page.waitForFunction(()=>dialogs.length===1);
  assert.equal(requests.filter(req=>req.method==='POST').length,0);
  await page.evaluate(()=>dialogs.shift().resolve(true));
  await page.waitForFunction(()=>!document.querySelector('[data-wordpress-companion]'));
  assert.deepEqual(requests.find(req=>req.path.endsWith('/companion')&&req.method==='POST').body,{connectionId:site.id,connectionVersion:site.version,confirm:true,action:'install'});
  await page.getByRole('button',{name:words.wpText,exact:true}).click();assert.ok((await page.getByRole('combobox',{name:words.workspaceField}).inputValue()).length);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
