import test from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { modules } from './page-selection.fixture.mjs';
import { ACCOUNT, chromium, webkit, site, doc, field, words, openFixture } from './wordpress-connection.fixture.mjs';

const load = modules();
const { auditWordPressSeo } = load('lib/sites/wordpressSeo.ts');
const { sanitizeWordPressPreview } = load('lib/sites/wordpressPreviewDocument.ts');
const base = { ok:true, accountId:ACCOUNT };
const modifiedAt = '2026-12-01T10:00:00Z';
const quality = score => ({
  version:2, level:score < 85 ? 'warning' : 'good', score,
  technicalScore:score, contentScore:score, blockers:0, known:18, total:18,
});
const pages = [
  { id:12, title:'Accueil', slug:'accueil', revision:doc.revision, listedRevision:doc.revision, score:84 },
  // Same ID, status and timestamp as the listing, but a different revision in WordPress.
  { id:13, title:'Nos services', slug:'services', revision:'2'.repeat(64), listedRevision:'3'.repeat(64), score:92 },
].map(row => {
  const document = { ...doc, id:row.id, modifiedAt, title:field(row.title), revision:row.revision,
    url:site.siteUrl + '/' + row.slug + '/', metadata:{seo:{source:'unavailable',title:null,description:null,canonicalUrl:null,robotsIndex:null}} };
  const rendered = sanitizeWordPressPreview('<html><head><title>' + row.title + '</title></head><body><main><h1>'
    + row.title + '</h1><p>Nos prestations</p></main></body></html>', document.url, { title:row.title, editableHtml:doc.content.raw });
  const preview = { ...rendered, revision:row.revision, scriptsDisabled:true };
  const audit = { ...auditWordPressSeo(document, rendered.metadata), score:100, quality:quality(100) };
  return { ...row, document, preview, audit };
});

function reply({ path, query }) {
  if (path.endsWith('/content')) return { ...base, kind:'pages', page:1, perPage:Number(query.get('perPage')), totalPages:1, total:pages.length,
    items:pages.map(({ id, title, slug, document }) => ({ id, title, slug, status:'publish', modifiedAt, url:document.url })) };
  if (path.endsWith('/seo-scores')) return { ...base, kind:'pages', connectionId:site.id, connectionVersion:site.version,
    scores:pages.filter(row => query.get('ids').split(',').includes(String(row.id)))
      .map(({ id, listedRevision, score }) => ({ id, status:'publish', modifiedAt, revision:listedRevision, score, quality:quality(score) })) };
  for (const { id, document, preview, audit } of pages) {
    if (path.endsWith('/pages/' + id)) return { ...base, document, ...(query.has('includePreview') ? {preview} : {}) };
    if (path.endsWith('/pages/' + id + '/preview')) return { ...base, preview };
    if (path.endsWith('/pages/' + id + '/audit')) return { ...base, document, audit };
  }
}

async function checkLayout(page, badge) {
  for (const [width, height] of [[320,568], [390,844], [768,1024], [810,700], [1024,768], [1440,900]]) {
    await page.setViewportSize({width,height});
    const layout = await badge.evaluate((element, label) => {
      const header = element.closest('header');
      const control = [...header.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === label);
      const box = element.getBoundingClientRect(), button = control.getBoundingClientRect(), bar = header.getBoundingClientRect();
      const bounds = node => node.scrollWidth <= node.clientWidth + 1;
      const range = document.createRange();
      range.selectNodeContents(element);
      const text = range.getBoundingClientRect();
      return {
        label:element.textContent,
        visible:box.width >= 30 && box.height > 10 && box.left >= bar.left - 1 && box.right <= bar.right + 1
          && text.left >= box.left - 1 && text.right <= box.right + 1 && text.height <= 21,
        adjacent:control.contains(element) && Math.abs((button.top + button.bottom - box.top - box.bottom) / 2) <= 5
          && box.left >= button.left && box.right <= button.right + 1,
        overlap:[...header.querySelectorAll('button')].some(other => {
          const rect = other.getBoundingClientRect();
          return other !== control && rect.right > box.left + 1 && rect.left < box.right - 1 && rect.top < box.bottom - 1 && rect.bottom > box.top + 1;
        }),
        contained:bounds(header) && bounds(control) && bounds(element) && document.documentElement.scrollWidth <= innerWidth + 1,
        scoreSize:[box.width,box.height], controlSize:[button.width,button.height], textSize:[text.width,text.height],
      };
    }, words.workspaceAudit);
    assert.ok(layout.visible && layout.adjacent && layout.contained && !layout.overlap, JSON.stringify({ width,...layout }));
  }
}

