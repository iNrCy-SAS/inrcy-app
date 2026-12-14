import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import { compositionProject } from './composition-renderer.fixture.mjs';
import { modules, require } from './static-renderer.fixture.mjs';

const load = modules();
const { SITE_DESIGN_SYSTEMS } = load('lib/sites/siteDesignSystems.ts');
const { siteCreationProgram } = load('lib/sites/siteCreationPrograms.ts');
const { renderStaticSiteBody } = load('lib/sites/siteStaticRenderer.ts');
const { staticSiteStylesFor } = load('lib/sites/siteStaticStyles.ts');
const { chromium } = require('playwright');

function edition(system) {
  const project = compositionProject('editorial', true);
  const program = siteCreationProgram(system.pages, 2);
  project.designSystem = system.id;
  project.designIdentity = {luxe:'luxury', dynamique:'dynamic', authentique:'authentic'}[system.style];
  project.creationProgram = { version: 2, id: program.id };
  project.editorialVolume = 'long-form-v1';
  project.artDirection.hero = program.hero;
  project.artDirection.rhythm = program.rhythm;
  project.pages = program.pages.map(page => ({
    id: page.id, title: 'Page ' + page.id,
    sections: page.blocks.map((block, i) => ({
      type: block.type, title: page.id === 'faq' ? 'Question <' + i + '> & réponse ?' : 'Rubrique ' + i,
      body: 'Notre atelier prépare la visite.\n\nLes dimensions disponibles permettent de comparer les possibilités.',
      items: block.type === 'process' ? ['Relever <les cotes>.', 'Comparer avec le plan.'] : [],
      cta: null,
    })),
  }));
  project.artDirection.sections = program.pages.map(page => ({
    pageId: page.id, opening: page.opening, layouts: page.blocks.map(block => block.layout),
    density: page.blocks.map(block => block.density), media: page.blocks.map(block => block.media),
  }));
  return project;
}

test('all nine interiors retain ordered source copy and manual block composition', () => {
  for (const system of SITE_DESIGN_SYSTEMS) {
    const project = edition(system);
    const page = project.pages.find(page => page.id === 'about');
    const block = page.sections[1];
    block.type = 'process';
    block.items = ['Relever <les cotes>.', 'Comparer avec le plan : rapprocher les mesures du dessin fourni.'];
    const render = () => renderStaticSiteBody({project, pageId: 'about'});
    assert.match(render(), /<ol class="inrcy-method" role="list">.*Relever &lt;les cotes&gt;.*<h3>Comparer avec le plan<\/h3><p>rapprocher les mesures du dessin fourni\.<\/p>.*<\/ol>/su, system.id);
    block.presentation = { layout: 'steps' };
    const edited = render();
    assert.doesNotMatch(edited, /class="inrcy-method"/u);
    assert.ok(edited.includes('Relever &lt;les cotes&gt;'));
    delete project.designSystem;
    delete block.presentation;
    assert.doesNotMatch(render(), /class="inrcy-method"/u);
  }
});

test('a short illustrated chapter keeps its action next to the copy and after any authored list', () => {
  const {parse} = require('next/dist/compiled/node-html-parser');
  for (const system of SITE_DESIGN_SYSTEMS) {
    const project = edition(system);
    const section = project.pages.find(page => page.id === 'about').sections[1];
    section.type = 'story';
    section.presentation = {imageIds:[project.visuals.gallery[0].id]};
    section.cta = {action:'contact',label:'Préparer la visite'};
    const article = () => parse(renderStaticSiteBody({project, pageId:'about'})).querySelector('#inrcy-section-about-2');
    const link = '.inrcy-site-cta';
    for (const body of ['Une seule idée.', 'Une idée.\n\nUne précision.']) {
      section.body = body;
      section.items = [];
      const current = article();
      assert.equal(current.querySelectorAll(link).length, 1, system.id);
      assert.equal(current.querySelector('.inrcy-article-grid '+link).getAttribute('href'), '/contact/');
      assert.equal(current.querySelector('.inrcy-article-tail'), null);
    }
    section.items = ['Le plan de la pièce', 'La hauteur du plafond'];
    const tail = article().querySelector('.inrcy-article-tail');
    assert.equal(tail.querySelectorAll('li').length, 2);
    assert.equal(tail.childNodes.at(-1).getAttribute('href'), '/contact/');
    section.items = [];
    section.presentation.background = '#eae2df';
    assert.ok(article().querySelector('.inrcy-article-tail '+link));
  }
});

