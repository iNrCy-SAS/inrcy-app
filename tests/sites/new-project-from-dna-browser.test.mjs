import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { ACCOUNT, BASE, choose, modules, require, REVISION, ts } from './page-selection.fixture.mjs';
const { project } = await import(pathToFileURL(path.join(BASE, 'tests/sites/static-renderer.fixture.mjs')).href);
const entry = 'app/dashboard/sites/SiteQuickCreate.tsx';
const dictionary = JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'), 'utf8')).siteWorkspace;
const drafts = modules()('app/dashboard/sites/siteQuickCreateDraft.ts');
function designAsset(route, pathname) {
 if (route.request().method() !== 'GET' || !/^\/sites\/design\/(?:luxury|dynamic|authentic|(?:luxe|dynamique|authentique)-[468])\.webp$/u.test(pathname)) return null;
 return route.fulfill({contentType:'image/webp',body:fs.readFileSync(choose('public'+pathname))});
}
// Bundle the real workspace, parsers, recovery clients and dialog event. Unused sibling panels are inert.
function workspaceBundle(progressOnly = false, includeEditor = false, includeBilling = false) {
 const sources = {}, aliases = {};
 const blank = 'module.exports = () => null;';
 function collect(file) {
  if (Object.hasOwn(sources, file)) return;
  const output = ts.transpileModule(fs.readFileSync(choose(file),'utf8'), { fileName:file, compilerOptions:{ target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText;
  sources[file] = output; aliases[file] = {};
  for (const [,id] of output.matchAll(/\brequire\("([^"]+)"\)/gu)) {
   if (!id.startsWith('.') && !id.startsWith('@/')) continue;
   const base = id.startsWith('@/') ? id.slice(2) : path.posix.normalize(path.posix.join(path.posix.dirname(file), id));
   const target = id.endsWith('.css') ? 'css' : base.endsWith('.ts') ? base : choose(base+'.ts') ? base+'.ts' : base+'.tsx';
   aliases[file][id] = target;
   if (target.endsWith('/SitePageSubscription.tsx') && includeBilling) collect(target);
   else if (target.endsWith('/SitePageSubscription.tsx')) sources[target] = 'module.exports = ({onAccessChange}) => {require("react").useEffect(()=>{onAccessChange(window.pageAccess??4);},[onAccessChange]);return null;};';
   else if (includeEditor && /\/(SiteFullPreview|SiteEditorControls|SiteLegalEditor|SiteEditFeedback|SiteBlockPhotoPicker|SiteManualBlockEditor)\.tsx$/u.test(target)) collect(target);
   else if (target.endsWith('/SiteWorkspaceLoading.tsx') || target.endsWith('/WordPressDictation.tsx') || target.endsWith('/SiteCreateMedia.tsx') || target.endsWith('/SiteConstructionProgress.tsx') || target.endsWith('/SiteResultThumbnail.tsx') || target.endsWith('/SiteModelGallery.tsx') || target.endsWith('/SiteDeleteDialog.tsx')) collect(target);
   else if (target.endsWith('.tsx')) sources[target] = blank;
   else if (target === 'lib/mediaLibraryUploadClient.ts') sources[target] = 'exports.uploadFileToMediaLibrary = () => { throw Error("Unexpected upload"); };';
   else if (target !== 'css') collect(target);
  }
 }
 collect(entry);
 for (const [name, pkg, filename] of [
  ['react','react','react.production.js'],['react/jsx-runtime','react','react-jsx-runtime.production.js'],
  ['react-dom','react-dom','react-dom.production.js'],['react-dom/client','react-dom','react-dom-client.production.js'],['scheduler','scheduler','scheduler.production.js'],
 ]) sources[name] = fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'cjs',filename),'utf8');
 sources.css = 'module.exports = {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};';
 sources['next/script']=blank;
 sources['next-intl'] = "module.exports = { useLocale: () => 'fr-FR', useTranslations: ns => (key, values) => ((ns==='booster'?dictionary.booster[key]:ns==='dashboard.siteLegal'?dictionary.siteLegal?.[key]:dictionary[key]) || key).replace(/\\{(\\w+)\\}/g,(token,name)=>values?.[name]??token) };";
 return `const sources=${JSON.stringify(sources)},aliases=${JSON.stringify(aliases)},cache={},dictionary=${JSON.stringify({...dictionary,booster:JSON.parse(fs.readFileSync(choose('messages/fr-FR/booster.json'),'utf8')),siteLegal:JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteLegal})};
 function load(id){if(cache[id])return cache[id].exports;if(!sources[id])throw Error('Missing fixture module '+id);const m=cache[id]={exports:{}};new Function('module','exports','require','process','dictionary',sources[id])(m,m.exports,x=>load(aliases[id]?.[x]??x),{env:{NODE_ENV:'production'}},dictionary);return m.exports;}
 const react=load('react'),root=load('react-dom/client').createRoot(document.querySelector('main'));window.dialogs=[];window.addEventListener('inrcy:dialog-request',event=>dialogs.push(event.detail));
 ${progressOnly ? "window.showConstruction=props=>root.render(react.createElement(load('app/dashboard/sites/SiteConstructionProgress.tsx').default,props));" : `
 const fields={companyName:{value:'Exemple'},description:{value:'Atelier'},services:{value:[]},pages:{source:'answer',value:['home','services','contact']}};
 root.render(react.createElement(load(${JSON.stringify(entry)}).default,{accountId:${JSON.stringify(ACCOUNT)},aiEdits:window.siteAllowance,generationWindow:window.siteGenerationWindow,enabled:true,active:true,storageKey:'studio',preparation:{dnaRevision:${JSON.stringify(REVISION)},questionnaire:{fields}},onAnswersChange:()=>{},onBusyChange:()=>{}}));`}`;
}
test('the recovered dashboard title and generation feedback stay separate at desktop, mobile and 200% zoom', {timeout:90000}, async()=>{
 const previous=modules()('lib/sites/generatedProject.ts').parseGeneratedSite(project({media:true}));
 const current={...previous,id:'older-device-draft',title:'Nouveau projet de démonstration'};
 const hash=createHash('sha256').update(JSON.stringify(previous)).digest('hex');
 const siteId='10000000-0000-4000-8000-000000000001',id='20000000-0000-4000-8000-000000000002';
 const url='https://s-native-001.inrcy.fr/direct/sites/'+siteId+'/current/';
 const publication={id,siteId,idempotencyKey:'50000000-0000-4000-8000-000000000005',projectHash:hash,expectedVersion:0,version:1,
  status:'applied',phase:'applied',manifestHash:'a'.repeat(64),technicalUrl:url,baseUrl:url,indexable:false,projectSnapshot:previous,
  pages:previous.pages.map(page=>({key:page.id,path:page.id==='home'?'index.html':page.id+'/index.html',url:url+(page.id==='home'?'':page.id+'/')}))};
 const site={id:siteId,accountId:ACCOUNT,provider:'ovh_static',hostId:'ovh-static-001',version:1,publicationId:id,technicalUrl:url,state:'ready',publicDomain:'atelier.example.test',publicUrl:'https://atelier.example.test/',domainState:'live'};
 const encoded=drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT),enrichmentComplete:true,
  result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:current}});
 const browser=await require('@playwright/test').chromium.launch({headless:true});
 let finishPlan,published=true;
 try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);
  const planGate=new Promise(resolve=>{finishPlan=resolve;});
  await page.route('**/*',async route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname.includes('/site-assets/'))return route.fulfill({contentType:'image/png',body:fs.readFileSync(choose('public/agent/terrasse-preview.png'))});
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   const asset=designAsset(route,pathname);if(asset)return asset;
   if(pathname==='/api/sites/creation-plan'){await planGate;return route.fulfill({status:503,json:{ok:false}});}
   const data={'/api/sites/direct':published?{site,publication}:{site:null,publication:null},'/api/sites/direct/verify':{publicVerified:true,siteId,publicationId:id,projectHash:hash,version:1,manifestHash:publication.manifestHash,baseUrl:url},
    '/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal:null},'/api/sites/drafts':{draft:null},'/api/sites/media':{items:[],nextOffset:null}}[pathname];
   assert.ok(data,pathname);return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  await page.goto('https://studio.example.test/studio');
  await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[drafts.quickDraftKey('studio'),encoded]);
  await page.addStyleTag({content:'*{box-sizing:border-box}html,body{margin:0;background:#101b31;color:#eef4ff;font:14px/1.5 system-ui,sans-serif}main{height:var(--panel-height);max-width:100%}'+fs.readFileSync(choose('app/dashboard/sites/SiteQuickCreate.module.css'),'utf8')});
  await page.addScriptTag({content:workspaceBundle()});
  const geometry=async (panel,capture=false)=>{
   for(const [width,height,zoom] of [[1280,720,1],[1440,900,1],[390,844,1],[650,520,2]]){
    await page.setViewportSize({width,height});
    await page.evaluate(({height,zoom})=>{document.body.style.zoom=zoom;document.documentElement.style.setProperty('--panel-height',Math.floor((height-110)/zoom)+'px');},{height,zoom});
    const report=await panel.evaluate(el=>{
     const content=el.querySelector('.resultContent')??el;
     const children=[...content.children].filter(child=>child.getClientRects().length);
     el.scrollTop=0;
     const rectangles=children.map(child=>{
      const rect=child.getBoundingClientRect();
      const range=document.createRange();range.selectNodeContents(child);
      const ink=child.textContent.trim()?range.getBoundingClientRect():rect;
      return {text:child.textContent.trim().slice(0,40),top:Math.min(rect.top,ink.top),bottom:Math.max(rect.bottom,ink.bottom)};
     });
     return {rectangles,overflows:el.scrollWidth>el.clientWidth+1,clippedFirst:rectangles[0].top<el.getBoundingClientRect().top-1};
    });
    assert.equal(report.overflows,false,JSON.stringify({width,height,zoom,report}));
    assert.equal(report.clippedFirst,false,JSON.stringify(report));
    for(let i=1;i<report.rectangles.length;i++)assert.ok(report.rectangles[i].top>=report.rectangles[i-1].bottom-1,JSON.stringify({width,height,zoom,report}));
    if(capture && (width===1440 || width===390) && process.env.INRCY_SITE_RESULT_SCREENSHOTS)await panel.screenshot({
     path:path.join(process.env.INRCY_SITE_RESULT_SCREENSHOTS,'inrcy-studio-resultat-'+(width===390?'mobile':'ordinateur')+'.png')});
   }
  };
  const conflict=page.locator('[data-site-draft-recovery]');await conflict.waitFor();
  assert.equal(await page.locator('[data-publication-state]').count(),0);
  assert.deepEqual(await page.locator('main button:visible').allTextContents(),[dictionary.draftRecoveryKeepLocal,dictionary.draftRecoveryUseAccount]);
  await page.getByRole('button',{name:dictionary.draftRecoveryKeepLocal}).click();
  const ready=page.locator('[data-publication-state="recovered"]');await ready.waitFor();
  assert.equal(await ready.getByRole('heading').textContent(),dictionary.quickRecoveredTitle);
  assert.equal(await ready.getByRole('link',{name:dictionary.sitePublishedOpen}).getAttribute('href'),site.publicUrl);
  assert.equal(await ready.getByRole('button',{name:dictionary.siteDraftEdit}).count(),1);
  assert.ok(await ready.getByRole('button',{name:dictionary.quickFullPreview}).isVisible());
  assert.match(await ready.locator('[data-site-seo-score]').innerText(),/^(?:100|\d{1,2})\/100$/);
  assert.equal(await ready.locator('a').count(),1);
  assert.equal(await ready.locator('iframe[sandbox=""]').count(),1);
  assert.equal(await ready.locator('iframe').evaluate(el=>el.srcdoc.includes('inrcy-site-header')),true);
  await geometry(ready);
  await ready.getByRole('button',{name:dictionary.quickOpenPublishedSite}).click();
  const adopted=page.locator('[data-publication-state="matched"]');await adopted.waitFor();
  assert.equal(await adopted.getByText(previous.title,{exact:true}).isVisible(),true);
  assert.equal(await adopted.getByRole('link',{name:dictionary.sitePublishedOpen}).getAttribute('href'),site.publicUrl);
  await geometry(adopted,true);
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).result.project.id,drafts.quickDraftKey('studio')),previous.id);
  published=false; await page.evaluate(()=>localStorage.clear()); await page.reload();
  await page.addStyleTag({content:fs.readFileSync(choose("app/dashboard/sites/SiteQuickCreate.module.css"),"utf8")});
  await page.addScriptTag({content:workspaceBundle()});
  await page.getByRole('button',{name:dictionary.creationNext}).click();
  await page.getByRole('button',{name:dictionary.creationNext}).click();
  await page.getByRole('button',{name:dictionary.quickGenerate}).click();
  await page.addStyleTag({content:fs.readFileSync(choose("app/dashboard/sites/SiteConstructionProgress.module.css"),"utf8")});
  const progress=page.locator('[data-site-construction]');await progress.getByRole('progressbar').waitFor();
  assert.equal(await page.getByRole('dialog',{name:dictionary.quickGenerating}).count(),1);
  assert.ok(await progress.evaluate(node=>node.matches(':modal') && node.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  assert.ok(await progress.isVisible(),'closing cannot abandon the initial read silently');
  await geometry(progress);finishPlan();
  await progress.getByRole('alert').waitFor();await geometry(progress);
  assert.ok(await progress.getByRole('alert').evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');
  await progress.waitFor({state:'detached'});
  await page.getByRole('button',{name:dictionary.quickGenerate}).waitFor();
 }finally{finishPlan?.();await browser.close();}
});
for(const engine of ['chromium','webkit'])test(engine+' keeps the same brief through a stalled recovery, creation modal and retry', {timeout:45000},async()=>{
 const browser=await require('playwright')[engine].launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});page.setDefaultTimeout(7000);
  let journals=0,plans=0;
  const operations=[];
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url()),path=url.pathname;
   if(path==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   if(!path.startsWith('/api/'))return route.abort();
   operations.push(route.request().method());
   if(path==='/api/sites/generation-journal' && ++journals===1)return;
   if(path==='/api/sites/creation-plan'){
    if(++plans===1)return;
    return route.fulfill({status:503,json:{ok:false}});
   }
   const data={'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},
    '/api/sites/generation-journal':{journal:null},'/api/sites/drafts':{draft:null},'/api/sites/media':{items:[],nextOffset:null}}[path];
   return data ? route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}}) : route.abort();
  });
  await page.goto('https://studio.example.test/studio');
  await page.clock.install();
  for(const name of ['SiteQuickCreate','SiteConstructionProgress'])await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8')});
  await Promise.all([page.waitForRequest(r=>r.url().endsWith('/generation-journal')),page.addScriptTag({content:workspaceBundle()})]);
  await page.clock.fastForward(26000);
  await page.getByText(dictionary.connectionErrorTimeout,{exact:true}).waitFor();
  await page.getByRole('button',{name:dictionary.connectionRetry}).click();
  await page.getByRole('button',{name:dictionary.creationNext}).click();
  assert.equal(journals,2);
  await page.locator('summary').filter({hasText:dictionary.quickInstructions}).click();
  const note='Un site pour mon atelier avec les horaires en évidence.';
  await page.getByLabel(dictionary.quickInstructions,{exact:true}).fill(note);
  await page.getByRole('button',{name:dictionary.creationNext}).click();
  assert.equal(await page.getByLabel(dictionary.quickInstructions,{exact:true}).inputValue(),note);
  const launch=page.getByRole('button',{name:dictionary.quickGenerate});
  await Promise.all([page.waitForRequest(r=>r.url().endsWith('/creation-plan')),launch.click()]);
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('progressbar').waitFor();
  assert.ok(await dialog.evaluate(el=>el.matches(':modal') && el.contains(document.activeElement)));
  await page.clock.fastForward(26000);
  await dialog.getByText(dictionary.connectionErrorTimeout,{exact:true}).waitFor();
  await dialog.getByRole('button',{name:dictionary.connectionRetry}).click();
  await dialog.getByText(dictionary.generationError,{exact:true}).waitFor();
  await dialog.getByRole('button',{name:dictionary.generationBack}).click();
  await launch.waitFor();
  assert.equal(await page.getByLabel(dictionary.quickInstructions,{exact:true}).inputValue(),note);
  assert.equal(plans,2);assert.ok(operations.every(method=>method==='GET'),'no submission on a failed plan read');
 }finally{await browser.close();}
});

