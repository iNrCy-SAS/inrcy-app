import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {DOMAIN_REGISTRATION_KEYS,SITE_MEDIA_KEYS,PRE_DOMAIN_UI_CATALOGUE_HASHES,dashboardCatalogueBeforeProfessionalContacts} from './domain-registration-catalogue-baseline.fixture.mjs';
import {modules,choose,ACCOUNT,OTHER,LAUNCH,DOMAIN,BILLING_AT,state,browserCode,require} from './domain-registration-ui.fixture.mjs';
const client=modules()('app/dashboard/sites/domainRegistrationClient.ts');
test('included-domain entry is limited to the exact retained choose/AI selection, before verification and LIVE',()=>{
 const launch={id:LAUNCH,domain:DOMAIN,live:false,ownership:'unverified',status:'needs_verification'};assert.equal(client.canShowDomainRegistration(launch,'choose',DOMAIN),true);assert.equal(client.canShowDomainRegistration(launch,'ai',DOMAIN),true);
 for(const[l,m,d]of[[launch,'existing',DOMAIN],[launch,undefined,DOMAIN],[launch,'choose','other.fr'],[{...launch,live:true},'choose',DOMAIN],[{...launch,ownership:'verified'},'choose',DOMAIN],[{...launch,status:'waiting_tls'},'choose',DOMAIN]])assert.equal(client.canShowDomainRegistration(l,m,d),false);
});
test('safe state binds account, launch, domain, quote hashes and real amounts without exposing operator contacts',()=>{
 const valid=state({quote:true});assert.equal(client.parseDomainRegistrationState(valid,ACCOUNT,LAUNCH,DOMAIN),valid);
 for(const mutate of[s=>s.accountId=OTHER,s=>s.quote.launchId=OTHER,s=>s.quote.domain='foreign.fr',s=>s.quote.quote.accountId=OTHER,s=>s.quote.quote.registrationInclTaxCents++,s=>s.quote.registrant={},s=>s.quote.contracts=[],s=>s.quote.quote.registrantHash='invalid',s=>s.quote.quote.contractsHash='invalid',s=>s.billing.amountCents++,s=>s.billing.nextBillingAt='invalid',s=>s.billing.status='paid']){const s=structuredClone(valid);mutate(s);assert.throws(()=>client.parseDomainRegistrationState(s,ACCOUNT,LAUNCH,DOMAIN),e=>e.code==='SITE_INVALID_RESPONSE');}
 const contradictory=state({quote:true,order:'registered'});contradictory.order.renewalState='pending';assert.throws(()=>client.parseDomainRegistrationState(contradictory,ACCOUNT,LAUNCH,DOMAIN),e=>e.code==='SITE_INVALID_RESPONSE');
 const leaked=state({quote:true,order:'registered'});leaked.order.receipt.contactId=7;assert.throws(()=>client.parseDomainRegistrationState(leaked,ACCOUNT,LAUNCH,DOMAIN),e=>e.code==='SITE_INVALID_RESPONSE');
});
test('all dashboard catalogues keep all old messages and add the same localized registration vocabulary',()=>{
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
 const {keys: siteCreationKeys, legalKeys, locales} = JSON.parse(fs.readFileSync(new URL('./page-selection-catalogue-baseline.json', import.meta.url), 'utf8'));
 assert.deepEqual(Object.keys(PRE_DOMAIN_UI_CATALOGUE_HASHES).sort(),Object.keys(locales).sort(),'registration and page selection cover the same locales');
 assert.equal(DOMAIN_REGISTRATION_KEYS.length,65);
 assert.equal(SITE_MEDIA_KEYS.length,3);
 const additions = new Set([...DOMAIN_REGISTRATION_KEYS, ...SITE_MEDIA_KEYS, ...siteCreationKeys]);
 for (const [locale,expectedHash] of Object.entries(PRE_DOMAIN_UI_CATALOGUE_HASHES)) {
   const current=JSON.parse(fs.readFileSync(choose(`messages/${locale}/dashboard.json`),'utf8'));
   assert.deepEqual(Object.keys(current.siteLegal).sort(),[...legalKeys].sort(),locale+' legal catalogue keys');
   for(const key of legalKeys) assert.ok(typeof current.siteLegal[key]==='string' && current.siteLegal[key].trim(),locale+' siteLegal.'+key);
   delete current.siteLegal;
   for (const key of additions) {
     assert.ok(typeof current.siteWorkspace[key]==='string' && current.siteWorkspace[key].trim(),locale+' '+key);
     delete current.siteWorkspace[key];
   }
   const previous = dashboardCatalogueBeforeProfessionalContacts(current, locale);
   assert.equal(createHash('sha256').update(JSON.stringify(canonical(previous))).digest('hex'),expectedHash,locale+' entire original catalogue must be preserved');
 }
});
async function browser(initial,action,{clock=false}={}){const{chromium}=require('@playwright/test'),b=await chromium.launch({headless:true});try{const p=await b.newPage({viewport:{width:390,height:844}}),errors=[];p.setDefaultTimeout(5000);p.on('pageerror',e=>errors.push(e.message));const css=fs.readFileSync(choose('app/dashboard/sites/DomainRegistrationPanel.module.css'),'utf8');await p.route('**/*',route=>route.request().url()==='https://ui.example.test/'?route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><style>'+css+'</style></head><body style="margin:0"><div id="root"></div></body></html>'}):route.abort());await p.goto('https://ui.example.test/');if(clock){await p.clock.install();await p.clock.pauseAt(new Date(Date.now()+1000));}await p.addScriptTag({content:browserCode(initial)});await p.locator('[data-domain-registration]').waitFor();await p.waitForFunction(()=>api.requests.length>0&&busyChanges.at(-1)===false);await action(p);assert.deepEqual(errors,[]);}finally{await b.close();}}

test('quote requires a human request without contacts and one unchecked payment consent; duplicate clicks send one exact approval',{timeout:60000},async()=>{
 await browser(state(),async p=>{await p.getByRole('button',{name:'registrationGetQuote',exact:true}).waitFor();assert.equal(await p.locator('form,input,select,textarea,address').count(),0);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);
 await p.evaluate(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='registrationGetQuote');button.click();button.click();});await p.getByRole('button',{name:'registrationApprove',exact:true}).waitFor();assert.equal(await p.locator('input[type=checkbox]').count(),1);assert.equal(await p.locator('input[type=checkbox]:checked').count(),0);assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).isEnabled(),false);assert.equal(await p.locator('dd').nth(2).textContent(),new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format(12));
 assert.equal(await p.locator('form,select,textarea,address').count(),0);assert.equal(await p.locator('input:not([type=checkbox])').count(),0);
 await p.getByLabel('registrationBillingAccept',{exact:true}).check();await p.evaluate(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='registrationApprove');button.click();button.click();});await p.getByRole('heading',{name:'registrationApproved',exact:true}).waitFor();
 assert.equal(await p.getByRole('button',{name:'registrationReviewOrder',exact:true}).count(),0);
 assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.action?.action==='resume').length),0);
 const requests=await p.evaluate(()=>api.requests);const quotes=requests.filter(r=>r.action?.action==='quote');assert.equal(quotes.length,1);assert.deepEqual(Object.keys(quotes[0].action).sort(),['action','idempotencyKey','launchId']);const approvals=requests.filter(r=>r.action?.action==='approve');assert.equal(approvals.length,1);assert.deepEqual(approvals[0].action.approval,{quoteHash:'e'.repeat(64),policyHash:'a'.repeat(64),billingAccepted:true,nextBillingAt:BILLING_AT,amountCents:1200});assert.equal(await p.evaluate(()=>localStorage.length+sessionStorage.length),0);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 await p.evaluate(account=>mount(account),OTHER);await p.getByRole('alert').waitFor();assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).count(),0);assert.equal(await p.evaluate(()=>api.requests.at(-1).account),OTHER);
 });
});

