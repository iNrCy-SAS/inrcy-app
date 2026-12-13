import {publishedLegacyProject} from './published-site.fixture.mjs';
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';
import {modules,ACCOUNT,ROOT,BASE,ts} from './import-ai.fixture.mjs';
const previous=process.env.INRCY_CREDENTIALS_SECRET;
before(()=>{process.env.INRCY_CREDENTIALS_SECRET='local-test-only-import-provenance-secret';});
after(()=>{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;});

test('the actual client sends an attested import to the same refinement endpoint with its complete immutable proof',async()=>{
 let calls=0;class ClientError extends Error{constructor(code){super(code);this.code=code;}}
 const load=modules({'./siteConnectionClient':{SiteConnectionRequestError:ClientError,requestSiteJson:async(url,account,signal,method,body)=>{calls++;assert.equal(url,'/api/sites/refine');assert.equal(account,ACCOUNT);assert.equal(method,'POST');assert.equal(body.project.importSource.accountId,ACCOUNT);return{ok:true,accountId:ACCOUNT,version:1,dnaRevision:'a'.repeat(64),persisted:true,project:body.project};}},'./siteGenerationRecoveryClient':{requestRecoverableSiteGeneration:()=>assert.fail('this fixture is a first explicit refinement, not a replay')}});
 const p=publishedLegacyProject(),client=load('app/dashboard/sites/siteCreateClient.ts');
 const options={accountId:ACCOUNT,dnaRevision:'a'.repeat(64),answers:{},project:p,instructions:'Recomposer la présentation',signal:AbortSignal.timeout(1000)};
 await assert.rejects(client.refinePreview(options),e=>e.code==='SITE_IMPORT_REFINEMENT_UNAVAILABLE');assert.equal(calls,0);
 const result=await client.refinePreview({...options,publishedFileProjectId:p.id});assert.deepEqual(result.project.importSource,p.importSource);assert.equal(calls,1);
 const historical=structuredClone(p);delete historical.importSource;await assert.rejects(client.refinePreview({...options,project:historical}),e=>e.code==='SITE_IMPORT_REFINEMENT_UNAVAILABLE');assert.equal(calls,1);
});
test('the real preview refinement attribute admits an unsigned historical project only after matching publication proof and respects pending work',()=>{
 const relative='app/dashboard/sites/SiteQuickCreate.tsx',file=[ROOT,BASE].map(root=>path.join(root,relative)).find(fs.existsSync),text=fs.readFileSync(file,'utf8');
 const source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let expression,eligible;
 function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(source)==='editableProject')eligible=node.initializer.getText(source);if(ts.isJsxAttribute(node)&&node.name.getText(source)==='canRefine')expression=node.initializer.expression.getText(source);ts.forEachChild(node,visit);}visit(source);assert.ok(expression);
 const run=new Function('result','generationPending','publishedFileProjectId','isLegacyFileSite','const editableProject='+eligible+';return '+expression);
 const isLegacy=modules()('lib/sites/siteLegacyFileProject.ts').isLegacyFileSite;const canRefine=(result,pending,id)=>run(result,pending,id,isLegacy);
 assert.equal(canRefine({project:{id:'import-'+ 'a'.repeat(32),importSource:{version:1}}},false),false);
 assert.equal(canRefine({project:{id:'import-'+ 'a'.repeat(32)}},false),false);
 const published='import-'+'b'.repeat(32);
 assert.equal(canRefine({project:{id:published}},false,published),true);
 assert.equal(canRefine({project:{id:published}},true,published),false);
 assert.equal(canRefine({project:{id:published}},false,'other-project'),false);
 assert.equal(canRefine({project:{id:'ordinary'}},false),true);
 assert.equal(canRefine({project:{id:'ordinary'}},true),false);
 assert.equal(canRefine({project:{id:'import-'+ 'a'.repeat(32),importSource:{version:1}}},true),false);
});
