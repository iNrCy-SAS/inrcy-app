import "server-only";
import { requiresPremiumSocialAccess } from "@/lib/premiumSocialTypes";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { rowToInrAgentAction } from "@/lib/inrAgentActions";
import { rowToInrAgentScheduledAction } from "@/lib/inrAgentScheduledActions";
import { inrAgentPublicationVideoPolicy } from "@/lib/inrAgentPublicationChannelSelection";
import { scheduledPublicationPreflight } from "@/lib/inrAgentSchedulePreflight";
import { asRecord } from "@/lib/tsSafe";
import { normalizeTiktokPublicationSettings } from "@/app/api/booster/publish-now/publishNow.foundations";

type Row = Record<string, unknown>;
const ACTION_FIELDS = "id,status,payload,target_channels,updated_at,editorial_manually_prepared_at:metadata->>editorialManuallyPreparedAt";
const SCHEDULE_FIELDS = "id,status,payload,channels,scheduled_at,updated_at";
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter(v => typeof v === "string") : [];

// Match inrcy_set_agent_publication_channels. A channel omitted from the original
// dates gets the earliest row's defaults and media, with its saved overrides.
function newChannelPayload(template: Row, sourcePayload: Row) {
  const saved = asRecord(template.payload);
  const retained = { ...asRecord(saved.retainedPublicationPayload), ...sourcePayload };
  const publish = { ...asRecord(saved.publishPayload) };
  for (const key of ["postByChannel", "imagesByChannel", "videoByChannel", "mediaModeByChannel"]) {
    publish[key] = {
      ...asRecord(retained[key] ?? asRecord(retained.publishPayload)[key]),
      ...asRecord(publish[key]),
    };
  }
  for (const key of ["instagramPublicationSettings", "facebookPublicationSettings", "threadsPublicationSettings"]) {
    if (Object.hasOwn(retained, key)) publish[key] = retained[key];
  }
  return publish;
}

// A previously excluded channel may have no draft of its own. Neither the
// template of another scheduled row nor a generic preview proves it is ready.
async function editorialRefusal(accountId: string, source: Row, channels: string[], scheduled?: Row) {
  const original = asRecord(source.payload);
  if (!channels.length || (!source.editorial_manually_prepared_at && asRecord(original.editorialPlan).manualReview !== true)) return null;
  const { incompleteEditorialChannels } = await import("@/lib/inrAgentEditorialChannelRequirements");
  const incomplete = new Set(incompleteEditorialChannels(original, channels, accountId));
  if (scheduled) {
    // Paused rows dispatch their own snapshot. Missing maps in that snapshot
    // cannot be filled from the editable source during this check.
    const effective = { ...scheduled, editorialPlan: original.editorialPlan };
    for (const key of incompleteEditorialChannels(effective, channels, accountId)) incomplete.add(key);
  }
  if (!incomplete.size) return null;
  return NextResponse.json({
    error: "Vérifiez la préparation de la publication avant de la valider.",
    code: "INR_AGENT_EDITORIAL_INCOMPLETE", channels: [...incomplete],
  }, { status: 409 });
}

