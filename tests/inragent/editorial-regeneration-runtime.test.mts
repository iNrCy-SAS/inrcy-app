import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
import { editorialPlanImageCount, editorialPlanNeedsMedia } from "../../lib/inrAgentEditorialManualReview.ts";
import { inrAgentVisualSubject } from "../../lib/inrAgentVisualBrief.ts";
import { getPublicationMaxImageCountForChannel } from "../../lib/mediaRules.ts";

type Row = Record<string, unknown>;
const channels = ["site_web", "facebook", "instagram", "gmb", "x", "linkedin", "threads", "tiktok", "pinterest", "bluesky"];
const account = "account";
const id = "00000000-0000-4000-8000-000000000001";
const initialVersion = "2026-03-03T10:00:00Z";
const subject = "Pose de parquet en chêne massif";

function harness(options: { manual?: boolean; plan?: Row; patch?: Row; alreadyScheduled?: boolean; conflict?: boolean } = {}) {
  const plan = { state: options.manual ? "ready" : "queued", manualReview: options.manual === true,
    mediaKind: "image", mediaChoice: "singleImage", focus: { subject }, ...options.plan };
  let row: Row = {
    id, user_id: account, automation_key: "publish", action_type: "publication", target_tool: "booster",
    scheduled_for: "2099-12-01T10:00:00Z", updated_at: initialVersion, target_channels: channels, image_assets: [],
    status: options.manual ? "pending_validation" : "failed", validation_required: true, execution_policy: "manual_validation",
    summary: "Contenu prévu le 1 décembre 2099.", payload: { editorialPlan: plan }, ...options.patch,
  };
  let conflict = options.conflict;
  const media: Row[] = [], library: Row[] = [], writer: Row[] = [], writes: Row[] = [];
  const previews = new Map<string, Row>();
  const db = {
    from(table: string) {
      const filters: Row = {};
      return {
        select() { return this; },
        eq(key: string, value: unknown) { filters[key] = value; return this; },
        is(key: string, value: unknown) { return this.eq(key, value); },
        or(query: string) { assert.ok(query.includes(id)); return this; },
        limit() {
          assert.equal(table, "inr_agent_scheduled_actions"); assert.equal(filters.user_id, account);
          return { data: options.alreadyScheduled ? [{ id: "job" }] : [] };
        },
        maybeSingle() {
          assert.equal(table, "inr_agent_actions"); assert.deepEqual(filters, { id, user_id: account });
          return { data: structuredClone(row) };
        },
        in(field: string, ids: string[]) {
          assert.equal(table, "pro_media_library"); assert.equal(field, "id"); assert.equal(filters.user_id, account);
          return { data: library.filter(item => ids.includes(String(item.id))) };
        },
      };
    },
    rpc(name: string, args: Row) {
      assert.equal(name, "inrcy_save_publication_revision");
      assert.equal(args.p_user_id, account); assert.equal(args.p_action_id, id);
      assert.equal(args.p_expected_updated_at, row.updated_at);
      if (conflict) { conflict = false; return { data: { outcome: "stale" } }; }
      writes.push(args);
      row = { ...row, updated_at: "revision-" + writes.length, payload: args.p_payload,
        ...(args.p_has_images ? { image_assets: args.p_image_assets } : {}) };
      return { data: { outcome: "saved", action: row } };
    },
  };
  const load = runtimeModules({
    "next/server": { NextResponse: Response },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: account, authUserId: "actor", supabase: db }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/rateLimit": { enforceRateLimit: async () => null },
    "@/lib/aiUsageQuota": { isAdminUserForAi: async () => false, computeBoosterAiCredits: () => 1,
      reserveAiCredits: async () => ({ reservation: {} }), commitAiCredits: async () => {}, rollbackAiCredits: async () => {} },
    "@/lib/boosterGenerationContext": { getBoosterGenerationContext: async () => ({ profile: {}, business: {}, recentPublications: [] }) },
    "@/lib/boosterCtaDefaultsServer": { loadBoosterCtaDefaults: async () => ({ channelCtas: {} }) },
    "@/lib/boosterPublishGeneration": { generateSharedBoosterPosts: async (args: Row) => {
      writer.push(args);
      return { versions: Object.fromEntries(channels.map(channel => [channel, {
        title: "Parquet", content: "Comment préparer les lames avant la pose sur " + channel,
      }])) };
    } },
    "@/lib/inrAgentMediaPreferencesServer": { loadInrAgentStudioMediaPreferences: async () => null },
    "@/lib/inrAgentMediaGeneration": { generateInrAgentMedia: async (args: Row) => {
      media.push(args);
      const video = args.kind === "video";
      const item = { id: "00000000-0000-4000-8000-" + String(media.length).padStart(12, "0"),
        user_id: account, source: "ai_media_generation", is_active: true, upload_status: "uploaded", original_deleted_at: null,
        bucket_name: "inrcy-pro-media", storage_path: "users/account/ai-generated/" + args.kind + "/2026/12/" + media.length + (video ? ".mp4" : ".jpg"),
        media_type: args.kind, duration_seconds: video ? 8 : null, size_bytes: 4096, mime_type: video ? "video/mp4" : "image/jpeg" };
      library.push(item);
      return { item, kind: args.kind };
    } },
    "./inrAssistantActionPreview.ts": {
      assistantActionFingerprint: (scope: unknown) => JSON.stringify(scope),
      createAssistantActionPreview: (preview: Row) => { previews.set("valid.receipt", preview); return { token: "valid.receipt" }; },
      verifyAssistantActionPreview: (token: string) => previews.get(token),
    },
  });
  const { POST } = load<{ POST(req: Request): Promise<Response> }>("app/api/agent/actions/regenerate-channel/route.ts");
  return {
    media, writer, writes, library, payload: () => row.payload as Row,
    edit(patch: Row) { row = { ...row, updated_at: "concurrent", ...patch }; },
    post(kind: string, extra: Row = {}) {
      return POST(new Request("https://example.invalid/api/agent/actions/regenerate-channel", {
        method: "POST", body: JSON.stringify({ actionId: id, channel: "facebook", scope: "publication", kind,
          expectedUpdatedAt: row.updated_at, ...extra }),
      }));
    },
  };
}