test('registered is not DNS/TLS LIVE and cannot continue before renewal management is verified',{timeout:60000},async()=>{
 const pending=state({quote:true,order:'registered'});pending.order.renewalReady=false;pending.order.renewalState='pending';await browser(pending,async p=>{await p.getByText('registrationRenewalPending',{exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'domainLaunchContinue',exact:true}).count(),0);await p.getByRole('button',{name:'registrationReviewOrder',exact:true}).click();await p.getByRole('button',{name:'domainLaunchContinue',exact:true}).waitFor();assert.equal(await p.evaluate(()=>globalThis.continued??0),0);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.action?.action==='approve').length),0);});
});

test('cancellation permits only a new human quote and never reuses payment consent',{timeout:60000},async()=>{
 const original=state({quote:true,order:'approved'});await browser(original,async p=>{await p.getByRole('button',{name:'registrationCancel',exact:true}).click();await p.getByRole('button',{name:'registrationGetQuote',exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).count(),0);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.action?.action==='quote').length),0);
 await p.getByRole('button',{name:'registrationGetQuote',exact:true}).click();await p.getByRole('button',{name:'registrationApprove',exact:true}).waitFor();const quote=await p.evaluate(()=>api.requests.find(r=>r.action?.action==='quote'));assert.notEqual(quote.action.idempotencyKey,original.quote.idempotencyKey);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.action?.action==='approve').length),0);assert.equal(await p.locator('input[type=checkbox]:checked').count(),0);
 });
 const latest=state({quote:true,order:'cancelled'});latest.quote.id=OTHER;latest.quote.quote.id=OTHER;await browser(latest,async p=>{await p.getByRole('button',{name:'registrationApprove',exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'registrationGetQuote',exact:true}).count(),0);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);});
});

