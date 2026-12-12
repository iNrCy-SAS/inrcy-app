import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { modules, compositionProject, require } from './composition-renderer.fixture.mjs';
import { artisticProject } from './art-direction.fixture.mjs';
import { ACCOUNT } from './static-renderer.fixture.mjs';

const load = modules(), renderer = load('lib/sites/siteStaticRenderer.ts');
const styles = load('lib/sites/siteStaticStyles.ts'), parser = load('lib/sites/siteArtDirection.ts');
const sha = value => createHash('sha256').update(value).digest('hex');
const clone = value => structuredClone(value);
const header = html => html.match(/<header class="inrcy-site-header"[\s\S]*?<\/header>/u)?.[0];
const withoutHeader = html => html.replace(/<header class="inrcy-site-header"[\s\S]*?<\/header>/u, '<!-- header -->');
const historical = {
  editorial: '5f8f44552144a4baa6a2a03d2f6804c60b16b5b67134af9b7de862d7f8f7c196',
  immersive: '089058f79894aa913a21216df0686bb040acf2ff617bc7a9250155bc779ea459',
  graphic: 'c6759e3f05ba9e97dbdfd56ded415f9039d5ccd158b1b76ecc53414dd428d2d3',
};
const historicalCss = '0d1623ed11306b43ce13eadcd8a5cf2eac8c391b4d49fdc0667834610517f333';

const canonicalArt = { editorial: "0ebafd6383435e2438b7be7290d17b826c066c81071bd8545c7a2ef7e61b08a5", immersive: "071609f56f763149b7c5b0b58af9d6a7ef30ae59ceb9252328440c9cfa80f1f3", graphic: "ec518eae9452e482b7fe8bc2b7aa46b610f7399cbb40050aa9c2469e536634b6" };

function populatedProject(direction) {
  const project = compositionProject(direction);
  const base = `https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/${ACCOUNT}/site-assets/`;
  project.visuals.gallery = Array.from({ length: 29 }, (_, index) => {
    const id = `50000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`;
    return { id, url: `${base}${id}.webp`, width: 1200, height: 800, alt: `Illustration locale ${index + 1}`, source: 'ai' };
  });
  const logoId = '70000000-0000-4000-8000-000000000007';
  project.visuals.logo = { id: logoId, url: `${base}${logoId}.webp`, width: 400, height: 140, alt: 'Logo officiel local', source: 'upload' };
  project.seo = { pages: project.pages.map(page => ({ id: page.id, title: page.title, description: 'Une description locale de la page, conservée avec les coordonnées et les images existantes.' })) };
  return project;
}

test('absent header token preserves every historical V2 page byte and CSS byte across all header variants', () => {
  for (const [direction, expected] of Object.entries(historical)) {
    const project = compositionProject(direction);
    assert.equal(sha(JSON.stringify(project.pages.map(page => renderer.renderStaticSiteBody({ project, pageId: page.id })))), expected, direction);
    assert.equal(sha(styles.staticSiteStylesFor(project)), historicalCss);
    const parsed = parser.parseSiteArtDirection(project.artDirection, project.pages);
    assert.equal(Object.hasOwn(parsed, 'headerBackground'), false);
    assert.equal(sha(JSON.stringify(parsed)), canonicalArt[direction]);
  }
});

test('V2 schema admits only an optional six-digit hex header background and never requires a legacy default', () => {
  assert.equal(parser.SITE_ART_V2_SCHEMA.required.includes('headerBackground'), false);
  assert.equal(parser.SITE_ART_V2_SCHEMA.properties.headerBackground.pattern, '^#[a-fA-F0-9]{6}$');
  assert.match(parser.SITE_ART_V2_SCHEMA.properties.headerBackground.description, /header/iu);
  assert.equal(Object.hasOwn(parser.SITE_ART_SCHEMA.properties, 'headerBackground'), false);
  const project = compositionProject();
  for (const color of ['#000000', '#ffffff', '#2244AA', '#AaBbCc']) {
    const art = { ...clone(project.artDirection), headerBackground: color };
    const parsed = parser.parseSiteArtDirection(art, project.pages);
    assert.equal(parsed.headerBackground, color);
    assert.deepEqual({ ...parsed, headerBackground: undefined }, { ...project.artDirection, headerBackground: undefined });
  }
});

test('provider schema has two recursively strict branches while storage keeps the optional historical shape', () => {
  const schema = parser.SITE_ART_V2_PROVIDER_SCHEMA;
  function strict(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'object') {
      assert.equal(node.additionalProperties, false);
      assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort());
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(strict);
      else if (value && typeof value === 'object') strict(value);
    }
  }
  strict(schema);
  assert.equal(schema.anyOf.length, 2);
  const [absent, present] = schema.anyOf;
  assert.equal(Object.hasOwn(absent.properties, 'headerBackground'), false);
  assert.equal(absent.required.includes('headerBackground'), false);
  assert.equal(present.required.includes('headerBackground'), true);
  assert.equal(present.properties.headerBackground.pattern, '^#[a-fA-F0-9]{6}$');
  assert.equal(parser.SITE_ART_V2_SCHEMA.required.includes('headerBackground'), false);
  assert.equal(Object.hasOwn(parser.SITE_ART_V2_SCHEMA.properties, 'headerBackground'), true);
  assert.deepEqual(absent.properties.sections, parser.SITE_ART_V2_SCHEMA.properties.sections);
});

