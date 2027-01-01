import { requiresPremiumSocialAccess } from "@/lib/premiumSocialTypes";
import { canDeferInrAgentProviderReview, filterInrAgentPublicationChannels, inrAgentManualReviewPublicationChannels, pendingInrAgentPublicationChannels, unvalidatedInrAgentPublicationChannels } from "@/lib/inrAgentPublicationChannelSelection";
import { isMetaChannelPilotEnabledForAccount, isMetaChannelPilotEnabledForActorAndAccount, metaChannelPilotDeniedResponse } from "@/lib/metaChannelRolloutServer";
import { NextResponse } from "next/server";
import { resolveInrAgentActionRequest } from "@/lib/inrAgentRequest";
import { rowToInrAgentAction } from "@/lib/inrAgentActions";
import { rowToInrAgentScheduledAction } from "@/lib/inrAgentScheduledActions";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { captureApiException } from "@/lib/observability/sentry";
import { withApi } from "@/lib/observability/withApi";
import { getDashboardEditionForAccountId, premiumRequiredApiResponse } from "@/lib/dashboardEditionServer";
import { isStandardAgentActionDescriptor } from "@/lib/standardAgentPolicy";
import { inrAgentPublicationNeedsRevisionReview, resolveInrAgentPublicationRevisionPlan } from "@/lib/inrAgentPublicationRevision";
import { ACTION_SELECT, SCHEDULED_ACTION_SELECT, EDITORIAL_VALIDATION_EXPIRED_MESSAGE, schedulableStatuses, asRecord, cleanText, sanitizeFutureDate, sanitizeAutomaticScheduledDate, normalizeScheduleSelections, isMissingTableError, normalizeBoosterChannels, isManualEditorialPublicationAction } from "@/lib/inrAgentSchedulePolicy";
import { scheduleValidatedInrAgentAction } from "@/lib/inrAgentScheduleService";
import { INR_AGENT_ADMIN_PUBLISH_MODE, inrAgentAdminMarkerMatchesOptIn, readInrAgentAdminAutomaticPublish } from "@/lib/inrAgentAdminPublishPolicy";
import { isInrAgentAdminAutomaticPublicationAuthorized } from "@/lib/inrAgentAdminPublishServer";

export const runtime = "nodejs";
export const maxDuration = 90;