test('resuming a previously approved purchase never looks like a read-only status check',async()=>{
 const initial=state({quote:true,order:'approved'});
 initial.billing.status='approved';
 await browser(initial,async p=>{
   const send=p.getByRole('button',{name:'registrationApprove',exact:true});await send.waitFor();
   assert.ok(await send.isEnabled());
   assert.equal(await p.getByRole('button',{name:'registrationReviewOrder',exact:true}).count(),0);
   assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);
   await send.click();
   await p.waitForFunction(()=>api.requests.some(r=>r.action?.action==='resume'));
   assert.deepEqual(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').map(r=>r.action.action)),['resume']);
 });
 initial.quote.quote.expiresAt=new Date(Date.now()-60000).toISOString();
 await browser(initial,async p=>{
   const send=p.getByRole('button',{name:'registrationApprove',exact:true});await send.waitFor();
   assert.equal(await send.isEnabled(),false);
   assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);
 });
});

test('lost approval ACK and all pending supplier states cannot offer or send another order',{timeout:60000},async()=>{
 await browser(state({quote:true}),async p=>{await p.getByRole('button',{name:'registrationApprove',exact:true}).waitFor();await p.evaluate(()=>api.failApprove=true);await p.getByLabel('registrationBillingAccept',{exact:true}).check();await p.getByRole('button',{name:'registrationApprove',exact:true}).click();await p.getByRole('alert').waitFor();assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).count(),0);await p.getByRole('button',{name:'registrationReadState',exact:true}).click();await p.evaluate(()=>api.refreshComplete=true);await p.getByRole('button',{name:'registrationReviewOrder',exact:true}).click();await p.getByText('registrationRegistered',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.action?.action==='approve').length),1);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.action?.action==='refresh').length),1);});
 for(const phase of ['ordered','unknown','checkout_requested','needs_attention'])await browser(state({quote:true,order:phase}),async p=>{await p.getByText(phase==='needs_attention'?'registrationReviewOrder':'registrationOrderPending',{exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).count(),0);assert.equal(await p.getByRole('button',{name:'registrationGetQuote',exact:true}).count(),0);assert.equal(await p.locator('input').count(),0);assert.equal(await p.getByText('registrationUncertain',{exact:true}).count(),['unknown','needs_attention'].includes(phase)?1:0);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);});
});

test('wrong account, unavailable registration and expired quotes never enable ordering',{timeout:60000},async()=>{
 await browser({...state({quote:true}),accountId:OTHER},async p=>{await p.getByRole('alert').waitFor();assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).count(),0);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);});
 await browser(state({allowed:false}),async p=>{await p.getByText('registrationUnavailable',{exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'registrationGetQuote',exact:true}).count(),0);});
 const expired=state({quote:true});expired.quote.quote.expiresAt=new Date(Date.now()-10000).toISOString();await browser(expired,async p=>{await p.getByRole('button',{name:'registrationApprove',exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).isEnabled(),false);assert.equal(await p.getByLabel('registrationBillingAccept',{exact:true}).isEnabled(),false);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);});
});

test('ordering needs future billing, matching TTC amount and a new explicit domain/payment consent after a quote change',{timeout:60000},async()=>{
 for(const initial of[state({quote:true,billing:false}),(()=>{const s=state({quote:true});s.billing.nextBillingAt=new Date(Date.now()-60000).toISOString();return s;})()])await browser(initial,async p=>{
  await p.getByText('registrationBillingUnavailable',{exact:true}).waitFor();assert.equal(await p.getByLabel('registrationBillingAccept',{exact:true}).isEnabled(),false);assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).isEnabled(),false);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);
 });
 await browser(state({quote:true}),async p=>{
  await p.getByRole('button',{name:'registrationApprove',exact:true}).waitFor();assert.equal(await p.locator('section[aria-label="registrationBillingTitle"] time').getAttribute('datetime'),BILLING_AT);assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).isEnabled(),false);
  await p.getByLabel('registrationBillingAccept',{exact:true}).check();assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).isEnabled(),true);
  await p.evaluate(()=>{api.state.billing.nextBillingAt=new Date(Date.parse(api.state.billing.nextBillingAt)+86400000).toISOString();});await p.getByRole('button',{name:'registrationReadState',exact:true}).click();await p.waitForFunction(()=>document.querySelectorAll('input[type="checkbox"]:checked').length===0);assert.equal(await p.getByRole('button',{name:'registrationApprove',exact:true}).isEnabled(),false);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);
 });
});

