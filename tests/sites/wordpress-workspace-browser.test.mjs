import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNT, choose, require, ts } from './page-selection.fixture.mjs';

const words = JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'), 'utf8')).siteWorkspace;
const { chromium, webkit } = require('@playwright/test');
const styles = ['SiteConnections','WordPressManagement','SiteEditFeedback'].map(name =>
  fs.readFileSync(choose('app/dashboard/sites/'+name+'.module.css'),'utf8')).join('\n');
const site = { id:'connection', version:1, status:'connected', siteName:'Atelier local', siteUrl:'https://atelier.example',
  connectedAs:'atelier', checkedAt:'2026-12-01T10:00:00Z', capabilities:{readPages:true,editPages:true}, totals:{pages:1,posts:1,media:0} };
const field = value => ({raw:value,rendered:value,rawTruncated:false});
const doc = {id:12,kind:'pages',status:'publish',siteUrl:site.siteUrl,editor:{kind:'classic'},editableFields:['title','excerpt','content'],
  revision:'1'.repeat(64),title:field('Accueil'),excerpt:field(''),content:field('<p>Nos prestations</p>')};
const proposal = {id:'change',version:1,status:'proposed',kind:'pages',contentId:12,changedFields:['title'],before:{title:'Accueil'},
  patch:{title:'Bienvenue'},requiresPublishedConfirmation:true,summary:'Titre d’accueil',createdAt:'2026-12-01T10:00:00Z'};
const bundle = {};
for (const [name, file] of [['react','react.production.js'], ['react/jsx-runtime','react-jsx-runtime.production.js'], ['react-dom','react-dom.production.js'], ['react-dom/client','react-dom-client.production.js'], ['scheduler','scheduler.production.js']]) {
  const pkg = name.split('/')[0];
  bundle[name] = fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')), 'cjs', file), 'utf8');
}
for (const file of ['app/dashboard/sites/WordPressConnectionPanel.tsx','app/dashboard/sites/WordPressManagement.tsx','app/dashboard/sites/SiteEditFeedback.tsx',
  'app/dashboard/sites/siteConnectionClient.ts','app/dashboard/sites/sitePreview.ts','lib/sites/wordpressImprovementCapabilities.ts','lib/inrcyDialog.ts']) {
  bundle[path.parse(file).name] = ts.transpileModule(fs.readFileSync(choose(file),'utf8'),{fileName:file,compilerOptions:{
    jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
}
const code = `const sources=${JSON.stringify(bundle)}, words=${JSON.stringify(words)}, cache={};
function load(key){
  if(key==='next-intl') return {useLocale:()=> 'fr-FR',useTranslations:()=> (k,values={})=>Object.entries(values).reduce((text,[key,value])=>text.replace('{'+key+'}',String(value)),words[k]??k)};
  if(key.endsWith('.css')) return {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};
  if(key.endsWith('HelpModal')) return ()=>null;
  if(key.startsWith('.') || key.startsWith('@/')) key=key.split('/').pop();
  if(cache[key]) return cache[key].exports;
  if(!sources[key]) throw Error('Unexpected dependency '+key);
  const rec=cache[key]={exports:{}};new Function('module','exports','require','process',sources[key])(rec,rec.exports,load,{env:{NODE_ENV:'production'}});return rec.exports;
}
window.dialogs=[];addEventListener('inrcy:dialog-request',event=>dialogs.push(event.detail));
const React=load('react'),root=load('react-dom/client').createRoot(document.querySelector('main'));
window.refreshCount=0; const interaction=()=>{},refresh=()=>{window.refreshCount++};
window.setQuota=aiEdits=>root.render(React.createElement(load('WordPressConnectionPanel').default,{accountId:${JSON.stringify(ACCOUNT)},aiEdits,onAiEditsRefresh:refresh,onInteractionChange:interaction}));
window.setQuota(window.initialQuota);`;

async function openFixture(browser, initial, response, quota = {limit:50,remaining:50,nextEligibleAt:null}) {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const requests = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.href === 'https://app.example/') return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}main{box-sizing:border-box;height:95dvh;padding:12px}'+styles+'</style><main></main>'});
    assert.equal(url.origin,'https://app.example'); assert.equal(req.headers()['x-inrcy-account-id'],ACCOUNT);
    const entry = {method:req.method(),path:url.pathname,query:url.searchParams,body:req.postDataJSON()};
    requests.push(entry);
    const reply = await response(entry, route, requests);
    if (reply === false) return;
    const payload = reply ?? (url.pathname === '/api/sites/wordpress' && req.method() === 'GET'
      ? {ok:true,accountId:ACCOUNT,connection:initial,persistence:{ready:true}}
      : url.pathname.endsWith('/content') ? {ok:true,accountId:ACCOUNT,kind:'pages',page:1,perPage:6,totalPages:1,
        items:[{id:12,title:'Accueil',slug:'accueil',status:'publish',modifiedAt:'2026-12-01T10:00:00Z'}]}
      : url.pathname.endsWith('/pages/12') ? {ok:true,accountId:ACCOUNT,document:doc}
      : url.pathname.endsWith('/proposals') ? {ok:true,accountId:ACCOUNT,change:proposal} : null);
    assert.ok(payload,req.method()+' '+url.pathname);
    return route.fulfill({status:payload.ok?200:payload.code==='SITE_AI_EDITS_EXHAUSTED'?429:409,contentType:'application/json',body:JSON.stringify(payload)});
  });
  await page.goto('https://app.example/'); await page.evaluate(value=>{window.initialQuota=value},quota); await page.addScriptTag({content:code});
  return {page,requests,errors};
}

