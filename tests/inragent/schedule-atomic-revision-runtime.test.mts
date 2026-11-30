import assert from "node:assert/strict";
import test from "node:test";
import { ACCOUNT,ACTION,JOB,EARLIER,LATER,VERSION,scheduleSqlFixture } from "./schedule-sql-fixture.mts";
import { resolveInrAgentPublicationRevisionPlan,getInrAgentPublicationRevisionScheduleState } from "../../lib/inrAgentPublicationRevision.ts";

const h = await scheduleSqlFixture();
test.after(async () => h.db.close());

test("linked date edits atomically synchronize the dispatch and its parent plan", async () => {
  await h.seed();
  const result = await h.call("inrcy_patch_scheduled_publication", [ACCOUNT,JOB,VERSION,JSON.stringify({ scheduled_at: LATER,title: "Title B",payload: { sourceActionId: ACTION,publishPayload: { image: "Image B" } } })]);
  assert.equal(result.outcome,"saved");
  assert.equal(new Date((await h.row()).scheduled_for).toISOString(),LATER);
  assert.equal(new Date((await h.row("inr_agent_scheduled_actions",JOB)).scheduled_at).toISOString(),LATER);
  assert.equal(result.scheduledAction.payload.publishPayload.image,"Image B");
  assert.equal((await h.row()).payload.scheduledExecution.scheduleSelections[0].channel,"facebook");
});

test("stale and already-started linked dispatches cannot be rescheduled", async () => {
  await h.seed();
  assert.equal((await h.call("inrcy_patch_scheduled_publication",[ACCOUNT,JOB,"2025-01-01T00:00:00Z",JSON.stringify({scheduled_at:LATER})])).outcome,"stale");
  for (const status of ["running","done","failed"]) {
    await h.seed(); await h.db.query("update public.inr_agent_scheduled_actions set status=$1 where id=$2",[status,JOB]);
    assert.equal((await h.call("inrcy_patch_scheduled_publication",[ACCOUNT,JOB,VERSION,JSON.stringify({scheduled_at:LATER})])).outcome,"publication_started");
  }
});

test("editorial rescheduling is versioned and preserves a concurrently replaced image", async () => {
  await h.seed({status:"pending_validation",child:false});
  await h.db.query("update public.inr_agent_actions set payload=payload||'{\"image\":\"Image B\"}',updated_at=clock_timestamp() where id=$1",[ACTION]);
  assert.equal((await h.call("inrcy_reschedule_agent_publication",[ACCOUNT,ACTION,VERSION,LATER])).outcome,"stale");
  assert.equal((await h.row()).payload.image,"Image B");
  assert.equal((await h.call("inrcy_reschedule_agent_publication",[ACCOUNT,ACTION,(await h.row()).updated_at,LATER])).outcome,"saved");
  assert.equal((await h.row()).payload.image,"Image B");
});

test("editorial dates cannot change while the publication is executing", async () => {
  await h.seed({status:"executing",child:false});
  assert.equal((await h.call("inrcy_reschedule_agent_publication",[ACCOUNT,ACTION,VERSION,LATER])).outcome,"publication_started");
});

test("revision replacement is one transaction and a failed parent write cannot leave jobs suspended", async () => {
  await h.seed();
  await h.db.exec(`create function fail_revision_fixture() returns trigger language plpgsql as $$ begin if new.payload->>'cause_fail'='true' then raise exception 'fixture parent write rejected'; end if; return new; end $$;
    create trigger fail_revision_fixture before update on public.inr_agent_actions for each row execute function fail_revision_fixture();`);
  await assert.rejects(h.call("inrcy_save_publication_revision",[ACCOUNT,ACTION,VERSION,JSON.stringify({cause_fail:true,selectedChannels:["facebook"]}),["facebook"],false,null,false,null,false]),/fixture parent write rejected/);
  assert.equal((await h.row("inr_agent_scheduled_actions",JOB)).status,"scheduled");
  assert.equal((await h.row()).status,"scheduled");
  await h.db.exec("drop trigger fail_revision_fixture on public.inr_agent_actions; drop function fail_revision_fixture()");
});

test("actual dispatch dates win over stale parent dates in revisions and revalidation", async () => {
  await h.seed({childDate:LATER});
  const result=await h.call("inrcy_save_publication_revision",[ACCOUNT,ACTION,VERSION,JSON.stringify({selectedChannels:["facebook"],image:"Image B"}),["facebook"],false,null,false,null,false]);
  assert.equal(result.outcome,"saved");
  assert.equal(result.action.status,"pending_validation");
  assert.equal(new Date(result.action.scheduled_for).toISOString(),LATER);
  const plan=resolveInrAgentPublicationRevisionPlan({payload:result.action.payload,scheduledFor:EARLIER,channels:["facebook"],now:Date.parse("2099-12-19T12:00:00Z")});
  assert.equal(plan.valid,true); assert.equal(plan.scheduledFor,LATER);
  assert.equal((await h.row("inr_agent_scheduled_actions",JOB)).status,"cancelled");
});