test('pending supplier orders refresh silently every minute and on focus, never overlap or reorder, and stop after registration or close',{timeout:60000},async()=>{
 await browser(state({quote:true,order:'ordered'}),async p=>{
  await p.getByText('registrationOrderPending',{exact:true}).waitFor();await p.waitForFunction(()=>busyChanges.at(-1)===false);const busy=await p.evaluate(()=>[...busyChanges]);
  await p.evaluate(()=>api.holdRefresh=true);await p.clock.fastForward(59_999);assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.action?.action==='refresh').length),0);
  await p.clock.fastForward(1);await p.waitForFunction(()=>api.activeRefresh===1);await p.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('focus'));});await p.clock.fastForward(120_000);
  assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.action?.action==='refresh').length),1);assert.deepEqual(await p.evaluate(()=>busyChanges),busy);assert.equal(await p.getByRole('button',{name:'registrationReviewOrder',exact:true}).isEnabled(),true);
  await p.evaluate(()=>{api.holdRefresh=false;api.releaseRefresh();});await p.waitForFunction(()=>api.activeRefresh===0);await p.evaluate(()=>{api.refreshComplete=true;window.dispatchEvent(new Event('focus'));});await p.getByText('registrationRegistered',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>api.maxActiveRefresh),1);assert.deepEqual(await p.evaluate(()=>busyChanges),busy);assert.equal(await p.evaluate(()=>globalThis.continued??0),0);
  const requests=await p.evaluate(()=>api.requests.filter(r=>r.method==='POST'));assert.equal(requests.length,2);for(const request of requests)assert.deepEqual(request.action,{action:'refresh',orderId:'70000000-0000-4000-8000-000000000007',launchId:LAUNCH});
  await p.clock.fastForward(180_000);await p.evaluate(()=>window.dispatchEvent(new Event('focus')));assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),2);
 },{clock:true});
 await browser(state({quote:true,order:'unknown'}),async p=>{
  await p.getByText('registrationOrderPending',{exact:true}).waitFor();const before=await p.evaluate(()=>api.requests.length);await p.evaluate(()=>unmount());await p.clock.fastForward(180_000);await p.evaluate(()=>window.dispatchEvent(new Event('focus')));assert.equal(await p.evaluate(()=>api.requests.length),before);
 },{clock:true});
 await browser(state({quote:true,order:'checkout_requested'}),async p=>{
  await p.getByText('registrationOrderPending',{exact:true}).waitFor();await p.evaluate(()=>{api.refreshCode='SITE_ACCOUNT_CHANGED';window.dispatchEvent(new Event('focus'));});await p.getByRole('alert').waitFor();const before=await p.evaluate(()=>api.requests.length);await p.clock.fastForward(180_000);await p.evaluate(()=>window.dispatchEvent(new Event('focus')));assert.equal(await p.evaluate(()=>api.requests.length),before);
 },{clock:true});
 await browser(state({quote:true,order:'needs_attention'}),async p=>{
  await p.getByText('registrationUncertain',{exact:true}).waitFor();assert.equal(await p.getByText('registrationOrderPending',{exact:true}).count(),0);await p.clock.fastForward(180_000);await p.evaluate(()=>window.dispatchEvent(new Event('focus')));assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);
 },{clock:true});
});

