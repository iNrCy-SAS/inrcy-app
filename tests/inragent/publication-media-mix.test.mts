import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { INR_AGENT_PUBLICATION_MEDIA_CHOICES as choices, initialInrAgentPublicationMediaMix as initial, parseInrAgentPublicationMediaMix as parse,
  automaticInrAgentPublicationMediaMix as automatic, toggleInrAgentPublicationMediaChoice as toggle, type InrAgentPublicationMediaMix } from "../../lib/inrAgentPublicationMediaMix.ts";
import { inrAgentPublicationMediaAt } from "../../lib/inrAgentEditorialMediaPolicy.ts";
import { isInrAgentLibraryChoice, isInrAgentExistingMediaChoice, isInrAgentVideoChoice, inrAgentPublicationImageCount } from "../../lib/inrAgentPublicationMediaMix.ts";
import { buildInrAgentEditorialFocusPlan, normalizeInrAgentEditorialFocus } from "../../lib/inrAgentEditorialVariation.ts";
import { buildInrAgentEditorialPlan, getInrAgentEditorialPlanSignatures } from "../../lib/inrAgentEditorialPlanning.ts";
import { sanitizeInrAgentAutomationSettings, automationSettingsToDbRow } from "../../lib/inrAgentSettings.ts";

const historical = {singleImage: 32, carousel3: 16, carousel5: 7, video8s: 11, imageBank: 34};
const weights: InrAgentPublicationMediaMix = {...historical, imageBank: 19, librarySingle: 9, libraryVideo: 6};
const zero: InrAgentPublicationMediaMix = {singleImage: 0, carousel3: 0, carousel5: 0, video8s: 0, imageBank: 0, librarySingle: 0, libraryVideo: 0};

test("only valid saved mixes are accepted, including historical custom weights", () => {
  for (const invalid of [null, {}, zero, {...weights, singleImage: 32.5}, {...weights, video8s: -1}, {...weights, imageBank:"34"}, {...weights, other: 0}]) assert.equal(parse(invalid), undefined);
  assert.deepEqual(parse(weights), weights);
  assert.deepEqual(parse(historical), {...historical, librarySingle: 0, libraryVideo: 0});
  for (const invalid of [{...historical, librarySingle: 0}, {...historical, libraryVideo: 0}, {...historical, librarySingle: 0, extra: 0},
    {...historical, librarySingle: 1, libraryVideo: -1}, {...historical, librarySingle: 0.5, libraryVideo: 0.5, imageBank: 33}]) {
    assert.equal(parse(invalid), undefined);
  }
  assert.deepEqual(initial({publicationMediaMix:weights}),{singleImage:20,carousel3:20,carousel5:10,video8s:5,imageBank:20,librarySingle:20,libraryVideo:5});
  assert.deepEqual(initial({publicationMediaMix:{...zero,singleImage:40,carousel3:30,video8s:30}}),{...zero,singleImage:70,carousel3:20,video8s:10});
  assert.deepEqual(automatic({...zero,carousel3:50,carousel5:50}),{...zero,carousel3:70,carousel5:30});
  assert.deepEqual(automatic({...zero,video8s:99,imageBank:1}),{...zero,video8s:10,imageBank:90});
});

test("all 127 selections are deterministic, rotate exactly and cap total video share when stills are selected", () => {
  for (let mask=1;mask<2**choices.length;mask++) {
    const active=choices.filter((_,index)=>mask & (1<<index));
    const selected={...zero};
    for (const key of active) selected[key]=weights[key];
    const expected=automatic(selected);
    assert.deepEqual(parse(expected),expected);
    assert.deepEqual(automatic(expected),expected);
    assert.deepEqual(choices.filter(key=>expected[key]>0),active);
    const videos = active.filter(isInrAgentVideoChoice);
    assert.equal(expected.video8s + expected.libraryVideo, videos.length === 0 ? 0 : videos.length === active.length ? 100 : 10);
    if (videos.length === 2) assert.equal(expected.video8s, expected.libraryVideo);
    const singles = [expected.singleImage,expected.imageBank,expected.librarySingle].filter(Boolean);
    if (singles.length) {
      assert.ok(Math.max(...singles) - Math.min(...singles) <= 1);
      assert.ok(singles.reduce((a,b) => a+b, 0) > expected.carousel3 + expected.carousel5);
    }
    for (const order of [active,active.slice().reverse()]) {
      let mix={...zero,[order[0]]:100};
      for (const key of order.slice(1)) mix=toggle(mix,key,true);
      assert.deepEqual(mix,expected);
    }
    for(const choice of choices){
      const on=active.includes(choice);
      const next=toggle(expected,choice,!on);
      assert.deepEqual(next,on&&active.length===1?expected:automatic({...selected,[choice]:on?0:1}));
      assert.deepEqual(toggle(next,choice,on),expected);
    }
    const seen={...zero};
    let previousVideo: number | undefined;
    let previousVideoSource: string | undefined;
    for (let i=37;i<137;i++) {
      const {mediaChoice, mediaKind} = inrAgentPublicationMediaAt(i,{},undefined,expected);
      assert.ok(mediaChoice);
      seen[mediaChoice]++;
      if (videos.length && videos.length < active.length) {
        // The same video position in all 93 mixed configurations also protects
        // transitions between them, including the end of the 100-slot cycle.
        assert.equal(mediaKind === "video", i % 10 === 5, "selection " + mask + ", slot " + i);
      }
      if (mediaKind === "video") {
        if (previousVideo !== undefined) {
          assert.equal(i - previousVideo, videos.length === active.length ? 1 : 10);
          if (videos.length === 2) assert.notEqual(mediaChoice, previousVideoSource);
        }
        previousVideo = i;
        previousVideoSource = mediaChoice;
      }
    }
    assert.deepEqual(seen,expected);
  }
});

