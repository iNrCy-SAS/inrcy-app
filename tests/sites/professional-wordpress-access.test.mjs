import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { ACCOUNT, choose, modules, require } from './page-selection.fixture.mjs';

const pilot = '636340f6-2017-4b1c-b698-49b3e1c7c482';
const owner = randomUUID(), member = randomUUID(), second = randomUUID();
const flag = 'INRCY_SITE_PREMIUM_ENABLED', creationFlag = 'INRCY_SITE_PREMIUM_CREATION_ENABLED';
const target = 'INRCY_SITE_PREMIUM_PILOT_ACCOUNT_ID';
const publication = 'INRCY_SITE_PREMIUM_PUBLICATION_ENABLED', domains = 'INRCY_SITE_PREMIUM_DOMAINS_ENABLED';
const registration = 'INRCY_SITE_PREMIUM_REGISTRATION_ENABLED';
const original = new Map([flag,creationFlag,target,publication,domains,registration,"INRCY_SITE_RELEASE_AUDIENCE"].map(key=>[key,process.env[key]]));
test.afterEach(() => {
  for (const [key,value] of original) { if (value === undefined) delete process.env[key]; else process.env[key]=value; }
});

function fixture(stubs = {}) {
  process.env.INRCY_SITE_RELEASE_AUDIENCE = "professional";
  process.env[flag] = 'true'; delete process.env[creationFlag];
  const state = {
    actor: member, account: ACCOUNT, path: 'connect', memberships: [
      { account_id: ACCOUNT, auth_user_id: owner, role: 'owner', is_default: true },
      { account_id: ACCOUNT, auth_user_id: member, role: 'member', is_default: false },
      { account_id: second, auth_user_id: owner, role: 'owner', is_default: false },
    ], legacy: [{user_id: owner, plan:'premium', status:'active'}], contracts: new Map(), reads: [], readiness: [], ready: false,
  };
  const db = { rpc(name,args) {
    if (name==='inrcy_pro_site_creation_ready') {
      state.readiness.push([args.p_account_id,args.p_actor_id]);
      return {abortSignal:async()=>({data:state.ready,error:null})};
    }
    if (name==='inrcy_site_workspace_edit_window') {
      assert.equal(args.p_account_id,state.account);assert.equal(args.p_actor_id,state.actor);
      return {abortSignal:async()=>({data:{accountId:state.account,limit:50,remaining:6,reserved:0,resetsAt:'2027-01-11T09:00:00+00:00'},error:null})};
    }
    assert.equal(name,'inrcy_site_workspace_path');assert.equal(args.p_account_id,state.account);assert.equal(args.p_actor_id,state.actor);assert.equal(args.p_action,'read');
    return {abortSignal:async()=>({data:{ok:true,accountId:state.account,path:state.path,revision:1},error:null})};
  }, from(table) {
    const rows = table === 'inrcy_account_members' ? state.memberships : table === 'subscriptions' ? state.legacy : [];
    const conditions = []; let limit = Infinity;
    const read = single => {
      state.reads.push(table);
      const subset = rows.filter(row => conditions.every(([key,value]) => row[key] === value)).slice(0,limit);
      return {data:single ? subset[0] ?? null : subset,error:null};
    };
    const query = { select:() => query, eq(key,value) {conditions.push([key,value]);return query;}, limit(n) {limit=n;return query;},
      abortSignal(signal) {signal.throwIfAborted();return query;}, maybeSingle:async()=>read(true), then(resolve,reject){return Promise.resolve(read(false)).then(resolve,reject);} };
    return query;
  }};
  class FixtureError extends Error {}
  const load = modules({
    '@/lib/multicompte/server': {getCurrentInrcyAccountScope:async()=>({user:{id:state.actor},scope:{activeAccount:{id:state.account}}})},
    '@/lib/supabaseAdmin': {supabaseAdmin: db}, '@/lib/rateLimit': {}, 'next/server': {NextResponse:{json:Response.json}},
    '@/lib/accountBillingSubscriptionServer': {getApprovedAccountSubscription:async(account,payer)=>state.contracts.get(account+':'+payer) ?? null},
    './poolContracts': {WordPressPoolError:FixtureError}, './publishingContracts': {SitePublishError:FixtureError}, './wordpress': {WordPressConnectorError:FixtureError},
    ...stubs,
  });
  const req = (route='/api/sites/wordpress', account=state.account) => new Request('https://app.example'+route,{headers:{'X-Inrcy-Account-Id':account}});
  return {state,load,req,rights:load('lib/sites/professionalAccess.ts'), gate:load('lib/sites/access.ts').requireSiteAccess};
}

