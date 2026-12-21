import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {modules,require,project,ROOT,newOfflineSitePage,input} from './static-renderer.fixture.mjs';
import {compositionProject} from './composition-renderer.fixture.mjs';

const load=modules({'next-intl':{useLocale:()=> 'fr-FR'}});
const {default:GeneratedSiteSeo,generatedSeoInstruction,generatedSeoFindingInstruction}=load('app/dashboard/sites/GeneratedSiteSeo.tsx');
const {generatedSiteSeoCopy}=load('app/dashboard/sites/generatedSiteSeoCopy.ts');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{parse}=require('parse5');
function elements(html){const output=[];const walk=node=>{if(node.tagName)output.push(node);for(const child of node.childNodes??[])walk(child);};walk(parse(html));return output;}
const attr=(node,name)=>node.attrs.find(item=>item.name===name)?.value;
const text=node=>(node.childNodes??[]).map(child=>child.value??text(child)).join('');
const props=()=>({project:project(),busy:false,enabled:true,canGenerate:true,onClose(){},onRefine:async()=>true,onSave:async()=>true});
async function revealFinding(seo,code){
 const next=seo.getByRole('button',{name:'Suivant · Audit',exact:true});
 const previous=seo.getByRole('button',{name:'Précédent · Audit',exact:true});
 while(!await previous.isDisabled())await previous.click();
 for(let index=0;index<30;index++){
  if(await seo.locator(`[data-finding="${code}"]`).count())return;
  if(await next.isDisabled())break;
  await next.click();
 }
 assert.fail('Missing audit finding '+code);
}

test('post-generation SEO renders the actual page audit and manual title/description/headings with a search preview',()=>{
 const html=renderToStaticMarkup(React.createElement(GeneratedSiteSeo,props())),nodes=elements(html);
 assert.ok(html.includes('data-generated-site-seo'));
 assert.deepEqual(nodes.filter(node=>attr(node,'role')==='tab').map(text),['Audit','Balises Google','Titres','Images']);
 assert.equal(nodes.filter(node=>attr(node,'role')==='tabpanel').length,4);
 for(const phrase of ['Optimiser SEO','Meta description','Structure des titres','Aperçu dans les résultats Google','Audit du HTML préparé'])assert.ok(html.includes(phrase),phrase);
 assert.ok(nodes.some(node=>node.tagName==='input'&&attr(node,'maxlength')==='70'));
 assert.ok(nodes.some(node=>node.tagName==='textarea'&&attr(node,'maxlength')==='170'));
 assert.ok(nodes.some(node=>node.tagName==='input'&&attr(node,'maxlength')==='80'));
 assert.ok(nodes.some(node=>node.tagName==='select'&&node.childNodes.filter(child=>child.tagName==='option').length===props().project.pages.length));
 assert.ok(!html.includes('Search Console')&&!html.includes('Analytics'));
});
test('numeric quality exposes category scores and separates Google instructions from page assessment',()=>{
 const audit=load('lib/sites/generatedSiteSeo.ts').auditGeneratedSiteSeo(props().project).pages[0];
 let nodes=elements(renderToStaticMarkup(React.createElement(GeneratedSiteSeo,props())));
 const summary=nodes.find(node=>attr(node,'data-quality')&&text(node).includes('Contrôles techniques'));
 assert.equal(attr(summary,'data-quality'),audit.quality.level);assert.match(text(summary),/Qualité de la page/u);
 assert.doesNotMatch(text(summary),/Bloqué|Insuffisant/u);
 assert.ok(text(summary).includes(`Contrôles techniques ${audit.quality.technicalScore}/100`));assert.ok(text(summary).includes(`Contrôles du contenu ${audit.quality.contentScore}/100`));assert.ok(text(summary).includes(`${audit.quality.known}/${audit.quality.total}`));
 const p=project();p.pages.forEach(page=>page.sections.forEach(section=>{section.body='Merci.';section.items=[];}));
 nodes=elements(renderToStaticMarkup(React.createElement(GeneratedSiteSeo,{...props(),project:p})));
 assert.equal(attr(nodes.find(node=>attr(node,'data-quality')&&text(node).includes('Contrôles techniques')),'data-quality'),'unknown');
 assert.ok(nodes.some(node=>node.tagName==='strong'&&text(node)==='Qualité de la page'));
 assert.ok(nodes.some(node=>node.tagName==='span'&&text(node)==='Hors indexation (noindex)'));
 assert.ok(nodes.some(node=>node.tagName==='summary'&&text(node)==='Méthode et limites'));
 assert.ok(nodes.some(node=>node.tagName==='p'&&text(node).includes('pertinence humaine, vitesse, indexation réelle')));
});

