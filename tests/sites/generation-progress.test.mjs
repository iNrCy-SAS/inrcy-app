import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { installRedesignDatabase } from './redesign-pipeline-admission.fixture.mjs';
import { ACCOUNT, OTHER } from './import-ai.fixture.mjs';
import { ROOT, ADMIN, sha } from './static-backend-fixture.mjs';
import { modules } from './static-renderer.fixture.mjs';

test('progress RPC exposes only completed steps for the requesting actor and current attempt in each Sites schema',async()=>{
 const db=await installRedesignDatabase();
 try {
  await db.exec(await fs.readFile(path.join(ROOT,'supabase/migrations/20261212170003_site_generation_progress.sql'),'utf8'));
  await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$2,'member',false)",[ACCOUNT,OTHER]);
  const methods=(await db.query("SELECT n.nspname AS schema,p.proname AS name,p.provolatile AS volatility,p.prosecdef AS definer,p.proconfig AS config FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname IN ('site_generation_progress','inrcy_pro_site_generation_progress')")).rows;
  assert.equal(methods.length,3);
  for(const proc of methods){
   assert.equal(proc.volatility,'s');assert.equal(proc.definer,false);assert.ok(proc.config.some(k=>k.startsWith('search_path=')));
   for(const role of ['anon','authenticated','service_role']){
    const name=proc.schema+'.'+proc.name+'(uuid,uuid,uuid)';
    assert.equal((await db.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[role,name])).rows[0].allowed,role==='service_role');
   }
  }
  for(const [schema,account] of [['site_admin_pilot',ADMIN],['site_pro_creation',ACCOUNT]]){
   const rpc=schema==='site_admin_pilot'?schema+'.site_generation_progress':'public.inrcy_pro_site_generation_progress';
   const read=(accountId,actorId,key,role='service_role')=>db.transaction(async tx=>{
    assert.ok(['service_role','anon','authenticated'].includes(role));
    await tx.exec('SET LOCAL ROLE '+role);
    return (await tx.query('SELECT '+rpc+'($1,$2,$3) AS stages',[accountId,actorId,key])).rows[0].stages;
   });
   const draftKey=randomUUID(),journal=randomUUID(),worker=randomUUID(),hash=sha('{}');
   assert.deepEqual(await read(account,account,draftKey),[]);
   await db.query('INSERT INTO '+schema+'.site_generation_journals(id,account_id,actor_id,draft_key,prepare_key,publication_key,operation,input_serialized,input_hash,dna_revision,worker_id,lease_expires_at,attempt) VALUES($1,$2,$2,$3,$4,$5,\'generate\',\'{}\',$6,$6,$7,now()+interval \'1 minute\',2)',[journal,account,draftKey,randomUUID(),randomUUID(),hash,worker]);
   for(const attempt of [1,2])await db.query('INSERT INTO '+schema+'.site_generation_pipeline_runs(journal_id,attempt,account_id,actor_id,worker_id,fence,input_hash,plan_serialized,plan_hash,plan,started_at,updated_at,deadline_at) VALUES($1,$2,$3,$3,$4,1,$5,\'{}\',$5,\'{}\',now(),now(),now()+interval \'1 minute\')',[journal,attempt,account,worker,hash]);
   const generated={direction:'anthropic/claude-sonnet-5.5',writing:'anthropic/claude-opus-5.5',seo:'openai/gpt-6.2-sol'};
   const add=async(attempt,name,state,generation=0)=>{
    const raw=state==='completed'?'{"fixture":"private content"}':null;
    await db.query('INSERT INTO '+schema+'.site_generation_pipeline_steps(journal_id,attempt,stage,generation,repair,context_hash,request_hash,model,output_tokens,timeout_ms,state,output_serialized,output_hash,output,error_code,started_at,settled_at) VALUES($1,$2,$3,$4,$5,$6,$6,$7,10,1000,$8,$9,$10,$11::jsonb,$12,now(),CASE WHEN $8=\'started\' THEN NULL ELSE now() END)',[journal,attempt,name,generation,generation===1,hash,generated[name],state,raw,raw?sha(raw):null,raw,['invalid','unknown'].includes(state)?'SITE_AI_INVALID_RESPONSE':null]);
   };
   await add(1,'seo','completed');await add(2,'direction','completed');await add(2,'writing','invalid');await add(2,'seo','started');
   assert.deepEqual(await read(account,account,draftKey),['direction']);
   await add(2,'writing','completed',1);
   assert.deepEqual(await read(account,account,draftKey),['direction','writing']);
   assert.deepEqual(await read(account,account,randomUUID()),[]);
   if(account===ACCOUNT){
    assert.deepEqual(await read(account,OTHER,draftKey),[]);assert.deepEqual(await read(OTHER,OTHER,draftKey),[]);
   }else await assert.rejects(read(account,OTHER,draftKey));
   for(const role of ['anon','authenticated'])await assert.rejects(read(account,account,draftKey,role),/permission denied/);
  }
 }finally{await db.close();}
});

