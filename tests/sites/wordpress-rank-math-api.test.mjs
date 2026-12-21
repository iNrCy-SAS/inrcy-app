import test from 'node:test';
import assert from 'node:assert/strict';
import {modules, ACCOUNT} from './page-selection.fixture.mjs';

const original={title:'Services',description:'Des prestations.',revision:'a'.repeat(64),canUndo:false};
const pair={title:'Les services de notre atelier',description:'Découvrez les prestations de notre atelier et échangez avec notre équipe pour préparer votre projet.'};
const ref={kind:'pages',id:12};
const field=value=>({raw:value,rendered:value});
class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
async function fixture(options={}){
 const changes=[],credits=[],inputs=[],publicReads=[],keys=new Set();
 const context={connection:{id:ACCOUNT,version:1},credentials:{},siteUrl:'https://atelier.example/'};
 const page={id:12,type:'page',status:options.postStatus??'publish',link:context.siteUrl+'atelier/',title:field('Atelier'),content:field('Notre atelier'),excerpt:field('Nos prestations'),inrcy_rank_math:options.rankMath===undefined?original:options.rankMath};
 if(options.elementor)page.inrcy_elementor={version:1,revision:'e'.repeat(64),items:[{key:'one:title:0',text:'Texte Elementor réservé'}]};
 if(options.native)page.inrcy_native_seo=options.native;
 if(options.yoast)page.yoast_head_json={title:'Title from Yoast'};
 const session={siteUrl:context.siteUrl,capabilities:{publishPages:options.publish??true},redact:value=>value,containsSecret:value=>value.includes('CREDENTIAL'),
  async get(path,params){assert.equal(path,'wp/v2/pages/12');assert.ok(params._fields.includes('inrcy_rank_math'));assert.ok(params._fields.includes('inrcy_native_seo'));return {status:200,data:page};},
  async post(path,body){
   changes.push({path,body});
   if(options.lost)throw Error('timeout');
   if(options.status)return {status:options.status};
   const key=path.includes('/native-seo/')?'inrcy_native_seo':'inrcy_rank_math';
   const saved={...page[key],...(body.operation==='undo'?pair:{title:body.title??page[key].title,description:body.description??page[key].description}),
    revision:'b'.repeat(64),canUndo:true,...options.writeOverride};
   if(!options.stale)page[key]=saved;
   return {status:200,data:saved};
  }};
 const access={SiteApiError,requireSiteAccess:async()=>({accountId:ACCOUNT}),readSiteBody:req=>req.json(),requireSiteMutation:async()=>null,siteJson:r=>Response.json(r)};
 const wordpress={withWordPressRestSession:async(_credentials,_options,fn)=>fn(session)};
 const table={select(){return this;},eq(){return this;},in(){return this;},async limit(){return {data:options.pending?[{}]:[]};}};
 const load=modules({
  './access':access,'@/lib/sites/access':access,'./wordpress':wordpress,'@/lib/sites/wordpress':wordpress,
  '@/lib/sites/workspaceAccess':{resolveWorkspaceConnection:async()=>context,workspaceTarget:b=>b,siteContentId:v=>v,siteContentKind:v=>v,siteRevision:v=>v,
   revalidateWorkspaceContext:async()=>{},workspaceError:e=>Response.json({code:e.code},{status:e.status??409})},
  '@/lib/sites/siteEditAllowance':{siteEditOperation:async(a,k,h,operation,cost)=>{
   assert.equal(cost,30);credits.push(operation);
   if(operation==='reserve'&&keys.has(k))return {claimed:false,state:'completed'};
   keys.add(k);return {claimed:true,state:'reserved'};
  }},
  './remoteHttp':{validatePublicHttpsUrl:input=>new URL(input),async requestPublicHttpsText(input,settings){
   publicReads.push({input,settings});return {status:options.publicStatus??200,text:options.html??'',headers:new Headers()};
  }},
  '@/lib/sites/siteWordPressStorage':{siteWordPressTable:()=>table},
  './siteImprovementAi':{loadWordPressAiProfile:async()=>({preferences:{engine:'local'}})},
  '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({})},
  '@/lib/aiGatewayClient':{aiGenerateJSON:async request=>{
   inputs.push(request);
   if(options.duringGeneration)await options.duringGeneration(page);
   return options.output??pair;
  }},
 });
 const doc=await load('lib/sites/wordpressContent.ts').readWordPressContent({},ref);
 const route=load('app/api/sites/wordpress/rank-math/route.ts');
 const base={connectionId:ACCOUNT,connectionVersion:1,contentId:12,kind:'pages',revision:doc.revision,seoRevision:original.revision};
 const send=(data,stream=false)=>route.POST(new Request('https://app.example/api/sites/wordpress/rank-math',{
  method:'POST',body:JSON.stringify({...base,...data}),headers:stream?{Accept:'application/x-ndjson'}:{},
 }));
 const post=async data=>{
  const result=await send(data);
  return {status:result.status,data:await result.json()};
 };
 return {changes,credits,doc,post,inputs,publicReads,send,load};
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
 const same=await fixture({output:{title:original.title,description:original.description}});
 assert.equal((await same.post(suggest)).data.code,'SITE_NOTHING_TO_APPLY');
 assert.deepEqual(same.credits,['reserve','release']);assert.deepEqual(same.changes,[]);
});

