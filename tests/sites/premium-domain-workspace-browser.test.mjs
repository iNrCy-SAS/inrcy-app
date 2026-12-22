import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ACCOUNT,REVISION,choose,modules,require,ts} from './page-selection.fixture.mjs';
import {compositionProject} from './composition-renderer.fixture.mjs';
import {BILLING_AT,DOMAIN,LAUNCH,state} from './domain-registration-ui.fixture.mjs';

const dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
const fixture=fs.readFileSync(choose('tests/sites/new-project-from-dna-browser.test.mjs'),'utf8');
const harness=fixture.slice(fixture.indexOf('function workspaceBundle('),fixture.indexOf("\ntest('the recovered dashboard"))
 .replace("else if (target.endsWith('.tsx'))", "else if (['/DomainSelection.tsx','/DomainRegistrationPanel.tsx','/SiteDomainLaunchStatus.tsx'].some(name=>target.endsWith(name))) collect(target); else if (target.endsWith('.tsx'))")
 .replace('aliases[file][id] = target;', "aliases[file][id] = sheets[base] ? base : target;");
const sheets={};
for(const name of ['SiteQuickCreate','SiteWorkspaceLoading','DomainSelection','DomainRegistrationPanel','SiteCreateMedia','SiteConstructionProgress','SitePageSubscription']){
 const file='app/dashboard/sites/'+name+'.module.css';
 const css=require('lightningcss').transform({filename:file,code:fs.readFileSync(choose(file)),cssModules:true});
 sheets[file]={text:css.code.toString(),classes:Object.fromEntries(Object.entries(css.exports).map(([k,v])=>[k,v.name]))};
}
const compiled=new Function('choose','ts','fs','path','dictionary','ACCOUNT','REVISION','entry','require','sheets',harness+';return workspaceBundle(false,true,true);')(
  choose,ts,fs,path,dictionary,ACCOUNT,REVISION,'app/dashboard/sites/SiteQuickCreate.tsx',require,sheets);
const extras=Object.fromEntries(Object.entries(sheets).map(([key,v])=>[key,'module.exports={__esModule:true,default:'+JSON.stringify(v.classes)+'};']));
extras.tldts=fs.readFileSync(choose('node_modules/tldts/dist/index.cjs.min.js'),'utf8');
const bundle=compiled.replace(' const fields=',()=>(' Object.assign(sources,'+JSON.stringify(extras)+'); const fields='));
const output=process.env.INRCY_DOMAIN_WORKSPACE_SCREENSHOTS;
const data=modules(),drafts=data('app/dashboard/sites/siteQuickCreateDraft.ts');
function draft(){
 const source=compositionProject('graphic',false);
 const program=data('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
 const ids=new Set(program.pages.map(page=>page.id));
 source.pages=source.pages.filter(page=>ids.has(page.id));
 source.artDirection.sections=source.artDirection.sections.filter(page=>ids.has(page.pageId));
 Object.assign(source,{creationProgram:{version:2,id:program.id},designIdentity:'dynamic',designSystem:'dynamique-4',title:'Atelier Lorme'});
 const project=data('lib/sites/generatedProject.ts').parseGeneratedSite(source);
 assert.ok(project);
 return drafts.encodeSiteQuickDraft({...drafts.emptySiteQuickDraft(ACCOUNT),enrichmentComplete:true,
  result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project}});
}
const styles='*{box-sizing:border-box}body{margin:0;color:#f4f6ff;background:linear-gradient(124deg,#0a1c36,#16172d);font:15px/1.45 system-ui,sans-serif}main{height:100dvh;padding:14px;display:grid;min-width:0}button,input,textarea{font:inherit}'+Object.values(sheets).map(v=>v.text).join('\n');

