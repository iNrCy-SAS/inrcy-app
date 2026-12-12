import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { modules, compositionProject, BASE, require } from './composition-renderer.fixture.mjs';
import { runtime, STATE } from './generation-pipeline.fixture.mjs';

const load = modules();
const { parseGeneratedSite } = load('lib/sites/generatedProject.ts');
const { renderStaticSiteBody } = load('lib/sites/siteStaticRenderer.ts');
const { staticSiteStylesFor } = load('lib/sites/siteStaticStyles.ts');
const { SITE_ART_LAYOUTS, SITE_ART_V2_LAYOUTS, SITE_ART_V2_SCHEMA } = load('lib/sites/siteArtDirection.ts');
const hash = value => createHash('sha256').update(value).digest('hex');

function sample(layout = 'carousel', gallerySize = 3) {
  const project = compositionProject('graphic');
  delete project.video;
  project.artDirection.rhythm = 'alternating';
  project.artDirection.sections[0].layouts[1] = layout;
  // The explicit layout is a gallery intent even when the previous model plan had no media here.
  project.artDirection.sections[0].media[1] = 'none';
  const image = project.visuals.gallery[0];
  project.visuals.gallery = Array.from({ length: gallerySize }, (_, index) => {
    const id = (index + 1).toString(16).padStart(8, '0') + '-0000-4000-8000-000000000009';
    return { ...image, id, url: image.url.replace(image.id, id), alt: 'Photo approuvée ' + (index + 1) };
  });
  return project;
}

test('the explicit carousel is a closed V2 section choice, not a legacy default or arbitrary model markup', () => {
  assert.ok(SITE_ART_V2_LAYOUTS.includes('carousel'));
  assert.ok(SITE_ART_V2_SCHEMA.properties.sections.items.properties.layouts.items.enum.includes('carousel'));
  assert.ok(!SITE_ART_LAYOUTS.includes('carousel'));
  const original = sample(), before = JSON.stringify(original), parsed = parseGeneratedSite(original);
  assert.ok(parsed);
  assert.deepEqual(parsed.artDirection, original.artDirection);
  assert.equal(JSON.stringify(original), before);
  const unsafe = structuredClone(original);
  unsafe.artDirection.sections[0].layouts[1] = 'carousel<script>';
  assert.equal(parseGeneratedSite(unsafe), null);
});

test('an explicit carousel renders owned photos and native controls under graphic alternating art without changing text or assets', () => {
  const project = sample(), before = JSON.stringify(project), html = renderStaticSiteBody({ project, pageId: 'home' });
  assert.equal(project.artDirection.concept, 'graphic');
  assert.equal(project.artDirection.rhythm, 'alternating');
  assert.match(html, /data-layout="carousel"[^>]+data-photo-flow="carousel"/u);
  assert.match(html, /class="inrcy-section-track" tabindex="0" role="region"/u);
  assert.equal((html.match(/data-inrcy-unguarded-navigation="true"/gu) ?? []).length, 3);
  for (const [index, image] of project.visuals.gallery.entries()) {
    assert.equal(html.split('src="' + image.url + '"').length - 1, 1);
    assert.ok(html.includes('href="#inrcy-photo-home-2-' + (index + 1) + '"'));
    assert.ok(html.includes('id="inrcy-photo-home-2-' + (index + 1) + '"'));
  }
  assert.ok(html.includes(project.pages[0].sections[1].title));
  assert.ok(html.includes(project.pages[0].sections[1].body));
  assert.equal(JSON.stringify(project), before);
  assert.doesNotMatch(html, /<script|\son[a-z]+=/u);
});

test('zero or one approved photo never creates an empty carousel, invented asset or unusable control', () => {
  for (const count of [0, 1]) {
    const project = sample('carousel', count), before = JSON.stringify(project);
    const html = renderStaticSiteBody({ project, pageId: 'home' });
    assert.match(html, /data-layout="carousel"/u);
    assert.doesNotMatch(html, /inrcy-section-track|inrcy-photo-controls|data-photo-flow="carousel"/u);
    assert.equal((html.match(/<figure /gu) ?? []).length, count + 1, 'only existing hero and photographs');
    assert.equal(JSON.stringify(project), before);
  }
});

function sectionMarkup(html, pageId, index) {
  const fragment = html.match(new RegExp('<section\\b[^>]*id="inrcy-section-' + pageId + '-' + index + '"[^>]*>[\\s\\S]*?</section>', 'u'))?.[0];
  assert.ok(fragment, pageId + ' section ' + index);
  return fragment;
}

const photographUrls = html => [...html.matchAll(/<figure\b[^>]*><img\b[^>]*src="([^"]+)"/gu)].map(match => match[1]);

