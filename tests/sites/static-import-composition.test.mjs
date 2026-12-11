/* Actual publication intake, no storage/network/provider call. */
import test from 'node:test';import assert from 'node:assert/strict';
import {modules} from './static-renderer.fixture.mjs';import {artisticProject} from './art-direction.fixture.mjs';
const accountId='636340f6-2017-4b1c-b698-49b3e1c7c482';
test('a newly approved import must be composed before publication; historical imports and completed compositions retain their path',async()=>{
 const saved=process.env.INRCY_CREDENTIALS_SECRET;process.env.INRCY_CREDENTIALS_SECRET='synthetic-import-test-key-for-local-boundary-only';
 try{
  const artistic=artisticProject('editorial',{media:false}),raw={...artistic,id:'import-11111111111141118111111111111111'};delete raw.artDirection;
  const errors={SiteApiError:class extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}};
  const signed=modules({'./access':errors})('lib/sites/siteImportProvenance.ts').attestSiteImport(raw,accountId,'a'.repeat(64));
  let storage=0,images=0,hosting=0;
  const load=modules({'./creationAccess':{requireSiteCreationAccess:async()=>({accountId,actorId:accountId})},
   './siteImages':{assertSiteProjectImages:async()=>{images++;}},'./siteStaticStore':{async readStaticState(){storage++;throw Error('TEST_STORAGE_REACHED');}},
   './siteStaticHost':{createStaticHostClient(){hosting++;throw Error('NO_HOST_ALLOWED');},selectStaticHost(){hosting++;throw Error('NO_HOST_ALLOWED');},getStaticHost(){hosting++;throw Error('NO_HOST_ALLOWED');}}});
  const api=load('lib/sites/siteStaticPublishing.ts'),request=new Request('https://app.example.test/api/sites/direct'),body={project:signed,idempotencyKey:'11111111-1111-4111-8111-111111111111',expectedVersion:0};
  await assert.rejects(api.publishStaticSite(request,body),e=>e.code==='SITE_STATIC_INVALID_REQUEST'&&e.status===400);assert.equal(storage,0);assert.equal(images,0);assert.equal(hosting,0);
  await assert.rejects(api.publishStaticSite(request,{...body,project:{...signed,artDirection:artistic.artDirection}}),/TEST_STORAGE_REACHED/);assert.equal(storage,1);
  const historical={...signed};delete historical.importSource;await assert.rejects(api.publishStaticSite(request,{...body,project:historical}),/TEST_STORAGE_REACHED/);assert.equal(storage,2);assert.equal(images,0);assert.equal(hosting,0);
 }finally{if(saved===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=saved;}
});