test('progress GET requires the scoped journal permission, uses its actor and returns only ordered milestones with private no-store headers',async()=>{
 let principal={accountId:ACCOUNT,actorId:OTHER},allowed=true,response={data:['seo','unexpected','direction','seo',{output:'private content'}],error:null};
 const calls=[];
 const rpc=schema=>(name,args)=>({abortSignal:signal=>{assert.ok(signal instanceof AbortSignal);calls.push({schema,name,args});return Promise.resolve(response);}});
 class BoundaryError extends Error {}
 const load=modules({
  'next/server':{NextResponse:{json:Response.json}},'@/lib/rateLimit':{},'@/lib/multicompte/server':{},
  './adminPilotAccess':{},'./professionalAccess':{},'./siteProfessionalCreation':{},'./siteProfessionalPublicationPolicy':{},
  './poolContracts':{WordPressPoolError:BoundaryError},'./publishingContracts':{SitePublishError:BoundaryError},'./wordpress':{WordPressConnectorError:BoundaryError},
  '@/lib/supabaseAdmin':{supabaseAdmin:{schema:name=>({rpc:rpc(name)}),rpc:rpc('public')}},
  '@/lib/sites/preflightDrafts':{requireSiteDraftReadAccess:async()=>{if(!allowed)throw new (load('lib/sites/access.ts').SiteApiError)('SITE_ACCESS_DENIED',403);return principal;}},
 });
 const {GET}=load('app/api/sites/generation-progress/route.ts'),key=randomUUID();
 const get=async(query,status)=>{
  const res=await GET(new Request('https://studio.example.test/api/sites/generation-progress?'+query,{headers:{'X-Inrcy-Account-Id':ACCOUNT}}));
  assert.equal(res.status,status);
  assert.deepEqual(new Set(res.headers.get('Cache-Control').split(/,\s*/)),new Set(['private','no-store']));
  assert.equal(res.headers.get('Vary'),'Cookie');
  return res.json();
 };
 assert.deepEqual(await get('draftKey='+key,200),{ok:true,accountId:ACCOUNT,draftKey:key,completedStages:['direction','seo']});
 assert.deepEqual(calls[0],{schema:'public',name:'inrcy_pro_site_generation_progress',args:{p_account_id:ACCOUNT,p_actor_id:OTHER,p_draft_key:key}});
 principal={accountId:ADMIN,actorId:ADMIN};response={data:[],error:null};
 assert.deepEqual((await get('draftKey='+key,200)).completedStages,[]);
 assert.equal(calls[1].schema,'site_admin_pilot');assert.equal(calls[1].name,'site_generation_progress');
 await get('draftKey=invalid',400);allowed=false;await get('draftKey='+key,403);assert.equal(calls.length,2);
 allowed=true;response={data:null,error:{message:'private content'}};
 const error=await get('draftKey='+key,503);assert.equal(error.code,'SITE_STORAGE_UNAVAILABLE');assert.doesNotMatch(JSON.stringify(error),/private content/);
});
