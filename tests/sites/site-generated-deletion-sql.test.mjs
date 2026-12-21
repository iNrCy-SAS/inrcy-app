import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { ACCOUNT, OTHER } from './import-ai.fixture.mjs';
import { ADMIN, sha } from './static-backend-fixture.mjs';
import { siteStudioAdmissionDatabase, studioJournal } from './site-studio-admission.fixture.mjs';
import { migration } from './site-studio-wallet.fixture.mjs';

// Extend the real plan, generation, media and wallet database with the existing
// domain registry and its pilot/professional foreign keys. No network or provider.
async function install(db) {
  const files = await readdir(new URL('../../supabase/migrations/', import.meta.url));
  for (const name of [
    ...files.filter(f => f >= '20261209224544' && f < '20261211' && f.endsWith('.sql')).sort().map(f => f.slice(0, -4)),
    '20261211114003_site_admin_static_domains', '20261211124711_site_admin_included_domain_registration',
    '20261214224204_site_domain_next_invoice', '20261215121510_site_premium_domain_launches',
    '20261215121541_site_pro_domain_publications', '20261215121556_site_premium_domain_orders',
    '20261215121607_site_premium_domain_ssl_scope', '20261220195500_site_web_credit_pricing',
    '20261220205416_retain_admin_pilot_https_receipt_on_site_retirement', '20261220210207_site_generated_deletion',
  ]) {
    try { await db.exec(await migration(name)); }
    catch (error) { throw new Error(name + ' ' + error.message + ' ' + (error.where ?? ''), { cause: error }); }
  }
}

