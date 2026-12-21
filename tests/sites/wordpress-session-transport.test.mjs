import {test as nodeTest} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as https from 'node:https';
import * as net from 'node:net';
import {randomUUID} from 'node:crypto';
import {EventEmitter,once} from 'node:events';
import {modules,choose} from './page-selection.fixture.mjs';

const test=(name,run)=>nodeTest(name,{timeout:5000},run);

const hostname='mail.fixture.example',origin='https://'+hostname;
// Deliberately public synthetic fixtures, trusted only by the local adapter.
// Production options and pool names retain the original validated destination.
const ca=fs.readFileSync(choose('tests/mail-security/fixtures/ca.pem'));
const key=fs.readFileSync(choose('tests/mail-security/fixtures/server-key.pem'));
const cert=fs.readFileSync(choose('tests/mail-security/fixtures/server.pem'));
const untrusted=fs.readFileSync(choose('tests/mail-security/fixtures/self-signed.pem'));
const authA='Basic '+Buffer.from('fixture-a:synthetic-a').toString('base64');
const authB='Basic '+Buffer.from('fixture-b:synthetic-b').toString('base64');
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
const json=(response,value={ok:true})=>{response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify(value));};

/** Real HTTPS/Agent implementation. Only socket establishment is redirected to
 * loopback after checking every original production request option. This keeps
 * IP+SNI pool keys meaningful and never relaxes certificate verification. */
