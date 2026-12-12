import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { modules, action, choose, ROOT, BASE, ACCOUNT, REVISION, RequestError, PRESETS, LEGACY } from './page-selection.fixture.mjs';
const { project } = await import(pathToFileURL(path.join(BASE, 'tests/sites/static-renderer.fixture.mjs')).href);
const load = modules(), drafts = load('app/dashboard/sites/siteQuickCreateDraft.ts'), planning = load('lib/sites/sitePagePlanning.ts');
const sha = value => createHash('sha256').update(value).digest('hex');
const result = () => ({ ok: true, accountId: ACCOUNT, version: 1, dnaRevision: REVISION, persisted: true, project: project() });

test('new sites explicitly start at three; historical accepted six-page orders and source hashes remain intact', () => {
 const next = drafts.emptySiteQuickDraft(ACCOUNT); assert.equal(next.pageCount, 3); assert.deepEqual(drafts.quickGenerationPages(next), PRESETS[0]);
 const old = drafts.emptySiteQuickDraft(ACCOUNT, LEGACY); assert.equal(old.pageCount, 6); assert.deepEqual(drafts.quickGenerationPages(old), LEGACY);
 const snapshot = { ...old, result: result() }; delete snapshot.pageCount;
 const signature = drafts.quickInputSignature(ACCOUNT, REVISION, snapshot.answers, 'Une consigne'); snapshot.generatedInstructions = 'Une consigne'; snapshot.inputSignature = signature;
 const parsed = drafts.parseSiteQuickDraft(snapshot, ACCOUNT); assert.equal(parsed.pageCount, 6); assert.deepEqual(drafts.quickGenerationPages(parsed), LEGACY); assert.equal(parsed.inputSignature, signature);
 assert.deepEqual(parsed.result.project, snapshot.result.project);
 const cloud = { ...drafts.emptySiteQuickDraft(ACCOUNT), result: result(), answers: {} }; delete cloud.pageCount;
 assert.equal(drafts.parseSiteQuickDraft(cloud, ACCOUNT).pageCount, 6, 'a cloud snapshot does not silently become the three-page recipe');
 assert.equal(drafts.quickPageCount({ ...next, generationJournal: { status: 'unknown', input: { preferences: { pages: LEGACY } } } }), 6, 'the pending request retains its real six-page selection even before its result returns');
});

test('every explicit 3–8 selection survives the browser journal and uses exactly the canonical server recipe', () => {
 for (let count = 3; count <= 8; count++) {
  const saved = { ...drafts.emptySiteQuickDraft(ACCOUNT), pageCount: count, answers: { pages: planning.planSitePagesForCount(count).pageIds } };
  const parsed = drafts.parseSiteQuickDraft(JSON.parse(drafts.encodeSiteQuickDraft(saved)), ACCOUNT);
  assert.equal(parsed.pageCount, count); assert.deepEqual(drafts.quickGenerationPages(parsed), PRESETS[count - 3]);
 }
 for (const pageCount of [2, 9, 3.5, '8', null]) assert.equal(drafts.parseSiteQuickDraft({ ...drafts.emptySiteQuickDraft(ACCOUNT), pageCount }, ACCOUNT), null);
 assert.equal(drafts.parseSiteQuickDraft(drafts.emptySiteQuickDraft(ACCOUNT), '70000000-0000-4000-8000-000000000007'), null);
});

