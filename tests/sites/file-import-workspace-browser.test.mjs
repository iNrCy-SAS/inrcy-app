import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNT, choose, require, ts } from './page-selection.fixture.mjs';
import { modules, OTHER } from './import-ai.fixture.mjs';
import { compositionV2 } from './composition-v2.fixture.mjs';
import { artisticProject } from './art-direction.fixture.mjs';

const load=modules(), service=load('lib/sites/siteImportService.ts'), parser=load('lib/sites/generatedProject.ts'), provenance=load('lib/sites/siteImportProvenance.ts');
const labels=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
const html='<html lang="fr"><head><title>Atelier</title></head><body><main><h1>Atelier des rives</h1><p>Nos pièces sont façonnées en bois.</p><h2>Services</h2><p>Découpe et finitions du bois.</p><h2>Contact</h2><p>Écrivez à contact@example.test.</p><img src="photos/argile.png" alt="Matière"><img src="photos/bois.png" alt="Planche"></main></body></html>';
const fixtureKey='local-import-fixture-only-for-unit-testing';
const deps={requireAccess:async()=>({accountId:ACCOUNT,actorId:ACCOUNT}),assertMutation:async()=>null,revalidate:async()=>{},
 normalizeRaster:async bytes=>{const {data,info}=await require('sharp')(bytes).webp().toBuffer({resolveWithObject:true});return {buffer:data,width:info.width,height:info.height};},
 validateProject:parser.parseGeneratedSite,attestApprovedProject:provenance.attestSiteImport,claimBase:async(_access,project)=>project.id};

function importBundle() {
 const sources={}, aliases={}, entry='app/dashboard/sites/SiteImportWorkspace.tsx';
 const mocks={
  'app/dashboard/sites/SiteGeneratedPreview.tsx':'module.exports = () => null;',
  'app/dashboard/sites/siteCreateMediaClient.ts':`exports.uploadSiteCreateMedia=async(account,file,alt)=>{const response=await fetch('/fixture/upload?name='+encodeURIComponent(file.name)+'&alt='+encodeURIComponent(alt),{method:'POST',body:file});if(!response.ok)throw Error('Upload interrupted');return response.json();};`,
  'lib/mediaLibraryUploadClient.ts':'exports.uploadFileToMediaLibrary=()=>{throw Error("unexpected uploader");};',
 };
 function collect(file){
  if(Object.hasOwn(sources,file))return;
  if(mocks[file]){sources[file]=mocks[file];return;}
  const compiled=ts.transpileModule(fs.readFileSync(choose(file),'utf8'),{fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  sources[file]=compiled;aliases[file]={};
  for(const [,id] of compiled.matchAll(/\brequire\("([^"]+)"\)/gu)){
   if(!id.startsWith('.')&&!id.startsWith('@/'))continue;
   const base=id.startsWith('@/')?id.slice(2):path.posix.normalize(path.posix.join(path.posix.dirname(file),id));
   const target=id.endsWith('.css')?'css':base.endsWith('.ts')?base:choose(base+'.ts')?base+'.ts':base+'.tsx';
   aliases[file][id]=target;if(target!=='css')collect(target);
  }
 }
 collect(entry);
 for(const [name,pkg,filename] of [['react','react','react.production.js'],['react/jsx-runtime','react','react-jsx-runtime.production.js'],['react-dom','react-dom','react-dom.production.js'],['react-dom/client','react-dom','react-dom-client.production.js'],['scheduler','scheduler','scheduler.production.js']]){
  sources[name]=fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'cjs',filename),'utf8');
 }
 sources.css='module.exports={__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};';
 sources['next-intl']="exports.useTranslations=()=> (key,v={})=>(labels[key]||key).replace(/\\{(\\w+)\\}/g,(_,name)=>v[name]??'');";
 return `const sources=${JSON.stringify(sources)},aliases=${JSON.stringify(aliases)},labels=${JSON.stringify(labels)},cache={};function load(id){if(cache[id])return cache[id].exports;if(!sources[id])throw Error('Missing fixture module '+id);const m=cache[id]={exports:{}};new Function('module','exports','require','process','labels',sources[id])(m,m.exports,x=>load(aliases[id]?.[x]??x),{env:{NODE_ENV:'production'}},labels);return m.exports;}const React=load('react');load('react-dom/client').createRoot(document.querySelector('main')).render(React.createElement(load(${JSON.stringify(entry)}).default,{accountId:${JSON.stringify(ACCOUNT)},storageKey:'site-fixture',enabled:true,onInteractionChange:()=>{},onContinue:value=>window.handoff=value}));`;
}

