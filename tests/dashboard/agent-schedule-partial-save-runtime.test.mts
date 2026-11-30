import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import * as batch from "../../lib/publicationScheduleBatch.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
const load=runtimeModules();
const {scheduledEditUpdateFromAction}=load("app/dashboard/agent/_lib/agent.schedule.ts") as typeof import("../../app/dashboard/agent/_lib/agent.schedule.ts");
const ast=ts.createSourceFile("AgentClient.tsx",readFileSync("app/dashboard/agent/AgentClient.tsx","utf8"),ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
let actual="";function visit(node:ts.Node){if(ts.isFunctionDeclaration(node)&&node.name?.text==="saveScheduledEditPublication")actual=node.getText(ast);ts.forEachChild(node,visit);}visit(ast);assert.ok(actual);
test("actual Agent edit loop exposes partial receipts and retries only the final missing channel",async()=>{
 const channels=["facebook","instagram","gmb"],post={title:"Identical publication",content:"Content preserved while rescheduling."};
 const action={id:"original",automationKey:"publish",actionType:"publication",targetTool:"booster",title:"Publication",summary:"Summary",targetChannels:channels,targetThemes:[],payload:{kind:"manual_publish_schedule",selectedChannels:channels,publishPayload:{source:"booster_scheduled",channels,postByChannel:Object.fromEntries(channels.map(channel=>[channel,post]))}}};
 const requests:Array<{kind:string,body:Record<string,unknown>}>=[];let fail=true,visible:unknown[]=[];let refreshes=0;
 const scope={...batch,activeAccountId:"account",actorUserId:"actor",scheduledEditorScopeRef:{current:{activeAccountId:"account",actorUserId:"actor",session:{scheduledAction:{id:"original",updatedAt:"2026-12-01T10:00:00Z"},action}}},scheduledEditBatchOwnerRef:{current:{}},scheduledEditSession:{scheduledAction:{id:"original",updatedAt:"2026-12-01T10:00:00Z"},action},i18nT:(key:string)=>key,asRecord:(value:unknown)=>value,preparedActionDirtySignature:JSON.stringify,scheduledEditUpdateFromAction,
 patchScheduledAction:async(_id:string,body:Record<string,unknown>)=>{requests.push({kind:"PATCH",body});return{id:"original",...body};},
 createExtraScheduledAction:async(body:Record<string,unknown>)=>{requests.push({kind:"POST",body});if((body.channels as string[]).includes("gmb")&&fail){fail=false;throw Error("network failure");}return{id:body.scheduleRequestId,...body};},
 setScheduledActions:(update:(rows:unknown[])=>unknown[])=>{visible=update(visible);},applySavedScheduledEdit:()=>{},refreshScheduledActions:async()=>{refreshes++;},refreshActions:async()=>{refreshes++;}};
 const code=ts.transpileModule(actual,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const save=new Function(...Object.keys(scope),code+";return saveScheduledEditPublication;")(...Object.values(scope)) as (selections:unknown[])=>Promise<void>;
 const selections=channels.map((channel,index)=>({channel,scheduledAt:"2099-02-0"+(index+1)+"T08:00:00.000Z"}));
 await assert.rejects(save(selections),/schedule_partial_saved/);assert.equal(visible.length,2);assert.equal(refreshes,2);
 await save(selections);assert.deepEqual(requests.map(request=>[request.kind,request.body.channels]),[["PATCH",["facebook"]],["POST",["instagram"]],["POST",["gmb"]],["POST",["gmb"]]]);
 assert.equal(requests[2].body.scheduleRequestId,requests[3].body.scheduleRequestId);assert.equal(visible.length,3);
 assert.equal(requests[0].body.expectedUpdatedAt,"2026-12-01T10:00:00Z");
});
