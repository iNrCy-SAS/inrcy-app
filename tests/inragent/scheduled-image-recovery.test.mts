import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { runtimeModules } from "./runtime-module-loader.mts";

const account = "account";
const source = { id: "original", storagePath: "users/account/images/approved.jpg", bucket: "inrcy-pro-media",
  imageMeta: { width: 900, height: 900 }, publicUrl: "https://invalid.invalid/expired", originalStoragePath: "users/other/private.jpg" };
const transient = { code: "workspace_image_preparation_failed", retryable: true, imageKeys: ["original"] };
const saved = { retainedPublicationPayload: { imagesByChannel: { tiktok: [source] } } };
const body = { channels: ["tiktok", "facebook"], source: "inr_agent", idempotencyKey: "scheduled_publication:1",
  mediaModeByChannel: { tiktok: "images" }, imagesByChannel: { facebook: [source] },
  clientPreflightFailuresByChannel: { tiktok: transient, instagram: transient } };

function fixture() {
  const reads: string[] = [];
  const load = runtimeModules({
    "@/lib/storageContentUrl": { buildAbsoluteStorageContentUrl: (_bucket: string, path: string) => "/content/" + path },
    "@/lib/supabaseAdmin": { supabaseAdmin: { storage: { from: () => ({
      upload: async (path: string) => {
        assert.match(path, /^account\/agent-channel-images\/original\/tiktok\//);
        return { error: null };
      },
      getPublicUrl: (path: string) => ({ data: { publicUrl: "/converted/" + path } }),
      download: async (path: string) => {
        reads.push(path);
        if (path !== source.storagePath) return { error: "missing" };
        const bytes = await sharp({ create: { width: 360, height: 640, channels: 3, background: "blue" } }).jpeg().toBuffer();
        return { data: new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }) };
      },
    }) } } },
  });
  const { recoverScheduledAgentImages } = load<typeof import("../../lib/inrAgentScheduledImageRecovery.ts")>("lib/inrAgentScheduledImageRecovery.ts");
  return { recoverScheduledAgentImages, reads };
}

test("legacy transient failures recheck the selected file without a stale URL, another account, or a new publication", async () => {
  const { recoverScheduledAgentImages, reads } = fixture();
  const before = structuredClone(body);
  const output = await recoverScheduledAgentImages(account, saved, body);
  assert.deepEqual(reads, [source.storagePath]);
  assert.deepEqual(output.clientPreflightFailuresByChannel, { instagram: transient });
  assert.deepEqual(body, before);
  assert.equal(output.idempotencyKey, body.idempotencyKey);
  assert.deepEqual(output.channels, body.channels);
  const images = output.imagesByChannel as Record<string, Array<Record<string, unknown>>>;
  assert.equal(images.facebook, body.imagesByChannel.facebook);
  assert.equal(images.tiktok[0].originalStoragePath, source.storagePath);
  assert.match(String(images.tiktok[0].storagePath), /^account\/agent-channel-images\/original\/tiktok\//);
  assert.doesNotMatch(JSON.stringify(images.tiktok), /expired|private/);
});

test("legacy single image requires three matching references and no explicit channel removal", async () => {
  const { recoverScheduledAgentImages, reads } = fixture();
  const photo = { ...source, bucket: "inrcy-image-bank" };
  const request = { ...body, images: [{ ...photo, imageKey: photo.id }] };
  const retained = { images: [photo] };
  for (const draft of [{ ...retained, imagesByChannel: { tiktok: [] } }, { ...retained, imagesByChannel: { tiktok: null } },
    { images: [photo, photo] }, { images: [{ ...photo, id: "different" }] },
    { images: [{ ...photo, storagePath: "changed.jpg" }] }, { images: [source] }]) {
    assert.equal(await recoverScheduledAgentImages(account, { retainedPublicationPayload: draft }, request), request);
  }
  assert.deepEqual(reads, []);
  const output = await recoverScheduledAgentImages(account, { retainedPublicationPayload: retained }, request);
  assert.deepEqual(reads, [photo.storagePath]);
  assert.deepEqual(output.clientPreflightFailuresByChannel, { instagram: transient });
});

test("recovery fails closed on removed, unrelated, unavailable, foreign and untrusted images", async () => {
  const { recoverScheduledAgentImages, reads } = fixture();
  for (const tiktok of [[], [{ ...source, storagePath: "users/other/image.jpg" }], [{ ...source, id: "different" }],
    [{ ...source, storagePath: "users/account/../other.jpg" }], [{ ...source, storagePath: "users/account/missing.jpg" }]]) {
    const row = { retainedPublicationPayload: { imagesByChannel: { tiktok }, images: [source] } };
    assert.equal(await recoverScheduledAgentImages(account, row, body), body);
  }
  for (const request of [{ ...body, channels: ["facebook"] }, { ...body, source: "booster" },
    { ...body, mediaWorkspaceId: "snapshot" }, { ...body, clientPreflightFailuresByChannel: { tiktok: { ...transient, retryable: false } } }]) {
    assert.equal(await recoverScheduledAgentImages(account, saved, request), request);
  }
  assert.deepEqual(reads, ["users/account/missing.jpg"]);
});

test("a proven missing Story in a legacy plan keeps its refusal scoped to the Story", async () => {
  const { recoverScheduledAgentImages } = fixture();
  const failure = { code: "agent_image_format_requires_generation", retryable: false };
  const request = { ...body, channels: ["facebook"], mediaModeByChannel: { facebook: "images" },
    facebookPublicationSettings: { primaryPlacement: "classic", includeStory: true },
    clientPreflightFailuresByChannel: { facebook: failure }, imagesByPlacement: { facebook: { classic: [source], story: [] } } };
  const output = await recoverScheduledAgentImages(account, saved, request);
  assert.deepEqual(output.clientPreflightFailuresByChannel, {});
  assert.deepEqual(output.clientPreflightFailuresByTarget, { "facebook:story": failure });
  const ambiguous = { ...request, imagesByChannel: {} };
  assert.equal(await recoverScheduledAgentImages(account, saved, ambiguous), ambiguous);
});
