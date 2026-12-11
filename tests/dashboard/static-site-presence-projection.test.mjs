import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const BASE=process.env.INRCY_TEST_REPO??ROOT,require=createRequire(path.join(BASE,'package.json'));
const ts=require('typescript'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const A='636340f6-2017-4b1c-b698-49b3e1c7c482',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',URL='https://static.example.com/';
const source=file=>fs.readFileSync([ROOT,BASE].map(root=>path.join(root,file)).find(fs.existsSync),'utf8');
function load(file,overrides={}){
 const record={exports:{}};const js=ts.transpileModule(source(file),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 new Function('module','exports','require',js)(record,record.exports,name=>{
  if(Object.hasOwn(overrides,name))return overrides[name];
  if(name.endsWith('.module.css'))return {__esModule:true,default:new Proxy({},{get:(_target,key)=>String(key)})};
  return require(name);
 });return record.exports;
}
const sync=load('lib/dashboardChannelSync.ts'),panels=load('app/dashboard/dashboard.panel-props.ts');
const payload=(accountId=A)=>({site_web:{accountId,url:URL,urlSource:'ovh_static',connected:true,ga4:false,gsc:false,statsConnected:false}});

test('static presence is an account-scoped display projection, never a manual editable/cache field',()=>{
 const p=sync.projectDashboardStaticSitePresence(payload(),A);assert.deepEqual(p,{accountId:A,url:URL});
 assert.equal(sync.projectDashboardStaticSitePresence(payload(),B),null);
 assert.equal(sync.readDashboardStaticSitePresence(p,B),null);
 for(const patch of [{urlSource:'manual'},{connected:false},{accountId:B},{url:'http://static.example.com/'},{url:URL+'other'},{url:URL+'?x=1'},{url:'https://user:pass@static.example.com/'}])assert.equal(sync.projectDashboardStaticSitePresence({site_web:{...payload().site_web,...patch}},A),null);
 const boot={...Object.fromEntries([...sync.DASHBOARD_BOOT_CHANNELS,'mails'].map(name=>[name,{}])),...payload()};
 const official=sync.buildOfficialDashboardChannelState(boot);
 assert.ok(official);assert.equal(Object.hasOwn(official,'siteWebStaticPresence'),false);assert.equal(Object.hasOwn(official,'siteWebSavedUrl'),false);assert.equal(Object.hasOwn(official,'siteWebUrl'),false);
});

test('Dashboard presence table preserves manual priority, account switches and Google/widget gates',()=>{
 const text=source('app/dashboard/DashboardClient.tsx'),ast=ts.createSourceFile('Dashboard.tsx',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),found=new Map();
 const keys=['siteWebStaticPublicUrl','hasSiteWebUrl','canConnectSiteWebGoogle','siteWebProgressCount'];
 const visit=node=>{if(ts.isVariableDeclaration(node)&&keys.includes(node.name.getText(ast)))found.set(node.name.getText(ast),node.initializer.getText(ast));ts.forEachChild(node,visit);};visit(ast);
 const evaluate=(name,ctx)=>{const js=ts.transpileModule('export const answer = '+found.get(name)+';',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const out={};new Function('exports',...Object.keys(ctx),js)(out,...Object.values(ctx));return out.answer;};
 const presence=sync.projectDashboardStaticSitePresence(payload(),A);
 for(const row of [{account:A,manual:null,url:URL,has:true,google:false,score:1},{account:B,manual:null,url:'',has:false,google:false,score:0},{account:A,manual:{url:'https://manual.example/'},url:'',has:true,google:true,score:3}]){
  const c={savedSiteWebUrlMeta:row.manual,siteWebStaticPresence:presence,activeAccountId:row.account,readDashboardStaticSitePresence:sync.readDashboardStaticSitePresence};
  const url=evaluate('siteWebStaticPublicUrl',c),has=evaluate('hasSiteWebUrl',{...c,siteWebStaticPublicUrl:url}),google=evaluate('canConnectSiteWebGoogle',c),score=evaluate('siteWebProgressCount',{...c,hasSiteWebUrl:has,siteWebGa4Connected:true,siteWebGscConnected:true});
  assert.equal(url,row.url);assert.equal(has,row.has);assert.equal(google,row.google);assert.equal(score,row.score);
 }
 const manualApply=[];const visitApply=node=>{if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='applyDashboardChannelState')manualApply.push(node.initializer.getText(ast));ts.forEachChild(node,visitApply);};visitApply(ast);
 assert.equal(manualApply.length,1);assert.doesNotMatch(manualApply[0],/siteWebStaticPresence|siteWebStaticPublicUrl/);
 assert.match(text,/setSiteWebStaticPresence\(projectDashboardStaticSitePresence\(payload, getActiveBrowserUserId\(\)\)\)/u);
});

test('actual panel producer and React bubble show a read-only link without filling the manual input or Google connections',()=>{
 const manualProps=[];
 const Bubble=load('app/dashboard/_components/SiteWebBubbleControls.tsx',{
  'next-intl':{useTranslations:()=>key=>key},
  './EditableChannelUrlField':{__esModule:true,default:props=>{manualProps.push(props);return React.createElement('input',{value:props.value,readOnly:true});}},
  './channel-popover-position':{getChannelPopoverPlacement:()=>({})},
  '../_hooks/useInrAssistantNativePopover':{useInrAssistantNativePopover(){}},
  './CompatiblePopover':{__esModule:true,default:props=>React.createElement('div',null,props.children)},
 }).default;
 const options={siteWebStaticPublicUrl:URL,siteWebSavedUrl:'',siteWebUrl:'',hasSiteWebUrl:true,canConnectSiteWebGoogle:false,siteWebGa4Connected:true,siteWebGscConnected:true,isDrawerMutationPending:()=>false};
 const props=panels.buildDashboardPanelProps(options).siteWebPanelProps;
 assert.equal(props.siteWebGa4Connected,false);assert.equal(props.siteWebGscConnected,false);
 const html=renderToStaticMarkup(React.createElement(Bubble,{site:props,onDirtyChange(){}}));
 assert.match(html,/href="https:\/\/static\.example\.com\/"/u);assert.match(html,/rel="noopener noreferrer"/u);
 assert.equal(manualProps[0].value,'');assert.equal(manualProps[0].editorOnly,true);assert.match(html,/value=""/u);
 assert.equal((html.match(/disabled=""/gu)??[]).length,2);assert.match(html,/saveSiteFirst/u);
 manualProps.length=0;const manual={...props,siteWebSavedUrl:'https://manual.example/',canConnectSiteWebGoogle:true};
 const existing=renderToStaticMarkup(React.createElement(Bubble,{site:manual,onDirtyChange(){}}));
 assert.doesNotMatch(existing,/href="https:\/\/static\.example\.com\/"/u);assert.equal(manualProps[0].value,'https://manual.example/');
});
