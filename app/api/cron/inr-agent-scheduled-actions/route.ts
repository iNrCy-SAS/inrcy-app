import { NextResponse } from "next/server";
import { buildInternalCronHeaders, getAppOriginFromRequest, isAuthorizedCronRequest } from "@/lib/cronAuth";
import {
  buildScheduledPublicationRequest,
  scheduledPublicationChannels,
  interpretScheduledPublicationResponse,
} from "@/lib/inrAgentScheduledPublication";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getDashboardEditionsForAccountIds } from "@/lib/dashboardEditionServer";
import { getActiveSubscriptionAccountIds } from "@/lib/accountSubscriptionAccess";
import { isStandardAgentActionDescriptor, isManualBoosterPublicationSchedule } from "@/lib/standardAgentPolicy";
import { insertNotificationOnce } from "@/lib/notificationWriter";
import { isInrAgentAdminScheduledPublicationAuthorized, parkInrAgentAdminAutomaticPublications } from "@/lib/inrAgentAdminPublishServer";

import { markExpiredPublicationRevisions, recoverInterruptedPublicationRevisions } from "@/lib/inrAgentRevisionExpiryServer";

export const runtime = "nodejs";
export const maxDuration = 120;

const SCHEDULED_ACTION_SELECT = "id,user_id,automation_key,action_type,target_tool,source,title,summary,scheduled_at,timezone,channels,payload,status,attempt_count,last_error,executed_at,created_at,updated_at";
const STALE_RUNNING_MINUTES = 20;
const MAX_EXECUTION_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EDITORIAL_VALIDATION_EXPIRED_MESSAGE =
  "Validation non reçue avant l’échéance programmée.";

type ScheduledActionCronRow = {
  id: string;
  user_id: string;
  automation_key: string | null;
  action_type: string | null;
  target_tool: string | null;
  source: string | null;
  title: string | null;
  summary: string | null;
  scheduled_at: string | null;
  timezone: string | null;
  channels: string[] | null;
  payload: Record<string, unknown> | null;
  status: string | null;
  attempt_count: number | null;
  last_error: string | null;
  executed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type ExecutionResult = {
  ok: boolean;
  status: "done" | "processing" | "failed" | "retried" | "skipped";
  scheduledActionId: string;
  targetTool: string;
  error?: string | null;
  detail?: string | null;
  retriable?: boolean;
  nextRetryAt?: string | null;
  retryAfterSeconds?: number | null;
  preserveAttemptCount?: boolean;
  campaignId?: string | null;
  publicationId?: string | null;
  historyEventId?: string | null;
  historyPersisted?: boolean | null;
  summary?: Record<string, unknown> | null;
  results?: Record<string, unknown> | null;
  idempotencyKey?: string | null;
  idempotencyState?: "completed" | "running" | "acquired" | "none" | null;
  idempotent?: boolean;
  entrusted?: boolean;
  queued?: boolean;
  asyncDispatch?: boolean;
  phase?: string | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function trimDiagnosticText(value: unknown, maxLength = 1600) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined) {
  const message = String(error?.message || "").toLowerCase();
  return (
    error?.code === "42P01" ||
    error?.code === "42703" ||
    error?.code === "PGRST205" ||
    message.includes("inr_agent_scheduled_actions")
  );
}

function isRetriableHttpFailure(status: number | null, message?: string | null) {
  const text = String(message || "").toLowerCase();
  if (text.includes("aborted") || text.includes("timeout") || text.includes("fetch failed")) return true;
  if (!status) return true;
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

function safeJsonParse(text: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return {};
  }
}

function errorFromPayload(payload: Record<string, unknown>, fallback: string) {
  return (
    trimDiagnosticText(payload.error, 500) ||
    trimDiagnosticText(payload.message, 500) ||
    trimDiagnosticText(payload.detail, 500) ||
    fallback
  );
}

function parseRetryAfterSeconds(value: unknown, fallback = 60) {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.min(15 * 60, Math.max(30, Math.round(numeric)));
  }
  return fallback;
}

function getScheduledCampaignIdempotencyKey(
  row: ScheduledActionCronRow,
  campaignPayload: Record<string, unknown>,
) {
  return (
    trimDiagnosticText(campaignPayload.idempotencyKey, 180) ||
    trimDiagnosticText(asRecord(campaignPayload.metadata).idempotencyKey, 180) ||
    `scheduled_campaign:${row.id}`
  );
}

type CampaignOriginSource =
  | "inr_agent"
  | "inrsend_scheduled"
  | "propulser_scheduled"
  | "fideliser_scheduled"
  | "manual";

type CampaignOriginMeta = {
  source: CampaignOriginSource;
  label: string;
  agentActionId?: string | null;
  scheduledActionId?: string | null;
  automationKey?: string | null;
  targetTool?: string | null;
  actionType?: string | null;
  workflowTool?: string | null;
  workflowAction?: string | null;
  theme?: string | null;
  runMode?: string | null;
  idempotencyKey?: string | null;
};

