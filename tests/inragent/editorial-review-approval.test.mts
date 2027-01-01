import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";

type Row = Record<string, unknown>;
const actionId = "00000000-0000-4000-8000-000000000003";
const account = "account";
const version = "2026-01-03T08:00:00Z";
const future = "2099-01-01T10:00:00Z";
const video = { kind: "video", storagePath: "users/account/video.mp4", bucket: "inrcy-pro-media" };
const channels = ["site_web", "facebook"];
const posts = { site_web: { content: "Article" }, facebook: { content: "Post" } };
const plan = { state: "ready", mediaChoice: "video8s", manualReview: true };
const draft = { editorialPlan: plan, postByChannel: posts, mediaModeByChannel: { site_web: "video", facebook: "video" },
  videoByChannel: { site_web: video }, video, mediaReadinessByChannel: { facebook: { ready: true } } };
const complete = { ...draft, videoByChannel: { site_web: video, facebook: video } };

function harness() {
  const action: Row = { id: actionId, user_id: account, updated_at: version, status: "pending_validation",
    automation_key: "publish", action_type: "publication", target_tool: "booster", summary: "Fallback",
    validation_required: true, execution_policy: "manual_validation", scheduled_for: future,
    target_channels: channels, payload: draft, metadata: { editorialPlan: true, editorialState: "ready" } };
  const first: Row = { id: "first", status: "scheduled", channels: ["site_web"], updated_at: version,
    payload: { sourceActionId: actionId, publishPayload: { post: posts.site_web, video } } };
  const rows = [first];
  const writes: string[] = [];
  const load = runtimeModules({
    "next/server": { NextResponse: Response },
    "@/lib/observability/withApi": { withApi: (handler: unknown) => handler },
    "@/lib/observability/sentry": {}, "@/lib/metaChannelRolloutServer": {}, "@/lib/inrAgentAdminPublishServer": {},
    "@/lib/premiumSocialAccess": { hasSnapchatAccess: () => false },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAccountId: () => "premium" },
    "@/lib/inrAgentRequest": { resolveInrAgentActionRequest: async (request: Request) =>
      ({ userId: account, authUserId: "owner", isCron: true, body: await request.json() }) },
    "@/app/api/booster/publish-now/publishNow.foundations": {},
    "@/lib/inrAgentSchedulePreflight": { scheduledPublicationPreflight: () => null },
    "@/lib/inrAgentScheduleService": { scheduleValidatedInrAgentAction: () => {
      writes.push("schedule"); return { status: 200, body: { scheduled: true } };
    } },
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      from(table: string) {
        const predicates: Row = {};
        let fields = "";
        return {
          select(value: string) { fields = value; return this; },
          eq(key: string, value: unknown) { predicates[key] = value; return this; },
          or(value: string) { assert.ok(value.includes(actionId)); return this; },
          order() { return this; },
          maybeSingle() {
            assert.equal(predicates.user_id, account);
            if (table === "inr_agent_scheduled_actions") { assert.equal(predicates.id, first.id); return { data: first }; }
            assert.equal(table, "inr_agent_actions"); assert.equal(predicates.id, actionId);
            if (fields.includes("editorial_manually_prepared_at:metadata->>editorialManuallyPreparedAt")) {
              return { data: { ...action, editorial_manually_prepared_at: (action.metadata as Row).editorialManuallyPreparedAt } };
            }
            assert.match(fields, /metadata/);
            return { data: action };
          },
          then(resolve: (result: unknown) => void) {
            assert.equal(table, "inr_agent_scheduled_actions"); assert.equal(predicates.user_id, account);
            resolve({ data: rows, count: rows.length });
          },
        };
      },
      rpc(name: string) { assert.equal(name, "inrcy_set_agent_publication_channels"); writes.push("selection"); return { data: { outcome: "saved" } }; },
    } },
  });
  const route = load<typeof import("../../app/api/agent/actions/schedule/route.ts")>("app/api/agent/actions/schedule/route.ts");
  const { saveAgentPublicationChannels } = load<typeof import("../../lib/inrAgentPublicationChannelSelectionServer.ts")>("lib/inrAgentPublicationChannelSelectionServer.ts");
  return { action, rows, writes,
    schedule: (body: Row = { confirmExistingPlan: true }) => route.POST(new Request("http://isolated.test/agent/actions/schedule", {
      method: "POST", body: JSON.stringify({ actionId, ...body }),
    })),
    select: (requested = channels, fromSchedule = false, confirmPending = false) => saveAgentPublicationChannels({
      userId: account, actorAuthUserId: "owner", expectedUpdatedAt: version, channels: requested, confirmPending,
      ...(fromSchedule ? { scheduledActionId: "first" } : { actionId }),
    }),
  };
}

async function incomplete(response: Response, expected = ["facebook"]) {
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.code, "INR_AGENT_EDITORIAL_INCOMPLETE");
  assert.deepEqual(body.channels, expected);
}

