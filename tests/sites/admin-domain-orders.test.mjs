import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {modules,choose,require,ts} from './page-selection.fixture.mjs';
const sample={id:'a'.repeat(32),domain:'atelier-exemple.fr',provider_order_id:123456789,amount_cents:1200,created_at:'2026-12-15T10:00:00Z',status:'notPaid'};
function routeFixture({role='admin',signedIn=true,data=[sample],error=null,throws=false}={}){
 const calls=[];
 const load=modules({'next/server':{NextResponse:{json:Response.json}},'@/lib/supabaseServer':{createSupabaseServer:async()=>({auth:{getUser:async()=>({data:{user:signedIn?{id:'30000000-0000-4000-8000-000000000003'}:null}})},from(table){assert.equal(table,'profiles');return {select(){return this},eq(){return this},maybeSingle:async()=>({data:{role},error:null})};}})},'@/lib/supabaseAdmin':{supabaseAdmin:{schema(name){calls.push(['schema',name]);return {rpc:async(...args)=>{calls.push(['rpc',...args]);if(throws)throw Error('DATABASE_SECRET');return {data,error};}};}}}});
 return {route:load('app/api/admin/domain-orders/route.ts'),calls};
}
test('unauthenticated, user, reviewer and staff cannot read domain alerts through the actual admin guard',async()=>{
 for(const options of [{signedIn:false},{role:'user'},{role:'reviewer'},{role:'staff'}]){const {route,calls}=routeFixture(options);const response=await route.GET();assert.equal(response.status,403);assert.deepEqual(calls,[]);}
});
test('authorized admin reads only the fixed public RPC without any parameters and receives no extra fields',async()=>{
 const {route,calls}=routeFixture({data:[{...sample,private_provider_payload:'not returned'}]});const response=await route.GET();assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'private, no-store');assert.deepEqual(await response.json(),{ok:true,alerts:[sample]});assert.deepEqual(calls,[['schema','public'],['rpc','site_domain_order_alerts']]);assert.equal(route.POST,undefined);assert.equal(route.PATCH,undefined);assert.equal(route.DELETE,undefined);
});
test('empty alerts return an empty array, raw OVH status and missing order number remain intact',async()=>{
 const empty=await routeFixture({data:[]}).route.GET();assert.deepEqual(await empty.json(),{ok:true,alerts:[]});
 for(const status of ['unknown','needs_attention','unavailable','notPaid','documentsRequested']){const row={...sample,status,provider_order_id:null};assert.deepEqual(await (await routeFixture({data:[row]}).route.GET()).json(),{ok:true,alerts:[row]});}
});
test('invalid RPC data and over 100 alerts fail visibly rather than silently dropping records',async()=>{
 for(const data of [null,{},Array(101).fill(sample),[{...sample,amount_cents:-1}],[{...sample,amount_cents:1.2}],[{...sample,provider_order_id:'123'}],[{...sample,provider_order_id:0}],[{...sample,created_at:'invalid'}],[{...sample,status:null}],[{...sample,domain:'https://example.fr'}]]){const response=await routeFixture({data}).route.GET();assert.equal(response.status,503);assert.equal((await response.json()).ok,false);}
});
test('SQL failures and exceptions never expose provider or database diagnostics',async()=>{
 for(const options of [{error:{message:'DATABASE_SECRET'}},{throws:true}]){const response=await routeFixture(options).route.GET();assert.equal(response.status,503);assert.ok(!(await response.text()).includes('DATABASE_SECRET'));assert.equal(response.headers.get('Cache-Control'),'private, no-store');}
});

