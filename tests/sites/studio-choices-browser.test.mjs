import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ast, choose, require, ts } from './page-selection.fixture.mjs';

const dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
const asset=name=>fs.readFileSync(choose(name),'utf8');
const styles=Object.fromEntries(['sites','SiteConnections','SiteWorkspaceOverview','SiteQuickCreate','SiteWorkspaceLoading'].map(name=>{
 const filename='app/dashboard/sites/'+name+'.module.css';
 const sheet=require('lightningcss').transform({filename,code:Buffer.from(asset(filename)),cssModules:true});
 return ['./'+name+'.module.css',{css:sheet.code.toString(),classes:Object.fromEntries(Object.entries(sheet.exports).map(([key,value])=>[key,value.name]))}];
}));
function browserApp() {
 const sources={};
 function compile(id,source) {
  sources[id]=ts.transpileModule(source,{fileName:id+'.tsx',compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 }
 for(const [name,pkg,file] of [['react','react','react.production.js'],['react/jsx-runtime','react','react-jsx-runtime.production.js'],['react-dom','react-dom','react-dom.production.js'],['react-dom/client','react-dom','react-dom-client.production.js'],['scheduler','scheduler','scheduler.production.js']]) {
  sources[name]=fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'cjs',file),'utf8');
 }
 for(const name of ['SitesClient','SiteWorkspaceOverview','SiteWorkspaceMark','sitePreparation'])compile('./'+name,asset('app/dashboard/sites/'+name+(name==='sitePreparation'?'.ts':'.tsx')));
 compile('./siteEditorHost',asset('app/dashboard/sites/siteEditorHost.ts'));
 compile('./SiteWorkspaceLoading',asset('app/dashboard/sites/SiteWorkspaceLoading.tsx'));
 compile('../_components/DashboardWorkspaceHeader',asset('app/dashboard/_components/DashboardWorkspaceHeader.tsx'));
 compile('../_components/BusinessDnaIcon',asset('app/dashboard/_components/BusinessDnaIcon.tsx'));
 compile('@/lib/sites/siteDesignSystems',asset('lib/sites/siteDesignSystems.ts'));
 const pickers=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&['SitePageCountPicker','SiteDirectionPicker'].includes(node.name?.text));
 compile('./SiteCreationWorkspace',`import {useId,useState} from 'react'; import css from './SiteQuickCreate.module.css';import {siteDesignSystemFor} from '@/lib/sites/siteDesignSystems';import {useTranslations} from 'next-intl'; const SITE_NEW_PAGE_COUNTS=[4,6,8], SITE_DIRECTION_PRESETS=['Luxury','Dynamic','Authentic'];`+pickers.map(node=>node.getText(ast)).join('\n')+`
 export default function Choices({onDeleted}){window.completeDeletion=onDeleted;const t=useTranslations(),[count,setCount]=useState(4),[choice,setChoice]=useState('authentic');return <section className={css.quick}><SitePageCountPicker count={count} disabled={false} onChange={setCount} t={t}/><SiteDirectionPicker count={count} choice={choice} disabled={false} t={t} onChange={v=>setChoice(v.toLowerCase())}/></section>}`);
 const fixtures={
  '../_components/VideoCreditRecharge':"exports.MediaCreditRechargeButton=()=>null;",
  'next/navigation':"exports.useRouter=()=>({replace(){},push(){}});",
  'next-intl':"exports.useTranslations=()=>((key,values)=>dictionary[key]?.replace('{count}',values?.count??'')??key);",
  '@/lib/dashboardEdition':"exports.hasPremiumDashboardAccess=()=>true;",
  '../_components/DashboardEditionProvider':"exports.useDashboardEdition=()=>'premium';",
  '../_components/DashboardViewerAccessProvider':"exports.useDashboardViewerAccess=()=>({actorUserId:'local-a',activeAccountId:'local-a',paidActionsLocked:false});",
  '../_components/DashboardAssistantScreenContext':"exports.useInrAssistantScreen=()=>{};",
  '../personnalisation/PersonalizationOverlay':"exports.default=()=>null;",
  '../_hooks/useUnsavedExitGuard':"exports.useUnsavedExitGuard=()=>({confirmExit:async()=>true});",
  '@/lib/inrcyDialog':"exports.confirmInrcy=async()=>window.confirmReset!==false;",
  './siteConnectionClient':"exports.requestSiteJson=async(url,account,signal,method,body)=>{(window.pathCalls??=[]).push([url,method||'GET']);if(url==='/api/sites/creation-access')return {accountId:account,allowed:true};if(url!=='/api/sites/workspace-path')throw Error('Unexpected request');const key='server.path.'+account,current=JSON.parse(localStorage.getItem(key))||{accountId:account,path:null,revision:0};if(method!=='POST')return current;if(current.revision!==body.expectedRevision)throw Error('conflict');const next={...current,path:body.action==='reset'?null:body.path,revision:current.revision+1};localStorage.setItem(key,JSON.stringify(next));return next;};",
 };
 for(const name of ['../_components/HelpModal','./DashboardAssistantTrigger','./WordPressConnectionPanel'])fixtures[name]='module.exports=()=>null;';
 return `const dictionary=${JSON.stringify(dictionary)},sources=${JSON.stringify({...sources,...fixtures})},cache={};const styles=${JSON.stringify(styles)};function load(id){if(id.endsWith('.css'))return {__esModule:true,default:styles[id].classes};if(cache[id])return cache[id].exports;if(!sources[id])throw Error(id);const m=cache[id]={exports:{}};new Function('module','exports','require','process','dictionary',sources[id])(m,m.exports,load,{env:{NODE_ENV:'production'}},dictionary);return m.exports;}load('react-dom/client').createRoot(document.querySelector('#root')).render(load('react').createElement(load('./SitesClient').default));`;
}
test('studio path cards, formats and artistic samples remain reachable within a single scrolling surface', {timeout:90000}, async()=>{
 const code=browserApp();
 for(const [name,width,height] of [['chromium',1440,900],['webkit',390,844],['chromium',320,570]]){
  const browser=await require('playwright')[name].launch({headless:true});
  try {
   const page=await browser.newPage({viewport:{width,height}}),errors=[],requests=[];
   page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(5000);
   await page.route('**/*',route=>{
    const url=new URL(route.request().url()),file=choose('public'+url.pathname);
    if(url.origin==='https://studio.example.test'&&url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'});
    if(url.origin==='https://studio.example.test'&&file&&fs.statSync(file).isFile())return route.fulfill({path:file});
    requests.push(url.href);return route.abort();
   });
   await page.goto('https://studio.example.test/');await page.addStyleTag({content:'*{box-sizing:border-box}body{margin:0;background:#0b142c;font:14px/1.5 system-ui;color:#eff4ff}'+Object.values(styles).map(entry=>entry.css).join('\n')});
   await page.evaluate(()=>localStorage.setItem('inrcy:site-preparation:v1:local-a:local-a',JSON.stringify({version:1,path:'import',notes:'Ancien fichier du pro'})));
   await page.addScriptTag({content:code});
   const overview=page.locator('[data-site-overview]');await overview.waitFor().catch(error=>{throw Error(JSON.stringify({name,width,errors}),{cause:error});});
   const cards=overview.locator('[data-site-choice]');
   assert.deepEqual(await cards.evaluateAll(elements=>elements.map(el=>el.dataset.siteChoice)),['connect','create']);
   const layout=await overview.evaluate(el=>({body:document.documentElement.scrollWidth,frame:el.clientWidth,inner:el.scrollWidth,scrollers:[...el.querySelectorAll('*')].filter(n=>/auto|scroll/u.test(getComputedStyle(n).overflowY)&&n.scrollHeight>n.clientHeight+1).length}));
   assert.ok(layout.body<=width+1&&layout.inner<=layout.frame+1);assert.equal(layout.scrollers,0);
   const screenshot=async suffix=>{if(process.env.INRCY_SITE_RESULT_SCREENSHOTS&&width>=390)await page.screenshot({path:path.join(process.env.INRCY_SITE_RESULT_SCREENSHOTS,'studio-'+suffix+'-'+(width===390?'mobile':'ordinateur')+'.png')});};
   await screenshot('parcours');
   for(const path of ['connect','create']){
    const option=page.locator('[data-site-choice="'+path+'"]');await option.focus();await page.keyboard.press('Enter');
    const active=page.locator('[data-site-path]');await active.waitFor().catch(error=>{throw Error(JSON.stringify({name,width,path,errors}),{cause:error});});assert.equal(await active.getAttribute('data-site-path'),path);
    assert.equal(await page.locator('[data-site-choice], [role="tablist"]').count(),0);
    if(path==='create') {
     for(const count of [4,6,8]){
       const btn=page.getByRole('button',{name:count+' pages',exact:true});await btn.click();assert.equal(await btn.getAttribute('aria-pressed'),'true');
       const choices=await page.locator('[data-design-system]').evaluateAll(labels=>labels.map(label=>[label.dataset.designSystem,getComputedStyle(label.querySelector('[aria-hidden]')).backgroundImage]));
       assert.deepEqual(choices.map(([id])=>id),['luxe-'+count,'dynamique-'+count,'authentique-'+count]);
       assert.ok(choices.every(([id,url])=>url.includes('/sites/design/'+id+'.webp')));
     }
     for(const style of ['Luxury','Dynamic','Authentic']){const radio=page.locator('[data-preset="'+style+'"] input');await radio.check();assert.equal(await radio.isChecked(),true);}
     await page.locator('[data-site-page-picker]').scrollIntoViewIfNeeded();await screenshot('formats');
     await page.locator('[data-site-direction-picker]').scrollIntoViewIfNeeded();await screenshot('themes');
     // SQL has already reset the selected path. A receipt must trigger only
     // fresh reads of the account path and the generation window.
     await page.evaluate(()=>{
       const key='server.path.local-a',current=JSON.parse(localStorage.getItem(key));
       localStorage.setItem(key,JSON.stringify({...current,path:null,revision:current.revision+1}));
       window.pathCalls=[];window.completeDeletion();
     });
     await overview.waitFor();await page.getByText(dictionary.siteDeleteDone,{exact:true}).waitFor();
     await page.waitForFunction(()=>document.activeElement?.id==='site-overview-title');
     assert.deepEqual(await page.evaluate(()=>window.pathCalls),[['/api/sites/workspace-path','GET'],['/api/sites/creation-access','GET']]);
     assert.deepEqual(await cards.evaluateAll(elements=>elements.map(el=>el.dataset.siteChoice)),['connect','create']);
     assert.equal(await page.locator('[data-site-path]').count(),0);
    } else {
      await page.reload();await page.addScriptTag({content:code});
      await page.locator('[data-site-path="connect"]').waitFor();assert.equal(await overview.count(),0);
      await page.evaluate(()=>{window.confirmReset=false;});await page.locator('[data-reset-site-path]').click();
      assert.equal(await page.locator('[data-site-path]').getAttribute('data-site-path'),'connect');
      await page.evaluate(()=>{window.confirmReset=true;});await page.locator('[data-reset-site-path]').click();
      await overview.waitFor();await page.waitForFunction(()=>document.activeElement?.id==='site-overview-title');
      await page.addStyleTag({content:'*{box-sizing:border-box}body{margin:0}'+Object.values(styles).map(entry=>entry.css).join('\n')});
    }
   }
   assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  } finally {await browser.close();}
 }
});