test('HTML and HTM pass through real extraction, conversion, client validation and editable import provenance',async()=>{
 const previous=process.env.INRCY_CREDENTIALS_SECRET;process.env.INRCY_CREDENTIALS_SECRET=fixtureKey;
 try{
  for(const ext of ['html','htm']){
   const file=new File([html],'atelier.'+ext,{type:'text/html'});
   const request=(action,mapping)=>{const form=new FormData();form.set('file',file);form.set('action',action);if(mapping)form.set('mapping',JSON.stringify(mapping));return new Request('https://app.example.test/api/sites/import',{method:'POST',body:form});};
   const result=await service.importSiteFileWith(request('analyze'),deps);
   const client=load('app/dashboard/sites/siteImportClient.ts'),analysis=client.parseSiteImportAnalysis(result.analysis);
   const mapping=client.initialSiteImportMapping(analysis);mapping.acknowledgements={adaptation:true,omissions:true,contact:true};
   const converted=await service.importSiteFileWith(request('convert',mapping),deps);
   assert.equal(provenance.verifySiteImport(converted.project,ACCOUNT).sourceHash,analysis.sourceHash);
   assert.equal(converted.project.pages.length,3);assert.ok(converted.project.pages.every(page=>page.sections.some(section=>section.body.trim())));
   const rendered=compositionV2({...converted.project,artDirection:artisticProject('editorial').artDirection});
   const edited={...rendered,pages:rendered.pages.map((page,i)=>i? page : {...page,sections:page.sections.map((s,j)=>j?s:{...s,body:'Nous façonnons des pièces en bois.',presentation:{background:'#eeeeee'}})})};
   assert.ok(parser.parseGeneratedSite(edited));assert.deepEqual(provenance.verifySiteImport(edited,ACCOUNT),converted.project.importSource);
   assert.throws(()=>provenance.verifySiteImport(edited,OTHER));
  }
 }finally{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;}
});