function normalizeScheduledCampaignOrigin(
  row: ScheduledActionCronRow,
  campaign: Record<string, unknown>,
): CampaignOriginMeta {
  const scheduledPayload = asRecord(row.payload);
  const existingMetadata = asRecord(campaign.metadata);
  const originValue = scheduledPayload.origin;
  const originRecord = asRecord(originValue);
  const originText = trimDiagnosticText(
    originRecord.source ||
      (typeof originValue === "string" ? originValue : "") ||
      existingMetadata.source ||
      "",
    120,
  );
  const targetTool = trimDiagnosticText(
    existingMetadata.targetTool || row.target_tool || campaign.trackKind || "mails",
    80,
  );
  const actionType = trimDiagnosticText(
    existingMetadata.actionType || row.action_type || "campaign",
    80,
  );
  const trackType = trimDiagnosticText(
    existingMetadata.theme || campaign.trackType || campaign.templateKey || "",
    120,
  );
  const workflowAction =
    targetTool === "propulser"
      ? "propulser"
      : targetTool === "fideliser"
        ? "fideliser"
        : "mail";
  const agentActionId =
    trimDiagnosticText(existingMetadata.agentActionId, 120) ||
    trimDiagnosticText(scheduledPayload.sourceActionId, 120) ||
    null;
  const isAgentCampaign =
    originText === "inr_agent" ||
    existingMetadata.source === "inr_agent" ||
    Boolean(agentActionId) ||
    Boolean(row.automation_key);

  if (isAgentCampaign) {
    return {
      ...existingMetadata,
      source: "inr_agent",
      label:
        trimDiagnosticText(existingMetadata.label, 120) ||
        (row.source === "automatic" ? "iNr’Agent automatique" : "iNr’Agent programmé"),
      agentActionId,
      scheduledActionId: row.id,
      automationKey:
        trimDiagnosticText(existingMetadata.automationKey || row.automation_key || "", 80) ||
        null,
      targetTool,
      actionType,
      workflowTool: targetTool,
      workflowAction,
      theme: trackType || null,
      runMode: "scheduled",
      idempotencyKey:
        trimDiagnosticText(existingMetadata.idempotencyKey, 180) || null,
    };
  }

  const source: CampaignOriginSource =
    targetTool === "propulser" ||
    (originText === "inrsend_workflow_finalizer" && targetTool === "propulser")
      ? "propulser_scheduled"
      : targetTool === "fideliser" ||
          (originText === "inrsend_workflow_finalizer" && targetTool === "fideliser")
        ? "fideliser_scheduled"
        : originText === "manual"
          ? "manual"
          : "inrsend_scheduled";
  const defaultLabel =
    source === "propulser_scheduled"
      ? "Propulser programmé"
      : source === "fideliser_scheduled"
        ? "Fidéliser programmé"
        : source === "manual"
          ? "Envoi manuel"
          : "Mail programmé";

  return {
    ...existingMetadata,
    source,
    label: trimDiagnosticText(existingMetadata.label, 120) || defaultLabel,
    scheduledActionId: row.id,
    automationKey:
      trimDiagnosticText(existingMetadata.automationKey || row.automation_key || "", 80) ||
      null,
    targetTool,
    actionType,
    workflowTool: targetTool,
    workflowAction,
    theme: trackType || null,
    runMode: "scheduled",
    idempotencyKey:
      trimDiagnosticText(existingMetadata.idempotencyKey, 180) || null,
  };
}

function mergeExecutionPayload(row: ScheduledActionCronRow, execution: Record<string, unknown>) {
  return {
    ...asRecord(row.payload),
    lastExecution: {
      ...execution,
      at: new Date().toISOString(),
    },
  };
}

function scheduledActionLabel(row: ScheduledActionCronRow) {
  const targetTool = String(row.target_tool || "").toLowerCase();
  const automationKey = String(row.automation_key || "").toLowerCase();
  const actionType = String(row.action_type || "").toLowerCase();

  if (targetTool === "booster" || actionType === "publication") return "Publication";
  if (automationKey === "grow" || targetTool === "propulser") return "Propulsion";
  if (automationKey === "loyalty" || targetTool === "fideliser") return "Fidélisation";
  if (targetTool === "mails" || actionType === "mailing") return "Mail";
  if (actionType === "campaign") return "Campagne mail";
  return "Action programmée";
}