test('construction uses only account-bound milestones and confirmed images, with distinct responsive style previews', {timeout:45000}, async()=>{
 const browser=await require('playwright').chromium.launch({headless:true});
 try{
  const page=await browser.newPage({reducedMotion:'reduce'}),key='70000000-0000-4000-8000-000000000001';
  let stages=[],echoAccount=ACCOUNT,reads=0;
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   assert.equal(url.pathname,'/api/sites/generation-progress');assert.equal(route.request().method(),'GET');
   assert.equal(route.request().headers()['x-inrcy-account-id'],ACCOUNT);assert.equal(url.searchParams.get('draftKey'),key);
   reads++;return route.fulfill({json:{ok:true,accountId:echoAccount,draftKey:key,completedStages:stages}});
  });
  await page.goto('https://studio.example.test/studio');
  await page.clock.install();
  await page.addStyleTag({content:'*{box-sizing:border-box}html,body{margin:0;background:#10182b;color:#fff;font:15px/1.5 system-ui}main{max-width:1180px;margin:12px auto}'+fs.readFileSync(choose('app/dashboard/sites/SiteConstructionProgress.module.css'),'utf8')});
  await page.addScriptTag({content:workspaceBundle(true)});
  const props={accountId:ACCOUNT,draftKey:null,identity:'luxury',pageCount:4,brand:'Atelier Silex',briefReady:false,assembled:false,mediaDone:0,mediaTotal:0,visualsReady:false};
  const show=async updates=>{Object.assign(props,updates);await page.evaluate(value=>window.showConstruction(value),props);};
  const percent=async value=>{await page.locator('[role="progressbar"][aria-valuenow="'+value+'"]').waitFor();};
  await show({});await percent(0);assert.equal(reads,0);
  echoAccount='other';stages=['direction','writing','seo'];
  await Promise.all([page.waitForResponse(response=>response.url().includes('generation-progress')),show({briefReady:true,draftKey:key})]);await percent(16);
  assert.equal(await page.locator('[data-state=done]').count(),1);
  echoAccount=ACCOUNT;stages=['direction'];
  await page.clock.runFor(5500);await percent(33);
  await page.clock.runFor(11000);await percent(33);
  stages=[];await page.clock.runFor(5500);await percent(16);
  stages=['direction','writing'];
  await page.clock.runFor(5500);await percent(50);
  assert.equal(await page.getByRole('status').getAttribute('aria-live'),'polite');
  const geometry=new Set();
  for(const [identity,count] of [['luxury',4],['dynamic',6],['authentic',8]]){
   await show({identity,pageCount:count});
   const canvas=page.locator('[data-site-construction][data-style="'+identity+'"]');await canvas.waitFor();
   assert.equal(await canvas.locator('.pageRail>i').count(),count);
   await page.setViewportSize({width:1280,height:800});
   geometry.add(await canvas.locator('.photo').evaluate(e=>{const b=e.getBoundingClientRect();return [Math.round(b.left),Math.round(b.height),getComputedStyle(e).borderRadius].join('/');}));
   for(const width of [1280,390,320]){
    await page.setViewportSize({width,height:844});
    assert.ok(await canvas.evaluate(e=>document.documentElement.scrollWidth<=innerWidth && e.scrollWidth<=e.clientWidth+1));
    assert.equal(await canvas.locator('.sheet').evaluate(e=>getComputedStyle(e).animationName),'none');
    assert.ok((await canvas.locator('.sheet').boundingBox()).width>width*.45||width===1280);
    if(process.env.INRCY_SITE_CONSTRUCTION_SCREENSHOTS && width!==320 && (identity==='dynamic'||width===1280))await canvas.screenshot({path:path.join(process.env.INRCY_SITE_CONSTRUCTION_SCREENSHOTS,identity+'-'+width+'.png')});
   }
  }
  assert.equal(geometry.size,3);
  await show({draftKey:null,assembled:true,mediaDone:2,mediaTotal:4});await percent(75);
  await show({mediaDone:4,visualsReady:true});await percent(83);
  await show({error:'Erreur de sauvegarde'});assert.equal(await page.getByRole('alert').innerText(),'Erreur de sauvegarde');
  assert.equal(await page.locator('[aria-valuenow="100"]').count(),0);
 }finally{await browser.close();}
});

