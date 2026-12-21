import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { dashboardCatalogueBeforeProfessionalContacts } from './domain-registration-catalogue-baseline.fixture.mjs';
import { modules, action, choose, ROOT, BASE, ACCOUNT, REVISION, RequestError, LEGACY } from './page-selection.fixture.mjs';
const { project } = await import(pathToFileURL(path.join(BASE, 'tests/sites/static-renderer.fixture.mjs')).href);
const load = modules(), drafts = load('app/dashboard/sites/siteQuickCreateDraft.ts'), planning = load('lib/sites/sitePagePlanning.ts');
const sha = value => createHash('sha256').update(value).digest('hex');
const result = () => ({ ok: true, accountId: ACCOUNT, version: 1, dnaRevision: REVISION, persisted: true, project: project() });

test('new sites explicitly start at four; historical accepted six-page orders and source hashes remain intact', () => {
 const next = drafts.emptySiteQuickDraft(ACCOUNT); assert.equal(next.pageCount, 4); assert.deepEqual(drafts.quickGenerationPages(next), planning.planNewSitePages(4).pageIds);
 const old = drafts.emptySiteQuickDraft(ACCOUNT, LEGACY); assert.equal(old.pageCount, 6); assert.deepEqual(drafts.quickGenerationPages(old), LEGACY);
 const snapshot = { ...old, result: result() }; delete snapshot.pageCount;
 const signature = drafts.quickInputSignature(ACCOUNT, REVISION, snapshot.answers, 'Une consigne'); snapshot.generatedInstructions = 'Une consigne'; snapshot.inputSignature = signature;
 const parsed = drafts.parseSiteQuickDraft(snapshot, ACCOUNT); assert.equal(parsed.pageCount, 6); assert.deepEqual(drafts.quickGenerationPages(parsed), LEGACY); assert.equal(parsed.inputSignature, signature);
 assert.deepEqual(parsed.result.project, snapshot.result.project);
 const cloud = { ...drafts.emptySiteQuickDraft(ACCOUNT), result: result(), answers: {} }; delete cloud.pageCount;
 assert.equal(drafts.parseSiteQuickDraft(cloud, ACCOUNT).pageCount, 6, 'a cloud snapshot does not silently become the three-page recipe');
 assert.equal(drafts.quickPageCount({ ...next, generationJournal: { status: 'unknown', input: { preferences: { pages: LEGACY } } } }), 6, 'the pending request retains its real six-page selection even before its result returns');
});

test('each new subscription selection survives the browser journal and uses exactly the canonical server recipe', () => {
 for (const count of [4,6,8]) {
  const saved = { ...drafts.emptySiteQuickDraft(ACCOUNT), pageCount: count, answers: { pages: planning.planNewSitePages(count).pageIds } };
  const parsed = drafts.parseSiteQuickDraft(JSON.parse(drafts.encodeSiteQuickDraft(saved)), ACCOUNT);
  assert.equal(parsed.pageCount, count); assert.deepEqual(drafts.quickGenerationPages(parsed), planning.planNewSitePages(count).pageIds);
 }
 for (const pageCount of [2, 9, 3.5, '8', null]) assert.equal(drafts.parseSiteQuickDraft({ ...drafts.emptySiteQuickDraft(ACCOUNT), pageCount }, ACCOUNT), null);
 assert.equal(drafts.parseSiteQuickDraft(drafts.emptySiteQuickDraft(ACCOUNT), '70000000-0000-4000-8000-000000000007'), null);
});

