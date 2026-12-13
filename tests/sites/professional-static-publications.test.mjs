import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ACCOUNT, OTHER, ROOT } from './import-ai.fixture.mjs';
import { modules, project, sha } from './static-backend-fixture.mjs';
import { database } from './professional-creation.fixture.mjs';

const member=randomUUID(), outsider=randomUUID();
const flags=['INRCY_SITE_PREMIUM_ENABLED','INRCY_SITE_PREMIUM_CREATION_ENABLED','INRCY_SITE_PREMIUM_PUBLICATION_ENABLED'];
const flagNames = [...flags, 'INRCY_SITE_RELEASE_AUDIENCE'];
const saved=flagNames.map(name=>process.env[name]);
test.afterEach(()=>flagNames.forEach((name,i)=>saved[i]===undefined?delete process.env[name]:process.env[name]=saved[i]));

test('two Premium establishments publish separate projects, another member can verify, and recovery resumes the original actor without a second write', async()=>{
  const {db,call}=await database();
  process.env.INRCY_SITE_RELEASE_AUDIENCE = 'professional';
  for(const name of flags)process.env[name]='true';
  const sites=new Map(), operations=new Map(), prepares=new Map(), publishes=new Map(), headers=new Map();
  const signal=new AbortController().signal;
  const technical=id=>'https://s-native-001.inrcy.fr/direct/sites/'+id+'/current/';
  async function authority(accountId,actorId) {
    const {rows}=await db.query('SELECT site_pro_creation.premium_active($1,$2) AS active',[accountId,actorId]);
    if(!rows[0].active)throw Error('SITE_ACCESS_DENIED');
    return {accountId,actorId,canManageInfrastructure:false};
  }
  const request=(account,actor)=>{const r=new Request('https://app.example/api/sites/direct');headers.set(r,[account,actor]);return r;};
  const rpc=(name,args={})=>({async abortSignal(s){
    s.throwIfAborted();
    try {
      if(name==='inrcy_pro_site_static_pending') {
        const {rows}=await db.query('SELECT * FROM public.inrcy_pro_site_static_pending()');
        return {data:rows,error:null};
      }
      return {data:await call(name,Object.fromEntries(Object.entries(args).map(([k,v])=>[k,v!==null&&typeof v==='object'?JSON.stringify(v):v]))),error:null};
    }catch(error){return {data:null,error:{message:error.message,code:error.code}};}
  }});
  const host={
    async read(scope) {
      const state=operations.get(scope.operationId)??{};
      return {siteId:scope.siteId,accountId:scope.accountId,operationId:scope.operationId,status:state.status??'absent',
        version:scope.expectedVersion+(state.status==='published'?1:0),currentVersion:scope.expectedVersion+(state.status==='published'?1:0),
        manifestHash:state.hash??null,receipt:state.receipt??null,retryPublishSafe:false,notApplied:false,retryProof:null};
    },
    async prepare(scope) {
      prepares.set(scope.accountId,(prepares.get(scope.accountId)??0)+1);
      operations.set(scope.operationId,{status:'prepared',hash:scope.manifestHash});
      if(scope.accountId===ACCOUNT)throw Error('lost preparation response');
      return host.read(scope);
    },
    async publish(scope) {
      publishes.set(scope.accountId,(publishes.get(scope.accountId)??0)+1);
      const manifest=JSON.parse(scope.files.find(f=>f.path==='inrcy-manifest.json').content);
      const receipt={version:scope.expectedVersion+1,operationId:scope.operationId,siteId:scope.siteId,accountId:scope.accountId,hostId:'ovh-static-001',
        manifestHash:scope.manifestHash,technicalUrl:technical(scope.siteId),projectHash:manifest.projectHash,baseUrl:manifest.baseUrl,indexable:false,pages:manifest.pages,
        files:scope.files.map(f=>({path:f.path,sha256:sha(f.content),bytes:Buffer.byteLength(f.content)})),observedAt:new Date().toISOString()};
      operations.set(scope.operationId,{status:'published',hash:scope.manifestHash,receipt});return host.read(scope);
    }
  };
  const load=modules({'./siteSocialChannels':{readSiteSocialChannels:async()=>[]},'./siteAdminDatabase':{siteAdminDatabase:{rpc}},'./siteImages':{assertSiteProjectImages:async()=>{}},
    './creationAccess':{requireSiteCreationAccess:r=>authority(...headers.get(r)),requireSiteCreationRecoveryAccess:async(a,b,options)=>{
      assert.equal(options?.professionalCreation,true);assert.notEqual(options?.infrastructureOnly,true);return authority(a,b);}},
    './siteStaticHost':{readStaticHosts:()=>[{}],selectStaticHost:id=>({id:'ovh-static-001',technicalUrl:technical(id)}),createStaticHostClient:()=>host,
      getStaticHost:()=>({getAssetsBaseUrl:(s,p)=>'https://s-native-001.inrcy.fr/direct/assets/'+s+'/'+p+'/'})}});
  const publishing=load('lib/sites/siteStaticPublishing.ts'),cron=load('lib/sites/siteProfessionalPublicationCron.ts');
  try {
    await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations/20261212170000_site_professional_static_publications.sql'),'utf8'));
    await db.query('INSERT INTO auth.users VALUES($1),($2)',[member,outsider]);
    await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$2,'member',false)",[ACCOUNT,member]);
    for (const [account,actor] of [[ACCOUNT,member],[OTHER,OTHER]]) {
      const p=project();p.pages.splice(2,0,{...p.pages[1],id:'about',title:'Atelier'});p.id='site-'+account;
      await db.query("INSERT INTO site_pro_creation.site_account_bases(account_id,source_kind,source_key,project_id,allowed_pages) VALUES($1,'generation',$2,$3,4)",[account,randomUUID(),p.id]);
      const detail=await publishing.publishStaticSite(request(account,actor),{project:p,idempotencyKey:randomUUID(),expectedVersion:0});
      sites.set(account,detail);
      assert.equal(detail.site.technicalUrl,technical(detail.site.id));
      assert.equal(detail.publication.status,account===ACCOUNT?'pending':'applied');
      assert.equal(detail.publication.indexable,false);
    }
    assert.notEqual(sites.get(ACCOUNT).site.id,sites.get(OTHER).site.id);
    const stateArgs={p_account_id:ACCOUNT,p_actor_id:ACCOUNT,p_publication_id:sites.get(ACCOUNT).publication.id,p_idempotency_key:null};
    await assert.rejects(call('inrcy_pro_site_static_state',{...stateArgs,p_actor_id:outsider}),/SITE_ACCESS_DENIED/);
    await assert.rejects(call('inrcy_pro_site_static_state',{...stateArgs,p_publication_id:sites.get(OTHER).publication.id}),/SITE_STATIC_CONFLICT/);
    await assert.rejects(call('inrcy_pro_site_static_state',stateArgs,'authenticated'),/permission denied/);
    await assert.rejects(db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.exec("UPDATE public.inrcy_pro_site_static_sites SET state='ready'");}),/permission denied/);
    const args={p_account_id:ACCOUNT,p_actor_id:ACCOUNT,p_site_id:sites.get(ACCOUNT).site.id,p_idempotency_key:randomUUID(),
      p_project_serialized:JSON.stringify(project()),p_project_hash:sha(JSON.stringify(project())),p_expected_version:0,
      p_base_url:'https://outside.example/',p_indexable:true,p_domain_launch_id:null};
    await assert.rejects(call('inrcy_pro_site_static_publication_begin',args),/SITE_STATIC_CONFLICT/);
    const before=await publishing.readStaticSiteState(request(ACCOUNT,ACCOUNT));
    assert.equal(before.site.id,sites.get(ACCOUNT).site.id);
    assert.equal(before.publication.status,'pending');
    delete process.env.INRCY_SITE_PREMIUM_PUBLICATION_ENABLED;
    assert.equal((await cron.recoverProfessionalStaticPublications(signal)).publications,0);
    assert.equal(publishes.has(ACCOUNT),false);
    process.env.INRCY_SITE_PREMIUM_PUBLICATION_ENABLED='true';
    await db.query('DELETE FROM public.inrcy_account_members WHERE account_id=$1 AND auth_user_id=$2',[ACCOUNT,member]);
    assert.equal((await cron.recoverProfessionalStaticPublications(signal)).publications,0);
    assert.equal(publishes.has(ACCOUNT),false);
    await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$2,'member',false)",[ACCOUNT,member]);
    assert.deepEqual(await cron.recoverProfessionalStaticPublications(signal),{publications:1,retryPending:0});
    const after=await publishing.readStaticSiteState(request(ACCOUNT,ACCOUNT));
    assert.equal(after.site.version,1);assert.equal(after.publication.status,'applied');
    assert.deepEqual(after.publication.pages.map(p=>p.url.startsWith(technical(after.site.id))),[true,true,true,true]);
    assert.equal(prepares.get(ACCOUNT),1);assert.equal(publishes.get(ACCOUNT),1);assert.equal(publishes.get(OTHER),1);
    assert.deepEqual(await cron.recoverProfessionalStaticPublications(signal),{publications:0,retryPending:0});
    await assert.rejects(call('inrcy_pro_site_static_publication_begin',{...args,p_base_url:after.site.technicalUrl,p_indexable:false,p_expected_version:1}),/SITE_BASE_ALREADY_EXISTS/);
    await db.query("UPDATE public.inrcy_account_subscriptions SET status='canceled' WHERE account_id=$1",[ACCOUNT]);
    await assert.rejects(call('inrcy_pro_site_static_state',stateArgs),/SITE_ACCESS_DENIED/);
  } finally {await db.close();}
});
