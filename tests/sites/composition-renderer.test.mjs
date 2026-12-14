import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { modules, compositionProject, ROOT, require } from './composition-renderer.fixture.mjs';
const load = modules(), renderer = load('lib/sites/siteStaticRenderer.ts'), styles = load('lib/sites/siteStaticStyles.ts');
const sha = value => createHash('sha256').update(value).digest('hex');
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/sites/static-renderer-v1-baseline.fixture.json'), 'utf8'));
const widgetUrl = () => 'https://app.inrcy.com/embed/actus?' + new URLSearchParams({ site: '10000000-0000-4000-8000-000000000001', token: 's2.' + 'A'.repeat(43), source: 'site_web', layout: 'carousel', design: 'elegant', theme: 'custom', accent: '#264c44', limit: '3', frameId: 'inrcy-site-news' });

test('all five parent V1 bundles retain exact files, manifest hashes and serialized bundle bytes', () => {
  const { buildStaticSiteBundle } = load('lib/sites/siteStaticBundle.ts');
  for (const item of baseline.cases) {
    const bundle = buildStaticSiteBundle(item.input);
    assert.equal(bundle.manifestHash, item.manifestHash, item.name);
    assert.equal(sha(JSON.stringify(bundle)), item.bundleSha256, item.name);
    assert.deepEqual(bundle.files.map(file => ({ path: file.path, sha256: sha(file.content), bytes: Buffer.byteLength(file.content) })), item.files, item.name);
    assert.equal(styles.staticSiteStylesFor(item.input.project), styles.SITE_STATIC_CSS);
  }
  for (const item of baseline.copies) {
    const bytes = fs.readFileSync(path.join(ROOT, item.target));
    if (item.target.endsWith('siteStaticRendererV1.ts')) {
      // Permit only this exact, additive translation row. All pre-existing V1 bytes stay pinned.
      const turkish = 'tr: ["Ana sayfa", "Hizmetler", "Hakkımızda", "Yaklaşımımız", "Sık sorulan sorular", "İletişim", "İçeriğe geç"],\n';
      const current = bytes.toString('utf8'), previous = current.replace('  ' + turkish, '');
      assert.notEqual(current, previous);
      const original = previous.replace('(pageKeys as readonly SiteGeneratedPageId[]).indexOf(id)', 'pageKeys.indexOf(id)');
      assert.notEqual(previous, original);
      assert.equal(sha(original), item.sha256, 'the sole source exception is an erased type cast');
      const ts = require('typescript'), options = { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } };
      const javascript = ts.transpileModule(current, options).outputText;
      assert.equal(javascript.replace('    ' + turkish, ''), ts.transpileModule(original, options).outputText, 'V1 JavaScript is identical except for the Turkish translation row');
    } else assert.equal(sha(bytes), item.sha256, item.target);
  }
});

test('V2 consumes the hero once without dropping its title, body, list or CTA and leaves the immutable project alone', () => {
  const project = compositionProject(), before = JSON.stringify(project), html = renderer.renderStaticSiteBody({ project, pageId: 'home' });
  assert.equal((html.match(/<h1>/gu) ?? []).length, 1);
  assert.equal((html.match(/Une intention précise, expliquée dans cette ouverture unique\./gu) ?? []).length, 1);
  assert.equal((html.match(/Votre objectif avant toute proposition/gu) ?? []).length, 1);
  assert.ok(html.includes('Le point de départ de votre projet'));
  assert.ok(html.includes('Découvrir nos services'));
  assert.equal((html.match(/data-section="hero"/gu) ?? []).length, 0);
  assert.equal(JSON.stringify(project), before);
});

