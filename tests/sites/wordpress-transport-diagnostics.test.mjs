import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {modules,choose,ts} from './page-selection.fixture.mjs';

const secret='PRIVATE_PROVIDER_DETAIL';
const target={hostname:'atelier.example',address:'93.184.216.34',family:4,port:443};
const providerError=code=>Object.assign(new Error(secret),{code,cause:{password:secret}});

function transport(failingPhase,{timeout=false}={}){
  const calls=[];
  const load=modules({
    '@/lib/mailNetworkTarget':{async resolveMailNetworkTarget(host,port){
      assert.equal(host,target.hostname);assert.equal(port,443);
      if(failingPhase==='dns'){
        if(timeout)return new Promise(()=>{});
        throw providerError('MAIL_DNS_TIMEOUT');
      }
      return target;
    }},
    'node:https':{request(options,callback){
      calls.push(options);
      assert.equal(options.hostname,target.address);assert.equal(options.family,4);assert.equal(options.port,443);
      assert.equal(options.servername,target.hostname);assert.equal(options.rejectUnauthorized,true);
      assert.equal(options.minVersion,'TLSv1.2');assert.equal(options.maxHeaderSize,16*1024);assert.equal(options.agent,false);
      assert.equal(options.headers.Host,target.hostname);assert.equal(options.headers['User-Agent'],'iNrCy-WordPress-Connector/1.0');
      assert.equal(options.headers['Accept-Encoding'],'identity');assert.equal(options.headers.Accept,'application/json');
      assert.equal(typeof options.checkServerIdentity,'function');assert.equal(options.method,'GET');
      const request=new EventEmitter(),socket=new EventEmitter();
      options.signal.addEventListener('abort',()=>request.emit('error',providerError('ABORT_ERR')),{once:true});
      const stop=phase=>{
        if(failingPhase!==phase)return false;
        if(!timeout)request.emit('error',providerError(phase==='tls'?'CERT_HAS_EXPIRED':'ECONNRESET'));
        return true;
      };
      request.end=body=>{
        assert.equal(body,undefined);
        queueMicrotask(()=>{
          request.emit('socket',socket);
          if(stop('connect'))return;
          socket.emit('connect');if(stop('tls'))return;
          socket.emit('secureConnect');if(stop('headers'))return;
          const incoming=timeout&&failingPhase==='body'?new Readable({read(){}}):Readable.from([Buffer.from(failingPhase==='body'?secret:'{}')]);
          incoming.statusCode=200;incoming.headers={'content-type':'application/json','set-cookie':secret};
          options.signal.addEventListener('abort',()=>incoming.destroy(providerError('ABORT_ERR')),{once:true});
          callback(incoming);
        });
      };
      return request;
    }},
  });
  return {api:load('lib/sites/remoteHttp.ts'),calls};
}

for(const phase of ['dns','connect','tls','headers','body'])test('transport failure identifies '+phase+' without serializing diagnostic or provider details',async()=>{
  const {api,calls}=transport(phase);
  await assert.rejects(api.requestPublicHttpsJson('https://atelier.example/private?nonce='+secret),error=>{
    const code=phase==='dns'?'REMOTE_DNS_UNAVAILABLE':phase==='tls'?'REMOTE_TLS_FAILED':phase==='body'?'REMOTE_RESPONSE_INVALID':'REMOTE_NETWORK_UNAVAILABLE';
    assert.equal(error.code,code);assert.equal(error.message,code);
    assert.equal(error.diagnostic.phase,phase);
    assert.ok(Number.isInteger(error.diagnostic.durationMs)&&error.diagnostic.durationMs>=0&&error.diagnostic.durationMs<=60_000);
    assert.deepEqual(JSON.parse(JSON.stringify(error)),{code,name:'SitesRemoteHttpError'});
    assert.doesNotMatch(JSON.stringify(error),/PRIVATE|nonce|atelier|diagnostic|duration|phase/);
    return true;
  });
  assert.equal(calls.length,phase==='dns'?0:1,'diagnostics never retry or open another socket');
});

for(const phase of ['dns','connect','tls','headers','body'])test('the existing deadline reports timeout at '+phase,async()=>{
  const {api}=transport(phase,{timeout:true});
  await assert.rejects(api.requestPublicHttpsJson('https://atelier.example/',{timeoutMs:10}),error=>{
    assert.equal(error.code,'REMOTE_TIMEOUT');assert.equal(error.diagnostic.phase,phase);return true;
  });
});

test('a successful transport retains the original response and does not add diagnostics',async()=>{
  const {api,calls}=transport(null);
  const result=await api.requestPublicHttpsJson('https://atelier.example/');
  assert.deepEqual({...result,headers:[...result.headers]},{status:200,data:{},headers:[]});
  assert.equal(calls.length,1);
});