test('old device and account file imports do not enter the native creator; native rebuild and extension keep their verified snapshot', {timeout: 45000}, async () => {
 const p = project();
 const initial = {...drafts.emptySiteQuickDraft(ACCOUNT),result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:p},enrichmentComplete:true};
 const key = drafts.quickDraftKey('studio'), encoded = drafts.encodeSiteQuickDraft(initial);
 const retired={...p,id:'import-'+'a'.repeat(32),title:'Le site archivé du fichier'};
 const facts={title:retired.title,tagline:p.tagline,language:p.language,contact:p.contact,pages:p.pages.map(({id,title,sections})=>({id,title,sections:sections.map(({title,body,items})=>({title,body,items}))}))};
 retired.importSource={version:1,accountId:ACCOUNT,projectId:retired.id,sourceHash:'a'.repeat(64),factsHash:'b'.repeat(64),signature:'c'.repeat(64),approvedAt:'2026-01-01T10:00:00Z',facts};
 const retiredBytes=drafts.encodeSiteQuickDraft({...initial,result:{...initial.result,project:retired}});
 const retiredProject=JSON.parse(retiredBytes).result.project;
 const browser = await require('@playwright/test').chromium.launch({headless:true});
 try {
  const page=await browser.newPage(); page.setDefaultTimeout(5000);
  const errors=[],writes=[],unexpected=[]; let approvedFile=false,saved={id:ACCOUNT,draftKey:ACCOUNT,prepareKey:ACCOUNT,version:1,publicationKey:ACCOUNT,publicationExpectedVersion:null,domainContext:null,
   createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z',project:retiredProject,projectHash:createHash('sha256').update(JSON.stringify(retiredProject)).digest('hex')};
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*', async route=>{
   const {pathname}=new URL(route.request().url()), method=route.request().method();
   if (pathname==='/studio') return route.fulfill({contentType:'text/html',body:'<main></main>'});
   const asset=designAsset(route,pathname);if(asset)return asset;
   let data;
   if (method==='POST' && pathname==='/api/sites/drafts') {
    const body=route.request().postDataJSON();writes.push(body);
    saved={...body,id:ACCOUNT,version:1,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z'}; data={draft:saved};
   } else if (method==='GET' && pathname==='/api/sites/drafts') data={draft:saved,...(approvedFile?{publishedFileProjectId:retiredProject.id}:{})};
   else if (method==='GET' && pathname==='/api/sites/direct') data={site:null,publication:null};
   else if (method==='GET' && pathname==='/api/sites/direct/domains') data={launch:null,launchAllowed:true};
   else if (method==='GET' && pathname==='/api/sites/generation-journal') data={journal:null};
   else if (method==='GET' && pathname==='/api/sites/media') data={items:[],nextOffset:null};
   else { unexpected.push([method,pathname]);return route.abort(); }
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  const bundle=workspaceBundle();
  await page.goto('https://studio.example.test/studio');
  await page.evaluate(([k,bytes])=>localStorage.setItem(k,bytes),[key,retiredBytes]);
  await page.addScriptTag({content:bundle});
  const button=page.getByRole('button',{name:dictionary.newProjectFromDna,exact:true});
  await page.getByRole('button',{name:'4 pages',exact:true}).waitFor();
  await page.locator('.recoveryLoading').waitFor({state:'detached'});
  assert.equal(await button.count(),0);assert.equal(await page.locator('[data-site-draft-recovery]').count(),0);
  assert.equal(await page.getByText(retired.title,{exact:true}).count(),0);
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),retiredBytes);
  approvedFile=true;
  await page.reload();await page.addScriptTag({content:bundle});
  await page.getByRole('button',{name:dictionary.draftRecoveryUseAccount,exact:true}).click();
  await button.waitFor();assert.ok(await button.isEnabled());
  assert.ok(await page.getByText(retired.title,{exact:true}).first().isVisible());
  approvedFile=false;
  await page.evaluate(([k,bytes])=>localStorage.setItem(k,bytes),[key,encoded]);
  await page.reload();await page.addScriptTag({content:bundle});
  await button.click();
  await page.getByRole('radio',{name:dictionary.createRebuildMode}).check();
  await page.locator('[data-revision-step="format"]').waitFor();
  assert.equal(await page.getByRole('button',{name:dictionary.createRevisionApply}).isDisabled(),true);
  await page.getByRole('button',{name:'4 pages',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:dictionary.createRevisionApply}).isEnabled(),true);
  const steps=page.locator('[data-site-create-step] button');
  await steps.nth(1).click();
  await page.locator('[data-site-direction-picker]').waitFor();
  await page.setViewportSize({width:390,height:844});
  for(const name of ['SiteQuickCreate','SiteModelGallery','WordPressDictation','SiteCreateMedia'])
   await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8')});
  const picker=page.locator('[data-site-direction-picker]');
  assert.ok(await picker.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  const layouts=await picker.locator('label .compositionSample').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).backgroundImage));
  assert.equal(await picker.getByRole('radio').count(),3);
  assert.equal(new Set(layouts).size,3);
  const authentic=picker.getByRole('radio',{name:dictionary.generationStyleAuthentic,exact:true});
  await authentic.focus();await authentic.press('ArrowLeft');
  const dynamic=picker.getByRole('radio',{name:dictionary.generationStyleDynamic,exact:true});
  assert.equal(await dynamic.isChecked(),true);
  assert.equal(await dynamic.evaluate(el=>el===document.activeElement),true);
  assert.equal(await dynamic.evaluate(el=>document.getElementById(el.getAttribute('aria-describedby'))?.textContent),'Impulsion · '+dictionary.createThemeDescriptionDynamic);
  await dynamic.press('ArrowRight');await authentic.press('Tab');
  assert.equal(await page.locator('.instructions textarea').evaluate(el=>el===document.activeElement),true);
  for(const width of [320,390,1280]){
   await page.setViewportSize({width,height:width===320?660:844});
   await page.locator('.instructions textarea').scrollIntoViewIfNeeded();
   const ui=await picker.evaluate(node=>{
    const labels=[...node.querySelectorAll('label')], bounds=labels.map(label=>label.getBoundingClientRect());
    const form=node.closest('.revisionPanel'),field=form.querySelector('textarea');
    return {columns:new Set(bounds.map(b=>Math.round(b.x))).size,minCardHeight:Math.min(...bounds.map(b=>b.height)),
     hintSize:parseFloat(getComputedStyle(labels[0].querySelector('small')).fontSize),
     overflow:document.documentElement.scrollWidth>innerWidth+1,
     overlap:field.getBoundingClientRect().bottom>Math.min(form.getBoundingClientRect().bottom,form.querySelector('.revisionActions').getBoundingClientRect().top)+1};
   });
   assert.equal(ui.overflow,false);assert.equal(ui.overlap,false,'instructions extend into the following panel at '+width);
   assert.ok(ui.minCardHeight>=44&&ui.hintSize>=12);
   if(width<=390)assert.equal(ui.columns,1);
  }
  assert.ok(await page.getByRole('radio',{name:dictionary.generationStyleAuthentic,exact:true}).isChecked());
  await page.getByRole('radio',{name:dictionary.generationStyleLuxury,exact:true}).check();
  await page.locator('.instructions textarea').fill('Conserver la galerie');
  await steps.nth(2).click();
  await page.locator('[data-revision-step="media"] [data-site-create-media]').waitFor();
  await steps.first().click();
  assert.equal(await page.getByRole('button',{name:'4 pages',exact:true}).getAttribute('aria-pressed'),'true');
  await steps.nth(1).click();
  assert.ok(await page.getByRole('radio',{name:dictionary.generationStyleLuxury,exact:true}).isChecked());
  assert.equal(await page.locator('.instructions textarea').inputValue(),'Conserver la galerie');
  await page.getByRole('button',{name:dictionary.creationCancel}).click();
  await page.reload();await page.addScriptTag({content:bundle});await button.waitFor();
  assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).result.project,key),JSON.parse(encoded).result.project);
  assert.equal(writes.length,0);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});

