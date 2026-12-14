import { isMetaChannelPilotEnabledForActorAndAccount, metaChannelPilotDeniedResponse } from "@/lib/metaChannelRolloutServer";
import { NextResponse } from "next/server";

import {
  isEditableChannelPublicUrlChannel,
  normalizeChannelPublicUrl,
  type EditableChannelPublicUrlChannel,
  type LinkedinPublicUrlTarget,
} from "@/lib/channelPublicUrl";
import { jsonUserFacingError } from "@/lib/apiUserFacingErrors";
import { log } from "@/lib/observability/logger";
import { requireUser } from "@/lib/requireUser";
import { syncSitePresenceIntegrations } from "@/lib/sitePresenceSync";
import { clearAllToolCaches } from "@/lib/statsCache";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { asRecord, asString } from "@/lib/tsSafe";

type IntegrationUrlMapping = {
  provider: string;
  source: string;
  product: string;
  metaKey: string;
};

const CHANNEL_PUBLIC_URL_INTEGRATION_MAPPINGS: Partial<
  Record<EditableChannelPublicUrlChannel, IntegrationUrlMapping>
> = {
  gmb: { provider: "google", source: "gmb", product: "gmb", metaKey: "url" },
  facebook: { provider: "facebook", source: "facebook", product: "facebook", metaKey: "page_url" },
  instagram: { provider: "instagram", source: "instagram", product: "instagram", metaKey: "profile_url" },
  threads: { provider: "threads", source: "threads", product: "threads", metaKey: "profile_url" },
  bluesky: { provider: "bluesky", source: "bluesky", product: "bluesky", metaKey: "profile_url" },
  dailymotion: { provider: "dailymotion", source: "dailymotion", product: "dailymotion", metaKey: "profile_url" },
  snapchat: { provider: "snapchat", source: "snapchat", product: "snapchat", metaKey: "profile_url" },
  linkedin: { provider: "linkedin", source: "linkedin", product: "linkedin", metaKey: "profile_url" },
  tiktok: { provider: "tiktok", source: "tiktok", product: "tiktok", metaKey: "profile_url" },
  youtube_shorts: { provider: "youtube", source: "youtube_shorts", product: "youtube_shorts", metaKey: "channel_url" },
  x: { provider: "x", source: "x", product: "x", metaKey: "profile_url" },
};

function updateChannelSettings(
  root: Record<string, unknown>,
  channel: EditableChannelPublicUrlChannel,
  url: string,
  target: LinkedinPublicUrlTarget,
) {
  const next = { ...root };

  if (channel === "site_web") {
    const current = asRecord(root.site_web);
    next.site_web = { ...current, url, domain: new URL(url).hostname };
    return next;
  }

  const current = asRecord(root[channel]);
  switch (channel) {
    case "gmb":
    case "facebook":
    case "instagram":
    case "threads":
      next[channel] = { ...current, url };
      break;
    case "snapchat":
    case "bluesky":
    case "dailymotion":
      next[channel] = { ...current, profileUrl: url, url };
      break;
    case "linkedin": {
      const organizationSelected = Boolean(asString(current.orgId));
      next.linkedin = target === "organization"
        ? { ...current, orgUrl: url, ...(organizationSelected ? { url } : {}) }
        : { ...current, profileUrl: url, ...(!organizationSelected ? { url } : {}) };
      break;
    }
    case "tiktok":
      next.tiktok = { ...current, profileUrl: url };
      break;
    case "youtube_shorts":
      next.youtube_shorts = { ...current, channelUrl: url };
      break;
    case "pinterest":
      next.pinterest = { ...current, publicProfileUrl: url, profileUrl: url };
      break;
    case "x":
      next.x = { ...current, profileUrl: url, url };
      break;
  }

  return next;
}

async function updateIntegrationSourceOfTruth(
  userId: string,
  channel: Exclude<EditableChannelPublicUrlChannel, "site_web">,
  url: string,
  target: LinkedinPublicUrlTarget,
) {
  const mapping = CHANNEL_PUBLIC_URL_INTEGRATION_MAPPINGS[channel];
  if (!mapping) throw new Error("Canal non pris en charge.");

  const { data, error } = await supabaseAdmin
    .from("integrations")
    .select("id,meta,updated_at")
    .eq("user_id", userId)
    .eq("provider", mapping.provider)
    .eq("source", mapping.source)
    .eq("product", mapping.product)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  const integration = asRecord(data);
  const integrationId = asString(integration.id);
  // A public link may be prepared before OAuth. Once an integration exists,
  // its metadata is updated too so a refresh cannot restore an auto-detected
  // value over the professional's correction.
  if (!integrationId) return false;

  const metaKey = channel === "linkedin" && target === "organization"
    ? "org_url"
    : mapping.metaKey;
  const nextMeta = { ...asRecord(integration.meta), [metaKey]: url };
  let write = supabaseAdmin
    .from("integrations")
    .update({ meta: nextMeta, updated_at: new Date().toISOString() })
    .eq("id", integrationId)
    .eq("user_id", userId);
  // A concurrent OAuth refresh can rotate the profile identity and grant metadata.
  const social = channel === "snapchat" || channel === "bluesky" || channel === "dailymotion";
  if (social && integration.updated_at) write = write.eq("updated_at", integration.updated_at);
  const { data: updatedIntegration, error: updateError } = await write.select("id").maybeSingle();
  if (updateError) throw updateError;
  if (social && !updatedIntegration) throw Object.assign(new Error("Le profil a changé. Rechargez ce canal avant de réessayer."), { status: 409 });
  return asString(asRecord(updatedIntegration).id) === integrationId;
}