test('V2 renders semantic bento, ordered process, native FAQ answers and real compact contact links', () => {
  const project = compositionProject();
  const home = renderer.renderStaticSiteBody({ project, pageId: 'home' });
  assert.match(home, /data-layout="bento"/u); assert.match(home, /<ol class="inrcy-section-items">/u);
  const faq = renderer.renderStaticSiteBody({ project, pageId: 'faq' });
  assert.equal((faq.match(/<details class="inrcy-site-answer"/gu) ?? []).length, 2);
  assert.match(faq, /<summary><h2>/u); assert.match(faq, /data-opening="compact"/u);
  const contact = renderer.renderStaticSiteBody({ project, pageId: 'contact' });
  assert.match(contact, /data-layout="contact"/u); assert.match(contact, /href="mailto:bonjour@example.test"/u); assert.match(contact, /href="tel:\+33123456789"/u);
  assert.doesNotMatch(contact, /<form|<input|<script/iu);
});

test('approved media remains scoped, is distributed through the narrative and is not duplicated as proof', () => {
  const project = compositionProject();
  project.visuals.hero.source = 'ai';
  const html = renderer.renderStaticSiteBody({ project, pageId: 'home' });
  for (const image of [project.visuals.hero, ...project.visuals.gallery]) assert.equal(html.split('src="' + image.url + '"').length - 1, 1);
  assert.match(html, /data-image-source="ai"/u); assert.match(html, /<figcaption>Illustration<\/figcaption>/u);
  assert.match(html, /class="inrcy-section-media"/u);
  assert.equal(html.split('src="' + project.video.url + '"').length - 1, 1);
  assert.doesNotMatch(html, /Trustpilot|★★★★★|clients satisfaits|années d’expérience/u);
  const parsed = renderer.staticSiteProject(project);
  assert.deepEqual(parsed.visuals, project.visuals);
});

test('a saved mosaic overrides progressive carousel styling and a newly requested gallery retains sibling allocations', () => {
  const project = compositionProject('graphic'), photo = project.visuals.gallery[0];
  const extraId = '70000000-0000-4000-8000-000000000007';
  project.visuals.gallery.push({ ...photo, id: extraId, url: photo.url.replace(photo.id, extraId) });
  const parse = load('lib/sites/generatedProject.ts').parseGeneratedSite;
  const resolve = load('lib/sites/siteStaticPresentation.ts').resolveStaticSiteComposition;
  project.pages[0].sections[2].presentation = { layout: 'bento', imageIds: [photo.id, extraId] };
  project.artDirection.sections[1].media[1] = 'none';
  const before = resolve(project, 'services');
  assert.equal(before.sections.find(item => item.index === 1).images.length, 0);
  project.pages[1].sections[1].presentation = { layout: 'carousel' };
  const saved = parse(JSON.parse(JSON.stringify(project)));
  const home = renderer.renderStaticSiteBody({ project: saved, pageId: 'home' });
  assert.match(home, /id="inrcy-section-home-3"[^>]+data-layout="bento"[^>]+data-photo-flow="mosaic"/u);
  const services = renderer.renderStaticSiteBody({ project: saved, pageId: 'services' });
  assert.match(services, /id="inrcy-section-services-2"[^>]+data-layout="carousel"[^>]+data-photo-flow="carousel"/u);
  const after = resolve(saved, 'services');
  const ids = after.sections.find(item => item.index === 1).images.map(image => image.id);
  assert.equal(new Set(ids).size, 2);
  assert.ok(ids.every(id => [project.visuals.hero, ...project.visuals.gallery].some(image => image.id === id)));
  assert.deepEqual(after.heroImage, before.heroImage);
  assert.deepEqual(after.sections.filter(item => item.index !== 1), before.sections.filter(item => item.index !== 1));
  for (const imageIds of [[], [photo.id]]) {
    saved.pages[1].sections[1].presentation.imageIds = imageIds;
    assert.deepEqual(resolve(saved, 'services').sections.find(item => item.index === 1).images.map(image => image.id), imageIds);
  }
});

test('media added after generation is retained even when the previous art intentions had none', () => {
  const project = compositionProject();
  project.artDirection.sections.forEach(page => page.media.fill('none'));
  const html = renderer.renderStaticSiteBody({ project, pageId: 'home' });
  for (const image of [project.visuals.hero, ...project.visuals.gallery]) assert.ok(html.includes('src="' + image.url + '"'));
});