test('ordering verified media checkpoints the same site, and the next revision sees that exact snapshot',async()=>{
 const p=project({media:true}),media=drafts.projectMediaSelection(p,false);
 const third={...media.images[1],id:'70000000-0000-4000-8000-000000000007',alt:'Équipe'};
 third.url=third.url.replace(media.images[1].id,third.id);p.visuals.gallery.push(third);
 p.visuals.hero.alt='Pendule';p.visuals.gallery[0].alt='Capture';
 const selected=drafts.projectMediaSelection(p,false);
 const base={...drafts.emptySiteQuickDraft(ACCOUNT),result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:true,project:p},
  pageCount:p.pages.length,enrichmentComplete:true,enrichedMediaSignature:drafts.quickMediaSignature(selected),media:selected};
 const browser=await require('@playwright/test').chromium.launch({headless:true}),writes=[];
 let confirmSave;
 const saving=new Promise(resolve=>{confirmSave=resolve;});
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(5000);
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url()),method=route.request().method();
   if(url.pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   if(!url.pathname.startsWith('/api/'))return route.abort();
   let data;
   if(method==='POST'&&url.pathname==='/api/sites/drafts'){
    const body=route.request().postDataJSON();writes.push(body);
    await saving;
    data={draft:{...body,id:ACCOUNT,version:1,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z'}};
   }else data={'/api/sites/drafts':{draft:null},'/api/sites/generation-journal':{journal:null},'/api/sites/direct':{site:null,publication:null},
    '/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/creation/logo':{logo:null},'/api/sites/media':{items:[],nextOffset:null}}[url.pathname];
   if(!data)throw Error(method+' '+url.pathname);
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  const key=drafts.quickDraftKey('studio');await page.goto('https://studio.example.test/studio');
  await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[key,drafts.encodeSiteQuickDraft(base)]);
  for(const name of ['SiteQuickCreate','SiteConstructionProgress'])await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8')});
  await page.addScriptTag({content:workspaceBundle()});await page.getByRole('button',{name:dictionary.siteMediaTitle,exact:true}).click();
  await page.locator('select').nth(2).selectOption('1');await page.getByRole('button',{name:dictionary.siteMediaApply}).click();
  await page.locator('[data-site-construction] [aria-valuenow="83"]').waitFor();
  await page.locator('dialog[open] [data-site-result-thumbnail] iframe[sandbox=""]').waitFor({state:'attached'});
  if(process.env.INRCY_SITE_CONSTRUCTION_SCREENSHOTS)await page.screenshot({path:path.join(process.env.INRCY_SITE_CONSTRUCTION_SCREENSHOTS,'draft-confirmation.png')});
  assert.equal(await page.getByText(dictionary.constructionSaved+' · 100%',{exact:true}).count(),0);
  confirmSave();
  await page.getByRole('button',{name:dictionary.siteMediaTitle,exact:true}).waitFor();
  assert.ok(await page.getByText(dictionary.constructionSaved+' · 100%',{exact:true}).isVisible());
  assert.equal(writes.length,1);const saved=writes[0].project;
  assert.equal(saved.id,p.id);assert.deepEqual(saved.pages,p.pages);assert.deepEqual(saved.contact,p.contact);
  assert.deepEqual([saved.visuals.hero,...saved.visuals.gallery].map(x=>x.alt),['Pendule','Équipe','Capture']);
  await page.getByRole('button',{name:dictionary.newProjectFromDna}).click();
  assert.equal(await page.getByRole('button',{name:'8 pages',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(writes.length,1);
 }finally{await browser.close();}
});

test('sixteen selected photos, their controls and both draft choices fit the real media screen', {timeout:90000}, async()=>{
 const names=['Toitures en lumière','Façade et rythme','Une galerie ouverte','Escalier vert','Lignes de fenêtres','Le musée et son parvis','Volumes en façade','Étude de géométrie','Passage en ville','Détail du hall','Ouverture traversante','Matières en lumière','Niveau du jardin','Plan du séjour','Assemblage en bois','Perspective intérieure'];
 const photoFiles=['angular-roof','hotel-facade','art-gallery','green-staircase','windows','museum','building-exterior','abstract-geometric-art','tourist-and-building'];
 const ids=names.map((_,i)=>'55000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
 const parse=modules()('lib/sites/generatedProject.ts').parseGeneratedSite;
 const p=project({media:true});p.title='Atelier Silex';delete p.video;
 const photos=names.map((alt,i)=>({...p.visuals.hero,id:ids[i],alt,url:p.visuals.hero.url.replace(p.visuals.hero.id,ids[i])}));
 p.visuals.hero=photos[0];p.visuals.gallery=photos.slice(1);
 const projectCopy=parse(p),cloud=parse({...p,title:'Atelier Silex · Collection précédente'});
 const key=drafts.quickDraftKey('studio'),media=drafts.projectMediaSelection(projectCopy,false);
 const encoded=drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT),result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:true,project:projectCopy},enrichmentComplete:true,enrichedMediaSignature:drafts.quickMediaSignature(media),media});
 const date='2026-11-18T12:30:00.000Z',saved={id:ids[1],draftKey:ids[2],prepareKey:ids[3],publicationKey:ids[4],version:2,project:cloud,projectHash:createHash('sha256').update(JSON.stringify(cloud)).digest('hex'),domainContext:null,publicationExpectedVersion:null,createdAt:date,updatedAt:date};
 const baseCss='*{box-sizing:border-box}html,body{margin:0;background:#0b1528;color:#eef5ff;font:14px/1.5 system-ui,sans-serif}main{height:100dvh;max-width:1180px;margin:auto;padding:16px}@media(max-width:600px){main{padding:5px}}';
 const css=['SiteQuickCreate','SiteCreateMedia'].map(file=>fs.readFileSync(choose('app/dashboard/sites/'+file+'.module.css'),'utf8')).join('\n');
 const bundle=workspaceBundle();
 for(const [engine,width,height]of[['chromium',1440,940],['webkit',390,844]]){
  const browser=await require('playwright')[engine].launch({headless:true});
  try{
   const page=await browser.newPage({viewport:{width,height}}),writes=[],errors=[],unexpected=[];
   page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(6000);
   await page.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=='GET'){writes.push(request.method()+' '+url.pathname);return route.abort();}
    if(url.pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main></main>'});
    if(url.pathname.includes('/site-assets/')){
     const index=ids.indexOf(path.basename(url.pathname,'.webp')),photo=photoFiles[Math.max(0,index)%photoFiles.length];
     const pathToPhoto=process.env.INRCY_SITE_MEDIA_PHOTOS&&path.join(process.env.INRCY_SITE_MEDIA_PHOTOS,photo+'.webp');
     return route.fulfill({path:pathToPhoto||choose('public/agent/terrasse-preview.png')});
    }
    const data={'/api/sites/drafts':{draft:saved},'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal:null}}[url.pathname];
    if(!data){unexpected.push(url.pathname);return route.abort();}
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
   });
   await page.goto('https://studio.example.test/studio');await page.evaluate(([k,v])=>localStorage.setItem(k,v),[key,encoded]);
   await page.addStyleTag({content:baseCss+css});await page.addScriptTag({content:bundle});
   const conflict=page.locator('[data-site-draft-recovery]');await conflict.waitFor();assert.equal(await page.locator('[data-site-create-media]').count(),0);
   assert.equal(await conflict.getByRole('button').count(),2);assert.ok(await conflict.getByText(cloud.title).isVisible());
   assert.ok(await conflict.evaluate(el=>el.scrollHeight<=el.clientHeight+1&&el.scrollWidth<=el.clientWidth+1));
   if(process.env.INRCY_SITE_MEDIA_DETAILS)await conflict.screenshot({path:path.join(process.env.INRCY_SITE_MEDIA_DETAILS,'conflit-'+width+'.png')});
   const keep=conflict.getByRole('button',{name:dictionary.draftRecoveryKeepLocal});await keep.click();
   await page.getByRole('button',{name:dictionary.siteMediaTitle,exact:true}).click();
   const panel=page.locator('[data-site-create-media]'),cards=panel.locator('.thumb');
   await cards.first().waitFor();await page.waitForFunction(n=>document.querySelectorAll('[data-site-create-media] .thumb').length===n,width===390?4:8);
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-site-create-media] img')].every(i=>i.complete&&i.naturalWidth>0));
   await panel.locator('img').evaluateAll(async images=>{await Promise.all(images.map(image=>image.decode()));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
   const metrics=await panel.evaluate(el=>{
    const cards=[...el.querySelectorAll('.thumb')],rect=el=>el.getBoundingClientRect();
    return {columns:new Set(cards.map(n=>Math.round(rect(n).left))).size, rows:new Set(cards.map(n=>Math.round(rect(n).top))).size,
     overlap:cards.some(card=>{const [photo,title,tools]=[...card.children].map(rect);return photo.bottom>title.top+1||title.bottom>tools.top+1||tools.bottom>rect(card).bottom+1;}),
     layers:[...el.closest('[data-site-quick-create]').querySelectorAll('*')].filter(n=>/^(auto|scroll)$/u.test(getComputedStyle(n).overflowY)&&n.scrollHeight>n.clientHeight+1).map(n=>n.className),
     overflow:document.documentElement.scrollWidth>innerWidth+1||el.scrollWidth>el.clientWidth+1};
   });
   assert.deepEqual(metrics,{columns:width===390?2:4,rows:2,overlap:false,layers:[],overflow:false});
   if(process.env.INRCY_SITE_MEDIA_PROOF&&width===1440)await page.locator('[data-site-quick-create]').screenshot({path:process.env.INRCY_SITE_MEDIA_PROOF});
   if(process.env.INRCY_SITE_MEDIA_DETAILS&&width===390)await page.screenshot({path:path.join(process.env.INRCY_SITE_MEDIA_DETAILS,'medias-'+width+'.png')});
   const next=panel.getByRole('button',{name:dictionary.imagesNext}),previous=panel.getByRole('button',{name:dictionary.imagesPrevious});
   while(await next.isEnabled())await next.click();await cards.getByText(names[15],{exact:true}).waitFor();await previous.click();
   while(await previous.isEnabled())await previous.click();
   await cards.first().locator('select').selectOption('1');assert.equal(await cards.first().locator('.caption').innerText(),names[1]);
   await cards.first().locator('.edit').click();await panel.getByLabel(dictionary.imagesAlt,{exact:true}).fill('Façade sur la rue');
   await panel.getByRole('button',{name:dictionary.mediaSimpleConfirm}).click();assert.equal(await cards.first().locator('.caption').innerText(),'Façade sur la rue');
   await cards.first().locator('.remove').click();assert.ok((await panel.locator('.count').innerText()).startsWith('15/50'));
   assert.equal(await page.getByRole('button',{name:dictionary.siteMediaApply}).isEnabled(),true);
   await page.locator('details.recoveryOption summary').click();await page.getByRole('button',{name:dictionary.draftRecoveryUseAccount}).click();
   await page.waitForFunction(([k,title])=>JSON.parse(localStorage.getItem(k)).result.project.title===title,[key,cloud.title]);
   assert.deepEqual(writes,[]);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  }finally{await browser.close();}
 }
});

