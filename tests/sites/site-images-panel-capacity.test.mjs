/* Actual React image editor with local fictional assets; all external requests are blocked. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {modules,require,ts,choose,ACCOUNT} from './page-selection.fixture.mjs';
import {project} from './static-renderer.fixture.mjs';
const uuid=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const image=(n,source='upload')=>({id:uuid(n),url:`https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/${ACCOUNT}/site-assets/${uuid(n)}.webp`,alt:`Photographie ${n}`,source,width:1600,height:900});
const illustrated=galleryCount=>({...project({media:false}),visuals:{hero:image(1),gallery:Array.from({length:galleryCount},(_,i)=>image(i+2)),logo:image(900)}});
const dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
function browserCode(){
 const sources={};
 for(const[name,file]of[['react','react.production.js'],['react/jsx-runtime','react-jsx-runtime.production.js'],['react-dom','react-dom.production.js'],['react-dom/client','react-dom-client.production.js'],['scheduler','scheduler.production.js']]){const packageName=name.startsWith('react-dom')?'react-dom':name.startsWith('react')?'react':name;sources[name]=fs.readFileSync(path.join(path.dirname(require.resolve(packageName+'/package.json')),'cjs',file),'utf8');}
 for(const file of['lib/aiMediaGenerationTransport.ts','lib/sites/siteImagePolicy.ts','lib/sites/siteCreditPricing.ts','app/dashboard/sites/siteImagesClient.ts','app/dashboard/sites/WordPressDictation.tsx','app/dashboard/sites/SiteImagesPanel.tsx','app/dashboard/sites/SiteCreateMedia.tsx'])sources[file]=ts.transpileModule(fs.readFileSync(choose(file),'utf8'),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 return `const sources=${JSON.stringify(sources)},dictionary=${JSON.stringify(dictionary)},booster=${JSON.stringify(JSON.parse(fs.readFileSync(choose('messages/fr-FR/booster.json'),'utf8')))},cache={};let fixtureApi;function load(name,from=''){if(name==='next-intl')return{useLocale:()=> "fr-FR",useTranslations:ns=> (key,values={})=>((ns==="booster"?booster:dictionary)[key]??key).replace(/\\{(\\w+)\\}/g,(_,name)=>String(values[name]??'{'+name+'}'))};if(name.endsWith('.css'))return{__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};if(name==='./siteCreateMediaClient')return{defaultSiteMediaAlt:()=>''};if(name==='@/lib/mediaLibraryUploadClient')return{uploadFileToMediaLibrary(){throw Error('NO_UPLOAD')}};if(name.startsWith('@/'))name=name.slice(2)+'.ts';else if(name.startsWith('.')){const parts=(from.slice(0,from.lastIndexOf('/')+1)+name).split('/'),normalized=[];for(const part of parts){if(part==='..')normalized.pop();else if(part!=='.')normalized.push(part)}name=normalized.join('/')+(name==='./WordPressDictation'?'.tsx':'.ts')}if(from==='app/dashboard/sites/SiteImagesPanel.tsx'&&name==='app/dashboard/sites/siteImagesClient.ts')return fixtureApi;if(cache[name])return cache[name].exports;if(!sources[name])throw Error('Unexpected dependency '+name);const m=cache[name]={exports:{}};new Function('require','module','exports','process',sources[name])(id=>load(id,name),m,m.exports,{env:{NODE_ENV:'production'}});return m.exports;}const actual=load('app/dashboard/sites/siteImagesClient.ts'),assets=${JSON.stringify([image(700),image(701)])};globalThis.imageEvents={paid:0,changes:[],library:0};fixtureApi={...actual,async fetchSiteImageLibrary(){imageEvents.library++;return{ok:true,accountId:${JSON.stringify(ACCOUNT)},items:assets.map(asset=>({id:asset.id,title:asset.alt,previewUrl:asset.url})),nextOffset:null}},async selectSiteImageClient(account,id){return assets.find(asset=>asset.id===id)},async prepareSiteImageClient(){throw Error('NO_PREPARATION')},async generateSiteImageClient(){imageEvents.paid++;throw Error('NO_GENERATION')},async uploadSiteImageClient(){throw Error('NO_UPLOAD')}};const React=load('react'),Panel=load('app/dashboard/sites/SiteImagesPanel.tsx').default,root=load('react-dom/client').createRoot(document.getElementById('root'));let current;globalThis.mountImages=data=>{current=data;globalThis.imageProject=data;root.render(React.createElement(Panel,{accountId:${JSON.stringify(ACCOUNT)},project:current,enabled:true,aiEdits:window.siteAllowance,onClose(){},onBusyChange(){},onProjectChange(next){imageEvents.changes.push(next);mountImages(next)}}));};globalThis.mountPendingGallery=data=>{const quoteId='a'.repeat(64),preparation={ok:true,accountId:${JSON.stringify(ACCOUNT)},suggestedAlt:'A prepared image',quote:{credits:5,remaining:1000,tariffVersion:'v1',quoteId},request:{requestId:${JSON.stringify(uuid(998))},source:'studio',operation:'generate',creationMode:'free',kind:'image',imageEngine:'flux',format:'landscape',freePrompt:'Approved image brief',useBusinessDna:true,withText:false,logoMode:'none',inspirationImages:[],expectedCredits:5,creditTariffVersion:'v1',creditQuoteId:quoteId}};localStorage.setItem(actual.siteImagePendingKey(${JSON.stringify(ACCOUNT)},data.id),JSON.stringify({preparation,slot:'gallery',generatedAt:data.generatedAt}));mountImages(data);};globalThis.mountReviewPhotos=()=>{const CreateMedia=load('app/dashboard/sites/SiteCreateMedia.tsx').default;function Fixture(){const [selected,setSelected]=React.useState({images:[],video:null,useAi:true});return React.createElement(CreateMedia,{accountId:${JSON.stringify(ACCOUNT)},enabled:true,selected,reviewPhotos:assets,onChange:setSelected,onBusyChange(){}});}root.render(React.createElement(Fixture));};mountImages(${JSON.stringify(illustrated(29))});`;
}
test('the actual thirty-photo editor can add, replace and remove photos while retaining the official logo, then blocks at 49 gallery photos',{timeout:60000},async()=>{
 const {chromium}=require('@playwright/test'),browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
  const css=fs.readFileSync(choose('app/dashboard/sites/SiteImagesPanel.module.css'),'utf8')+fs.readFileSync(choose('app/dashboard/sites/WordPressDictation.module.css'),'utf8');
  await page.route('**/*',route=>route.request().url()==='https://images.example.test/'?route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><style>'+css+'</style></head><body><div id="root"></div></body></html>'}):route.abort());
  await page.goto('https://images.example.test/');await page.addScriptTag({content:browserCode()});await page.getByRole('heading',{name:dictionary.imagesTitle,exact:true}).waitFor();
  await page.evaluate(()=>{Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:class {
   start(){window.speech=this;this.onstart();}
   stop(){this.onend();}
  }});});
  await page.getByRole('tab',{name:dictionary.imagesCreateAi}).click();
  const mic=page.locator('[data-wordpress-dictation] button'),prompt=page.getByLabel(dictionary.imagesDirection,{exact:true});
  await mic.click();
  assert.ok(await prompt.isDisabled());
  assert.ok(await page.getByRole('button',{name:dictionary.imagesPrepare}).isDisabled());
  await page.evaluate(()=>window.speech.onresult({results:[[{transcript:'Une photographie en lumière naturelle'}]]}));
  await mic.click();
  assert.equal(await prompt.inputValue(),'Une photographie en lumière naturelle');
  assert.ok(await prompt.isEnabled());
  assert.equal(await page.evaluate(()=>imageEvents.paid),0);
  const prepare=page.getByRole('button',{name:dictionary.siteImagePrepare,exact:true});
  for(const remaining of [9,10]){
   await page.evaluate(remaining=>{window.siteAllowance={wallet:'studio',remaining,editCost:10};mountImages(imageProject);},remaining);
   await page.getByText(dictionary.studioBalance.replace('{remaining}',String(remaining)),{exact:false}).waitFor();
   assert.ok((await page.locator('[role="tabpanel"]').innerText()).includes(dictionary.studioCost.replace('{cost}','10')));
   assert.doesNotMatch(await page.locator('[role="tabpanel"]').innerText(),/crédits? Site Web|crédits? média/iu);
   assert.equal(await prepare.isDisabled(),remaining<10);
  }
  await page.evaluate(()=>{window.siteAllowance=undefined;mountImages(imageProject);});
  await page.getByRole('button',{name:dictionary.imagesPrepare,exact:true}).waitFor();
  await page.getByRole('tab',{name:dictionary.imagesPhotos}).click();
  await page.locator('input[value="gallery"]').check();assert.equal(await page.locator('fieldset small').textContent(),'29/49');assert.equal(await page.locator('aside h3 + span').textContent(),'30/50');assert.equal(await page.getByRole('button',{name:dictionary.imagesUpload,exact:true}).isEnabled(),true);
  await page.getByRole('button',{name:dictionary.imagesLibrary,exact:true}).click();await page.getByRole('button',{name:dictionary.imagesUseNamed.replace('{name}',image(700).alt),exact:true}).click();
  await page.waitForFunction(()=>imageProject.visuals.gallery.length===30);assert.deepEqual(await page.evaluate(()=>imageProject.visuals.logo),image(900));assert.equal(await page.locator('aside h3 + span').textContent(),'31/50');
  await page.locator('input[value="hero"]').check();await page.getByRole('button',{name:dictionary.imagesUseNamed.replace('{name}',image(701).alt),exact:true}).click();await page.waitForFunction(id=>imageProject.visuals.hero.id===id,uuid(701));assert.deepEqual(await page.evaluate(()=>imageProject.visuals.logo),image(900));
  await page.getByRole('button',{name:dictionary.imagesRemoveNamed.replace('{name}',image(700).alt),exact:true}).click();await page.waitForFunction(()=>imageProject.visuals.gallery.length===29);assert.deepEqual(await page.evaluate(()=>imageProject.visuals.logo),image(900));
  const full=illustrated(49);await page.evaluate(data=>mountImages(data),full);await page.locator('input[value="gallery"]').check();assert.equal(await page.locator('fieldset small').textContent(),'49/49');assert.equal(await page.locator('aside h3 + span').textContent(),'50/50');assert.equal(await page.getByRole('button',{name:dictionary.imagesUpload,exact:true}).isEnabled(),false);assert.equal(await page.getByRole('button',{name:dictionary.imagesUseNamed.replace('{name}',image(700).alt),exact:true}).isEnabled(),false);assert.equal(await page.getByText(dictionary.imagesCollectionGalleryFull.replace('{max}','49'),{exact:true}).isVisible(),true);
  const pending={...full,id:'pending-full-gallery',generatedAt:'2026-12-12T12:00:00.000Z'};await page.evaluate(data=>mountPendingGallery(data),pending);await page.getByRole('button',{name:dictionary.imagesGenerate.replace('{credits}','5'),exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:dictionary.imagesGenerate.replace('{credits}','5'),exact:true}).isEnabled(),false);assert.equal(await page.evaluate(()=>imageEvents.paid),0);assert.deepEqual(errors,[]);
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>mountReviewPhotos());
  const first=page.getByRole('button',{name:dictionary.imagesUseNamed.replace('{name}',image(700).alt),exact:true});
  await first.waitFor();assert.equal(await page.locator('[data-site-create-media] header span').textContent(),'0/50 · 0/1');
  await first.focus();await page.keyboard.press('Space');await page.getByRole('button',{name:dictionary.imagesRemoveNamed.replace('{name}',image(700).alt),exact:true}).waitFor();
  assert.equal(await page.locator('[data-site-create-media] header span').textContent(),'1/50 · 0/1');assert.equal(await page.getByRole('button',{name:dictionary.imagesUseNamed.replace('{name}',image(701).alt),exact:true}).count(),1);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('the actual replacement helper permits the 49th gallery photo and preserves the logo at the exact boundary',()=>{
 const {replaceSiteImage}=modules()('app/dashboard/sites/siteImagesClient.ts'),p=illustrated(48),next=replaceSiteImage(p,image(700),'gallery');assert.equal(next.visuals.gallery.length,49);assert.deepEqual(next.visuals.logo,p.visuals.logo);assert.throws(()=>replaceSiteImage(next,image(701),'gallery'),error=>error.code==='SITE_IMAGE_GALLERY_FULL');const replaced=replaceSiteImage(next,{...image(700),alt:'Updated caption'},'gallery');assert.equal(replaced.visuals.gallery.length,49);assert.deepEqual(replaced.visuals.logo,p.visuals.logo);
});
