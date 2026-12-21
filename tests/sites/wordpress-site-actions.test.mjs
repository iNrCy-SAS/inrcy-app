import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const origin='https://owned.example/atelier/';
const endpoint='https://app.example/api/sites/wordpress/overview';
const connectionId='30000000-0000-4000-8000-000000000004';
const target={connectionId,connectionVersion:2};
const revision='a'.repeat(64),next='b'.repeat(64),undo='c'.repeat(64),restored='d'.repeat(64);
const ref={kind:'pages',id:12},other={kind:'posts',id:17};
const pathFor=ref=>'inrcy-site/v1/'+ref.kind+'/'+ref.id+'/structure';
const heading={type:'heading',key:'heading:0',label:'Éditeur',before:'h3',after:'h2'};
const alt={type:'alt',key:'alt:1',label:'Atelier',before:'',after:'Équipe et matériel'};
const link={type:'link',key:'link:2',label:'Contact',before:'http://owned.example/atelier/contact/',after:origin+'contact/'};
const initial={version:1,revision,undo:null,changes:[heading,alt,link]};
const after={version:1,revision:next,undo,changes:[link]};
const job={...ref,revision,keys:[heading.key,alt.key]},following={...job,...other};
const inverse={...ref,revision:next,undo};
const postBody=(jobs=[job])=>({...target,jobs,confirm:true});
const field=value=>({raw:value,rendered:value});
const publicHtml='<html lang="fr"><head><title>Atelier</title></head><body><main><h1>Atelier</h1>'
  +'<h3>Éditeur</h3><p>Notre atelier accueille les visiteurs. SECRET_TEST</p><img src="/a.png">'
  +'<a href="../contact/">Contact local</a><a href="'+origin+'contact/#details">Même lien</a>'
  +'<a href="'+origin+'contact/?q=private">Recherche</a><a href="'+origin+'SECRET_TEST">Masqué</a>'
  +'<a href="https://external.example/">Externe</a></main></body></html>';

class WordPressConnectorError extends Error{constructor(code){super(code);this.code=code;}}
const baseAccess=modules({
  './adminPilotAccess':{},'./professionalAccess':{},'./siteProfessionalCreation':{},'./siteProfessionalPublicationPolicy':{},
  './siteProjectLimits':{SITE_PROJECT_HTTP_MAX_BYTES:20_000_000},'next/server':{NextResponse:Response},
  '@/lib/multicompte/server':{},'@/lib/rateLimit':{},'./poolContracts':{WordPressPoolError:class extends Error{}},
  './publishingContracts':{SitePublishError:class extends Error{}},'./wordpress':{WordPressConnectorError},
})('lib/sites/access.ts');
const {SiteApiError}=baseAccess;