test('extending an existing 4 or 6 page site only offers larger formats and never downgrades a paid option; eight pages can only be redesigned', {timeout:60000}, async()=>{
 const browser=await require('playwright').chromium.launch({headless:true});
 const program=modules()('lib/sites/siteCreationPrograms.ts').siteCreationProgram;
 const {compositionProject}=await import('./composition-renderer.fixture.mjs');
 const bundle=workspaceBundle(false,false,true);
 try {
  for(const [size,paid] of [[4,4],[4,8],[6,6],[8,8]]){
   const page=await browser.newPage(), writes=[], unexpected=[];
   page.setDefaultTimeout(5000);
   const source=compositionProject('graphic',false), recipe=program(size,2);
   source.creationProgram={version:2,id:recipe.id};
   source.pages=recipe.pages.map(({id,blocks})=>({id,title:'Page '+id,sections:blocks.map(block=>({type:block.type,title:'Titre',body:'Texte de la page '+id,items:[],cta:null}))}));
   source.artDirection.sections=recipe.pages.map(({id,opening,blocks})=>({pageId:id,opening,layouts:blocks.map(b=>b.layout),density:blocks.map(b=>b.density),media:blocks.map(b=>b.media)}));
   const initial={...drafts.emptySiteQuickDraft(ACCOUNT),result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:true,project:source},enrichmentComplete:true};
   await page.route('**/*',route=>{
    const req=route.request(),pathname=new URL(req.url()).pathname;
    const asset=designAsset(route,pathname);if(asset)return asset;
    if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
    if(pathname==='/api/sites/page-subscription'&&req.method()==='POST'){
     const body=req.postDataJSON();writes.push(body);
     return route.fulfill({json:{ok:true,accountId:ACCOUNT,quoteId:'local-quote',target:body.pages,amountDue:0}});
    }
    const data={'/api/sites/drafts':{draft:null},'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},
     '/api/sites/generation-journal':{journal:null},'/api/sites/media':{items:[],nextOffset:null},'/api/sites/page-subscription':{maxPages:paid,paidPages:paid,canManage:true,pending:null,invoice:null}}[pathname];
    if(req.method()==='GET'&&data)return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
    unexpected.push([req.method(),pathname]);return route.abort();
   });
   await page.goto('https://studio.example.test/studio');
   await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[drafts.quickDraftKey('studio'),drafts.encodeSiteQuickDraft(initial)]);
   await page.addScriptTag({content:bundle});
   const accessRead=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/sites/page-subscription');
   await page.getByRole('button',{name:dictionary.newProjectFromDna}).click();await accessRead;
   await page.getByText(dictionary.siteOptionChecking,{exact:true}).waitFor({state:'hidden'});
   const extend=page.getByRole('radio',{name:dictionary.createExtendMode});
   const formats=page.locator('[data-page-format]');
   const available=await formats.evaluateAll(buttons=>buttons.map(button=>Number(button.dataset.pageFormat)));
   const review=page.getByRole('button',{name:dictionary.siteOptionReview});
   if(size===8){
    assert.ok(await extend.isDisabled());assert.ok(await page.getByRole('radio',{name:dictionary.createRebuildMode}).isChecked());
    assert.deepEqual(available,[4,6,8]);assert.deepEqual(writes,[]);
   }else{
    const target=size===4?6:8;
    assert.ok(await extend.isChecked());assert.deepEqual(available,size===4?[6,8]:[8]);
    assert.equal(await page.getByRole('button',{name:target+' pages',exact:true}).getAttribute('aria-pressed'),'true');
    const apply=page.getByRole('button',{name:dictionary.createRevisionApply});
    if(target>paid){
     assert.ok(await apply.isDisabled());await review.click();
     await page.getByRole('button',{name:dictionary.siteOptionConfirm}).waitFor();
     assert.deepEqual(writes,[{action:'quote',pages:target}]);
    }else{
     assert.ok(await apply.isEnabled());assert.equal(await review.count(),0);assert.deepEqual(writes,[]);
     await page.evaluate(()=>{Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:class{
      start(){window.speech=this;this.onstart();}
      stop(){this.onend();}
     }});});
     const mic=page.locator('[data-wordpress-dictation] button');
     await mic.click();
     assert.ok(await apply.isDisabled());
     await page.evaluate(()=>window.speech.onresult({results:[[{transcript:'Présenter les nouveaux services'}]]}));
     await mic.click();
     assert.equal(await page.getByLabel(dictionary.quickInstructions,{exact:true}).inputValue(),'Présenter les nouveaux services');
     assert.ok(await apply.isEnabled());assert.deepEqual(writes,[]);
    }
   }
   assert.deepEqual(unexpected,[]);await page.close();
  }
 }finally{await browser.close();}
});
test('all nine templates can be compared before purchase, with explicit local selection and no paid action', {timeout:90000}, async()=>{
 const {chromium,webkit,expect}=require('@playwright/test');
 const bundle=workspaceBundle(false,false,true);
 const sheets=['SiteQuickCreate','SiteModelGallery','SitePageSubscription','SiteCreateMedia']
   .map(name=>fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8')).join('\n');
 for(const [engine,width,height] of [[chromium,1440,900],[webkit,390,844],[chromium,320,568]]){
  const browser=await engine.launch({headless:true});
  try{
   const page=await browser.newPage({viewport:{width,height}}),unexpected=[],errors=[];
   page.setDefaultTimeout(6000);
   page.on('pageerror',error=>errors.push(error.message));
   await page.route('**/*',async route=>{
    const request=route.request(),pathname=new URL(request.url()).pathname;
    if(request.method()==='GET'){
     if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main></main>'});
     const asset=designAsset(route,pathname);if(asset)return asset;
     const data={'/api/sites/drafts':{draft:null},'/api/sites/generation-journal':{journal:null},
       '/api/sites/page-subscription':{maxPages:4,paidPages:4,canManage:true,pending:null,invoice:null},
       '/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true}}[pathname];
     if(data)return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
    }
    unexpected.push([request.method(),pathname]);return route.abort();
   });
   const mount=async()=>{
    await page.goto('https://studio.example.test/studio');
    await page.addStyleTag({content:'*{box-sizing:border-box}html,body{margin:0;background:#101b31;color:#eef4ff;font:14px/1.5 system-ui,sans-serif}main{height:100dvh;max-width:100%}'+sheets});
    await page.evaluate(()=>{window.siteAllowance={limit:50,remaining:50,nextEligibleAt:null,generationCost:40,editCost:1};window.siteGenerationWindow={available:true,pending:false,nextEligibleAt:null};});
    await page.addScriptTag({content:bundle});
   };
   const capture=async name=>{
    if(process.env.INRCY_SITE_RESULT_SCREENSHOTS)await page.screenshot({path:path.join(process.env.INRCY_SITE_RESULT_SCREENSHOTS,'studio-'+name+'-'+width+'.png')});
   };
   await mount();
   const open=page.locator('[data-site-model-gallery]'),dialog=page.locator('[data-site-model-dialog]');
   const next=page.getByRole('button',{name:dictionary.creationNext});
   await expect(next).toBeEnabled();
   const readDraft=()=>page.evaluate(key=>localStorage.getItem(key),drafts.quickDraftKey('studio'));
   const original=await readDraft();
   await capture('format');
   await open.focus();await open.press('Enter');await expect(dialog).toBeVisible();
   const seen=new Set();
   for(const count of [4,6,8]){
    await dialog.getByRole('button',{name:count+' pages',exact:true}).click();
    await expect(dialog.locator('footer')).toContainText(dictionary['createPagePrice'+count]);
    await expect(dialog.locator('footer')).toContainText(count===4?dictionary.siteModelAvailable:dictionary.siteModelUpgrade);
    for(const id of ['luxe','authentique','dynamique']){
     const model=id+'-'+count;
     await dialog.locator('[data-model-option="'+model+'"]').click();
     const image=dialog.locator('img');
     await expect(image).toHaveAttribute('src','/sites/design/'+model+'.webp');
     await image.evaluate(el=>el.decode());
     assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth+1));
     assert.ok(await page.locator('[data-site-quick-create]').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
     seen.add(model);
    }
   }
   assert.equal(seen.size,9);
   await dialog.evaluate(el=>el.scrollTop=0);await capture('modeles');
   const zoom=dialog.getByRole('button',{name:dictionary.siteModelZoom});
   await zoom.click();await expect(zoom).toHaveAttribute('aria-pressed','true');
   assert.ok(await dialog.getByRole('region').evaluate(el=>el.scrollWidth>el.clientWidth));
   await page.keyboard.press('Escape');await expect(dialog).toBeHidden();await expect(open).toBeFocused();
   assert.equal(await readDraft(),original);
   await open.click();await expect(dialog.locator('img')).toHaveAttribute('src','/sites/design/authentique-4.webp');
   await dialog.getByRole('button',{name:'8 pages',exact:true}).click();
   await dialog.locator('[data-model-option="dynamique-8"]').click();
   const apply=dialog.getByRole('button',{name:dictionary.siteModelUse});
   await apply.click();await expect(next).toBeDisabled();
   await expect(page.getByRole('button',{name:dictionary.siteOptionReview})).toBeVisible();
   assert.equal(JSON.parse(await readDraft()).directionChoice.preset,'Dynamic');
   await open.click();await dialog.getByRole('button',{name:'4 pages',exact:true}).click();await apply.click();
   await next.click();await expect(page.getByRole('radio',{name:dictionary.generationStyleDynamic,exact:true})).toBeChecked();
   await capture('style');
   await page.locator('.preparationAdvanced summary').click();await page.locator('.instructions textarea').fill('Des couleurs naturelles');await next.click();
   await expect(open).toContainText('Impulsion');
   await mount();await expect(open).toContainText('Impulsion');
   await open.click();await dialog.getByRole('button',{name:'6 pages',exact:true}).click();
   await dialog.locator('[data-model-option="luxe-6"]').click();await apply.click();
   await expect(page.locator('[data-site-create-step="format"]')).toBeVisible();await expect(next).toBeDisabled();
   const state=JSON.parse(await readDraft());
   assert.equal(state.instructions,'Des couleurs naturelles');assert.equal(state.directionChoice.preset,'Luxury');
   assert.equal(state.pageCount,6);assert.equal(state.answers.pages.length,6);
   // A previous entitlement may have expired since a six-page draft reached the media step.
   await page.evaluate(([key,draft])=>localStorage.setItem(key,JSON.stringify({...draft,creationStep:'media'})),[drafts.quickDraftKey('studio'),state]);
   await mount();
   await page.getByRole('button',{name:new RegExp(dictionary.siteModelUpgrade)}).click();
   await expect(page.locator('[data-site-create-step="format"]')).toBeVisible();
   await expect(page.getByRole('button',{name:dictionary.siteOptionReview})).toBeVisible();
   await expect(next).toBeDisabled();
   assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  }finally{await browser.close();}
 }
});
test('the fresh creator exposes exactly the three prices and gates generation while the eight-page option is unowned',async()=>{
 const {chromium,expect}=require('@playwright/test');
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const mediaRequests=[],unexpected=[];
  let recoveryRead;
  const bundle=workspaceBundle(false,false,true);
  await page.route('**/*',async route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(route.request().method()!=='GET'){unexpected.push([route.request().method(),pathname]);return route.abort();}
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   const asset=designAsset(route,pathname);if(asset)return asset;
   if(pathname==='/api/sites/media')mediaRequests.push([route.request().method(),new URL(route.request().url()).search]);
   if(pathname==='/api/sites/generation-journal')await recoveryRead;
   const data={'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/drafts':{draft:null},'/api/sites/generation-journal':{journal:null},'/api/sites/media':{items:[],nextOffset:null},
    '/api/sites/page-subscription':{maxPages:4,paidPages:4,canManage:true,pending:null,invoice:null}}[pathname];
   if(!data){unexpected.push(['GET',pathname]);return route.abort();}
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  await page.goto('https://studio.example.test/studio');
  await page.addScriptTag({content:bundle});
  const generate=page.getByRole('button',{name:dictionary.quickGenerate});
  const next=page.getByRole('button',{name:dictionary.creationNext}),previous=page.getByRole('button',{name:dictionary.creationPrevious});
  await page.waitForFunction(()=>document.querySelector('[data-site-create-step="format"]')&&!document.querySelector('footer button:last-child')?.disabled);
  assert.equal(await generate.count(),0);assert.equal(await page.locator('[data-site-create-media]').count(),0);
  assert.deepEqual(await page.locator('[data-page-format] strong small').allTextContents(),['Inclus dans Premium','+20 € HT / mois','+30 € HT / mois']);
  for(const size of [6,8]){
   await page.getByRole('button',{name:size+' pages',exact:true}).click();
   await expect(next).toBeDisabled();
   await expect(page.getByRole('button',{name:dictionary.siteOptionReview})).toBeVisible();
  }
  await page.getByRole('button',{name:'4 pages',exact:true}).click();await next.click();
  const luxury=page.getByRole('radio',{name:dictionary.generationStyleLuxury,exact:true});
  await luxury.check();await page.locator('.preparationAdvanced summary').click();await page.locator('.instructions textarea').fill('Des matières naturelles');
  await previous.click();assert.equal(await page.getByRole('button',{name:'4 pages',exact:true}).getAttribute('aria-pressed'),'true');
  await next.click();assert.ok(await luxury.isChecked());assert.equal(await generate.count(),0);await next.click();assert.ok(await generate.isEnabled());
  await page.reload();await page.addScriptTag({content:bundle});await page.locator('[data-site-create-step="media"]').waitFor();await previous.click();
  assert.ok(await luxury.isChecked());assert.equal(await page.locator('.instructions textarea').inputValue(),'Des matières naturelles');await next.click();
  assert.deepEqual(mediaRequests,[],'no fresh creation should even list the library without an explicit request');
  await page.getByRole('button',{name:dictionary.imagesLibrary,exact:true}).click();
  await page.getByText(dictionary.imagesLibraryEmpty,{exact:true}).waitFor();
  assert.deepEqual(mediaRequests,[['GET','?offset=0']]);
  async function restoreMediaStep(allowance, generationWindow) {
   let releaseRecovery;
   recoveryRead=new Promise(resolve=>{releaseRecovery=resolve;});
   try {
    await page.reload();
    await page.evaluate(([credits,windowState])=>{window.siteAllowance=credits;window.siteGenerationWindow=windowState;},[allowance,generationWindow]);
    const subscription=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/sites/page-subscription');
    const journal=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/sites/generation-journal');
    await page.addScriptTag({content:bundle});
    await page.locator('[data-site-create-step="media"]').waitFor();
    await Promise.all([subscription,journal]);
    await page.getByText(dictionary.siteOptionChecking,{exact:true}).waitFor({state:'detached'});
    await expect(generate).toBeDisabled();
   } finally {releaseRecovery();recoveryRead=undefined;}
   // Previous depends on recovery, not on the number of credits or a pending generation.
   await expect(previous).toBeEnabled();
  }
  for(const remaining of [39,40]){
   await restoreMediaStep({limit:50,remaining,nextEligibleAt:null,generationCost:40,editCost:1});
   assert.ok((await generate.textContent()).includes(dictionary.siteGlobalCreditCost));
   assert.equal(await generate.isEnabled(),remaining===40);
  }
  for(const pending of [false,true]){
   const date='2030-01-30T12:00:00Z';
   await restoreMediaStep({unlimited:true,limit:50,remaining:0,nextEligibleAt:date,generationCost:40,editCost:1},
    {available:false,pending,nextEligibleAt:date});
   await page.getByText(dictionary.siteCreditsUnlimited,{exact:true}).waitFor();
   await page.getByText(pending?dictionary.siteGlobalGenerationPending:dictionary.siteGlobalUnlimitedReady,{exact:true}).waitFor();
   assert.equal(await generate.isEnabled(),!pending);
   const text=await page.locator('main').innerText();
   assert.ok(!text.includes(dictionary.siteGlobalCreditCost));
   assert.doesNotMatch(await page.locator("[data-site-usage]").innerText(),/0\/50|2030/);
  }
  assert.deepEqual(unexpected,[],'checking offers and generation access must not purchase an option or spend credits');
 }finally{await browser.close();}
});
async function prepareStudioBlockEdit(page, {exhausted = false, examples = false} = {}) {
 const {compositionProject}=await import('./composition-renderer.fixture.mjs');
 const source=compositionProject('graphic',false),key=drafts.quickDraftKey('studio');
 const load=modules(),program=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
 const ids=new Set(program.pages.map(page=>page.id));
 source.pages=source.pages.filter(page=>ids.has(page.id));
 source.artDirection.sections=source.artDirection.sections.filter(page=>ids.has(page.pageId));
 Object.assign(source,{creationProgram:{version:2,id:program.id},designIdentity:'dynamic',designSystem:'dynamique-4'});
 if(examples)Object.assign(source.pages[0].sections[1],{cta:null,presentation:{hideDefaultCta:true}});
 const site=load('lib/sites/generatedProject.ts').parseGeneratedSite(source);
 const saved=drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT),enrichmentComplete:true,
  result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:site}});
 const writes=[],paid=[],unexpected=[];
 const after=structuredClone(site);
 after.pages[0].sections[0].body='Une nouvelle présentation de notre atelier.';
 const projectHash=createHash('sha256').update(JSON.stringify(after)).digest('hex');
 const dates={createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:01Z'};
 let journal=null;
 page.setDefaultTimeout(7500);
  await page.route('**/*',route=>{
   const request=route.request(),pathname=new URL(request.url()).pathname;
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main></main>'});
   const asset=designAsset(route,pathname);if(asset)return asset;
   if(pathname==='/api/sites/refine'&&request.method()==='POST'){
    const body=request.postDataJSON();paid.push(body);
    if(exhausted)return route.fulfill({status:429,json:{ok:false,code:'SITE_AI_EDITS_EXHAUSTED'}});
    const {recovery}=body;
    const draft={id:ACCOUNT,draftKey:recovery.draftKey,prepareKey:recovery.prepareKey,publicationKey:recovery.publicationKey,
      publicationExpectedVersion:null,domainContext:null,version:1,project:after,projectHash,...dates};
    journal={recovery,version:2,status:'completed',resultAvailable:true,projectHash,draft,stagedProject:null,errorCode:null,
      retryAllowed:false,newAttemptAllowed:false,reconcileAllowed:false,abandonAllowed:false,leaseExpiresAt:null,creditState:'committed'};
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,recovery:journal}});
   }
   if(pathname==='/api/sites/drafts'&&request.method()==='POST'){
    const body=request.postDataJSON();writes.push(body);
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,draft:{...body,id:ACCOUNT,version:body.expectedDraftVersion+1,...dates}}});
   }
   const data={'/api/sites/drafts':{draft:null},'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal},'/api/sites/direct/news-widget':{widget:null},'/api/sites/media':{items:[],nextOffset:null}}[pathname];
   if(data&&request.method()==='GET')return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
   unexpected.push([request.method(),pathname]);return route.abort();
  });
  await page.goto('https://studio.example.test/studio');await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[key,saved]);
  if(examples){
   await page.evaluate(()=>{window.siteAllowance={limit:50,remaining:9,nextEligibleAt:null,generationCost:40,editCost:1};});
   await page.addStyleTag({content:'body{margin:0;font:14px/1.45 system-ui,sans-serif}'});
  }
  for(const name of ['SiteQuickCreate','SiteFullPreview','WordPressDictation'])await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});
  await page.addScriptTag({content:workspaceBundle(false,true)});
  await page.getByRole('button',{name:dictionary.siteDraftEdit}).click();
  await page.locator('#quick-site-ai-scope').selectOption('home:0');
  return {key,site,after,writes,paid,unexpected,preview:page.locator('[data-site-full-preview]')};
}