function enablePilot() {
  process.env.INRCY_SITE_RELEASE_AUDIENCE = 'professional_pilot';
  process.env[target] = ACCOUNT;
  for (const key of [creationFlag, publication, domains, registration]) process.env[key] = 'true';
}

test('a professional pilot rejects missing, malformed, multiple and reserved establishment IDs before any Premium checks', async () => {
  const {state,rights,gate,req,load} = fixture();
  enablePilot();
  const {requireSiteCreationRecoveryAccess: recover} = load('lib/sites/creationAccess.ts');
  for (const id of [undefined, '', '*', ' '+ACCOUNT, ACCOUNT+'\n', ACCOUNT+','+second, '00000000-0000-0000-0000-000000000000',
    '30000000-0000-4000-0000-000000000003', pilot]) {
    if (id === undefined) delete process.env[target]; else process.env[target] = id;
    assert.equal(rights.siteProfessionalRolloutEnabled(), false);
    assert.equal(await rights.readCurrentSiteWorkspaceIdentity(), null);
    await assert.rejects(gate(req()), {code:'SITE_ACCESS_DENIED'});
    await assert.rejects(recover(ACCOUNT, member, {professionalCreation:true}), {code:'SITE_ACCESS_DENIED'});
  }
  process.env[target] = ACCOUNT;
  process.env[flag] = 'false';
  assert.equal(rights.siteProfessionalRolloutEnabled(), false);
  assert.equal(await rights.canOpenSiteWorkspace(ACCOUNT, member), false);
  await assert.rejects(recover(ACCOUNT, member, {professionalCreation:true}), {code:'SITE_ACCESS_DENIED'});
  assert.deepEqual(state.reads, []);
  assert.deepEqual(state.readiness, []);
});

