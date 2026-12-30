import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Writable } from "node:stream";
import test from "node:test";
import sharp from "sharp";
import ts from "typescript";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
const accountId = "account";
const mediaId = "media";
const conflict = Object.assign(new Error("media_variants_storage_unique"), { code: "23505" });

// Use the production preparation, cache and persistence code. Only replace
// Supabase, video transport, files and the FFmpeg subprocess.
async function fixture() {
  const rows: Row[] = [];
  const uploads: string[] = [];
  let concurrentWrite: Row | undefined;
  const supabaseAdmin = {
    storage: { from: () => ({
      getPublicUrl: (path: string) => ({ data: { publicUrl: "https://example.invalid/" + path } }),
      upload: async (path: string) => { uploads.push(path); return { error: null }; },
    }) },
    from(table: string) {
      assert.equal(table, "media_variants");
      const filters: Array<(row: Row) => boolean> = [];
      const matches = () => rows.filter(row => filters.every(filter => filter(row)));
      let insert: Row | undefined;
      let update: Row | undefined;
      return {
        select() { return this; },
        eq(key: string, value: unknown) { filters.push(row => row[key] === value); return this; },
        is(key: string, value: null) { return this.eq(key, value); },
        in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key])); return this; },
        then(resolve: (result: Row) => void) { resolve({ data: matches(), error: null }); },
        async maybeSingle() {
          const found = matches();
          assert.ok(found.length <= 1);
          return { data: found[0] ?? null, error: null };
        },
        insert(row: Row) { insert = row; return this; },
        update(row: Row) { update = row; return this; },
        async single() {
          if (update) {
            const found = matches();
            assert.equal(found.length, 1);
            return { data: Object.assign(found[0], update), error: null };
          }
          assert.ok(insert, "a conflict lookup must allow zero rows");
          const data = { id: String(rows.length + 1), ...insert };
          if (concurrentWrite) {
            rows.push({ ...data, ...concurrentWrite });
            concurrentWrite = undefined;
            return { data: null, error: conflict };
          }
          if (rows.some(row => row.bucket_name === insert!.bucket_name && row.storage_path === insert!.storage_path)) {
            return { data: null, error: conflict };
          }
          rows.push(data);
          return { data, error: null };
        },
      };
    },
  };
  const probe = JSON.stringify({ format: { duration: "5", format_name: "mp4" },
    streams: [{ codec_type: "video", codec_name: "h264", width: 720, height: 720, avg_frame_rate: "30" }] });
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin },
    "@/lib/safeStorageSignedUrl": {},
    "@/lib/mediaVideoNormalizer": {},
    "@/lib/publicMediaDownload": { fetchPublicMediaResponse: async () => new Response("mock mp4") },
    "ffmpeg-static": "ffmpeg",
    "fs/promises": { mkdir: async () => {}, rm: async () => {}, stat: async () => ({ size: 12 }) },
    fs: { createReadStream: () => Buffer.alloc(12), createWriteStream: () => new Writable({
      write(_chunk, _encoding, done) { done(); },
    }) },
    child_process: { execFile: (_file: string, _args: string[], _options: Row, done: (err: null, value: Row) => void) => done(null, { stdout: probe }) },
  });
  const { prepareBoosterVideoVariantsOnServer } = load<typeof import("../../lib/boosterVideoVariantServer.ts")>("lib/boosterVideoVariantServer.ts");
  const { prepareBoosterImagesByChannelOnServer } = load<typeof import("../../lib/boosterImageServerPreparation.ts")>("lib/boosterImageServerPreparation.ts");
  const photo = await sharp({ create: { width: 400, height: 400, channels: 3, background: "blue" } }).jpeg().toBuffer();
  async function prepare(kind: "video" | "image", workspaceId?: string) {
    if (kind === "video") {
      const result = await prepareBoosterVideoVariantsOnServer({
        accountId, mediaId, workspaceId, source: { storagePath: "account/original.mp4", type: "video/mp4" },
        variants: [{ channel: "facebook", format: "1_1" }, { channel: "instagram", format: "1_1" }],
      });
      if (result.errors.length) throw new Error(result.errors[0].message);
      assert.equal(result.variants.length, 1, "channels with the same plan still share a video");
      return result.variants[0].storagePath;
    }
    const result = await prepareBoosterImagesByChannelOnServer({
      accountId, workspaceId, channels: ["instagram"],
      images: [{ mediaId, name: "photo.jpg", type: "image/jpeg", imageKey: "photo",
        imageMeta: { width: 400, height: 400 }, dataUrl: "data:image/jpeg;base64," + photo.toString("base64") }],
      settingsByChannel: { instagram: { imageKeys: ["photo"], customizedImageKeys: ["photo"],
        transforms: { photo: { fit: "contain", zoom: 0.8, backgroundMode: "white" } } } },
    });
    if (result.warnings.length) throw new Error(result.warnings[0].reason);
    return result.imagesByChannel.instagram![0].storagePath!;
  }
  return { rows, uploads, prepare, race(overrides: Row) { concurrentWrite = overrides; } };
}