const measured={...suggest,measured:true};
const legalTitle='Mentions légales de notre entreprise à Saint-Saulve';
const short='Consultez les mentions légales de notre entreprise à Saint-Saulve';
const description=short+'. Retrouvez des précisions sur l’éditeur du site, l’hébergement et la propriété intellectuelle.';
const legal=({title=legalTitle,meta=short,duplicate=false}={})=>
 '<html lang="fr"><head><title>'+title+'</title>'+('<meta name="description" content="'+meta+'">').repeat(duplicate?2:1)
 +'</head><body><main><h1>Mentions légales</h1><h2>Éditeur du site</h2><p>Notre entreprise est située à Saint-Saulve. Les présentes mentions légales donnent des précisions sur les activités de notre entreprise et ses coordonnées.</p>'
 +'<h2>Hébergement</h2><p>Les données de ce site sont stockées chez un hébergeur européen. Il assure la gestion des serveurs.</p>'
 +'<h2>Propriété intellectuelle</h2><p>Consultez les modalités de reproduction et de diffusion des contenus de cette publication.</p></main></body></html>';
const measuredOptions={elementor:true,html:legal(),rankMath:{...original,title:'%title% %sep% %sitename%',description:short},output:{description}};

const noMeta = legal().replace(/<meta[^>]*>/u,'');
const emptyNative = {title:'',description:'',revision:original.revision,canUndo:false,titleSupported:true};
const nativeOptions = {html:noMeta,rankMath:{unavailable:'inactive'},native:emptyNative,output:{description}};
const nativeSuggest = {...measured,provider:'native',expectedTargets:['SEO_DESCRIPTION']};
const nativeApply = {provider:'native',operation:'apply',description,confirm:true};
test('ordinary WordPress with no SEO plugin can generate, approve and verify a single description',async()=>{
 const f=await fixture(nativeOptions);
 assert.equal(f.doc.rankMath,undefined);
 assert.deepEqual(f.doc.nativeSeo,emptyNative);
 assert.equal(f.doc.metadata.seo.source,'inrcy-native');
 const result=await f.post(nativeSuggest);
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.deepEqual(result.data.seoProjection.corrected,['SEO_DESCRIPTION']);
 assert.ok(result.data.seoProjection.after>result.data.seoProjection.before);
 assert.equal(result.data.title,'');
 assert.equal(result.data.description,description);
 assert.deepEqual(f.inputs[0].responseSchema.schema.required,['description']);
 assert.deepEqual(f.credits,['reserve','complete']);
 assert.deepEqual(f.changes,[]);
 assert.equal((await f.post({...nativeApply,confirm:false})).status,409);
 assert.deepEqual(f.changes,[]);
 const applied=await f.post(nativeApply);
 assert.equal(applied.status,200);
 assert.deepEqual(applied.data.rankMath,{...emptyNative,revision:'b'.repeat(64),description,canUndo:true});
 assert.deepEqual(f.changes,[{path:'inrcy-elementor/v1/native-seo/12',body:{revision:original.revision,operation:'apply',description}}]);
 assert.equal(f.publicReads.length,2);
 assert.deepEqual(f.credits,['reserve','complete']);
});

