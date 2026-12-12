/* Portable PostgreSQL/WASM contract tests. No native binary or paid service.
 * Multi-session scheduling is proved separately by the native PostgreSQL17 test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { project } from './static-renderer.fixture.mjs';
import { verifyPipelineNonDispatch } from './generation-pipeline-nondispatch.fixture.mjs';
import { verifyCompletedPipelineRecovery } from './generation-pipeline-recovery.fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.INRCY_TEST_REPO ?? ROOT;
const { PGlite } = createRequire(path.join(BASE, 'package.json'))('@electric-sql/pglite');
const ADMIN = '636340f6-2017-4b1c-b698-49b3e1c7c482';
const sha = value => createHash('sha256').update(value).digest('hex');
const MODELS = { direction: 'anthropic/claude-sonnet-5.5', writing: 'anthropic/claude-opus-5.5', seo: 'openai/gpt-6.2-sol' };
const plan = (scope = 'fresh', names = ['direction', 'writing', 'seo']) => ({
  version: 1, scope, pageIds: ['home', 'services', 'contact'],
  stages: names.map(stage => ({ stage, model: MODELS[stage], maxOutputTokens: 12000, timeoutMs: 1000 })),
});

test('pipeline SQL: real RPCs, immutable parent and portable admission guards', async t => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY);
      CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY);
      CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean);
      CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text);
      CREATE TABLE public.subscriptions(user_id uuid PRIMARY KEY,plan text,status text,start_date date,end_date date);
      CREATE TABLE public.inrcy_account_subscriptions(account_id uuid,auth_user_id uuid,plan text,status text,start_date date,end_date date);
      GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated;
      GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.profiles,public.subscriptions,public.inrcy_account_subscriptions TO service_role;
    `);
    await db.exec(readFileSync(path.join(BASE, 'supabase/migrations/20261209185947_site_admin_pilot_schema.sql'), 'utf8'));
    await db.exec(readFileSync(path.join(ROOT, 'supabase/migrations/20261211173739_site_admin_generation_pipeline_checkpoints.sql'), 'utf8'));
    await db.query('INSERT INTO auth.users VALUES($1)', [ADMIN]);
    await db.query('INSERT INTO public.inrcy_accounts VALUES($1)', [ADMIN]);
    await db.query("INSERT INTO public.profiles VALUES($1,'admin')", [ADMIN]);
    await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)", [ADMIN]);
    const parents = async () => sha(JSON.stringify((await db.query('SELECT to_jsonb(j) AS value FROM site_admin_pilot.site_generation_journals j ORDER BY id')).rows));
    const pipeline = async () => sha(JSON.stringify((await db.query("SELECT * FROM(SELECT 'run' AS kind,to_jsonb(r) AS value FROM site_admin_pilot.site_generation_pipeline_runs r UNION ALL SELECT 'step',to_jsonb(s) FROM site_admin_pilot.site_generation_pipeline_steps s) rows ORDER BY kind,value::text")).rows));
    const call = async (name, args, role = 'service_role') => {
      assert.match(name, /^site_generation_(?:journal|pipeline)_[a-z_]+$/);
      assert(['service_role', 'anon', 'authenticated'].includes(role));
      const finalWrite = name === 'site_generation_pipeline_stage' && args[9] === 'complete' && args[10]?.projectSerialized;
      const before = name.startsWith('site_generation_pipeline_') && !finalWrite ? await parents() : null;
      try {
        return await db.transaction(async tx => {
          await tx.exec('SET LOCAL ROLE ' + role);
          return (await tx.query('SELECT site_admin_pilot.' + name + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') AS value', args)).rows[0].value;
        });
      } finally { if (before) assert.equal(await parents(), before); }
    };
    const refused = promise => assert.rejects(promise, error => ['P0001', '42501', '23514'].includes(error.code));
    const parent = async (operation = 'generate', creditState = 'not_required') => {
      const staged = await db.query("SELECT * FROM site_admin_pilot.site_generation_journals WHERE result IS NOT NULL AND status IN('processing','unknown')");
      for (const row of staged.rows) await call('site_generation_journal_complete', [ADMIN, ADMIN, row.draft_key, row.input_hash, row.version]);
      await db.exec("UPDATE site_admin_pilot.site_generation_journals SET status='known_failed',version=version+1 WHERE status IN('processing','unknown')");
      const worker = randomUUID(), draft = randomUUID(), dna = sha('local-pipeline-dna');
      const input = JSON.stringify({ version: 1, operation, accountId: ADMIN, dnaRevision: dna, preferences: {}, instruction: '', sourceProjectHash: null });
      const recovery = { version: 1, operation, draftKey: draft, prepareKey: randomUUID(), publicationKey: randomUUID(), expectedDraftVersion: 0, inputHash: sha(input), dnaRevision: dna, publicationExpectedVersion: null };
      let value = await call('site_generation_journal_begin', [ADMIN, ADMIN, recovery, input, worker, 300]);
      assert.equal(value.claimed, true);
      for (const [event, data] of [['external_started', {}], ['credit_observed', { state: creditState, reference: 'site-generation:' + value.lease.journalId + ':' + value.lease.attempt, proofHash: sha('synthetic-credit-boundary'), reason: 'internal_admin' }], ['provider_started', {}]]) {
        value = await call('site_generation_journal_step', [ADMIN, draft, worker, value.lease.fence, value.lease.version, event, data]);
      }
      return { recovery, receipt: value, args: [ADMIN, ADMIN, value.lease.journalId, value.lease.attempt, worker, value.lease.fence, sha(input)] };
    };
    const open = async (p, value = plan()) => {
      const serialized = JSON.stringify(value); p.planHash = sha(serialized); p.lastStage = value.stages.at(-1).stage;
      return call('site_generation_pipeline_open', [...p.args, serialized, p.planHash]);
    };
    const stage = (p, name, event, payload = {}, role) => call('site_generation_pipeline_stage', [...p.args, p.planHash, name, event, payload], role);
    const request = (p, name, repair = false) => ({ contextHash: sha(p.planHash + name), requestHash: sha(p.planHash + name + repair), model: MODELS[name], outputTokens: 12000, timeoutMs: 1000, repair });
    const complete = (p, name, req) => {
      const outputSerialized = JSON.stringify({ validated: true, stage: name });
      const projectSerialized = JSON.stringify(project({ count: 3 }));
      const final = name === p.lastStage ? { projectSerialized, projectHash: sha(projectSerialized) } : {};
      return stage(p, name, 'complete', { contextHash: req.contextHash, requestHash: req.requestHash, outputSerialized, outputHash: sha(outputSerialized), ...final });
    };

    await t.test('model update preserves existing rows, hashes, ACLs and triggers; old and new plans remain distinct', async () => {
      const p=await parent();const opened=await open(p),req=request(p,'direction');
      await stage(p,'direction','begin',req);await complete(p,'direction',req);
      const writingReq=request(p,'writing');await stage(p,'writing','begin',writingReq);
      const beforeParents=await parents(),beforePipeline=await pipeline();
      const catalog=async()=>({
        tables:(await db.query("SELECT relname,relrowsecurity,relacl::text FROM pg_class WHERE oid IN('site_admin_pilot.site_generation_pipeline_runs'::regclass,'site_admin_pilot.site_generation_pipeline_steps'::regclass) ORDER BY relname")).rows,
        functions:(await db.query("SELECT proname,proacl::text,prosecdef,proconfig FROM pg_proc WHERE pronamespace='site_admin_pilot'::regnamespace AND proname LIKE 'site_generation_pipeline_%' ORDER BY proname")).rows,
        triggers:(await db.query("SELECT tgname,pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE tgrelid IN('site_admin_pilot.site_generation_pipeline_runs'::regclass,'site_admin_pilot.site_generation_pipeline_steps'::regclass) ORDER BY tgname")).rows,
      });
      const beforeCatalog=await catalog();
      await db.exec(readFileSync(path.join(ROOT,'supabase/migrations/20261211232702_site_admin_generation_art_models.sql'),'utf8'));
      assert.equal(await parents(),beforeParents);assert.equal(await pipeline(),beforePipeline);assert.deepEqual(await catalog(),beforeCatalog);
      assert.deepEqual((await stage(p,'direction','read')).stage.model,MODELS.direction);
      assert.equal((await open(p)).run.planHash,opened.run.planHash);
      const modern=plan();modern.stages[0].model='anthropic/claude-opus-5.5';modern.stages[2].model='openai/gpt-6.1-sol';
      const changedSerialized=JSON.stringify(modern);
      await refused(call('site_generation_pipeline_open',[...p.args,changedSerialized,sha(changedSerialized)]));
      assert.equal(await pipeline(),beforePipeline);
      await complete(p,'writing',writingReq);const seoReq=request(p,'seo');await stage(p,'seo','begin',seoReq);await complete(p,'seo',seoReq);
      assert.equal((await stage(p,'seo','read')).run.calls,3);
      const next=await parent();await open(next,modern);
      for(const entry of modern.stages){const nextReq={...request(next,entry.stage),model:entry.model};assert.equal((await stage(next,entry.stage,'begin',nextReq)).dispatchAllowed,true);await complete(next,entry.stage,nextReq);}
      assert.equal((await stage(next,'seo','read')).run.calls,3);
      const unknownPlan=plan();unknownPlan.stages[0].model='openai/gpt-6.1-sol';await refused(open(await parent(),unknownPlan));
      unknownPlan.stages[0].model=MODELS.direction;unknownPlan.stages[2].model='anthropic/claude-opus-5.5';await refused(open(await parent(),unknownPlan));
      for(const role of ['anon','authenticated']){
        const permissions=await db.query("SELECT has_table_privilege($1,'site_admin_pilot.site_generation_pipeline_steps','SELECT') AS read,has_function_privilege($1,'site_admin_pilot.site_generation_pipeline_validate_plan(jsonb)','EXECUTE') AS call",[role]);
        assert.deepEqual(permissions.rows,[{read:false,call:false}]);
      }
    });

    await t.test('parent operation binds scope before insertion, valid refine scopes replay without writes', async () => {
      for (const [operation, scope, names] of [['generate', 'design', ['direction']], ['generate', 'text', ['writing']], ['generate', 'seo', ['seo']], ['generate', 'mixed', ['direction', 'writing']], ['refine', 'fresh', ['direction', 'writing', 'seo']]]) {
        const p = await parent(operation), before = await pipeline();
        await refused(open(p, plan(scope, names))); assert.equal(await pipeline(), before);
      }
      for (const [scope, names] of [['design', ['direction']], ['text', ['writing']], ['seo', ['seo']], ['mixed', ['direction', 'writing']]]) {
        const p = await parent('refine'), value = plan(scope, names), opened = await open(p, value), before = await pipeline();
        assert.equal(opened.run.calls, 0); assert.equal(opened.dispatchAllowed, false);
        assert.deepEqual(await open(p, value), opened); assert.equal(await pipeline(), before);
      }
    });

    await t.test('real SQL envelope is ordered, one admission per request and outputs are immutable', async () => {
      const p = await parent(), opened = await open(p); assert.equal(opened.run.calls, 0);
      await refused(stage(p, 'seo', 'begin', request(p, 'seo')));
      for (const name of ['direction', 'writing', 'seo']) {
        const req = request(p, name), begun = await stage(p, name, 'begin', req);
        assert.equal(begun.dispatchAllowed, true); assert.equal((await stage(p, name, 'begin', req)).dispatchAllowed, false);
        if (name === p.lastStage) {
          const outputSerialized = JSON.stringify({ validated: true, stage: name });
          const checkpoint = { contextHash: req.contextHash, requestHash: req.requestHash, outputSerialized, outputHash: sha(outputSerialized) };
          const normalized = project({ count: 3 }), projectSerialized = JSON.stringify(normalized);
          const withProject = { ...checkpoint, projectSerialized, projectHash: sha(projectSerialized) };
          const originalJournal = await parents(), originalStages = await pipeline();
          await refused(stage(p, name, 'complete', checkpoint));
          await refused(stage(p, name, 'complete', { ...withProject, outputHash: sha('wrong output') }));
          const otherPages = JSON.stringify({ ...normalized, pages: normalized.pages.slice(0, 2) });
          await refused(stage(p, name, 'complete', { ...withProject, projectSerialized: otherPages, projectHash: sha(otherPages) }));
          const stale = { ...p, args: [...p.args] }; stale.args[5]++;
          await refused(stage(stale, name, 'complete', withProject));
          assert.equal(await parents(), originalJournal); assert.equal(await pipeline(), originalStages);
        }
        const settled = await complete(p, name, req), before = await pipeline();
        assert.equal(settled.stage.state, 'completed'); assert.equal(settled.stage.outputHash, sha(settled.stage.outputSerialized));
        assert.deepEqual(await complete(p, name, req), settled); assert.equal(await pipeline(), before);
        await refused(stage(p, name, 'begin', { ...req, requestHash: sha('changed') }));
      }
      assert.equal((await stage(p, 'seo', 'read')).run.calls, 3);
    });

    await t.test('one repair globally, four calls maximum; unknown never authorizes repair or following stages', async () => {
      let p = await parent(); await open(p);
      for (const name of ['direction', 'writing', 'seo']) {
        const req = request(p, name); await stage(p, name, 'begin', req);
        if (name === 'direction') {
          await stage(p, name, 'invalid', { contextHash: req.contextHash, requestHash: req.requestHash, errorCode: 'SITE_AI_INVALID_RESPONSE' });
          const repair = request(p, name, true); assert.equal((await stage(p, name, 'begin', repair)).dispatchAllowed, true); await complete(p, name, repair);
        } else await complete(p, name, req);
      }
      const end = await stage(p, 'seo', 'read'); assert.equal(end.run.calls, 4); assert.equal(end.run.repairUsed, true);
      p = await parent(); await open(p); const req = request(p, 'direction'); await stage(p, 'direction', 'begin', req);
      await stage(p, 'direction', 'unknown', { contextHash: req.contextHash, requestHash: req.requestHash, errorCode: 'SITE_AI_UNAVAILABLE' });
      const before = await pipeline(); assert.equal((await stage(p, 'direction', 'begin', req)).dispatchAllowed, false);
      await refused(stage(p, 'direction', 'begin', request(p, 'direction', true)));
      await refused(complete(p, 'direction', req)); await refused(stage(p, 'writing', 'begin', request(p, 'writing')));
      assert.equal(await pipeline(), before);
    });

    await t.test('late valid output is conserved, no new call after expiry; ACL and scope revocation apply', async () => {
      const p = await parent(); await open(p); const req = request(p, 'direction'); await stage(p, 'direction', 'begin', req);
      await db.query("UPDATE site_admin_pilot.site_generation_journals SET lease_expires_at=clock_timestamp()-interval '1 second',version=version+1 WHERE id=$1", [p.args[2]]);
      assert.equal((await complete(p, 'direction', req)).stage.state, 'completed');
      await refused(stage(p, 'writing', 'begin', request(p, 'writing')));
      for (const role of ['anon', 'authenticated']) await refused(stage(p, 'direction', 'read', {}, role));
      await db.query("UPDATE public.profiles SET role='member' WHERE user_id=$1", [ADMIN]); await refused(stage(p, 'direction', 'read'));
      await db.query("UPDATE public.profiles SET role='admin' WHERE user_id=$1", [ADMIN]);
      const changed = { ...p, args: [...p.args] }; changed.args[5] += 1; await refused(stage(changed, 'direction', 'read'));
      assert.equal((await db.query('SELECT result_serialized,result_hash,result,draft_id FROM site_admin_pilot.site_generation_journals WHERE id=$1', [p.args[2]])).rows.every(row => Object.values(row).every(value => value === null)), true);
    });
    await t.test('public GET and reconcile recover the final atomic write after worker loss', async () => {
      const p = await parent('generate', 'reserved');
      await verifyCompletedPipelineRecovery({ db, call, p, account: ADMIN });
    });
    const cleanDatabase = await db.dumpDataDir();
    for (const scenario of ['limit','unavailable','deadline','provider','refund_unavailable']) {
      await t.test('public journal and credit proof for ' + scenario, async () => {
        const isolated = new PGlite({ loadDataDir: cleanDatabase });
        try {
          const scopedCall = (name, args) => {
            assert.match(name, /^site_generation_(?:journal|pipeline)_[a-z_]+$/);
            return isolated.transaction(async tx => {
              await tx.exec('SET LOCAL ROLE service_role');
              return (await tx.query('SELECT site_admin_pilot.' + name + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') AS value', args)).rows[0].value;
            });
          };
          await verifyPipelineNonDispatch({ db: isolated, call: scopedCall, account: ADMIN, scenario });
        } finally { await isolated.close(); }
      });
    }
  } finally { await db.close(); }
});