function browserBundle(example=project({media:true})){
 const ts=require('typescript'),sources={},dependencies={};
 function add(file){
  if(sources[file])return;
  sources[file]=ts.transpileModule(fs.readFileSync(path.join(ROOT,file),'utf8'),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;dependencies[file]={};
  for(const[,id]of sources[file].matchAll(/require\("([^"]+)"\)/gu)){
   if(id.endsWith('.css')||!id.startsWith('.')&&!id.startsWith('@/'))continue;
   const base=id.startsWith('@/')?id.slice(2):path.posix.normalize(path.posix.join(path.posix.dirname(file),id));
   const target=[base,base+'.ts',base+'.tsx'].find(name=>fs.existsSync(path.join(ROOT,name))&&fs.statSync(path.join(ROOT,name)).isFile());
   if(!target)throw Error('Missing '+id);dependencies[file][id]=target;add(target);
  }
 }
 add('app/dashboard/sites/GeneratedSiteSeo.tsx');
 for(const[id,pkg,name]of[['react','react','react.production.js'],['react/jsx-runtime','react','react-jsx-runtime.production.js'],['react-dom','react-dom','react-dom.production.js'],['react-dom/client','react-dom','react-dom-client.production.js'],['scheduler','scheduler','scheduler.production.js']])sources[id]=fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'cjs',name),'utf8');
 return `const sources=${JSON.stringify(sources)},deps=${JSON.stringify(dependencies)},cache={};
 function load(id){if(id==='next-intl')return{useLocale:()=> 'fr-FR'};if(id==='server-only')return{};if(id.endsWith('.css'))return{__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};if(cache[id])return cache[id].exports;if(!sources[id])throw Error('Missing '+id);const m=cache[id]={exports:{}};new Function('module','exports','require','process',sources[id])(m,m.exports,x=>load(deps[id]?.[x]??x),{env:{NODE_ENV:'production'}});return m.exports;}
 const React=load('react'),Seo=load('app/dashboard/sites/GeneratedSiteSeo.tsx').default,edit=load('lib/sites/generatedSiteSeo.ts');
 window.saves=[];window.requests=[];window.contentEdits=0;
 function App(){const[project,setProject]=React.useState(${JSON.stringify(example)});window.current=project;return React.createElement(Seo,{project,busy:false,enabled:true,canGenerate:true,topOffset:100,baseUrl:'https://atelier.example.fr/',onClose(){},onEditContent(index){window.contentEdits++;window.lastSection=index;},onSave:async(source,next)=>{window.saves.push({source,next});setProject(next);return true;},onRefine:async(instruction,mode,report)=>{window.requests.push({instruction,mode});window.reportSeo=report;report(40);if(window.deferAI)await new Promise(resolve=>window.releaseAI=resolve);if(window.failAI)throw Error('Local AI failure');const field=/\\[GENERATED_SEO:[^:]+:([^\\]]+)\\]/.exec(instruction)?.[1];const next=field==='imageAlt'?edit.withGeneratedImageAlt(project,project.visuals.hero.id,'Notre atelier clair et lumineux'):edit.withGeneratedPageSeo(project,'home',{...(field!=='description'?{title:'Atelier indépendant et créations locales'}:{}),...(field!=='title'?{description:'Découvrez notre atelier indépendant et ses services professionnels. Échangeons sur votre projet et préparons ensemble une réalisation qui vous ressemble.'}:{})});setProject(next);return true;}});}
 load('react-dom/client').createRoot(document.querySelector('main')).render(React.createElement(App));`;
}
for(const engine of[require('@playwright/test').chromium,require('@playwright/test').webkit])test(engine.name()+' four SEO tabs fit the viewport and preserve drafts through tabs and item pagination',{timeout:60000},async()=>{
 const browser=await engine.launch();try{
  const page=await newOfflineSitePage(browser),errors=[];page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
  await page.setContent('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#0d172b}</style><main></main>');
  await page.addStyleTag({content:fs.readFileSync(path.join(ROOT,'app/dashboard/sites/GeneratedSiteSeo.module.css'),'utf8')});await page.addScriptTag({content:browserBundle()});
  const seo=page.locator('[data-generated-site-seo]');await seo.waitFor();
  assert.equal(await seo.locator('.score').getAttribute('data-quality'),'poor');
  const measured=await page.evaluate(()=>load('lib/sites/generatedSiteSeo.ts').auditGeneratedSiteSeo(window.current).pages[0]);
  assert.equal(measured.quality.technicalScore,100,'Unicode prose must not hide rendered headings in WebKit');assert.deepEqual(measured.h1,['Un savoir-faire à votre service']);assert.equal(measured.findings.find(item=>item.code==='paragraphDuplication').status,'fail');
  const unicode=await page.evaluate(()=>['L’atelier et ses créations','Notre atelier 🪵'].map(title=>{
   const project=structuredClone(window.current);project.pages[0].title=title;
   const page=load('lib/sites/generatedSiteSeo.ts').auditGeneratedSiteSeo(project).pages[0];
   return {title,h1:page.h1,repeated:page.findings.find(item=>item.code==='paragraphDuplication').status};
  }));
  for(const item of unicode){assert.deepEqual(item.h1,[item.title]);assert.equal(item.repeated,'fail');}
  assert.equal(await seo.locator('.score').evaluate(node=>getComputedStyle(node).borderTopColor),'rgb(252, 131, 152)');
  assert.ok((await seo.locator('.qualitySummary').textContent()).includes('Qualité de la page'));
  const check=async()=>{
   const geometry=await seo.evaluate(node=>{const panel=node.querySelector('.content'),footer=node.querySelector('footer').getBoundingClientRect();return{scroll:panel.scrollHeight>panel.clientHeight+1,horizontal:document.documentElement.scrollWidth>innerWidth+1,footerVisible:footer.bottom<=innerHeight+1};});
   assert.deepEqual(geometry,{scroll:false,horizontal:false,footerVisible:true},JSON.stringify(await seo.evaluate(node=>({width:innerWidth,height:innerHeight,tab:node.querySelector('[aria-selected=true]')?.textContent,scroll:node.querySelector('.content').scrollHeight,available:node.querySelector('.content').clientHeight}))));
  };
  for(const[width,height]of[[1366,768],[1440,900],[390,844]]){
   await page.setViewportSize({width,height});
   for(const name of['Audit','Balises Google','Titres','Images']){
    await seo.getByRole('tab',{name,exact:true}).click();await seo.getByRole('tab',{name,exact:true,selected:true}).waitFor();await check();
    const folder=process.env.INRCY_SITE_INLINE_SCREENSHOTS;
    if(folder&&engine.name()==='chromium'&&width!==1366&&['Audit','Balises Google'].includes(name))await seo.screenshot({path:path.join(folder,`seo-${name==='Audit'?'audit':'balises'}-${width}.png`)});
   }
  }
  // Linux system fonts can wrap more than the Windows fonts used locally.
  // Exercise a wider serif face as well, retaining the same no-scroll contract.
  await page.setViewportSize({width:390,height:844});
  const fontStress=await page.addStyleTag({content:'[data-generated-site-seo]{font-family:Georgia,serif;line-height:1.6}'});
  for(const name of['Audit','Balises Google','Titres','Images']){
   await seo.getByRole('tab',{name,exact:true}).click();await check();
   if(name==='Audit')assert.equal(await seo.locator('.qualitySummary').isVisible(),true,'the complete assessment remains available in Audit');
   else{assert.equal(await seo.locator('.compactQuality').isVisible(),true);assert.match(await seo.locator('.compactQuality').textContent(),/^\d+\/100$/);}
  }
  await fontStress.evaluate(node=>node.remove());
  await seo.getByRole('tab',{name:'Balises Google',exact:true}).click();
  const title=seo.locator('input[maxlength="70"]');await title.fill('Un titre précis et relu pour notre atelier');
  await seo.getByRole('tab',{name:'Titres',exact:true}).click();const h1=seo.locator('input[maxlength="80"]');await h1.fill('Des créations au service de votre projet');
  await seo.getByRole('button',{name:'Suivant · Titres',exact:true}).click();await seo.getByRole('button',{name:'Précédent · Titres',exact:true}).click();assert.equal(await h1.inputValue(),'Des créations au service de votre projet');
  await seo.getByRole('tab',{name:'Images',exact:true}).click();const photo=seo.locator('#generated-seo-photos textarea:visible');await photo.fill('Établi et outils de notre atelier');
  await seo.getByRole('button',{name:'Suivant · Images',exact:true}).click();await photo.fill('Bois de chêne avant le ponçage');
  await seo.getByRole('button',{name:'Précédent · Images',exact:true}).click();assert.equal(await photo.inputValue(),'Établi et outils de notre atelier');
  await seo.getByRole('tab',{name:'Balises Google',exact:true}).click();assert.equal(await title.inputValue(),'Un titre précis et relu pour notre atelier');
  assert.equal(await seo.locator('.ai button').isDisabled(),true);
  await seo.locator('footer').getByRole('button',{name:'Enregistrer dans le brouillon',exact:true}).click();await page.waitForFunction(()=>window.saves.length===1);
  assert.equal(await page.evaluate(()=>window.current.seo.pages.find(p=>p.id==='home').title),'Un titre précis et relu pour notre atelier');
  assert.equal(await page.evaluate(()=>window.current.pages[0].title),'Des créations au service de votre projet');
  assert.deepEqual(await page.evaluate(()=>[window.current.visuals.hero.alt,window.current.visuals.gallery[0].alt]),['Établi et outils de notre atelier','Bois de chêne avant le ponçage']);
  await page.evaluate(()=>window.deferAI=true);
  await seo.locator('.ai input').fill('atelier');await seo.locator('.ai button').click();await page.waitForFunction(()=>window.requests.length===1);
  assert.equal(await seo.locator('.ai button').isDisabled(),true);
  assert.match(await seo.locator('.ai button').innerText(),/40 %/u);
  const status=seo.locator('footer [role=status]');
  assert.match(await status.innerText(),/40 %/u);
  await page.evaluate(()=>{window.reportSeo(80);window.reportSeo(40);});
  await status.filter({hasText:'80 %'}).waitFor();
  assert.match(await seo.locator('.ai button').innerText(),/80 %/u);
  await page.evaluate(()=>{window.deferAI=false;window.releaseAI();});
  await status.filter({hasText:'100 %'}).waitFor();
  assert.equal(await page.evaluate(()=>window.requests[0].mode),'seo');
  await seo.getByRole('tab',{name:'Audit',exact:true}).click();await seo.getByRole('button',{name:'Tous les contrôles',exact:true}).click();
  await revealFinding(seo,'title');await seo.locator('[data-finding="title"]').click();assert.equal(await seo.getByRole('tab',{name:'Balises Google',exact:true}).getAttribute('aria-selected'),'true');await seo.getByRole('tab',{name:'Audit',exact:true}).click();
  while(!await seo.getByRole('button',{name:'Précédent · Audit',exact:true}).isDisabled())await seo.getByRole('button',{name:'Précédent · Audit',exact:true}).click();
  const seen=new Set();for(let index=0;index<30;index++){for(const code of await seo.locator('[data-finding]').evaluateAll(nodes=>nodes.map(node=>node.dataset.finding)))seen.add(code);if(await seo.getByRole('button',{name:'Suivant · Audit',exact:true}).isDisabled())break;await seo.getByRole('button',{name:'Suivant · Audit',exact:true}).click();}
  assert.deepEqual([...seen].sort(),['title','description','duplicateTitle','duplicateDescription','h1','headingOrder','imageAlt','linkText','wordCount','canonical','indexability','language','topicAlignment','descriptionAlignment','textRepetition','paragraphDuplication','duplicateContent','internalLinks'].sort());await revealFinding(seo,'canonical');await seo.locator('[data-finding="canonical"]').click();
  assert.equal(await seo.getByRole('tab',{name:'Audit',exact:true}).getAttribute('aria-selected'),'true');assert.equal(await seo.locator('.scope code').textContent(),'https://atelier.example.fr/');
  await page.setViewportSize({width:390,height:480});await seo.getByRole('tab',{name:'Balises Google',exact:true}).click();assert.equal(await seo.locator('.content').evaluate(node=>getComputedStyle(node).overflowY),'auto');
  assert.equal(await seo.evaluate(node=>node.querySelector('footer').getBoundingClientRect().bottom<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1),true,'small-height scrolling keeps the footer and all controls reachable');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('SEO blocks incomplete saves, preserves cancelled page changes and saves all fields from the audit in one write',async()=>{
 const browser=await require('@playwright/test').chromium.launch();try{
  const page=await newOfflineSitePage(browser,{viewport:{width:320,height:568}});page.setDefaultTimeout(5000);
  await page.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0}</style><main></main>');
  await page.addStyleTag({content:fs.readFileSync(path.join(ROOT,'app/dashboard/sites/GeneratedSiteSeo.module.css'),'utf8')});await page.addScriptTag({content:browserBundle()});
  const seo=page.locator('[data-generated-site-seo]'),save=seo.locator('footer button'),select=seo.locator('select');
  const tab=name=>seo.getByRole('tab',{name,exact:true}).click();
  await tab('Titres');const heading=seo.locator('input[maxlength="80"]');await heading.fill('');
  await tab('Balises Google');assert.equal(await seo.locator('.ai button').isDisabled(),true);
  await seo.locator('input[maxlength="70"]').fill('Atelier et projets en bois');
  page.once('dialog',dialog=>dialog.dismiss());await select.selectOption('services');
  assert.equal(await select.inputValue(),'home');
  await save.click();await seo.getByRole('alert').waitFor();
  assert.equal(await heading.isVisible(),true);assert.equal(await page.evaluate(()=>window.saves.length),0);
  await heading.fill('Notre atelier');await tab('Audit');await save.click();
  await page.waitForFunction(()=>window.saves.length===1);
  assert.deepEqual(await page.evaluate(()=>[window.current.pages[0].title,window.current.seo.pages[0].title,window.requests.length]),['Notre atelier','Atelier et projets en bois',0]);
  await select.selectOption('services');assert.equal(await select.inputValue(),'services');
 }finally{await browser.close();}
});
test('audit AI corrects only the requested draft field once, preserves manual work and offers a review before publishing',{timeout:60000},async()=>{
 const browser=await require('@playwright/test').chromium.launch();try{
  const page=await newOfflineSitePage(browser,{viewport:{width:390,height:844}});page.setDefaultTimeout(5000);
  await page.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0}</style><main></main>');await page.addStyleTag({content:fs.readFileSync(path.join(ROOT,'app/dashboard/sites/GeneratedSiteSeo.module.css'),'utf8')});await page.addScriptTag({content:browserBundle()});
  const seo=page.locator('[data-generated-site-seo]'),optimize=seo.getByRole('button',{name:'Optimiser avec l’IA · Meta description',exact:true});await seo.waitFor();await revealFinding(seo,'duplicateDescription');await optimize.waitFor();
  const original=await page.evaluate(()=>window.current);
  await page.evaluate(()=>window.deferAI=true);await optimize.evaluate(button=>{button.click();button.click();});await page.waitForFunction(()=>window.requests.length===1);
  assert.match(await optimize.innerText(),/40 %/u);
  assert.equal(await seo.locator('.findingOptimize').filter({hasText:'40 %'}).count(),1);
  assert.match(await seo.locator('footer [role=status]').innerText(),/40 %/u);
  assert.equal(await page.evaluate(()=>window.requests[0].mode),'seo');assert.ok((await page.evaluate(()=>window.requests[0].instruction)).startsWith('[GENERATED_SEO:home:description]'));
  await page.evaluate(()=>{window.deferAI=false;window.releaseAI();});await seo.getByText('Brouillon mis à jour. Relisez la correction avant de publier votre site.',{exact:true}).waitFor();
  const comparison=seo.locator('[data-seo-comparison="saved"]');await comparison.waitFor();
  await comparison.locator('summary').click();
  assert.match(await comparison.innerText(),/Avant[\s\S]+Après[\s\S]+Découvrez notre atelier/u);
  assert.match(await comparison.locator('summary').innerText(),/\d+\/100 → \d+\/100/u);
  await comparison.locator('summary').click();
  assert.deepEqual(await page.evaluate(()=>window.current.pages),original.pages);assert.deepEqual(await page.evaluate(()=>window.current.visuals),original.visuals);assert.equal(await page.evaluate(()=>window.saves.length),0);
  await seo.getByRole('button',{name:'Relire la correction',exact:true}).click();assert.equal(await seo.getByRole('tab',{name:'Balises Google',exact:true}).getAttribute('aria-selected'),'true');assert.equal(await seo.locator('input[maxlength="70"]').inputValue(),modules()('lib/sites/generatedSiteSeo.ts').auditGeneratedSiteSeo(original).pages[0].title.value);
  await seo.getByRole('tab',{name:'Images',exact:true}).click();const imageAI=seo.getByRole('button',{name:/Optimiser les descriptifs de la page avec l’IA/u});await imageAI.click();await page.waitForFunction(()=>window.requests.length===2);
  assert.ok((await page.evaluate(()=>window.requests[1].instruction)).startsWith('[GENERATED_SEO:home:imageAlt]'));await page.waitForFunction(()=>window.current.visuals.hero.alt==='Notre atelier clair et lumineux');assert.equal(await page.evaluate(()=>window.current.visuals.hero.url),original.visuals.hero.url);
  const photo=seo.locator('textarea:visible');await photo.fill('Une description relue à conserver');assert.equal(await imageAI.isDisabled(),true);
  await seo.getByRole('tab',{name:'Audit',exact:true}).click();assert.equal(await seo.locator('.findingOptimize:not(:disabled)').count(),0);
  await seo.getByRole('tab',{name:'Images',exact:true}).click();assert.equal(await photo.inputValue(),'Une description relue à conserver');
  await photo.fill('Notre atelier clair et lumineux');await page.evaluate(()=>{window.failAI=true;window.deferAI=true;});await imageAI.click();
  await seo.locator('.photoAi button').filter({hasText:'40 %'}).waitFor();
  await page.evaluate(()=>window.releaseAI());await seo.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.requests.length),3);
  assert.doesNotMatch(await seo.locator('footer').innerText(),/%/u);assert.equal(await imageAI.isEnabled(),true);
 }finally{await browser.close();}
});
test('busy, read-only and exhausted-credit states do not expose an enabled paid optimization',()=>{
 for(const state of [{busy:true},{enabled:false},{canGenerate:false}]){
  const nodes=elements(renderToStaticMarkup(React.createElement(GeneratedSiteSeo,{...props(),...state})));
  const ai=nodes.find(node=>node.tagName==='button'&&text(node).includes('Optimiser les métadonnées'));
  assert.ok(ai);assert.ok(ai.attrs.some(item=>item.name==='disabled'));
  for(const button of nodes.filter(node=>node.tagName==='button'&&text(node).includes('Optimiser avec l’IA')))assert.ok(button.attrs.some(item=>item.name==='disabled'));
 }
 const readonly=elements(renderToStaticMarkup(React.createElement(GeneratedSiteSeo,{...props(),onSave:undefined})));
 assert.ok(readonly.filter(node=>['input','textarea'].includes(node.tagName)&&['70','170','80','120'].includes(attr(node,'maxlength'))).every(node=>node.attrs.some(item=>item.name==='disabled')||attr(node,'maxlength')==='120'));
});
test('audit request routes remain separate for title, description, heading texts, existing image descriptions and content',()=>{
 for(const field of['title','description','headings','imageAlt','content']){const instruction=generatedSeoFindingInstruction('services',field);assert.ok(instruction.startsWith(`[GENERATED_SEO:services:${field}]`));assert.match(instruction,/brouillon à relire avant publication/u);assert.match(instruction,/Ne modifie ni la canonique ni l’indexation/u);}
 assert.match(generatedSeoFindingInstruction('home','headings'),/conservant exactement leurs niveaux/u);assert.match(generatedSeoFindingInstruction('home','imageAlt'),/sans inventer leur apparence/u);
});
test('AI metadata requests preserve exact selected-page routing and quote optional focus phrases as data',()=>{
 for(const id of ['home','services','contact']){
  const request=generatedSeoInstruction(id,'artisan "local"');assert.ok(request.startsWith(`[GENERATED_SEO:${id}:metadata]`));assert.ok(request.includes(JSON.stringify('artisan "local"')));assert.match(request,/Préserve toutes les autres pages/);
 }
 assert.ok(!generatedSeoInstruction('home',' ').includes('Expression cible facultative'));
});
test('all generated SEO interface strings are populated in the ten supported locales',()=>{
 const expected=Object.keys(generatedSiteSeoCopy('fr-FR'));
 for(const locale of ['fr-FR','en-GB','de-DE','es-ES','it-IT','nl-NL','pt-PT','th-TH','zh-CN','tr-TR']){
  const copy=generatedSiteSeoCopy(locale);assert.deepEqual(Object.keys(copy),expected);for(const [key,value]of Object.entries(copy))assert.ok(typeof value==='string'&&value.trim(),`${locale}.${key}`);
 }
});

