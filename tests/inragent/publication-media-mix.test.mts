import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { INR_AGENT_PUBLICATION_MEDIA_CHOICES as choices, initialInrAgentPublicationMediaMix as initial, parseInrAgentPublicationMediaMix as parse,
  setInrAgentPublicationMediaPercent as percent, toggleInrAgentPublicationMediaChoice as toggle, type InrAgentPublicationMediaMix } from "../../lib/inrAgentPublicationMediaMix.ts";
import { inrAgentPublicationMediaAt } from "../../lib/inrAgentEditorialMediaPolicy.ts";
import { buildInrAgentEditorialPlan, getInrAgentEditorialPlanSignatures } from "../../lib/inrAgentEditorialPlanning.ts";
import { sanitizeInrAgentAutomationSettings, automationSettingsToDbRow } from "../../lib/inrAgentSettings.ts";

const weights: InrAgentPublicationMediaMix = {singleImage: 32, carousel3: 16, carousel5: 7, video8s: 11, imageBank: 34};
const zero: InrAgentPublicationMediaMix = {singleImage: 0, carousel3: 0, carousel5: 0, video8s: 0, imageBank: 0};

test("percentages require five whole shares totalling one hundred and keep checked formats active while editing", () => {
  for (const invalid of [null, {}, zero, {...weights, singleImage: 32.5}, {...weights, video8s: -1}, {...weights, imageBank:"34"}, {...weights, other: 0}]) assert.equal(parse(invalid), undefined);
  assert.deepEqual(parse(weights), weights);
  for (const choice of choices) {
    const solo = {...zero, [choice]:100};
    assert.deepEqual(toggle(solo, choice, false), solo);
    for (const other of choices.filter(key => key !== choice)) {
      const pair = toggle(solo, other, true);
      assert.equal(pair[choice], 50); assert.equal(pair[other], 50);
      for (const value of [-12, 0, 1, 21, 33, 99, 100, 102]) {
        const adjusted = percent(pair, choice, value);
        assert.deepEqual(parse(adjusted), adjusted);
        assert.ok(adjusted[choice] >= 1 && adjusted[other] >= 1);
        assert.deepEqual(toggle(adjusted, other, false), solo);
      }
    }
    const removed = toggle(weights, choice, false);
    assert.equal(removed[choice], 0);
    assert.deepEqual(parse(removed), removed);
  }
});

test("all five selected publication formats occur their exact number of times in consecutive cycles", () => {
  for (const start of [1, 13, 342]) {
    const seen = {...zero};
    for (let i=start;i<start+100;i++) {
      const format = inrAgentPublicationMediaAt(i, {}, undefined, weights);
      const key=format.mediaChoice!;
      seen[key]++;
      assert.equal(format.imageCount, key === "video8s" ? 0 : key === "carousel5" ? 5 : key === "carousel3" ? 3 : 1);
      assert.equal(format.videoDurationSeconds, key === "video8s" ? 8 : undefined);
    }
    assert.deepEqual(seen,weights);
  }
  const legacy=sanitizeInrAgentAutomationSettings("publish",{enabled:true,frequency:"daily",preferredMediaSource:"image_bank",metadata:{unrelated:"keep"}});
  assert.equal(legacy.publicationMediaMix,undefined);
  assert.deepEqual(initial(legacy),{...zero,imageBank:100});
  assert.deepEqual(initial({...legacy,publicationMediaTypes:{singleImage:true,video:true,carousel:true}}),{...zero,imageBank:70,carousel3:20,video8s:10});
  const signature = (automation: typeof legacy) => getInrAgentEditorialPlanSignatures({ automation, timezone: "Europe/Paris" });
  const next=sanitizeInrAgentAutomationSettings("publish",{...legacy,publicationMediaMix:weights});
  assert.notEqual(signature(next).criteriaSignature,signature(legacy).criteriaSignature);
  assert.equal(signature(next).scheduleSignature,signature(legacy).scheduleSignature);
  const plan=(day:string)=>buildInrAgentEditorialPlan({automation:next,timezone:"Europe/Paris",now:new Date(day),horizonDays:30});
  const first=new Map(plan("2026-12-06").map(slot=>[slot.slotKey,slot.mediaChoice]));
  for (const slot of plan("2026-12-08").filter(slot=>first.has(slot.slotKey))) assert.equal(slot.mediaChoice,first.get(slot.slotKey));
  assert.ok([...first.values()].every(choice=>!!choice));
});

test("the installed Supabase settings RPC round-trips the weighted mix and untouched legacy JSON in PostgreSQL", async () => {
  const db=new PGlite();
  const baseline=await readFile(new URL("../../ops/SUPABASE_INR_AGENT_V2.sql",import.meta.url),"utf8");
  const migration=await readFile(new URL("../../supabase/migrations/20261122011110_inr_agent_publication_plan_options.sql",import.meta.url),"utf8");
  const account="11111111-1111-4111-8111-111111111111";
  try {
    await db.exec("create schema auth;create table auth.users(id uuid primary key);");
    await db.query("insert into auth.users values($1)",[account]);
    for(const table of ["inr_agent_settings","inr_agent_automation_settings"]){
      const start=baseline.indexOf("create table if not exists public."+table+" (");
      assert.ok(start>=0);
      await db.exec(baseline.slice(start,baseline.indexOf("\n);",start)+3));
    }
    const fn=migration.indexOf("create or replace function public.inrcy_save_inr_agent_settings(");
    assert.ok(fn>=0);await db.exec(migration.slice(fn,migration.indexOf("$$;",fn)+3));
    const save=async (automation:ReturnType<typeof sanitizeInrAgentAutomationSettings>)=>{
      await db.query("select public.inrcy_save_inr_agent_settings($1::jsonb,$2::jsonb)",[JSON.stringify({user_id:account}),JSON.stringify([automationSettingsToDbRow(account,"publish",automation)])]);
      return (await db.query<{metadata:Record<string,unknown>}>("select metadata from public.inr_agent_automation_settings where user_id=$1 and automation_key='publish'",[account])).rows[0].metadata;
    };
    const legacy=sanitizeInrAgentAutomationSettings("publish",{preferredMediaSource:"image_bank",metadata:{unrelated:"keep"}});
    const before=await save(legacy);assert.equal(before.publicationMediaMix,undefined);assert.equal(before.unrelated,"keep");
    const current=sanitizeInrAgentAutomationSettings("publish",{...legacy,publicationMediaMix:weights});
    const stored=await save(current);
    assert.deepEqual(stored.publicationMediaMix,weights); assert.equal(stored.studioMediaPreferencePercent,undefined);
    assert.equal(stored.unrelated,"keep");
    assert.deepEqual(sanitizeInrAgentAutomationSettings("publish",{metadata:stored}).publicationMediaMix,weights);
  } finally {await db.close();}
});