test("an expired unselected channel does not block the selected future channel", () => {
  const payload={selectedChannels:["facebook"],publicationRevisionReview:{required:true,scheduleSelections:[{channel:"facebook",scheduledAt:LATER},{channel:"instagram",scheduledAt:EARLIER}]}};
  const action={payload,scheduledFor:EARLIER};
  assert.equal(getInrAgentPublicationRevisionScheduleState(action,Date.parse("2099-12-19T12:00:00Z")),"ready");
  assert.equal(getInrAgentPublicationRevisionScheduleState(action,Date.parse("2100-01-01T00:00:00Z")),"needs_reschedule");
});

test("explicitly interrupted legacy revisions recover to review, never back to scheduled dispatch", async () => {
  await h.seed();
  await h.db.query("update public.inr_agent_scheduled_actions set status='cancelled',channels=array[]::text[],payload=payload||$1::jsonb where id=$2",[JSON.stringify({retiredForPublicationRevision:true,publicationChannelSelectionRowChannels:["facebook"]}),JOB]);
  assert.equal((await h.call("inrcy_recover_publication_revisions",[100,true])).recovered,1);
  assert.equal((await h.row()).status,"scheduled","dry run must not write");
  assert.equal((await h.call("inrcy_recover_publication_revisions",[100,false])).recovered,1);
  assert.equal((await h.row()).status,"pending_validation");
  assert.equal((await h.row("inr_agent_scheduled_actions",JOB)).status,"cancelled");
});

test("ordinary deliberate channel pauses and completed dispatches are never recovered", async () => {
  for (const marker of [{publicationChannelSelectionPaused:true},{retiredForPublicationRevision:true}]) {
    await h.seed();
    await h.db.query("update public.inr_agent_scheduled_actions set status='cancelled',payload=payload||$1::jsonb,attempt_count=$2 where id=$3",[JSON.stringify({...marker,publicationChannelSelectionRowChannels:["facebook"]}),marker.retiredForPublicationRevision?1:0,JOB]);
    assert.equal((await h.call("inrcy_recover_publication_revisions",[100,false])).recovered,0);
  }
});

test("schedule RPCs remain unavailable to public application roles", async () => {
  const result=await h.db.query<{allowed:boolean}>("select has_function_privilege('authenticated','public.inrcy_save_publication_revision(uuid,uuid,timestamptz,jsonb,text[],boolean,text,boolean,jsonb,boolean)','EXECUTE') as allowed");
  assert.equal(result.rows[0].allowed,false);
});

test("historical retired jobs cannot reopen a later ordinary channel pause", async () => {
  await h.seed();
  await h.db.query("update public.inr_agent_scheduled_actions set status='cancelled',channels=array[]::text[],payload=payload||$1::jsonb where id=$2",[JSON.stringify({retiredForPublicationRevision:true,publicationChannelSelectionRowChannels:["facebook"]}),JOB]);
  await h.db.query("update public.inr_agent_actions set updated_at='2026-01-02T00:00:00Z' where id=$1",[ACTION]);
  assert.equal((await h.call("inrcy_recover_publication_revisions",[100,false])).recovered,0);
  assert.equal((await h.row()).status,"scheduled");
  // Even a recent retired row cannot supersede a deliberate pause of another row.
  await h.db.query("update public.inr_agent_scheduled_actions set updated_at='2026-01-03T00:00:00Z' where id=$1",[JOB]);
  await h.db.query("insert into public.inr_agent_scheduled_actions(id,user_id,status,scheduled_at,updated_at,channels,payload) values($1,$2,'cancelled',$3,$4,array[]::text[],$5)",[
    "44444444-4444-4444-8444-444444444444",ACCOUNT,LATER,VERSION,JSON.stringify({sourceActionId:ACTION,publicationChannelSelectionPaused:true,publicationChannelSelectionRowChannels:["instagram"]})]);
  assert.equal((await h.call("inrcy_recover_publication_revisions",[100,false])).recovered,0);
});

test("linked date edits cannot detach their publication source", async () => {
  await h.seed();
  const result=await h.call("inrcy_patch_scheduled_publication",[ACCOUNT,JOB,VERSION,JSON.stringify({scheduled_at:LATER,payload:{publishPayload:{image:"Image B"}}})]);
  assert.equal(result.outcome,"invalid_request");
  assert.equal(new Date((await h.row("inr_agent_scheduled_actions",JOB)).scheduled_at).toISOString(),EARLIER);
});

test("linked date edits reject conflicting source references and empty active channels", async () => {
  for (const patch of [
    { payload: { sourceActionId: "44444444-4444-4444-8444-444444444444" } },
    { payload: { sourceActionId: ACTION, publishPayload: { inrAgentActionId: "44444444-4444-4444-8444-444444444444" } } },
    { payload: {} },
    { channels: [] },
  ]) {
    await h.seed();
    const result=await h.call("inrcy_patch_scheduled_publication",[ACCOUNT,JOB,VERSION,JSON.stringify({scheduled_at:LATER,...patch})]);
    assert.equal(result.outcome,"invalid_request");
    assert.equal(new Date((await h.row()).scheduled_for).toISOString(),EARLIER);
    const child=await h.row("inr_agent_scheduled_actions",JOB);
    assert.equal(child.status,"scheduled"); assert.deepEqual(child.channels,["facebook"]);
    assert.equal(new Date(child.scheduled_at).toISOString(),EARLIER);
  }
});
