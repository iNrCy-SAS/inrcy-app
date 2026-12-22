import assert from 'node:assert/strict';
import test from 'node:test';
import {ACCOUNT,chromium,webkit,site,doc,field,words,openFixture} from './wordpress-connection.fixture.mjs';
import {modules} from './page-selection.fixture.mjs';

const modifiedAt='2026-12-01T10:00:00Z';
const items=Array.from({length:10},(_,i)=>({id:12+i,title:`Page ${12+i}`,slug:`page-${12+i}`,status:'publish',modifiedAt}));
const base={ok:true,accountId:ACCOUNT};
const quality={version:2,level:'good',score:94,technicalScore:94,contentScore:94,blockers:0,known:18,total:18};
const scores={...base,kind:'pages',connectionId:site.id,connectionVersion:site.version,scores:items.map(item=>({...item,revision:doc.revision,score:94,quality}))};
const current=id=>({...doc,id,title:field(`Page ${id}`),content:field(`<p>Contenu de la page ${id}</p>`),modifiedAt,url:site.siteUrl+`/page-${id}/`});
const render=modules()('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview;
const warmRequests=requests=>requests.filter(request=>request.prefetch);
const isSeo=request=>new URL(request.url()).pathname.endsWith('/seo-scores');

test('a discarded startup mount never dispatches a second WordPress, workspace or credit read', async t=>{
  const {requestSiteJson}=modules()('app/dashboard/sites/siteConnectionClient.ts');
  const paths=['/api/sites/workspace-path','/api/sites/creation-access','/api/sites/wordpress','/api/sites/wordpress/content?kind=pages&page=1'];
  const issued=[];
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    assert.equal(options.headers['X-Inrcy-Account-Id'],ACCOUNT);
    issued.push(path);
    return Response.json(base);
  });
  for (const path of paths) {
    const transient=new AbortController();
    const first=requestSiteJson(path,ACCOUNT,transient.signal);
    transient.abort();
    const next=requestSiteJson(path,ACCOUNT,new AbortController().signal);
    await assert.rejects(first,{name:'AbortError'});
    assert.deepEqual(await next,base);
  }
  assert.deepEqual(issued,paths);
});

function replies(request){
  if(request.path.endsWith('/content'))return {...base,kind:request.query.get('kind'),page:1,perPage:10,totalPages:1,
    items:request.query.get('kind')==='posts'?[]:items};
  const found=/\/content\/pages\/(\d+)/.exec(request.path);
  if(found){
    const document=current(Number(found[1]));
    if(request.path.endsWith('/preview'))return {...base,preview:{...render(`<html><body><h1>${document.title.raw}</h1>${document.content.raw}</body></html>`,document.url,{title:document.title.raw,editableHtml:document.content.raw}),revision:document.revision,scriptsDisabled:true}};
    if(request.path.endsWith('/audit'))return {...base,document,audit:{contentRevision:document.revision,score:94,quality,coverage:{known:18,total:18,unknown:0},findings:[]}};
    return {...base,document};
  }
}