test('a free suggestion previews measured before and after text and scores, requires an explicit save and sends no AI request',async()=>{
 const browser=await require('@playwright/test').chromium.launch();try{
  const base=project({count:3}),home=base.pages[0];
  home.title='Réparation des meubles en bois';
  home.sections[0].body='Notre atelier assure la réparation des meubles en bois. Nous remplaçons les pièces usées et adaptons les finitions à chaque meuble.';
  const api=load('lib/sites/generatedSiteSeo.ts');
  const source=api.withGeneratedPageSeo(base,'home',{title:'Réparation',description:'Mobilier'});
  const page=await newOfflineSitePage(browser,{viewport:{width:390,height:844}});page.setDefaultTimeout(5000);
  await page.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0}</style><main></main>');
  await page.addStyleTag({content:fs.readFileSync(path.join(ROOT,'app/dashboard/sites/GeneratedSiteSeo.module.css'),'utf8')});
  await page.addScriptTag({content:browserBundle(source)});
  const seo=page.locator('[data-generated-site-seo]');await seo.waitFor();
  await revealFinding(seo,'description');
  const card=seo.locator('article').filter({has:page.locator('[data-finding="description"]')});
  await card.getByRole('button',{name:'Suggestion gratuite',exact:true}).click();
  const estimate=seo.locator('[data-seo-comparison=estimate]');await estimate.waitFor();
  assert.equal(await seo.locator('textarea[maxlength="170"]').inputValue(),home.sections[0].body);
  const scores=await estimate.locator('summary').innerText();
  const [,before,after]=scores.match(/(\d+)\/100 → (\d+)\/100/u);
  assert.ok(Number(after)>Number(before));
  assert.deepEqual(await page.evaluate(()=>[window.requests.length,window.saves.length,window.current.seo.pages[0].description]),[0,0,'Mobilier']);
  await seo.locator('footer').getByRole('button',{name:'Enregistrer dans le brouillon',exact:true}).click();
  const saved=seo.locator('[data-seo-comparison=saved]');await saved.waitFor();
  assert.ok((await saved.locator('summary').innerText()).includes(before+'/100 → '+after+'/100'));
  assert.deepEqual(await page.evaluate(()=>[window.requests.length,window.saves.length,window.current.seo.pages[0].description]),[0,1,home.sections[0].body]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 }finally{await browser.close();}
});