for (const engine of [chromium, webkit]) test(engine.name() + ' reuses the validated list grade beside the editor SEO action, refreshes it only on audit and rejects another revision', async () => {
  const browser = await engine.launch({headless:true});
  try {
    const { page, requests, errors } = await openFixture(browser, site, reply,
      {wallet:'studio',remaining:207,limit:500,nextEligibleAt:null}, true);
    await page.setViewportSize({width:1440,height:900});
    const badge = page.locator('[data-wordpress-editor-score]');
    const button = name => page.getByRole('button', {name,exact:true});
    const edit = title => page.getByRole('article', {name:title,exact:true}).getByRole('button', {name:words.wpEdit,exact:true}).click();
    const seoReads = () => requests.filter(req => /\/(?:seo-scores|audit)$/.test(req.path)).map(req => req.path);
    await expect(page.locator('[data-wordpress-seo-score="12"]')).toHaveText('84/100');
    await expect(page.locator('[data-wordpress-seo-score="13"]')).toHaveText('92/100');
    const listing = seoReads();
    assert.deepEqual(listing, ['/api/sites/wordpress/content/pages/seo-scores']);
    await edit('Accueil');
    await page.locator('[data-wordpress-canvas="theme"][aria-busy=false]').waitFor();
    await expect(badge).toHaveText('84/100');
    await expect(button(words.workspaceAudit)).toHaveAccessibleDescription('84/100');
    assert.equal(await badge.getAttribute('data-tone'), 'improve');
    await checkLayout(page, badge);
    assert.deepEqual(seoReads(), listing, 'opening the editor must not launch another audit or list scoring request');
    await button(words.workspaceAudit).click();
    await page.locator('[data-wordpress-seo-quality]').waitFor();
    await expect(badge).toHaveText('100/100');
    assert.equal(await badge.getAttribute('data-tone'), 'good');
    await checkLayout(page, badge);
    await button(words.wpEdit).click();
    await expect(badge).toHaveText('100/100');
    await button(words.workspaceBack).click();
    await expect(page.locator('[data-wordpress-seo-score="12"]')).toHaveText('100/100');
    await page.evaluate(() => {
      window.seenEditorGrades = [];
      new MutationObserver(() => {
        const node = document.querySelector('[data-wordpress-editor-score]');
        if (node?.textContent) window.seenEditorGrades.push(node.textContent);
      }).observe(document.body, {subtree:true, childList:true, characterData:true});
    });
    await edit('Nos services');
    await page.locator('[data-wordpress-canvas="theme"][aria-busy=false]').waitFor();
    await expect(badge).toHaveText('—');
    assert.equal(await badge.getAttribute('data-tone'), 'unknown');
    assert.ok((await page.evaluate(() => window.seenEditorGrades)).every(value => !value.includes('/100')), 'an old revision cannot flash before the dash');
    assert.deepEqual(seoReads(), [...listing, '/api/sites/wordpress/content/pages/12/audit']);
    assert.ok(requests.every(req => req.method === 'GET'));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

for (const engine of [chromium, webkit]) test(engine.name() + ' takes an early editor score from the matching public preview without fetching another audit', async () => {
  const browser = await engine.launch({headless:true});
  try {
    for (const split of [false, true]) {
      const {promise:hold, resolve:release} = Promise.withResolvers();
      const {page, requests, errors} = await openFixture(browser, site, async req => {
        const result = reply(req);
        if (req.path.endsWith('/seo-scores')) {
          // A temporary missing row permits the document-only warmup.
          if (split) return {...result, scores:[], retryableIds:result.scores.map(row => row.id)};
          await hold;
        }
        if (result?.preview) return {...result, preview:{...result.preview,quality:quality(89)}};
        return result;
      }, undefined, true);
      try {
        await expect.poll(() => requests.filter(req => req.path.endsWith('/seo-scores')).length).toBe(1);
        if (split) {
          const path = '/api/sites/wordpress/content/pages/12?connectionId=connection&connectionVersion=1';
          await page.waitForFunction(key => Boolean(load('wordPressReads').recentWordPressDocument(key)),
            JSON.stringify([ACCOUNT, ACCOUNT, site.siteUrl, path]));
        }
        await page.getByRole('article',{name:'Accueil',exact:true}).getByRole('button',{name:words.wpEdit,exact:true}).click();
        await page.locator('[data-wordpress-canvas="theme"][aria-busy=false]').waitFor();
        const badge = page.locator('[data-wordpress-editor-score]');
        await expect(badge).toHaveText('89/100');
        release();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        await expect(badge).toHaveText('89/100');
        assert.equal(requests.filter(req => req.path.endsWith('/preview')).length, split ? 1 : 0);
        assert.equal(requests.find(req => req.path.endsWith('/pages/12') && !req.prefetch)?.query.get('includePreview'), split ? null : '1');
        assert.equal(requests.filter(req => req.path.endsWith('/seo-scores')).length, 1);
        assert.equal(requests.filter(req => req.path.endsWith('/audit') || req.method !== 'GET').length, 0);
        await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
        await expect(page.locator('[data-wordpress-seo-score="12"]')).toHaveText('89/100');
        await expect.poll(() => requests.filter(req => req.path.endsWith('/seo-scores')).map(req => req.query.get('ids')))
          .toEqual(['12,13','13']);
        assert.deepEqual(errors, []);
      } finally { release(); await page.close(); }
    }
  } finally { await browser.close(); }
});
