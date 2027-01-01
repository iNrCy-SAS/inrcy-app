import { createHash } from "node:crypto";
import { canonicalScheduleBatchBody } from "../../lib/publicationScheduleBatchProof.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { isApiRouteAllowedForEdition, isDashboardDestinationAllowedForEdition } from "../../lib/dashboardEdition.ts";
import { isManualBoosterPublicationSchedule } from "../../lib/standardAgentPolicy.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

type Row = Record<string, unknown>;
const accountId = "account-a";
const revision = "2026-11-04T09:00:00.000Z";
const scheduledAt = "2099-11-05T14:00:00.000Z";
const mediaRevisionRules = runtimeModules({ "@/lib/supabaseAdmin": { supabaseAdmin: {} } })<typeof import("../../lib/scheduledPublicationMediaRevision.ts")>("lib/scheduledPublicationMediaRevision.ts");
function manual(patch: Row = {}): Row {
  return { id: "manual", user_id: accountId, automation_key: "publish", action_type: "publication", target_tool: "booster", source: "manual",
    status: "scheduled", attempt_count: 0, executed_at: null, scheduled_at: scheduledAt, updated_at: revision, title: "Publication manuelle", channels: ["facebook"],
    payload: { kind: "manual_publish_schedule", publishPayload: { source: "booster_scheduled", channels: ["facebook"], postByChannel: { facebook: { content: "Texte initial" } }, mediaModeByChannel: { facebook: "none" } } }, ...patch };
}