test('audit actions open the affected heading, image and duplicate paragraph rather than the first section',async()=>{
 const browser=await require('@playwright/test').chromium.launch();try{
  const source=project({count:3,media:true});
  source.pages[0].sections[1].title='Votre titre ici';
  source.visuals.gallery[0].alt='IMG_1234.jpg';
  const page=await newOfflineSitePage(browser,{viewport:{width:1280,height:840}});page.setDefaultTimeout(5000);
  await page.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0}</style><main></main>');
  await page.addStyleTag({content:fs.readFileSync(path.join(ROOT,'app/dashboard/sites/GeneratedSiteSeo.module.css'),'utf8')});
  await page.addScriptTag({content:browserBundle(source)});
  const seo=page.locator('[data-generated-site-seo]');await seo.waitFor();
  const edit=async code=>{
    await seo.getByRole('tab',{name:'Audit',exact:true}).click();
    await revealFinding(seo,code);
    await seo.locator('article').filter({has:page.locator('[data-finding="'+code+'"]')}).getByRole('button',{name:'Modifier',exact:true}).click();
  };
  await edit('headingOrder');
  assert.equal(await seo.locator('#generated-seo-headings input:visible').inputValue(),'Votre titre ici');
  await edit('imageAlt');
  assert.equal(await seo.locator('#generated-seo-photos textarea:visible').inputValue(),'IMG_1234.jpg');
  await edit('paragraphDuplication');
  assert.deepEqual(await page.evaluate(()=>[window.contentEdits,window.lastSection,window.requests.length,window.saves.length]),[1,2,0,0]);
 }finally{await browser.close();}
});