test('Collection opens the focused print without shifting service links and falls back for narrow views and missing images', {timeout:30000}, async () => {
  const project = edition(SITE_DESIGN_SYSTEMS.find(system => system.id === 'luxe-6'));
  project.artDirection.imagePosition = 'bottom';
  project.pages[0].sections[2].type = 'story';
  project.pages[0].sections[2].presentation = {imageIds:[project.visuals.hero.id]};
  const directory = project.pages[0].sections.find(section => section.type === 'services');
  const original = project.visuals.gallery[0];
  for (const prefix of ['60000001', '60000002']) {
    const id = original.id.replace(/^.{8}/u,prefix);
    project.visuals.gallery.push({...original, id, url:original.url.replace(original.id,id)});
  }
  directory.presentation = {imageIds:project.visuals.gallery.map(image => image.id)};
  const browser = await chromium.launch({headless:true});
  try {
    const tab = await browser.newPage({viewport:{width:1366,height:840},reducedMotion:'reduce'});
    await tab.route(/^https?:\/\//u,route=>route.abort());
    const render = () => tab.setContent('<!doctype html><style>'+staticSiteStylesFor(project,false)+'</style>'+renderStaticSiteBody({project,pageId:'home'}));
    await render();
    const links = tab.locator('a.inrcy-offer-card');
    const sizes = () => links.evaluateAll(cards => cards.map(card => {
      const rect = card.querySelector('figure')?.getBoundingClientRect();
      return {title:card.querySelector('h3').getBoundingClientRect().y+scrollY, height:rect?.height ?? 0};
    }));
    const initial = await sizes();
    assert.equal(initial.length, 3);
    assert.ok(initial[0].height > 2 * initial[1].height && initial[2].height > 0);
    await links.first().focus();
    await tab.keyboard.press('Tab');
    const next = await sizes();
    assert.ok(next[1].height > 2 * next[0].height);
    assert.deepEqual(initial.map(item=>item.title), next.map(item=>item.title));
    await tab.setViewportSize({width:320,height:800});
    assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1), true);
    assert.ok((await sizes()).every(item=>item.height > 44));
    const zoom = tab.locator('#inrcy-section-home-3 .inrcy-detail-view');
    assert.equal(await zoom.locator('label').innerText(),'Voir le détail');
    await zoom.locator('input').focus();
    await tab.keyboard.press('Space');
    assert.equal(await zoom.locator('label').innerText(),'Vue entière');
    const origin = await zoom.locator('figure img').evaluate(image =>
      parseFloat(getComputedStyle(image).transformOrigin.split(' ')[1])/image.offsetHeight);
    assert.ok(Math.abs(origin - .8) < .02);
    await zoom.locator('label').click();
    assert.equal(await zoom.locator('input').isChecked(),false);
    await tab.setViewportSize({width:1366,height:840});
    directory.presentation.imageIds.pop();
    await render();
    const partial = await sizes();
    assert.equal(partial[0].height, partial[1].height);
    assert.equal(partial[2].height, 0);
  } finally { await browser.close(); }
});

test('the first article keeps a valid outline when the page and its opening share a title', () => {
  const {parse} = require('next/dist/compiled/node-html-parser');
  const project = edition(SITE_DESIGN_SYSTEMS.find(system=>system.id==='luxe-8'));
  const page = project.pages.find(item=>item.id==='area');
  project.serviceAreas = ['Nantes'];
  const first = page.sections[0];
  first.type = 'process';
  first.title = page.title;
  first.items = ['Relevé initial : mesurer les dimensions du passage.', 'Choix du plan : comparer les options avec le relevé.'];
  const opening = () => parse(renderStaticSiteBody({project,pageId:'area'})).querySelector('.inrcy-article-opening');
  let article = opening();
  assert.deepEqual(article.querySelectorAll('h1,h2,h3').map(el=>el.tagName), ['H1','H2','H2','H2']);
  first.title = 'Préparer le projet';
  article = opening();
  assert.deepEqual(article.querySelectorAll('h1,h2,h3').map(el=>el.tagName), ['H1','H2','H3','H3','H3']);
  assert.equal(article.querySelector('.inrcy-article-heading').tagName,'HEADER');
});

