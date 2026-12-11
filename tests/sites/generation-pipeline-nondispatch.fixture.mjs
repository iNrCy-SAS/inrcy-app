import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { modules, require, SiteApiError } from './import-ai.fixture.mjs';
import { runtime } from './generation-pipeline.fixture.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const ts = require('typescript');
const transportSource = ts.transpileModule(readFileSync(new URL('../../lib/observability/fetch.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

export async function verifyPipelineNonDispatch({ db, call, account, scenario }) {
  const ambiguous = scenario === 'provider', refundUnavailable = scenario === 'refund_unavailable';
  const actions = [], cost = [], checkpoints = [], access = { accountId: account, actorId: account };
  let sends = 0, elapsed = 0, gateway, reservedFor;
  const guardCode = scenario === 'unavailable' ? 'ai_gateway_guard_unavailable' : 'ai_gateway_account_limit_reached';
  const refusal = () => Object.assign(new Error('Fixed fixture response'), { code: guardCode });
  const transport = { exports: {} };
  class Clock extends Date { static now() { return gateway.now() + elapsed; } }
  new Function('module','exports','require','fetch','Date',transportSource)(transport, transport.exports, key => {
    assert.equal(key, '@/lib/observability/logger'); return { log: { error() {} } };
  }, () => { sends++; throw refusal(); }, Clock);
  gateway = runtime({ overrides: { 'lib/observability/fetch.ts': transport.exports, 'lib/aiGatewayAccountGuard.ts': {
    reserveAiGatewayAccountAttempt: async () => {
      cost.push('check');
      if (scenario === 'deadline') elapsed += 365 * 86400000;
      else if (!ambiguous) throw refusal();
      return { id: 'existing' };
    },
    commitAiGatewayAccountAttempt: async () => cost.push('commit'), rollbackAiGatewayAccountAttempt: async reservation => { if (reservation) cost.push('rollback'); },
    recordAiGatewayAccountFailure: async () => {},
  } } });
  const database = { rpc(name, args) {
    return { async abortSignal() {
      if (name === 'site_generation_pipeline_stage') checkpoints.push(args.p_event);
      const data = await call(name, Object.values(args)); return { data, error: null };
    } };
  } };
  const http = { SiteApiError, siteId: v=>v, siteJson: (v,status=200)=>Response.json(v,{status}),
    siteError: e=>Response.json({code:e.code},{status:e.status}), requireSiteMutation: async()=>null, readSiteBody: req=>req.json() };
  const auth = { requireSiteCreationAccess: async()=>access };
  const reference = id => 'site-generation:' + id.journalId + ':' + id.attempt;
  const receipt = (id,state) => ({ state, reference:reference(id), proofHash:sha(state), reason:'fixture' });
  const load = modules({
    './access':http, '@/lib/sites/access':http, './creationAccess':auth, '@/lib/sites/creationAccess':auth,
    './preflightDrafts':{requireSiteDraftReadAccess:async()=>access}, './siteAdminDatabase':{siteAdminDatabase:database},
    '@/lib/supabaseAdmin':{supabaseAdmin:{}}, '@/lib/aiGatewayClient':gateway.load('lib/aiGatewayClient.ts'),
    '@/lib/aiGatewayPolicy':gateway.load('lib/aiGatewayPolicy.ts'),
    './siteGenerationJournalCredits':{siteGenerationCreditReference:reference,
      reserveSiteGenerationCredits:async id=>{ assert.equal(reservedFor,undefined); reservedFor=reference(id);
        actions.push('reserve');return{receipt:receipt(id,'reserved'),errorResponse:null}; },
      operateSiteGenerationCredits:async(id,command)=>{ assert.equal(reference(id),reservedFor); actions.push(command);
        assert.equal(command,'refund'); if(refundUnavailable)throw Error('accounting receipt unavailable');
        return receipt(id,'refunded'); },
    },
  });
  const contracts=load('lib/sites/siteGenerationJournalContracts.ts'), dnaRevision=sha('fixture-adn'), draftKey=randomUUID();
  const canonical={operation:'generate',accountId:account,dnaRevision,preferences:{},instruction:'',sourceProjectHash:null};
  const recovery={version:1,operation:'generate',draftKey,prepareKey:randomUUID(),publicationKey:randomUUID(),
    expectedDraftVersion:0,inputHash:sha(contracts.canonicalSiteGenerationInput(canonical)),dnaRevision,publicationExpectedVersion:null};
  const api=load('app/api/sites/generation-journal/route.ts');
  const get=async()=>(await (await api.GET(new Request('https://local.invalid/api/sites/generation-journal?draftKey='+draftKey))).json()).journal;
  const options={request:new Request('https://local.invalid/api/sites/generate'),access,recovery,canonical,assertCurrent:async()=>{},
    build:async(beforeCall,worker)=>{
      const store=load('lib/sites/siteGenerationPipelineStore.ts').createSitePipelineStore(worker.pipelineIdentity(),f=>worker.registerPipelineFinal(f));
      const plan=load('lib/sites/siteGenerationPipelineContracts.ts').sitePipelinePlan(['home','services','contact'],'fresh');
      await load('lib/sites/siteGenerationPipeline.ts').executeSitePipeline({accountId:account,plan,store,signal:new AbortController().signal,beforeCall,
        task:stage=>({stage,context:{stage},schema:{type:'object',properties:{},additionalProperties:false},system:'Unit fixture',input:'Unit fixture',
          validate(){assert.fail('provider returned no response');}})});
      assert.fail('failure cannot produce a project');
    }};
  const run=load('lib/sites/siteGenerationExecution.ts').runDurableSiteGeneration;
  const code=ambiguous?'SITE_AI_PIPELINE_RECOVERY_REQUIRED':scenario==='unavailable'?'SITE_AI_UNAVAILABLE':scenario==='deadline'?'SITE_TIMEOUT':'SITE_AI_QUOTA_EXCEEDED';
  await assert.rejects(run(options),error=>error.code===code);
  const state=await get();
  assert.equal(state.status,ambiguous||refundUnavailable?'unknown':'known_failed');
  assert.equal(state.newAttemptAllowed,!ambiguous&&!refundUnavailable);assert.equal(state.resultAvailable,false);
  assert.equal(state.creditState,refundUnavailable?'reserved':'refunded');
  assert.equal(state.errorCode,code);assert.deepEqual(actions,['reserve','refund']);
  assert.deepEqual(cost,ambiguous?['check','commit']:scenario==='deadline'?['check','rollback']:['check']);assert.equal(sends,ambiguous?1:0);
  assert.deepEqual(checkpoints,['read','begin',ambiguous?'unknown':'invalid']);
  const retry=await run(options); assert.equal(retry.status,202);
  assert.equal((await retry.json()).journal.newAttemptAllowed,!ambiguous&&!refundUnavailable);
  assert.deepEqual(actions,['reserve','refund']);assert.equal(sends,ambiguous?1:0);
  // Direct database read checks that the original stage outcome remains visible to operations.
  const observed=await db.query('SELECT state,error_code FROM site_admin_pilot.site_generation_pipeline_steps WHERE journal_id = (SELECT id FROM site_admin_pilot.site_generation_journals WHERE draft_key=$1)',[draftKey]);
  assert.deepEqual(observed.rows,[{state:ambiguous?'unknown':'invalid',error_code:code}]);
  return draftKey;
}