test('all selected approved photos remain visible even when every home section already has media',()=>{
 const project=compositionProject(),sample=project.visuals.gallery[0];
 project.visuals.gallery=Array.from({length:9},(_,index)=>{const id=(index+1).toString(16).padStart(8,'0')+'-0000-4000-8000-000000000009';return{...sample,id,url:sample.url.replace(sample.id,id),alt:'Photographie approuvée '+(index+1)};});
 for(const page of project.artDirection.sections)page.media=page.media.map(()=> 'feature');
 const before=JSON.stringify(project),html=renderer.renderStaticSiteBody({project,pageId:'home'});
 for(const photo of project.visuals.gallery)assert.ok(html.includes('src="'+photo.url+'"'),photo.id);
 assert.equal(JSON.stringify(project),before);assert.equal((html.match(/<h1>/gu)||[]).length,1);
});

test('media-free V2 stays typographic without a fake portfolio, empty media slot or old generic 3D illustration', () => {
  const project = compositionProject('immersive', false);
  const html = renderer.renderStaticSiteBody({ project, pageId: 'home' });
  assert.match(html, /data-has-image="false"/u);
  assert.doesNotMatch(html, /<img|inrcy-site-art-ring|inrcy-site-art-sculpture|class="inrcy-section-media"/u);
});

test('every page uses its exact real URL and the native mobile menu is keyboard-addressable without executable JavaScript', () => {
  const project = compositionProject();
  const urls = Object.fromEntries(project.pages.map(page => [page.id, 'https://business.example/' + (page.id === 'home' ? '' : page.id + '/')]));
  for (const page of project.pages) {
    const html = renderer.renderStaticSiteBody({ project, pageId: page.id, urls });
    for (const destination of project.pages) assert.ok(html.includes('href="' + urls[destination.id] + '"'));
    assert.match(html, /<details class="inrcy-site-mobile-menu" data-site-menu><summary>/u);
    assert.match(html, /<footer class="inrcy-site-footer">/u);
    assert.doesNotMatch(html, /<script|\son[a-z]+=/u);
    assert.equal((html.match(/<main /gu) ?? []).length, 1);
    assert.equal((html.match(/<h1>/gu) ?? []).length, 1);
  }
  assert.throws(() => renderer.renderStaticSiteBody({ project, pageId: 'home', urls: { ...urls, home: '//foreign.example/' } }), /SITE_STATIC_INVALID_URL/u);
});