function harness(initialRows: Row[], edition = "basic", conflict = false, freeze?: () => Promise<Row | null>) {
  const rows = structuredClone(initialRows);
  const queries: Array<{ operation: string; filters: Row; patch: Row }> = [];
  const published: Row[] = [];
  const revisions: Array<{ accountId: string; payload: unknown; channels: string[] }> = [];
  let discardedRevisions = 0;
  const snapshots: Row[] = [], discardedSnapshots: string[] = [];
  const cta = { reads: 0, unavailable: false };
  const snapchat = { reads: 0 };
  const mediaCheck = {
    workspaces: [] as string[],
    sources: [snapshotSource("image")] as Row[],
    failed: false,
    strict: true,
  };
  const load = runtimeModules({
    "./mediaPipelineLegacyCutoverPolicy.ts": { isLegacyMediaTransportCutoverEnabled: () => mediaCheck.strict },
    "next/server": { NextResponse: Response },
    "@/lib/requireUser": { requireUser: async () => ({ authUserId: "actor-distinct-from-account", activeUserId: accountId, errorResponse: null }) },
    "@/lib/premiumSocialAccess": { async hasSnapchatAccess() {
      snapchat.reads++;
      throw new Error("private permissions diagnostic");
    } },
    "@/lib/boosterCtaDefaultsServer": { async loadBoosterCtaDefaults({ userId }: { userId: string }) {
      assert.equal(userId, accountId);
      cta.reads++;
      if (cta.unavailable) throw new Error("private diagnostic");
      return { phone: "", siteWebUrl: "https://example.test", preferredWebsiteUrl: "https://example.test" };
    } },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAuthUser: async (id: string) => { assert.equal(id, "actor-distinct-from-account"); return edition; }, premiumRequiredApiResponse: () => Response.json({ error: "premium_required" }, { status: 403 }) },
    "@/lib/inrAgentActions": { INR_AGENT_ACTION_TYPES: ["publication", "campaign", "custom"], INR_AGENT_TARGET_TOOLS: ["booster", "mails", "agent"] },
    "@/lib/inrAgentPublicationChannelSelectionServer": { saveAgentPublicationChannels: () => { throw new Error("agent_selection_must_remain_unreachable_in_basic"); } },
    "@/lib/inrAssistantActionPreview": { scheduledPublicationFingerprint: () => "fingerprint" },
    "@/lib/inrAgentPublicationSoundtrack": { isInrAgentPublicationSoundtrackLocked: () => false, readInrAgentPublicationSoundtrack: () => ({}) },
    "@/lib/scheduledPublicationMediaRevision": { ...mediaRevisionRules, createScheduledPublicationMediaRevision: async (params: { payload: unknown; accountId: string; channels: string[] }) => {
      assert.equal(params.accountId, accountId); revisions.push(params);
      const payload = params.payload as Row;
      return { workspaceId: "revision-B", payload: { ...payload, scheduledMediaRevisionRequested: false, mediaWorkspaceId: "revision-B", publishPayload: { ...payload.publishPayload as Row, mediaWorkspaceId: "revision-B" } }, discard: async () => { discardedRevisions += 1; } };
    } },
    "@/lib/boosterSoundtracks": runtimeModules()<typeof import("../../lib/boosterSoundtracks.ts")>("lib/boosterSoundtracks.ts"),
    "@/lib/inrAgentScheduledPayload": { compactInrAgentScheduledPayload: (value: unknown) => value, hasUnauthorizedScheduledStorageReference: () => false },
    "@/lib/storageContentUrl": { buildAbsoluteStorageContentUrl: () => "https://fixture.invalid/media" },
    "@/lib/scheduledPublicationDedupe": { findSimilarScheduledPublication: async (args: Row) => { assert.equal(args.userId, accountId); return { duplicate: false }; } },
    "@/lib/scheduledCampaignDedupe": { findSimilarScheduledCampaign: () => { throw new Error("campaign_must_remain_unreachable_in_basic"); } },
    "@/lib/scheduledPublicationMediaSnapshot": { ...runtimeModules({ "@/lib/supabaseAdmin": { supabaseAdmin: {} } })<typeof import("../../lib/scheduledPublicationMediaSnapshot.ts")>("lib/scheduledPublicationMediaSnapshot.ts"), snapshotScheduledPublicationWorkspace: async (params: Row) => { snapshots.push(params); if (freeze) return freeze(); throw new Error("fixture_has_no_media"); } },
    "@/lib/mediaWorkspaceConsumption": { syncPublicationWorkspaceContext: async (params: { accountId: string; workspaceId: string }) => { assert.equal(params.accountId, accountId); assert.ok(params.workspaceId === "revision-B" || params.workspaceId.startsWith("snapshot-")); return true; } },
    "@/app/api/agent/actions/execute/route": { POST: () => { throw new Error("basic_must_never_execute_ai_action"); } },
    "@/app/api/booster/publish-now/route": { POST: async (request: Request) => { published.push(await request.json() as Row); return Response.json({ ok: true, publicationId: "publication-manual", status: "done", results: { facebook: { ok: true } } }); } },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from(table: string) {
      if (table === "publication_workspace_media") {
        const scope: Row = {};
        return {
          select(fields: string) { assert.match(fields, /pro_media_library!inner/); return this; },
          eq(key: string, value: string) { scope[key] = value; return this; },
          then(resolve: (result: unknown) => unknown) {
            assert.equal(scope["pro_media_library.user_id"], accountId);
            assert.match(String(scope.workspace_id), /^(snapshot-|revision-)/);
            mediaCheck.workspaces.push(String(scope.workspace_id));
            return Promise.resolve(resolve(mediaCheck.failed ? { error: { code: "read_failed" } }
              : { data: mediaCheck.sources, error: null }));
          },
        };
      }
      if (table === "publication_workspaces") {
        const scope: Row = {};
        const cleanup = { delete() { return this; }, eq(k: string, v: unknown) { scope[k] = v; return this; }, then(resolve: (v: { error: null }) => unknown) { assert.equal(scope.account_id, accountId); assert.match(String(scope.client_workspace_key), /:attempt:/); discardedSnapshots.push(String(scope.id)); return Promise.resolve(resolve({ error: null })); } }; return cleanup;
      }
      assert.equal(table, "inr_agent_scheduled_actions");
      let operation = "read", patch: Row = {}, single = false;
      const filters: Row = {};
      const result = () => {
        queries.push({ operation, filters: { ...filters }, patch });
        if (operation !== "insert") assert.equal(filters.user_id, accountId, "every access is scoped to active account, never merely actor");
        else assert.equal(patch.user_id, accountId);
        const found = rows.filter(row => Object.entries(filters).every(([key, value]) => Array.isArray(value) ? value.includes(row[key]) : row[key] === value));
        if (operation === "insert") { if (patch.id && rows.some(r => r.id === patch.id)) return { data: null, error: { code: "23505" } }; const row = { attempt_count: 0, executed_at: null, ...patch, id: patch.id || "new-manual", updated_at: revision, created_at: revision }; rows.push(row); return { data: row, error: null }; }
        if (operation === "update") {
          if (conflict) return { data: null, error: null };
          found.forEach(row => Object.assign(row, patch));
        }
        return { data: single ? found[0] || null : found, error: null };
      };
      const query = {
        select() { return this; }, eq(key: string, value: unknown) { filters[key] = value; return this; }, is(key: string, value: unknown) { filters[key] = value; return this; },
        in(key: string, value: unknown) { filters[key] = value; return this; }, gte() { return this; }, lte() { return this; }, gt() { return this; }, order() { return this; }, limit() { return this; }, range() { return this; },
        insert(value: Row) { operation = "insert"; patch = value; return this; }, update(value: Row) { operation = "update"; patch = value; return this; },
        async maybeSingle() { single = true; return result(); }, async single() { single = true; return result(); }, then(resolve: (value: ReturnType<typeof result>) => unknown) { return Promise.resolve(resolve(result())); },
      };
      return query;
    } } },
  });
  return {
    rows, queries, published, revisions, snapshots, discardedSnapshots, mediaCheck, cta, snapchat, get discardedRevisions() { return discardedRevisions; },
    collection: load<typeof import("../../app/api/agent/scheduled-actions/route.ts")>("app/api/agent/scheduled-actions/route.ts"),
    detail: load<typeof import("../../app/api/agent/scheduled-actions/[id]/route.ts")>("app/api/agent/scheduled-actions/[id]/route.ts"),
    execution: load<typeof import("../../app/api/agent/scheduled-actions/[id]/execute/route.ts")>("app/api/agent/scheduled-actions/[id]/execute/route.ts"),
  };
}
const context = (id = "manual") => ({ params: Promise.resolve({ id }) });
const request = (method = "GET", body?: unknown, suffix = "", version = revision) => new Request(`https://fixture.invalid/api/agent/scheduled-actions${suffix}`, { method, headers: { "Content-Type": "application/json", ...(method !== "GET" ? { "If-Match": version } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

test("Basic allows only manual planning surfaces, while other editions preserve automation access", () => {
  for (const path of ["/dashboard/agent", "/dashboard/agent/publications"]) assert.equal(isDashboardDestinationAllowedForEdition(path, "basic"), true);
  for (const path of ["/dashboard/agent/publications/settings", "/dashboard/agent/campaigns", "/dashboard/agent/stats"]) assert.equal(isDashboardDestinationAllowedForEdition(path, "basic"), false);
  for (const path of ["/api/agent/scheduled-actions", "/api/agent/scheduled-actions/manual", "/api/agent/scheduled-actions/manual/execute"]) assert.equal(isApiRouteAllowedForEdition(path, undefined, "basic"), true);
  for (const path of ["/api/agent/settings", "/api/agent/actions", "/api/agent/actions/prepare", "/api/agent/actions/regenerate-channel"]) {
    assert.equal(isApiRouteAllowedForEdition(path, undefined, "basic"), false);
    assert.equal(isApiRouteAllowedForEdition(path, undefined, "premium"), true);
  }
  assert.equal(isDashboardDestinationAllowedForEdition("/dashboard/agent/publications/settings", "standard"), true);
});

test("manual classification rejects every agent provenance marker and leaves manually scheduled Booster AI drafts available", () => {
  assert.equal(isManualBoosterPublicationSchedule(manual()), true);
  assert.equal(isManualBoosterPublicationSchedule(manual({ payload: { kind: "manual_publish_schedule", publishPayload: { source: "booster_scheduled", creationMode: "ai" } } })), true);
  for (const payload of [
    { sourceActionId: "agent" }, { inrAgentActionId: "agent" }, { agentActionId: "agent" }, { editorialPlan: {} },
    { origin: { source: "inr_agent" } }, { origin: { agentActionId: "agent" } }, { origin: "inr_agent" },
    ...["sourceActionId", "inrAgentActionId", "agentActionId"].map(key => ({ publishPayload: { [key]: "agent" } })),
    { publishPayload: { source: "inr_agent" } }, { publishPayload: { origin: { agentActionId: "agent" } } },
  ]) {
    const base = manual().payload as Row;
    assert.equal(isManualBoosterPublicationSchedule(manual({ payload: { ...base, ...payload, publishPayload: { ...base.publishPayload as Row, ...payload.publishPayload as Row } } })), false, JSON.stringify(payload));
  }
  for (const patch of [{ source: "automatic" }, { target_tool: "mails" }, { action_type: "campaign" }, { automation_key: "grow" }]) assert.equal(isManualBoosterPublicationSchedule(manual(patch)), false);
});

test("Basic reads only its manual Booster rows, never agent schedules or another account", async () => {
  const h = harness([manual(), manual({ id: "automatic", source: "automatic" }), manual({ id: "foreign", user_id: "other" })]);
  const response = await h.collection.GET(request());
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).scheduledActions.map((row: Row) => row.id), ["manual"]);
  assert.equal((await h.detail.GET(request(), context("automatic"))).status, 403);
  assert.equal((await h.detail.GET(request(), context("foreign"))).status, 404);
});

test("planning checks only active destinations, shares CTA reads per request and never modifies a saved schedule", async () => {
  const payload = {
    publicationChannelSelection: { version: 1, excludedChannels: ["instagram"] },
    publishPayload: {
      channels: ["facebook", "instagram", "x", "pinterest", "linkedin"],
      postByChannel: { x: { content: "界".repeat(141) }, pinterest: { title: "t".repeat(101), content: "p".repeat(801) } },
      clientPreflightFailuresByChannel: {
        instagram: { code: "agent_image_format_requires_generation", retryable: false },
        linkedin: { code: "workspace_image_source_unavailable", retryable: false },
        facebook: { code: "workspace_image_preparation_failed", retryable: true, error: "private diagnostic" },
      },
    },
  };
  const rows = [
    manual({ id: "one", channels: ["instagram", "facebook", "x"], payload }),
    manual({ id: "two", channels: ["linkedin", "pinterest"], payload }),
    manual({ id: "three", channels: ["instagram"], payload: { publishPayload: payload.publishPayload } }),
    manual({ id: "done", status: "done", channels: ["x"], payload }),
  ];
  const h = harness(rows, "premium");
  const response = await h.collection.GET(request());
  assert.equal(response.status, 200);
  const { scheduledActions } = await response.json();
  assert.deepEqual(scheduledActions.map((action: Row) => action.planningWarnings), [
    [{ channel: "facebook", reason: "image_retry" }, { channel: "x", reason: "post", length: 282, limit: 280 }],
    [{ channel: "linkedin", reason: "image_unavailable" }, { channel: "pinterest", reason: "title", length: 101, limit: 100 },
      { channel: "pinterest", reason: "description", length: 801, limit: 800 }],
    [{ channel: "instagram", reason: "image_format" }],
    undefined,
  ]);
  assert.equal(h.cta.reads, 1);
  h.cta.unavailable = true;
  const degraded = await h.collection.GET(request());
  assert.equal(degraded.status, 200);
  const after = await degraded.json();
  assert.deepEqual(after.scheduledActions[0].planningWarnings, [
    { channel: "facebook", reason: "image_retry" }, { channel: "x", reason: "check_unavailable" },
  ]);
  assert.equal(h.cta.reads, 2, "one fresh lookup per request, including a failed lookup");
  assert.deepEqual(h.rows, rows);
  assert.ok(h.queries.every(query => query.operation === "read"));
  const imagesOnly = harness([rows[2], rows[3]], "premium");
  await imagesOnly.collection.GET(request());
  assert.equal(imagesOnly.cta.reads, 0);
  assert.equal(imagesOnly.snapchat.reads, 0);
});

test("legacy schedules keep their stored copy and surface the exact Instagram and TikTok issues on read, creation and date edits", async () => {
  const channels = ["instagram", "tiktok"];
  const payload = { kind: "manual_publish_schedule", publishPayload: {
    channels, source: "booster_scheduled", post: { content: "q".repeat(2201) },
    postByChannel: { instagram: { content: "" }, tiktok: { title: "t".repeat(91), content: "" } },
  } };
  const rows = [manual({ channels, payload }), manual({ id: "story", channels: ["instagram"], payload: {
    ...payload, publishPayload: { ...payload.publishPayload, instagramPublicationSettings: { placement: "story" } },
  } })];
  const h = harness(rows, "premium");
  const issues = [
    { channel: "instagram", field: "caption", length: 2201, limit: 2200 },
    { channel: "tiktok", field: "title", length: 91, limit: 90 },
    { channel: "tiktok", field: "caption", length: 2294, limit: 2200 },
  ];
  const list = await (await h.collection.GET(request())).json();
  assert.deepEqual(list.scheduledActions.map((row: Row) => row.planningWarnings), [
    issues.map(({ field, ...issue }) => ({ ...issue, reason: field })), undefined,
  ]);
  assert.equal(h.cta.reads, 1);
  for (const response of [
    await h.collection.POST(request("POST", { source: "manual", automationKey: "publish", actionType: "publication", targetTool: "booster", scheduledAt, channels, payload })),
    await h.detail.PATCH(request("PATCH", { scheduledAt }), context()),
  ]) {
    assert.equal(response.status, 400);
    const data = await response.json();
    assert.equal(data.scheduleRejectedBeforeMutation, true);
    assert.deepEqual(data.issues, issues);
    assert.doesNotMatch(JSON.stringify(data), /qqqq|tttt/);
  }
  h.cta.unavailable = true;
  const degraded = await (await h.collection.GET(request())).json();
  assert.deepEqual(degraded.scheduledActions.map((row: Row) => row.planningWarnings), [
    channels.map(channel => ({ channel, reason: "check_unavailable" })), undefined,
  ]);
  assert.ok(h.queries.every(query => query.operation === "read"));
  assert.deepEqual(h.rows, rows);
  assert.deepEqual(h.snapshots, []);
});

test("a failed Snapchat entitlement check never blocks the planning or other channel warnings", async () => {
  const h = harness(["one", "two"].map(id => manual({ id, channels: ["snapchat", "instagram"],
    payload: { publishPayload: { clientPreflightFailuresByChannel: {
      snapchat: { retryable: false }, instagram: { retryable: false },
    } } },
  })), "premium");
  const response = await h.collection.GET(request());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(h.snapchat.reads, 1);
  assert.equal(body.scheduledActions.length, 2);
  for (const action of body.scheduledActions) {
    assert.deepEqual(action.planningWarnings, [{ channel: "instagram", reason: "image_unavailable" }]);
  }
  assert.doesNotMatch(JSON.stringify(body), /private permissions diagnostic/);
});

test("Basic creates an ordinary manual schedule but refuses automatic/campaign/forged agent rows before writing", async () => {
  for (const override of [{}, { source: "automatic" }, { actionType: "campaign", targetTool: "mails" }, { payload: { kind: "manual_publish_schedule", publishPayload: { source: "inr_agent" } } }]) {
    const h = harness([]);
    const body = { source: "manual", automationKey: "publish", actionType: "publication", targetTool: "booster", scheduledAt, channels: ["facebook"], payload: manual().payload, ...override };
    const response = await h.collection.POST(request("POST", body));
    assert.equal(response.status, Object.keys(override).length ? 403 : 200);
    assert.equal(h.queries.filter(query => query.operation === "insert").length, Object.keys(override).length ? 0 : 1);
  }
});

test("manual editing, media replacement, rescheduling and cancellation use a revision claim and preserve Booster source", async () => {
  for (const change of [{ title: "Titre corrigé" }, { scheduledAt: "2099-11-06T14:00:00Z" }, { payload: { ...manual().payload as Row, publishPayload: { ...(manual().payload as Row).publishPayload as Row, postByChannel: { facebook: { content: "Texte corrigé" } }, images: [{ id: "media-remplace" }] } } }]) {
    const h = harness([manual()]);
    const response = await h.detail.PATCH(request("PATCH", change), context());
    assert.equal(response.status, 200);
    const update = h.queries.find(query => query.operation === "update"); assert.ok(update);
    assert.equal(update.filters.source, "manual"); assert.equal(update.filters.status, "scheduled"); assert.equal(update.filters.updated_at, revision);
    assert.equal(isManualBoosterPublicationSchedule(h.rows[0]), true);
  }
  const h = harness([manual()]);
  assert.equal((await h.detail.DELETE(request("DELETE"), context())).status, 200);
  assert.equal(h.rows[0].status, "cancelled");
  assert.equal(h.queries.find(query => query.operation === "update")?.filters.updated_at, revision);
});

test("Basic cannot convert manual provenance, edit another account or mutate already dispatched publications", async () => {
  for (const row of [manual({ source: "automatic" }), manual({ status: "running" }), manual({ status: "done" }), manual({ user_id: "other" })]) {
    const h = harness([row]);
    const response = await h.detail.PATCH(request("PATCH", { title: "Intrusion" }), context());
    assert.ok([403, 404, 409].includes(response.status));
    assert.equal(h.queries.some(query => query.operation === "update"), false);
  }
  const h = harness([manual()]);
  assert.equal((await h.detail.PATCH(request("PATCH", { payload: { kind: "manual_publish_schedule", publishPayload: { source: "inr_agent", inrAgentActionId: "agent" } } }), context())).status, 403);
  assert.equal((await h.detail.PATCH(request("PATCH", { editType: "publish_channel_selection", channels: ["facebook"] }), context())).status, 403);
  const raced = harness([manual()], "basic", true);
  assert.equal((await raced.detail.PATCH(request("PATCH", { title: "Concurrent" }), context())).status, 409);
  assert.equal((await raced.detail.DELETE(request("DELETE"), context())).status, 409);
});

test("Basic publish-now claims only its unchanged manual row and dispatches through Booster, never agent AI", async () => {
  const h = harness([manual()]);
  const response = await h.execution.POST(request("POST", {}), context());
  assert.equal(response.status, 200);
  assert.equal(h.published.length, 1);
  assert.equal(h.published[0].source, "booster_scheduled");
  const claim = h.queries.find(query => query.operation === "update"); assert.ok(claim);
  assert.equal(claim.filters.source, "manual"); assert.equal(claim.filters.updated_at, revision);
  for (const row of [manual({ source: "automatic" }), manual({ user_id: "other" })]) {
    const blocked = harness([row]);
    assert.ok([403, 404].includes((await blocked.execution.POST(request("POST", {}), context())).status));
    assert.equal(blocked.published.length, 0); assert.equal(blocked.queries.some(query => query.operation === "update"), false);
  }
  const raced = harness([manual()], "basic", true);
  assert.equal((await raced.execution.POST(request("POST", {}), context())).status, 409);
  assert.equal(raced.published.length, 0);
});

test("an unchanged imminent schedule can be saved and launched manually; a newly past schedule date is refused", async () => {
  const imminent = new Date(Date.now() + 10_000).toISOString();
  const h = harness([manual({ scheduled_at: imminent })]);
  assert.equal((await h.detail.PATCH(request("PATCH", { scheduledAt: imminent, title: "Texte validé" }), context())).status, 200);
  assert.equal((await h.execution.POST(request("POST", {}, "", String(h.rows[0].updated_at)), context())).status, 200);
  assert.equal(h.published.length, 1);
  const changed = harness([manual()]);
  assert.equal((await changed.detail.PATCH(request("PATCH", { scheduledAt: new Date(Date.now() - 30_000).toISOString() }), context())).status, 400);
  assert.equal(changed.queries.some(query => query.operation === "update"), false);
});

test("splitting edited media across dates carries the exact second-channel replacement through POST's durable revision boundary", async () => {
  const load = runtimeModules({});
  const workflow = load<typeof import("../../app/dashboard/agent/_lib/agent.schedule.ts")>("app/dashboard/agent/_lib/agent.schedule.ts");
  const schedules = load<typeof import("../../lib/inrAgentScheduledActions.ts")>("lib/inrAgentScheduledActions.ts");
  const original = manual({ channels: ["facebook", "instagram"], payload: { kind: "manual_publish_schedule", mediaWorkspaceId: "snapshot-A", scheduledMediaSnapshot: true,
    publishPayload: { source: "booster_scheduled", mediaWorkspaceId: "snapshot-A", scheduledMediaSnapshot: true, channels: ["facebook", "instagram"],
      imagesByChannel: { facebook: [{ id: "A", url: "https://fixture.invalid/A.png" }], instagram: [{ id: "A", url: "https://fixture.invalid/A.png" }] }, mediaModeByChannel: { facebook: "images", instagram: "images" } } } });
  const prepared = workflow.scheduledActionToPreparedAction(schedules.rowToInrAgentScheduledAction(original)); assert.ok(prepared);
  const edited = workflow.updateScheduledEditPublishMedia(prepared, "instagram", { id: "B", url: "https://fixture.invalid/B.png", type: "image/png" }, 0, "replace");
  const secondDate = workflow.scheduledEditUpdateFromAction(edited, { channels: ["instagram"], scheduledAt: "2099-11-08T10:00:00Z" });
  assert.equal((secondDate.payload as Row).scheduledMediaRevisionRequested, true);
  const h = harness([]);
  const response = await h.collection.POST(request("POST", { ...secondDate, source: "manual", actionType: "publication", targetTool: "booster" }));
  assert.equal(response.status, 200);
  assert.equal(h.revisions.length, 1); assert.deepEqual(h.revisions[0].channels, ["instagram"]);
  const publish = (h.rows[0].payload as Row).publishPayload as Row;
  assert.equal(publish.mediaWorkspaceId, "revision-B");
  assert.equal((publish.imagesByChannel as Record<string, Array<{ id: string }>>).instagram[0].id, "B");
  assert.equal(Object.hasOwn(publish.imagesByChannel as object, "facebook"), false, "the extra date keeps its own channel selection");
  assert.equal(h.discardedRevisions, 0);
});

test("a media revision is discarded if a concurrent worker wins the schedule claim", async () => {
  const h = harness([manual()], "basic", true);
  const changed = { ...manual().payload as Row, publishPayload: { ...(manual().payload as Row).publishPayload as Row, imagesByChannel: { facebook: [{ id: "B", url: "https://fixture.invalid/B.png" }] } } };
  assert.equal((await h.detail.PATCH(request("PATCH", { payload: changed }), context())).status, 409);
  assert.equal(h.revisions.length, 1); assert.equal(h.discardedRevisions, 1); assert.equal((h.rows[0].payload as Row).mediaWorkspaceId, undefined);
});

test("every edition refuses stale or missing editor versions and never resurrects running or completed work", async () => {
  for (const edition of ["basic", "standard", "premium"]) {
    for (const status of ["running", "done"]) {
      const h = harness([manual({ status, attempt_count: 1, executed_at: status === "done" ? revision : null })], edition);
      assert.equal((await h.detail.PATCH(request("PATCH", { title: "Late edit" }), context())).status, 409);
      assert.equal((await h.detail.DELETE(request("DELETE"), context())).status, 409);
      assert.equal(h.rows[0].status, status);
      assert.equal(h.queries.some(q => q.operation === "update"), false);
    }
    const h = harness([manual()], edition);
    const unversioned = (method: string) => new Request("https://fixture.invalid/api/agent/scheduled-actions/manual", { method, headers: {"Content-Type":"application/json"}, ...(method === "DELETE" ? {} : { body: JSON.stringify({ title: "Stale" }) }) });
    assert.equal((await h.detail.PATCH(unversioned("PATCH"), context())).status, 409);
    assert.equal((await h.detail.DELETE(unversioned("DELETE"), context())).status, 409);
    assert.equal((await h.execution.POST(unversioned("POST"), context())).status, 409);
    assert.equal((await h.detail.PATCH(request("PATCH", { title: "Stale", expectedUpdatedAt: "old" }), context())).status, 409);
    assert.equal(h.published.length, 0);
    assert.equal(h.queries.some(q => q.operation === "update"), false);
    const raced = harness([manual()], edition, true);
    assert.equal((await raced.detail.PATCH(request("PATCH", { title: "Lost race" }), context())).status, 409);
    assert.equal((await raced.detail.DELETE(request("DELETE"), context())).status, 409);
    assert.equal((await raced.execution.POST(request("POST", {}), context())).status, 409);
    assert.equal(raced.published.length, 0);
  }
});

test("all editions use the visible revision when saving, cancelling and launching a manual publication", async () => {
  for (const edition of ["basic", "standard", "premium"]) {
    const h = harness([manual()], edition);
    assert.equal((await h.detail.PATCH(request("PATCH", { title: "Current revision" }), context())).status, 200);
    assert.equal(h.rows[0].title, "Current revision");
    const nextVersion = String(h.rows[0].updated_at);
    assert.equal((await h.execution.POST(request("POST", {}, "", nextVersion), context())).status, 200);
    assert.equal(h.published.length, 1);
    assert.equal(h.queries.find(q => q.operation === "update" && q.patch.status === "running")?.filters.updated_at, nextVersion);
    const pending = harness([manual()], edition);
    assert.equal((await pending.detail.DELETE(request("DELETE"), context())).status, 200);
    assert.equal(pending.rows[0].status, "cancelled");
  }
});

test("an intentional future reschedule clears reversible eligibility suspension without replacing the publication id", async () => {
  const row = manual(); row.payload = { ...row.payload as Row, scheduledEligibilityBlocked: true, scheduledEligibilityReason: "subscription_inactive", scheduledEligibilityBlockedAt: revision };
  const h = harness([row], "premium");
  assert.equal((await h.detail.PATCH(request("PATCH", { scheduledAt: "2099-12-01T10:00:00Z" }), context())).status, 200);
  assert.equal(h.rows[0].id, "manual");
  assert.equal((h.rows[0].payload as Row).scheduledEligibilityBlocked, undefined);
});

test("new schedules require a future date but an acknowledged creation can be replayed after its date", async () => {
  const body = { source: "manual", actionType: "publication", targetTool: "booster", channels: ["facebook"], payload: manual().payload, scheduledAt: "2020-01-01T10:00:00Z" };
  const h = harness([]);
  assert.equal((await h.collection.POST(request("POST", body))).status, 400);
  assert.equal(h.queries.some(q => q.operation === "insert"), false);
  const existing = manual({ id: "77777777-7777-4777-8777-777777777777", scheduled_at: body.scheduledAt });
  const replay = harness([existing]);
  const response = await replay.collection.POST(request("POST", { ...body, scheduleRequestId: "77777777-7777-4777-8777-777777777777" }));
  assert.equal(response.status, 200);
  assert.equal(replay.rows.length, 1);
});

test("an acknowledged PATCH can be replayed after its response is lost, while reusing its request id for other content conflicts", async () => {
  const h = harness([manual()], "premium");
  const body = { title: "Acknowledged revision", expectedUpdatedAt: revision, scheduleRequestId: "88888888-8888-4888-8888-888888888888" };
  assert.equal((await h.detail.PATCH(request("PATCH", body), context())).status, 200);
  const writes = h.queries.filter(q => q.operation === "update").length;
  const repeated = await h.detail.PATCH(request("PATCH", body), context());
  assert.equal(repeated.status, 200); assert.equal((await repeated.json()).idempotent, true);
  assert.equal(h.queries.filter(q => q.operation === "update").length, writes);
  assert.equal((await h.detail.PATCH(request("PATCH", { ...body, title: "Different mutation" }), context())).status, 409);
  assert.equal(h.rows[0].title, "Acknowledged revision");
});

test("an operation captured before switching accounts cannot read, save, cancel or launch work in the new active account", async () => {
  const h = harness([manual()], "premium");
  const scoped = (method: string, suffix = "", body?: unknown) => new Request("https://fixture.invalid/api/agent/scheduled-actions" + suffix, {
    method, headers: { "Content-Type": "application/json", "X-Inrcy-Expected-Account-Id": "previous-account", "If-Match": revision },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  for (const response of [await h.collection.GET(scoped("GET")),
    await h.collection.POST(scoped("POST", "", { scheduledAt, source: "manual", actionType: "publication", targetTool: "booster", payload: manual().payload })),
    await h.detail.GET(scoped("GET", "/manual"), context()), await h.detail.PATCH(scoped("PATCH", "/manual", { title: "Wrong account" }), context()),
    await h.detail.DELETE(scoped("DELETE", "/manual"), context()), await h.execution.POST(scoped("POST", "/manual/execute", {}), context())]) {
    assert.equal(response.status, 409); assert.equal((await response.json()).code, "ACTIVE_ACCOUNT_CHANGED");
  }
  assert.equal(h.queries.length, 0); assert.equal(h.published.length, 0);
});

function addBatchProof(body: Row, kind: "POST" | "PATCH", targetId: string) {
  const requestId = "99999999-9999-4999-8999-999999999999";
  body.scheduleRequestId = kind === "POST" ? targetId : requestId;
  const manifest = { version: 1, id: "88888888-8888-4888-8888-888888888888", accountId, actorUserId: "actor-distinct-from-account", scope: "fixture-batch", intentHash: "a".repeat(64), selectionSignature: "facebook:2099", groups: [{ key: "0", kind, targetId, requestId: body.scheduleRequestId, bodyHash: createHash("sha256").update(canonicalScheduleBatchBody(body)).digest("hex"), ...(kind === "PATCH" ? { expectedUpdatedAt: revision } : {}) }] };
  body.payload = { ...body.payload as Row, scheduledBatchManifest: manifest }; return body;
}
test("POST and PATCH store the exact final batch content proof and refuse an edited receipt on replay", async () => {
  const createdId = "77777777-7777-4777-8777-777777777777";
  const creating = harness([], "premium");
  const body = addBatchProof({ source: "manual", actionType: "publication", targetTool: "booster", title: "Confirmed batch", scheduledAt, channels: ["facebook"], payload: manual().payload }, "POST", createdId);
  assert.equal((await creating.collection.POST(request("POST", body))).status, 200);
  assert.equal(typeof ((creating.rows[0].payload as Row).scheduledBatchCommit as Row).contentHash, "string");
  assert.equal((await creating.collection.POST(request("POST", body))).status, 200);
  creating.rows[0].title = "Concurrent editor";
  assert.equal((await creating.collection.POST(request("POST", body))).status, 409);
  assert.equal(creating.rows.length, 1);
  const editing = harness([manual({ id: createdId })], "premium");
  const edit = addBatchProof({ title: "Confirmed edit", expectedUpdatedAt: revision, payload: manual().payload }, "PATCH", createdId);
  assert.equal((await editing.detail.PATCH(request("PATCH", edit), context(createdId))).status, 200);
  assert.equal((await editing.detail.PATCH(request("PATCH", edit), context(createdId))).status, 200);
  editing.rows[0].title = "Concurrent editor";
  assert.equal((await editing.detail.PATCH(request("PATCH", edit), context(createdId))).status, 409);
  assert.equal(editing.rows[0].title, "Concurrent editor");
});
test("a mismatched batch body is rejected before creation, while ordinary edits invalidate old batch envelopes", async () => {
  const id = "77777777-7777-4777-8777-777777777777";
  const h = harness([], "premium");
  const body = addBatchProof({ source: "manual", actionType: "publication", targetTool: "booster", title: "Original", scheduledAt, channels: ["facebook"], payload: manual().payload }, "POST", id);
  assert.equal((await h.collection.POST(request("POST", { ...body, title: "Changed after confirmation" }))).status, 409);
  assert.equal(h.rows.length, 0);
  assert.equal((await h.collection.POST(request("POST", body))).status, 200);
  const current = h.rows[0];
  assert.equal((await h.detail.PATCH(request("PATCH", { expectedUpdatedAt: current.updated_at, payload: { ...current.payload as Row, note: "ordinary editor" } }), context(id))).status, 200);
  assert.equal((h.rows[0].payload as Row).scheduledBatchManifest, undefined);
  assert.equal((h.rows[0].payload as Row).scheduledBatchCommit, undefined);
});


function snapshotSource(kind: "image" | "video", patch: Row = {}): Row {
  const id = "media-" + kind;
  return { media_id: id, pro_media_library: {
    id, user_id: accountId, media_type: kind, upload_status: "uploaded", storage_path: "users/account-a/" + id,
    processing_status: "pending", ...patch,
  } };
}

function workspaceSchedule(publish: Row, channels = ["facebook"]) {
  return { source: "manual", automationKey: "publish", actionType: "publication", targetTool: "booster", scheduledAt, channels,
    payload: { kind: "manual_publish_schedule", publishPayload: {
      source: "booster_scheduled", mediaWorkspaceId: "editable-source", mediaPipelineCutoverV1: true, channels, ...publish,
    } },
  };
}

test("Agent schedule groups reject permanent images and final text together before a write or media revision", async () => {
  const id = "77777777-7777-4777-8777-777777777777";
  const body = workspaceSchedule({
    postByChannel: {
      x: { content: "界".repeat(141) },
      pinterest: { title: "t".repeat(101), content: "p".repeat(800), hashtags: ["tag"] },
    },
    clientPreflightFailuresByChannel: {
      instagram: { code: "agent_image_format_requires_generation", retryable: false, error: "private diagnostic" },
      facebook: { code: "workspace_image_preparation_failed", retryable: true },
    },
  }, ["facebook", "instagram", "x", "pinterest"]);
  const payload = { ...body.payload, scheduledMediaRevisionRequested: true };
  const h = harness([manual({ id })], "premium");
  const requests = [
    () => h.detail.PATCH(request("PATCH", addBatchProof({ ...body, payload, expectedUpdatedAt: revision }, "PATCH", id)), context(id)),
    () => h.collection.POST(request("POST", addBatchProof({ ...body, payload }, "POST", "88888888-8888-4888-8888-888888888888"))),
  ];
  for (const submit of requests) {
    const response = await submit();
    assert.equal(response.status, 400);
    const result = await response.json();
    assert.equal(result.scheduleRejectedBeforeMutation, true);
    assert.equal(result.code, "INR_AGENT_SCHEDULE_IMAGE_FORMAT");
    assert.deepEqual(result.channels, ["instagram"]);
    assert.deepEqual(result.issues, [
      { channel: "x", field: "post", length: 282, limit: 280 },
      { channel: "pinterest", field: "title", length: 101, limit: 100 },
      { channel: "pinterest", field: "description", length: 806, limit: 800 },
    ]);
    assert.doesNotMatch(JSON.stringify(result), /private diagnostic|界|tttt|pppp/);
  }
  assert.equal(h.cta.reads, 2);
  assert.equal(h.queries.some(q => q.operation === "insert" || q.operation === "update"), false);
  assert.deepEqual(h.rows, [manual({ id })]);
  assert.deepEqual(h.revisions, []);
  assert.deepEqual(h.snapshots, []);
});

test("date and channel edits check the effective saved post, preserve cancellation and ignore deselected channels", async () => {
  const payload = { publishPayload: { channels: ["facebook", "x", "pinterest"], post: { content: "f".repeat(900) },
    postByChannel: { x: { content: "" } }, clientPreflightFailuresByChannel: {
      instagram: { code: "workspace_image_source_unavailable", retryable: false },
      facebook: { code: "workspace_image_preparation_failed", retryable: true },
    } } };
  const h = harness([manual({ channels: ["x"], payload })], "premium");
  for (const changes of [{ scheduledAt }, { channels: ["pinterest"] }, { channels: ["instagram"] }]) {
    const response = await h.detail.PATCH(request("PATCH", changes), context());
    assert.equal(response.status, 400);
    const result = await response.json();
    assert.equal(result.scheduleRejectedBeforeMutation, true);
    if (changes.channels?.[0] === "instagram") {
      assert.equal(result.code, "INR_AGENT_SCHEDULE_IMAGE_UNAVAILABLE");
      assert.deepEqual(result.channels, ["instagram"]);
    } else {
      assert.equal(result.code, "INR_AGENT_SCHEDULE_TEXT_TOO_LONG");
      assert.deepEqual(result.issues, changes.channels
        ? [{ channel: "pinterest", field: "description", length: 900, limit: 800 }]
        : [{ channel: "x", field: "post", length: 900, limit: 280 }]);
    }
  }
  assert.equal(h.queries.some(q => q.operation === "update"), false);
  assert.equal((await h.detail.PATCH(request("PATCH", { status: "cancelled" }), context())).status, 200);
  assert.equal(h.cta.reads, 3, "the inherited text is checked on X, Pinterest and Instagram, never on cancellation");
  const selected = harness([manual({ payload })], "premium");
  const accepted = await selected.detail.PATCH(request("PATCH", { channels: ["facebook", "x"], payload: {
    ...payload, publicationChannelSelection: { version: 1, excludedChannels: ["x"] },
  } }), context());
  assert.equal(accepted.status, 200);
  assert.equal(selected.cta.reads, 0);
});

test("CTA lookup failures are temporary and do not invalidate committed POST and PATCH receipts", async () => {
  const payload = { publishPayload: { channels: ["x"], postByChannel: { x: { content: "界".repeat(140) } } } };
  const h = harness([manual({ payload, channels: ["x"] })], "premium");
  const post = () => h.collection.POST(request("POST", {
    scheduleRequestId: "88888888-8888-4888-8888-888888888888", source: "manual", actionType: "publication",
    targetTool: "booster", channels: [], payload, scheduledAt,
  }));
  const patch = () => h.detail.PATCH(request("PATCH", {
    scheduleRequestId: "77777777-7777-4777-8777-777777777777", expectedUpdatedAt: revision, scheduledAt,
  }), context());
  h.cta.unavailable = true;
  for (const submit of [post, patch]) {
    const response = await submit();
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /private diagnostic/);
  }
  assert.equal(h.queries.some(q => q.operation === "insert" || q.operation === "update"), false);
  h.cta.unavailable = false;
  for (const submit of [post, patch]) assert.equal((await submit()).status, 200);
  h.cta.unavailable = true;
  for (const submit of [post, patch]) assert.equal((await (await submit()).json()).idempotent, true);
  assert.equal(h.cta.reads, 4);
  assert.equal(h.queries.filter(q => q.operation === "insert" || q.operation === "update").length, 2);
});

test("empty, unsupported or entirely excluded publication groups cannot become scheduled jobs", async () => {
  const h = harness([manual()], "premium");
  for (const fields of [
    { channels: [], payload: { publishPayload: { channels: [] } } },
    { channels: ["unsupported"], payload: manual().payload },
    { channels: ["x"], payload: { ...manual().payload as Row, publicationChannelSelection: { version: 1, excludedChannels: ["x"] } } },
    { channels: ["facebook"], payload: {} },
  ]) {
    const body = { source: "manual", actionType: "publication", targetTool: "booster", scheduledAt, ...fields };
    for (const response of [await h.collection.POST(request("POST", body)), await h.detail.PATCH(request("PATCH", body), context())]) {
      assert.equal(response.status, 400);
      const error = await response.json();
      assert.equal(error.code, "INR_AGENT_CHANNEL_REVIEW_REQUIRED");
      assert.equal(error.scheduleRejectedBeforeMutation, true);
    }
  }
  assert.equal(h.cta.reads, 0);
  assert.deepEqual(h.rows, [manual()]);
});

test("Booster verifies the private copy before writing a batch receipt or single action, keeping the request retryable", async () => {
  for (const batch of [false, true]) {
    let attempts = 0;
    const h = harness([], "premium", false, async () => ({ workspaceId: "snapshot-" + ++attempts, created: true }));
    const id = "77777777-7777-4777-8777-777777777777";
    const body = workspaceSchedule({ mediaModeByChannel: { facebook: "images" } });
    const submit = () => h.collection.POST(request("POST", batch ? addBatchProof(body, "POST", id) : { ...body, scheduleRequestId: id }));
    h.mediaCheck.sources = [];
    const refused = await submit();
    assert.equal(refused.status, 400);
    const failure = await refused.json();
    assert.equal(failure.code, "SCHEDULE_MEDIA_MISSING");
    assert.equal(failure.scheduleRejectedBeforeMutation, true);
    assert.match(failure.error, /Image manquante/);
    assert.deepEqual(h.mediaCheck.workspaces, ["snapshot-1"]);
    assert.deepEqual(h.discardedSnapshots, ["snapshot-1"]);
    assert.equal(h.queries.some(q => q.operation === "insert"), false);
    assert.equal(h.rows.length, 0);
    h.mediaCheck.sources = [snapshotSource("image")];
    assert.equal((await submit()).status, 200);
    assert.equal((h.rows[0].payload as Row).mediaWorkspaceId, "snapshot-2");
    assert.equal((await submit()).status, 200);
    assert.equal(h.rows.length, 1);
    assert.equal(attempts, 2);
    assert.equal(h.published.length, 0);
  }
});

test("Booster refuses missing, wrong-kind, foreign or unfinished original videos and allows pending adaptations", async () => {
  const h = harness([], "basic", false, async () => ({ workspaceId: "snapshot-video", created: true }));
  const body = workspaceSchedule({ mediaType: "video", video: { url: "https://fixture.invalid/fallback.mp4" } });
  for (const sources of [[], [snapshotSource("image")], [snapshotSource("video", { user_id: "other" })],
    [snapshotSource("video", { upload_status: "pending" })], [snapshotSource("video", { storage_path: " " })]]) {
    h.mediaCheck.sources = sources;
    const response = await h.collection.POST(request("POST", body));
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Vidéo manquante/);
  }
  h.mediaCheck.failed = true;
  assert.equal((await h.collection.POST(request("POST", body))).status, 503);
  assert.equal(h.rows.length, 0);
  h.mediaCheck.failed = false;
  h.mediaCheck.sources = [snapshotSource("video")];
  assert.equal((await h.collection.POST(request("POST", body))).status, 200);
  assert.equal(h.rows.length, 1);
});

test("Booster uses media modes for this date only and respects text, embedded images and legacy video transport", async () => {
  const h = harness([], "standard", false, async () => ({ workspaceId: "snapshot-fallback", created: true }));
  h.mediaCheck.sources = [];
  for (const publish of [
    { mediaType: "video", mediaModeByChannel: { facebook: "none", instagram: "video" } },
    { mediaType: "images", images: [{ dataUrl: "data:image/png;base64,AAAA" }] },
    { mediaType: "images", imagesByChannel: { facebook: [{ storagePath: "account-a/booster/file.png" }] } },
    { mediaType: "video", mediaPipelineCutoverV1: false, video: { publicUrl: "https://fixture.invalid/source.mp4" } },
  ]) assert.equal((await h.collection.POST(request("POST", workspaceSchedule(publish)))).status, 200);
  assert.deepEqual(h.mediaCheck.workspaces, []);
  const mixed = workspaceSchedule({
    mediaType: "video", mediaModeByChannel: { facebook: "images", instagram: "video" },
    imagesByChannel: { instagram: [{ url: "https://fixture.invalid/wrong.png" }], facebook: [{ url: "blob:local" }] },
  }, ["facebook", "instagram"]);
  h.mediaCheck.sources = [snapshotSource("video")];
  const refused = await h.collection.POST(request("POST", mixed));
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /Image manquante/);
  h.mediaCheck.sources.push(snapshotSource("image"));
  assert.equal((await h.collection.POST(request("POST", mixed))).status, 200);
});

test("a batch freezes its complete workspace before INSERT and publishes its proof atomically", async () => {
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); const started = new Promise<void>(resolve => { entered = resolve; });
  const h = harness([], "premium", false, async () => { entered(); await gate; return { workspaceId: "snapshot-final", created: true }; });
  const id = "77777777-7777-4777-8777-777777777777";
  const payload = { ...manual().payload as Row, publishPayload: { ...(manual().payload as Row).publishPayload as Row, mediaWorkspaceId: "original-workspace" } };
  const body = addBatchProof({ source: "manual", actionType: "publication", targetTool: "booster", scheduledAt, channels: ["facebook"], payload }, "POST", id);
  const saving = h.collection.POST(request("POST", body)); await started;
  assert.equal(h.rows.length, 0, "an interrupted snapshot cannot leave a permanently pending scheduled row");
  assert.equal(h.queries.some(q => q.operation === "insert"), false);
  release(); assert.equal((await saving).status, 200);
  assert.equal((h.rows[0].payload as Row).scheduledBatchPreparationPending, undefined);
  assert.equal(typeof ((h.rows[0].payload as Row).scheduledBatchCommit as Row).contentHash, "string");
  assert.equal((await h.collection.POST(request("POST", body))).status, 200);
  assert.equal(h.rows.length, 1); assert.equal(h.snapshots.length, 1); assert.equal(typeof h.snapshots[0].snapshotAttemptId, "string");
});

