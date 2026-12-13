import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createRequire} from 'node:module';import {createHash,randomUUID} from 'node:crypto';
export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT,ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const require=createRequire(path.join(BASE,'package.json')),ts=require('typescript');export const sha=v=>createHash('sha256').update(v).digest('hex');
export function modules(stubs={}) {
  const cache = new Map();
  const roots = [ROOT,process.env.INRCY_TEST_BACKEND,process.env.INRCY_TEST_RENDERER,BASE].filter(Boolean);
  function load(relative) {
    const name=relative.replaceAll('\\','/');
    const candidates=[name,name+'.ts',name+'.tsx',name+'/index.ts'];
    const file=roots.flatMap(root=>candidates.map(key=>({key,file:path.join(root,key)})))
      .find(entry=>fs.existsSync(entry.file)&&fs.statSync(entry.file).isFile());
    if(!file) throw Error('Missing publication test module: '+name);
    if(cache.has(file.key)) return cache.get(file.key).exports;
    const loadedModule={exports:{}};
    cache.set(file.key,loadedModule);
    const source=fs.readFileSync(file.file,'utf8');
    if(file.key.endsWith('.json')) { loadedModule.exports=JSON.parse(source); return loadedModule.exports; }
    const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
    const resolve=id=>{
      if(Object.hasOwn(stubs,id))return stubs[id];
      if(id==='server-only')return {};
      if(id.startsWith('@/'))return load(id.slice(2));
      if(id.startsWith('.'))return load(path.posix.join(path.posix.dirname(file.key),id));
      return require(id);
    };
    new Function('module','exports','require',compiled)(loadedModule,loadedModule.exports,resolve);
    return loadedModule.exports;
  }
  return load;
}
export function project(){return modules()('lib/sites/generatedProject.ts').parseGeneratedSite({id:'local-preview',generatedAt:'2026-12-11T11:00:00Z',title:'Atelier',tagline:'Notre travail',language:'fr',tone:'warm',palette:{background:'#ffffff',surface:'#ffffff',text:'#222222',accent:'#334455'},pages:['home','services','contact'].map(id=>({id,title:id,sections:['hero','story','contact'].map(type=>({type,title:'Titre',body:'Texte local.',items:[],cta:null}))})),contact:{email:null,phone:null},publicationAllowed:false});}
export const access={accountId:ADMIN,actorId:ADMIN,canManageInfrastructure:true};
export async function database(){const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();await db.exec(`CREATE ROLE anon NOLOGIN;CREATE ROLE authenticated NOLOGIN;CREATE ROLE service_role NOLOGIN BYPASSRLS;CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY);CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean);CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text);GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated;GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.profiles TO service_role;`);
 const foundation=fs.readFileSync(path.join(BASE,'supabase/migrations/20261209185947_site_admin_pilot_schema.sql'),'utf8');await db.exec(foundation.slice(foundation.indexOf('CREATE SCHEMA site_admin_pilot;'),foundation.indexOf('-- SOURCE')));
 await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations/20261211113730_site_admin_static_site_publications.sql'),'utf8'));
 // Local synthetic domain boundary, using the exact agreed columns. No provider or remote database.
 await db.exec(`CREATE TABLE site_admin_pilot.site_static_domain_launches(id uuid PRIMARY KEY,site_id uuid REFERENCES site_admin_pilot.site_static_sites(id),account_id uuid,actor_id uuid,public_url text,project_hash text,stage_key uuid,activate_key uuid,phase text);GRANT SELECT ON site_admin_pilot.site_static_domain_launches TO service_role;`);
 await db.query('INSERT INTO auth.users VALUES($1),($2)',[ADMIN,OTHER]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1),($2)',[ADMIN,OTHER]);await db.query("INSERT INTO public.profiles VALUES($1,'admin'),($2,'admin')",[ADMIN,OTHER]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true),($2,$2,'owner',true)",[ADMIN,OTHER]);
 const call=(name,args=[],role='service_role')=>db.transaction(async tx=>{if(!['service_role','anon','authenticated'].includes(role))throw Error('test role');await tx.exec('SET LOCAL ROLE '+role);return(await tx.query('SELECT site_admin_pilot.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS result',args)).rows[0].result;});
 const client={rpc(name,args){return{async abortSignal(signal){signal?.throwIfAborted();try{const result=await call(name,Object.values(args));signal?.throwIfAborted();return{data:result,error:null};}catch(error){return{data:null,error:{message:error.message,code:error.code}};}}};}};
 const siteId=randomUUID(),url=`https://s-native-001.inrcy.fr/direct/sites/${siteId}/current/`,site=await call('site_static_site_ensure',[ADMIN,ADMIN,siteId,'ovh-static-001',url]);
 return{db,call,client,site,async begin(key=randomUUID(),expectedVersion=0,override={}){const p=project(),serialized=JSON.stringify(p);return call('site_static_publication_begin',[ADMIN,ADMIN,siteId,key,serialized,sha(serialized),expectedVersion,override.baseUrl??url,override.indexable??false,override.launchId??null]);},async state(id=null){return call('site_static_state',[ADMIN,ADMIN,id,null]);}};
}
