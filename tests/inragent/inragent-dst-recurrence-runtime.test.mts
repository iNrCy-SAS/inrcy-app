import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
import type { InrAgentAutomationSettings } from "../../lib/inrAgentSettings.ts";
const load=runtimeModules();
const {INR_AGENT_DEFAULT_SETTINGS}=load<typeof import("../../lib/inrAgentSettings.ts")>("lib/inrAgentSettings.ts");
const {buildInrAgentEditorialPlan}=load<typeof import("../../lib/inrAgentEditorialPlanning.ts")>("lib/inrAgentEditorialPlanning.ts");
const {settingsToConfigs}=load<typeof import("../../app/dashboard/agent/_lib/agent.settings.ts")>("app/dashboard/agent/_lib/agent.settings.ts");
const {computeNextOccurrence}=load<typeof import("../../app/dashboard/agent/_lib/agent.schedule.ts")>("app/dashboard/agent/_lib/agent.schedule.ts");
const {publicationScheduleParts}=load<typeof import("../../lib/publicationScheduleTime.ts")>("lib/publicationScheduleTime.ts");

for(const transition of [
 {name:"spring gap",now:"2027-03-27T12:00:00Z",skipped:"2027-03-28",expected:"2027-04-04T00:30:00.000Z"},
 {name:"autumn repeated hour",now:"2027-10-30T12:00:00Z",skipped:"2027-10-31",expected:"2027-11-07T01:30:00.000Z"},
]) test("recurrence respects account wall clock at the Paris "+transition.name,()=>{
 const automation: InrAgentAutomationSettings={...INR_AGENT_DEFAULT_SETTINGS.automations.publish,enabled:true,frequency:"weekly",dayOfWeek:0,time:"02:30",allowedChannels:["gmb"],metadata:{scheduleSlots:[{dayOfWeek:0,time:"02:30"}]}};
 const settings={...INR_AGENT_DEFAULT_SETTINGS,automations:{...INR_AGENT_DEFAULT_SETTINGS.automations,publish:automation}};
 const config=settingsToConfigs(settings).publish;
 const plan=buildInrAgentEditorialPlan({automation,timezone:"Europe/Paris",now:new Date(transition.now),horizonDays:15});
 assert.equal(plan[0]?.scheduledFor,transition.expected);
 assert.ok(plan.every(slot=>publicationScheduleParts(slot.scheduledFor,"Europe/Paris").date!==transition.skipped));
 const original=process.env.TZ;
 try{for(const browser of ["UTC","America/New_York","Asia/Bangkok"]){process.env.TZ=browser;assert.equal(computeNextOccurrence(config,"Europe/Paris",new Date(transition.now)),plan[0]?.scheduledFor);}}
 finally{process.env.TZ=original;}
});

test("valid wall-clock recurrence keeps its selected time on both sides of DST",()=>{
 const automation: InrAgentAutomationSettings={...INR_AGENT_DEFAULT_SETTINGS.automations.publish,enabled:true,frequency:"weekly",dayOfWeek:0,time:"09:00",allowedChannels:["gmb"],metadata:{scheduleSlots:[{dayOfWeek:0,time:"09:00"}]}};
 const plan=buildInrAgentEditorialPlan({automation,timezone:"Europe/Paris",now:new Date("2027-03-20T12:00:00Z"),horizonDays:15});
 assert.deepEqual(plan.slice(0,2).map(slot=>slot.scheduledFor),["2027-03-21T08:00:00.000Z","2027-03-28T07:00:00.000Z"]);
 assert.ok(plan.every(slot=>publicationScheduleParts(slot.scheduledFor,"Europe/Paris").time==="09:00"));
});

test("monthly UI recurrence keeps the second and third times of the current date before advancing",()=>{
 const automation: InrAgentAutomationSettings={...INR_AGENT_DEFAULT_SETTINGS.automations.publish,enabled:true,frequency:"biweekly",publicationsPerDay:3,time:"08:00",allowedChannels:["gmb"],metadata:{publicationsPerDay:3,monthDays:[10,20],monthlyScheduleSlots:[10,20].flatMap(day=>["08:00","12:00","18:00"].map(time=>({day,time})))}};
 const settings={...INR_AGENT_DEFAULT_SETTINGS,automations:{...INR_AGENT_DEFAULT_SETTINGS.automations,publish:automation}};
 const config=settingsToConfigs(settings).publish;
 for(const [now,expected]of [["2027-01-10T08:00:00Z","2027-01-10T11:00:00.000Z"],["2027-01-10T11:00:00Z","2027-01-10T17:00:00.000Z"],["2027-01-10T18:00:00Z","2027-01-20T07:00:00.000Z"]]){
  assert.equal(computeNextOccurrence(config,"Europe/Paris",new Date(now)),expected);
  const plan=buildInrAgentEditorialPlan({automation,timezone:"Europe/Paris",now:new Date(now),horizonDays:15});
  assert.equal(plan[0]?.scheduledFor,expected,"the UI and worker must show the same next occurrence");
 }
});