function generationRuntime(draft) {
 const calls = [], pending = [], draftRef = { current: draft }, stop = new Error('STOP_BEFORE_MODEL');
 const scope = { draftRef, siteAnswers: {}, maxPages: 8, isNewSitePageCount: planning.isNewSitePageCount, pendingGeneration: journal => !!journal && !['completed','known_failed'].includes(journal.status),
  run: task => { const promise = task(AbortSignal.timeout(1000), () => true); pending.push(promise); return promise.catch(()=>{}); },
  refine: () => assert.fail('NO_REFINEMENT'), resumeGenerated: async () => calls.push(['resume']),
  setPhase: () => {}, setStage: () => {}, setConstructionRevision: () => {}, setSavedConstruction: () => {}, accountId: ACCOUNT, locale: 'fr-FR',
  requestSiteJson: async () => { calls.push(['creation-plan']); const field = value => ({ value }); return { dnaRevision: REVISION, questionnaire: { fields: { companyName: field('Entreprise exemple'), description: field('Audit, formation et accompagnement.'), services: field(['Audit','Formation','Accompagnement']), goal: field('present_business'), callToAction: field('contact'), language: field('fr'), tone: field('premium'), visualDirection: field(null) } } }; },
  siteCreationMediaPolicy: load("app/dashboard/sites/siteCreateMediaClient.ts").siteCreationMediaPolicy, quickPageCount: drafts.quickPageCount, quickGenerationDirection: drafts.quickGenerationDirection, quickGenerationPages: drafts.quickGenerationPages, quickPreferenceAnswers: drafts.quickPreferenceAnswers, quickInputSignature: drafts.quickInputSignature, quickMediaSignature: drafts.quickMediaSignature,
  onAnswersChange: answers => calls.push(['answers', answers]), unresolvedIntent: () => false, sitePreviewIntent: () => ({ accountId: ACCOUNT }),
  update: patch => Object.assign(draftRef.current, patch), generatePreview: async options => { calls.push(['generate', options]); throw stop; }, SiteConnectionRequestError: RequestError };
 return { calls, pending, stop, scope };
}
test('the first create action preserves explicit site choices ahead of communication defaults and their generic fallback', async () => {
 for (const [siteAnswers, stored, expected] of [
  [{}, {}, ['request_quotes','request_quote']],
  [{goal:'present_business',callToAction:'call'}, {callToAction:'book'}, ['present_business','call']],
  [{}, {callToAction:'book'}, ['request_quotes','book']],
 ]) {
  const draft = drafts.emptySiteQuickDraft(ACCOUNT);
  Object.assign(draft.answers,stored);
  const f = generationRuntime(draft), original = f.scope.requestSiteJson;
  f.scope.siteAnswers=siteAnswers;
  f.scope.requestSiteJson=async()=>{const state=await original();state.questionnaire.fields.goal.value='request_quotes';state.questionnaire.fields.callToAction.value='request_quote';return state;};
  action('generate',f.scope)();await assert.rejects(f.pending[0],error=>error===f.stop);
  const answers=f.calls.find(call=>call[0]==='generate')[1].answers;
  assert.deepEqual([answers.goal,answers.callToAction],expected);
 }
});
test('the chosen composition survives reload and reaches the actual visual brief and input signature', async () => {
 const dictionary=JSON.parse(fs.readFileSync(choose('messages/fr-FR/dashboard.json'),'utf8')).siteWorkspace;
 const seen=new Set();
 for(const preset of drafts.SITE_DIRECTION_PRESETS){
  const runtime=generationRuntime(drafts.emptySiteQuickDraft(ACCOUNT));
  const scope={...runtime.scope,pendingDraftWork:()=>false,siteDirectionChoice:drafts.siteDirectionChoice,t:key=>dictionary[key]};
  action('changeDirection',scope)(preset);
  const restored=drafts.parseSiteQuickDraft(JSON.parse(drafts.encodeSiteQuickDraft(runtime.scope.draftRef.current)),ACCOUNT);
  const resumed=generationRuntime(restored);
  action('generate',resumed.scope)();await assert.rejects(resumed.pending[0],error=>error===resumed.stop);
  const answers=resumed.calls.find(call=>call[0]==='generate')[1].answers;
  assert.equal(answers.visualDirection,restored.directionChoice?.visualDirection);
  assert.equal(restored.directionChoice.preset,preset);
  assert.ok(answers.visualDirection.startsWith(dictionary['generationStylePrompt'+preset]));
  assert.ok(answers.visualDirection.endsWith('\n[iNrCy design: '+preset.toLowerCase()+']'));
  seen.add(drafts.quickInputSignature(ACCOUNT,REVISION,answers,''));
 }
 assert.equal(seen.size,3);
 const old={...drafts.emptySiteQuickDraft(ACCOUNT),directionChoice:{preset:'Elegant',visualDirection:'Ancien brief accepté.'}};
 const recovered=drafts.parseSiteQuickDraft(old,ACCOUNT);
 assert.equal(recovered.directionChoice.visualDirection,old.directionChoice.visualDirection);
 assert.equal(recovered.directionChoice.preset,'Luxury');
});
test('pending generation and unfinished visuals keep their original art direction', () => {
 const stored=drafts.siteDirectionChoice('Luxury','Luxe');
 for(const [pending,result] of [[true,null],[false,{project:{}}]]){
  const runtime=generationRuntime({...drafts.emptySiteQuickDraft(ACCOUNT),result,directionChoice:stored});
  const scope={...runtime.scope,pendingDraftWork:()=>pending,t:()=>assert.fail('NO_NEW_STYLE'),siteDirectionChoice:drafts.siteDirectionChoice};
  action('changeDirection',scope)('Dynamic');action('changeDirection',scope)('Authentic');
  assert.deepEqual(runtime.scope.draftRef.current.directionChoice,stored);
 }
});
test('the actual create action sends the selected recipe once; an unresolved journal resumes before any ADN or model request', async () => {
 for (const count of [4,6,8]) {
  const fixture = generationRuntime({ ...drafts.emptySiteQuickDraft(ACCOUNT), pageCount: count, answers: { pages: planning.planNewSitePages(count).pageIds } });
  action('generate', fixture.scope)(); await assert.rejects(fixture.pending[0], error => error === fixture.stop);
  assert.deepEqual(fixture.calls.find(call => call[0] === 'generate')[1].answers.pages, planning.planNewSitePages(count).pageIds);
  assert.equal(fixture.calls.filter(call => call[0] === 'generate').length, 1);
  assert.equal(fixture.scope.draftRef.current.imagePolicy.targetCount, count * 4 - 2); assert.equal(fixture.scope.draftRef.current.imagePolicy.maxGeneratedImages, count * 4 - 2);
 }
 const old = generationRuntime(drafts.emptySiteQuickDraft(ACCOUNT, LEGACY)); action('generate', old.scope)(); await assert.rejects(old.pending[0], error => error === old.stop); assert.deepEqual(old.calls.find(call => call[0] === 'generate')[1].answers.pages, LEGACY);
 const pending = generationRuntime({ ...drafts.emptySiteQuickDraft(ACCOUNT), generationJournal: { status: 'unknown' } }); action('generate', pending.scope)(); await pending.pending[0]; assert.deepEqual(pending.calls, [['resume']]);
});

