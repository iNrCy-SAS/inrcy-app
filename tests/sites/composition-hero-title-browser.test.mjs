import test from 'node:test';
import assert from 'node:assert/strict';
import { compositionProject, modules, require } from './composition-renderer.fixture.mjs';

const load = modules();
const { renderStaticSiteBody } = load('lib/sites/siteStaticRenderer.ts');
const { staticSiteStylesFor } = load('lib/sites/siteStaticStyles.ts');
const { planSitePagesForCount } = load('lib/sites/sitePagePlanning.ts');
const { chromium, webkit } = require('@playwright/test');
const titles = [
  'Créer, diffuser et suivre votre communication au même endroit',
  'Votre communication, réunie.',
  'Un accompagnement de proximité pour les professionnels',
];

function heroProject(count, hero, title) {
  const project = compositionProject('graphic');
  delete project.video;
  project.artDirection.hero = hero;
  project.artDirection.typography = 'modern-sans';
  const ids = planSitePagesForCount(count).pageIds;
  project.pages = ids.map(id => ({ ...(project.pages.find(page => page.id === id) ?? project.pages[1]), id }));
  project.artDirection.sections = ids.map(pageId => ({
    ...(project.artDirection.sections.find(section => section.pageId === pageId) ?? project.artDirection.sections[1]), pageId,
  }));
  project.pages[0].title = title;
  return project;
}

function measureTitle(heading) {
  const text = heading.firstChild;
  const bounds = heading.getBoundingClientRect();
  const split = [];
  const lines = new Set();
  let outside = false;
  for (const word of text.textContent.matchAll(/\S+/gu)) {
    const range = document.createRange();
    range.setStart(text, word.index);
    range.setEnd(text, word.index + word[0].length);
    const rects = [...range.getClientRects()];
    if (rects.length > 1) split.push(word[0]);
    for (const rect of rects) {
      lines.add(Math.round(rect.top));
      if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1) outside = true;
    }
  }
  return { split, lines: lines.size, outside, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
}

test('French hero titles retain whole words across column widths and page counts', { timeout: 90000 }, async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      await page.route('**/*', route => route.abort());
      const failures = [];
      for (const [index, hero] of ['split', 'editorial', 'fullbleed', 'panorama', 'stacked', 'split'].entries()) {
        const count = index + 3;
        for (const title of titles) {
          const project = heroProject(count, hero, title);
          const body = renderStaticSiteBody({ project, pageId: 'home' });
          await page.setContent('<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}' + staticSiteStylesFor(project) + '</style><body>' + body + '</body></html>');
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          for (const width of [320, 390, 780, 781, 1024, 1440, 1707]) {
            await page.setViewportSize({ width, height: 900 });
            const measured = await page.locator('h1').evaluate(measureTitle);
            if (measured.split.length || measured.outside || measured.overflow || (width >= 1440 && measured.lines > 5)) {
              failures.push({ hero, count, title, width, ...measured });
            }
          }
        }
      }
      assert.deepEqual(failures, [], engine.name());
    } finally { await browser.close(); }
  }
});