async function notifyScheduledActionOutcome(row: ScheduledActionCronRow, args: {
  outcome: "done" | "processing" | "failed";
  error?: string | null;
  campaignId?: string | null;
  publicationId?: string | null;
}) {
  const title = String(row.title || scheduledActionLabel(row) || "Action programmée").trim();
  const label = scheduledActionLabel(row);
  const isDone = args.outcome === "done";
  const isProcessing = args.outcome === "processing";
  const notificationTitle = isProcessing
    ? `${label} confiée par iNr’Agent`
    : isDone
      ? `${label} exécutée par iNr’Agent`
      : `${label} en erreur`;
  const notificationBody = isProcessing
    ? `${title} a été confiée au service de publication et continue en arrière-plan.`
    : isDone
      ? `${title} a bien été exécutée au moment prévu.`
      : `${title} n’a pas pu être exécutée. ${trimDiagnosticText(args.error || row.last_error || "Consultez le planning iNr’Agent pour corriger l’action.", 500)}`;

  try {
    await insertNotificationOnce({
      user_id: row.user_id,
      category: isDone || isProcessing ? "information" : "action",
      kind: isProcessing
        ? "inragent_scheduled_action_processing"
        : isDone
          ? "inragent_scheduled_action_done"
          : "inragent_scheduled_action_failed",
      title: notificationTitle,
      body: notificationBody,
      cta_label: "Ouvrir iNr’Agent",
      cta_url: "/dashboard/agent",
      dedupe_key: `inragent_scheduled_action:${row.id}:${args.outcome}`,
      meta: {
        source: "inr_agent",
        scheduledActionId: row.id,
        outcome: args.outcome,
        automationKey: row.automation_key || null,
        actionType: row.action_type || null,
        targetTool: row.target_tool || null,
        campaignId: args.campaignId || null,
        publicationId: args.publicationId || null,
      },
    });
  } catch (error) {
    console.warn("[inr-agent-scheduled-actions] notification insert failed", error);
  }
}


async function resetStaleRunningActions() {
  const staleBefore = new Date(Date.now() - STALE_RUNNING_MINUTES * 60 * 1000).toISOString();
  const { error } = await supabaseAdmin
    .from("inr_agent_scheduled_actions")
    .update({
      status: "scheduled",
      last_error: "Reprise automatique après interruption de l’exécution.",
      updated_at: new Date().toISOString(),
    })
    .eq("status", "running")
    .lt("updated_at", staleBefore);

  if (error && !isMissingTableError(error)) {
    console.warn("[inr-agent-scheduled-actions] stale running reset failed", error);
  }
}

async function refuseExpiredEditorialValidations(args: {
  nowIso: string;
  dryRun: boolean;
}) {
  if (args.dryRun) {
    const { data, error } = await supabaseAdmin
      .from("inr_agent_actions")
      .select("id")
      .eq("automation_key", "publish")
      .eq("action_type", "publication")
      .eq("target_tool", "booster")
      .eq("status", "pending_validation")
      .eq("execution_policy", "manual_validation")
      .eq("validation_required", true)
      .lte("scheduled_for", args.nowIso)
      .contains("metadata", { editorialPlan: true })
      .not("payload", "cs", JSON.stringify({ publicationRevisionReview: { required: true } }));
    if (error) throw error;
    return Array.isArray(data) ? data.length : 0;
  }

  // Cette mise à jour conditionnelle est le verrou d'échéance : elle ne peut
  // jamais refuser une ligne déjà gagnée par la validation atomique.
  const { data, error } = await supabaseAdmin
    .from("inr_agent_actions")
    .update({
      status: "refused",
      validated_at: null,
      refused_at: args.nowIso,
      last_error: EDITORIAL_VALIDATION_EXPIRED_MESSAGE,
      updated_at: args.nowIso,
    })
    .eq("automation_key", "publish")
    .eq("action_type", "publication")
    .eq("target_tool", "booster")
    .eq("status", "pending_validation")
    .eq("execution_policy", "manual_validation")
    .eq("validation_required", true)
    .lte("scheduled_for", args.nowIso)
    .contains("metadata", { editorialPlan: true })
      .not("payload", "cs", JSON.stringify({ publicationRevisionReview: { required: true } }))
    .select("id");
  if (error) throw error;
  return Array.isArray(data) ? data.length : 0;
}

