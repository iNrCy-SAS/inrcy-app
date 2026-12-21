import test from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { modules } from './page-selection.fixture.mjs';
import { ACCOUNT, chromium, webkit, words, site, doc, field, proposal, openFixture } from './wordpress-connection.fixture.mjs';
import * as faq from './wordpress-seo-faq.fixture.mjs';

const pageDoc={...doc,title:field(faq.title),siteUrl:new URL(faq.url).origin,url:faq.url,
  editor:{kind:'gutenberg'},metadata:{seo:{source:'unavailable'}},content:field(faq.raw)};
const saved={...pageDoc,revision:'2'.repeat(64),content:field(faq.raw.replace(faq.intro,faq.improved))};
const change={...proposal,changedFields:['content'],before:{content:faq.raw},patch:{content:saved.content.raw}};
const load=modules();
const preview={
  ...load('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview('<html><body>'+faq.raw+'</body></html>',
    faq.url,{title:faq.title,editableHtml:faq.raw}),
  scriptsDisabled:true,revision:pageDoc.revision,
};
const shortDescription='Questions fréquentes sur la communication avec iNrCy.';
const shortAudit=load('lib/sites/wordpressSeo.ts').auditWordPressSeo(pageDoc,{...faq.metadata(),description:shortDescription});

for(const engine of [chromium,webkit])test(engine.name()+' explains an off-topic heading and requests a targeted private proposal',async()=>{
  const browser=await engine.launch();
  try{
    const title='Maçon à Bruay-sur-l’Escaut';
    const wrong='Pourquoi choisir un paysagiste à Bruay-sur-l’Escaut pour votre jardin ?';
    const raw='<h2>'+wrong+'</h2><h3>Une expertise en maçonnerie</h3><p>Nos maçons interviennent à Bruay-sur-l’Escaut pour vos travaux de maçonnerie, des fondations en béton aux murs de votre maison.</p>';
    const document={...pageDoc,title:field(title),content:field(raw),editor:{kind:'classic'}};
    const meta=faq.metadata(raw);
    const audit=load('lib/sites/wordpressSeo.ts').auditWordPressSeo(document,{...meta,title,
      headings:meta.headings.map(item=>item.level===1?{...item,text:title}:item),
      content:{...meta.content,text:meta.content.text.replace(faq.h1,title)}});
    assert.equal(audit.findings.find(item=>item.code==='SEO_HEADING_RELEVANCE')?.action?.kind,'ai');
    const {page,requests,errors}=await openFixture(browser,site,req=>{
      if(req.path.endsWith('/audit'))return {ok:true,accountId:ACCOUNT,document,audit};
      if(req.path.endsWith('/proposals'))return {ok:false,code:'SITE_NOTHING_TO_APPLY'};
    },{wallet:'studio',limit:500,remaining:80,nextEligibleAt:null},true);
    await page.setViewportSize(engine===webkit?{width:390,height:844}:{width:1400,height:850});
    await page.getByRole('button',{name:words.wpOptimize,exact:true}).click();
    const warning=page.getByRole('article').filter({hasText:'Cohérence des intertitres'});
    await expect(warning).toContainText('H2 · '+wrong);
    await expect(warning).toContainText('À vérifier · paysagiste, jardin');
    await expect(warning).toContainText('Activité de la page · Maçon');
    await warning.getByRole('button',{name:/Corriger les intertitres/}).click();
    await expect.poll(()=>requests.filter(req=>req.path.endsWith('/proposals')).length).toBe(1);
    const request=requests.find(req=>req.path.endsWith('/proposals'));
    assert.match(request.body.instruction,/^\[SEO:content\] SEO_HEADING_RELEVANCE /);
    assert.equal(request.body.objective,'seo');
    assertNoPublication(requests);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

async function optimization(page,state) {
  const screen=page.locator('[data-wp-seo-optimization="'+state+'"]');
  await expect(screen).toBeVisible();
  await expect(screen).toBeInViewport();
  const layout=await screen.evaluate(node=>{
    const rect=node.getBoundingClientRect();
    return {state:node.dataset.wpSeoOptimization,width:innerWidth,left:rect.left,right:rect.right,
      overflow:Math.max(node.scrollWidth-node.clientWidth,document.documentElement.scrollWidth-innerWidth)};
  });
  assert.ok(layout.overflow<=1&&layout.left>=-1&&layout.right<=layout.width+1,JSON.stringify(layout));
  return screen;
}

function assertNoPublication(requests) {
  assert.deepEqual(requests.filter(req=>req.method!=='GET').map(req=>[req.method,req.path]),[
    ['POST','/api/sites/wordpress/proposals'],
  ]);
}

async function checkContentEdits(page) {
  const edits=page.locator('[data-wp-seo-edits]');
  await expect(edits).toBeVisible();
  await expect(edits).toContainText(faq.intro);
  await expect(edits).toContainText(faq.improved);
  await expect(edits).not.toContainText('<!-- wp:html -->');
}

for(const engine of [chromium,webkit])test(engine.name()+' scopes the 80/100 FAQ request, then compares only a fresh public audit after confirmed publication', async()=>{
  const browser=await engine.launch();
  try{
    for (const [outcome,width,height] of [
      ['gain',390,844],['cache',390,844],['no-proposal',320,720],['stale',390,844],['error',390,844],
      ['gain',1440,900],['no-proposal',1440,900],['error',1440,900],['snippet',390,844],['snippet',320,670],
    ]) {
      let written=false;
      const unchanged=outcome==='no-proposal'||outcome==='snippet';
      const {page,requests,errors}=await openFixture(browser,site,req=>{
        const document=written?saved:pageDoc;
        if(req.path.endsWith('/audit'))return {ok:true,accountId:ACCOUNT,document,audit:outcome==='snippet'?shortAudit:faq.inspect(
          written && outcome==='stale'?pageDoc:document,written && outcome!=='cache'?saved.content.raw:faq.raw)};
        if(req.path.endsWith('/preview'))return {ok:true,accountId:ACCOUNT,preview};
        if(req.path.endsWith('/proposals')){
          if(unchanged)return {ok:false,code:'SITE_NOTHING_TO_APPLY'};
          if(outcome==='error')return {ok:false,code:'SITE_AI_UNAVAILABLE'};
          if(outcome==='gain')return {ok:true,accountId:ACCOUNT,change,seoProjection:{before:80,after:90,corrected:['SEO_TOPIC_ALIGNMENT']}};
          return {ok:true,accountId:ACCOUNT,change};
        }
        if(req.path.endsWith('/apply')){
          written=true;
          return {ok:true,accountId:ACCOUNT,document:saved,change:{...change,status:'applied',afterRevision:saved.revision}};
        }
      },{wallet:'studio',limit:500,remaining:80,nextEligibleAt:null},true);
      await page.setViewportSize({width,height});
      const action=name=>page.getByRole('button',{name,exact:true});
      await action(words.wpOptimize).click();
      await page.getByText('H1 · 0/3 termes repris dans le texte').waitFor();
      if(outcome==='gain'){
        await page.locator('[data-seo-report]').click();
        const formula=await page.locator('[data-seo-calculation]').innerText();
        assert.match(formula,/94\/100/);
        assert.match(formula,/Cohérence du sujet/);
        assert.match(formula,/94 − 14 → 80\/100/);
        await page.getByRole('button',{name:/À améliorer/}).click();
      }
      await page.getByRole('textbox',{name:'Expression cible'}).fill('communication');
      if(outcome!=='stale')await page.evaluate(()=>{
        const request=window.fetch.bind(window);
        window.fetch=async(path,options)=>{
          const response=await request(path,options);
          if(!String(path).endsWith('/proposals')||new Headers(options.headers).get('accept')!=='application/x-ndjson')return response;
          const result=await response.json(),encoder=new TextEncoder();
          return new Response(new ReadableStream({start(controller){
            // A network chunk can split a line or contain multiple events.
            controller.enqueue(encoder.encode('{"progress":32}\n{"progr'));
            window.advanceProposal=()=>controller.enqueue(encoder.encode('ess":48}\n{"progress":42}\n'));
            window.reportProgress=progress=>controller.enqueue(encoder.encode(JSON.stringify({progress})+'\n'));
            window.finishProposal=()=>{
              controller.enqueue(encoder.encode(JSON.stringify({result})+'\n'));
              controller.close();
            };
          }}),{headers:{'content-type':'application/x-ndjson; charset=utf-8'}});
        };
      });
      // The target phrase also offers a separate suggestion for the opening.
      // Use the action on the actual failing check for this scenario.
      if(outcome==='cache')await page.locator('[data-wordpress-findings] article').getByRole('button',{name:/Préparer avec l’IA/}).click();
      else await action(words.wordpressImproveSeo).click();
      if(outcome==='cache'){
        await page.waitForFunction(()=>typeof window.advanceProposal==='function');
        await page.evaluate(()=>window.advanceProposal());
        const progress=page.locator('[data-wordpress-findings] article button').filter({hasText:/48\s*%/});
        await expect(progress).toBeVisible();
        await expect(progress).toBeDisabled();
        await expect(page.locator('[data-wp-seo-optimization]')).toHaveCount(0);
        assertNoPublication(requests);
        await page.evaluate(()=>window.finishProposal());
      }else if(outcome!=='stale'){
        const progress=await optimization(page,'running');
        const bar=progress.getByRole('progressbar',{name:words.wordpressImproveSeo});
        await expect(bar).toHaveAttribute('aria-valuenow','32');
        await expect(progress.getByRole('heading')).toHaveText('Analyse SEO');
        await page.evaluate(()=>window.advanceProposal());
        await expect(bar).toHaveAttribute('aria-valuenow','48');
        await expect(bar).toBeInViewport();
        await expect(progress.locator('[aria-current="step"]')).toContainText('Rédaction par l’IA');
        const stages=progress.locator('ol li');
        await expect(stages).toHaveCount(5);
        await expect(stages.last()).toBeInViewport({ratio:0.95});
        assert.ok(await stages.evaluateAll(items=>items.every(item=>item.scrollWidth<=item.clientWidth+1)));
        const status=progress.getByRole('button',{name:/48\s*%/});
        await expect(status).toBeInViewport();
        await expect(status).toBeDisabled();
        if(outcome==='no-proposal'){
          await page.evaluate(()=>window.reportProgress(77));
          await expect(bar).toHaveAttribute('aria-valuenow','77');
          await expect(progress.getByRole('heading')).toHaveText('L’IA essaie une autre formulation');
        }
        await expect(page.getByLabel(words.workspaceReviewed)).toHaveCount(0);
        assertNoPublication(requests);
        await page.evaluate(()=>window.finishProposal());
      }
      if(unchanged||outcome==='error'){
        const feedback=await optimization(page,unchanged?'unchanged':'error');
        await expect(feedback.getByRole('progressbar')).toHaveCount(0);
        if(unchanged){
          await expect(feedback.getByRole('status')).toContainText(/Aucun crédit débité/);
          await expect(feedback).toContainText('H1 · 0/3 termes repris dans le texte');
        }else await expect(feedback.getByRole('alert')).toContainText(words.workspaceErrorAi);
        await expect(page.getByLabel(words.workspaceReviewed)).toHaveCount(0);
        await expect(action(words.wordpressPublish)).toHaveCount(0);
        await expect(feedback.locator('[data-wp-seo-return]')).toBeEnabled();
        if(unchanged)await expect(feedback.locator('[data-wp-seo-edit]')).toBeEnabled();
        assert.equal(requests.filter(req=>req.path.endsWith('/audit')).length,1,'no automatic re-audit before choosing a next step');
        if(outcome!=='snippet')await expect(feedback.locator('[data-wp-seo-snippet]')).toHaveCount(0);
        if(outcome==='snippet'){
          const suggestion=feedback.locator('[data-wp-seo-suggestion] p');
          await expect(suggestion).toContainText(shortDescription);
          await expect(suggestion).toContainText('Par où débuter ?');
          const text=await suggestion.innerText();
          const count=requests.length;
          await expect(feedback.locator('[data-wp-seo-snippet]')).toBeInViewport({ratio:0.95});
          await feedback.locator('[data-wp-seo-snippet]').click();
          await expect(page.locator('[data-wordpress-seo-quality]')).toHaveAttribute('data-panel','snippet');
          const snippet=page.locator('#wordpress-rank-math-snippet');
          await expect(snippet.getByRole('textbox').first()).toHaveValue(faq.publicTitle);
          await expect(snippet.getByRole('textbox').last()).toHaveValue(text);
          await expect(page.getByRole('textbox',{name:'Expression cible'})).toHaveValue('communication');
          assert.deepEqual(requests.slice(count),[],'reviewing a local description must not trigger another request');
        }else if(outcome==='no-proposal'&&width>1000){
          await feedback.locator('[data-wp-seo-edit]').click();
          await expect(page.locator('[data-wordpress-management]')).toHaveAttribute('data-view','detail');
          await expect(page.locator('[data-wordpress-canvas] iframe').contentFrame().getByText(faq.intro)).toBeVisible();
        }else{
          await feedback.locator('[data-wp-seo-return]').click();
          await expect(page.getByRole('textbox',{name:'Expression cible'})).toHaveValue('communication');
          await expect(page.locator('[data-wordpress-findings] article').first()).toBeVisible();
        }
        await expect(page.locator('[data-wp-seo-optimization]')).toHaveCount(0);
        assertNoPublication(requests);
        assert.equal(written,false);
      }else{
        await expect(page.getByLabel(words.workspaceReviewed)).not.toBeChecked();
        await expect(action(words.wordpressPublish)).toBeDisabled();
        await expect(page.locator('[data-wp-seo-optimization="running"]')).toHaveCount(0);
        const projection=page.locator('[data-wp-seo-projection]');
        if(outcome==='gain'){
          await expect(projection).toBeVisible();
          await expect(projection).toContainText('Note estimée avant publication 80/100 → 90/100');
          await expect(projection).toContainText('Cohérence du sujet');
          await checkContentEdits(page);
        }else await expect(projection).toHaveCount(0);
        await expect(page.locator('[data-wordpress-seo-result]')).toHaveCount(0);
        const before=page.locator('iframe[title="'+words.workspacePreviewBefore+'"]');
        const after=page.locator('iframe[title="'+words.workspacePreviewAfter+'"]');
        await expect(after.contentFrame().getByText(faq.improved)).toBeVisible();
        if(await action(words.workspaceBefore).isVisible())await action(words.workspaceBefore).click();
        await expect(before.contentFrame().getByText(faq.intro)).toBeVisible();
        if(await action(words.workspaceAfter).isVisible())await action(words.workspaceAfter).click();
        assertNoPublication(requests);
        await page.getByLabel(words.workspaceReviewed).check();
        assertNoPublication(requests);
        await action(words.wordpressPublish).click();
        await page.waitForFunction(()=>dialogs.length===1);
        assertNoPublication(requests);
        assert.equal(written,false);
        await page.evaluate(()=>dialogs.shift().resolve(true));
        const result=page.locator('[data-wordpress-seo-result]');
        await result.filter({hasText:outcome==='stale'?words.workspaceAuditUnavailable:outcome==='gain'?/80\/100 → 100\/100/:/80\/100 → 80\/100.*Note inchangée/}).waitFor();
        await expect(projection).toHaveCount(0);
        assert.equal(requests.filter(req=>req.path.endsWith('/audit')).length,2);
        assert.equal(requests.filter(req=>req.path.endsWith('/apply')).length,1);
        await action(words.workspaceRestore).waitFor();
      }
      const calls=requests.filter(req=>req.path.endsWith('/proposals'));
      assert.equal(calls.length,1);
      assert.match(calls[0].body.instruction,outcome==='cache'?/^\[SEO:content\] SEO_TOPIC_ALIGNMENT [\s\S]*"communication"/:/^\[SEO:all\] [\s\S]*"communication"/);
      assert.equal(calls[0].body.objective,'seo');
      assert.deepEqual(errors,[]);
      await page.close();
    }
  }finally{await browser.close();}
});

const rankPath='/api/sites/wordpress/rank-math';
const rankContext={
  connectionId:site.id,connectionVersion:site.version,kind:pageDoc.kind,contentId:pageDoc.id,
  revision:pageDoc.revision,seoRevision:'a'.repeat(64),
};
const rankFields={title:'SEO_TITLE',description:'SEO_DESCRIPTION'};
const tooShort={title:'FAQ',description:'Comprendre la communication chez iNrCy.'};

function rankMathAudit({fields,content=true,scenario,native=false}) {
  const html=content?faq.raw:saved.content.raw;
  const published=faq.metadata(html);
  const old=Object.fromEntries(fields.map(key=>[key,tooShort[key]]));
  const corrected=scenario==='partial'?['description']:fields;
  const patch=Object.fromEntries(corrected.map(key=>[key,published[key]]));
  const provider=native?'nativeSeo':'rankMath';
  const rankMath={revision:rankContext.seoRevision,...(native?{title:'',description:'',titleSupported:true}:{title:'%title%',description:'%excerpt%'}),...old,canUndo:false};
  const source={...published,...old};
  if(scenario==='template')rankMath.description='%excerpt%';
  if(scenario==='duplicate')source.headCounts={...source.headCounts,description:2};
  const document={...pageDoc,content:field(html),[provider]:rankMath,
    metadata:{seo:{source:native?'unavailable':'rank-math-meta'}},permissions:{editContext:true,publish:scenario!=='denied'}};
  const nextFields={...rankMath,...patch,canUndo:true,revision:'b'.repeat(64)};
  const updated={...document,revision:'2'.repeat(64),[provider]:nextFields};
  if(scenario==='changed-provider'){
    delete updated.nativeSeo;
    updated.rankMath=nextFields;
  }
  const audit=load('lib/sites/wordpressSeo.ts').auditWordPressSeo;
  const before=audit(document,source),after=audit(updated,{...source,...patch});
  const measured=scenario==='cached'?audit(updated,source):after;
  const seoProjection={before:before.quality.score,after:after.quality.score,corrected:corrected.map(key=>rankFields[key])};
  let written=false;
  function reply(req) {
    const ok={ok:true,accountId:ACCOUNT};
    if(req.path.endsWith('/pages/12'))return {...ok,document:written?updated:document};
    if(req.path.endsWith('/audit'))return {...ok,document:written?updated:document,audit:written?measured:before};
    if(req.path.endsWith('/proposals'))return {...ok,change};
    if(req.path!==rankPath)return;
    if(req.body.operation==='suggest'){
      if(scenario==='empty')return {ok:false,code:'SITE_NOTHING_TO_APPLY'};
      if(scenario==='timeout')return {ok:false,code:'SITE_TIMEOUT'};
      if(scenario==='changed')return {ok:false,code:'SITE_CONTENT_CHANGED'};
      return {...ok,title:nextFields.title,description:nextFields.description,seoProjection};
    }
    if(req.body.operation==='apply'){
      written=true;
      if(scenario==='lost')return {ok:false,code:'SITE_RECONCILIATION_REQUIRED'};
      return {...ok,rankMath:nextFields};
    }
    return {ok:false,code:'SITE_INVALID_REQUEST'};
  }
  return {reply,old,patch,seoProjection,measured:measured.quality.score};
}

async function startRankMath(browser,options) {
  const audit=rankMathAudit(options);
  const fixture=await openFixture(browser,{...site,siteUrl:pageDoc.siteUrl},audit.reply,
    {wallet:'studio',limit:500,remaining:30,nextEligibleAt:null},true);
  const {page,requests}=fixture;
  await page.setViewportSize({width:options.width??390,height:options.width>1000?960:844});
  await page.getByRole('button',{name:words.wpOptimize,exact:true}).click();
  await page.getByRole('textbox',{name:'Expression cible'}).fill('communication');
  const global=page.getByRole('button',{name:words.wordpressImproveSeo,exact:true});
  await expect(global).toBeEnabled();
  await global.evaluate(button=>{button.click();button.click();});
  const mutations=()=>requests.filter(req=>req.method!=='GET');
  const actions=()=>mutations().map(req=>req.path===rankPath?req.body.operation:req.path);
  return {...fixture,...audit,actions,mutations};
}

function assertMeasuredRequest(req,expectedTargets,native=false) {
  assert.equal(req.method,'POST');
  assert.equal(req.path,rankPath);
  const {requestId,...payload}=req.body;
  assert.match(requestId,/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu);
  assert.deepEqual(payload,{...rankContext,...(native?{provider:'native'}:{}),operation:'suggest',measured:true,expectedTargets,locale:'fr-FR',focus:'communication'});
}

for(const engine of [chromium,webkit]){
  test(engine.name()+' prioritizes measured Rank Math or native SEO changes over content, confirms only changed fields and re-audits the public page',async()=>{
    const browser=await engine.launch();
    try{
      for(const options of [
        {fields:['description'],width:1440},
        {fields:['title'],width:390,scenario:'cached'},
        {fields:['title','description'],width:320},
        {fields:['title','description'],width:390,scenario:'partial'},
        {fields:['title'],width:390,native:true},
        {fields:['description'],width:1440,native:true},
      ]){
        const {page,requests,errors,actions,mutations,old,patch,seoProjection,measured}=await startRankMath(browser,options);
        const review=page.locator('[data-wp-seo-rank-review]');
        await expect(review).toBeInViewport();
        if(options.native){
          await expect(review).toContainText('SEO WordPress');
          await expect(page.locator('body')).not.toContainText('Rank Math');
        }
        await expect(review.locator('[data-wp-seo-projection]')).toContainText(
          seoProjection.before+'/100 → '+seoProjection.after+'/100');
        const edits=review.locator('[data-wp-seo-edits]');
        await expect(edits).toBeVisible();
        await expect(edits).not.toContainText(/%title%|%excerpt%/);
        for(const key of Object.keys(patch)){
          await expect(edits).toContainText(old[key]);
          await expect(edits).toContainText(patch[key]);
        }
        assert.ok(await review.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1));
        await expect(page.locator('[data-wordpress-seo-result]')).toHaveCount(0);
        const apply=review.locator('[data-wp-seo-rank-apply]');
        await expect(apply).toBeEnabled();
        assert.deepEqual(actions(),['suggest']);
        assertMeasuredRequest(mutations()[0],options.fields.map(key=>rankFields[key]),options.native);
        for(const confirm of [false,true]){
          await apply.click();
          await page.waitForFunction(()=>dialogs.length===1);
          const message=await page.evaluate(()=>dialogs[0].options.message);
          assert.ok(message.includes(faq.url)&&Object.values(patch).every(value=>message.includes(value)));
          assert.doesNotMatch(message,/%title%|%excerpt%/);
          if(options.native)assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(dialogs[0].options)),/Rank Math/);
          assert.deepEqual(actions(),['suggest']);
          await page.evaluate(value=>dialogs.shift().resolve(value),confirm);
          if(!confirm)await expect(apply).toBeEnabled();
        }
        const result=page.locator('[data-wordpress-seo-result]');
        await expect(result).toContainText(seoProjection.before+'/100 → '+measured+'/100');
        await expect(review.locator('[data-wp-seo-projection]')).toHaveCount(0);
        if(options.scenario==='cached'){
          assert.notEqual(measured,seoProjection.after);
          await expect(result).toContainText('Note inchangée');
        }
        assert.deepEqual(actions(),['suggest','apply']);
        assert.equal(mutations()[1].method,'POST');
        assert.deepEqual(mutations()[1].body,{...rankContext,...(options.native?{provider:'native'}:{}),operation:'apply',confirm:true,...patch});
        const reads=requests.filter(req=>req.path.endsWith('/pages/12/audit'));
        assert.equal(reads.length,2,'open and confirmed update each audit the public page once');
        assert.ok(reads.every(req=>req.method==='GET'&&req.query.get('includeDocument')==='1'));
        assert.ok(requests.indexOf(reads[1])>requests.indexOf(mutations()[1]));
        if(options.native){
          await review.getByRole('button',{name:/SEO WordPress/}).click();
          await expect(page.locator('[data-seo-provider="native"]')).toBeVisible();
          await expect(page.locator('body')).not.toContainText('Rank Math');
        }
        assert.deepEqual(errors,[]);
        await page.close();
      }
    }finally{await browser.close();}
  });

  test(engine.name()+' falls back to a content proposal only after a definitive no-gain response and an eligible finding',async()=>{
    const browser=await engine.launch();
    try{
      for(const [scenario,content] of [['empty',true],['empty',false],['timeout',true],['changed',true]]){
        const {page,errors,actions,mutations}=await startRankMath(browser,{fields:['description'],scenario,content});
        if(scenario==='empty'&&content){
          await expect(page.getByLabel(words.workspaceReviewed)).not.toBeChecked();
          await expect(page.getByRole('button',{name:words.wordpressPublish,exact:true})).toBeDisabled();
          assert.deepEqual(actions(),['suggest','/api/sites/wordpress/proposals']);
          assert.equal(mutations()[1].body.objective,'seo');
          assert.match(mutations()[1].body.instruction,/^\[SEO:all\] [\s\S]*"communication"/);
        }else{
          await optimization(page,scenario==='empty'?'unchanged':'error');
          assert.deepEqual(actions(),['suggest']);
        }
        assertMeasuredRequest(mutations()[0],['SEO_DESCRIPTION']);
        assert.equal(await page.evaluate(()=>dialogs.length),0);
        assert.deepEqual(errors,[]);
        await page.close();
      }
    }finally{await browser.close();}
  });
}