test("manual review requires each selected channel's own files and text before scheduling", async () => {
  const h = harness();
  await incomplete(await h.schedule({ confirmExistingPlan: true, scheduleSelections: [{ channel: "site_web", scheduledAt: future }] }));
  await incomplete(await h.schedule({ scheduledAt: future, payload: complete }));
  h.action.payload = { ...complete, postByChannel: { site_web: posts.site_web } };
  await incomplete(await h.schedule());
  h.action.payload = { ...complete, videoByChannel: { site_web: video, facebook: { ...video, storagePath: "users/other/private.mp4" } } };
  await incomplete(await h.schedule());
  assert.equal((await h.schedule({ executionSource: "automatic" })).status, 403);
  assert.deepEqual(h.writes, []);
  h.action.payload = draft;
  assert.equal((await h.schedule({ scheduleSelections: [{ channel: "site_web", scheduledAt: future }] })).status, 200);
  h.action.payload = { ...draft, publicationChannelSelection: { version: 1, excludedChannels: ["facebook"] } };
  assert.equal((await h.schedule()).status, 200);
  h.action.payload = complete;
  assert.equal((await h.schedule()).status, 200);
  assert.deepEqual(h.writes, ["schedule", "schedule", "schedule"]);
});

test("a failed preparation cannot skip review, and its server marker survives subsequent edits", async () => {
  const h = harness();
  h.action.status = "failed";
  h.action.payload = { ...complete, editorialPlan: { state: "queued" } };
  await incomplete(await h.schedule({ scheduledAt: future }), channels);
  await incomplete(await h.schedule(), channels);
  h.action.status = "pending_validation";
  h.action.metadata = { editorialPlan: true, editorialManuallyPreparedAt: version };
  h.action.payload = { ...draft, editorialPlan: { state: "ready", mediaChoice: "video8s" } };
  await incomplete(await h.schedule());
  assert.deepEqual(h.writes, []);
  h.action.metadata = { editorialPlan: true };
  assert.equal((await h.schedule()).status, 200);
});

test("re-enabling an omitted or paused variant rechecks its source and scheduled content from either editor", async () => {
  const h = harness();
  h.action.status = "scheduled";
  await incomplete(await h.select());
  await incomplete(await h.select(channels, true));
  h.action.payload = { ...draft, editorialPlan: { state: "ready", mediaChoice: "video8s" } };
  h.action.metadata = { editorialPlan: true, editorialManuallyPreparedAt: version };
  await incomplete(await h.select(channels, true));
  const paused = { id: "paused", status: "cancelled", channels: [], payload: {
    publicationChannelSelectionPaused: true, publicationChannelSelectionRowChannels: ["facebook"],
    publishPayload: { ...complete, videoByChannel: { facebook: null } },
  } };
  h.rows.push(paused);
  h.action.payload = complete;
  await incomplete(await h.select(channels, true));
  h.rows[1] = { ...paused, payload: { ...paused.payload, publishPayload: { post: posts.facebook, video } } };
  await incomplete(await h.select());
  assert.deepEqual(h.writes, []);
  assert.equal((await h.select(["site_web"])).status, 200);
  assert.equal((await h.select([])).status, 200);
  h.rows[1] = { ...paused, payload: { ...paused.payload, publishPayload: complete } };
  assert.equal((await h.select(channels, true)).status, 200);
  h.rows.pop();
  assert.equal((await h.select()).status, 200);
  assert.deepEqual(h.writes, ["selection", "selection", "selection", "selection"]);
});

test("a recovered carousel needs its full set and a media-only Story can be re-enabled without a caption", async () => {
  const h = harness();
  const images = [1, 2, 3].map(index => ({ type: "image/jpeg", bucket: "booster", storagePath: `account/${index}.jpg` }));
  h.action.payload = { ...draft, editorialPlan: { ...plan, mediaChoice: "carousel3" }, postByChannel: { site_web: posts.site_web },
    mediaModeByChannel: { site_web: "images", facebook: "images" }, imagesByChannel: { site_web: images.slice(0, 1), facebook: images },
    facebookPublicationSettings: { placement: "story" } };
  await incomplete(await h.schedule(), ["site_web"]);
  h.action.payload = { ...h.action.payload as Row, imagesByChannel: { site_web: images, facebook: images } };
  assert.equal((await h.schedule()).status, 200);
  h.action.status = "scheduled";
  assert.equal((await h.select()).status, 200);
});

test("editing a recovered draft remains possible while approval of a held incomplete channel is refused", async () => {
  const h = harness();
  h.action.payload = { ...draft, publicationChannelSelection: { version: 1, unvalidatedChannels: ["facebook"] } };
  assert.equal((await h.select()).status, 200);
  await incomplete(await h.select(channels, false, true));
  assert.deepEqual(h.writes, ["selection"]);
});
