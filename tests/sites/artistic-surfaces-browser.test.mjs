import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { modules, compositionProject, BASE, require } from './composition-renderer.fixture.mjs';

const load = modules();
const { renderStaticSiteBody } = load('lib/sites/siteStaticRenderer.ts');
const { staticSiteStylesFor } = load('lib/sites/siteStaticStyles.ts');
const { chromium, webkit } = require('@playwright/test');
const photo = fs.readFileSync(path.join(BASE, 'public/agent/terrasse-preview.png'));
const logo = fs.readFileSync(path.join(BASE, 'public/logo-inrcy.png'));
const origin = 'https://artistic.example.test';
const output = process.env.INRCY_SITE_ARTISTIC_OUTPUT;
if (output) fs.mkdirSync(output, { recursive: true });

function populatedProject() {
  const project = compositionProject('immersive');
  delete project.video;
  const ids = ['home', 'services', 'service2', 'service3', 'area', 'about', 'faq', 'contact'];
  const pages = project.pages, plans = project.artDirection.sections;
  project.pages = ids.map(id => ({ ...structuredClone(pages.find(page => page.id === id) ?? pages[1]), id }));
  project.artDirection.sections = ids.map(pageId => ({ ...structuredClone(plans.find(plan => plan.pageId === pageId) ?? plans[1]), pageId }));
  project.pages[0].title = 'Votre communication, réunie.';
  project.palette.accent = '#ff7025';
  const sample = project.visuals.hero;
  const images = Array.from({ length: 30 }, (_, index) => {
    const id = (index + 1).toString(16).padStart(8, '0') + '-0000-4000-8000-000000000009';
    return { ...sample, id, url: sample.url.replace(sample.id, id), alt: 'Image approuvée ' + (index + 1) };
  });
  project.visuals = { hero: images[0], gallery: images.slice(1), logo: { ...sample,
    id: 'ffffffff-0000-4000-8000-000000000009',
    url: sample.url.replace(sample.id, 'ffffffff-0000-4000-8000-000000000009'),
    width: logo.readUInt32BE(16), height: logo.readUInt32BE(20), alt: 'Logo officiel de la marque' } };
  project.artDirection.sections[0].layouts[1] = 'showcase';
  project.artDirection.sections[0].media[1] = 'gallery';
  return project;
}

test('a complete artistic collection remains distinct from the real logo and is distributed through all eight pages', () => {
  const project = populatedProject(), before = JSON.stringify(project), used = [];
  for (const page of project.pages) {
    const html = renderStaticSiteBody({ project, pageId: page.id });
    const images = [...html.matchAll(/<img[^>]+src="([^"]+)"/gu)].map(match => match[1]);
    assert.equal(images.filter(url => url === project.visuals.logo.url).length, 2, 'official mark in header and footer');
    const photos = images.filter(url => url !== project.visuals.logo.url);
    assert.ok(photos.length >= 3 && photos.length <= 4, page.id + ' requires its own photographic composition');
    assert.equal(new Set(photos).size, photos.length, 'no repeated photo presented as another subject');
    used.push(...photos);
    assert.doesNotMatch(html, /<script|\son[a-z]+=/u);
  }
  assert.equal(used.length, 30);
  assert.equal(new Set(used).size, 30, 'subject groups stay exclusive to their pages');
  assert.equal(JSON.stringify(project), before);
});