test('switching provider during the public check invalidates a native review even if the SEO values match',async()=>{
  const browser=await chromium.launch();
  try{
    const {page,errors,actions}=await startRankMath(browser,{fields:['title'],scenario:'changed-provider',native:true});
    await page.locator('[data-wp-seo-rank-apply]').click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(true));
    await expect(page.getByRole('alert')).toContainText(words.workspaceErrorChanged);
    await expect(page.locator('[data-seo-provider="rank-math"]')).toBeVisible();
    await expect(page.locator('[data-wp-seo-rank-review], [data-wordpress-seo-result]')).toHaveCount(0);
    assert.deepEqual(actions(),['suggest','apply']);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('an uncertain global Rank Math update must be verified without a second write or a new suggestion',async()=>{
  const browser=await chromium.launch();
  try{
    const {page,requests,errors,actions}=await startRankMath(browser,{fields:['title'],scenario:'lost'});
    await page.locator('[data-wp-seo-rank-apply]').click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(true));
    const review=page.locator('[data-wp-seo-rank-review="uncertain"]');
    await expect(review).toBeVisible();
    await expect(page.locator('[data-wp-seo-rank-apply], [data-wordpress-seo-result]')).toHaveCount(0);
    const rankCopy=load('app/dashboard/sites/wordPressRankMathCopy.ts').wordPressRankMathCopy('fr-FR');
    await expect(review).toContainText(rankCopy.uncertain);
    await review.getByRole('button',{name:rankCopy.reload,exact:true}).click();
    await expect(review).toHaveCount(0);
    assert.equal(requests.filter(req=>req.path.endsWith('/audit')&&req.query.get('includeDocument')==='1').length,2);
    assert.deepEqual(actions(),['suggest','apply']);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('global SEO leaves explicit Rank Math templates, duplicate descriptions and non-publishable metadata alone',async()=>{
  const browser=await chromium.launch();
  try{
    for(const scenario of ['template','duplicate','denied']){
      const {page,requests,errors}=await startRankMath(browser,{fields:['description'],scenario});
      await expect(page.getByRole('button',{name:words.wordpressPublish,exact:true})).toBeDisabled();
      assertNoPublication(requests);
      assert.deepEqual(errors,[]);
      await page.close();
    }
  }finally{await browser.close();}
});