test('native mode refuses other plugins, pre-existing descriptions, no permission, duplicates and unreadable heads before billing or writing',async()=>{
 for(const change of [{html:legal()},{html:legal({duplicate:true})},{html:legal({meta:''})},{publicStatus:503},
  {postStatus:'draft'},{publish:false},{rankMath:original},{rankMath:{unavailable:'permissions'}},{yoast:true},
  {native:{...emptyNative,description:'CREDENTIAL'}},{native:{...emptyNative,description:'Changed outside'}}]){
  const f=await fixture({...nativeOptions,...change});
  for(const body of [nativeSuggest,nativeApply,{...suggest,provider:'native'}]){
   assert.notEqual((await f.post(body)).status,200,JSON.stringify(change));
  }
  assert.deepEqual(f.changes,[]);assert.deepEqual(f.credits,[]);
 }
});

test('native mode cannot silently switch between integrations or apply a stale result',async()=>{
 const f=await fixture(nativeOptions);
 for(const provider of [undefined,'rank-math','native/other',null]){
  assert.notEqual((await f.post({...nativeApply,provider})).status,200);
 }
 assert.deepEqual(f.changes,[]);
 const stale=await fixture({...nativeOptions,stale:true});
 assert.notEqual((await stale.post(nativeApply)).status,200);
 assert.equal(stale.changes.length,1);
 const conflict=await fixture({...nativeOptions,duringGeneration:page=>{page.inrcy_rank_math=original;}});
 assert.equal((await conflict.post(nativeSuggest)).data.code,'SITE_CONTENT_CHANGED');
 assert.deepEqual(conflict.credits,['reserve','release']);
});

test('native mode respects title-tag support, protects a theme description and routes undo separately',async()=>{
 const html=legal({title:'ABC',meta:short}), titleOnly={...nativeApply,description:undefined,title:legalTitle};
 const f=await fixture({...nativeOptions,html,output:{title:legalTitle}});
 const result=await f.post({...nativeSuggest,expectedTargets:['SEO_TITLE']});
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.deepEqual(result.data.seoProjection.corrected,['SEO_TITLE']);
 assert.equal((await f.post(titleOnly)).status,200);
 assert.deepEqual(f.changes[0].body,{revision:original.revision,operation:'apply',title:legalTitle});
 const unsupported=await fixture({...nativeOptions,html,native:{...emptyNative,titleSupported:false}});
 assert.notEqual((await unsupported.post(titleOnly)).status,200);
 assert.deepEqual(unsupported.changes,[]);
 const undo=await fixture({...nativeOptions,native:{...emptyNative,canUndo:true,description}});
 assert.equal((await undo.post({operation:'undo',provider:'native',confirm:true})).status,200);
 assert.deepEqual(undo.changes,[{path:'inrcy-elementor/v1/native-seo/12',body:{revision:original.revision,operation:'undo'}}]);
});