// Keep the real route, body limits, connection and account guards, content
// parser, public SEO inspection and plugin contract. All I/O is local.
function loadFixture(){
  let state;
  const access={...baseAccess,
    async requireSiteAccess(){
      const call=++state.accessChecks;
      if(state.noAccess)throw new SiteApiError('SITE_ACCESS_DENIED',403);
      return {actorId:state.actorChangeAt===call?'new-actor':'actor',accountId:state.accountChangeAt===call?'new-account':ACCOUNT};
    },
    async requireSiteMutation(){return state.limited?baseAccess.siteJson({ok:false,code:'SITE_RATE_LIMITED'},429):null;},
  };
  const connection={
    id:connectionId,version:2,credential_enc:'local-placeholder',
    snapshot:{siteUrl:origin,apiStyle:'pretty'},
  };
  const credentials={siteUrl:origin};
  const wordpress={WordPressConnectorError,
    async withWordPressRestSession(auth,options,execute){
      state.sessions.push({auth,options});
      let written=false;
      return execute({
        siteUrl:origin,capabilities:{editPages:true,editPosts:true,publishPages:state.publish,publishPosts:state.publish},
        redact:v=>v.replaceAll('SECRET_TEST','[hidden]'),containsSecret:v=>v.includes('SECRET_TEST'),
        async get(path,params){
          state.reads.push({path,params});
          if(path.startsWith('wp/v2/'))return {status:state.docStatus??200,data:path.includes('/posts/')?
            {...state.page,id:other.id,type:'post',link:origin+'article/'}:state.page};
          if(!written&&state.beforeError)throw state.beforeError;
          if(written&&state.readbackLost)throw Error('response lost');
          const value=written&&state.readback!==undefined?state.readback:state.remote.get(path);
          return {status:(written?state.readbackStatus:state.beforeStatus)??200,data:structuredClone(value)};
        },
        async post(path,body){
          state.posts.push({path,body:structuredClone(body)});written=true;
          if(state.writeStatus)return {status:state.writeStatus,data:{}};
          const updated=body.undo?{...initial,revision:restored}:after;
          state.remote.set(path,updated);
          if(state.responseLost)throw new WordPressConnectorError('WP_TIMEOUT');
          return {status:200,data:{
            version:1,revision:updated.revision,applied:body.keys??job.keys,...(body.undo?{}:{undo}),...state.receipt,
          }};
        },
      });
    },
  };
  const load=modules({
    './access':access,'@/lib/sites/access':access,'./wordpress':wordpress,'@/lib/sites/wordpress':wordpress,
    './store':{async readWordPressStoredConnection(accountId,privateRead){
      state.connectionReads.push({accountId,privateRead});
      if(state.offline)return null;
      return !privateRead&&state.changeConnection?{...connection,version:3}:connection;
    }},
    './credentials':{decryptSiteCredentials(scope){
      state.decryptions.push(scope);return state.wrongSite?{siteUrl:'https://external.example/'}:credentials;
    }},
    './remoteHttp':{
      validatePublicHttpsUrl:input=>new URL(input),
      async requestPublicHttpsText(url){
        state.publicUrls.push(url);
        return {status:state.publicStatus??200,headers:new Headers(),text:state.html??publicHtml};
      },
    },
    '@/lib/sites/siteWordPressStorage':{siteWordPressTable(accountId,table){
      const filter={accountId,table};state.guards.push(filter);
      return {
        select(column){filter.column=column;return this;},
        eq(name,value){filter[name]=value;return this;},in(name,values){filter[name]=values;return this;},
        async limit(limit){filter.limit=limit;
          if(state.abortAtGuard)state.controller.abort();
          return {data:state.active?[{id:'pending'}]:[],error:state.storageError?{message:'SECRET_TEST'}:null};},
      };
    }},
  });
  const api=load('lib/sites/wordpressSiteActions.ts');
  const route=load('app/api/sites/wordpress/overview/route.ts');
  function reset(options={}){
    state={
      publish:true,reads:[],posts:[],sessions:[],publicUrls:[],accessChecks:0,guards:[],connectionReads:[],decryptions:[],
      remote:new Map([[pathFor(ref),initial],[pathFor(other),initial]]),controller:new AbortController(),
      page:{id:12,type:'page',status:'publish',link:origin+'accueil/',title:field('Atelier'),excerpt:field('Notre équipe.'),
        content:field('<h3>Éditeur</h3><p>Notre atelier accueille les visiteurs.</p>'),inrcy_site:'1.1.0'},
      ...options,
    };
    return state;
  }
  async function send(method,body){
    const url=method==='GET'?endpoint+'?'+new URLSearchParams({...target,...ref,...body}):endpoint;
    const request=new Request(url,{method,signal:state.controller.signal,
      ...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})});
    const response=await route[method](request);
    const data=await response.json();
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.doesNotMatch(JSON.stringify(data),/SECRET_TEST|local-placeholder/);
    return {status:response.status,...data};
  }
  return {api,reset,get:query=>send('GET',query),send:body=>send('POST',body),post:jobs=>send('POST',postBody(jobs)),credentials};
}

// Transpile the production module graph once. These top-level cases are
// sequential and each request scenario creates fresh in-memory boundaries.
const fixture=loadFixture();