async function fixture(t,{lookup,respond,invalidCertificate=false}={}){
  const sockets=new Set(),sessions=new Set(),requests=[],received=[],servernames=[],agents=[],created=new EventEmitter();
  let connectionCount=0,queries=0;
  const server=https.createServer({key,cert:invalidCertificate?untrusted:cert},(request,response)=>{
    received.push({path:request.url,method:request.method,host:request.headers.host,authorization:request.headers.authorization,socket:request.socket});
    if(respond)respond(request,response);else json(response,{path:request.url});
  });
  server.on('connection',socket=>{connectionCount++;sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
  server.on('secureConnection',socket=>servernames.push(socket.servername));
  server.on('tlsClientError',()=>{});
  // Named pipes avoid the workstation's HTTPS interception on Windows, just
  // like the existing local mail fixture. No trust store is modified.
  const pipe=process.platform==='win32'?'\\\\.\\pipe\\inrcy-wp-read-'+randomUUID():undefined;
  await new Promise((resolve,reject)=>{server.once('error',reject);if(pipe)server.listen(pipe,resolve);else server.listen(0,'127.0.0.1',resolve);});
  const port=pipe?undefined:server.address().port;
  t.after(async()=>{
    for(const session of sessions)session.close();
    for(const agent of agents)agent.destroy();
    for(const socket of sockets)socket.destroy();
    await new Promise(resolve=>server.close(resolve));
  });
  class LocalAgent extends https.Agent{
    constructor(options){super(options);agents.push(this);assert.equal(options.keepAlive,true);assert.equal(options.maxSockets,1);assert.equal(options.maxFreeSockets,1);}
    createConnection(options,callback){
      assert.equal(options.rejectUnauthorized,true);assert.equal(options.minVersion,'TLSv1.2');
      assert.equal(typeof options.checkServerIdentity,'function');
      assert.ok(['8.8.8.8','9.9.9.9'].includes(options.host??options.hostname));
      return super.createConnection({...options,...(pipe?{socket:net.connect(pipe)}:{host:'127.0.0.1',hostname:'127.0.0.1',port}),ca},callback);
    }
  }
  const api=modules({
    'node:dns/promises':{async lookup(name,options){
      queries++;assert.deepEqual(options,{all:true,verbatim:true});
      return lookup?lookup(name,queries):[{address:'8.8.8.8',family:4}];
    }},
    'node:https':{Agent:LocalAgent,request(options,callback){
      assert.ok(['8.8.8.8','9.9.9.9'].includes(options.hostname));assert.equal(options.family,4);assert.equal(options.port,443);
      assert.equal(options.headers.Host,options.servername);assert.equal(options.rejectUnauthorized,true);
      assert.equal(options.minVersion,'TLSv1.2');assert.equal(options.maxHeaderSize,16*1024);
      assert.equal(options.headers['Accept-Encoding'],'identity');
      assert.equal(options.headers['User-Agent'],'iNrCy-WordPress-Connector/1.0');
      assert.equal(typeof options.checkServerIdentity,'function');
      const request=https.request(options.agent===false?{...options,...(pipe?{socket:net.connect(pipe)}:{hostname:'127.0.0.1',port}),ca}:options,callback);
      requests.push({options,request});created.emit('request');return request;
    }},
  })('lib/sites/remoteHttp.ts');
  return {api,requests,received,servernames,agents,
    session(){const session=api.createPublicHttpsJsonSession();sessions.add(session);return session;},
    async created(count){while(requests.length<count)await once(created,'request');},
    get queries(){return queries;},get connectionCount(){return connectionCount;},get sockets(){return sockets;},
  };
}

const credentials={siteUrl:origin+'/',username:'editor',applicationPassword:'a'.repeat(24)};
const proofPath='/wp-json/wp/v2/users/me/application-passwords/introspect', identityPath='/wp-json/wp/v2/users/me';
const documentPath='/wp-json/wp/v2/pages/42';
const identity={id:1,capabilities:{edit_pages:true,publish_pages:true}};
const proof={uuid:'10000000-0000-4000-8000-000000000001'};

test('every connected editor session checks the current plugin version and page rights before content access',async()=>{
 const {SitesRemoteHttpError,validatePublicHttpsUrl}=modules()('lib/sites/remoteHttp.ts');
 let profile=identity;
 const calls=[];
 const requestJson=async input=>{
   const url=new URL(input),path=url.pathname;calls.push(path);
   if(path===identityPath)assert.ok(url.searchParams.get('_fields').split(',').includes('inrcy_site_companion'));
   const data=path==='/wp-json/'?{namespaces:['wp/v2']}:path===identityPath?profile:path===proofPath?proof:[];
   return {status:200,data,headers:new Headers()};
 };
 const remote={SitesRemoteHttpError,validatePublicHttpsUrl,requestPublicHttpsJson:requestJson,createPublicHttpsJsonSession:()=>({requestJson,close(){}})};
 const api=modules({'@/lib/sites/remoteHttp':remote})('lib/sites/wordpress.ts');
 const open=()=>api.withWordPressRestSession({...credentials,requireCompanion:true},{},session=>session.companionReady);
 for(const [version,edit_pages,allowed] of [['1.2.0',true,true],['1.10.0',true,true],['1.1.0',true,false],[null,true,false],['1.2.0',false,false],['1.2.0-beta',true,false]]){
    profile={...identity,inrcy_site_companion:version,capabilities:{edit_pages}};
    if(allowed)assert.equal(await open(),true);else await assert.rejects(open(),{code:'WP_PERMISSION_DENIED'});
 }
 calls.length=0;profile=identity;
 const check=await api.inspectWordPressConnection(credentials,{onboarding:true});
 assert.equal(check.inventory.pages.items.length,0);
 assert.deepEqual(calls.sort(),['/wp-json/',identityPath,proofPath].sort());
});

function editorFixture(remote,apiStyle){
  const events=[];
  const load=modules({
    '@/lib/sites/remoteHttp':remote,'./remoteHttp':remote,
    '@/lib/sites/access':{
      async requireSiteAccess(){events.push('access');return {accountId:'account'};},
      siteJson:value=>value,
    },
    '@/lib/sites/workspaceAccess':{
      siteContentKind:value=>value,siteContentId:Number,workspaceQueryTarget:()=>({connectionVersion:2}),
      workspacePage:(value,fallback=1)=>Number(value)||fallback,
      async resolveWorkspaceConnection(){events.push('connection');return {credentials,connection:{snapshot:{apiStyle}}};},
      async revalidateWorkspaceContext(){events.push('checked');},
      workspaceError:error=>{throw error;},
    },
    '@/lib/sites/wordpressPageReceipt':{},'@/lib/sites/siteWordPressStorage':{},
  });
  const route=load('app/api/sites/wordpress/content/[kind]/[id]/route.ts');
  return {events,load,open:({prefetch=false,signal}={})=>route.GET(
    new Request('https://app.example.test/api/sites/wordpress/content/pages/42?includePreview=1',{
      headers:prefetch?{purpose:'prefetch'}:{},signal,
    }),{params:Promise.resolve({kind:'pages',id:'42'})})};
}

function respondToPage(path,response,status='publish'){
  if(path==='/wp-json/')return json(response,{namespaces:['wp/v2']});
  if(path===documentPath){
    const field=raw=>({raw,rendered:raw});
    return json(response,{id:42,type:'page',status,title:field('Atelier'),excerpt:field('Bienvenue'),
      content:field('<p>Nos services</p>'),link:origin+'/atelier/',modified_gmt:'2026-01-02T03:04:05'});
  }
  assert.equal(path,'/atelier/');
  response.writeHead(200,{'content-type':'text/html'});
  response.end('<!doctype html><main><h1>Atelier</h1><p>Nos services</p></main>');
}

test('slow interactive identity headers get 15s without retrying or extending prefetch and write verification',async()=>{
  const {SitesRemoteHttpError,validatePublicHttpsUrl}=modules()('lib/sites/remoteHttp.ts');
  const calls=[];
  let identityDelay=8_018;
  const requestJson=async(input,{method='GET',timeoutMs})=>{
    const path=new URL(input).pathname;
    calls.push([method,path,timeoutMs]);
    if(path===identityPath && identityDelay>=timeoutMs)throw new SitesRemoteHttpError('REMOTE_TIMEOUT',{phase:'headers',durationMs:timeoutMs});
    const field=raw=>({raw,rendered:raw});
    const data=path==='/wp-json/'?{namespaces:['wp/v2']}:path===identityPath?identity:path===proofPath?proof:
      {id:42,type:'page',status:'draft',title:field('Atelier'),excerpt:field('Bienvenue'),content:field('<p>Nos services</p>')};
    return {status:200,data,headers:new Headers()};
  };
  const editor=editorFixture({SitesRemoteHttpError,validatePublicHttpsUrl,requestPublicHttpsJson:requestJson,
    createPublicHttpsJsonSession:()=>({requestJson,close(){}})},'pretty');
  assert.equal((await editor.open()).document.id,42);
  assert.deepEqual(calls.splice(0),[identityPath,proofPath,documentPath].map(path=>['GET',path,15_000]));
  identityDelay=15_001;
  await assert.rejects(editor.open(),{code:'WP_TIMEOUT'});
  assert.deepEqual(calls.splice(0),[identityPath,proofPath].map(path=>['GET',path,15_000]));
  identityDelay=0;
  const ordinary=['/wp-json/',identityPath,proofPath,documentPath].map(path=>['GET',path,8_000]);
  await editor.open({prefetch:true});
  assert.deepEqual(calls.splice(0),ordinary);
  const {withWordPressRestSession}=editor.load('lib/sites/wordpress.ts');
  await withWordPressRestSession(credentials,{},async session=>{
    await session.get('wp/v2/pages/42');
    await session.post('wp/v2/pages/42',{title:'Atelier'});
    await session.get('wp/v2/pages/42');
  });
  assert.deepEqual(calls,[...ordinary,['POST',documentPath,8_000],['GET',documentPath,8_000]]);
});

nodeTest('cold editor overlaps the two authenticated checks on actual TLS sockets and keeps the bound public preview anonymous',{timeout:30000},async t=>{
  const first=deferred(),second=deferred();
  const f=await fixture(t,{respond:(request,response)=>{
    const path=new URL(request.url,origin).pathname;
    if(path===identityPath)return first.resolve(response);
    if(path===proofPath)return second.resolve(response);
    respondToPage(path,response);
  }});
  const editor=editorFixture(f.api),result=editor.open();
  const [user,token]=await Promise.all([first.promise,second.promise]);
  assert.deepEqual(editor.events,['access','connection']);
  assert.equal(f.received.length,3,'no private document or public HTML until both checks succeed');
  assert.equal(f.connectionCount,2);
  assert.notEqual(user.socket,token.socket);
  json(user,identity);
  await once(user,'finish');
  assert.equal(f.received.length,3);
  json(token,proof);
  const {document,preview}=await result;
  assert.equal(document.id,42);
  assert.equal(preview.revision,document.revision);
  assert.equal(preview.scriptsDisabled,true);
  assert.match(preview.html,/Nos services/);
  const {auditWordPressSeo}=editor.load('lib/sites/wordpressSeo.ts');
  const {sanitizeWordPressPreview}=editor.load('lib/sites/wordpressPreviewDocument.ts');
  const {metadata}=sanitizeWordPressPreview('<!doctype html><main><h1>Atelier</h1><p>Nos services</p></main>',document.url,
    {status:200,title:'Atelier',editableHtml:document.content.rendered,rawHtml:document.content.raw});
  assert.deepEqual(preview.quality,auditWordPressSeo(document,metadata).quality);
  assert.deepEqual(editor.events,['access','connection','checked']);
  assert.equal(f.queries,5);
  assert.equal(f.received.length,5);
  assert.ok(f.received.every(value=>value.method==='GET'&&value.host===hostname));
  assert.ok(f.received.slice(0,4).every(value=>value.authorization?.startsWith('Basic ')));
  assert.equal(f.received[3].socket,f.received[0].socket);
  assert.equal(f.received[4].path,'/atelier/');
  assert.equal(f.received[4].authorization,undefined);
  assert.equal(f.requests[4].options.headers.Cookie,undefined);
  assert.equal(f.requests[4].options.agent,false);
});

for(const style of ['pretty','query'])nodeTest('an inspected '+style+' endpoint saves the discovery request but rechecks both proofs for each document',{timeout:30000},async t=>{
  let revoked=false;
  const f=await fixture(t,{respond:(request,response)=>{
    const url=new URL(request.url,origin);
    if(url.pathname==='/atelier/')return respondToPage(url.pathname,response);
    const path=style==='query'?'/wp-json'+url.searchParams.get('rest_route'):url.pathname;
    if(path===identityPath)return json(response,identity);
    if(path===proofPath){
      if(!revoked)return json(response,proof);
      response.writeHead(401,{'content-type':'application/json'});return response.end('{}');
    }
    respondToPage(path,response);
  }});
  const editor=editorFixture(f.api,style);
  assert.equal((await editor.open()).document.id,42);
  assert.equal(f.received.length,4);
  assert.ok(f.received.slice(0,3).every(row=>row.authorization?.startsWith('Basic ')));
  assert.equal(f.received[3].authorization,undefined);
  revoked=true;
  await assert.rejects(editor.open(),{code:'WP_AUTH_FAILED'});
  assert.equal(f.received.length,6,'revocation stops reads before the document and does not trigger discovery');
  assert.deepEqual(editor.events,['access','connection','checked','access','connection']);
});

nodeTest('changed permalinks require discovery and both proofs on the new REST layout',{timeout:30000},async t=>{
  const f=await fixture(t,{respond:(request,response)=>{
    const url=new URL(request.url,origin);
    if(url.pathname==='/atelier/')return respondToPage(url.pathname,response);
    if(url.pathname.startsWith('/wp-json/')){
      response.writeHead(404,{'content-type':'application/json'});return response.end('{}');
    }
    const path='/wp-json'+url.searchParams.get('rest_route');
    if(path===identityPath)return json(response,identity);
    if(path===proofPath)return json(response,proof);
    respondToPage(path,response);
  }});
  const editor=editorFixture(f.api,'pretty');
  assert.equal((await editor.open()).document.id,42);
  const routes=f.received.map(r=>new URL(r.path,origin).searchParams.get('rest_route')).filter(Boolean);
  assert.equal(routes[0],'/');
  assert.deepEqual(routes.slice(1,3).sort(),['/wp/v2/users/me','/wp/v2/users/me/application-passwords/introspect']);
  assert.equal(routes[3],'/wp/v2/pages/42');
  assert.equal(f.received.at(-1).authorization,undefined);
  assert.deepEqual(editor.events,['access','connection','checked']);
});

nodeTest('a revoked application password still prevents both document and public reads on a cold editor open',{timeout:30000},async t=>{
  const f=await fixture(t,{respond:(request,response)=>{
    const path=new URL(request.url,origin).pathname;
    if(path===identityPath)return json(response,identity);
    if(path===proofPath){response.writeHead(401,{'content-type':'application/json'});return response.end('{}');}
    respondToPage(path,response);
  }});
  const editor=editorFixture(f.api);
  await assert.rejects(editor.open(),{code:'WP_AUTH_FAILED'});
  assert.equal(f.received.length,3);
  assert.deepEqual(editor.events,['access','connection']);
});

nodeTest('cancelling an interactive open aborts both authentication channels before any page is read',{timeout:30000},async t=>{
  const first=deferred(),second=deferred(),controller=new AbortController();
  const f=await fixture(t,{respond:(request,response)=>{
    const path=new URL(request.url,origin).pathname;
    if(path===identityPath)return first.resolve();
    if(path===proofPath)return second.resolve();
    respondToPage(path,response);
  }});
  const editor=editorFixture(f.api);
  const result=assert.rejects(editor.open({signal:controller.signal}),{code:'WP_ABORTED'});
  await Promise.all([first.promise,second.promise]);
  controller.abort();
  await result;
  assert.equal(f.received.length,3);
  assert.ok(f.requests.slice(1).every(row=>row.options.signal.aborted));
  assert.deepEqual(editor.events,['access','connection']);
});

nodeTest('interactive authentication is also used on initial list and direct SEO open, not pagination, searches or background audits',{timeout:30000},async t=>{
  const f=await fixture(t,{respond:(request,response)=>{
    const path=new URL(request.url,origin).pathname;
    if(path===identityPath)return json(response,identity);
    if(path===proofPath)return json(response,proof);
    if(path==='/wp-json/wp/v2/pages')return json(response,[]);
    respondToPage(path,response,'draft');
  }});
  const editor=editorFixture(f.api),list=editor.load('app/api/sites/wordpress/content/route.ts');
  const audit=editor.load('app/api/sites/wordpress/content/[kind]/[id]/audit/route.ts');
  const base='https://app.example.test/api/sites/wordpress/content';
  for(const [suffix,interactive] of [['?page=1',true],['?page=2',false],['?search=Nos',false],['/pages/42/audit?includeDocument=1',true],['/pages/42/audit',false]]){
    const initial=f.connectionCount,index=f.received.length,request=new Request(base+suffix);
    const result=suffix.startsWith('?')?await list.GET(request):await audit.GET(request,{params:Promise.resolve({kind:'pages',id:'42'})});
    assert.equal(result.ok,true);
    assert.equal(f.received.length-index,4);
    assert.equal(f.connectionCount-initial,interactive?2:1,suffix);
    assert.equal(editor.events.at(-1),'checked');
  }
});

nodeTest('prefetch still uses one connection and never fetches a draft as a public preview',{timeout:30000},async t=>{
  const f=await fixture(t,{respond:(request,response)=>{
    const path=new URL(request.url,origin).pathname;
    if(path===identityPath)return json(response,identity);
    if(path===proofPath)return json(response,proof);
    respondToPage(path,response,'draft');
  }});
  const editor=editorFixture(f.api);
  const {document,preview}=await editor.open({prefetch:true});
  assert.equal(document.status,'draft');
  assert.equal(preview,undefined);
  assert.equal(f.received.length,4);
  assert.equal(f.connectionCount,1);
  assert.deepEqual(editor.events,['access','connection','checked']);
});

test('four fresh authenticated JSON GETs really reuse one TLS connection and still resolve every destination',async t=>{
  const f=await fixture(t),session=f.session();
  for(let index=0;index<4;index++){
    const result=await session.requestJson(origin+'/read/'+index,{authorization:authA});
    assert.deepEqual(result.data,{path:'/read/'+index});
  }
  assert.equal(f.connectionCount,1);assert.equal(f.queries,4);assert.equal(f.received.length,4);
  assert.ok(f.received.every(value=>value.authorization===authA&&value.host===hostname&&value.method==='GET'));
  assert.deepEqual(f.servernames,[hostname]);
  assert.ok(f.requests.slice(1).every(value=>value.request.reusedSocket),'completed response cleanup must not destroy the reusable TLS socket');
});

test('fourteen sequential GETs keep handshake listeners bounded on the same actual TLS socket',async t=>{
  const f=await fixture(t),session=f.session();let socket,baseline;
  for(let index=0;index<14;index++){
    await session.requestJson(origin+'/listeners/'+index);
    const current=f.requests[index].request.socket;
    const counts=[current.listenerCount('connect'),current.listenerCount('secureConnect')];
    if(index===0){socket=current;baseline=counts;}
    else {assert.equal(current,socket);assert.deepEqual(counts,baseline,'completed handshake listeners must not accumulate on reuse');}
  }
  assert.equal(f.connectionCount,1);assert.equal(f.queries,14);
});

test('separate REST sessions never share a socket or retain another account authorization',async t=>{
  const f=await fixture(t),a=f.session(),b=f.session();
  await a.requestJson(origin+'/account-a',{authorization:authA});
  await b.requestJson(origin+'/account-b',{authorization:authB});
  assert.equal(f.connectionCount,2);assert.notEqual(f.received[0].socket,f.received[1].socket);
  assert.deepEqual(f.received.map(value=>value.authorization),[authA,authB]);
});

test('a later private DNS answer is rejected before a pooled socket can be reused',async t=>{
  const f=await fixture(t,{lookup:(_host,count)=>[{address:count===1?'8.8.8.8':'127.0.0.1',family:4}]}),session=f.session();
  await session.requestJson(origin+'/initial');
  await assert.rejects(session.requestJson(origin+'/rebound'),{code:'REMOTE_HOST_BLOCKED'});
  assert.equal(f.queries,2);assert.equal(f.received.length,1);assert.equal(f.requests.length,1);assert.equal(f.connectionCount,1);
});

test('a changed public DNS address is not pinned to the old free socket or starved by the one-socket bound',async t=>{
  const f=await fixture(t,{lookup:(_host,count)=>[{address:count===1?'8.8.8.8':'9.9.9.9',family:4}]}),session=f.session();
  await session.requestJson(origin+'/old-address');
  await session.requestJson(origin+'/new-address',{timeoutMs:1000});
  assert.equal(f.queries,2);assert.equal(f.connectionCount,2);
  assert.deepEqual(f.requests.map(value=>value.options.hostname),['8.8.8.8','9.9.9.9']);
  assert.notEqual(f.received[0].socket,f.received[1].socket);
});

test('DNS rotation while a GET is active releases the old destination before serving the queued new IP',async t=>{
  const reached=deferred();let finish;
  const f=await fixture(t,{lookup:(_host,count)=>[{address:count===1?'8.8.8.8':'9.9.9.9',family:4}],
    respond:(request,response)=>{if(request.url==='/active-old'){finish=()=>json(response);reached.resolve();}else json(response);}}),session=f.session();
  const active=session.requestJson(origin+'/active-old',{timeoutMs:1000});await reached.promise;
  const next=session.requestJson(origin+'/queued-new',{timeoutMs:1000});
  await f.created(2);assert.equal(f.requests[1].request.socket,null);
  finish();await Promise.all([active,next]);
  assert.equal(f.connectionCount,2);assert.equal(f.received.length,2);
  assert.notEqual(f.received[0].socket,f.received[1].socket);
  assert.deepEqual(f.requests.map(value=>value.options.hostname),['8.8.8.8','9.9.9.9']);
});

test('a different SNI in a different session cannot borrow a trusted socket to evade the certificate hostname check',async t=>{
  const f=await fixture(t),trusted=f.session(),other=f.session();
  await trusted.requestJson(origin+'/trusted',{authorization:authA});
  await assert.rejects(other.requestJson('https://wrong.fixture.example/must-not-arrive',{authorization:authB}),{code:'REMOTE_TLS_FAILED'});
  assert.equal(f.received.length,1);assert.equal(f.received[0].host,hostname);assert.equal(f.connectionCount,2);
});

test('one session refuses a different origin before DNS or a pooled HTTP request',async t=>{
  const f=await fixture(t),session=f.session();
  await session.requestJson(origin+'/bound');
  await assert.rejects(session.requestJson('https://wrong.fixture.example/must-not-arrive'),{code:'REMOTE_URL_INVALID'});
  assert.equal(f.queries,1);assert.equal(f.connectionCount,1);assert.equal(f.received.length,1);
});

test('a session still rejects an untrusted TLS certificate before transmitting an authenticated HTTP request',async t=>{
  const f=await fixture(t,{invalidCertificate:true}),session=f.session();
  await assert.rejects(session.requestJson(origin+'/private',{authorization:authA}),{code:'REMOTE_TLS_FAILED'});
  assert.equal(f.connectionCount,1);assert.equal(f.received.length,0);
});

test('closing a completed session destroys its free socket and rejects later calls before DNS',async t=>{
  const f=await fixture(t),session=f.session();
  await session.requestJson(origin+'/first');
  const closed=once(f.received[0].socket,'close');session.close();await closed;
  const queries=f.queries;
  await assert.rejects(session.requestJson(origin+'/after-close'),{code:'REMOTE_ABORTED'});
  assert.equal(f.queries,queries);assert.equal(f.connectionCount,1);assert.equal(f.received.length,1);
  session.close();
});

test('closing a session cancels both an active read and a queued read without opening a replacement socket',async t=>{
  const reached=deferred(),f=await fixture(t,{respond:()=>reached.resolve()}),session=f.session();
  const active=session.requestJson(origin+'/active',{timeoutMs:1000}).then(()=>null,error=>error);
  await reached.promise;
  const queued=session.requestJson(origin+'/queued',{timeoutMs:1000}).then(()=>null,error=>error);
  await f.created(2);
  assert.equal(f.requests[1].request.socket,null);
  session.close();
  for(const error of await Promise.all([active,queued]))assert.equal(error?.code,'REMOTE_ABORTED');
  await assert.rejects(session.requestJson(origin+'/late'),{code:'REMOTE_ABORTED'});
  assert.equal(f.connectionCount,1);assert.equal(f.received.length,1);
});

for(const mode of ['abort','timeout'])test((mode==='abort'?'an ':'a ')+mode+' while queued consumes no new socket and leaves the active request usable',async t=>{
  const reached=deferred();let finish;
  const f=await fixture(t,{respond:(request,response)=>{if(request.url==='/active'){finish=()=>json(response);reached.resolve();}else json(response);}}),session=f.session();
  const active=session.requestJson(origin+'/active',{timeoutMs:1000});
  await reached.promise;
  const controller=new AbortController();
  const rejected=assert.rejects(session.requestJson(origin+'/must-not-arrive',{signal:controller.signal,timeoutMs:mode==='timeout'?30:1000}),error=>{
    assert.equal(error.code,mode==='timeout'?'REMOTE_TIMEOUT':'REMOTE_ABORTED');assert.equal(error.diagnostic.phase,'queue');return true;
  });
  await f.created(2);assert.equal(f.requests[1].request.socket,null);
  if(mode==='abort')controller.abort();await rejected;
  finish();await active;
  await session.requestJson(origin+'/next');
  assert.equal(f.connectionCount,1);assert.deepEqual(f.received.map(value=>value.path),['/active','/next']);
});

test('timeout on an already reused secure socket is attributed to headers rather than TCP connection',async t=>{
  const f=await fixture(t,{respond:(request,response)=>{if(request.url==='/first')json(response);}}),session=f.session();
  await session.requestJson(origin+'/first');
  await assert.rejects(session.requestJson(origin+'/wait-for-headers',{timeoutMs:30}),error=>{
    assert.equal(error.code,'REMOTE_TIMEOUT');assert.equal(error.diagnostic.phase,'headers');return true;
  });
  assert.equal(f.connectionCount,1);assert.equal(f.requests[1].request.reusedSocket,true);assert.equal(f.received.length,2);
});

test('direct socket handoff from an active GET to the queue still attributes a later timeout to headers',async t=>{
  const reached=deferred();let finish;
  const f=await fixture(t,{respond:(request,response)=>{if(request.url==='/first-active'){finish=()=>json(response);reached.resolve();}}}),session=f.session();
  const first=session.requestJson(origin+'/first-active',{timeoutMs:1000});await reached.promise;
  const rejected=assert.rejects(session.requestJson(origin+'/second-headers',{timeoutMs:100}),error=>{
    assert.equal(error.code,'REMOTE_TIMEOUT');assert.equal(error.diagnostic.phase,'headers');return true;
  });
  await f.created(2);assert.equal(f.requests[1].request.socket,null);
  finish();await first;await rejected;
  assert.equal(f.connectionCount,1);assert.equal(f.received.length,2);assert.equal(f.received[0].socket,f.received[1].socket);
});

test('session JSON transport refuses POST and DELETE before opening or queueing any connection',async t=>{
  const f=await fixture(t),session=f.session();
  for(const method of ['POST','DELETE'])await assert.rejects(session.requestJson(origin+'/write',{method,...(method==='POST'?{json:{synthetic:true}}:{})}),{code:'REMOTE_URL_INVALID'});
  assert.equal(f.queries,0);assert.equal(f.connectionCount,0);assert.equal(f.requests.length,0);
});

test('standalone POST and DELETE retain separate strict nonpooled connections',async t=>{
  const f=await fixture(t);
  await f.api.requestPublicHttpsJson(origin+'/post',{method:'POST',json:{synthetic:true},authorization:authA});
  await f.api.requestPublicHttpsJson(origin+'/delete',{method:'DELETE',authorization:authA});
  assert.equal(f.connectionCount,2);assert.equal(f.queries,2);
  assert.deepEqual(f.received.map(value=>value.method),['POST','DELETE']);
  assert.ok(f.requests.every(value=>value.options.agent===false));
});

test('a remote reset on the reusable socket is reported once without an automatic retry',async t=>{
  const f=await fixture(t,{respond:(request,response)=>{if(request.url==='/first')json(response);else request.socket.destroy();}}),session=f.session();
  await session.requestJson(origin+'/first');
  await assert.rejects(session.requestJson(origin+'/reset'),{code:'REMOTE_NETWORK_UNAVAILABLE'});
  assert.equal(f.connectionCount,1);assert.equal(f.requests.length,2);assert.equal(f.received.length,2);
});

test('a pooled read never follows a redirect or forwards its credentials to another location',async t=>{
  const f=await fixture(t,{respond:(_request,response)=>{response.writeHead(302,{'content-type':'application/json',location:'https://wrong.fixture.example/private'});response.end('{}');}}),session=f.session();
  await assert.rejects(session.requestJson(origin+'/redirect',{authorization:authA}),{code:'REMOTE_REDIRECT_REFUSED'});
  assert.equal(f.connectionCount,1);assert.equal(f.received.length,1);assert.equal(f.requests.length,1);
});
