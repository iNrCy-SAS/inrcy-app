import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { action, ACCOUNT, BASE, modules, PRESETS, RequestError, REVISION } from './page-selection.fixture.mjs';

const { project } = await import(pathToFileURL(path.join(BASE, 'tests/sites/static-renderer.fixture.mjs')).href);
const load = modules();
const drafts = load('app/dashboard/sites/siteQuickCreateDraft.ts');
const planning = load('lib/sites/sitePagePlanning.ts');
const recovery = load('app/dashboard/sites/siteDraftRecoveryClient.ts');
const ref = current => ({ current });
const ignore = () => {};
function fixture() {
 const old = { ...drafts.emptySiteQuickDraft(ACCOUNT), result: { ok: true, accountId: ACCOUNT, version: 1, dnaRevision: REVISION, persisted: false, project: project() } };
 const calls = [], errors = [], draftRef = ref(old);
 const scope = {
  enabled: true, scopeReady: true, locked: ref(false), mediaBusy: false, mediaBusyRef: ref(false), recoveryPending: false,
  recoveryCheckedKey: ref('scope'), cacheKey: 'scope', scopeRef: ref('scope'), accountId: ACCOUNT, alive: ref(true),
  sequence: ref(0), domainReadSequence: ref(0), controller: ref(null), draftRef, resetUnavailable: ref(false),
  t: key => key, SiteConnectionRequestError: RequestError, SiteImagesRequestError: load("app/dashboard/sites/siteImagesClient.ts").SiteImagesRequestError, setError: value => errors.push(value),
  setBusy: ignore, setQueued: ignore, setPreview: ignore, setPhase: ignore, setPublicPending: ignore, setTechnicalUrl: ignore,
  setPublicationMatchesPreview: ignore, setDomainLaunch: ignore, setMatchedDomainProject: ignore, setDomainLaunchAllowed: ignore,
  setRecoveryCandidate: ignore, setRecoveryKeptLocal: ignore, setDraft: next => calls.push(['display', next]),
  onAnswersChange: answers => calls.push(['answers', answers]), confirmInrcy: async () => { calls.push(['confirm']); return true; },
  assertCurrentDraft: ignore,
  savePreviewCopy: async saved => { calls.push(['checkpoint', saved]); },
  readDirectSiteState: async () => ({ publication: null }), readSiteDomainLaunchState: async () => ({ launch: null }),
  readSiteGenerationJournal: async () => null, store: (draft, strict) => { calls.push(['write', draft, strict]); },
  emptySiteQuickDraft: drafts.emptySiteQuickDraft, planSitePagesForCount: planning.planSitePagesForCount,
  isCompletedDomainLaunchIntent: load('app/dashboard/sites/siteDomainLaunchClient.ts').isCompletedDomainLaunchIntent,
 };
 scope.pendingGeneration = action('pendingGeneration', {});
 scope.unresolvedIntent = action('unresolvedIntent', {});
 scope.pendingDraftWork = action('pendingDraftWork', scope);
 function start() { scope.run = action('run', scope); return action('startFromDna', scope)(); }
 return { scope, start, old, errors, calls, draftRef };
}
test('checkpoint the exact displayed preview before replacing the local draft; reload requires an explicit choice of account copy', async () => {
 const f = fixture(); await f.start();
 assert.deepEqual(f.calls.map(x => x[0]), ['confirm','checkpoint','write','display','answers']);
 assert.equal(f.calls[1][1], f.old.result.project); assert.equal(f.calls[2][2], true);
 const restored = drafts.parseSiteQuickDraft(JSON.parse(drafts.encodeSiteQuickDraft(f.draftRef.current)), ACCOUNT);
 assert.equal(restored.startedFromDna, true); assert.equal(restored.pageCount, 3); assert.deepEqual(restored.answers.pages, PRESETS[0]);
 for (const key of ['result','directIntent','domainLaunchIntent','domain','preflightDraft','launchJournal','generationJournal','imagePending']) assert.equal(restored[key], null, key);
 assert.equal(recovery.siteDraftRecoveryDisposition(restored, { intent: { accountId: ACCOUNT }, project: f.old.result.project }), 'different');
});
test('lock is held before the dialog; cancellation and an account change during confirmation leave the original intact', async () => {
 for (const changeAccount of [false,true]) {
  const f = fixture(); let resolve;
  f.scope.confirmInrcy = () => new Promise(yes => { resolve = yes; });
  const running = f.start(); assert.equal(f.scope.locked.current, true); await f.start();
  if (changeAccount) f.scope.scopeRef.current = 'other';
  resolve(changeAccount); await running; assert.equal(f.draftRef.current, f.old); assert.deepEqual(f.calls, []);
 }
});
test('local generation, media, direct, legacy launch and recovery operations prevent a reset', async () => {
 for (const [key, value] of Object.entries({ imagePending:{}, mediaRecoveryBlocked:true, generationJournal:{status:'unknown'}, directIntent:{status:'submitting'}, launchJournal:{preparation:{requestId:'old'}} })) {
  const f=fixture(); f.old[key]=value; await f.start(); assert.equal(f.draftRef.current,f.old); assert.ok(!f.calls.some(c=>c[0]==='confirm'),key);
 }
 for (const guard of ['resetUnavailable','mediaBusyRef']) { const f=fixture(); f.scope[guard].current=true; await f.start(); assert.ok(!f.calls.some(c=>c[0]==='confirm')); }
});
test('unsettled account journals, mismatching domain proof and read failures keep the preview', async () => {
 for (const [read, response] of [
  ['readDirectSiteState',{publication:{status:'needs_attention'}}], ['readSiteDomainLaunchState',{launch:{live:false}}],
  ['readSiteGenerationJournal',{status:'processing'}], ['readSiteGenerationJournal',new Error('offline')],
  ['readSiteDomainLaunchState',{launch:{live:true,domain:'other.test'}}],
 ]) {
  const f=fixture(); if(response.launch?.live) f.old.domainLaunchIntent={domain:'selected.test'};
  f.scope[read]=async()=>{if(response instanceof Error) throw response; return response;};
  await f.start(); assert.equal(f.draftRef.current,f.old); assert.ok(!f.calls.some(c=>c[0]==='checkpoint')); assert.ok(f.errors.at(-1));
 }
});
test('server acknowledgement and durable browser storage are both required before replacement', async () => {
 for (const fail of ['save','store','scope']) {
  const f=fixture(); f.scope.savePreviewCopy=async()=>{if(fail==='save')throw new Error('offline'); if(fail==='scope')f.scope.scopeRef.current='other';};
  if(fail==='store')f.scope.store=draft=>{if(draft!==f.old)throw new RequestError('SITE_CREATE_STORAGE_UNAVAILABLE');};
  await f.start(); assert.equal(f.draftRef.current,f.old); assert.ok(!f.calls.some(c=>c[0]==='display'));
  if(fail==='store')assert.equal(f.errors.at(-1),'quickDraftStorageError');
 }
});

