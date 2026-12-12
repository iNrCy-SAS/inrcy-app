/* Genuine generation route -> composition -> staged writer -> Gateway.
 * Only request access/ADN, persistence/credits and provider HTTP are synthetic boundaries. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runtime, STATE, valid, compositionV2} from '../sites/generation-pipeline.fixture.mjs';
const A='30000000-0000-4000-8000-000000000003',B='70000000-0000-4000-8000-000000000007',IDS=['home','services','about','contact'],DNA='a'.repeat(64),hash=value=>createHash('sha256').update(value).digest('hex');
function checkpoint(now){let run;const rows=new Map();return{async open(plan){run??={planHash:hash(JSON.stringify(plan)),startedAt:new Date(now()).toISOString(),deadlineAt:new Date(now()+240000).toISOString(),calls:0,reservedOutputTokens:0,repairUsed:false};return{run:{...run},stage:null,dispatchAllowed:false};},async stage(stage,event,data={}){let row=rows.get(stage),dispatchAllowed=false;
 if(event==='begin'){assert.ok(!row||row.state==='invalid');run.calls++;run.reservedOutputTokens+=data.outputTokens;run.repairUsed||=data.repair;row={stage,state:'started',generation:data.repair?1:0,contextHash:data.contextHash,requestHash:data.requestHash,model:data.model,outputSerialized:null,outputHash:null};rows.set(stage,row);dispatchAllowed=true;}
 if(event==='complete'){assert.equal(row.state,'started');Object.assign(row,{state:'completed',outputSerialized:data.outputSerialized,outputHash:data.outputHash});}
 if(event==='invalid'||event==='unknown'){assert.equal(row.state,'started');Object.assign(row,{state:event,errorCode:data.errorCode});}
 return{run:{...run},stage:row??null,dispatchAllowed};}};}
function setup(accountId,{badFact=false}={}){
 const name=accountId===A?'Marque Alpha':'Marque Beta',other=accountId===A?'Marque Beta':'Marque Alpha',state=structuredClone(STATE);state.questionnaire.fields.companyName.value=name;state.questionnaire.fields.description.value='Notre activité de conseil permet de préparer votre projet.';state.questionnaire.fields.publicEmail={value:'private-contact@example.test'};state.questionnaire.fields.publicPhone={value:'+33 4 11 22 33 44'};
 const project=compositionV2(valid());project.title=name;project.palette={background:'#FFFFFF',surface:'#F5F5F5',text:'#111111',accent:'#006050'};project.pages=project.pages.filter(page=>IDS.includes(page.id));project.artDirection.sections=project.artDirection.sections.filter(page=>IDS.includes(page.pageId));project.seo.pages=project.seo.pages.filter(page=>IDS.includes(page.id));
 let h,store;const observed={admissions:0,reads:[],brandReads:[],guards:[],inputs:[]};
 h=runtime({overrides:{
  'lib/sites/access.ts':{readSiteBody:r=>r.json(),requireSiteMutation:async()=>null,SiteApiError:class extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}},
  'lib/sites/creationAccess.ts':{requireSiteCreationAccess:async()=>({accountId,actorId:accountId})},
  'lib/sites/siteCreationProject.ts':{parseSiteCreationProjectRequest:body=>{assert.equal(body.dnaRevision,DNA);return{revision:DNA,answers:{pages:IDS}};},readSiteCreationGenerationContext:async(_request,access)=>{assert.equal(access.accountId,accountId);observed.reads.push(access.accountId);return{state,engine:'mistral'};}},
  'lib/sites/siteGenerationExecution.ts':{runDurableSiteGeneration:async options=>{assert.equal(options.canonical.accountId,accountId);assert.equal(options.canonical.operation,'generate');observed.admissions++;return options.build(async()=>{await options.assertCurrent();},{pipelineIdentity:()=>({accountId,actorId:accountId,journalId:'40000000-0000-4000-8000-000000000004',attempt:1,workerId:'50000000-0000-4000-8000-000000000005',fence:1,inputHash:'b'.repeat(64)}),registerPipelineFinal:()=>assert.fail('the synthetic persistence boundary has no deferred final')});}},
  'lib/sites/siteBrandIdentity.ts':{loadSiteBrandIdentity:async id=>{assert.equal(observed.admissions,1);assert.equal(id,accountId);observed.brandReads.push(id);return{version:1,colors:['#006050'],hasLogo:true,logoVersion:'c'.repeat(64)};}},
  'lib/sites/siteGenerationPipelineStore.ts':{pipelineHash:hash,createSitePipelineStore:identity=>{assert.equal(identity.accountId,accountId);return store;}},
  'lib/aiGatewayAccountGuard.ts':{reserveAiGatewayAccountAttempt:async(id,options)=>{observed.guards.push({id,...options});assert.equal(id,accountId);assert.equal(options.feature,'sites.generate');return{synthetic:true};},commitAiGatewayAccountAttempt:async()=>{},rollbackAiGatewayAccountAttempt:async()=>{},recordAiGatewayAccountFailure:async()=>{}},
 },http:request=>{
  const user=request.body.input.find(message=>message.role==='user')?.content.find(part=>part.type==='input_text');assert.ok(user);const input=JSON.parse(user.text);observed.inputs.push(input);assert.equal(input.authoritative.brief.companyName,name);assert.deepEqual(input.authoritative.brief.requestedPages,IDS);assert.deepEqual(input.authoritative.brief.services,['Conseil']);assert.equal(input.authoritative.brief.description,state.questionnaire.fields.description.value);
  const sent=JSON.stringify(request.body);for(const privateValue of[other,accountId,'private-contact@example.test','+33 4 11 22 33 44'])assert.equal(sent.includes(privateValue),false,privateValue+' must not enter the provider prompt');
  if(request.body.text.format.name==='inrcy_sites_direction_v1')return{durationMs:1000,value:{design:project.design,artDirection:project.artDirection,palette:project.palette,pages:project.pages.map(page=>({id:page.id,navLabel:page.navLabel,sections:page.sections.map(section=>({type:section.type,purpose:'Présenter les faits attestés utiles au visiteur.'}))}))}};
  if(request.body.text.format.name==='inrcy_sites_writing_v1'){
   const pages=input.direction.pages.map((plan,p)=>({id:plan.id,title:project.pages[p].title,sections:plan.sections.map((block,i)=>({
    type:block.type,title:project.pages[p].title+' — '+['Conseil','Votre demande','En pratique','Votre échange'][i],
    body:project.pages[p].title+' : '+['présentez votre besoin de conseil.','précisez les éléments de votre demande.','découvrez les possibilités proposées.','prenez contact pour en parler.'][i],
    items:[],cta:plan.id==='services' && i===1 ? {action:'contact',label:'Parler de ma demande de conseil'} : null
   }))}));
   if(badFact)pages[0].sections[0].body='Une équipe certifiée depuis 1999.';
   return{durationMs:1000,value:{title:project.title,tagline:project.tagline,pages}};
  }
  return{durationMs:1000,value:{pages:project.pages.map(page=>({id:page.id,title:page.title+' | '+name,description:page.title+' : découvrez notre activité de conseil et prenez contact pour préciser votre projet.'}))}};
 }});store=checkpoint(h.now);
 return{observed,h,run:()=>h.load('lib/sites/siteGeneration.ts').generateSiteProject(new Request('https://app.example.test/api/sites/generate',{method:'POST',body:JSON.stringify({dnaRevision:DNA,answers:{pages:IDS},recovery:{}})}))};
}
test('Sites stages receive the authorized questionnaire and meter the exact account without private prompt data',async()=>{
 for(const account of[A,B]){const f=setup(account),result=await f.run();assert.equal(result.title,account===A?'Marque Alpha':'Marque Beta');assert.equal(result.contact.email,'private-contact@example.test');assert.equal(f.observed.admissions,1);assert.equal(f.observed.inputs.length,3);assert.equal(f.observed.guards.length,3);assert.ok(f.observed.guards.every(guard=>guard.id===account));assert.ok(f.observed.reads.every(id=>id===account));assert.ok(f.observed.brandReads.every(id=>id===account));assert.deepEqual(f.h.requests.map(request=>request.body.model),['anthropic/claude-opus-5.5','anthropic/claude-opus-5.5','openai/gpt-6.2-sol']);}
});
test('the staged context does not replace factual guards or allow a repair to invent unsupported facts',async()=>{
 const f=setup(A,{badFact:true});await assert.rejects(f.run(),error=>error.code==='SITE_AI_INVALID_RESPONSE');assert.equal(f.h.requests.length,3);assert.ok(f.h.requests.every(request=>!request.body.model.includes('gpt-6.2-sol')));assert.ok(f.observed.guards.every(guard=>guard.id===A));assert.deepEqual(f.h.requests.map(request=>request.body.model),['anthropic/claude-opus-5.5','anthropic/claude-opus-5.5','anthropic/claude-opus-5.5']);
});