const {chromium,webkit}=require('@playwright/test');
for(const engine of [chromium,webkit])test(engine.name()+' generated site opens full-page domain review and returns without an order or publication',{timeout:120000},async()=>{
 const browser=await engine.launch();
 try{
  for(const viewport of [{width:1440,height:900},{width:390,height:844},{width:320,height:568},{width:768,height:1024}]){
   const page=await browser.newPage({viewport,locale:'fr-FR'});
   const errors=[],unexpected=[];
   page.setDefaultTimeout(12000);
   page.on('pageerror',err=>errors.push(err.message));
   await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),p=url.pathname;
    if(url.origin==='https://studio.example.test'&&req.method()==='GET'){
     if(p==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+styles+'</style></head><body><main></main></body></html>'});
     const data={'/api/sites/drafts':{draft:null},'/api/sites/direct':{site:null,publication:null},
      '/api/sites/page-subscription':{maxPages:4,paidPages:4,canManage:true,pending:null,invoice:null},
      '/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal:null},
      '/api/sites/direct/news-widget':{widget:null},'/api/sites/media':{items:[],nextOffset:null}}[p];
     if(data)return route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
    }
    if(req.method()==='GET'&&req.resourceType()==='image')return route.fulfill({contentType:'image/png',body:fs.readFileSync(choose('public/agent/terrasse-preview.png'))});
    unexpected.push(req.method()+' '+p);
    return route.abort();
   });
   const capture=async name=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    if(output&&engine===chromium&&[390,1440].includes(viewport.width)){fs.mkdirSync(output,{recursive:true});await page.screenshot({path:path.join(output,'parcours-'+viewport.width+'-'+name+'.png')});}
    assert.deepEqual(errors,[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    const dialog=page.locator('dialog[data-site-domain-workspace][open]');
    if(await dialog.count()){
     const box=await dialog.boundingBox();
     assert.ok(box.width>=viewport.width-2&&box.height>=viewport.height-2,JSON.stringify(box));
     assert.deepEqual(await dialog.locator('button,input,a').evaluateAll(nodes=>nodes.filter(n=>{
      const box=n.getBoundingClientRect();return box.width>0&&(box.right>innerWidth+1||box.left< -1);
     }).map(n=>n.innerText)),[]);
    }
   };
   try {
    await page.goto('https://studio.example.test/studio');
    await page.evaluate(([key,raw])=>{
     localStorage.setItem(key,raw);
     window.siteAllowance={wallet:'studio',limit:2530,remaining:2030,nextEligibleAt:null,generationCost:500,editCost:5};
     window.siteGenerationWindow={available:false,pending:false,nextEligibleAt:new Date(Date.now()+30*86400000).toISOString(),reason:'cooldown'};
    },[drafts.quickDraftKey('studio'),draft()]);
    await page.addScriptTag({content:bundle});
    const open=page.getByRole('button',{name:dictionary.domainPublishTitle,exact:true});
    await open.waitFor();
    await page.locator('[data-site-result-thumbnail] iframe').waitFor();
    await capture('1-site');
    await open.click();
    const dialog=page.locator('dialog[data-site-domain-workspace][open]');
    await dialog.locator('[data-domain-selection]').waitFor();
    // Purchasing a domain does not grant access to the pilot-only AI endpoint.
    assert.deepEqual(await dialog.locator('[data-domain-mode]').evaluateAll(nodes=>nodes.map(node=>node.dataset.domainMode)),['choose','existing']);
    await capture('2-domaine');
    await dialog.locator('[data-domain-mode="existing"]').click();
    await dialog.getByLabel(dictionary.domainName,{exact:true}).fill('atelier-lorme.fr');
    await dialog.getByLabel(dictionary.domainName,{exact:true}).blur();
    await capture('3-existant');
    await dialog.locator('[data-domain-retain]').click();
    await dialog.getByRole('heading',{name:'atelier-lorme.fr',exact:true}).waitFor();
    const confirm=dialog.getByRole('button',{name:dictionary.domainConfirmSelection.replace('{domain}','atelier-lorme.fr'),exact:true});
    assert.equal(await confirm.isEnabled(),true);
    await capture('4-recapitulatif');
    await dialog.getByRole('button',{name:dictionary.generationBack,exact:true}).click();
    await open.waitFor();
    assert.equal(await dialog.count(),0);
    await page.getByText('atelier-lorme.fr',{exact:false}).waitFor();
    await capture('5-retour');
    await open.click();
    await confirm.waitFor();
    await dialog.getByRole('button',{name:dictionary.domainEditSelection,exact:true}).click();
    await dialog.locator('[data-domain-selection][data-mode="existing"]').waitFor();
    assert.equal(await dialog.getByLabel(dictionary.domainName,{exact:true}).inputValue(),'atelier-lorme.fr');
    await page.keyboard.press('Escape');
    await open.waitFor();
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
   } catch(error) {
    throw Error(JSON.stringify({viewport,unexpected,errors,screen:(await page.locator('body').innerText()).slice(0,600)})+' '+error.message);
   }finally{await page.close();}
  }
 }finally{await browser.close();}
});

