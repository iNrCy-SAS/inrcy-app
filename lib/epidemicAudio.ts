import "server-only";

import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { LoadedAiMediaSoundtrack } from "@/lib/aiMediaGenerationSoundtracks";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { assertEpidemicLicense } from "@/lib/epidemicAccess";
import { downloadEpidemicTrack, epidemicPreviewAccounts, epidemicTrack, EPIDEMIC_LICENSE, EpidemicError, validateEpidemicUrl } from "@/lib/epidemicSound";
import { assertCredentialEncryptionConfigured, decryptToken, encryptToken } from "@/lib/oauthCrypto";

type Source = { id: string; userId: string; actorAuthUserId?: string; projectId: string; expectedSha256?: string; startMs?: number };
type Asset = { id: string; name: string; attribution: string; sha256: string | null; encrypted_source: string | null; expires_at: string };
const MAX_BYTES = 24 * 1024 * 1024;
const ASSET_FIELDS = "id,name,attribution,sha256,encrypted_source,expires_at";
const bucket = () => supabaseAdmin.storage.from("epidemic-project-audio");
const assets = () => supabaseAdmin.from("epidemic_music_assets");
const unavailable = () => new EpidemicError(503, "epidemic_project_audio_unavailable");

export async function assertEpidemicSelection(userId: string, id: string, actor?: string) {
  await assertEpidemicLicense(userId, actor);
  await epidemicTrack(userId, id);
}

async function findAsset(source: Source): Promise<Asset | null> {
  const { data, error } = await assets().select(ASSET_FIELDS).eq("account_id", source.userId)
    .eq("project_id", source.projectId).eq("track_id", source.id).maybeSingle();
  if (error || (data && Date.parse(data.expires_at) <= Date.now())) throw unavailable();
  return data;
}

