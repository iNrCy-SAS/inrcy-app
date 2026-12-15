/* Actual React preview, local browser only; no application/provider request. */
import { browserPreviewSources } from './browser-preview-sources.fixture.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {createRequire} from 'node:module';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT,require=createRequire(path.join(BASE,'package.json')),{chromium,webkit,expect}=require('@playwright/test');
const choose=f=>fs.existsSync(path.join(ROOT,f))?path.join(ROOT,f):path.join(BASE,f);
test('real preview publishes without a domain, offers the included URL, and keeps domain choice separate',{timeout:60000},async()=>{
 const {project}=await import(pathToFileURL(path.join(BASE,'tests/sites/static-renderer.fixture.mjs')).href),data=project(),dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace,sources={};
 for(const[name,file]of[['react','react.production.js'],['react/jsx-runtime','react-jsx-runtime.production.js'],['react-dom','react-dom.production.js'],['react-dom/client','react-dom-client.production.js'],['scheduler','scheduler.production.js']]){const packageName=name.startsWith('react-dom')?'react-dom':name.startsWith('react')?'react':name;sources[name]=fs.readFileSync(path.join(path.dirname(require.resolve(packageName+'/package.json')),'cjs',file),'utf8');}
 Object.assign(sources,browserPreviewSources('app/dashboard/sites/SiteFullPreview.tsx'));
 const code=`const sources=${JSON.stringify(sources)},dictionary=${JSON.stringify(dictionary)},cache={};function load(name,from=''){if(name==='next/script')return{__esModule:true,default:()=>null};if(name==='next-intl')return{useLocale:()=>'fr-FR',useTranslations:()=>key=>dictionary[key]??key};if(name.endsWith('.css'))return{__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};if(name.startsWith('@/'))name=name.slice(2)+'.ts';else if(name.startsWith('.')){const parts=(from.slice(0,from.lastIndexOf('/')+1)+name).split('/'),normalized=[];for(const part of parts){if(part==='..')normalized.pop();else if(part!=='.')normalized.push(part)}name=normalized.join('/')+'.ts'}if(!sources[name]&&sources[name+'x'])name+='x';if(cache[name])return cache[name].exports;if(!sources[name])throw Error('Unexpected dependency '+name);const m=cache[name]={exports:{}};new Function('require','module','exports','process',sources[name])(id=>load(id,name),m,m.exports,{env:{NODE_ENV:'production'}});return m.exports;}const React=load('react'),Preview=load('app/dashboard/sites/SiteFullPreview.tsx').default,root=load('react-dom/client').createRoot(document.getElementById('root'));globalThis.previewEvents={publish:0,domain:0,close:0};const props={project:${JSON.stringify(data)},busy:false,domain:null,technicalUrl:null,error:null,canContinue:true,launchAllowed:true,onClose(){previewEvents.close++},async onRefine(){},onChooseDomain(){previewEvents.domain++},onPublish(){previewEvents.publish++}};globalThis.updatePreview=extra=>root.render(React.createElement(Preview,{...props,...extra}));updatePreview({});`;
 const css=fs.readFileSync(path.join(BASE,'app/dashboard/sites/SiteFullPreview.module.css'),'utf8').replace(/:global\(([^)]+)\)/gu,'$1');
 for(const browserType of[chromium,webkit]){const browser=await browserType.launch({headless:true});
 try{const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],requests=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>{requests.push(r.request().url());return r.abort();});await page.setContent('<!doctype html><html><head><style>'+css+'</style></head><body><div id="root"></div></body></html>');await page.addScriptTag({content:code});await page.waitForFunction(()=>document.querySelector('[data-site-full-preview]')!==null);assert.deepEqual(errors,[]);
  await page.getByRole('button',{name:dictionary.quickPublish+' ↗',exact:true}).click();assert.deepEqual(await page.evaluate(()=>previewEvents),{publish:1,domain:0,close:0});
  const more=page.locator('[data-site-more][aria-expanded]');
  const domain=page.getByRole('button',{name:dictionary.domainOpen,exact:true});
  await expect(page.getByRole('button',{name:dictionary.quickModify,exact:true})).toBeVisible();
  await expect(more).toHaveAttribute('aria-expanded','false');
  await expect(domain).toBeHidden();
  await more.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded','true');
  await expect(domain).toBeVisible();
  await domain.focus();
  await page.keyboard.press('Escape');
  await expect(more).toHaveAttribute('aria-expanded','false');
  await expect(more).toBeFocused();
  await expect(domain).toBeHidden();
  assert.deepEqual(await page.evaluate(()=>previewEvents),{publish:1,domain:0,close:0});
  await more.click();await domain.click();
  assert.equal(await page.evaluate(()=>previewEvents.domain),1);
  await page.evaluate(()=>updatePreview({canManageDomains:false,canPublishTechnical:false}));
  // Check access while the menu is open, otherwise a hidden domain action would also pass.
  await expect(more).toHaveAttribute('aria-expanded','false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded','true');
  await page.getByText(dictionary.publicationDeploymentPending,{exact:true}).waitFor();
  await expect(domain).toHaveCount(0);
  assert.equal(await page.getByRole('button',{name:dictionary.quickPublish+' ↗',exact:true}).isEnabled(),false);
  await page.evaluate(()=>updatePreview({canManageDomains:false,canPublishTechnical:true}));
  await page.getByText(dictionary.publicationDeploymentPending,{exact:true}).waitFor({state:'hidden'});
  assert.equal(await page.getByRole('button',{name:dictionary.quickPublish+' ↗',exact:true}).isEnabled(),true);
  if(await more.getAttribute('aria-expanded')==='false')await more.click();
  await expect(more).toHaveAttribute('aria-expanded','true');
  await expect(domain).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded','false');
  const included='https://s-native-001.inrcy.fr/direct/sites/10000000-0000-4000-8000-000000000001/current/';await page.evaluate(url=>updatePreview({technicalUrl:url,publicationMatchesPreview:true}),included);assert.equal(await page.getByRole('link',{name:dictionary.launchOpen+' ↗',exact:true}).getAttribute('href'),included);
  const professional='https://atelier.example.test/';await page.evaluate(([publicUrl,technicalUrl])=>updatePreview({verifiedPublicUrl:publicUrl,technicalUrl,publicationMatchesPreview:true}),[professional,included]);
  assert.equal(await page.getByRole('link',{name:dictionary.domainLaunchOpen+' ↗',exact:true}).getAttribute('href'),professional);assert.equal(await page.locator('a[href="'+included+'"]').count(),0);
  await page.evaluate(()=>updatePreview({verifiedPublicUrl:null}));
  await page.locator('nav a[data-site-page="contact"]').click();assert.equal(page.url(),'about:blank');
  const overflow=await page.locator('header').first().evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));assert(overflow.scroll<=overflow.client+1,JSON.stringify(overflow));
  await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>previewEvents.close),1);assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
 }finally{await browser.close();}
 }
});
