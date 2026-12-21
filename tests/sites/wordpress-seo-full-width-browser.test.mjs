import test from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { ACCOUNT, chromium, webkit, words, site, doc, field, openFixture } from './wordpress-connection.fixture.mjs';
import * as faq from './wordpress-seo-faq.fixture.mjs';

const pageDoc = {
  ...doc, siteUrl:new URL(faq.url).origin, url:faq.url, modifiedAt:'2026-12-01T10:00:00Z',
  editor:{kind:'gutenberg'}, title:field(faq.title), content:field(faq.raw), metadata:{seo:{source:'unavailable'}},
};
const audit = faq.inspect(pageDoc);
function reply({path, query}) {
  const base = {ok:true, accountId:ACCOUNT};
  if (path.endsWith('/content')) return {...base, kind:'pages', page:1, perPage:Number(query.get('perPage')), totalPages:1, total:1,
    items:[{id:pageDoc.id, title:faq.title, slug:'faq', url:faq.url, status:'publish', modifiedAt:pageDoc.modifiedAt}]};
  if (path.endsWith('/pages/12')) return {...base, document:pageDoc};
  if (path.endsWith('/pages/12/audit')) return {...base, document:pageDoc, audit};
}

async function checkPanel({overview, tabs, focus, width, height}, panel, initial) {
  await expect(overview).toHaveAttribute('data-panel',panel);
  const content = panel === 'snippet' ? overview.locator('#wordpress-rank-math-snippet')
    : panel === 'report' ? overview.getByRole('region',{name:'Périmètre et limites',exact:true})
    : overview.locator('[data-wordpress-findings]');
  await expect(content).toBeVisible();
  await expect(focus).toBeVisible();
  await expect(focus).toBeEditable();
  await expect(tabs.getByRole('button')).toHaveCount(4);
  const overflow = await overview.locator(':scope > header, :scope > [role="group"]').evaluateAll(
    nodes => nodes.map(node => node.scrollWidth - node.clientWidth));
  assert.ok(overflow.length === 2 && overflow.every(px => px <= 1), JSON.stringify({width,panel,overflow}));
  const controls = [focus,...await tabs.getByRole('button').all()];
  const boxes = await Promise.all(controls.map(control => control.boundingBox()));
  boxes.forEach((rect,index) => {
    const context = JSON.stringify({width,panel,index,rect,initial:initial?.[index]});
    assert.ok(rect && rect.width > 0 && rect.x >= -1 && rect.x + rect.width <= width + 1, context);
    assert.ok(rect.height > 0 && rect.y >= -1 && rect.y + rect.height <= height + 1, context);
    if (initial) for (const prop of ['x','y','width','height']) {
      assert.ok(Math.abs(rect[prop] - initial[index][prop]) <= 2, context);
    }
  });
  const bar = await tabs.boundingBox();
  const columns = [content];
  if (panel === 'issues' || panel === 'all') columns.push(content.locator('article').first());
  for (const column of columns) {
    await expect(column).toBeVisible();
    const list = await column.evaluate(node => {
      const rect = node.getBoundingClientRect();
      const root = node.closest('[data-wordpress-seo-quality]');
      const style = getComputedStyle(root);
      let overflow = document.documentElement.scrollWidth - innerWidth, scrollbar = 0;
      for (let item = node; item; item = item.parentElement) {
        overflow = Math.max(overflow,item.scrollWidth - item.clientWidth);
        if (item !== node && ['auto','scroll'].includes(getComputedStyle(item).overflowY)) {
          scrollbar += item.offsetWidth - item.clientWidth;
        }
        if (item === root) break;
      }
      return {
        left:rect.left, right:rect.right, width:rect.width, height:rect.height, overflow, scrollbar,
        available:root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      };
    });
    const context = JSON.stringify({width,panel,bar,list});
    assert.ok(bar && list.height > 0 && list.overflow <= 1, context);
    // Measure both the scroll area and actual cards, accounting for a vertical scrollbar.
    assert.ok(list.left <= bar.x + 3 && list.right >= bar.x + bar.width - list.scrollbar - 3, context);
    assert.ok(list.width >= list.available - list.scrollbar - 6, context);
  }
  return boxes;
}

for (const engine of [chromium, webkit]) test(engine.name() + ' keeps all four SEO views full width and the target phrase editable in a stable header', async () => {
  const browser = await engine.launch({headless:true});
  try {
    for (const [width,height] of [[1707,960], [390,844], [320,720]]) {
      const {page,requests,errors} = await openFixture(browser, {...site,siteUrl:pageDoc.siteUrl}, reply,
        {wallet:'studio',limit:500,remaining:80,nextEligibleAt:null}, true);
      try {
        await page.setViewportSize({width,height});
        await page.getByRole('button',{name:words.wpOptimize,exact:true}).click();
        const overview = page.locator('[data-wordpress-seo-quality]');
        const tabs = overview.getByRole('group').filter({has:page.getByRole('button',{name:'Google',exact:true})});
        const focus = overview.locator(':scope > header').getByRole('textbox',{name:'Expression cible',exact:true});
        const view = {overview,tabs,focus,width,height};
        const initial = await checkPanel(view,'issues');
        const count = requests.length;
        const phrase = 'communication locale';
        await focus.fill(phrase);
        await expect(focus).toHaveValue(phrase);
        await checkPanel(view,'issues',initial);
        await tabs.getByRole('button',{name:/^Tous les contrôles/}).click();
        await checkPanel(view,'all',initial);
        await expect(focus).toHaveValue(phrase);
        await tabs.getByRole('button',{name:'Google',exact:true}).click();
        await checkPanel(view,'snippet',initial);
        await expect(focus).toHaveValue(phrase);
        const updated = 'plateforme iNrCy';
        await focus.fill(updated);
        await tabs.getByRole('button',{name:'Détails',exact:true}).click();
        await checkPanel(view,'report',initial);
        await expect(focus).toHaveValue(updated);
        await tabs.getByRole('button',{name:/^À améliorer/}).click();
        await expect(focus).toHaveValue(updated);
        await checkPanel(view,'issues',initial);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        assert.deepEqual(requests.slice(count).map(req => [req.method,req.path]), [], 'local typing and tab switches must not request another analysis or a paid action');
        assert.ok(requests.every(req => req.method === 'GET'));
        assert.deepEqual(errors,[]);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
});
