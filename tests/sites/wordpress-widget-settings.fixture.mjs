import assert from 'node:assert/strict';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const origin='https://app.example', siteUrl='https://owned.example/atelier/';
const connectionId='30000000-0000-4000-8000-000000000004';
const ref={connectionId,connectionVersion:2,kind:'pages',id:12};
const revision='a'.repeat(64),next='b'.repeat(64),restored='c'.repeat(64);
const field=text=>({raw:text,rendered:text});
const page={id:12,type:'page',status:'publish',link:siteUrl+'accueil/',inrcy_site:'1.1.0',title:field('Page'),excerpt:field(''),content:field(''),
  inrcy_elementor:{version:1,revision:'e'.repeat(64),items:[
    {key:'heading:title:0',text:'Bibliothèques en bois'},{key:'intro:editor:2',text:'Pour votre intérieur.'},{key:'button:text:0',text:'Contact'}]}};
const connection={id:connectionId,version:2,credential_enc:'PRIVATE_TEST',snapshot:{siteUrl,apiStyle:'pretty'}};
class WordPressConnectorError extends Error{constructor(code){super(code);this.code=code;}}

export {ACCOUNT,ref,revision,next,restored,field,page,siteUrl};

export function widgetFixture(feature,initial,edit){
  const endpoint=origin+'/api/sites/wordpress/'+feature;
  // Exercise the actual authorization, request parsing, account checks and
  // WordPress document projection with only external boundaries in memory.
  let state;
  function reset(options={}){
    state={access:0,paths:[],sessions:[],reads:[],writes:[],guards:[],controller:new AbortController(),
      remote:structuredClone(initial),document:structuredClone(page),publish:true,...options};
    return state;
  }
  const load=modules({
    './adminPilotAccess':{isSiteAdminPilotConfigured:()=>true,isSiteAdminPilotIdentityAllowed:()=>!!state.pilot},
    './professionalAccess':{siteProfessionalAccess:()=>!state.denied,siteProfessionalRolloutEnabled:()=>true},
    './siteProfessionalCreation':{},'./siteProfessionalPublicationPolicy':{},'./siteProjectLimits':{SITE_PROJECT_HTTP_MAX_BYTES:20_000_000},
    'next/server':{NextResponse:Response},'./poolContracts':{WordPressPoolError:class extends Error{}},
    './publishingContracts':{SitePublishError:class extends Error{}},
    '@/lib/multicompte/server':{getCurrentInrcyAccountScope(){
      const n=++state.access;
      return {user:{id:state.switchActor===n?'other':'member'},scope:{activeAccount:{id:state.switchAccount===n?'other':ACCOUNT}}};
    }},
    '@/lib/rateLimit':{enforceRateLimit:()=>state.limited?Response.json({ok:false,code:'SITE_RATE_LIMITED'},{status:429}):null},
    './siteWorkspacePath':{requireWorkspacePath(_access,path){
      state.paths.push(path);if(state.wrongPath)throw new SiteApiError('SITE_ACCESS_DENIED',403);
    }},
    './store':{readWordPressStoredConnection(account,privateRead){
      assert.equal(account,ACCOUNT);
      return state.offline?null:!privateRead&&state.replace?{...connection,version:3}:connection;
    }},
    './credentials':{decryptSiteCredentials:()=>({siteUrl:state.wrongSite?'https://another.example/':siteUrl})},
    '@/lib/sites/siteWordPressStorage':{siteWordPressTable(accountId,table){
      const filter={accountId,table};state.guards.push(filter);
      return {select(column){filter.column=column;return this;},eq(key,value){filter[key]=value;return this;},
        in(key,values){filter[key]=values;return this;},limit(n){
          filter.limit=n;
          if(state.abort)state.controller.abort();
          return {data:state.pending?[{id:'pending'}]:[],error:state.storageError?{message:'PRIVATE_TEST'}:null};
        }};
    }},
    './wordpress':{WordPressConnectorError,async withWordPressRestSession(credentials,options,execute){
      state.sessions.push({credentials,options});
      let sent=false;
      return execute({
        siteUrl,capabilities:{editPages:true,editPosts:true,publishPages:state.publish,publishPosts:state.publish},
        containsSecret:value=>value.includes('PRIVATE_TEST'),redact:value=>value.replaceAll('PRIVATE_TEST','[hidden]'),
        async get(path){
          state.reads.push(path);
          if(path.startsWith('wp/v2/'))return {status:200,data:state.document};
          if(!sent&&state.beforeError)throw new WordPressConnectorError('WP_TIMEOUT');
          if(sent&&state.readbackLost)throw Error('PRIVATE_TEST');
          return {status:(sent?state.readbackStatus:state.beforeStatus)??200,
            data:structuredClone(sent&&state.readback!==undefined?state.readback:state.remote)};
        },
        async post(path,body){
          sent=true;state.writes.push({path,body});
          if(state.writeStatus)return {status:state.writeStatus,data:{message:'PRIVATE_TEST'}};
          if(body.revision!==state.remote.revision)return {status:409,data:{}};
          if(body.undo)state.remote={...initial,revision:restored};
          else {
            const values={...state.remote.values};
            const value=feature==='spacing'?body.gap:body.style;
            if(value)values[body.widget]=value;else delete values[body.widget];
            state.remote={version:1,revision:next,values,canUndo:true};
          }
          if(state.lostResponse)throw Error('PRIVATE_TEST');
          return {status:200,data:{...state.remote,...state.receipt}};
        },
      });
    }},
  });
  const {SiteApiError}=load('lib/sites/access.ts');
  const route=load('app/api/sites/wordpress/'+feature+'/route.ts');
  async function send(method,body,headers={}){
    const search=method==='GET'?'?'+new URLSearchParams({...ref,...body}):'';
    const request=new Request(endpoint+search,{method,signal:state.controller.signal,
      headers:{origin,'content-type':'application/json','x-inrcy-account-id':ACCOUNT,...headers},
      ...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})});
    const response=await route[method](request),result=await response.json();
    if(response.status!==429)assert.match(response.headers.get('cache-control'),/no-store/);
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE_TEST/);
    return {status:response.status,...result};
  }
  const get=query=>send('GET',query),post=(body=edit,headers)=>send('POST',body,headers);
  return {reset,get,post,load};
}