test('structure accepts only the versioned heading, library alt and same-installation HTTP upgrade contract',()=>{
  const {api}=fixture;
  const parse=data=>api.parseStructure(data,{siteUrl:origin,containsSecret:text=>text.includes('SECRET_TEST')});
  assert.deepEqual(parse(initial),{revision,changes:initial.changes,undo:null});
  assert.deepEqual(parse(after),{revision:next,changes:[link],undo});
  for(const item of [null,{},[],{...initial,version:2},{...initial,revision:'a'},{...initial,undo:'bad'},
    {...initial,changes:[heading,heading]},{...initial,changes:Array(101).fill(alt)}])assert.equal(parse(item),null);
  for(const change of [
    {...heading,key:'heading:100'},{...heading,key:'alt:0'},{...heading,before:'h1'},{...heading,after:'h1'},
    {...heading,before:'h4',after:'h5'},{...heading,after:'h3'},{...heading,label:'a'.repeat(161)},
    {...alt,before:'Décorative'},{...alt,after:' '},{...alt,after:'a'.repeat(501)},{...alt,label:'SECRET_TEST'},
    {...alt,after:'SECRET_TEST'},{...alt,after:'text\u0000'},{...link,after:origin+'other/'},
    ...['owned.example/other/','owned.example/atelier/../other/','owned.example/atelier/a?x=1',
      'owned.example/atelier/a#part','external.example/atelier/a','u:p@owned.example/atelier/a',
      'owned.example/atelier/SECRET_TEST'].map(path=>({...link,before:'http://'+path,after:'https://'+path})),
  ])assert.equal(parse({...initial,changes:[change]}),null,JSON.stringify(change));
});

test('inspection uses a private authenticated session, current document and public audit, never forwards protected credentials',async()=>{
  const f=fixture,s=f.reset();
  s.page.inrcy_native_seo={revision:next,title:'',description:'',canUndo:false,titleSupported:true};
  const result=await f.get();
  assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.accountId,ACCOUNT);
  assert.deepEqual(s.reads.map(r=>r.path),['wp/v2/pages/12',pathFor(ref)]);
  assert.equal(s.reads[0].params.context,'edit');assert.ok(s.reads[0].params._fields.split(',').includes('inrcy_site'));
  assert.deepEqual(s.publicUrls,[s.page.link]);assert.equal(s.accessChecks,2);
  assert.equal(s.sessions.length,1);
  assert.notEqual(s.sessions[0].auth,f.credentials);
  assert.deepEqual(f.credentials,{siteUrl:origin});
  assert.deepEqual(s.sessions[0].auth,{...f.credentials,requireCompanion:true});
  assert.ok(!JSON.stringify(result).includes('requireCompanion'));
  assert.equal(s.sessions[0].options.interactiveRead,true);assert.equal(s.sessions[0].options.knownApiStyle,'pretty');
  assert.deepEqual(s.decryptions,[{provider:'wordpress',accountId:ACCOUNT,connectionId}]);
  const {page}=result;
  assert.equal(page.access,'ready');assert.deepEqual(page.structure.changes,initial.changes);
  assert.equal(page.meta.native,true);assert.equal(page.meta.revision,next);
  assert.ok(page.issues.includes('SEO_HEADING_ORDER'));assert.ok(page.issues.includes('SEO_IMAGE_ALT'));
  assert.ok(Number.isInteger(page.score));assert.deepEqual(page.links,[origin+'contact/']);
  assert.deepEqual(s.posts,[]);
});

test('inspection distinguishes missing, unreadable and unavailable companion from read-only, nonpublic and redacted content',async()=>{
  const f=fixture;
  for(const [options,access]of [[{publish:false},'read'],[{beforeStatus:404},'install'],[{beforeStatus:403},'unavailable'],[{beforeError:Error('offline')},'unavailable']]){
    const s=f.reset(options),result=await f.get();
    assert.equal(result.page.access,access);assert.equal(result.page.structure,null);
    if(!s.publish)assert.equal(s.reads.length,1);
    assert.deepEqual(s.posts,[]);
  }
  for(const patch of [{status:'draft'},{status:'private'},{content:field('SECRET_TEST')},{link:null}]){
    const s=f.reset();Object.assign(s.page,patch);
    assert.equal((await f.get()).page,null);assert.equal(s.reads.length,1);assert.deepEqual(s.publicUrls,[]);
  }
  const s=f.reset({publicStatus:503});s.remote.set(pathFor(ref),after);
  const {page}=await f.get();assert.equal(page.score,null);assert.deepEqual(page.structure.changes,[]);
  assert.equal(page.structure.undo,undo);assert.equal(page.editorial,false);
  f.reset({docStatus:403});assert.equal((await f.get()).code,'SITE_PERMISSION_DENIED');
  f.reset({docStatus:404});assert.equal((await f.get()).code,'SITE_CONTENT_UNAVAILABLE');
});

