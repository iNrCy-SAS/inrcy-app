import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {modules,sha} from './static-backend-fixture.mjs';
import {database,ACCOUNT,OTHER,access} from './premium-domain.fixture.mjs';

const signal=new AbortController().signal;
const request=new Request('https://studio.example.test/api/sites/direct');
const scope=[ACCOUNT,ACCOUNT];

function publisher({client},socialLinks=[]) {
  const ops=new Map(),files=[];
  const flags={enabled:true,owner:true,losePrepare:true};
  const host={
    async read(s) {
      const current=ops.get(s.operationId);
      return {...s,version:s.expectedVersion+(current?.receipt?1:0),status:current?.receipt?'published':current?'prepared':'absent',
        receipt:current?.receipt,manifestHash:current?.hash};
    },
    async prepare(s) {
      ops.set(s.operationId,{hash:s.manifestHash});
      if(flags.losePrepare) {flags.losePrepare=false;throw Error('interrupted preparation');}
      return host.read(s);
    },
    async publish(s) {
      const contents=Object.fromEntries(s.files.map(f=>[f.path,f.content]));
      const manifest=JSON.parse(contents['inrcy-manifest.json']);
      const receipt={...s,siteId:s.siteId,hostId:'ovh-static-001',version:s.expectedVersion+1,
        technicalUrl:'https://s-native-001.inrcy.fr/direct/sites/'+s.siteId+'/current/',
        projectHash:manifest.projectHash,baseUrl:manifest.baseUrl,indexable:manifest.indexable,pages:manifest.pages,
        files:s.files.map(f=>({path:f.path,sha256:sha(f.content),bytes:Buffer.byteLength(f.content)})),observedAt:new Date().toISOString()};
      ops.set(s.operationId,{hash:s.manifestHash,receipt});
      files.push(contents);
      return host.read(s);
    },
  };
  const load=modules({
    './siteAdminDatabase':{siteAdminDatabase:client},
    './siteImages':{assertSiteProjectImages:async()=>{}},
    './siteSocialChannels':{readSiteSocialChannels:async()=>socialLinks},
    './creationAccess':{requireSiteCreationAccess:async()=>access,requireSiteCreationRecoveryAccess:async()=>access},
    './siteProfessionalDomains':{siteProfessionalDomainsEnabled:()=>flags.enabled,requireSiteDomainOwner:async a=>{
      if(!flags.owner||a.actorId!==ACCOUNT||a.canManageInfrastructure)throw Error('SITE_ACCESS_DENIED');
    }},
    './siteStaticHost':{createStaticHostClient:()=>host,getStaticHost:()=>({getAssetsBaseUrl:(s,p)=>'https://s-native-001.inrcy.fr/direct/assets/'+s+'/'+p+'/'})},
  });
  return {api:load('lib/sites/siteStaticPublishing.ts'),files,flags,ops};
}

