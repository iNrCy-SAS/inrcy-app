import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT, chromium, webkit, words, site, doc, field, proposal, openFixture } from './wordpress-connection.fixture.mjs';
import { modules } from './page-selection.fixture.mjs';

const audit = {score:63,contentRevision:doc.revision,coverage:{known:9,total:12},
  findings:['TITLE','DESCRIPTION','H1','HEADING_ORDER','LINK_TARGET','IMAGE_ALT','LINK_TEXT','WORD_COUNT','CANONICAL','INDEXABILITY','CONTENT_COMPLETE','EDITOR_SUPPORT']
    .map((code,index)=>({code:'SEO_'+code,status:['warning','fail','pass','unknown'][index%4]}))};
const library = {ok:true,accountId:ACCOUNT,kind:'pages',page:1,perPage:10,totalPages:2,nextPage:2,
  items:Array.from({length:10},(_,i)=>({id:12+i,title:i?'Page '+i:'Accueil',slug:'page-'+i,status:'publish',modifiedAt:'2026-12-01'}))};

test('WordPress SEO remains readable and checks the opening without Intl.Segmenter',async()=>{
  const browser=await chromium.launch();
  try{
    const body='<p>'+('Électricité '.repeat(81))+'climatisation</p>';
    const document={...doc,content:field(body)};
    const c=modules()('app/dashboard/sites/wordPressSeoCopy.ts').wordPressSeoCopy('fr-FR');
    const {page,requests,errors}=await openFixture(browser,site,req=>{
      if(req.path.endsWith('/pages/12'))return{ok:true,accountId:ACCOUNT,document};
      if(req.path.endsWith('/audit'))return{ok:true,accountId:ACCOUNT,audit,document};
    });
    await page.evaluate(()=>{
      Object.defineProperty(Intl,'Segmenter',{configurable:true,value:undefined});
      Object.defineProperty(AbortSignal,'any',{configurable:true,value:undefined});
      Object.defineProperty(AbortSignal,'timeout',{configurable:true,value:undefined});
    });
    await page.getByRole('button',{name:words.wpOptimize,exact:true}).click();
    const focus=page.getByRole('textbox',{name:c.focus,exact:true});
    await focus.fill('climatisation');
    const opening=page.locator('li').filter({has:page.getByText(c.opening,{exact:true})}).locator('[data-found]');
    assert.equal(await opening.getAttribute('data-found'),'false','target beyond the opening remains outside the first80words');
    await focus.fill('Électricité');
    assert.equal(await opening.getAttribute('data-found'),'true');
    assert.equal(await page.evaluate(()=>typeof Intl.Segmenter),'undefined');
    assert.equal(requests.filter(req=>req.method!=='GET').length,0);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('returning to WordPress reuses scoped read-only snapshots and verifies documents before a write',async()=>{
  const browser=await chromium.launch();
  try {
    let viewer='Alice',version=1;
    const {page,requests,errors}=await openFixture(browser,site,req=>{
      if(req.path.endsWith('/wordpress'))return {ok:true,accountId:ACCOUNT,persistence:{ready:true},connection:{...site,version}};
      if(req.path.endsWith('/content'))return {...library,items:[{...library.items[0],title:viewer}]};
      if(req.path.endsWith('/pages/12'))return {ok:true,accountId:ACCOUNT,document:{...doc,title:field(viewer)}};
    });
    const count=path=>requests.filter(req=>!req.prefetch&&req.path.endsWith(path)).length;
    const action=name=>page.getByRole('button',{name,exact:true});
    const title=name=>page.getByRole('article',{name,exact:true});
    await title('Alice').waitFor();
    await page.evaluate(()=>window.setQuota({...window.initialQuota,remaining:38}));
    await page.getByText(words.siteEditsRemaining.replace('{remaining}','38').replace('{total}','50')).waitFor();
    for(let i=0;i<2;++i){
      await title('Alice').getByRole('button',{name:words.wpEdit,exact:true}).click();
      await action(words.wordpressEditContent).waitFor();
      await action(words.workspaceBack).click();
      await title('Alice').waitFor();
    }
    assert.equal(await action(words.wordpressAccessTitle).count(),0);
    await page.evaluate(()=>window.reopenSite());
    await title('Alice').waitFor();
    assert.equal(count('/content'),1);
    assert.equal(count('/pages/12'),2);
    viewer='Bob';
    await page.evaluate(()=>window.setQuota(window.initialQuota,'another-viewer'));
    await title('Bob').waitFor();
    assert.equal(count('/content'),2);
    version=2;viewer='Alice, nouveau site';
    await page.evaluate(()=>window.setQuota(window.initialQuota));
    await title(viewer).waitFor();
    assert.equal(count('/content'),3);
    await page.clock.setFixedTime(new Date(Date.now()+60_000));
    assert.equal(await action(words.wordpressAccessTitle).count(),0);
    // The expired snapshot can stay visible while the new list is in flight.
    // Wait for content unique to the response before counting requests.
    viewer='Alice, titre actualisé';
    await page.evaluate(()=>window.reopenSite());
    await title(viewer).waitFor();
    assert.equal(count('/content'),4,'expired list is refreshed');
    await Promise.all([page.waitForResponse(response=>response.url().includes('/content?')), action(words.wordpressSearch).click()]);
    assert.equal(count('/content'),5,'explicit refresh bypasses cache');
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('a failed detail read invalidates cached rows and a mismatched document is never editable',async()=>{
  const browser=await chromium.launch();
  try {
    let reads=0;
    const {page,requests,errors}=await openFixture(browser,site,req=>{
      if(req.path.endsWith('/pages/12'))return !req.prefetch&&++reads===1 ? {ok:false,code:'SITE_AUTH_FAILED'} : {ok:true,accountId:ACCOUNT,document:{...doc,id:13}};
    });
    for (const message of [words.connectionErrorAuth,words.connectionErrorUnavailable]) {
      await page.getByRole('button',{name:/Accueil/}).click();
      await page.getByRole('alert').getByText(message).waitFor();
      assert.equal(await page.locator('iframe').count(),0);
      await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
      await page.getByRole('button',{name:/Accueil/}).waitFor();
    }
    assert.equal(requests.filter(req=>!req.prefetch&&req.path.endsWith('/content')).length,3);
    assert.equal(requests.filter(req=>req.method!=='GET').length,0);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

for (const engine of [chromium,webkit]) test(engine.name()+' keeps the page library and SEO audit scrollable independently, then waits for review before publishing', async()=>{
  const browser=await engine.launch();
  try {
    const seoChange={...proposal,changedFields:['title','excerpt'],before:{...proposal.before,excerpt:''},patch:{...proposal.patch,excerpt:'Nos prestations'}};
    const {page,requests,errors}=await openFixture(browser,site,async req=>{
      if(req.path.endsWith('/content'))return library;
      if(req.path.endsWith('/audit'))return {ok:true,accountId:ACCOUNT,audit};
      if(req.path.endsWith('/proposals'))return {ok:true,accountId:ACCOUNT,change:seoChange};
      if(req.path.endsWith('/apply'))return {ok:true,accountId:ACCOUNT,change:{...seoChange,status:'applied'},
        document:{...doc,title:field('Bienvenue'),excerpt:field('Nos prestations')}};
    });
    await page.setViewportSize({width:1280,height:720});
    const action=name=>page.getByRole('button',{name,exact:true});
    await page.getByRole('button',{name:/Accueil/}).waitFor();
    assert.equal(await page.locator('[data-wordpress-list]').evaluate(node=>{node.scrollTop=node.scrollHeight;return node.scrollTop>0&&node.scrollWidth<=node.clientWidth;}),true);
    await page.getByRole('button',{name:/Accueil/}).click();
    await action(words.workspaceAudit).click();
    const optimize=action(words.wordpressImproveSeo);
    await optimize.waitFor();
    await page.getByText(words.wordpressSeoHint,{exact:false}).first().waitFor();
    assert.equal(requests.filter(req=>req.method==='POST').length,0);
    assert.equal(await page.locator('[data-wordpress-list]').count(),0,'detail replaces the library');
    for (const selector of ['[data-wordpress-findings]']) {
      assert.equal(await page.locator(selector).evaluate(node=>{
        node.scrollTop=node.scrollHeight;
        return node.scrollTop>0 && node.scrollWidth<=node.clientWidth;
      }),true,selector);
    }
    const workspace=page.locator('[data-wordpress-management]');
    assert.equal(await workspace.evaluate(node=>node.scrollHeight<=node.clientHeight&&node.scrollWidth<=node.clientWidth),true);
    await optimize.evaluate(button=>{button.click();button.click();});
    const publish=action(words.wordpressPublish);
    assert.equal(await publish.isDisabled(),true);
    assert.equal(await page.evaluate(()=>dialogs.length),0);
    const writes=requests.filter(req=>req.method==='POST');
    assert.equal(writes.length,1);
    assert.equal(writes[0].path,'/api/sites/wordpress/proposals');
    assert.deepEqual(writes[0].body,{connectionId:site.id,connectionVersion:site.version,kind:doc.kind,contentId:doc.id,revision:doc.revision,
      instruction:words.wordpressSeoInstruction+' SEO_TITLE SEO_DESCRIPTION SEO_LINK_TARGET SEO_IMAGE_ALT SEO_CANONICAL SEO_INDEXABILITY',locale:'fr-FR',mode:'ai',objective:'seo'});
    await page.getByText(words.siteEditsRemaining.replace('{remaining}','49').replace('{total}','50')).waitFor();
    assert.equal(await page.locator('iframe:visible').count(),2);
    const fields=page.getByRole('group',{name:words.workspaceField});
    assert.equal(await fields.getByRole('button').count(),2);
    await fields.getByRole('button',{name:words.workspaceField_excerpt}).click();
    await page.locator('iframe[title="'+words.workspacePreviewAfter+'"]').contentFrame().getByText('Nos prestations').waitFor();
    await page.setViewportSize({width:390,height:844});
    await action(words.workspaceBefore).click();
    assert.equal(await page.locator('iframe:visible').count(),1);
    await action(words.workspaceAfter).click();
    await page.getByLabel(words.workspaceReviewed).check();
    await publish.click();
    await page.waitForFunction(()=>dialogs.length===1);
    assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,0);
    await page.evaluate(()=>dialogs.shift().resolve(true));
    await page.locator('[data-site-edit-status=verified]').waitFor();
    assert.deepEqual(requests.filter(req=>req.method==='POST').map(req=>req.path.split('/').at(-1)),['proposals','apply']);
    assert.equal(await page.evaluate(()=>refreshCount),1);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('a stale audit or exhausted balance leaves the analysis readable and prevents a paid proposal',async()=>{
  const browser=await chromium.launch();
  try {
    for(const stale of [true,false]){
      const {page,requests}=await openFixture(browser,site,async req=>req.path.endsWith('/audit')
        ?{ok:true,accountId:ACCOUNT,audit:{...audit,contentRevision:stale?'0'.repeat(64):doc.revision}}:undefined,
        {limit:50,remaining:stale?1:0,nextEligibleAt:null});
      await page.getByRole('button',{name:/Accueil/}).click();
      await page.getByRole('button',{name:words.workspaceAudit}).click();
      assert.equal(await page.getByRole('button',{name:words.wordpressImproveSeo}).isDisabled(),true);
      await page.getByRole('button',{name:/^Tous les contrôles/}).click();
      assert.equal(await page.locator('[data-wordpress-findings] article').count(),audit.findings.length);
      if(stale)await page.getByText(words.workspaceErrorChanged).waitFor();
      assert.equal(requests.filter(req=>req.method==='POST').length,0);
      await page.close();
    }
  }finally{await browser.close();}
});

test('the WordPress library searches the selected content type on submit and protects an unsent instruction',async()=>{
  const browser=await chromium.launch();
  try {
    const {page,requests,errors}=await openFixture(browser,site,async req=>{
      if(!req.path.endsWith('/content'))return;
      const kind=req.query.get('kind');
      return {...library,kind,items:kind==='pages'?library.items:[{...library.items[0],title:req.query.has('search')?'Été & jardin':'Article'}]};
    });
    await page.setViewportSize({width:1280,height:720});
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.wordpressEditContent}).click();
    const instruction=page.getByLabel(words.workspaceInstruction);
    await instruction.fill('Raccourcis le titre.');
    await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(false));
    assert.equal(await instruction.inputValue(),'Raccourcis le titre.');
    await instruction.clear();
    await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
    await page.getByRole('button',{name:words.workspace_posts,exact:true}).click();
    await page.getByRole('button',{name:/Article .*page-0/}).waitFor();
    const search=page.getByRole('searchbox',{name:words.wordpressSearch});
    assert.equal(await search.getAttribute('maxlength'),'100');
    await search.fill(' Été & jardin ');
    assert.equal(requests.filter(req=>req.query.has('search')).length,0);
    await search.press('Enter');
    await page.getByRole('button',{name:/Été & jardin/}).waitFor();
    const query=requests.findLast(req=>!req.prefetch&&req.path.endsWith('/content')).query;
    assert.equal(query.get('search'),'Été & jardin');assert.equal(query.get('kind'),'posts');assert.equal(query.get('page'),'1');
    await page.getByRole('button',{name:words.wordpressClearSearch}).click();
    await page.getByRole('button',{name:/Article .*page-0/}).waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/content')&&req.query.get('kind')==='posts'&&!req.query.has('search')).length,1,
      'clearing search reuses the unfiltered posts without another read');
    assert.equal(requests.filter(req=>req.method==='POST').length,0);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

for (const engine of [chromium,webkit]) test(engine.name()+' connects via a read-only recovery, retries the selected page, and confirms a live WordPress edit only after the actual fields agree', {timeout:60000}, async () => {
  const browser = await engine.launch({headless:true});
  try {
    let connected = null, reads = 0, release, begin;
    const sent = new Promise(resolve=>{begin=resolve;});
    const {page,requests,errors} = await openFixture(browser, null, async (req,route) => {
      if (req.path.endsWith('/wordpress')) {
        if (req.method === 'GET') return {ok:true,accountId:ACCOUNT,connection:connected,persistence:{ready:true}};
        assert.deepEqual(req.body,{siteUrl:site.siteUrl, username:'atelier',applicationPassword:'A1B2 C3D4 E5F6 G7H8 I9J0 K1L2',expectedConnectionId:null,expectedVersion:null});
        connected=site;
        await route.abort(); return false;
      }
      if (req.path.endsWith('/pages/12') && !req.prefetch && ++reads===1) return {ok:false,code:'SITE_TIMEOUT'};
      if (req.path.endsWith('/apply')) {
        assert.deepEqual(req.body,{connectionId:site.id,connectionVersion:1,version:1,confirmPublished:true});
        await new Promise(resolve=>{release=resolve;begin();});
        return {ok:true,accountId:ACCOUNT,change:{...proposal,status:'applied'},document:{...doc,title:field('Bienvenue')}};
      }
    });
    await page.getByLabel(words.connectUrl).fill(site.siteUrl);
    await page.getByLabel(words.connectUsername).fill('atelier');
    await page.getByLabel(words.connectPassword,{exact:true}).fill('A1B2 C3D4 E5F6 G7H8 I9J0 K1L2');
    await page.getByRole('button',{name:words.wpConnect}).click();
    await page.getByText(words.wordpressConnectionRecovery).waitFor();
    assert.equal(await page.getByLabel(words.connectPassword,{exact:true}).inputValue(),'');
    assert.equal(await page.getByRole('button',{name:words.wpConnect}).isDisabled(),true);
    await page.getByRole('button',{name:words.connectionRetry}).click();
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.connectionRetry}).click();
    await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Change le titre en « Bienvenue »');
    await page.getByRole('button',{name:words.workspaceGenerate}).click();
    const publish = page.getByRole('button',{name:words.wordpressPublish,exact:true});
    assert.equal(await publish.isDisabled(),true);
    assert.equal(await page.evaluate(()=>dialogs.length),0);
    await page.getByLabel(words.workspaceReviewed).check();
    await publish.click();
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
    await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Raccourcis le titre.');
    await page.getByRole('button',{name:words.workspaceGenerate}).click();
    const publish = page.getByRole('button',{name:words.wordpressPublish,exact:true});
    assert.equal(await publish.isDisabled(),true);
    assert.equal(await page.evaluate(()=>dialogs.length),0);
    await page.getByLabel(words.workspaceReviewed).check();
    await publish.click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(false));
    // The disabled button alone also matches the pending dialog. Wait for the cancelled review to reset.
    await page.getByLabel(words.workspaceReviewed).and(page.locator("input:enabled:not(:checked)")).waitFor();
    const apply=page.getByRole('button',{name:words.wordpressPublish,exact:true});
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
    await page.getByRole('button',{name:words.workspaceHistory,exact:true}).click();
    await page.getByRole('button',{name:/Titre d’accueil/}).click();
    const apply = page.getByRole('button',{name:words.wordpressPublish,exact:true});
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

test('a deduplicated failed proposal does not run automatically or reduce the displayed balance', async () => {
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,site,async req => {
      if (req.path.endsWith('/pages/12')) return {ok:true,accountId:ACCOUNT,document:{...doc,status:'draft'}};
      if (req.path.endsWith('/proposals')) return {ok:true,accountId:ACCOUNT,change:{...failedEdit,requiresPublishedConfirmation:false}};
    });
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Raccourcis le titre.');
    await page.getByRole('button',{name:words.workspaceGenerate}).click();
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
      await page.getByRole('button',{name:words.workspaceHistory,exact:true}).click();
      await page.getByRole('button',{name:new RegExp(item.summary)}).click();
      await page.locator('[data-wordpress-management][data-view=review]').waitFor();
      assert.equal(await page.getByRole('button',{name:words.wordpressPublish,exact:true}).count(),0);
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
    assert.equal(await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:words.workspaceGenerate}).count(),0);
    await page.getByRole('button',{name:words.workspaceHistory,exact:true}).click();
    await page.getByRole('button',{name:/Titre d’accueil/}).click();
    await page.getByLabel(words.workspaceReviewed).check();
    await page.getByRole('button',{name:words.wordpressSaveDraft,exact:true}).click();
    await page.getByRole('button',{name:words.workspaceRestore,exact:true}).click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(true));
    await page.locator('[data-site-edit-status=verified]').waitFor();
    assert.deepEqual(requests.filter(req=>req.method==='POST').map(req=>req.path.split('/').at(-1)),['apply','restore']);
    assert.equal(await page.evaluate(()=>refreshCount),0);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('iNrStudio shows the current balance and enforces a 10-credit edit or 30-credit SEO proposal without Rank Math', async () => {
  const browser=await chromium.launch();
  try {
    for (const seo of [false,true]) {
      const {page,requests,errors}=await openFixture(browser,site,async req=>req.path.endsWith('/audit')?{ok:true,accountId:ACCOUNT,audit}:undefined,
        {wallet:'studio',limit:500,remaining:10,nextEligibleAt:null});
      const balance=n=>words.studioBalance.replace('{remaining}',String(n));
      const cost=n=>words.studioCost.replace('{cost}',String(n));
      const action=name=>page.getByRole('button',{name,exact:true});
      await page.getByRole('button',{name:/Accueil/}).click();
      await page.getByText(balance(10),{exact:true}).waitFor();
      if(seo){
        await action(words.workspaceAudit).click();
        const optimize=action(words.wordpressImproveSeo);
        await optimize.waitFor();
        assert.ok(await optimize.isDisabled());
        await page.getByText(cost(30)+' · '+balance(10),{exact:true}).waitFor();
        await page.evaluate(()=>window.setQuota({wallet:'studio',limit:500,remaining:34,nextEligibleAt:null}));
        await page.getByText(cost(30)+' · '+balance(34),{exact:true}).waitFor();
        await optimize.click();
      }else{
        await action(words.wordpressEditContent).click();
        await page.getByLabel(words.workspaceInstruction).fill('Préciser le titre.');
        await page.getByText(cost(10),{exact:true}).waitFor();
        await page.getByRole('button',{name:words.workspaceGenerate}).click();
      }
      await page.getByLabel(words.workspaceReviewed).waitFor();
      await page.getByText(balance(seo?4:0),{exact:true}).waitFor();
      const posts=requests.filter(req=>req.method==='POST');
      assert.equal(posts.length,1);
      assert.equal(posts[0].body.objective,seo?'seo':undefined);
      assert.equal(posts[0].body.cost,undefined);
      assert.deepEqual(errors,[]);
      await page.close();
    }
  }finally{await browser.close();}
});

test('the verified unlimited account prepares a WordPress proposal without a countdown or a credit charge', async () => {
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,site,async()=>undefined,
      {unlimited:true,limit:50,remaining:0,nextEligibleAt:'2030-01-30T10:00:00Z'});
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByText(words.siteCreditsUnlimited,{exact:true}).waitFor();
    await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).click();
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

test('a concurrent last edit returning 429 immediately locks AI submission and refreshes the account balance', async () => {
  const browser = await chromium.launch();
  try {
    const {page,requests,errors} = await openFixture(browser,site,async req => req.path.endsWith('/proposals')
      ? {ok:false,code:'SITE_AI_EDITS_EXHAUSTED'} : undefined,{limit:50,remaining:1,nextEligibleAt:null});
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Préciser le titre.');
    await page.getByRole('button',{name:words.workspaceGenerate}).click();
    await page.getByRole('alert').getByText(words.siteEditsExhausted).waitFor();
    assert.equal(await page.getByRole('button',{name:words.workspaceGenerate}).isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:words.wordpressPublish}).count(),0);
    assert.equal(await page.evaluate(()=>refreshCount),1);
    await page.getByRole('link',{name:words.siteEditManual}).waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/proposals')).length,1);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('a connection needing attention offers only disconnect without querying private content', async () => {
  const browser=await chromium.launch();
  try {
    const {page,requests}=await openFixture(browser,{...site,status:'needs_attention',lastErrorCode:'SITE_AUTH_FAILED'},async()=>{});
    await page.getByRole('button',{name:words.wpDisconnect}).waitFor();
    assert.equal(await page.getByRole('button',{name:words.workspaceContent}).count(),0);
    assert.equal(requests.length,1);
  } finally {await browser.close();}
});

test('a draft needs explicit review and saving, and a differing readback never gets a verified badge',async()=>{
  const browser=await chromium.launch();
  try {
    const draft={...doc,status:'draft'};
    const {page,requests}=await openFixture(browser,site,async req=>{
      if(req.path.endsWith('/pages/12')) return {ok:true,accountId:ACCOUNT,document:draft};
      if(req.path.endsWith('/proposals')) return {ok:true,accountId:ACCOUNT,change:{...proposal,requiresPublishedConfirmation:false}};
      if(req.path.endsWith('/apply')) return {ok:true,accountId:ACCOUNT,change:{...proposal,status:'applied'},document:draft};
    });
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Change le titre en « Bienvenue »');
    await page.getByRole('button',{name:words.workspaceGenerate}).click();
    const save = page.getByRole('button',{name:words.wordpressSaveDraft});
    assert.equal(await save.isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:words.wordpressPublish}).count(),0);
    assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,0);
    await page.getByLabel(words.workspaceReviewed).check();
    await save.click();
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
        await page.locator('details').filter({has:hint}).locator('summary').click();
        await hint.waitFor();
        assert.ok((await hint.innerText()).includes(expected),example.editor+' '+expected);
        assert.ok((await hint.innerText()).includes(words.wordpressFieldLimits));
        assert.equal((await hint.innerText()).includes(words.wordpressProtectedBody),['unknown','elementor'].includes(example.editor));
        const open = page.getByRole('button',{name:words.wordpressEditContent,exact:true});
        assert.equal(await open.isDisabled(),!fields);
        await page.getByRole('button',{name:words.workspaceAudit,exact:true}).waitFor();
        if (fields) {
          await open.click();
          const instruction = page.getByLabel(words.workspaceInstruction);
          assert.equal(await instruction.getAttribute('maxlength'),'2000');
          assert.ok((await instruction.getAttribute('aria-describedby')).includes('wordpress-capabilities'));
          await page.getByText(words.wordpressReviewFlow).waitFor();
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
    await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).click();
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

test('page commands ask for confirmation or prefill the new page without writing or charging',async()=>{
  const browser=await chromium.launch();
  try{
    const {page,requests,errors}=await openFixture(browser,site,async req=>req.path.endsWith('/pages/12')?{ok:true,accountId:ACCOUNT,document:{...doc,siteCompanion:'1.2.0'}}:undefined);
    await page.getByRole('button',{name:/Accueil/}).click();
    await page.getByRole('button',{name:words.wordpressEditContent,exact:true}).click();
    await page.getByLabel(words.workspaceInstruction).fill('Supprime cette page');
    await page.getByRole('button',{name:words.wpTrashConfirm,exact:true}).click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(false));
    const command='Crée une page « Tarifs » avec nos prestations';
    await page.getByLabel(words.workspaceInstruction).fill(command);
    await page.getByRole('button',{name:words.wpPageNew,exact:true}).click();
    assert.equal(await page.getByLabel(words.wpPageBrief).inputValue(),command);
    assert.equal(await page.getByLabel(words.workspaceField_title,{exact:true}).inputValue(),'Tarifs');
    assert.equal(requests.filter(req=>req.method==='POST'||req.method==='DELETE').length,0);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('row trash cancellation sends no write and successful trash verifies the row identity before sending once',async()=>{
  const browser=await chromium.launch();
  try{
    let trashed=false;
    const {page,requests,errors}=await openFixture(browser,site,async req=>{
      if(req.path.endsWith('/content'))return {ok:true,accountId:ACCOUNT,kind:'pages',page:1,perPage:10,totalPages:1,items:trashed?[]:[{id:12,title:'Accueil',slug:'accueil',status:'publish',modifiedAt:null}]};
      if(req.path.endsWith('/pages/12'))return {ok:true,accountId:ACCOUNT,document:{...doc,siteCompanion:'1.2.0'}};
      if(req.path.endsWith('/pages/trash')){
        const operation=trashed?'restore':'trash';
        assert.equal(req.method,'POST');
        assert.deepEqual(req.body,{connectionId:site.id,connectionVersion:site.version,contentId:12,operation,confirm:true,expectedRevision:trashed?'b'.repeat(64):doc.revision});
        trashed=!trashed;return {ok:true,accountId:ACCOUNT,result:{id:12,kind:'pages',status:trashed?'trash':'draft',revision:'b'.repeat(64),verified:true}};
      }
    });
    const remove=page.locator('[data-wordpress-list] article').getByRole('button',{name:words.wpDelete,exact:true});
    await remove.click();await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(false));
    await page.waitForFunction(()=>!window.connectionInteraction.busy);assert.equal(requests.filter(req=>req.method==='DELETE').length,0);
    assert.equal(requests.filter(req=>!req.prefetch&&req.path.endsWith('/pages/12')).length,0);
    assert.equal(requests.filter(req=>req.path.endsWith('/pages/trash')).length,0);
    await remove.click();await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(true));
    await page.getByText(words.wpTrashed).waitFor();await page.getByText(words.workspaceNoContent).waitFor();
    assert.equal(requests.filter(req=>!req.prefetch&&req.path.endsWith('/pages/12')&&req.method==='GET').length,1);
    assert.equal(requests.filter(req=>req.path.endsWith('/pages/trash')).length,1);
    await page.getByRole('button',{name:words.wpRestoreDraft}).click();await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(true));await page.getByText(words.wpPageSaved).waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/pages/trash')).length,2);
    assert.equal(requests.filter(req=>req.method==='DELETE').length,0);assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('row trash refuses a page whose identity changed after the list was loaded',async()=>{
  const browser=await chromium.launch();
  try{
    const {page,requests,errors}=await openFixture(browser,site,async req=>req.path.endsWith('/pages/12')?{ok:true,accountId:ACCOUNT,document:{...doc,title:field('Nouveau titre')}}:undefined);
    await page.locator('[data-wordpress-list] article').getByRole('button',{name:words.wpDelete,exact:true}).click();
    await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(true));
    await page.getByRole('alert').getByText(words.workspaceErrorChanged).waitFor();assert.equal(requests.filter(req=>req.method==='DELETE'||req.path.endsWith('/pages/trash')).length,0);assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('full theme canvas selects text safely and manual edits require a proposal and review before any publication',async()=>{
  const browser=await chromium.launch();
  try{
    const current={...doc,url:site.siteUrl+'/accueil'};
    const rendered=modules()('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview('<html><head><style>body{background:#eee;color:#222}header{background:#172953;color:white;padding:25px}p{font-size:26px}</style></head><body><header>LE THÈME DU SITE</header><main><h1>Accueil</h1><p>Nos prestations</p></main></body></html>',current.url,{title:'Accueil',editableHtml:current.content.rendered});
    const change={...proposal,source:'manual',changedFields:['content'],before:{content:current.content.raw},patch:{content:'<p>Nos prestations sur mesure</p>'}};
    const {page,requests,errors}=await openFixture(browser,site,async req=>req.path.endsWith('/pages/12')?{ok:true,accountId:ACCOUNT,document:current}
      :req.path.endsWith('/preview')?{ok:true,accountId:ACCOUNT,preview:{...rendered,revision:current.revision,scriptsDisabled:true}}
      :req.path.endsWith('/proposals')?{ok:true,accountId:ACCOUNT,change}:undefined);
    await page.getByRole('button',{name:/Accueil/}).click();
    const frame=page.locator('iframe[title="'+words.workspacePreviewCurrent+'"]');await frame.contentFrame().getByText('LE THÈME DU SITE').waitFor();
    assert.equal(await frame.getAttribute('sandbox'),'allow-scripts');assert.equal(await frame.getAttribute('credentialless'),'');
    const body=frame.contentFrame().locator('p[data-inrcy-ready]');await body.waitFor();await body.click();
    const input=body;assert.equal(await input.getAttribute('contenteditable'),'plaintext-only');assert.equal(await input.textContent(),'Nos prestations');
    await input.fill('Nos prestations sur mesure');assert.equal(requests.filter(req=>req.method==='POST').length,0);
    await page.evaluate(()=>{const frame=document.querySelector('iframe');window.dispatchEvent(new MessageEvent('message',{source:frame.contentWindow,origin:'https://evil.example',data:{kind:'inrcy-wp-pick',id:'wp-text-1'}}));});
    assert.equal(await input.textContent(),'Nos prestations sur mesure');
    await page.getByRole('button',{name:words.workspaceReview,exact:true}).click();
    await page.getByLabel(words.workspaceReviewed).waitFor();
    const writes=requests.filter(req=>req.method==='POST');assert.equal(writes.length,1);assert.equal(writes[0].body.mode,'manual');assert.deepEqual(writes[0].body.patch,change.patch);
    assert.equal(await page.getByLabel(words.workspaceReviewed).isChecked(),false);assert.equal(await page.getByRole('button',{name:words.wordpressPublish,exact:true}).isDisabled(),true);
    assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,0);assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('disconnect is available directly and cancelling keeps the WordPress connection unchanged',async()=>{
  const browser=await chromium.launch();
  try{
    const {page,requests,errors}=await openFixture(browser,site,async req=>req.method==='DELETE'?{ok:true,accountId:ACCOUNT,disconnected:true}:undefined);
    const disconnect=page.getByRole('button',{name:words.wpDisconnect,exact:true});await disconnect.click();
    await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(false));await disconnect.waitFor();
    assert.equal(requests.filter(req=>req.method==='DELETE').length,0);
    await disconnect.click();await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(true));
    await page.getByRole('button',{name:words.wpConnect,exact:true}).waitFor();assert.equal(requests.filter(req=>req.method==='DELETE').length,1);
    assert.deepEqual(requests.find(req=>req.method==='DELETE').body,{id:site.id,version:site.version});assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