async function claimAction(row: ScheduledActionCronRow) {
  const attemptCount = Math.max(0, Number(row.attempt_count || 0)) + 1;
  const { data, error } = await supabaseAdmin
    .from("inr_agent_scheduled_actions")
    .update({
      status: "running",
      attempt_count: attemptCount,
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id)
    .eq("user_id", row.user_id)
    .eq("status", "scheduled")
    .eq("updated_at", row.updated_at)
    .eq("scheduled_at", row.scheduled_at)
    .lte("scheduled_at", new Date().toISOString())
    .select(SCHEDULED_ACTION_SELECT)
    .maybeSingle();

  if (error) throw error;
  return data as ScheduledActionCronRow | null;
}

async function automaticPublicationStillAuthorized(row: ScheduledActionCronRow) {
  return isInrAgentAdminScheduledPublicationAuthorized({ supabase: supabaseAdmin, row, isCron: true });
}

async function syncSourceActionOutcome(
  row: ScheduledActionCronRow,
  outcome: "completed" | "failed",
  error?: string | null,
) {
  const payload = asRecord(row.payload);
  const publishPayload = asRecord(payload.publishPayload);
  const explicitSourceActionId = trimDiagnosticText(
    payload.sourceActionId || publishPayload.inrAgentActionId,
    120,
  );
  const sourceActionId = trimDiagnosticText(
    explicitSourceActionId || (row.source === "automatic" ? row.id : ""),
    120,
  );
  // Les actions reconstruites depuis une programmation utilisent un identifiant
  // d'interface `scheduled-...`, qui n'est pas la clé UUID d'inr_agent_actions.
  // Ne jamais l'envoyer à Postgres : la programmation reste la source durable.
  if (!sourceActionId || !UUID_PATTERN.test(sourceActionId)) return;
  const now = new Date().toISOString();
  let actionUpdate: any = supabaseAdmin
    .from("inr_agent_actions")
    .update({
      status: outcome,
      completed_at: outcome === "completed" ? now : null,
      last_error: outcome === "failed" ? trimDiagnosticText(error, 1_000) : null,
      updated_at: now,
    })
    .eq("id", sourceActionId)
    .eq("user_id", row.user_id)
    .eq("status", "scheduled");
  if (row.source === "automatic") {
    actionUpdate = actionUpdate
      .eq("execution_policy", "automatic_after_settings")
      .eq("validation_required", false);
  } else {
    actionUpdate = actionUpdate.not("validated_at", "is", null);
  }
  const { error: syncError } = await actionUpdate;
  if (syncError) {
    console.error(
      "[inr-agent-scheduled-actions] source action status sync failed",
      syncError,
    );
  }
}

async function markDone(row: ScheduledActionCronRow, execution: Record<string, unknown>) {
  const now = new Date().toISOString();
  const executionStatus = execution.status === "processing" ? "processing" : "done";
  let builder: any = supabaseAdmin
    .from("inr_agent_scheduled_actions")
    .update({
      status: "done",
      executed_at: now,
      last_error: null,
      payload: mergeExecutionPayload(row, { ...execution, status: executionStatus }),
      updated_at: now,
    })
    .eq("id", row.id)
    .eq("user_id", row.user_id)
    .eq("status", "running");
  if (row.updated_at) builder = builder.eq("updated_at", row.updated_at);
  const { data, error } = await builder.select("id").maybeSingle();

  if (error) throw error;
  return Boolean(data);
}

async function markFailedOrRetry(row: ScheduledActionCronRow, args: {
  error: string;
  detail?: string | null;
  retriable: boolean;
  httpStatus?: number | null;
  payload?: Record<string, unknown>;
  retryAfterSeconds?: number | null;
  preserveAttemptCount?: boolean;
  publicationId?: string | null;
  historyEventId?: string | null;
  historyPersisted?: boolean | null;
  summary?: Record<string, unknown> | null;
  results?: Record<string, unknown> | null;
}) {
  const now = new Date();
  const attemptCount = Math.max(1, Number(row.attempt_count || 1));
  const retryDelayMs = Math.min(
    30 * 60 * 1000,
    Math.max(
      30 * 1000,
      Number(args.retryAfterSeconds || 0) > 0
        ? Number(args.retryAfterSeconds) * 1000
        : RETRY_DELAY_MS,
    ),
  );
  const shouldRetry =
    args.retriable &&
    (args.preserveAttemptCount || attemptCount < MAX_EXECUTION_ATTEMPTS);
  const nextRetryAt = shouldRetry
    ? new Date(now.getTime() + retryDelayMs).toISOString()
    : null;
  const status = shouldRetry ? "scheduled" : "failed";
  const nextAttemptCount = args.preserveAttemptCount
    ? Math.max(0, attemptCount - 1)
    : attemptCount;
  let builder: any = supabaseAdmin
    .from("inr_agent_scheduled_actions")
    .update({
      status,
      scheduled_at: nextRetryAt || row.scheduled_at,
      attempt_count: nextAttemptCount,
      last_error: args.error,
      payload: mergeExecutionPayload(row, {
        status,
        error: args.error,
        detail: args.detail || null,
        httpStatus: args.httpStatus || null,
        retriable: args.retriable,
        retryAfterSeconds: args.retryAfterSeconds || null,
        preserveAttemptCount: args.preserveAttemptCount === true,
        nextRetryAt,
        attemptCount: nextAttemptCount,
        publicationId: args.publicationId || null,
        historyEventId: args.historyEventId || null,
        historyPersisted: args.historyPersisted === true,
        summary: args.summary || null,
        results: args.results || null,
        response: args.payload || null,
      }),
      updated_at: now.toISOString(),
    })
    .eq("id", row.id)
    .eq("user_id", row.user_id)
    .eq("status", "running");
  if (row.updated_at) builder = builder.eq("updated_at", row.updated_at);
  const { data, error } = await builder.select("id").maybeSingle();

  if (error) throw error;
  return { status, nextRetryAt, updated: Boolean(data) };
}

async function postInternalJson(args: { origin: string; userId: string; path: string; body: Record<string, unknown>; timeoutMs: number }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), args.timeoutMs);
  try {
    const response = await fetch(`${args.origin}${args.path}`, {
      method: "POST",
      headers: buildInternalCronHeaders(args.userId),
      body: JSON.stringify(args.body),
      cache: "no-store",
      signal: controller.signal,
    });
    const responseText = await response.text().catch(() => "");
    const payload = safeJsonParse(responseText);
    return { response, responseText, payload };
  } finally {
    clearTimeout(timeout);
  }
}