for(const engine of [chromium,webkit]){
  test(engine.name()+' queues zero warmups behind a held ten-row SEO batch, then only one current document and gives foreground editing priority',async()=>{
    const browser=await engine.launch();
    try{
      let releaseSeo,releaseWarm,seoStarted,warmStarted;
      const seoHeld=new Promise(resolve=>{seoStarted=resolve;}),warmHeld=new Promise(resolve=>{warmStarted=resolve;});
      const {page,requests,errors}=await openFixture(browser,site,async request=>{
        if(request.path.endsWith('/seo-scores')){await new Promise(resolve=>{releaseSeo=resolve;seoStarted();});return scores;}
        if(request.prefetch&&/\/content\/pages\/\d+$/.test(request.path))await new Promise(resolve=>{releaseWarm=resolve;warmStarted();});
        return replies(request);
      });
      await seoHeld;await page.getByRole('article',{name:'Page 13',exact:true}).waitFor();
      assert.equal(await page.locator('[data-wordpress-seo-score][aria-busy="true"]').count(),10);
      assert.ok(await page.getByRole('status').filter({hasText:words.workspaceAudit}).isVisible());
      // Allow the ordinary warmup scheduler to run while the SEO response is held.
      await page.waitForTimeout(200);
      assert.equal(warmRequests(requests).length,0,'ten visible rows must not create concurrent speculative requests');
      releaseSeo();await warmHeld;
      await page.locator('[data-wordpress-seo-score][aria-busy="true"]').first().waitFor({state:'detached'});
      assert.equal(await page.locator('[data-wordpress-seo-score][aria-busy="true"]').count(),0);
      assert.deepEqual(warmRequests(requests).map(request=>request.path),['/api/sites/wordpress/content/pages/12']);
      assert.equal(requests.filter(request=>request.path.endsWith('/preview')).length,0);
      assert.equal(requests.filter(request=>request.path.endsWith('/content')&&request.query.get('kind')==='posts').length,0);
      const cancelled=page.waitForEvent('requestfailed',{predicate:request=>request.headers().purpose==='prefetch'&&new URL(request.url()).pathname.endsWith('/pages/12')});
      const foreground=page.waitForRequest(request=>new URL(request.url()).pathname.endsWith('/pages/13')&&request.headers().purpose!=='prefetch');
      await page.getByRole('article',{name:'Page 13',exact:true}).getByRole('button',{name:words.wpEdit,exact:true}).click();
      await foreground;
      await page.locator('iframe').contentFrame().getByText('Contenu de la page 13',{exact:true}).waitFor();
      assert.equal(warmRequests(requests).length,1,'foreground work starts before the held warmup can complete');
      releaseWarm();
      assert.match((await cancelled).failure().errorText,/abort|cancel/i);
      await page.waitForTimeout(100);
      assert.equal(warmRequests(requests).length,1,'leaving the list cannot start another speculative document or preview');
      assert.equal(requests.filter(request=>request.method!=='GET').length,0);
      assert.deepEqual(errors,[]);
    }finally{await browser.close();}
  });

  for(const action of ['edit','audit'])test(engine.name()+` opens foreground ${action} immediately and cancels held SEO before any warmup`,async()=>{
    const browser=await engine.launch();
    const opening=Promise.withResolvers();
    try{
      let releaseSeo,seoStarted;const seoHeld=new Promise(resolve=>{seoStarted=resolve;});
      const {page,requests,errors}=await openFixture(browser,site,async request=>{
        if(request.path.endsWith('/seo-scores')){await new Promise(resolve=>{releaseSeo=resolve;seoStarted();});return scores;}
        if(request.path.endsWith(action==='audit'?'/pages/13/audit':'/pages/13'))await opening.promise;
        return replies(request);
      });
      await seoHeld;await page.getByRole('article',{name:'Page 13',exact:true}).waitFor();
      await page.waitForTimeout(200);
      assert.equal(warmRequests(requests).length,0);
      const cancelled=page.waitForEvent('requestfailed',{predicate:isSeo});
      const foreground=page.waitForRequest(request=>new URL(request.url()).pathname.endsWith(action==='audit'?'/pages/13/audit':'/pages/13'));
      await page.getByRole('article',{name:'Page 13',exact:true}).getByRole('button',{name:action==='edit'?words.wpEdit:words.wpOptimize,exact:true}).click();
      await foreground;
      const progress=page.locator('[data-site-workspace-loading]');
      await progress.waitFor();
      assert.ok((await progress.innerText()).includes(action==='edit'?words.workspaceLoading:words.workspaceAudit));
      assert.equal(await progress.locator('xpath=ancestor::*[@aria-busy="true"]').count(),0);
      assert.ok(await page.getByRole('button',{name:words.workspaceBack,exact:true}).isEnabled());
      opening.resolve();
      if(action==='edit')await page.locator('iframe').contentFrame().getByText('Contenu de la page 13',{exact:true}).waitFor();
      else {
        await page.getByRole('button',{name:'Google',exact:true}).click();
        await page.locator('#wordpress-rank-math-snippet textarea').first().waitFor();
      }
      assert.equal(warmRequests(requests).length,0,'opening the user action must never await the held score response');
      assert.equal(await progress.count(),0);
      releaseSeo();
      assert.match((await cancelled).failure().errorText,/abort|cancel/i);
      await page.waitForTimeout(100);
      assert.equal(warmRequests(requests).length,0);
      assert.equal(requests.filter(request=>request.method!=='GET').length,0);
      assert.deepEqual(errors,[]);
    }finally{opening.resolve();await browser.close();}
  });
}