export async function PATCH(request: Request) {
  const { supabase, activeUserId, authUserId, errorResponse } = await requireUser();
  if (errorResponse) return errorResponse;

  try {
    const raw = await request.json().catch(() => null);
    const body = asRecord(raw);
    if (body.accountId !== undefined && body.accountId !== activeUserId || body.actorUserId !== undefined && body.actorUserId !== authUserId) {
      return NextResponse.json({ ok: false, error: "Le compte actif a changé.", errorCode: "account_changed" }, { status: 409 });
    }
    const channel = body.channel;
    if (channel === "threads" && !await isMetaChannelPilotEnabledForActorAndAccount(supabaseAdmin, activeUserId)) return metaChannelPilotDeniedResponse();
    if (!isEditableChannelPublicUrlChannel(channel)) {
      return NextResponse.json(
        { ok: false, error: "Canal invalide.", errorCode: "invalid_channel" },
        { status: 400 },
      );
    }

    if (channel === "x" && !await (await import("@/lib/xChannelAccess")).hasXChannelAccess(activeUserId, authUserId)) {
      return NextResponse.json({ ok: false, errorCode: "x_premium_required", error: "L’accès à X nécessite le pack Premium pour les nouveaux abonnés." }, { status: 403 });
    }
    if (channel === "bluesky" || channel === "snapchat" || channel === "dailymotion") {
      const { hasPremiumSocialAccess } = await import("@/lib/premiumSocialAccess");
      if (!await hasPremiumSocialAccess(activeUserId, [channel], authUserId)) {
        return NextResponse.json({ ok: false, errorCode: "premium_required", error: "Un abonnement Premium actif est requis." }, { status: 403 });
      }
      const { isAppBubbleEnabledForUser } = await import("@/lib/appBubbleAccessServer");
      if (!await isAppBubbleEnabledForUser(supabaseAdmin, activeUserId, channel, channel === "snapchat")) {
        return NextResponse.json({ ok: false, errorCode: "bubble_access_disabled", error: "Ce canal est désactivé." }, { status: 403 });
      }
      if (body.target != null && body.target !== "profile") {
        return NextResponse.json({ ok: false, errorCode: "invalid_target", error: "Choisissez un profil public." }, { status: 400 });
      }
    }

    const target: LinkedinPublicUrlTarget = body.target === "organization"
      ? "organization"
      : "profile";
    const normalized = normalizeChannelPublicUrl(channel, body.url, target);
    if (!normalized.ok) {
      return NextResponse.json(
        { ok: false, error: "Le lien public est invalide pour ce canal.", errorCode: normalized.code },
        { status: 400 },
      );
    }

    let mirrorSynced = true;
    let sourceOfTruthUpdated = false;
    // Pinterest reads the professional's link from the channel settings.
    if (channel !== "site_web" && channel !== "pinterest") {
      sourceOfTruthUpdated = await updateIntegrationSourceOfTruth(activeUserId, channel, normalized.url, target);
    }

    try {
      const { data: currentConfig, error: readError } = await supabaseAdmin
        .from("pro_tools_configs")
        .select("settings")
        .eq("user_id", activeUserId)
        .maybeSingle();
      if (readError) throw readError;

      const root = asRecord(asRecord(currentConfig).settings);
      const settings = updateChannelSettings(root, channel, normalized.url, target);
      const { error: writeError } = await supabaseAdmin
        .from("pro_tools_configs")
        .upsert({ user_id: activeUserId, settings }, { onConflict: "user_id" });
      if (writeError) throw writeError;
    } catch (mirrorError) {
      // Once provider metadata (the canonical source for connected social
      // channels) is committed, reporting a 500 would invite a misleading
      // retry even though the requested URL is already active. The mirror is
      // still mandatory when no provider row exists and for site_web, where
      // pro_tools_configs is itself the source of truth.
      if (!sourceOfTruthUpdated) throw mirrorError;
      mirrorSynced = false;
      log.warn("channel_public_url_mirror_sync_failed", {
        user_id: activeUserId,
        channel,
        error: mirrorError instanceof Error ? mirrorError.message : String(mirrorError || ""),
      });
    }

    if (channel === "site_web") {
      try {
        await syncSitePresenceIntegrations(activeUserId);
      } catch (syncError) {
        log.warn("channel_public_url_site_presence_sync_failed", {
          user_id: activeUserId,
          channel,
          error: syncError instanceof Error ? syncError.message : String(syncError || ""),
        });
      }
    }

    await clearAllToolCaches(supabase, activeUserId);
    return NextResponse.json({ ok: true, url: normalized.url, mirrorSynced });
  } catch (error) {
    const status = Number(asRecord(error).status) || 500;
    return jsonUserFacingError(error, {
      status,
      fallback: "Impossible d’enregistrer ce lien pour le moment.",
    });
  }
}
