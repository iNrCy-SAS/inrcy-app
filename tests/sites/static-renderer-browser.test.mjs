import { browserPreviewSources } from './browser-preview-sources.fixture.mjs';
import { createServer } from 'node:http';
import test from 'node:test';import assert from 'node:assert/strict';import {mkdirSync,readFileSync} from 'node:fs';import path from 'node:path';
import {compositionProject} from './composition-renderer.fixture.mjs';
import {modules,project,input,newOfflineSitePage,ROOT,BASE,require} from './static-renderer.fixture.mjs';
const {chromium,webkit}=require('@playwright/test'),load=modules(),{buildStaticSiteBundle}=load('lib/sites/siteStaticBundle.ts');
const output=process.env.INRCY_STATIC_RENDERER_OUTPUT;if(output)mkdirSync(output,{recursive:true});
test('hosted generated editor keeps the dashboard, responsive preview and shared viewport tools together', {timeout:90000}, async()=>{
 const catalogue=JSON.parse(readFileSync(path.join(ROOT,'messages/fr-FR/dashboard.json'),'utf8'));
 const dictionary={...catalogue.siteWorkspace,siteLegal:catalogue.siteLegal};
 const css=['sites','SiteFullPreview'].map(name=>readFileSync(path.join(ROOT,'app/dashboard/sites/'+name+'.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')).join('\n');
 const runtime=previewRuntime(dictionary);
 for(const [browserType,width,height] of [[chromium,1680,890],[webkit,1024,768],[webkit,390,844]]){
  const browser=await browserType.launch();
  try{
   const page=await newOfflineSitePage(browser,{viewport:{width,height}});
   page.setDefaultTimeout(4500);
   await page.setContent('<style>body{margin:0;font:14px Arial;background:#070e20;color:white}header[data-dashboard-workspace-header]{height:50px;box-sizing:border-box}</style><div id="root"></div>');
   await page.addStyleTag({content:css});
   await page.addScriptTag({content:runtime});
   await page.evaluate(model=>{
    const React=load('react'),h=React.createElement,Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
    const {SiteEditorHost}=load('app/dashboard/sites/siteEditorHost.ts');
    function App(){
     const ref=React.useRef(null),[open,setOpen]=React.useState(false),[activity,setActivity]=React.useState(null);
     const [host]=React.useState(()=>({viewport:ref,onActivity:setActivity}));
     return h('main',{className:'page','data-active-path':'create','data-dirty':activity?.dirty},
      h('header',{'data-dashboard-workspace-header':true},'Site Web'),
      h('div',{ref,className:'content','data-editor-open':activity?true:undefined},
       h('section',{'data-site-creation':true},
        h('button',{onClick:()=>setOpen(true)},'Ouvrir'),
        open&&h(SiteEditorHost.Provider,{value:host},h(Preview,{
         project:model,initialEditing:true,publicationChecking:true,busy:false,domain:null,technicalUrl:null,error:null,
         onChooseDomain(){},onRefine(){},onManualSave:async()=>true,onManualProject:async()=>true,onClose:()=>setOpen(false),onPublish(){}
        })))));
    }
    load('react-dom/client').createRoot(document.querySelector('#root')).render(h(App));
   },compositionProject('graphic',true));
   const header=page.locator('header[data-dashboard-workspace-header]'), screen=page.locator('[data-site-full-preview]');
   const canvas=screen.locator('.website'),more=screen.locator('[data-site-more]');
   async function showTools(){if(await more.isVisible() && await more.getAttribute('aria-expanded')!=='true')await more.click();}
   await page.getByText('Ouvrir',{exact:true}).click();
   await canvas.waitFor();
   assert.ok(await header.isVisible());
   const head=await header.boundingBox(),box=await screen.boundingBox();
   const workspace=await page.locator('.content').boundingBox();
   assert.ok(box.y>=head.y+head.height && box.width>=width-42 && box.height>=workspace.height-1,JSON.stringify({head,box,workspace}));
   assert.ok(await screen.locator('.toolbar .primary').isDisabled());
   assert.ok(await screen.locator('.toolbar .modify').isEnabled());
   assert.ok(await screen.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   if(output)await page.screenshot({path:path.join(output,'hosted-'+width+'.png')});
   if(width<=800){
    const fold=screen.locator('.foldTab');
    assert.equal(await fold.getAttribute('aria-expanded'),'false');
    assert.ok((await canvas.boundingBox()).height>box.height*0.75);
    await canvas.locator('h1').first().click();
    assert.equal(await fold.getAttribute('aria-expanded'),'true');
    assert.ok((await canvas.boundingBox()).height>(await screen.locator('.editPanel').boundingBox()).height);
    if(output)await page.screenshot({path:path.join(output,'hosted-panel-'+width+'.png')});
    await fold.click();
    assert.equal(await fold.getAttribute('aria-expanded'),'false');
   }
   await showTools();
   const percent=screen.locator('[data-wp-zoom-reset]');
   await screen.locator('[data-wp-zoom-out]').click();
   assert.equal(await percent.textContent(),'90 %');
   assert.equal(await canvas.evaluate(el=>Number(el.style.zoom)),0.9);
   await percent.click();
   assert.equal(await percent.textContent(),'100 %');
   await screen.getByRole('button',{name:dictionary.wpMobile,exact:true}).click();
   assert.ok((await canvas.boundingBox()).width<=391);
   assert.equal(await screen.locator('[data-site-zoom]').count(),0);
   assert.ok(await canvas.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   await showTools();
   await screen.getByRole('button',{name:dictionary.wpMobile,exact:true}).click();
   await showTools();
   await screen.getByRole('button',{name:dictionary.wpFull,exact:true}).click();
   assert.ok(await header.isHidden());
   await page.keyboard.press('Escape');
   await header.waitFor();
   await showTools();
   await screen.locator('button.design').click();
   const color=screen.locator('input[type=color]').first();
   await color.waitFor();
   await color.fill('#939393');
   await page.waitForSelector('main[data-dirty=true]');
   let confirmations=0;
   page.on('dialog',async dialog=>{confirmations++;await dialog.dismiss();});
   await screen.locator('.back').click();
   assert.equal(confirmations,1);
   assert.ok(await color.isVisible());
  }finally{await browser.close();}
 }
});
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL6WQAAAABJRU5ErkJggg==','base64');
test('renderer media tests cannot reach storage from the preview or another page in its context', async () => {
 const received = [];
 const storage = createServer((request, response) => { received.push(request.url); response.end(); });
 await new Promise((resolve, reject) => storage.once('error', reject).listen(0, '127.0.0.1', resolve));
 const origin = 'http://127.0.0.1:' + storage.address().port;
 const model = project({media:true});
 const paths = [model.visuals.hero, ...model.visuals.gallery, model.video].map(asset => new URL(asset.url).pathname);
 try {
  for (const engine of [chromium, webkit]) {
   const browser = await engine.launch();
   try {
    const preview = await newOfflineSitePage(browser);
    for (const page of [preview, await preview.context().newPage()]) {
     await page.route(origin+'/', route => route.fulfill({ contentType:'text/html', body:'<!doctype html><title>Local fixture</title>' }));
     await page.goto(origin+'/');
     assert.deepEqual(await page.evaluate(async paths => Promise.all(paths.map(async path => {
      try { await fetch(path); return true; } catch { return false; }
     })), paths), [false,false,false]);
    }
   } finally { await browser.close(); }
  }
  assert.deepEqual(received, [], 'No fixture image or video was requested from the storage server');
 } finally { await new Promise(resolve => storage.close(resolve)); }
});
test('real standalone pages remain navigable, accessible and contained on mobile/tablet/desktop in Chromium and WebKit',{timeout:120000},async()=>{
 for(const browserType of[chromium,webkit]){const browser=await browserType.launch({headless:true});
  try{const page=await newOfflineSitePage(browser);const errors=[];page.on('pageerror',error=>errors.push(error.message));let files=new Map();
   await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin==='https://atelier.example.test'){const file=url.pathname.startsWith('/direct/assets/')?'assets/site.css':url.pathname==='/'?'index.html':url.pathname.endsWith('/')?url.pathname.slice(1)+'index.html':url.pathname.slice(1);const content=files.get(file);return content===undefined?route.fulfill({status:404,body:''}):route.fulfill({status:200,body:content,contentType:file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':file.endsWith('.xml')?'application/xml':'text/plain'});}
    if(url.hostname==='jksufvtiyoexnouzlpdp.supabase.co'&&url.pathname.endsWith('.webp'))return route.fulfill({status:200,contentType:'image/png',body:pixel});return route.abort();});
   for(const design of['editorial','organic','bold','precise','studio'])for(const width of[320,390,768,1440]){
    const data=input({project:project({design,media:design==='studio'})}),bundle=buildStaticSiteBundle(data);files=new Map(bundle.files.map(f=>[f.path,f.content]));await page.setViewportSize({width,height:900});await page.goto(data.baseUrl);await page.locator('h1').waitFor();
    const metrics=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth+1,main:document.querySelectorAll('main').length,h1:document.querySelectorAll('h1').length,header:document.querySelector('.inrcy-site-header').getBoundingClientRect().width,mainWidth:document.querySelector('main').getBoundingClientRect().width}));assert.equal(metrics.overflow,false,`${browserType.name()} ${design} ${width}`);assert.equal(metrics.main,1);assert.equal(metrics.h1,1);assert.ok(metrics.header>0&&metrics.mainWidth<=width);
    // Safari's preference controls whether Tab includes links; verify the actual skip action in both engines.
    await page.locator('.inrcy-site-skip').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('main').evaluate(el=>el===document.activeElement),true,`${browserType.name()} skip target`);
    await page.locator('nav a[data-site-page="services"]').click();await page.waitForURL('**/services/');assert.equal(await page.locator('h1').textContent(),'Nos services');await page.locator('nav a[data-site-page="contact"]').click();await page.waitForURL('**/contact/');assert.equal(await page.locator('a[href^="mailto:"]').getAttribute('href'),'mailto:bonjour@example.test');assert.equal(await page.locator('a[href^="tel:"]').getAttribute('href'),'tel:+33123456789');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    if(output&&(width===390||width===1440)){await page.goto(data.baseUrl);await page.screenshot({path:path.join(output,`${browserType.name()}-${design}-${width}.png`),fullPage:true});}
   }assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 }
});
function previewRuntime(dictionary={}){
 const sources={};
 for(const [name,file]of [['react','react.production.js'],['react/jsx-runtime','react-jsx-runtime.production.js'],['react-dom','react-dom.production.js'],['react-dom/client','react-dom-client.production.js'],['scheduler','scheduler.production.js']]){const packageName=name.startsWith('react-dom')?'react-dom':name.startsWith('react')?'react':name;sources[name]=readFileSync(path.join(path.dirname(require.resolve(packageName+'/package.json')),'cjs',file),'utf8');}
 Object.assign(sources,browserPreviewSources('app/dashboard/sites/SiteFullPreview.tsx','app/dashboard/_components/DashboardUnsavedNavigationProvider.tsx'));
 return `const sources=${JSON.stringify(sources)},dictionary=${JSON.stringify(dictionary)},cache={};function load(name,from=''){if(name==='next/navigation')return{useRouter:()=>globalThis.previewRouter};if(name==='next/script')return{__esModule:true,default:()=>null};if(name==='next-intl')return{useLocale:()=>'fr-FR',useTranslations:namespace=>(key,values)=>((namespace==="dashboard.siteLegal"?dictionary.siteLegal?.[key]:dictionary[key])??key).replace(/\\{(\\w+)\\}/g,(token,name)=>values?.[name]??token)};if(name.endsWith('.css'))return{__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};if(name.startsWith('@/'))name=name.slice(2)+'.ts';else if(name.startsWith('.')){const parts=(from.slice(0,from.lastIndexOf('/')+1)+name).split('/'),normalized=[];for(const part of parts){if(part==='..')normalized.pop();else if(part!=='.')normalized.push(part)}name=normalized.join('/')+'.ts'}if(!sources[name]&&sources[name+'x'])name+='x';if(cache[name])return cache[name].exports;if(!sources[name])throw Error('Unexpected browser dependency '+name);const record=cache[name]={exports:{}};new Function('require','module','exports','process',sources[name])(id=>load(id,name),record,record.exports,{env:{NODE_ENV:'production'}});return record.exports;}`;
}
async function setOptions(page,open) {
 const button=page.locator('[data-site-options]');
 if(await button.isVisible() && await button.getAttribute('aria-expanded')!==String(open))await button.click();
}