test("a blank ten-channel publication regenerates copy from its focus, then media from the actual saved text", async () => {
  for (const manual of [false, true]) {
    const h = harness({ manual });
    assert.equal((await h.post("content")).status, 200);
    assert.deepEqual(h.writer[0].channels, channels);
    assert.ok(String(h.writer[0].idea).includes(subject));
    assert.doesNotMatch(String(h.writer[0].idea), /2099/);
    assert.equal((await h.post("media")).status, 200);
    assert.equal(h.media.length, 2);
    for (const call of h.media) {
      assert.equal(call.enginePolicyVersion, 2);
      assert.match(inrAgentVisualSubject(String(call.idea), (call.visualContext as Row).focus), /préparer les lames/);
    }
    const images = h.payload().imagesByChannel as Record<string, Row[]>;
    const posts = h.payload().postByChannel as Record<string, Row>;
    for (const channel of channels) {
      assert.equal(images[channel].length, 1);
      assert.ok(String(posts[channel].content).includes(channel));
    }
  }
});

test("empty carousels keep their planned count, local caps and shared formats before and after manual restoration", async () => {
  for (const manual of [false, true]) {
    const h = harness({ manual, plan: { mediaChoice: "carousel5" } });
    assert.equal((await h.post("media")).status, 200);
    assert.equal(h.media.length, 10);
    const images = h.payload().imagesByChannel as Record<string, Row[]>;
    for (const channel of channels) assert.equal(images[channel].length, getPublicationMaxImageCountForChannel(channel));
    assert.equal(images.facebook[0].id, images.instagram[0].id);
    assert.notEqual(images.facebook[0].id, images.tiktok[0].id);
    assert.equal(inrAgentVisualSubject(String(h.media[0].idea), (h.media[0].visualContext as Row).focus), subject);
  }
  assert.equal(editorialPlanImageCount({ imageCount: 3 }), 3);
  assert.equal(editorialPlanImageCount({ imageCount: 5, mediaChoice: "singleImage" }), 1);
  assert.equal(editorialPlanImageCount({ mediaChoice: "video8s" }), 0);
});

test("a manually reopened video slot retains its 8-second plan until a genuine replacement exists", async () => {
  const h = harness({ manual: true, plan: { mediaChoice: "video8s" } });
  assert.equal((await h.post("media")).status, 200);
  assert.equal(h.media.length, 1); assert.equal(h.media[0].kind, "video");
  assert.equal(h.media[0].videoDurationSeconds, 8); assert.equal(h.media[0].allowImageFallback, false);
  assert.equal(editorialPlanNeedsMedia({ status: "pending_validation", payload: h.payload() }, true), false);
  assert.deepEqual(Object.keys(h.payload().videoByChannel as Row).sort(), [...channels].sort());
});

test("media receipts recover paid files on the latest text revision, preserving the concurrent caption without regenerating", async () => {
  for (const manual of [false, true]) {
    const h = harness({ manual, conflict: true });
    const conflict = await h.post("media"); assert.equal(conflict.status, 409);
    const { recoveryToken } = await conflict.json(); assert.ok(recoveryToken);
    const count = h.media.length;
    h.edit({ payload: { ...h.payload(), postByChannel: { facebook: { content: "Nouveau texte" } } } });
    assert.equal((await h.post("recover_media", { recoveryToken, expectedUpdatedAt: initialVersion })).status, 409);
    assert.equal((await h.post("recover_media", { recoveryToken })).status, 200);
    assert.equal((h.payload().postByChannel as Record<string, Row>).facebook.content, "Nouveau texte");
    assert.equal((await h.post("recover_media", { recoveryToken })).status, 409);
    assert.equal(h.media.length, count); assert.equal(h.writes.length, 1);
  }
});

test("recovery never overwrites newer media, starts a new generation or reopens a dispatch", async () => {
  const h = harness({ conflict: true });
  const { recoveryToken } = await (await h.post("media")).json();
  const count = h.media.length;
  const original = h.payload();
  h.edit({ payload: { ...original, imagesByChannel: { facebook: [{ kind: "image", storagePath: "users/account/new.jpg" }] } } });
  assert.equal((await h.post("recover_media", { recoveryToken })).status, 409);
  h.edit({ payload: original, status: "completed", completed_at: initialVersion });
  assert.equal((await h.post("recover_media", { recoveryToken })).status, 409);
  assert.equal(h.media.length, count); assert.equal(h.writes.length, 0);
  for (const options of [{ alreadyScheduled: true }, { patch: { validated_at: initialVersion } }, { patch: { refused_at: initialVersion } }]) {
    const busy = harness(options);
    for (const kind of ["content", "media"]) assert.equal((await busy.post(kind)).status, 409);
    assert.equal(busy.writer.length + busy.media.length + busy.writes.length, 0);
  }
});