async function openStudioBlockEdit(page,options) {
  const session=await prepareStudioBlockEdit(page,options);
  await page.getByRole('button',{name:dictionary.siteEditAi}).click();
  await page.locator('#quick-site-ai-edit').fill('Reformuler le premier bloc.');
  await page.getByRole('button',{name:dictionary.quickApply,exact:true}).click();
  return session;
}

test('block AI examples adapt to the selected part and rendered buttons, with an editable request before charging', {timeout:90000}, async()=>{
 const {chromium,webkit,expect}=require('@playwright/test');
 for(const [engine,width,height] of [[chromium,320,568],[webkit,390,844],[chromium,800,800],[chromium,801,800],[chromium,1440,900]]){
  const browser=await engine.launch();
  try{
   const page=await browser.newPage({viewport:{width,height},isMobile:width<500,hasTouch:width<500});
   const {writes,paid,unexpected,preview}=await prepareStudioBlockEdit(page,{examples:true});
   const mobile=width<=800,toolbar=preview.locator('header').first();
   const more=toolbar.locator('[data-site-more]'),seo=toolbar.getByRole('button',{name:/SEO/u});
   for(const action of [toolbar.getByRole('button',{name:dictionary.generationBack}),toolbar.getByRole('button',{name:dictionary.siteDraftEdit}),toolbar.getByRole('button',{name:dictionary.quickPublish})]){
    await expect(action).toBeVisible();
    await expect(action).toBeInViewport({ratio:.99});
   }
   const domain=toolbar.getByRole('button',{name:dictionary.domainOpen,exact:true});
   await expect(seo).toBeInViewport({ratio:.99});
   await expect(seo.locator('[data-site-editor-score=home]')).toHaveText(/^\d+\/100$/u);
   if(mobile){
    await expect(more).toBeInViewport({ratio:.99});
    await expect(more).toHaveAttribute('aria-expanded','false');
    await expect(domain).toBeHidden();
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded','true');
    await expect(domain).toBeInViewport({ratio:.99});
    await expect(seo).toBeInViewport({ratio:.99});
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded','false');
    await expect(domain).toBeHidden();
    await expect(seo).toBeInViewport({ratio:.99});
   }else{
    await expect(more).toBeHidden();
    await expect(domain).toBeVisible();
    await expect(seo).toBeVisible();
   }
   const group=preview.getByRole('group',{name:dictionary.siteEditExamples});
   const mode=preview.locator('#quick-site-block-mode'),scope=preview.locator('#quick-site-ai-scope');
   const field=preview.locator('#quick-site-ai-edit');
   const options=preview.locator('[data-site-options]'),apply=preview.getByRole('button',{name:dictionary.quickApply,exact:true});
   async function expectComposer(){
    if(mobile){
     await expect(options).toHaveAttribute('aria-expanded','false');
     await expect(options).toBeInViewport({ratio:.99});
     await expect(scope).toBeHidden();
     await expect(mode).toBeHidden();
     await expect(group).toBeHidden();
     await expect(field).toBeInViewport({ratio:.99});
     await expect(apply).toBeInViewport({ratio:.99});
    }else await expect(options).toBeHidden();
    await expect(field).toBeVisible();
    await expect(apply).toBeVisible();
   }
   async function openOptions(){
    if(mobile){
     await options.click();
     await expect(options).toHaveAttribute('aria-expanded','true');
     await expect(field).toBeHidden();
     await expect(apply).toBeHidden();
    }
    await expect(scope).toBeVisible();
    await expect(mode).toBeVisible();
   }
   async function closeOptions(){
    if(mobile)await options.click();
    await expectComposer();
   }
   const choose=name=>group.getByRole('button',{name:dictionary[name],exact:true});
   const center=choose('siteEditCenterTitle'),blue=choose('siteEditBlueButton'),shorten=choose('siteEditShortenText');
   await expect(group).toHaveCount(0);
   await preview.getByRole('button',{name:dictionary.siteEditAi}).click();
   await expectComposer();
   await expect(apply).toBeDisabled();
   if(mobile&&process.env.INRCY_SITE_RESULT_SCREENSHOTS)await page.screenshot({path:path.join(process.env.INRCY_SITE_RESULT_SCREENSHOTS,'studio-saisie-'+width+'.png')});
   await openOptions();
   await expect(mode).toHaveValue('auto');
   await expect(group.getByRole('button')).toHaveCount(3);
   await expect(preview.locator('#inrcy-section-home-1 .inrcy-site-cta')).toBeVisible();
   if(process.env.INRCY_SITE_RESULT_SCREENSHOTS)await page.screenshot({path:path.join(process.env.INRCY_SITE_RESULT_SCREENSHOTS,'studio-consignes-'+width+'.png')});
   const exposed=await preview.locator('[data-pick-block]').evaluate(node=>{
    const form=node.parentElement.querySelector('[data-site-edit-examples]').closest('form');
    return {height:node.clientHeight,screen:innerHeight,form:form.clientHeight,needed:form.scrollHeight,examples:form.querySelector('[data-site-edit-examples]').getBoundingClientRect().bottom};
   });
   assert.ok(exposed.height>=exposed.screen*.2,'visible preview at '+width+'px '+JSON.stringify(exposed));
   if(width===320){
    const wide=await page.addStyleTag({content:'.toolbar button {font-family:monospace!important;letter-spacing:.3px}'});
    assert.ok(await preview.locator('[data-pick-block]').evaluate(node=>node.clientHeight>=innerHeight*.2),'wide font keeps the preview readable');
    await expect(toolbar.getByRole('button',{name:dictionary.quickPublish})).toBeInViewport({ratio:.99});
    await wide.evaluate(node=>node.remove());
   }
   assert.ok(await group.evaluate(node=>{
    const form=node.closest('form'),bounds=form.getBoundingClientRect();
    return form.scrollWidth<=form.clientWidth+1&&[...node.querySelectorAll('button')].every(button=>{
     const box=button.getBoundingClientRect();
     return box.top>=bounds.top&&box.bottom<=bounds.bottom+1&&button.scrollWidth<=button.clientWidth+1;
    });
   }), 'examples fit beside the preview at '+width+'px '+JSON.stringify(exposed));
   await center.press('Enter');await expectComposer();await expect(field).toHaveValue(dictionary.siteEditCenterTitle);await expect(field).toBeFocused();
   await openOptions();
   await blue.click();await expectComposer();await expect(field).toHaveValue(dictionary.siteEditBlueButton);
   await openOptions();
   await mode.selectOption('design');await expect(shorten).toHaveCount(0);await expect(blue).toBeVisible();
   await scope.selectOption('home:1');
   await expect(preview.locator('#inrcy-section-home-2 :is(.inrcy-site-cta,.inrcy-decision-link)')).toHaveCount(0);
   await expect(blue).toHaveCount(0);await expect(center).toBeVisible();
   await closeOptions();await expect(field).toHaveValue('');
   await field.fill('Conserve la ponctuation.');await openOptions();await center.click();await expectComposer();
   await expect(field).toHaveValue('Conserve la ponctuation.\n'+dictionary.siteEditCenterTitle);
   await openOptions();
   await mode.selectOption('images');await expect(group).toHaveCount(0);
   await scope.selectOption('site');await expect(group).toHaveCount(0);
   await scope.selectOption('header');await expect(group).toHaveCount(0);
   await scope.selectOption('home:0');await mode.selectOption('text');
   await expect(group.getByRole('button')).toHaveCount(1);await expect(shorten).toBeVisible();
   await closeOptions();await field.fill('');await openOptions();await shorten.click();await expectComposer();
   await expect(field).toHaveValue(dictionary.siteEditShortenText);
   const instruction=dictionary.siteEditShortenText+' en conservant les dates.';
   await field.fill(instruction);
   assert.deepEqual(paid,[]);assert.deepEqual(writes,[]);assert.deepEqual(unexpected,[]);
   await apply.click();
   await expect(preview.locator('[data-site-comparison]')).toBeVisible();
   assert.equal(paid.length,1);assert.equal(paid[0].instruction,instruction);
   assert.deepEqual(paid[0].blockTarget,{pageId:'home',sectionIndex:0,part:'text'});
   await expect(group).toHaveCount(0);assert.deepEqual(unexpected,[]);
  }finally{await browser.close();}
 }
});