test('Premium domains require the verified owner and two distinct releases before ordinary edits can use the live URL', {timeout:90000}, async()=>{
  const f=await database();
  const {db,call,seed}=f;
  try {
    const {api,flags,files,ops}=publisher(f);
    const {siteId,project,launch,url}=await seed();
    const other=await seed(OTHER,'atelier-autre.fr');
    const read=async()=> (await db.query('SELECT * FROM site_admin_pilot.site_static_domain_launches WHERE id=$1',[launch])).rows[0];
    const update=async patch=>call('site_static_domain_save',[...scope,launch,(await read()).version,patch]);
    const l=await read();
    const stage={siteId,project,idempotencyKey:l.stage_key,baseUrl:l.public_url,expectedVersion:1,indexable:false};
    const activate={...stage,idempotencyKey:l.activate_key,expectedVersion:2,indexable:true};
    const release=input=>api.publishStaticDomainRelease(access,input,signal,async()=>{});
    const authorize='inrcy_pro_site_static_domain_release_authorize';
    const stageArgs=[...scope,siteId,l.stage_key,l.project_hash,l.public_url,false];
    const ordinary=(base,index,version=1)=>call('inrcy_pro_site_static_publication_begin',[...scope,siteId,randomUUID(),JSON.stringify(project),l.project_hash,version,base,index,null]);
    await assert.rejects(ordinary(url,false),/SITE_STATIC_CONFLICT/);
    await assert.rejects(ordinary(l.public_url,true),/SITE_STATIC_CONFLICT/);
    await assert.rejects(call(authorize,stageArgs),/SITE_STATIC_CONFLICT/);
    await assert.rejects(db.query("UPDATE public.inrcy_pro_site_static_sites SET domain_state='live',domain_proof_hash=$1 WHERE id=$2",[sha('fake'),siteId]),/SITE_STATIC_CONFLICT/);
    await assert.rejects(db.query("UPDATE public.inrcy_pro_site_static_sites SET domain_state='unconfigured', public_url=NULL, public_domain=NULL WHERE id=$1",[siteId]),/SITE_STATIC_CONFLICT/);
    await update({ownership_verified_at:new Date().toISOString(),safe_status:'preparing'});
    await update({phase:'routing_requested',route_plan:{fingerprint:sha('route')}});
    await update({phase:'routing_verified'});
    await update({phase:'staging'});

    assert.equal(await call(authorize,stageArgs),launch);
    await db.query("INSERT INTO public.inrcy_account_members VALUES ($1,$2,'admin',false)",[ACCOUNT,OTHER]);
    await assert.rejects(call('inrcy_pro_site_static_publication_begin',[ACCOUNT,OTHER,siteId,l.stage_key,JSON.stringify(project),l.project_hash,1,l.public_url,false,launch]),/SITE_ACCESS_DENIED/);
    for(const role of ['authenticated','anon'])await assert.rejects(call(authorize,stageArgs,role),/permission denied/);
    await assert.rejects(call(authorize,[OTHER,OTHER,...stageArgs.slice(2)]),/SITE_STATIC_CONFLICT/);
    await assert.rejects(call(authorize,[...scope,other.siteId,...stageArgs.slice(3)]),/SITE_STATIC_CONFLICT/);
    await assert.rejects(call(authorize,[...scope,siteId,l.stage_key,l.project_hash,l.public_url,true]),/SITE_STATIC_CONFLICT/);
    await assert.rejects(call(authorize,[...scope,siteId,l.stage_key,l.project_hash,'https://other.example/',false]),/SITE_STATIC_CONFLICT/);
    await assert.rejects(call(authorize,[...scope,siteId,l.stage_key,sha('wrong'),l.public_url,false]),/SITE_STATIC_CONFLICT/);
    await assert.rejects(call('inrcy_pro_site_static_publication_begin',[...scope,siteId,l.stage_key,JSON.stringify(project),l.project_hash,1,l.public_url,false,other.launch]),/SITE_STATIC_CONFLICT/);
    flags.enabled=false;
    await assert.rejects(release(stage),/SITE_STATIC_CONFLICT/);
    flags.enabled=true;flags.owner=false;
    await assert.rejects(release(stage),/SITE_ACCESS_DENIED/);
    flags.owner=true;
    await assert.rejects(api.publishStaticDomainRelease({...access,canManageInfrastructure:true},stage,signal,async()=>{}),/SITE_STATIC_CONFLICT/);
    assert.equal(ops.size,0);

    const paused=await release(stage);
    assert.equal(paused.publication.status,'pending');
    assert.equal(files.length,0);
    assert.equal((await api.readStaticSiteState(request)).publication.id,l.initial_publication_id);
    assert.deepEqual((await db.query('SELECT * FROM public.inrcy_pro_site_static_pending()')).rows,[]);
    await assert.rejects(api.resumeStaticSitePublication(request,paused.publication.id),/SITE_STATIC_CONFLICT/);
    await assert.rejects(api.publishStaticSite(request,{project,idempotencyKey:l.stage_key,expectedVersion:1}),/SITE_STATIC_CONFLICT/);
    assert.equal(files.length,0);
    const staged=await release(stage);
    assert.equal(staged.publication.status,'applied');
    assert.equal(staged.publication.id,paused.publication.id);
    assert.equal(staged.publication.indexable,false);
    assert.match(files[0]['index.html'],/noindex/);
    assert.doesNotMatch(files[0]['sitemap.xml'],/<loc>/);
    assert.equal((await release(stage)).publication.id,staged.publication.id);
    assert.equal(files.length,1);
    await assert.rejects(release(activate),/SITE_STATIC_CONFLICT/);
    await update({phase:'staged',stage_publication_id:staged.publication.id});
    await assert.rejects(update({phase:'activating'}),/SITE_DOMAIN_CONFLICT/);
    await update({phase:'activating',stage_verification_hash:sha('staged')});
    await assert.rejects(release(stage),/SITE_STATIC_CONFLICT/);
    const active=await release(activate);
    assert.equal(active.publication.status,'applied');
    assert.equal(active.publication.indexable,true);
    assert.equal(active.site.domainState,'pending');
    assert.equal((await release(activate)).publication.id,active.publication.id);
    assert.equal(files.length,2);
    assert.ok(files[1]['sitemap.xml'].includes(l.public_url));
    assert.ok(files[1]['robots.txt'].includes(l.public_url+'sitemap.xml'));
    assert.ok(files[1]['index.html'].includes('rel="canonical" href="'+l.public_url+'"'));
    await update({phase:'live',safe_status:'live',activation_publication_id:active.publication.id,verification_hash:sha('live')});
    assert.deepEqual(await call('site_domain_professional_launch_pending',[true]),[{id:other.launch,actor_id:OTHER,account_id:OTHER}]);

    const next=await api.publishStaticSite(request,{project:{...project,title:'Nouvel atelier'},expectedVersion:3,idempotencyKey:randomUUID()});
    assert.equal(next.site.domainState,'live');
    assert.equal(next.publication.status,'applied');
    assert.equal(next.site.publicUrl,l.public_url);
    assert.equal(next.publication.baseUrl,l.public_url);
    assert.equal(next.publication.indexable,true);
    assert.equal(next.site.version,4);
    assert.equal(files.length,3);
    await assert.rejects(ordinary(url,false,4),/SITE_STATIC_CONFLICT/);
    await assert.rejects(ordinary(l.public_url,false,4),/SITE_STATIC_CONFLICT/);
    await assert.rejects(ordinary('https://other.example/',true,4),/SITE_STATIC_CONFLICT/);
    await db.query("UPDATE public.inrcy_account_subscriptions SET status='canceled' WHERE account_id=$1",[ACCOUNT]);
    await assert.rejects(call('inrcy_pro_site_static_state',scope),/SITE_ACCESS_DENIED/);
    assert.equal(files.length,3);
  } finally {await db.close();}
});