test('Generated-site removal is scoped, fenced and independent of billing', async t => {
  const billing=randomUUID();
  const ctx = await siteStudioAdmissionDatabase({extraAccounts:[billing]});
  const { db, call, workspace } = ctx;
  try {
    await install(db);
    const rpc = (account, action='read', state={}, receipt=null, actor=account, role='service_role') =>
      call('public.inrcy_site_generated_deletion', [account, actor, action, state.projectId ?? null,
        state.version ?? null, state.operationId ?? null, receipt], role);
    const schema = id => id===ADMIN ? 'site_admin_pilot' : 'site_pro_creation';
    const prefix = id => id===ADMIN ? 'site_admin_pilot.' : 'public.inrcy_pro_';
    const rows = async (sql, args=[]) => (await db.query(sql,args)).rows;
    const count = async (table, account) => (await rows('SELECT count(*)::int AS n FROM '+table+' WHERE account_id=$1',[account]))[0].n;
    const path = id => workspace('path',[id,id,'read',null,null]);
    const window = id => workspace('generation_window',[id,id]);
    const snapshot = async () => {
      const result = {};
      for (const table of ['inrcy_site_edit_operations','inrcy_site_studio_receipts','inrcy_site_plan_attempts',
        'inrcy_site_generation_windows','inrcy_site_edit_cycles','inrcy_account_subscriptions','subscriptions',
        'ai_media_credit_ledger','inrcy_site_wordpress_connections','site_admin_pilot.site_wordpress_connections',
        'site_admin_pilot.site_creation_entitlements','site_admin_pilot.site_creation_entitlement_payments']) {
        result[table] = await rows('SELECT * FROM '+table+' t ORDER BY to_jsonb(t)::text');
      }
      return result;
    };
    const prepare = async id => {
      await workspace('path',[id,id,'select','create',(await path(id)).revision]);
      const job = studioJournal(ctx,id,4);
      await job.begin();
      assert.equal((await rpc(id)).reason,'busy');
      await job.start();
      await job.save();
      const table = id===ADMIN ? 'site_admin_pilot.site_wordpress_connections' : 'public.inrcy_site_wordpress_connections';
      await db.query("INSERT INTO "+table+"(account_id,credential_enc,snapshot) VALUES($1,repeat('x',64),'{}')",[id]);
      const ready = await rpc(id);
      assert.equal(ready.allowed,true);
      assert.equal(ready.projectId,'local-preview');
      assert.match(ready.version,/^[0-9a-f]{64}$/);
      return {job,ready};
    };
    await t.test('server-only RPC rejects tenants, ordinary members, invalid subscriptions and unverified pilot', async () => {
      for (const table of ['site_generated_deletions','site_retired_draft_keys']) {
        const [access] = await rows(`SELECT relrowsecurity AS rls,
          has_table_privilege('service_role',oid,'SELECT,INSERT,UPDATE,DELETE') AS direct,
          has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE') AS browser,
          has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE') AS visitor
          FROM pg_class WHERE oid=$1::regclass`,['site_pro_creation.'+table]);
        assert.deepEqual(access,{rls:true,direct:false,browser:false,visitor:false});
      }
      for (const role of ['anon','authenticated']) {
        await assert.rejects(rpc(ACCOUNT,'read',{},null,ACCOUNT,role), /permission denied/);
        await assert.rejects(rpc(ADMIN,'read',{},null,ADMIN,role), /permission denied/);
      }
      await assert.rejects(rpc(ADMIN,'read',{},null,OTHER),/SITE_ACCESS_DENIED/);
      await db.query("SELECT set_config('test.auth_user',$1,false)",[OTHER]);
      await assert.rejects(rpc(ACCOUNT),/SITE_ACCESS_DENIED/);
      await db.exec("RESET test.auth_user");
      await db.query("UPDATE public.profiles SET role='user' WHERE user_id=$1",[ADMIN]);
      await assert.rejects(rpc(ADMIN),/SITE_ACCESS_DENIED/);
      await db.query("UPDATE public.profiles SET role='admin' WHERE user_id=$1",[ADMIN]);
      await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$2,'admin',false)",[ACCOUNT,OTHER]);
      await assert.rejects(rpc(ACCOUNT,'read',{},null,OTHER),/SITE_ACCESS_DENIED/);
      await db.query("UPDATE public.inrcy_account_subscriptions SET status='inactive' WHERE account_id=$1",[ACCOUNT]);
      await assert.rejects(rpc(ACCOUNT),/SITE_ACCESS_DENIED/);
      await db.query("UPDATE public.inrcy_account_subscriptions SET status='active' WHERE account_id=$1",[ACCOUNT]);
      await assert.rejects(rpc(OTHER,'begin'),/SITE_INVALID_REQUEST/);
      assert.deepEqual(await rpc(OTHER),{accountId:OTHER,projectId:null,version:null,allowed:false,
        reason:'no_site',operationId:null,deleted:false,host:null});
    });

    const pilot = await prepare(ADMIN);
    const draft = await prepare(ACCOUNT);
    const second = await prepare(OTHER);

    await t.test('unsettled AI checkpoints reject deletion until their outcome is known', async () => {
      const plan=JSON.stringify({version:1,scope:'seo'});
      await db.query(`INSERT INTO site_pro_creation.site_generation_pipeline_runs
        (journal_id,attempt,account_id,actor_id,worker_id,fence,input_hash,plan_serialized,plan_hash,plan,
         started_at,deadline_at,updated_at)
        SELECT id,attempt,account_id,actor_id,worker_id,fence,input_hash,$2,$3,$2::text::jsonb,
          now(),now()+interval '60 seconds',now()
        FROM site_pro_creation.site_generation_journals WHERE account_id=$1`,[ACCOUNT,plan,sha(plan)]);
      await db.query(`INSERT INTO site_pro_creation.site_generation_pipeline_steps
        (journal_id,attempt,stage,generation,repair,context_hash,request_hash,model,output_tokens,timeout_ms,state,started_at)
        SELECT journal_id,attempt,'seo',0,false,input_hash,plan_hash,'openai/gpt-6.2-sol',256,1000,'started',now()
        FROM site_pro_creation.site_generation_pipeline_runs WHERE account_id=$1`,[ACCOUNT]);
      assert.equal((await rpc(ACCOUNT)).reason,'busy');
      await assert.rejects(rpc(ACCOUNT,'begin',{...draft.ready,operationId:randomUUID()}),/SITE_DELETE_BUSY/);
      await db.query(`UPDATE site_pro_creation.site_generation_pipeline_steps
        SET state='completed',settled_at=now(),output_serialized='{}',output_hash=$1,output='{}'
        WHERE journal_id=$2`,[sha('{}'),draft.job.lease.journalId]);
      assert.equal((await rpc(ACCOUNT)).allowed,true);
    });

    await t.test('draft only, stale revision, cancellation, ownership change, replay and preservation of the 30-day window', async () => {
      const before = await snapshot(), timing = await window(ACCOUNT);
      const request = {...draft.ready, operationId:randomUUID()};
      assert.equal(request.host,null);
      assert.equal(timing.available,false);
      await assert.rejects(rpc(ACCOUNT,'begin',{...request,version:sha('stale')}),/SITE_DELETE_CONFLICT/);
      await assert.rejects(rpc(ACCOUNT,'begin',{...request,projectId:'another'}),/SITE_DELETE_CONFLICT/);
      await assert.rejects(rpc(ACCOUNT,'finish',request),/SITE_DELETE_CONFLICT/);
      await assert.rejects(rpc(OTHER,'begin',request),/SITE_DELETE_CONFLICT/);
      assert.deepEqual(await rpc(ACCOUNT,'begin',request),request);
      assert.deepEqual(await rpc(ACCOUNT,'cancel',request),draft.ready);
      await assert.rejects(rpc(ACCOUNT,'begin',request),/SITE_DELETE_CONFLICT/);
      request.operationId=randomUUID();
      assert.deepEqual(await rpc(ACCOUNT,'begin',request),request);
      assert.deepEqual(await rpc(ACCOUNT),request);
      assert.deepEqual(await rpc(ACCOUNT,'begin',request),request);
      await assert.rejects(rpc(ACCOUNT,'begin',{...request,operationId:randomUUID()}),/SITE_DELETE_CONFLICT/);
      await assert.rejects(workspace('path',[ACCOUNT,ACCOUNT,'reset',null,1]),/SITE_DELETE_BUSY/);
      await assert.rejects(studioJournal(ctx,ACCOUNT,4,sha('source'),'seo').begin(),/SITE_DELETE_BUSY/);
      await assert.rejects(rpc(ACCOUNT,'finish',request,{deleted:true}),/SITE_DELETE_CONFLICT/);
      await db.query("UPDATE public.inrcy_account_members SET role='member' WHERE account_id=$1 AND auth_user_id=$1",[ACCOUNT]);
      await assert.rejects(rpc(ACCOUNT,'finish',request),/SITE_ACCESS_DENIED/);
      await db.query("UPDATE public.inrcy_account_members SET role='owner' WHERE account_id=$1 AND auth_user_id=$1",[ACCOUNT]);
      const done = await rpc(ACCOUNT,'finish',request);
      assert.deepEqual(done,{...request,allowed:false,deleted:true});
      for (const action of ['read','begin','finish']) assert.deepEqual(await rpc(ACCOUNT,action,request),done);
      assert.equal((await rpc(ACCOUNT)).reason,'no_site');
      assert.deepEqual(await path(ACCOUNT),{accountId:ACCOUNT,path:null,revision:2,ok:true});
      assert.deepEqual(await window(ACCOUNT),timing);
      assert.deepEqual(await rpc(OTHER),second.ready);
      assert.deepEqual(await rpc(ADMIN),pilot.ready);
      for(const table of ['site_account_bases','site_creation_drafts','site_generation_journals','site_generation_pipeline_runs']) {
        assert.equal(await count('site_pro_creation.'+table,ACCOUNT),0);
      }
      assert.equal(await count('site_pro_creation.site_retired_draft_keys',ACCOUNT),1);
      assert.equal((await rows('SELECT * FROM site_pro_creation.site_generation_pipeline_steps')).length,0);
      const oldDraft = (await rows('SELECT draft_key FROM site_pro_creation.site_retired_draft_keys WHERE account_id=$1',[ACCOUNT]))[0];
      assert.equal(await call('public.inrcy_pro_site_generation_journal_read',[ACCOUNT,ACCOUNT,oldDraft.draft_key]),null);
      const readDraft = await call('public.inrcy_pro_site_creation_draft_read',[ACCOUNT,ACCOUNT,null,null]);
      assert.equal(readDraft,null);
      assert.deepEqual(await snapshot(),before);
      await workspace('path',[ACCOUNT,ACCOUNT,'select','create',2]);
      await assert.rejects(draft.job.begin(),/SITE_DELETE_CONFLICT/);
      await assert.rejects(studioJournal(ctx,ACCOUNT,4).begin(),/SITE_GENERATION_WINDOW_ACTIVE/);
    });

    async function publish(id) {
      const pubTable = prefix(id)+'site_static_publications';
      const sites = prefix(id)+'site_static_sites';
      const siteId=randomUUID(),hostId='ovh-static-001',url='https://s-native-001.inrcy.fr/direct/sites/'+siteId+'/current/';
      await call(prefix(id)+'site_static_site_ensure',[id,id,siteId,hostId,url]);
      const [{project_serialized:text,project_hash:hash}] = await rows(
        'SELECT project_serialized,project_hash FROM '+schema(id)+'.site_creation_drafts WHERE account_id=$1',[id]);
      const deploy = version => call(prefix(id)+'site_static_publication_begin',[id,id,siteId,randomUUID(),text,hash,version,url,false,null]);
      const publication = await deploy(0);
      assert.equal((await rpc(id)).reason,'busy');
      const manifestHash=sha('manifest-'+siteId);
      const receipt={accountId:id,siteId,hostId,technicalUrl:url,version:1,operationId:publication.id,manifestHash,projectHash:hash,
        baseUrl:url,indexable:false,pages:[],files:[{path:'index.html'}]};
      await db.query("UPDATE "+pubTable+" SET prepare_started=true,publish_started=true,status='applied',phase='applied',manifest_hash=$2,receipt=$3 WHERE id=$1",
        [publication.id,manifestHash,receipt]);
      await db.query("UPDATE "+sites+" SET state='ready',version=1,current_publication_id=$2,row_version=row_version+1 WHERE id=$1",[siteId,publication.id]);
      const state=await rpc(id);
      assert.deepEqual(state.host,{hostId,siteId,technicalUrl:url,publicationId:publication.id,version:1,manifestHash});
      return {state,deploy,siteId,publicationId:publication.id};
    }
    await t.test('pilot: an old WordPress pool project is never treated as a native draft', async () => {
      const plan = randomUUID();
      await db.query(`INSERT INTO site_admin_pilot.site_sql_pool_demands
        (id,account_id,actor_id,idempotency_key,reservation_key,request_hash,project_hash,project,project_serialized)
        SELECT $1,account_id,actor_id,gen_random_uuid(),gen_random_uuid(),project_hash,project_hash,project,project_serialized
        FROM site_admin_pilot.site_creation_drafts WHERE account_id=$2`,[plan,ADMIN]);
      assert.equal((await rpc(ADMIN)).reason,'wordpress');
      await assert.rejects(rpc(ADMIN,'begin',{...pilot.ready,operationId:randomUUID()}),/SITE_DELETE_CONFLICT/);
      assert.equal(await count('site_admin_pilot.site_sql_pool_demands',ADMIN),1);
      await db.query('DELETE FROM site_admin_pilot.site_sql_pool_demands WHERE id=$1',[plan]);
    });

    await t.test('pending image work and uncertain publication cannot be deleted', async () => {
      const key=randomUUID();
      await workspace('photo_job',[OTHER,OTHER,key,sha(key),'local-preview',sha('test'),null,'premium','reserve']);
      assert.equal((await rpc(OTHER)).reason,'busy');
      await assert.rejects(rpc(OTHER,'begin',{...second.ready,operationId:randomUUID()}),/SITE_DELETE_BUSY/);
      await workspace('photo_job',[OTHER,OTHER,key,sha(key),'local-preview',sha('test'),null,'premium','release']);
      assert.equal((await rpc(OTHER)).allowed,true);
    });

    await t.test('linked domain and billing order remain intact and cannot be bypassed by a stale read', async () => {
      await prepare(billing);
      const {state,siteId,publicationId}=await publish(billing);
      const op = {...state,operationId:randomUUID()};
      const domain='atelier-test.fr';
      const launch = await call('site_admin_pilot.site_static_domain_begin',[billing,billing,siteId,publicationId,randomUUID(),
        domain,'choose','inrcy-v1='+sha('challenge')]);
      assert.equal((await rpc(billing)).reason,'domain');
      await assert.rejects(rpc(billing,'begin',op),/SITE_DELETE_DOMAIN_PROTECTED/);
      const quote=randomUUID(),registrant=randomUUID();
      await db.query(`INSERT INTO site_admin_pilot.site_domain_registrants(id,account_id,actor_id,registrant_hash,registrant_enc)
        VALUES($1,$2,$2,$3,repeat('s',64))`,[registrant,billing,sha('contact')]);
      await db.query(`INSERT INTO site_admin_pilot.site_domain_quotes
        (id,account_id,actor_id,site_id,launch_id,domain,idempotency_key,registrant_id,registrant_hash,policy_hash,phase,quote)
        VALUES($1,$2,$2,$3,$4,$5,gen_random_uuid(),$6,$7,$8,'quoted',$9)`,
        [quote,billing,siteId,launch,domain,registrant,sha('contact'),sha('policy'),{currency:'EUR',registrationInclTaxCents:1000}]);
      assert.equal((await rpc(billing)).reason,'billing');
      await db.query(`INSERT INTO site_admin_pilot.site_domain_orders
        (account_id,actor_id,quote_id,site_id,launch_id,domain,quote_hash,registrant_hash,policy_hash,approval)
        VALUES($1,$1,$2,$3,$4,$5,$6,$7,$8,$9)`,[billing,quote,siteId,launch,domain,
        sha('quote'),sha('contact'),sha('policy'),{billingAccepted:true,registrarApprovalSource:'operator-v1',
          contractHash:sha('contract'),nextBillingAt:'2099-12-01T00:00:00.000Z',amountCents:1000}]);
      await db.query("UPDATE site_admin_pilot.site_domain_orders SET phase='registered',provider_order_id=712345,receipt='{}' WHERE account_id=$1",[billing]);
      const before = await rows('SELECT * FROM site_admin_pilot.site_domain_orders WHERE account_id=$1',[billing]);
      assert.equal((await rpc(billing)).reason,'billing');
      await assert.rejects(rpc(billing,'begin',op),/SITE_DELETE_DOMAIN_PROTECTED/);
      assert.deepEqual(await rows('SELECT * FROM site_admin_pilot.site_domain_orders WHERE account_id=$1',[billing]),before);
      assert.equal(await count('site_pro_creation.site_generated_deletions',billing),0);
      assert.equal(await count('public.inrcy_pro_site_static_sites',billing),1);
      assert.equal((await path(billing)).path,'create');
    });

    for (const [id,label,original] of [[ADMIN,'pilot',pilot],[OTHER,'professional',second]]) {
      await t.test(label+' published site requires a matching host receipt, supports retry and preserves other tenants',async () => {
        const {state,deploy,siteId,publicationId}=await publish(id);
        const op={...state,operationId:randomUUID()}, before=await snapshot(), timing=await window(id);
        assert.equal(timing.available,id===ADMIN);
        assert.notEqual(state.version,original.ready.version);
        await assert.rejects(rpc(id,'begin',{...op,version:original.ready.version}),/SITE_DELETE_CONFLICT/);
        assert.deepEqual(await rpc(id,'begin',op),op);
        await assert.rejects(deploy(1),/SITE_DELETE_BUSY/);
        await assert.rejects(call('site_admin_pilot.site_static_domain_begin',
          [id,id,siteId,publicationId,randomUUID(),'blocked-domain.fr','existing','inrcy-v1='+sha('deny')]),/SITE_DELETE_BUSY/);
        const receipt={deleted:true,accountId:id,operationId:op.operationId,siteId,version:1};
        for (const invalid of [null,{deleted:false},{version:2},{accountId:ACCOUNT},{siteId:randomUUID()},
          {operationId:randomUUID()},{extra:'forbidden'}]) {
          await assert.rejects(rpc(id,'finish',op,invalid && {...receipt,...invalid}),/SITE_DELETE_CONFLICT/);
          assert.deepEqual(await rpc(id),op);
        }
        if(id===OTHER) {
          // Fail on the last write, after removing the site's snapshots. The
          // original reservation and all dependencies must be restored together.
          await db.exec(`CREATE FUNCTION public.test_refuse_reset() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'TEST_FINAL_WRITE_CONFLICT'; END; $$;
            CREATE TRIGGER test_refuse_reset BEFORE UPDATE ON public.inrcy_site_workspace_paths
            FOR EACH ROW EXECUTE FUNCTION public.test_refuse_reset();`);
          await assert.rejects(rpc(id,'finish',op,receipt),/TEST_FINAL_WRITE_CONFLICT/);
          await db.exec('DROP TRIGGER test_refuse_reset ON public.inrcy_site_workspace_paths; DROP FUNCTION public.test_refuse_reset()');
          assert.deepEqual(await rpc(id),op);
          assert.equal(await count(schema(id)+'.site_creation_drafts',id),1);
          assert.equal(await count(prefix(id)+'site_static_publications',id),1);
        }
        const done=await rpc(id,'finish',op,receipt);
        assert.deepEqual(done,{...op,deleted:true,allowed:false,host:null});
        assert.deepEqual(await rpc(id,'read',op),done);
        assert.deepEqual(await rpc(id,'finish',op,receipt),done);
        assert.equal((await rpc(id)).reason,'no_site');
        assert.equal(await count(prefix(id)+'site_static_sites',id),0);
        await assert.rejects(call(prefix(id)+'site_static_site_ensure',[id,id,siteId,state.host.hostId,state.host.technicalUrl]),
          /SITE_DELETE_CONFLICT/);
        assert.equal(await count(prefix(id)+'site_static_publications',id),0);
        assert.equal(await count(schema(id)+'.site_creation_drafts',id),0);
        assert.equal(await count(schema(id)+'.site_generation_journals',id),0);
        assert.equal(await count(schema(id)+'.site_account_bases',id),0);
        assert.equal((await path(id)).path,null);
        assert.deepEqual(await snapshot(),before);
        assert.deepEqual(await window(id),timing);
        if(id===ADMIN) {
          await workspace('path',[id,id,'select','create',2]);
          const next = studioJournal(ctx,id,4);
          await next.begin();await next.start();await next.save();
          const current=await rpc(id);
          assert.equal(current.allowed,true);
          assert.notEqual(current.version,state.version);
          assert.deepEqual(await rpc(id,'read',op),done);
          assert.deepEqual(await rpc(id,'finish',op,receipt),done);
          assert.deepEqual(await rpc(id),current);
        }
      });
    }
  } finally { await db.close(); }
});
