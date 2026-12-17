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
