import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNT, choose, require, ts } from './page-selection.fixture.mjs';

const words = {...JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).hero,...JSON.parse(fs.readFileSync(choose('messages/fr-FR/settings.json'),'utf8')),...JSON.parse(fs.readFileSync(choose('messages/fr-FR/booster.json'),'utf8')),...JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'), 'utf8')).siteWorkspace};
const { chromium, webkit } = require('@playwright/test');
const styleFiles = ['sites','SiteConnections','WordPressManagement','WordPressSiteOverview','WordPressCompanionSetup','WordPressDictation','WordPressSeo','wordPressSeoOptimization','WordPressRankMath','WordPressDesign','SiteEditFeedback'].map(name=>'app/dashboard/sites/'+name+'.module.css')
  .concat(['app/dashboard/sites/SiteWorkspaceLoading.module.css','app/dashboard/_components/DashboardAssistantTrigger.module.css','app/dashboard/_components/VideoCreditRecharge.module.css','app/dashboard/_components/HelpModal.module.css','app/dashboard/_components/HelpModalNativeLayer.module.css']);
const styleModules = Object.fromEntries(styleFiles.map(filename=>{
  const sheet=require('lightningcss').transform({filename,code:fs.readFileSync(choose(filename)),cssModules:true});
  return [path.basename(filename),{css:sheet.code.toString(),classes:Object.fromEntries(Object.entries(sheet.exports).map(([key,value])=>[key,value.name]))}];
}));
const styles = Object.values(styleModules).map(sheet=>sheet.css).join('\n');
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
for (const file of ['app/dashboard/sites/SitesClient.tsx','app/dashboard/sites/SiteWorkspaceMark.tsx','app/dashboard/sites/sitePreparation.ts',
  'app/dashboard/sites/WordPressSiteOverview.tsx','app/dashboard/sites/wordPressSitePlan.ts','lib/sites/wordpressSiteOverview.ts','app/dashboard/sites/WordPressSpacing.tsx',
  'lib/sites/wordpressWidgetStyle.ts','lib/sites/wordpressAppearanceIntent.ts',
  'app/dashboard/sites/SiteWorkspaceLoading.tsx',
  'app/dashboard/sites/SiteEditorControls.tsx','app/dashboard/sites/siteEditorHost.ts',
  'app/dashboard/sites/WordPressWidgetList.tsx',
  'app/dashboard/_components/VideoCreditRecharge.tsx','lib/boutique/videoCreditPacks.ts','lib/boutique/imageCreditPacks.ts',
  'app/dashboard/_components/DashboardWorkspaceHeader.tsx','app/dashboard/_components/DashboardAssistantTrigger.tsx','app/dashboard/_components/BusinessDnaIcon.tsx',
  'app/dashboard/sites/WordPressConnectionPanel.tsx','app/dashboard/sites/WordPressManagement.tsx','app/dashboard/sites/WordPressNewPage.tsx','app/dashboard/sites/WordPressCanvas.tsx','app/dashboard/sites/WordPressDictation.tsx','app/dashboard/sites/WordPressSeo.tsx','app/dashboard/sites/SiteEditFeedback.tsx',
  'app/dashboard/sites/WordPressSeoOptimization.tsx','app/dashboard/sites/wordPressSeoOptimizationCopy.ts','app/dashboard/sites/wordPressSeoSnippet.ts','lib/sites/wordpressRankMathTargets.ts',
  'app/dashboard/sites/wordPressText.ts','app/dashboard/sites/wordPressReads.ts','app/dashboard/sites/wordPressListSummaries.ts','app/dashboard/sites/wordPressSeoScores.ts','app/dashboard/sites/wordPressSeoCopy.ts','app/dashboard/sites/wordPressSeoQuality.ts','app/dashboard/sites/wordPressElementorCopy.ts','lib/sites/siteCreditPricing.ts',
  'app/dashboard/sites/WordPressRankMath.tsx','app/dashboard/sites/wordPressRankMathCopy.ts','app/dashboard/sites/WordPressDesign.tsx','app/dashboard/sites/wordPressDesignCopy.ts','lib/sites/wordpressDesign.ts','app/dashboard/sites/WordPressCompanionSetup.tsx',
  'app/dashboard/sites/siteConnectionClient.ts','app/dashboard/sites/siteReadDeadline.ts','app/dashboard/sites/sitePreview.ts','lib/sites/seoPageQuality.ts','lib/sites/wordpressBlocks.ts','lib/sites/wordpressPreviewText.ts','lib/sites/wordpressImprovementCapabilities.ts','lib/sites/wordpressElementorAiCapabilities.ts','lib/inrcyDialog.ts','lib/textSegmentation.ts','app/dashboard/_components/HelpModal.tsx']) {
  bundle[path.parse(file).name] = ts.transpileModule(fs.readFileSync(choose(file),'utf8'),{fileName:file,compilerOptions:{
    jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
}
const code = `const sources=${JSON.stringify(bundle)}, words=${JSON.stringify(words)}, cssModules=${JSON.stringify(styleModules)}, cache={};
function load(key){
  if(key==='next-intl') return {useLocale:()=> 'fr-FR',useTranslations:()=> (k,values={})=>Object.entries(values).reduce((text,[key,value])=>text.replace('{'+key+'}',String(value)),words[k]??k)};
  if(key.endsWith('.css')) return {__esModule:true,default:cssModules[key.split('/').pop()]?.classes??new Proxy({},{get:(_,key)=>String(key)})};
  if(key==='next/image') return 'img';
  if(key.endsWith('PersonalizationOverlay')) return ({onClose,startSection})=>load('react').createElement('button',{onClick:onClose},startSection);
  if(key==='next/navigation') return {useRouter:()=>({push(){},replace(){}})};
  if(key.endsWith('DashboardAssistantProvider')) return {useDashboardAssistant:()=>({assistantLabel:'Assistant'})};
  if(key.endsWith('DashboardViewerAccessProvider')) return {useDashboardViewerAccess:()=>({actorUserId:'${ACCOUNT}',activeAccountId:'${ACCOUNT}',paidActionsLocked:false})};
  if(key.endsWith('DashboardEditionProvider')) return {useDashboardEdition:()=> 'premium'};
  if(key.endsWith('dashboardEdition')) return {hasPremiumDashboardAccess:()=>true};
  if(key.endsWith('useUnsavedExitGuard')) return {useUnsavedExitGuard:()=>({confirmExit:async()=>true})};
  if(key.endsWith('DashboardAssistantScreenContext')) return {useInrAssistantScreen(){}};
  if(key.endsWith('SiteCreationWorkspace') || key.endsWith('SiteWorkspaceOverview')) return ()=>null;
  if(key.endsWith('useInrAssistantLocalInterface')) return {useInrAssistantLocalInterface(){}};
  if(key.endsWith('useInrAssistantRefresh')) return {useInrAssistantRefresh(){}};
  if(key.endsWith('clientSubscriptionBilling')) return {detectClientBillingPlatform:()=> 'web'};
  if(key.endsWith('multicompte/constants')) return {ACTIVE_INRCY_ACCOUNT_EVENT:'test:account'};
  if(key.startsWith('.') || key.startsWith('@/')) key=key.split('/').pop();
  if(cache[key]) return cache[key].exports;
  if(!sources[key]) throw Error('Unexpected dependency '+key);
  const rec=cache[key]={exports:{}};new Function('module','exports','require','process',sources[key])(rec,rec.exports,load,{env:{NODE_ENV:'production'}});return rec.exports;
}
window.dialogs=[];addEventListener('inrcy:dialog-request',event=>dialogs.push(event.detail));
const React=load('react'),root=load('react-dom/client').createRoot(document.querySelector('#root'));
window.refreshCount=0; const interaction=value=>{window.connectionInteraction=value;},refresh=()=>{window.refreshCount++};
let mountId=0;window.reopenSite=()=>{mountId++;window.setQuota(window.initialQuota);};
window.setQuota=(aiEdits,viewerId=${JSON.stringify(ACCOUNT)})=>root.render(React.createElement(load('WordPressConnectionPanel').default,{key:mountId,viewerId,accountId:${JSON.stringify(ACCOUNT)},aiEdits,onAiEditsRefresh:refresh,onInteractionChange:interaction}));
if(window.fullShell)root.render(React.createElement(load('SitesClient').default));else window.setQuota(window.initialQuota);`;

async function openFixture(browser, initial, response, quota = {limit:50,remaining:50,nextEligibleAt:null}, fullShell=false, beforeMount, origin='https://app.example', checkCompanion) {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const requests = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.href === origin + '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}'+(fullShell?'*{box-sizing:border-box}body{font:14px/1.45 Arial,sans-serif;background:#0b142c;}':'main{box-sizing:border-box;height:95dvh;padding:12px}')+styles+'</style>'+(fullShell?'<div id="root"></div>':'<main id="root"></main>')});
    if (url.pathname === '/icons/business-dna.svg') return route.fulfill({ contentType:'image/svg+xml',body:fs.readFileSync(choose('public/icons/business-dna.svg')) });
    if (url.pathname === '/agent/agent-assist-pink-v3.png') return route.fulfill({ contentType:'image/png',body:fs.readFileSync(choose('public/agent/agent-assist-pink-v3.png')) });
    if (url.pathname === '/sites/wordpress-logo-white.svg') return route.fulfill({ contentType:'image/svg+xml', body:fs.readFileSync(choose('public/sites/wordpress-logo-white.svg')) });
    assert.equal(url.origin,origin);
    if(['/api/media-generation/quota','/api/boutique/video-credits'].includes(url.pathname)){
      assert.equal(req.method(),'GET');
      requests.push({method:req.method(),path:url.pathname});
      return route.fulfill({json:url.pathname.endsWith('/quota')
        ? {quota:{accountId:ACCOUNT,creditsReady:true,credits:{remaining:quota.remaining}}}
        : {accountId:ACCOUNT,actorAuthUserId:ACCOUNT,canPurchase:true,packs:[50,100,200,500].map(n=>({key:'video_'+n,available:true})),orders:[]}});
    }
    assert.equal(req.headers()['x-inrcy-account-id'],ACCOUNT,url.pathname);
    const entry = {method:req.method(),path:url.pathname,query:url.searchParams,body:req.postDataJSON(),prefetch:req.headers().purpose==='prefetch'};
    // Keep the access check separate from subsequent in-editor checks and
    // installation simulations. Both use the same production endpoint.
    if(entry.method==='GET' && url.pathname.endsWith('/companion')){
      entry.bootstrap=Boolean(await page.locator('[data-wp-companion-check]').count().catch(()=>0));
    }
    requests.push(entry);
    const reply = entry.bootstrap ? (checkCompanion ? await checkCompanion(entry,route,requests) : {ok:true,accountId:ACCOUNT,action:'active',status:'active'})
      : url.pathname.endsWith('/workspace-path') ? {ok:true,accountId:ACCOUNT,path:'connect',revision:1}
      : url.pathname.endsWith('/creation-access') ? {ok:true,accountId:ACCOUNT,aiEdits:quota} : await response(entry, route, requests);
    if (reply === false) return;
    const payload = reply ?? (url.pathname === '/api/sites/wordpress' && req.method() === 'GET'
      ? {ok:true,accountId:ACCOUNT,connection:initial,persistence:{ready:true}}
      : url.pathname.endsWith('/seo-scores') ? {ok:true,accountId:ACCOUNT,kind:entry.path.includes('/posts/')?'posts':'pages',connectionId:entry.query.get('connectionId'),connectionVersion:Number(entry.query.get('connectionVersion')),scores:[]}
      : url.pathname.endsWith('/content') ? {ok:true,accountId:ACCOUNT,kind:entry.query.get('kind')||'pages',page:1,perPage:Number(entry.query.get("perPage"))||6,totalPages:1,
        items:[{id:12,title:'Accueil',slug:'accueil',status:'publish',modifiedAt:'2026-12-01T10:00:00Z'}]}
      : /\/content\/(?:pages|posts)\/\d+$/.test(url.pathname) ? {ok:true,accountId:ACCOUNT,document:{...doc,kind:url.pathname.includes('/posts/')?'posts':'pages',id:Number(url.pathname.split('/').at(-1))}}
      : url.pathname.endsWith('/proposals') ? {ok:true,accountId:ACCOUNT,change:proposal}
      : url.pathname.endsWith('/companion') ? {ok:true,accountId:ACCOUNT,action:'manual'} : null);
    assert.ok(payload,req.method()+' '+url.pathname);
    return route.fulfill({status:payload.ok?200:payload.code==='SITE_AI_EDITS_EXHAUSTED'?429:409,contentType:'application/json',body:JSON.stringify(payload)});
  });
  await page.goto(origin+'/');
  await beforeMount?.(page);
  await page.evaluate(([value,shell])=>{window.initialQuota=value;window.fullShell=shell},[quota,fullShell]); await page.addScriptTag({content:code});
  return {page,requests,errors};
}

export { ACCOUNT, chromium, webkit, words, site, doc, field, proposal, openFixture };