test('reset preserves the old preview after domain activation or republication and rejects unresolved or different operations', async () => {
 const intent={id:'launch-1',domain:'atelier.example',publicationId:'initial-v1',projectHash:'initial-hash'};
 const live={id:intent.id,domain:intent.domain,live:true,ownership:'verified',publicationId:'activation-v3',projectHash:intent.projectHash};
 for (const [saved,launch,status,allowed] of [
  [intent,live,'applied',true], [intent,{...live,publicationId:'new-v4',projectHash:'new-hash'},'applied',true],
  [{...intent,id:null},{...live,publicationId:intent.publicationId},'applied',false], [{...intent,id:'other'},live,'applied',false],
  [intent,{...live,domain:'other.example'},'applied',false], [intent,{...live,live:false},'applied',false],
  [intent,{...live,ownership:'unverified'},'applied',false], [intent,null,'applied',false],
  [intent,live,'pending',false], [intent,live,'needs_attention',false], [intent,live,null,false],
 ]) {
  const f=fixture();f.old.domainLaunchIntent=saved;f.scope.readSiteDomainLaunchState=async()=>({launch});
  f.scope.readDirectSiteState=async()=>({publication:status?{status}:null});
  await f.start();
  if (allowed) {
   assert.deepEqual(f.calls.map(x=>x[0]),['confirm','checkpoint','write','display','answers']);
   assert.equal(f.calls[1][1],f.old.result.project);assert.equal(f.draftRef.current.startedFromDna,true);
   assert.deepEqual(f.draftRef.current.answers.pages,PRESETS[0]);
  } else {
   assert.deepEqual(f.calls.map(x=>x[0]),['confirm']);assert.equal(f.draftRef.current,f.old);
   assert.equal(f.errors.at(-1),'draftRecoveryPublicationPending');
  }
 }
});