async function executeMailCampaign(row: ScheduledActionCronRow, origin: string, timeoutMs: number): Promise<ExecutionResult> {
  const payload = asRecord(row.payload);
  const campaign = asRecord(payload.campaign);
  if (!Object.keys(campaign).length) {
    return {
      ok: false,
      status: "failed",
      scheduledActionId: row.id,
      targetTool: String(row.target_tool || "mails"),
      error: "Campagne programmée incomplète.",
      detail: "Le payload ne contient pas de bloc campaign.",
      retriable: false,
    };
  }

  const metadata = normalizeScheduledCampaignOrigin(row, campaign);

  try {
    const idempotencyKey = getScheduledCampaignIdempotencyKey(row, campaign);
    const { response, responseText, payload: responsePayload } = await postInternalJson({
      origin,
      userId: row.user_id,
      path: "/api/crm/campaigns",
      timeoutMs,
      body: {
        ...campaign,
        idempotencyKey,
        metadata: {
          ...metadata,
          idempotencyKey,
        },
      },
    });

    const idempotent = responsePayload.idempotent === true;
    const idempotencyPending = responsePayload.idempotencyPending === true;
    const retryAfterSeconds = parseRetryAfterSeconds(
      responsePayload.retryAfterSeconds || response.headers.get("Retry-After"),
      60,
    );

    if (idempotencyPending || responsePayload.code === "execution_already_running") {
      const error = errorFromPayload(
        responsePayload,
        "Campagne programmée déjà en cours de traitement.",
      );
      const detail =
        trimDiagnosticText(responsePayload.detail, 900) ||
        trimDiagnosticText(responseText, 900) ||
        null;
      return {
        ok: false,
        status: "failed",
        scheduledActionId: row.id,
        targetTool: String(row.target_tool || "mails"),
        error,
        detail,
        retriable: true,
        retryAfterSeconds,
        preserveAttemptCount: true,
        idempotencyKey,
        idempotencyState: "running",
        idempotent,
      };
    }

    if (!response.ok) {
      const error = errorFromPayload(responsePayload, response.statusText || "Création de campagne impossible.");
      const detail = trimDiagnosticText(responsePayload.detail, 900) || trimDiagnosticText(responseText, 900) || null;
      return {
        ok: false,
        status: "failed",
        scheduledActionId: row.id,
        targetTool: String(row.target_tool || "mails"),
        error,
        detail,
        retriable: isRetriableHttpFailure(response.status, error),
        retryAfterSeconds,
        idempotencyKey,
        idempotencyState: idempotent ? "completed" : "acquired",
        idempotent,
      };
    }

    const campaignId = typeof responsePayload.campaignId === "string" ? responsePayload.campaignId : null;
    if (!campaignId) {
      return {
        ok: false,
        status: "failed",
        scheduledActionId: row.id,
        targetTool: String(row.target_tool || "mails"),
        error: "Campagne créée mais identifiant introuvable.",
        detail: "La route /api/crm/campaigns n’a pas renvoyé campaignId.",
        retriable: true,
        idempotencyKey,
        idempotencyState: idempotent ? "completed" : "acquired",
        idempotent,
      };
    }

    // La campagne reste en file d’attente. Le cron dédié /api/cron/mail-campaigns
    // applique le verrou par boîte, la cadence et les pauses anti-spam.

    return {
      ok: true,
      status: "done",
      scheduledActionId: row.id,
      targetTool: String(row.target_tool || "mails"),
      campaignId,
      idempotencyKey,
      idempotencyState: idempotent ? "completed" : "acquired",
      idempotent,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Campagne programmée impossible.";
    return {
      ok: false,
      status: "failed",
      scheduledActionId: row.id,
      targetTool: String(row.target_tool || "mails"),
      error: message,
      detail: error instanceof Error ? error.stack?.slice(0, 1600) || null : null,
      retriable: isRetriableHttpFailure(null, message),
    };
  }
}

async function executePublication(row: ScheduledActionCronRow, origin: string, timeoutMs: number): Promise<ExecutionResult> {
  const snapchatAccess = scheduledPublicationChannels(row).some(key => key.toLowerCase() === "snapchat") &&
    await (await import("@/lib/premiumSocialAccess")).hasSnapchatAccess(row.user_id);
  const publicationRequest = buildScheduledPublicationRequest(row, snapchatAccess);
  if (!publicationRequest) {
    return {
      ok: false,
      status: "failed",
      scheduledActionId: row.id,
      targetTool: String(row.target_tool || "booster"),
      error: "Publication programmée incomplète.",
      detail: "Le payload ne contient pas de bloc publishPayload.",
      retriable: false,
    };
  }

  try {
    if (publicationRequest.body.source === "inr_agent" && Object.keys(publicationRequest.body.clientPreflightFailuresByChannel || {}).length) {
      const { recoverScheduledAgentImages } = await import("@/lib/inrAgentScheduledImageRecovery");
      publicationRequest.body = await recoverScheduledAgentImages(row.user_id, row.payload, publicationRequest.body);
    }
    const { response, responseText, payload: responsePayload } = await postInternalJson({
      origin,
      userId: row.user_id,
      path: "/api/booster/publish-now",
      timeoutMs,
      body: publicationRequest.body,
    });
    const dispatch = interpretScheduledPublicationResponse({
      httpStatus: response.status,
      httpOk: response.ok,
      responsePayload,
      responseText,
      retryAfter: response.headers.get("Retry-After"),
      idempotencyKey: publicationRequest.idempotencyKey,
    });
    return {
      ...dispatch,
      scheduledActionId: row.id,
      targetTool: String(row.target_tool || "booster"),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Publication programmée impossible.";
    return {
      ok: false,
      status: "failed",
      scheduledActionId: row.id,
      targetTool: String(row.target_tool || "booster"),
      error: message,
      detail: error instanceof Error ? error.stack?.slice(0, 1600) || null : null,
      retriable: isRetriableHttpFailure(null, message),
      idempotencyKey: publicationRequest.idempotencyKey,
      idempotencyState: "none",
    };
  }
}

async function executeScheduledAction(row: ScheduledActionCronRow, origin: string, timeoutMs: number): Promise<ExecutionResult> {
  const targetTool = String(row.target_tool || "").toLowerCase();
  const actionType = String(row.action_type || "").toLowerCase();
  const payload = asRecord(row.payload);
  const kind = String(payload.kind || "").toLowerCase();

  if (targetTool === "booster" || actionType === "publication" || kind === "manual_publish_schedule") {
    return executePublication(row, origin, timeoutMs);
  }

  if (
    targetTool === "mails" ||
    targetTool === "propulser" ||
    targetTool === "fideliser" ||
    actionType === "campaign" ||
    actionType === "mailing" ||
    kind === "mail_campaign"
  ) {
    return executeMailCampaign(row, origin, timeoutMs);
  }

  return {
    ok: false,
    status: "failed",
    scheduledActionId: row.id,
    targetTool: targetTool || "agent",
    error: "Type d’action programmée non pris en charge.",
    detail: `target_tool=${targetTool || "?"}, action_type=${actionType || "?"}, kind=${kind || "?"}`,
    retriable: false,
  };
}

async function updateSelectedScheduledAction(row: ScheduledActionCronRow, patch: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.from("inr_agent_scheduled_actions").update(patch)
    .eq("id", row.id).eq("user_id", row.user_id).eq("status", "scheduled")
    .eq("updated_at", row.updated_at).eq("scheduled_at", row.scheduled_at)
    .select("id").maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

async function parkIneligibleScheduledAction(row: ScheduledActionCronRow, reason: string) {
  const now = new Date().toISOString();
  // Keep the publication and its stable idempotency key. A deliberate reschedule
  // clears this marker; upgrading must not publish an old backlog unexpectedly.
  return updateSelectedScheduledAction(row, {
    payload: { ...asRecord(row.payload), scheduledEligibilityBlocked: true,
      scheduledEligibilityReason: reason, scheduledEligibilityBlockedAt: now },
    last_error: "Programmation suspendue : abonnement ou offre incompatible. Après activation, choisissez une nouvelle date ou lancez explicitement cette action.",
    updated_at: now,
  });
}

async function processDueScheduledActions(args: { origin: string; maxRows: number; timeoutMs: number; dryRun: boolean }) {
  // Leave time to persist the final claim outcome before the function deadline.
  const deadline = Date.now() + 95_000;
  if (!args.dryRun) await resetStaleRunningActions();

  const nowIso = new Date().toISOString();
  let expiredEditorialValidations = 0;
  let editorialExpirationError: string | null = null;
  try {
    expiredEditorialValidations = await refuseExpiredEditorialValidations({
      nowIso,
      dryRun: args.dryRun,
    });
    await recoverInterruptedPublicationRevisions({ supabase: supabaseAdmin, dryRun: args.dryRun });
    await markExpiredPublicationRevisions({ supabase: supabaseAdmin, nowIso, dryRun: args.dryRun });
  } catch (expirationError) {
    editorialExpirationError =
      expirationError instanceof Error
        ? trimDiagnosticText(expirationError.message, 500)
        : "Contrôle des validations éditoriales expirées impossible.";
    console.error(
      "[inr-agent-scheduled-actions] editorial validation expiration failed",
      expirationError,
    );
  }

  const results: ExecutionResult[] = [];
  const pageSize = Math.max(20, args.maxRows);
  let cursor: { at: string; id: string } | null = null;
  let scanned = 0;
  let executions = 0;
  pages: while (scanned < 500 && Date.now() < deadline - 5_000 && executions < args.maxRows) {
    let selection = supabaseAdmin.from("inr_agent_scheduled_actions")
      .select(SCHEDULED_ACTION_SELECT).eq("status", "scheduled")
      .is("payload->>scheduledEligibilityBlocked", null)
      .is("payload->>scheduledBatchPreparationPending", null)
      .lte("scheduled_at", nowIso).order("scheduled_at", { ascending: true })
      .order("id", { ascending: true }).limit(pageSize);
    if (cursor) selection = selection.or(
      `scheduled_at.gt.${cursor.at},and(scheduled_at.eq.${cursor.at},id.gt.${cursor.id})`,
    );
    const { data, error } = await selection;
    if (error) {
      if (isMissingTableError(error)) return { tableMissing: true, results, expiredEditorialValidations, editorialExpirationError };
      throw error;
    }
    const rows = (Array.isArray(data) ? data : []) as ScheduledActionCronRow[];
    if (!rows.length) break;
    scanned += rows.length;
    const lastRow = rows[rows.length - 1];
    cursor = { at: String(lastRow.scheduled_at), id: lastRow.id };
    const activeAccountIds = await getActiveSubscriptionAccountIds(rows.map((row) => row.user_id), Date.parse(nowIso));
    const editionsByAccount = await getDashboardEditionsForAccountIds(rows.map((row) => row.user_id));

    for (const row of rows) {
      if (Date.now() >= deadline - 5_000 || executions >= args.maxRows) break pages;

    // An automatic publication that lost consent or plan rights must leave the
    // scheduled state. Even a suspension marker on that state requires live authorization.
    try {
      const stillAuthorized = await automaticPublicationStillAuthorized(row);
      if (!stillAuthorized) {
        if (!args.dryRun) {
          const cancelled = await updateSelectedScheduledAction(row, {
            status: "cancelled",
            last_error: "Publication automatique annulée : le professionnel a modifié ses réglages iNr’Agent.",
            updated_at: new Date().toISOString(),
          });
          if (cancelled) await parkInrAgentAdminAutomaticPublications({ supabase: supabaseAdmin, accountId: row.user_id,
            actionId: trimDiagnosticText(asRecord(row.payload).sourceActionId, 120) || row.id });
        }
        results.push({
          ok: true,
          status: "skipped",
          scheduledActionId: row.id,
          targetTool: String(row.target_tool || "agent"),
          detail: args.dryRun
            ? "automatic_authorization_revoked_dry_run"
            : "automatic_authorization_revoked",
        });
        continue;
      }
    } catch (authorizationError) {
      results.push({
        ok: false,
        status: "failed",
        scheduledActionId: row.id,
        targetTool: String(row.target_tool || "agent"),
        error:
          authorizationError instanceof Error
            ? authorizationError.message
            : "Vérification du mode automatique impossible.",
        retriable: true,
      });
      continue;
    }
    const edition = editionsByAccount.get(row.user_id);
    const eligibilityReason = edition === "basic" && !isManualBoosterPublicationSchedule(row)
      ? "standard_required"
      : !activeAccountIds.has(row.user_id)
        ? "subscription_inactive"
        : edition === "standard" && !isStandardAgentActionDescriptor(row)
          ? "premium_required" : null;
    if (eligibilityReason) {
      try {
        const parked = args.dryRun || await parkIneligibleScheduledAction(row, eligibilityReason);
        results.push({ ok: true, status: "skipped", scheduledActionId: row.id,
          targetTool: String(row.target_tool || "agent"),
          detail: parked ? eligibilityReason + (args.dryRun ? "_dry_run" : "") : "revision_changed" });
      } catch (parkingError) {
        results.push({ ok: false, status: "failed", scheduledActionId: row.id,
          targetTool: String(row.target_tool || "agent"),
          error: parkingError instanceof Error ? parkingError.message : "Suspension de la programmation impossible.", retriable: true });
      }
      continue;
    }
    if (args.dryRun) {
      executions += 1;
      results.push({
        ok: true,
        status: "skipped",
        scheduledActionId: row.id,
        targetTool: String(row.target_tool || "agent"),
        detail: "dry_run",
      });
      continue;
    }

    let claimed: ScheduledActionCronRow | null = null;
    try {
      claimed = await claimAction(row);
    } catch (claimError) {
      const message = claimError instanceof Error ? claimError.message : "Verrouillage impossible.";
      results.push({
        ok: false,
        status: "failed",
        scheduledActionId: row.id,
        targetTool: String(row.target_tool || "agent"),
        error: message,
        retriable: true,
      });
      continue;
    }

    if (!claimed) {
      results.push({
        ok: true,
        status: "skipped",
        scheduledActionId: row.id,
        targetTool: String(row.target_tool || "agent"),
        detail: "already_claimed",
      });
      continue;
    }

    executions += 1;
    // Recheck after the durable claim: a role or opt-in may have changed since selection.
    let result: ExecutionResult;
    try {
      if (!await automaticPublicationStillAuthorized(claimed)) {
        const cancelled = await supabaseAdmin.from("inr_agent_scheduled_actions").update({ status: "cancelled",
          last_error: "L’autorisation de publication automatique a été révoquée.", updated_at: new Date().toISOString() })
          .eq("id", claimed.id).eq("user_id", claimed.user_id).eq("status", "running").eq("updated_at", claimed.updated_at)
          .select("id").maybeSingle();
        if (cancelled.error) throw cancelled.error;
        if (cancelled.data) await parkInrAgentAdminAutomaticPublications({ supabase: supabaseAdmin, accountId: claimed.user_id,
          actionId: trimDiagnosticText(asRecord(claimed.payload).sourceActionId, 120) || claimed.id });
        results.push({ ok: true, status: "skipped", scheduledActionId: claimed.id,
          targetTool: String(claimed.target_tool || "agent"), detail: "automatic_authorization_revoked" });
        continue;
      }
      result = await executeScheduledAction(claimed, args.origin, Math.min(args.timeoutMs, Math.max(1, deadline - Date.now() - 5_000)));
    } catch (executionError) {
      // One unavailable dependency must not abandon the rest of the batch or
      // leave an acquired job running until stale-claim recovery.
      result = { ok: false, status: "failed", scheduledActionId: claimed.id,
        targetTool: String(claimed.target_tool || "agent"), retriable: true,
        error: executionError instanceof Error ? executionError.message : "Exécution temporairement indisponible." };
    }
    try {
      if (result.ok) {
        const transitioned = await markDone(claimed, {
          status: result.status,
          targetTool: result.targetTool,
          campaignId: result.campaignId || null,
          publicationId: result.publicationId || null,
          historyEventId: result.historyEventId || null,
          historyPersisted: result.historyPersisted === true,
          summary: result.summary || null,
          results: result.results || null,
          idempotencyKey: result.idempotencyKey || null,
          idempotencyState: result.idempotencyState || null,
          idempotent: result.idempotent === true,
          entrusted: result.entrusted === true,
          queued: result.queued === true,
          asyncDispatch: result.asyncDispatch === true,
          phase: result.phase || null,
        });
        if (transitioned) {
          await syncSourceActionOutcome(claimed, "completed");
          await notifyScheduledActionOutcome(claimed, {
            outcome: result.status === "processing" ? "processing" : "done",
            campaignId: result.campaignId || null,
            publicationId: result.publicationId || null,
          });
        } else {
          result.detail = result.detail || "claim_lost_after_execution";
        }
      } else {
        const failure = await markFailedOrRetry(claimed, {
          error: result.error || "Action programmée impossible.",
          detail: result.detail || null,
          retriable: result.retriable === true,
          retryAfterSeconds: result.retryAfterSeconds || null,
          preserveAttemptCount: result.preserveAttemptCount === true,
          publicationId: result.publicationId || null,
          historyEventId: result.historyEventId || null,
          historyPersisted: result.historyPersisted,
          summary: result.summary || null,
          results: result.results || null,
          payload: {
            idempotencyKey: result.idempotencyKey || null,
            idempotencyState: result.idempotencyState || null,
            idempotent: result.idempotent === true,
          },
        });
        result.status = failure.updated
          ? failure.status === "scheduled"
            ? "retried"
            : "failed"
          : "skipped";
        result.nextRetryAt = failure.updated ? failure.nextRetryAt : null;
        if (!failure.updated) {
          result.detail = result.detail || "claim_lost_after_execution";
        } else if (result.status === "failed") {
          await syncSourceActionOutcome(
            claimed,
            "failed",
            result.error || null,
          );
          await notifyScheduledActionOutcome(claimed, {
            outcome: "failed",
            error: result.error || "Action programmée impossible.",
          });
        }
      }
    } catch (updateError) {
      const message = updateError instanceof Error ? updateError.message : "Mise à jour du statut impossible.";
      results.push({ ...result, ok: false, status: "failed", error: message, retriable: true });
      continue;
    }

    results.push(result);
    }
    if (rows.length < pageSize) break;
  }

  return {
    tableMissing: false,
    results,
    expiredEditorialValidations,
    editorialExpirationError,
  };
}

export async function POST(req: Request) {
  if (!isAuthorizedCronRequest(req)) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }

  const url = new URL(req.url);
  const dryRun = url.searchParams.get("dryRun") === "1";
  const maxRows = Math.min(50, Math.max(1, Number(url.searchParams.get("max") || 20)));
  const timeoutMs = Math.min(120_000, Math.max(15_000, Number(url.searchParams.get("timeoutMs") || 60_000)));
  const origin = getAppOriginFromRequest(req);

  try {
    const {
      tableMissing,
      results,
      expiredEditorialValidations,
      editorialExpirationError,
    } = await processDueScheduledActions({ origin, maxRows, timeoutMs, dryRun });
    const summary = results.reduce<Record<string, number>>((acc, result) => {
      acc[result.status] = (acc[result.status] || 0) + 1;
      return acc;
    }, {});

    return NextResponse.json({
      success: !tableMissing && !editorialExpirationError,
      tableMissing,
      dryRun,
      expiredEditorialValidations,
      editorialExpirationError,
      processed: results.length,
      summary,
      results,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Traitement des actions programmées impossible.";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return POST(req);
}