async function downloadMp3(url: string) {
  const response = await fetch(validateEpidemicUrl(url), {
    signal: AbortSignal.timeout(25_000), redirect: "error", cache: "no-store",
  });
  const type = response.headers.get("content-type")?.split(";")[0] || "";
  if (response.status !== 200 || !response.body || Number(response.headers.get("content-length")) > MAX_BYTES ||
      !["audio/mpeg", "audio/mp3", "application/octet-stream"].includes(type)) {
    await response.body?.cancel();
    throw unavailable();
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > MAX_BYTES) { await reader.cancel(); throw unavailable(); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = Buffer.concat(chunks);
  if (bytes.length < 1024 || !(bytes.toString("ascii", 0, 3) === "ID3" || (bytes[0] === 255 && (bytes[1] & 224) === 224))) throw unavailable();
  return bytes;
}

async function checkPassage(source: Source) {
  const track = await epidemicTrack(source.userId, source.id);
  if (source.startMs && (!track.option.sourceSeconds || source.startMs >= track.option.sourceSeconds * 1000)) {
    throw new Error("ai_soundtrack_start_invalid");
  }
  return track;
}

// Reserve before calling the chargeable endpoint. Never silently retry a download
// with an uncertain result. Once issued, reuse the encrypted URL until storage succeeds.
async function reserve(source: Source) {
  assertCredentialEncryptionConfigured();
  const track = await checkPassage(source);
  const name = track.title + " — " + track.artists;
  const { data, error } = await assets().insert({
    account_id: source.userId, project_id: source.projectId, track_id: source.id,
    license_version: EPIDEMIC_LICENSE, name, attribution: track.artists + " / " + track.title + " / courtesy of Epidemic Sound",
  }).select(ASSET_FIELDS).single();
  if (error?.code === "23505") return null;
  if (error || !data) throw unavailable();
  let url: string;
  try {
    url = await downloadEpidemicTrack(source.userId, source.id);
  } catch (reason) {
    // Definitive refusals incur no charge. Network timeouts may have been billed.
    if (reason instanceof EpidemicError && [402, 429].includes(reason.status)) {
      await assets().delete().eq("id", data.id).is("encrypted_source", null).is("sha256", null);
    } else console.error("[epidemic] verify download before retry", { assetId: data.id });
    throw reason;
  }
  try {
    const encrypted = encryptToken(url);
    const saved = await assets().update({ encrypted_source: encrypted }).eq("id", data.id).select("id").single();
    if (saved.error) throw unavailable();
    return { ...data, encrypted_source: encrypted } as Asset;
  } catch {
    console.error("[epidemic] download issued but not persisted", { assetId: data.id });
    throw unavailable();
  }
}

async function readAsset(source: Source) {
  let asset = await findAsset(source);
  if (source.expectedSha256) {
    if (asset?.sha256 !== source.expectedSha256) throw unavailable();
    // A resumed render can bypass interactive selection. Recheck availability
    // through metadata only, never buy a replacement for a recorded source.
    await checkPassage(source);
  } else if (asset && source.startMs) {
    await checkPassage(source);
  }
  if (!asset) asset = await reserve(source);
  // A concurrent Story or Reel render may already be fetching the same track.
  for (let i = 0; i < 12 && !asset?.sha256 && !asset?.encrypted_source; i++) {
    await delay(500);
    asset = await findAsset(source);
  }
  if (!asset) throw unavailable();
  const path = asset.id + ".mp3";
  let bytes: Buffer;
  if (asset.sha256) {
    const { data, error } = await bucket().download(path);
    if (error || !data || data.size > MAX_BYTES) throw unavailable();
    bytes = Buffer.from(await data.arrayBuffer());
  } else {
    if (!asset.encrypted_source) throw unavailable();
    bytes = await downloadMp3(decryptToken(asset.encrypted_source));
    // Concurrent downloads from the same signed link are free and byte-identical.
    const stored = await bucket().upload(path, bytes, { contentType: "audio/mpeg", upsert: false });
    if (stored.error) {
      const existing = await bucket().download(path);
      if (existing.error || !existing.data || existing.data.size !== bytes.length ||
          !bytes.equals(Buffer.from(await existing.data.arrayBuffer()))) throw unavailable();
    }
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (asset.sha256 && asset.sha256 !== sha256) throw unavailable();
  if (!asset.sha256) {
    const saved = await assets().update({ sha256, encrypted_source: null }).eq("id", asset.id).select("id").single();
    if (saved.error) throw unavailable();
  }
  return { bytes, sha256, name: asset.name, attribution: asset.attribution };
}

export async function resolveEpidemicAudio(source: Source & { durationSeconds: 8 | 16 | 24 }): Promise<LoadedAiMediaSoundtrack> {
  if (source.startMs !== undefined && (!Number.isSafeInteger(source.startMs) || source.startMs < 0 || source.startMs > 86_400_000)) {
    throw new Error("ai_soundtrack_start_invalid");
  }
  if (!/^(?:booster|studio):[\w:.-]{1,190}$/.test(source.projectId)) throw unavailable();
  await assertEpidemicLicense(source.userId, source.actorAuthUserId);
  const { bytes, sha256, name, attribution } = await readAsset(source);
  const directory = await mkdtemp(join(tmpdir(), "inrcy-music-"));
  const fileName = source.id + ".mp3", absolutePath = join(directory, "source.mp3");
  const cleanup = () => rm(directory, { force: true, recursive: true });
  try {
    await writeFile(absolutePath, bytes, { mode: 0o600, flag: "wx" });
    return { id: source.id, license: "epidemic-sound-scale", name, attribution, moods: [],
      absolutePath, fileName, sizeBytes: bytes.length, sha256, durationSeconds: source.durationSeconds, cleanup };
  } catch (error) { await cleanup(); throw error; }
}

export async function expireEpidemicAudio(allowMissingTable = false) {
  const accounts = epidemicPreviewAccounts();
  if (accounts?.length === 0) return 0;
  const due = assets().select("id").lte("expires_at", new Date().toISOString());
  if (accounts) due.in("account_id", accounts);
  const result = await due.limit(100);
  if (allowMissingTable && result.error?.code === "PGRST205") return 0;
  if (result.error || !result.data) throw unavailable();
  const ids = result.data.map(row => row.id);
  if (!ids.length) return 0;
  const deleted = await bucket().remove(ids.map(id => id + ".mp3"));
  if (deleted.error) throw unavailable();
  const cleared = await assets().delete().in("id", ids);
  if (cleared.error) throw unavailable();
  return ids.length;
}