function dynamicServicesWithPhotos(){
 const source=compositionProject('graphic',true);
 const program=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
 Object.assign(source,{creationProgram:{version:2,id:program.id},designIdentity:'dynamic',designSystem:'dynamique-4',editorialVolume:'long-form-v1'});
 source.pages=program.pages.map(({id})=>source.pages.find(item=>item.id===id));
 source.artDirection.sections=program.pages.map(({id})=>source.artDirection.sections.find(plan=>plan.pageId===id));
 const services=source.pages.find(item=>item.id==='services');
 services.title='Fonctionnalités';
 services.sections=Array.from({length:4},(_,i)=>({...services.sections[1],type:'story',title:'Fonction '+(i+1),items:[],cta:null}));
 Object.assign(source.artDirection.sections.find(plan=>plan.pageId==='services'),{layouts:Array(4).fill('split'),media:Array(4).fill('feature'),density:Array(4).fill('balanced')});
 const slots=load('lib/sites/siteEditorialMedia.ts').siteEditorialPhotoSlots(source);
 const pictures=slots.map(({pageId,sectionIndex},n)=>{
  const id='40000000-0000-4000-8000-'+String(n+10).padStart(12,'0');
  const alt=pageId==='services'&&sectionIndex===3?'photo-4.jpg':'Atelier '+pageId+' '+(sectionIndex+1);
  return {...source.visuals.hero,id,url:source.visuals.hero.url.replace(source.visuals.hero.id,id),alt};
 });
 // A hand-picked image replaces the second automatic slot, in both the chapter and its thumbnail.
 const manual={...source.visuals.gallery[0],alt:'IMG_1234.jpg'};
 source.visuals={hero:pictures[0],gallery:[...pictures.slice(1),manual],blockOnlyIds:[manual.id]};
 services.sections[1].presentation={imageIds:[manual.id]};
 return source;
}