test('the pilot targets one establishment, not the owner, and retains membership, contract, feature and recovery gates', async () => {
  const {state,rights,gate,req,load} = fixture();
  enablePilot();
  state.actor = owner;
  state.contracts.set(second+':'+owner,{plan:'premium',status:'active'});
  const expected = {accountId:ACCOUNT, actorId:owner, canManageInfrastructure:false};
  const {requireSiteCreationRecoveryAccess: recover} = load('lib/sites/creationAccess.ts');
  const routes = ['/api/sites/wordpress','/api/sites/generate','/api/sites/direct','/api/sites/direct/domains','/api/sites/direct/domains/registration'];
  assert.deepEqual(await rights.readCurrentSiteWorkspaceIdentity(), {accountId:ACCOUNT,actorId:owner});
  for (const route of routes) assert.deepEqual(await gate(req(route)), expected);
  await assert.rejects(gate(req(),true), {code:'SITE_ACCESS_DENIED'});
  await assert.rejects(recover(ACCOUNT,owner,{professionalCreation:true}), {code:'SITE_ACCESS_DENIED'});
  state.ready = true;
  assert.deepEqual(await recover(ACCOUNT,owner,{professionalCreation:true}), expected);
  await assert.rejects(recover(ACCOUNT,owner,{infrastructureOnly:true}), {code:'SITE_ACCESS_DENIED'});
  for (const [key,route] of [[creationFlag, routes[1]], [publication, routes[2]], [domains, routes[3]], [registration, '/api/sites/domains/suggest']]) {
    delete process.env[key];
    await assert.rejects(gate(req(route)), {code:'SITE_ACCESS_DENIED'});
    if (key===creationFlag) await assert.rejects(recover(ACCOUNT,owner,{professionalCreation:true}), {code:'SITE_ACCESS_DENIED'});
    process.env[key] = 'true';
  }
  state.contracts.set(ACCOUNT+':'+owner,{plan:'premium',status:'canceled'});
  await assert.rejects(gate(req()), {code:'SITE_ACCESS_DENIED'});
  state.contracts.delete(ACCOUNT+':'+owner);
  assert.equal(await rights.siteProfessionalAccess(ACCOUNT,randomUUID()), false);
  state.account = second;
  state.reads.length = 0;
  assert.equal(await rights.readCurrentSiteWorkspaceIdentity(), null);
  for (const route of routes) await assert.rejects(gate(req(route)), {code:'SITE_ACCESS_DENIED'});
  await assert.rejects(gate(req(routes[0],ACCOUNT)), {code:'SITE_ACCOUNT_CHANGED'});
  await assert.rejects(recover(second,owner,{professionalCreation:true}), {code:'SITE_ACCESS_DENIED'});
  assert.deepEqual(state.reads, []);
  assert.deepEqual(state.readiness, [[ACCOUNT,owner],[ACCOUNT,owner]]);
  process.env.INRCY_SITE_RELEASE_AUDIENCE = 'professional';
  assert.equal((await gate(req())).accountId,second);
  assert.equal((await recover(second,owner,{professionalCreation:true})).accountId,second);
});

test('pilot history restricts draft, generation journal and progress reads before SQL while preserving expired member access', async () => {
  const reads = [], key = randomUUID();
  const storage = {siteAdminDatabase:{rpc(name,args) {
    reads.push([name,args.p_account_id,args.p_actor_id,args.p_draft_key]);
    return {abortSignal:async()=>({data:name==='site_generation_progress' ? ['writing'] : null, error:null})};
  }}};
  const {load,state,req,gate} = fixture({
    './siteAdminDatabase':storage, '@/lib/sites/siteAdminDatabase':storage,
    './generatedProject':{}, './sitePublishedProjectGuard':{}, './siteGenerationJournalCredits':{},
  });
  enablePilot();
  state.actor = owner;
  state.legacy[0].status = 'canceled';
  const endpoints = [['drafts','site_creation_draft_read'],['generation-journal','site_generation_journal_read'],['generation-progress','site_generation_progress']];
  const read = (path, account=state.account) => load('app/api/sites/'+path+'/route.ts').GET(req('/api/sites/'+path+'?draftKey='+key,account));
  await assert.rejects(gate(req('/api/sites/generate')), {code:'SITE_ACCESS_DENIED'});
  state.account = second;
  for (const [path] of endpoints) {
    assert.equal((await read(path)).status,403);
    assert.equal((await read(path,ACCOUNT)).status,409);
  }
  state.account = ACCOUNT;
  delete process.env[creationFlag];
  for (const [path] of endpoints) assert.equal((await read(path)).status,403);
  assert.deepEqual(reads,[]);
  process.env[creationFlag] = 'true';
  for (const account of [ACCOUNT, second]) {
    state.account = account;
    if (account===second) process.env.INRCY_SITE_RELEASE_AUDIENCE = 'professional';
    for (const [path,rpc] of endpoints) {
      const response = await read(path);
      assert.equal(response.status,200);
      assert.equal((await response.json()).accountId,account);
      assert.deepEqual(reads.pop(),[rpc,account,owner,key]);
    }
  }
  assert.deepEqual(reads,[]);
  assert.deepEqual(state.readiness,[]);
});