test('the first contact action keeps its approved label and takes the reader to the form once', () => {
  const project = edition(SITE_DESIGN_SYSTEMS[0]);
  project.pages.find(page => page.id === 'contact').sections[0].cta = { action:'quote', label:'Décrire ma demande' };
  const html = renderStaticSiteBody({project, pageId:'contact'});
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  assert.equal(main.match(/href="#inrcy-contact-title"/gu)?.length, 1);
  assert.ok(main.includes('>Décrire ma demande<'));
  assert.equal(main.match(/href="mailto:/gu)?.length, 1);
});

test('nine signed systems provide real, localized editorial links without repeating the current page or an approved action', () => {
  const headings = {fr:'À lire aussi',en:'Related pages',de:'Passend zum Thema',es:'Páginas relacionadas',it:'Pagine correlate',nl:'Gerelateerde pagina’s',pt:'Páginas relacionadas',th:'หน้าที่เกี่ยวข้อง',zh:'相关页面',tr:'İlgili sayfalar'};
  for (const system of SITE_DESIGN_SYSTEMS) {
    const project = edition(system);
    for (const language of ['fr','en','de','es','it','nl','pt','th','zh','tr']) {
      project.language = language;
      const urls = Object.fromEntries(project.pages.map(page => [page.id, '/exemple/'+page.id+'/']));
      for (const page of project.pages) {
        const html = renderStaticSiteBody({project, pageId:page.id, urls});
        const related = html.match(/<nav class="inrcy-related".*?<\/nav>/su)?.[0];
        assert.ok(related && html.indexOf(related)<html.indexOf('</main>'),system.id+'/'+page.id);
        assert.equal(related.match(/id="inrcy-related-title">([^<]+)/u)[1],headings[language]);
        const found=[...related.matchAll(/href="([^"]+)" data-site-page="([^"]+)">([^<]+)/gu)];
        assert.ok(found.length>=1&&found.length<=3);
        assert.equal(new Set(found.map(hit=>hit[2])).size,found.length);
        for (const [,url,id,text] of found) {
          assert.ok(id!==page.id && urls[id]===url && text.trim(),system.id+'/'+page.id+' → '+id);
        }
        if (['home','services','service2','service3','area','approach'].includes(page.id)) {
          const main=html.slice(html.indexOf('<main'),html.indexOf('</main>'));
          assert.equal((main.match(/class="inrcy-site-cta" href="[^"]+" data-site-page="contact"/gu)||[]).length,1,system.id+'/'+page.id);
        }
        if (page.id==='contact') assert.ok(html.indexOf('name="name"')<html.indexOf(related));
      }
    }
    const offer=project.pages.find(page=>page.id==='services');
    for(const action of ['booking','quote','contact']){
      offer.sections[0].cta={action,label:'Contacter mon atelier'};
      const html=renderStaticSiteBody({project,pageId:'services'});
      const nav=html.match(/<nav class="inrcy-related".*?<\/nav>/su)[0];
      assert.ok(html.includes('Contacter mon atelier'));assert.ok(!nav.includes('data-site-page="contact"'));
    }
    delete project.designSystem;
    assert.ok(!renderStaticSiteBody({project,pageId:'services'}).includes('class="inrcy-related"'));
  }
});

test('a contact hero retains its authored heading, image and local layout beneath the first field', () => {
  const project = edition(SITE_DESIGN_SYSTEMS[0]);
  const block = project.pages.find(page => page.id === 'contact').sections[0];
  block.type = 'hero';
  block.presentation = {heroHeading:'Parlons de votre projet',heroLayout:'split',background:'#e7f2ef',imageIds:[project.visuals.hero.id]};
  block.body = 'Voici le détail local à garder lorsque le formulaire change de place.';
  const html = renderStaticSiteBody({project, pageId:'contact'});
  const main = html.slice(html.indexOf('<main'),html.indexOf('</main>'));
  const start = main.indexOf('id="inrcy-section-contact-1"');
  assert.equal(main.match(/<h1>/gu)?.length,1);
  assert.ok(main.includes('<h1>Parlons de votre projet</h1>'));
  assert.ok(start>main.indexOf('name="name"'));
  assert.ok(main.slice(start).includes(project.visuals.hero.url));
  assert.ok(main.slice(start).includes(block.body));
  assert.match(main,/class="inrcy-site-intro".*?data-local-surface="true".*?data-opening="lead"/su);
});

test('reading actions follow the actual service directory, word volume, local choices and available routes in all nine native designs', () => {
  const {parse} = require('next/dist/compiled/node-html-parser');
  for (const system of SITE_DESIGN_SYSTEMS) {
    const project = edition(system);
    for (const page of project.pages) {
      const count = ['contact','faq'].includes(page.id) ? 4 : 6;
      const plan = project.artDirection.sections.find(plan=>plan.pageId===page.id);
      while (page.sections.length<count) {
        page.sections.push({type:'story',title:'Un autre aspect',body:'',items:[],cta:null});
        plan.layouts.push('split'); plan.density.push('balanced'); plan.media.push('none');
      }
      for (const section of page.sections) section.body='Comparer les détails et préparer les questions de la prochaine rencontre. '.repeat(9).trim();
    }
    const offer=project.pages.find(page=>page.id==='services');
    const hero=project.pages[0].sections.find(section=>section.type==='hero');
    hero.items=['Première précision du professionnel','Deuxième précision du professionnel'];
    const render=id=>parse(renderStaticSiteBody({project,pageId:id})).querySelector('main');
    const written={action:'quote',label:'Discuter de mes dimensions'};
    offer.sections.at(-1).cta=written;
    for (const locale of ['fr','en','de','es','it','nl','pt','th','zh','tr']) {
      project.language=locale;
      const main=render('services');
      const links=main.querySelectorAll('a.inrcy-site-cta');
      assert.equal(links.length,3,system.id+'/'+locale);
      assert.deepEqual(links.map(a=>a.getAttribute('data-site-page')),['contact',system.pages===8?'faq':'about','contact']);
      assert.ok(main.querySelector('#inrcy-section-services-3 a.inrcy-site-cta'));
      assert.equal(links.at(-1).text,written.label);
      assert.ok(links[0].text.trim()&&links[0].text!==links.at(-1).text);
      const contact=render('contact');
      assert.equal(contact.querySelectorAll('a.inrcy-site-cta[href="#inrcy-contact-title"]').length,1);
      assert.ok(!contact.querySelector('a.inrcy-site-cta[data-site-page="contact"]'));
      const home=render('home');
      const entry=home.querySelector('a.inrcy-site-cta');
      assert.ok(home.toString().indexOf(entry.toString())<home.toString().indexOf('Première précision du professionnel'));
      if (system.pages===4) assert.equal(entry.getAttribute('data-site-page'),'services');
      else {
        const directory=home.querySelector(entry.getAttribute('href'));
        assert.deepEqual(directory.querySelectorAll('a.inrcy-offer-card').map(a=>a.getAttribute('href')),['/services/','/service2/','/service3/']);
        assert.ok(directory.querySelectorAll('.inrcy-offer-link').every(link=>link.text.trim()));
      }
    }
    offer.sections[1].cta={label:'Ma destination approuvée',action:'services'};
    const manual=render('services');
    const chosen=manual.querySelector('#inrcy-section-services-2 a.inrcy-site-cta');
    assert.ok(chosen.getAttribute('href').startsWith('#inrcy-section-services-'));
    assert.ok(manual.querySelector(chosen.getAttribute('href')));
    assert.equal(manual.querySelectorAll('#inrcy-section-services-3 a.inrcy-site-cta').length,0);
    offer.sections.at(-1).cta=null;
    offer.sections.at(-1).presentation={hideDefaultCta:true};
    assert.equal(render('services').querySelectorAll('section').at(-1).querySelectorAll('a.inrcy-site-cta').length,0);
  }
});

test('decision links use the named offer, respect local actions and distinguish an offer from its directory', () => {
  const {parse} = require('next/dist/compiled/node-html-parser');
  for (const system of SITE_DESIGN_SYSTEMS) {
    const project = edition(system);
    const services = project.pages.find(page => page.id === 'services');
    const other = project.pages.find(page => page.id === 'service2');
    const render = id => parse(renderStaticSiteBody({project,pageId:id})).querySelector('main');
    const page = project.pages.find(item => item.id === 'about');
    const section = page.sections[1];
    section.type = 'values';
    const source = other || services;
    for (const [locale,name] of [['fr','Conseil matières'],['en','Material advice'],['zh','材料咨询'],['tr','Malzeme danışmanlığı']]) {
      project.language = locale;
      source.navLabel = name;
      section.body = (name+' — des conseils pour comparer les produits disponibles dans votre atelier. ').repeat(14).trim();
      const link = render('about').querySelector('.inrcy-decision-link');
      assert.equal(link.getAttribute('href'),'/'+source.id+'/');
      assert.equal(link.querySelector('strong').text, name);
    }
    for (const entry of page.sections) entry.presentation = {hideDefaultCta:true};
    assert.equal(render('about').querySelector('.inrcy-decision-link'),null);
    project.language = 'fr';
    const home = project.pages[0];
    const hero = home.sections.find(entry => entry.type === 'hero');
    services.navLabel = 'Dessin des volumes';
    hero.cta = {action:'services',label:'Découvrir les prestations'};
    const href = render('home').querySelector('.inrcy-site-cta').getAttribute('href');
    if (system.pages === 4) assert.equal(href,'/services/');
    else {
      assert.equal(render('home').querySelector(href).querySelectorAll('a.inrcy-offer-card').length,3);
      hero.cta.label = 'Explorer le dessin des volumes';
      assert.equal(render('home').querySelector('.inrcy-site-cta').getAttribute('href'),'/services/');
    }
  }
});

test('offline directory and contact actions move keyboard focus to the real destination on mobile WebKit', {timeout:30000}, async()=>{
  const project=edition(SITE_DESIGN_SYSTEMS.find(system=>system.id==='dynamique-8'));
  const contact=project.pages.find(page=>page.id==='contact');
  contact.sections.at(-1).cta={action:'quote',label:'Présenter ma demande'};
  const directory=await mkdtemp(path.join(os.tmpdir(),'inrcy-reading-actions-'));
  const browser=await require('playwright').webkit.launch();
  try {
    const tab=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
    await tab.route(/^https?:\/\//u,route=>route.abort());
    for (const id of ['home','contact']) {
      const file=path.join(directory,id+'.html');
      await writeFile(file,'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+staticSiteStylesFor(project)+'</style>'+renderStaticSiteBody({project,pageId:id}));
      await tab.goto(pathToFileURL(file).href);
      const entry=tab.locator(id==='home'?'main a.inrcy-site-cta':'main a[href="#inrcy-contact-title"]').first();
      const target=await entry.getAttribute('href');
      assert.ok(target.startsWith('#'));
      await entry.focus();await tab.keyboard.press('Enter');
      assert.ok(await tab.locator(target).evaluate(el=>document.activeElement===el));
      assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      if (id==='contact') {
        await tab.keyboard.press('Tab');
        assert.equal(await tab.locator('input[name=name]').evaluate(el=>el===document.activeElement),true);
      }
    }
  } finally {await browser.close();await rm(directory,{recursive:true,force:true});}
});

test('every page links to Contact and the first field is usable immediately across the nine designs', {timeout: 90000}, async () => {
  const browser = await chromium.launch();
  try {
    const tab = await browser.newPage({reducedMotion:'reduce'});
    const site = 'https://site.test';
    const action = 'https://app.inrcy.com/api/sites/contact/835cd268-d134-4f18-a76f-b21ba72e338a/c1.'+'a'.repeat(43);
    let responses = new Map();
    await tab.route('**/*', route => {
      const url = new URL(route.request().url());
      const html = url.origin === site && responses.get(url.pathname);
      return html ? route.fulfill({contentType:'text/html;charset=utf-8',body:html}) : route.abort();
    });
    for (const system of SITE_DESIGN_SYSTEMS) {
      const project = edition(system);
      const urls = Object.fromEntries(project.pages.map(page => [page.id, page.id === 'home' ? '/' : '/'+page.id+'/']));
      const css = staticSiteStylesFor(project);
      const contact = project.pages.find(page => page.id === 'contact');
      contact.title = 'Parlons de votre projet et de vos idées pour votre nouvel atelier';
      contact.sections[0].presentation = {background:'#e7f2ef',layout:'split'};
      contact.sections[0].cta = {action:'quote',label:'Écrire à notre atelier'};
      project.pages.find(page=>page.id==='services').sections[0].cta = {action:'contact',label:'Parler de ma demande'};
      responses = new Map(project.pages.map(page => {
        const html = renderStaticSiteBody({project, pageId:page.id, urls, contactAction:action});
        assert.match(html, /href="\/contact\/" data-site-page="contact"/u, system.id+'/'+page.id);
        return [urls[page.id], '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style>'+html];
      }));
      for (const viewport of [{width:320,height:568},{width:1440,height:800}]) {
        await tab.setViewportSize(viewport);
        await tab.goto(site+'/services/');
        await tab.getByRole('link',{name:'Parler de ma demande'}).click();
        assert.equal(tab.url(),site+'/contact/');
        assert.equal(await tab.getByRole('heading',{level:1}).allTextContents().then(h=>h.join('/')),contact.title);
        const form=tab.getByRole('form'), field=form.locator('input[name=name]');
        assert.equal(await form.getAttribute('action'),action);
        const first=await field.boundingBox();
        assert.ok(first&&first.y>=0&&first.y+first.height<=viewport.height,system.id+' first field '+JSON.stringify(first)+' at '+viewport.width);
        await field.fill('Exemple local');
        assert.equal(await field.inputValue(),'Exemple local');
        assert.equal(await tab.locator('#inrcy-section-contact-1').getAttribute('data-local-layout'),'true');
        await tab.getByRole('link',{name:'Écrire à notre atelier'}).click();
        assert.ok(await tab.locator('#inrcy-contact-title').evaluate(h=>h===document.activeElement));
        await tab.keyboard.press('Tab');
        assert.ok(await field.evaluate(e=>document.activeElement===e));
        assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),system.id);
        const onward=tab.locator('main .inrcy-related a').first();
        const destination=await onward.getAttribute('href');
        await onward.focus();
        await Promise.all([tab.waitForURL(site+destination),tab.keyboard.press('Enter')]);
        assert.ok(await tab.getByRole('heading',{level:1}).isVisible());
      }
    }
  } finally { await browser.close(); }
});

test('each localized question index links to the corresponding editable disclosure, including a locally edited opening', () => {
  const project = edition(SITE_DESIGN_SYSTEMS.find(system => system.id === 'authentique-8'));
  const page = project.pages.find(page => page.id === 'faq');
  for (const language of ['fr','en','de','es','it','nl','pt','th','zh','tr']) {
    project.language = language;
    for (const presentation of [undefined, {layout:'split'}]) {
      if (presentation) page.sections[0].presentation = presentation;
      else delete page.sections[0].presentation;
      const html = renderStaticSiteBody({project, pageId:'faq'});
      assert.equal(html.match(/class="inrcy-question-index"/gu)?.length, 1);
      for (const [index] of page.sections.entries()) {
        assert.equal(html.split('href="#inrcy-question-' + (index + 1) + '"').length, 2);
        assert.ok(html.includes('<summary id="inrcy-question-' + (index + 1) + '"><h2>Question &lt;' + index + '&gt; &amp; réponse ?</h2>'));
      }
    }
  }
  delete project.editorialVolume;
  assert.doesNotMatch(renderStaticSiteBody({project, pageId:'faq'}), /inrcy-question-index|inrcy-question-\d/u);
});

test('a keyboard visitor can jump from the index to the first or last question and toggle its answer', {timeout: 30000}, async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const project = edition(SITE_DESIGN_SYSTEMS.find(system => system.id === 'luxe-8'));
    const tab = await browser.newPage({ viewport:{width:390,height:844}, reducedMotion:'reduce' });
    await tab.route(/^https?:\/\//u, route => route.abort());
    await tab.setContent('<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'
      + staticSiteStylesFor(project) + '</style>' + renderStaticSiteBody({project, pageId:'faq'}));
    const index = tab.locator('.inrcy-question-index a');
    for (const link of [index.first(), index.last()]) {
      const href = await link.getAttribute('href');
      await link.focus();
      await tab.keyboard.press('Enter');
      const target = tab.locator(href);
      assert.ok(await target.evaluate(el => document.activeElement === el));
      await tab.keyboard.press('Space');
      assert.equal(await target.evaluate(el => el.parentElement.open), false);
      await tab.keyboard.press('Space');
      assert.equal(await target.evaluate(el => el.parentElement.open), true);
    }
    assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  } finally { await browser.close(); }
});