test('missing three-service facts produce a finite useful message and return to the form without exposing provider text', async () => {
 const errors = [], phases = [], locked = { current: false }, sequence = { current: 0 }, controller = { current: null }, alive = { current: true }, key = 'account-scope';
 const scope = { enabled: true, scopeReady: true, locked, mediaBusy: false, recoveryPending: false, recoveryCheckedKey: { current: key }, cacheKey: key,
  pendingGeneration: () => false, draftRef: { current: {} }, setError: value => errors.push(value), setBusy: () => {}, setQueued: () => {}, sequence, controller, alive, scopeRef: { current: key }, store: () => {}, SiteConnectionRequestError: RequestError, setPhase: value => phases.push(value), siteConnectionErrorKey: () => assert.fail('NO_GENERIC_OVERRIDE') };
 await action('run', scope)(async () => { throw new RequestError('SITE_SERVICES_DETAILS_REQUIRED'); });
 assert.equal(errors.at(-1), 'pageServicesDetailsRequired'); assert.deepEqual(phases, ['form']); assert.equal(locked.current, false);
 const failed={status:'known_failed',newAttemptAllowed:true,input:{preferences:{pages:planning.planNewSitePages(6).pageIds}}};
 const reject=async()=>{throw new RequestError('SITE_SERVICES_DETAILS_REQUIRED');};
 scope.draftRef.current={creationStep:'media',generationJournal:failed};
 await action('run',{...scope,update:patch=>Object.assign(scope.draftRef.current,patch)})(reject);
 assert.equal(scope.draftRef.current.creationStep,'format');
 assert.equal(scope.draftRef.current.generationJournal,failed);
 const steps=[];
 scope.draftRef.current={result:result(),generationJournal:{...failed,input:{...failed.input,redesign:{mode:'extend',pageCount:6}}}};
 await action('run',{...scope,setRevisionStep:step=>steps.push(step)})(reject);
 assert.deepEqual(steps,['format']);assert.equal(phases.at(-1),'revision');
});

