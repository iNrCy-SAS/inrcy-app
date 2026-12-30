import { validateScheduledBatchMutation, inspectScheduledBatchReceipt, payloadWithScheduledBatchCommit, ScheduledBatchProofError } from "@/lib/publicationScheduleBatchServer";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { createScheduledPublicationMediaRevision, ScheduledPublicationMediaRevisionError } from "@/lib/scheduledPublicationMediaRevision";
import { missingScheduledBoosterMedia } from "@/lib/scheduledBoosterMediaGuard";
import { createScheduledPublicationWarningReader, scheduledPublicationWriteRefusal } from "@/lib/inrAgentSchedulePreflight";
import { assertBoosterSoundtrackAccess, normalizeBoosterSoundtrackId, normalizeBoosterSoundtrackByChannel } from "@/lib/boosterSoundtracks";
import { normalizeSoundtrackStarts } from "@/lib/publicationSoundtrackStart";
import {
  scheduledActionToDbRow,
  rowToInrAgentScheduledAction,
  type InrAgentScheduledActionSource,
} from "@/lib/inrAgentScheduledActions";
import { INR_AGENT_AUTOMATION_KEYS, type InrAgentAutomationKey } from "@/lib/inrAgentSettings";
import { INR_AGENT_ACTION_TYPES, INR_AGENT_TARGET_TOOLS, type InrAgentActionType, type InrAgentTargetTool } from "@/lib/inrAgentActions";
import { requireUser } from "@/lib/requireUser";
import { agentPublicationHistoryWindow } from "@/lib/inrAgentPublicationHistory";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { findSimilarScheduledPublication } from "@/lib/scheduledPublicationDedupe";
import { findSimilarScheduledCampaign } from "@/lib/scheduledCampaignDedupe";
import { syncPublicationWorkspaceContext } from "@/lib/mediaWorkspaceConsumption";
import {
  getDashboardEditionForAuthUser,
  premiumRequiredApiResponse,
} from "@/lib/dashboardEditionServer";
import {
  filterStandardAgentItems,
  isStandardAgentActionDescriptor,
  isManualBoosterPublicationSchedule,
  filterManualBoosterPublicationSchedules,
} from "@/lib/standardAgentPolicy";
import { compactInrAgentScheduledPayload, hasUnauthorizedScheduledStorageReference } from "@/lib/inrAgentScheduledPayload";
import { buildAbsoluteStorageContentUrl } from "@/lib/storageContentUrl";
import {
  applyScheduledPublicationMediaSnapshot,
  getScheduledPublicationMediaWorkspaceId,
  snapshotScheduledPublicationWorkspace,
} from "@/lib/scheduledPublicationMediaSnapshot";

export const runtime = "nodejs";

const SCHEDULED_ACTION_SELECT = "id, automation_key, action_type, target_tool, source, title, summary, scheduled_at, timezone, channels, payload, status, attempt_count, last_error, executed_at, created_at, updated_at";
const VISIBLE_SCHEDULED_STATUSES = ["scheduled", "running", "failed", "done", "cancelled"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isMissingTableError(error: { code?: string; message?: string } | null | undefined) {
  const message = String(error?.message || "").toLowerCase();
  return (
    error?.code === "42P01" ||
    error?.code === "42703" ||
    error?.code === "PGRST205" ||
    message.includes("inr_agent_scheduled_actions")
  );
}

function isUniqueViolation(error: { code?: string; message?: string } | null | undefined) {
  return (
    error?.code === "23505" ||
    String(error?.message || "").toLowerCase().includes("duplicate key")
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function includesValue<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === "string" && values.includes(value as T[number]);
}

function sanitizeText(value: unknown, fallback: string, maxLength = 180) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, maxLength);
}

function sanitizeStringArray(input: unknown) {
  if (!Array.isArray(input)) return [];
  return Array.from(new Set(input.filter((value): value is string => typeof value === "string" && value.trim().length > 0)));
}

function sanitizeFutureDate(value: unknown) {
  const date = new Date(String(value || ""));
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString();
}

function sanitizeScheduleRequestId(value: unknown) {
  const requestId = String(value || "").trim();
  return UUID_PATTERN.test(requestId) ? requestId : "";
}

