import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { modules, compositionProject, BASE, require } from './composition-renderer.fixture.mjs';
const { chromium, webkit } = require('@playwright/test');
const load = modules(), { renderStaticSiteBody } = load('lib/sites/siteStaticRenderer.ts'), { staticSiteStylesFor } = load('lib/sites/siteStaticStyles.ts');
const origin = 'https://composition.example.test';
const photo = fs.readFileSync(path.join(BASE, 'public/agent/terrasse-preview.png'));
const output = process.env.INRCY_SITE_COMPOSITION_OUTPUT;
if (output) fs.mkdirSync(output, { recursive: true });

test('real V2 mobile layouts use readable full-width content and native navigation/FAQ in both engines', { timeout: 120000 }, async () => {
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch({ headless: true });
    try {
      const page = await browser.newPage({ reducedMotion: 'reduce' }), errors = [], requests = [];
      page.on('pageerror', error => errors.push(error.message));
      let project = compositionProject(), newsWidget;
      delete project.video;
      await page.route('**/*', route => {
        const url = new URL(route.request().url()); requests.push(url.href);
        if (url.hostname === 'jksufvtiyoexnouzlpdp.supabase.co' && url.pathname.endsWith('.webp')) return route.fulfill({ status: 200, contentType: 'image/png', body: photo });
        if (url.origin === 'https://app.inrcy.com' && url.pathname === '/embed/actus') return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Local news fixture</title><p>No news in this local fixture.</p>' });
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/site.css') return route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: staticSiteStylesFor(project) });
        const id = url.pathname === '/' ? 'home' : url.pathname.split('/')[1];
        if (!project.pages.some(item => item.id === id)) return route.fulfill({ status: 404, body: '' });
        const body = renderStaticSiteBody({ project, pageId: id, newsWidget });
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', headers: { 'Content-Security-Policy': "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src data:; img-src https://jksufvtiyoexnouzlpdp.supabase.co; frame-src https://app.inrcy.com; base-uri 'none'" }, body: '<!doctype html><html lang="' + project.language + '"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/site.css"></head><body style="margin:0">' + body + '</body></html>' });
      });
      const go = async id => { await page.goto(origin + (id === 'home' ? '/' : '/' + id + '/')); await page.evaluate(async () => { await document.fonts.ready; }); };
      for (const direction of ['editorial', 'immersive', 'graphic']) {
        project = compositionProject(direction); delete project.video;
        for (const width of [320, 390, 768, 1024, 1440]) {
          await page.setViewportSize({ width, height: 900 }); await go('home');
          const metrics = await page.evaluate(() => {
            const rect = element => element.getBoundingClientRect();
            const css = element => getComputedStyle(element);
            return {
              overflow: document.documentElement.scrollWidth > innerWidth + 1,
              background: css(document.querySelector('.inrcy-site-v2')).backgroundColor,
              h1Size: Number.parseFloat(css(document.querySelector('h1')).fontSize),
              heroHeight: rect(document.querySelector('.inrcy-site-intro')).height,
              sections: [...document.querySelectorAll('.inrcy-project-section')].map(element => ({ layout: element.dataset.layout, display: css(element).display })),
              cards: [...document.querySelectorAll('.inrcy-section-items>li')].map(element => ({ width: rect(element).width, inner: element.clientWidth, scroll: element.scrollWidth })),
              ctas: [...document.querySelectorAll('.inrcy-site-cta')].map(element => {
                const style = css(element), context = document.createElement('canvas').getContext('2d');
                context.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
                return { width: rect(element).width, textWidth: rect(element).width - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight) - Number.parseFloat(style.columnGap) - 20, natural: context.measureText(element.textContent.trim()).width };
              }),
            };
          });
          assert.equal(metrics.overflow, false, `${browserType.name()} ${direction} ${width}`);
          assert.equal(metrics.background, 'rgb(255, 255, 255)', 'every direction respects the white project background');
          if (width <= 780) {
            assert.ok(metrics.h1Size >= 35 && metrics.h1Size <= 72);
            for (const section of metrics.sections.filter(item => ['bento', 'cards', 'split', 'steps', 'contact', 'showcase'].includes(item.layout))) assert.equal(section.display, 'block', `${direction} ${section.layout} must not retain desktop columns`);
            for (const card of metrics.cards) { assert.ok(card.width >= Math.min(250, width - 55), `${direction} ${width} card width ${card.width}`); assert.ok(card.scroll <= card.inner + 1); }
            for (const cta of metrics.ctas) assert.ok(cta.textWidth >= Math.min(120, cta.natural) - 1, `${direction} ${width} CTA text area ${cta.textWidth}`);
          }
          if (width <= 1100) {
            const summary = page.locator('details[data-site-menu]>summary');
            await summary.focus(); await page.keyboard.press('Enter');
            assert.equal(await page.locator('details[data-site-menu]').evaluate(element => element.open), true);
            await page.locator('details[data-site-menu] a[data-site-page="services"]').focus(); await page.keyboard.press('Enter');
            await page.waitForURL('**/services/');
          }
          if (width === 390 || width === 1440) {
            await go('contact');
            const contact = await page.evaluate(() => ({ display: getComputedStyle(document.querySelector('[data-layout="contact"]')).display, emailWidth: document.querySelector('.inrcy-site-contact-links strong').getBoundingClientRect().width, h1: Number.parseFloat(getComputedStyle(document.querySelector('h1')).fontSize) }));
            if (width === 390) { assert.equal(contact.display, 'block'); assert.ok(contact.emailWidth >= 250, 'contact email must not collapse into a desktop column'); }
            assert.ok(contact.h1 <= 76, 'internal opening stays compact instead of inheriting the lead hero');
            if (output && browserType === chromium) { await page.screenshot({ path: path.join(output, direction + '-contact-' + width + '.png'), fullPage: true }); await go('home'); await page.screenshot({ path: path.join(output, direction + '-home-' + width + '.png'), fullPage: true }); }
          }
        }
      }
      await page.setViewportSize({ width: 390, height: 900 });
      for (const layout of ['split', 'cards', 'steps', 'showcase', 'contact', 'bento']) {
        project = compositionProject(); delete project.video; project.artDirection.sections[0].layouts[1] = layout;
        await go('home');
        const content = await page.locator('#inrcy-section-home-2').evaluate(element => {
          const anchor = element.querySelector('.inrcy-site-cta'); let cta = null;
          if (anchor) {
            const style = getComputedStyle(anchor), context = document.createElement('canvas').getContext('2d');
            context.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
            cta = { textWidth: anchor.getBoundingClientRect().width - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight) - Number.parseFloat(style.columnGap) - 20, natural: context.measureText(anchor.textContent.trim()).width };
          }
          return { display: getComputedStyle(element).display, width: element.getBoundingClientRect().width, columns: element.querySelector('.inrcy-section-items') ? getComputedStyle(element.querySelector('.inrcy-section-items')).gridTemplateColumns.split(' ').length : 0, cta, email: element.querySelector('.inrcy-site-contact-links strong')?.getBoundingClientRect().width ?? null };
        });
        assert.equal(content.display, 'block', layout + ' mobile must override desktop grid specificity');
        assert.ok(content.width >= 340);
        if (['cards', 'bento', 'split'].includes(layout)) assert.equal(content.columns, 1, layout + ' list must use one actual computed column');
        if (content.cta != null) assert.ok(content.cta.textWidth >= Math.min(120, content.cta.natural) - 1, layout + ' CTA must retain readable space for its actual label');
        if (content.email != null) assert.ok(content.email >= 250);
      }
      for (const hero of ['split', 'editorial', 'fullbleed', 'panorama', 'stacked']) {
        project = compositionProject(); delete project.video; project.artDirection.hero = hero;
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 }); await go('home');
          const opening = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth + 1, h1: Number.parseFloat(getComputedStyle(document.querySelector('h1')).fontSize), photoPosition: getComputedStyle(document.querySelector('.inrcy-site-art')).position }));
          assert.equal(opening.overflow, false, hero + ' ' + width);
          if (width === 390) { assert.ok(opening.h1 <= 72); assert.equal(opening.photoPosition, 'relative', hero + ' mobile media must leave the absolute desktop overlay'); }
        }
      }
      await page.setViewportSize({ width: 390, height: 900 }); await go('faq');
      await page.locator('.inrcy-site-answer>summary').first().focus(); await page.keyboard.press('Enter');
      assert.equal(await page.locator('.inrcy-site-answer').first().evaluate(element => element.open), true);
      assert.equal(await page.locator('.inrcy-site-answer-body').first().isVisible(), true);
      project = compositionProject('immersive', false);
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 }); await go('home');
        const ratio = await page.evaluate(() => document.querySelector('.inrcy-site-intro-copy').getBoundingClientRect().width / document.querySelector('.inrcy-site-intro').getBoundingClientRect().width);
        assert.ok(ratio > .95, 'media-free fullbleed becomes a real typographic composition, not a 64% ghost column');
      }
      for (const lang of ['th', 'zh']) {
        project = compositionProject('graphic'); project.language = lang; delete project.video;
        await page.setViewportSize({ width: 390, height: 900 }); await go('home');
        assert.equal(await page.locator('h1').evaluate(element => getComputedStyle(element).letterSpacing), 'normal');
      }
      project = compositionProject('graphic'); delete project.video;
      project.pages.forEach((item, index) => { item.navLabel = 'Page ' + index + ' — un intitulé complet'; });
      await page.setViewportSize({ width: 1440, height: 900 }); await go('home');
      await page.locator('details[data-site-menu]>summary').focus(); await page.keyboard.press('Enter');
      assert.equal(await page.locator('details[data-site-menu]').evaluate(element => element.open), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      newsWidget = { url: 'https://app.inrcy.com/embed/actus?' + new URLSearchParams({ site: '10000000-0000-4000-8000-000000000001', token: 's2.' + 'A'.repeat(43), source: 'site_web', layout: 'carousel', design: 'elegant', theme: 'custom', accent: '#264c44', limit: '3', frameId: 'inrcy-site-news' }) };
      await page.setViewportSize({ width: 390, height: 900 }); await go('home');
      const frame = page.locator('.inrcy-site-news iframe');
      assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
      const box = await frame.boundingBox(); assert.ok(box.width >= 300 && box.height <= 560 && box.height >= 500);
      assert.deepEqual(errors, []);
      assert.ok(requests.every(value => value.startsWith(origin + '/') || value.startsWith('https://jksufvtiyoexnouzlpdp.supabase.co/storage/') || value.startsWith('https://app.inrcy.com/embed/actus?')));
    } finally { await browser.close(); }
  }
});
