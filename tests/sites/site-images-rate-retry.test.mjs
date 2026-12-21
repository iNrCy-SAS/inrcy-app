import test from 'node:test';
import assert from 'node:assert/strict';
import {modules,ACCOUNT} from './import-ai.fixture.mjs';
import {project} from './static-renderer.fixture.mjs';
const client=modules({'@/lib/mediaLibraryUploadClient':{uploadFileToMediaLibrary:()=>assert.fail('NO_UPLOAD')}})('app/dashboard/sites/siteImagesClient.ts');
const ID='10000000-0000-4000-8000-000000000001',grant='s1.'+'a'.repeat(64)+'.'+'b'.repeat(64);
const image={id:ID,url:`https://jksufvtiyoexnouzlpdp.supabase.co/storage/v1/object/public/booster/${ACCOUNT}/site-assets/${ID}.webp`,alt:'A photograph',width:1600,height:900,source:'ai'};
function preparation(requestId=ID,imageGrant){return{ok:true,accountId:ACCOUNT,suggestedAlt:'A prepared image',...(imageGrant?{imageGrant}:{}),quote:{credits:5,remaining:1000,tariffVersion:'v1',quoteId:'a'.repeat(64)},request:{requestId,source:'studio',operation:'generate',creationMode:'free',kind:'image',imageEngine:'flux',format:'landscape',freePrompt:'Approved image brief',useBusinessDna:true,withText:false,logoMode:'none',inspirationImages:[],expectedCredits:5,creditTariffVersion:'v1',creditQuoteId:'a'.repeat(64)}};}
const refused=(code='rate_limit_burst',retry='0')=>Response.json({ok:false,code,error_code:code},{status:429,headers:{'Retry-After':retry}});
async function fetchWith(mock,action){const original=globalThis.fetch;globalThis.fetch=mock;try{return await action();}finally{globalThis.fetch=original;}}
test('prepare waits for a real 429 Retry-After then sends exactly the same body and requestId',{timeout:10000},async()=>{
 const calls=[],started=Date.now();await fetchWith(async(url,init)=>{calls.push({url,init});return calls.length===1?refused('rate_limit_burst','1'):Response.json(preparation(JSON.parse(init.body).requestId,grant));},async()=>{
  const result=await client.prepareSiteImageClient(ACCOUNT,project(),'gallery','Distinct editorial subject',AbortSignal.timeout(6000),ID);assert.equal(result.imageGrant,grant);assert.equal(result.request.requestId,ID);
 });assert.equal(calls.length,2);assert.ok(Date.now()-started>=900);assert.equal(calls[0].init.body,calls[1].init.body);assert.deepEqual(calls[0].init.headers,calls[1].init.headers);assert.equal(calls[0].url,calls[1].url);
});
test('select and free official-logo reads retry only their explicit guard refusal',async()=>{
 for(const logo of[false,true]){const calls=[];await fetchWith(async(url,init)=>{calls.push({url,init});return calls.length===1?refused():Response.json(logo?{ok:true,accountId:ACCOUNT,logo:null}:{ok:true,accountId:ACCOUNT,image});},async()=>{if(logo)assert.equal(await client.fetchSiteBrandLogoClient(ACCOUNT,AbortSignal.timeout(4000)),null);else assert.deepEqual(await client.selectSiteImageClient(ACCOUNT,ID,image.alt,AbortSignal.timeout(4000),true),image);});assert.equal(calls.length,2);assert.equal(calls[0].init.body,calls[1].init.body);}
});
test('generation retries only explicit pre-provider Studio burst in JSON with the same key and grant header',async()=>{
 const calls=[],prepared=preparation(ID,grant);await fetchWith(async(url,init)=>{calls.push({url,init});return calls.length===1?refused('ai_media_generation_burst'):Response.json({ok:true,item:{id:ID,media_type:'image'}});},async()=>assert.equal(await client.generateSiteImageClient(ACCOUNT,prepared,AbortSignal.timeout(4000)),ID));assert.equal(calls.length,2);assert.equal(calls[0].init.body,calls[1].init.body);assert.deepEqual(JSON.parse(calls[0].init.body),{...prepared.request,contractVersion:4});assert.equal(calls[0].init.headers['X-Inrcy-Site-Image-Grant'],grant);assert.equal(calls[0].init.headers.Accept,'application/json');
});
test('funded Sites photos use their own burst guard, retaining the grant and request without retrying credit refusals',async()=>{
 for(const funding of ['included','edits']){
  const prepared=preparation(ID,'s2.request.'+'b'.repeat(64));
  prepared.quote={...prepared.quote,funding,credits:funding==='included'?0:10};
  const generate=()=>client.generateSiteImageClient(ACCOUNT,prepared,AbortSignal.timeout(4000));
  const calls=[];
  await fetchWith(async(url,init)=>{
   calls.push({url,init});
   return calls.length===1?refused('rate_limit_burst'):Response.json({ok:true,item:{id:ID,media_type:'image'}});
  },async()=>assert.equal(await generate(),ID));
  assert.equal(calls.length,2);
  assert.equal(calls[0].url,'/api/sites/images/generate');
  assert.equal(calls[0].init.headers['X-Inrcy-Site-Image-Grant'],prepared.imageGrant);
  assert.deepEqual(calls[0],calls[1]);
  for(const code of ['SITE_AI_EDITS_EXHAUSTED','ai_media_generation_burst']){
   let count=0;
   await fetchWith(async()=>{count++;return refused(code);},()=>assert.rejects(generate(),{code}));
   assert.equal(count,1);
  }
 }
});
test('aborting Retry-After stops the wait and prevents a second request',async()=>{
 const controller=new AbortController();let calls=0;const started=Date.now();await fetchWith(async()=>{calls++;setTimeout(()=>controller.abort(),20);return refused('rate_limit_burst','60');},async()=>await assert.rejects(client.prepareSiteImageClient(ACCOUNT,project(),'hero','',controller.signal,ID),error=>error.name==='AbortError'));assert.equal(calls,1);assert.ok(Date.now()-started<1000);
});
test('wallet/quota 429 and ambiguous transport errors are never automatically retried',async()=>{
 for(const generate of[false,true])for(const code of['SITE_IMAGE_QUOTA_REACHED','quota_exceeded','insufficient_credit',generate?'rate_limit_burst':'ai_media_generation_burst']){let calls=0;await fetchWith(async()=>{calls++;return refused(code);},async()=>await assert.rejects(generate?client.generateSiteImageClient(ACCOUNT,preparation(),AbortSignal.timeout(2000)):client.prepareSiteImageClient(ACCOUNT,project(),'hero','',AbortSignal.timeout(2000),ID)));assert.equal(calls,1,code);}
 let calls=0;await fetchWith(async()=>{calls++;throw Error('Network response lost');},async()=>await assert.rejects(client.generateSiteImageClient(ACCOUNT,preparation(),AbortSignal.timeout(2000)),/Network response lost/));assert.equal(calls,1);
});
test('rate retries are bounded and do not shorten an excessive server Retry-After',async()=>{
 let calls=0;await fetchWith(async()=>{calls++;return refused();},async()=>await assert.rejects(client.prepareSiteImageClient(ACCOUNT,project(),'hero','',AbortSignal.timeout(4000),ID),error=>error.code==='rate_limit_burst'));assert.equal(calls,3);
 for(const retry of['3600','not-a-date']){calls=0;await fetchWith(async()=>{calls++;return refused('rate_limit_burst',retry);},async()=>await assert.rejects(client.selectSiteImageClient(ACCOUNT,ID,image.alt,AbortSignal.timeout(2000))));assert.equal(calls,1);}
});
test('collection request IDs may be supplied while independent manual prepares retain fresh random IDs',async()=>{
 const calls=[];await fetchWith(async(_url,init)=>{const body=JSON.parse(init.body);calls.push(body);return Response.json(preparation(body.requestId));},async()=>{await client.prepareSiteImageClient(ACCOUNT,project(),'hero','',AbortSignal.timeout(2000));await client.prepareSiteImageClient(ACCOUNT,project(),'hero','',AbortSignal.timeout(2000));await client.prepareSiteImageClient(ACCOUNT,project(),'hero','',AbortSignal.timeout(2000),ID);});assert.notEqual(calls[0].requestId,calls[1].requestId);assert.equal(calls[2].requestId,ID);
});
test('optional Sites image grants survive parsing, invalid grants are refused and historical preparations remain valid',()=>{
 assert.equal(client.parseSiteImagePreparation(preparation(ID,grant),ACCOUNT).imageGrant,grant);assert.equal(client.parseSiteImagePreparation(preparation(),ACCOUNT).imageGrant,undefined);for(const invalid of['s1.bad','s1.'+'A'.repeat(64)+'.'+'b'.repeat(64),123])assert.equal(client.parseSiteImagePreparation({...preparation(),imageGrant:invalid},ACCOUNT),null);
});
