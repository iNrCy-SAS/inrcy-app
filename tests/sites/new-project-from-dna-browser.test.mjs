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
   else if (includeEditor && /\/(SiteFullPreview|SiteLegalEditor|SiteEditFeedback)\.tsx$/u.test(target)) collect(target);
   else if (target.endsWith('/SiteCreateMedia.tsx') || target.endsWith('/SiteConstructionProgress.tsx') || target.endsWith('/SiteResultThumbnail.tsx')) collect(target);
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
 sources['next-intl'] = "module.exports = { useLocale: () => 'fr-FR', useTranslations: ns => (key, values) => ((ns==='dashboard.siteLegal'?dictionary.siteLegal?.[key]:dictionary[key]) || key).replace('{count}', values?.count ?? '') };";
 return `const sources=${JSON.stringify(sources)},aliases=${JSON.stringify(aliases)},cache={},dictionary=${JSON.stringify({...dictionary,siteLegal:JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteLegal})};
 function load(id){if(cache[id])return cache[id].exports;if(!sources[id])throw Error('Missing fixture module '+id);const m=cache[id]={exports:{}};new Function('module','exports','require','process','dictionary',sources[id])(m,m.exports,x=>load(aliases[id]?.[x]??x),{env:{NODE_ENV:'production'}},dictionary);return m.exports;}
 const react=load('react'),root=load('react-dom/client').createRoot(document.querySelector('main'));window.dialogs=[];window.addEventListener('inrcy:dialog-request',event=>dialogs.push(event.detail));
 ${progressOnly ? "window.showConstruction=props=>root.render(react.createElement(load('app/dashboard/sites/SiteConstructionProgress.tsx').default,props));" : `
 const fields={companyName:{value:'Exemple'},description:{value:'Atelier'},services:{value:[]},pages:{source:'answer',value:['home','services','contact']}};
 root.render(react.createElement(load(${JSON.stringify(entry)}).default,{accountId:${JSON.stringify(ACCOUNT)},enabled:true,active:true,storageKey:'studio',preparation:{dnaRevision:${JSON.stringify(REVISION)},questionnaire:{fields}},onAnswersChange:()=>{},onBusyChange:()=>{}}));`}`;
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
  await page.getByRole('button',{name:dictionary.quickGenerate}).click();
  await page.addStyleTag({content:fs.readFileSync(choose("app/dashboard/sites/SiteConstructionProgress.module.css"),"utf8")});
  const progress=page.locator('[data-site-construction]');await progress.getByRole('progressbar').waitFor();
  await geometry(progress);finishPlan();
  await progress.getByRole('alert').waitFor();await geometry(progress);
 }finally{finishPlan?.();await browser.close();}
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