async function scheduleAgentActionHandler(request: Request) {
  const context = await resolveInrAgentActionRequest(request);
  if (context.errorResponse) return context.errorResponse;
  const { userId: activeUserId, isCron, body } = context;
  const standardMode =
    (await getDashboardEditionForAccountId(activeUserId)) === "standard";
  const automaticExecution = body?.executionSource === "automatic";
  const confirmExistingPlan = body?.confirmExistingPlan === true;
  if (automaticExecution && !isCron) {
    return NextResponse.json(
      { error: "La publication automatique est réservée au moteur iNr’Agent." },
      { status: 403 },
    );
  }
  const actionId = cleanText(body?.actionId, 120);
  let scheduledAt = automaticExecution
    ? sanitizeAutomaticScheduledDate(body?.scheduledAt)
    : sanitizeFutureDate(body?.scheduledAt);
  let scheduleSelections = normalizeScheduleSelections(body?.scheduleSelections);
  if (!automaticExecution && !confirmExistingPlan && body?.scheduleSelections != null &&
      (!Array.isArray(body.scheduleSelections) || scheduleSelections.length !== body.scheduleSelections.length)) {
    return NextResponse.json({
      code: "INR_AGENT_CHANNEL_REVIEW_REQUIRED",
      error: "Vérifiez les canaux et les dates. Chaque créneau doit être unique et à venir.",
    }, { status: 400 });
  }
  if (!actionId)
    return NextResponse.json(
      { error: "Action iNr’Agent introuvable." },
      { status: 400 },
    );
  if (
    !automaticExecution &&
    !confirmExistingPlan &&
    !scheduledAt &&
    !scheduleSelections.length
  )
    return NextResponse.json(
      { error: "Choisissez une date et une heure dans le futur." },
      { status: 400 },
    );

  const { data: actionRow, error: readError } = await supabaseAdmin
    .from("inr_agent_actions")
    .select(ACTION_SELECT)
    .eq("id", actionId)
    .eq("user_id", activeUserId)
    .maybeSingle();

  if (readError) {
    return NextResponse.json(
      {
        error: "Lecture de l’action iNr’Agent impossible.",
      },
      { status: 500 },
    );
  }
  if (!actionRow)
    return NextResponse.json(
      { error: "Action iNr’Agent introuvable." },
      { status: 404 },
    );

  const action = rowToInrAgentAction(actionRow as any);
  const metadata = asRecord((actionRow as any).metadata);
  const editorialPlan = asRecord(action.payload?.editorialPlan);
  const manuallyRestored = editorialPlan?.manualReview === true || Boolean(metadata?.editorialManuallyPreparedAt);
  const adminAutomaticPublish = readInrAgentAdminAutomaticPublish(metadata?.adminAutomaticPublish);
  if (automaticExecution && (manuallyRestored || metadata?.adminAutomaticPublishManualReview === true
    || !adminAutomaticPublish || JSON.stringify(adminAutomaticPublish) !== JSON.stringify(readInrAgentAdminAutomaticPublish(action.payload.adminAutomaticPublish))
    || !await isInrAgentAdminAutomaticPublicationAuthorized({ supabase: supabaseAdmin, accountId: activeUserId, isCron: true, marker: adminAutomaticPublish }))) {
    return NextResponse.json({ error: "Cette publication attend une validation manuelle.", code: "INR_AGENT_ADMIN_AUTOMATIC_PUBLISH_FORBIDDEN" }, { status: 403 });
  }
  const snapchatAccess = action.automationKey === "publish" && await import("@/lib/premiumSocialAccess")
    .then(mod => mod.hasSnapchatAccess(activeUserId, isCron ? undefined : context.authUserId)).catch(() => false);
  if (action.automationKey === "publish" && (pendingInrAgentPublicationChannels(action.payload, snapchatAccess).length || unvalidatedInrAgentPublicationChannels(action.payload, snapchatAccess).length)) {
    let deferredProviderReview = false;
    if (automaticExecution && isCron && adminAutomaticPublish) {
      const automation = await supabaseAdmin.from("inr_agent_automation_settings")
        .select("enabled,validation_mode,metadata").eq("user_id", activeUserId).eq("automation_key", "publish").maybeSingle();
      deferredProviderReview = !automation.error && automation.data?.enabled === true
        && automation.data.validation_mode === INR_AGENT_ADMIN_PUBLISH_MODE
        && inrAgentAdminMarkerMatchesOptIn(adminAutomaticPublish, automation.data.metadata?.adminPublishOptIn, activeUserId)
        && canDeferInrAgentProviderReview(action.payload, inrAgentManualReviewPublicationChannels(automation.data.metadata), snapchatAccess);
    }
    if (!deferredProviderReview || !filterInrAgentPublicationChannels(action.payload,
      normalizeBoosterChannels(action.payload.selectedChannels || action.payload.channels || action.targetChannels), snapchatAccess).length) {
      return NextResponse.json({ error: "Un canal sélectionné est vide ou attend sa validation.", code: "INR_AGENT_CHANNEL_REVIEW_REQUIRED" }, { status: 409 });
    }
  }
  const manualSubset = !automaticExecution && !confirmExistingPlan && !inrAgentPublicationNeedsRevisionReview(action.payload)
    ? new Set(scheduleSelections.map(({ channel }) => channel)) : null;
  const selectedForSchedule = filterInrAgentPublicationChannels(action.payload, normalizeBoosterChannels(action.payload?.selectedChannels || action.payload?.channels || action.targetChannels), snapchatAccess)
    .filter(channel => !manualSubset?.size || manualSubset.has(channel));
  if (selectedForSchedule.includes("x") && !await (await import("@/lib/xChannelAccess")).hasXChannelAccess(activeUserId, isCron ? undefined : context.authUserId)) {
    return NextResponse.json({ error: "X nécessite le pack Premium pour les nouveaux inscrits.", code: "x_premium_required" }, { status: 403 });
  }
  if (selectedForSchedule.some(requiresPremiumSocialAccess) &&
      !await (await import("@/lib/premiumSocialAccess")).hasPremiumSocialAccess(activeUserId, selectedForSchedule, isCron ? undefined : context.authUserId)) {
    return NextResponse.json({ error: "Snapchat et Dailymotion nécessitent un abonnement Premium actif.", code: "premium_required" }, { status: 403 });
  }
  if (selectedForSchedule.includes("threads") && !(await (isCron ? isMetaChannelPilotEnabledForAccount(supabaseAdmin, activeUserId) : isMetaChannelPilotEnabledForActorAndAccount(supabaseAdmin, activeUserId)))) return metaChannelPilotDeniedResponse();
  if (standardMode && !isStandardAgentActionDescriptor(action)) {
    return premiumRequiredApiResponse();
  }
  const confirmingRevisionPlan = inrAgentPublicationNeedsRevisionReview(action.payload)
    && action.automationKey === "publish" && action.actionType === "publication" && action.targetTool === "booster";
  const confirmingEditorialPlan =
    confirmExistingPlan && isManualEditorialPublicationAction(action) && !confirmingRevisionPlan;
  if (confirmExistingPlan && !confirmingEditorialPlan && !confirmingRevisionPlan) {
    return NextResponse.json(
      {
        error:
          "Seule une publication datée par le planning iNr’Agent peut être validée ainsi.",
        code: "INR_AGENT_EDITORIAL_CONFIRMATION_NOT_ALLOWED",
      },
      { status: 400 },
    );
  }

  if (confirmingEditorialPlan) {
    if (action.status === "scheduled") {
      const { data: existingScheduledRows, error: existingScheduledError } =
        await supabaseAdmin
          .from("inr_agent_scheduled_actions")
          .select(SCHEDULED_ACTION_SELECT)
          .eq("user_id", activeUserId)
          .contains("payload", { sourceActionId: action.id })
          .order("scheduled_at", { ascending: true });
      if (existingScheduledError && !isMissingTableError(existingScheduledError)) {
        throw existingScheduledError;
      }
      const existingRows = Array.isArray(existingScheduledRows)
        ? existingScheduledRows
        : [];
      if (existingRows.length) {
        const scheduledActions = existingRows.map(rowToInrAgentScheduledAction);
        return NextResponse.json({
          action,
          scheduledActions,
          scheduledAction: scheduledActions[0] || null,
          scheduled: true,
          alreadyScheduled: true,
          tableMissing: false,
        });
      }
    }

    const plannedDate = new Date(String(action.scheduledFor || ""));
    if (!Number.isFinite(plannedDate.getTime())) {
      return NextResponse.json(
        {
          error: "La date prévue par iNr’Agent est introuvable.",
          code: "INR_AGENT_EDITORIAL_DATE_MISSING",
        },
        { status: 409 },
      );
    }

    // La validation confirme le plan existant : la date et les canaux envoyés
    // par le navigateur sont volontairement ignorés.
    scheduledAt = plannedDate.toISOString();
    scheduleSelections = [];
  }
  if (confirmingRevisionPlan) {
    const selectedChannels = filterInrAgentPublicationChannels(action.payload,
      normalizeBoosterChannels(action.payload.selectedChannels || action.payload.channels || action.targetChannels), snapchatAccess);
    const retainedPlan = resolveInrAgentPublicationRevisionPlan({ payload: action.payload,
      scheduledFor: action.scheduledFor, channels: selectedChannels });
    if (action.status !== "pending_validation" || !retainedPlan.valid || !retainedPlan.scheduledFor) {
      return NextResponse.json({ error: "La date d’au moins un canal est dépassée. Choisissez de nouvelles dates avant de valider.", code: "INR_AGENT_REVISION_DATE_EXPIRED" }, { status: 409 });
    }
    // Validate the actual selected channel dates; the parent date is only a summary.
    scheduledAt = retainedPlan.scheduledFor;
    scheduleSelections = normalizeScheduleSelections(retainedPlan.selections);
    if (scheduleSelections.length !== retainedPlan.selections.length) {
      return NextResponse.json({ error: "Vérifiez les dates de la publication avant de la valider." }, { status: 409 });
    }
  }
  if (automaticExecution) {
    const isAutomaticEditorialPublication =
      action.automationKey === "publish" &&
      action.actionType === "publication" &&
      action.targetTool === "booster" &&
      action.executionPolicy === "automatic_after_settings" &&
      action.validationRequired === false &&
      asRecord(action.payload?.editorialPlan) !== null;

    if (!isAutomaticEditorialPublication) {
      return NextResponse.json(
        { error: "Cette action n’est pas autorisée en publication automatique.", code: "INR_AGENT_ADMIN_AUTOMATIC_PUBLISH_FORBIDDEN" },
        { status: 400 },
      );
    }

    if (action.status === "scheduled") {
      const { data: existingScheduled } = await supabaseAdmin
        .from("inr_agent_scheduled_actions")
        .select(SCHEDULED_ACTION_SELECT)
        .eq("id", action.id)
        .eq("user_id", activeUserId)
        .maybeSingle();
      if (existingScheduled) {
        const scheduledAction = rowToInrAgentScheduledAction(existingScheduled);
        return NextResponse.json({
          action,
          scheduledActions: [scheduledAction],
          scheduledAction,
          scheduled: true,
          alreadyScheduled: true,
          tableMissing: false,
        });
      }
    }

    if (action.status !== "prepared") {
      return NextResponse.json(
        { error: "Cette publication automatique n’est plus prête à programmer." },
        { status: 409 },
      );
    }
    scheduledAt = sanitizeAutomaticScheduledDate(action.scheduledFor);
    if (!scheduledAt) {
      return NextResponse.json({ error: "La date prévue par iNr’Agent est introuvable.", code: "INR_AGENT_EDITORIAL_DATE_MISSING" }, { status: 400 });
    }
    scheduleSelections = [];
  }
  if (confirmingEditorialPlan && action.status === "refused") {
    return NextResponse.json(
      {
        error: EDITORIAL_VALIDATION_EXPIRED_MESSAGE,
        code: "INR_AGENT_VALIDATION_EXPIRED",
        action,
      },
      { status: 409 },
    );
  }
  if (!schedulableStatuses.has(action.status)) {
    return NextResponse.json(
      {
        error: "Cette action ne peut pas être programmée dans son état actuel.",
      },
      { status: 400 },
    );
  }

  // Check the saved variants before the builder can supply a summary or another
  // channel's media. A failed preparation must first explicitly return to review.
  if (action.automationKey === "publish" && action.actionType === "publication" && action.targetTool === "booster") {
    const failedPreparation = action.status === "failed" && !action.validatedAt
      && (manuallyRestored || metadata?.editorialState === "failed" || (editorialPlan && editorialPlan.state !== "ready"));
    if (failedPreparation || manuallyRestored) {
      const channels = failedPreparation ? selectedForSchedule
        : (await import("@/lib/inrAgentEditorialChannelRequirements"))
            .incompleteEditorialChannels(action.payload, selectedForSchedule, activeUserId);
      if (failedPreparation || channels.length) {
        return NextResponse.json({
          error: "Vérifiez la préparation de la publication avant de la valider.",
          code: "INR_AGENT_EDITORIAL_INCOMPLETE", channels,
        }, { status: 409 });
      }
    }
  }
  const result = await scheduleValidatedInrAgentAction({
    context: Object.freeze({ accountId: activeUserId, actorAuthUserId: context.authUserId, isCron }),
    action, scheduledAt, scheduleSelections, automaticExecution, confirmingEditorialPlan, confirmingRevisionPlan, adminAutomaticPublish: adminAutomaticPublish ?? undefined,
    preferences: { tiktokPublicationSettings: body?.tiktokPublicationSettings, timezone: body?.timezone },
    onError: (error) => captureApiException(request, error, {
      area: "inragent",
      operation: "POST /api/agent/actions/schedule",
      statusCode: 500,
    }),
  });
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = withApi(scheduleAgentActionHandler, { route: "/api/agent/actions/schedule" });