test('sites-direct filters publication, DNS and order recovery by the pilot establishment before provider work', async () => {
  const pending = ['inrcy_pro_site_static_pending','site_domain_professional_launch_pending','site_domain_professional_order_pending'];
  const calls = [];
  const {load,state} = fixture({
    './adminPilotAccess': {readSiteAdminPilotConfig:()=>null},
    './siteAdminDatabase': {siteAdminDatabase:{rpc(name) {
      calls.push(name);
      assert.ok(pending.includes(name));
      return {abortSignal:async()=>({data:[ACCOUNT,second].map(account_id=>({
        account_id, actor_id:owner, id:randomUUID(), launch_id:randomUUID(),
      })),error:null})};
    }}},
    './siteStaticHost': {readStaticHosts:()=>[{}]},
    './siteStaticStore': {}, './siteImages': {}, './siteStaticBundle': {}, './generatedProject': {}, './sitePublishedProjectGuard': {},
    './ovhDomainRouting': {}, './domainLaunchNetwork': {}, './ovh': {}, './siteStaticAudit': {}, './siteStaticSsl': {},
    './domainRegistrarClient': {}, './domainRegistrationBilling': {}, '@/lib/oauthCrypto': {},
  });
  enablePilot();
  const {runStaticSiteCron} = load('lib/sites/siteStaticCron.ts');
  // Both accounts have queued tasks. Only the selected one may reach the contract RPC.
  // The fake RPC refuses that account to verify the final guard without any host or payment.
  const result = await runStaticSiteCron(new AbortController().signal);
  assert.deepEqual(result, {status:'processed', publications:2, domains:2, registrations:2, retryPending:6});
  assert.deepEqual(calls.sort(), [...pending].sort());
  assert.deepEqual(state.readiness, [[ACCOUNT,owner],[ACCOUNT,owner],[ACCOUNT,owner]]);
  delete process.env[target];
  calls.length = 0;
  assert.deepEqual(await runStaticSiteCron(new AbortController().signal), {status:'disabled'});
  assert.deepEqual(calls, []);
});

test('the retired site option can neither disclose receipts nor accept a new entitlement', async () => {
  const {load, req, state} = fixture();
  const route = load('app/api/sites/founder-options/route.ts');
  for (const action of [route.GET, route.POST]) {
    const response = await action(req('/api/sites/founder-options'));
    assert.equal(response.status, 410);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const data = await response.json();
    assert.equal(data.code, 'SITE_OPTION_RETIRED');
    assert.equal(data.ok, false);
    assert.equal('state' in data, false);
    assert.deepEqual(state.reads, []);
  }
});

test('a Premium contract and legacy release flags cannot open the Sites pilot or start a deferred operation', async () => {
  const {state, rights, gate, req, load} = fixture();
  delete process.env.INRCY_SITE_RELEASE_AUDIENCE;
  process.env[creationFlag] = 'true';
  assert.equal(await rights.canOpenSiteWorkspace(ACCOUNT, member), false);
  assert.equal(await rights.readCurrentSiteWorkspaceIdentity(), null);
  for (const route of ['/api/sites/wordpress', '/api/sites/generate', '/api/sites/direct']) {
    await assert.rejects(gate(req(route)), {code:'SITE_ACCESS_DENIED'});
  }
  await assert.rejects(load('lib/sites/creationAccess.ts').requireSiteCreationRecoveryAccess(ACCOUNT, member, {professionalCreation:true}), {code:'SITE_ACCESS_DENIED'});
  assert.deepEqual(state.reads, []);
});

