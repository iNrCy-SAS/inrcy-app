import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {database as pilotDatabase, ADMIN, ROOT, sha} from './domain-registration.fixture.mjs';
import {ACCOUNT, OTHER} from './import-ai.fixture.mjs';
import {project as sampleProject} from './static-backend-fixture.mjs';

export {ACCOUNT, OTHER, ADMIN};
export const access={accountId:ACCOUNT,actorId:ACCOUNT,canManageInfrastructure:false};
export const migrations=[
  '20261212165000_site_professional_creation',
  '20261212170000_site_professional_static_publications',
  '20261215121510_site_premium_domain_launches',
  '20261215121541_site_pro_domain_publications',
  '20261215121556_site_premium_domain_orders',
  '20261215121607_site_premium_domain_ssl_scope',
  '20261221204503_site_domain_order_notices',
];

export async function database() {
  const pilot=await pilotDatabase();
  const {db}=pilot;
  try {
    await db.exec('ALTER TABLE public.subscriptions ADD COLUMN app_edition text; ALTER TABLE public.inrcy_account_subscriptions ADD COLUMN app_edition text;');
    for (const migration of migrations) {
      try { await db.exec(readFileSync(join(ROOT,'supabase/migrations',migration+'.sql'),'utf8')); }
      catch (error) { throw Error(migration+' '+error.message+' at '+error.position+' '+(error.where??''),{cause:error}); }
    }
    for (const id of [ACCOUNT,OTHER]) {
      await db.query('INSERT INTO public.inrcy_accounts VALUES($1)',[id]);
      await db.query('INSERT INTO auth.users VALUES($1)',[id]);
      await db.query("INSERT INTO public.profiles VALUES($1,'user')",[id]);
      await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[id]);
      await db.query("INSERT INTO public.inrcy_account_subscriptions(account_id,auth_user_id,plan,app_edition,status,start_date) VALUES($1,$1,'Premium','standard','active',current_date-1)",[id]);
    }
  } catch (error) { await db.close();throw error; }

  async function call(name,args=[],role='service_role') {
    assert.match(name,/^(?:inrcy_pro_)?site_[a-z_]+$/);
    assert.ok(['service_role','authenticated','anon'].includes(role));
    const schema=name.startsWith('inrcy_pro_')||name==='site_domain_order_alerts'?'public':'site_admin_pilot';
    const params=Object.values(args).map(v=>v!==null&&typeof v==='object'?JSON.stringify(v):v);
    const sql='SELECT '+schema+'.'+name+'('+Object.keys(args).map((key,i)=>{
      if(Array.isArray(args))return '$'+(i+1);
      assert.match(key,/^p_[a-z_]+$/);return key+'=>$'+(i+1);
    }).join(',')+') AS result';
    return db.transaction(async tx=>{
      await tx.exec('SET LOCAL ROLE '+role);
      return (await tx.query(sql,params)).rows[0].result;
    });
  }
  const client={rpc(name,args){return {async abortSignal(signal){
    signal?.throwIfAborted();
    try {return {data:await call(name,args??[]),error:null};}
    catch (error) {return {data:null,error:{message:error.message,code:error.code}};}
  }};}};

  // A local, already acknowledged technical deployment. All subsequent domain
  // operations use the same PostgreSQL routines as the server.
  async function seed(accountId=ACCOUNT,domain='atelier-premium.fr',mode='existing',actorId=accountId) {
    const siteId=randomUUID(),url='https://s-native-001.inrcy.fr/direct/sites/'+siteId+'/current/';
    const project=sampleProject();
    project.pages.splice(2,0,{...project.pages[1],id:'about',title:'Atelier'});
    project.id='site-'+accountId;
    await db.query("INSERT INTO site_pro_creation.site_account_bases(account_id,source_kind,source_key,project_id,allowed_pages) VALUES($1,'generation',$2,$3,4)",[accountId,randomUUID(),project.id]);
    await call('inrcy_pro_site_static_site_ensure',[accountId,actorId,siteId,'ovh-static-001',url]);
    const serialized=JSON.stringify(project);
    const publication=await call('inrcy_pro_site_static_publication_begin',[accountId,actorId,siteId,randomUUID(),serialized,sha(serialized),0,url,false,null]);
    await db.query("UPDATE public.inrcy_pro_site_static_publications SET status='applied',phase='applied',receipt='{}' WHERE id=$1",[publication.id]);
    await db.query("UPDATE public.inrcy_pro_site_static_sites SET state='ready',version=1,current_publication_id=$2 WHERE id=$1",[siteId,publication.id]);
    const launch=domain?await call('site_static_domain_begin',[accountId,actorId,siteId,publication.id,randomUUID(),domain,mode,'inrcy-v1='+sha(randomUUID())]):null;
    return {siteId,publicationId:publication.id,project,launch,url};
  }
  return {...pilot,call,client,seed};
}
export {database as premiumDatabase};