for (const engine of [chromium,webkit]) test(engine.name()+' connects via a read-only recovery, retries the selected page, and confirms a live WordPress edit only after the actual fields agree', {timeout:60000}, async () => {
  const browser = await engine.launch({headless:true});
  try {
    let connected = null, reads = 0, release, begin;
    const sent = new Promise(resolve=>{begin=resolve;});
    const {page,requests,errors} = await openFixture(browser, null, async (req,route) => {
      if (req.path.endsWith('/wordpress')) {
        if (req.method === 'GET') return {ok:true,accountId:ACCOUNT,connection:connected,persistence:{ready:true}};
        assert.deepEqual(req.body,{siteUrl:site.siteUrl, username:'atelier',applicationPassword:'fixture-only',expectedConnectionId:null,expectedVersion:null});
        connected=site;
        await route.abort(); return false;
      }
      if (req.path.endsWith('/pages/12') && ++reads===1) return {ok:false,code:'SITE_TIMEOUT'};
      if (req.path.endsWith('/apply')) {
        assert.deepEqual(req.body,{connectionId:site.id,connectionVersion:1,version:1,confirmPublished:true});
        await new Promise(resolve=>{release=resolve;begin();});
        return {ok:true,accountId:ACCOUNT,change:{...proposal,status:'applied'},document:{...doc,title:field('Bienvenue')}};
      }
    });
    await page.getByLabel(words.connectUrl).fill(site.siteUrl);
    await page.getByLabel(words.connectUsername).fill('atelier');
    await page.getByLabel(words.connectPassword,{exact:true}).fill('fixture-only');
    await page.getByRole('button',{name:words.connectAction}).click();
    await page.getByText(words.wordpressConnectionRecovery).waitFor();
    assert.equal(await page.getByLabel(words.connectPassword,{exact:true}).inputValue(),'');
    assert.equal(await page.getByRole('button',{name:words.connectAction}).isDisabled(),true);
    await page.getByRole('button',{name:words.connectionRetry}).click();
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.connectionRetry}).click();
    await page.getByRole('button',{name:words.workspaceAi,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Change le titre en « Bienvenue »');
    await page.getByRole('button',{name:words.wordpressApplyRequest}).click();
    await page.waitForFunction(()=>dialogs.length===1);
    assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,0);
    assert.equal(await page.locator('[data-site-edit-status=verified]').count(),0);
    await page.evaluate(()=>dialogs.shift().resolve(true));
    await page.locator('[data-site-edit-status=working]').waitFor();
    await sent;
    assert.equal(await page.locator('[data-site-edit-status=verified]').count(),0);
    release();
    await page.locator('[data-site-edit-status=verified]').waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/wordpress')&&req.method==='POST').length,1);
    assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,1);
    assert.equal(reads,2); assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

test('a cancelled live change stays a proposal and a lost application response opens its recorded history without repeating the write',async()=>{
  const browser=await chromium.launch();
  try {
    const {page,requests,errors}=await openFixture(browser,site,async(req,route)=>{
      if(req.path.endsWith('/apply')) { await route.abort(); return false; }
      if(req.path.endsWith('/history')) return {ok:true,accountId:ACCOUNT,page:1,items:[{...proposal,status:'reconcile_required'}],hasMore:false};
    });
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.workspaceAi,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Raccourcis le titre.');
    await page.getByRole('button',{name:words.wordpressApplyRequest}).click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(false));
    const apply=page.getByRole('button',{name:words.workspaceApply,exact:true});
    assert.equal(await apply.isDisabled(),true);
    assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,0);
    await page.getByLabel(words.workspaceReviewed).check();
    await apply.click(); await page.waitForFunction(()=>dialogs.length===1); await page.evaluate(()=>dialogs.shift().resolve(true));
    const warning=page.getByRole('alert');
    await warning.getByRole('button',{name:words.workspaceHistory}).click();
    await page.getByRole('button',{name:/Titre d’accueil/}).waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,1);
    assert.equal(await page.locator('[data-site-edit-status=verified]').count(),0);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

const failedEdit = {...proposal, version:3, source:'ai', status:'failed', baseRevision:doc.revision, afterRevision:null,
  restoredFromId:null, lastErrorCode:'SITE_NETWORK_UNAVAILABLE'};

test('a saved AI edit that failed before sending can be reviewed and retried once without regenerating or spending a credit', async () => {
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,site,async req => {
      if (req.path.endsWith('/history')) return {ok:true,accountId:ACCOUNT,items:[failedEdit],page:1,hasMore:false};
      if (req.path.endsWith('/changes/change')) return {ok:true,accountId:ACCOUNT,change:failedEdit};
      if (req.path.endsWith('/apply')) return {ok:true,accountId:ACCOUNT,change:{...failedEdit,version:5,status:'applied'},document:{...doc,title:field('Bienvenue')}};
    }, {limit:50,remaining:0,nextEligibleAt:null});
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByLabel(words.workspaceView).selectOption('history');
    await page.getByRole('button',{name:/Titre d’accueil/}).click();
    const apply = page.getByRole('button',{name:words.workspaceApply,exact:true});
    assert.equal(await apply.isDisabled(),true);
    await page.getByLabel(words.workspaceReviewed).check();
    await apply.evaluate(button=>{button.click();button.click();});
    await page.waitForFunction(()=>dialogs.length===1);
    assert.equal(requests.filter(req=>req.method==='POST').length,0);
    assert.equal(await page.locator('[data-site-edit-status=verified]').count(),0);
    await page.evaluate(()=>dialogs.shift().resolve(true));
    await page.locator('[data-site-edit-status=verified]').waitFor();
    const writes = requests.filter(req=>req.method==='POST');
    assert.deepEqual(writes.map(req=>req.path),['/api/sites/wordpress/changes/change/apply']);
    assert.deepEqual(writes[0].body,{connectionId:site.id,connectionVersion:site.version,version:failedEdit.version,confirmPublished:true});
    assert.equal(await page.evaluate(()=>refreshCount),0);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('a deduplicated failed proposal does not run automatically in direct mode or reduce the displayed balance', async () => {
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,site,async req => {
      if (req.path.endsWith('/pages/12')) return {ok:true,accountId:ACCOUNT,document:{...doc,status:'draft'}};
      if (req.path.endsWith('/proposals')) return {ok:true,accountId:ACCOUNT,change:{...failedEdit,requiresPublishedConfirmation:false}};
    });
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.workspaceAi,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Raccourcis le titre.');
    await page.getByRole('button',{name:words.wordpressApplyRequest}).click();
    assert.equal(await page.getByLabel(words.workspaceReviewed).isChecked(),false);
    await page.getByText(words.siteEditsRemaining.replace('{remaining}','50').replace('{total}','50')).waitFor();
    assert.deepEqual(requests.filter(req=>req.method==='POST').map(req=>req.path),['/api/sites/wordpress/proposals']);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('stale, ambiguous, conflicting and restoration history entries never offer a retry', async () => {
  const browser = await chromium.launch();
  try {
    const items = [{baseRevision:'2'.repeat(64)},{status:'applying'},{status:'reconcile_required'},{status:'conflict'},
      {source:'restore',restoredFromId:'prior'},{lastErrorCode:'SITE_RECONCILIATION_REQUIRED'}]
      .map((item,i)=>({...failedEdit,...item,id:'edit-'+i,summary:'Retouche '+i}));
    const {page,requests,errors} = await openFixture(browser,site,async req => {
      if (req.path.endsWith('/history')) return {ok:true,accountId:ACCOUNT,items,page:1,hasMore:false};
      if (req.path.includes('/changes/')) return {ok:true,accountId:ACCOUNT,change:items.find(item=>req.path.endsWith('/'+item.id))};
    });
    await page.getByRole('button',{name:/Accueil/}).click();
    for (const item of items) {
      await page.getByLabel(words.workspaceView).selectOption('history');
      await page.getByRole('button',{name:new RegExp(item.summary)}).click();
      await page.locator('[data-wordpress-management][data-view=review]').waitFor();
      assert.equal(await page.getByRole('button',{name:words.workspaceApply,exact:true}).count(),0);
      assert.equal(await page.getByRole('button',{name:words.workspaceVerify,exact:true}).count(),['applying','reconcile_required'].includes(item.status)?1:0);
    }
    assert.equal(requests.filter(req=>req.method==='POST').length,0);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('exhausted AI edits leave the native WordPress editor and saved proposal actions available', async () => {
  const browser = await chromium.launch();
  try {
    const empty = {limit:50,remaining:0,nextEligibleAt:'2026-12-29T12:00:00Z'};
    const draft = {...doc,status:'draft',siteUrl:'https://remote-content.example/redirect'};
    const saved = {...proposal,requiresPublishedConfirmation:false};
    const {page,requests,errors} = await openFixture(browser,{...site,siteUrl:site.siteUrl+'/atelier/'}, async req => {
      if (req.path.endsWith('/pages/12')) return {ok:true,accountId:ACCOUNT,document:draft};
      if (req.path.endsWith('/history')) return {ok:true,accountId:ACCOUNT,items:[saved],page:1,hasMore:false};
      if (req.path.endsWith('/changes/change')) return {ok:true,accountId:ACCOUNT,change:saved};
      if (req.path.endsWith('/apply')) return {ok:true,accountId:ACCOUNT,change:{...saved,status:'applied'},document:{...draft,title:field('Bienvenue')}};
      if (req.path.endsWith('/restore')) return {ok:true,accountId:ACCOUNT,change:{...saved,id:'restore',status:'applied',restoredFromId:saved.id,patch:saved.before},document:draft};
    }, empty);
    await page.getByRole('button',{name:/Accueil/}).click();
    const link = page.getByRole('link',{name:words.siteEditManual});
    assert.equal(await link.getAttribute('href'),site.siteUrl+'/atelier/wp-admin/post.php?post=12&action=edit');
    assert.match(await link.getAttribute('rel'),/noreferrer/);
    await page.getByText(words.siteEditsRemaining.replace('{remaining}','0').replace('{total}','50')).waitFor();
    await page.getByText(words.siteEditsRecharge.replace('{date}', '29/12/2026')).waitFor();
    assert.equal(await page.getByRole('button',{name:words.workspaceAi,exact:true}).isDisabled(),true);
    assert.equal(await page.locator('option[value=proposal]').isDisabled(),true);
    await page.getByLabel(words.workspaceView).selectOption('history');
    await page.getByRole('button',{name:/Titre d’accueil/}).click();
    await page.getByLabel(words.workspaceReviewed).check();
    await page.getByRole('button',{name:words.workspaceApply,exact:true}).click();
    await page.getByRole('button',{name:words.workspaceRestore,exact:true}).click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(true));
    await page.locator('[data-site-edit-status=verified]').waitFor();
    assert.deepEqual(requests.filter(req=>req.method==='POST').map(req=>req.path.split('/').at(-1)),['apply','restore']);
    assert.equal(await page.evaluate(()=>refreshCount),0);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('the verified unlimited account prepares a WordPress proposal without a countdown or a credit charge', async () => {
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,site,async()=>undefined,
      {unlimited:true,limit:50,remaining:0,nextEligibleAt:'2030-01-30T10:00:00Z'});
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByText(words.siteCreditsUnlimited,{exact:true}).waitFor();
    await page.getByRole('button',{name:words.workspaceAi,exact:true}).click();
    assert.equal(await page.getByText(words.siteEditCreditCost,{exact:true}).count(),0);
    assert.doesNotMatch(await page.locator('main').innerText(),/0\/50|2030/);
    await page.getByLabel(words.workspaceInstruction).fill('Préciser le titre.');
    await page.getByRole('button',{name:words.workspaceGenerate}).click();
    await page.getByLabel(words.workspaceReviewed).waitFor();
    await page.getByText(words.siteCreditsUnlimited,{exact:true}).waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/proposals')).length,1);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('a concurrent last edit returning 429 immediately locks both AI submit buttons and refreshes the account balance', async () => {
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,site,async req => req.path.endsWith('/proposals')
      ? {ok:false,code:'SITE_AI_EDITS_EXHAUSTED'} : undefined,{limit:50,remaining:1,nextEligibleAt:null});
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.workspaceAi,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Préciser le titre.');
    await page.getByRole('button',{name:words.workspaceGenerate}).click();
    await page.getByRole('alert').getByText(words.siteEditsExhausted).waitFor();
    assert.equal(await page.getByRole('button',{name:words.workspaceGenerate}).isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:words.wordpressApplyRequest}).isDisabled(),true);
    assert.equal(await page.evaluate(()=>refreshCount),1);
    await page.getByRole('link',{name:words.siteEditManual}).waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/proposals')).length,1);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('a connection needing attention opens its connection settings before querying private content', async () => {
  const browser=await chromium.launch();
  try {
    const {page,requests}=await openFixture(browser,{...site,status:'needs_attention',lastErrorCode:'SITE_AUTH_FAILED'},async()=>{});
    await page.getByRole('button',{name:words.connectionRetest}).waitFor();
    assert.equal(await page.getByRole('button',{name:words.workspaceContent}).isDisabled(),true);
    assert.equal(requests.length,1);
  } finally {await browser.close();}
});

test('a draft can be edited directly but a differing readback never gets a verified badge',async()=>{
  const browser=await chromium.launch();
  try {
    const draft={...doc,status:'draft'};
    const {page,requests}=await openFixture(browser,site,async req=>{
      if(req.path.endsWith('/pages/12')) return {ok:true,accountId:ACCOUNT,document:draft};
      if(req.path.endsWith('/proposals')) return {ok:true,accountId:ACCOUNT,change:{...proposal,requiresPublishedConfirmation:false}};
      if(req.path.endsWith('/apply')) return {ok:true,accountId:ACCOUNT,change:{...proposal,status:'applied'},document:draft};
    });
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.workspaceAi,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Change le titre en « Bienvenue »');
    await page.getByRole('button',{name:words.wordpressApplyRequest}).click();
    await page.getByRole('alert').getByRole('button',{name:words.workspaceHistory}).waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,1);
    assert.equal(await page.evaluate(()=>dialogs.length),0);
    assert.equal(await page.locator('[data-site-edit-status=verified]').count(),0);
  } finally {await browser.close();}
});

test('AI availability reflects protected editors and editable source length before any proposal request', async () => {
  const cases = [
    {editor:'classic', status:'draft', fields:['title','excerpt','content'], excerpt:4000, content:12000, expected:['title','excerpt','content']},
    {editor:'classic', fields:['title','excerpt','content'], excerpt:4001, content:12001, expected:['title']},
    {editor:'elementor', fields:['title','excerpt'], excerpt:120, content:240, expected:['title','excerpt']},
    {editor:'unknown', fields:['excerpt'], excerpt:4001, content:240, expected:[]},
    {editor:'gutenberg', fields:['content'], excerpt:0, content:12001, expected:[]},
  ];
  const browser = await chromium.launch();
  try {
    for (const example of cases) {
      const current = {...doc, editor:{kind:example.editor}, status:example.status || 'publish',
        editableFields:example.fields, excerpt:field('x'.repeat(example.excerpt)), content:field('a'.repeat(example.content))};
      const {page,requests,errors} = await openFixture(browser,site,async req => req.path.endsWith('/pages/12')
        ? {ok:true,accountId:ACCOUNT,document:current} : undefined);
      try {
        await page.getByRole('button',{name:/Accueil/}).click();
        const fields = new Intl.ListFormat('fr-FR').format(example.expected.map(key => words['workspaceField_'+key]));
        const expected = fields ? words.wordpressAvailableFields.replace('{fields}',fields) : words.wordpressNoFields;
        const hint = page.locator('#wordpress-capabilities');
        await hint.waitFor();
        assert.ok((await hint.innerText()).includes(expected),example.editor+' '+expected);
        assert.ok((await hint.innerText()).includes(words.wordpressFieldLimits));
        assert.equal((await hint.innerText()).includes(words.wordpressProtectedBody),['unknown','elementor'].includes(example.editor));
        const open = page.getByRole('button',{name:words.workspaceAi,exact:true});
        assert.equal(await open.isDisabled(),!fields);
        assert.equal(await page.locator('option[value="proposal"]').isDisabled(),!fields);
        if (fields) {
          await open.click();
          const instruction = page.getByLabel(words.workspaceInstruction);
          assert.equal(await instruction.getAttribute('maxlength'),'2000');
          assert.ok((await instruction.getAttribute('aria-describedby')).includes('wordpress-capabilities'));
          await page.getByText(current.status === 'draft' ? words.wordpressDraftFlow : words.wordpressConfirmedFlow).waitFor();
          assert.equal(await page.getByText(words.wordpressGutenbergAlign).count(),0);
        }
        assert.equal(requests.filter(req => req.method !== 'GET').length,0);
        assert.deepEqual(errors,[]);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
});

test('preparing a Gutenberg alignment previews left, centre and right in the real sandbox without applying the proposal', async () => {
  const command = 'Centre le titre « Nos services »';
  const heading = direction => '<!-- wp:heading {"textAlign":"'+direction+'"} --><h2 class="wp-block-heading has-text-align-'+direction+'">Nos services</h2><!-- /wp:heading -->';
  const sibling = '<!-- wp:paragraph {"align":"left"} --><p class="has-text-align-left">Notre équipe</p><!-- /wp:paragraph -->';
  const before = heading('right') + sibling, after = heading('center') + sibling;
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,site,async req => {
      if (req.path.endsWith('/pages/12')) return {ok:true,accountId:ACCOUNT,document:{...doc,editor:{kind:'gutenberg'},content:field(before)}};
      if (req.path.endsWith('/proposals')) {
        assert.equal(req.body.instruction,command);
        return {ok:true,accountId:ACCOUNT,change:{...proposal,changedFields:['content'],before:{content:before},patch:{content:after}}};
      }
    });
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.workspaceAi,exact:true}).click();
    await page.getByText(words.wordpressGutenbergAlign,{exact:false}).waitFor();
    await page.getByLabel(words.workspaceInstruction).fill(command);
    await page.getByRole('button',{name:words.workspaceGenerate}).click();
    const alignments = async (label,direction) => {
      const iframe = page.locator('iframe[title="'+label+'"]');
      await iframe.waitFor();
      assert.equal(await iframe.getAttribute('sandbox'),'');
      const target = iframe.contentFrame().locator('h2.has-text-align-'+direction);
      await target.waitFor();
      assert.equal(await target.evaluate(node => getComputedStyle(node).textAlign),direction);
      assert.equal(await iframe.contentFrame().locator('p').evaluate(node => getComputedStyle(node).textAlign),'left');
    };
    await alignments(words.workspacePreviewAfter,'center');
    await page.getByRole('button',{name:words.workspaceBefore,exact:true}).click();
    await alignments(words.workspacePreviewBefore,'right');
    await page.getByRole('button',{name:words.workspaceAfter,exact:true}).click();
    await alignments(words.workspacePreviewAfter,'center');
    assert.equal(requests.filter(req=>req.path.endsWith('/proposals')).length,1);
    assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,0);
    assert.equal(await page.evaluate(()=>dialogs.length),0);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
