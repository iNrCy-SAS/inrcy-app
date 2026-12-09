import "server-only";
import sharp from "sharp";
import type { AiVideoProviderGenerationArgs } from "./aiVideoProviderTypes.ts";

export { prepareAiMediaNativeVideoScene as prepareHeygenNativeScene, buildAiMediaNativeVideoScenePrompt as buildHeygenNativeScenePrompt } from "./aiMediaNativeVideoScene.ts";

/** Cinematic reference inputs retain their original framing. They are references
 * for native scene generation, never a foreground layer on a separate backdrop. */
export async function prepareHeygenAvatarImage(source: Buffer, _format: AiVideoProviderGenerationArgs["request"]["format"]): Promise<Buffer> {
  const image = sharp(source,{failOn:"error",limitInputPixels:50_000_000}).rotate();
  image.resize({width:1280,height:1280,fit:"inside",withoutEnlargement:true});
  image.removeAlpha().toColourspace("srgb");
  let buffer = await image.clone().png({compressionLevel:9,adaptiveFiltering:true}).toBuffer();
  if (buffer.length > 4*1024*1024) buffer = await image.png({compressionLevel:9,palette:true,colours:256}).toBuffer();
  return buffer;
}

/** Audio-driven silent animation keeps the narrator separate from visible mouths. */
export function createHeygenSilenceWav(durationSeconds: number): Buffer {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 30) {
    throw new RangeError("ai_media_heygen_silence_duration_invalid");
  }
  const sampleRate = 16_000;
  const dataBytes = Math.max(1, Math.round(durationSeconds * sampleRate)) * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + dataBytes, 4); wav.write("WAVE", 8);
  wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22); wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(dataBytes, 40);
  return wav;
}