// The full creator, publication client and registrar panel run on the same page.
// Every request is intercepted, including the deliberately lost approval reply.
const projectHash = project => createHash('sha256').update(JSON.stringify(project)).digest('hex');
function directRelease({project,idempotencyKey}) {
  const siteId='10000000-0000-4000-8000-000000000001',id='20000000-0000-4000-8000-000000000002';
  const url='https://s-native-001.inrcy.fr/direct/sites/'+siteId+'/current/';
  return {
    site:{id:siteId,accountId:ACCOUNT,provider:'ovh_static',hostId:'ovh-static-001',version:1,publicationId:id,technicalUrl:url,
      state:'ready',publicDomain:null,publicUrl:null,domainState:'unconfigured'},
    publication:{id,siteId,idempotencyKey,projectHash:projectHash(project),expectedVersion:0,version:1,projectSnapshot:project,
      status:'applied',phase:'applied',manifestHash:'a'.repeat(64),technicalUrl:url,baseUrl:url,indexable:false,
      pages:project.pages.map(page=>({key:page.id,path:page.id==='home'?'index.html':page.id+'/index.html',url:url+(page.id==='home'?'':page.id+'/')}))},
  };
}

// Keep purchases enabled. An existing host must never enter availability,
// transfer or registration, even when both branches are offered together.
for (const [engine,width] of [[chromium,1366],[webkit,390]]) {
  test(engine.name()+' connects an external subdomain through TXT, DNS and TLS without a purchase',{timeout:60000},async()=>{
    const browser=await engine.launch();
    try {
      const page=await browser.newPage({viewport:{width,height:844},locale:'fr-FR'});
      const domain='demo.atelier-lorme.com',url='https://'+domain+'/',endpoint='/api/sites/direct/domains';
      const proof={type:'TXT',name:'_inrcy-verification.'+domain,value:'inrcy-v1='+'b'.repeat(64)};
      const records=[{type:'TXT',name:'ovhcontrol.atelier-lorme.com',value:'synthetic-dns-proof'},
        {type:'A',name:domain,value:'192.0.2.1'},{type:'AAAA',name:domain,value:'2001:db8::1'}];
      const errors=[],unexpected=[],requests=[],contexts=[];
      let saved=null,release={site:null,publication:null},launch=null,published=0,directReads=0;
      page.setDefaultTimeout(7500);
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>{
        const request=route.request(),address=new URL(request.url()),path=address.pathname;
        const send=reply=>route.fulfill({json:{ok:true,accountId:ACCOUNT,...reply}});
        if(request.resourceType()==='image')return route.fulfill({contentType:'image/png',body:fs.readFileSync(choose('public/agent/terrasse-preview.png'))});
        if(address.origin==='https://studio.example.test'&&request.method()==='GET'){
          if(path==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+styles+'</style><main></main>'});
          if(path==='/api/sites/direct')directReads++;
          const {site,publication}=release;
          const reply={'/api/sites/drafts':{draft:saved},'/api/sites/direct':release,[endpoint]:{launch,launchAllowed:true},
            '/api/sites/direct/verify':publication&&{publicVerified:true,siteId:site.id,publicationId:publication.id,projectHash:publication.projectHash,
              version:publication.version,manifestHash:publication.manifestHash,baseUrl:publication.baseUrl},
            '/api/sites/generation-journal':{journal:null},'/api/sites/media':{items:[],nextOffset:null},'/api/sites/direct/news-widget':{widget:null},
            '/api/sites/page-subscription':{maxPages:4,paidPages:4,canManage:true,pending:null,invoice:null}}[path];
          if(reply)return send(reply);
        }
        if(address.origin==='https://studio.example.test'&&request.method()==='POST'){
          const body=request.postDataJSON();
          if(path==='/api/sites/drafts'){
            contexts.push(body.domainContext);
            saved={...body,id:ACCOUNT,version:body.expectedDraftVersion+1,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:01Z'};
            return send({draft:saved});
          }
          if(path==='/api/sites/direct'){
            published++;release=directRelease(body);
            if(engine===chromium&&published===1)return route.fulfill({status:503,json:{ok:false,error:'SITE_STATIC_UNAVAILABLE'}});
            return send(release);
          }
          if(path===endpoint){
            requests.push(body);
            if(body.action==='prepare'&&!launch){
              launch={id:LAUNCH,domain,mode:'existing',publicUrl:url,status:'needs_verification',live:false,canCancel:true,
                projectHash:release.publication.projectHash,publicationId:release.publication.id,updatedAt:new Date().toISOString(),
                ownership:'unverified',verification:proof,instructions:[]};
            }else if(body.action==='advance'&&body.id===LAUNCH){
              const status=['needs_verification','waiting_dns','waiting_tls','live'][requests.length-2];
              if(status!=='needs_verification')launch={...launch,status,ownership:'verified',verification:null,canCancel:false,
                instructions:status==='waiting_dns'?records:[],live:status==='live',
                publicationId:status==='live'?'90000000-0000-4000-8000-000000000009':launch.publicationId};
            }else unexpected.push(body.action);
            return send({launch,launchAllowed:true});
          }
        }
        unexpected.push(request.method()+' '+path);return route.abort();
      });
      await page.goto('https://studio.example.test/studio');
      await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[drafts.quickDraftKey('studio'),draft()]);
      await page.addScriptTag({content:bundle});
      const dialog=page.locator('dialog[data-site-domain-workspace][open]');
      const button=name=>dialog.getByRole('button',{name,exact:true});
      const open=page.getByRole('button',{name:dictionary.domainPublishTitle,exact:true});
      await open.click();
      await dialog.locator('[data-domain-mode="choose"]').waitFor();
      await dialog.locator('[data-domain-mode="existing"]').click();
      await dialog.getByLabel(dictionary.domainName,{exact:true}).fill(domain);
      await dialog.locator('[data-domain-retain]').click();
      await dialog.getByText(dictionary.domainExistingNoOrder,{exact:true}).waitFor();
      assert.equal(published,0);assert.deepEqual(requests,[]);
      assert.equal(directReads,1,'retaining a domain must not invalidate or refetch the publication');
      await button(dictionary.domainConfirmSelection.replace('{domain}',domain)).click();
      if(engine===chromium){
        // The technical site was published but the reply was lost. A retry from
        // the dashboard verifies that same site, and never starts another POST.
        await dialog.getByRole('alert').waitFor();
        await button(dictionary.generationBack).click();
        const unknown=page.locator('[data-publication-state="unavailable"]');
        await unknown.waitFor();
        assert.equal(await unknown.locator('a').count(),0);
        const previous=directReads;
        await unknown.getByRole('button',{name:dictionary.connectionRetry,exact:true}).click();
        await page.locator('[data-publication-state="matched"]').waitFor();
        assert.equal(directReads,previous+1);
        assert.equal(published,1);
        assert.deepEqual(requests,[]);
        await open.click();
        await button(dictionary.domainConfirmSelection.replace('{domain}',domain)).click();
      }
      for(const [status,details] of [['needs_verification',[proof]],['waiting_dns',records],['waiting_tls',[]],['live',[]]]){
        const statusPanel=dialog.locator('[data-site-domain-status="'+status+'"]');
        await statusPanel.waitFor().catch(async error=>{
          throw new Error(JSON.stringify({status,errors,unexpected,requests,contexts,published,screen:(await page.locator('body').innerText()).slice(0,600)}),{cause:error});
        });
        assert.equal(await dialog.locator('[data-domain-registration],[data-domain-transfer]').count(),0);
        assert.deepEqual(await statusPanel.locator('details[open] code').allTextContents(),details.flatMap(record=>[record.name,record.value]));
        if(status==='live')break;
        assert.equal(await dialog.getByRole('link').count(),0);
        if(status==='waiting_dns'){
          await button(dictionary.generationBack).click();
          await page.locator('[data-publication-state="matched"]').waitFor();
          assert.ok(await open.isEnabled(),'continuing an existing launch cannot strand the public proof');
          await open.click();await statusPanel.waitFor();
        }
        await button(dictionary.domainLaunchContinue).click();
      }
      assert.equal(await dialog.getByRole('link',{name:dictionary.domainLaunchOpen,exact:false}).getAttribute('href'),url);
      assert.equal(published,1);
      assert.equal(requests[0].domain,domain);assert.equal(requests[0].mode,'existing');
      assert.equal(requests[0].publicationId,release.publication.id);
      assert.deepEqual(requests.map(item=>item.action),['prepare','advance','advance','advance','advance']);
      assert.ok(contexts.length&&contexts.every(item=>item.domain===domain&&item.mode==='existing'));
      assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
    } finally {await browser.close();}
  });
}

