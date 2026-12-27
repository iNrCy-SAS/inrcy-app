import { NextResponse } from "next/server";

import { requireUser } from "@/lib/requireUser";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { fetchTiktokCreatorInfo } from "@/lib/tiktokOAuth";
import { TikTokCreatorInfoError, tiktokCreatorInfoFailureResponse } from "@/lib/tiktokCreatorInfo";
import { isTiktokIntegrationActive, readTiktokIntegration, readTiktokSettingsWithOAuth } from "@/lib/tiktokRouteStorage";
import { asRecord, asString } from "@/lib/tsSafe";
import { getOrganicTiktokAccessToken } from "@/lib/tiktokTokenRefresh";
import { IntegrationTokenRefreshLockError } from "@/lib/integrationTokenRefreshLock";

function asBoolean(value: unknown) {
  return value === true;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}



async function getTiktokAccessToken(userId: string, rowLike: unknown) {
  return getOrganicTiktokAccessToken({ supabase: supabaseAdmin, userId, snapshot: asRecord(rowLike), skewSeconds: 120 });
}

function normalizePrivacyOptions(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => (asString(item) || "").trim()).filter(Boolean);
}

export async function GET() {
  const { errorResponse, activeUserId } = await requireUser();
  if (errorResponse) return errorResponse;

  const [integration, settingsResult] = await Promise.all([
    readTiktokIntegration(supabaseAdmin, activeUserId),
    readTiktokSettingsWithOAuth(supabaseAdmin, activeUserId),
  ]);

  if (!isTiktokIntegrationActive(integration)) {
    return NextResponse.json({ ok: false, error: "TikTok à connecter avant publication." }, { status: 409 });
  }

  let creatorInfo: Record<string, unknown>;
  try {
    const accessToken = await getTiktokAccessToken(activeUserId, integration);
    if (!accessToken) {
      return NextResponse.json({ ok: false, error: "Connexion TikTok expirée. Reconnecte TikTok dans Canaux." }, { status: 401 });
    }
    creatorInfo = await fetchTiktokCreatorInfo(accessToken);
  } catch (error) {
    if (error instanceof IntegrationTokenRefreshLockError) {
      // No provider permissions have been verified. Never invent defaults or request a reconnect.
      return NextResponse.json(
        { ok: false, error: error.message, code: "TIKTOK_TEMPORARILY_UNAVAILABLE", reason: error.code, retryable: true },
        { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } },
      );
    }
    if (!(error instanceof TikTokCreatorInfoError)) throw error;
    const failure = tiktokCreatorInfoFailureResponse(error);
    console.warn("[tiktok] creator info unavailable", {
      status: error.status,
      code: error.code,
      retryable: error.retryable,
    });
    return NextResponse.json(
      { ok: false, error: failure.message, code: failure.code },
      { status: failure.status, headers: failure.retryAfter ? { "Retry-After": failure.retryAfter } : {} },
    );
  }
  const normalized = {
    accountKey:
      settingsResult.tiktok.openId ||
      integration?.resource_id ||
      asString(creatorInfo.creator_username) ||
      asString(creatorInfo.username),
    username: settingsResult.tiktok.username || asString(creatorInfo.creator_username) || asString(creatorInfo.username),
    displayName: settingsResult.tiktok.displayName || asString(creatorInfo.creator_nickname) || asString(creatorInfo.display_name),
    avatarUrl: settingsResult.tiktok.avatarUrl || asString(creatorInfo.creator_avatar_url) || null,
    privacyLevelOptions: normalizePrivacyOptions(creatorInfo.privacy_level_options),
    commentDisabled: asBoolean(creatorInfo.comment_disabled),
    duetDisabled: asBoolean(creatorInfo.duet_disabled),
    stitchDisabled: asBoolean(creatorInfo.stitch_disabled),
    maxVideoDurationSeconds: asNumber(creatorInfo.max_video_post_duration_sec),
    raw: creatorInfo,
  };

  return NextResponse.json({ ok: true, creatorInfo: normalized });
}