test('Premium activates only its own account and content routes after a professional rollout, without infrastructure or session-independent recovery', async () => {
  const {state,rights,gate,req,load} = fixture();
  assert.deepEqual(await rights.readCurrentSiteWorkspaceIdentity(),{accountId:ACCOUNT,actorId:member});
  const current = await load('lib/sites/creationAccess.ts').readSiteCreationAccessState(req('/api/sites/creation-access'));
  assert.equal(current.entitled,true);assert.equal(current.requiredPlan,'premium');assert.equal(current.offer.includedPages,4);
  assert.equal(current.reason,'deployment_pending');assert.equal(current.canPublishTechnical,false);assert.equal(current.canManageDomains,false);
  assert.equal(current.generationWindow,null);
  assert.deepEqual(current.aiEdits,{unlimited:false,limit:50,remaining:6,nextEligibleAt:'2027-01-11T09:00:00.000Z',generationCost:40,editCost:1});
  for (const route of ['/api/sites/wordpress','/api/sites/wordpress/changes/test/reconcile']) {
    assert.deepEqual(await gate(req(route)),{accountId:ACCOUNT,actorId:member,canManageInfrastructure:false});
    await assert.rejects(gate(req(route),true),{code:'SITE_ACCESS_DENIED'});
  }
  await assert.rejects(gate(req('/api/sites/wordpress',second)),{code:'SITE_ACCOUNT_CHANGED'});
  state.path='create';
  await assert.rejects(gate(req('/api/sites/wordpress/content')),{code:'SITE_WORKSPACE_PATH_CONFLICT'});
  state.path='connect';
  for (const route of ['/api/sites/ovh','/api/sites/direct/domains','/api/sites/pool','/api/sites/wordpress-credentials']) {
    await assert.rejects(gate(req(route)),{code:'SITE_ACCESS_DENIED'});
  }
  await assert.rejects(load('lib/sites/creationAccess.ts').requireSiteCreationRecoveryAccess(ACCOUNT,member,{infrastructureOnly:true}),{code:'SITE_ACCESS_DENIED'});
  state.actor = randomUUID();
  await assert.rejects(gate(req()),{code:'SITE_ACCESS_DENIED'});
  assert.equal(await rights.readCurrentSiteWorkspaceIdentity(),null);
  state.account = pilot;
  assert.equal(await rights.siteProfessionalAccess(pilot,member),false);
});

test('the internal account owner opening a separate Premium establishment receives only its ordinary Sites wallet and WordPress access',async()=>{
  const {state,gate,req,load}=fixture();
  state.actor=pilot;state.account=second;
  state.memberships=[{account_id:second,auth_user_id:pilot,role:'owner',is_default:false}];
  state.contracts.set(second+':'+pilot,{plan:'premium',status:'active'});
  const current=await load('lib/sites/creationAccess.ts').readSiteCreationAccessState(req('/api/sites/creation-access'));
  assert.equal(current.accountId,second);assert.equal(current.canManageDomains,false);
  assert.equal(current.aiEdits.unlimited,false);assert.equal(current.aiEdits.remaining,6);
  assert.equal(current.aiEdits.generationCost,40);assert.equal(current.aiEdits.editCost,1);
  assert.deepEqual(await gate(req('/api/sites/wordpress')),{actorId:pilot,accountId:second,canManageInfrastructure:false});
});

test('a separate establishment needs its scoped active contract; an inactive or lower edition cannot inherit its payer’s Premium', async () => {
  const {state,rights} = fixture();
  assert.equal(await rights.siteProfessionalAccess(second,owner),false);
  for (const [plan,status,allowed] of [['founder','active',false],['premium','active',true],['standard','active',false],['basic','active',false],['premium','trialing',false],['premium','canceled',false]]) {
    state.contracts.set(second+':'+owner,{plan,status});
    assert.equal(await rights.siteProfessionalAccess(second,owner),allowed);
  }
  state.contracts.set(ACCOUNT+':'+owner,{plan:'standard',app_edition:'premium',status:'active'});
  assert.equal(await rights.siteProfessionalAccess(ACCOUNT,member),false);
  state.contracts.set(ACCOUNT+':'+owner,{plan:'premium',status:'active',end_date:'2000-01-01'});
  assert.equal(await rights.siteProfessionalAccess(ACCOUNT,member),false);
  state.contracts.clear();
  state.memberships[1].role='admin';
  assert.equal(await rights.siteProfessionalAccess(ACCOUNT,member),true);
  state.memberships.push({...state.memberships[0],auth_user_id:randomUUID()});
  assert.equal(await rights.siteProfessionalAccess(ACCOUNT,member),false);
  delete process.env[flag]; state.reads.length=0;
  assert.equal(await rights.siteProfessionalAccess(ACCOUNT,member),false);
  assert.deepEqual(state.reads,[]);
});

