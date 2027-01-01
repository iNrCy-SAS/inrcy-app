import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { runtimeModules } from "./runtime-module-loader.mts";
import { canReviewCorrectedEditorialPreparation } from "../../lib/inrAgentEditorialManualReview.ts";
import { publicationReviewStates } from "../../lib/inrAgentPublicationReview.ts";
import type { InrAgentAction } from "../../lib/inrAgentActions.ts";

type Row = Record<string, unknown>;
const id = "00000000-0000-4000-8000-000000000003";
const account = "account";
const version = "2026-01-03T08:00:00Z";
const future = "2099-01-01T10:00:00Z";
const texts = { site_web: { content: "Premier texte", editedByUser: true }, facebook: { content: "Second texte", editedByUser: true } };
const video = { kind: "video", storagePath: "users/account/video.mp4", bucket: "inrcy-pro-media" };
const payload = {
  editorialPlan: { state: "queued", mediaKind: "video", mediaChoice: "video8s", scheduledFor: future },
  postByChannel: texts, mediaType: "image", mediaReadinessByChannel: { site_web: { ready: true } },
  lastManualEdit: { editType: "publish_channel_text", editedAt: version },
};
const corrected = { ...payload, mediaModeByChannel: { site_web: "video", facebook: "video" },
  videoByChannel: { site_web: video, facebook: video } };
const metadata = { editorialPlan: true, editorialState: "failed", editorialLastErrorCode: "AI_MEDIA_VIDEO_INSTRUCTION_TOO_COMPLEX",
  editorialLastErrorAt: "2026-01-02T08:00:00Z", editorialMediaGeneration: { mediaChoice: "video8s", secret: "private" } };
const original = { id, user_id: account, automation_key: "publish", action_type: "publication", target_tool: "booster",
  status: "failed", updated_at: version, last_error: null, scheduled_for: future, validated_at: null, completed_at: null,
  refused_at: null, validation_required: true, execution_policy: "manual_validation",
  target_channels: ["site_web", "facebook"], payload: corrected, metadata };
const source = readFileSync(new URL("../../app/api/agent/actions/route.ts", import.meta.url), "utf8");
const stubs: Row = {};
for (const node of ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true).statements) {
  if (ts.isImportDeclaration(node)) stubs[(node.moduleSpecifier as ts.StringLiteral).text] = {};
}
for (const pure of ["./restoreEditorialPreparation", "./actionPublishDraft.foundations", "@/lib/inrAgentActions",
  "@/lib/inrAgentActionId", "@/lib/inrAgentPublicationRefusalServer", "@/lib/inrAgentPublicationRevisionServer",
  "@/lib/inrAgentPublicationRevision", "@/lib/inrAgentPublicationChannelSelection", "@/lib/inrAgentThreadsPublication",
  "@/lib/mediaRules", "@/lib/premiumSocialTypes", "@/lib/inrAgentMediaFormats", "@/lib/inrAgentPublicationPlacement"]) delete stubs[pure];