test("a saved custom split between video sources retains its exact weights", () => {
  for (let generated = 0; generated <= 10; generated++) {
    const mix = { ...zero, imageBank: 90, libraryVideo: 10 - generated, video8s: generated };
    const seen = { ...zero };
    for (let ordinal = 91; ordinal <= 190; ordinal++) {
      const item = inrAgentPublicationMediaAt(ordinal, {}, undefined, mix);
      assert.equal(item.mediaKind === "video", ordinal % 10 === 5);
      seen[item.mediaChoice!]++;
    }
    assert.deepEqual(seen, mix);
  }
});

test("all seven selected publication formats occur their exact number of times in consecutive cycles", () => {
  for (const start of [1, 13, 342]) {
    const seen = {...zero};
    for (let i=start;i<start+100;i++) {
      const format = inrAgentPublicationMediaAt(i, {}, undefined, weights);
      const key=format.mediaChoice!;
      seen[key]++;
      assert.equal(format.imageCount, key === "video8s" || key === "libraryVideo" ? 0 : key === "carousel5" ? 5 : key === "carousel3" ? 3 : 1);
      assert.equal(format.mediaKind, isInrAgentVideoChoice(key) ? "video" : "image");
      assert.equal(format.imageCount, inrAgentPublicationImageCount(key));
      assert.equal(isInrAgentLibraryChoice(key), key === "librarySingle" || key === "libraryVideo");
      assert.equal(isInrAgentExistingMediaChoice(key), isInrAgentLibraryChoice(key) || key === "imageBank");
      assert.equal(format.videoDurationSeconds, key === "video8s" ? 8 : undefined);
    }
    assert.deepEqual(seen,weights);
  }
  const legacy=sanitizeInrAgentAutomationSettings("publish",{enabled:true,frequency:"daily",preferredMediaSource:"image_bank",metadata:{unrelated:"keep"}});
  assert.equal(legacy.publicationMediaMix,undefined);
  assert.deepEqual(initial(legacy),{...zero,imageBank:100});
  assert.deepEqual(initial({...legacy,publicationMediaTypes:{singleImage:true,video:true,carousel:true}}),{...zero,imageBank:70,carousel3:20,video8s:10});
  const signature = (automation: typeof legacy) => getInrAgentEditorialPlanSignatures({ automation, timezone: "Europe/Paris" });
  const old = sanitizeInrAgentAutomationSettings("publish",{...legacy,metadata:{...legacy.metadata,publicationMediaMix:historical}});
  assert.deepEqual(old.publicationMediaMix,{...historical,librarySingle:0,libraryVideo:0});
  assert.ok(signature(old).criteriaSignature.endsWith("|media-mix:"+JSON.stringify(historical)));
  const next=sanitizeInrAgentAutomationSettings("publish",{...legacy,publicationMediaMix:weights});
  assert.notEqual(signature(next).criteriaSignature,signature(legacy).criteriaSignature);
  assert.equal(signature(next).scheduleSignature,signature(legacy).scheduleSignature);
  const plan=(day:string)=>buildInrAgentEditorialPlan({automation:next,timezone:"Europe/Paris",now:new Date(day),horizonDays:30});
  const first=new Map(plan("2026-12-06").map(slot=>[slot.slotKey,slot.mediaChoice]));
  for (const slot of plan("2026-12-08").filter(slot=>first.has(slot.slotKey))) assert.equal(slot.mediaChoice,first.get(slot.slotKey));
  assert.ok([...first.values()].every(choice=>!!choice));
});

test("original uploads keep their import duration and do not claim a saved idea or a preplanned subject", () => {
  const mix = automatic({...zero, librarySingle: 1, libraryVideo: 1, video8s: 1});
  assert.deepEqual(mix, { ...zero, librarySingle: 90, libraryVideo: 5, video8s: 5 });
  const cycle = Array.from({length: 100}, (_, i) => inrAgentPublicationMediaAt(i+1, {}, undefined, mix));
  for (let i=0; i<100; i+=10) {
    const video = cycle.slice(i, i+10).filter(slot => slot.mediaKind === "video");
    assert.equal(video.length, 1);
    assert.equal(video[0].mediaChoice, i%20 === 0 ? "video8s" : "libraryVideo");
    assert.equal(video[0].videoDurationSeconds, i%20 === 0 ? 8 : undefined);
  }
  const slots = ["librarySingle","libraryVideo","singleImage"].map((mediaChoice, i) => ({
    mediaChoice, sequence: i+1, theme: "conseils", slotKey: "slot-"+i,
  }));
  const plan = buildInrAgentEditorialFocusPlan({ slots, business: { services: ["Massage"] },
    publicationIdeas: ["Offre de Noël"], existingFocusBySlotKey: { "slot-0": { source: "professional_idea", subject: "Offre de Noël" } } });
  for (const {focus} of plan.slice(0,2)) {
    assert.equal(focus.source, "library_media");
    assert.equal(focus.subject, "");
    assert.equal(focus.mediaDirection, "");
    assert.deepEqual(normalizeInrAgentEditorialFocus(focus), focus);
  }
  assert.equal(plan[2].focus.subject, "Offre de Noël");
  assert.equal(plan[2].focus.source, "professional_idea");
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
