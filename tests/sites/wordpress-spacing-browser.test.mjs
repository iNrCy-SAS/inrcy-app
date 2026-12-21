import test from 'node:test';
import assert from 'node:assert/strict';
import {ACCOUNT,chromium,webkit,site,doc,field,words,openFixture} from './wordpress-connection.fixture.mjs';
import {modules} from './page-selection.fixture.mjs';
const load=modules();
const {sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
const copy=load('app/dashboard/sites/wordPressElementorCopy.ts').wordPressElementorCopy('fr-FR');
const texts=['Pourquoi choisir un Paysagiste de confiance','à Bruay-sur-l’Escaut','pour votre jardin ?','✅ Une expertise complète en maçonnerie'];
const instruction='le titre "'+texts.slice(0,3).join(' ')+'" passe au dessus du texte ! il faut le remonter';
const items=texts.map((text,i)=>({text,key:i===3?'below:title_text:0':'title1:title:'+i}));
const projection=items.map(({text,key})=>'<p data-inrcy-elementor="'+key+'">'+text+'</p>').join('\n');
const url=site.siteUrl+'/exemple/';
const html='<html><head><style>.wrapper{display:flex;flex-direction:column}h2,h3{margin:0}h2{font:32px/42px sans-serif;max-width:550px}h3{font:20px/32px sans-serif}.top{margin-bottom:60px}.bottom{margin-top:-90px} @media(max-width:500px){.top{margin-bottom:0}.bottom{margin-top:0}}</style></head>'+
  '<body><main class="wrapper" data-elementor-id="12"><div class="top elementor-widget elementor-widget-heading" data-id="title1"><h2 class="elementor-heading-title">'+texts[0]+' <span>'+texts[1]+'</span><span> '+texts[2]+'</span><br></h2></div>'+
  '<div class="bottom elementor-widget elementor-widget-icon-box" data-id="below"><h3 class="elementor-icon-box-title"><span>'+texts[3]+'</span></h3></div>'+
  '<section data-elementor-id="21"><div class="top elementor-widget elementor-widget-heading" data-id="title1"><h2>Autre modèle</h2></div></section></main></body></html>';
const theme=sanitizeWordPressPreview(html,url,{elementor:{id:12,items}});
const respond=(enabled,uncertain=false,stale=false)=>{
 let spacing={version:1,revision:'b'.repeat(64),values:{},canUndo:false};
 let appearance={version:1,revision:'c'.repeat(64),values:{},canUndo:false};
 return req=>{
  if(req.path.endsWith('/pages/12'))return {ok:true,accountId:ACCOUNT,document:{...doc,url,siteCompanion:typeof enabled==='string'?enabled:enabled?'1.1.0':undefined,editor:{kind:'elementor'},elementor:{revision:'c'.repeat(64),items},content:field(projection)}};
  if(req.path.endsWith('/preview'))return {ok:true,accountId:ACCOUNT,preview:{...theme,revision:doc.revision,scriptsDisabled:true}};
  if(req.path.endsWith('/spacing/suggest'))return {ok:true,accountId:ACCOUNT,widget:'title1',gap:24,settingsRevision:stale==='settings'?'f'.repeat(64):spacing.revision};
  if(req.path.endsWith('/appearance/suggest'))return {ok:true,accountId:ACCOUNT,widget:'title1',settingsRevision:appearance.revision,
    style:enabled==='1.2.0'?{font:'serif'}:{color:'#005599',background:'#ffffff',fontSize:26,lineHeight:140,align:'center'}};
  if(req.path.endsWith('/appearance')){
   if(req.method==='POST')appearance={...appearance,revision:'d'.repeat(64),values:{title1:req.body.style},canUndo:true};
   return {ok:true,accountId:ACCOUNT,documentRevision:doc.revision,appearance};
  }
  if(req.path.endsWith('/spacing')){
   if(req.method==='POST'){
    if(uncertain)return {ok:false,code:'SITE_RECONCILIATION_REQUIRED'};
    spacing={...spacing,revision:(req.body.undo?'d':'a').repeat(64),values:req.body.undo?{}:{title1:req.body.gap},canUndo:!req.body.undo};
   }
   return {ok:true,accountId:ACCOUNT,documentRevision:stale===true?'a'.repeat(64):doc.revision,spacing};
  }
 };
};
async function setup(browser,enabled=true,uncertain=false,stale=false){
 const result=await openFixture(browser,site,respond(enabled,uncertain,stale));
 const {page}=result;
 page.setDefaultTimeout(12000);
 await page.setViewportSize({width:1400,height:850});
 await page.getByRole('button',{name:/Accueil/}).click();
 const frame=page.locator('iframe[title="'+words.workspacePreviewCurrent+'"]').contentFrame();
 const panel=page.locator('[data-wordpress-spacing]');
 const measure=()=>frame.locator('body').evaluate(body=>body.querySelector('h3').getBoundingClientRect().top-body.querySelector('h2').getBoundingClientRect().bottom);
 await page.getByRole('button',{name:new RegExp(words.wpSpaceFix)}).waitFor();
 assert.equal(await measure(),-30);
 return {...result,frame,panel,measure};
}
async function submit({page,frame}){
 await frame.locator('h3 span[data-inrcy-ready]').click();
 await page.getByRole('button',{name:copy.selectedAi,exact:true}).click();
 const input=page.getByRole('textbox',{name:words.workspaceInstruction,exact:true});
 await input.fill(instruction);
 assert.ok((await page.locator('#wordpress-request-help').innerText()).includes(texts[0]));
 await page.getByRole('button',{name:new RegExp(words.workspaceGenerate)}).click();
}
const confirm=async(page,yes)=>{
 await page.waitForFunction(()=>dialogs.length===1);
 await page.evaluate(ok=>dialogs.shift().resolve(ok),yes);
};
for(const engine of [chromium,webkit])test(engine.name()+' diagnoses a negative margin, previews the quoted heading instead of rewriting its neighbour, confirms and undoes',async()=>{
 const browser=await engine.launch();try{
  const result=await setup(browser);
  const {page,frame,panel,measure,requests,errors}=result;
  await submit(result);
  await page.locator('[data-wordpress-spacing][data-check="ok"]').waitFor();
  const calls=()=>requests.filter(req=>req.path.endsWith('/spacing')&&req.method==='POST');
  const ai=requests.find(req=>req.path.endsWith('/spacing/suggest'));
  assert.equal(ai.body.instruction,instruction);assert.equal(ai.body.selected,'below');assert.deepEqual(ai.body.collisions,['title1']);
  assert.equal(requests.some(req=>req.path.endsWith('/proposals')),false);
  assert.equal(await measure(),24);
  await panel.getByRole('button',{name:words.workspaceBefore}).click();
  await page.waitForFunction(()=>document.querySelector('[data-wordpress-spacing] button[aria-pressed=true]')?.textContent==='Avant');
  await frame.locator('h2').first().evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  assert.equal(await measure(),-30);
  assert.ok(await panel.getByRole('button',{name:words.wpSpaceSave}).isDisabled());
  await panel.getByRole('button',{name:words.workspaceAfter}).click();
  await page.locator('[data-wordpress-spacing][data-check="ok"]').waitFor();
  assert.equal(await frame.locator('h3').innerText(),texts[3]);
  assert.equal(await frame.locator('section .top').evaluate(e=>getComputedStyle(e).marginBottom),'60px');
  await panel.getByRole('button',{name:'16 px',exact:true}).click();
  const apply=panel.getByRole('button',{name:words.wpSpaceSave});
  await apply.click();await confirm(page,false);assert.equal(calls().length,0);
  await apply.click();await confirm(page,true);
  await panel.getByText(words.wpSpaceApplied).waitFor();
  assert.equal(await measure(),16);
  assert.deepEqual(calls().map(req=>req.body),[{connectionId:site.id,connectionVersion:site.version,kind:'pages',id:12,revision:'b'.repeat(64),confirm:true,widget:'title1',gap:16}]);
  await panel.getByRole('button',{name:words.wpSpaceUndo}).click();await confirm(page,true);
  await page.locator('[data-wordpress-spacing][data-check="overlap"]').waitFor();
  assert.equal(await measure(),-30);assert.equal(calls().length,2);assert.equal(calls()[1].body.undo,true);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('older companion gives a local preview with update guidance and no paid AI or WordPress writes',async()=>{
 const browser=await chromium.launch();try{
  const result=await setup(browser,false);
  const {page,panel,measure,requests,errors}=result;
  await submit(result);await panel.getByText(words.wpSpaceUpdate).waitFor();
  await page.locator('[data-wordpress-spacing][data-check="ok"]').waitFor();
  assert.equal(await measure(),16);
  assert.equal(await panel.getByRole('button',{name:words.wpSpaceSave}).count(),0);
  await panel.getByRole('button',{name:words.workspaceCancel}).click();
  await page.getByRole('button',{name:new RegExp(words.wpSpaceFix)}).waitFor();
  assert.equal(await measure(),-30);assert.equal(requests.some(req=>req.method!=='GET'),false);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('manual setting on mobile and desktop never repeats an uncertain write',async()=>{
 const browser=await chromium.launch();try{
  const {page,panel,requests,errors}=await setup(browser,true,true);
  await page.getByRole('button',{name:new RegExp(words.wpSpaceFix)}).click();
  const button=panel.getByRole('button',{name:words.wpSpaceSave});
  await button.waitFor();
  await page.setViewportSize({width:390,height:844});
  assert.ok(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await button.click();await confirm(page,true);
  await panel.getByText(words.wpSpaceVerify).waitFor();
  await panel.getByRole('button',{name:words.connectionRetry}).click();
  await button.waitFor();
  assert.equal(requests.filter(req=>req.method==='POST').length,1);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('a concurrent setting change prevents applying a stale AI suggestion',async()=>{
 const browser=await chromium.launch();try{
  const result=await setup(browser,true,false,'settings');
  await submit(result);
  const {panel,requests}=result;
  await panel.getByRole('alert').first().waitFor();
  assert.equal(await panel.getByRole('button',{name:words.wpSpaceSave}).count(),0);
  assert.ok(await panel.getByRole('button',{name:'16 px'}).isDisabled());
  assert.equal(requests.some(req=>req.path.endsWith('/spacing')&&req.method==='POST'),false);
 }finally{await browser.close();}
});
test('a stale document cannot authorize a spacing update',async()=>{
 const browser=await chromium.launch();try{
  const {page,panel,requests}=await setup(browser,true,false,true);
  await page.getByRole('button',{name:new RegExp(words.wpSpaceFix)}).click();
  await panel.getByRole('button',{name:words.connectionRetry}).waitFor();
  assert.equal(await panel.getByRole('button',{name:words.wpSpaceSave}).count(),0);
  assert.equal(requests.some(req=>req.method!=='GET'),false);
 }finally{await browser.close();}
});
for(const engine of [chromium,webkit])test(engine.name()+' adjusts layout manually, then previews a scoped AI style, refines it by hand and applies after confirmation',async()=>{
 const browser=await engine.launch();try{
  const {page,panel,frame,measure,requests,errors}=await setup(browser);
  const button=(name)=>page.getByRole('button',{name,exact:true});
  await frame.locator('h2 [data-inrcy-ready]').first().click();
  await button(words.wpSpaceAfter).click();
  await button('16 px').click();
  await button(words.wpSpaceSave).click();await confirm(page,true);
  await panel.getByText(words.wpSpaceApplied).waitFor();
  await panel.getByRole('button',{name:words.workspaceBack}).click();
  assert.equal(await measure(),16);
  assert.equal(requests.filter(req=>req.method==='POST').length,1);
  await button(words.wpLook).click();
  assert.equal(await panel.getByRole('combobox',{name:words.wpLookFont,exact:true}).count(),0);
  await panel.getByLabel(words.wpLookSize).selectOption('22');
  await panel.getByRole('button',{name:words.workspaceCancel}).click();
  await button(copy.selectedAi).click();
  const command='Mets ce titre en bleu sur fond blanc, centre-le, taille 26 px et interligne 140 %';
  await page.getByRole('textbox',{name:words.workspaceInstruction,exact:true}).fill(command);
  await page.getByRole('button',{name:new RegExp(words.workspaceGenerate)}).click();
  await panel.getByText(words.wpLookAi).waitFor();
  await panel.getByLabel(words.wpLookSize).selectOption('30');
  await panel.getByLabel(words.wpLookAlign).selectOption('right');
  await page.waitForFunction(()=>document.querySelector('[data-wordpress-spacing]')?.getAttribute('data-check')==='ok');
  const readStyle=e=>[getComputedStyle(e).fontSize,getComputedStyle(e).color,getComputedStyle(e).textAlign];
  await frame.locator('h2').first().evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  assert.deepEqual(await frame.locator('h2').first().evaluate(readStyle),['30px','rgb(0, 85, 153)','right']);
  assert.equal((await frame.locator('section h2').evaluate(readStyle))[0],'32px');
  assert.equal(await measure(),16);
  assert.equal(requests.find(req=>req.path.endsWith('/appearance/suggest')).body.selected,'title1');
  assert.equal(requests.some(req=>req.path.endsWith('/proposals')),false);
  const updates=()=>requests.filter(req=>req.path.endsWith('/appearance')&&req.method==='POST');
  await button(words.wpSpaceSave).click();await confirm(page,false);assert.equal(updates().length,0);
  await button(words.wpSpaceSave).click();await confirm(page,true);
  await panel.getByText(words.wpLookApplied).waitFor();
  assert.deepEqual(updates()[0].body.style,{color:'#005599',background:'#ffffff',fontSize:30,lineHeight:140,align:'right'});
  assert.equal(updates()[0].body.widget,'title1');assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('1.1 keeps colour and size controls available but routes a font request to the update guide without paid AI',async()=>{
 const browser=await chromium.launch();
 try{
  const {page,panel,frame,requests}=await setup(browser);
  await frame.locator('h2 [data-inrcy-ready]').first().click();
  await page.getByRole('button',{name:copy.selectedAi,exact:true}).click();
  await page.getByRole('textbox',{name:words.workspaceInstruction,exact:true}).fill('Change la police de ce titre en serif');
  await page.getByRole('button',{name:new RegExp(words.workspaceGenerate)}).click();
  await panel.getByRole('button',{name:/Site Companion 1\.2\.0/}).waitFor();
  await panel.getByLabel(words.wpLookSize).selectOption('22');
  assert.equal(await panel.locator('input[type=color]').count(),2);
  assert.equal(await panel.getByRole('combobox',{name:words.wpLookFont,exact:true}).count(),0);
  assert.equal(requests.some(req=>req.method==='POST'),false);
 }finally{await browser.close();}
});

for(const engine of [chromium,webkit])test(engine.name()+' 1.2 shows a local AI font preview and allows manual refinement without styling a nested template',async()=>{
 const browser=await engine.launch();
 try{
  const {page,panel,frame,requests,errors}=await setup(browser,'1.2.0');
  const button=name=>page.getByRole('button',{name,exact:true});
  await frame.locator('h2 [data-inrcy-ready]').first().click();
  await button(words.wpSpaceAfter).click();
  await button('16 px').click();
  await button(words.wpSpaceSave).click();await confirm(page,true);
  await panel.getByText(words.wpSpaceApplied).waitFor();
  await panel.getByRole('button',{name:words.workspaceBack}).click();
  await button(copy.selectedAi).click();
  await page.getByRole('textbox',{name:words.workspaceInstruction,exact:true}).fill('Change la police de ce titre en serif');
  await page.getByRole('button',{name:new RegExp(words.workspaceGenerate)}).click();
  await panel.getByText(words.wpLookAi).waitFor();
  const picker=panel.getByRole('combobox',{name:words.wpLookFont,exact:true});
  assert.equal(await picker.inputValue(),'serif');
  assert.deepEqual(await picker.locator('option').evaluateAll(nodes=>nodes.map(el=>el.value)),['','sans','serif','rounded','neo']);
  const family=()=>frame.locator('h2 span').first().evaluate(el=>getComputedStyle(el).fontFamily);
  await frame.locator('h2').first().evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  assert.match(await family(),/Georgia/u);
  await picker.selectOption('rounded');
  await frame.locator('h2').first().evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  assert.match(await family(),/Trebuchet MS/u);
  assert.doesNotMatch(await frame.locator('section h2').evaluate(el=>getComputedStyle(el).fontFamily),/Georgia|Trebuchet MS/u);
  const writes=()=>requests.filter(req=>req.path.endsWith('/appearance')&&req.method==='POST');
  assert.equal(writes().length,0);
  await button(words.wpSpaceSave).click();await confirm(page,true);
  await panel.getByText(words.wpLookApplied).waitFor();
  assert.deepEqual(writes().map(w=>w.body.style),[{font:'rounded'}]);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