test('before and after preview, undo and redo reuse one successful AI edit and persist only the chosen revision', {timeout:60000}, async()=>{
 const {chromium,expect}=require('@playwright/test'),browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const {key,site,after,writes,paid,unexpected,preview}=await openStudioBlockEdit(page);
  const comparison=preview.locator('[data-site-comparison]');
  const control=name=>comparison.getByRole('button',{name:dictionary[name],exact:true});
  const block=preview.locator('#inrcy-section-home-1');
  const localProject=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).result.project,key);
  async function checkView(shown,saved) {
   await expect(control('siteEditBefore')).toHaveAttribute('aria-pressed',String(shown===site));
   await expect(control('siteEditAfter')).toHaveAttribute('aria-pressed',String(shown===after));
   await expect(block).toContainText(shown.pages[0].sections[0].body);
   assert.deepEqual(await localProject(),saved);
   assert.deepEqual(writes.at(-1).project,saved);
   assert.equal(paid.length,1);
   assert.deepEqual(unexpected,[]);
  }
  await checkView(after,after);
  await expect(preview.locator("#quick-site-ai-edit")).toHaveCount(0);
  await expect(preview.locator("[data-preview-edit]")).toHaveCount(0);
  const initialWrites=writes.length;
  await control('siteEditBefore').click();
  await checkView(site,after);
  await expect(preview.locator('header > div[inert]')).toHaveCount(1);
  await expect(preview.locator('#quick-site-ai-edit')).toHaveCount(0);
  await control('siteEditAfter').click();
  await checkView(after,after);
  assert.equal(writes.length,initialWrites);
  await control('siteEditUndo').click();
  await expect(control('siteEditRedo')).toBeVisible();
  await expect(comparison.getByText(dictionary.siteEditRestoreDone)).toBeVisible();
  await checkView(site,site);
  assert.equal(writes.length,initialWrites+1);
  await control('siteEditAfter').click();
  await checkView(after,site);
  assert.equal(writes.length,initialWrites+1);
  await control('siteEditRedo').click();
  await expect(control('siteEditUndo')).toBeVisible();
  await expect(comparison.getByText(dictionary.siteEditRestoreDone)).toBeVisible();
  await checkView(after,after);
  await expect(preview.locator('header > div[inert]')).toHaveCount(0);
  assert.equal(writes.length,initialWrites+2);
  await comparison.getByRole("button",{name:dictionary.quickModify}).click();
  await expect(preview.locator("#quick-site-ai-edit")).toHaveValue("");
  await expect(preview.locator("[data-preview-edit]").first()).toBeVisible();
  assert.equal(paid.length,1);
 }finally{await browser.close();}
});

test('a concurrent final-credit spend returns HTTP 429 and the same mobile studio immediately saves a manual block edit', {timeout:60000}, async()=>{
 const browser=await require('playwright').chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const {key,site,writes,paid,unexpected,preview}=await openStudioBlockEdit(page,{exhausted:true});
  await preview.getByText(dictionary.siteEditsExhausted,{exact:true}).first().waitFor();
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).generationJournal??null,key),null);
  await preview.locator('[data-site-options][aria-expanded="false"]').click();
  await preview.getByRole('button',{name:dictionary.siteEditManual}).click();
  await preview.getByLabel(dictionary.workspaceField_content,{exact:true}).fill('Texte saisi à la main après le refus.');
  await preview.locator('summary').filter({hasText:dictionary.siteManualActionLabel}).click();
  await preview.getByLabel(dictionary.siteManualActionLabel,{exact:true}).fill('');
  await preview.getByRole('button',{name:dictionary.save,exact:true}).click();
  await preview.locator('[data-site-edit-status="verified"]').waitFor();
  assert.equal(writes.length,1);assert.equal(paid.length,1);assert.deepEqual(unexpected,[]);
  assert.equal(writes[0].project.pages[0].sections[0].body,'Texte saisi à la main après le refus.');
  assert.equal(writes[0].project.pages[0].sections[0].presentation.hideDefaultCta,true);
  assert.equal(writes[0].project.pages[0].sections[0].cta,null);
  assert.equal(await preview.locator('#inrcy-section-home-1 a.inrcy-site-cta').count(),0);
  assert.deepEqual(writes[0].project.pages.slice(1),site.pages.slice(1));
 }finally{await browser.close();}
});

test('reviewing the legal identity in the quick studio writes the account draft, retries its checkpoint and updates the footer', {timeout:60000}, async()=>{
 const {compositionProject}=await import('./composition-renderer.fixture.mjs');
 const site=modules()('lib/sites/generatedProject.ts').parseGeneratedSite(compositionProject('graphic',false));
 const key=drafts.quickDraftKey('studio');
 const saved=drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT),enrichmentComplete:true,
  result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:site}});
 const legal=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteLegal;
 const browser=await require('playwright').chromium.launch({headless:true}),writes=[],unexpected=[];
 try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(5000);
  await page.route('**/*',route=>{
   const request=route.request(),pathname=new URL(request.url()).pathname;
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
   const asset=designAsset(route,pathname);if(asset)return asset;
   if(pathname==='/api/sites/drafts'&&request.method()==='POST'){
    assert.equal(request.headers()['x-inrcy-account-id'],ACCOUNT);const body=request.postDataJSON();writes.push(body);
    if(writes.length===1)return route.fulfill({status:503,json:{ok:false}});
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,draft:{...body,id:ACCOUNT,version:1,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z'}}});
   }
   if(pathname==='/api/sites/legal-profile')return route.fulfill({json:{ok:true,accountId:ACCOUNT,profile:{publisher:'Atelier des rives',address:'12 rue des Lilas, Lyon, France'}}});
   const data={'/api/sites/drafts':{draft:null},'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal:null},'/api/sites/direct/news-widget':{widget:null},'/api/sites/media':{items:[],nextOffset:null}}[pathname];
   if(request.method()==='GET'&&data)return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
   unexpected.push([request.method(),pathname]);return route.abort();
  });
  await page.goto('https://studio.example.test/studio');await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[key,saved]);
  for(const name of ['SiteQuickCreate','SiteFullPreview','SiteLegalEditor'])await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});
  await page.addScriptTag({content:workspaceBundle(false,true)});
  await page.getByRole('button',{name:dictionary.siteDraftEdit}).click();await page.getByRole('button',{name:legal.title}).click();
  const dialog=page.getByRole('dialog',{name:legal.title,exact:true});
  await page.waitForFunction(()=>[...document.querySelectorAll('dialog input')].some(input=>input.value==='Atelier des rives'));
  await dialog.getByLabel(legal.publisher).fill('Atelier des rives SAS');await dialog.getByRole('button',{name:legal.save}).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).result.project.legalProfile,key),undefined);
  await dialog.getByRole('button',{name:legal.save}).click();await dialog.waitFor({state:'hidden'});
  assert.equal(writes.length,2);assert.equal(writes[1].draftKey,writes[0].draftKey);
  const updated=writes[1].project;assert.deepEqual(updated.legalProfile,{publisher:'Atelier des rives SAS',address:'12 rue des Lilas, Lyon, France'});
  assert.deepEqual({...updated,legalProfile:undefined},{...site,legalProfile:undefined});
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).result.project.legalProfile.publisher,key),'Atelier des rives SAS');
  const notice=page.locator('#inrcy-legal-notice');await notice.locator('summary').click();assert.ok((await notice.innerText()).includes('Atelier des rives SAS'));
  assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
