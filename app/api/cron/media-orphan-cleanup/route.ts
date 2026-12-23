import { NextResponse } from "next/server";
import { purgeExpiredGeneratedAiMediaDrafts } from "@/lib/aiGeneratedMediaRegistry";
import { purgeExpiredAiMediaProviderImages } from "@/lib/aiMediaProviderImageCleanup";
import { purgeExpiredAiMediaCharacterVoices } from "@/lib/aiMediaCharacterVoiceStorage";
import { purgeExpiredAiMediaCompositionObjects } from "@/lib/aiMediaCompositionRecovery";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isMediaReferencedByPublishedContent } from "@/lib/publishedMediaRetention";
import { activePublicationMedia } from "@/lib/activePublicationMedia";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function isAuthorizedCron(request: Request) {
  const secret =
    process.env.VERCEL_CRON_SECRET || process.env.CRON_SECRET || "";
  if (!secret) return false;
  const authorization = request.headers.get("authorization") || "";
  const bearer = authorization.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : "";
  const headerSecret = (request.headers.get("x-cron-secret") || "").trim();
  const querySecret = new URL(request.url).searchParams.get("secret") || "";
  return (
    bearer === secret || headerSecret === secret || querySecret === secret
  );
}

async function runCleanup(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ ok: false, error: "Non autorisé." }, { status: 401 });
  }

  const generatedDrafts = await purgeExpiredGeneratedAiMediaDrafts({
    limit: 50,
  }).catch((error) => ({
    inspected: 0,
    discarded: 0,
    accepted: 0,
    errors: [
      {
        mediaId: "ai-generated-drafts",
        error: error instanceof Error ? error.message : String(error),
      },
    ],
  }));

  const providerImages = await purgeExpiredAiMediaProviderImages().catch(() => ({
    inspected: 0, removed: 0, errors: ["provider_temp_cleanup_failed"],
  }));
  const characterVoices = await purgeExpiredAiMediaCharacterVoices().catch(() => ({
    inspected: 0, removed: 0, errors: ["voice_cleanup_failed"],
  }));
  const klingVoices = String(process.env.KLING_API_KEY || "").trim()
    ? await import("@/lib/aiVideoProviderKling").then(module => module.purgeExpiredKlingCustomVoices()).catch(() => ({
        removed: 0, errors: ["kling_temporary_voice_cleanup_deferred"],
      }))
    : { removed: 0, errors: [] as string[] };
  const compositionObjects = await purgeExpiredAiMediaCompositionObjects().then(
    (removed) => ({ removed, errors: [] as string[] }),
    () => ({ removed: 0, errors: ["composition_cleanup_failed"] }),
  );

  const now = new Date().toISOString();
  const candidates = await supabaseAdmin
    .from("pro_media_library")
    .select(
      "id,user_id,bucket_name,storage_path,canonical_bucket_name,canonical_storage_path",
    )
    .eq("source", "booster_workspace")
    .eq("is_active", true)
    .is("original_deleted_at", null)
    .not("original_retention_until", "is", null)
    .lte("original_retention_until", now)
    .limit(50);
  if (candidates.error) throw candidates.error;

  let removed = 0;
  let retained = 0;
  const activeByAccount = new Map<string, Awaited<ReturnType<typeof activePublicationMedia>>>();
  const errors: Array<{ mediaId: string; error: string }> = [];

  for (const media of candidates.data || []) {
    const mediaId = String(media.id || "");
    if (!mediaId) continue;
    try {
      const associations = await supabaseAdmin
        .from("publication_workspace_media")
        .select("media_id", { count: "exact", head: true })
        .eq("media_id", mediaId);
      if (associations.error) throw associations.error;

      // Published images may only reference a normalized variant, not the source.
      const variants = await supabaseAdmin
        .from("media_variants")
        .select("id,bucket_name,storage_path")
        .eq("media_id", mediaId)
        .eq("account_id", media.user_id)
        .neq("status", "removed");
      if (variants.error) throw variants.error;

      const candidate = {
        ...media,
        variant_storage_paths: (variants.data || []).map(variant => String(variant.storage_path || "")).filter(Boolean),
      };
      if (!associations.count) {
        const active = activeByAccount.get(media.user_id) ?? await activePublicationMedia(supabaseAdmin, media.user_id, false);
        activeByAccount.set(media.user_id, active);
        if (active.media(candidate)) {
          // Keep the retention date so the orphan can be reclaimed after dispatch.
          retained += 1;
          continue;
        }
      }
      if ((associations.count || 0) > 0 || await isMediaReferencedByPublishedContent(supabaseAdmin, candidate)) {
        retained += 1;
        const reset = await supabaseAdmin
          .from("pro_media_library")
          .update({ original_retention_until: null })
          .eq("id", mediaId)
          .eq("user_id", media.user_id);
        if (reset.error) throw reset.error;
        continue;
      }

      const pathsByBucket = new Map<string, Set<string>>();
      const addPath = (bucketValue: unknown, pathValue: unknown) => {
        const bucket = String(bucketValue || "").trim();
        const storagePath = String(pathValue || "").trim();
        if (!bucket || !storagePath) return;
        if (!pathsByBucket.has(bucket)) pathsByBucket.set(bucket, new Set());
        pathsByBucket.get(bucket)?.add(storagePath);
      };
      addPath(media.bucket_name, media.storage_path);
      addPath(media.canonical_bucket_name, media.canonical_storage_path);
      for (const variant of variants.data || []) {
        addPath(variant.bucket_name, variant.storage_path);
      }

      for (const [bucket, paths] of pathsByBucket) {
        const deletion = await supabaseAdmin.storage
          .from(bucket)
          .remove(Array.from(paths));
        if (deletion.error) throw deletion.error;
      }

      const markedVariants = await supabaseAdmin
        .from("media_variants")
        .update({
          status: "removed",
          error_code: "orphan_retention_expired",
          error_message: "Média détaché supprimé après le délai de récupération.",
        })
        .eq("media_id", mediaId)
        .eq("account_id", media.user_id);
      if (markedVariants.error) throw markedVariants.error;

      const markedMedia = await supabaseAdmin
        .from("pro_media_library")
        .update({
          is_active: false,
          upload_status: "removed",
          publication_status: "removed",
          original_deleted_at: now,
          original_retention_until: null,
        })
        .eq("id", mediaId)
        .eq("user_id", media.user_id);
      if (markedMedia.error) throw markedMedia.error;
      removed += 1;
    } catch (error) {
      errors.push({
        mediaId,
        error:
          error instanceof Error ? error.message : "Nettoyage du média impossible.",
      });
    }
  }

  return NextResponse.json({
    ok: errors.length === 0 && generatedDrafts.errors.length === 0 && providerImages.errors.length === 0 && compositionObjects.errors.length === 0 && klingVoices.errors.length === 0,
    inspected: candidates.data?.length || 0,
    removed,
    retained,
    errors,
    generatedDrafts,
    providerImages,
    characterVoices,
    klingVoices,
    compositionObjects,
  });
}

export async function GET(request: Request) {
  try {
    return await runCleanup(request);
  } catch (error) {
    console.error("[media-pipeline] orphan cleanup failed", error);
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Nettoyage des médias orphelins impossible.",
      },
      { status: 500 },
    );
  }
}

export const POST = GET;