async function reactivatedChannelRefusal(accountId: string, stored: Row, fromSchedule: boolean, requested: string[], confirm: boolean) {
  const payload = asRecord(stored.payload);
  const linkedId = fromSchedule ? payload.sourceActionId ?? asRecord(payload.publishPayload).inrAgentActionId : stored.id;
  const sourceId = typeof linkedId === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(linkedId) ? linkedId.toLowerCase() : null;
  let source = stored;
  let rows = [stored];
  if (!fromSchedule && !["scheduled", "validated"].includes(String(stored.status)) &&
      !strings(asRecord(payload.scheduledExecution).scheduledActionIds).length) {
    if (!confirm) return null;
    const held = strings(asRecord(payload.publicationChannelSelection).unvalidatedChannels);
    return editorialRefusal(accountId, stored, requested.filter(channel => held.includes(channel)));
  }
  if (sourceId) {
    if (fromSchedule) {
      const action = await supabaseAdmin.from("inr_agent_actions").select(ACTION_FIELDS)
        .eq("user_id", accountId).eq("id", sourceId).maybeSingle();
      if (action.error) throw action.error;
      if (!action.data) return NextResponse.json({ error: "Publication introuvable." }, { status: 404 });
      source = action.data;
    }
    const schedules = await supabaseAdmin.from("inr_agent_scheduled_actions").select(SCHEDULE_FIELDS, { count: "exact" })
      .eq("user_id", accountId).or(`payload->>sourceActionId.eq.${sourceId},payload->publishPayload->>inrAgentActionId.eq.${sourceId}`)
      .order("scheduled_at").order("id");
    if (schedules.error || !schedules.data || (schedules.count != null && schedules.count !== schedules.data.length)) {
      throw new Error("scheduled_selection_read_failed");
    }
    rows = schedules.data.filter(row => row.status !== "cancelled" || asRecord(row.payload).publicationChannelSelectionPaused === true);
  }
  if (!rows.length) return null;
  const original = asRecord(source.payload);
  const selection = asRecord(original.publicationChannelSelection);
  const unvalidated = strings(selection.unvalidatedChannels);
  const selected = requested.filter(channel => confirm || !unvalidated.includes(channel));
  const covered = new Set<string>();
  for (const row of rows) {
    const saved = asRecord(row.payload);
    // Older rows can still list a channel whose delivery was suspended by
    // the saved selection. Confirming it makes the content live again.
    const previous = asRecord(saved.publicationChannelSelection);
    const inactive = previous.version === 1
      ? [...strings(previous.excludedChannels), ...strings(previous.pendingChannels), ...strings(previous.unvalidatedChannels)]
      : [];
    const active = row.status === "scheduled" ? strings(row.channels).filter(channel => !inactive.includes(channel)) : [];
    const scope = strings(Array.isArray(saved.publicationChannelSelectionRowChannels)
      ? saved.publicationChannelSelectionRowChannels : row.channels);
    scope.forEach(channel => covered.add(channel));
    const reactivated = selected.filter(channel => scope.includes(channel) && !active.includes(channel));
    if (!reactivated.length) continue;
    const publish = asRecord(saved.publishPayload);
    const incomplete = await editorialRefusal(accountId, source, reactivated, publish);
    if (incomplete) return incomplete;
    const refusal = await scheduledPublicationPreflight(accountId, publish, reactivated);
    if (refusal) return NextResponse.json(refusal, { status: 400 });
  }

  const prepared = new Set([
    ...strings(source.target_channels), ...strings(selection.availableChannels), ...strings(original.selectedChannels),
    ...strings(original.channels), ...strings(original.boosterChannels), ...strings(asRecord(original.publishPayload).channels),
  ]);
  const added = selected.filter(channel => !covered.has(channel) && prepared.has(channel));
  if (!added.length) return null;
  const publish = newChannelPayload(rows[0], original);
  const incomplete = await editorialRefusal(accountId, source, added, publish);
  if (incomplete) return incomplete;
  const refusal = await scheduledPublicationPreflight(accountId, publish, added);
  return refusal ? NextResponse.json(refusal, { status: 400 }) : null;
}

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
    const stored = args.scheduledActionId
      ? await supabaseAdmin.from("inr_agent_scheduled_actions").select(SCHEDULE_FIELDS)
          .eq("user_id", args.userId).eq("id", id).maybeSingle()
      : await supabaseAdmin.from("inr_agent_actions").select(ACTION_FIELDS)
          .eq("user_id", args.userId).eq("id", id).maybeSingle();
    if (stored.error) return NextResponse.json({ error: "Enregistrement des canaux indisponible. Réessayez dans un instant." }, { status: 503 });
    if (!stored.data) return NextResponse.json({ error: "Publication introuvable." }, { status: 404 });
    const policy = inrAgentPublicationVideoPolicy(stored.data.payload);
    if (args.channels.some(policy.blocked)) {
      return NextResponse.json({ error: "Cette vidéo est indisponible ou incompatible avec un canal sélectionné.", code: "inr_agent_video_channel_incompatible" }, { status: 409 });
    }
    if (stored.data.updated_at && Date.parse(stored.data.updated_at) !== Date.parse(args.expectedUpdatedAt)) {
      return NextResponse.json({ error: "La publication a changé. Actualisez puis réessayez.", code: "stale" }, { status: 409 });
    }
    try {
      const refusal = await reactivatedChannelRefusal(args.userId, stored.data, Boolean(args.scheduledActionId), args.channels, args.confirmPending === true);
      if (refusal) return refusal;
    } catch {
      console.error("[inr-agent] channel selection preflight unavailable");
      return NextResponse.json({ error: "Enregistrement des canaux indisponible. Réessayez dans un instant.", code: "INR_AGENT_SCHEDULE_UNAVAILABLE" }, { status: 503 });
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
