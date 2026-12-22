// Private development diagnostic, deliberately separate from user-facing routes.
// Nothing leaves this process except calls to the licensed provider and a Redis reservation.
import { strict as assert } from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { runtimeModules } from "../tests/inragent/runtime-module-loader.mts";

const env = process.env;
const offline = process.argv[2] === "--offline";
const account = env.EPIDEMIC_SOUND_ACCOUNTS?.trim();
const live = process.argv[2] === "--confirm-1000-free-credits" &&
  env.VERCEL_ENV === "preview" && env.EPIDEMIC_SOUND_MODE === "trial" &&
  env.VERCEL_GIT_COMMIT_REF === "codex/epidemic-sound-library" &&
  env.VERCEL_GIT_COMMIT_MESSAGE?.includes("[private-mix-test]") &&
  account && /^[0-9a-f-]{36}$/i.test(account) && env.EPIDEMIC_SOUND_API_KEY;
const run = promisify(execFile);
const digest = data => createHash("sha256").update(data).digest("hex");
let phase = "configuration";

async function diagnostic() {
  assert.ok(offline || live);
  const api = runtimeModules()("lib/epidemicSound.ts");
  const ffmpeg = await runtimeModules()("lib/mediaVideoNormalizer.ts").resolveVideoNormalizationFfmpegPath();
  const ff = args => run(ffmpeg, ["-hide_banner", "-nostdin", ...args], { windowsHide: true, timeout: 90000 });
  await ff(["-version"]);
  const directory = await mkdtemp(join(tmpdir(), "inrcy-private-mix-"));
  const absolutePath = join(directory, "track.mp3");
  const publicationId = randomUUID(), accountId = randomUUID();
  let id = api.epidemicId("internal"), attribution = "Synthetic test track";
  const imagePath = accountId + "/photo.jpg";
  const photo = await sharp({ create: { width: 540, height: 960, channels: 3, background: "#142e43" } }).jpeg().toBuffer();
  const storage = new Map();
  try {
    let source;
    if (offline) {
      await ff(["-i", resolve("assets/media-generation/soundtracks/v2/piano-serein-8s.wav"), "-t", "8", "-c:a", "libmp3lame", absolutePath]);
      source = await (await import("node:fs/promises")).readFile(absolutePath);
    } else {
      phase = "metadata";
      const result = await api.searchEpidemic(account, "piano", 0);
      const track = await api.epidemicTrack(account, result.soundtracks[0].id);
      assert.ok(!track.previewOnly);
      id = track.option.id;
      attribution = track.artists + " / " + track.title + " / courtesy of Epidemic Sound";
      phase = "single-use reservation";
      const { Redis } = await import("@upstash/redis");
      const kv = new Redis({ url: env.KV_REST_API_URL, token: env.KV_REST_API_TOKEN });
      const reserved = await kv.set("music:private-mix:" + env.VERCEL_GIT_COMMIT_SHA, "reserved", { nx: true, ex: 86400 * 30 });
      if (!reserved) { console.log("Private mix: already attempted on this commit, skipping"); return; }
      phase = "Free development download";
      const response = await fetch("https://api.epidemicsound.com/v0/tracks/" + api.providerTrackId(id) + "/download?format=mp3&quality=normal", {
        headers: { Authorization: "Bearer " + env.EPIDEMIC_SOUND_API_KEY.trim(), "x-partner-user-id": digest("inrcy-music:" + account), Accept: "application/json" },
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) { phase += " HTTP " + response.status; throw Error(); }
      phase = "private MP3";
      const signed = api.validateEpidemicUrl((await response.json()).url);
      const audio = await fetch(signed, { signal: AbortSignal.timeout(25000), redirect: "error", cache: "no-store" });
      assert.equal(audio.status, 200);
      assert.ok(["audio/mpeg", "audio/mp3", "application/octet-stream"].includes(audio.headers.get("content-type")?.split(";")[0]));
      const chunks = [];
      let size = 0;
      for await (const bytes of audio.body) {
        size += bytes.byteLength;
        assert.ok(size <= 24 * 1024 * 1024);
        chunks.push(bytes);
      }
      source = Buffer.concat(chunks);
      assert.ok(source.length > 1024 && (source.toString("ascii", 0, 3) === "ID3" || (source[0] === 255 && (source[1] & 224) === 224)));
      await writeFile(absolutePath, source, { flag: "wx", mode: 0o600 });
      console.log("Private mix: development MP3 received once");
    }
    const sha256 = digest(source);
    // Temporary, isolated project. No Supabase connection or public bucket.
    const load = runtimeModules({
      "@/lib/epidemicAudio": {
        async resolveEpidemicAudio(args) {
          assert.equal(args.userId, accountId);
          assert.equal(args.id, id);
          // In-memory renderer fixture as in epidemic-music-render.test.mts. No entitlement or export is written.
          return { id, name: "Test", moods: [], license: "epidemic-sound-scale", fileName: "track.mp3", sha256,
            sizeBytes: source.length, absolutePath, durationSeconds: args.durationSeconds, attribution, cleanup: async () => {} };
        },
      },
      "@/lib/supabaseAdmin": { supabaseAdmin: { storage: { from: bucket => {
        assert.equal(bucket, "booster");
        return {
          async download(key) {
            const bytes = key === imagePath ? photo : storage.get(key);
            return { data: bytes && new Blob([bytes], { type: key === imagePath ? "image/jpeg" : "video/mp4" }) };
          },
          async upload(key, value) { assert.match(key, /[.]mp4$/); storage.set(key, Buffer.from(value)); return { error: null }; },
          getPublicUrl: key => ({ data: { publicUrl: "https://fixture.invalid/" + key } }),
        };
      } } } },
    });
    async function check(clip, name) {
      assert.ok(clip.includes(Buffer.from(attribution)));
      const path = join(directory, name + ".mp4");
      await writeFile(path, clip, { flag: "wx", mode: 0o600 });
      const { stderr } = await ff(["-i", path, "-map", "0:a:0", "-af", "volumedetect", "-f", "null", "-"]);
      assert.match(stderr, /Video: h264/);
      assert.match(stderr, /Audio: aac/);
      const peak = Number(stderr.match(/max_volume: ([-.\d]+) dB/)?.[1]);
      assert.ok(peak > -65 && peak <= 0);
      console.log("Private mix:", name, "H264/AAC, credits OK, peak dB", peak);
    }
    const ig = load("lib/instagramImageMotionVideo.ts"), fb = load("lib/facebookImageMotionVideo.ts");
    const args = { accountId, publicationId, imageStoragePaths: [imagePath], soundtrackPrompt: "", soundtrackId: id };
    phase = "Instagram Story";
    const story = await ig.createInstagramImageMotionVideo({ ...args, placement: "story" });
    assert.equal(story.sourceMetadata?.soundtrackId, id);
    const clip = storage.get(story.storagePath);
    await check(clip, "Story");
    phase = "Facebook Reel";
    const reel = await fb.createFacebookImageMotionVideo({ ...args, placement: "reel" });
    await check(storage.get(reel.storagePath), "Reel");
    phase = "Studio";
    const soundtrack = await load("lib/aiMediaGenerationSoundtracks.ts").loadAiMediaSoundtrack("", { accountId, projectId: "studio:" + publicationId, soundtrackId: id });
    const overlay = await sharp({ create: { width: 360, height: 640, channels: 4, background: "#00000000" } }).png().toBuffer();
    const studio = await load("lib/aiMediaGeneratedVideo.ts").composeOriginalAiVideo({
      width: 360, height: 640, durationSeconds: 4, nativeAudioMode: "mute", soundtrack,
      clips: [{ buffer: clip, durationSeconds: 4 }], overlays: [overlay],
    });
    await check(studio.buffer, "Studio");
  } finally {
    storage.clear();
    await rm(directory, { recursive: true, force: true });
    console.log("Private mix: temporary files cleared");
  }
}
try {
  await diagnostic();
} catch (error) {
  if (offline) console.error(error?.name, error?.stack?.split("\n").slice(0, 5).join("\n"));
  console.error("Private mix failed:", phase, /^epidemic_[a-z_]+$/.test(error?.code) ? error.code : "failed");
  process.exitCode = 1;
}
