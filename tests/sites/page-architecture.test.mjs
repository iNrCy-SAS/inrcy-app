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

test('the first contact action keeps its approved label and takes the reader to the form once', () => {
  const project = edition(SITE_DESIGN_SYSTEMS[0]);
  project.pages.find(page => page.id === 'contact').sections[0].cta = { action:'quote', label:'Décrire ma demande' };
  const html = renderStaticSiteBody({project, pageId:'contact'});
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  assert.equal(main.match(/href="#inrcy-contact-title"/gu)?.length, 1);
  assert.ok(main.includes('>Décrire ma demande<'));
  assert.equal(main.match(/href="mailto:/gu)?.length, 1);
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