test('localized payment-only confirmation and pending order remain full-page on mobile and desktop in Chromium and WebKit',{timeout:60000},async()=>{
 const dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
 const output=path.resolve('..','preparation-qa');fs.mkdirSync(output,{recursive:true});
 for(const engine of[require('@playwright/test').chromium,require('@playwright/test').webkit]){
  const b=await engine.launch();try{
   const p=await b.newPage(),errors=[];p.setDefaultTimeout(5000);p.on('pageerror',error=>errors.push(error.message));
   const css=fs.readFileSync(choose('app/dashboard/sites/DomainRegistrationPanel.module.css'),'utf8');
   await p.route('**/*',route=>route.request().url()==='https://ui.example.test/'?route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0;background:#0b1429;color:#eef4ff;font:14px/1.5 system-ui,sans-serif}main{width:calc(100% - 32px);max-width:1320px;margin:64px auto 0}@media(max-width:640px){main{margin-top:16px}}'+css+'</style><main><div id="root"></div></main>'}):route.abort());
   await p.goto('https://ui.example.test/');await p.addScriptTag({content:browserCode(state({quote:true}),{localized:true,withBack:true})});
   const billing=p.getByRole('region',{name:dictionary.registrationBillingTitle,exact:true});await billing.waitFor();const billingDate=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long'}).format(new Date(BILLING_AT));
   assert.ok((await billing.textContent()).includes('12,00 €'));assert.ok((await billing.textContent()).includes(billingDate));const confirmation=await p.locator('.billingAcceptance').textContent();assert.ok(confirmation.includes(billingDate));assert.ok(confirmation.includes(DOMAIN),'the single checkbox explicitly confirms this exact domain');assert.equal(await p.getByRole('button',{name:dictionary.registrationApprove,exact:true}).isEnabled(),false);
   for(const width of[1440,390]){
    await p.setViewportSize({width,height:width===390?844:768});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);const panel=await p.locator('[data-domain-registration]').boundingBox();const columns=await Promise.all(['quote','confirmation'].map(name=>p.locator(`[data-domain-registration-column="${name}"]`).boundingBox()));
    assert.equal(await p.locator('[role="dialog"]').count(),0);assert.equal(await p.locator('[data-domain-registration]').evaluate(node=>getComputedStyle(node).position),'static');assert.equal(await p.locator('form,select,textarea,address,input:not([type=checkbox])').count(),0);
    if(width===1440){assert.equal(panel.width,1320);assert.ok(panel.height<=640,'desktop payment fits the useful 1320x640 area');assert.ok(Math.abs(columns[0].y-columns[1].y)<1,'price and payment stay side by side');const cta=await p.getByRole('button',{name:dictionary.registrationApprove,exact:true}).boundingBox();assert.ok(cta.y>=0&&cta.y+cta.height<=768,'financial approval is visible without scrolling');}else assert.ok(columns[1].y>=columns[0].y+columns[0].height,'mobile keeps price then payment');
    assert.equal(await p.locator('input[type="checkbox"]').count(),1);await p.screenshot({path:path.join(output,engine.name()+'-domain-confirmation-'+width+'.png'),fullPage:true});
   }
   const before=await p.evaluate(()=>api.requests.length);await p.getByRole('button',{name:dictionary.generationBack,exact:false}).click();assert.equal(await p.evaluate(()=>globalThis.backed),1);assert.equal(await p.evaluate(()=>api.requests.length),before);
   for(const [suffix,initial]of [['holder',state()],['order-pending',state({quote:true,order:'ordered'})]]){
    await p.evaluate(next=>{api.state=next;},initial);await p.getByRole('button',{name:dictionary.registrationReadState,exact:true}).click();await p.locator(suffix==='holder'?'[data-domain-quote-request]':'[data-domain-order-pending]').waitFor();
    for(const width of[1440,390]){await p.setViewportSize({width,height:width===390?844:768});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);assert.equal(await p.locator('input,form,select,textarea,address').count(),0);assert.equal(await p.getByRole('button',{name:dictionary.registrationApprove,exact:true}).count(),0);if(suffix==='order-pending'){
      assert.equal(await p.getByRole('button',{name:dictionary.registrationGetQuote,exact:true}).count(),0);assert.equal(await p.locator('.intro').count(),0);assert.equal(await p.getByRole('heading',{name:dictionary.registrationOrderPending,exact:true}).count(),1);assert.equal(await p.getByRole('button',{name:dictionary.registrationReviewOrder,exact:true}).count(),1);assert.equal(await p.getByRole('button',{name:dictionary.registrationReadState,exact:true}).count(),0);
      assert.equal(await p.locator('.billing p').textContent(),dictionary.registrationBillingPending.replace('{amount}','12,00 €').replace('{date}',billingDate));
      assert.ok((await p.locator('[data-domain-order-pending]').textContent()).includes(dictionary.registrationOvhPending));
    }await p.screenshot({path:path.join(output,engine.name()+'-domain-'+suffix+'-'+width+'.png'),fullPage:true});}
   }
   assert.equal(await p.evaluate(()=>api.requests.filter(r=>r.method==='POST').length),0);assert.deepEqual(errors,[]);
  }finally{await b.close();}
 }
});
