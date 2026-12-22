import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import sharp from "sharp";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const id = "es-3672555065727732706f";
const accountId = "11111111-1111-4111-8111-111111111111";
const publicationId = "22222222-2222-4222-8222-222222222222";

test("a provider selection requires an active account and project before fetching any audio", async () => {
  let calls = 0;
  const load = runtimeModules({ "@/lib/epidemicAudio": {
    resolveEpidemicAudio: async () => { calls++; throw new Error("licence unavailable"); },
  } });
  const { loadAiMediaSoundtrack } = load<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  await assert.rejects(loadAiMediaSoundtrack("", { soundtrackId: id }), /project_required/);
  await assert.rejects(loadAiMediaSoundtrack("", { soundtrackId: id, accountId }), /project_required/);
  await assert.rejects(loadAiMediaSoundtrack("", { soundtrackId: "es-2f2e2e", accountId, projectId: "invalid" }), /id_invalid/);
  assert.equal(calls, 0);
  await assert.rejects(loadAiMediaSoundtrack("", { soundtrackId: id, accountId, projectId: `studio:${publicationId}` }), /licence unavailable/);
  assert.equal(calls, 1);
});

test("Meta and Studio mix real MP3 audio, embed its credits and keep the raw file out of public storage", async () => {
  // Use an iNrCy fixture. No network, customer media, provider credits or licensed files.
  const directory = await mkdtemp(path.join(tmpdir(), "inrcy-project-music-"));
  const absolutePath = path.join(directory, "fixture.mp3");
  const attribution = "Fixture title by Fixture artist";
  const releases: string[] = [];
  const storage = new Map<string, Buffer>();
  const imagePath = accountId + "/photo.jpg";
  const photo = await sharp({ create: { width: 540, height: 960, channels: 3, background: "#142e43" } }).jpeg().toBuffer();
  try {
    const normalizer = runtimeModules()<typeof import("../../lib/mediaVideoNormalizer.ts")>("lib/mediaVideoNormalizer.ts");
    const ffmpegPath = await normalizer.resolveVideoNormalizationFfmpegPath();
    await promisify(execFile)(ffmpegPath, ["-hide_banner", "-nostdin", "-i",
      path.resolve("assets/media-generation/soundtracks/v2/piano-serein-8s.wav"), "-t", "5", "-c:a", "libmp3lame", absolutePath],
      { windowsHide: true });
    const mp3 = await readFile(absolutePath);
    const sha256 = createHash("sha256").update(mp3).digest("hex");
    const load = runtimeModules({
      "@/lib/epidemicAudio": {
        async resolveEpidemicAudio(args: { userId: string; projectId: string; id: string; durationSeconds: number }) {
          assert.equal(args.userId, accountId);
          assert.equal(args.id, id);
          return { id, name: "Fixture", moods: [], license: "epidemic-sound-scale", fileName: "fixture.mp3",
            sha256, sizeBytes: mp3.length, absolutePath, durationSeconds: args.durationSeconds, attribution,
            cleanup: async () => { releases.push(args.projectId); } };
        },
      },
      "@/lib/supabaseAdmin": { supabaseAdmin: { storage: { from: (bucket: string) => {
        assert.equal(bucket, "booster");
        return {
          async download(key: string) {
            const bytes = key === imagePath ? photo : storage.get(key);
            return { data: bytes && new Blob([new Uint8Array(bytes)], { type: key === imagePath ? "image/jpeg" : "video/mp4" }) };
          },
          async upload(key: string, value: ArrayBuffer) {
            assert.match(key, /[.]mp4$/);
            storage.set(key, Buffer.from(value));
            return { error: null };
          },
          getPublicUrl: (key: string) => ({ data: { publicUrl: "https://fixture.invalid/" + key } }),
        };
      } } } },
    });
    const ig = load<typeof import("../../lib/instagramImageMotionVideo.ts")>("lib/instagramImageMotionVideo.ts");
    const fb = load<typeof import("../../lib/facebookImageMotionVideo.ts")>("lib/facebookImageMotionVideo.ts");
    const args = { accountId, publicationId, imageStoragePaths: [imagePath], placement: "story" as const, soundtrackPrompt: "", soundtrackId: id, storyAudioPosition: { index: 1, count: 3 } };
    const video = await ig.createInstagramImageMotionVideo(args);
    assert.equal(video.sourceMetadata?.soundtrackAttribution, attribution);
    assert.equal(video.sourceMetadata?.soundtrackId, id);
    assert.equal((await fb.createFacebookImageMotionVideo(args)).storagePath, video.storagePath);
    assert.equal(storage.size, 1);
    assert.deepEqual(releases, [`booster:${publicationId}`, `booster:${publicationId}`]);
    const clip = [...storage.values()][0];
    assert.ok(clip.includes(Buffer.from(attribution)));
    const { loadAiMediaSoundtrack } = load<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
    const { composeOriginalAiVideo } = load<typeof import("../../lib/aiMediaGeneratedVideo.ts")>("lib/aiMediaGeneratedVideo.ts");
    const soundtrack = await loadAiMediaSoundtrack("", { accountId, projectId: `studio:${publicationId}`, soundtrackId: id });
    const overlay = await sharp({ create: { width: 360, height: 640, channels: 4, background: "#00000000" } }).png().toBuffer();
    const studio = await composeOriginalAiVideo({
      width: 360, height: 640, durationSeconds: 4, nativeAudioMode: "mute", soundtrack,
      clips: [{ buffer: clip, durationSeconds: 4 }], overlays: [overlay],
    });
    assert.ok(studio.buffer.includes(Buffer.from(attribution)));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