test('a fresh refinement follows the reviewed Personnaliser revision and chosen mode, saving before exposing the new preview', async () => {
 for (const mode of [undefined, 'auto', 'design', 'text', 'seo']) {
  const draftRef = { current: { ...drafts.emptySiteQuickDraft(ACCOUNT), result: result(), enrichmentComplete: true } }, events = [];
  const scope = { draftRef, accountId: ACCOUNT, setLastEdit: edit => events.push(['comparison', edit.current]), unresolvedIntent: () => false, run: task => task(AbortSignal.timeout(1000), () => true), sitePreviewIntent: () => ({ accountId: ACCOUNT }), update: patch => { draftRef.current = { ...draftRef.current, ...patch }; },
   refinePreview: async options => { events.push(['request', options]); options.recovery.persist({status:'submitted'}); return {...draftRef.current.result,project:{...draftRef.current.result.project,tagline:'Une nouvelle accroche'}}; }, savedSitePreflightFromDraft: () => assert.fail('NO_FAKE_CLOUD'), savePreviewCopy: async () => events.push(['save']), setPublicationMatchesPreview: () => events.push(['updated']) };
  const preparation={dnaRevision:'c'.repeat(64)};
  const previousRevision=draftRef.current.result.dnaRevision;
  assert.notEqual(previousRevision,preparation.dnaRevision);
  const milestones=[];
  assert.equal(await action('refine', {...scope,preparation})('Ajuster le site', mode,undefined,undefined,value=>milestones.push(value)),true);
  assert.deepEqual(milestones,mode==='seo'?[20,40,60,80]:[]);
  assert.equal(events[0][1].dnaRevision,preparation.dnaRevision);
  assert.equal(events[0][1].recovery.previous,undefined);
  const options = events[0][1]; if (mode === undefined || mode === 'auto') assert.equal(Object.hasOwn(options, 'refinementMode'), false); else assert.equal(options.refinementMode, mode);
  assert.deepEqual(events.slice(1), [['save'], ['comparison', draftRef.current.result.project], ['updated']]);
 }
});