for(const [engine,width,height] of [[chromium,1440,900],[webkit,390,844]]){
 test(engine.name()+' opens once, with a large preview and stable actions while public proof is pending',{timeout:45000},async t=>{
  const saved=JSON.parse(draft());
  const release=directRelease({project:saved.result.project,idempotencyKey:'50000000-0000-4000-8000-000000000005'});
  const {site,publication}=release;
  saved.directIntent=data('app/dashboard/sites/siteDirectClient.ts').directIntentFromPublication(ACCOUNT,publication);
  const browser=await engine.launch();
  const direct=Promise.withResolvers(),verify=Promise.withResolvers(),domains=Promise.withResolvers();
  try{
    const page=await browser.newPage({viewport:{width,height},locale:'fr-FR'});
    const errors=[],calls=[];
    page.setDefaultTimeout(7500);
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),path=url.pathname;
      if(url.origin==='https://studio.example.test'&&request.method()==='GET'){
        if(path==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>'+styles+'</style><main></main>'});
        calls.push(path);
        if(path==='/api/sites/direct')await direct.promise;
        if(path==='/api/sites/direct/domains')await domains.promise;
        if(path==='/api/sites/direct/verify')await verify.promise;
        const reply={
          '/api/sites/drafts':{draft:null},'/api/sites/direct':release,
          '/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal:null},
          '/api/sites/direct/verify':{publicVerified:true,siteId:site.id,publicationId:publication.id,projectHash:publication.projectHash,
            version:publication.version,manifestHash:publication.manifestHash,baseUrl:publication.baseUrl},
        }[path];
        if(reply)return route.fulfill({json:{ok:true,accountId:ACCOUNT,...reply}});
      }
      if(request.method()==='GET'&&request.resourceType()==='image')return route.fulfill({contentType:'image/png',body:fs.readFileSync(choose('public/agent/terrasse-preview.png'))});
      errors.push([request.method(),path]);return route.abort();
    });
    await page.goto('https://studio.example.test/studio');
    await page.evaluate(([key,raw])=>{
      localStorage.setItem(key,raw);
      window.states=[];
      new MutationObserver(()=>{
        const state=document.querySelector('[data-publication-state]')?.dataset.publicationState;
        if(state&&window.states.at(-1)!==state)window.states.push(state);
      }).observe(document.querySelector('main'),{childList:true,subtree:true,attributes:true,attributeFilter:['data-publication-state']});
    },[drafts.quickDraftKey('studio'),drafts.encodeSiteQuickDraft(saved)]);
    const pending=['direct','drafts','direct/domains','generation-journal'].map(name=>'/api/sites/'+name);
    const reads=pending.map(name=>page.waitForRequest(request=>new URL(request.url()).pathname===name));
    await page.addScriptTag({content:bundle});
    await Promise.all(reads);
    assert.ok(await page.locator('[data-site-workspace-loading]').isVisible());
    assert.equal(await page.locator('[data-publication-state],[data-site-preparation]').count(),0);
    const proof=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/sites/direct/verify');
    direct.resolve();
    // The domains read must not hold up the public probe.
    await proof;
    const panel=page.locator('[data-publication-state]');
    await page.locator('[data-publication-state=checking]').waitFor();
    assert.equal(await panel.locator('a').count(),0);
    assert.equal(await panel.getByRole('heading').textContent(),dictionary.workspaceVerifying);
    assert.ok(await panel.getByRole('button',{name:dictionary.siteDraftEdit}).isEnabled());
    assert.ok(await panel.getByRole('button',{name:dictionary.wpOptimize+' SEO'}).isEnabled());
    const measure=()=>panel.evaluate(async el=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const rect=node=>{const {x,y,width,height}=node.getBoundingClientRect();return {x,y,width,height};};
      const quick=el.closest('[data-site-quick-create]');
      return {box:rect(el),frame:rect(el.querySelector('iframe')),thumbnail:rect(el.querySelector('[data-site-result-thumbnail]')),
        buttons:[...el.querySelectorAll('button')].map(rect),horizontal:quick.scrollWidth>quick.clientWidth+1};
    });
    const before=await measure();
    domains.resolve();verify.resolve();
    await page.locator('[data-publication-state=matched]').waitFor();
    const after=await measure();
    assert.equal(await panel.getByRole('link',{name:dictionary.sitePublishedOpen}).getAttribute('href'),site.technicalUrl);
    assert.deepEqual(await page.evaluate(()=>window.states),['checking','matched']);
    assert.equal(before.horizontal||after.horizontal,false);
    assert.ok(after.box.height>=height-90&&after.box.width>=width-90,JSON.stringify(after));
    assert.ok(after.thumbnail.width>width*(width>740?.6:.8)&&after.thumbnail.height>height*(width>740?.82:.25),JSON.stringify(after));
    for(const key of ['height','width'])assert.ok(Math.abs(after.frame[key]-after.thumbnail[key])<2,JSON.stringify(after));
    assert.equal(before.buttons.length,after.buttons.length);
    assert.ok(after.buttons.length>=6);
    const shift=Math.max(...before.buttons.flatMap((button,index)=>['x','y','width','height'].map(key=>Math.abs(button[key]-after.buttons[index][key]))));
    assert.ok(shift<=1,JSON.stringify({before,after}));
    t.diagnostic(width+'px: preview '+Math.round(after.thumbnail.width)+'×'+Math.round(after.thumbnail.height)+', action shift '+shift+'px');
    assert.deepEqual(calls.sort(),[...pending,'/api/sites/direct/verify'].sort());
    assert.deepEqual(errors,[]);
  }finally{direct.resolve();domains.resolve();verify.resolve();await browser.close();}
 });
}