test("a missing required workspace snapshot cannot accept a mutable source and its same request remains retryable", async () => {
  let attempts = 0;
  const h = harness([], "premium", false, async () => ++attempts === 1 ? null : { workspaceId: "snapshot-final", created: true });
  const id = "77777777-7777-4777-8777-777777777777";
  const payload = { ...manual().payload as Row, publishPayload: { ...(manual().payload as Row).publishPayload as Row, mediaWorkspaceId: "required-source", mediaModeByChannel: { facebook: "images" } } };
  const body = addBatchProof({ source: "manual", actionType: "publication", targetTool: "booster", scheduledAt, channels: ["facebook"], payload }, "POST", id);
  assert.equal((await h.collection.POST(request("POST", body))).status, 503);
  assert.equal(h.rows.length, 0); assert.equal(h.discardedSnapshots.length, 0);
  assert.equal((await h.collection.POST(request("POST", body))).status, 200);
  assert.equal(h.rows.length, 1); assert.equal((h.rows[0].payload as Row).mediaWorkspaceId, "snapshot-final");
});

test("concurrent batch attempts keep one receipt and discard only the losing attempt's private snapshot", async () => {
  let release!: () => void, entered!: () => void, calls = 0;
  const gate = new Promise<void>(resolve => { release = resolve; }); const started = new Promise<void>(resolve => { entered = resolve; });
  const h = harness([], "premium", false, async () => { const n = ++calls; if (n === 2) entered(); await gate; return { workspaceId: "snapshot-" + n, created: true }; });
  const id = "77777777-7777-4777-8777-777777777777";
  const payload = { ...manual().payload as Row, publishPayload: { ...(manual().payload as Row).publishPayload as Row, mediaWorkspaceId: "original-workspace" } };
  const body = addBatchProof({ source: "manual", actionType: "publication", targetTool: "booster", scheduledAt, channels: ["facebook"], payload }, "POST", id);
  const first = h.collection.POST(request("POST", body)), second = h.collection.POST(request("POST", body)); await started;
  assert.equal(h.rows.length, 0); release(); const results = await Promise.all([first, second]);
  assert.deepEqual(results.map(r => r.status), [200, 200]); assert.equal(h.rows.length, 1);
  const winner = (h.rows[0].payload as Row).mediaWorkspaceId;
  assert.equal(h.discardedSnapshots.length, 1); assert.notEqual(h.discardedSnapshots[0], winner);
  assert.notEqual(h.snapshots[0].snapshotAttemptId, h.snapshots[1].snapshotAttemptId);
});