test('a later explicit carousel reserves its pair before an ordinary gallery in a complete page collection', () => {
  const project = sample('bento', 21), plan = project.artDirection.sections[0];
  plan.media[1] = 'gallery'; plan.layouts[2] = 'carousel'; plan.media[2] = 'gallery';
  const before = JSON.stringify(project);
  const expected = [project.visuals.hero, ...project.visuals.gallery].map(image => image.url), all = [];
  const home = renderStaticSiteBody({ project, pageId: 'home' });
  assert.equal(photographUrls(sectionMarkup(home, 'home', 2)).length, 1, 'earlier ordinary gallery retains the unreserved photograph');
  const carousel = sectionMarkup(home, 'home', 3);
  assert.equal(photographUrls(carousel).length, 2);
  assert.equal((carousel.match(/data-inrcy-unguarded-navigation="true"/gu) ?? []).length, 2);
  for (const page of project.pages) {
    const urls = photographUrls(renderStaticSiteBody({ project, pageId: page.id }));
    assert.ok(urls.length >= 3 && urls.length <= 4, page.id);
    assert.equal(new Set(urls).size, urls.length);
    all.push(...urls);
  }
  assert.equal(all.length, 22); assert.equal(new Set(all).size, 22);
  assert.deepEqual([...all].sort(), [...expected].sort());
  assert.equal(JSON.stringify(project), before);
});

test('multiple explicit carousels exhaust existing assets deterministically without duplicates or empty controls', () => {
  const expected = [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [3, 2]];
  for (let count = 0; count <= 5; count++) {
    const project = sample('carousel', count);
    project.artDirection.sections[0].layouts[2] = 'carousel';
    project.artDirection.sections[0].media[2] = 'gallery';
    const before = JSON.stringify(project), html = renderStaticSiteBody({ project, pageId: 'home' });
    assert.equal(renderStaticSiteBody({ project, pageId: 'home' }), html);
    for (const [position, size] of expected[count].entries()) {
      const fragment = sectionMarkup(html, 'home', position + 2);
      assert.equal(photographUrls(fragment).length, size);
      assert.equal((fragment.match(/data-inrcy-unguarded-navigation="true"/gu) ?? []).length, size >= 2 ? size : 0);
    }
    const urls = photographUrls(html);
    assert.equal(urls.length, count + 1); assert.equal(new Set(urls).size, count + 1);
    assert.equal(JSON.stringify(project), before);
  }
});

test('FAQ and contact keep their semantic wrappers while their explicit media carousel supports zero, one or three photos', () => {
  for (const pageId of ['faq', 'contact']) for (const count of [0, 1, 3]) {
    const project = sample('bento', Math.max(0, count - 1)), plan = project.artDirection.sections.find(item => item.pageId === pageId);
    if (count === 0) delete project.visuals;
    plan.layouts[1] = 'carousel'; plan.media[1] = 'none';
    const before = JSON.stringify(project), html = renderStaticSiteBody({ project, pageId }), fragment = sectionMarkup(html, pageId, 2);
    assert.match(fragment, new RegExp('data-layout="' + (pageId === 'faq' ? 'accordion' : 'contact') + '"', 'u'));
    if (pageId === 'faq') assert.match(fragment, /<details class="inrcy-site-answer"[^>]*><summary><h2>/u);
    else {
      assert.match(fragment, /class="inrcy-site-contact-links"/u);
      assert.match(fragment, /href="mailto:bonjour@example.test"/u);
      assert.match(fragment, /href="tel:\+33123456789"/u);
    }
    assert.equal(photographUrls(fragment).length, count);
    assert.equal((fragment.match(/data-inrcy-unguarded-navigation="true"/gu) ?? []).length, count >= 2 ? count : 0);
    assert.equal(new Set(photographUrls(html)).size, count);
    assert.equal(JSON.stringify(project), before);
  }
});

test('an explicit carousel does not change the separately consumed historical hero opening', () => {
  const project = sample('showcase'), previous = renderStaticSiteBody({ project, pageId: 'home' });
  project.artDirection.sections[0].layouts[0] = 'carousel';
  project.artDirection.sections[0].media[0] = 'gallery';
  assert.equal(renderStaticSiteBody({ project, pageId: 'home' }), previous);
});

function memoryStore(now) {
  let run;
  const rows = new Map();
  return {
    async open(plan) {
      run = { planHash: hash(JSON.stringify(plan)), startedAt: new Date(now()).toISOString(), deadlineAt: new Date(now() + 240000).toISOString(), calls: 0, reservedOutputTokens: 0, repairUsed: false };
      return { run: { ...run }, stage: null, dispatchAllowed: false };
    },
    async stage(stage, event, payload) {
      let row = rows.get(stage);
      if (event === 'begin') {
        run.calls++; run.reservedOutputTokens += payload.outputTokens;
        row = { stage, generation: 0, state: 'started', contextHash: payload.contextHash, requestHash: payload.requestHash, model: payload.model, outputSerialized: null, outputHash: null };
        rows.set(stage, row);
      } else if (event === 'complete') {
        Object.assign(row, { state: 'completed', outputSerialized: payload.outputSerialized, outputHash: payload.outputHash });
      } else if (event !== 'read') assert.fail('Unexpected provider failure or repair: ' + event);
      return { run: { ...run }, stage: row ?? null, dispatchAllowed: event === 'begin' };
    },
  };
}