test('reviewing a ZIP, interrupted media upload, reload and a lost final save recover the same approved project', {timeout:90000}, async()=>{
 const previous=process.env.INRCY_CREDENTIALS_SECRET;process.env.INRCY_CREDENTIALS_SECRET=fixtureKey;
 const {zipSync,strToU8}=require('fflate'), raster=await require('sharp')({create:{width:24,height:16,channels:3,background:'#74ad91'}}).png().toBuffer();
 const zip=Buffer.from(zipSync({'index.html':strToU8(html),'qualification.htm':strToU8('<html><title>Conseils</title><p>Le bois demande un ponçage régulier.</p></html>'),'photos/argile.png':raster,'photos/bois.png':raster,'notice.txt':strToU8('Notes')}));
 const browser=await require('@playwright/test').chromium.launch({headless:true}), bundle=importBundle();
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(7500);
  const uploaded=[], writes=[], pageErrors=[];let failUpload=true,failFinal=true;
  page.on('pageerror',error=>pageErrors.push(error.message));
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.pathname==='/import')return route.fulfill({contentType:'text/html',body:'<main></main>'});
   if(u.pathname==='/api/sites/import'){
    const request=new Request(req.url(),{method:'POST',headers:{'content-type':req.headers()['content-type']},body:req.postDataBuffer()});
    return route.fulfill({json:await service.importSiteFileWith(request,deps)});
   }
   if(u.pathname==='/fixture/upload'){
    assert.ok(req.postDataBuffer().subarray(0,4).equals(Buffer.from('RIFF')));
    const alt=u.searchParams.get('alt');uploaded.push(alt);
    if(alt==='Planche'&&failUpload){failUpload=false;return route.fulfill({status:503,body:''});}
    const id=alt==='Matière'?'a0000000-0000-4000-8000-000000000001':'a0000000-0000-4000-8000-000000000002';
    return route.fulfill({json:{kind:'image',image:{id,source:'upload',width:24,height:16,alt,url:'https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/'+ACCOUNT+'/site-assets/'+id+'.webp'}}});
   }
   if(u.pathname==='/api/sites/creation/logo')return route.fulfill({json:{ok:true,accountId:ACCOUNT,logo:null}});
   if(u.pathname==='/api/sites/drafts'){
    const body=req.postDataJSON();writes.push(body);
    if(body.project.visuals?.gallery?.length&&failFinal){failFinal=false;return route.abort('failed');}
    return route.fulfill({json:{ok:true,accountId:ACCOUNT,draft:{...body,id:ACCOUNT,version:1,createdAt:'2026-01-01T10:00:00Z',updatedAt:'2026-01-01T10:00:00Z'}}});
   }
   throw Error('Unexpected request '+u.pathname);
  });
  const mount=async()=>{await page.goto('https://studio.example.test/import');await page.addStyleTag({content:fs.readFileSync(choose('app/dashboard/sites/SiteImportWorkspace.module.css'),'utf8')});await page.addScriptTag({content:bundle});await page.getByRole('button',{name:labels.fileImportChoose}).or(page.getByRole('button',{name:labels.fileImportChangeFile})).first().waitFor();};
  const chooseFile=(name,buffer=zip)=>page.locator('input[type=file]').setInputFiles({name,buffer,mimeType:'application/zip'});
  await mount();await chooseFile('vide.html',Buffer.from(''));await page.getByRole('alert').getByText(/vide/).waitFor();
  await chooseFile('atelier.zip');await page.getByRole('heading',{name:'atelier.zip'}).waitFor();
  const sourcePage=page.locator('details.page').filter({hasText:'index.html'});await sourcePage.locator('summary').first().click();
  await sourcePage.getByText(labels.fileImportReadContent,{exact:true}).first().click();await sourcePage.getByText('Nos pièces sont façonnées en bois.',{exact:true}).waitFor();
  await page.getByLabel(labels.fileImportProjectTitle).fill('Atelier confirmé');
  await page.getByText(labels.fileImportConfirmAdaptation,{exact:true}).click();
  await page.getByText(labels.fileImportConfirmContacts,{exact:true}).click();
  await page.getByRole('button',{name:labels.fileImportConvert}).click();await page.getByRole('alert').getByText(/bois\.png/).waitFor();
  assert.deepEqual(uploaded,['Matière','Planche']);
  await mount();await page.getByText(/retrouver vos choix/).waitFor();
  await chooseFile('atelier.zip');await page.getByRole('heading',{name:'atelier.zip'}).waitFor();
  assert.equal(await page.getByLabel(labels.fileImportProjectTitle).inputValue(),'Atelier confirmé');
  assert.equal(await page.getByText(labels.fileImportConfirmAdaptation,{exact:true}).locator('..').getByRole('checkbox').isChecked(),true);
  await page.getByRole('button',{name:labels.fileImportConvert}).click();await page.getByRole('button',{name:labels.fileImportRetrySave}).waitFor();
  await page.getByRole('button',{name:labels.fileImportRetrySave}).click();await page.getByRole('button',{name:labels.fileImportContinue}).click();
  const handoff=await page.evaluate(()=>window.handoff);
  assert.equal(handoff.project.title,'Atelier confirmé');assert.equal(handoff.project.visuals.gallery.length,1);
  assert.equal(handoff.project.visuals.hero.alt,'Matière');assert.equal(provenance.verifySiteImport(handoff.project,ACCOUNT).accountId,ACCOUNT);
  assert.deepEqual(uploaded,['Matière','Planche','Planche']);assert.deepEqual(writes.at(-1),writes.at(-2));assert.deepEqual(pageErrors,[]);
  assert.equal(await page.locator('[data-site-file-import]').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 }finally{await browser.close();if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;}
});