test('existing imported site → compare formats, rebuild or extend → cancel keeps the verified snapshot', {timeout: 45000}, async () => {
 const p = project(); p.id = 'import-'+ 'a'.repeat(32);
 const facts = { title:p.title, tagline:p.tagline, language:p.language, contact:p.contact, pages:p.pages.map(({id,title,sections})=>({id,title,sections:sections.map(({title,body,items})=>({title,body,items}))})) };
 p.importSource = {version:1,accountId:ACCOUNT,projectId:p.id,sourceHash:'a'.repeat(64),factsHash:'b'.repeat(64),signature:'c'.repeat(64),approvedAt:'2026-01-01T10:00:00Z',facts};
 const initial = {...drafts.emptySiteQuickDraft(ACCOUNT),result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:p},enrichmentComplete:true};
 const key = drafts.quickDraftKey('studio'), encoded = drafts.encodeSiteQuickDraft(initial);
 assert.ok(JSON.parse(encoded).result.project.importSource);
 const browser = await require('@playwright/test').chromium.launch({headless:true});
 try {
  const page=await browser.newPage(); page.setDefaultTimeout(5000);
  const errors=[],writes=[],unexpected=[]; let saved=null;
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*', async route=>{
   const {pathname}=new URL(route.request().url()), method=route.request().method();
   if (pathname==='/studio') return route.fulfill({contentType:'text/html',body:'<main></main>'});
   const asset=designAsset(route,pathname);if(asset)return asset;
   let data;
   if (method==='POST' && pathname==='/api/sites/drafts') {
    const body=route.request().postDataJSON();writes.push(body);
    saved={...body,id:ACCOUNT,version:1,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z'}; data={draft:saved};
   } else if (method==='GET' && pathname==='/api/sites/drafts') data={draft:saved};
   else if (method==='GET' && pathname==='/api/sites/direct') data={site:null,publication:null};
   else if (method==='GET' && pathname==='/api/sites/direct/domains') data={launch:null,launchAllowed:true};
   else if (method==='GET' && pathname==='/api/sites/generation-journal') data={journal:null};
   else { unexpected.push([method,pathname]);return route.abort(); }
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  const bundle=workspaceBundle();
  await page.goto('https://studio.example.test/studio');
  await page.evaluate(([key,encoded])=>localStorage.setItem(key,encoded),[key,encoded]);
  await page.addScriptTag({content:bundle});
  const button=page.getByRole('button',{name:dictionary.newProjectFromDna,exact:true});
  await button.click();
  await page.getByRole('radio',{name:dictionary.createRebuildMode}).check();
  await page.locator('[data-site-direction-picker]').waitFor();
  assert.equal(await page.getByRole('button',{name:dictionary.createRevisionApply}).isDisabled(),true);
  await page.getByRole('button',{name:'4 pages',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:dictionary.createRevisionApply}).isEnabled(),true);
  await page.setViewportSize({width:390,height:844});
  await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/SiteQuickCreate.module.css'),'utf8')});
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
   const ui=await picker.evaluate(node=>{
    const labels=[...node.querySelectorAll('label')], bounds=labels.map(label=>label.getBoundingClientRect());
    const form=node.closest('.revisionPanel'),field=form.querySelector('textarea');
    return {columns:new Set(bounds.map(b=>Math.round(b.x))).size,minCardHeight:Math.min(...bounds.map(b=>b.height)),
     hintSize:parseFloat(getComputedStyle(labels[0].querySelector('small')).fontSize),
     overflow:document.documentElement.scrollWidth>innerWidth+1,
     overlap:field.getBoundingClientRect().bottom>form.getBoundingClientRect().bottom+1};
   });
   assert.equal(ui.overflow,false);assert.equal(ui.overlap,false,'instructions extend into the following panel at '+width);
   assert.ok(ui.minCardHeight>=44&&ui.hintSize>=12);
   if(width<=390)assert.equal(ui.columns,1);
  }
  assert.ok(await page.getByRole('radio',{name:dictionary.generationStyleAuthentic,exact:true}).isChecked());
  await page.getByRole('radio',{name:dictionary.generationStyleLuxury,exact:true}).check();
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
  await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/SiteConstructionProgress.module.css'),'utf8')});
  await page.addScriptTag({content:workspaceBundle()});await page.getByRole('button',{name:dictionary.importMediaTitle,exact:true}).click();
  await page.locator('select').nth(2).selectOption('1');await page.getByRole('button',{name:dictionary.importMediaApply}).click();
  await page.locator('[data-site-construction] [aria-valuenow="83"]').waitFor();
  assert.equal(await page.getByText(dictionary.constructionSaved+' · 100%',{exact:true}).count(),0);
  confirmSave();
  await page.getByRole('button',{name:dictionary.importMediaTitle,exact:true}).waitFor();
  assert.ok(await page.getByText(dictionary.constructionSaved+' · 100%',{exact:true}).isVisible());
  assert.equal(writes.length,1);const saved=writes[0].project;
  assert.equal(saved.id,p.id);assert.deepEqual(saved.pages,p.pages);assert.deepEqual(saved.contact,p.contact);
  assert.deepEqual([saved.visuals.hero,...saved.visuals.gallery].map(x=>x.alt),['Pendule','Équipe','Capture']);
  await page.getByRole('button',{name:dictionary.newProjectFromDna}).click();
  assert.equal(await page.getByRole('button',{name:'8 pages',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(writes.length,1);
 }finally{await browser.close();}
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
    }
   }
   assert.deepEqual(unexpected,[]);await page.close();
  }
 }finally{await browser.close();}
});
test('the fresh creator exposes exactly the three prices and gates generation while the eight-page option is unowned',async()=>{
 const browser=await require('@playwright/test').chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const mediaRequests=[];
  await page.route('**/*',route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   const asset=designAsset(route,pathname);if(asset)return asset;
   if(pathname==='/api/sites/media')mediaRequests.push([route.request().method(),new URL(route.request().url()).search]);
   const data={'/api/sites/direct':{site:null,publication:null},'/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/drafts':{draft:null},'/api/sites/generation-journal':{journal:null},'/api/sites/media':{items:[],nextOffset:null}}[pathname];
   if(!data)throw Error('Unexpected request '+pathname);
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  await page.goto('https://studio.example.test/studio');
  await page.addScriptTag({content:workspaceBundle()});
  const generate=page.getByRole('button',{name:dictionary.quickGenerate});
  await page.waitForFunction(()=>document.querySelector('[data-site-page-picker]')&&!document.querySelector('footer button:last-child')?.disabled);
  assert.equal(await generate.isEnabled(),true);
  for(const size of [6,8]){await page.getByRole('button',{name:size+' pages',exact:true}).click();assert.equal(await generate.isDisabled(),true);}
  await page.getByRole('button',{name:'4 pages',exact:true}).click();assert.equal(await generate.isEnabled(),true);
  assert.deepEqual(mediaRequests,[],'no fresh creation should even list the library without an explicit request');
  await page.getByRole('button',{name:dictionary.imagesLibrary,exact:true}).click();
  await page.getByText(dictionary.imagesLibraryEmpty,{exact:true}).waitFor();
  assert.deepEqual(mediaRequests,[['GET','?offset=0']]);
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