const RemoteError=modules()('lib/sites/remoteHttp.ts').SitesRemoteHttpError;
const credentials={siteUrl:'https://atelier.example/',username:'private-editor',applicationPassword:'a'.repeat(24)};
const response=(data,status=200)=>({data,status,headers:new Headers()});
function connector(failingPath,makeError,warn){
  const logs=[],calls=[];
  const remote={SitesRemoteHttpError:RemoteError,validatePublicHttpsUrl:input=>new URL(input),async requestPublicHttpsJson(input,options){
    const url=new URL(input);calls.push(url.pathname);
    assert.equal(options.timeoutMs,8_000);assert.ok(options.authorization.startsWith('Basic '));
    if(url.pathname===failingPath)throw makeError();
    if(url.pathname==='/wp-json/')return response({namespaces:['wp/v2']});
    if(url.pathname.endsWith('/application-passwords/introspect'))return response({uuid:'10000000-0000-4000-8000-000000000001'});
    if(url.pathname.endsWith('/users/me'))return response({id:1,capabilities:{edit_pages:true}});
    return response([]);
  }};
  remote.createPublicHttpsJsonSession=()=>({requestJson:remote.requestPublicHttpsJson,close(){}});
  const source=ts.transpileModule(fs.readFileSync(choose('lib/sites/wordpress.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const record={exports:{}};
  new Function('module','exports','require','console',source)(record,record.exports,id=>{
    if(id==='server-only')return {};
    if(id==='@/lib/sites/remoteHttp')return remote;
    throw Error('Unexpected dependency');
  },{warn:warn??(value=>logs.push(value))});
  return {api:record.exports,logs,calls};
}

for(const [path,operation,sessionPath] of [
  ['/wp-json/','discovery'],
  ['/wp-json/wp/v2/users/me','identity'],
  ['/wp-json/wp/v2/users/me/application-passwords/introspect','introspection'],
  ['/wp-json/wp/v2/pages','collection','wp/v2/pages'],
  ['/wp-json/wp/v2/pages/987654321','document','wp/v2/pages/987654321'],
  ['/wp-json/private/plugin/data','other-read','private/plugin/data'],
])test('WordPress logs only the closed '+operation+' operation and keeps the original public error',async()=>{
  const f=connector(path,()=>{
    const error=new RemoteError('REMOTE_TIMEOUT',{phase:'headers',durationMs:123.6});
    error.message=secret;error.cause={url:'https://private.example/'+secret,authorization:secret};
    error.extra={credential:secret};return error;
  });
  await assert.rejects(f.api.withWordPressRestSession(credentials,{},async session=>session.get(sessionPath,{search:secret})),error=>{
    assert.equal(error.code,'WP_TIMEOUT');assert.equal(error.message,'WP_TIMEOUT');
    assert.deepEqual(JSON.parse(JSON.stringify(error)),{code:'WP_TIMEOUT',name:'WordPressConnectorError'});return true;
  });
  assert.equal(f.logs.length,1);
  assert.deepEqual(JSON.parse(f.logs[0]),{event:'wordpress_transport_failure',operation,phase:'headers',duration_ms:124,code:'REMOTE_TIMEOUT'});
  assert.doesNotMatch(f.logs.join(''),/PRIVATE|atelier|private-editor|aaaa|Basic|nonce|credential|authorization|987654321|https?:|wp-json/);
  assert.equal(f.calls.filter(call=>call===path).length,1);
});

for(const [diagnostic,phase,duration] of [
  [{phase:secret,durationMs:-5},'unknown',0],
  [{phase:'connect',durationMs:90_000},'connect',60_000],
  [{phase:'queue',durationMs:8_001},'queue',8_001],
  [{phase:'tls',durationMs:NaN},'tls',null],
  [{phase:'body',durationMs:Infinity},'body',null],
  [{phase:{toJSON:()=>secret},durationMs:secret},'unknown',null],
  [undefined,'unknown',null],
])test('untrusted diagnostic metadata remains bounded: '+phase+'/'+duration,async()=>{
  const f=connector('/wp-json/',()=>new RemoteError('REMOTE_TIMEOUT',diagnostic));
  await assert.rejects(f.api.withWordPressRestSession(credentials,{},async()=>{}),{code:'WP_TIMEOUT'});
  assert.deepEqual(JSON.parse(f.logs[0]),{event:'wordpress_transport_failure',operation:'discovery',phase,duration_ms:duration,code:'REMOTE_TIMEOUT'});
});

test('phase getters are sampled once and cannot substitute a secret after validation',async()=>{
  let reads=0;
  const f=connector('/wp-json/',()=>new RemoteError('REMOTE_TIMEOUT',{get phase(){return ++reads===1?'dns':secret;},durationMs:2}));
  await assert.rejects(f.api.withWordPressRestSession(credentials,{},async()=>{}),{code:'WP_TIMEOUT'});
  assert.equal(reads,1);assert.equal(JSON.parse(f.logs[0]).phase,'dns');assert.ok(!f.logs[0].includes(secret));
});

test('arbitrary errors or non-string remote codes never become log payloads',async()=>{
  for(const makeError of [()=>providerError(secret),()=>new RemoteError({toString:()=> 'REMOTE_TIMEOUT',toJSON:()=>secret})]){
    const f=connector('/wp-json/',makeError);
    await assert.rejects(f.api.withWordPressRestSession(credentials,{},async()=>{}));assert.deepEqual(f.logs,[]);
  }
});

test('a failed diagnostic getter cannot replace the original WordPress timeout',async()=>{
  const f=connector('/wp-json/',()=>new RemoteError('REMOTE_TIMEOUT',{get phase(){throw Error(secret);},durationMs:4}));
  await assert.rejects(f.api.withWordPressRestSession(credentials,{},async()=>{}),{code:'WP_TIMEOUT'});
  assert.deepEqual(f.logs,[]);
});

test('a failed logging sink cannot replace the original WordPress timeout',async()=>{
  const f=connector('/wp-json/',()=>new RemoteError('REMOTE_TIMEOUT',{phase:'connect',durationMs:4}),()=>{throw Error(secret);});
  await assert.rejects(f.api.withWordPressRestSession(credentials,{},async()=>{}),{code:'WP_TIMEOUT'});
  assert.deepEqual(f.logs,[]);
});
