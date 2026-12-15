import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createSiteStudioDatabase,migration} from './site-studio-wallet.fixture.mjs';
import {ADMIN,project,sha} from './static-backend-fixture.mjs';
import {ACCOUNT,OTHER} from './import-ai.fixture.mjs';

export const installStudioAdmission=async db=>db.exec(await migration('20261215012100_site_studio_admission'));

const formats={
  4:['home','services','about','contact'],
  6:['home','services','service2','service3','area','contact'],
  8:['home','services','service2','service3','area','about','faq','contact'],
};

// Use the actual public professional RPCs and the separate administrator RPCs.
export function studioJournal({call,workspace},account,count,source=null,mode=null){
  const rpc=(name,args)=>call((account===ADMIN?'site_admin_pilot.':'public.inrcy_pro_')+name,args);
  const pages=formats[count],operation=source?'refine':'generate';
  const sample=project(),worker=randomUUID(),draftKey=randomUUID(),dnaRevision=sha('synthetic company');
  const frozen=JSON.stringify({version:1,operation,accountId:account,dnaRevision,preferences:{pages},instruction:'Synthetic local test',
    sourceProjectHash:source,...(mode==='seo'?{refinementMode:'seo'}:mode?{redesign:{mode,pageCount:count,designIdentity:'dynamic'}}:{})});
  const envelope={version:1,operation,draftKey,prepareKey:randomUUID(),publicationKey:randomUUID(),expectedDraftVersion:0,inputHash:sha(frozen),dnaRevision,publicationExpectedVersion:null};
  let lease;
  const begin=async()=>{
    const r=await rpc('site_generation_journal_begin',[account,account,envelope,frozen,worker,300]);
    if(r.lease)lease=r.lease;
    return r;
  };
  const step=async(event,payload={})=>{
    const r=await rpc('site_generation_journal_step',[account,draftKey,worker,lease.fence,lease.version,event,payload]);
    if(r.lease)lease=r.lease;
    return r;
  };
  const start=async()=>{
    if(mode==='extend' || mode==='rebuild')await rpc('site_base_revision_authorize',[account,account,lease.journalId,sample.id,source,count]);
    await step('external_started');
    assert.equal(await workspace('generation_included',[account,account,lease.journalId,lease.attempt]),true);
    await step('credit_observed',{state:'not_required',reference:'site-generation:'+lease.journalId+':'+lease.attempt,
      proofHash:sha('confirmed admission'),reason:'site_plan_included'});
    await step('provider_started');
  };
  const save=async()=>{
    const serialized=JSON.stringify({...sample,pages:pages.map(id=>({...sample.pages[0],id,title:id+' '+operation}))});
    const projectHash=sha(serialized);
    await step('result_saved',{projectSerialized:serialized,projectHash});
    const result=await rpc('site_generation_journal_complete',[account,account,draftKey,envelope.inputHash,lease.version]);
    assert.equal(result.status,'completed');
    return projectHash;
  };
  return {begin,step,start,save,get lease(){return lease;}};
}

// Use the native media tables and triggers, including the legacy draft trigger.
// An upgrade test may seed previous site reservations before installing admission.
export async function siteStudioAdmissionDatabase({upgrade=true,extraAccounts=[]}={}) {
  const db=await createSiteStudioDatabase();
  try {
    for(const account of [ACCOUNT,OTHER,ADMIN,...extraAccounts]){
      await db.query('INSERT INTO public.inrcy_accounts(id) VALUES($1)',[account]);
      await db.query('INSERT INTO auth.users VALUES($1)',[account]);
      await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[account]);
      await db.query("INSERT INTO public.subscriptions(user_id,start_date,plan,app_edition) VALUES($1,current_date-1,'Premium','premium')",[account]);
      if(account===ADMIN)await db.query("INSERT INTO public.profiles VALUES($1,'admin')",[account]);
      else await db.query("INSERT INTO public.inrcy_account_subscriptions VALUES($1,$1,'Premium','premium','active',current_date-1,NULL)",[account]);
    }
    for(const name of [
      '20261209185947_site_admin_pilot_schema','20261211113730_site_admin_static_site_publications',
      '20261211173739_site_admin_generation_pipeline_checkpoints','20261211232702_site_admin_generation_art_models',
      '20261212132531_site_premium_wordpress','20261212163000_site_admin_account_base','20261212165000_site_professional_creation',
      '20261212170000_site_professional_static_publications','20261212170001_site_generation_redesign_pipeline',
      '20261212170002_site_generation_extension_checkpoint','20261212170003_site_generation_progress',
      '20261212190000_site_editorial_page_checkpoints','20261212193419_site_workspace_path','20261212202830_site_generation_window',
      '20261212204016_site_workspace_photo_jobs','20261212211042_site_verified_admin_unlimited',
      '20261212222400_site_concise_editorial_contract','20261212231537_site_light_editorial_contract','20261213103000_site_brief_editorial_contract',
    ]) {
      try { await db.exec(await migration(name)); }
      catch(error){throw new Error(name+' '+error.message,{cause:error});}
    }
    if(upgrade)await installStudioAdmission(db);
    const call=(name,args,role='service_role')=>db.transaction(async tx=>{
      assert.match(name,/^(public|site_admin_pilot)\.[a-z_]+$/);
      assert.ok(['service_role','anon','authenticated'].includes(role));
      await tx.exec('SET LOCAL ROLE '+role);
      return (await tx.query('SELECT '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS value',args)).rows[0].value;
    });
    const workspace=(name,args,role)=>call('public.inrcy_site_workspace_'+name,args,role);
    const quota=async account=>(await db.query("SELECT * FROM public.get_ai_media_generation_quota_v4($1,$1,'premium')",[account])).rows[0];
    return {db,call,workspace,quota};
  } catch(error) {
    await db.close();
    throw error;
  }
}
