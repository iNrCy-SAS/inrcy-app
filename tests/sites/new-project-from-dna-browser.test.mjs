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
   if (target.endsWith('.tsx')) sources[target] = blank;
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
 const current={...previous,title:'Nouveau projet de démonstration'};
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
 let finishPlan;
 try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);
  const planGate=new Promise(resolve=>{finishPlan=resolve;});
  await page.route('**/*',async route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   if(pathname.startsWith('/sites/design/'))return route.fulfill({contentType:'image/webp',body:fs.readFileSync(choose('public'+pathname))});
   if(pathname==='/api/sites/creation-plan'){await planGate;return route.fulfill({status:503,json:{ok:false}});}
   const data={'/api/sites/direct':{site,publication},'/api/sites/direct/verify':{publicVerified:true,siteId,publicationId:id,projectHash:hash,version:1,manifestHash:publication.manifestHash,baseUrl:url},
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
  await ready.getByRole('button',{name:dictionary.generationBrief}).click();
  await page.getByRole('button',{name:dictionary.quickGenerate}).click();
  const progress=page.locator('.progress');await progress.getByRole('progressbar').waitFor();
  await geometry(progress);finishPlan();
  await progress.getByRole('alert').waitFor();await geometry(progress);
 }finally{finishPlan?.();await browser.close();}
});
test('imported preview → confirm → three-page form → reload offers the saved copy by choice', {timeout: 45000}, async () => {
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
  await button.click().catch(error=>{throw new Error(JSON.stringify(errors),{cause:error});}); await page.waitForFunction(()=>window.dialogs.length===1);
  assert.equal(await page.evaluate(()=>dialogs[0].options.message),dictionary.newProjectFromDnaConfirm);
  await page.evaluate(()=>dialogs[0].resolve(false)); await button.click();
  await page.waitForFunction(()=>window.dialogs.length===2); assert.equal(writes.length,0);
  await page.evaluate(()=>dialogs[1].resolve(true));
  await page.locator('[data-site-page-picker]').waitFor().catch(async error=>{throw new Error(JSON.stringify({errors,unexpected,writes:writes.length,ui:await page.locator('main').innerText()}),{cause:error});});
  assert.equal(writes.length,1); assert.deepEqual(writes[0].project,JSON.parse(encoded).result.project);
  assert.equal(await page.getByRole('button',{name:'3 pages',exact:true}).getAttribute('aria-pressed'),'true');
  await page.setViewportSize({width:390,height:844});
  await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/SiteQuickCreate.module.css'),'utf8')});
  const picker=page.locator('[data-site-direction-picker]');
  assert.ok(await picker.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  const layouts=await picker.locator('label .compositionSample').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).backgroundImage));
  assert.equal(await picker.getByRole('radio').count(),3);
  assert.equal(new Set(layouts).size,3);
  assert.ok(await page.getByRole('radio',{name:dictionary.generationStyleAuthentic,exact:true}).isChecked());
  await page.getByRole('radio',{name:dictionary.generationStyleLuxury,exact:true}).check();
  await page.reload();await page.addScriptTag({content:bundle});await page.locator('[data-site-draft-recovery]').waitFor();
  assert.equal(await page.locator('[data-site-page-picker]').isVisible(),true);assert.equal(await button.count(),0);
  assert.ok(await page.getByRole('radio',{name:dictionary.generationStyleLuxury,exact:true}).isChecked());
  await page.getByRole('button',{name:dictionary.draftRecoveryKeepLocal}).click();
  await page.getByRole('button',{name:'8 pages',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'8 pages',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(writes.length,1);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});