function generationRuntime(draft) {
 const calls = [], pending = [], draftRef = { current: draft }, stop = new Error('STOP_BEFORE_MODEL');
 const scope = { draftRef, pendingGeneration: journal => !!journal && !['completed','known_failed'].includes(journal.status), siteNeedsImportedComposition: () => false,
  run: task => { const promise = task(AbortSignal.timeout(1000), () => true); pending.push(promise); return promise; },
  refine: () => assert.fail('NO_REFINEMENT'), resumeGenerated: async () => calls.push(['resume']),
  setPhase: () => {}, setStage: () => {}, accountId: ACCOUNT, locale: 'fr-FR',
  requestSiteJson: async () => { calls.push(['creation-plan']); const field = value => ({ value }); return { dnaRevision: REVISION, questionnaire: { fields: { companyName: field('Entreprise exemple'), description: field('Audit, formation et accompagnement.'), services: field(['Audit','Formation','Accompagnement']), goal: field('present_business'), callToAction: field('contact'), language: field('fr'), tone: field('premium'), visualDirection: field(null) } } }; },
  siteCreationMediaPolicy: load("app/dashboard/sites/siteCreateMediaClient.ts").siteCreationMediaPolicy, quickPageCount: drafts.quickPageCount, quickGenerationPages: drafts.quickGenerationPages, quickPreferenceAnswers: drafts.quickPreferenceAnswers, quickInputSignature: drafts.quickInputSignature, quickMediaSignature: drafts.quickMediaSignature,
  onAnswersChange: answers => calls.push(['answers', answers]), unresolvedIntent: () => false, sitePreviewIntent: () => ({ accountId: ACCOUNT }),
  update: patch => Object.assign(draftRef.current, patch), generatePreview: async options => { calls.push(['generate', options]); throw stop; }, SiteConnectionRequestError: RequestError };
 return { calls, pending, stop, scope };
}
test('the actual create action sends the selected recipe once; an unresolved journal resumes before any ADN or model request', async () => {
 for (let count = 3; count <= 8; count++) {
  const fixture = generationRuntime({ ...drafts.emptySiteQuickDraft(ACCOUNT), pageCount: count, answers: { pages: PRESETS[count - 3] } });
  action('generate', fixture.scope)(); await assert.rejects(fixture.pending[0], error => error === fixture.stop);
  assert.deepEqual(fixture.calls.find(call => call[0] === 'generate')[1].answers.pages, PRESETS[count - 3]);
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
});

test('the actual refinement action forwards a chosen mode and saves before exposing the new preview', async () => {
 for (const mode of [undefined, 'auto', 'design', 'text', 'seo']) {
  const draftRef = { current: { ...drafts.emptySiteQuickDraft(ACCOUNT), result: result(), enrichmentComplete: true } }, events = [];
  const scope = { draftRef, accountId: ACCOUNT, unresolvedIntent: () => false, run: task => task(AbortSignal.timeout(1000), () => true), sitePreviewIntent: () => ({ accountId: ACCOUNT }), update: patch => Object.assign(draftRef.current, patch),
   refinePreview: async options => { events.push(['request', options]); return draftRef.current.result; }, savedSitePreflightFromDraft: () => assert.fail('NO_FAKE_CLOUD'), savePreviewCopy: async () => events.push(['save']), setPublicationMatchesPreview: () => events.push(['updated']), siteNeedsImportedComposition: () => false };
  await action('refine', scope)('Ajuster le site', mode);
  const options = events[0][1]; if (mode === undefined || mode === 'auto') assert.equal(Object.hasOwn(options, 'refinementMode'), false); else assert.equal(options.refinementMode, mode);
  assert.deepEqual(events.slice(1), [['save'], ['updated']]);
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

test('all nine translated catalogues preserve every previous message and price while adding only the declared controls', () => {
 const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/sites/page-selection-catalogue-baseline.json'), 'utf8'));
 for (const [locale, expected] of Object.entries(baseline.locales)) {
  const data = JSON.parse(fs.readFileSync(choose('messages/' + locale + '/dashboard.json'), 'utf8'));
  for (const name of baseline.keys) { assert.ok(typeof data.siteWorkspace[name] === 'string' && data.siteWorkspace[name].trim(), locale + ' ' + name); delete data.siteWorkspace[name]; }
  assert.equal(sha(JSON.stringify(data)), expected, locale + ' all pre-existing catalogues and prices must be untouched');
 }
});
