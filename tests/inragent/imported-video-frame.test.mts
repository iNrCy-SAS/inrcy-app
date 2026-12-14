import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { runtimeModules } from "./runtime-module-loader.mts";

const exec = promisify(execFile);

// Use the deployed ffmpeg options with a deterministic local video in place
// of the private remote input. There is no network, storage or model request.
function reader(simulatedError?: string) {
  const load = runtimeModules({
    "@/lib/aiGatewayTranscription": {},
    "@/lib/supabaseAdmin": {},
    "node:util": { promisify: () => async (binary: string, args: string[], options: { encoding: "buffer" }) => {
      if (args.includes("-version")) return exec(binary, args);
      if (simulatedError) throw Object.assign(new Error("private signed URL"), { stderr: simulatedError });
      assert.equal(args[args.indexOf("-i") + 1], "https://storage.invalid/video");
      const sourceEnd = args.indexOf("-i") + 2;
      return exec(binary, ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=1:d=1", ...args.slice(sourceEnd)], options);
    } },
  });
  return load<typeof import("../../lib/inrAgentVideoPreparation.ts")>("lib/inrAgentVideoPreparation.ts").readInrAgentLibraryVideoFrame;
}

test("a real video frame can anchor writing without a paid transcription", async () => {
  const frame = await reader()("https://storage.invalid/video");
  assert.ok(frame);
  assert.ok(frame.dataUrl.startsWith("data:image/jpeg;base64,"));
  const metadata = await sharp(Buffer.from(frame.dataUrl.split(",")[1], "base64")).metadata();
  assert.equal(metadata.width, 360);
  assert.equal(metadata.height, 640);
});

test("video decoding distinguishes invalid input from an outage without returning the private URL", async () => {
  assert.equal(await reader("Invalid data found when processing input")("https://storage.invalid/video"), null);
  await assert.rejects(reader("HTTP error 503")("https://storage.invalid/video"), { message: "video_frame_unavailable" });
  await assert.rejects(reader()("file:///private.mov"), { message: "invalid_video_source" });
});