for (const kind of ["image", "video"] as const) {
  test(kind + " isolates workspace uploads, preserves old paths and reuses ready variants", async () => {
    const h = await fixture();
    const first = await h.prepare(kind, "draft-a");
    const second = await h.prepare(kind, "draft-b");
    assert.notEqual(first, second);
    assert.equal(h.rows.length, 2);
    assert.equal(h.rows[0].signature, h.rows[1].signature);
    assert.equal(await h.prepare(kind, "draft-b"), second);
    const signature = String(h.rows[0].signature);
    const oldHash = kind === "video" ? createHash("sha256").update(signature).digest("hex") : signature.split(":").at(-1)!;
    const legacy = first.replace(/[a-f0-9]{64}(?=\.)/, oldHash);
    assert.notEqual(first, legacy);
    h.rows[0].storage_path = legacy;
    assert.equal(await h.prepare(kind, "draft-a"), legacy);
    assert.deepEqual(h.uploads, [first, second]);
    const standalone = await h.prepare(kind);
    assert.ok(![first, second, legacy].includes(standalone));
    h.rows[1].status = "failed";
    assert.equal(await h.prepare(kind, "draft-b"), second);
    assert.equal(h.rows[1].status, "ready");
    assert.equal(h.rows[0].storage_path, legacy);
  });

  test(kind + " accepts a ready concurrent write only for the exact workspace output", async () => {
    const h = await fixture();
    h.race({});
    assert.equal(await h.prepare(kind, "draft"), h.rows[0].storage_path);
    for (const mismatch of [{ workspace_id: "other" }, { status: "queued" }, { storage_path: "other" },
      { bucket_name: "other" }, { account_id: "other" }, { media_id: "other" }, { signature: "other" }]) {
      h.rows.length = 0;
      h.race(mismatch);
      await assert.rejects(h.prepare(kind, "draft"), /media_variants_storage_unique/);
    }
  });
}

test("Booster aborts when the verified sources belong to a different draft", async () => {
  const source = readFileSync(new URL("../../app/dashboard/booster/publier/PublishModal.tsx", import.meta.url), "utf8");
  const start = source.indexOf("const waitForPersistentWorkspaceReadiness = useCallback(");
  const code = ts.transpileModule(source.slice(start, source.indexOf("\n  );", start) + 5), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  let current = "draft";
  const bindings = {
    useCallback: (fn: unknown) => fn, withMediaWorkspaceDeadline: (fn: () => unknown) => fn(),
    MEDIA_WORKSPACE_READINESS_TIMEOUT_MS: 500, persistentMediaWorkspaceEnabled: true,
    mediaWorkspaceId: "draft", images: [], videoFile: {}, i18nT: (key: string) => key,
    waitForPersistentWorkspaceIdle: async () => {}, ensurePersistentMediaWorkspace: async () => null,
    verifyPersistentWorkspaceSources: async () => ({ workspaceId: current }),
  };
  const ready = new Function(...Object.keys(bindings), code + "\nreturn waitForPersistentWorkspaceReadiness;")(...Object.values(bindings));
  assert.equal(await ready("publish"), "draft");
  current = "other";
  await assert.rejects(ready("publish"), /persistent_changed_during_verify/);
});
