import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {ACCOUNT,REVISION,choose,modules,require,ts} from './page-selection.fixture.mjs';
import {compositionProject} from './composition-renderer.fixture.mjs';

const dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
const fixture=fs.readFileSync(choose('tests/sites/new-project-from-dna-browser.test.mjs'),'utf8');
const harness=fixture.slice(fixture.indexOf('function workspaceBundle('),fixture.indexOf("\ntest('the recovered dashboard"))
 .replace("else if (target.endsWith('.tsx'))", "else if (target.endsWith('/DomainSelection.tsx')) collect(target); else if (target.endsWith('.tsx'))")
 .replace('aliases[file][id] = target;', "aliases[file][id] = sheets[base] ? base : target;");
const sheets={};
for(const name of ['SiteQuickCreate','DomainSelection']){
 const file='app/dashboard/sites/'+name+'.module.css';
 const css=require('lightningcss').transform({filename:file,code:fs.readFileSync(choose(file)),cssModules:true});
 sheets[file]={text:css.code.toString(),classes:Object.fromEntries(Object.entries(css.exports).map(([k,v])=>[k,v.name]))};
}
const compiled=new Function('choose','ts','fs','path','dictionary','ACCOUNT','REVISION','entry','require','sheets',harness+';return workspaceBundle();')(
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
