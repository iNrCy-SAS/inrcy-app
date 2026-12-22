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
sources.tldts=${JSON.stringify(fs.readFileSync(choose('node_modules/tldts/dist/index.cjs.min.js'),'utf8'))};
window.selected=[];
window.show=overrides=>root.render(react.createElement(load('app/dashboard/sites/DomainSelection.tsx').default,{
 accountId:${JSON.stringify(ACCOUNT)},storageKey:'studio',dnaRevision:${JSON.stringify(REVISION)},answers:{},
 active:true,enabled:true,aiEnabled:false,preparationOnly:true,initialMode:'ai',onClose(){},onSelect:item=>selected.push(item),...overrides
}));show();`;
const dnsCompiled=new Function('choose','ts','fs','path','dictionary','ACCOUNT','REVISION','entry','require',harness+';return workspaceBundle();')(choose,ts,fs,path,dictionary,ACCOUNT,REVISION,'app/dashboard/sites/SiteDomainLaunchStatus.tsx',require);
const dnsBundle=dnsCompiled.slice(0,dnsCompiled.indexOf('\n const fields='))+`
root.render(react.createElement(load('app/dashboard/sites/SiteDomainLaunchStatus.tsx').default,{
  launch:{domain:'www.mon-domaine.fr',status:'waiting_dns',verification:null,live:false,ownership:'verified',instructions:[
    {type:'TXT',name:'ovhcontrol.mon-domaine.fr',value:'exemple-verification-ovh'},
    {type:'A',name:'www.mon-domaine.fr',value:'192.0.2.1'},
    {type:'AAAA',name:'www.mon-domaine.fr',value:'2001:db8::1'}
  ]},matchesPreview:false,busy:false,launchAllowed:true,onContinue(){},onChooseDomain(){}
}));`;
const output=path.resolve(process.env.INRCY_TRANSFER_SCREENSHOTS||'../preparation-qa');
fs.mkdirSync(output,{recursive:true});

test('eligible owner sees the text quota, can request different ideas and must verify before retaining',async()=>{
 const browser=await require('@playwright/test').chromium.launch();try{
  const page=await browser.newPage({viewport:{width:320,height:568}}),requests=[],errors=[];
  page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
  const names=['atelier-silex.fr','silex-deco.net','deco-silex.com'];
  await page.route('**/*',async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0;font:14px/1.5 system-ui,sans-serif}main{height:100dvh;padding:12px;max-width:100%}'+fs.readFileSync(choose('app/dashboard/sites/DomainSelection.module.css'),'utf8')+'</style><main></main>'});
   const body=route.request().postDataJSON();requests.push({path,body});
   if(path==='/api/sites/domains/suggest'){
    const batch=body.previousDomains?['silex-nord.fr','silex-sud.fr','atelier-deco.org']:names;
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,registrationAllowed:false,
     suggestions:batch.map(domain=>({domain,rationale:'Nom de votre atelier.'}))}});
   }
   if(path==='/api/sites/domains/lookup'){
    const domain=body.domains[0],checkedAt=new Date().toISOString();
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,registrationAllowed:false,checkedAt,results:[{domain,asciiDomain:domain,status:'available',reason:'registrable',checkedAt,expiresAt:new Date(Date.now()+300000).toISOString(),provider:'ovhcloud',evidence:'registrar_offer',premium:false,registrationAllowed:false}]}});
   }
   return route.abort();
  });
  await page.goto('https://studio.example.test/studio');await page.addScriptTag({content:bundle});
  await page.evaluate(()=>show({aiEnabled:true,canPurchaseDomains:true,meteredSuggestions:true,preparationOnly:false}));
  const suggest=page.getByRole('button',{name:dictionary.domainSuggest,exact:true});
  await page.getByText(dictionary.domainAiQuota,{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await suggest.evaluate(button=>{button.click();button.click();});
  await page.getByText(names[0],{exact:true}).waitFor();
  assert.equal(requests.length,1);assert.equal(await page.locator('[data-domain-retain]').isEnabled(),false);
  await suggest.click();await page.getByText('silex-nord.fr',{exact:true}).waitFor();
  assert.deepEqual(requests[1].body.previousDomains,names);
  await page.getByRole('button',{name:dictionary.domainVerify,exact:true}).click();
  await page.locator('[data-domain-retain]').click();
  assert.deepEqual(await page.evaluate(()=>selected.map(item=>[item.domain,item.mode,item.registrationAllowed])),[['silex-nord.fr','ai',false]]);
  assert.deepEqual(requests.map(r=>r.path),['/api/sites/domains/suggest','/api/sites/domains/suggest','/api/sites/domains/lookup']);
  await page.evaluate(()=>show({aiEnabled:false,canPurchaseDomains:false,preparationOnly:false}));
  await page.getByText(dictionary.domainConnectOnly).waitFor();
  assert.equal(await page.locator('[data-domain-mode="ai"]').count(),0);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

for(const engine of[require('@playwright/test').chromium,require('@playwright/test').webkit])test(engine.name()+' professional domain selection checks availability and retains locally without AI, ordering or infrastructure',{timeout:45000},async()=>{
 const browser=await engine.launch();try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),requests=[],errors=[];
  page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
   const request=route.request(),pathname=new URL(request.url()).pathname;requests.push({pathname,method:request.method(),body:request.postDataJSON()});
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0;background:#0b1429;color:#eef4ff;font:14px/1.5 system-ui,sans-serif}main{height:100dvh;padding:12px;max-width:100%}'+fs.readFileSync(choose('app/dashboard/sites/DomainSelection.module.css'),'utf8')+'</style><main></main>'});
   if(pathname!=='/api/sites/domains/lookup')return route.abort();
   const domain=request.postDataJSON().domains[0],checkedAt=new Date().toISOString();
   const state=domain==='incertain.fr'?{status:'unknown',reason:'provider_unavailable',evidence:null,premium:null}
     :domain==='indisponible.fr'?{status:'unavailable',reason:'already_registered',evidence:'registrar_offer',premium:false}
     :{status:'available',reason:'registrable',evidence:'registrar_offer',premium:false};
   return route.fulfill({json:{ok:true,accountId:ACCOUNT,registrationAllowed:false,checkedAt,results:[{domain,asciiDomain:domain,...state,checkedAt,expiresAt:new Date(Date.now()+(state.status==='unknown'?30000:300000)).toISOString(),provider:'ovhcloud',registrationAllowed:false}]}});
  });
  await page.goto('https://studio.example.test/studio');await page.addScriptTag({content:bundle});
  const capture=async name=>{
    for (const width of [1440,320,768,390]) {
      await page.setViewportSize({width,height:width===390?844:width===320?568:800});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
      assert.deepEqual(await page.locator('button, a, input').evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().right>innerWidth+1||n.getBoundingClientRect().left< -1).map(n=>n.innerText)),[]);
      if(width===1440||width===390)await page.screenshot({path:path.join(output,engine.name()+'-domain-'+name+'-'+width+'.png')});
    }
  };
  // On each scoped mount the panel focuses its heading on the next frame.
  // Let that focus land before WebKit selects and replaces the input text.
  await page.locator('[data-domain-selection] h2:focus').waitFor();
  assert.equal(await page.locator('[data-domain-mode="ai"]').count(),0);
  assert.equal(await page.locator('[data-domain-selection]').getAttribute('data-mode'),'choose');
  assert.equal(await page.locator('[data-domain-commercial]').textContent(),dictionary.domainPreparationOnly);
  for(const [domain,status,hint] of [['incertain.fr','unknown',dictionary.domainUnknownHint],['indisponible.fr','unavailable',dictionary.domainUnavailableHint]]){
   await page.getByLabel(dictionary.domainName,{exact:true}).fill(domain);
   await page.getByRole('button',{name:dictionary.domainVerify,exact:true}).click();
   const result=page.locator(`[data-domain-result][data-availability="${status}"]`);
   await result.getByText(dictionary['domainStatus_'+status],{exact:true}).waitFor();
   assert.equal(await result.locator('p').textContent(),hint);
   assert.equal(await page.locator('[data-domain-retain]').isEnabled(),false);
   assert.deepEqual(await page.evaluate(()=>selected),[]);
  }
  await page.getByLabel(dictionary.domainName,{exact:true}).fill('atelier-lorme.fr');
  assert.equal(await page.locator('[data-domain-retain]').isEnabled(),false);
  await page.getByRole('button',{name:dictionary.domainVerify,exact:true}).click();
  await page.locator('[data-domain-result][data-availability="available"]').waitFor();
  await capture('preparation');
  await page.locator('[data-domain-retain]').click();
  const chosen=await page.evaluate(()=>selected[0]);
  assert.equal(chosen.domain,'atelier-lorme.fr');assert.equal(chosen.mode,'choose');assert.equal(chosen.ownership,'unverified');assert.equal(chosen.registrationAllowed,false);
  await page.locator('[data-domain-mode="existing"]').click();
  await page.getByLabel(dictionary.domainName,{exact:true}).fill('mon-domaine.fr');
  assert.equal(await page.locator('[data-domain-commercial]').textContent(),dictionary.domainExistingNoOrder);
  await capture('owned');
  await page.locator('[data-domain-retain]').click();
  const owned=await page.evaluate(()=>selected[1]);
  assert.equal(owned.mode,'existing');assert.equal(owned.domain,'mon-domaine.fr');assert.equal(owned.availability,null);assert.equal(owned.registrationAllowed,false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  // The DNS-only release keeps subdomains eligible for DNS without proposing an order.
  await page.evaluate(()=>show({storageKey:null,transferKey:'test-a',canPurchaseDomains:false,preparationOnly:false}));
  await page.getByText(dictionary.domainConnectOnly).waitFor();
  await page.locator('[data-domain-selection][data-mode="existing"] h2:focus').waitFor();
  assert.equal(await page.locator('[data-domain-mode]').count(),0);
  const field=page.getByLabel(dictionary.domainName,{exact:true});
  await field.fill('www.atelier-lorme.co.uk');
  assert.equal(await field.inputValue(),'www.atelier-lorme.co.uk');
  await page.locator('[data-guide-start]').click();
  await page.getByText(dictionary.domainTransferRoot).waitFor();
  assert.equal(await page.locator('[data-domain-retain]').isEnabled(),true);
  await field.fill('atelier-lorme.fr');
  assert.equal(await field.inputValue(),'atelier-lorme.fr');
  await capture('connect');
  await page.locator('[data-guide-start]').click();
  const transfer=page.locator('[data-domain-transfer]');
  await page.locator('[data-domain-transfer][data-step="1"]').waitFor();
  assert.match(await transfer.innerText(),/8 jours.+22 jours/su);
  assert.match(await transfer.innerText(),/MX.+SPF.+DKIM.+DMARC/su);
  assert.equal(await transfer.locator('input,textarea,form').count(),0);
  await capture('preparer');
  await transfer.locator('[data-guide-next]').click();
  const official=transfer.locator('[data-ovh-order]');
  assert.equal(await official.getAttribute('href'),'https://www.ovhcloud.com/fr/domains/domain-transfer/');
  assert.equal(await official.getAttribute('rel'),'noopener noreferrer');
  assert.match(await transfer.innerText(),/AUTH\/INFO.+EPP/su);
  assert.equal(await transfer.locator('input,textarea,form').count(),0);
  await capture('demande');
  await official.scrollIntoViewIfNeeded();
  const link=await official.boundingBox();
  assert.ok(link && link.y>=0 && link.y+link.height<=844);
  await transfer.locator('[data-guide-next]').click();
  await page.locator('[data-domain-transfer][data-step="3"]').waitFor();
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('test-a:transfer-guide:v1:'+selected[0].accountId))),{domain:'atelier-lorme.fr',step:3});
  await page.reload();await page.addScriptTag({content:bundle});
  await page.evaluate(()=>show({storageKey:null,transferKey:'test-b',canPurchaseDomains:false,preparationOnly:false}));
  await page.getByText(dictionary.domainConnectOnly).waitFor();
  assert.equal(await page.locator('[data-guide-resume]').count(),0);
  await page.evaluate(()=>show({storageKey:null,transferKey:'test-a',canPurchaseDomains:true,preparationOnly:false}));
  await page.locator('[data-guide-resume]').click();
  await page.locator('[data-domain-transfer][data-step="3"]').waitFor();
  await capture('retour');
  assert.equal(await page.evaluate(()=>selected.length),0);
  await page.locator('[data-domain-retain]').click();
  assert.equal(await page.evaluate(()=>selected[0].mode),'existing');
  assert.equal(await page.evaluate(()=>selected[0].domain),'atelier-lorme.fr');
  assert.equal(await page.evaluate(()=>selected[0].ownership),'unverified');
  assert.equal(await page.evaluate(()=>selected[0].registrationAllowed),false);
  assert.equal(await page.evaluate(()=>localStorage.getItem('test-a:transfer-guide:v1:'+selected[0].accountId)),null);
  assert.deepEqual(requests.filter(item=>item.pathname.startsWith('/api/')),['incertain.fr','indisponible.fr','atelier-lorme.fr'].map(domain=>({pathname:'/api/sites/domains/lookup',method:'POST',body:{domains:[domain]}})));
  await page.reload();
  await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/SiteQuickCreate.module.css'),'utf8')+'main{display:grid;place-items:center}details p{font-size:13px}'});
  await page.addScriptTag({content:dnsBundle});
  await page.locator('[data-site-domain-status="waiting_dns"] details[open]').waitFor();
  assert.equal(await page.locator('details dl').count(),3);
  assert.equal(await page.locator('details code').first().textContent(),'ovhcontrol.mon-domaine.fr');
  await capture('dns');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