test('a footer-only refresh of the current technical publication reaches confirmation without publishing',{timeout:45000},async()=>{
  const saved=JSON.parse(draft());
  const release=directRelease({project:saved.result.project,idempotencyKey:'50000000-0000-4000-8000-000000000005'});
  const {site,publication}=release;
  saved.directIntent=data('app/dashboard/sites/siteDirectClient.ts').directIntentFromPublication(ACCOUNT,publication);
  const browser=await chromium.launch();
  try{
    const page=await browser.newPage({viewport:{width:1366,height:850},locale:'fr-FR'});
    const unexpected=[],errors=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url()),path=url.pathname;
      if(url.origin==='https://studio.example.test'&&request.method()==='GET'){
        if(path==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>'+styles+'</style><main></main>'});
        const reply={
          '/api/sites/drafts':{draft:null},'/api/sites/direct':release,
          '/api/sites/direct/domains':{launch:null,launchAllowed:true},'/api/sites/generation-journal':{journal:null},
          '/api/sites/media':{items:[],nextOffset:null},'/api/sites/page-subscription':{maxPages:4,paidPages:4,canManage:true,pending:null,invoice:null},
          '/api/sites/direct/verify':{publicVerified:true,siteId:site.id,publicationId:publication.id,projectHash:publication.projectHash,
            version:publication.version,manifestHash:publication.manifestHash,baseUrl:publication.baseUrl},
          '/api/sites/direct/news-widget':url.searchParams.get('profiles')==='compare'?{widget:null,
            socialLinks:[{channel:'instagram',url:'https://www.instagram.com/atelierlorme'}],refreshPublicationId:publication.id}:null,
        }[path];
        if(reply)return route.fulfill({json:{ok:true,accountId:ACCOUNT,...reply}});
      }
      unexpected.push([request.method(),path]);return route.abort();
    });
    await page.goto('https://studio.example.test/studio');
    await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[drafts.quickDraftKey('studio'),drafts.encodeSiteQuickDraft(saved)]);
    await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/SiteFullPreview.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1')});
    await page.addScriptTag({content:bundle});
    const matched=page.locator('[data-publication-state="matched"]');
    assert.equal(await matched.getByRole('link',{name:dictionary.sitePublishedOpen}).getAttribute('href'),site.technicalUrl);
    const dialog=page.locator('dialog[data-site-domain-workspace][open]');
    const technical=dialog.getByRole('button',{name:dictionary.domainTechnicalChoice,exact:true});
    // Same draft and publication, no refresh requested. No redundant publish action.
    await matched.getByRole('button',{name:dictionary.domainPublishTitle,exact:true}).click();
    await dialog.locator('[data-domain-selection]').waitFor();
    assert.equal(await technical.count(),0);
    await page.keyboard.press('Escape');
    await matched.getByRole('button',{name:dictionary.quickFullPreview,exact:true}).click();
    const preview=page.locator('[data-site-full-preview]');
    await preview.getByRole('button',{name:dictionary.quickPublish+' ↗',exact:true}).click();
    await technical.click();
    await dialog.getByRole('heading',{name:dictionary.domainTechnicalChoice,exact:true}).waitFor();
    assert.equal(await dialog.getByRole('button',{name:dictionary.quickPublish,exact:true}).isEnabled(),true);
    assert.equal(await dialog.locator('[data-domain-registration]').count(),0);
    await dialog.getByRole('button',{name:dictionary.generationBack,exact:true}).click();
    await preview.waitFor();
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