test('the real single design stage advertises and accepts carousel, then renders it with the original copy and media', async () => {
  const source = sample('bento'), before = JSON.stringify(source), output = { design: source.design, palette: source.palette, artDirection: structuredClone(source.artDirection) };
  output.artDirection.sections[0].layouts[1] = 'carousel';
  output.artDirection.sections[0].media[1] = 'gallery';
  const h = runtime({ http: () => ({ durationMs: 1000, value: output }) });
  const generation = h.load('lib/sites/siteGeneration.ts');
  const prompt = generation.siteGenerationPrompt(STATE);
  let beforeCall = 0;
  const result = await h.load('lib/sites/siteGenerationMultimodel.ts').generateSiteWithModels({
    accountId: '30000000-0000-4000-8000-000000000003', pageIds: source.pages.map(page => page.id),
    system: prompt.system, briefInput: prompt.input, instruction: 'Change le layout en carrousel.',
    brand: { version: 1, colors: [], hasLogo: false, logoVersion: null }, source, mode: 'design',
    store: memoryStore(h.now), signal: new AbortController().signal,
    beforeCall: async () => { beforeCall++; }, validate: value => value, validateFragments: () => {},
  });
  assert.equal(h.requests.length, 1);
  assert.equal(beforeCall, 1);
  assert.equal(h.requests[0].body.model, 'anthropic/claude-opus-5.5');
  const request = h.requests[0].body;
  const artBranches = request.text.format.schema.properties.artDirection.anyOf;
  assert.equal(artBranches.length, 2);
  for (const branch of artBranches) {
    assert.ok(branch.properties.sections.items.properties.layouts.items.enum.includes('carousel'));
    assert.deepEqual([...branch.required].sort(), Object.keys(branch.properties).sort());
    assert.equal(branch.additionalProperties, false);
  }
  assert.match(JSON.stringify(request), /choisis explicitement le layout carousel avec media gallery/u);
  assert.match(JSON.stringify(request), /section après l'ouverture hero/u);
  assert.match(JSON.stringify(request), /Ne compte pas sur showcase ni media gallery seuls pour imposer un carrousel/u);
  assert.deepEqual(result.pages, source.pages);
  assert.deepEqual(result.seo, source.seo);
  assert.equal(result.artDirection.sections[0].layouts[1], 'carousel');
  const project = { ...source, ...result };
  assert.deepEqual(project.visuals, source.visuals);
  assert.match(renderStaticSiteBody({ project, pageId: 'home' }), /data-gallery-layout="carousel"/u);
  assert.equal(JSON.stringify(source), before);
  assert.deepEqual(h.accounting, { reserved: 1, committed: 1, rolledBack: 0 });
});

test('explicit carousels remain responsive and keyboard-operated without depending on global art direction', { timeout: 60000 }, async () => {
  const { chromium, webkit } = require('@playwright/test');
  const photograph = fs.readFileSync(path.join(BASE, 'public/agent/terrasse-preview.png'));
  const origin = 'https://explicit-carousel.example.test';
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ reducedMotion: 'reduce' });
      const project = sample(), external = [], errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const images = [project.visuals.hero, ...project.visuals.gallery];
      await page.route('**/*', route => {
        const url = route.request().url();
        if (images.some(image => image.url === url)) return route.fulfill({ contentType: 'image/png', body: photograph });
        if (url === origin + '/site.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: staticSiteStylesFor(project) });
        if (url === origin + '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/site.css"><body style="margin:0">' + renderStaticSiteBody({ project, pageId: 'home' }) + '</body>' });
        external.push(url); return route.abort();
      });
      for (const width of [390, 1707]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(origin);
        const track = page.locator('[data-layout="carousel"] .inrcy-section-track');
        const metrics = await track.evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth, height: element.clientHeight, snap: getComputedStyle(element).scrollSnapType, behavior: getComputedStyle(element).scrollBehavior }));
        assert.ok(metrics.scroll > metrics.width);
        assert.ok(metrics.height > 100);
        assert.equal(metrics.snap, 'x mandatory');
        assert.equal(metrics.behavior, 'auto');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        const controls = page.locator('[data-layout="carousel"] .inrcy-photo-controls a');
        assert.equal(await controls.count(), 3);
        for (const link of await controls.all()) {
          const box = await link.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44);
        }
        await controls.nth(1).focus(); await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelector('[data-layout="carousel"] .inrcy-section-track').scrollLeft > 50);
      }
      assert.deepEqual(external, []); assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  }
});
