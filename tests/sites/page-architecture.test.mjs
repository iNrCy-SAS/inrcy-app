import assert from 'node:assert/strict';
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
  const headings = {fr:'À lire aussi',en:'Related pages',de:'Passend zum Thema',es:'Páginas relacionadas',it:'Pagine correlate',nl:'Gerelateerde pagina’s',pt:'Páginas relacionadas',th:'หน้าที่เกี่ยวข้อง',zh:'相关页面'};
  for (const system of SITE_DESIGN_SYSTEMS) {
    const project = edition(system);
    for (const language of ['fr','en','de','es','it','nl','pt','th','zh']) {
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
        if (['home','services','service2','service3','area','approach'].includes(page.id)) assert.ok(related.includes('class="inrcy-site-cta"'));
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
  for (const language of ['fr','en','de','es','it','nl','pt','th','zh']) {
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