for (const [engine,width] of [[chromium,1400],[webkit,390]]) {
  test(engine.name()+' creates four pages, rejects a taken domain, recovers one approved order and opens the live site without reloading',{timeout:120000},async()=>{
    const browser=await engine.launch();
    try {
      const page=await browser.newPage({viewport:{width,height:width===390?844:900},locale:'fr-FR'});
      const errors=[],posts=[],unexpected=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.setDefaultTimeout(12000);
      const project=JSON.parse(draft()).result.project;
      const fields=Object.fromEntries(Object.entries({companyName:project.title,description:'Mobilier sur mesure',services:['Création','Conseil','Pose'],
        language:'fr',tone:'serious',goal:'generate_contacts',callToAction:'contact',visualDirection:'',pages:project.pages.map(item=>item.id)})
        .map(([key,value])=>[key,{value}]));
      const dates={createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:01Z'};
      const registration='/api/sites/direct/domains/registration';
      let saved=null,journal=null,launch=null,release={site:null,publication:null},order=state();
      await page.route('**/*',async route=>{
        const request=route.request(),url=new URL(request.url()),path=url.pathname,method=request.method();
        if(request.resourceType()==='image')return route.fulfill({contentType:'image/png',body:fs.readFileSync(choose('public/agent/terrasse-preview.png'))});
        if(url.origin!=='https://studio.example.test'){unexpected.push(url.origin);return route.abort();}
        if(path==='/studio')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+styles+'</style><main></main>'});
        const send=data=>route.fulfill({json:{ok:true,accountId:ACCOUNT,...data}});
        if(method==='GET'){
          const {site,publication}=release;
          const data={
            '/api/sites/drafts':{draft:saved},'/api/sites/direct':release,'/api/sites/direct/domains':{launch,launchAllowed:true},
            '/api/sites/generation-journal':{journal},'/api/sites/direct/news-widget':{widget:null},'/api/sites/media':{items:[],nextOffset:null},
            '/api/sites/page-subscription':{maxPages:4,paidPages:4,canManage:true,pending:null,invoice:null},
            '/api/sites/creation-plan':{questionnaire:{fields},dnaRevision:REVISION},[registration]:order,
            '/api/sites/generation-progress':{draftKey:url.searchParams.get('draftKey'),completedStages:[]},
            '/api/sites/direct/verify':{publicVerified:true,siteId:site?.id,publicationId:publication?.id,projectHash:publication?.projectHash,
              version:1,manifestHash:publication?.manifestHash,baseUrl:publication?.baseUrl},
          }[path];
          if(data)return send(data);
        }
        if(method==='POST'){
          const body=request.postDataJSON();
          posts.push({path,body});
          if(path==='/api/sites/generate'){
            const {recovery}=body;
            saved={id:ACCOUNT,draftKey:recovery.draftKey,prepareKey:recovery.prepareKey,publicationKey:recovery.publicationKey,
              publicationExpectedVersion:null,domainContext:null,version:1,project,projectHash:projectHash(project),...dates};
            journal={recovery,version:2,status:'completed',resultAvailable:true,projectHash:saved.projectHash,draft:saved,stagedProject:null,
              errorCode:null,retryAllowed:false,newAttemptAllowed:false,reconcileAllowed:false,abandonAllowed:false,leaseExpiresAt:null,creditState:'committed'};
            return send({recovery:journal});
          }
          if(path==='/api/sites/creation/logo')return send({logo:null});
          if(path==='/api/sites/drafts'){
            saved={...body,id:ACCOUNT,version:body.expectedDraftVersion+1,...dates};
            return send({draft:saved});
          }
          if(path==='/api/sites/domains/lookup'){
            const domain=body.domains[0],checkedAt=new Date().toISOString(),available=domain===DOMAIN;
            return send({registrationAllowed:false,checkedAt,results:[{domain,asciiDomain:domain,status:available?'available':'unavailable',
              reason:available?'registrable':'already_registered',checkedAt,expiresAt:new Date(Date.now()+300000).toISOString(),
              provider:'ovhcloud',evidence:available?'registrar_offer':null,premium:false,registrationAllowed:false}]});
          }
          if(path==='/api/sites/direct'){
            release=directRelease(body);
            return send(release);
          }
          if(path==='/api/sites/direct/domains'){
            if(body.action==='prepare'){
              launch={id:LAUNCH,mode:'choose',domain:DOMAIN,publicUrl:'https://'+DOMAIN+'/',status:'needs_verification',ownership:'unverified',
                updatedAt:new Date().toISOString(),verification:null,instructions:[],projectHash:release.publication.projectHash,
                publicationId:release.publication.id,live:false,canCancel:true};
            }else if(body.action==='advance'&&order.order?.phase==='registered'){
              const status=launch.status==='waiting_dns'?'waiting_tls':launch.status==='waiting_tls'?'live':'waiting_dns';
              launch={...launch,status,ownership:'verified',canCancel:false,live:status==='live',
                publicationId:status==='live'?'90000000-0000-4000-8000-000000000009':launch.publicationId,
                instructions:status==='waiting_dns'?[{type:'A',name:'@',value:'192.0.2.1'}]:[]};
            }else unexpected.push(body.action);
            return send({launch,launchAllowed:true});
          }
          if(path===registration){
            if(body.action==='quote'){
              order=state({quote:true});
              order.quote.idempotencyKey=body.idempotencyKey;
            }else if(body.action==='approve'){
              order=state({quote:true,order:'unknown'});
              return route.abort();
            }else if(body.action==='refresh')order=state({quote:true,order:'registered'});
            else unexpected.push(body.action);
            return send(order);
          }
        }
        unexpected.push(method+' '+path);
        return route.abort();
      });
      const button=(name,exact=true)=>page.getByRole('button',{name,exact});
      const sent=path=>posts.filter(item=>item.path===path).map(item=>item.body);
      await page.goto('https://studio.example.test/studio');
      await page.evaluate(()=>{
        window.siteAllowance={wallet:'studio',remaining:1530,limit:2530,nextEligibleAt:null,generationCost:800,editCost:10};
        window.siteGenerationWindow={available:true,pending:false,nextEligibleAt:null,reason:null};
      });
      await page.addScriptTag({content:bundle});
      await button('4 pages').click();
      await button(dictionary.creationNext).click();
      await page.getByRole('radio',{name:dictionary.generationStyleDynamic,exact:true}).check();
      await button(dictionary.creationNext).click();
      await page.getByRole('checkbox',{name:dictionary.mediaAiCollection}).uncheck();
      await button(dictionary.quickGenerate,false).click();
      await button(dictionary.domainPublishTitle).click();

      const field=page.getByLabel(dictionary.domainName,{exact:true});
      await field.fill('deja-pris.fr');
      await button(dictionary.domainVerify).click();
      await page.locator('[data-availability="unavailable"]').waitFor();
      assert.equal(await page.locator('[data-domain-retain]').isEnabled(),false);
      await field.fill(DOMAIN);
      await button(dictionary.domainVerify).click();
      await page.locator('[data-availability="available"]').waitFor();
      await page.locator('[data-domain-retain]').click();
      assert.equal(sent('/api/sites/direct').length,0);
      assert.equal(sent(registration).length,0);
      await button(dictionary.domainConfirmSelection.replace('{domain}',DOMAIN)).click();
      await button(dictionary.registrationGetQuote).waitFor();
      assert.equal(sent(registration).length,0);
      await button(dictionary.registrationGetQuote).click();
      assert.equal(await button(dictionary.registrationApprove).isEnabled(),false);
      await page.getByRole('checkbox').check();
      await button(dictionary.registrationApprove).click();
      await page.getByRole('alert').first().waitFor();

      await button(dictionary.registrationReadState).click();
      await button(dictionary.registrationReviewOrder).waitFor();
      assert.equal(await button(dictionary.registrationApprove).count(),0);
      await button(dictionary.registrationReviewOrder).click();
      const proceed=button(dictionary.domainLaunchContinue);
      for(const status of ['waiting_dns','waiting_tls','live']){
        await proceed.click();
        await page.locator('[data-site-domain-status="'+status+'"]').waitFor();
        if(status!=='live')assert.equal(await page.getByRole('link').count(),0);
      }
      const link=page.getByRole('link',{name:dictionary.domainLaunchOpen,exact:false});
      assert.equal(await link.getAttribute('href'),'https://'+DOMAIN+'/');
      assert.equal(await page.getByText(dictionary.domainLaunchDraftDiffers).count(),0);
      assert.equal(sent('/api/sites/generate').length,1);
      assert.equal(sent('/api/sites/direct').length,1);
      assert.deepEqual(sent('/api/sites/direct/domains').map(item=>item.action),['prepare','advance','advance','advance']);
      assert.deepEqual(sent(registration).map(item=>item.action),['quote','approve','refresh']);
      assert.deepEqual(sent(registration)[1].approval,{quoteHash:'e'.repeat(64),policyHash:'a'.repeat(64),billingAccepted:true,nextBillingAt:BILLING_AT,amountCents:1200});
      assert.deepEqual(errors,[]);
      assert.deepEqual(unexpected,[]);
    }finally{await browser.close();}
  });
}