// Browser: actual alert component and CSS, isolated admin API only; no remote side effects.
const {chromium,webkit}=require('@playwright/test');
const sources={};
for(const [name,file]of [['react','react.production.js'],['react/jsx-runtime','react-jsx-runtime.production.js'],['react-dom','react-dom.production.js'],['react-dom/client','react-dom-client.production.js'],['scheduler','scheduler.production.js']])sources[name]=fs.readFileSync(path.join(path.dirname(require.resolve(name.split('/')[0]+'/package.json')),'cjs',file),'utf8');
for(const file of ['app/dashboard/admin/commandes/AdminDomainOrderAlerts.tsx','app/dashboard/admin/commandes/domainOrderAlerts.ts'])sources[path.parse(file).name]=ts.transpileModule(fs.readFileSync(choose(file),'utf8'),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
const sheet=require('lightningcss').transform({filename:'adminDomainOrderAlerts.module.css',code:fs.readFileSync(choose('app/dashboard/admin/commandes/adminDomainOrderAlerts.module.css')),cssModules:true}),classes=Object.fromEntries(Object.entries(sheet.exports).map(([key,value])=>[key,value.name]));
const code=`const sources=${JSON.stringify(sources)},cache={};function load(id){if(id.endsWith('.css'))return {__esModule:true,default:${JSON.stringify(classes)}};if(id.startsWith('.'))id=id.split('/').pop();if(cache[id])return cache[id].exports;if(!sources[id])throw Error(id);const module=cache[id]={exports:{}};new Function('module','exports','require','process',sources[id])(module,module.exports,load,{env:{NODE_ENV:'production'}});return module.exports;}load('react-dom/client').createRoot(document.querySelector('#root')).render(load('react').createElement(load('AdminDomainOrderAlerts').default));`;
for(const engine of[chromium,webkit])test(engine.name()+' admin OVH alerts show read-only warnings, raw statuses and refresh without orders/payments',async()=>{
 const browser=await engine.launch();try{
  const page=await browser.newPage({viewport:{width:1300,height:850}}),calls=[],errors=[];let alerts=[sample,{...sample,id:'second',domain:'menuiserie-exemple.fr',provider_order_id:null,status:'unknown',amount_cents:1900}],fail=false;
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());if(url.href==='https://app.example/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:24px;background:#0d1220;color:white;font:14px Arial,sans-serif}*{box-sizing:border-box}'+sheet.code.toString()+'</style><div id="root"></div>'});assert.equal(url.pathname,'/api/admin/domain-orders');assert.equal(request.method(),'GET');calls.push(request.method());return route.fulfill({status:fail?503:200,contentType:'application/json',body:JSON.stringify(fail?{ok:false,error:'Unavailable'}:{ok:true,alerts})});});
  await page.goto('https://app.example/');await page.addScriptTag({content:code});const panel=page.locator('[data-domain-order-alerts]');await panel.waitFor();await page.getByText('atelier-exemple.fr',{exact:true}).waitFor();
  assert.match(await panel.innerText(),/éviter un doublon/);assert.match(await panel.innerText(),/Si le paiement reste en attente, validez-le sur OVHcloud/);assert.equal(await panel.locator('a').getAttribute('href'),'https://www.ovh.com/manager/');assert.equal(await panel.locator('code').first().innerText(),'Paiement à valider');assert.equal(await panel.locator('code').first().getAttribute('title'),'notPaid');assert.match(await panel.innerText(),/12,00/);assert.match(await panel.innerText(),/19,00/);assert.match(await panel.innerText(),/Numéro OVH indisponible/);
  if(engine===chromium&&process.env.INRCY_ADMIN_DOMAIN_SCREENSHOTS)await page.screenshot({path:path.join(process.env.INRCY_ADMIN_DOMAIN_SCREENSHOTS,'admin-domaines-desktop.png')});
  await page.setViewportSize({width:390,height:844});await page.waitForFunction(()=>innerWidth===390 && document.body.scrollWidth<=innerWidth+1,null,{timeout:3000});assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1),true);
  if(engine===chromium&&process.env.INRCY_ADMIN_DOMAIN_SCREENSHOTS)await page.screenshot({path:path.join(process.env.INRCY_ADMIN_DOMAIN_SCREENSHOTS,'admin-domaines-mobile.png')});
  fail=true;await page.getByRole('button',{name:'Rafraîchir les alertes domaines'}).click();await page.getByRole('alert').waitFor();assert.equal(await panel.locator('li').count(),2);
  fail=false;alerts=[{...sample,status:'billing_review'}];
  await page.getByRole('button',{name:'Rafraîchir les alertes domaines'}).click();
  await panel.getByText('Facturation à vérifier',{exact:true}).waitFor();
  assert.match(await panel.innerText(),/OVH a déjà livré le domaine/);
  assert.match(await panel.innerText(),/Abonnement Stripe/);
  assert.doesNotMatch(await panel.innerText(),/validez-le sur OVHcloud/);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1),true);
  alerts=[];await page.getByRole('button',{name:'Rafraîchir les alertes domaines'}).click();await panel.waitFor({state:'detached'});assert.equal(calls.length,4);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
