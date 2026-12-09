/* Actual TypeScript gateway modules, synthetic provider transport only. No environment or network reads. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createHash,createHmac} from 'node:crypto';
const ROOT=process.env.SITE_LASTCHECK_TEST_ROOT??path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const require=createRequire(path.join(ROOT,'package.json')),ts=require('typescript'),cache=new Map();
function load(relative){let file=path.resolve(ROOT,relative);if(!path.extname(file))file+='.ts';if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;new Function('module','exports','require',compiled)(m,m.exports,id=>id==='server-only'?{}:id.startsWith('.')?load(path.resolve(path.dirname(file),id)):require(id));return m.exports;}
const gateway=load('lib/sites/nativeGatewayOvh.ts'),protocol=load('lib/sites/nativeGatewayProtocol.ts');
const A='5295077a-1456-4a30-af6d-20ee3a450f14',now=Date.parse('2026-12-09T18:00:00.000Z');
const principal={authorityId:A,key:Buffer.alloc(32,7),controlUser:'fixture_control',zone:'inrcy.fr',allowQuotaRefresh:false,sslMode:'per-domain',resourceKey:'wj256270-002',hostingKey:'inrcyew.cluster100.hosting.ovh.net',identityFingerprint:'a'.repeat(64)};
const authority={id:A,resource_key:principal.resourceKey,hosting_key:principal.hostingKey,host:'wj256270-002.eu.clouddb.ovh.net',port:35196,identity_fingerprint:principal.identityFingerprint,control_principal_hash:'b'.repeat(64),state:'verified',namespace_mode:'database_per_site'};
const plan=gateway.nativeGatewayOvhPlan(authority,principal,null,{action:'identity'});
const metadata={serviceName:principal.resourceKey,hostname:authority.host,port:35196,type:'mysql',version:'8.4',state:'started',quotaUsed:{value:2674,unit:'MB'},lastCheck:'2026-12-09T18:59:32.123456+01:00'};
const invalid=e=>e?.code==='SITE_SQL_GATEWAY_PROVIDER_INVALID_RESPONSE';
test('identity preserves exact provider lastCheck with quota/identity and projects secrets away',()=>{
 const safe=gateway.nativeGatewayOvhResult({...metadata,password:'hidden',graphEndpoint:{token:'hidden'},quotaUsed:{...metadata.quotaUsed,secret:'hidden'}},plan,now);
 assert.equal(safe.lastCheck,metadata.lastCheck);assert.equal(safe.hostname,metadata.hostname);assert.deepEqual(safe.quotaUsed,metadata.quotaUsed);assert.ok(!JSON.stringify(safe).includes('hidden'));
});
test('missing source cannot be replaced by GET time or another provider date field',()=>{
 for(const replacement of[{},{startDate:metadata.lastCheck},{observedAt:metadata.lastCheck},{doneDate:metadata.lastCheck}]){const value={...metadata,...replacement};delete value.lastCheck;assert.throws(()=>gateway.nativeGatewayOvhResult(value,plan,now),invalid);}
});
test('relative/date-only/unzoned/impossible/malformed source timestamps are rejected',()=>{
 for(const lastCheck of[null,123,'now','yesterday','2026-12-09','2026-12-09T17:59:00','2026-12-09 17:59:00Z','2026-02-30T00:00:00Z','2026-13-01T00:00:00Z','2026-01-00T00:00:00Z','2026-01-01T24:00:00Z','2026-01-01T00:60:00Z','2026-01-01T00:00:60Z','2026-01-01T00:00:00+15:00','2026-01-01T00:00:00+01:60','2026-01-01T00:00:00.1234567Z',' 2026-01-01T00:00:00Z'])assert.throws(()=>gateway.nativeGatewayOvhResult({...metadata,lastCheck},plan,now),invalid);
});
test('future source timestamps including submillisecond advances are rejected',()=>{
 for(const lastCheck of['2026-12-09T18:00:00.000001Z','2026-12-09T19:00:01+01:00','2099-01-01T00:00:00Z'])assert.throws(()=>gateway.nativeGatewayOvhResult({...metadata,lastCheck},plan,now),invalid);
});
test('stale valid source stays stale and unchanged for the native refresh policy',()=>{
 const lastCheck='2026-12-09T16:00:00-01:00';assert.equal(gateway.nativeGatewayOvhResult({...metadata,lastCheck},plan,now).lastCheck,lastCheck);
 assert.equal(gateway.nativeGatewayOvhResult({...metadata,lastCheck:'2024-02-29T01:02:03Z'},plan,now).lastCheck,'2024-02-29T01:02:03Z');
});
test('nonidentity actions keep their existing list/object contracts',()=>{
 const names=gateway.nativeGatewayOvhPlan(authority,principal,null,{action:'databases'});assert.deepEqual(gateway.nativeGatewayOvhResult(['db1','db2'],names,now),['db1','db2']);
 const hosting=gateway.nativeGatewayOvhPlan(authority,principal,null,{action:'hosting'});assert.deepEqual(gateway.nativeGatewayOvhResult({serviceName:principal.hostingKey},hosting,now),{serviceName:principal.hostingKey});
});
test('actual provider fetch and request/response HMAC keep source timestamp end to end',async()=>{
 const calls=[],clock=Math.floor(Date.now()/1000),source=new Date((clock-60)*1000).toISOString();
 const safe=await gateway.nativeGatewayOvhFetch({applicationKey:'SYNTHETIC_APP',applicationSecret:'SYNTHETIC_SECRET',consumerKey:'SYNTHETIC_CONSUMER'},plan,new AbortController().signal,async(url,options)=>{calls.push({url,method:options.method});return new Response(JSON.stringify(url.endsWith('/auth/time')?clock:{...metadata,lastCheck:source}));});
 assert.equal(calls.length,2);assert.ok(calls.every(c=>c.method==='GET'));assert.equal(safe.lastCheck,source);
 const envelope={version:1,requestId:'1'.repeat(32),authorityId:A,operation:'ovh',payload:{action:'identity'}},raw=JSON.stringify(envelope),stamp=String(clock),hash=protocol.gatewayHash(raw);
 const signature=createHmac('sha256',principal.key).update(`inrcy-native-gateway/request/v1\n${stamp}\n${envelope.requestId}\n${hash}`).digest('hex');
 const auth=protocol.authenticateNativeGateway(raw,new Headers({'Content-Type':'application/json','X-Inrcy-Gateway-Timestamp':stamp,'X-Inrcy-Gateway-Request':envelope.requestId,'X-Inrcy-Gateway-Signature':signature}),new Map([[A,principal]]),clock*1000);
 const response=protocol.nativeGatewaySignedResponse(auth,safe,clock*1000),body=await response.text();
 const expected=createHmac('sha256',principal.key).update(`inrcy-native-gateway/response/v1\n${stamp}\n${envelope.requestId}\n${createHash('sha256').update(body).digest('hex')}\n${hash}`).digest('hex');
 assert.equal(response.headers.get('X-Inrcy-Gateway-Signature'),expected);assert.equal(JSON.parse(body).result.lastCheck,source);
});