test('a concurrent update or failed guarded persist immediately before the checkpoint prevents its POST', async () => {
 for (const storageFailure of [false,true]) {
  let posts=0, changed=false;
  const {checkpointSiteDraftPreview}=modules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,
   requestSiteJson:async()=>{posts++;throw Error('unexpected POST');}
  }})('app/dashboard/sites/sitePreflightDraftClient.ts');
  await assert.rejects(checkpointSiteDraftPreview({
   accountId:ACCOUNT, project:project(), signal:new AbortController().signal,
   persist:async()=>{if(storageFailure)throw new RequestError('SITE_CREATE_STORAGE_UNAVAILABLE');changed=true;},
   checkCurrent:()=>{if(changed)throw new RequestError('SITE_LOCAL_DRAFT_CHANGED');},
  }),e=>e.code===(storageFailure?'SITE_CREATE_STORAGE_UNAVAILABLE':'SITE_LOCAL_DRAFT_CHANGED'));
  assert.equal(posts,0);
 }
});

test('a last writer after the checkpoint is preserved at the final local replacement',async()=>{
 const f=fixture();let durable='A',writes=0;
 f.scope.assertCurrentDraft=()=>{if(durable!=='A')throw new RequestError('SITE_LOCAL_DRAFT_CHANGED');};
 f.scope.store=(_next,_strict,_serverBacked,checkCurrent)=>{checkCurrent();writes++;};
 f.scope.savePreviewCopy=async()=>{durable='B';};
 await f.start();
 assert.equal(writes,0);assert.equal(durable,'B');assert.equal(f.draftRef.current,f.old);assert.equal(f.errors.at(-1),'workspaceErrorChanged');
});

test('after reset conflict, queued edits, generation and server-backed writes cannot restore stale bytes even if storage later matches again', async()=>{
 const f=fixture(), key=f.scope.cacheKey, original=drafts.encodeSiteQuickDraft(f.old);
 const observedDraft=ref({key,raw:original}), conflict=ref(null), durable=ref(original);
 let writes=0, generated=0;
 Object.assign(f.scope,{observedDraft,useCallback:fn=>fn,setConflictKey:value=>{conflict.current=value;},recoverySequence:ref(0),
  localStorage:{getItem:()=>durable.current,setItem:(_key,bytes)=>{writes++;durable.current=bytes;}},encodeSiteQuickDraft:drafts.encodeSiteQuickDraft});
 for(const name of ['assertCurrentDraft','store','update','run']) f.scope[name]=action(name,f.scope);
 f.scope.assertCurrentDraft();
 durable.current=drafts.encodeSiteQuickDraft({...f.old,instructions:'Choix de B'});
 const changed=durable.current;
 for(const patch of [{pageCount:8},{instructions:'texte de A'},{media:{...f.old.media,useAi:false}}]) {
  const before=f.draftRef.current;
  f.scope.update(patch);assert.equal(f.draftRef.current,before);
 }
 assert.equal(conflict.current,key);assert.equal(durable.current,changed);
 await f.scope.run(async()=>{generated++;},true,true);
 assert.throws(()=>f.scope.store(f.old,false,true),e=>e.code==='SITE_LOCAL_DRAFT_CHANGED');
 durable.current=original;
 assert.throws(()=>f.scope.store(f.old,true,true),e=>e.code==='SITE_LOCAL_DRAFT_CHANGED');
 assert.equal(generated,0);assert.equal(writes,0);
});
