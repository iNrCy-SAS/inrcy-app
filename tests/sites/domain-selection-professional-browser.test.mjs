import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {ACCOUNT,REVISION,choose,require,ts} from './page-selection.fixture.mjs';

const dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
const existing=fs.readFileSync(choose('tests/sites/new-project-from-dna-browser.test.mjs'),'utf8');
const harness=existing.slice(existing.indexOf('function workspaceBundle('),existing.indexOf("\ntest('the recovered dashboard"));
const compiled=new Function('choose','ts','fs','path','dictionary','ACCOUNT','REVISION','entry','require',harness+';return workspaceBundle();')(choose,ts,fs,path,dictionary,ACCOUNT,REVISION,'app/dashboard/sites/DomainSelection.tsx',require);
const bundle=compiled.slice(0,compiled.indexOf('\n const fields='))+`
window.selected=[];
root.render(react.createElement(load('app/dashboard/sites/DomainSelection.tsx').default,{
 accountId:${JSON.stringify(ACCOUNT)},storageKey:'studio',dnaRevision:${JSON.stringify(REVISION)},answers:{},
 active:true,enabled:true,aiEnabled:false,initialMode:'ai',onClose(){},onSelect:item=>selected.push(item)
}));`;
const output=path.resolve('..','preparation-qa');
fs.mkdirSync(output,{recursive:true});

for(const engine of[require('@playwright/test').chromium,require('@playwright/test').webkit])test(engine.name()+' professional domain selection checks availability and retains locally without AI, ordering or infrastructure',{timeout:45000},async()=>{
 const browser=await engine.launch();try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),requests=[],errors=[];
  page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
   const request=route.request(),pathname=new URL(request.url()).pathname;requests.push({pathname,method:request.method(),body:request.postDataJSON()});
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0;background:#0b1429;color:#eef4ff;font:14px/1.5 system-ui,sans-serif}main{height:100dvh;padding:12px;max-width:100%}'+fs.readFileSync(choose('app/dashboard/sites/DomainSelection.module.css'),'utf8')+'</style><main></main>'});
   if(pathname!=='/api/sites/domains/lookup')return route.abort();
   const domain=request.postDataJSON().domains[0],checkedAt=new Date().toISOString();
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,registrationAllowed:false,checkedAt,results:[{domain,asciiDomain:domain,status:'available',reason:'registrable',checkedAt,expiresAt:new Date(Date.now()+300000).toISOString(),provider:'ovhcloud',evidence:'registrar_offer',premium:false,registrationAllowed:false}]}});
  });
  await page.goto('https://studio.example.test/studio');await page.addScriptTag({content:bundle});
  await page.locator('[data-domain-selection]').waitFor();
  assert.equal(await page.locator('[data-domain-mode="ai"]').count(),0);
  assert.equal(await page.locator('[data-domain-selection]').getAttribute('data-mode'),'choose');
  await page.getByLabel(dictionary.domainName,{exact:true}).fill('atelier-lorme.fr');
  assert.equal(await page.locator('[data-domain-retain]').isEnabled(),false);
  await page.getByRole('button',{name:dictionary.domainVerify,exact:true}).click();
  await page.locator('[data-domain-result][data-availability="available"]').waitFor();
  await page.locator('[data-domain-retain]').click();
  const chosen=await page.evaluate(()=>selected[0]);
  assert.equal(chosen.domain,'atelier-lorme.fr');assert.equal(chosen.mode,'choose');assert.equal(chosen.ownership,'unverified');assert.equal(chosen.registrationAllowed,false);
  await page.locator('[data-domain-mode="existing"]').click();
  await page.getByLabel(dictionary.domainName,{exact:true}).fill('mon-domaine.fr');
  assert.equal(await page.locator('[data-domain-commercial]').textContent(),dictionary.domainExistingNoOrder);
  await page.locator('[data-domain-retain]').click();
  const owned=await page.evaluate(()=>selected[1]);
  assert.equal(owned.mode,'existing');assert.equal(owned.domain,'mon-domaine.fr');assert.equal(owned.availability,null);assert.equal(owned.registrationAllowed,false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await page.screenshot({path:path.join(output,engine.name()+'-domain-owned-390.png')});
  assert.deepEqual(requests.filter(item=>item.pathname.startsWith('/api/')),[{pathname:'/api/sites/domains/lookup',method:'POST',body:{domains:['atelier-lorme.fr']}}]);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
