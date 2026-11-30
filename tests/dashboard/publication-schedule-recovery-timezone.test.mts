import { test } from "node:test";
import assert from "node:assert/strict";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
const load = runtimeModules();
const time = load("lib/publicationScheduleTime.ts") as typeof import("../../lib/publicationScheduleTime.ts");
const batch = load("lib/publicationScheduleBatch.ts") as typeof import("../../lib/publicationScheduleBatch.ts");
const month = load("lib/inrAgentMonthSchedule.ts") as typeof import("../../lib/inrAgentMonthSchedule.ts");
const history = load("lib/inrAgentPublicationHistory.ts") as typeof import("../../lib/inrAgentPublicationHistory.ts");

test("account wall-clock conversion is independent of browser timezone and preserves roundtrip", () => {
 const original = process.env.TZ;
 try { for(const browser of ["UTC","America/New_York","Asia/Bangkok"]) {
  process.env.TZ=browser;
  assert.equal(time.publicationScheduleIso("2026-12-05","09:00","Europe/Paris"),"2026-12-05T08:00:00.000Z");
  assert.equal(time.publicationScheduleParts("2026-12-05T08:00:00.000Z","Europe/Paris").time,"09:00");
  assert.equal(time.publicationScheduleIso("2026-12-05","09:00","America/New_York"),"2026-12-05T14:00:00.000Z");
 }}finally{process.env.TZ=original;}
});

test("DST gap, repeated hour and invalid calendar dates require another explicit choice",()=>{
 assert.equal(time.publicationScheduleIso("2027-03-28","02:30","Europe/Paris"),"");
 assert.equal(time.publicationScheduleIso("2027-10-31","02:30","Europe/Paris"),"");
 assert.equal(time.publicationScheduleIso("2027-02-31","09:00","Europe/Paris"),"");
 assert.equal(time.publicationScheduleIso("2027-03-28","03:30","Europe/Paris"),"2027-03-28T01:30:00.000Z");
});

test("short months preserve all requested occurrences and each occurrence's time",()=>{
 const slots=[{day:29,time:"08:00"},{day:30,time:"12:00"},{day:31,time:"18:00"}];
 assert.deepEqual(month.effectiveInrAgentMonthDays(2027,2,[29,30,31]),[26,27,28]);
 assert.deepEqual(month.effectiveInrAgentMonthDays(2028,2,[29,30,31]),[27,28,29]);
 assert.deepEqual(month.effectiveInrAgentMonthDays(2027,4,[29,30,31]),[28,29,30]);
 assert.deepEqual([26,27,28].map(day=>month.inrAgentMonthlyScheduleTimeForDate({year:2027,month:2,day},slots)),["08:00","12:00","18:00"]);
});

test("partial multi-group save resumes only missing group with the same request identity",async()=>{
 const owner={},calls:Record<string,unknown>[]=[],results:unknown[]=[];let fail=true;
 async function saveAll(){const journal=batch.publicationScheduleBatch(owner,"same-editor-intent",3,"stable-editor");
  for(let i=0;i<3;i++)results[i]=await batch.savePublicationScheduleGroup(journal,String(i),{channels:[String(i)]},async(body:Record<string,unknown>)=>{
   calls.push(body);if(i===2&&fail){fail=false;throw Error("transport failure");}return {id:body.scheduleRequestId};
  });
 }
 await assert.rejects(saveAll(),/transport failure/);
 assert.deepEqual(batch.publicationScheduleBatchProgress(owner),{saved:2,total:3});
 assert.throws(()=>batch.publicationScheduleBatch(owner,"changed-payload",3,"stable-editor"),/schedule_partial_changed/);
 await saveAll();assert.equal(calls.length,4);assert.equal(calls[2].scheduleRequestId,calls[3].scheduleRequestId);
 assert.equal(new Set(calls.map(body=>body.scheduleRequestId)).size,3);
 assert.deepEqual(batch.publicationScheduleBatchProgress(owner),{saved:3,total:3});
});

test("final Booster event replaces the initial asynchronous receipt in history",()=>{
 const at="2026-12-05T08:00:00.000Z";
 const scheduled={id:"schedule-1",status:"done",scheduled_at:at,payload:{lastExecution:{status:"processing",publishResult:{processing:true,publication_id:"publication-1"}}}};
 const event={id:"event-1",type:"publish",created_at:at,payload:{source:"booster_scheduled",origin:{source:"booster_scheduled",scheduledActionId:"schedule-1"},publication_id:"publication-1",status:"completed",channels:["facebook"],summary:{successCount:1,failureCount:0,successChannels:["facebook"]}}};
 const input={actions:[],scheduledActions:[scheduled as unknown as import("../../lib/inrAgentPublicationHistory.ts").AgentHistoryScheduledRow],from:"2026-12-01T00:00:00Z",to:"2027-01-01T00:00:00Z"};
 assert.equal(history.mergeAgentPublicationHistory({...input,events:[]})[0].status,"processing");
 const final=history.mergeAgentPublicationHistory({...input,events:[event]});assert.equal(final.length,1);assert.equal(final[0].status,"completed");
});

test("durable journal resumes after reload and isolates account and operation scope", async()=>{
 const records=new Map<string,string>();const oldWindow=Object.getOwnPropertyDescriptor(globalThis,"window");
 Object.defineProperty(globalThis,"window",{configurable:true,value:{sessionStorage:{getItem:(key:string)=>records.get(key)||null,setItem:(key:string,value:string)=>records.set(key,value)}}});
 try {
  let fail=true;const requests:Record<string,unknown>[]=[];
  const save=async(body:Record<string,unknown>)=>{requests.push(body);if(body.channel==="gmb"&&fail){fail=false;throw Error("response lost");}return{id:body.scheduleRequestId};};
  const firstOwner={},first=batch.publicationScheduleBatch(firstOwner,"intent",2,"agent:account-a:schedule-1");
  await batch.savePublicationScheduleGroup(first,"0",{channel:"facebook",expectedUpdatedAt:"original-version"},save);
  await assert.rejects(batch.savePublicationScheduleGroup(first,"1",{channel:"gmb"},save));
  batch.clearPublicationScheduleBatch(firstOwner);
  const newOwner={},restored=batch.publicationScheduleBatch(newOwner,"intent",2,"agent:account-a:schedule-1");
  await batch.savePublicationScheduleGroup(restored,"0",{channel:"changed input"},save);
  await batch.savePublicationScheduleGroup(restored,"1",{channel:"changed input"},save);
  assert.equal(requests.length,3);assert.equal(requests[1].scheduleRequestId,requests[2].scheduleRequestId);assert.equal(requests[2].channel,"gmb");
  const other=batch.publicationScheduleBatch({},"intent",2,"agent:account-b:schedule-1");assert.equal(other.groups.size,0);
  const next=batch.publicationScheduleBatch({},"intent",2,"agent:account-a:schedule-2");assert.equal(next.groups.size,0);
 }finally{if(oldWindow)Object.defineProperty(globalThis,"window",oldWindow);else Reflect.deleteProperty(globalThis,"window");}
});