test('a pinned Premium demo retains its verified live release without exposing account profiles or advertising pages to search engines',{timeout:90000},async()=>{
  const f=await database();
  const {db,call}=f;
  const previous=new Map();
  try {
    const {siteId,project,launch}=await f.seed();
    const read=async()=> (await db.query('SELECT * FROM site_admin_pilot.site_static_domain_launches WHERE id=$1',[launch])).rows[0];
    const update=async patch=>call('site_static_domain_save',[...scope,launch,(await read()).version,patch]);
    const l=await read();
    for(const [key,value] of Object.entries({
      INRCY_SITE_PREMIUM_ENABLED:'true',INRCY_SITE_RELEASE_AUDIENCE:'professional_pilot',
      INRCY_SITE_PREMIUM_PILOT_ACCOUNT_ID:ACCOUNT,INRCY_SITE_PREMIUM_PILOT_DEMO_DOMAIN:'atelier-premium.fr',
      INRCY_SITE_PREMIUM_PILOT_DEMO_HASH:l.project_hash,
    })){
      previous.set(key,process.env[key]);process.env[key]=value;
    }
    const {api,files,ops}=publisher(f,[{channel:'instagram',url:'https://www.instagram.com/privateatelier'}]);
    const stage={siteId,project,idempotencyKey:l.stage_key,baseUrl:l.public_url,expectedVersion:1,indexable:false};
    const activate={...stage,idempotencyKey:l.activate_key,expectedVersion:2,indexable:true};
    const release=input=>api.publishStaticDomainRelease(access,input,signal,async()=>{});
    // Audit the bytes actually received by the simulated host, including the
    // manifest and immutable assets. Only the HTTPS transport is substituted.
    const audit=async(publication,contents)=>{
      const row=(await db.query('SELECT * FROM public.inrcy_pro_site_static_publications WHERE id=$1',[publication.id])).rows[0];
      const manifest=JSON.parse(contents['inrcy-manifest.json']);
      assert.equal(row.receipt.manifestHash,sha(contents['inrcy-manifest.json']));
      assert.equal(row.receipt.indexable,publication.indexable);
      assert.equal(manifest.indexable,publication.indexable);
      const urls=new Map(manifest.pages.map(page=>[page.url,page.path]));
      for(const path of Object.keys(contents)){
        if(path.startsWith('assets/'))urls.set(manifest.assetsBaseUrl+path.slice('assets/'.length),path);
        else urls.set(l.public_url+path,path);
      }
      const get=async url=>{
        assert.ok(urls.has(url),url);
        return {status:200,text:contents[urls.get(url)],headers:new Headers({'x-robots-tag':publication.indexable?'index, follow':'noindex, nofollow'})};
      };
      const {auditStaticDomainPublication}=modules({'./remoteHttp':{
        requestPublicHttpsText:get,requestPublicHttpsJsonText:get,requestPublicHttpsCssText:get,
      }})('lib/sites/siteStaticAudit.ts');
      return auditStaticDomainPublication(l.public_url,row,signal);
    };
    await update({ownership_verified_at:new Date().toISOString(),safe_status:'preparing'});
    await update({phase:'routing_requested',route_plan:{fingerprint:sha('route')}});
    await update({phase:'routing_verified'});
    await update({phase:'staging'});
    await assert.rejects(release({...stage,baseUrl:'https://autre-atelier.fr/'}),/SITE_STATIC_CONFLICT/);
    // Keep the valid SQL launch URL and vary only the server-side restriction.
    process.env.INRCY_SITE_PREMIUM_PILOT_DEMO_DOMAIN='autre-atelier.fr';
    await assert.rejects(release(stage),/SITE_STATIC_CONFLICT/);
    process.env.INRCY_SITE_PREMIUM_PILOT_DEMO_DOMAIN='atelier-premium.fr';
    assert.equal(ops.size,0);
    const interrupted=(await release(stage)).publication;
    assert.equal(interrupted.status,'pending');
    assert.equal(files.length,0);
    const staged=(await release(stage)).publication;
    assert.equal(staged.status,'applied');
    assert.equal(staged.id,interrupted.id);
    assert.equal(staged.manifestHash,interrupted.manifestHash);
    await update({phase:'staged',stage_publication_id:staged.id});
    const stageProof=await audit(staged,files[0]);
    await update({phase:'activating',stage_verification_hash:stageProof});
    const active=(await release(activate)).publication;
    assert.equal(active.status,'applied');
    assert.equal(active.indexable,true);
    assert.equal(active.projectHash,l.project_hash);
    const proof=await audit(active,files[1]);
    assert.notEqual(proof,stageProof);
    await update({phase:'live',safe_status:'live',activation_publication_id:active.id,verification_hash:proof});
    const site=(await db.query('SELECT * FROM public.inrcy_pro_site_static_sites WHERE id=$1',[siteId])).rows[0];
    assert.equal(site.domain_state,'live');
    assert.equal(site.current_publication_id,active.id);
    assert.equal(site.domain_proof_hash,proof);
    assert.equal(site.public_url,l.public_url);
    for(const contents of files){
      for(const {path,url} of active.pages){
        assert.deepEqual(contents[path].match(/<meta name="robots"[^>]*>/gu),['<meta name="robots" content="noindex, nofollow">']);
        assert.ok(contents[path].includes('rel="canonical" href="'+url+'"'));
        assert.doesNotMatch(contents[path],/privateatelier|"sameAs"/u);
      }
      assert.doesNotMatch(contents['robots.txt'],/sitemap:/iu);
      assert.doesNotMatch(contents['sitemap.xml'],/<loc>/u);
    }
    await assert.rejects(api.publishStaticSite(request,{project:{...project,title:'Autre projet'},expectedVersion:3,idempotencyKey:randomUUID()}),/SITE_STATIC_CONFLICT/);
    assert.equal((await api.readStaticSiteState(request)).publication.id,active.id);
    assert.equal(ops.size,2);
    assert.equal(files.length,2);
  } finally {
    for(const [key,value] of previous)if(value===undefined)delete process.env[key];else process.env[key]=value;
    await db.close();
  }
});
