import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ACCOUNT, REVISION, action, ast, modules, ts} from './page-selection.fixture.mjs';
import {project} from './static-renderer.fixture.mjs';

const load=modules(), parse=load('lib/sites/generatedProject.ts').parseGeneratedSite;
const quick=load('app/dashboard/sites/siteQuickCreateDraft.ts');
const legacy=load('lib/sites/siteLegacyFileProject.ts').isLegacyFileSite;
const native=parse(project({media:true})), imported={...native,id:'import-'+'b'.repeat(32),title:'Ancien fichier'};
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const key='11111111-2222-4333-8444-555555555555';
const preflight=p=>({id:key,draftKey:key,prepareKey:key,publicationKey:key,version:1,project:p,projectHash:hash(p),
 domainContext:null,publicationExpectedVersion:null,createdAt:'2026-12-01T10:00:00Z',updatedAt:'2026-12-01T10:00:00Z'});
const quickState=p=>({...quick.emptySiteQuickDraft(ACCOUNT),enrichmentComplete:true,
 result:{ok:true,version:1,accountId:ACCOUNT,dnaRevision:REVISION,persisted:false,project:p}});

// Execute the actual React mount effect with the browser's storage interface.
function hydrate(entries){
 let callback;
 function visit(node){
  if(ts.isCallExpression(node)&&node.expression.getText(ast)==='useEffect'&&node.arguments[0]?.getText(ast).includes('let restored = emptySiteQuickDraft'))callback=node.arguments[0];
  ts.forEachChild(node,visit);
 }
 visit(ast);assert.ok(callback);
 const noop=()=>{},ref={current:null}, observedDraft={current:null},draftRef={current:null};
 const raw=new Map(entries);
 const scope={...quick,accountId:ACCOUNT,acceptedPagesRef:{current:undefined},cacheKey:'current',legacyKey:'old',localKey:'preview',domainKey:'domain',draftRef,observedDraft,
  localStorage:{getItem:k=>raw.get(k)??null,setItem:()=>assert.fail('write at mount'),removeItem:()=>assert.fail('deleted existing data')},
  ...load('app/dashboard/sites/siteGeneratedProject.ts'),...load('app/dashboard/sites/siteCreateMediaClient.ts'),...load('app/dashboard/sites/domainSelectionClient.ts'),
  isLegacyFileSite:legacy, pendingGeneration:j=>j&&!['completed','known_failed'].includes(j.status),unresolvedIntent:i=>i&&i.status!=='applied'};
 for(const name of callback.getText(ast).matchAll(/\b(set[A-Z]\w*)\(/gu))scope[name[1]]=noop;
 for(const name of ['controller','sequence','domainReadSequence','locked','recoverySequence','recoveryCheckedKey','consumedHandoff','pendingFileCopy'])scope[name]={...ref};
 const compiled=ts.transpileModule('const effect='+callback.getText(ast)+';effect();',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 new Function(...Object.keys(scope),compiled)(...Object.values(scope));
 return {draft:draftRef.current,observed:observedDraft.current,raw};
}
test('native creator mount quarantines every local file-import slot, keeps archived bytes, and restores native work separately',()=>{
 const old=quickState(imported), serialized=quick.encodeSiteQuickDraft(old);
 for(const [slot,value] of [['current',serialized],['old',serialized],['preview',JSON.stringify({result:old.result})]]){
  const first=hydrate([[slot,value]]);
  assert.equal(first.draft.result,null,slot);assert.deepEqual(first.draft.media.images,[]);assert.equal(first.raw.get(slot),value);
  assert.equal(first.observed.storageKey,'current:native');
  const after=hydrate([[slot,value],['current:native',quick.encodeSiteQuickDraft(quickState(native))]]);
  assert.deepEqual(after.draft.result.project,native);assert.equal(after.raw.get(slot),value);
 }
 assert.deepEqual(hydrate([['current',quick.encodeSiteQuickDraft(quickState(native))]]).draft.result.project,native);
 const active={...old,directIntent:{version:1,accountId:ACCOUNT,key,hash:hash(imported),expectedVersion:0,publicationId:key,status:'pending',projectSnapshot:imported}};
 assert.equal(hydrate([['current',quick.encodeSiteQuickDraft(active)]]).draft.directIntent.publicationId,key);
});
test('file imports cannot be suggested as either account copy; a previous direct publication stays independent of the archived draft',async()=>{
 const signal=new AbortController().signal;
 let cloud=imported, direct=null;
 const api=modules({'./siteDirectClient':{readSavedDirectLaunch:async()=>direct},
  './sitePreflightDraftClient':{readSavedSitePreflight:async()=>({project:cloud})}})('app/dashboard/sites/siteDraftRecoveryClient.ts');
 assert.equal(await api.readSiteDraftRecovery(ACCOUNT,signal),null);
 direct={project:imported,directIntent:{publicationId:key,status:'applied'}};
 assert.equal((await api.readSiteDraftRecovery(ACCOUNT,signal)).publishedFileProjectId,imported.id);
 direct.directIntent.status='pending';
 assert.equal((await api.readSiteDraftRecovery(ACCOUNT,signal)).directIntent.publicationId,key);
 direct.directIntent.status='applied';cloud=native;
 assert.deepEqual((await api.readSiteDraftRecovery(ACCOUNT,signal)).project,native);
});
test('archived copies require an applied publication even with the precise draft or preparation key',async()=>{
 let payload=preflight(imported),published=null;
 const calls=[];
 const server=modules({'./siteAdminDatabase':{siteAdminDatabase:{rpc:(rpc,args)=>{calls.push({rpc,args});return {abortSignal:async()=>({data:payload,error:null})};}}},
  './sitePublishedImport':{readPublishedSiteImport:async(access,id)=>{assert.equal(access.accountId,ACCOUNT);assert.equal(id,imported.id);return published;}},
  './adminPilotAccess':{isSiteAdminPilotConfigured:()=>true,isSiteAdminPilotIdentityAllowed:async()=>true},
  './siteProfessionalCreation':{professionalSiteCreationEnabled:()=>true},'./siteAdminPilotPrincipal':{isSiteAdminPilotAccount:()=>false},
  '@/lib/multicompte/server':{getCurrentInrcyAccountScope:async()=>({user:{id:key},scope:{activeAccount:{id:ACCOUNT}}})},
  './creationAccess':{},'./access':{siteId:x=>x}})('lib/sites/preflightDrafts.ts');
 const get=query=>server.readSitePreflightDraft(new Request('https://studio.example.test/api/sites/drafts'+query,{headers:{'X-Inrcy-Account-Id':ACCOUNT}}));
 assert.equal((await get('')).draft,null);
 assert.equal((await get('?draftKey='+key)).draft,null);
 assert.equal((await get('?prepareKey='+key)).draft,null);
 published=native;assert.equal((await get('')).draft,null);
 published=imported;const live=await get('?draftKey='+key);assert.deepEqual(live.draft.project,imported);assert.equal(live.publishedFileProjectId,imported.id);
 payload=preflight(native);assert.deepEqual((await get('')).draft.project,native);
 assert.deepEqual(calls.map(x=>x.rpc),Array(6).fill('site_creation_draft_read'));
});
test('successfully reconciling an already admitted file publication leaves its original key applied and opens that very site',async()=>{
 const pending={version:1,accountId:ACCOUNT,key,hash:hash(imported),expectedVersion:0,publicationId:key,status:'pending',projectSnapshot:imported};
 const current={...quickState(imported),directIntent:pending}, applied={...pending,status:'applied'};
 const changes=[], visits=[];
 const scope={retiredPublication:{intent:{accountId:ACCOUNT},directIntent:pending,project:imported},accountId:ACCOUNT,draftRef:{current},
  run:task=>task(new AbortController().signal,()=>true),launchDirectSite:async input=>{assert.equal(input.intent,pending);assert.deepEqual(input.project,imported);
   visits.push(input.intent.key);return {publication:{projectSnapshot:imported},intent:applied,technicalUrl:'https://example.test/'};},
  setPublishedFile:v=>changes.push(v),setTechnicalUrl:()=>{},setRetiredPublication:v=>assert.equal(v,null),
  update:v=>Object.assign(current,v),setPhase:v=>changes.push(v)};
 action('resumeRetiredPublication',scope)();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(visits,[key]);assert.equal(current.directIntent,applied);assert.deepEqual(changes,[{accountId:ACCOUNT,id:imported.id},'result']);
});