function harness(overrides: Row = {}, options: { basic?: boolean; disconnected?: boolean; job?: boolean; race?: boolean } = {}) {
  let row: Row = { ...original, ...overrides };
  const writes: Row[] = [], generations: Row[] = [], reads: string[] = [];
  const db = {
    from(table: string) {
      reads.push(table);
      let patch: Row | null = null;
      const filters: Row = {};
      return {
        select() { return this; },
        update(value: Row) { patch = value; return this; },
        eq(key: string, value: unknown) { filters[key] = value; return this; },
        is(key: string, value: unknown) { return this.eq(key, value); },
        gt(key: string, value: string) { assert.equal(key, "scheduled_for"); assert.ok(Date.parse(value) < Date.parse(future)); return this; },
        contains(key: string, value: Row) { assert.equal(key, "metadata"); assert.deepEqual(value, { editorialPlan: true, editorialState: "failed" }); return this; },
        or(query: string) { assert.ok(query.includes(id)); return this; },
        limit() {
          assert.equal(table, "inr_agent_scheduled_actions"); assert.equal(filters.user_id, account);
          return { data: options.job ? [{ id: "job" }] : [] };
        },
        maybeSingle() {
          assert.equal(table, "inr_agent_actions");
          assert.equal(filters.user_id, account);
          assert.equal(filters.id, id);
          if (patch) {
            assert.deepEqual(filters, { id, user_id: account, updated_at: row.updated_at, status: "failed", validation_required: true,
              execution_policy: "manual_validation", validated_at: null, refused_at: null, completed_at: null, scheduled_for: future });
            if (options.race) return { data: null };
            writes.push(patch); row = { ...row, ...patch };
          }
          return { data: row };
        },
      };
    },
    rpc(name: string, args: Row) {
      assert.equal(name, "inrcy_save_publication_revision");
      assert.equal(args.p_user_id, account); assert.equal(args.p_expected_updated_at, version);
      row = { ...row, payload: args.p_payload, updated_at: "revision-two" };
      return { data: { outcome: "saved", action: row } };
    },
  };
  const load = runtimeModules({ ...stubs,
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/requireUser": { requireUser: async () => ({ authUserId: "owner", activeUserId: account }) },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAuthUser: async () => options.basic ? "basic" : "premium",
      premiumRequiredApiResponse: () => Response.json({}, { status: 403 }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/inrAgentMediaPreview": { refreshImageAssetUrls: async (assets: unknown) => assets,
      refreshPublishPayloadMediaUrls: async (value: unknown) => value, refreshPublishMediaUrl: async (value: unknown) => value },
    "@/app/api/booster/connected-channels/route": { GET: async () => Response.json({ channels: {
      ...Object.fromEntries((row.target_channels as string[]).map(key => [key, true])), facebook: !options.disconnected,
    } }) },
    "@/lib/rateLimit": { enforceRateLimit: async () => null },
    "@/lib/aiUsageQuota": { isAdminUserForAi: async () => false },
    "@/lib/boosterGenerationContext": {}, "@/lib/boosterCtaDefaultsServer": {}, "@/lib/boosterPublishGeneration": {},
    "@/lib/inrAgentEditorialPlanning": { INR_AGENT_IMAGES_PER_PUBLICATION: 3 },
    "@/lib/inrAgentMediaPreferencesServer": { loadInrAgentStudioMediaPreferences: async () => ({}) },
    "@/lib/inrAgentMediaGeneration": { generateInrAgentMedia: async (args: Row) => {
      generations.push(args);
      return { item: { id: String(args.outputFormat), media_type: "video", duration_seconds: 8,
        bucket_name: video.bucket, storage_path: video.storagePath } };
    } },
  });
  return { writes, generations, reads,
    restore: async (expectedUpdatedAt: string = version, allowIncompleteReview = false) => {
      const { PATCH } = load<{ PATCH: (request: Request) => Promise<Response> }>("app/api/agent/actions/route.ts");
      const response = await PATCH(new Request("https://fixture.invalid/api/agent/actions", { method: "PATCH",
        body: JSON.stringify({ editType: "restore_failed_editorial_publication", actionId: id, expectedUpdatedAt,
          allowIncompleteReview, payload: { forged: true }, status: "validated" }) }));
      return { status: response.status, ...await response.json() as { action?: InrAgentAction; channels?: string[] } };
    },
    regenerate: async () => {
      const { POST } = load<{ POST: (request: Request) => Promise<Response> }>("app/api/agent/actions/regenerate-channel/route.ts");
      return POST(new Request("https://fixture.invalid/api/agent/actions/regenerate-channel", { method: "POST",
        body: JSON.stringify({ actionId: id, channel: "site_web", scope: "publication", kind: "media", expectedUpdatedAt: version }) }));
    },
  };
}

test("Basic cannot restore an editorial failure", async () => {
  const h = harness({}, { basic: true });
  assert.equal((await h.restore()).status, 403);
  assert.deepEqual(h.reads, []);
});

test("the ten-channel text-only revision returns to manual review without generating, losing the date or approving", async () => {
  const targets = ["site_web", "gmb", "inr_search", "facebook", "instagram", "threads", "bluesky", "linkedin", "tiktok", "pinterest"];
  const posts = Object.fromEntries(targets.map(key => [key, { content: "Contenu pour " + key }]));
  const draft = { editorialPlan: { state: "queued", mediaChoice: "singleImage", mediaKind: "image", imageCount: 1, scheduledFor: future },
    postByChannel: posts, lastManualEdit: { editType: "regenerate_publish_global_content", editedAt: version },
    editorialPreparation: { state: "failed" } };
  const h = harness({ target_channels: targets, payload: draft, metadata: { ...metadata, editorialAttempts: 4,
    editorialLastErrorCode: "INR_AGENT_AI_MEDIA_RETRY_EXHAUSTED", adminAutomaticPublishManualReview: true } });
  const result = await h.restore(version, true);
  assert.equal(result.status, 200);
  const action = result.action;
  assert.ok(action);
  assert.equal(action.status, "pending_validation");
  assert.equal(action.scheduledFor, future);
  assert.equal(action.executionPolicy, "manual_validation");
  assert.equal(action.validationRequired, true);
  assert.equal(action.validatedAt, null);
  assert.equal(action.lastError, null);
  assert.deepEqual(action.targetChannels, targets);
  assert.deepEqual(action.payload.postByChannel, posts);
  assert.deepEqual(action.payload.editorialPlan, { ...draft.editorialPlan, state: "ready", manualReview: true });
  assert.deepEqual(publicationReviewStates(action), ["pending"]);
  assert.equal(canReviewCorrectedEditorialPreparation(action, Date.now()), false);
  assert.doesNotMatch(JSON.stringify(action), /private|forged|failed|RETRY_EXHAUSTED/);
  assert.equal((await h.restore(version, true)).status, 409);
  assert.equal(h.writes.length, 1);
  assert.equal((h.writes[0].metadata as Row).editorialNextRetryAt, null);
  assert.equal((h.writes[0].metadata as Row).adminAutomaticPublishManualReview, true);
  assert.equal(h.generations.length, 0);
});

