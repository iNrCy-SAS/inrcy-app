import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {ACCOUNT,REVISION,choose,modules,require,ts} from './page-selection.fixture.mjs';
const dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
const existing=fs.readFileSync(choose('tests/sites/new-project-from-dna-browser.test.mjs'),'utf8');
const harness=existing.slice(existing.indexOf('function workspaceBundle('),existing.indexOf("\ntest('the recovered dashboard"));
const bundle=new Function('choose','ts','fs','path','dictionary','ACCOUNT','REVISION','entry','require',harness+';return workspaceBundle(false,false,true);')(choose,ts,fs,path,dictionary,ACCOUNT,REVISION,'app/dashboard/sites/SiteQuickCreate.tsx',require).replace("companyName:{value:'Exemple'}","companyName:{value:'Atelier Lorme'}");
const sheets=['SiteQuickCreate','WordPressDictation','SiteModelGallery','SitePageSubscription','SiteCreateMedia'].map(name=>fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8')).join('\n');
const output=path.resolve('..','preparation-qa');fs.mkdirSync(output,{recursive:true});
const{chromium,webkit}=require('@playwright/test');
test('Studio prices full creation by format and extensions by difference, independently of the rebuild cooldown',{timeout:60000},async()=>{
 const browser=await chromium.launch();
 const load=modules(),drafts=load('app/dashboard/sites/siteQuickCreateDraft.ts');
 const program=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram;
 const {compositionProject}=await import('./composition-renderer.fixture.mjs');
 const price=cost=>dictionary.studioCost.replace('{cost}',String(cost));
 const balance=remaining=>dictionary.studioBalance.replace('{remaining}',String(remaining));
 try{for(const [size,remaining,width=1440] of [[0,1200],[0,1500],[0,1500,390],[0,1500,320],[4,400],[4,800],[4,800,390],[4,800,320],[6,300]]){
  const page=await browser.newPage({viewport:{width,height:width===320?568:width===390?844:900}}),errors=[],unexpected=[];
  const capture=async name=>{
   const folder=process.env.INRCY_SITE_PRICING_SCREENSHOTS;
   if(folder)await page.screenshot({path:path.join(folder,'generation-credits-'+width+'-'+name+'.png')});
  };
  page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
   const req=route.request(),pathname=new URL(req.url()).pathname;
   if(req.method()!=='GET'){unexpected.push(req.method()+' '+pathname);return route.abort();}
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;background:#0b1429;color:#eef4ff;font:14px/1.5 system-ui,sans-serif}main{height:100dvh;padding:12px;max-width:100%}'+sheets+'</style><main></main>'});
   if(pathname.startsWith('/sites/design/'))return route.fulfill({contentType:'image/webp',body:fs.readFileSync(choose('public'+pathname))});
   const data={'/api/sites/drafts':{draft:null},'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},
    '/api/sites/generation-journal':{journal:null},'/api/sites/media':{items:[],nextOffset:null},'/api/sites/page-subscription':{maxPages:8,paidPages:8,canManage:true,pending:null,invoice:null}}[pathname];
   if(data)return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
   unexpected.push(pathname);return route.abort();
  });
  await page.goto('https://studio.example.test/studio');
  if(size){
   const source=compositionProject('graphic',false),recipe=program(size,2);
   source.creationProgram={version:2,id:recipe.id};
   source.pages=recipe.pages.map(({id,blocks})=>({id,title:'Page '+id,sections:blocks.map(block=>({type:block.type,title:'Titre',body:'Texte de la page '+id,items:[],cta:null}))}));
   source.artDirection.sections=recipe.pages.map(({id,opening,blocks})=>({pageId:id,opening,layouts:blocks.map(b=>b.layout),density:blocks.map(b=>b.density),media:blocks.map(b=>b.media)}));
   const initial={...drafts.emptySiteQuickDraft(ACCOUNT),result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:true,project:source},enrichmentComplete:true};
   await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[drafts.quickDraftKey('studio'),drafts.encodeSiteQuickDraft(initial)]);
  }
  await page.evaluate(([size,remaining])=>{
   window.siteAllowance={wallet:'studio',limit:1500,remaining,nextEligibleAt:null,generationCost:800,editCost:10};
   window.siteGenerationWindow={available:!size,pending:false,nextEligibleAt:size?'2030-01-30T12:00:00Z':null};
  },[size,remaining]);
  await page.addScriptTag({content:bundle});
  if(size)await page.getByRole('button',{name:dictionary.newProjectFromDna}).click();
  const usage=page.locator('[data-site-usage]');
  const formats=size===4?[[6,400],[8,700]]:size===6?[[8,300]]:[[4,800],[6,1200],[8,1500]];
  const action=page.getByRole('button',{name:size?dictionary.createRevisionApply:dictionary.quickGenerate});
  await usage.waitFor();
  await page.getByText(dictionary.siteOptionChecking,{exact:true}).waitFor({state:'hidden'});
  for(const [target,cost] of formats){
   const option=page.getByRole('button',{name:target+' pages',exact:true});
   assert.ok((await option.innerText()).includes(price(cost)));
   await option.click();
   assert.ok(await option.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&node.closest('fieldset').scrollWidth<=node.closest('fieldset').clientWidth+1),width+'px pricing choice overflows');
   assert.ok((await usage.innerText()).includes(balance(remaining)));
   assert.equal((await usage.innerText()).includes(dictionary.studioInsufficient),remaining<cost);
   assert.doesNotMatch(await page.locator('main').innerText(),/crédits? Site Web|crédits? média/iu);
   if(!size&&remaining===1500){
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.mouse.move(0,0);
    await capture(target+'-pages');
   }
   if(!size)await page.locator('.steps button').nth(2).click();
   await action.waitFor();assert.ok((await action.innerText()).includes(price(cost)));
   assert.ok(await action.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&node.getBoundingClientRect().right<=innerWidth+1),width+'px pricing action overflows');
   assert.equal(await action.isDisabled(),remaining<cost);
   if(width===320)await action.scrollIntoViewIfNeeded();
   if(width>=390 || !size)assert.ok(await action.evaluate(node=>node.getBoundingClientRect().bottom<=innerHeight+1),width+'px pricing action clipped');
   if(size&&remaining>=cost)await capture('extension-'+size+'-'+target);
   assert.doesNotMatch(await page.locator('main').innerText(),/crédits? Site Web|crédits? média/iu);
   if(!size&&remaining===1500&&target===8)await capture('validation');
   if(!size)await page.locator('.steps button').nth(0).click();
  }
  if(size){
   await page.getByRole('radio',{name:dictionary.createRebuildMode}).check();
   await page.getByRole('button',{name:'4 pages',exact:true}).click();
   assert.ok((await action.innerText()).includes(price(800)));
   assert.ok(await action.isDisabled());
   if(remaining===800)assert.match(await usage.innerText(),/2030/u);
   const steps=page.locator('[data-site-create-step] button');
   for(const [index,step] of ['format','theme','media'].entries()){
    await steps.nth(index).click();
    await page.locator('[data-revision-step="'+step+'"]').waitFor();
    await capture('revision-'+step);
    const box=await action.boundingBox(),{height}=page.viewportSize();
    assert.ok(box.y>=0&&box.y+box.height<=height,`${width}x${height}: ${step} revision action clipped`);
    assert.ok(await page.locator('.revisionContent').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
   }
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);await page.close();
 }}finally{await browser.close();}
});
for(const engine of[chromium,webkit])test(engine.name()+' initial preparation is compact, reversible, keyboard accessible and never orders or generates by navigation',{timeout:60000},async()=>{
 const browser=await engine.launch();try{for(const [width,height]of[[1440,900],[1366,768],[390,844]]){
  const page=await browser.newPage({viewport:{width,height}}),errors=[],writes=[],unexpected=[];page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url());
   if(request.method()!=='GET'){writes.push(url.pathname);return route.abort();}
   if(url.pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0;background:#0b1429;color:#eef4ff;font:14px/1.5 system-ui,sans-serif}main{height:100dvh;padding:12px;max-width:100%}'+sheets+'</style><main></main>'});
   if(url.pathname.startsWith('/sites/design/'))return route.fulfill({contentType:'image/webp',body:fs.readFileSync(choose('public'+url.pathname))});
   const data={'/api/sites/drafts':{draft:null},'/api/sites/generation-journal':{journal:null},'/api/sites/page-subscription':{maxPages:4,paidPages:4,canManage:true,pending:null,invoice:null},'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true}}[url.pathname];
   if(!data){unexpected.push(url.pathname);return route.abort();}return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  await page.goto('https://studio.example.test/studio');await page.evaluate(()=>{window.siteAllowance={limit:50,remaining:50,nextEligibleAt:null,generationCost:40,editCost:1};window.siteGenerationWindow={available:true,pending:false,nextEligibleAt:null};});await page.addScriptTag({content:bundle});
  const next=page.getByRole('button',{name:dictionary.creationNext,exact:true});await next.waitFor();await page.waitForFunction(()=>!document.querySelector('.stepActions button:last-child')?.disabled);
  assert.equal(await page.locator('[data-site-preparation]').count(),1);assert.equal(await page.getByRole('button',{name:'4 pages',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('textarea').count(),0,'advanced instruction is absent from the first decision');
  assert.ok(await page.locator('[data-site-preparation]').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  await page.screenshot({path:path.join(output,engine.name()+'-format-'+width+'.png')});
  await page.screenshot({path:path.join(output,engine.name()+'-format-4-'+width+'.png')});
  const rows=await page.locator('[data-page-format]').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().toJSON()));
  const detail=await page.locator('[data-format-detail="4"]').boundingBox();
  assert.equal(rows.length,3);assert.ok(rows[0].bottom<=rows[1].top&&rows[1].bottom<=rows[2].top);
  assert.ok(width===390?detail.y>=rows[0].bottom-1&&detail.y<rows[1].top:detail.x>=rows[0].right-1);
  assert.ok((await page.locator('[data-page-format="8"]').innerText()).includes(dictionary.createSeoRecommended));
  const checkFit=async()=>{
   const panel=page.locator('[data-site-preparation]');
   assert.ok(await panel.evaluate(node=>node.scrollHeight<=node.clientHeight+1),`${width}x${height}: preparation should fit without scrolling`);
   const panelBox=await panel.boundingBox(),nextBox=await next.boundingBox();
   assert.ok(nextBox.y>=panelBox.y&&nextBox.y+nextBox.height<=panelBox.y+panelBox.height-1,`${width}x${height}: final CTA entirely visible`);
  };
  await checkFit();
  for(const count of[6,8]){
   await page.getByRole('button',{name:count+' pages',exact:true}).click();assert.equal(await next.isDisabled(),true);assert.equal(await page.locator('.steps button').nth(2).isDisabled(),true);
   assert.ok((await page.locator('[data-format-detail="'+count+'"]').innerText()).includes(dictionary['pagePlan'+count]));
   await checkFit();
   const option=page.getByRole('button',{name:dictionary.siteOptionReview,exact:true}),optionBox=await option.boundingBox();assert.ok(optionBox.y+optionBox.height<=height-12,'active upgrade action remains in view');
   await page.screenshot({path:path.join(output,engine.name()+'-format-'+count+'-'+width+'.png')});
  }
  if(width===390){
   await page.setViewportSize({width:320,height:568});
   const panel=page.locator('[data-site-preparation]');assert.ok(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'narrow reflow has no horizontal clipping');
   await next.scrollIntoViewIfNeeded();const finalBox=await next.boundingBox();assert.ok(finalBox.y>=0&&finalBox.y+finalBox.height<=568,'short screens retain scroll access to the complete CTA');
   await page.setViewportSize({width,height});
  }
  await page.getByRole('button',{name:'4 pages',exact:true}).click();await page.locator('.steps button').nth(2).click();await page.getByRole('button',{name:dictionary.quickGenerate,exact:false}).waitFor();
  assert.equal(await page.locator('[data-site-create-step="media"]').count(),1,'media can be reached directly with valid defaults');
  await page.screenshot({path:path.join(output,engine.name()+'-media-'+width+'.png')});
  await page.locator('.steps button').nth(1).click();await page.getByRole('radio',{name:dictionary.generationStyleDynamic,exact:true}).check();
  const advanced=page.locator('.preparationAdvanced');assert.equal(await advanced.getAttribute('open'),null);await advanced.locator('summary').click();await advanced.locator('textarea').fill('Des matières naturelles');
  await page.evaluate(()=>{Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:class{
   start(){window.speech=this;this.onstart();}
   stop(){this.onend();}
  }});});
  const mic=advanced.locator('[data-wordpress-dictation] button');
  await mic.click();
  assert.ok(await next.isDisabled());
  assert.ok(await advanced.locator('textarea').isDisabled());
  await page.evaluate(()=>window.speech.onresult({results:[[{transcript:'et des titres courts'}]]}));
  await mic.click();
  assert.ok(await next.isEnabled());
  await page.screenshot({path:path.join(output,engine.name()+'-theme-'+width+'.png')});
  await page.locator('.steps button').nth(0).click();
  // Let the step's scheduled focus restoration finish before testing keyboard navigation.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.locator('.steps button').nth(1).focus();await page.keyboard.press('Enter');assert.equal(await advanced.locator('textarea').inputValue(),'Des matières naturelles et des titres courts');
  assert.ok(await page.getByRole('radio',{name:dictionary.generationStyleDynamic,exact:true}).isChecked());
  assert.ok(await page.locator('[data-site-preparation]').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.deepEqual(unexpected,[]);await page.close();
 }}finally{await browser.close();}
});
