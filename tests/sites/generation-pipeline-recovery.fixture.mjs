import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { modules, SiteApiError } from './import-ai.fixture.mjs';
import { project } from './static-renderer.fixture.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');

/** Real coordinator, journal, public handlers and SQL. Only session, provider and quota I/O are simulated. */
export async function verifyCompletedPipelineRecovery({ db, call, p, account }) {
  const access = { accountId: account, actorId: account };
  const draftKey = p.recovery.draftKey, journalId = p.args[2];
  const credits = [], modelCalls = [];
  let committed = false, finishCommitted;
  const finalAckLost = new Promise(resolve => { finishCommitted = resolve; });
  const database = {
    rpc(name, args) {
      return { abortSignal: async () => {
        const data = await call(name, Object.values(args));
        if (name === 'site_generation_pipeline_stage' && args.p_event === 'complete' && args.p_payload.projectSerialized) {
          finishCommitted();
          // The last transaction committed. This worker never observes the response or settles credits.
          return new Promise(() => {});
        }
        return { data, error: null };
      } };
    },
    from(name) {
      assert.equal(name, 'site_generation_journals'); const filters = {};
      return { select() { return this; }, eq(key, value) { filters[key] = value; return this; },
        async maybeSingle() {
          assert.deepEqual(filters, { account_id: account, draft_key: draftKey });
          const rows = await db.query('SELECT id,account_id,draft_key,worker_id,fence,version,attempt,input_hash FROM site_admin_pilot.site_generation_journals WHERE account_id=$1 AND draft_key=$2', [account, draftKey]);
          return { data: rows.rows[0], error: null };
        } };
    },
  };
  const http = { SiteApiError, siteId: v => v, siteJson: (v, status=200) => Response.json(v, { status }),
    siteError: e => { throw e; }, requireSiteMutation: async () => null, readSiteBody: req => req.json() };
  const auth = { requireSiteCreationAccess: async () => access };
  const load = modules({
    './access': http, '@/lib/sites/access': http, './creationAccess': auth, '@/lib/sites/creationAccess': auth,
    './preflightDrafts': { requireSiteDraftReadAccess: async () => access },
    './siteAdminDatabase': { siteAdminDatabase: database },
    '@/lib/aiGatewayPolicy': { createAiOperationBudget: () => ({}) },
    '@/lib/aiGatewayClient': { aiGenerateJSON: async ({ model }) => { modelCalls.push(model); return { title: model }; } },
    './siteGenerationJournalCredits': {
      siteGenerationCreditReference: id => 'site-generation:' + id.journalId + ':' + id.attempt,
      operateSiteGenerationCredits: async (id, command) => {
        assert.equal(id.journalId, journalId); assert.equal(id.accountId, account); assert.equal(id.attempt, 1);
        assert(['observe', 'commit'].includes(command)); credits.push(command);
        if (command === 'commit') { assert.equal(committed, false); committed = true; }
        return { state: committed ? 'committed' : 'reserved', reference: 'site-generation:' + journalId + ':1',
          proofHash: sha('synthetic-credit-boundary'), reason: 'test_receipt' };
      },
    },
  });
  const journal = load('lib/sites/siteGenerationJournal.ts'), route = load('app/api/sites/generation-journal/route.ts');
  const get = async () => (await route.GET(new Request('https://local.invalid/api/sites/generation-journal?draftKey=' + draftKey))).json();
  const reconcile = async () => (await route.POST(new Request('https://local.invalid/api/sites/generation-journal', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'reconcile', draftKey }) }))).json();
  const worker = new journal.SiteGenerationJournalExecution(access, p.receipt.lease, journal.parseSiteGenerationJournalSnapshot(p.receipt.snapshot));
  const store = load('lib/sites/siteGenerationPipelineStore.ts').createSitePipelineStore(worker.pipelineIdentity(), write => worker.registerPipelineFinal(write));
  const plan = load('lib/sites/siteGenerationPipelineContracts.ts').sitePipelinePlan(['home','services','contact'], 'fresh');
  const outputs = await load('lib/sites/siteGenerationPipeline.ts').executeSitePipeline({
    accountId: account, plan, store, signal: new AbortController().signal, beforeCall: async () => {},
    task: stage => ({ stage, schema: {}, system: 'Unit', input: 'Unit', context: { stage },
      validate(raw) { assert.equal(raw.title, plan.stages.find(s => s.stage === stage).model); return raw; } }),
  });
  assert.equal(Object.keys(outputs).length, 3);
  const partial = await reconcile();
  assert.equal(partial.journal.resultAvailable, false); assert.deepEqual(credits, []);
  const stageStates = () => db.query('SELECT state FROM site_admin_pilot.site_generation_pipeline_steps WHERE journal_id=$1 ORDER BY started_at', [journalId]);
  assert.deepEqual((await stageStates()).rows.map(r=>r.state), ['completed','completed','started']);
  const validated = load('lib/sites/generatedProject.ts').parseGeneratedSite(project({ count: 3, media: true }));
  const stoppedWorker = worker.stageResult(validated);
  await Promise.race([finalAckLost, stoppedWorker.then(() => assert.fail('lost worker returned'))]);
  assert.deepEqual((await stageStates()).rows.map(r=>r.state), ['completed','completed','completed']);
  await db.query("UPDATE site_admin_pilot.site_generation_journals SET lease_expires_at=clock_timestamp()-interval '1 second',version=version+1 WHERE id=$1", [journalId]);
  const before = (await get()).journal;
  assert.equal(before.reconcileAllowed, true); assert.equal(before.projectHash, sha(JSON.stringify(validated)));
  assert.deepEqual(before.stagedProject, validated);
  const restored = (await reconcile()).journal; assert.equal(restored.status, 'completed');
  assert.deepEqual(restored.draft.project, validated); assert.equal(restored.creditState, 'committed');
  assert.deepEqual((await get()).journal.draft, restored.draft); assert.deepEqual((await reconcile()).journal.draft, restored.draft);
  assert.deepEqual(credits, ['observe','commit']); assert.deepEqual(modelCalls, plan.stages.map(s => s.model));
  assert.equal((await db.query('SELECT count(*)::int AS n FROM site_admin_pilot.site_creation_drafts WHERE draft_key=$1', [draftKey])).rows[0].n, 1);
}
