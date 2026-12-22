import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';
import { ACCOUNT, chromium, webkit, words, site, doc, openFixture } from './wordpress-connection.fixture.mjs';

const render = modules()('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview;
const current = { ...doc, modifiedAt: '2026-12-01T10:00:00Z', url: site.siteUrl + '/accueil/' };
const base = { ok: true, accountId: ACCOUNT };
const preview = {
  ...render('<html><head><style>body{background:#e5edf5}</style></head><body><h1>Thème complet</h1><p>Nos prestations</p></body></html>',
    current.url, { title: current.title.raw, editableHtml: current.content.raw }),
  scriptsDisabled: true, revision: current.revision,
};
const editor = page => page.getByRole('article', { name: 'Accueil', exact: true }).getByRole('button', { name: words.wpEdit, exact: true });

for (const engine of [chromium, webkit]) {
  test(engine.name() + ' keeps Design covered from cold click through frame load, then reuses a verified pair', async () => {
    const browser = await engine.launch();
    const response = Promise.withResolvers(), stylesheet = Promise.withResolvers();
    try {
      const item = {id:current.id, title:current.title.raw, url:current.url, slug:'accueil', status:'publish', modifiedAt:current.modifiedAt};
      const themed = {
        ...render('<html><head><link rel="stylesheet" href="/theme.css"></head><body><p>Nos prestations</p></body></html>', current.url),
        scriptsDisabled:true, revision:current.revision,
      };
      const {page, requests, errors} = await openFixture(browser, site, async req => {
        if (req.prefetch) return {ok:false, code:'SITE_TIMEOUT'};
        if (req.path.endsWith('/content')) return {...base, kind:'pages', page:1, perPage:10, totalPages:1, items:[item]};
        if (req.path.endsWith('/pages/12')) {
          await response.promise;
          return {...base, document:current, preview:themed};
        }
        if (req.path.endsWith('/preview')) return {...base, preview:themed};
      });
      await page.route(site.siteUrl + '/theme.css', async route => {
        await stylesheet.promise;
        await route.fulfill({ contentType:'text/css', body:'body{background:#e5edf5}' });
      });
      await page.emulateMedia({reducedMotion:'reduce'});
      const open = () => page.getByRole('article',{name:'Accueil',exact:true}).getByRole('button',{name:'Design',exact:true}).click();
      const loading = page.locator('[data-site-workspace-loading]');
      const frame = page.locator('[data-design-viewport] iframe');
      await open();
      await loading.waitFor();
      assert.ok((await loading.innerText()).includes(words.workspaceLoading));
      assert.equal(await loading.evaluate(el=>el.getAnimations({subtree:true}).length),0);
      assert.equal(await frame.count(),0);
      response.resolve();
      await frame.waitFor({state:'attached'});
      await page.locator('[data-design-viewport] [data-site-workspace-loading]').waitFor();
      assert.equal(await frame.isVisible(),false);
      assert.equal(await loading.evaluate(el=>el.scrollWidth > el.clientWidth+1),false);
      stylesheet.resolve();
      await frame.waitFor();
      assert.equal(await loading.count(),0);
      await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
      await open();
      await frame.waitFor();
      const reads=requests.filter(req=>!req.prefetch && req.path.includes('/pages/12'));
      assert.equal(reads.length,1);
      assert.equal(reads[0].query.get('includePreview'),'1');
      assert.ok(requests.every(req=>req.method==='GET'));
      assert.deepEqual(errors,[]);
    } finally { response.resolve(); stylesheet.resolve(); await browser.close(); }
  });

  test(engine.name() + ' switches the live WordPress viewport to mobile in both editor layouts without losing draft text', async () => {
    const browser = await engine.launch();
    try {
      const { page, requests, errors } = await openFixture(browser, site, req => {
        if (req.path.endsWith('/pages/12')) return { ...base, document: current, preview };
        if (req.path.endsWith('/preview')) return { ...base, preview };
      });
      await page.setViewportSize({ width: 1720, height: 940 });
      await editor(page).click();
      const frame = page.locator('[data-wordpress-canvas="theme"] iframe');
      const text = frame.contentFrame().locator('p[data-inrcy-ready]');
      await text.waitFor();
      const button = name => page.getByRole('button', { name, exact: true });
      const toggle = button(words.wpMobile);
      const viewport = () => text.evaluate(() => ({
        width: innerWidth, height: innerHeight, mobile: matchMedia('(max-width: 390px)').matches,
      }));
      const desktop = await viewport();
      const desktopBox = await frame.boundingBox();
      assert.ok(desktop.width > 1000 && !desktop.mobile);
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
      const checkMobile = async () => {
        const box = await frame.boundingBox();
        const area = await frame.evaluate(el => el.closest('[data-collapsed]').getBoundingClientRect().toJSON());
        const size = await viewport();
        assert.ok(size.mobile && size.width <= 390 && size.height >= 100, JSON.stringify(size));
        assert.ok(Math.abs(box.width - Math.min(area.width, 390)) < 1);
        assert.ok(box.x >= area.x - 1 && box.x + box.width <= area.right + 1);
        assert.ok(box.y >= area.y - 1 && box.y + box.height <= area.bottom + 1);
        return size;
      };
      const mobile = await checkMobile();
      assert.ok(mobile.height >= desktopBox.height - 40);
      await button(words.wpCollapse).click();
      const collapsed = await checkMobile();
      assert.equal(collapsed.width, mobile.width);
      for (const [width, height] of [[844, 390], [768, 1024], [390, 844], [320, 568]]) {
        await page.setViewportSize({ width, height });
        await checkMobile();
        await button(words.wpExpand).click();
        await checkMobile();
        await button(words.wpCollapse).click();
      }
      await page.setViewportSize({ width: 1720, height: 940 });
      await button(words.wpExpand).click();
      await text.fill('Un brouillon sur mobile');
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
      assert.equal((await viewport()).width, desktop.width);
      assert.equal(await text.textContent(), 'Un brouillon sur mobile');
      assert.ok(requests.every(req => req.method === 'GET'));
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

  test(engine.name() + ' zoom reflows both axes, keeps clicks aligned and retains the same editable frame and scroll range', async () => {
    const browser = await engine.launch();
    try {
      const zoomPreview = {
        ...render('<html><head><style>body{margin:0}main{padding-top:37vh;min-height:220vh}p{margin:0 0 0 57vw;line-height:48px;width:35vw}footer{height:60px}</style></head>'
          + '<body><main><p>Nos prestations</p></main><footer>Fin de page</footer></body></html>',
          current.url, { title: current.title.raw, editableHtml: current.content.raw }),
        scriptsDisabled: true, revision: current.revision,
      };
      const { page, requests, errors } = await openFixture(browser, site, req => {
        if (req.path.endsWith('/pages/12')) return { ...base, document: current, preview: zoomPreview };
        if (req.path.endsWith('/preview')) return { ...base, preview: zoomPreview };
      });
      await page.setViewportSize({ width: 1720, height: 940 });
      await editor(page).click();
      const frame = page.locator('[data-wordpress-viewport] iframe');
      const text = frame.contentFrame().locator('p[data-inrcy-ready]');
      await text.waitFor();
      await text.evaluate(() => { window.initialEditDocument = document; });
      const out = page.locator('[data-wp-zoom-out]'), reset = page.locator('[data-wp-zoom-reset]'), enter = page.locator('[data-wp-zoom-in]');
      const mobile = page.getByRole('button', { name: words.wpMobile, exact: true });
      const sizeAt = async (percent, phone = false) => {
        const bounds = await frame.evaluate(el => {
          const box = el.getBoundingClientRect(), area = el.parentElement.getBoundingClientRect();
          return { x:box.x, y:box.y, width:box.width, height:box.height,
            fits:['left','right','top','bottom'].every(key => Math.abs(box[key] - area[key]) < 1) };
        });
        const size = await text.evaluate(() => ({ width:innerWidth, height:innerHeight, retained:window.initialEditDocument === document }));
        const info = JSON.stringify({ percent, bounds, size });
        assert.ok(size.retained && bounds.fits && bounds.height > (phone ? 100 : 200) && bounds.width > (phone ? 250 : 300), info);
        assert.ok(Math.abs(size.width * percent / 100 - bounds.width) < 2, info);
        assert.ok(Math.abs(size.height * percent / 100 - bounds.height) < 2, info);
        if (!phone) assert.equal((await reset.innerText()).replace(/\s/g,''), percent + '%');
        return bounds;
      };
      const reachLimit = async button => {
        for (let count = 0; count < 20 && await button.isEnabled(); count++) await button.click();
        assert.ok(await button.isDisabled());
      };
      const noZoom = async () => {
        assert.ok(!await reset.isVisible() && !await enter.isVisible() && !await out.isVisible());
        return sizeAt(100, true);
      };
      await sizeAt(90);
      await reachLimit(out);
      const box = await sizeAt(50);
      const target = await text.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return { x:rect.left + rect.width / 2, y:rect.top + rect.height / 2 };
      });
      await page.mouse.click(box.x + target.x * .5, box.y + target.y * .5);
      await frame.contentFrame().locator('p[data-inrcy-selected]').waitFor();
      await text.fill('Un brouillon à conserver');
      await reset.click();
      await sizeAt(100);
      await reachLimit(enter);
      await sizeAt(125);
      await mobile.click();
      assert.ok((await noZoom()).width <= 390);
      await mobile.click();
      await sizeAt(125);
      for (const [width, height] of [[520, 840], [390, 844], [320, 568]]) {
        await page.setViewportSize({ width, height });
        await noZoom();
        assert.ok(await mobile.evaluate(button => {
          const toolbar = button.closest('header');
          return toolbar.scrollWidth <= toolbar.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
        }));
      }
      await page.setViewportSize({ width: 1720, height: 940 });
      await sizeAt(125);
      assert.equal(await text.textContent(), 'Un brouillon à conserver');
      const scroll = await text.evaluate(() => {
        window.scrollTo(0, document.scrollingElement.scrollHeight);
        const footer = document.querySelector('footer').getBoundingClientRect();
        return { top:scrollY, bottom:footer.bottom, height:innerHeight };
      });
      assert.ok(scroll.top > 0 && Math.abs(scroll.bottom - scroll.height) < 2, JSON.stringify(scroll));
      assert.ok(requests.every(req => req.method === 'GET'));
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

  for (const warm of [false, true]) test(engine.name() + ' opens a ' + (warm ? 'warm' : 'cold') + ' page without ever mounting a temporary text reader', async () => {
    const browser = await engine.launch();
    try {
      const { promise: held, resolve: release } = Promise.withResolvers();
      let releaseScore;
      const { page, requests, errors } = await openFixture(browser, site, async req => {
        if (!warm && req.path.endsWith('/seo-scores')) await new Promise(resolve => { releaseScore = resolve; });
        if (req.path.endsWith('/pages/12')) {
          if (warm) return { ...base, document: current };
          await held;
          return { ...base, document: current, preview };
        }
        if (req.path.endsWith('/preview')) {
          await held;
          return { ...base, preview };
        }
      });
      if (warm) await page.waitForFunction(([account, url, key]) => Boolean(load('wordPressReads').recentWordPressDocument(
        JSON.stringify([account, account, url, key]))), [ACCOUNT, site.siteUrl, '/api/sites/wordpress/content/pages/12?connectionId=connection&connectionVersion=1']);
      await page.evaluate(() => {
        window.seenCanvases = [];
        new MutationObserver(records => {
          for (const record of records) for (const node of record.addedNodes) {
            if (node instanceof HTMLElement && (node.matches('[data-wordpress-canvas="content"]') || node.querySelector('[data-wordpress-canvas="content"]'))) {
              window.seenCanvases.push('text');
            }
            if (node instanceof HTMLElement && (node.matches('iframe') || node.querySelector('iframe'))) {
              window.seenCanvases.push(document.querySelector('[data-wordpress-canvas-loading] [role=status]') ? 'covered' : 'blank');
            }
          }
        }).observe(document.body, { childList: true, subtree: true });
      });
      await editor(page).click();
      const progress = page.locator('[data-wordpress-canvas-loading] [data-site-workspace-loading]');
      await progress.waitFor();
      assert.equal(await progress.getAttribute('role'), 'status');
      assert.equal(await progress.getAttribute('aria-live'), 'polite');
      assert.ok((await progress.innerText()).includes(words.workspaceLoading));
      assert.ok(await page.getByRole('button', {name:words.workspaceBack, exact:true}).isEnabled());
      assert.equal(await page.getByRole('progressbar').count(), 0);
      assert.equal(await page.locator('iframe').count(), 0);
      assert.equal(await page.getByText(words.workspaceLoading, { exact: true }).count(), 0);
      releaseScore?.();
      release();
      await page.locator('[data-wordpress-canvas="theme"][aria-busy=false]').waitFor();
      const frame = page.locator('iframe').contentFrame();
      await frame.getByText('Thème complet').waitFor();
      await frame.locator('p[data-inrcy-ready]').fill('Mon premier texte');
      assert.deepEqual(await page.evaluate(() => window.seenCanvases), ['covered']);
      assert.equal(await progress.count(), 0);
      assert.equal(requests.filter(req => req.path.endsWith('/preview')).length, warm ? 1 : 0);
      assert.equal(requests.find(req => req.path.endsWith('/pages/12') && !req.prefetch).query.get('includePreview'), warm ? null : '1');
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

  test(engine.name() + ' puts timeout recovery in the vacant editor and retries only the requested read', async () => {
    const browser = await engine.launch();
    try {
      let attempts = 0;
      const { page, requests, errors } = await openFixture(browser, site, req => {
        if (req.prefetch) return {ok:false,code:'SITE_TIMEOUT'};
        if (req.path.endsWith('/pages/12')) return ++attempts === 1
          ? {ok:false,code:'SITE_TIMEOUT'} : {...base,document:current,preview};
      });
      await editor(page).click();
      const error = page.locator('[data-wordpress-open-error][role=alert]');
      await error.getByText(words.connectionErrorTimeout,{exact:true}).waitFor();
      await error.getByText('Accueil',{exact:true}).waitFor();
      assert.equal(await page.locator('iframe').count(),0);
      assert.equal(await page.getByRole('alert').count(),1);
      assert.equal(attempts,1);
      await error.getByRole('button',{name:words.connectionRetry,exact:true}).click();
      await page.locator('[data-wordpress-canvas="theme"][aria-busy=false]').waitFor();
      assert.equal(await page.getByRole('alert').count(),0);
      assert.equal(attempts,2);
      assert.ok(requests.every(req=>req.method==='GET'));
      assert.deepEqual(errors,[]);
    } finally { await browser.close(); }
  });

  test(engine.name() + ' rejects a preview from a different revision before displaying or editing it', async () => {
    const browser = await engine.launch();
    try {
      const { page, requests, errors } = await openFixture(browser, site, req => {
        if (req.prefetch) return { ok: false, code: 'SITE_TIMEOUT' };
        if (req.path.endsWith('/pages/12')) return { ...base, document: current, preview: { ...preview, revision: '2'.repeat(64) } };
      });
      await editor(page).click();
      await page.getByText(words.workspaceErrorChanged, { exact: true }).waitFor();
      assert.equal(await page.locator('iframe').count(), 0);
      assert.equal(requests.filter(req => req.path.endsWith('/preview') || req.method !== 'GET').length, 0);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

  test(engine.name() + ' a failed public read keeps the text editable without an automatic retry, then restores the theme on demand', async () => {
    const browser = await engine.launch();
    try {
      const { page, requests, errors } = await openFixture(browser, site, req => {
        if (req.prefetch) return { ok: false, code: 'SITE_TIMEOUT' };
        if (req.path.endsWith('/pages/12')) return { ...base, document: current, preview: null };
        if (req.path.endsWith('/preview')) return { ...base, preview };
      });
      await editor(page).click();
      const frame = page.locator('iframe').contentFrame();
      await frame.locator('p[data-inrcy-ready]').waitFor();
      await page.getByText(words.workspacePreviewHint, { exact: true }).waitFor();
      assert.equal(requests.filter(req => req.path.endsWith('/preview')).length, 0);
      await page.getByRole('button', { name: words.connectionRetry, exact: true }).click();
      await frame.getByText('Thème complet').waitFor();
      assert.equal(requests.filter(req => req.path.endsWith('/preview')).length, 1);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