test('a stale tab never restores its old preview over another tab on cancel, verification or checkpoint', {timeout: 60000}, async () => {
 const browser = await require('@playwright/test').chromium.launch({headless:true});
 try {
  const context = await browser.newContext(), tabA = await context.newPage(), tabB = await context.newPage();
  const key = drafts.quickDraftKey('studio'), bundle = workspaceBundle();
  const original = drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT),result:{
   ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:project()},enrichmentComplete:true});
  const edited = drafts.encodeSiteQuickDraft({...JSON.parse(original), instructions:'Texte sauvegardé dans B'});
  const restarted = drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT,['home','services','contact']),startedFromDna:true});
  const writeB = bytes => tabB.evaluate(([key,bytes])=>localStorage.setItem(key,bytes), [key,bytes]);
  const readB = () => tabB.evaluate(key=>localStorage.getItem(key),key);
  let arm = '', arrived, release, gate, posts = 0, rejectGet = false;
  const unexpected = [];
  await context.route('**/*',async route=>{
   const {pathname} = new URL(route.request().url()), method = route.request().method();
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   let data;
   if(method==='POST' && pathname==='/api/sites/drafts'){
    posts++; if(arm==='checkpoint'){arrived();await gate;}
    const body=route.request().postDataJSON(); data={draft:{...body,id:ACCOUNT,version:1,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z'}};
   }else if(method==='GET' && pathname==='/api/sites/generation-journal'){
    if(arm==='get'){arrived();await gate;} if(rejectGet) unexpected.push('Unexpected journal read');
    data={journal:null};
   }else if(method==='GET' && pathname==='/api/sites/drafts')data={draft:null};
   else if(method==='GET' && pathname==='/api/sites/direct')data={site:null,publication:null};
   else if(method==='GET' && pathname==='/api/sites/direct/domains')data={launch:null,launchAllowed:true};
   else if(isLibraryShortlist(route.request()))data={items:[],nextOffset:null};
   else{unexpected.push([method,pathname]);return route.abort();}
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
  });
  await tabB.goto('https://studio.example.test/studio');
  for(const when of ['before','cancel','after-cancel','confirmation','get','checkpoint','restarted']){
   const changed = when==='restarted'?restarted:edited;
   arm=''; rejectGet=false; posts=0; await writeB(original);
   await tabA.goto('https://studio.example.test/studio');
   await tabA.addScriptTag({content:bundle});
   const button=tabA.getByRole('button',{name:dictionary.newProjectFromDna,exact:true});
   await tabA.waitForFunction(label=>[...document.querySelectorAll('button')].some(b=>b.textContent===label&&!b.disabled),dictionary.newProjectFromDna);
   const beforeClick=when==='before'||when==='restarted';
   rejectGet=beforeClick||when==='cancel'||when==='after-cancel'||when==='confirmation';
   if(beforeClick)await writeB(changed);
   await button.click();
   if(!beforeClick){
    await tabA.waitForFunction(()=>dialogs.length===1);
    if(when==='cancel'||when==='confirmation')await writeB(changed);
    arm=when; const hit=new Promise(resolve=>{arrived=resolve;});gate=new Promise(resolve=>{release=resolve;});
    await tabA.evaluate(confirm=>dialogs[0].resolve(confirm),when!=='cancel' && when!=='after-cancel');
    if(when==='after-cancel'){
     await tabA.getByRole('button',{name:dictionary.generationBrief}).click();
     await writeB(changed);
     await tabA.getByRole('button',{name:'8 pages',exact:true}).click();
    }
    if(when==='get'||when==='checkpoint'){await hit;await writeB(changed);release();}
   }
   const conflict=tabA.locator('[data-site-draft-conflict]');
   await conflict.getByRole('alert').waitFor();
   assert.equal(await conflict.getByRole('alert').textContent(),dictionary.workspaceErrorChanged);
   assert.equal(await readB(),changed,when);
   assert.equal(posts,when==='checkpoint'?1:0,when);
   const panel=tabA.locator('[data-site-quick-create]');
   assert.equal(await panel.locator('textarea,input,select,fieldset').count(),0);
   assert.deepEqual(await panel.getByRole('button').allTextContents(),[dictionary.creationConfirm]);
   assert.equal(await readB(),changed,when);
   // The only available action reloads the durable copy. Edits can then resume from B's version.
   rejectGet=false;arm='';
   await Promise.all([tabA.waitForNavigation(),conflict.getByRole('button',{name:dictionary.creationConfirm}).click()]);
   await tabA.addScriptTag({content:bundle});
   if(when!=='restarted') await tabA.getByRole('button',{name:dictionary.generationBrief}).click();
   const instructions=tabA.locator('textarea');
   assert.equal(await instructions.inputValue(),JSON.parse(changed).instructions,when);
   await tabA.getByRole('button',{name:'8 pages',exact:true}).click();
   const resumed=JSON.parse(await readB());
   assert.equal(resumed.instructions,JSON.parse(changed).instructions);
   assert.equal(resumed.pageCount,8);
  }
  assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
