import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNT, choose, require, ts } from './page-selection.fixture.mjs';

const words = JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'), 'utf8')).siteWorkspace;
const { chromium, webkit } = require('@playwright/test');
const styles = ['SiteConnections','WordPressManagement','SiteEditFeedback'].map(name =>
  fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8')).join('\n');
const site = { id:'connection', version:1, status:'connected', siteName:'Atelier local', siteUrl:'https://atelier.example',
  connectedAs:'atelier', checkedAt:'2026-12-01T10:00:00Z', capabilities:{readPages:true,editPages:true}, totals:{pages:1,posts:1,media:0} };
const field = value => ({raw:value,rendered:value,rawTruncated:false});
const doc = {id:12,kind:'pages',status:'publish',siteUrl:site.siteUrl,editor:{kind:'classic'},editableFields:['title','excerpt','content'],
  revision:'1'.repeat(64),title:field('Accueil'),excerpt:field(''),content:field('<p>Nos prestations</p>')};
const proposal = {id:'change',version:1,baseRevision:doc.revision,status:'proposed',kind:'pages',contentId:12,changedFields:['title'],before:{title:'Accueil'},
  patch:{title:'Bienvenue'},requiresPublishedConfirmation:true,summary:'Titre d’accueil',createdAt:'2026-12-01T10:00:00Z'};
const bundle = {};
for (const [name, file] of [['react','react.production.js'], ['react/jsx-runtime','react-jsx-runtime.production.js'], ['react-dom','react-dom.production.js'], ['react-dom/client','react-dom-client.production.js'], ['scheduler','scheduler.production.js']]) {
  const pkg = name.split('/')[0];
  bundle[name] = fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')), 'cjs', file), 'utf8');
}
for (const file of ['app/dashboard/sites/WordPressConnectionPanel.tsx','app/dashboard/sites/WordPressManagement.tsx','app/dashboard/sites/SiteEditFeedback.tsx',
  'app/dashboard/sites/siteConnectionClient.ts','app/dashboard/sites/sitePreview.ts','lib/sites/wordpressImprovementCapabilities.ts','lib/inrcyDialog.ts','app/dashboard/_components/HelpModal.tsx']) {
  bundle[path.parse(file).name] = ts.transpileModule(fs.readFileSync(choose(file),'utf8'),{fileName:file,compilerOptions:{
    jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
}
const code = `const sources=${JSON.stringify(bundle)}, words=${JSON.stringify(words)}, cache={};
function load(key){
  if(key==='next-intl') return {useLocale:()=> 'fr-FR',useTranslations:()=> (k,values={})=>Object.entries(values).reduce((text,[key,value])=>text.replace('{'+key+'}',String(value)),words[k]??k)};
  if(key.endsWith('.css')) return {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};
  if(key.endsWith('DashboardAssistantTrigger')) return ()=>null;
  if(key.endsWith('useInrAssistantLocalInterface')) return {useInrAssistantLocalInterface(){}};
  if(key.startsWith('.') || key.startsWith('@/')) key=key.split('/').pop();
  if(cache[key]) return cache[key].exports;
  if(!sources[key]) throw Error('Unexpected dependency '+key);
  const rec=cache[key]={exports:{}};new Function('module','exports','require','process',sources[key])(rec,rec.exports,load,{env:{NODE_ENV:'production'}});return rec.exports;
}
window.dialogs=[];addEventListener('inrcy:dialog-request',event=>dialogs.push(event.detail));
const React=load('react'),root=load('react-dom/client').createRoot(document.querySelector('main'));
window.refreshCount=0; const interaction=value=>{window.connectionInteraction=value;},refresh=()=>{window.refreshCount++};
window.setQuota=aiEdits=>root.render(React.createElement(load('WordPressConnectionPanel').default,{accountId:${JSON.stringify(ACCOUNT)},aiEdits,onAiEditsRefresh:refresh,onInteractionChange:interaction}));
window.setQuota(window.initialQuota);`;

async function openFixture(browser, initial, response, quota = {limit:50,remaining:50,nextEligibleAt:null}) {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const requests = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.href === 'https://app.example/') return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}main{box-sizing:border-box;height:95dvh;padding:12px}'+styles+'</style><main></main>'});
    if (url.pathname === '/sites/wordpress-logo-white.svg') return route.fulfill({ contentType:'image/svg+xml', body:fs.readFileSync(choose('public/sites/wordpress-logo-white.svg')) });
    assert.equal(url.origin,'https://app.example'); assert.equal(req.headers()['x-inrcy-account-id'],ACCOUNT);
    const entry = {method:req.method(),path:url.pathname,query:url.searchParams,body:req.postDataJSON()};
    requests.push(entry);
    const reply = await response(entry, route, requests);
    if (reply === false) return;
    const payload = reply ?? (url.pathname === '/api/sites/wordpress' && req.method() === 'GET'
      ? {ok:true,accountId:ACCOUNT,connection:initial,persistence:{ready:true}}
      : url.pathname.endsWith('/content') ? {ok:true,accountId:ACCOUNT,kind:'pages',page:1,perPage:Number(entry.query.get("perPage"))||6,totalPages:1,
        items:[{id:12,title:'Accueil',slug:'accueil',status:'publish',modifiedAt:'2026-12-01T10:00:00Z'}]}
      : url.pathname.endsWith('/pages/12') ? {ok:true,accountId:ACCOUNT,document:doc}
      : url.pathname.endsWith('/proposals') ? {ok:true,accountId:ACCOUNT,change:proposal} : null);
    assert.ok(payload,req.method()+' '+url.pathname);
    return route.fulfill({status:payload.ok?200:payload.code==='SITE_AI_EDITS_EXHAUSTED'?429:409,contentType:'application/json',body:JSON.stringify(payload)});
  });
  await page.goto('https://app.example/'); await page.evaluate(value=>{window.initialQuota=value},quota); await page.addScriptTag({content:code});
  return {page,requests,errors};
}

export { ACCOUNT, chromium, webkit, words, site, doc, field, proposal, openFixture };
