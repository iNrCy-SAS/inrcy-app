import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import sharp from "sharp";
import ts from "typescript";
import { normalizeAiMediaGenerationRequest, AiMediaRequestValidationError, type AiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
import { createAiMediaRequestFingerprint } from "../../lib/aiMediaGenerationQuotaPolicy.ts";
import * as mediaNormalizer from "../../lib/mediaVideoNormalizer.ts";
import type { LoadedAiMediaSoundtrack } from "../../lib/aiMediaGenerationSoundtracks.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const trackId = "piano-serein";
const licensedId = "es-3672555065727732706f";
const video = {
  requestId: "studio-music-start-01", kind: "video", source: "studio", subjectSource: "custom",
  idea: "Une plage au soleil couchant.", durationSeconds: 8, format: "landscape", videoEngine: "omni",
  withNarration: false, withMusic: true, soundtrackId: trackId,
};

function serverFingerprint() {
  const file = "app/api/media-generation/generate/route.ts";
  const source = ts.createSourceFile(file, readFileSync(new URL("../../" + file, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "generationFingerprint");
  assert.ok(fn);
  const js = ts.transpileModule(fn.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function("createAiMediaRequestFingerprint", "AI_MEDIA_FREE_PROMPT_VERSION", "AI_MEDIA_PROMPT_VERSION", "AI_MEDIA_DIRECT_VIDEO_PROMPT_VERSION",
    js + ";return generationFingerprint;")(createAiMediaRequestFingerprint, "free", "guided", "direct") as (request: AiMediaGenerationRequest) => string;
}

test("Studio free and guided music offsets are millisecond integers scoped to explicit video tracks and replay identity", () => {
  const fingerprint = serverFingerprint();
  for (const creation of [{}, { creationMode: "free", freePrompt: video.idea }]) {
    const normalize = (patch: Record<string, unknown>) => normalizeAiMediaGenerationRequest({ ...video, ...creation, ...patch });
    assert.deepEqual(normalize({}), normalize({ soundtrackStartMs: 0 }));
    for (const [soundtrackId, max] of [[trackId, 23_999], [licensedId, 86_400_000]] as const) {
      const first = normalize({ soundtrackId, soundtrackStartMs: max });
      assert.equal(first.soundtrackStartMs, max);
      assert.notEqual(fingerprint(first), fingerprint(normalize({ soundtrackId, soundtrackStartMs: max - 1 })));
      assert.equal(fingerprint(normalize({ soundtrackId })), fingerprint(normalize({ soundtrackId, soundtrackStartMs: 0 })));
      for (const soundtrackStartMs of [null, false, "1000", 0.1, -1, max + 1, NaN, Infinity, {}]) {
        assert.throws(() => normalize({ soundtrackId, soundtrackStartMs }), AiMediaRequestValidationError);
      }
    }
    for (const stale of [{ withMusic: false }, { kind: "image" }, { soundtrackId: null }]) {
      assert.deepEqual(normalize({ ...stale, soundtrackStartMs: 7250 }), normalize(stale));
    }
  }
  const booster = { ...video, source: "booster" };
  assert.deepEqual(normalizeAiMediaGenerationRequest({ ...booster, soundtrackStartMs: 7250 }), normalizeAiMediaGenerationRequest(booster));
});

test("recovery restores the same offset for a private WAV and a reauthorized project track", async () => {
  const accountId = "11111111-1111-4111-8111-111111111111";
  const jobId = "22222222-2222-4222-8222-222222222222";
  const authUserId = "33333333-3333-4333-8333-333333333333";
  const loader = runtimeModules()<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  const original = await loader.loadAiMediaSoundtrack("", { soundtrackId: trackId, durationSeconds: 24 });
  for (const [id, startMs] of [[trackId, 17_560], [licensedId, 72_432]] as const) {
    const soundtrack: LoadedAiMediaSoundtrack = { ...original, id, startMs,
      ...(id === licensedId ? { license: "epidemic-sound-scale" as const, attribution: "Synthetic artist" } : {}) };
    const storage = new Map<string, Buffer>();
    let receipt: Record<string, unknown> | undefined;
    const steps: string[] = [];
    const load = runtimeModules({
      "@/lib/supabaseAdmin": { supabaseAdmin: {
        storage: {
          getBucket: async () => ({ data: { public: false } }),
          from: () => ({
            upload: async (key: string, value: Buffer) => { storage.set(key, value); return {}; },
            download: async (key: string) => ({ data: new Blob([new Uint8Array(storage.get(key)!)]) }),
          }),
        },
        rpc: async (name: string, args: Record<string, unknown>) => {
          if (name === "ready_ai_media_composition_checkpoint") receipt = {
            account_id: accountId, actor_auth_user_id: authUserId, job_id: jobId, lease_token: args.p_lease_token,
            storage_bucket: "inrcy-ai-composition", manifest_path: args.p_manifest_path,
          };
          return { data: name === "claim_ai_media_composition_checkpoint_v2" ? [receipt] : true };
        },
      } },
      "@/lib/aiMediaGenerationSoundtracks": {
        loadAiMediaSoundtrack: async (_: string, options: Record<string, unknown>) => {
          assert.deepEqual(options, { accountId, actorAuthUserId: authUserId, projectId: "studio:" + jobId,
            soundtrackId: licensedId, expectedSha256: original.sha256, startMs, durationSeconds: 8 });
          steps.push("licensed");
          return soundtrack;
        },
      },
      "@/lib/aiMediaGeneratedVideo": {
        composeOriginalAiVideo: async (input: { soundtrack: LoadedAiMediaSoundtrack }) => {
          assert.equal(input.soundtrack.id, id);
          assert.equal(input.soundtrack.startMs, startMs);
          assert.equal(input.soundtrack.sha256, original.sha256);
          steps.push("compose");
          return { buffer: Buffer.from("render") };
        },
      },
      "@/lib/aiGeneratedMediaRegistry": {
        getExistingGeneratedAiMedia: async () => null,
        saveGeneratedAiMediaDraft: async ({ metadata }: { metadata: { soundtrack: { start_ms: number } } }) => {
          assert.equal(metadata.soundtrack.start_ms, startMs);
          steps.push("save");
          return { id: "media" };
        },
      },
      "@/lib/aiMediaGenerationQuota": {
        completeAiMediaGeneration: async ({ metadata }: { metadata: Record<string, unknown> }) => {
          assert.equal(metadata.soundtrack_id, id);
          assert.equal(metadata.soundtrack_start_ms, startMs);
          steps.push("complete");
        },
      },
    });
    const recovery = load<typeof import("../../lib/aiMediaCompositionRecovery.ts")>("lib/aiMediaCompositionRecovery.ts");
    await recovery.persistAiMediaCompositionCheckpoint({
      accountId, jobId, authUserId, metadata: { soundtrack: { id } },
      input: { clips: [{ durationSeconds: 8, buffer: Buffer.from("clip") }], overlays: [Buffer.from("overlay")],
        width: 320, height: 320, durationSeconds: 8, soundtrack },
    });
    assert.equal([...storage.keys()].some(key => key.endsWith("/soundtrack.wav")), id === trackId);
    assert.equal((await recovery.recoverNextAiMediaCompositionCheckpoint()).status, "completed");
    assert.deepEqual(steps, [...(id === licensedId ? ["licensed"] : []), "compose", "save", "complete"]);
  }
});

test("FFmpeg starts inside the selected note, loops from the beginning and fades over the unchanged video duration", async t => {
  const ffmpeg = await mediaNormalizer.resolveVideoNormalizationFfmpegPath();
  const temp = await mkdtemp(path.join(tmpdir(), "studio-music-start-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const run = (args: string[]) => promisify(execFile)(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", ...args], { cwd: temp, windowsHide: true });
  await run(["-f", "lavfi", "-i", "testsrc2=size=320x320:rate=30:duration=4", "-c:v", "libx264", "-preset", "ultrafast", "video.mp4"]);
  await run(["-f", "lavfi", "-i", "sine=frequency=300:sample_rate=48000:duration=1",
    "-f", "lavfi", "-i", "sine=frequency=900:sample_rate=48000:duration=1",
    "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1[a]", "-map", "[a]", "loop.wav"]);
  const load = runtimeModules({ "@/lib/mediaVideoNormalizer": mediaNormalizer });
  const { composeOriginalAiVideo } = load<typeof import("../../lib/aiMediaGeneratedVideo.ts")>("lib/aiMediaGeneratedVideo.ts");
  const { loadAiMediaSoundtrack } = load<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  const bundled = await loadAiMediaSoundtrack("", { soundtrackId: trackId, durationSeconds: 8 });
  const overlay = await sharp({ create: { width: 320, height: 320, channels: 4, background: "#00000000" } }).png().toBuffer();
  const clip = await readFile(path.join(temp, "video.mp4"));
  for (const startMs of [1125, 86_399_125]) {
    const video = await composeOriginalAiVideo({
      clips: [{ buffer: clip, durationSeconds: 4 }], overlays: [overlay], width: 320, height: 320,
      durationSeconds: 4, nativeAudioMode: "mute",
      soundtrack: { ...bundled, absolutePath: path.join(temp, "loop.wav"), startMs },
    });
    await writeFile(path.join(temp, "mix.mp4"), video.buffer);
    await run(["-y", "-i", "mix.mp4", "-vn", "-ar", "48000", "-ac", "1", "-f", "s16le", "mix.pcm"]);
    const pcm = await readFile(path.join(temp, "mix.pcm"));
    assert.ok(Math.abs(pcm.length / 96_000 - 4) < 0.05);
    const sample = (ms: number) => {
      let crossings = 0, peak = 0;
      for (let i = ms * 48; i < (ms + 50) * 48; i++) {
        const value = pcm.readInt16LE(i * 2);
        peak = Math.max(peak, Math.abs(value));
        if (value >= 0 && pcm.readInt16LE(i * 2 - 2) < 0) crossings++;
      }
      return { peak, hz: crossings * 20 };
    };
    for (const [ms, hz] of [[550, 900], [1050, 300], [2050, 900], [3050, 300]]) {
      assert.ok(Math.abs(sample(ms).hz - hz) <= 20, "start " + startMs + " at " + ms + " ms");
    }
    assert.ok(sample(10).peak < sample(550).peak / 3);
    assert.ok(sample(3930).peak < sample(1050).peak / 3);
  }
});

test("Studio music covers a 30 s edit, an 8 s edit and a fractional voice-driven edit through the final fade", async t => {
  const temp = await mkdtemp(path.join(tmpdir(), "studio-music-duration-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const ffmpeg = await mediaNormalizer.resolveVideoNormalizationFfmpegPath();
  const run = (args: string[]) => promisify(execFile)(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], { cwd: temp, windowsHide: true });
  // A brief native audio marker identifies the unshifted dialogue track. The rest is silent.
  await run(["-f", "lavfi", "-i", "color=c=teal:size=320x320:rate=30:duration=34",
    "-f", "lavfi", "-i", "sine=frequency=1100:sample_rate=48000:duration=0.25",
    "-af", "apad", "-t", "34", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "clip.mp4"]);
  const clip = await readFile(path.join(temp, "clip.mp4"));
  const overlay = await sharp({ create: { width: 320, height: 320, channels: 4, background: "#00000000" } }).png().toBuffer();
  const load = runtimeModules({ "@/lib/mediaVideoNormalizer": mediaNormalizer });
  const { composeOriginalAiVideo } = load<typeof import("../../lib/aiMediaGeneratedVideo.ts")>("lib/aiMediaGeneratedVideo.ts");
  const { loadAiMediaSoundtrack } = load<typeof import("../../lib/aiMediaGenerationSoundtracks.ts")>("lib/aiMediaGenerationSoundtracks.ts");
  const startMs = 23_400;
  const soundtrack = await loadAiMediaSoundtrack("", { soundtrackId: "jazz-velours", durationSeconds: 24, startMs });
  assert.equal(soundtrack.startMs, startMs);
  // Compare decoded samples to the actual local recording, independent of how loud each note is.
  await run(["-i", soundtrack.absolutePath, "-ar", "24000", "-ac", "1", "-f", "s16le", "music.pcm"]);
  const music = await readFile(path.join(temp, "music.pcm"));
  assert.equal(music.length, 24 * 48_000);
  for (const durationSeconds of [30, 8, 27.375, 33.25]) {
    const durationFromAudio = !Number.isInteger(durationSeconds);
    const result = await composeOriginalAiVideo({
      clips: [{ buffer: clip, durationSeconds }], overlays: [overlay], width: 320, height: 320, durationSeconds,
      durationFromAudio, nativeAudioMode: durationFromAudio ? "dialogue" : "mute", soundtrack,
    });
    await writeFile(path.join(temp, "result.mp4"), result.buffer);
    await run(["-i", "result.mp4", "-map", "0:a", "-ar", "24000", "-ac", "1", "-f", "s16le", "out.pcm",
      "-map", "0:v", "-vf", "scale=2:2,format=gray", "-f", "rawvideo", "frames.raw"]);
    const audio = await readFile(path.join(temp, "out.pcm"));
    const frames = await readFile(path.join(temp, "frames.raw"));
    assert.ok(Math.abs(audio.length / 48_000 - durationSeconds) < 0.025, "AAC duration");
    assert.ok(Math.abs(frames.length / 4 - durationSeconds * 30) <= 1, "picture duration");
    const measure = (ms: number) => {
      let refPower = 0, power = 0, cross = 0;
      for (let i = ms * 24; i < (ms + 100) * 24; i++) {
        const ref = music.readInt16LE(((startMs * 24 + i % (30 * 24000)) * 2) % music.length);
        const sample = audio.readInt16LE(i * 2);
        refPower += ref * ref;
        power += sample * sample;
        cross += ref * sample;
      }
      return { gain: cross / refPower, match: cross / Math.sqrt(refPower * power), rms: Math.sqrt(power / 2400) };
    };
    const end = durationSeconds * 1000;
    const gain = measure(1000).gain;
    assert.ok(gain > 0);
    // Overlap windows across both joins (0.6 and 24.6 s) to catch missing
    // samples, a repeated tail, a premature fade or a restart at the wrong note.
    for (let ms = 400; ms <= end - 1200; ms += 50) {
      const { gain: actual, match } = measure(ms);
      assert.ok(match > 0.95 && actual > gain * 0.85, "unexpected interruption at " + ms + " ms in " + durationSeconds + " s");
    }
    assert.ok(measure(end - 1200).gain > gain * 0.85);
    assert.ok(measure(end - 600).gain > gain * 0.35 && measure(end - 600).gain < gain * 0.65);
    assert.ok(measure(end - 110).gain > 0 && measure(end - 110).gain < gain * 0.15);
    if (durationFromAudio) assert.ok(measure(90).rms > 1000, "native audio marker must remain at the start");
  }
});