test('V2 text remains escaped and contact text cannot become an executable URL or attribute', () => {
  const project = compositionProject();
  project.pages[0].sections[0].body = '<img src=x onerror="attack()"> & content';
  project.contact.email = '" onmouseover="attack()';
  const html = renderer.renderStaticSiteBody({ project, pageId: 'home' });
  assert.match(html, /&lt;img src=x onerror=&quot;attack\(\)&quot;&gt;/u);
  assert.doesNotMatch(html, /<img src=x|\sonmouseover="attack/u);
});

test('all eight V2 pages retain their real route and short approved navigation label, including three extra roles', () => {
  const project = compositionProject();
  const order = ['home', 'services', 'service2', 'service3', 'area', 'about', 'faq', 'contact'];
  const names = { home: 'Accueil', services: 'Conseil & création', service2: 'Réalisation', service3: 'Suivi', area: 'Infos pratiques', about: 'Notre atelier', faq: 'Vos questions', contact: 'Contact' };
  const oldPages = project.pages, oldPlans = project.artDirection.sections;
  project.pages = order.map(id => ({ ...structuredClone(oldPages.find(page => page.id === id) ?? oldPages.find(page => page.id === 'services')), id, navLabel: names[id] }));
  project.artDirection.sections = order.map(id => ({ ...structuredClone(oldPlans.find(page => page.pageId === id) ?? oldPlans.find(page => page.pageId === 'services')), pageId: id }));
  const pages = renderer.staticSitePages(project, 'https://business.example/');
  assert.equal(pages.length, 8);
  for (const page of pages) {
    const html = renderer.renderStaticSiteBody({ project, pageId: page.key });
    for (const id of order) assert.ok(html.includes('href="' + (id === 'home' ? '/' : '/' + id + '/') + '"'));
    assert.ok(html.includes('Conseil &amp; création'));
    assert.doesNotMatch(html, />undefined</u);
  }
  delete project.pages.find(page => page.id === 'area').navLabel;
  assert.match(renderer.renderStaticSiteBody({ project, pageId: 'area' }), /Zone d’intervention/u);
});

test('the three V2 art directions produce genuinely different hero/header signatures, not a palette substitution', () => {
  const html = ['editorial', 'immersive', 'graphic'].map(direction => renderer.renderStaticSiteBody({ project: compositionProject(direction), pageId: 'home' }));
  assert.equal(new Set(html).size, 3);
  for (const [index, layout] of ['editorial', 'fullbleed', 'panorama'].entries()) assert.ok(html[index].includes('data-hero-layout="' + layout + '"'));
  assert.match(html[0], /data-header="minimal"/u); assert.match(html[1], /data-header="framed"/u); assert.match(html[2], /data-header="split"/u);
});

test('V2 trusted fonts and CSS fit the existing host protocol and expose system fallbacks and reduced motion', () => {
  const css = styles.staticSiteStylesFor(compositionProject());
  assert.notEqual(css, styles.SITE_STATIC_CSS);
  assert.ok(Buffer.byteLength(css) < 262144);
  assert.match(css, /iNrCy Site Sans/u); assert.match(css, /iNrCy Site Editorial/u);
  assert.doesNotMatch(css, /@import|url\(["']?https?:/iu);
  assert.match(css, /prefers-reduced-motion:reduce/u);
  assert.match(css, /:lang\(zh\)/u); assert.match(css, /:lang\(th\)/u);
  assert.match(css, /letter-spacing:normal/u);
});

test('only a server-shaped scoped news URL can create the single sandboxed home frame, before the final CTA', () => {
  const project = compositionProject();
  project.pages[0].sections.push({ type: 'cta', title: 'La prochaine étape', body: 'Parlons de votre besoin.', items: [], cta: { label: 'Prendre contact', action: 'contact' } });
  const plan = project.artDirection.sections[0]; plan.layouts.push('inset'); plan.density.push('brief'); plan.media.push('none');
  const newsWidget = { url: widgetUrl() };
  const html = renderer.renderStaticSiteBody({ project, pageId: 'home', newsWidget });
  assert.equal((html.match(/<iframe /gu) ?? []).length, 1);
  assert.match(html, /sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"/u);
  assert.doesNotMatch(html, /allow-same-origin|<script|srcdoc=/u);
  assert.match(html, /loading="lazy" sandbox=/u); assert.match(html, /referrerpolicy="no-referrer"/u);
  assert.ok(html.indexOf('class="inrcy-site-news"') < html.indexOf('<h2>La prochaine étape</h2>'));
  assert.ok(html.includes('site=10000000-0000-4000-8000-000000000001&amp;token='));
  assert.doesNotMatch(renderer.renderStaticSiteBody({ project, pageId: 'contact', newsWidget }), /<iframe/u);
  for (const edit of [u => u.hostname = 'foreign.example', u => u.protocol = 'http:', u => u.pathname = '/other', u => u.port = '444', u => u.hash = 'fragment', u => u.searchParams.append('site', 'duplicate'), u => u.searchParams.set('token', 'fake'), u => u.searchParams.set('source', 'facebook'), u => u.searchParams.set('layout', 'grid'), u => u.searchParams.set('accent', 'red'), u => u.searchParams.set('limit', '10'), u => u.searchParams.set('accountId', 'foreign')]) {
    const url = new URL(widgetUrl()); edit(url);
    assert.throws(() => renderer.renderStaticSiteBody({ project, pageId: 'home', newsWidget: { url: url.href } }), /SITE_STATIC_INVALID_WIDGET/u);
  }
  const old = baseline.cases[0].input.project;
  assert.equal(renderer.renderStaticSiteBody({ project: old, pageId: 'home', newsWidget: { url: 'javascript:rejected-for-v2' } }), renderer.renderStaticSiteBody({ project: old, pageId: 'home' }), 'historical V1 never receives a retrospective embed');
});