for(const [engine,width] of [['chromium',1440],['webkit',390]])test('the studio saves an exact library photo to an empty block, replaces it and removes it at '+width+'px',{timeout:90000},async()=>{
 const {compositionProject}=await import('./composition-renderer.fixture.mjs'),parse=modules()('lib/sites/generatedProject.ts').parseGeneratedSite;
 const raw=compositionProject('graphic',false);delete raw.visuals;
 const site=parse(raw),key=drafts.quickDraftKey('studio'),saved=drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT),enrichmentComplete:true,result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:site}});
 const photos=[1,2].map(n=>{const id='40000000-0000-4000-8000-'+String(n).padStart(12,'0');return {id,width:1000,height:800,source:'upload',alt:'Visuel de test '+n,url:'https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/'+ACCOUNT+'/site-assets/'+id+'.webp'};});
 const browser=await require('playwright')[engine].launch({headless:true}),writes=[],unexpected=[];
 try{
  const page=await browser.newPage({viewport:{width,height:860}});page.setDefaultTimeout(7500);
  await page.route('**/*',route=>{
   const request=route.request(),pathname=new URL(request.url()).pathname;
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
   const asset=designAsset(route,pathname);if(asset)return asset;
   if(pathname.endsWith('.webp')||pathname.endsWith('/content'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"/>'});
   if(pathname==='/api/sites/media'){
    assert.equal(request.headers()['x-inrcy-account-id'],ACCOUNT);
    if(request.method()==='POST'){const {mediaId}=request.postDataJSON();return route.fulfill({json:{ok:true,accountId:ACCOUNT,kind:'image',image:photos.find(p=>p.id===mediaId)}});}
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,items:photos.map(p=>({id:p.id,kind:'image',title:p.alt,previewUrl:'/api/media-library/items/'+p.id+'/content?token=test'})),nextOffset:null}});
   }
   if(pathname==='/api/sites/drafts'&&request.method()==='POST'){
    assert.equal(request.headers()['x-inrcy-account-id'],ACCOUNT);const body=request.postDataJSON();writes.push(body);
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,draft:{...body,id:ACCOUNT,version:writes.length,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z'}}});
   }
   const data={'/api/sites/drafts':{draft:null},'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal:null},'/api/sites/direct/news-widget':{widget:null}}[pathname];
   if(data&&request.method()==='GET')return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
   unexpected.push([request.method(),pathname]);return route.abort();
  });
  await page.goto('https://studio.example.test/studio');await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[key,saved]);
  for(const name of ['SiteQuickCreate','SiteFullPreview'])await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});
  await page.addScriptTag({content:workspaceBundle(false,true)});await page.getByRole('button',{name:dictionary.siteDraftEdit}).click();
  await page.locator('[data-site-full-preview][data-editing="true"]').waitFor();
  await page.locator('#quick-site-ai-scope').selectOption('home:0');await page.locator('#quick-site-block-mode').selectOption('images');
  const panel=page.locator('form').filter({has:page.locator('#quick-site-block-photo')});
  for(const [index,photo] of photos.entries()){
   await panel.getByRole('button',{name:dictionary.imagesLibrary,exact:true}).click();await panel.locator('.blockLibrary button').filter({hasText:photo.alt}).click();
   await panel.locator('[type=submit]').click();await page.locator('#inrcy-section-home-1 img[alt="'+photo.alt+'"]').waitFor();
   assert.equal(writes.length,index+1);const updated=writes.at(-1).project;
   assert.deepEqual(updated.pages[0].sections[0].presentation.imageIds,[photo.id]);assert.deepEqual(updated.pages[0].sections.slice(1),site.pages[0].sections.slice(1));
   assert.deepEqual(updated.pages.slice(1),site.pages.slice(1));assert.deepEqual(updated.visuals.blockOnlyIds,[photo.id]);
   assert.equal(await page.locator('.inrcy-site-sections img[alt="'+photo.alt+'"]').count(),0);
  }
  await panel.locator('#quick-site-block-photo').selectOption('remove');await panel.locator('[type=submit]').click();
  await page.locator('#inrcy-section-home-1 img').waitFor({state:'detached'});
  assert.equal(writes.length,3);assert.deepEqual(writes.at(-1).project.pages[0].sections[0].presentation.imageIds,[]);
  assert.equal(writes.at(-1).project.visuals.gallery.length,0);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

for (const engine of ['chromium','webkit']) test('generated site deletion verifies identity and a receipt before clearing only the active project in '+engine,{timeout:90000},async()=>{
 const active=modules()('lib/sites/generatedProject.ts').parseGeneratedSite(project({media:true}));
 const encoded=drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT),enrichmentComplete:true,
   result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:active}});
 const key='inrcy:site-preparation:v1:actor:'+ACCOUNT, quick=drafts.quickDraftKey(key);
 const foreign=['inrcy:site-preparation:v1:actor:other:quick-create:v2','inrcy:site-preparation:v1:other:'+ACCOUNT+':quick-create:v2',key+':transfer-guide',key+':wordpress'];
 const own=[quick,drafts.legacyQuickDraftKey(key),key+':site-preview:v1',key+':domain-selection:v1','inrcy.site-images.pending.v1:'+ACCOUNT+':'+active.id];
 const browser=await require('@playwright/test')[engine].launch({headless:true});
 const posts=[],calls=[],errors=[];
 let mode='blocked',release;
 try{
  const page=await browser.newPage({viewport:engine==='webkit'?{width:320,height:560}:{width:1400,height:840}});page.setDefaultTimeout(7500);
  page.on('pageerror',error=>errors.push(String(error)));
  await page.route('**/*',async route=>{
   const request=route.request(),pathname=new URL(request.url()).pathname;
   if(pathname.includes('/site-assets/'))return route.fulfill({contentType:'image/png',body:fs.readFileSync(choose('public/agent/terrasse-preview.png'))});
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   if(pathname==='/api/sites/delete'){
    calls.push(request.method());assert.equal(request.headers()['x-inrcy-account-id'],ACCOUNT);
    if(request.method()==='GET')return route.fulfill({json:{ok:true,accountId:ACCOUNT,version:REVISION,
      projectId:mode==='changed'?'different':mode==='lost'?null:active.id,
      allowed:!['blocked','lost'].includes(mode),reason:mode==='blocked'?'domain':mode==='lost'?'no_site':null,
      published:true,siteUrl:'https://demo.example.test/',operationId:null,nextEligibleAt:'2099-12-10T12:00:00Z'}});
    const body=request.postDataJSON();posts.push(body);
    if(posts.length===1)return route.fulfill({status:503,json:{ok:false,code:'SITE_DELETE_UNCONFIRMED'}});
    if(posts.length===2)return route.fulfill({json:{ok:true,accountId:ACCOUNT,deleted:true,projectId:body.projectId,operationId:'wrong'}});
    await new Promise(resolve=>{release=resolve;});
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,deleted:true,projectId:body.projectId,operationId:body.operationId}});
   }
   const data={'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal:null},'/api/sites/drafts':{draft:null},'/api/sites/media':{items:[],nextOffset:null}}[pathname];
   if(!data)return route.fulfill({status:503,json:{ok:false}});
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  await page.goto('https://studio.example.test/studio');
  await page.evaluate(({own,foreign,key,quick,encoded})=>{
   for(const name of own.concat(foreign))localStorage.setItem(name,encoded);
   localStorage.setItem(quick+':native',JSON.stringify({result:{project:{id:'another'}}}));
   localStorage.setItem(key+':create-brief:v1','{}');
  },{own,foreign,key,quick,encoded});
  await page.addStyleTag({content:'*{box-sizing:border-box}body{margin:0;background:#101b31;color:#eef4ff;font:14px/1.5 system-ui,sans-serif}main{height:100dvh}'+
   ['SiteQuickCreate','SiteDeleteDialog'].map(name=>fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8')).join('\n')});
  await page.addScriptTag({content:workspaceBundle().replace("storageKey:'studio'","storageKey:"+JSON.stringify(key)+",onDeleted:()=>{window.deleted=true}")});
  const trigger=page.locator('[data-delete-generated-site]'),dialog=page.getByRole('dialog'),alert=dialog.getByRole('alert');
  const retry=dialog.getByRole('button',{name:dictionary.connectionRetry}),check=dialog.getByRole('checkbox');
  await trigger.waitFor();assert.deepEqual(calls,[]);await trigger.click();
  await alert.waitFor();assert.equal(await alert.textContent(),dictionary.siteDeleteBlocked);
  assert.equal(await check.count(),0);mode='changed';await retry.click();
  await dialog.getByText(dictionary.siteDeleteChanged).waitFor();await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});assert.equal(posts.length,0);
  mode='ok';await trigger.click();await check.waitFor();
  assert.ok((await dialog.textContent()).includes(active.title));assert.ok((await dialog.textContent()).includes('2099'));
  assert.ok((await dialog.textContent()).includes(dictionary.siteDeleteWindow));assert.ok((await dialog.textContent()).includes(dictionary.siteDeleteLive));
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth),true);
  const confirm=dialog.getByRole('button',{name:dictionary.siteDeleteConfirm});
  assert.equal(await confirm.isDisabled(),true);await check.check();await confirm.click();
  await alert.waitFor();assert.equal(await alert.textContent(),dictionary.siteDeleteUnconfirmed);
  assert.equal(posts.length,1);assert.deepEqual(posts[0],{projectId:active.id,operationId:posts[0].operationId,version:REVISION,confirm:true});
  assert.match(posts[0].operationId,/^[\da-f-]{36}$/u);
  await retry.click();await check.waitFor();assert.equal(await check.isChecked(),false);await check.check();await confirm.click();
  await alert.waitFor();assert.equal(await alert.textContent(),dictionary.siteDeleteUnconfirmed);
  assert.deepEqual(posts[1],posts[0]);assert.equal(await page.evaluate(()=>Boolean(window.deleted)),false);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),quick),encoded);
  mode='lost';await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});await trigger.click();
  await check.waitFor();await check.check();await retry.evaluate(btn=>{btn.click();btn.click();});
  await dialog.getByText(dictionary.siteDeletePending).waitFor();await page.keyboard.press('Escape');assert.equal(await dialog.isVisible(),true);
  await page.evaluate(key=>localStorage.setItem(key+':create-brief:v1','{"new":true}'),key);
  assert.equal(posts.length,3);assert.deepEqual(posts[2],posts[0]);release();
  await page.waitForFunction(()=>window.deleted);
  assert.equal(await page.evaluate(()=>sessionStorage.length),0);
  assert.deepEqual(await page.evaluate(names=>names.filter(name=>localStorage.getItem(name)!==null),own),[]);
  assert.deepEqual(await page.evaluate(names=>names.filter(name=>localStorage.getItem(name)!==null),foreign),foreign);
  assert.equal(await page.evaluate(name=>localStorage.getItem(name),key+':create-brief:v1'),'{"new":true}');
  assert.ok(await page.evaluate(name=>localStorage.getItem(name),quick+':native'));
  assert.deepEqual(errors,[]);
 }finally{release?.();await browser.close();}
});