test('WordPress storage keeps both credentials and editorial history in the expected schema, with the establishment filter on reads', async () => {
  const calls = [];
  function client(schema) {
    return {from(table) {
      const entry={schema,table,filters:[]}; calls.push(entry);
      const query={select:()=>query,eq(key,value){entry.filters.push([key,value]);return query;},maybeSingle:async()=>({data:null,error:null})};
      return query;
    },schema(name){return client(name);}};
  }
  const load=modules({'@/lib/supabaseAdmin':{supabaseAdmin:client('public')},'./access':{},'@/lib/oauthCrypto':{}});
  const {readWordPressStoredConnection}=load('lib/sites/store.ts');
  for (const account of [pilot, ACCOUNT, second]) {
    const schema=account===pilot?'site_admin_pilot':'public', prefix=account===pilot?'site_':'inrcy_site_';
    await readWordPressStoredConnection(account);
    assert.deepEqual(calls.at(-1),{schema,table:prefix+'wordpress_connections',filters:[['account_id',account]]});
    load('lib/sites/siteWordPressStorage.ts').siteWordPressTable(account,'changes');
    assert.equal(calls.at(-1).schema,schema); assert.equal(calls.at(-1).table,prefix+'wordpress_changes');
  }
});

test('professional SQL blocks direct browser reads and cross-account restores, and scopes contested writes to the account', async () => {
  const {PGlite}=require('@electric-sql/pglite'), db=new PGlite();
  try {
    await db.exec('CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY); CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
    await db.exec(fs.readFileSync(choose('supabase/migrations/20261212132531_site_premium_wordpress.sql'),'utf8'));
    for (const table of ['inrcy_site_wordpress_connections','inrcy_site_wordpress_changes']) for (const role of ['anon','authenticated','service_role']) {
      const {rows}=await db.query("SELECT has_table_privilege($1,$2,'select') AS can_read, has_table_privilege($1,$2,'insert') AS can_write",[role,table]);
      assert.deepEqual(rows[0],{can_read:role==='service_role',can_write:role==='service_role'});
    }
    await db.query('INSERT INTO public.inrcy_accounts VALUES ($1),($2)',[ACCOUNT,second]);
    const insert=(account,id,back=null)=>db.query(`INSERT INTO public.inrcy_site_wordpress_changes
      (id,account_id,connection_id,site_url,content_kind,content_id,content_title,summary,source,status,payload_enc,base_revision,changed_fields,before_status,restored_from_id)
      VALUES ($1,$2,$3,'https://atelier.example/','pages',1,'Accueil','Titre','ai','applying',repeat('x',48),repeat('a',64),ARRAY['title'],'draft',$4)`,[id,account,randomUUID(),back]);
    const first=randomUUID();
    await insert(ACCOUNT,first);
    await assert.rejects(insert(ACCOUNT,randomUUID()),{code:'23505'});
    await assert.rejects(insert(second,randomUUID(),first),{code:'23503'});
    await insert(second,randomUUID());
    assert.equal((await db.query('SELECT count(*)::int AS n FROM public.inrcy_site_wordpress_changes')).rows[0].n,2);
    assert.equal((await db.query("SELECT to_regclass('public.site_platform_connections') AS infrastructure")).rows[0].infrastructure,null);
  } finally { await db.close(); }
});