const publicHeadings=html=>publicHtml.replace('<h3>Éditeur</h3>',html);
test('only observed heading gaps are offered, even when the theme supplies valid intermediate titles or the audit reports another issue',async()=>{
  const f=fixture;
  for(const [html,warning] of [
    ['<h2>Présentation</h2><h3>Éditeur</h3>',false],
    ['<h2>Présentation</h2><h3>Éditeur</h3><h5>Autre saut</h5>',true],
    ['<h2>Présentation</h2><h3>Éditeur</h3><h2>Présentation</h2>',true],
    ['<h3>Autre libellé</h3>',true],
    ['<h4>Éditeur</h4>',true],
    ['<h3>Éditeur</h3><h3>Éditeur</h3>',true],
    ['<h3>Éditeur</h3><h2>Éditeur</h2>',false],
    ['<h3>Éditeur</h3><h4>Enfant protégé</h4>',true],
    ['<h3>Éditeur</h3><p>'+'x'.repeat(150001)+'</p>',true],
  ]){
    const s=f.reset({html:publicHeadings(html)});
    s.remote.set(pathFor(ref),{...initial,undo});
    const {page}=await f.get();
    assert.deepEqual(page.structure.changes,[alt,link],html.slice(0,100));
    assert.equal(page.structure.undo,undo);
    if(warning)assert.ok(page.issues.includes('SEO_HEADING_ORDER'));
    assert.equal(s.publicUrls.length,1);
  }
});

test('a genuine jump is repaired with siblings and dependent children, but cannot move the same gap onto an unselected child',async()=>{
  const f=fixture;
  const child={...heading,key:'heading:3',before:'h4',after:'h3',label:'Directeur de la publication'};
  const sibling={...heading,key:'heading:4',label:'Contact'};
  const s=f.reset({html:publicHeadings('<h3>Éditeur</h3><h4>Directeur de la publication</h4><h3>Contact</h3>')});
  const changes=[heading,alt,link,child,sibling];
  s.remote.set(pathFor(ref),{...initial,changes});
  const {page}=await f.get();
  assert.deepEqual(page.structure.changes,changes);
  assert.equal((await f.post([{...job,keys:[heading.key]}])).results[0].outcome,'conflict');
  assert.equal((await f.post([{...job,keys:[child.key]}])).results[0].outcome,'conflict');
  assert.equal(s.posts.length,0);
  const keys=[heading.key,child.key,sibling.key];
  assert.equal((await f.post([{...job,keys}])).results[0].outcome,'verified');
  assert.deepEqual(s.posts,[{path:pathFor(ref),body:{revision,keys}}]);
});

test('a template change after review blocks the stale heading batch without affecting independent ALT, link and undo operations',async()=>{
  const f=fixture,s=f.reset();
  assert.deepEqual((await f.get()).page.structure.changes,initial.changes);
  s.html=publicHeadings('<h2>Présentation</h2><h3>Éditeur</h3>');
  assert.equal((await f.post()).results[0].outcome,'conflict');
  s.publicStatus=503;
  assert.equal((await f.post()).results[0].outcome,'conflict');
  assert.equal(s.posts.length,0);assert.equal(s.publicUrls.length,3);
  const keys=[alt.key,link.key];
  assert.equal((await f.post([{...job,keys}])).results[0].outcome,'verified');
  assert.equal((await f.post([inverse])).results[0].outcome,'verified');
  assert.equal(s.publicUrls.length,3,'no additional public request for unrelated work');
  assert.deepEqual(s.posts.map(p=>p.body),[{revision,keys},{revision:next,undo}]);
});

