import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
const ACCOUNT="11111111-1111-4111-8111-111111111111",ACTOR="22222222-2222-4222-8222-222222222222";
const load=runtimeModules();
const batch=load<typeof import("../../lib/publicationScheduleBatch.ts")>("lib/publicationScheduleBatch.ts");
const proof=load<typeof import("../../lib/publicationScheduleBatchProof.ts")>("lib/publicationScheduleBatchProof.ts");
function fixture(){
 const records=new Map<string,string>(),old=Object.getOwnPropertyDescriptor(globalThis,"window");
 Object.defineProperty(globalThis,"window",{configurable:true,value:{sessionStorage:{getItem:(k:string)=>records.get(k)||null,setItem:(k:string,v:string)=>records.set(k,v),removeItem:(k:string)=>records.delete(k)}}});
 const args={scope:"booster:"+ACCOUNT+":absence-proof",accountId:ACCOUNT,actorUserId:ACTOR,intent:"same intent",selectionSignature:"same dates",requests:[{key:"0",kind:"POST" as const,body:{title:"Original",scheduledAt:"2099-12-02T08:00:00Z",payload:{post:"Original content"}}}]};
 return{args,records,close(){if(old)Object.defineProperty(globalThis,"window",old);else Reflect.deleteProperty(globalThis,"window")}};
}
test("an absent first request still in flight keeps the same UUID and exact body after reload",async()=>{
 const h=fixture();try{
  const owner={},original=await batch.preparePublicationScheduleBatch({owner,...h.args});
  let release:(value:unknown)=>void=()=>{};const delayed=new Promise(resolve=>{release=resolve});const sent:Record<string,unknown>[]=[];
  const first=batch.savePublicationScheduleGroup(original,"0",{},async body=>{sent.push(body);return delayed});
  batch.clearPublicationScheduleBatch(owner);
  const resumed=await batch.preparePublicationScheduleBatch({owner:{},...h.args,verify:async journal=>({manifest:journal.manifest,groups:[],notCommitted:true})});
  await batch.savePublicationScheduleGroup(resumed,"0",{},async body=>{sent.push(body);return{id:body.scheduleRequestId}});
  release({id:sent[0].scheduleRequestId});await first;
  assert.deepEqual(sent[0],sent[1]);assert.equal(new Set(sent.map(value=>value.scheduleRequestId)).size,1);
 }finally{h.close()}
});
test("network, server and revision failures never release the old intent on an empty read",async()=>{
 for(const failure of [Error("transport"),Object.assign(Error("server"),{status:503}),Object.assign(Error("revision"),{status:409}),Object.assign(Error("unclassified bad input"),{status:400})]){
  const h=fixture();try{const owner={},original=await batch.preparePublicationScheduleBatch({owner,...h.args});await assert.rejects(batch.savePublicationScheduleGroup(original,"0",{},async()=>{throw failure}));batch.clearPublicationScheduleBatch(owner);await assert.rejects(batch.preparePublicationScheduleBatch({owner:{},...h.args,intent:"new content or dates",allowRebase:true,verify:async journal=>({manifest:journal.manifest,groups:[],notCommitted:true})}),/schedule_partial_changed/)}finally{h.close()}
 }
});
test("a saved receipt that disappeared is a conflict even when every server row is absent",async()=>{
 const h=fixture();try{const owner={},original=await batch.preparePublicationScheduleBatch({owner,...h.args});await batch.savePublicationScheduleGroup(original,"0",{},async body=>({id:body.scheduleRequestId,updatedAt:"2026-12-01T10:00:00Z"}));batch.clearPublicationScheduleBatch(owner);await assert.rejects(batch.preparePublicationScheduleBatch({owner:{},...h.args,verify:async journal=>({manifest:journal.manifest,groups:[],notCommitted:true})}),/schedule_recovery_unavailable/)}finally{h.close()}
});
test("a definitive pre-mutation bad-input rejection allows correction while preserving its UUID",async()=>{
 const h=fixture();try{const owner={},original=await batch.preparePublicationScheduleBatch({owner,...h.args});await assert.rejects(batch.savePublicationScheduleGroup(original,"0",{},async()=>{throw Object.assign(Error("Bad input"),{status:400,payload:{scheduleRejectedBeforeMutation:true}})}));batch.clearPublicationScheduleBatch(owner);const resumed=await batch.preparePublicationScheduleBatch({owner:{},...h.args,intent:"corrected dates",requests:[{...h.args.requests[0],body:{...h.args.requests[0].body,scheduledAt:"2099-12-03T08:00:00Z"}}],verify:async journal=>({manifest:journal.manifest,groups:[],notCommitted:true})});assert.equal(resumed.groups.get("0")?.requestId,original.groups.get("0")?.requestId);assert.notEqual(resumed.manifest?.groups[0].bodyHash,original.manifest?.groups[0].bodyHash)}finally{h.close()}
});
test("manifest comparison is independent of PostgreSQL JSON key order",async()=>{
 const h=fixture();try{const owner={},original=await batch.preparePublicationScheduleBatch({owner,...h.args});await assert.rejects(batch.savePublicationScheduleGroup(original,"0",{},async()=>{throw Error("transport")}));const reverse=Object.fromEntries(Object.entries(original.manifest!).reverse());const resumed=await batch.preparePublicationScheduleBatch({owner:{},...h.args,verify:async()=>({manifest:reverse,groups:[],notCommitted:true})});assert.equal(resumed.manifest?.id,original.manifest?.id);assert.equal(proof.canonicalScheduleBatchBody({z:1,"é":2,A:3,payload:{scheduledBatchManifest:{x:1}}}),'{"A":3,"payload":{},"z":1,"é":2}')}finally{h.close()}
});