test("an explicit invalid date is marked rejected before any batch media or schedule write", async () => {
  const id = "77777777-7777-4777-8777-777777777777";
  const create = harness([], "premium", false, async () => { throw new Error("must_not_prepare_media"); });
  const body = addBatchProof({ source: "manual", actionType: "publication", targetTool: "booster", scheduledAt: "2020-01-01T10:00:00Z", channels: ["facebook"], payload: { ...manual().payload as Row, publishPayload: { ...(manual().payload as Row).publishPayload as Row, mediaWorkspaceId: "source" } } }, "POST", id);
  const refused = await create.collection.POST(request("POST", body));
  assert.equal(refused.status, 400); assert.equal((await refused.json()).scheduleRejectedBeforeMutation, true);
  assert.equal(create.rows.length, 0); assert.equal(create.snapshots.length, 0);
  const edit = harness([manual({ id })], "premium");
  const editBody = addBatchProof({ expectedUpdatedAt: revision, scheduledAt: "invalid-date", payload: manual().payload }, "PATCH", id);
  const denied = await edit.detail.PATCH(request("PATCH", editBody), context(id));
  assert.equal(denied.status, 400); assert.equal((await denied.json()).scheduleRejectedBeforeMutation, true);
  assert.equal(edit.queries.some(q => q.operation === "update"), false); assert.equal(edit.revisions.length, 0);
});
