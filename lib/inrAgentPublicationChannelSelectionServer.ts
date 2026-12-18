import "server-only";
import { requiresPremiumSocialAccess } from "@/lib/premiumSocialTypes";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { rowToInrAgentAction } from "@/lib/inrAgentActions";
import { rowToInrAgentScheduledAction } from "@/lib/inrAgentScheduledActions";
import { inrAgentPublicationVideoPolicy } from "@/lib/inrAgentPublicationChannelSelection";
import { normalizeTiktokPublicationSettings } from "@/app/api/booster/publish-now/publishNow.foundations";

export async function saveAgentPublicationChannels(args: {
  userId: string; actorAuthUserId: string; actionId?: string | null; scheduledActionId?: string | null;
  channels: unknown; expectedUpdatedAt: unknown;
  tiktokPublicationSettings?: unknown;
  confirmPending?: boolean;
}) {
  if (!Array.isArray(args.channels) || args.channels.length > 20 || args.channels.some(value => typeof value !== "string")
    || typeof args.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(args.expectedUpdatedAt))) {
    return NextResponse.json({ error: "Sélection de canaux invalide." }, { status: 400 });
  }
  if (args.channels.includes("x") && !await (await import("@/lib/xChannelAccess")).hasXChannelAccess(args.userId, args.actorAuthUserId)) {
    return NextResponse.json({ error: "X nécessite le pack Premium pour les nouveaux inscrits.", code: "x_premium_required" }, { status: 403 });
  }
  if (args.channels.some(requiresPremiumSocialAccess) &&
      !await (await import("@/lib/premiumSocialAccess")).hasPremiumSocialAccess(args.userId, args.channels, args.actorAuthUserId)) {
    return NextResponse.json({ error: "Snapchat et Dailymotion nécessitent un abonnement Premium actif.", code: "premium_required" }, { status: 403 });
  }
  const tiktokSettings = args.tiktokPublicationSettings ? normalizeTiktokPublicationSettings(args.tiktokPublicationSettings) : null;
  if (args.tiktokPublicationSettings && !tiktokSettings) return NextResponse.json({ error: "Paramètres TikTok invalides." }, { status: 400 });
  const id = args.scheduledActionId || args.actionId;
  if (id && args.channels.length) {
    // The RPC still checks expectedUpdatedAt under lock. Never trust a client
    // reconstruction of the preflight or a stale editorial plan.
    const stored = await supabaseAdmin.from(args.scheduledActionId ? "inr_agent_scheduled_actions" : "inr_agent_actions")
      .select("payload").eq("user_id", args.userId).eq("id", id).maybeSingle();
    if (stored.error) return NextResponse.json({ error: "Enregistrement des canaux indisponible. Réessayez dans un instant." }, { status: 503 });
    if (!stored.data) return NextResponse.json({ error: "Publication introuvable." }, { status: 404 });
    const policy = inrAgentPublicationVideoPolicy(stored.data.payload);
    if (args.channels.some(policy.blocked)) {
      return NextResponse.json({ error: "Cette vidéo est indisponible ou incompatible avec un canal sélectionné.", code: "inr_agent_video_channel_incompatible" }, { status: 409 });
    }
  }
  const { data, error } = await supabaseAdmin.rpc("inrcy_set_agent_publication_channels", {
    p_user_id: args.userId, p_action_id: args.actionId || null,
    p_scheduled_action_id: args.scheduledActionId || null,
    p_channels: args.channels, p_expected_updated_at: args.expectedUpdatedAt,
    p_tiktok_settings: tiktokSettings?.musicUsageConfirmed && args.confirmPending === true
      && args.actionId && args.channels.includes("tiktok")
      ? { ...tiktokSettings, inrAgentReviewActionId: args.actionId } : tiktokSettings,
    p_confirm_pending: args.confirmPending === true,
  });
  if (error) {
    console.error("[inr-agent] channel selection failed", { code: error.code });
    return NextResponse.json({ error: "Enregistrement des canaux indisponible. Réessayez dans un instant." }, { status: 503 });
  }
  const result = data as { outcome?: string; action?: Record<string, unknown>; scheduledActions?: Record<string, unknown>[] } | null;
  if (result?.outcome !== "saved") {
    const messages: Record<string, string> = {
      not_found: "Publication introuvable.",
      stale: "La publication a changé. Actualisez puis réessayez.",
      publication_started: "La diffusion a commencé : les canaux ne peuvent plus être modifiés.",
      schedule_due: "L’heure de diffusion est atteinte. Vérifiez le statut de la publication.",
      schedule_cancelled: "Cette programmation a été annulée.",
      schedule_missing: "La programmation doit être vérifiée avant de modifier les canaux.",
      dailymotion_audience_required: "Indiquez si la vidéo Dailymotion est destinée aux enfants.",
      tiktok_settings_required: "Validez les paramètres TikTok avant de réactiver ce canal.",
      channel_empty: "Canal vide : générez son contenu dans le bloc Contenu avant de valider.",
    };
    return NextResponse.json({ error: messages[result?.outcome || ""] || "Sélection de canaux invalide.", code: result?.outcome }, { status: result?.outcome === "not_found" ? 404 : 409 });
  }
  return NextResponse.json({
    saved: true,
    action: result.action ? rowToInrAgentAction(result.action) : null,
    scheduledActions: (result.scheduledActions || []).map(row => rowToInrAgentScheduledAction(row)),
  });
}