test("a request to edit missing content cannot reopen another revision, a foreign file or an existing job", async () => {
  for (const change of [
    { payload: { ...payload, lastManualEdit: null } },
    { payload: { ...corrected, videoByChannel: { site_web: { ...video, storagePath: "users/other/id.mp4" } } } },
    { metadata: { ...metadata, editorialNextRetryAt: future } }, { metadata: { ...metadata, editorialGeneratedAt: version } },
    { metadata: { ...metadata, adminAutomaticPublish: { enabled: true } } },
    { status: "scheduled" }, { validated_at: version }, { completed_at: version }, { refused_at: version },
    { scheduled_for: version }, { execution_policy: "automatic_after_settings" }, { validation_required: false },
  ]) {
    const h = harness({ payload, ...change });
    assert.equal((await h.restore(version, true)).status, 409);
    assert.deepEqual(h.writes, []);
  }
  for (const option of [{ job: true }, { race: true }, { disconnected: true }]) {
    const h = harness({ payload }, option);
    assert.equal((await h.restore(version, true)).status, "disconnected" in option ? 403 : 409);
    assert.deepEqual(h.writes, []);
  }
  const stale = harness({ payload });
  assert.equal((await stale.restore("old-version", true)).status, 409);
  assert.deepEqual(stale.writes, []);
});

test("a future manually repaired failure returns to review, preserving the original date, both texts and manual approval", async () => {
  const h = harness();
  const { action, status } = await h.restore();
  assert.equal(status, 200); assert.ok(action);
  assert.equal(action.status, "pending_validation");
  assert.equal(action.validationRequired, true); assert.equal(action.executionPolicy, "manual_validation");
  assert.equal(action.scheduledFor, future);
  assert.equal(action.lastError, null);
  assert.deepEqual(action.payload.postByChannel, texts);
  assert.deepEqual(action.payload.videoByChannel, corrected.videoByChannel);
  assert.deepEqual(action.payload.editorialPlan, { ...payload.editorialPlan, state: "ready" });
  assert.deepEqual(publicationReviewStates(action), ["pending"]);
  assert.equal(canReviewCorrectedEditorialPreparation(action, Date.now()), false);
  assert.doesNotMatch(JSON.stringify(action), /private|forged|AI_MEDIA_/);
  assert.equal(h.writes.length, 1);
  assert.equal((h.writes[0].metadata as Row).editorialState, "ready");
  assert.equal((h.writes[0].metadata as Row).editorialLastErrorCode, null);
  assert.deepEqual(h.generations, []);
  assert.equal((await h.restore()).status, 409);
});

test("the API refuses partial, stale, unauthorized, running or already-dispatched revisions without writing", async () => {
  for (const change of [{ payload }, { payload: { ...corrected, postByChannel: { site_web: texts.site_web } } },
    { payload: { ...corrected, lastManualEdit: null } }, { payload: { ...corrected, videoByChannel: { site_web: video } } },
    { payload: { ...corrected, videoByChannel: { site_web: video, facebook: { ...video, storagePath: "users/other/private.mp4" } } } },
    { metadata: { ...metadata, editorialState: "retry" } }, { metadata: { ...metadata, editorialLastErrorAt: future } },
    { status: "executing" }, { validated_at: version }, { completed_at: version }, { refused_at: version },
    { scheduled_for: version }, { execution_policy: "automatic_after_settings" }, { validation_required: false }]) {
    const h = harness(change);
    assert.equal((await h.restore()).status, 409);
    assert.deepEqual(h.writes, []); assert.deepEqual(h.generations, []);
  }
  for (const option of [{ job: true }, { race: true }, { disconnected: true }]) {
    const h = harness({}, option);
    assert.equal((await h.restore()).status, "disconnected" in option ? 403 : 409);
    assert.deepEqual(h.writes, []);
  }
});

test("an explicit video8s regeneration ignores a stale image hint, preserves texts and still requires a separate review request", async () => {
  const h = harness({ payload });
  assert.deepEqual((await h.restore()).channels, ["site_web", "facebook"]);
  assert.equal(h.generations.length, 0);
  const response = await h.regenerate();
  assert.equal(response.status, 200);
  const { action } = await response.json() as { action: InrAgentAction };
  assert.ok(h.generations.length);
  for (const request of h.generations) {
    assert.equal(request.kind, "video"); assert.equal(request.videoDurationSeconds, 8); assert.equal(request.allowImageFallback, false);
  }
  assert.equal(action.status, "failed");
  assert.ok(canReviewCorrectedEditorialPreparation(action, Date.now()));
  assert.equal(h.writes.length, 0);
  assert.equal((await h.restore()).status, 409);
  const restored = await h.restore("revision-two");
  assert.equal(restored.status, 200);
  assert.equal(restored.action?.status, "pending_validation");
  const posts = restored.action?.payload.postByChannel as Record<string, Row>;
  for (const [channel, originalPost] of Object.entries(texts)) assert.equal(posts[channel].content, originalPost.content);
});
