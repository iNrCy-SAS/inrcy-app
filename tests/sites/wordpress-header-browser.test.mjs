import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { modules } from './page-selection.fixture.mjs';
import { ACCOUNT, chromium, webkit, words, site, doc, field, proposal as titleProposal, openFixture } from './wordpress-connection.fixture.mjs';

const load = modules();
const title = 'Des intérieurs à votre mesure';
const intro = 'Notre atelier réunit architectes et menuisiers pour imaginer des espaces de vie en bois massif et en pierre naturelle.';
const body = '<p>'+intro+'</p><h2>Nos réalisations</h2><p>Du dessin à la pose, nous suivons chaque étape de votre projet.</p>';
const pageDoc = {...doc,url:site.siteUrl+'/',title:field(title),content:field(body),
  metadata:{seo:{source:'unavailable',title:null,description:null,canonicalUrl:null,robotsIndex:null}}};
// A long public title built from the editable WordPress title and a site suffix.
// An unrelated theme title correctly offers only the Google snippet editor.
const theme = `<!doctype html><html lang="fr"><head><title>${title} — Atelier Lorme, architecture intérieure et menuiserie</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#25332c;background:#fbf9f2;font:16px/1.6 Arial,sans-serif}
header{margin:auto;padding:17px 6%;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #d5d7cf}
header b{font:29px Georgia,serif;letter-spacing:-1.3px}nav{word-spacing:28px;font-size:13px}
section{display:grid;grid-template-columns:1.2fr 1fr;gap:6%;padding:50px 6%;align-items:center}h1{font:normal clamp(40px,6vw,82px)/.98 Georgia,serif;letter-spacing:-.05em;margin:28px auto}
h2{font:normal 37px Georgia,serif;margin:0}small{font-size:11px;letter-spacing:3px}p{max-width:500px;font-size:17px;color:#425447}
a{display:inline-block;background:#223c32;border-radius:32px;padding:13px 22px;color:white;font-size:14px;margin-top:12px}
aside{background:#d7b998;overflow:hidden;height:380px;position:relative;border-radius:200px 200px 0 0}
aside:before,aside:after{content:'';position:absolute;inset:30px 11% -4px 17%;border-radius:300px 300px 0 0;background:linear-gradient(130deg,#6e503d,#ddb08a 65%);box-shadow:0 0 0 38px #ebceb0}
aside:after{inset:90px 22% 0 30%;background:repeating-linear-gradient(90deg,#5b391c90 0px,transparent 4px 10px),linear-gradient(130deg,#704b31,#b68152 72%,#68462e);box-shadow:0 0 0 22px #ecd1b6,4px 2px 20px 24px #47322444}
footer{padding:32px 6%;background:#e2e8de}@media(max-width:620px){section{display:block;padding-block:30px}nav,aside{display:none}}
</style></head><body><header><b>Atelier Lorme</b><nav>Accueil Réalisations Atelier Contact</nav></header>
<main><section><div><small>MENUISERIE & AGENCEMENT</small><h1>${title}</h1><p>${intro}</p><a href="/contact">Parler de mon projet →</a></div><aside></aside></section>
<footer><h2>Nos réalisations</h2><p>Du dessin à la pose, nous suivons chaque étape de votre projet.</p></footer></main></body></html>`;
const preview = {...load('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview(theme,pageDoc.url,{editableHtml:body,title}),
  revision:doc.revision,scriptsDisabled:true};
const audit = load('lib/sites/wordpressSeo.ts').auditWordPressSeo(pageDoc,preview.metadata);
const items = [[title,'accueil'],['Nos réalisations','realisations'],['L’atelier et ses artisans','atelier'],['Menuiserie sur mesure','menuiserie'],['Une approche locale','engagements'],['Parler de votre projet','contact'],['Questions fréquentes','faq'],['Mentions légales','mentions-legales']].map(([title,slug],index)=>({
  id:12+index,title,slug,modifiedAt:'2026-12-0'+(9-index)+'T10:00:00Z',status:index===6?'draft':'publish'
}));
const reply = ({path,query}) => {
  const base = {ok:true,accountId:ACCOUNT};
  if(path.endsWith('/content'))return {...base,kind:'pages',page:1,perPage:Number(query.get('perPage')),totalPages:1,total:items.length,items};
  if(path.endsWith('/pages/12'))return {...base,document:pageDoc};
  if(path.endsWith('/preview'))return {...base,preview};
  if(path.endsWith('/audit'))return {...base,audit};
  if(path.endsWith('/proposals'))return {...base,change:{...titleProposal,before:{title}}};
};

for (const engine of [chromium, webkit]) test(engine.name() + ' keeps the reset label inside its own header button, with and without recharge', async () => {
  const browser = await engine.launch({headless:true});
  try {
    for (const unlimited of [true, false]) {
      const {page,errors} = await openFixture(browser, {...site,siteName:'Atelier Lorme'}, reply,
        {wallet:'studio',remaining:207,limit:500,unlimited,nextEligibleAt:null}, true);
      const header = page.locator('header[data-dashboard-workspace-header]');
      const reset = header.locator('[data-reset-site-path]');
      await header.locator('[data-wp-rail]').waitFor({state:'attached'});
      await reset.waitFor();
      assert.equal(await reset.getAttribute('aria-label'), words.sitePathReset);
      assert.equal(await reset.locator('span').textContent(), words.sitePathReset);
      if (!unlimited) await header.locator('button[data-media-kind]').waitFor();
      assert.equal(await header.locator('button[data-media-kind]').count(), unlimited ? 0 : 1);
      for (const width of [320,390,520,1024,1199,1200,1440,1707,1920,390]) {
        await page.setViewportSize({width,height:900});
        const layout = await header.evaluate(el => {
          const buttons = [...el.querySelectorAll(':scope > nav > button')];
          const reset = el.querySelector('button[data-reset-site-path]');
          const label = reset.querySelector('span').getBoundingClientRect();
          const icon = reset.querySelector('svg').getBoundingClientRect();
          const dna = el.querySelector('[data-business-dna-icon]').closest('button');
          const box = reset.getBoundingClientRect(), header = el.getBoundingClientRect();
          const inside = child => child.left >= box.left - 1 && child.right <= box.right + 1
            && child.top >= box.top - 1 && child.bottom <= box.bottom + 1;
          const clickable = buttons.every((button, index) => {
            const rect = button.getBoundingClientRect();
            return rect.width >= 28 && rect.height >= 30 && rect.left >= header.left && rect.right <= header.right
              && rect.top >= header.top && rect.bottom <= header.bottom && button.scrollWidth <= button.clientWidth + 1
              && (!index || buttons[index - 1].getBoundingClientRect().right + 3 <= rect.left)
              && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          });
          return {
            clickable, overflow:el.scrollWidth - el.clientWidth, gap:dna.getBoundingClientRect().left - box.right,
            iconInside:inside(icon) && icon.width >= 18, labelled:label.width > 0,
            labelInside:!label.width || inside(label) && icon.right + 3 <= label.left,
          };
        });
        const context = JSON.stringify({width,unlimited,...layout});
        assert.ok(layout.clickable && layout.overflow <= 1 && layout.gap >= 3, context);
        assert.ok(layout.iconInside && layout.labelInside, context);
        assert.equal(layout.labelled, width >= 1200, context);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('WordPress full dashboard uses one compact header, a direct disconnect and no analytics integration', {timeout:60000}, async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    const {page,errors,requests}=await openFixture(browser,{...site,siteName:'Atelier Lorme'},reply,undefined,true);
    const shot=async label=>{if(process.env.INRCY_SITE_RESULT_SCREENSHOTS)await page.screenshot({path:path.join(process.env.INRCY_SITE_RESULT_SCREENSHOTS,label+'.png')});};
    const shell=page.locator('header[data-dashboard-workspace-header]');
    await shell.locator('[data-wp-rail]').waitFor().catch(e=>{throw Error(JSON.stringify(errors),{cause:e});});
    await page.getByText(title,{exact:true}).waitFor();
    assert.equal(await shell.getByRole('button',{name:words.wpDisconnect}).count(),1);
    assert.equal(await shell.locator('[data-reset-site-path]').count(),1);
    assert.equal(await shell.locator('[data-dashboard-assistant-trigger]').count(),1);
    assert.equal(await shell.getByText(/Google|Aide Site Web/i).count(),0);
    for(const width of [320,390,800,860,940,1024,1440]){
      await page.setViewportSize({width,height:900});
      const {height,overflow}=await shell.evaluate(el=>({height:el.clientHeight,overflow:el.scrollWidth-el.clientWidth}));
      if(width===390||width===1440) await shot(width===390?'mobile':'pages');
      assert.ok(height<=(width<=930?128:74) && overflow<=1,JSON.stringify({height,overflow,width}));
    }
    await page.getByRole('button',{name:words.wpEdit,exact:true}).first().click();
    const frame=page.locator('iframe').contentFrame();
    await frame.locator('[data-inrcy-ready]').first().waitFor();
    assert.equal(await page.locator('[data-wordpress-list]').count(),0);
    await frame.locator('p').first().click();
    await frame.locator('p[contenteditable="plaintext-only"][data-inrcy-selected]').first().waitFor();
    await shot('edition');
    await page.getByRole('button',{name:words.wpFull}).click();
    assert.equal(await shell.isVisible(),false);
    await page.keyboard.press('Escape');
    await shell.waitFor();
    await page.getByRole('button',{name:words.workspaceAudit}).click();
    await page.locator('[data-wordpress-findings]').waitFor();
    const focus = page.getByRole('textbox',{name:'Expression cible'});
    await focus.fill('agencement');
    await page.getByRole('button',{name:/Préparer avec l’IA.*Début du contenu/}).waitFor();
    await focus.fill('menuisiers');
    await shot('seo');
    await page.getByRole('button',{name:words.wpEdit,exact:true}).click();
    await frame.locator('[data-inrcy-ready]').first().waitFor();
    await page.getByRole('button',{name:'Design',exact:true}).click();
    await page.locator('iframe[data-preview-zoom]').waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/preview')).length,1,'edit and design share the same verified public snapshot');
    await page.getByRole('button',{name:words.workspaceAudit}).click();
    await focus.waitFor();
    assert.equal(await focus.inputValue(),'menuisiers');
    const titleCheck=audit.findings.find(finding=>finding.code==='SEO_TITLE');
    assert.equal(titleCheck.status,'warning');
    assert.equal(titleCheck.action.automatic,true);
    await page.getByRole('button',{name:'Proposer un titre WordPress'}).click();
    await page.getByLabel(words.workspaceReviewed).waitFor();
    const proposal = requests.find(r=>r.path.endsWith('/proposals'));
    assert.match(proposal.body.instruction,/^\[SEO:title\][\s\S]*"menuisiers"/);
    assert.equal(proposal.body.objective,'seo');
    assert.equal(await page.locator('iframe').last().contentFrame().locator('[data-inrcy-change=after]').textContent(),'Bienvenue');
    assert.equal(requests.some(r=>r.path.includes('google')),false);
    assert.deepEqual(errors,[]);
    const setup=await openFixture(browser,null,reply,undefined,true);
    await setup.page.setViewportSize({width:1440,height:900});
    await setup.page.getByRole('button',{name:words.wpConnect}).waitFor();
    assert.equal(await setup.page.locator('[data-wp-rail]').count(),0);
    if(process.env.INRCY_SITE_RESULT_SCREENSHOTS)await setup.page.screenshot({path:path.join(process.env.INRCY_SITE_RESULT_SCREENSHOTS,'connexion.png')});
    assert.deepEqual(setup.errors,[]);
  } finally {await browser.close();}
});
