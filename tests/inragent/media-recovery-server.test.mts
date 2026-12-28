import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { buildInrAgentMediaFormatPlan } from "../../lib/inrAgentMediaFormats.ts";
import type { InrAgentMediaRecoveryScope } from "../../lib/inrAgentMediaRecoveryServer.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const imagePlan = buildInrAgentMediaFormatPlan({ kind: "image", channels: ["facebook", "tiktok"] });
const videoPlan = buildInrAgentMediaFormatPlan({ kind: "video", channels: ["facebook", "tiktok"] });
const scope: InrAgentMediaRecoveryScope = {
  accountId: "account-a", actorUserId: "actor-b", actionId: "action-c", channel: "facebook",
  requestedScope: "publication", mediaKind: "image", expectedCount: 2, formatPlan: imagePlan, fallbackImagePlan: imagePlan,
};
const videoScope: InrAgentMediaRecoveryScope = { ...scope, mediaKind: "video", expectedCount: 1, formatPlan: videoPlan, videoDurationSeconds: 8 };
const media = (n: number, kind = "image") => ({
  id: `11111111-1111-4111-8111-11111111111${n}`, kind, title: "private title", url: "private preview", storagePath: "private source",
});
const series = { portrait: [media(2), media(1)], story: [media(4), media(3)] };
const row = ({ id, kind }: ReturnType<typeof media>) => ({
  id, user_id: scope.accountId, bucket_name: "inrcy-pro-media",
  storage_path: `users/${scope.accountId}/ai-generated/${kind}/2026/12/${id}.${kind === "image" ? "jpg" : "mp4"}`,
  source: "ai_media_generation", is_active: true, upload_status: "uploaded", original_deleted_at: null,
  media_type: kind, mime_type: kind === "image" ? "image/jpeg" : "video/mp4", size_bytes: 4096,
  original_file_name: null, title: "private library title", width: 1080, height: 1920, duration_seconds: kind === "image" ? null : 8,
});

function harness(t: TestContext) {
  const previous = process.env.INRCY_ASSISTANT_APPROVAL_SECRET;
  process.env.INRCY_ASSISTANT_APPROVAL_SECRET = "test-only-media-preview-signing-key".repeat(2);
  t.after(() => {
    if (previous == null) delete process.env.INRCY_ASSISTANT_APPROVAL_SECRET;
    else process.env.INRCY_ASSISTANT_APPROVAL_SECRET = previous;
  });
  const fixture = {
    rows: Object.values(series).flat().map(row).reverse() as Record<string, unknown>[],
    reads: [] as Record<string, unknown>[], error: false,
  };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      from(table: string) {
        assert.equal(table, "pro_media_library");
        const filters: Record<string, unknown> = {};
        fixture.reads.push(filters);
        return {
          select(fields: string) { assert.doesNotMatch(fields, /\*|media_metadata|signed_url/); return this; },
          eq(key: string, value: unknown) { filters[key] = value; return this; },
          is(key: string, value: unknown) { filters[key] = value; return this; },
          in(key: string, ids: string[]) {
            filters[key] = ids;
            return { data: fixture.rows, error: fixture.error ? { message: "private database error" } : null };
          },
        };
      },
    } },
  });
  const { createInrAgentMediaRecovery: create, readInrAgentMediaRecovery: read } =
    load<typeof import("../../lib/inrAgentMediaRecoveryServer.ts")>("lib/inrAgentMediaRecoveryServer.ts");
  return { fixture, create, read };
}

test("recovery tokens contain only media IDs per format and restore the exact sequence from an owned, active library", async t => {
  const { create, read, fixture } = harness(t);
  const token = create(scope, series);
  assert.ok(token);
  const decoded = Buffer.from(token.split(".")[0], "base64url").toString("utf8");
  assert.doesNotMatch(decoded, /private|storage|url|media_metadata/i);
  assert.deepEqual(JSON.parse(decoded).patch, { portrait: [media(2).id, media(1).id], story: [media(4).id, media(3).id] });
  const result = await read(scope, token);
  assert.deepEqual(result, { portrait: series.portrait.map(row), story: series.story.map(row) });
  assert.deepEqual(fixture.reads, [{
    user_id: scope.accountId, source: "ai_media_generation", bucket_name: "inrcy-pro-media", is_active: true,
    upload_status: "uploaded", original_deleted_at: null, media_type: "image", id: Object.values(series).flat().map(item => item.id),
  }]);
});