function isCampaignSchedule(row: ReturnType<typeof scheduledActionToDbRow>) {
  const payload = asRecord(row.payload) || {};
  const kind = String(payload.kind || "").trim().toLowerCase();
  return (
    kind === "mail_campaign" ||
    row.action_type === "campaign" ||
    row.action_type === "mailing" ||
    row.action_type === "loyalty" ||
    row.target_tool === "mails" ||
    row.target_tool === "propulser" ||
    row.target_tool === "fideliser"
  );
}

function scheduledActionForResponse(
  row: Parameters<typeof rowToInrAgentScheduledAction>[0],
  requestUrl: string,
  accountId: string,
) {
  const action = rowToInrAgentScheduledAction(row);
  return {
    ...action,
    payload: compactInrAgentScheduledPayload(action.payload, {
      accountId,
      storageUrl: (bucket, storagePath) =>
        buildAbsoluteStorageContentUrl(bucket, storagePath, requestUrl),
    }),
  };
}

export async function GET(request: Request) {
  const { errorResponse, authUserId, activeUserId } = await requireUser();
  if (errorResponse) return errorResponse;
  const expectedAccountId = request.headers.get("X-Inrcy-Expected-Account-Id");
  if (expectedAccountId && expectedAccountId !== activeUserId) return NextResponse.json({ error: "Le compte actif a changé. Rouvrez cette programmation dans le bon compte.", code: "ACTIVE_ACCOUNT_CHANGED" }, { status: 409 });
  const url = new URL(request.url);
  const rawRequestId = url.searchParams.get("requestId");
  const requestId = sanitizeScheduleRequestId(rawRequestId);
  if (rawRequestId !== null && !requestId) {
    return NextResponse.json(
      { error: "Reçu de programmation invalide" },
      { status: 400 },
    );
  }

  if (requestId) {
    const edition = await getDashboardEditionForAuthUser(authUserId);
    const exact = await supabaseAdmin
      .from("inr_agent_scheduled_actions")
      .select(SCHEDULED_ACTION_SELECT)
      .eq("id", requestId)
      .eq("user_id", activeUserId)
      .maybeSingle();
    if (exact.error) {
      if (isMissingTableError(exact.error)) {
        return NextResponse.json(
          { scheduledAction: null, tableMissing: true },
          { status: 404 },
        );
      }
      throw exact.error;
    }
    if (!exact.data) {
      return NextResponse.json(
        { scheduledAction: null, tableMissing: false },
        {
          status: 404,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
    if (edition === "basic" ? !isManualBoosterPublicationSchedule(exact.data) : edition === "standard" && !isStandardAgentActionDescriptor(exact.data)) {
      return premiumRequiredApiResponse();
    }
    return NextResponse.json(
      {
        scheduledAction: scheduledActionForResponse(exact.data, request.url, activeUserId),
        tableMissing: false,
        recoveredByRequestId: true,
        scheduleRequestId: requestId,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const planningFrom = agentPublicationHistoryWindow().from;
  const readPlanningPage = (offset: number) => supabaseAdmin
    .from("inr_agent_scheduled_actions")
    .select(SCHEDULED_ACTION_SELECT)
    .eq("user_id", activeUserId)
    .in("status", VISIBLE_SCHEDULED_STATUSES)
    .gte("scheduled_at", planningFrom)
    .order("scheduled_at", { ascending: true })
    .range(offset, offset + 499);
  const [edition, { data, error }, firstPlanningPage] = await Promise.all([
    getDashboardEditionForAuthUser(authUserId),
    supabaseAdmin
      .from("inr_agent_scheduled_actions")
      .select(SCHEDULED_ACTION_SELECT)
      .eq("user_id", activeUserId)
      .in("status", VISIBLE_SCHEDULED_STATUSES)
      .order("updated_at", { ascending: false })
      .limit(150),
    readPlanningPage(0),
  ]);
  const standardMode = edition === "standard";
  const basicMode = edition === "basic";

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json({ scheduledActions: [], tableMissing: true });
    }

    console.warn("[inr-agent-scheduled-actions] read failed", error);
    return NextResponse.json({ error: "Lecture des actions programmées impossible" }, { status: 500 });
  }

  // A recency cap must not hide dated publications from the planning.
  const planningRows: NonNullable<typeof data> = [];
  for (let offset = 0; ; offset += 500) {
    const page = offset === 0 ? firstPlanningPage : await readPlanningPage(offset);
    if (page.error) {
      console.warn("[inr-agent-scheduled-actions] planning read failed", page.error);
      return NextResponse.json({ error: "Lecture du planning programmé impossible" }, { status: 500 });
    }
    const batch = page.data || [];
    planningRows.push(...batch);
    if (batch.length < 500) break;
  }

  const mergedRows = Array.from(new Map(
    [...planningRows, ...(data || [])].map((row) => [row.id, row]),
  ).values()).sort((left, right) =>
    Date.parse(String(right.updated_at || "")) - Date.parse(String(left.updated_at || "")),
  );

  const visibleRows = Array.isArray(mergedRows)
    ? basicMode ? filterManualBoosterPublicationSchedules(mergedRows) : standardMode
      ? filterStandardAgentItems(mergedRows)
      : mergedRows
    : [];
  const readWarnings = createScheduledPublicationWarningReader(activeUserId, authUserId);
  const scheduledActions = await Promise.all(visibleRows.map(async (row) => {
    const warnings = await readWarnings(row);
    const action = scheduledActionForResponse(row, request.url, activeUserId);
    return warnings.length ? { ...action, planningWarnings: warnings } : action;
  }));
  return NextResponse.json({ scheduledActions, tableMissing: false });
}

export async function POST(request: Request) {
  const { errorResponse, authUserId, activeUserId } = await requireUser();
  if (errorResponse) return errorResponse;
  const expectedAccountId = request.headers.get("X-Inrcy-Expected-Account-Id");
  if (expectedAccountId && expectedAccountId !== activeUserId) return NextResponse.json({ error: "Le compte actif a changé. Rouvrez cette programmation dans le bon compte.", code: "ACTIVE_ACCOUNT_CHANGED" }, { status: 409 });
  const edition = await getDashboardEditionForAuthUser(authUserId);
  const standardMode = edition === "standard";
  const basicMode = edition === "basic";

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }

  const record = asRecord(body);
  const scheduleRequestId = sanitizeScheduleRequestId(
    record?.scheduleRequestId ?? record?.requestId,
  );
  let batchMutation: ReturnType<typeof validateScheduledBatchMutation>;
  try { batchMutation = validateScheduledBatchMutation({ body: record, accountId: activeUserId, actorUserId: authUserId, kind: "POST", requestId: scheduleRequestId, targetId: scheduleRequestId }); }
  catch (error) { return NextResponse.json({ error: error instanceof ScheduledBatchProofError ? error.message : "Lot de programmation invalide.", code: "SCHEDULE_BATCH_CONFLICT" }, { status: 409 }); }
  const scheduledAt = sanitizeFutureDate(record?.scheduledAt ?? record?.scheduled_at);
  if (!scheduledAt) {
    return NextResponse.json({ error: "Date de programmation invalide", code: "SCHEDULE_DATE_INVALID", scheduleRejectedBeforeMutation: true }, { status: 400 });
  }

  const automationKey = includesValue(INR_AGENT_AUTOMATION_KEYS, record?.automationKey)
    ? record.automationKey as InrAgentAutomationKey
    : null;
  const actionType = includesValue(INR_AGENT_ACTION_TYPES, record?.actionType)
    ? record.actionType as InrAgentActionType
    : "custom";
  const targetTool = includesValue(INR_AGENT_TARGET_TOOLS, record?.targetTool)
    ? record.targetTool as InrAgentTargetTool
    : "agent";
  const source: InrAgentScheduledActionSource = record?.source === "automatic" ? "automatic" : "manual";

  if (actionType === "publication" && targetTool === "booster") {
    try {
      const payload = asRecord(record?.payload);
      const publishPayload = asRecord(payload?.publishPayload);
      for (const source of [payload, publishPayload]) normalizeSoundtrackStarts(source?.soundtrackStartMsByChannel);
      const ids = [payload, publishPayload].flatMap(source => [
        normalizeBoosterSoundtrackId(source?.soundtrackId),
        ...Object.values(normalizeBoosterSoundtrackByChannel(source?.soundtrackByChannel)),
      ]);
      await assertBoosterSoundtrackAccess(activeUserId, authUserId, ...ids);
    }
    catch { return NextResponse.json({ error: "Choisissez une musique iNrCy disponible, « Auto » ou « Aucune ».", code: "booster_soundtrack_invalid" }, { status: 400 }); }
  }

  if (hasUnauthorizedScheduledStorageReference(record?.payload, activeUserId)) {
    return NextResponse.json({ error: "Référence média non autorisée." }, { status: 403 });
  }
  const scheduledPayload = compactInrAgentScheduledPayload(
    {
      ...(asRecord(record?.payload) || {}),
      ...(scheduleRequestId ? { scheduleRequestId } : {}),
    },
    {
      accountId: activeUserId,
      storageUrl: (bucket, storagePath) =>
        buildAbsoluteStorageContentUrl(bucket, storagePath, request.url),
    },
  );
  const row = scheduledActionToDbRow({
    userId: activeUserId,
    automationKey,
    actionType,
    targetTool,
    source,
    title: sanitizeText(record?.title, "Action programmée"),
    summary: sanitizeText(record?.summary, "", 500),
    scheduledAt,
    timezone: sanitizeText(record?.timezone, "Europe/Paris", 80),
    channels: sanitizeStringArray(record?.channels),
    payload: scheduledPayload,
  });

  if (basicMode ? !isManualBoosterPublicationSchedule(row) : standardMode && !isStandardAgentActionDescriptor(row)) {
    return premiumRequiredApiResponse();
  }

  if (scheduleRequestId) {
    const existing = await supabaseAdmin
      .from("inr_agent_scheduled_actions")
      .select(SCHEDULED_ACTION_SELECT)
      .eq("id", scheduleRequestId)
      .eq("user_id", activeUserId)
      .maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) {
      if (basicMode ? !isManualBoosterPublicationSchedule(existing.data) : standardMode && !isStandardAgentActionDescriptor(existing.data)) {
        return premiumRequiredApiResponse();
      }
      if (batchMutation) {
          try {
            const receiptState = inspectScheduledBatchReceipt({ row: existing.data, manifest: batchMutation.manifest, group: batchMutation.group, accountId: activeUserId });
            if (receiptState !== "committed") return NextResponse.json({ error: "Les médias du lot sont encore en préparation.", code: "SCHEDULE_BATCH_PENDING" }, { status: 425 });
          } catch { return NextResponse.json({ error: "Ce reçu de programmation a changé. Vérifiez le planning avant de reprendre.", code: "SCHEDULE_BATCH_CONFLICT" }, { status: 409 }); }
        }
        return NextResponse.json({
        scheduledAction: scheduledActionForResponse(existing.data, request.url, activeUserId),
        tableMissing: false,
        idempotent: true,
        scheduleRequestId,
      });
    }
  }

  // A replay of an existing request id remains readable after its due time;
  // only creation of a new schedule requires a future instant.
  if (Date.parse(scheduledAt) <= Date.now() + 30_000) {
    return NextResponse.json({ error: "Choisissez une date de programmation future.", code: "SCHEDULE_FUTURE_DATE_REQUIRED", scheduleRejectedBeforeMutation: true }, { status: 400 });
  }
  if (row.action_type === "publication" && row.target_tool === "booster") {
    const refusal = await scheduledPublicationWriteRefusal(activeUserId, authUserId, row);
    if (refusal) return refusal;
    const duplicate = await findSimilarScheduledPublication({
      supabase: supabaseAdmin,
      userId: activeUserId,
      scheduledAt,
      channels: row.channels,
      payload: row.payload,
      excludeId: scheduleRequestId || null,
    });

    if (duplicate.duplicate) {
      return NextResponse.json(
        {
          error:
            "Une publication similaire est déjà programmée sur ce créneau. Vérifiez iNrSend / Brouillons ou modifiez l'heure pour éviter une double publication.",
          duplicate,
        },
        { status: 409 },
      );
    }
  }

  if (isCampaignSchedule(row)) {
    const duplicate = await findSimilarScheduledCampaign({
      supabase: supabaseAdmin,
      userId: activeUserId,
      scheduledAt,
      payload: row.payload,
      excludeId: scheduleRequestId || null,
    });

    if (duplicate.duplicate) {
      return NextResponse.json(
        {
          error:
            "Une campagne similaire est déjà programmée sur ce créneau. Vérifiez iNrSend ou modifiez l’heure pour éviter un double envoi.",
          duplicate,
        },
        { status: 409 },
      );
    }
  }

  let mediaRevision: Awaited<ReturnType<typeof createScheduledPublicationMediaRevision>> | null = null;
  const revisionScheduleId = scheduleRequestId || randomUUID();
  const manualBooster = isManualBoosterPublicationSchedule(row);
  if (manualBooster && asRecord(scheduledPayload)?.scheduledMediaRevisionRequested === true) {
    try {
      mediaRevision = await createScheduledPublicationMediaRevision({ accountId: activeUserId, actorAuthUserId: authUserId,
        scheduledActionId: revisionScheduleId, scheduledAt, previousPayload: row.payload, payload: row.payload, channels: row.channels, requestUrl: request.url });
    } catch (error) {
      return NextResponse.json({ error: error instanceof ScheduledPublicationMediaRevisionError ? error.message : "Les médias n’ont pas pu être programmés de façon fiable. Réessayez." }, { status: 409 });
    }
  }
  // A single Booster schedule needs the same private snapshot as a batch:
  // no reader or cron should see an INSERT until its sources are secured.
  if ((batchMutation || manualBooster) && row.action_type === "publication" && row.target_tool === "booster" && !mediaRevision) {
    const sourceWorkspaceId = getScheduledPublicationMediaWorkspaceId(row.payload);
    if (sourceWorkspaceId) {
      const snapshotAttemptId = randomUUID();
      try {
        const snapshot = await snapshotScheduledPublicationWorkspace({ accountId: activeUserId, scheduledActionId: revisionScheduleId,
          scheduledAt, sourceWorkspaceId, selectedChannels: row.channels, snapshotAttemptId });
        if (!snapshot?.workspaceId || snapshot.created !== true) throw new Error("scheduled_batch_private_snapshot_unavailable");
        const workspaceId = snapshot.workspaceId;
        mediaRevision = { workspaceId, payload: applyScheduledPublicationMediaSnapshot(row.payload, workspaceId, sourceWorkspaceId),
          discard: async () => {
            const cleanup = await supabaseAdmin.from("publication_workspaces").delete().eq("id", workspaceId)
              .eq("account_id", activeUserId).eq("client_workspace_key", `scheduled-publication:${revisionScheduleId}:attempt:${snapshotAttemptId}`);
            if (cleanup.error) console.warn("[scheduled-batch] private snapshot cleanup failed", { workspaceId });
          } };
      } catch (snapshotError) {
        console.warn("[scheduled-batch] snapshot preparation failed", snapshotError instanceof Error ? snapshotError.message : "snapshot_unavailable");
        return NextResponse.json({ error: "Les médias n’ont pas pu être figés. Aucun groupe supplémentaire n’a été créé.", code: "SCHEDULE_BATCH_SNAPSHOT_UNAVAILABLE" }, { status: 503 });
      }
    }
  }
  if (manualBooster && mediaRevision) {
    let missing;
    try {
      missing = await missingScheduledBoosterMedia({
        accountId: activeUserId, workspaceId: mediaRevision.workspaceId, scheduledActionId: revisionScheduleId,
        payload: mediaRevision.payload, channels: row.channels,
      });
    } catch {
      await mediaRevision.discard();
      return NextResponse.json({
        error: "Impossible de vérifier les médias de cette programmation. Réessayez dans quelques instants.",
        code: "SCHEDULE_MEDIA_CHECK_UNAVAILABLE",
      }, { status: 503 });
    }
    if (missing) {
      await mediaRevision.discard();
      return NextResponse.json({
        error: missing === "video"
          ? "Vidéo manquante. Ajoutez à nouveau la vidéo dans Booster avant de programmer cette publication."
          : "Image manquante. Ajoutez à nouveau les images dans Booster avant de programmer cette publication.",
        code: "SCHEDULE_MEDIA_MISSING", scheduleRejectedBeforeMutation: true,
      }, { status: 400 });
    }
  }
  let insertRow = mediaRevision ? { ...row, id: revisionScheduleId, payload: mediaRevision.payload } : scheduleRequestId ? { ...row, id: scheduleRequestId } : row;
  if (batchMutation) insertRow = { ...insertRow, payload: payloadWithScheduledBatchCommit({ ...insertRow, id: scheduleRequestId }, batchMutation, activeUserId) };
  const { data, error } = await supabaseAdmin
    .from("inr_agent_scheduled_actions")
    .insert(insertRow)
    .select(SCHEDULED_ACTION_SELECT)
    .single();

  if (error) {
    if (mediaRevision) await mediaRevision.discard();
    if (isMissingTableError(error)) {
      return NextResponse.json({ error: "La table inr_agent_scheduled_actions doit être créée dans Supabase.", tableMissing: true }, { status: 500 });
    }

    if (scheduleRequestId && isUniqueViolation(error)) {
      const existing = await supabaseAdmin
        .from("inr_agent_scheduled_actions")
        .select(SCHEDULED_ACTION_SELECT)
        .eq("id", scheduleRequestId)
        .eq("user_id", activeUserId)
        .maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) {
        if (basicMode ? !isManualBoosterPublicationSchedule(existing.data) : standardMode && !isStandardAgentActionDescriptor(existing.data)) {
          return premiumRequiredApiResponse();
        }
        if (batchMutation) {
          try {
            const receiptState = inspectScheduledBatchReceipt({ row: existing.data, manifest: batchMutation.manifest, group: batchMutation.group, accountId: activeUserId });
            if (receiptState !== "committed") return NextResponse.json({ error: "Les médias du lot sont encore en préparation.", code: "SCHEDULE_BATCH_PENDING" }, { status: 425 });
          } catch { return NextResponse.json({ error: "Ce reçu de programmation a changé. Vérifiez le planning avant de reprendre.", code: "SCHEDULE_BATCH_CONFLICT" }, { status: 409 }); }
        }
        return NextResponse.json({
          scheduledAction: scheduledActionForResponse(existing.data, request.url, activeUserId),
          tableMissing: false,
          idempotent: true,
          scheduleRequestId,
        });
      }
    }

    console.warn("[inr-agent-scheduled-actions] insert failed", error);
    return NextResponse.json({ error: "Programmation de l’action impossible" }, { status: 500 });
  }

  let storedRow = data;
  if (row.action_type === "publication" && row.target_tool === "booster") {
    const storedScheduledPayload = asRecord(storedRow.payload) || {};
    const publishPayload = asRecord(storedScheduledPayload.publishPayload) || {};
    const sourceMediaWorkspaceId =
      typeof publishPayload.mediaWorkspaceId === "string" &&
      publishPayload.mediaWorkspaceId.trim()
        ? publishPayload.mediaWorkspaceId.trim()
        : getScheduledPublicationMediaWorkspaceId(storedScheduledPayload);
    let mediaWorkspaceId = sourceMediaWorkspaceId;

    let createdSnapshotWorkspaceId = "";
    if (sourceMediaWorkspaceId && !mediaRevision) {
      try {
        const snapshot = await snapshotScheduledPublicationWorkspace({
          accountId: activeUserId,
          scheduledActionId: String(storedRow.id || ""),
          scheduledAt,
          sourceWorkspaceId: sourceMediaWorkspaceId,
          selectedChannels: row.channels,
        });
        if (snapshot) {
          createdSnapshotWorkspaceId = snapshot?.created ? snapshot.workspaceId : "";
          mediaWorkspaceId = snapshot?.workspaceId || sourceMediaWorkspaceId;
          let nextPayload = snapshot ? applyScheduledPublicationMediaSnapshot(storedScheduledPayload, snapshot.workspaceId, sourceMediaWorkspaceId) : storedScheduledPayload;
          if (batchMutation) nextPayload = payloadWithScheduledBatchCommit({ ...storedRow, payload: nextPayload }, batchMutation, activeUserId);
          let snapshotUpdate = supabaseAdmin.from("inr_agent_scheduled_actions")
            .update({ payload: nextPayload, ...(batchMutation ? { updated_at: new Date().toISOString() } : {}) })
            .eq("id", storedRow.id).eq("user_id", activeUserId);
          if (batchMutation) snapshotUpdate = snapshotUpdate.eq("status", "scheduled").eq("updated_at", storedRow.updated_at);
          const updated = await snapshotUpdate.select(SCHEDULED_ACTION_SELECT).single();
          if (updated.error) throw updated.error;
          storedRow = updated.data;
        }
      } catch (snapshotError) {
        const message =
          "Programmation annulée : les médias n’ont pas pu être figés de façon fiable.";
        console.error("[inr-agent-scheduled-actions] media snapshot failed", {
          scheduledActionId: storedRow.id,
          workspaceId: sourceMediaWorkspaceId,
          message:
            snapshotError instanceof Error
              ? snapshotError.message
              : String(snapshotError || "Erreur inconnue"),
        });
        // Do not leave a failed row with this idempotency key behind: the
        // browser retry must be able to create a fresh, complete schedule.
        // A snapshot created for this private action has no value without its
        // action payload, so remove it together with the rejected schedule.
        if (createdSnapshotWorkspaceId) {
          await supabaseAdmin
            .from("publication_workspaces")
            .delete()
            .eq("id", createdSnapshotWorkspaceId)
            .eq("account_id", activeUserId);
        }
        const cleanup = await supabaseAdmin
          .from("inr_agent_scheduled_actions")
          .delete()
          .eq("id", storedRow.id)
          .eq("user_id", activeUserId);
        if (cleanup.error) {
          console.error("[inr-agent-scheduled-actions] schedule cleanup failed", {
            scheduledActionId: storedRow.id,
            message: cleanup.error.message,
          });
          await supabaseAdmin
            .from("inr_agent_scheduled_actions")
            .update({ status: "failed", last_error: message })
            .eq("id", storedRow.id)
            .eq("user_id", activeUserId);
        }
        return NextResponse.json({ error: message }, { status: 500 });
      }
    }

    if (mediaWorkspaceId) {
      await syncPublicationWorkspaceContext({
        accountId: activeUserId,
        workspaceId: mediaWorkspaceId,
        operation: "schedule",
        idea: String(publishPayload.idea || "").trim(),
        theme: String(publishPayload.theme || "").trim(),
        selectedChannels: row.channels,
        generatedContent: {
          postByChannel: asRecord(publishPayload.postByChannel) || {},
        },
        generationOptions: {
          mediaType: String(publishPayload.mediaType || "images"),
          mediaModeByChannel:
            asRecord(publishPayload.mediaModeByChannel) || {},
          videoSettingsByChannel:
            asRecord(publishPayload.videoSettingsByChannel) || {},
          imageSettingsByChannel:
            asRecord(publishPayload.imageSettingsByChannel) || {},
        },
        scheduledFor: scheduledAt,
        status: "scheduled",
        metadata: {
          scheduledActionId: String(storedRow?.id || "").trim() || null,
          scheduleSource: source,
          scheduleTimezone: row.timezone,
          sourceMediaWorkspaceId: sourceMediaWorkspaceId || null,
        },
      }).catch((workspaceSyncError) => {
        console.warn("[inr-agent-scheduled-actions] workspace schedule sync skipped", {
          workspaceId: mediaWorkspaceId,
          message:
            workspaceSyncError instanceof Error
              ? workspaceSyncError.message
              : String(workspaceSyncError || "Erreur inconnue"),
        });
      });
    }
  }

  return NextResponse.json({
    scheduledAction: scheduledActionForResponse(storedRow, request.url, activeUserId),
    tableMissing: false,
    idempotent: false,
    ...(scheduleRequestId ? { scheduleRequestId } : {}),
  });
}