test('a measured Elementor description is the only AI field, billed once on a real public re-audit with progress and no write',async()=>{
 const f=await fixture(measuredOptions);
 assert.equal(f.doc.editor.kind,'elementor');
 assert.equal(f.doc.elementor.items.length,1);
 const response=await f.send({...measured,expectedTargets:['SEO_DESCRIPTION']},true);
 assert.match(response.headers.get('content-type'),/application\/x-ndjson/);
 assert.match(response.headers.get('cache-control'),/no-store/);
 const events=(await response.text()).trim().split('\n').map(line=>JSON.parse(line));
 const {result}=events.pop();
 assert.equal(result.ok,true,JSON.stringify(result));
 assert.deepEqual(events.map(event=>event.progress),[12,24,32,48,74,82,92,97]);
 assert.equal(result.title,f.doc.rankMath.title);
 assert.equal(result.description,description);
 const {sanitizeWordPressPreview}=f.load('lib/sites/wordpressPreviewDocument.ts');
 const {auditWordPressSeo}=f.load('lib/sites/wordpressSeo.ts');
 const score=html=>auditWordPressSeo(f.doc,sanitizeWordPressPreview(html,f.doc.url).metadata).score;
 assert.deepEqual(result.seoProjection,{before:score(legal()),after:score(legal({meta:description})),corrected:['SEO_DESCRIPTION']});
 assert.ok(result.seoProjection.after>result.seoProjection.before);
 assert.deepEqual(f.credits,['reserve','complete']);
 assert.equal(f.publicReads.length,1);assert.equal(f.publicReads[0].input,f.doc.url);
 assert.equal(f.publicReads[0].settings.authorization,undefined);
 assert.equal(f.inputs.length,1);
 assert.deepEqual(f.inputs[0].responseSchema.schema.required,['description']);
 assert.deepEqual(Object.keys(f.inputs[0].responseSchema.schema.properties),['description']);
 assert.doesNotMatch(f.inputs[0].input,/Nos prestations|%sitename%|Texte Elementor réservé/);
 assert.equal(f.changes.length,0);
 const replay=await f.post({measured:true,...suggest});
 assert.equal(replay.data.code,'SITE_CHANGE_STATE_CONFLICT');
 assert.equal(f.inputs.length,1);assert.equal(f.credits.filter(event=>event==='complete').length,1);
});

test('a measured title keeps the automatic description untouched and both failing fields can share one quote',async()=>{
 for(const both of [false,true]){
  const rankMath={...original,title:'Mentions légales',description:''};
  const html=legal({title:rankMath.title,meta:both?'':description});
  const f=await fixture({html,rankMath,output:{title:legalTitle,...(both?{description}:{})}});
  const result=await f.post(measured);
  assert.equal(result.status,200,JSON.stringify(result.data));
  assert.deepEqual(result.data.seoProjection.corrected,both?['SEO_TITLE','SEO_DESCRIPTION']:['SEO_TITLE']);
  assert.equal(result.data.description,both?description:'');
  assert.deepEqual(f.credits,['reserve','complete']);assert.equal(f.changes.length,0);
 }
});

test('one valid correction can survive re-auditing on its own, while malformed or unsupported copy invalidates the whole pair',async()=>{
 const rankMath={...original,title:'Mentions légales',description:short};
 const html=legal({title:rankMath.title});
 for(const [output,corrected] of [
  [{title:legalTitle,description:'Consultez les mentions.'},'SEO_TITLE'],
  [{title:'Mentions du site',description},'SEO_DESCRIPTION'],
  [{title:legalTitle,description:'Rejoignez une aventure inoubliable dans les montagnes du Jura et découvrez des promenades en forêt.'},'SEO_TITLE'],
  [{title:legalTitle,description:'Nos 500 agences proposent des offres exclusives.'},null],
  [{title:'[shortcode]',description},null],
  [{title:legalTitle},null],
 ]){
  const f=await fixture({html,rankMath,output});
  const {data}=await f.post({...measured,expectedTargets:['SEO_DESCRIPTION','SEO_TITLE']});
  if(corrected){
   assert.deepEqual(data.seoProjection?.corrected,[corrected],JSON.stringify(data));
   assert.equal(data.description,corrected==='SEO_DESCRIPTION'?description:short);
   assert.equal(data.title,corrected==='SEO_TITLE'?legalTitle:rankMath.title);
   assert.deepEqual(f.credits,['reserve','complete']);
  }else{
   assert.equal(data.code,'SITE_AI_INVALID_RESPONSE');
   assert.deepEqual(f.credits,['reserve','release']);
  }
  assert.equal(f.inputs.length,1);assert.deepEqual(f.changes,[]);
 }
});

test('changed public targets and invalid client selections are refused before any AI reservation',async()=>{
 const f=await fixture(measuredOptions);
 for(const expectedTargets of [['SEO_TITLE'],['SEO_TITLE','SEO_DESCRIPTION']]){
  assert.equal((await f.post({...measured,expectedTargets})).data.code,'SITE_CONTENT_CHANGED');
 }
 for(const expectedTargets of [[],['content'],['SEO_TITLE','SEO_TITLE'],'SEO_TITLE',null]){
  assert.equal((await f.post({...measured,expectedTargets})).data.code,'SITE_INVALID_REQUEST');
 }
 assert.equal((await f.post({...suggest,expectedTargets:['SEO_DESCRIPTION']})).data.code,'SITE_INVALID_REQUEST');
 assert.deepEqual(f.inputs,[]);assert.deepEqual(f.credits,[]);
});

