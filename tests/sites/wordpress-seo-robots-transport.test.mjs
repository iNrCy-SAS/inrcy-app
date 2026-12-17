import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {modules} from './page-selection.fixture.mjs';

function transport(lines,other={}){
 const calls=[];
 const api=modules({
  '@/lib/mailNetworkTarget':{resolveMailNetworkTarget:async(host,port)=>{assert.equal(host,'atelier.example');assert.equal(port,443);return {address:'93.184.216.34',family:4,hostname:host};}},
  'node:https':{request(options,callback){
   calls.push(options);assert.equal(options.method,'GET');assert.equal(options.hostname,'93.184.216.34');assert.equal(options.servername,'atelier.example');assert.equal(options.rejectUnauthorized,true);assert.equal(options.agent,false);assert.equal(options.headers.Authorization,undefined);assert.equal(options.maxHeaderSize,16*1024);
   const request=new EventEmitter();request.end=()=>queueMicrotask(()=>{
    const incoming=Readable.from([Buffer.from('<!doctype html><html><body>Atelier</body></html>')]);
    incoming.statusCode=200;incoming.headers={'content-type':'text/html','x-robots-tag':lines.join(', '),'set-cookie':'private-cookie-value',location:'https://private.example/path',...other};
    incoming.rawHeaders=['Content-Type','text/html',...lines.flatMap((line,index)=>[index%2?'X-ROBOTS-TAG':'X-Robots-Tag',line]),'Set-Cookie','private-cookie-value','Location','https://private.example/path'];callback(incoming);
   });return request;
  }},
 })('lib/sites/remoteHttp.ts');
 return {api,calls};
}

test('public SEO transport preserves separate global and crawler-specific robots fields without leaking arbitrary headers',async()=>{
 const {api,calls}=transport(['bingbot: nofollow','noindex']);
 const result=await api.requestPublicHttpsText('https://atelier.example/reparation/');
 assert.deepEqual(result.robotsHeaders,{lines:['bingbot: nofollow','noindex'],truncated:false});
 assert.equal(calls.length,1);assert.equal(result.headers.get('set-cookie'),null);assert.equal(result.headers.get('location'),null);
 const serialized=JSON.stringify({...result,headers:[...result.headers]});assert.ok(!serialized.includes('private-cookie-value'));assert.ok(!serialized.includes('private.example'));
 const {googleIndexingBlocked}=modules()('lib/sites/seoPageQuality.ts');
 assert.equal(googleIndexingBlocked(null,result.headers.get('x-robots-tag')),false,'merged syntax loses the independent global scope');
 assert.equal(result.robotsHeaders.lines.some(line=>googleIndexingBlocked(null,line)),true,'separate fields retain the global block');
});

test('robots evidence is bounded in count, field length and total size, preserving observed blocks and signalling incomplete reads',async()=>{
 for(const [lines,assertBound] of [
  [Array(17).fill('index'),result=>assert.equal(result.lines.length,16)],
  [['index, '+'.'.repeat(700)],result=>assert.equal(result.lines[0],'index')],
  [Array(16).fill('x'.repeat(512)),result=>assert.equal(result.lines.join('').length,4096)],
  [['index\r\nSet-Cookie: injected'],result=>assert.deepEqual(result.lines,[])],
 ]){
  const {api}=transport(lines),result=await api.requestPublicHttpsText('https://atelier.example/');
  assert.equal(result.robotsHeaders.truncated,true);assertBound(result.robotsHeaders);
  assert.ok(result.robotsHeaders.lines.length<=16);assert.ok(result.robotsHeaders.lines.every(line=>line.length<=512&&!/[\r\n\0]/u.test(line)));assert.ok(result.robotsHeaders.lines.join('').length<=4096);
 }
 const {api}=transport(['noindex',...Array(20).fill('index')]);const result=await api.requestPublicHttpsText('https://atelier.example/');
 assert.equal(result.robotsHeaders.truncated,true);assert.equal(result.robotsHeaders.lines[0],'noindex');
 const cut=await transport(['index,'+' '.repeat(499)+'noindex-other-token']).api.requestPublicHttpsText('https://atelier.example/');
 assert.equal(cut.robotsHeaders.truncated,true);assert.deepEqual(cut.robotsHeaders.lines,['index'],'a truncated token cannot manufacture a blocking directive');
});