test('malformed, unconfirmed, duplicate and excessive jobs are rejected before contacting WordPress',async()=>{
  const f=fixture;
  for(const confirm of [false,null,1,'true']){
    const s=f.reset();assert.equal((await f.send({...postBody(),confirm})).code,'SITE_PUBLISHED_CONFIRMATION_REQUIRED');assert.equal(s.sessions.length,0);
  }
  for(const input of ['{',postBody([]),postBody([job,job]),postBody([job,{...following,id:job.id}]),
    postBody(Array.from({length:5},(_,i)=>({...job,id:i+1}))),{...postBody(),extra:'content'},
    ...[{id:0},{id:'12/structure'},{kind:'media'},{revision:'bad'},{keys:[]},{keys:['heading:0','heading:0']},
      {keys:['heading:100']},{keys:['link:0/../']},{keys:Array(101).fill('heading:0')},{keys:[null]},
      {undo},{after:'arbitrary replacement'}].map(value=>postBody([{...job,...value}])),postBody([{...inverse,undo:'bad'}]),
  ]){
    const s=f.reset(),result=await f.send(input);
    assert.equal(result.code,'SITE_INVALID_REQUEST',JSON.stringify(input));assert.equal(s.sessions.length,0);
  }
  const s=f.reset();assert.equal((await f.send(JSON.stringify({...postBody(),extra:'x'.repeat(17000)}))).status,413);
  assert.equal(s.sessions.length,0);
});

test('apply forwards only approved keys, independently verifies the revision and token, and undo is single-use',async()=>{
  const f=fixture,s=f.reset();
  const applied=await f.post();
  assert.deepEqual(applied.results,[{...ref,outcome:'verified'}]);assert.equal(applied.accountId,ACCOUNT);
  assert.deepEqual(s.posts,[{path:pathFor(ref),body:{revision,keys:job.keys}}]);
  assert.deepEqual(s.reads.map(r=>r.path),[pathFor(ref),'wp/v2/pages/12',pathFor(ref)]);
  assert.deepEqual(s.guards,[{accountId:ACCOUNT,table:'changes',column:'id',account_id:ACCOUNT,site_url:origin,
    content_kind:'pages',content_id:12,status:['applying','reconcile_required'],limit:1}]);
  assert.equal((await f.post()).results[0].outcome,'conflict');assert.equal(s.posts.length,1);
  assert.equal((await f.post([{...inverse,undo:restored}])).results[0].outcome,'conflict');assert.equal(s.posts.length,1);
  assert.equal((await f.post([inverse])).results[0].outcome,'verified');
  assert.deepEqual(s.posts[1],{path:pathFor(ref),body:{revision:next,undo}});
  assert.equal((await f.post([inverse])).results[0].outcome,'conflict');assert.equal(s.posts.length,2);
});

test('connections, account switches, pending reconciliation and storage failures block a write or withhold stale results',async()=>{
  const f=fixture;
  for(const [options,code]of [
    [{noAccess:true},'SITE_ACCESS_DENIED'],[{limited:true},'SITE_RATE_LIMITED'],[{offline:true},'SITE_NOT_CONNECTED'],
    [{wrongSite:true},'SITE_ENCRYPTION_UNAVAILABLE'],[{actorChangeAt:2},'SITE_ACCOUNT_CHANGED'],
    [{accountChangeAt:2},'SITE_ACCOUNT_CHANGED'],[{changeConnection:true},'SITE_CONNECTION_CHANGED'],
    [{active:true},'SITE_RECONCILIATION_REQUIRED'],[{storageError:true},'SITE_STORAGE_UNAVAILABLE'],
    [{beforeError:new WordPressConnectorError('WP_TIMEOUT')},'SITE_TIMEOUT'],
  ]){
    const s=f.reset(options);assert.equal((await f.post()).code,code,JSON.stringify(options));assert.deepEqual(s.posts,[]);
  }
  let s=f.reset();assert.equal((await f.send({...postBody(),connectionVersion:3})).code,'SITE_CONNECTION_CHANGED');assert.equal(s.sessions.length,0);
  s=f.reset({actorChangeAt:2});const stale=await f.get();assert.equal(stale.code,'SITE_ACCOUNT_CHANGED');assert.equal(stale.page,undefined);
  s=f.reset({abortAtGuard:true});assert.equal((await f.post()).ok,false);assert.equal(s.posts.length,0);
  s=f.reset({accountChangeAt:3});const result=await f.post([job,following]);
  assert.equal(result.code,'SITE_ACCOUNT_CHANGED');assert.equal(result.results,undefined);assert.equal(s.posts.length,1);
  assert.equal(s.posts[0].path,pathFor(ref));
});