for(const engine of [require('@playwright/test').chromium,require('@playwright/test').webkit])test(engine.name()+' four-page Dynamique SEO edits all seven service images including the three chapter links',{timeout:60000},async()=>{
 const source=dynamicServicesWithPhotos();
 const audit=project=>load('lib/sites/generatedSiteSeo.ts').auditGeneratedSiteSeo(project).pages.find(item=>item.id==='services');
 const before=audit(source),finding=page=>page.findings.find(item=>item.code==='imageAlt');
 assert.equal(before.images.length,7);
 assert.deepEqual(before.images.map(image=>image.alt),['Atelier services 1','IMG_1234.jpg','Atelier services 3','Atelier services 1','IMG_1234.jpg','Atelier services 3','photo-4.jpg']);
 assert.equal(finding(before).value,3);
 const browser=await engine.launch();
 try{
  const page=await newOfflineSitePage(browser,{viewport:{width:engine.name()==='webkit'?390:1366,height:844}});
  page.setDefaultTimeout(5000);
  await page.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0}</style><main></main>');
  await page.addStyleTag({content:fs.readFileSync(path.join(ROOT,'app/dashboard/sites/GeneratedSiteSeo.module.css'),'utf8')});
  await page.addScriptTag({content:browserBundle(source)});
  const seo=page.locator('[data-generated-site-seo]');
  await seo.getByRole('combobox').selectOption('services');
  await revealFinding(seo,'imageAlt');
  await seo.locator('article').filter({has:page.locator('[data-finding="imageAlt"]')}).getByRole('button',{name:'Modifier',exact:true}).click();
  const photo=seo.locator('#generated-seo-photos textarea:visible');
  assert.equal(await photo.inputValue(),'IMG_1234.jpg');
  await seo.getByRole('button',{name:'Précédent · Images',exact:true}).click();
  const descriptions=['Atelier & outils de menuiserie','Plateau en chêne "brut"','Détail des assemblages','Établi de finition'];
  for(const [index,description] of descriptions.entries()){
   if(index)await seo.getByRole('button',{name:'Suivant · Images',exact:true}).click();
   assert.equal(await photo.inputValue(),before.images[index+3].alt);
   const context=await photo.evaluate(node=>document.getElementById(node.getAttribute('aria-describedby'))?.textContent??null);
   if(index<3)assert.ok(context?.includes(`${index+1}, ${index+4} sur 7`),context);
   else assert.equal(context,null);
   await photo.fill(description);
  }
  assert.equal(await seo.getByRole('button',{name:'Suivant · Images',exact:true}).isDisabled(),true);
  await seo.locator('footer').getByRole('button',{name:'Enregistrer dans le brouillon',exact:true}).click();
  await page.waitForFunction(()=>window.saves.length===1);
  const next=await page.evaluate(()=>window.current);
  assert.equal(await page.evaluate(()=>window.requests.length),0);
  assert.deepEqual(next.pages,source.pages);
  const after=audit(next);
  assert.deepEqual(after.images.map(image=>image.src),before.images.map(image=>image.src));
  assert.deepEqual(after.images.map(image=>image.alt),[...descriptions.slice(0,3),...descriptions]);
  assert.equal(finding(after).status,'pass');
  assert.equal(finding(after).value,0);
  const expected=structuredClone(source.visuals);
  for(const image of expected.gallery){
   const position=before.images.slice(3).findIndex(photo=>photo.id===image.id);
   if(position!==-1)image.alt=descriptions[position];
  }
  assert.deepEqual(next.visuals,expected,'manual selection, unrendered assets and original URLs must be preserved');
  const {files}=load('lib/sites/siteStaticBundle.ts').buildStaticSiteBundle(input({project:next}));
  const images=elements(files.find(file=>file.path==='services/index.html').content).filter(node=>node.tagName==='img');
  assert.deepEqual(images.map(img=>[attr(img,'src'),attr(img,'alt')]),after.images.map(item=>[item.src,item.alt]));
  assert.deepEqual(images.map(img=>attr(img,'aria-hidden')),['true','true','true',undefined,undefined,undefined,undefined]);
 }finally{await browser.close();}
});
