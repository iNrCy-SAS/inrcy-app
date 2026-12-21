import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {ACCOUNT,chromium,webkit,site,doc,field,proposal,words,openFixture} from './wordpress-connection.fixture.mjs';
import {modules} from './page-selection.fixture.mjs';
const copy=modules()('app/dashboard/sites/wordPressElementorCopy.ts').wordPressElementorCopy('fr-FR');
for (const engine of [chromium,webkit]) test(engine.name()+' offers the exact companion ZIP from the verified library, never requests installation on open',async()=>{
 const browser=await engine.launch();
 // Download requests can bypass Playwright's route.fulfill, especially on WebKit.
 const bytes=fs.readFileSync('public/sites/inrcy-elementor.zip');
 const server=createServer((req,res)=>{
  if(req.method!=='GET'||req.url!=='/sites/inrcy-elementor.zip'){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':'application/zip','Content-Length':bytes.length}).end(bytes);
 });
 try {
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  let action='manual',widgetUpdate=false;
  const {page,requests,errors}=await openFixture(browser,{...site,siteUrl:'https://atelier.example/blog/'},req=>{
   if(req.path.endsWith('/companion'))return {ok:true,accountId:ACCOUNT,action,status:action==='active'?'active':'missing',widgetUpdate};
  },undefined,true,undefined,origin);
  const title='Extension iNrCy';
  const open=page.getByRole('button',{name:title,exact:true});
  await open.waitFor();
  assert.deepEqual(requests.filter(req=>req.path.endsWith('/companion')).map(req=>[req.method,req.bootstrap]),[['GET',true]]);
  await page.route(origin+'/sites/inrcy-elementor.zip',route=>route.continue());
  for(const width of [1707,1024,760,390,320]){
   await page.setViewportSize({width,height:width<=390?740:900});
   assert.ok(await open.evaluate(e=>e.getBoundingClientRect().right<=innerWidth+1&&e.getBoundingClientRect().left>=0));
   await open.click();
   const dialog=page.getByRole('dialog',{name:title});
   await dialog.waitFor();
   const zip=dialog.getByRole('link',{name:copy.download,exact:true});
   assert.equal(await zip.getAttribute('href'),'/sites/inrcy-elementor.zip');
   assert.equal(await zip.getAttribute('download'),'inrcy-site-companion.zip');
   const requirement=dialog.getByText(/activez iNrCy Site Companion 1\.2\.0 ou une version plus récente/);
   const install=dialog.getByRole('link',{name:new RegExp(copy.install)});
   if(action==='active'){
    await dialog.getByText('Extension activée',{exact:true}).waitFor();
    assert.equal(await requirement.count(),0);
    assert.equal(await install.count(),0);
   }else{
    await install.waitFor();
    assert.equal(await requirement.count(),1);
    assert.equal(await install.getAttribute('href'),'https://atelier.example/blog/wp-admin/plugin-install.php?tab=upload');
    assert.equal(await install.getAttribute('rel'),'noopener noreferrer');
    if(width===760){
     action='active';
     await dialog.getByRole('button',{name:'Vérifier l’activation'}).click();
     await dialog.getByText('Extension activée',{exact:true}).waitFor();
     assert.equal(await requirement.count(),0);
     assert.equal(await install.count(),0);
    }
   }
   assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
   if(width===1707){
    const [download]=await Promise.all([page.waitForEvent('download'),zip.click()]);
    assert.equal(download.suggestedFilename(),'inrcy-site-companion.zip');
    assert.deepEqual(fs.readFileSync(await download.path()),bytes);
   }
   await page.keyboard.press('Escape');
   await dialog.waitFor({state:'hidden'});
  }
  widgetUpdate=true;
  await open.click();
  const upgrade=page.getByRole('dialog',{name:title});
  await upgrade.getByText('Mettre à jour iNrCy Site Companion',{exact:true}).waitFor();
  await upgrade.getByRole('link',{name:new RegExp(copy.install)}).waitFor();
  assert.equal(await upgrade.getByText(/1\.2\.0 ou une version plus récente/).count(),0);
  await page.keyboard.press('Escape');
  await upgrade.waitFor({state:'hidden'});
  await page.getByRole('button',{name:words.workspace_posts,exact:true}).click();
  await open.waitFor();
  assert.equal(requests.some(req=>req.method!=='GET'),false);
  assert.deepEqual(errors,[]);
 }finally{server.close();await browser.close();}
});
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
  const longText='Exemple de texte particulièrement long pour cette page '.repeat(5).trim();
  const longProjection=projection.replace(/Texte répété<\/p>$/,longText+'</p>');
  const longDocument={...elementor,content:field(longProjection),elementor:{...elementor.elementor,items:[items[0],{...items[1],text:longText}]}};
  const {page,requests,errors}=await openFixture(browser,site,handler(longDocument));
  await page.setViewportSize({width:1400,height:850});
  await page.getByRole('button',{name:/Accueil/}).click();
  const longRow=page.getByRole('button',{name:'Elementor '+longText,exact:true});
  await longRow.waitFor();
  const badge=longRow.locator('b[title="Elementor"]');
  assert.equal(await badge.innerText(),'E');
  assert.ok(await longRow.evaluate(row=>{
    const badge=row.querySelector('b'),text=row.querySelector('span');
    return badge.offsetWidth>=20 && badge.offsetHeight===20 && row.scrollWidth<=row.clientWidth &&
      text.scrollWidth>text.clientWidth && getComputedStyle(text).textOverflow==='ellipsis';
  }));
  await page.getByRole('button',{name:words.wpText,exact:true}).click();
  await page.getByRole('textbox',{name:words.wpText,exact:true}).fill('Nouveau & précis');
  await page.getByRole('button',{name:words.workspaceReview,exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-wordpress-management]')?.getAttribute('data-view')==='review');
  const write=requests.find(req=>req.path.endsWith('/proposals'));
  assert.deepEqual(Object.keys(write.body.patch),['content']);
  assert.equal(write.body.patch.content,'<p data-inrcy-elementor="widgetA:title:0">Nouveau &amp; précis</p>\n<p data-inrcy-elementor="widgetB:title:0">'+longText+'</p>');
  assert.equal(write.body.mode,'manual');assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,0);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
for(const engine of[chromium,webkit])test(engine.name()+' locates the right accordion row among repeated labels on desktop and mobile',async()=>{
 const browser=await engine.launch();try{
  const rows=[...items,...[1,2,3].map(row=>({key:'abc:tab_title__row'+row+':0',text:'Délais de réalisation',widgetType:'accordion',row})),
    {key:'xyz:text:0',text:'Délais de réalisation',widgetType:'button'}];
  const raw=rows.map(({key,text})=>'<p data-inrcy-elementor="'+key+'">'+text+'</p>').join('\n');
  const source={...elementor,siteCompanion:'1.3.0',content:field(raw),elementor:{...elementor.elementor,items:rows}};
  const {page,requests,errors}=await openFixture(browser,site,handler(source));
  await page.setViewportSize(engine===webkit?{width:390,height:844}:{width:1400,height:850});
  await page.getByRole('button',{name:/Accueil/}).click();
  const search=page.getByRole('searchbox',{name:'Rechercher un élément'});
  await search.fill('delais');
  await page.getByRole('combobox',{name:'Type de widget'}).selectOption({label:'Accordéon'});
  assert.equal(await page.getByRole('button',{name:/^Elementor .*Délais/}).count(),3);
  await search.fill('inexistant');
  await page.getByRole('button',{name:/Tout afficher/}).click();
  assert.equal(await search.inputValue(),'');
  await search.fill('accordeon 2');
  const row=page.getByRole('button',{name:/^Elementor Accordéon 2/});
  assert.equal(await row.count(),1);
  assert.ok(await row.evaluate(node=>node.scrollWidth<=node.clientWidth));
  await row.click();
  await page.getByRole('textbox',{name:words.wpText,exact:true}).fill('Quels sont vos délais ?');
  await page.getByRole('button',{name:words.workspaceReview,exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-wordpress-management]')?.getAttribute('data-view')==='review');
  const write=requests.find(req=>req.path.endsWith('/proposals'));
  assert.deepEqual(write.body.patch,{content:raw.replace('row2:0">Délais de réalisation','row2:0">Quels sont vos délais ?')});
  assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,0);
  assert.deepEqual(errors,[]);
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