test('malicious values, non-text values and invented header foreground are rejected before rendering', () => {
  const project = compositionProject();
  for (const headerBackground of [null, undefined, true, 123, [], {}, '#abc', '#00000000', 'blue', ' #2244aa', '#2244aa ', '#2244aa;--site-accent:red', 'url(https://example.test)', '#2244aa" onmouseover="alert(1)', '#２２４４aa']) {
    assert.equal(parser.parseSiteArtDirection({ ...project.artDirection, headerBackground }, project.pages), null);
  }
  assert.equal(parser.parseSiteArtDirection({ ...project.artDirection, headerBackground: '#2244aa', headerTextColor: '#ffffff' }, project.pages), null);
  const legacy = artisticProject();
  assert.equal(parser.parseSiteArtDirection({ ...legacy.artDirection, headerBackground: '#2244aa' }, legacy.pages), null);
});

test('a header background changes only header markup, preserving all other rendered bytes, palette, copy, SEO and30photos/logo', () => {
  for (const direction of Object.keys(historical)) {
    const original = populatedProject(direction), project = clone(original);
    project.artDirection.headerBackground = '#2244aa';
    const frozen = JSON.stringify(project);
    for (const page of project.pages) {
      const before = renderer.renderStaticSiteBody({ project: original, pageId: page.id });
      const after = renderer.renderStaticSiteBody({ project, pageId: page.id });
      assert.equal(withoutHeader(after), withoutHeader(before), `${direction}/${page.id}`);
      assert.notEqual(header(after), header(before));
      assert.match(header(after), /--site-header-bg:#2244aa;--site-header-text:#ffffff/u);
      assert.match(header(after), /inrcy-site-nav--mobile" style="background:var\(--site-header-bg\);color:var\(--site-header-text\)"/u);
      assert.match(header(after), /data-has-logo="true" style="background:var\(--site-bg\);border-radius:10px;padding:9px 14px"/u);
      assert.doesNotMatch(header(after), /--site-(?:bg|accent|text|button-text):/u);
    }
    assert.equal(styles.staticSiteStylesFor(project), styles.staticSiteStylesFor(original));
    assert.equal(JSON.stringify(project), frozen, 'render is immutable');
    const { headerBackground, ...restoredArt } = project.artDirection;
    assert.equal(headerBackground, '#2244aa');
    assert.deepEqual({ ...project, artDirection: restoredArt }, original);
    assert.equal(project.visuals.gallery.length + 1, 30);
  }
});

test('header foreground is derived locally as the higher WCAG contrast rather than copied from the model palette', () => {
  function luminance(hex) {
    const rgb = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
  }
  for (const background of ['#000000', '#ffffff', '#2244aa', '#777777', '#ffcc00', '#0000ff']) {
    const project = compositionProject();
    project.artDirection.headerBackground = background;
    const foreground = header(renderer.renderStaticSiteBody({ project, pageId: 'home' })).match(/--site-header-text:(#[a-f0-9]{6})/u)[1];
    const a = luminance(background), b = luminance(foreground);
    assert.ok((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5, background);
    assert.ok(['#000000', '#ffffff'].includes(foreground));
  }
});

test('real desktop/mobile header surfaces are isolated from the page, main CTAs and footer in Chromium and WebKit', { timeout: 120000 }, async () => {
  const { chromium, webkit } = require('@playwright/test');
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.route('**/*', route => route.abort());
      const inspect = async project => {
        await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}' + styles.staticSiteStylesFor(project) + '</style>' + renderer.renderStaticSiteBody({ project, pageId: 'home' }));
        await page.locator('details[data-site-menu]').evaluate(node => { node.open = true; });
        return page.evaluate(() => {
          const css = selector => { const s = getComputedStyle(document.querySelector(selector)); return { background: s.backgroundColor, color: s.color }; };
          return { header: css('.inrcy-site-header'), summary: css('.inrcy-site-mobile-menu>summary'), menu: css('.inrcy-site-nav--mobile'),
            site: css('.inrcy-site-v2'), mainCta: css('main .inrcy-site-cta'), footer: css('.inrcy-site-footer'),
            desktopHeaderCta: css('.inrcy-site-nav--desktop li:last-child a'),
            overflow: document.documentElement.scrollWidth > innerWidth + 1 };
        });
      };
      for (const direction of Object.keys(historical)) for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const baseline = populatedProject(direction);
        const before = await inspect(baseline);
        for (const [background, expectedBackground, expectedForeground] of [['#2244aa', 'rgb(34, 68, 170)', 'rgb(255, 255, 255)'], ['#ffeeaa', 'rgb(255, 238, 170)', 'rgb(0, 0, 0)']]) {
          const project = clone(baseline); project.artDirection.headerBackground = background;
          const after = await inspect(project);
          assert.deepEqual(after.header, { background: expectedBackground, color: expectedForeground }, `${engine.name()} ${direction} ${width}`);
          assert.deepEqual(after.menu, after.header);
          assert.equal(after.summary.color, expectedForeground);
          for (const key of ['site', 'mainCta', 'footer', 'desktopHeaderCta']) assert.deepEqual(after[key], before[key], key);
          assert.equal(after.overflow, false);
        }
      }
    } finally { await browser.close(); }
  }
});
