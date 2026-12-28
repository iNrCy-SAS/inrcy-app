import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import ts from "typescript";
import {runtimeModules} from "../inragent/runtime-module-loader.mts";
// The fixture exercises arbitrary database JSON at the native boundaries.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row=Record<string,any>;
const ACCOUNT="11111111-1111-4111-8111-111111111111",ACTOR="22222222-2222-4222-8222-222222222222",JOB="33333333-3333-4333-8333-333333333333";
const channels=["facebook","instagram","gmb"], selections=channels.map((channel,index)=>({channel,scheduledAt:`2099-12-0${index+2}T08:00:00.000Z`}));
const ast=ts.createSourceFile("AgentClient.tsx",readFileSync("app/dashboard/agent/AgentClient.tsx","utf8"),ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
const dependencies = new Map<string, string>();
function visit(node: ts.Node) {
  if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name &&
      ["PublicationScheduleValidationError", "publicationValidationError", "saveScheduledEditPublication"].includes(node.name.text)) {
    dependencies.set(node.name.text, node.getText(ast));
  }
  ts.forEachChild(node, visit);
}
visit(ast);
assert.equal(dependencies.size, 3);
const actual = [...dependencies.values()].join("\n");
const code=ts.transpileModule(actual,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
async function fixture(){
 const records=new Map<string,string>(),oldWindow=Object.getOwnPropertyDescriptor(globalThis,"window");
 Object.defineProperty(globalThis,"window",{configurable:true,value:{sessionStorage:{getItem:(k:string)=>records.get(k)||null,setItem:(k:string,v:string)=>records.set(k,v),removeItem:(k:string)=>records.delete(k)}}});
 const rows=new Map<string,Row>(),requests:Row[]=[],verifications:Row[]=[];let version=0,failLast=true,failFirst=false,loseLastResponse=false;
 const post={title:"Synthetic publication",content:"Synthetic content retained for each channel."};
 rows.set(JOB,{id:JOB,user_id:ACCOUNT,automation_key:"publish",action_type:"publication",target_tool:"booster",source:"manual",title:"Synthetic",summary:"Synthetic summary",channels,scheduled_at:selections[0].scheduledAt,timezone:"Europe/Paris",status:"scheduled",attempt_count:0,executed_at:null,updated_at:"2026-12-01T10:00:00.000Z",created_at:"2026-12-01T10:00:00.000Z",payload:{kind:"manual_publish_schedule",selectedChannels:channels,publishPayload:{source:"booster_scheduled",channels,postByChannel:Object.fromEntries(channels.map(c=>[c,post])),mediaModeByChannel:Object.fromEntries(channels.map(c=>[c,"none"]))}}});
 const db={from(table:string){assert.equal(table,"inr_agent_scheduled_actions");let owner="",ids:string[]=[];return{select(){return this},eq(key:string,v:string){assert.equal(key,"user_id");owner=v;return this},in(key:string,v:string[]){assert.equal(key,"id");ids=v;return this},then(resolve:(v:unknown)=>unknown){return Promise.resolve({data:[...rows.values()].filter(r=>r.user_id===owner&&ids.includes(r.id)).map(r=>structuredClone(r)),error:null}).then(resolve)}}}};
 const load=runtimeModules({"@/lib/supabaseAdmin":{supabaseAdmin:db},"@/lib/requireUser":{requireUser:async()=>({activeUserId:ACCOUNT,authUserId:ACTOR})},"next/server":{NextResponse:Response},"@/lib/dashboardEditionServer":{getDashboardEditionForAuthUser:async()=>"premium"}});
 const batch=load<typeof import("../../lib/publicationScheduleBatch.ts")>("lib/publicationScheduleBatch.ts");
 const helpers=load<typeof import("../../app/dashboard/agent/_lib/agent.schedule.ts")>("app/dashboard/agent/_lib/agent.schedule.ts");
 const server=load<typeof import("../../lib/publicationScheduleBatchServer.ts")>("lib/publicationScheduleBatchServer.ts");
 const route=load<typeof import("../../app/api/agent/scheduled-actions/verify-batch/route.ts")>("app/api/agent/scheduled-actions/verify-batch/route.ts");
 const dto=load<typeof import("../../lib/inrAgentScheduledActions.ts")>("lib/inrAgentScheduledActions.ts").rowToInrAgentScheduledAction;
 async function verify(value:Row){verifications.push(value);const response=await route.POST(new Request("http://isolated.test/api/agent/scheduled-actions/verify-batch",{method:"POST",headers:{"Content-Type":"application/json","X-Inrcy-Expected-Account-Id":ACCOUNT},body:JSON.stringify({manifest:value.manifest,receipts:[...value.groups].map(([key,r]:[string,Row])=>({key,...(r.saved?{updatedAt:r.result.updatedAt}:{})}))})}));if(!response.ok)throw Error("server conflict");return response.json();}
 async function mutate(kind:"PATCH"|"POST",body:Row,target=String(body.scheduleRequestId)){
  requests.push({kind,body:structuredClone(body)});
  if(kind==="PATCH"&&failFirst){failFirst=false;throw Object.assign(Error("Definite validation failure before write"),{status:400,scheduleRejectedBeforeMutation:true});}
  if(kind==="POST"&&body.channels.includes("gmb")&&failLast){failLast=false;throw Error("Transport failed before final write");}
  const proof=server.validateScheduledBatchMutation({body,accountId:ACCOUNT,actorUserId:ACTOR,kind,requestId:String(body.scheduleRequestId),targetId:target});assert.ok(proof);
  const previous=rows.get(target);if(kind==="PATCH")assert.equal(previous?.updated_at,body.expectedUpdatedAt);
  const row:Row={...(previous||{}),id:target,user_id:ACCOUNT,automation_key:body.automationKey,action_type:body.actionType,target_tool:body.targetTool,source:body.source,title:body.title,summary:body.summary,scheduled_at:body.scheduledAt,timezone:body.timezone,channels:body.channels,payload:body.payload,status:"scheduled",attempt_count:0,executed_at:null,updated_at:new Date(Date.UTC(2026,11,1,11,0,++version)).toISOString(),created_at:"2026-12-01T10:00:00.000Z"};
  if(kind==="PATCH")row.payload={...row.payload,scheduledMutationRequest:{id:body.scheduleRequestId,fingerprint:"fixture"}};
  row.payload=server.payloadWithScheduledBatchCommit(row,proof,ACCOUNT);rows.set(target,row);
  if(loseLastResponse&&kind==="POST"&&body.channels.includes("gmb")){loseLastResponse=false;throw Error("Response lost after commit");}
  return dto(row as never);
 }
 function client(){const owner={},scheduledAction=dto(structuredClone(rows.get(JOB)!) as never),action=helpers.scheduledActionToPreparedAction(scheduledAction);assert.ok(action);
  const session={scheduledAction,action,baselineSignature:helpers.preparedActionDirtySignature(action)},scopeRef={current:{activeAccountId:ACCOUNT,actorUserId:ACTOR,session}};
  const scope={...batch,snapchatAccess:false,preparePublicationScheduleBatch:(args:Parameters<typeof batch.preparePublicationScheduleBatch>[0])=>batch.preparePublicationScheduleBatch({...args,verify}),activeAccountId:ACCOUNT,actorUserId:ACTOR,agentSettings:{timezone:"Europe/Paris"},scheduledEditorScopeRef:scopeRef,scheduledEditSession:session,scheduledEditBatchOwnerRef:{current:owner},i18nT:(key:string)=>key,asRecord:(v:unknown)=>v,preparedActionDirtySignature:helpers.preparedActionDirtySignature,scheduledEditUpdateFromAction:helpers.scheduledEditUpdateFromAction,patchScheduledAction:(id:string,body:Row)=>mutate("PATCH",body,id),createExtraScheduledAction:(body:Row)=>mutate("POST",body),setScheduledActions:()=>{},applySavedScheduledEdit:()=>{},refreshScheduledActions:async()=>{},refreshActions:async()=>{}};
  return{owner,session,scopeRef,save:new Function(...Object.keys(scope),code+";return saveScheduledEditPublication;")(...Object.values(scope)) as (s:typeof selections)=>Promise<void>};
 }
 return{batch,rows,requests,records,verifications,client,failBeforeFirst(){failFirst=true;failLast=false},loseFinalResponse(){failLast=false;loseLastResponse=true},close(){if(oldWindow)Object.defineProperty(globalThis,"window",oldWindow);else Reflect.deleteProperty(globalThis,"window")}};
}
test("actual Agent edit loop exposes partial receipts and retries only the final missing channel",async()=>{
 const h=await fixture();try{const first=h.client();await assert.rejects(first.save(selections),/schedule_partial_saved/);assert.equal(h.requests.length,3);await first.save(selections);assert.deepEqual(h.requests.map(r=>r.body.channels),[["facebook"],["instagram"],["gmb"],["gmb"]]);assert.deepEqual(h.requests[2].body,h.requests[3].body);assert.equal(h.verifications.length,1)}finally{h.close()}
});
test("the actual Agent save resumes exact pending bodies after reload and a fresh server-derived editor",async()=>{
 const h=await fixture();try{const first=h.client();await assert.rejects(first.save(selections),/schedule_partial_saved/);h.batch.clearPublicationScheduleBatch(first.owner);const reopened=h.client();assert.notEqual(h.batch.publicationScheduleBatchProgress(reopened.owner).total,3);assert.notEqual(first.session.baselineSignature,reopened.session.baselineSignature);await reopened.save(selections);assert.equal(h.requests.length,4);assert.deepEqual(h.requests[2].body,h.requests[3].body);assert.equal(h.rows.size,3);assert.deepEqual(h.batch.recoverablePublicationScheduleSelections("agent:"+ACCOUNT+":"+JOB,ACCOUNT,ACTOR),null)}finally{h.close()}
});
test("a genuine local content or date change cannot reuse a partial batch after reload",async()=>{
 for(const change of ["content","date"]){const h=await fixture();try{const first=h.client();await assert.rejects(first.save(selections));h.batch.clearPublicationScheduleBatch(first.owner);const reopened=h.client();if(change==="content")(reopened.session.action.payload.postByChannel as Row).facebook.content="New unapproved content";const next=change==="date"?selections.map(s=>({...s,scheduledAt:s.scheduledAt.replace("08:00","09:00")})):selections;await assert.rejects(reopened.save(next),/schedule_partial_changed/);assert.equal(h.requests.length,3)}finally{h.close()}}
});
test("server verification refuses a changed saved row even when the browser drops its version",async()=>{
 const h=await fixture();try{h.loseFinalResponse();const first=h.client();await assert.rejects(first.save(selections));const row=h.rows.get(String(h.requests[2].body.scheduleRequestId))!;row.payload.publishPayload.postByChannel.gmb.content="Third-party replacement";h.batch.clearPublicationScheduleBatch(first.owner);await assert.rejects(h.client().save(selections),/schedule_partial_changed/);assert.equal(h.requests.length,3)}finally{h.close()}
});
test("tampering pending browser bodies or manifests never produces a remaining write",async()=>{
 for(const alterManifest of [false,true]){const h=await fixture();try{const first=h.client();await assert.rejects(first.save(selections));h.batch.clearPublicationScheduleBatch(first.owner);for(const[key,raw]of h.records){const journal=JSON.parse(raw);journal.groups[2][1].body.title="Forged content";if(alterManifest){const proof=runtimeModules()<typeof import("../../lib/publicationScheduleBatchProof.ts")>("lib/publicationScheduleBatchProof.ts");journal.manifest.groups[2].bodyHash=await proof.scheduleBatchHash(proof.canonicalScheduleBatchBody(journal.groups[2][1].body))}h.records.set(key,JSON.stringify(journal))}await assert.rejects(h.client().save(selections),/schedule_partial_changed/);assert.equal(h.requests.length,3)}finally{h.close()}}
});
test("a definitely rejected first request can accept new dates after server-confirmed absence",async()=>{
 const h=await fixture();try{h.failBeforeFirst();const first=h.client();await assert.rejects(first.save(selections),/Definite validation/);const next=selections.map(s=>({...s,scheduledAt:s.scheduledAt.replace("08:00","09:00")}));await first.save(next);assert.equal(h.requests.length,4);assert.equal(h.rows.size,3);assert.equal(h.requests[0].body.scheduleRequestId,h.requests[1].body.scheduleRequestId)}finally{h.close()}
});
test("a foreign actor/account cannot adopt a stored partial journal",async()=>{
 const h=await fixture();try{const first=h.client();await assert.rejects(first.save(selections));h.batch.clearPublicationScheduleBatch(first.owner);for(const[accountId,actorUserId]of [["foreign",ACTOR],[ACCOUNT,"foreign"]])await assert.rejects(h.batch.preparePublicationScheduleBatch({owner:{},scope:"agent:"+ACCOUNT+":"+JOB,accountId,actorUserId,intent:"different",selectionSignature:JSON.stringify(selections),allowRebase:true,requests:[]}),/schedule_recovery_unavailable/);assert.equal(h.requests.length,3)}finally{h.close()}
});
