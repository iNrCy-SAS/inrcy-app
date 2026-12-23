import { NextResponse } from "next/server";
import { assertBoosterSoundtrackAccess, normalizeBoosterSoundtrackId, normalizeBoosterSoundtrackByChannel } from "@/lib/boosterSoundtracks";
import { normalizeSoundtrackStarts, selectedSoundtrackStarts } from "@/lib/publicationSoundtrackStart";
import { jsonUserFacingError } from "@/lib/apiUserFacingErrors";
import { requireUser } from "@/lib/requireUser";
import { cleanupReplacedBoosterVideoStorage } from "@/lib/boosterVideoStorageCleanup";
import { preserveVideoAiContextReferenceOnDraftUpdate } from "@/lib/videoAiContextReference";
import { sanitizeHistoryStorageValue } from "@/lib/inrsend/historyStorageUrls";
import { canAccountUseStorageReference } from "@/lib/storageDeliveryPolicy";
import { buildMediaLibraryContentUrl } from "@/lib/mediaLibraryContentUrl";
import { getImageNormalizationSignature } from "@/lib/mediaImageNormalizationPolicy";

type BoosterEventType = "publish" | "publish_draft" | "review_mail" | "promo_mail";

type PublishDraftEventRow = {
  id: string | null;
  payload: unknown;
  created_at: string | null;
};

type PublishDraftMenuItem = {
  id: string;
  title: string;
  preview: string;
  channels: string[];
  savedAt: string;
};

const MAX_DRAFT_MENU_ITEMS = 30;
const DRAFT_MENU_SCAN_LIMIT = 100;
// Includes historical thumbnails and channel-specific video variants.
const MAX_DRAFT_MEDIA_LOOKUPS = 32;