test('the actual generated preview mounts without Intl.Segmenter on legacy browsers',async()=>{
 const browser=await chromium.launch();
 try{
  const model=compositionProject('graphic',true),page=await newOfflineSitePage(browser,{viewport:{width:1280,height:800}}),errors=[];
  const program=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(6,2);
  const pages=model.pages,sections=model.artDirection.sections;
  model.pages=program.pages.map(entry=>({...structuredClone(pages.find(item=>item.id===entry.id)||pages[1]),id:entry.id}));
  model.artDirection.sections=program.pages.map(entry=>({...structuredClone(sections.find(item=>item.pageId===entry.id)||sections[1]),pageId:entry.id}));
  model.creationProgram={version:2,id:program.id};model.designIdentity='luxury';model.designSystem='luxe-6';model.editorialVolume='long-form-v1';
  model.pages[0].sections[1].body='Une phrase entière sur la création sur mesure. '.repeat(30);
  page.on('pageerror',error=>errors.push(error.message));
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({content:`Object.defineProperty(Intl,'Segmenter',{configurable:true,value:undefined});${previewRuntime()}`});
  await page.evaluate(model=>{
   const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
   load('react-dom/client').createRoot(document.querySelector('#root')).render(React.createElement(Preview,{
    project:model,busy:false,domain:null,technicalUrl:null,error:null,publicationMatchesPreview:true,
    onChooseDomain(){},onRefine(){},onClose(){},onPublish(){}
   }));
  },model);
  await page.locator('#inrcy-site-main h1').waitFor();
  assert.equal(await page.locator('#inrcy-site-main h1').textContent(),model.pages[0].title);
  assert.equal(await page.evaluate(()=>typeof Intl.Segmenter),'undefined');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('social profiles are visible in the actual preview and editor, follow Canaux on return and stay isolated across accounts', {timeout:120000},async()=>{
 const legacy=project(),signed=compositionProject('graphic',true);
 const recipe=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
 signed.pages=recipe.pages.map(pg=>signed.pages.find(item=>item.id===pg.id));
 signed.artDirection.sections=recipe.pages.map(pg=>signed.artDirection.sections.find(item=>item.pageId===pg.id));
 signed.designIdentity='luxury';signed.designSystem='luxe-4';signed.creationProgram={version:2,id:recipe.id};
 const browser=await chromium.launch();
 try {
  const runtime=previewRuntime();
  for(const [model,width,editing] of [[legacy,1280,false],[signed,390,true]]){
   const page=await newOfflineSitePage(browser,{viewport:{width,height:800}});
   await page.setContent('<div id="root"></div>');
   // The preview scroll container clips the site's off-screen skip link to the
   // canvas. Mount its real styles so it cannot overlap the publishing toolbar.
   await page.addStyleTag({content:readFileSync(path.join(ROOT,'app/dashboard/sites/SiteFullPreview.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});
   await page.addScriptTag({content:runtime});
   await page.evaluate(({model,editing})=>{
    const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
    const root=load('react-dom/client').createRoot(document.querySelector('#root'));
    window.reads=[];
    window.fetch=(url,options)=>new Promise(resolve=>window.reads.push({url,options,resolve}));
    window.show=accountId=>root.render(React.createElement(Preview,{
     accountId,project:model,initialEditing:editing,busy:false,domain:null,technicalUrl:'https://demo.example',error:null,
     publicationMatchesPreview:true,onChooseDomain(){},onRefine(){},onClose(){},onPublish:id=>{window.published=id;},
    }));
    window.reply=(index,channel,accountId,refreshPublicationId=null)=>window.reads[index].resolve(Response.json({
     ok:true,widget:null,accountId,refreshPublicationId,socialLinks:channel?[{channel:'instagram',url:'https://www.instagram.com/'+channel}]:[],
    }));
    window.show('first');
   },{model,editing});
   const request=index=>page.waitForFunction(i=>window.reads.length>i,index);
   const nav=page.locator('footer #inrcy-social'),link=nav.getByRole('link',{name:'Instagram',exact:true});
   await request(0);
   assert.match(await page.evaluate(()=>window.reads[0].url),/profiles=compare/u);
   await page.evaluate(()=>{for(let i=0;i<5;i++)window.dispatchEvent(new Event('focus'));});
   assert.deepEqual(await page.evaluate(()=>[window.reads.length,window.reads[0].options.signal.aborted]),[1,false]);
   await page.evaluate(()=>window.reply(0,'first','first'));
   await nav.waitFor();
   assert.equal(await link.getAttribute('href'),'https://www.instagram.com/first');
   assert.equal(await link.locator('svg').getAttribute('aria-hidden'),'true');
   const bounds=await link.boundingBox();
   assert.ok(bounds.width>=44&&bounds.height>=44);
   await link.focus();
   assert.equal(await link.evaluate(el=>document.activeElement===el),true);
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await request(1);
   await page.evaluate(()=>window.show('second'));
   await request(2);
   await nav.waitFor({state:'detached'});
   await page.evaluate(()=>{window.reply(2,'second','second');window.reply(1,'old','first');});
   await link.waitFor();
   assert.equal(await link.getAttribute('href'),'https://www.instagram.com/second');
   assert.equal(await page.evaluate(()=>window.reads[1].options.signal.aborted),true);
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await request(3);
   await page.evaluate(()=>window.reply(3,null,'second','saved-edition'));
   await nav.waitFor({state:'detached'});
   await page.getByRole('button',{name:'quickPublish ↗',exact:true}).click();
   assert.equal(await page.evaluate(()=>window.published),'saved-edition');
   await page.close();
  }
 } finally {await browser.close();}
});
test('the preview cannot publish stale SEO after an unsuccessful draft write', {timeout:60000}, async()=>{
 const browser=await chromium.launch();
 try {
  const page=await newOfflineSitePage(browser,{viewport:{width:390,height:844}});
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({content:`${previewRuntime()}
   const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
   window.sent=[];window.attempts=0;
   function App(){
    const [project,setProject]=React.useState(${JSON.stringify(project())});
    return React.createElement(Preview,{
     project,initialEditing:true,onManualSave:async()=>true,busy:false,domain:null,technicalUrl:null,error:null,
     onManualProject:async(source,next)=>{if(++window.attempts===1)return false;setProject(next);return true;},
     onPublish(){window.sent.push(project.seo.pages[0].title);},onRefine(){},onChooseDomain(){},onClose(){}
    });
   }
   load('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(App));`});
  const seo=page.locator('[data-generated-site-seo]'),publish=page.getByRole('button',{name:'quickPublish ↗',exact:true});
  await page.getByRole('button',{name:'Optimiser SEO',exact:true}).click();
  await seo.getByRole('tab',{name:'Balises Google'}).click();
  const title=seo.locator('input[maxlength="70"]'),save=seo.getByRole('button',{name:'Enregistrer dans le brouillon'});
  const revised='Créations et projets sur mesure';
  await title.fill(revised);
  assert.ok(await publish.isDisabled());
  await save.click();await seo.getByRole('alert').waitFor();
  assert.ok(await publish.isDisabled());
  assert.equal(await title.inputValue(),revised);
  assert.deepEqual(await page.evaluate(()=>window.sent),[]);
  await save.click();await seo.locator('select').selectOption('services');
  await page.getByRole('button',{name:'siteDraftEdit',exact:true}).click();
  assert.equal(await page.locator('#quick-site-ai-scope').inputValue(),'services:0');
  await publish.click();
  assert.deepEqual(await page.evaluate(()=>window.sent),[revised]);
 }finally{await browser.close();}
});
test('exhausting Site Web credits leaves manual block editing and publishing available', {timeout:60000}, async()=>{
 const model=compositionProject('graphic',true);
 const browser=await chromium.launch();
 try {
  const page=await newOfflineSitePage(browser,{viewport:{width:390,height:844}});
  for (const image of [model.visuals.hero, ...model.visuals.gallery]) {
   await page.route(image.url, route => route.fulfill({ contentType:'image/png', body:pixel }));
  }
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({content:`${previewRuntime()}
    const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
    globalThis.calls={paid:0,saved:[],published:0};
    load('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Preview,{
      project:${JSON.stringify(model)},aiEdits:{remaining:0,limit:50,generationCost:40,editCost:1},busy:false,domain:null,technicalUrl:null,error:null,
      onManualSave:async(source,target,fields)=>{calls.saved.push({target,fields});return true},
      onRefine:()=>{calls.paid++;throw Error('AI should be disabled')},onPublish:()=>calls.published++,onClose(){},onChooseDomain(){}
    }));`});
  await page.addStyleTag({content:readFileSync(path.join(ROOT,'app/dashboard/sites/SiteFullPreview.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});await page.getByRole('button',{name:'siteDraftEdit',exact:true}).click();
  await page.locator('#quick-site-ai-scope').selectOption('services:1');
  await page.getByRole('button',{name:'siteEditAi'}).click();
  await page.locator('#quick-site-ai-edit').fill('Reformuler ce texte');
  assert.equal(await page.getByRole('button',{name:'quickApply',exact:true}).isDisabled(),true);
  if(!await page.getByRole('button',{name:'siteEditManual'}).isVisible())await setOptions(page,true);
  await page.getByRole('button',{name:'siteEditManual'}).click();
  await page.getByLabel('workspaceField_title',{exact:true}).fill('Un nouveau titre');
  await page.getByLabel('workspaceField_content',{exact:true}).fill('Mon propre texte.');
  await page.getByRole('button',{name:'save',exact:true}).click();
  await page.locator('[data-site-edit-status="verified"]').waitFor();
  const saved=await page.evaluate(()=>globalThis.calls);
  assert.equal(saved.paid,0);
  assert.equal(saved.saved.length,1);
  assert.equal(saved.saved[0].fields.body,'Mon propre texte.');
  assert.deepEqual(saved.saved[0].target,{pageId:'services',sectionIndex:1,part:'text'});
  await page.getByRole('button',{name:'close',exact:true}).click();
  await page.getByRole('button',{name:'quickPublish ↗',exact:true}).click();
  assert.equal(await page.evaluate(()=>globalThis.calls.published),1);
 } finally {await browser.close();}
});
test('zooming another chapter in the actual preview preserves a manual edit until save', {timeout:60000},async()=>{
 const model=compositionProject('graphic',true),program=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
 model.creationProgram={version:2,id:program.id};model.designIdentity='dynamic';model.designSystem='dynamique-4';model.editorialVolume='long-form-v1';
 model.pages=program.pages.map(({id})=>({...structuredClone(model.pages.find(page=>page.id===id)??model.pages[1]),id}));
 model.artDirection.sections=program.pages.map(({id})=>({...structuredClone(model.artDirection.sections.find(plan=>plan.pageId===id)??model.artDirection.sections[1]),pageId:id}));
 const other=model.pages[0].sections[1];other.type='story';other.presentation={imageIds:[model.visuals.gallery[0].id]};
 const runtime=previewRuntime()+`const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
  load('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Preview,{
   project:${JSON.stringify(model)},busy:false,domain:null,technicalUrl:null,error:null,onClose(){},onRefine(){},onChooseDomain(){},onPublish(){},
   async onManualSave(source,target,fields){window.saved={target,body:fields.body};return true;}
  }));`;
 for(const [engine,width] of [[chromium,1440],[webkit,390]]){
  const browser=await engine.launch();try{
   const page=await newOfflineSitePage(browser,{viewport:{width,height:900}});
   await page.setContent('<div id="root"></div>');await page.addScriptTag({content:runtime});
   await page.addStyleTag({content:readFileSync(path.join(ROOT,'app/dashboard/sites/SiteFullPreview.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});await page.getByRole('button',{name:'siteDraftEdit',exact:true}).click();
   const scope=page.locator('#quick-site-ai-scope'),body=page.getByRole('textbox',{name:'workspaceField_content',exact:true});
   await body.fill('Ma rédaction en cours.');assert.equal(await scope.inputValue(),'home:0');
   const zoom=page.locator('#inrcy-section-home-2 .inrcy-detail-view');
   await zoom.locator('label span').click();assert.equal(await zoom.locator('input').isChecked(),true);
   assert.equal(await scope.inputValue(),'home:0');assert.equal(await body.inputValue(),'Ma rédaction en cours.');
   await zoom.locator('input').focus();await page.keyboard.press('Space');assert.equal(await zoom.locator('input').isChecked(),false);
   await page.getByRole('button',{name:'save',exact:true}).click();
   assert.deepEqual(await page.evaluate(()=>window.saved),{target:{pageId:'home',sectionIndex:0,part:'text'},body:'Ma rédaction en cours.'});
  }finally{await browser.close();}
 }
});
test('editing one paragraph of a long block preserves siblings and actions and rejects invalid text without losing the draft', {timeout:60000},async()=>{
 const model=compositionProject('graphic',true);
 const program=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
 model.creationProgram={version:2,id:program.id};model.designIdentity='dynamic';model.designSystem='dynamique-4';model.editorialVolume='long-form-v1';
 model.pages=program.pages.map(({id})=>({...structuredClone(model.pages.find(page=>page.id===id)??model.pages[1]),id}));
 model.artDirection.sections=program.pages.map(({id})=>({...structuredClone(model.artDirection.sections.find(plan=>plan.pageId===id)??model.artDirection.sections[1]),pageId:id}));
 const section=model.pages[0].sections[1];
 section.body='Le premier paragraphe présente notre travail.\n\nCe second paragraphe présente les étapes.';
 const runtime=previewRuntime()+`const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
  window.writes=[];window.paid=0;
  load('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Preview,{
   project:${JSON.stringify(model)},initialEditing:true,busy:false,domain:null,technicalUrl:null,error:null,onClose(){},onRefine(){window.paid++;},onChooseDomain(){},onPublish(){},
   async onManualSave(source,target,fields){window.writes.push({target,fields});return true;},onBlockPhoto:async()=>false,readBlockLibrary:async()=>({})
  }));`;
 for(const [engine,width] of [[chromium,1440],[webkit,390]]){
  const browser=await engine.launch();try{
   const page=await newOfflineSitePage(browser,{viewport:{width,height:850}});
   page.setDefaultTimeout(5500);
   await page.setContent('<div id="root"></div>');await page.addScriptTag({content:runtime});
   await page.addStyleTag({content:readFileSync(path.join(ROOT,'app/dashboard/sites/SiteFullPreview.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});
   const scope=page.locator('#quick-site-ai-scope'),block=page.locator('#inrcy-section-home-2');
   await scope.selectOption('home:1');
   const body=page.getByRole('textbox',{name:'workspaceField_content',exact:true});
   const next='Cette phrase remplace uniquement le deuxième paragraphe.';
   await block.locator('p[data-site-inline]').filter({hasText:'second paragraphe'}).fill(next);
   const expected=section.body.split('\n\n')[0]+'\n\n'+next;
   assert.equal(await body.inputValue(),expected);
   const save=page.getByRole('button',{name:'save',exact:true});
   const title=page.getByRole('textbox',{name:'workspaceField_title',exact:true});
   await title.fill('');assert.ok(await save.isDisabled());
   assert.equal(await title.getAttribute('aria-invalid'),'true');
   assert.equal(await page.locator('fieldset [role=alert]').count(),1);
   await title.fill(section.title);
   await save.click();
   assert.deepEqual(await page.evaluate(()=>window.writes),[{target:{pageId:'home',sectionIndex:1,part:'text'},fields:{title:section.title,body:expected,items:section.items,cta:section.cta}}]);
   await page.locator('#quick-site-block-mode').selectOption('images');
   const photo=page.locator('#quick-site-block-photo');
   await photo.selectOption('remove');
   const publish=page.getByRole('button',{name:/quickPublish/u});
   assert.ok(await publish.isDisabled());
   page.once('dialog',dialog=>dialog.dismiss());await scope.selectOption('home:0');
   assert.equal(await scope.inputValue(),'home:1');assert.equal(await photo.inputValue(),'remove');
   await page.getByRole('button',{name:'workspaceCancel'}).click();
   assert.equal(await photo.inputValue(),'');assert.ok(await publish.isEnabled());
   assert.equal(await page.evaluate(()=>window.paid),0);
  }finally{await browser.close();}
 }
});

test('the modern editor requires scope, highlights the chosen block and sends its exact target on desktop and mobile', {timeout:60000}, async()=>{
 const model=compositionProject('graphic',true);model.artDirection.sections[0].layouts[2]='accordion';
 const accountId='30000000-0000-4000-8000-000000000003';
 const newsUrl='https://app.inrcy.com/embed/actus?' + new URLSearchParams({site:'10000000-0000-4000-8000-000000000001',token:'s2.'+'A'.repeat(43),source:'site_web',layout:'carousel',design:'elegant',theme:'custom',accent:model.palette.accent,limit:'3',frameId:'inrcy-site-news'});
 const code=`${previewRuntime()}
 const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
 window.fetch=async input=>{
   if(!String(input).startsWith('/api/sites/direct/news-widget?'))throw new Error('Unexpected request');
   return Response.json({ok:true,accountId:${JSON.stringify(accountId)},widget:{url:${JSON.stringify(newsUrl)}}});
 };
 globalThis.edits=[];
 load('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Preview,{
   accountId:${JSON.stringify(accountId)},project:${JSON.stringify(model)},busy:false,domain:null,technicalUrl:null,error:null,
   onClose(){},async onRefine(...args){globalThis.edits.push(args);return args[1]==='seo'?await new Promise(r=>globalThis.finishEdit=r):false;},onChooseDomain(){},onPublish(){}
 }));`;
 for(const [browserType,width] of [[chromium,1280],[webkit,390]]){
  const browser=await browserType.launch({headless:true});
  try{
   const page=await newOfflineSitePage(browser,{viewport:{width,height:800}});
   page.setDefaultTimeout(7500);
   await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>');
   for(const name of ['SiteFullPreview','WordPressDictation'])await page.addStyleTag({content:readFileSync(path.join(ROOT,'app/dashboard/sites/'+name+'.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});
   await page.addScriptTag({content:code});
   await page.locator('#inrcy-site-news').waitFor({state:'attached'});
   await page.locator('.inrcy-site-answer').first().evaluate(details=>{
     details.open=true;globalThis.savedPreviewDetails=details;globalThis.savedPreviewFrame=document.querySelector('#inrcy-site-news');
   });
   await page.getByRole('button',{name:'quickModify',exact:true}).click();
   const instruction=page.locator('#quick-site-ai-edit'),scope=page.locator('#quick-site-ai-scope'),apply=page.getByRole('button',{name:/quickApply/});
   await instruction.fill('Raccourcis ce texte');assert.equal(await apply.isDisabled(),true);
   assert.equal(await page.evaluate(()=>globalThis.savedPreviewDetails===document.querySelector('.inrcy-site-answer') &&
     globalThis.savedPreviewDetails.open && globalThis.savedPreviewFrame===document.querySelector('#inrcy-site-news')),true,
     'opening the editor and typing must preserve expanded FAQ and the existing iframe');
   const shortcut=page.locator('[data-preview-edit="home:1"]');await shortcut.focus();await shortcut.press('Enter');
   assert.equal(await scope.inputValue(),'home:1');await instruction.fill('Rends le footer rouge');
   assert.equal(await apply.isDisabled(),true);assert.equal(await page.getByText('blockRegionUnavailable').count(),1);
   await page.locator('[data-preview-edit="header"]').click();await page.locator('#quick-site-header-color').fill('#112255');
   await apply.click();assert.deepEqual(await page.evaluate(()=>globalThis.edits.at(-1)),['Mets le header en #112255','design']);
   await page.locator('[data-preview-edit="footer"]').focus();await page.keyboard.press('Enter');
   assert.equal(await scope.inputValue(),'footer');await page.locator('#quick-site-header-color').fill('#ccddaa');await apply.click();
   assert.deepEqual(await page.evaluate(()=>globalThis.edits.at(-1)),['#ccddaa','footer_surface']);
   await page.locator('[data-preview-edit="news"]').focus();await page.keyboard.press('Enter');
   await page.locator('#quick-site-header-color').fill('#558811');await apply.click();
   assert.deepEqual(await page.evaluate(()=>globalThis.edits.at(-1)),['#558811','news_surface']);
   await setOptions(page,true);
   await page.locator('#quick-site-news-part').selectOption('title');
   await setOptions(page,false);
   assert.equal(await instruction.inputValue(),'Actualités');await instruction.fill('Carnet du studio');await apply.click();
   assert.deepEqual(await page.evaluate(()=>globalThis.edits.at(-1)),['Carnet du studio','news_title']);
   assert.equal(await page.locator('#inrcy-site-news').getAttribute('src'),newsUrl);
   await setOptions(page,true);await scope.selectOption('home:1');await setOptions(page,false);
   await instruction.fill('Raccourcis ce texte');
   await setOptions(page,true);await scope.selectOption('services:1');await page.locator('#quick-site-block-mode').selectOption('text');await setOptions(page,false);
   await page.locator('#inrcy-section-services-2[data-editing-block=true]').waitFor();
   await apply.click();assert.deepEqual(await page.evaluate(()=>globalThis.edits.at(-1)),['Raccourcis ce texte',undefined,{pageId:'services',sectionIndex:1,part:'text'}]);
   await setOptions(page,true);
   await page.locator('#quick-site-block-mode').selectOption('images');await page.locator('#quick-site-block-photo').selectOption('2');
   await setOptions(page,false);
   assert.equal(await instruction.inputValue(),'blockPhotoUse');
   await setOptions(page,true);await scope.selectOption('site');await page.locator('#quick-site-ai-mode').selectOption('seo');await setOptions(page,false);
   await instruction.fill('Améliore le SEO');await apply.click();
   assert.deepEqual(await page.evaluate(()=>globalThis.edits.at(-1)),['Améliore le SEO','seo']);
   await page.locator('[data-site-edit-status="working"]').waitFor();
   const submittedCount=await page.evaluate(()=>globalThis.edits.length);
   assert.ok(await apply.isDisabled());
   await apply.evaluate(button=>button.form.requestSubmit());
   assert.equal(await page.evaluate(()=>globalThis.edits.length),submittedCount);
   assert.equal(await page.locator('[data-site-edit-status="verified"]').count(),0);
   await page.evaluate(()=>globalThis.finishEdit(true));
   await page.locator('[data-site-edit-status="verified"]').waitFor();
   assert.ok(await apply.isDisabled());
   await apply.evaluate(button=>button.form.requestSubmit());
   assert.equal(await page.evaluate(()=>globalThis.edits.length),submittedCount,'a receipt must never become a second charge');
   await instruction.fill('Précise le titre');
   assert.ok(await apply.isEnabled());
   assert.equal(await page.locator('[data-site-edit-status="verified"]').count(),0);
   assert.equal(await page.locator('[data-editing-block=true]').count(),0);
  }finally{await browser.close();}
 }
});
test('the actual full preview changes page locally with the shared renderer and preserves dialogue keyboard handling',{timeout:60000},async()=>{
 const browserCode=`${previewRuntime()}const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;globalThis.previewEvents={close:0,publish:0,refinements:[]};load('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Preview,{project:${JSON.stringify(project({media:true}))},busy:false,domain:'atelier.test',technicalUrl:null,error:null,launchAllowed:true,onClose(){previewEvents.close++},async onRefine(instruction,mode){previewEvents.refinements.push({instruction,mode:mode??null})},onChooseDomain(){},onPublish(){previewEvents.publish++}}));`;
 const previewCss=readFileSync(path.join(BASE,'app/dashboard/sites/SiteFullPreview.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1');
 for(const browserType of[chromium,webkit]){const browser=await browserType.launch({headless:true});try{const page=await newOfflineSitePage(browser,{viewport:{width:390,height:844}});const requests=[];await page.route('**/*',route=>{requests.push(route.request().url());return route.abort();});await page.setContent('<!doctype html><html><head><style>'+previewCss+'</style></head><body><div id="root"></div></body></html>');await page.addScriptTag({content:browserCode});await page.locator('[data-site-full-preview]').waitFor();
  await page.locator('nav a[data-site-page="contact"]').click();assert.equal(await page.locator('h1').textContent(),'Contactez notre atelier');assert.equal(page.url(),'about:blank');
  await page.locator('nav a[data-site-page="home"]').click();assert.equal(await page.locator('h1').textContent(),'Un savoir-faire à votre service');assert.equal(await page.locator('video').count(),1);
  await page.getByRole('button',{name:'quickModify',exact:true}).click();
  const mode=page.getByLabel('refineModeLabel'),instruction=page.getByLabel('workspaceInstruction',{exact:true});
  for(const value of['design','text','seo','auto']){
   await setOptions(page,true);await mode.selectOption(value);
   const width=await mode.evaluate(element=>element.getBoundingClientRect().width);assert.ok(width>=140&&width<=390,'mode selector readable on mobile');
   await setOptions(page,false);await instruction.fill('Instruction '+value);await page.getByRole('button',{name:'quickApply',exact:false}).click();
   const recorded=await page.evaluate(()=>globalThis.previewEvents.refinements.at(-1));assert.deepEqual(recorded,{instruction:'Instruction '+value,mode:value==='auto'?null:value});
  }
  await instruction.press('Escape');await mode.waitFor({state:'detached',timeout:5000});assert.equal(await mode.count(),0);assert.equal(await page.evaluate(()=>globalThis.previewEvents.close),0,'Escape closes editor before preview');
  await page.getByRole('button',{name:'quickPublish'}).click();assert.equal(await page.evaluate(()=>globalThis.previewEvents.publish),1);await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>globalThis.previewEvents.close),1);
  // WebKit exposes its about:blank media transport as local blob:null UUIDs.
  // Every real network request must still be the same owned HTTPS media path.
  assert.ok(requests.every(url=>url.startsWith('https://jksufvtiyoexnouzlpdp.supabase.co/storage/')&&/\.(?:webp|mp4)$/u.test(url)
    || browserType.name()==='webkit'&&/^blob:null\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(url)),browserType.name()+': only account-owned HTTPS media or local WebKit media transport attempted');
 }finally{await browser.close();}}
});

test('legacy section text can be selected in the editor without changing exported HTML',async()=>{
 const model=project({count:3}),bundle=buildStaticSiteBundle(input({project:model}));
 assert.doesNotMatch(bundle.files.find(f=>f.path==='index.html').content,/data-preview-anchor|id="inrcy-section-home-1"/);
 const browser=await chromium.launch();
 try {
  const page=await newOfflineSitePage(browser,{viewport:{width:390,height:844}});
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({content:previewRuntime()+`const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
   globalThis.edits=[];load('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Preview,{
    project:${JSON.stringify(model)},busy:false,domain:null,technicalUrl:null,error:null,onClose(){},async onRefine(...args){edits.push(args);return true;},onChooseDomain(){},onPublish(){}}));`});
  await page.getByRole('button',{name:'quickModify',exact:true}).click();
  await page.locator('[data-preview-edit="home:1"]').focus();await page.keyboard.press('Enter');
  assert.equal(await page.locator('#quick-site-ai-scope').inputValue(),'home:1');
  assert.equal(await page.locator('#quick-site-block-mode').inputValue(),'text');
  assert.equal(await page.locator('#quick-site-block-mode option').count(),1);
  assert.equal(await page.locator('[data-preview-edit="header"]').count(),0);
  await page.locator('#quick-site-ai-edit').fill('Corriger le titre');
  await page.getByRole('button',{name:/quickApply/}).click();
  assert.deepEqual(await page.evaluate(()=>edits.at(-1)),['Corriger le titre',undefined,{pageId:'home',sectionIndex:1,part:'text'}]);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-preview-anchor]').count(),0);
 }finally{await browser.close();}
});

test('a dirty dashboard guards real exits but preview navigation, CTA and mobile menu stay local', {timeout:60000}, async()=>{
 const appUrl='https://dashboard.example.test/dashboard/sites';
 const previewCss=readFileSync(path.join(BASE,'app/dashboard/sites/SiteFullPreview.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1');
 const code=`${previewRuntime()}
 const React=load('react'),h=React.createElement,Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
 const {default:Provider,useDashboardUnsavedNavigation}=load('app/dashboard/_components/DashboardUnsavedNavigationProvider.tsx');
 // Exercise a mismatched anchor alongside the real rendered links. A valid page ID alone cannot opt out.
 const renderer=load('lib/sites/siteStaticRenderer.ts'),renderBody=renderer.renderStaticSiteBody;
 renderer.renderStaticSiteBody=input=>renderBody(input)+'<a href="/dashboard/settings" data-site-page="services">Lien de contrôle</a>';
 globalThis.previewRouter={push:path=>{throw Error('Unexpected dashboard navigation: '+path);}};
 function Workspace(){
  const {registerGuard}=useDashboardUnsavedNavigation(),[open,setOpen]=React.useState(true);
  React.useEffect(()=>{const remove=registerGuard({id:'dirty-site',shouldBlock:()=>true,confirmExit:async()=>window.confirm('Conserver vos réponses ?')});document.body.dataset.guardReady='true';return remove;},[registerGuard]);
  return h(React.Fragment,null,h('a',{href:'/dashboard/settings'},'Paramètres du compte'),open&&h(Preview,{
   project:${JSON.stringify(compositionProject('editorial',false))},busy:false,domain:null,technicalUrl:null,error:null,
   onClose:()=>setOpen(false),onRefine:async()=>{},onChooseDomain:()=>{},onPublish:()=>{}
  }));
 }
 load('react-dom/client').createRoot(document.getElementById('root')).render(h(Provider,null,h(Workspace)));`;
 for(const browserType of [chromium,webkit]){
  const browser=await browserType.launch({headless:true});
  try{
   const page=await newOfflineSitePage(browser,{viewport:{width:1440,height:900}}),dialogs=[],documents=[],errors=[];page.setDefaultTimeout(5000);
   page.on('pageerror',error=>errors.push(error.message));page.on('dialog',async dialog=>{dialogs.push(dialog.message());await dialog.dismiss();});
   await page.route('**/*',route=>{
    if(route.request().isNavigationRequest())documents.push(route.request().url());
    if(route.request().url()===appUrl)return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><style>'+previewCss+'</style></head><body><main id="root"></main></body></html>'});
    return route.abort();
   });
   await page.goto(appUrl);await page.addScriptTag({content:code});await page.locator('body[data-guard-ready]').waitFor({state:'attached'}).catch(error=>{throw new Error(JSON.stringify(errors),{cause:error});});
   const preview=page.locator('[data-site-full-preview]');
   const current=id=>preview.locator('.inrcy-site[data-page="'+id+'"]').waitFor();
   await current('home');
   await preview.locator('.inrcy-site-nav--desktop a[data-site-page="services"]').click();await current('services');
   await preview.locator('a.inrcy-site-cta[data-site-page="contact"]').first().click();await current('contact');
   await page.setViewportSize({width:390,height:844});const menu=preview.locator('details[data-site-menu]');
   await menu.locator('summary').click();assert.equal(await menu.evaluate(element=>element.open),true);
   await menu.locator('a[data-site-page="home"]').focus();await page.keyboard.press('Enter');await current('home');
   assert.equal(await menu.evaluate(element=>element.open),false);
   assert.deepEqual(dialogs,[]);assert.equal(page.url(),appUrl);
   assert.equal(await preview.locator('a:not([data-site-page])[data-inrcy-unguarded-navigation]').count(),0);
   const mismatch=preview.getByRole('link',{name:'Lien de contrôle'});assert.equal(await mismatch.getAttribute('data-inrcy-unguarded-navigation'),null);
   await mismatch.click();assert.deepEqual(dialogs,['Conserver vos réponses ?']);await current('home');
   await page.keyboard.press('Escape');await preview.waitFor({state:'detached'});await page.getByText('Paramètres du compte').click();
   assert.deepEqual(dialogs,['Conserver vos réponses ?','Conserver vos réponses ?']);assert.equal(page.url(),appUrl);
   assert.deepEqual(documents,[appUrl]);assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 }
});
test('Studio preview charges 10 for editing, 30 for SEO and offers recharge only below the action price', {timeout:60000},async()=>{
 const catalogue=JSON.parse(readFileSync(path.join(ROOT,'messages/fr-FR/dashboard.json'),'utf8'));
 const dictionary={...catalogue.siteWorkspace,siteLegal:catalogue.siteLegal,...JSON.parse(readFileSync(path.join(ROOT,'messages/fr-FR/booster.json'),'utf8'))};
 const model=compositionProject('graphic',true);
 const css=['SiteFullPreview','SiteEditFeedback','WordPressDictation','GeneratedSiteSeo'].map(name=>readFileSync(path.join(ROOT,'app/dashboard/sites/'+name+'.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')).join('\n');
 const browser=await chromium.launch();
 try{for(const [width,height] of [[1440,900],[390,844]]){
  const page=await newOfflineSitePage(browser,{viewport:{width,height},isMobile:width===390,hasTouch:width===390});
  const errors=[];page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
  const capture=async name=>{
   const folder=process.env.INRCY_SITE_PRICING_SCREENSHOTS;
   if(folder){
    await page.mouse.move(0,0);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.screenshot({path:path.join(folder,'generation-credits-'+width+'-'+name+'.png')});
   }
  };
  await page.route('**/*',route=>route.request().url().endsWith('.webp')?route.fulfill({contentType:'image/png',body:readFileSync(path.join(ROOT,'public/agent/terrasse-preview.png'))}):route.abort());
  await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font:15px/1.5 system-ui}</style><main id="root"></main>');
  await page.addStyleTag({content:css});await page.addScriptTag({content:previewRuntime(dictionary)});
  await page.evaluate(model=>{
   const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
   const root=load('react-dom/client').createRoot(document.querySelector('#root'));
   window.edits=0;
   window.updateBalance=remaining=>root.render(React.createElement(Preview,{
    accountId:'30000000-0000-4000-8000-000000000003',project:model,busy:false,domain:null,technicalUrl:null,error:null,
    aiEdits:remaining===null?null:{wallet:'studio',remaining,limit:1500,generationCost:800,editCost:10},onRecharge(){window.recharges=(window.recharges||0)+1;},
    onClose(){},async onRefine(){window.edits++;return false;},async onManualProject(){return false;},onChooseDomain(){},onPublish(){}
   }));
   window.updateBalance(1250);
  },model);
  const header=page.locator('[data-site-full-preview] > header').first();
  await header.getByRole('button',{name:dictionary.quickModify,exact:true}).click();
  const form=page.getByRole('form',{name:dictionary.quickModify});
  const submit=form.getByRole('button',{name:dictionary.quickApply});
  const price=cost=>dictionary.studioCost.replace('{cost}',String(cost));
  const showBalance=async (zone,remaining,cost)=>{
   await page.evaluate(value=>window.updateBalance(value),remaining);
   await zone.getByText(dictionary.studioBalance.replace('{remaining}',String(remaining)),{exact:false}).first().waitFor();
   const topUp=zone.getByRole('button',{name:dictionary.studioRecharge});
   if(remaining<cost){
    assert.equal(await topUp.getAttribute('aria-haspopup'),'dialog');
    const calls=await page.evaluate(()=>window.recharges||0);
    await topUp.click();
    assert.equal(await page.evaluate(()=>window.recharges),calls+1);
    assert.ok(await topUp.evaluate(el=>{const b=el.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight+1&&b.left>=0&&b.right<=innerWidth+1;}));
   }else assert.equal(await topUp.count(),0);
   assert.doesNotMatch(await zone.innerText(),/crédits? Site Web|\b1 crédit\b/iu);
  };
  await setOptions(page,true);await form.locator('#quick-site-ai-scope').selectOption('site');
  await form.locator('#quick-site-ai-mode').selectOption('text');await setOptions(page,false);
  await form.locator('#quick-site-ai-edit').fill('Raccourcis les titres et mets en avant le savoir-faire de notre atelier.');
  await page.evaluate(()=>window.updateBalance(null));
  await form.getByText(dictionary.workspaceErrorQuota,{exact:true}).waitFor();
  assert.ok(await submit.isDisabled());
  for(const remaining of [1250,9,10]){
   await showBalance(form,remaining,10);
   assert.ok((await form.locator('.creditStatus').innerText()).includes(price(10)));
   assert.equal(await submit.isDisabled(),remaining<10);
   if(remaining===1250)await capture('retouche');
  }
  await setOptions(page,true);await form.locator('#quick-site-ai-mode').selectOption('seo');await setOptions(page,false);
  await form.locator('#quick-site-ai-edit').fill('Améliore le titre SEO et la description de la page d’accueil.');
  for(const remaining of [30,29]){
   await showBalance(form,remaining,30);
   assert.ok((await form.locator('.creditStatus').innerText()).includes(price(30)));
   assert.equal(await submit.isDisabled(),remaining<30);
   if(remaining===29)await capture('seo-recharge');
  }
  if(width===390)await header.locator('[data-site-more]').click();
  await header.getByRole('button',{name:/SEO/u}).click();
  const seo=page.locator('[data-generated-site-seo]');
  await showBalance(seo,29,30);
  await seo.locator('[id$="-metadata-tab"]').click();
  const metadata=seo.locator('[id$="-metadata"][role="tabpanel"]');
  const generate=metadata.locator('.ai button');
  assert.ok(await generate.isDisabled());assert.ok(await metadata.locator('#generated-seo-metadata input').isEnabled());
  assert.ok((await metadata.innerText()).includes(price(30)));
  await capture('balises-recharge');
  await page.evaluate(()=>window.updateBalance(null));
  await metadata.getByText(dictionary.workspaceErrorQuota,{exact:true}).waitFor();
  assert.doesNotMatch(await metadata.innerText(),/\b1 crédit\b/iu);
  assert.ok(await generate.isDisabled());
  assert.ok(await metadata.locator('#generated-seo-metadata input').isEnabled());
  await showBalance(seo,30,30);
  assert.ok(await generate.isEnabled());await capture('balises');
  assert.equal(await page.evaluate(()=>window.edits),0);
  assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close();}
});
test('the translated refinement panel keeps the verified receipt and submit action readable beside the real preview', {timeout:90000}, async()=>{
 const catalogue=JSON.parse(readFileSync(path.join(ROOT,'messages/fr-FR/dashboard.json'),'utf8'));
 const dictionary={...catalogue.siteWorkspace,siteLegal:catalogue.siteLegal,...JSON.parse(readFileSync(path.join(ROOT,'messages/fr-FR/booster.json'),'utf8'))};
 const model=compositionProject('graphic',true);
 const css=['SiteFullPreview','SiteEditFeedback','WordPressDictation','SiteLegalEditor'].map(name=>readFileSync(path.join(ROOT,'app/dashboard/sites/'+name+'.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')).join('\n');
 const code=previewRuntime(dictionary)+`
 const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default;
 load('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Preview,{
   project:${JSON.stringify(model)},busy:false,domain:null,technicalUrl:null,error:null,
   accountId:'30000000-0000-4000-8000-000000000003',onSaveLegal:async()=>true,
   onClose(){},async onRefine(){return await new Promise(resolve=>window.finishEdit=resolve);},onChooseDomain(){},onPublish(){}
 }));`;
 for(const [browserType,width,height] of [[chromium,1440,900],[chromium,320,568],[webkit,390,844],[chromium,430,932]]){
  const browser=await browserType.launch({headless:true});
  try {
   const mobile=width<=800, page=await newOfflineSitePage(browser,{viewport:{width,height},isMobile:mobile,hasTouch:mobile});
   page.setDefaultTimeout(7500);
   const capture=async name=>{
    const folder=process.env.INRCY_SITE_INLINE_SCREENSHOTS;
    if(folder&&mobile)await page.screenshot({path:path.join(folder,'generation-mobile-'+width+'-'+name+'.png')});
   };
   await page.route('**/*',route=>route.request().url().endsWith('.webp')?route.fulfill({contentType:'image/png',body:readFileSync(path.join(ROOT,'public/agent/terrasse-preview.png'))}):route.abort());
   await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font:15px/1.5 system-ui}</style><main id="root"></main>');
   await page.addStyleTag({content:css});await page.addScriptTag({content:code});
   const header=page.locator('[data-site-full-preview] > header').first();
   const modify=header.getByRole('button',{name:dictionary.quickModify,exact:true});
   await modify.waitFor();
   const more=header.locator('[data-site-more]');
   assert.equal(await more.isVisible(),mobile);
   if(mobile){
    assert.equal(await more.getAttribute('aria-label'),dictionary.previewMore);
    for(const action of [header.locator('.back'),modify,header.getByRole('button',{name:dictionary.quickPublish}),more]){
     assert.ok(await action.evaluate(node=>{
      const box=node.getBoundingClientRect();
      return box.left>=-1&&box.right<=innerWidth+1&&box.top>=0&&box.bottom<=innerHeight&&box.height>=32
       &&node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
     }),width+'px toolbar action is clipped or covered');
    }
    const secondary=[header.getByRole('button',{name:dictionary.siteLegal.title}),header.getByRole('button',{name:/SEO/u}),header.getByRole('button',{name:dictionary.domainOpen})];
    for(const action of secondary)assert.ok(await action.isHidden());
    await more.click();
    assert.equal(await more.getAttribute('aria-expanded'),'true');
    for(const action of secondary){
     await action.waitFor();
     const box=await action.boundingBox();
     assert.ok(box.x>=-1&&box.x+box.width<=width+1&&box.y+box.height<=height);
    }
    await capture('plus');
    await page.keyboard.press('Escape');
    assert.equal(await more.getAttribute('aria-expanded'),'false');
   }
   await modify.click();
   const form=page.getByRole('form',{name:dictionary.quickModify});
   const options=page.locator('[data-site-options]'),instruction=form.locator('#quick-site-ai-edit');
   const suggestions=form.locator('[data-site-edit-examples]'),submit=form.getByRole('button',{name:dictionary.quickApply});
   if(mobile){
    await options.waitFor();
    assert.equal(await options.getAttribute('aria-label'),dictionary.previewOptions);
    const optionBox=await options.boundingBox(),closeBox=await form.getByRole('button',{name:dictionary.close}).boundingBox();
    assert.ok(optionBox.x+optionBox.width+4<=closeBox.x,width+'px settings and close buttons need separation');
    assert.equal(await options.getAttribute('aria-expanded'),'false');
    assert.ok(await form.locator('#quick-site-ai-scope').isHidden());
    await setOptions(page,true);
   }
   await page.locator('#quick-site-ai-scope').selectOption('home:0');
   await suggestions.waitFor();
   const settings=await form.evaluate(el=>{
    const rect=selector=>el.querySelector(selector).getBoundingClientRect().toJSON();
    return {panel:el.getBoundingClientRect().toJSON(),scope:rect('#quick-site-ai-scope'),mode:rect('#quick-site-block-mode'),
     examples:rect('[data-site-edit-examples]'),overflow:el.scrollWidth>el.clientWidth+1,
     labels:[...el.querySelectorAll('select')].every(input=>input.labels.length===1)};
   });
   assert.ok(settings.labels&&!settings.overflow,JSON.stringify(settings));
   if(mobile)assert.ok(settings.scope.bottom<settings.mode.top&&settings.mode.bottom<settings.examples.top&&settings.scope.width>=width-36&&settings.mode.width>=width-36,JSON.stringify(settings));
   else assert.ok(settings.scope.right<settings.mode.left && Math.abs(settings.scope.bottom-settings.mode.bottom)<2,JSON.stringify(settings));
   assert.ok(settings.examples.width>110&&settings.examples.left>=settings.panel.left&&settings.examples.right<=settings.panel.right+1&&settings.examples.bottom<=height+1,JSON.stringify(settings));
   if(mobile){
    assert.equal(await options.getAttribute('aria-expanded'),'true');
    assert.ok(await instruction.isHidden()&&await submit.isHidden());
    await capture('options');
    await suggestions.getByRole('button',{name:dictionary.siteEditCenterTitle}).click();
    await instruction.waitFor();
    assert.equal(await instruction.inputValue(),dictionary.siteEditCenterTitle);
    assert.equal(await options.getAttribute('aria-expanded'),'false');
    assert.ok(await suggestions.isHidden());
   }
   await form.locator('textarea').fill('Raccourcis le titre de ce bloc.');
   if(mobile){
    await setOptions(page,true);
    await page.keyboard.press('Escape');
    assert.equal(await options.getAttribute('aria-expanded'),'false');
    assert.equal(await instruction.inputValue(),'Raccourcis le titre de ce bloc.');
    await capture('ia');
   }
   await submit.click();
   await form.locator('[data-site-edit-status="working"]').waitFor();await page.evaluate(()=>window.finishEdit(true));
   await form.locator('[data-site-edit-status="verified"]').getByText(mobile?dictionary.siteEditInPreview:dictionary.siteEditVerified,{exact:true}).waitFor();
   const metrics=await form.evaluate(el=>{
    const rect=node=>node.getBoundingClientRect().toJSON(),feedback=el.querySelector('[data-site-edit-status]'),button=el.querySelector('[type=submit]');
    return {panel:rect(el),submit:rect(button),feedback:rect(feedback),textarea:rect(el.querySelector('textarea')),
     mic:rect(el.querySelector('[data-wordpress-dictation] button')),preview:rect(document.querySelector('[data-pick-block]')),ink:getComputedStyle(feedback).backgroundColor,text:getComputedStyle(feedback).color,
     overflow:el.scrollWidth>el.clientWidth+1,clipped:el.scrollHeight>el.clientHeight+1,
     labels:[...el.querySelectorAll('select,textarea')].every(input=>input.labels.length===1)};
   });
   assert.ok(Math.abs(metrics.panel.width-width)<2 && metrics.preview.bottom<=metrics.panel.top+1,JSON.stringify(metrics));
   assert.ok(metrics.labels&&!metrics.overflow&&!metrics.clipped,JSON.stringify(metrics));
   assert.ok(metrics.feedback.bottom<=metrics.submit.top+1 || metrics.feedback.right<=metrics.submit.left,JSON.stringify(metrics));assert.ok(metrics.submit.bottom<=metrics.panel.bottom+1);
   assert.ok(metrics.textarea.left>=metrics.panel.left && metrics.textarea.right<=metrics.panel.right+1 && metrics.textarea.width>110,JSON.stringify(metrics));
   assert.ok(metrics.mic.left>=metrics.textarea.right && metrics.mic.right<=width+1 && metrics.mic.bottom<=height+1,JSON.stringify(metrics));
   if(mobile)assert.equal(metrics.text,'rgb(145, 236, 208)');
   else assert.equal(metrics.ink,'rgb(18, 57, 46)');
   if(mobile){
    assert.ok(metrics.submit.width>=width-36&&metrics.submit.height>=36,JSON.stringify(metrics));
    assert.ok(metrics.preview.height>=height*.35,JSON.stringify(metrics));
    await capture('validation');
   }
   const pencil=page.locator('[data-preview-edit="home:0"]');
   const anchors=await pencil.evaluate(el=>({button:el.getBoundingClientRect().toJSON(),block:el.parentElement.getBoundingClientRect().toJSON()}));
   assert.ok(anchors.block.bottom-anchors.button.bottom<=9 && anchors.block.right-anchors.button.right<=12);
   if(process.env.INRCY_SITE_RESULT_SCREENSHOTS&&[390,1440].includes(width))await page.screenshot({path:path.join(process.env.INRCY_SITE_RESULT_SCREENSHOTS,'studio-retouche-validee-'+(width===390?'mobile':'ordinateur')+'.png')});
   await form.getByRole('button',{name:dictionary.close}).click();assert.equal(await form.count(),0);
  } finally {await browser.close();}
 }
});
test('legal profile prefill, review and saved changes reach the rendered notice within the real preview', {timeout:60000}, async()=>{
 const catalogue=JSON.parse(readFileSync(path.join(ROOT,'messages/fr-FR/dashboard.json'),'utf8'));
 const dictionary={...catalogue.siteWorkspace,siteLegal:catalogue.siteLegal};
 const model=compositionProject('graphic',false),account='30000000-0000-4000-8000-000000000003';
 const code=previewRuntime(dictionary)+`
 const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default,parse=load('lib/sites/generatedProject.ts').parseGeneratedSite;
 function Studio(){const [project,setProject]=React.useState(${JSON.stringify(model)});return React.createElement(Preview,{
 accountId:${JSON.stringify(account)},project,busy:false,domain:null,technicalUrl:null,error:null,onClose(){},onRefine(){},onChooseDomain(){},onPublish(){},
 async onSaveLegal(profile){window.submitted=profile;const next=parse({...project,legalProfile:profile});if(!next)return false;setProject(next);return true;}
 });};load('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Studio));`;
 for(const [browserType,width] of [[chromium,1280],[webkit,390]]){
  const browser=await browserType.launch({headless:true});
  try {
   const page=await newOfflineSitePage(browser,{viewport:{width,height:800}}),reads=[];
   await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'});
    if(url.pathname==='/api/sites/legal-profile'){reads.push([route.request().method(),route.request().headers()['x-inrcy-account-id']]);return route.fulfill({json:{ok:true,accountId:account,profile:{publisher:'Atelier des rives',address:'12 rue des Lilas, Lyon, France'}}});}
    return route.abort();
   });
   await page.goto('https://studio.example.test/');
   for(const name of ['SiteFullPreview','SiteLegalEditor'])await page.addStyleTag({content:readFileSync(path.join(ROOT,'app/dashboard/sites/'+name+'.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});
   await page.addScriptTag({content:code});page.setDefaultTimeout(5000);
   const trigger=page.getByRole('button',{name:dictionary.siteLegal.title});
   const openLegal=async()=>{
    await page.locator('[data-site-full-preview]').waitFor();
    if(!await trigger.isVisible())await page.locator('[data-site-more]').click();
    await trigger.click();
   };
   await openLegal();
   const dialog=page.getByRole('dialog',{name:dictionary.siteLegal.title,exact:true});
   const publisher=dialog.getByLabel(dictionary.siteLegal.publisher,{exact:true});
   await page.waitForFunction(()=>[...document.querySelectorAll('dialog input')].some(input=>input.value==='Atelier des rives'));
   assert.deepEqual(reads,[['GET',account]]);
   await dialog.getByRole('button',{name:dictionary.siteLegal.fromProfile}).click();
   await dialog.getByRole('button',{name:dictionary.siteLegal.fromProfile}).waitFor();
   assert.equal(await dialog.getByLabel(dictionary.siteLegal.address).inputValue(),'12 rue des Lilas, Lyon, France');
   assert.equal(await dialog.getByLabel(dictionary.siteLegal.vat).inputValue(),'');
   await publisher.fill('<Atelier>');assert.equal(reads.length,2);await dialog.getByRole('button',{name:dictionary.siteLegal.save}).click();
   await dialog.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.submitted),undefined);
   await publisher.fill('Atelier des rives SAS');await dialog.getByLabel(dictionary.siteLegal.privacyContact).fill('donnees@example.test');
   await dialog.getByRole('button',{name:dictionary.siteLegal.save}).click();await dialog.waitFor({state:'hidden'});
   assert.equal(await page.evaluate(()=>window.submitted.publisher),'Atelier des rives SAS');
   const notice=page.locator('#inrcy-legal-notice'),privacy=page.locator('#inrcy-privacy');
   await notice.locator('summary').click();assert.ok((await notice.innerText()).includes('12 rue des Lilas, Lyon, France'));
   assert.ok((await notice.innerText()).includes('Atelier des rives SAS'));
   await privacy.locator('summary').click();assert.ok((await privacy.innerText()).includes('donnees@example.test'));
   await openLegal();assert.equal(await publisher.inputValue(),'Atelier des rives SAS');
  } finally {await browser.close();}
 }
});
