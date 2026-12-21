import assert from 'node:assert/strict';
import { ACCOUNT, REVISION, modules } from './page-selection.fixture.mjs';

const CONNECTION='30000000-0000-4000-8000-000000000001', REQUEST='40000000-0000-4000-8000-000000000002';
const URL='https://atelier.example';
export const items=[
  {key:'above:title:0',text:'Maçon à'}, {key:'above:title:1',text:'Saint-Saulve'},
  {key:'below:editor:0',text:'Un texte confidentiel non sélectionné.'}, {key:'side:title:0',text:'Autres travaux'},
  {key:'link:button:0',text:'Contacter l’équipe'},
];
export const doc={
  id:12,kind:'pages',revision:REVISION,status:'publish',url:URL+'/services/',permissions:{publish:true},
  editor:{kind:'elementor'},editableFields:['content'],content:{raw:'<p>Corps non communiqué</p>',rawTruncated:false},
  elementor:{revision:'c'.repeat(64),items},siteCompanion:'1.1.0',
};
const base={
  connectionId:CONNECTION,connectionVersion:1,kind:'pages',id:12,revision:REVISION,requestId:REQUEST,locale:'fr-FR',
  instruction:'Le titre « MACON à Saint Saulve » chevauche le texte du dessous, ajoute de la marge.',
  selected:'below',collisions:['side'],
};
export const valid={widget:'above',gap:24};
class SiteApiError extends Error {
  constructor(code,status=400){super(code);this.code=code;this.status=status;}
}
export const {assertAiJsonMatchesSchema}=modules()('lib/aiJsonSchemaValidation.ts');

// Execute the real POST, validators, workspace, spacing reader, Elementor projection
// and billing price. Only authentication, storage, transport and model are stubs.
export async function suggest(fields={},options={},mode='spacing') {
  const calls=[],billing=[],paths=[],writes=[],guards=[],controller=new AbortController();
  const responseError=error=>Response.json({ok:false,code:error.code??'SITE_UNAVAILABLE'},{status:error.status??503});
  const access={
    SiteApiError,siteId:value=>value,siteVersion:value=>value,siteError:responseError,
    requireSiteAccess:async()=>{
      if(options.denied)throw new SiteApiError('SITE_ACCESS_DENIED',403);
      return {actorId:'actor',accountId:calls.length && options.switched?'other':ACCOUNT};
    },
    requireSiteMutation:async()=>options.limited?responseError(new SiteApiError('RATE_LIMITED',429)):null,
    readSiteBody:req=>req.json(),siteJson:value=>Response.json(value),
  };
  const page=async()=>structuredClone({...doc,...options.document,...(calls.length?options.changed:{})});
  const content={readWordPressContent:page,readWordPressContentInSession:page};
  const session={
    containsSecret:()=>false,
    get:async path=>{
      paths.push(path);
      return {status:options.companionStatus??200,data:{version:1,revision:'b'.repeat(64),canUndo:false,values:options.values??{},...(calls.length?options.changedSpacing:{})}};
    },
    post:async(...args)=>{writes.push(args);throw Error('No write permitted');},
  };
  const table={
    select(){return this;},eq(key,value){guards.push([key,value]);return this;},in(){return this;},
    async limit(){return {data:options.pending || (options.latePending && calls.length)?[{id:123}]:[],error:options.storageError??null};},
  };
  const load=modules({
    '@/lib/sites/access':access,'./access':access,
    './credentials':{decryptSiteCredentials:()=>({siteUrl:URL,applicationPassword:'never-send'})},
    './store':{readWordPressStoredConnection:async()=>({id:CONNECTION,version:options.reconnected && calls.length?2:1,credential_enc:'encrypted',snapshot:{siteUrl:URL,apiStyle:'pretty'}})},
    '@/lib/sites/wordpressContent':content,'./wordpressContent':content,
    './wordpress':{withWordPressRestSession:async(_credentials,_opts,fn)=>fn(session)},
    '@/lib/sites/siteWordPressStorage':{siteWordPressTable:()=>table},
    '@/lib/sites/siteEditAllowance':{siteEditOperation:async(access,key,hash,operation,cost)=>{
      billing.push({access,key,hash,operation,cost});
      if(operation==='reserve' && options.exhausted)throw new SiteApiError('SITE_AI_EDITS_EXHAUSTED',429);
      if(operation===options.accountingFailure)throw new SiteApiError('SITE_STORAGE_UNAVAILABLE',503);
      return {state:{reserve:'reserved',complete:'completed',release:'released'}[operation],claimed:!options.duplicate};
    }},
    './siteImprovementAi':{loadWordPressAiProfile:async()=>({preferences:{engine:'demo'},memory:{secret:'private profile'}})},
    '@/lib/aiGatewayPolicy':{createAiOperationBudget:feature=>({feature})},
    '@/lib/aiGatewayClient':{aiGenerateJSON:async request=>{
      calls.push(request);
      if(options.providerFailure)throw Error('private provider error');
      if(options.abort)controller.abort();
      return Object.hasOwn(options,'output')?options.output:valid;
    }},
  });
  const {POST}=load('app/api/sites/wordpress/'+mode+'/suggest/route.ts');
  const response=await POST(new Request('https://app.example/api/sites/wordpress/'+mode+'/suggest',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...base,...fields}),signal:controller.signal,
  }));
  assert.deepEqual(writes,[]);
  for(const entry of billing){
    assert.equal(entry.cost,10);
    assert.deepEqual(entry.access,{accountId:ACCOUNT,actorId:'actor'});
    assert.equal(entry.hash,billing[0].hash);
    assert.equal(entry.key,billing[0].key);
  }
  return {status:response.status,body:await response.json(),calls,billing,events:billing.map(row=>row.operation),paths,guards};
}
export function rejected(result,code,events=[]){
  assert.deepEqual(result.body,{ok:false,code});
  assert.deepEqual(result.events,events);
  assert.equal(result.calls.length,events.length>1?1:0);
}