test('an unoffered key or stale revision cannot be sent, a clean refusal stops the batch, and each next document is checked anew',async()=>{
  const f=fixture;
  for(const patch of [{keys:['heading:2']},{revision:next}]){
    const s=f.reset();assert.equal((await f.post([{...job,...patch}])).results[0].outcome,'conflict');assert.equal(s.posts.length,0);
  }
  for(const status of [400,401,403,404,422]){
    const s=f.reset({writeStatus:status});assert.deepEqual((await f.post([job,following])).results,[{...ref,outcome:'refused'}]);
    assert.equal(s.posts.length,1);assert.equal(s.reads.length,2);
  }
  let s=f.reset({writeStatus:409});assert.equal((await f.post()).results[0].outcome,'conflict');assert.equal(s.posts.length,1);
  s=f.reset();const result=await f.post([{...job,revision:next},following]);
  assert.deepEqual(result.results,[{...ref,outcome:'conflict'},{...other,outcome:'verified'}]);
  assert.deepEqual(s.posts,[{path:pathFor(other),body:{revision,keys:following.keys}}]);
});

test('a lost apply response never triggers a retry or the next job, and a fresh GET recovers the inverse',async()=>{
  const f=fixture,s=f.reset({responseLost:true});
  assert.deepEqual((await f.post([job,following])).results,[{...ref,outcome:'uncertain'}]);assert.equal(s.posts.length,1);
  s.responseLost=false;
  assert.equal((await f.post()).results[0].outcome,'conflict');assert.equal(s.posts.length,1);
  const view=await f.get();assert.equal(view.page.structure.undo,undo);assert.equal(view.page.structure.revision,next);
  assert.equal((await f.post([inverse])).results[0].outcome,'verified');assert.equal(s.posts.length,2);
});

test('invalid or contradictory apply receipts and independent read failures stay uncertain, without repeating POST',async()=>{
  const f=fixture;
  for(const options of [
    {writeStatus:500},{readbackLost:true},{readbackStatus:403},{readback:initial},{readback:{...after,undo:null}},{readback:{...after,undo:restored}},
    ...[{version:2},{revision},{revision:'x'},{undo:null},{undo:'bad'},{applied:null},{applied:[]},
      {applied:['heading:0']},{applied:['heading:0','heading:0']},{applied:['heading:0','link:2']}].map(receipt=>({receipt})),
  ]){
    const s=f.reset(options);
    assert.deepEqual((await f.post([job,following])).results,[{...ref,outcome:'uncertain'}],JSON.stringify(options));
    assert.equal(s.posts.length,1);
  }
});

test('undo also requires a valid non-empty receipt, a new revision and a consumed token, even after response loss',async()=>{
  const f=fixture;
  for(const options of [
    {responseLost:true},{readbackLost:true},{readback:{...initial,revision:restored,undo:revision}},
    {readback:{...initial,revision:restored,undo}},{receipt:{undo:revision}},
    ...[[],[null],['invalid'],['heading:0','heading:0'],['heading:100'],Array(101).fill('heading:0')].map(applied=>({receipt:{applied}})),
  ]){
    const s=f.reset(options);s.remote.set(pathFor(ref),after);
    assert.deepEqual((await f.post([inverse,following])).results,[{...ref,outcome:'uncertain'}],JSON.stringify(options));
    assert.equal(s.posts.length,1);
    assert.equal((await f.post([inverse])).results[0].outcome,'conflict');assert.equal(s.posts.length,1);
  }
});