test('colored panels, official mark and native photo carousel remain readable and operable in both browser engines', { timeout: 90000 }, async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ reducedMotion: 'reduce' });
      const errors = [], external = [], mapRequests = [];
      page.on('pageerror', error => errors.push(error.message));
      let project = populatedProject(), pageId = 'home';
      await page.route('**/*', route => {
        const url = route.request().url();
        if (url === project.visuals.logo.url) return route.fulfill({ contentType: 'image/png', body: logo });
        if ([project.visuals.hero, ...project.visuals.gallery].some(image => image.url === url)) return route.fulfill({ contentType: 'image/png', body: photo });
        if (url === origin + '/site.css') return route.fulfill({ contentType: 'text/css; charset=utf-8', body: staticSiteStylesFor(project) });
        if (url === origin + '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/site.css"><body style="margin:0">' + renderStaticSiteBody({ project, pageId }) + '</body></html>' });
        if ((project.serviceAreas ?? []).some(area => url === 'https://www.google.com/maps?q=' + encodeURIComponent(area) + '&output=embed')) {
          mapRequests.push(url); return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Local geographical frame fixture</title><p>Offline map frame.</p>' });
        }
        external.push(url); return route.abort();
      });
      for (const width of [320, 390, 1024, 1707]) {
        await page.setViewportSize({ width, height: 900 });
        for (const accent of ['#ff7025', '#264c44', '#fff014']) {
          project.palette.accent = accent;
          await page.goto(origin);
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const metrics = await page.evaluate(() => {
            const style = element => getComputedStyle(element);
            const header = document.querySelector('.inrcy-site-header');
            const panel = document.querySelector('[data-color-block="accent"]');
            const luminance = value => {
              const channels = value.match(/[\d.]+/gu).slice(0, 3).map(Number).map(channel => channel / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
              return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
            };
            const contrast = (a, b) => { a = luminance(a); b = luminance(b); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
            const realLogo = header.querySelector('img');
            const logoBox = realLogo.getBoundingClientRect();
            const track = document.querySelector('.inrcy-section-track');
            return {
              overflow: document.documentElement.scrollWidth > innerWidth + 1,
              background: style(document.querySelector('.inrcy-site-v2')).backgroundColor,
              headerContrast: contrast(style(header).backgroundColor, style(header.querySelector('.inrcy-site-mobile-menu>summary')).color),
              panelContrast: contrast(getComputedStyle(panel, ':before').backgroundColor, style(panel.querySelector('h2')).color),
              mark: { width: logoBox.width, height: logoBox.height, loaded: realLogo.complete && realLogo.naturalWidth > 0, objectFit: style(realLogo).objectFit },
              carousel: { scrollWidth: track.scrollWidth, width: track.clientWidth, height: track.clientHeight, frame: track.parentElement.clientWidth, snap: style(track).scrollSnapType, behavior: style(track).scrollBehavior },
              controls: [...document.querySelectorAll('.inrcy-photo-controls a')].map(element => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height, href: element.getAttribute('href') })),
            };
          });
          assert.equal(metrics.overflow, false, engine.name() + ' ' + width + ' ' + accent);
          assert.equal(metrics.background, 'rgb(255, 255, 255)');
          assert.ok(metrics.headerContrast >= 4.5);
          assert.ok(metrics.panelContrast >= 4.5);
          assert.ok(metrics.mark.loaded && metrics.mark.width > 40 && metrics.mark.width <= 200 && metrics.mark.height <= 58);
          assert.equal(metrics.mark.objectFit, 'contain');
          assert.ok(metrics.carousel.scrollWidth > metrics.carousel.width);
          assert.ok(metrics.carousel.width >= metrics.carousel.frame * .95, 'gallery controls must not consume a photo column');
          assert.ok(metrics.carousel.height > 100, engine.name() + ' ' + width + ' ' + accent + ' photo height must remain real: ' + JSON.stringify(metrics.carousel));
          assert.equal(metrics.carousel.snap, 'x mandatory');
          assert.equal(metrics.carousel.behavior, 'auto', 'reduced motion also removes smooth native scrolling');
          assert.equal(metrics.controls.length, 3);
          assert.ok(metrics.controls.every(control => control.width >= 44 && control.height >= 44 && /^#inrcy-photo-home-2-[1-3]$/u.test(control.href)));
          const link = page.locator('.inrcy-photo-controls a').nth(1);
          await link.focus(); await page.keyboard.press('Enter');
          await page.waitForFunction(() => document.querySelector('.inrcy-section-track').scrollLeft > 50, null, { timeout: 3000 }).catch(async error => {
            const state = await page.evaluate(() => ({ hash: location.hash, left: document.querySelector('.inrcy-section-track').scrollLeft, target: document.querySelector(':target')?.outerHTML.slice(0, 120), track: document.querySelector('.inrcy-section-track').getBoundingClientRect().toJSON() }));
            throw new Error(engine.name() + ' ' + width + ' ' + accent + ' native photo navigation: ' + JSON.stringify(state), { cause: error });
          });
          if (output && accent === '#ff7025' && engine === chromium && [390, 1707].includes(width)) {
            await page.goto(origin); await page.evaluate(() => document.fonts.ready.then(() => undefined));
            await page.screenshot({ path: path.join(output, 'colored-logo-carousel-' + width + '.png'), fullPage: true });
          }
        }
      }
      project.artDirection.concept = 'graphic'; project.artDirection.rhythm = 'alternating';
      await page.goto(origin);
      assert.equal(await page.locator('[data-gallery-layout="mosaic"]').count(), 1);
      assert.equal(await page.locator('.inrcy-section-track').count(), 0);
      project.artDirection.sections[0].layouts[1] = 'diptych';
      project.artDirection.sections[0].layouts[2] = 'index';
      project.palette.accent = '#f08546';
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 }); await page.goto(origin);
        const diptych = page.locator('[data-layout="diptych"]'), index = page.locator('[data-layout="index"]');
        assert.equal(await diptych.locator('.inrcy-section-image').count(), 2);
        assert.equal(await diptych.locator('.inrcy-section-track').count(), 0);
        const boxes = await diptych.locator('.inrcy-section-image').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
        assert.ok(boxes[1].left >= boxes[0].right && boxes.every(box => box.width >= 120));
        assert.ok(boxes[0].height > boxes[1].height * 1.2, 'the double spread preserves two complementary crops');
        assert.equal(await index.locator('.inrcy-section-items li').count(), 3);
        assert.equal(await index.evaluate(node => getComputedStyle(node).display), width === 390 ? 'block' : 'grid');
        assert.equal(await page.locator('header .inrcy-site-brand').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        if (output && engine === chromium) {
          await page.locator('header.inrcy-site-header').screenshot({ path: path.join(output, 'masthead-' + width + '.png') });
          await diptych.screenshot({ path: path.join(output, 'diptych-' + width + '.png') });
          await index.screenshot({ path: path.join(output, 'index-' + width + '.png') });
        }
      }
      project.serviceAreas = ['France métropolitaine', 'Paris']; pageId = 'area';
      await page.setViewportSize({ width: 390, height: 900 }); await page.goto(origin);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      assert.equal(await page.locator('.inrcy-site-area-map').count(), 1);
      assert.equal(await page.locator('.inrcy-site-area-map details').count(), 2);
      assert.deepEqual(mapRequests, [], 'closed native maps do not contact the map provider');
      const mapResponse = page.waitForResponse(response => response.url().startsWith('https://www.google.com/maps?q=') && response.status() === 200);
      await page.locator('.inrcy-area-map-list summary').first().focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('.inrcy-area-map-list details iframe').getBoundingClientRect().height > 0);
      await page.waitForFunction(() => document.querySelector('.inrcy-area-map-list iframe').contentWindow != null);
      assert.equal(await page.locator('.inrcy-area-map-list details').first().evaluate(element => element.open), true);
      await mapResponse;
      assert.equal(mapRequests.length, 1, 'only the territory chosen by the visitor loads a map');
      const frame = await page.locator('.inrcy-area-map-list iframe').first().boundingBox();
      assert.ok(frame.width >= 270 && frame.height >= 300);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.deepEqual(errors, []); assert.deepEqual(external, []);
    } finally { await browser.close(); }
  }
});
