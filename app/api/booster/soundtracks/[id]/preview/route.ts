import { readFile } from "node:fs/promises";
import path from "node:path";
import { MEDIA_SOUNDTRACK_NONE, isEpidemicSoundtrackId } from "@/lib/mediaSoundtrackSelection";
import { normalizeBoosterSoundtrackId } from "@/lib/boosterSoundtracks";
import { META_IMAGE_SOUNDTRACK_ASSET_SECONDS } from "@/lib/metaImageMotionTiming";
import { getAiMediaSoundtrackAssetRelativePath } from "@/lib/aiMediaSoundtrackCatalog";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (isEpidemicSoundtrackId(id)) {
    const { epidemicRoute } = await import("@/lib/epidemicAccess");
    return epidemicRoute(_request, id);
  }
  let soundtrackId: string | null;
  try { soundtrackId = normalizeBoosterSoundtrackId(id); }
  catch { return new Response(null, { status: 404 }); }
  if (!soundtrackId || soundtrackId === MEDIA_SOUNDTRACK_NONE) return new Response(null, { status: 404 });
  try {
    // The exact catalogue lookup above prevents filesystem input/path traversal.
    const bytes = await readFile(path.join(process.cwd(), "assets", "media-generation", "soundtracks", getAiMediaSoundtrackAssetRelativePath(soundtrackId, META_IMAGE_SOUNDTRACK_ASSET_SECONDS)));
    if (bytes.byteLength < 44 || bytes.byteLength > 4_000_000 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") throw new Error("soundtrack_preview_invalid");
    if (_request?.url && new URL(_request.url).searchParams.get("peaks") === "1") {
      // iNrCy originals are 16-bit mono PCM, with a 44-byte WAV header.
      const peaks = Array<number>(200).fill(0);
      for (let i = 44; i + 1 < bytes.length; i += 16) {
        const bin = Math.floor((i - 44) * peaks.length / (bytes.length - 44));
        peaks[bin] = Math.max(peaks[bin], Math.round(Math.abs(bytes.readInt16LE(i)) / 256));
      }
      return Response.json({ ok: true, peaks }, { headers: { "Cache-Control": "public, max-age=86400" } });
    }
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "public, max-age=86400, s-maxage=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch { return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } }); }
}