test("the complete scope, signature and 15 minute deadline are verified before any read", async t => {
  const { create, read, fixture } = harness(t);
  let now = Date.parse("2026-12-28T12:00:00Z");
  t.mock.method(Date, "now", () => now);
  const token = create(scope, series);
  assert.ok(token);
  for (const patch of [
    { accountId: "other" }, { actorUserId: "other" }, { actionId: "other" }, { channel: "tiktok" },
    { requestedScope: "channel" }, { expectedCount: 1 }, { videoDurationSeconds: 8 }, { mediaKind: "video" as const },
    { formatPlan: { ...imagePlan, byChannel: { facebook: "story" as const } } },
    { fallbackImagePlan: { ...imagePlan, formats: [...imagePlan.formats].reverse() } },
  ]) assert.equal(await read({ ...scope, ...patch }, token), null);
  for (const invalid of [undefined, null, {}, "", "x".repeat(24001), token + "a", token + ".", token.slice(1)]) {
    assert.equal(await read(scope, invalid), null);
  }
  now += 900_000;
  assert.equal(await read(scope, token), null);
  assert.equal(fixture.reads.length, 0);
});

test("incomplete or mixed series cannot issue a recovery token, including an impossible fallback", t => {
  const { create } = harness(t);
  for (const invalid of [
    {}, { portrait: series.portrait }, { ...series, story: [media(4)] }, { ...series, landscape: series.story },
    { ...series, story: [media(2), media(4)] }, { ...series, story: [media(3, "video"), media(4)] },
    { ...series, story: [{ id: "https://example.test", kind: "image" }, media(4)] },
    { ...series, story: [{ id: null, kind: "image" }, media(4)] },
  ]) assert.equal(create(scope, invalid), null);
  assert.equal(create({ ...videoScope, expectedCount: 2 }, { story: [media(1, "video"), media(2, "video")] }), null);
  assert.equal(create({ ...videoScope, fallbackImagePlan: buildInrAgentMediaFormatPlan({ kind: "image", channels: [] }) },
    { story: [media(1)] }), null);
  process.env.INRCY_ASSISTANT_APPROVAL_SECRET = "short";
  assert.equal(create(scope, series), null);
});

test("deleted, incomplete, duplicate, foreign and substituted library results fail as a whole", async t => {
  const { create, read, fixture } = harness(t);
  const token = create(scope, series);
  assert.ok(token);
  const rows = fixture.rows;
  const valid = rows[0];
  for (const change of [
    { user_id: "another" }, { source: "mediatheque" }, { source: "ai_media_generation_draft" },
    { original_deleted_at: "2026-12-28T12:00:00Z" }, { is_active: false }, { upload_status: "pending" },
    { id: media(9).id }, { id: rows[1].id }, { media_type: "video" }, { size_bytes: 0 }, { mime_type: "video/mp4" },
    { bucket_name: "other" }, { storage_path: "users/other/ai-generated/image/2026/12/test.jpg" },
    { storage_path: "users/account-a/ai-generated/image/../../test.jpg" },
  ]) {
    fixture.rows = [{ ...valid, ...change }, ...rows.slice(1)];
    assert.equal(await read(scope, token), null);
  }
  fixture.rows = rows.slice(1);
  assert.equal(await read(scope, token), null);
  fixture.rows = rows;
  fixture.error = true;
  assert.equal(await read(scope, token), null);
});

test("a video may recover all of its native image formats or its video, never a partial fallback or a replacement type", async t => {
  const { create, read, fixture } = harness(t);
  const fallback = { portrait: [media(1)], story: [media(2)] };
  assert.equal(create(videoScope, { story: fallback.story }), null);
  const imageToken = create(videoScope, fallback);
  assert.ok(imageToken);
  fixture.rows = [row(media(2)), row(media(1))];
  assert.deepEqual(await read(videoScope, imageToken), { portrait: [row(media(1))], story: [row(media(2))] });
  const video = media(3, "video");
  const videoToken = create(videoScope, { story: [video] });
  assert.ok(videoToken);
  fixture.rows = [row(video)];
  assert.deepEqual(await read(videoScope, videoToken), { story: [row(video)] });
  fixture.rows = [row(media(3))];
  assert.equal(await read(videoScope, videoToken), null);
  assert.equal(await read({ ...videoScope, videoDurationSeconds: 10 }, videoToken), null);
  assert.deepEqual(fixture.reads.map(query => query.media_type), ["image", "video", "video"]);
});
