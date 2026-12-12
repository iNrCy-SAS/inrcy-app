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
function isLibraryShortlist(request) {
 const url = new URL(request.url());
 return request.method() === 'GET' && url.pathname === '/api/sites/media' && url.search === '?selection=photos'
  && request.headers()['x-inrcy-account-id'] === ACCOUNT;
}

// Bundle the real workspace, parsers, recovery clients and dialog event. Unused sibling panels are inert.
function workspaceBundle() {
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
   if (target.endsWith('/SitePageSubscription.tsx')) sources[target] = 'module.exports = ({onAccessChange}) => {require("react").useEffect(()=>{onAccessChange(window.pageAccess??4);},[onAccessChange]);return null;};';
   else if (target.endsWith('/SiteCreateMedia.tsx')) collect(target);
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
 sources['next-intl'] = "module.exports = { useLocale: () => 'fr-FR', useTranslations: () => (key, values) => (dictionary[key] || key).replace('{count}', values?.count ?? '') };";
 return `const sources=${JSON.stringify(sources)},aliases=${JSON.stringify(aliases)},cache={},dictionary=${JSON.stringify(dictionary)};
 function load(id){if(cache[id])return cache[id].exports;if(!sources[id])throw Error('Missing fixture module '+id);const m=cache[id]={exports:{}};new Function('module','exports','require','process','dictionary',sources[id])(m,m.exports,x=>load(aliases[id]?.[x]??x),{env:{NODE_ENV:'production'}},dictionary);return m.exports;}
 const react=load('react'),root=load('react-dom/client').createRoot(document.querySelector('main'));window.dialogs=[];window.addEventListener('inrcy:dialog-request',event=>dialogs.push(event.detail));
 const fields={companyName:{value:'Exemple'},description:{value:'Atelier'},services:{value:[]},pages:{source:'answer',value:['home','services','contact']}};
 root.render(react.createElement(load(${JSON.stringify(entry)}).default,{accountId:${JSON.stringify(ACCOUNT)},enabled:true,active:true,storageKey:'studio',preparation:{dnaRevision:${JSON.stringify(REVISION)},questionnaire:{fields}},onAnswersChange:()=>{},onBusyChange:()=>{}}));`;
}
test('the recovered dashboard title and generation feedback stay separate at desktop, mobile and 200% zoom', {timeout:45000}, async()=>{
 const previous=modules()('lib/sites/generatedProject.ts').parseGeneratedSite(project());
 const current={...previous,id:'older-device-draft',title:'Nouveau projet de démonstration'};
 const hash=createHash('sha256').update(JSON.stringify(previous)).digest('hex');
 const siteId='10000000-0000-4000-8000-000000000001',id='20000000-0000-4000-8000-000000000002';
 const url='https://s-native-001.inrcy.fr/direct/sites/'+siteId+'/current/';
 const publication={id,siteId,idempotencyKey:'50000000-0000-4000-8000-000000000005',projectHash:hash,expectedVersion:0,version:1,
  status:'applied',phase:'applied',manifestHash:'a'.repeat(64),technicalUrl:url,baseUrl:url,indexable:false,projectSnapshot:previous,
  pages:previous.pages.map(page=>({key:page.id,path:page.id==='home'?'index.html':page.id+'/index.html',url:url+(page.id==='home'?'':page.id+'/')}))};
 const site={id:siteId,accountId:ACCOUNT,provider:'ovh_static',hostId:'ovh-static-001',version:1,publicationId:id,technicalUrl:url,state:'ready',publicDomain:null,publicUrl:null,domainState:'unconfigured'};
 const encoded=drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT),enrichmentComplete:true,
  result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:current}});
 const browser=await require('@playwright/test').chromium.launch({headless:true});
 let finishPlan,published=true;
 try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);
  const planGate=new Promise(resolve=>{finishPlan=resolve;});
  await page.route('**/*',async route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   if(pathname.startsWith('/sites/design/'))return route.fulfill({contentType:'image/webp',body:fs.readFileSync(choose('public'+pathname))});
   if(pathname==='/api/sites/creation-plan'){await planGate;return route.fulfill({status:503,json:{ok:false}});}
   const data={'/api/sites/direct':published?{site,publication}:{site:null,publication:null},'/api/sites/direct/verify':{publicVerified:true,siteId,publicationId:id,projectHash:hash,version:1,manifestHash:publication.manifestHash,baseUrl:url},
    '/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal:null},'/api/sites/drafts':{draft:null},'/api/sites/media':{items:[],nextOffset:null}}[pathname];
   assert.ok(data,pathname);return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  await page.goto('https://studio.example.test/studio');
  await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[drafts.quickDraftKey('studio'),encoded]);
  await page.addStyleTag({content:'html,body{margin:0;background:#101b31;font:14px/1.5 system-ui,sans-serif}main{height:var(--panel-height);max-width:100%}'+fs.readFileSync(choose('app/dashboard/sites/SiteQuickCreate.module.css'),'utf8')});
  await page.addScriptTag({content:workspaceBundle()});
  const geometry=async (panel,capture=false)=>{
   for(const [width,height,zoom] of [[1280,720,1],[1440,900,1],[390,844,1],[650,520,2]]){
    await page.setViewportSize({width,height});
    await page.evaluate(({height,zoom})=>{document.body.style.zoom=zoom;document.documentElement.style.setProperty('--panel-height',Math.floor((height-110)/zoom)+'px');},{height,zoom});
    const report=await panel.evaluate(el=>{
     const children=[...el.children].filter(child=>child.getClientRects().length);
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
  const ready=page.locator('[data-publication-state="recovered"]');await ready.waitFor();
  assert.equal(await ready.getByRole('heading').textContent(),dictionary.quickRecoveredTitle);
  assert.equal(await ready.locator(':scope > [aria-hidden=true]').count(),0);
  await page.getByRole('button',{name:dictionary.draftRecoveryKeepLocal}).click();
  await geometry(ready,true);
  await ready.getByRole('button',{name:dictionary.quickOpenPublishedSite}).click();
  const adopted=page.locator('[data-publication-state="matched"]');await adopted.waitFor();
  assert.equal(await adopted.getByText(previous.title,{exact:true}).isVisible(),true);
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).result.project.id,drafts.quickDraftKey('studio')),previous.id);
  published=false; await page.evaluate(()=>localStorage.clear()); await page.reload();
  await page.addStyleTag({content:fs.readFileSync(choose("app/dashboard/sites/SiteQuickCreate.module.css"),"utf8")});
  await page.addScriptTag({content:workspaceBundle()});
  await page.getByRole('button',{name:dictionary.quickGenerate}).click();
  const progress=page.locator('.progress');await progress.getByRole('progressbar').waitFor();
  await geometry(progress);finishPlan();
  await progress.getByRole('alert').waitFor();await geometry(progress);
 }finally{finishPlan?.();await browser.close();}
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
   if (/^\/sites\/design\/(luxury|dynamic|authentic)\.webp$/u.test(pathname)) return route.fulfill({contentType:'image/webp',body:fs.readFileSync(choose('public'+pathname))});
   let data;
   if (method==='POST' && pathname==='/api/sites/drafts') {
    const body=route.request().postDataJSON();writes.push(body);
    saved={...body,id:ACCOUNT,version:1,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z'}; data={draft:saved};
   } else if (method==='GET' && pathname==='/api/sites/drafts') data={draft:saved};
   else if (method==='GET' && pathname==='/api/sites/direct') data={site:null,publication:null};
   else if (method==='GET' && pathname==='/api/sites/direct/domains') data={launch:null,launchAllowed:true};
   else if (method==='GET' && pathname==='/api/sites/generation-journal') data={journal:null};
   else if (isLibraryShortlist(route.request())) data={items:[],nextOffset:null};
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
  assert.equal(await dynamic.evaluate(el=>document.getElementById(el.getAttribute('aria-describedby'))?.textContent),dictionary.createThemeDescriptionDynamic);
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
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(5000);
  await page.route('**/*',route=>{
   const url=new URL(route.request().url()),method=route.request().method();
   if(url.pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   if(!url.pathname.startsWith('/api/'))return route.abort();
   let data;
   if(method==='POST'&&url.pathname==='/api/sites/drafts'){
    const body=route.request().postDataJSON();writes.push(body);
    data={draft:{...body,id:ACCOUNT,version:1,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z'}};
   }else data={'/api/sites/drafts':{draft:null},'/api/sites/generation-journal':{journal:null},'/api/sites/direct':{site:null,publication:null},
    '/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/creation/logo':{logo:null},'/api/sites/media':{items:[],nextOffset:null}}[url.pathname];
   if(!data)throw Error(method+' '+url.pathname);
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  const key=drafts.quickDraftKey('studio');await page.goto('https://studio.example.test/studio');
  await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[key,drafts.encodeSiteQuickDraft(base)]);
  await page.addScriptTag({content:workspaceBundle()});await page.getByRole('button',{name:dictionary.importMediaTitle,exact:true}).click();
  await page.locator('select').nth(2).selectOption('1');await page.getByRole('button',{name:dictionary.importMediaApply}).click();
  await page.getByRole('button',{name:dictionary.importMediaTitle,exact:true}).waitFor();
  assert.equal(writes.length,1);const saved=writes[0].project;
  assert.equal(saved.id,p.id);assert.deepEqual(saved.pages,p.pages);assert.deepEqual(saved.contact,p.contact);
  assert.deepEqual([saved.visuals.hero,...saved.visuals.gallery].map(x=>x.alt),['Pendule','Équipe','Capture']);
  await page.getByRole('button',{name:dictionary.newProjectFromDna}).click();
  assert.equal(await page.getByRole('button',{name:'8 pages',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(writes.length,1);
 }finally{await browser.close();}
});

test('the fresh creator exposes exactly the three prices and gates generation while the eight-page option is unowned',async()=>{
 const browser=await require('@playwright/test').chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.route('**/*',route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   if(pathname.startsWith('/sites/design/')) return route.fulfill({contentType:'image/webp',body:fs.readFileSync(choose('public'+pathname))});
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
 }finally{await browser.close();}
});