test('real refinement HTTP clients omit automatic mode entirely and reject malformed modes before any request', async () => {
 const calls = [], response = result(), actual = modules({ './siteConnectionClient': { SiteConnectionRequestError: RequestError, requestSiteJson: async (url, accountId, signal, method, body) => { calls.push({ url, accountId, method, body }); return response; } } });
 const client = actual('app/dashboard/sites/siteCreateClient.ts');
 for (const mode of [undefined, 'auto', 'design', 'text', 'seo']) {
  await client.refinePreview({ accountId: ACCOUNT, dnaRevision: REVISION, answers: {}, project: response.project, instructions: 'Rendre le titre plus clair', refinementMode: mode, signal: AbortSignal.timeout(1000) });
  const call = calls.at(-1); assert.equal(call.url, '/api/sites/refine'); assert.equal(call.method, 'POST'); assert.equal(call.accountId, ACCOUNT);
  if (mode === undefined || mode === 'auto') assert.equal(Object.hasOwn(call.body, 'refinementMode'), false); else assert.equal(call.body.refinementMode, mode);
 }
 const before = calls.length; await assert.rejects(client.refinePreview({ accountId: ACCOUNT, dnaRevision: REVISION, answers: {}, project: response.project, instructions: 'Une consigne', refinementMode: 'foreign-model', signal: AbortSignal.timeout(1000) }), error => error.code === 'SITE_INVALID_REQUEST'); assert.equal(calls.length, before);
});

