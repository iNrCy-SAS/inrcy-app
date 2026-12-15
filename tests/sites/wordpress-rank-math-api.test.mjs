import test from 'node:test';
import assert from 'node:assert/strict';
import {modules, ACCOUNT} from './page-selection.fixture.mjs';

const original={title:'Services',description:'Des prestations.',revision:'a'.repeat(64),canUndo:false};
const pair={title:'Les services de notre atelier',description:'Découvrez les prestations de notre atelier et échangez avec notre équipe pour préparer votre projet.'};
const ref={kind:'pages',id:12};
const field=value=>({raw:value,rendered:value});
class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
async function fixture(options={}){
 const changes=[],credits=[];
 const context={connection:{id:ACCOUNT,version:1},credentials:{},siteUrl:'https://atelier.example/'};
 const page={id:12,type:'page',status:'publish',title:field('Atelier'),content:field('Notre atelier'),excerpt:field('Nos prestations'),inrcy_rank_math:options.rankMath===undefined?original:options.rankMath};
 const session={siteUrl:context.siteUrl,capabilities:{publishPages:true},redact:value=>value,containsSecret:value=>value.includes('CREDENTIAL'),
  async get(path,params){assert.equal(path,'wp/v2/pages/12');assert.ok(params._fields.includes('inrcy_rank_math'));return {status:200,data:page};},
  async post(path,body){
   changes.push({path,body});
   if(options.lost)throw Error('timeout');
   if(options.status)return {status:options.status};
   const saved={...pair,revision:'b'.repeat(64),canUndo:true};
   if(!options.stale)page.inrcy_rank_math=saved;
   return {status:200,data:saved};
  }};
 const access={SiteApiError,requireSiteAccess:async()=>({accountId:ACCOUNT}),readSiteBody:req=>req.json(),requireSiteMutation:async()=>null,siteJson:r=>Response.json(r)};
 const wordpress={withWordPressRestSession:async(_credentials,_options,fn)=>fn(session)};
 const table={select(){return this;},eq(){return this;},in(){return this;},async limit(){return {data:options.pending?[{}]:[]};}};
 const load=modules({
  './access':access,'@/lib/sites/access':access,'./wordpress':wordpress,'@/lib/sites/wordpress':wordpress,
  '@/lib/sites/workspaceAccess':{resolveWorkspaceConnection:async()=>context,workspaceTarget:b=>b,siteContentId:v=>v,siteContentKind:v=>v,siteRevision:v=>v,
   revalidateWorkspaceContext:async()=>{},workspaceError:e=>Response.json({code:e.code},{status:e.status??409})},
  '@/lib/sites/siteEditAllowance':{siteEditOperation:async(a,k,h,operation,cost)=>{assert.equal(cost,20);credits.push(operation);return {claimed:true,state:'reserved'};}},
  '@/lib/sites/siteWordPressStorage':{siteWordPressTable:()=>table},
  './siteImprovementAi':{loadWordPressAiProfile:async()=>({preferences:{engine:'local'}})},
  '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({})},
  '@/lib/aiGatewayClient':{aiGenerateJSON:async()=>options.output??pair},
 });
 const doc=await load('lib/sites/wordpressContent.ts').readWordPressContent({},ref);
 const route=load('app/api/sites/wordpress/rank-math/route.ts');
 const base={connectionId:ACCOUNT,connectionVersion:1,contentId:12,kind:'pages',revision:doc.revision,seoRevision:original.revision};
 const post=async data=>{
  const result=await route.POST(new Request('https://app.example/api/sites/wordpress/rank-math',{method:'POST',body:JSON.stringify({...base,...data})}));
  return {status:result.status,data:await result.json()};
 };
 return {changes,credits,doc,post};
}
const apply={operation:'apply',...pair,confirm:true};
const suggest={operation:'suggest',locale:'fr-FR',requestId:'30000000-0000-4000-8000-000000000003',focus:'atelier'};
test('manual Rank Math edit writes just the pair, checks post and reads back the new revision',async()=>{
 const f=await fixture();assert.deepEqual(f.doc.rankMath,original);assert.equal(f.doc.metadata.seo.source,'rank-math-meta');
 const r=await f.post(apply);assert.equal(r.status,200);assert.equal(r.data.rankMath.title,pair.title);
 assert.deepEqual(f.changes,[{path:'inrcy-elementor/v1/rank-math/12',body:{...pair,operation:'apply',revision:original.revision}}]);
 assert.deepEqual(f.credits,[]);
});
test('unknown outcome or stale read-back never repeats a write or reports success',async()=>{
 for(const option of [{lost:true},{status:409},{status:403},{stale:true}]){
  const f=await fixture(option);assert.notEqual((await f.post(apply)).status,200);assert.equal(f.changes.length,1);
 }
});
test('no change without explicit consent, plugin projection, revision match and supported plain text',async()=>{
 const f=await fixture();
 for(const patch of [{confirm:false},{seoRevision:'d'.repeat(64)},{title:'<b>hello</b>'},{title:'a'.repeat(71)},{target:41},{description:'[shortcode]'},{title:'&lt;script&gt;'}]){
  assert.notEqual((await f.post({...apply,...patch})).status,200);
 }
 assert.equal(f.changes.length,0);
 for(const option of [{rankMath:null},{rankMath:{...original,title:'CREDENTIAL'}},{pending:true}]){
  const blocked=await fixture(option);assert.notEqual((await blocked.post(apply)).status,200);assert.equal(blocked.changes.length,0);
 }
});
test('Rank Math undo is explicit, never combines arbitrary fields and requires a stored prior pair',async()=>{
 const f=await fixture({rankMath:{...original,canUndo:true}});
 assert.equal((await f.post({operation:'undo',confirm:true})).status,200);
 assert.deepEqual(f.changes[0].body,{operation:'undo',revision:original.revision});
 const denied=await fixture();assert.notEqual((await denied.post({operation:'undo',confirm:true})).status,200);
});
test('AI only prepares a proposal, metered once, with release for unsupported facts',async()=>{
 const f=await fixture();assert.equal((await f.post(suggest)).data.description,pair.description);
 assert.deepEqual(f.credits,['reserve','complete']);assert.equal(f.changes.length,0);
 const bad=await fixture({output:{...pair,description:'Promotion de 50 % sur tous les services.'}});
 assert.equal((await bad.post(suggest)).status,502);assert.deepEqual(bad.credits,['reserve','release']);assert.equal(bad.changes.length,0);
});
