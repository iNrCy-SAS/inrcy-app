import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { expect } from '@playwright/test';
import { chromium, webkit, openFixture, site, words } from './wordpress-connection.fixture.mjs';

for (const engine of [chromium, webkit]) {
  test(engine.name() + ' • Site Web uses the actual Studio recharge dialog in place and preserves the WordPress list', {timeout: 60000}, async () => {
    const browser = await engine.launch();
    try {
      const {page, requests, errors} = await openFixture(browser, site, () => undefined,
        {wallet:'studio', remaining:4, limit:2530, generationCost:500, editCost:5, nextEligibleAt:null}, true);
      const trigger = page.getByRole('button',{name:words.studioRecharge,exact:true});
      const dialog = page.getByRole('dialog',{name:words.media_credit_recharge_title});
      const list = page.locator('[data-wordpress-list]');
      await list.waitFor().catch(error=>{throw Error(JSON.stringify(errors),{cause:error});});
      await page.getByText('Accueil',{exact:true}).first().waitFor();
      const initialList = await list.elementHandle();
      const count = suffix => requests.filter(entry => entry.path.endsWith(suffix)).length;
      const listReads = () => requests.filter(entry => entry.path.endsWith('/content')).map(entry => ({
        kind: entry.query.get('kind'), page: entry.query.get('page'), prefetch: entry.prefetch,
      }));
      // Loading Pages also warms Articles once. Recharge must not repeat either read.
      await expect.poll(() => listReads().filter(entry => entry.kind === 'posts').length).toBe(1);
      const initialListReads = listReads();
      assert.deepEqual(initialListReads, [
        {kind:'pages',page:'1',prefetch:false},
        {kind:'posts',page:'1',prefetch:true},
      ]);
      const captures = process.env.INRCY_SITE_RESULT_SCREENSHOTS;
      const shot = async name => {
        if (captures && engine === chromium) await page.screenshot({path:path.join(captures,name+'.png')});
      };
      assert.equal(count('/video-credits'),0);
      await page.evaluate(()=>{for(let n=0;n<4;n++)window.dispatchEvent(new Event('focus'));});
      await trigger.waitFor();
      assert.equal(count('/workspace-path'),1);
      assert.equal(count('/creation-access'),1);
      const personalize = page.getByRole('button',{name:words.personalizeApplicationLabel,exact:true});
      assert.equal(await personalize.count(),1);
      assert.equal(await page.locator('header [data-business-dna-icon]').count(),1);
      await personalize.click();
      await page.getByRole('button',{name:'company',exact:true}).click();
      assert.ok(await initialList.evaluate(element=>element.isConnected));
      assert.deepEqual(listReads(),initialListReads);
      for (const width of [320,390,768,1024,1440]) {
        await page.setViewportSize({width,height:width < 400 ? 844 : 900});
        assert.ok(await personalize.locator('[data-business-dna-icon]').isVisible());
        assert.ok(await trigger.evaluate(b=>b.getBoundingClientRect().right<=innerWidth));
        assert.ok(await page.locator('header[data-dashboard-workspace-header]').evaluate(b=>b.scrollWidth<=b.clientWidth+1), 'Header at '+width);
        if (width === 390 || width === 1440) await shot('wordpress-'+width);
        const reads = count('/creation-access');
        await trigger.click();
        await dialog.waitFor();
        await dialog.locator('article button:enabled').first().waitFor();
        assert.equal(await dialog.locator('article').count(),4);
        assert.equal(page.context().pages().length,1);
        assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1), 'Dialog at '+width);
        if (width === 390 || width === 1440) await shot('recharge-'+width);
        const refreshed=page.waitForResponse(resp=>resp.url().endsWith('/creation-access'));
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
        await refreshed;
        assert.equal(count('/creation-access'),reads+1);
        assert.ok(await initialList.evaluate(el=>el.isConnected));
        assert.deepEqual(listReads(),initialListReads);
      }
      assert.deepEqual(listReads(),initialListReads);
      assert.equal(requests.filter(req=>req.method!=='GET').length,0);
      assert.deepEqual(errors,[]);
    } finally { await browser.close(); }
  });
}
