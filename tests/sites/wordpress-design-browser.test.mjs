import test from 'node:test';
import assert from 'node:assert/strict';
import {ACCOUNT,chromium,webkit,site,doc,words,openFixture} from './wordpress-connection.fixture.mjs';
import {modules} from './page-selection.fixture.mjs';

const load=modules();
const c=load("app/dashboard/sites/wordPressDesignCopy.ts").designCopy("fr-FR");
const {palettes}=load("lib/sites/wordpressDesign.ts");
const {sanitizeWordPressPreview}=load('lib/sites/wordpressPreviewDocument.ts');
const sample=`<!DOCTYPE html><html lang="fr"><head><style>body{font-family:Arial,sans-serif;margin:0;color:#292d35}header{font-weight:700;letter-spacing:2px;padding:1.75rem 7%;border-bottom:1px solid #9896a433}main{padding:1rem 7% 3rem}h1{font-size:36px;margin:.45em 0;max-width:16ch}.wp-block-columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:18px}.wp-block-button__link{display:inline-block;padding:10px;border:1px solid}.wp-block-column{padding:20px}p{max-width:49ch}</style></head>
<body><header class="site-header">ATELIER  •  HORIZON</header><main class="entry-content"><div class="wp-block-group"><small>ÉBÉNISTERIE &nbsp; / &nbsp; BORDEAUX</small><h1>Des meubles faits pour votre intérieur.</h1><p>Du premier croquis à la pose, notre atelier donne forme à vos projets en bois massif.</p><a class="wp-block-button__link">Découvrir nos créations</a></div>
<div class="wp-block-columns"><div class="wp-block-column has-background"><h3>Sur mesure</h3><p>Un projet pensé avec vous.</p></div><div class="wp-block-column has-background"><h3>Restauration</h3><p>Une seconde vie pour vos meubles.</p></div></div></main></body></html>`;
function mock(bridge=true) {
 const slot={current:null,previous:null,canUndo:false,revision:'a'.repeat(64)};
 const design={page:{...slot},site:{...slot},canSite:true,canPage:true};
 const page={...doc,url:'https://atelier.example/',design:bridge?design:undefined};
 const preview={...sanitizeWordPressPreview(sample,page.url),revision:doc.revision,scriptsDisabled:true};
 return req=>{
  if(req.path.endsWith('/pages/12'))return {ok:true,accountId:ACCOUNT,document:page};
  if(req.path.endsWith('/preview'))return {ok:true,accountId:ACCOUNT,preview};
  if(req.path.endsWith('/companion'))return {ok:true,accountId:ACCOUNT,action:'manual'};
  if(req.path.endsWith('/design')){
   if(req.body.operation==='suggest')return {ok:true,accountId:ACCOUNT,design:palettes[0],summary:'Le fond ivoire et les tons terre cuite rappellent les essences de bois. Les titres structurent les deux métiers.'};
   const target=design[req.body.scope];
   design[req.body.scope]={...target,current:req.body.operation==='undo'?target.previous:req.body.design,previous:target.current,canUndo:true,revision:'b'.repeat(64)};
   return {ok:true,accountId:ACCOUNT,state:design};
  }
 };
}
for(const [scope,command] of [['site','Donne un thème sombre à tout le site avec des boutons bleus'],['page','Modernise cette page avec un fond clair et des sections aérées']]){
 test('the general AI editor previews a '+scope+' design without a text proposal or a write',async()=>{
  const browser=await chromium.launch();try{
   const {page,requests,errors}=await openFixture(browser,site,mock());
   await page.setViewportSize({width:1400,height:840});
   await page.getByRole('button',{name:/Accueil/}).click();
   await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).click();
   await page.getByRole('textbox',{name:words.workspaceInstruction,exact:true}).fill(command);
   assert.ok((await page.locator('#wordpress-request-help').innerText()).includes(c[scope]));
   await page.getByRole('button',{name:new RegExp(words.workspaceGenerate)}).click();
   await page.getByText(/fond ivoire/).waitFor();
   assert.equal(await page.getByRole('button',{name:c[scope],exact:true}).getAttribute('aria-pressed'),'true');
   await page.locator('iframe[title="'+c.compare+'"]').waitFor();
   const posts=requests.filter(r=>r.method==='POST');
   assert.equal(posts.length,1);assert.equal(posts[0].body.operation,'suggest');assert.equal(posts[0].body.scope,scope);
   assert.equal(posts[0].body.instruction,command);assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 });
}
for(const engine of [chromium,webkit])test(engine.name()+' design compares a sandboxed page and publishes to the confirmed scope only',async()=>{
 const browser=await engine.launch();
 try{
  const {page,requests,errors}=await openFixture(browser,site,mock(),undefined,true);
  await page.setViewportSize({width:1490,height:940});
  const button=name=>page.getByRole('button',{name,exact:true});
  await button("Design").first().click();
  await button(c.site).click();await button(c.ai).click();
  await page.getByText(/fond ivoire/).waitFor();
  assert.equal(requests.filter(x=>x.method==='POST').length,1);
  const frame=page.locator('iframe[title="'+c.compare+'"]');
  assert.equal(await frame.getAttribute('sandbox'),'');
  assert.match(await frame.getAttribute('srcdoc'),/--inr-paper:#faf8f2/);
  await frame.contentFrame().getByRole('heading',{level:1}).waitFor();
  if (engine===chromium&&process.env.INRCY_DESIGN_SCREENSHOT)await page.screenshot({path:process.env.INRCY_DESIGN_SCREENSHOT});
  await button(words.workspaceBefore).click();assert.ok(await button(c.all).isDisabled());
  await button(words.workspaceAfter).click();await button(words.wpMobile).click();
  assert.ok((await frame.boundingBox()).width<=391);
  await button(c.all).click();await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(false));
  assert.equal(requests.filter(x=>x.method==='POST').length,1);
  await button(c.all).click();await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(true));
  await page.getByText(c.ready,{exact:true}).waitFor();
  const post=requests.filter(x=>x.method==='POST').at(-1).body;
  assert.equal(post.operation,'apply');assert.equal(post.scope,'site');assert.equal(post.confirm,true);
  await button(c.undo).click();assert.equal(requests.filter(x=>x.method==='POST').length,2);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('a timed-out design write remains locked across failed reloads and never sends the change twice',async()=>{
 const browser=await chromium.launch();
 try{
  const base=mock();
  let reads=0;
  const {page,requests,errors}=await openFixture(browser,site,req=>{
   if(req.path.endsWith('/design'))return {ok:false,code:'SITE_TIMEOUT'};
   if(req.path.endsWith('/pages/12')&&!req.prefetch&&++reads===2)return {ok:false,code:'SITE_TIMEOUT'};
   return base(req);
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('Design').first().click();
  await button(c.preset1).click();
  await button(c.apply).click();
  await page.waitForFunction(()=>dialogs.length===1);
  await page.evaluate(()=>dialogs.shift().resolve(true));
  await page.getByText(c.stale,{exact:true}).waitFor();
  await button(c.reload).click();
  await page.getByText(words.connectionErrorTimeout,{exact:true}).waitFor();
  assert.ok(await button(c.apply).isDisabled());
  await button(c.reload).click();
  await button(c.reload).waitFor({state:'detached'});
  await button(c.preset1).click();
  assert.ok(await button(c.apply).isEnabled());
  assert.equal(requests.filter(req=>req.method==='POST').length,1);
  assert.equal(reads,3);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('iNrStudio quotes site-wide style at 10 credits even if options are folded and keeps manual apply free',async()=>{
 const browser=await chromium.launch();
 try{
  const {page,requests,errors}=await openFixture(browser,site,mock(),{wallet:'studio',remaining:10,limit:500,nextEligibleAt:null});
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('Design').first().click();
  const price=n=>words.studioCost.replace('{cost}','10')+' · '+words.studioBalance.replace('{remaining}',String(n));
  const quote=page.getByText(price(10),{exact:true});
  await quote.waitFor();
  for(const [width,height] of [[320,568],[390,844],[1490,940]]){
    await page.setViewportSize({width,height});
    const bounds=await quote.evaluate(node=>{
      const box=node.getBoundingClientRect(),canvas=node.closest('section').getBoundingClientRect();
      return {bottom:box.bottom,right:box.right,edge:canvas.right,limit:canvas.bottom};
    });
    assert.ok(bounds.bottom<=bounds.limit&&bounds.right<=bounds.edge,width+'px '+JSON.stringify(bounds));
  }
  await button(c.site).click();
  await button(words.wpCollapse).click();
  await page.getByText(price(10),{exact:true}).waitFor();
  await button(c.ai).click();
  await page.getByText(price(0),{exact:true}).waitFor();
  assert.ok(await button(c.ai).isDisabled());
  assert.ok(await button(c.all).isEnabled());
  const posts=requests.filter(req=>req.method==='POST');
  assert.equal(posts.length,1);assert.equal(posts[0].body.scope,'site');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('on a phone without a companion the previews stay free and no publication is offered',async()=>{
 const browser=await chromium.launch();
 try{
  const {page,requests,errors}=await openFixture(browser,site,mock(false),undefined,true);
  await page.getByRole('button',{name:'Design',exact:true}).first().click();
  await page.getByRole('button',{name:c.preset3,exact:true}).click();
  assert.equal(await page.getByRole('button',{name:c.apply,exact:true}).count(),0);
  assert.equal(await page.locator('[data-wordpress-companion]').count(),1);
  assert.equal(requests.filter(x=>x.method==='POST').length,0);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1),true);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
for(const engine of [chromium,webkit])test(engine.name()+' preview zoom preserves the template viewport, scope, controls and stays local across before/after and mobile/desktop',async()=>{
 const browser=await engine.launch();
 try{
  const {page,requests,errors}=await openFixture(browser,site,mock(),undefined,true);
  await page.setViewportSize({width:1490,height:940});
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('Design').first().click();
  const frame=page.locator('iframe[data-preview-zoom]'),viewport=page.locator('[data-design-viewport]');await frame.waitFor();
  const initial=await frame.evaluate(element=>({width:element.clientWidth,height:element.clientHeight,style:element.getAttribute('srcdoc')}));
  const controlBounds=await page.getByRole('complementary',{name:c.title}).boundingBox();
  await button(c.zoomOut).click();await button(c.zoomOut).click();assert.ok(await button(c.zoomOut).isDisabled());assert.equal(await frame.getAttribute('data-preview-zoom'),'50');
  const small=await frame.boundingBox();assert.ok(Math.abs(small.width-initial.width*.5)<2);assert.ok(Math.abs(small.height-initial.height*.5)<2);
  assert.equal(await frame.evaluate(element=>element.clientWidth),initial.width);assert.equal(await frame.getAttribute('srcdoc'),initial.style);
  await button(c.preset1).click();await button(words.workspaceBefore).click();await button(words.workspaceAfter).click();assert.equal(await frame.getAttribute('data-preview-zoom'),'50');
  await button(words.wpMobile).click();assert.equal(await frame.getAttribute('data-preview-zoom'),'50');assert.ok(await frame.evaluate(element=>element.clientWidth)<=390);
  await button(c.desktop).click();assert.equal(await frame.getAttribute('data-preview-zoom'),'50');
  for(let n=0;n<6;n++){
   await button(c.zoomIn).click();
   const level=await frame.getAttribute('data-preview-zoom');
   if(engine===chromium&&process.env.INRCY_DESIGN_SCREENSHOT&&['75','125'].includes(level))await page.screenshot({path:process.env.INRCY_DESIGN_SCREENSHOT.replace('.png','-zoom-'+level+'.png')});
  }
  assert.equal(await frame.getAttribute('data-preview-zoom'),'200');assert.ok(await button(c.zoomIn).isDisabled());
  assert.equal(await frame.evaluate(element=>element.clientWidth),initial.width);const large=await frame.boundingBox();assert.ok(Math.abs(large.width-initial.width*2)<2);assert.ok(Math.abs(large.height-initial.height*2)<2);
  assert.ok(await viewport.evaluate(element=>element.scrollWidth>element.clientWidth));
  const afterBounds=await page.getByRole('complementary',{name:c.title}).boundingBox();assert.deepEqual(afterBounds,controlBounds);
  await button(c.resetZoom).click();assert.equal(await frame.getAttribute('data-preview-zoom'),'100');
  assert.equal(requests.filter(request=>request.method==='POST').length,0);
  for(const [width,height]of [[390,844],[320,568]]){await page.setViewportSize({width,height});await page.waitForFunction(()=>{const viewport=document.querySelector('[data-design-viewport]'),frame=viewport?.querySelector('iframe');return frame&&Math.abs(frame.clientWidth-Math.floor(viewport.getBoundingClientRect().width))<2;});if(process.env.INRCY_DESIGN_SCREENSHOT)await page.screenshot({path:process.env.INRCY_DESIGN_SCREENSHOT.replace('.png','-mobile-'+width+'.png')});await button(c.zoomIn).click();await button(c.zoomOut).click();assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1),true);await button(c.resetZoom).click();}
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('a draft without a public preview still offers companion installation',async()=>{
 const browser=await chromium.launch();try{
  const base=mock(false),{page,requests,errors}=await openFixture(browser,site,request=>request.path.endsWith('/pages/12')?{ok:true,accountId:ACCOUNT,document:{...doc,status:'draft'}}:base(request),undefined,true);
  await page.getByRole('button',{name:'Design',exact:true}).first().click();await page.locator('[data-wordpress-companion]').waitFor();assert.equal(await page.locator('iframe[data-preview-zoom]').count(),0);assert.equal(requests.filter(request=>request.method==='POST').length,0);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