function processing(recovery) { return { status: 'processing', recovery, version: 1, resultAvailable: false, projectHash: null, draft: null, stagedProject: null, errorCode: null, retryAllowed: false, newAttemptAllowed: false, reconcileAllowed: false, abandonAllowed: false, leaseExpiresAt: '2026-12-11T00:01:00.000Z', creditState: 'reserved' }; }
test('a lost refinement response restores its exact completed media through the workspace, including old partially restored drafts', async () => {
 const calls=[],saved=[],source=load('lib/sites/generatedProject.ts').parseGeneratedSite(project({count:3,media:true}));
 const target=structuredClone(source);target.pages[0].sections[0].title='Une ouverture pour les professionnels';
 const mediaClient=load('app/dashboard/sites/siteCreateMediaClient.ts');
 const projectHash=sha(JSON.stringify(target));
 let completed,visible=false;
 const actual=modules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,requestSiteJson:async(url,accountId,signal,method='GET',body)=>{
  assert.equal(accountId,ACCOUNT);calls.push([method,url]);
  if(method==='GET')return{accountId:ACCOUNT,journal:visible?completed:null};
  assert.equal(url,'/api/sites/refine');assert.equal(completed,undefined,'at most one provider request');
  const recovery=body.recovery;
  completed={...processing(recovery),status:'completed',version:2,resultAvailable:true,projectHash,leaseExpiresAt:null,creditState:'committed',
   draft:{id:'40000000-0000-4000-8000-000000000004',draftKey:recovery.draftKey,prepareKey:recovery.prepareKey,publicationKey:recovery.publicationKey,
    publicationExpectedVersion:null,version:1,project:target,projectHash,domainContext:null,createdAt:'2026-12-11T00:00:00.000Z',updatedAt:'2026-12-11T00:00:01.000Z'}};
  throw new TypeError('Connection lost after the server committed the edit');
 }}});
 const recoveryClient=actual('app/dashboard/sites/siteGenerationRecoveryClient.ts'),intent={version:1,accountId:ACCOUNT,
  prepareKey:'10000000-0000-4000-8000-000000000001',publicationKey:'20000000-0000-4000-8000-000000000002',publicationExpectedVersion:null,preparation:null,publication:null};
 await assert.rejects(recoveryClient.requestRecoverableSiteGeneration({accountId:ACCOUNT,dnaRevision:REVISION,preferences:{},instruction:'Retravailler le titre',
  project:source,refinementMode:'text',operation:'refine',intent,signal:AbortSignal.timeout(2000),persist:value=>saved.push(value),maxPolls:0}),error=>error.code==='SITE_GENERATION_RECOVERY_PENDING');
 visible=true;
 for(const variant of ['local','cross-device','old-completed']){
  const journal=structuredClone(saved.at(-1));if(variant==='cross-device')journal.input=null;if(variant==='old-completed')journal.status='completed';
  const baseline=drafts.emptySiteQuickDraft(ACCOUNT);
  const current={...baseline,generationJournal:journal,media:drafts.projectMediaSelection(source,true),result:{...result(),project:variant==='old-completed'?target:source},
   enrichmentComplete:variant!=='old-completed',imagePolicy:mediaClient.siteCreationMediaPolicy(3,baseline.media)};
  const runtime=generationRuntime(current),before=calls.length;
  const scope={...runtime.scope,projectMediaSelection:drafts.projectMediaSelection,quickMediaSignature:drafts.quickMediaSignature,
   setPhase:()=>{},setQueued:()=>{},setTechnicalUrl:()=>{},setPublicationMatchesPreview:()=>{},
   update:patch=>{const next={...runtime.scope.draftRef.current,...patch};runtime.scope.draftRef.current=drafts.parseSiteQuickDraft(JSON.parse(drafts.encodeSiteQuickDraft(next)),ACCOUNT);},
   resumeSiteGeneration:recoveryClient.resumeSiteGeneration,savedSitePreflightFromDraft:actual('app/dashboard/sites/sitePreflightDraftClient.ts').savedSitePreflightFromDraft,
   enrichSiteProjectMedia:()=>assert.fail('A refinement cannot start image enrichment'),savePreviewCopy:()=>assert.fail('The server has already saved this exact draft')};
  scope.resumeGenerated=action('resumeGenerated',scope);
  action('generate',scope)();await Promise.all(runtime.pending);
  const restored=scope.draftRef.current;
  assert.deepEqual(restored.result.project,target,variant);assert.equal(restored.enrichmentComplete,true);
  assert.equal(restored.imagePolicy,null);assert.equal(restored.imagePending,null);assert.equal(restored.generationJournal.status,'completed');
  assert.deepEqual(restored.media.images,[target.visuals.hero,...target.visuals.gallery]);assert.deepEqual(restored.media.video,target.video);
  assert.equal(restored.enrichedMediaSignature,drafts.quickMediaSignature(restored.media));
  assert.ok(calls.slice(before).length);assert.ok(calls.slice(before).every(([method])=>method==='GET'));
 }
 assert.equal(calls.filter(([method])=>method==='POST').length,1);
});
test('non-auto mode persists in the real canonical journal and survives a GET-only completed resume; tampering cannot change its request', async () => {
 const saved = [], calls = [], source = result().project; let completed = null;
 const actual = modules({ './siteConnectionClient': { SiteConnectionRequestError: RequestError, requestSiteJson: async (url, accountId, signal, method = 'GET', body) => {
  calls.push({ url, method, body }); if (method === 'GET') return { accountId: ACCOUNT, journal: completed };
  assert.equal(url, '/api/sites/refine'); assert.equal(body.refinementMode, 'design'); return { accountId: ACCOUNT, recovery: processing(body.recovery) };
 } } });
 const client = actual('app/dashboard/sites/siteGenerationRecoveryClient.ts'), canonical = actual('lib/sites/siteGenerationJournalContracts.ts');
 const intent = { version: 1, accountId: ACCOUNT, prepareKey: '10000000-0000-4000-8000-000000000001', publicationKey: '20000000-0000-4000-8000-000000000002', publicationExpectedVersion: null, preparation: null, publication: null };
 await assert.rejects(client.requestRecoverableSiteGeneration({ accountId: ACCOUNT, dnaRevision: REVISION, preferences: {}, instruction: 'Repenser la composition', project: source, refinementMode: 'design', operation: 'refine', intent, signal: AbortSignal.timeout(2000), persist: value => saved.push(structuredClone(value)), maxPolls: 0 }), error => error.code === 'SITE_GENERATION_RECOVERY_PENDING');
 const journal = saved.at(-1); assert.equal(journal.input.refinementMode, 'design'); assert.equal(calls.filter(call => call.method === 'POST').length, 1);
 assert.equal(journal.recovery.inputHash, sha(canonical.canonicalSiteGenerationInput({ operation: 'refine', accountId: ACCOUNT, dnaRevision: REVISION, ...journal.input })));
 const oldCanonical = canonical.canonicalSiteGenerationInput({ operation: 'refine', accountId: ACCOUNT, dnaRevision: REVISION, ...journal.input, refinementMode: undefined });
 assert.equal(canonical.canonicalSiteGenerationInput({ operation: 'refine', accountId: ACCOUNT, dnaRevision: REVISION, ...journal.input, refinementMode: 'auto' }), oldCanonical);
 assert.notEqual(journal.recovery.inputHash, sha(oldCanonical));
 const projectHash = sha(JSON.stringify(source)), recovery = journal.recovery;
 completed = { ...processing(recovery), status: 'completed', version: 2, resultAvailable: true, projectHash, leaseExpiresAt: null, creditState: 'committed', draft: { id: '40000000-0000-4000-8000-000000000004', draftKey: recovery.draftKey, prepareKey: recovery.prepareKey, publicationKey: recovery.publicationKey, publicationExpectedVersion: null, version: 1, project: source, projectHash, domainContext: null, createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:01.000Z' } };
 const before = calls.length, resumed = await client.resumeSiteGeneration({ accountId: ACCOUNT, signal: AbortSignal.timeout(1000), persist: () => {}, maxPolls: 0 }, journal, source);
 assert.deepEqual(resumed.result.project, source); assert.equal(resumed.journal.input.refinementMode, 'design'); assert.ok(calls.slice(before).every(call => call.method === 'GET'));
 const tampered = structuredClone(journal); tampered.input.refinementMode = 'seo'; const count = calls.length;
 await assert.rejects(client.resumeSiteGeneration({ accountId: ACCOUNT, signal: AbortSignal.timeout(1000), persist: () => {}, maxPolls: 0 }, tampered, source), error => error.code === 'SITE_INVALID_RESPONSE'); assert.equal(calls.length, count);
 const bad = structuredClone(journal); bad.input.refinementMode = 'foreign'; assert.equal(client.parseSiteGenerationRequestJournal(bad, ACCOUNT), null);
});

test('all translated catalogues preserve every previous message and price while adding only the declared controls', () => {
 const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/sites/page-selection-catalogue-baseline.json'), 'utf8'));
 const locales = fs.readdirSync(choose('messages'), { withFileTypes: true }).filter(dir => dir.isDirectory() && choose('messages/' + dir.name + '/dashboard.json')).map(dir => dir.name);
 assert.deepEqual(Object.keys(baseline.locales).sort(), locales.sort(), 'every dashboard catalogue has a baseline');
 assert.equal(new Set(baseline.keys).size, baseline.keys.length, 'only unique control names');
 for (const [locale, expected] of Object.entries(baseline.locales)) {
  const data = JSON.parse(fs.readFileSync(choose('messages/' + locale + '/dashboard.json'), 'utf8'));
  assert.deepEqual(data.siteWorkspace.wpOverviewWait.match(/\{\w+\}/gu), ['{seconds}'], locale + ' SEO wait duration');
  assert.deepEqual(data.siteWorkspace.wpPagePublic.match(/\{\w+\}/gu)?.sort(), ['{site}', '{title}'], locale + ' publication confirmation');
  const { legalKeys } = baseline;
  assert.deepEqual(Object.keys(data.siteLegal).sort(), [...legalKeys].sort(), locale + ' legal editor');
  for (const key of legalKeys) assert.ok(typeof data.siteLegal[key] === 'string' && data.siteLegal[key].trim());
  delete data.siteLegal;
  for (const name of baseline.keys) { assert.ok(typeof data.siteWorkspace[name] === 'string' && data.siteWorkspace[name].trim(), locale + ' ' + name); delete data.siteWorkspace[name]; }
  const previous = dashboardCatalogueBeforeProfessionalContacts(data, locale);
  assert.equal(sha(JSON.stringify(previous)), expected, locale + ' all pre-existing catalogues and prices must be untouched');
 }
});
