import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNT, chromium, webkit, words, site, doc, field, openFixture } from './wordpress-connection.fixture.mjs';
import { modules, choose } from './page-selection.fixture.mjs';

const waitForDocument=(page,kind,id)=>page.waitForFunction(([account,url,path])=>Boolean(load('wordPressReads').recentWordPressDocument(JSON.stringify([account,account,url,path]))),
  [ACCOUNT,site.siteUrl,`/api/sites/wordpress/content/${kind}/${id}?connectionId=${site.id}&connectionVersion=${site.version}`]);

for(const engine of [chromium,webkit])test(engine.name()+' warms one current document after SEO and preserves editing and the retained list during refresh',async()=>{
  const browser=await engine.launch();
  try{
    const render=modules()('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview;
    const items=Array.from({length:10},(_,i)=>({id:12+i,title:['Accueil','Services','Contact'][i]??`Page ${12+i}`,slug:'page-'+(12+i),status:'publish',modifiedAt:'2026-12-01T10:00:00Z'}));
    let detailRelease,listRelease,holdDetail=false,holdList=false;
    const {page,requests,errors}=await openFixture(browser,site,async req=>{
      const base={ok:true,accountId:ACCOUNT};
      if(req.path.endsWith('/content')){
        if(req.query.get('kind')==='posts')return {...base,kind:'posts',page:1,perPage:10,total:0,totalPages:1,nextPage:null,items:[]};
        if(holdList&&!req.prefetch)await new Promise(resolve=>{listRelease=resolve;});
        return {...base,kind:'pages',page:1,perPage:10,total:items.length,totalPages:1,nextPage:null,items};
      }
      if(req.path.endsWith('/seo-scores'))return {...base,kind:'pages',connectionId:site.id,connectionVersion:site.version,scores:items.map((item,i)=>({...item,revision:doc.revision,score:[25,63,92][i]??85,quality:{version:2,level:['poor','poor','good'][i]??'good',score:[25,63,92][i]??85,technicalScore:[30,65,94][i]??90,contentScore:[20,61,90][i]??80,blockers:0,known:18,total:18}}))};
      const id=Number(req.path.match(/\/pages\/(\d+)/)?.[1]);
      if(id){
        const current={...doc,id,title:field(items.find(item=>item.id===id).title),modifiedAt:items[0].modifiedAt,url:site.siteUrl+'/page-'+id};
        if(req.path.endsWith('/preview')){
          return {...base,preview:{...render('<html><head><style>body{font:20px Arial;padding:30px;color:#213043;background:#f8f6f1}h1{font-size:42px}</style></head><body><h1>'+current.title.raw+'</h1><p>Nos prestations</p></body></html>',current.url,{title:current.title.raw,editableHtml:current.content.raw}),revision:doc.revision,scriptsDisabled:true}};
        }
        if(holdDetail&&!req.prefetch)await new Promise(resolve=>{detailRelease=resolve;});
        return {...base,document:current};
      }
    },{wallet:'studio',limit:1390,remaining:1390,nextEligibleAt:null});
    await page.addStyleTag({content:'body{margin:0;background:#0b142c;color:#f1f5ff;font:14px/1.45 Arial,sans-serif}main{padding:16px;height:calc(100dvh - 10px)}'});
    await page.setViewportSize({width:1440,height:940});
    await page.locator('[data-wordpress-seo-score="14"]').filter({hasText:'92/100'}).waitFor();
    await waitForDocument(page,'pages',12);
    await page.waitForLoadState('networkidle');
    assert.equal(requests.filter(req=>req.prefetch&&/\/content\/pages\/\d+$/.test(req.path)).length,1);
    assert.equal(requests.filter(req=>req.prefetch&&req.path.endsWith('/preview')).length,0,'opening a list never warms rendered previews');
    assert.equal(requests.filter(req=>req.prefetch&&req.path.endsWith('/content')).length,0,'opening Pages never reads the Articles list');
    await page.getByText(words.studioBalance.replace('{remaining}','1390'),{exact:true}).waitFor();
    assert.equal(await page.getByText(words.siteEditsRemaining.replace('{remaining}','50').replace('{total}','50'),{exact:true}).count(),0);
    assert.equal(requests.filter(req=>req.method!=='GET').length,0);
    const snapshot=async name=>{
      if(process.env.INRCY_WORDPRESS_SCREENSHOTS){fs.mkdirSync(process.env.INRCY_WORDPRESS_SCREENSHOTS,{recursive:true});await page.locator('[data-wordpress-connection]').screenshot({path:path.join(process.env.INRCY_WORDPRESS_SCREENSHOTS,'wordpress-fluidite-'+name+'.png')});}
    };
    await snapshot('liste-desktop');
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('[data-wordpress-management]').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await snapshot('liste-mobile');
    await page.setViewportSize({width:1440,height:940});
    holdDetail=true;
    await page.getByRole('article',{name:'Accueil',exact:true}).getByRole('button',{name:words.wpEdit,exact:true}).click();
    await page.locator('iframe').contentFrame().getByText('Nos prestations',{exact:true}).waitFor();
    assert.equal(await page.getByText(words.workspaceLoading,{exact:true}).count(),0,'the warmed page is visible while its fresh version is pending');
    await snapshot('page-immediate');
    const text=page.locator('iframe').contentFrame().locator('p[data-inrcy-ready]');
    await text.fill('Nos prestations personnalisées');
    while(!detailRelease)await new Promise(resolve=>setTimeout(resolve,10));
    await Promise.all([page.waitForResponse(response=>/\/pages\/12\?/.test(response.url())),Promise.resolve().then(()=>detailRelease())]);
    assert.equal(await text.textContent(),'Nos prestations personnalisées','the revalidation preserves typing already in progress');
    assert.equal(requests.filter(req=>req.method!=='GET').length,0);
    await page.waitForFunction(()=>document.querySelector('[data-wordpress-management][data-view="detail"]'));
    await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
    await page.waitForFunction(()=>dialogs.length===1);
    await page.evaluate(()=>dialogs.shift().resolve(true));holdDetail=false;
    await page.getByRole('article',{name:'Accueil',exact:true}).waitFor();
    await page.clock.setFixedTime(new Date(Date.now()+60_000));
    holdList=true;
    await page.evaluate(()=>window.reopenSite());
    await page.getByRole('article',{name:'Accueil',exact:true}).waitFor();
    assert.equal(await page.getByText(words.workspaceLoading,{exact:true}).count(),0,'expired freshness revalidates without removing the retained list');
    while(!listRelease)await new Promise(resolve=>setTimeout(resolve,10));
    listRelease();holdList=false;
    await page.waitForResponse(response=>response.url().includes('/content?'));
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

for(const engine of [chromium,webkit])test(engine.name()+' reads Articles only on an explicit visit and keeps overlapping page and article IDs separate',async()=>{
  const browser=await engine.launch();
  try{
    const render=modules()('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview;
    const pageItem={id:12,title:'Accueil',slug:'accueil',status:'publish',modifiedAt:'2026-12-01T10:00:00Z'};
    const posts=Array.from({length:6},(_,i)=>({...pageItem,id:12+i,title:'Actualité '+(i+1),slug:'actualite-'+(i+1)}));
    let releaseArticles,releaseDocument,holdArticles=true;
    const {page,requests,errors}=await openFixture(browser,site,async req=>{
      const base={ok:true,accountId:ACCOUNT};
      if(req.path.endsWith('/content')){
        const kind=req.query.get('kind');
        if(kind==='posts'&&holdArticles)await new Promise(resolve=>{releaseArticles=resolve;});
        return {...base,kind,page:1,perPage:10,totalPages:100,nextPage:2,items:kind==='posts'?posts:[pageItem]};
      }
      const found=/\/content\/(pages|posts)\/(\d+)/.exec(req.path);
      if(found){
        const kind=found[1],id=Number(found[2]),item=kind==='posts'?posts.find(item=>item.id===id):pageItem;
        const current={...doc,kind,id,title:field(item.title),content:field(kind==='posts'?'<p>Nos actualités</p>':'<p>Nos prestations</p>'),modifiedAt:item.modifiedAt,url:site.siteUrl+'/'+item.slug};
        if(req.path.endsWith('/preview'))return {...base,preview:{...render('<html><body><h1>'+item.title+'</h1>'+current.content.raw+'</body></html>',current.url,{title:item.title,editableHtml:current.content.raw}),revision:doc.revision,scriptsDisabled:true}};
        if(!req.prefetch&&kind==='posts')await new Promise(resolve=>{releaseDocument=resolve;});
        return {...base,document:current};
      }
    },{wallet:'studio',limit:2530,remaining:1225,nextEligibleAt:null});
    await waitForDocument(page,'pages',12);
    await page.getByRole('article',{name:'Accueil',exact:true}).waitFor();
    assert.equal(await page.getByText(words.workspaceLoading,{exact:true}).count(),0);
    assert.equal(requests.filter(req=>req.path.endsWith('/content')&&req.query.get('kind')==='posts').length,0);
    assert.equal(requests.filter(req=>req.path.endsWith('/preview')).length,0);
    const articlesRequested=page.waitForRequest(req=>req.url().includes('/content?')&&new URL(req.url()).searchParams.get('kind')==='posts');
    await page.getByRole('button',{name:words.workspace_posts,exact:true}).click();
    assert.notEqual((await articlesRequested).headers().purpose,'prefetch','the first Articles read follows the explicit foreground request');
    while(!releaseArticles)await new Promise(resolve=>setTimeout(resolve,10));
    holdArticles=false;releaseArticles();
    await page.getByRole('article',{name:'Actualité 1',exact:true}).waitFor();
    await waitForDocument(page,'posts',12);
    assert.equal(requests.filter(req=>req.prefetch&&/\/content\/posts\/\d+$/.test(req.path)).length,1);
    assert.equal(requests.filter(req=>!req.prefetch&&req.path.endsWith('/content')&&req.query.get('kind')==='posts').length,1);
    assert.equal(await page.getByText(words.workspaceLoading,{exact:true}).count(),0);
    await page.getByRole('article',{name:'Actualité 1',exact:true}).getByRole('button',{name:words.wpEdit,exact:true}).click();
    await page.locator('iframe').contentFrame().getByText('Nos actualités',{exact:true}).waitFor();
    assert.equal(await page.locator('iframe').contentFrame().getByText('Nos prestations',{exact:true}).count(),0,'same numeric page/article IDs never share a document');
    assert.equal(await page.getByText(words.workspaceLoading,{exact:true}).count(),0);
    assert.equal(requests.filter(req=>req.path.endsWith('/content')&&Number(req.query.get('page'))>1).length,0,'warmup never crawls later pages');
    while(!releaseDocument)await new Promise(resolve=>setTimeout(resolve,10));
    releaseDocument();
    const articleLists=requests.filter(req=>req.path.endsWith('/content')&&req.query.get('kind')==='posts').length;
    await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
    await page.getByRole('button',{name:words.workspace_pages,exact:true}).click();
    await page.getByRole('article',{name:'Accueil',exact:true}).waitFor();
    await page.getByRole('button',{name:words.workspace_posts,exact:true}).click();
    await page.getByRole('article',{name:'Actualité 1',exact:true}).waitFor();
    assert.equal(requests.filter(req=>req.path.endsWith('/content')&&req.query.get('kind')==='posts').length,articleLists,'a genuinely visited article list still reopens from its own cache');
    assert.equal(requests.filter(req=>req.method!=='GET').length,0);
    await page.getByText(words.studioBalance.replace('{remaining}','1225'),{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('read snapshots are memory-only and scope, writes, invalid identity and missing permissions invalidate them',async()=>{
  let failure=null;
  class RequestError extends Error{constructor(code){super(code);this.code=code;}}
  const load=modules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,requestSiteJson:async()=>{if(failure)throw new RequestError(failure);return {ok:true};}}});
  const cache=load('app/dashboard/sites/wordPressReads.ts'),key='private-key';
  const state={ok:true,accountId:ACCOUNT,connection:site,persistence:{ready:true}};
  const list={kind:'pages',items:[],page:1,perPage:10};
  const first=cache.wordPressReadScope('viewer-a',ACCOUNT);
  cache.rememberWordPressState(first,state);cache.rememberWordPressList(key,list);cache.rememberWordPressDocument(key,doc);
  const audit={contentRevision:doc.revision,score:63};cache.rememberWordPressAudit(key,doc,audit);
  assert.equal(cache.recentWordPressAudit(key,doc.revision),audit);assert.equal(cache.recentWordPressAudit(key,'different-revision'),null);
  assert.equal(cache.recentWordPressState(first),state);assert.equal(cache.recentWordPressDocument(key),doc);
  cache.wordPressReadScope('viewer-b',ACCOUNT);
  assert.equal(cache.recentWordPressAudit(key,doc.revision),null);
  assert.equal(cache.recentWordPressState(first),null);assert.equal(cache.recentWordPressDocument(key),null);assert.equal(cache.recentWordPressList(key),null);
  for(const code of [null,'SITE_AUTH_FAILED','SITE_CONNECTION_CHANGED','SITE_ACCOUNT_CHANGED','SITE_PERMISSION_DENIED','SITE_APP_PASSWORD_REQUIRED','SITE_WORKSPACE_PATH_CONFLICT','SITE_CONTENT_UNAVAILABLE']){
    cache.rememberWordPressList(key,list);cache.rememberWordPressDocument(key,doc);failure=code;
    cache.rememberWordPressAudit(key,doc,audit);
    await cache.requestWordPressJson('/api/sites/wordpress',ACCOUNT,new AbortController().signal,code?'GET':'POST',code?undefined:{}).catch(()=>{});
    assert.equal(cache.recentWordPressList(key),null);assert.equal(cache.recentWordPressDocument(key),null);
    assert.equal(cache.recentWordPressAudit(key,doc.revision),null);
  }
  cache.rememberWordPressList(key,list);failure='SITE_TIMEOUT';
  await assert.rejects(cache.requestWordPressJson('/api/sites/wordpress',ACCOUNT,new AbortController().signal),/SITE_TIMEOUT/);
  assert.equal(cache.recentWordPressList(key),list,'transient read failure preserves only the previous read-only snapshot');
  assert.doesNotMatch(fs.readFileSync(choose('app/dashboard/sites/wordPressReads.ts'),'utf8'),/localStorage|sessionStorage/);
});

test('a visited SEO audit opens immediately and background revalidation preserves the new SEO draft',async()=>{
  const browser=await chromium.launch();
  try{
    let hold=false,release;
    const audit={score:63,contentRevision:doc.revision,coverage:{known:1,total:1},findings:[]};
    const {page,requests,errors}=await openFixture(browser,site,async req=>{
      if(req.path.endsWith('/audit')){
        if(hold)await new Promise(resolve=>{release=resolve;});
        return {ok:true,accountId:ACCOUNT,document:doc,audit};
      }
    },{wallet:'studio',limit:1390,remaining:1390,nextEligibleAt:null},false,async page=>{
      // Installing the clock mid-warmup briefly exposes epoch time and can
      // corrupt fixture cache dates. Install before React, then advance below.
      await page.clock.install({time:new Date()});
    });
    const optimize=()=>page.getByRole('article',{name:'Accueil',exact:true}).getByRole('button',{name:words.wpOptimize,exact:true});
    await optimize().click();
    await page.getByRole('button',{name:'Google',exact:true}).click();
    await page.locator('#wordpress-rank-math-snippet textarea').first().waitFor();
    await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
    await page.getByRole('article',{name:'Accueil',exact:true}).waitFor();
    await page.clock.setFixedTime(new Date(Date.now()+60_000));
    hold=true;
    await optimize().click();
    await page.getByRole('button',{name:'Google',exact:true}).click();
    const title=page.locator('#wordpress-rank-math-snippet textarea').first();
    await title.waitFor();
    assert.equal(await page.getByText(words.workspaceLoading,{exact:true}).count(),0,'visited analysis is readable while its new audit is pending');
    await title.fill('Nos prestations sur mesure');
    while(!release)await new Promise(resolve=>setTimeout(resolve,10));
    const refreshed=page.waitForResponse(response=>response.url().includes('/pages/12/audit?'));
    release();await refreshed;
    assert.equal(await title.inputValue(),'Nos prestations sur mesure');
    assert.equal(requests.filter(req=>req.path.endsWith('/audit')).length,2);
    assert.equal(requests.filter(req=>req.method!=='GET').length,0);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('WordPress GET reads and cancellation work without newer AbortSignal APIs or Intl.Segmenter',async()=>{
  const browser=await chromium.launch();
  try{
    let release;
    const {page,requests,errors}=await openFixture(browser,site,async req=>{
      if(req.path.endsWith('/pages/99')){await new Promise(resolve=>{release=resolve;});return {ok:true,accountId:ACCOUNT,document:{...doc,id:99}};}
    });
    await page.evaluate(()=>{
      for(const name of ['any','timeout'])Object.defineProperty(AbortSignal,name,{configurable:true,value:undefined});
      Object.defineProperty(Intl,'Segmenter',{configurable:true,value:undefined});
    });
    assert.equal(await page.evaluate(async account=>{
      const {requestWordPressJson}=load('wordPressReads');
      return (await requestWordPressJson('/api/sites/wordpress',account,new AbortController().signal)).ok;
    },ACCOUNT),true);
    const requested=page.waitForRequest(req=>req.url().includes('/pages/99?'));
    await page.evaluate(account=>{
      window.readStop=new AbortController();window.readResult=null;
      load('wordPressReads').requestWordPressJson('/api/sites/wordpress/content/pages/99?connectionId=connection&connectionVersion=1',account,window.readStop.signal)
        .then(()=>window.readResult='unexpected-success',()=>window.readResult=window.readStop.signal.aborted?'cancelled':'failed');
    },ACCOUNT);
    await requested;
    await page.evaluate(()=>readStop.abort());
    await page.waitForFunction(()=>window.readResult==='cancelled');
    release();
    assert.equal(requests.filter(req=>req.method!=='GET').length,0);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test('expired theme snapshots stay visible during revalidation, preserve typing and survive transient refresh errors',async()=>{
  const browser=await chromium.launch();
  try{
    const render=modules()('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview;
    const current={...doc,url:site.siteUrl+'/accueil',modifiedAt:'2026-12-01T10:00:00Z'};
    let hold=false,fail=false,release,previewReads=0;
    const {page,errors}=await openFixture(browser,site,async req=>{
      if(req.path.endsWith('/pages/12'))return {ok:true,accountId:ACCOUNT,document:current};
      if(req.path.endsWith('/preview')){
        previewReads++;
        if(hold)await new Promise(resolve=>{release=resolve;});
        if(fail)return {ok:false,code:'SITE_TIMEOUT'};
        const heading=hold?'Thème actualisé':'Thème complet';
        return {ok:true,accountId:ACCOUNT,preview:{...render('<html><body><h1>'+heading+'</h1><p>Nos prestations</p></body></html>',current.url,{title:current.title.raw,editableHtml:current.content.raw}),revision:doc.revision,scriptsDisabled:true}};
      }
    });
    await page.getByRole('article',{name:'Accueil',exact:true}).getByRole('button',{name:words.wpEdit,exact:true}).click();
    await page.locator('iframe').contentFrame().getByText('Thème complet',{exact:true}).waitFor();
    await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
    await page.getByRole('article',{name:'Accueil',exact:true}).waitFor();
    await page.clock.setFixedTime(new Date(Date.now()+60_000));
    hold=true;
    await page.getByRole('article',{name:'Accueil',exact:true}).getByRole('button',{name:words.wpEdit,exact:true}).click();
    const frame=page.locator('iframe').contentFrame();
    await frame.getByText('Thème complet',{exact:true}).waitFor();
    assert.equal(await page.getByText(words.workspaceLoading,{exact:true}).count(),0);
    const paragraph=frame.locator('p[data-inrcy-ready]');
    await paragraph.fill('Nos prestations personnalisées');
    while(!release)await new Promise(resolve=>setTimeout(resolve,10));
    const refreshed=page.waitForResponse(response=>response.url().includes('/pages/12/preview?'));
    release();await refreshed;
    assert.equal(await paragraph.textContent(),'Nos prestations personnalisées');
    assert.equal(await frame.getByText('Thème actualisé',{exact:true}).count(),0,'refresh cannot replace the canvas during an edit');
    await page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
    await page.waitForFunction(()=>dialogs.length===1);await page.evaluate(()=>dialogs.shift().resolve(true));
    hold=false;fail=true;
    await page.clock.setFixedTime(new Date(await page.evaluate(()=>Date.now())+60_000));
    const failed=page.waitForResponse(response=>response.url().includes('/pages/12/preview?'));
    await page.getByRole('article',{name:'Accueil',exact:true}).getByRole('button',{name:words.wpEdit,exact:true}).click();
    await page.locator('iframe').contentFrame().getByText('Thème actualisé',{exact:true}).waitFor();
    await failed;
    await page.locator('iframe').contentFrame().getByText('Thème actualisé',{exact:true}).waitFor();
    assert.equal(await page.getByText(words.workspaceLoading,{exact:true}).count(),0);
    assert.ok(previewReads>=3);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

for(const engine of [chromium,webkit])test(engine.name()+' reopens a recently verified published editor without new API reads, expires without sliding and clears on denial',async()=>{
  const browser=await engine.launch();
  try{
    const render=modules()('lib/sites/wordpressPreviewDocument.ts').sanitizeWordPressPreview;
    const item={id:12,title:'Accueil',slug:'accueil',status:'publish',modifiedAt:'2026-12-01T10:00:00Z',url:site.siteUrl+'/accueil/'};
    const current={...doc,modifiedAt:item.modifiedAt,url:item.url};
    const preview={...render('<html><body><p>Nos prestations</p></body></html>',item.url,{editableHtml:current.content.raw}),revision:current.revision,scriptsDisabled:true};
    const base={ok:true,accountId:ACCOUNT};
    let denied=false;
    const {page,requests,errors}=await openFixture(browser,site,req=>{
      if(req.path.endsWith('/content'))return {...base,kind:'pages',page:1,perPage:10,totalPages:1,items:[item]};
      if(req.path.endsWith('/pages/12')){
        if(req.prefetch)return {ok:false,code:'SITE_TIMEOUT'};
        if(denied)return {ok:false,code:'SITE_PERMISSION_DENIED'};
        return {...base,document:current,preview};
      }
      if(req.path.endsWith('/preview'))return {...base,preview};
    });
    const open=()=>page.getByRole('article',{name:'Accueil',exact:true}).getByRole('button',{name:words.wpEdit,exact:true}).click();
    const back=()=>page.getByRole('button',{name:words.workspaceBack,exact:true}).click();
    const ready=()=>page.locator('[data-wordpress-canvas="theme"][aria-busy=false]').waitFor();
    const reads=()=>requests.filter(req=>!req.prefetch && req.path.includes('/pages/12'));
    await open();await ready();
    const start=await page.evaluate(()=>Date.now());
    assert.equal(reads().length,1);
    await back();
    await page.clock.setFixedTime(new Date(start+30000));
    await open();await ready();
    assert.equal(reads().length,1,'fresh theme and document must both be reused');
    await back();
    await page.clock.setFixedTime(new Date(start+50000));
    denied=true;
    await open();
    await page.getByText(words.connectionErrorPermissions,{exact:true}).waitFor();
    assert.equal(reads().filter(req=>req.path.endsWith('/pages/12')).length,2);
    assert.equal(await page.locator('iframe').count(),0);
    assert.equal(requests.filter(req=>req.method!=='GET').length,0);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