function cleanDraftText(value: unknown, fallback = "") {
  const text = String(value || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text || fallback;
}

function parseDraftMenuLimit(value: string | null) {
  const parsed = Number.parseInt(String(value || ""), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 20;
  return Math.min(parsed, MAX_DRAFT_MENU_ITEMS);
}

function getDraftSavedAt(payload: Record<string, unknown>, createdAt: unknown) {
  const savedAt = String(payload.saved_at || "").trim();
  return Number.isFinite(Date.parse(savedAt)) ? savedAt : String(createdAt || "");
}

// Older drafts saved Storage signatures rather than workspace IDs. Renew media
// only on read, without rewriting the actual draft or the author's text.
async function restoreDraftMedia(payload: Record<string, unknown>, accountId: string) {
  const { imageDrafts, videoDraft } = payload;
  if (!imageDrafts && !videoDraft) return payload;
  let privateLookups = 0;
  const media = await sanitizeHistoryStorageValue({ imageDrafts, videoDraft }, {
    activeUserId: accountId,
    supabaseUrl: String(process.env.NEXT_PUBLIC_SUPABASE_URL || ""),
    allowReference: (bucket, path) => (bucket === "booster" || bucket === "inrcy-pro-media")
      && canAccountUseStorageReference(bucket, path, accountId),
    resolvePrivateUrl: async (bucket, path) => {
      // The persisted JSON is user-authored. Bound database fan-out and fail
      // the read as a whole rather than returning a partially restored draft.
      if (++privateLookups > MAX_DRAFT_MEDIA_LOOKUPS) throw new Error("draft_media_lookup_limit");
      // Do not turn arbitrary user-supplied paths into private download URLs.
      // The content endpoint also checks the active account on every read.
      const { supabaseAdmin } = await import("@/lib/supabaseAdmin");
      const { data, error } = await supabaseAdmin.from("pro_media_library")
        .select("id")
        .eq("user_id", accountId)
        .eq("bucket_name", bucket)
        .eq("storage_path", path)
        .eq("is_active", true)
        .eq("upload_status", "uploaded")
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      let mediaId = data?.id;
      if (!mediaId) {
        // A recovered image may reference the normalized copy, not its original.
        const variant = await supabaseAdmin.from("media_variants")
          .select("media_id")
          .eq("account_id", accountId)
          .eq("bucket_name", bucket)
          .eq("storage_path", path)
          .eq("purpose", "canonical")
          .eq("signature", getImageNormalizationSignature("canonical"))
          .eq("status", "ready")
          .limit(1)
          .maybeSingle();
        if (variant.error) throw variant.error;
        mediaId = variant.data?.media_id;
      }
      if (!mediaId) return null;
      const url = buildMediaLibraryContentUrl(mediaId);
      if (!url) throw new Error("draft_media_link_unavailable");
      return data ? url : url + "&variant=canonical";
    },
  });
  return { ...payload, ...media };
}

export async function GET(req: Request) {
  try {
    const { supabase, errorResponse, activeUserId } = await requireUser();
    if (errorResponse) return errorResponse;

    const url = new URL(req.url);
    const draftId = String(url.searchParams.get("draftId") || "").trim();
    const draftListRequested = url.searchParams.get("view") === "drafts";

    if (draftListRequested && !draftId) {
      const requestedLimit = parseDraftMenuLimit(url.searchParams.get("limit"));
      const { data, error } = await supabase
        .from("app_events")
        .select("id,payload,created_at")
        .eq("user_id", activeUserId)
        .eq("module", "booster")
        .eq("type", "publish_draft")
        .order("created_at", { ascending: false })
        .limit(DRAFT_MENU_SCAN_LIMIT);

      if (error) return jsonUserFacingError(error, { status: 500 });

      const drafts = ((data || []) as PublishDraftEventRow[])
        .map((row) => {
          const payload =
            row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
              ? (row.payload as Record<string, unknown>)
              : {};
          const channels = Array.isArray(payload.channels)
            ? Array.from(
                new Set(
                  payload.channels
                    .map((channel) => cleanDraftText(channel))
                    .filter(Boolean),
                ),
              )
            : [];
          return {
            id: String(row.id || ""),
            title: cleanDraftText(payload.title),
            preview: cleanDraftText(payload.preview || payload.content || payload.idea).slice(0, 180),
            channels,
            savedAt: getDraftSavedAt(payload, row.created_at),
          };
        })
        .filter((draft): draft is PublishDraftMenuItem => Boolean(draft.id))
        .sort((left: PublishDraftMenuItem, right: PublishDraftMenuItem) =>
          Date.parse(right.savedAt) - Date.parse(left.savedAt),
        )
        .slice(0, requestedLimit);

      return NextResponse.json(
        { ok: true, drafts },
        { headers: { "Cache-Control": "private, no-store, max-age=0" } },
      );
    }

    if (!draftId) {
      return NextResponse.json({ error: "Brouillon introuvable." }, { status: 400 });
    }

    const { data, error } = await supabase
      .from("app_events")
      .select("id,module,type,payload,created_at")
      .eq("user_id", activeUserId)
      .eq("id", draftId)
      .eq("module", "booster")
      .eq("type", "publish_draft")
      .maybeSingle();

    if (error) return jsonUserFacingError(error, { status: 500 });
    if (!data) return NextResponse.json({ error: "Brouillon introuvable." }, { status: 404 });

    const headers = { "Cache-Control": "private, no-store, max-age=0" };
    try {
      const payload = await restoreDraftMedia(data.payload || {}, activeUserId);
      return NextResponse.json({ ok: true, event: { ...data, payload }, payload }, { headers });
    } catch {
      return NextResponse.json({ error: "Les médias du brouillon sont momentanément indisponibles. Réessayez." }, { status: 503, headers });
    }
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
}

export async function POST(req: Request) {
  try {
    const { supabase, errorResponse, activeUserId, authUserId } = await requireUser();
    if (errorResponse) return errorResponse;
    const userId = activeUserId;
    const body = await req.json().catch(() => ({}));
    const type = body?.type as BoosterEventType;
    const payload = (body?.payload ?? {}) as Record<string, unknown>;
    const draftId = String(body?.draftId || "").trim();

    if (!type || !["publish", "publish_draft", "review_mail", "promo_mail"].includes(type)) {
      return NextResponse.json({ error: "Type d'action invalide." }, { status: 400 });
    }

    if (type === "publish_draft") {
      try {
        const id = normalizeBoosterSoundtrackId(payload.soundtrackId);
        const ids = normalizeBoosterSoundtrackByChannel(payload.soundtrackByChannel);
        if (payload.soundtrackStartMsByChannel !== undefined) {
          payload.soundtrackStartMsByChannel = selectedSoundtrackStarts(normalizeSoundtrackStarts(payload.soundtrackStartMsByChannel), ids, id);
        }
        await assertBoosterSoundtrackAccess(userId, authUserId, id, ...Object.values(ids));
      }
      catch { return NextResponse.json({ error: "Choisissez une musique iNrCy disponible, « Auto » ou « Aucune ».", code: "booster_soundtrack_invalid" }, { status: 400 }); }
    }

    if (type === "publish_draft" && draftId) {
      const { data: previousDraft } = await supabase
        .from("app_events")
        .select("payload")
        .eq("id", draftId)
        .eq("user_id", userId)
        .eq("module", "booster")
        .eq("type", "publish_draft")
        .maybeSingle();

      const nextPayload = preserveVideoAiContextReferenceOnDraftUpdate({
        previousPayload: previousDraft?.payload,
        nextPayload: payload,
      });

      const { data: updatedRows, error } = await supabase
        .from("app_events")
        .update({ payload: nextPayload })
        .eq("id", draftId)
        .eq("user_id", userId)
        .eq("module", "booster")
        .eq("type", "publish_draft")
        .select("id");
      const data = updatedRows?.[0] ?? null;

      if (error) return jsonUserFacingError(error, { status: 500 });
      if (!data) return NextResponse.json({ error: "Brouillon introuvable." }, { status: 404 });

      cleanupReplacedBoosterVideoStorage(userId, previousDraft?.payload, nextPayload).catch((cleanupError) => {
        console.warn("[Booster] draft video cleanup skipped", cleanupError);
      });

      return NextResponse.json({ ok: true, id: data.id });
    }

    const { data, error } = await supabase
      .from("app_events")
      .insert({
        user_id: userId,
        module: "booster",
        type,
        payload,
      })
      .select("id")
      .single();

    if (error) {
      return jsonUserFacingError(error, { status: 500 });
    }

    return NextResponse.json({ ok: true, id: data?.id || null });
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
}