test('cancelling a streamed suggestion while generation is running releases credits without a WordPress write',async()=>{
 let start,finish;
 const started=new Promise(resolve=>{start=resolve;});
 const done=new Promise(resolve=>{finish=resolve;});
 const f=await fixture({...measuredOptions,duringGeneration:async()=>{start();await done;}});
 const response=await f.send(measured,true);
 await started;
 assert.deepEqual(f.credits,['reserve']);
 await response.body.cancel();finish();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(f.credits,['reserve','release']);assert.deepEqual(f.changes,[]);
});

test('measured mode stops before charging on unavailable, duplicate, healthy or conflicting public tags and missing rights',async()=>{
 for(const override of [{publicStatus:503},{postStatus:'draft'},{publish:false},{pending:true},
  {html:legal({duplicate:true})},{html:legal({meta:description})},
  {rankMath:{...measuredOptions.rankMath,description:'%excerpt%'}},
  {rankMath:{...measuredOptions.rankMath,description:'Une autre description en cache.'}}]){
  const f=await fixture({...measuredOptions,...override});
  assert.notEqual((await f.post(measured)).status,200);
  assert.deepEqual(f.inputs,[]);assert.deepEqual(f.credits,[]);assert.deepEqual(f.changes,[]);
 }
 const f=await fixture(measuredOptions);
 for(const override of [{measured:'true'},{seoRevision:'d'.repeat(64)},{cost:1},{score:5},{url:'https://other.example/'}])
  assert.notEqual((await f.post({...measured,...override})).status,200);
 assert.deepEqual(f.publicReads,[]);assert.deepEqual(f.credits,[]);
});

test('a proposal with no gain, worse alignment, invalid fields or stale SEO revision releases its reservation',async()=>{
 for(const [override,code] of [
  [{output:{description:'Mentions légales de notre entreprise.'}},'SITE_NOTHING_TO_APPLY'],
  [{output:{description:'Rejoignez une aventure inoubliable dans les montagnes du Jura et découvrez des promenades en forêt.'}},'SITE_NOTHING_TO_APPLY'],
  [{output:{title:'Ne doit jamais être modifié',description}},'SITE_AI_INVALID_RESPONSE'],
  [{output:{description:'<script>test</script>'}},'SITE_AI_INVALID_RESPONSE'],
  [{output:{description:'%excerpt%'}},'SITE_AI_INVALID_RESPONSE'],
  [{output:{description:description+' 900'}},'SITE_AI_INVALID_RESPONSE'],
  [{duringGeneration:page=>{page.inrcy_rank_math={...page.inrcy_rank_math,revision:'c'.repeat(64)};}},'SITE_CONTENT_CHANGED'],
 ]){
  const f=await fixture({...measuredOptions,...override});
  const result=await f.post(measured);
  assert.equal(result.data.code,code,JSON.stringify(override));
  assert.deepEqual(f.credits,['reserve','release']);assert.equal(f.changes.length,0);
 }
});

test('partial apply sends only the confirmed field and verifies the unchanged template or blank on readback',async()=>{
 for(const title of ['', '%title% %sep% %sitename%']){
  const f=await fixture({rankMath:{...original,title}});
  const result=await f.post({operation:'apply',confirm:true,description});
  assert.equal(result.status,200);
  assert.deepEqual(f.changes[0].body,{revision:original.revision,operation:'apply',description});
  assert.equal(result.data.rankMath.title,title);assert.deepEqual(f.credits,[]);
 }
 const bad=await fixture({writeOverride:{title:'Cette valeur a changé'}});
 assert.equal((await bad.post({operation:'apply',confirm:true,description})).data.code,'WP_CONTENT_VERIFICATION_FAILED');
 const denied=await fixture();
 for(const payload of [{},{description:''},{title:null},{description,confirm:false},{description,measured:true}])
  assert.notEqual((await denied.post({operation:'apply',confirm:true,...payload})).status,200);
 assert.deepEqual(denied.changes,[]);
});
