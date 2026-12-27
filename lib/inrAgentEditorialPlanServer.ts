import "server-only";
import { isInrAgentExistingMediaChoice, isInrAgentLibraryChoice } from "@/lib/inrAgentPublicationMediaMix";
import { inrAgentAutomationRevisionFilters, inrAgentAutomationSnapshotMatches } from "@/lib/inrAgentAutomationSnapshot";
import { canUseInrAgentPublicationSettings } from "@/lib/inrAgentPublicationOptionAccessServer";
import { INR_AGENT_ADMIN_PUBLISH_MODE, inrAgentAdminMarkerMatchesOptIn, readInrAgentAdminAutomaticPublish } from "@/lib/inrAgentAdminPublishPolicy";
import { isInrAgentAdminAutomaticPublicationAuthorized, parkInrAgentAdminAutomaticPublications } from "@/lib/inrAgentAdminPublishServer";

import { createHash } from "node:crypto";
import {
  filterInrAgentPublicationChannels,
  inrAgentManualReviewPublicationChannels,
  preparedInrAgentPublicationChannels,
  withInrAgentPublicationChannelReview,
  unvalidatedInrAgentPublicationChannels,
} from "@/lib/inrAgentPublicationChannelSelection";

import { buildInternalCronHeaders } from "@/lib/cronAuth";
import {
  buildInrAgentEditorialPlan,
  getInrAgentEditorialPlanSignatures,
  INR_AGENT_IMAGES_PER_PUBLICATION,
  INR_AGENT_EDITORIAL_PLAN_VERSION,
  type InrAgentEditorialSlot,
} from "@/lib/inrAgentEditorialPlanning";
import {
  buildInrAgentEditorialFocusPlan,
  normalizeInrAgentEditorialFocus,
} from "@/lib/inrAgentEditorialVariation";
import {
  claimInrAgentPublicationIdea,
  loadInrAgentPublicationIdeas,
  releaseAbandonedInrAgentPublicationIdeas,
  releaseInrAgentPublicationIdea,
} from "@/lib/inrAgentPublicationIdeaLifecycle";
import { wasInrAgentPublicationIdeaPreviouslyGenerated } from "@/lib/inrAgentPublicationIdeaReuse";
import {
  inrAgentPublicationIdeaSubjectKey,
  matchingInrAgentPublicationIdeaRow,
} from "@/lib/inrAgentPublicationIdeaSelection";
import { getBoosterGenerationContext } from "@/lib/boosterGenerationContext";
import {
  INR_AGENT_EDITORIAL_SLOT_CHANGED,
  INR_AGENT_LEGACY_IMAGE_REPAIR_VERSION,
  automaticScheduleFailure,
  inrAgentEditorialErrorCode,
  inrAgentEditorialPreparationError,
  inrAgentEditorialPublicErrorMessage,
  inrAgentEditorialRetryDecision,
  inrAgentEditorialRetryReason,
  isTerminalInrAgentEditorialFailure,
  shouldRecoverInrAgentEditorialFailure,
  shouldResumeInrAgentMediaCreditFailure,
  shouldRearmLegacyInrAgentEditorialImage,
} from "@/lib/inrAgentEditorialRetryPolicy";
import {
  deterministicEditorialActionId,
  editorialPlanEpoch,
  shouldReplaceTerminalEditorialRow,
} from "@/lib/inrAgentEditorialRecoveryPolicy";
import {
  automationSettingsToDbRow,
  normalizeInrAgentPublicationIdeas,
  sanitizeInrAgentAutomationSettings,
  type InrAgentAutomationSettings,
  type InrAgentChannel,
  type InrAgentTone,
} from "@/lib/inrAgentSettings";
import {
  missingPreparedInrAgentPublishChannels,
  resolveInrAgentEditorialRepairChannels,
} from "@/lib/inrAgentPublishChannels";
import { deliverInrAgentValidationReadyEmail } from "@/lib/inrAgentValidationEmailDelivery";
import {
  buildValidationNoticeDedupeKey,
  buildValidationNoticeDeliveryKey,
  chooseValidationNotices,
  INR_AGENT_READY_NOTICE_KIND,
  INR_AGENT_REMINDER_NOTICE_KIND,
  INR_AGENT_VALIDATION_EMAIL_SCOPE_V1,
  INR_AGENT_VALIDATION_EMAIL_SCOPE_V2,
} from "@/lib/inrAgentValidationNoticePolicy";
import { insertNotificationOnce } from "@/lib/notificationWriter";
import { hasAgentAutomationAccess } from "@/lib/dashboardEdition";
import { getDashboardEditionForAccountId } from "@/lib/dashboardEditionServer";
import { withInrAgentEditorialGenerationLease } from "@/lib/inrAgentEditorialGenerationLease";

type SupabaseLike = any;
type JsonRecord = Record<string, unknown>;

export type InrAgentEditorialAutomationRow = {
  updated_at?: string | null;
  enabled?: boolean | null;
  frequency?: string | null;
  day_of_week?: number | null;
  time?: string | null;
  validation_mode?: string | null;
  allowed_channels?: string[] | null;
  allowed_themes?: string[] | null;
  use_image_bank?: boolean | null;
  image_required?: boolean | null;
  recipient_scope?: string | null;
  source_strategy?: string | null;
  last_prepared_at?: string | null;
  last_executed_at?: string | null;
  next_run_at?: string | null;
  metadata?: JsonRecord | null;
};

type EditorialActionRow = {
  id: string;
  status: string;
  title?: string | null;
  preview_text?: string | null;
  scheduled_for: string | null;
  validation_required?: boolean | null;
  execution_policy?: string | null;
  image_assets?: unknown[] | null;
  target_channels?: unknown[] | null;
  payload: JsonRecord | null;
  metadata: JsonRecord | null;
  refused_at?: string | null;
  validated_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

const EDITORIAL_ACTION_SELECT =
  "id,status,title,preview_text,scheduled_for,validation_required,execution_policy,target_channels,image_assets,payload,metadata,refused_at,validated_at,created_at,updated_at";
const EDITORIAL_MUTABLE_STATUSES = new Set([
  "draft",
  "executing",
  "failed",
  "prepared",
  "pending_validation",
  "pending",
]);
const EDITORIAL_GENERATION_LEASE_MS = 20 * 60 * 1000;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function cleanText(value: unknown, maxLength = 500) {
  return String(value || "").trim().slice(0, maxLength);
}

function errorMessage(value: unknown) {
  if (value instanceof Error) return value.message;
  return cleanText(value, 1_000) || "Préparation éditoriale impossible.";
}

export function inrAgentAutomationFromEditorialRow(
  row: InrAgentEditorialAutomationRow | null | undefined,
): InrAgentAutomationSettings {
  return sanitizeInrAgentAutomationSettings("publish", {
    enabled: row?.enabled ?? undefined,
    frequency: row?.frequency as InrAgentAutomationSettings["frequency"],
    dayOfWeek: row?.day_of_week ?? undefined,
    time: row?.time ?? undefined,
    validationMode:
      row?.validation_mode as InrAgentAutomationSettings["validationMode"],
    allowedChannels:
      row?.allowed_channels as InrAgentAutomationSettings["allowedChannels"],
    allowedThemes:
      row?.allowed_themes as InrAgentAutomationSettings["allowedThemes"],
    useImageBank: row?.use_image_bank ?? undefined,
    imageRequired: row?.image_required ?? undefined,
    recipientScope:
      row?.recipient_scope as InrAgentAutomationSettings["recipientScope"],
    sourceStrategy:
      row?.source_strategy as InrAgentAutomationSettings["sourceStrategy"],
    lastPreparedAt: row?.last_prepared_at ?? null,
    lastExecutedAt: row?.last_executed_at ?? null,
    nextRunAt: row?.next_run_at ?? null,
    metadata: row?.metadata ?? {},
  });
}

export function inrAgentEditorialActionId(
  userId: string,
  slotKey: string,
  planEpoch?: string | null,
) {
  return deterministicEditorialActionId({
    version: INR_AGENT_EDITORIAL_PLAN_VERSION,
    userId,
    slotKey,
    planEpoch,
  });
}

function editorialPlanPayload(
  slot: InrAgentEditorialSlot,
  timezone: string,
  state: "queued" | "generating" | "ready" | "failed" = "queued",
) {
  return {
    version: INR_AGENT_EDITORIAL_PLAN_VERSION,
    slotKey: slot.slotKey,
    scheduledFor: slot.scheduledFor,
    sequence: slot.sequence,
    totalSlots: slot.totalSlots,
    theme: slot.theme,
    tone: slot.tone,
    mediaKind: slot.mediaKind,
    imageCount: slot.imageCount,
    ...(slot.mediaChoice ? { mediaChoice: slot.mediaChoice } : {}),
    ...(slot.videoDurationSeconds ? { videoDurationSeconds: slot.videoDurationSeconds } : {}),
    channels: slot.channels,
    timezone,
    scheduleSignature: slot.scheduleSignature,
    criteriaSignature: slot.criteriaSignature,
    ...(slot.focus ? { focus: slot.focus } : {}),
    state,
  };
}

function rowEditorialPlan(row: EditorialActionRow) {
  return asRecord(asRecord(row.payload).editorialPlan);
}

function editorialSubjectHistory(rows: EditorialActionRow[]) {
  const subjects: string[] = [];
  for (const row of rows) {
    const payload = asRecord(row.payload);
    const plan = rowEditorialPlan(row);
    const focus = normalizeInrAgentEditorialFocus(plan.focus);
    subjects.push(
      focus?.source === "professional_idea" && !isSuccessfullyPreparedEditorialRow(row)
        ? ""
        : cleanText(focus?.subject, 600),
      cleanText(payload.idea, 1_000),
      cleanText(row.title, 280),
      cleanText(row.preview_text, 600),
    );
  }
  return Array.from(new Set(subjects.filter(Boolean)));
}

async function loadPublishedEditorialSubjectHistory(args: {
  supabase: SupabaseLike;
  userId: string;
}) {
  try {
    const { data, error } = await args.supabase
      .from("publications")
      .select("title,content,idea")
      .eq("user_id", args.userId)
      .order("created_at", { ascending: false })
      .limit(24);
    if (error || !Array.isArray(data)) return [];
    return data.flatMap((row) => {
      const record = asRecord(row);
      return [
        cleanText(record.title, 280),
        cleanText(record.idea, 1_000),
        cleanText(record.content, 1_000),
      ].filter(Boolean);
    });
  } catch {
    // L'absence temporaire d'historique ne doit jamais empêcher le planning.
    return [];
  }
}

function validationRequiredForMode(
  validationMode: InrAgentAutomationSettings["validationMode"],
) {
  void validationMode;
  return true;
}

function executionPolicyForMode(
  validationMode: InrAgentAutomationSettings["validationMode"],
) {
  void validationMode;
  return "manual_validation";
}

function readyStatusForMode(
  validationMode: InrAgentAutomationSettings["validationMode"],
) {
  void validationMode;
  return "pending_validation";
}

function isGeneratedEditorialRow(row: EditorialActionRow) {
  const plan = rowEditorialPlan(row);
  const metadata = asRecord(row.metadata);
  return (
    cleanText(plan.state, 40) === "ready" ||
    cleanText(metadata.editorialState, 40) === "ready" ||
    Boolean(cleanText(plan.generatedAt, 80)) ||
    (Array.isArray(row.image_assets) && row.image_assets.length > 0)
  );
}

function isSuccessfullyPreparedEditorialRow(row: EditorialActionRow) {
  const plan = rowEditorialPlan(row);
  const metadata = asRecord(row.metadata);
  return cleanText(plan.state, 40) === "ready" ||
    cleanText(metadata.editorialState, 40) === "ready" ||
    Boolean(cleanText(metadata.editorialGeneratedAt, 80));
}

function isTerminalEditorialFailureRow(row: EditorialActionRow) {
  const metadata = asRecord(row.metadata);
  return isTerminalInrAgentEditorialFailure({
    status: row.status,
    editorialState: cleanText(metadata.editorialState, 40),
    attempts: Number(metadata.editorialAttempts) || 0,
    error: metadata.editorialLastError,
    errorCode: metadata.editorialLastErrorCode,
    retryable: metadata.editorialRetryable,
    retryReason: metadata.editorialRetryReason,
  });
}

function missingGeneratedEditorialChannels(
  row: EditorialActionRow,
  plannedChannels: readonly InrAgentChannel[],
) {
  if (!isGeneratedEditorialRow(row)) return [];
  const payload = asRecord(row.payload);
  const nested = asRecord(payload.publishPayload);
  const metadata = asRecord(row.metadata);
  const repairChannels = resolveInrAgentEditorialRepairChannels({
    plannedChannels,
    preparedChannels: Array.isArray(metadata.editorialPreparedChannels)
      ? metadata.editorialPreparedChannels
      : null,
    targetChannels: row.target_channels,
  });
  return missingPreparedInrAgentPublishChannels({
    plannedChannels: repairChannels,
    postByChannel: payload.postByChannel || nested.postByChannel,
  });
}

function isMutableEditorialRow(row: EditorialActionRow) {
  const metadata = asRecord(row.metadata);
  return (
    EDITORIAL_MUTABLE_STATUSES.has(row.status) ||
    (row.status === "cancelled" &&
      !row.refused_at &&
      cleanText(metadata.editorialCancelReason, 80) ===
        "automation_disabled") ||
    (row.status === "scheduled" &&
      cleanText(row.execution_policy, 80) === "automatic_after_settings")
  );
}

async function rearmLegacyInrAgentEditorialImage(args: {
  supabase: SupabaseLike;
  userId: string;
  row: EditorialActionRow;
  automationEnabled: boolean;
  now: Date;
}) {
  const { row } = args;
  const metadata = asRecord(row.metadata);
  if (!row.updated_at || !shouldRearmLegacyInrAgentEditorialImage({
    automationEnabled: args.automationEnabled,
    status: row.status,
    scheduledFor: row.scheduled_for,
    validatedAt: row.validated_at,
    refusedAt: row.refused_at,
    mediaKind: rowEditorialPlan(row).mediaKind,
    metadata,
    nowMs: args.now.getTime(),
  })) return false;
  const nowIso = args.now.toISOString();
  const { data, error } = await args.supabase.from("inr_agent_actions").update({
    status: "draft",
    metadata: {
      ...metadata,
      editorialState: "retry",
      editorialAttemptsBeforeLegacyImageRepair: Math.max(0, Number(metadata.editorialAttempts) || 0),
      editorialAttempts: 0,
      editorialNextRetryAt: nowIso,
      editorialRetryable: true,
      editorialRetryReason: "legacy_image_repair",
      editorialIdeaReservationTerminal: false,
      editorialLegacyImageRepairVersion: INR_AGENT_LEGACY_IMAGE_REPAIR_VERSION,
      editorialLegacyImageRepairAt: nowIso,
    },
    updated_at: nowIso,
  }).eq("id", row.id).eq("user_id", args.userId).eq("status", "failed")
    .eq("updated_at", row.updated_at).is("validated_at", null).is("refused_at", null).select("id").maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

function scheduledExecutionIds(row: EditorialActionRow) {
  const scheduledExecution = asRecord(asRecord(row.payload).scheduledExecution);
  const ids = Array.isArray(scheduledExecution.scheduledActionIds)
    ? scheduledExecution.scheduledActionIds
        .map((value) => cleanText(value, 120))
        .filter(Boolean)
    : [];
  return Array.from(new Set([...ids, row.id]));
}

function payloadWithoutScheduledExecution(row: EditorialActionRow) {
  const payload = { ...asRecord(row.payload) };
  delete payload.scheduledExecution;
  return payload;
}

async function cancelAutomaticScheduledExecution(args: {
  supabase: SupabaseLike;
  userId: string;
  row: EditorialActionRow;
  nowIso: string;
  reason: string;
}) {
  if (
    args.row.status !== "scheduled" ||
    cleanText(args.row.execution_policy, 80) !== "automatic_after_settings"
  ) {
    return 0;
  }
  const { data, error } = await args.supabase
    .from("inr_agent_scheduled_actions")
    .update({
      status: "cancelled",
      last_error: args.reason,
      updated_at: args.nowIso,
    })
    .eq("user_id", args.userId)
    .eq("source", "automatic")
    .eq("status", "scheduled")
    .in("id", scheduledExecutionIds(args.row))
    .select("id");
  if (error) throw error;
  return Array.isArray(data) ? data.length : 0;
}

function pendingEditorialSettings(
  automation: InrAgentAutomationSettings,
) {
  const pending = asRecord(automation.metadata).pendingEditorialSettings;
  return pending && typeof pending === "object" && !Array.isArray(pending)
    ? asRecord(pending)
    : null;
}

function futureEditorialCutoverAt(
  automation: InrAgentAutomationSettings,
  now: Date,
) {
  if (!pendingEditorialSettings(automation)) return null;
  const parsed = Date.parse(
    cleanText(asRecord(automation.metadata).editorialSettingsEffectiveAt, 80),
  );
  return Number.isFinite(parsed) && parsed > now.getTime() ? parsed : null;
}

export type InrAgentEditorialPlanImpact = {
  requiresConfirmation: boolean;
  affectedPublications: number;
  generatedPublications: number;
  lostImages: number;
  lostVideos: number;
  requiredImages: number;
  requiredVideos: number;
  /** Réservation maximale nécessaire : le réglage Studio peut demander 24 s. */
  requiredVideoSeconds: number;
  protectedUntil: string | null;
  horizonDays: 7 | 15 | 30;
};

function emptyEditorialPlanImpact(
  horizonDays: 7 | 15 | 30,
): InrAgentEditorialPlanImpact {
  return {
    requiresConfirmation: false,
    affectedPublications: 0,
    generatedPublications: 0,
    lostImages: 0,
    lostVideos: 0,
    requiredImages: 0,
    requiredVideos: 0,
    requiredVideoSeconds: 0,
    protectedUntil: null,
    horizonDays,
  };
}

export async function analyzeInrAgentEditorialPlanChange(args: {
  supabase: SupabaseLike;
  userId: string;
  currentAutomation: InrAgentAutomationSettings;
  nextAutomation: InrAgentAutomationSettings;
  currentTimezone: string;
  nextTimezone: string;
  currentTone?: InrAgentTone | string;
  nextTone?: InrAgentTone | string;
  /** A publication form edit needs a timing decision even if it changes no generated content. */
  confirmPublicationSettings?: boolean;
  now?: Date;
}): Promise<InrAgentEditorialPlanImpact> {
  const now = args.now ?? new Date();
  const horizonDays = args.nextAutomation.planningHorizonDays;
  const confirmPublicationSettings = args.confirmPublicationSettings === true;
  const currentSignatures = getInrAgentEditorialPlanSignatures({
    automation: args.currentAutomation,
    timezone: args.currentTimezone,
    tone: args.currentTone,
  });
  const nextSignatures = getInrAgentEditorialPlanSignatures({
    automation: args.nextAutomation,
    timezone: args.nextTimezone,
    tone: args.nextTone,
  });
  const configurationChanged =
    args.currentAutomation.enabled !== args.nextAutomation.enabled ||
    // Changing the planning window adds/removes slots without invalidating the overlap.
    args.currentAutomation.planningHorizonDays !== horizonDays ||
    currentSignatures.mediaReferencesRevision !== nextSignatures.mediaReferencesRevision ||
    currentSignatures.scheduleSignature !== nextSignatures.scheduleSignature ||
    currentSignatures.criteriaSignature !== nextSignatures.criteriaSignature;
  if (!configurationChanged && !confirmPublicationSettings) return emptyEditorialPlanImpact(horizonDays);

  const { data, error } = await args.supabase
    .from("inr_agent_actions")
    .select(EDITORIAL_ACTION_SELECT)
    .eq("user_id", args.userId)
    .eq("automation_key", "publish")
    .gte("scheduled_for", now.toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(200);
  if (error) throw error;

  const rows = ((Array.isArray(data) ? data : []) as EditorialActionRow[])
    .filter((row) => asRecord(row.metadata).editorialPlan === true)
    .filter((row) => row.status !== "cancelled");
  if (!rows.length && !confirmPublicationSettings) return emptyEditorialPlanImpact(horizonDays);

  const nextPlan = buildInrAgentEditorialPlan({
    automation: args.nextAutomation,
    timezone: args.nextTimezone,
    tone: args.nextTone,
    now,
    horizonDays,
  });
  const nextBySlot = new Map(nextPlan.map((slot) => [slot.slotKey, slot]));
  const existingBySlot = new Map(
    rows
      .map((row) => [cleanText(rowEditorialPlan(row).slotKey, 240), row] as const)
      .filter(([slotKey]) => Boolean(slotKey)),
  );
  const affectedRows = rows.filter((row) => {
    if (!isMutableEditorialRow(row)) return false;
    const currentPlan = rowEditorialPlan(row);
    const desired = nextBySlot.get(cleanText(currentPlan.slotKey, 240));
    return (
      !desired ||
      cleanText(currentPlan.scheduleSignature, 2_000) !==
        desired.scheduleSignature ||
      cleanText(currentPlan.criteriaSignature, 2_000) !==
        desired.criteriaSignature
    );
  });

  // Seuls les créneaux absents ou dont les critères changent consommeront de
  // nouveaux quotas. Un créneau déjà conforme est conservé tel quel.
  const slotsToGenerate = nextPlan.filter((slot) => {
    const existing = existingBySlot.get(slot.slotKey);
    if (!existing) return true;
    if (!isMutableEditorialRow(existing)) return false;
    const currentPlan = rowEditorialPlan(existing);
    return (
      cleanText(currentPlan.scheduleSignature, 2_000) !==
        slot.scheduleSignature ||
      cleanText(currentPlan.criteriaSignature, 2_000) !==
        slot.criteriaSignature
    );
  });
  if (!confirmPublicationSettings && !affectedRows.length && !slotsToGenerate.length) {
    return emptyEditorialPlanImpact(horizonDays);
  }

  let generatedPublications = 0;
  let lostImages = 0;
  let lostVideos = 0;
  for (const row of affectedRows) {
    const plan = rowEditorialPlan(row);
    if (!isGeneratedEditorialRow(row)) continue;
    generatedPublications += 1;
    if (isInrAgentExistingMediaChoice(plan.mediaChoice)) continue;
    if (plan.mediaKind === "video") lostVideos += 1;
    if (plan.mediaKind === "image") {
      lostImages += plan.mediaChoice === "carousel5" ? 5 : Number(plan.imageCount) === 3 ? 3 : INR_AGENT_IMAGES_PER_PUBLICATION;
    }
  }

  let requiredImages = 0;
  let requiredVideos = 0;
  let requiredVideoSeconds = 0;
  for (const slot of slotsToGenerate) {
    if (isInrAgentExistingMediaChoice(slot.mediaChoice)) continue;
    if (slot.mediaKind === "video") {
      requiredVideos += 1;
      // Les nouveaux formats figent 8 s ; préserver l’estimation des anciens plans.
      requiredVideoSeconds += slot.videoDurationSeconds || 24;
    }
    if (slot.mediaKind === "image") requiredImages += slot.imageCount;
  }

  const lastScheduledAt = rows.reduce(
    (latest, row) => Math.max(latest, Date.parse(row.scheduled_for || "") || 0),
    0,
  );
  return {
    // An explicit edit also previews a first plan. Without a current cycle there
    // is no cutover date to protect, but its generation cost still matters.
    requiresConfirmation: confirmPublicationSettings || rows.length > 0,
    affectedPublications: affectedRows.length,
    generatedPublications,
    lostImages,
    lostVideos,
    requiredImages,
    requiredVideos,
    requiredVideoSeconds,
    protectedUntil: lastScheduledAt
      ? new Date(lastScheduledAt + 1_000).toISOString()
      : null,
    horizonDays,
  };
}

export async function activatePendingInrAgentEditorialSettings(args: {
  supabase: SupabaseLike;
  userId: string;
  row: InrAgentEditorialAutomationRow;
  now?: Date;
}) {
  const now = args.now ?? new Date();
  const current = inrAgentAutomationFromEditorialRow(args.row);
  const pending = pendingEditorialSettings(current);
  const effectiveAt = Date.parse(
    cleanText(asRecord(current.metadata).editorialSettingsEffectiveAt, 80),
  );
  if (!pending || !Number.isFinite(effectiveAt) || effectiveAt > now.getTime()) {
    return { automation: current, activated: false, contended: false };
  }
  if (!await canUseInrAgentPublicationSettings(args.supabase, { accountId: args.userId, isCron: true }, pending)) {
    await parkInrAgentAdminAutomaticPublications({ supabase: args.supabase, accountId: args.userId });
    throw new Error("INR_AGENT_ADMIN_OPTIONS_FORBIDDEN");
  }

  const pendingMetadata = { ...asRecord(pending.metadata) };
  delete pendingMetadata.pendingEditorialSettings;
  delete pendingMetadata.editorialSettingsEffectiveAt;
  delete pendingMetadata.editorialSettingsDeferredAt;
  delete pendingMetadata.editorialSettingsActiveTone;
  delete pendingMetadata.editorialSettingsActiveTimezone;
  const automation = sanitizeInrAgentAutomationSettings("publish", {
    ...pending,
    metadata: {
      ...pendingMetadata,
      editorialSettingsActivatedAt: now.toISOString(),
    },
  });
  const dbRow = automationSettingsToDbRow(args.userId, "publish", automation);
  const { data: latest, error: readError } = await args.supabase
    .from("inr_agent_automation_settings")
    .select("enabled,frequency,day_of_week,time,validation_mode,allowed_channels,allowed_themes,use_image_bank,image_required,recipient_scope,source_strategy,next_run_at,metadata,updated_at")
    .eq("user_id", args.userId)
    .eq("automation_key", "publish")
    .maybeSingle();
  if (readError) throw readError;
  if (!latest || !inrAgentAutomationSnapshotMatches(args.row, latest)) {
    return { automation: current, activated: false, contended: true };
  }
  let update = args.supabase
    .from("inr_agent_automation_settings")
    .update(dbRow)
    .eq("user_id", args.userId)
    .eq("automation_key", "publish");
  for (const filter of inrAgentAutomationRevisionFilters(latest)) {
    update = filter.value === null
      ? update.is(filter.column, null)
      : update.eq(filter.column, filter.value);
  }
  const { data, error } = await update.select("user_id").maybeSingle();
  if (error) throw error;
  if (!data) return { automation: current, activated: false, contended: true };
  return { automation, activated: true, contended: false };
}

export async function reconcileInrAgentEditorialPlan(args: {
  supabase: SupabaseLike;
  userId: string;
  automation: InrAgentAutomationSettings;
  timezone: string;
  tone?: InrAgentTone | string;
  now?: Date;
}) {
  const now = args.now ?? new Date();
  const nowIso = now.toISOString();
  if (!await canUseInrAgentPublicationSettings(args.supabase, { accountId: args.userId, isCron: true }, args.automation)) {
    await parkInrAgentAdminAutomaticPublications({ supabase: args.supabase, accountId: args.userId, now: nowIso });
    throw new Error("INR_AGENT_ADMIN_OPTIONS_FORBIDDEN");
  }
  const cutoverAt = futureEditorialCutoverAt(args.automation, now);
  const basePlan = buildInrAgentEditorialPlan({
    automation: args.automation,
    timezone: args.timezone,
    tone: args.tone,
    now,
  }).filter(
    (slot) => !cutoverAt || Date.parse(slot.scheduledFor) < cutoverAt,
  );
  const lookupSince = new Date(now.getTime() - 2 * 86_400_000).toISOString();

  const { data: existingData, error: existingError } = await args.supabase
    .from("inr_agent_actions")
    .select(EDITORIAL_ACTION_SELECT)
    .eq("user_id", args.userId)
    .eq("automation_key", "publish")
    .gte("scheduled_for", lookupSince)
    .order("scheduled_for", { ascending: true })
    .limit(200);
  if (existingError) throw existingError;

  const existing = (Array.isArray(existingData)
    ? existingData
    : []) as EditorialActionRow[];
  if (args.automation.validationMode === INR_AGENT_ADMIN_PUBLISH_MODE) {
    for (const row of existing) {
      if (row.execution_policy === "automatic_after_settings" || asRecord(row.metadata).adminAutomaticPublishManualReview === true
        || !["prepared", "pending_validation", "pending", "refused", "validated", "scheduled"].includes(row.status)) continue;
      const metadata = { ...asRecord(row.metadata), adminAutomaticPublishManualReview: true };
      const { error } = await args.supabase.from("inr_agent_actions").update({ metadata })
        .eq("id", row.id).eq("user_id", args.userId).eq("status", row.status);
      if (error) throw error;
      row.metadata = metadata;
    }
  }
  const editorialRows = existing.filter(
    (row) => asRecord(row.metadata).editorialPlan === true,
  );
  const planEpoch = editorialPlanEpoch(args.automation.metadata);
  // An explicit refusal/cancellation predating a genuinely new planning epoch
  // remains untouched. It only stops occupying the new epoch's slot key.
  const existingBySlot = new Map(
    editorialRows
      .filter((row) => args.automation.validationMode === INR_AGENT_ADMIN_PUBLISH_MODE && (row.status === "refused" || row.refused_at)
        || !shouldReplaceTerminalEditorialRow(row, planEpoch))
      .sort((left, right) =>
        (Date.parse(left.created_at || "") || 0) -
        (Date.parse(right.created_at || "") || 0),
      )
      .map((row) => [cleanText(rowEditorialPlan(row).slotKey, 240), row] as const)
      .filter(([slotKey]) => Boolean(slotKey)),
  );

  const configuredIdeas = normalizeInrAgentPublicationIdeas(
    args.automation.metadata?.publicationIdeas,
  ).filter(Boolean);
  await releaseAbandonedInrAgentPublicationIdeas({
    supabase: args.supabase,
    userId: args.userId,
  });
  const ideaRows = await loadInrAgentPublicationIdeas({
    supabase: args.supabase,
    userId: args.userId,
    publicationIdeas: configuredIdeas,
  });
  const ideaForFocus = (subject: string) => matchingInrAgentPublicationIdeaRow(ideaRows, subject);

  // Les idées du pro sont traitées avant tout le reste. Les créneaux qui ne
  // reçoivent pas une idée manuelle obtiennent une combinaison équilibrée
  // issue de l'iNr'ADN (prestation, zone, clientèle, force, angle). Le focus
  // est persisté dans le JSONB du créneau : un retry ne change donc jamais de
  // sujet ni de direction média.
  const existingFocusBySlotKey = new Map<string, unknown>();
  for (const [slotKey, row] of existingBySlot) {
    const focus = normalizeInrAgentEditorialFocus(rowEditorialPlan(row).focus);
    if (!focus) continue;
    const plannedSlot = basePlan.find((slot) => slot.slotKey === slotKey);
    if (plannedSlot && isInrAgentLibraryChoice(plannedSlot.mediaChoice) !== (focus.source === "library_media")) continue;
    if (focus.source === "professional_idea" && isInrAgentExistingMediaChoice(plannedSlot?.mediaChoice)) continue;
    if (isTerminalEditorialFailureRow(row)) {
      const priorPlan = rowEditorialPlan(row);
      if (plannedSlot &&
        cleanText(priorPlan.criteriaSignature, 2_000) === plannedSlot.criteriaSignature &&
        cleanText(priorPlan.scheduleSignature, 2_000) === plannedSlot.scheduleSignature) {
        // Le créneau échoué reste visible, mais ne retient plus son idée.
        existingFocusBySlotKey.set(slotKey, focus);
      }
      continue;
    }
    if (focus.source !== "professional_idea") {
      existingFocusBySlotKey.set(slotKey, focus);
      continue;
    }
    if (isSuccessfullyPreparedEditorialRow(row)) {
      existingFocusBySlotKey.set(slotKey, focus);
      continue;
    }
    if (wasInrAgentPublicationIdeaPreviouslyGenerated({
      payload: row.payload,
      metadata: row.metadata,
      ideaText: focus.subject,
    })) {
      existingFocusBySlotKey.set(slotKey, focus);
      continue;
    }
    const idea = ideaForFocus(focus.subject);
    if (idea?.status === "used" && idea.used_action_id === row.id) {
      existingFocusBySlotKey.set(slotKey, focus);
      continue;
    }
    if (idea?.status === "active" &&
      await claimInrAgentPublicationIdea({
        supabase: args.supabase,
        userId: args.userId,
        ideaText: idea.idea_text,
        actionId: row.id,
      })) {
      idea.reserved_action_id = row.id;
      existingFocusBySlotKey.set(slotKey, focus);
    } else {
      await releaseInrAgentPublicationIdea({
        supabase: args.supabase,
        userId: args.userId,
        actionId: row.id,
      });
    }
  }
  // The focus builder preserves every compatible persisted subject. Only
  // unassigned slots need the account context and publication history.
  // Keep reconciling settings, reservations, cancellations and retries below.
  const needsFocus = basePlan.some((slot) => !existingFocusBySlotKey.has(slot.slotKey));
  const emptyContext = { profile: null, business: null, recentPublications: [] };
  const [generationContext, publishedHistory] = needsFocus
    ? await Promise.all([
        getBoosterGenerationContext({
          supabase: args.supabase,
          userId: args.userId,
        }).catch(() => {
          console.warn("[inr-agent-editorial] generation context unavailable");
          return emptyContext;
        }),
        loadPublishedEditorialSubjectHistory({
          supabase: args.supabase,
          userId: args.userId,
        }),
      ])
    : [emptyContext, []] as const;
  const availableIdeas = ideaRows
    .filter((idea) => idea.status === "active" && !idea.reserved_action_id)
    .map((idea) => idea.idea_text);
  const plan = buildInrAgentEditorialFocusPlan({
    slots: basePlan,
    business: generationContext.business,
    profile: generationContext.profile,
    publicationIdeas: availableIdeas,
    allowPreviouslyCoveredPublicationIdeas: true,
    reusableExistingManualIdeas: editorialRows
      .filter((row) => isSuccessfullyPreparedEditorialRow(row) ||
        isTerminalEditorialFailureRow(row) ||
        Boolean(cleanText(asRecord(row.metadata).editorialPreviouslyGeneratedIdea, 500)))
      .map((row) => normalizeInrAgentEditorialFocus(rowEditorialPlan(row).focus))
      .filter((focus) => focus?.source === "professional_idea" &&
        ideaForFocus(focus.subject)?.status === "active")
      .map((focus) => focus!.subject),
    historicalSubjects: needsFocus ? [
      ...publishedHistory,
      ...generationContext.recentPublications.flatMap((publication) => [
        publication.title,
        publication.idea,
        publication.content,
      ]),
      ...editorialSubjectHistory(editorialRows),
    ] : [],
    existingFocusBySlotKey,
    seed: `${args.userId}:inr-agent-editorial`,
  });
  const claimedDuringPlan = new Set<string>();
  const claimedIdeaBySlotKey = new Map<string, string>();
  for (const slot of plan) {
    if (slot.focus.source !== "professional_idea") continue;
    const existingRow = existingBySlot.get(slot.slotKey);
    if (existingRow && isSuccessfullyPreparedEditorialRow(existingRow)) continue;
    const actionId = existingRow?.id || inrAgentEditorialActionId(args.userId, slot.slotKey, planEpoch);
    const originallyReserved = existingFocusBySlotKey.has(slot.slotKey);
    if (originallyReserved) continue;

    const preferredIdea = ideaForFocus(slot.focus.subject)?.idea_text;
    const candidates = preferredIdea && availableIdeas.includes(preferredIdea)
      ? [preferredIdea, ...availableIdeas.filter((idea) => idea !== preferredIdea)]
      : availableIdeas;
    let claimed = false;
    for (const ideaText of candidates) {
      if (claimedDuringPlan.has(ideaText)) continue;
      if (!(await claimInrAgentPublicationIdea({
        supabase: args.supabase,
        userId: args.userId,
        ideaText,
        actionId,
      }))) continue;
      claimedDuringPlan.add(ideaText);
      claimedIdeaBySlotKey.set(slot.slotKey, ideaText);
      claimed = true;
      if (inrAgentPublicationIdeaSubjectKey(ideaText) !== slot.focus.subject) {
        slot.focus = buildInrAgentEditorialFocusPlan({
          slots: [slot],
          business: generationContext.business,
          profile: generationContext.profile,
          publicationIdeas: [ideaText],
          allowPreviouslyCoveredPublicationIdeas: true,
          seed: `${args.userId}:inr-agent-editorial`,
        })[0].focus;
      }
      break;
    }
    if (!claimed) {
      slot.focus = buildInrAgentEditorialFocusPlan({
        slots: [slot],
        business: generationContext.business,
        profile: generationContext.profile,
        publicationIdeas: [],
        seed: `${args.userId}:inr-agent-editorial`,
      })[0].focus;
    }
  }
  const desiredSlotKeys = new Set(plan.map((slot) => slot.slotKey));

  const rowsToInsert = plan
    .filter((slot) => !existingBySlot.has(slot.slotKey))
    .map((slot) => {
      const editorialPlan = editorialPlanPayload(slot, args.timezone);
      return {
        id: inrAgentEditorialActionId(args.userId, slot.slotKey, planEpoch),
        user_id: args.userId,
        automation_key: "publish",
        action_type: "publication",
        target_tool: "booster",
        title: "Publication iNr’Agent en préparation",
        summary: `Contenu prévu le ${new Intl.DateTimeFormat("fr-FR", {
          timeZone: args.timezone,
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(slot.scheduledFor))}.`,
        preview_text: "iNr’Agent prépare ce contenu à l’avance selon vos critères.",
        target_channels: slot.channels,
        target_themes: [slot.theme],
        recipients: [],
        image_assets: [],
        payload: {
          version: 1,
          source: "inr_agent_editorial_plan",
          editorialPlan,
        },
        validation_required: validationRequiredForMode(
          args.automation.validationMode,
        ),
        execution_policy: executionPolicyForMode(
          args.automation.validationMode,
        ),
        status: "draft",
        scheduled_for: slot.scheduledFor,
        prepared_at: nowIso,
        metadata: {
          editorialPlan: true,
          editorialPlanVersion: INR_AGENT_EDITORIAL_PLAN_VERSION,
          editorialPlanEpoch: planEpoch,
          editorialState: "queued",
          editorialAttempts: 0,
          editorialNextRetryAt: null,
          editorialLastError: null,
          editorialLastErrorCode: null,
          editorialRetryable: null,
          automationFrequency: args.automation.frequency,
        },
        created_at: nowIso,
        updated_at: nowIso,
      };
    });

  if (rowsToInsert.length) {
    const { error } = await args.supabase
      .from("inr_agent_actions")
      .upsert(rowsToInsert, { onConflict: "id", ignoreDuplicates: true });
    if (error) {
      for (const slot of plan) {
        const claimedIdeaText = claimedIdeaBySlotKey.get(slot.slotKey);
        if (!claimedIdeaText) continue;
        await releaseInrAgentPublicationIdea({
          supabase: args.supabase,
          userId: args.userId,
          actionId: existingBySlot.get(slot.slotKey)?.id ||
            inrAgentEditorialActionId(args.userId, slot.slotKey, planEpoch),
          ideaText: claimedIdeaText,
        });
      }
      throw error;
    }
    const claimedNewSlots = plan.filter((slot) =>
      !existingBySlot.has(slot.slotKey) &&
      slot.focus.source === "professional_idea" &&
      claimedIdeaBySlotKey.has(slot.slotKey),
    );
    if (claimedNewSlots.length) {
      const { data: persistedRows, error: verifyError } = await args.supabase
        .from("inr_agent_actions")
        .select("id,payload")
        .eq("user_id", args.userId)
        .in("id", claimedNewSlots.map((slot) =>
          inrAgentEditorialActionId(args.userId, slot.slotKey, planEpoch),
        ));
      if (verifyError) throw verifyError;
      const persistedById = new Map((Array.isArray(persistedRows) ? persistedRows : [])
        .map((row) => [String(row.id), row]));
      for (const slot of claimedNewSlots) {
        const actionId = inrAgentEditorialActionId(args.userId, slot.slotKey, planEpoch);
        const persisted = persistedById.get(actionId);
        const persistedFocus = persisted
          ? normalizeInrAgentEditorialFocus(
              asRecord(asRecord(persisted.payload).editorialPlan).focus,
            )
          : null;
        if (persistedFocus?.subject !== slot.focus.subject) {
          const claimedIdeaText = claimedIdeaBySlotKey.get(slot.slotKey);
          if (!claimedIdeaText) continue;
          await releaseInrAgentPublicationIdea({
            supabase: args.supabase,
            userId: args.userId,
            actionId,
            ideaText: claimedIdeaText,
          });
        }
      }
    }
  }

  const desiredValidationRequired = validationRequiredForMode(
    args.automation.validationMode,
  );
  const desiredExecutionPolicy = executionPolicyForMode(
    args.automation.validationMode,
  );
  const desiredReadyStatus = readyStatusForMode(
    args.automation.validationMode,
  );
  let requeued = 0;
  let channelRepairs = 0;
  let validationWorkflowUpdated = 0;
  let reactivated = 0;
  let recoveredStaleGenerations = 0;
  let automaticSchedulesCancelled = 0;
  for (const slot of plan) {
    const row = existingBySlot.get(slot.slotKey);
    if (!row || !isMutableEditorialRow(row)) {
      continue;
    }
    const currentPlan = rowEditorialPlan(row);
    const criteriaChanged =
      cleanText(currentPlan.criteriaSignature, 2_000) !==
        slot.criteriaSignature ||
      cleanText(currentPlan.scheduleSignature, 2_000) !==
        slot.scheduleSignature;
    if (!criteriaChanged) {
      const rowMetadata = asRecord(row.metadata);
      if (shouldResumeInrAgentMediaCreditFailure({
        status: row.status,
        editorialPlan: rowMetadata.editorialPlan,
        scheduledFor: row.scheduled_for,
        refusedAt: row.refused_at,
        error: rowMetadata.editorialLastError,
        nowMs: now.getTime(),
      })) {
        const { error } = await args.supabase.from("inr_agent_actions").update({
          status: "draft",
          last_error: null,
          metadata: {
            ...rowMetadata,
            editorialState: "retry",
            editorialAttempts: 0,
            editorialNextRetryAt: nowIso,
            editorialLastError: null,
            editorialLastErrorCode: null,
            editorialRetryable: null,
            editorialRetryReason: "media_credit_advance_enabled",
            editorialIdeaReservationTerminal: false,
            editorialRecoveredAt: nowIso,
          },
          updated_at: nowIso,
        }).eq("id", row.id).eq("user_id", args.userId).eq("status", row.status);
        if (!error) requeued += 1;
        continue;
      }
      if (await rearmLegacyInrAgentEditorialImage({
        supabase: args.supabase, userId: args.userId, row,
        automationEnabled: args.automation.enabled, now,
      })) {
        requeued += 1;
        continue;
      }
      // Un échec définitif reste historique : ni réparation de canal ni
      // récupération automatique ne doivent relancer ce même créneau.
      if (isTerminalEditorialFailureRow(row)) continue;
      const missingEditorialFocus =
        !normalizeInrAgentEditorialFocus(currentPlan.focus) &&
        Boolean(slot.focus) &&
        row.status !== "executing" &&
        !isGeneratedEditorialRow(row);
      const currentFocus = normalizeInrAgentEditorialFocus(currentPlan.focus);
      const reassignedEditorialFocus =
        Boolean(currentFocus && slot.focus &&
          currentFocus.focusKey !== slot.focus.focusKey) &&
        row.status !== "executing" &&
        !isGeneratedEditorialRow(row);
      if (missingEditorialFocus || reassignedEditorialFocus) {
        const currentState = cleanText(currentPlan.state, 40);
        const state =
          currentState === "generating" || currentState === "failed"
            ? currentState
            : "queued";
        await args.supabase
          .from("inr_agent_actions")
          .update({
            payload: {
              ...asRecord(row.payload),
              editorialPlan: editorialPlanPayload(
                slot,
                args.timezone,
                state,
              ),
            },
            metadata: {
              ...rowMetadata,
              editorialFocusBackfilledAt: nowIso,
            },
            updated_at: nowIso,
          })
          .eq("id", row.id)
          .eq("user_id", args.userId);
      }
      const reactivating =
        row.status === "cancelled" &&
        !row.refused_at &&
        cleanText(rowMetadata.editorialCancelReason, 80) ===
          "automation_disabled";
      if (reactivating) {
        const generated = isGeneratedEditorialRow(row);
        const { error } = await args.supabase
          .from("inr_agent_actions")
          .update({
            status: generated ? desiredReadyStatus : "draft",
            validation_required: desiredValidationRequired,
            execution_policy: desiredExecutionPolicy,
            validated_at: null,
            refused_at: null,
            last_error: null,
            metadata: {
              ...rowMetadata,
              editorialState: generated ? "ready" : "queued",
              editorialCancelledAt: null,
              editorialCancelReason: null,
              editorialReactivatedAt: nowIso,
              editorialNextRetryAt: null,
              editorialLastError: null,
              editorialLastErrorCode: null,
              editorialRetryable: null,
            },
            updated_at: nowIso,
          })
          .eq("id", row.id)
          .eq("user_id", args.userId)
          .eq("status", "cancelled");
        if (!error) reactivated += 1;
        continue;
      }
      const editorialAttempts = Math.max(
        0,
        Number(rowMetadata.editorialAttempts) || 0,
      );
      const recoverableEditorialFailure =
        shouldRecoverInrAgentEditorialFailure({
          status: row.status,
          editorialState: cleanText(rowMetadata.editorialState, 40),
          attempts: editorialAttempts,
          error: rowMetadata.editorialLastError,
          errorCode: rowMetadata.editorialLastErrorCode,
          retryable: rowMetadata.editorialRetryable,
          retryReason: rowMetadata.editorialRetryReason,
        });
      if (recoverableEditorialFailure) {
        const { error } = await args.supabase
          .from("inr_agent_actions")
          .update({
            status: "draft",
            last_error: null,
            metadata: {
              ...rowMetadata,
              editorialState: "retry",
              editorialNextRetryAt: nowIso,
              editorialRecoveredAt: nowIso,
              editorialRetryReason:
                cleanText(rowMetadata.editorialRetryReason, 80) ||
                "transient_error",
            },
            updated_at: nowIso,
          })
          .eq("id", row.id)
          .eq("user_id", args.userId)
          .eq("status", "failed");
        if (!error) requeued += 1;
        continue;
      }
      const generationStartedAt = Date.parse(
        cleanText(
          rowMetadata.editorialLastAttemptAt || row.updated_at,
          80,
        ),
      );
      const staleGeneration =
        row.status === "executing" &&
        Number.isFinite(generationStartedAt) &&
        now.getTime() - generationStartedAt >= EDITORIAL_GENERATION_LEASE_MS;
      if (staleGeneration) {
        const contentWasAlreadyGenerated = isGeneratedEditorialRow(row);
        const { error } = await args.supabase
          .from("inr_agent_actions")
          .update({
            status: contentWasAlreadyGenerated ? desiredReadyStatus : "draft",
            validation_required: desiredValidationRequired,
            execution_policy: desiredExecutionPolicy,
            metadata: {
              ...rowMetadata,
              editorialState: contentWasAlreadyGenerated ? "ready" : "retry",
              editorialNextRetryAt: contentWasAlreadyGenerated ? null : nowIso,
              editorialRecoveredAt: nowIso,
              editorialRetryReason: contentWasAlreadyGenerated
                ? "interrupted_scheduling"
                : "interrupted_generation",
            },
            updated_at: nowIso,
          })
          .eq("id", row.id)
          .eq("user_id", args.userId)
          .eq("status", "executing");
        if (!error) recoveredStaleGenerations += 1;
        continue;
      }

      const missingChannels = missingGeneratedEditorialChannels(
        row,
        slot.channels,
      );
      if (missingChannels.length) {
        automaticSchedulesCancelled +=
          await cancelAutomaticScheduledExecution({
            supabase: args.supabase,
            userId: args.userId,
            row,
            nowIso,
            reason:
              "Une publication iNr’Agent incomplète est régénérée avant validation.",
          });
        const editorialPlan = editorialPlanPayload(slot, args.timezone);
        const previousFocus = normalizeInrAgentEditorialFocus(asRecord(row.payload).editorialFocus) ||
          normalizeInrAgentEditorialFocus(rowEditorialPlan(row).focus);
        const previouslyGeneratedIdea = previousFocus?.source === "professional_idea" &&
          wasInrAgentPublicationIdeaPreviouslyGenerated({
            payload: row.payload,
            metadata: row.metadata,
            ideaText: previousFocus.subject,
          }) ? previousFocus.subject : null;
        const { error } = await args.supabase
          .from("inr_agent_actions")
          .update({
            title: "Publication iNr’Agent en préparation",
            summary:
              "iNr’Agent régénère ce contenu afin d’inclure tous les canaux configurés.",
            preview_text:
              "Le contenu est automatiquement réparé avant d’être reproposé à la validation.",
            target_channels: slot.channels,
            target_themes: [slot.theme],
            image_assets: [],
            payload: {
              version: 1,
              source: "inr_agent_editorial_plan",
              editorialPlan,
            },
            validation_required: desiredValidationRequired,
            execution_policy: desiredExecutionPolicy,
            status: "draft",
            prepared_at: nowIso,
            validated_at: null,
            refused_at: null,
            last_error: null,
            metadata: {
              ...rowMetadata,
              editorialPlan: true,
              editorialState: "queued",
              editorialAttempts: 0,
              editorialNextRetryAt: null,
              editorialLastError: null,
              editorialLastErrorCode: null,
              editorialRetryable: null,
              editorialGeneratedAt: null,
              editorialPreviouslyGeneratedIdea: previouslyGeneratedIdea,
              editorialChannelRepairAt: nowIso,
              editorialChannelRepairMissing: missingChannels,
              automationFrequency: args.automation.frequency,
            },
            updated_at: nowIso,
          })
          .eq("id", row.id)
          .eq("user_id", args.userId);
        if (!error) {
          requeued += 1;
          channelRepairs += 1;
        }
        continue;
      }

      const validationWorkflowChanged =
        row.validation_required !== desiredValidationRequired ||
        cleanText(row.execution_policy, 80) !== desiredExecutionPolicy;
      // Only freshly generated, explicitly opted-in admin publications retain
      // automatic status. Never upgrade existing manual pending/refused rows.
      if (args.automation.validationMode === INR_AGENT_ADMIN_PUBLISH_MODE
        && row.validation_required === false && row.execution_policy === "automatic_after_settings"
        && inrAgentAdminMarkerMatchesOptIn(asRecord(row.metadata).adminAutomaticPublish, args.automation.metadata.adminPublishOptIn, args.userId)) continue;
      if (!validationWorkflowChanged) continue;

      automaticSchedulesCancelled +=
        await cancelAutomaticScheduledExecution({
          supabase: args.supabase,
          userId: args.userId,
          row,
          nowIso,
          reason:
            "Le professionnel a modifié le mode de validation iNr’Agent avant publication.",
        });
      const generated = isGeneratedEditorialRow(row);
      const nextStatus = generated ? desiredReadyStatus : row.status;
      const nextPayload =
        row.status === "scheduled"
          ? payloadWithoutScheduledExecution(row)
          : asRecord(row.payload);

      const { error } = await args.supabase
        .from("inr_agent_actions")
        .update({
          status: nextStatus,
          validation_required: desiredValidationRequired,
          execution_policy: desiredExecutionPolicy,
          validated_at: null,
          payload: nextPayload,
          metadata: {
            ...asRecord(row.metadata),
            editorialValidationModeUpdatedAt: nowIso,
          },
          updated_at: nowIso,
        })
        .eq("id", row.id)
        .eq("user_id", args.userId);
      if (!error) validationWorkflowUpdated += 1;
      continue;
    }
    automaticSchedulesCancelled +=
      await cancelAutomaticScheduledExecution({
        supabase: args.supabase,
        userId: args.userId,
        row,
        nowIso,
        reason:
          "La date ou les critères de cette publication iNr’Agent ont été modifiés.",
      });
    const editorialPlan = editorialPlanPayload(slot, args.timezone);
    const { error } = await args.supabase
      .from("inr_agent_actions")
      .update({
        title: "Publication iNr’Agent en préparation",
        summary: `Contenu replanifié selon vos nouveaux critères.`,
        preview_text:
          "iNr’Agent régénère ce contenu à partir des critères mis à jour.",
        target_channels: slot.channels,
        target_themes: [slot.theme],
        image_assets: [],
        payload: {
          version: 1,
          source: "inr_agent_editorial_plan",
          editorialPlan,
        },
        validation_required: desiredValidationRequired,
        execution_policy: desiredExecutionPolicy,
        status: "draft",
        scheduled_for: slot.scheduledFor,
        prepared_at: nowIso,
        last_error: null,
        metadata: {
          ...asRecord(row.metadata),
          editorialPlan: true,
          editorialState: "queued",
          editorialAttempts: 0,
          editorialNextRetryAt: null,
          editorialLastError: null,
          editorialLastErrorCode: null,
          editorialRetryable: null,
          editorialGeneratedAt: null,
          editorialPreviouslyGeneratedIdea: null,
          editorialReplannedAt: nowIso,
          automationFrequency: args.automation.frequency,
        },
        updated_at: nowIso,
      })
      .eq("id", row.id)
      .eq("user_id", args.userId);
    if (!error) {
      requeued += 1;
      if (isInrAgentExistingMediaChoice(slot.mediaChoice) &&
          normalizeInrAgentEditorialFocus(currentPlan.focus)?.source === "professional_idea") {
        await releaseInrAgentPublicationIdea({ supabase: args.supabase, userId: args.userId, actionId: row.id });
      }
    }
  }

  let cancelled = 0;
  for (const row of editorialRows) {
    const slotKey = cleanText(rowEditorialPlan(row).slotKey, 240);
    if (
      desiredSlotKeys.has(slotKey) ||
      !isMutableEditorialRow(row)
    ) {
      continue;
    }
    automaticSchedulesCancelled +=
      await cancelAutomaticScheduledExecution({
        supabase: args.supabase,
        userId: args.userId,
        row,
        nowIso,
        reason: args.automation.enabled
          ? "Ce créneau iNr’Agent a été retiré du planning."
          : "L’automatisation iNr’Agent a été désactivée.",
      });
    const { error } = await args.supabase
      .from("inr_agent_actions")
      .update({
        status: "cancelled",
        last_error: null,
        metadata: {
          ...asRecord(row.metadata),
          editorialState: "cancelled",
          editorialCancelledAt: nowIso,
          editorialCancelReason: args.automation.enabled
            ? "schedule_or_criteria_changed"
            : "automation_disabled",
        },
        updated_at: nowIso,
      })
      .eq("id", row.id)
      .eq("user_id", args.userId);
    if (!error) {
      await releaseInrAgentPublicationIdea({
        supabase: args.supabase,
        userId: args.userId,
        actionId: row.id,
      });
      cancelled += 1;
    }
  }

  return {
    planned: plan.length,
    inserted: rowsToInsert.length,
    kept: Math.max(0, plan.length - rowsToInsert.length),
    requeued,
    channelRepairs,
    reactivated,
    validationWorkflowUpdated,
    recoveredStaleGenerations,
    automaticSchedulesCancelled,
    cancelled,
    horizonDays: args.automation.planningHorizonDays,
    deferredUntil: cutoverAt ? new Date(cutoverAt).toISOString() : null,
  };
}

export async function notifyReadyInrAgentEditorialBatch(args: {
  supabase: SupabaseLike;
  userId: string;
  horizonDays: number;
  now?: Date;
}) {
  // The account can change packs after the cron selected its pending work.
  const edition = await getDashboardEditionForAccountId(args.userId);
  if (!hasAgentAutomationAccess(edition)) {
    return { status: "standard_required" as const, awaitingValidation: 0, remaining: 0 };
  }
  const now = args.now ?? new Date();
  const horizonDays = [7, 15, 30].includes(Number(args.horizonDays))
    ? Number(args.horizonDays)
    : 15;
  const horizonEnd = new Date(
    now.getTime() + horizonDays * 86_400_000,
  ).toISOString();
  const { data, error } = await args.supabase
    .from("inr_agent_actions")
    .select("id,status,scheduled_for,metadata")
    .eq("user_id", args.userId)
    .eq("automation_key", "publish")
    .gte("scheduled_for", now.toISOString())
    .lte("scheduled_for", horizonEnd)
    .order("scheduled_for", { ascending: true })
    .limit(200);
  if (error) throw error;

  const rows = (Array.isArray(data) ? data : []).filter(
    (row) => asRecord(row.metadata).editorialPlan === true,
  );
  const activeRows = rows.filter((row) => row.status !== "cancelled");
  const awaitingValidation = activeRows.filter(
    (row) => row.status === "pending_validation",
  );
  if (!awaitingValidation.length) {
    return {
      status: "not_ready" as const,
      awaitingValidation: 0,
      remaining: activeRows.length,
    };
  }

  const historyStart = new Date(now.getTime() - 35 * 86_400_000).toISOString();
  const [{ data: noticeHistory, error: noticeError }, { data: emailHistory, error: emailError }] =
    await Promise.all([
      args.supabase
        .from("notifications")
        .select("kind,created_at,meta")
        .eq("user_id", args.userId)
        .in("kind", [INR_AGENT_READY_NOTICE_KIND, INR_AGENT_REMINDER_NOTICE_KIND])
        .gte("created_at", historyStart)
        .order("created_at", { ascending: false })
        .limit(500),
      args.supabase
        .from("execution_idempotency_locks")
        .select("scope,status,completed_at,metadata")
        .eq("user_id", args.userId)
        .in("scope", [INR_AGENT_VALIDATION_EMAIL_SCOPE_V1, INR_AGENT_VALIDATION_EMAIL_SCOPE_V2])
        .gte("created_at", historyStart)
        .order("created_at", { ascending: false })
        .limit(500),
    ]);
  if (noticeError) throw noticeError;
  if (emailError) {
    console.warn("[inr-agent] validation email history unavailable", {
      userId: args.userId,
      error: emailError,
    });
  }

  const decision = chooseValidationNotices({
    pending: awaitingValidation.map((row) => ({
      id: row.id,
      scheduled_for: row.scheduled_for,
    })),
    notices: Array.isArray(noticeHistory) ? noticeHistory : [],
    emails: Array.isArray(emailHistory) ? emailHistory : [],
    now,
  });
  let inserted = false;
  if (decision.newReady.length) {
    const actionIds = decision.newReady.map((row) => row.id);
    const batchSignature = createHash("sha256")
      .update([...actionIds].sort().join("|"))
      .digest("hex")
      .slice(0, 20);
    const count = actionIds.length;
    const result = await insertNotificationOnce({
      user_id: args.userId,
      category: "action",
      kind: INR_AGENT_READY_NOTICE_KIND,
      title: "Vos publications iNr’Agent sont prêtes",
      body: `iNr’Agent a préparé ${count} publication${count > 1 ? "s" : ""} pour les ${horizonDays} prochains jours. Contrôlez-les puis validez-les avant leur diffusion.`,
      cta_label: "Contrôler mes publications",
      cta_url: "/dashboard/agent",
      dedupe_key: buildValidationNoticeDedupeKey({
        userId: args.userId,
        now,
        kind: "ready",
      }),
      meta: {
        source: "inr_agent_editorial_plan",
        batchSignature,
        horizonDays,
        publicationCount: count,
        actionIds,
      },
    });
    inserted = result.inserted;
  }
  if (decision.inAppReminder.length) {
    const actionIds = decision.inAppReminder.map((row) => row.id);
    const count = actionIds.length;
    await insertNotificationOnce({
      user_id: args.userId,
      category: "action",
      kind: INR_AGENT_REMINDER_NOTICE_KIND,
      title: "Publications à valider bientôt",
      body: `${count} publication${count > 1 ? "s" : ""} attend${count > 1 ? "ent" : ""} encore votre validation avant l’heure prévue. Sans validation, aucune diffusion ne partira.`,
      cta_label: "Voir mes publications",
      cta_url: "/dashboard/agent",
      dedupe_key: buildValidationNoticeDedupeKey({
        userId: args.userId,
        now,
        kind: "reminder",
      }),
      meta: {
        source: "inr_agent_editorial_plan",
        publicationCount: count,
        actionIds,
      },
    });
  }

  let emailDelivery: { status: string; error?: string } = {
    status: emailError ? "history_unavailable" : "not_due",
  };
  if (!emailError && decision.emailKind && decision.emailSlot && decision.emailActions.length) {
    const first = decision.emailActions[0];
    const last = decision.emailActions[decision.emailActions.length - 1];
    const deliveryKey = buildValidationNoticeDeliveryKey({
      userId: args.userId,
      now,
      slot: decision.emailSlot,
    });
    try {
      emailDelivery = await deliverInrAgentValidationReadyEmail({
        supabase: args.supabase,
        userId: args.userId,
        deliveryKey,
        actionIds: decision.emailActions.map((row) => row.id),
        kind: decision.emailKind,
        publicationCount: decision.emailActions.length,
        horizonDays,
        firstScheduledAt: first?.scheduled_for || null,
        lastScheduledAt: last?.scheduled_for || null,
      });
    } catch (deliveryError) {
      const message = errorMessage(deliveryError);
      console.error("[inr-agent] validation email preparation failed", {
        userId: args.userId,
        deliveryKey,
        error: deliveryError,
      });
      emailDelivery = { status: "failed", error: message };
    }
  }
  return {
    status: inserted ? ("notified" as const) : ("already_notified" as const),
    emailStatus: emailDelivery.status,
    awaitingValidation: awaitingValidation.length,
    remaining: activeRows.length - awaitingValidation.length,
    reminderCount: decision.inAppReminder.length,
  };
}

const AUTOMATIC_SCHEDULE_FIELDS = "id,title,summary,payload,metadata,target_channels,image_assets,scheduled_for,prepared_at,last_error,updated_at";

// Use the persisted values, not updated_at: a scheduling claim and its rollback
// also touch that timestamp. Editing the post or its settings unlocks a new try.
function automaticScheduleRevision(row: JsonRecord, settings: JsonRecord) {
  return createHash("sha256").update(JSON.stringify([
    row.title, row.summary, row.payload, row.target_channels, row.image_assets, row.scheduled_for, row.prepared_at,
    asRecord(row.metadata).adminAutomaticPublish, settings.lastSettingsSavedAt, settings.manualReviewChannels,
  ])).digest("hex");
}

/** Retrying this step never regenerates content; the schedule service owns the durable claim. */
export async function scheduleReadyInrAgentAdminPublications(args: {
  supabase: SupabaseLike;
  userId: string;
  origin: string;
  now?: Date;
}) {
  const { data, error } = await args.supabase.from("inr_agent_actions")
    .select(AUTOMATIC_SCHEDULE_FIELDS).eq("user_id", args.userId).eq("automation_key", "publish")
    .eq("status", "prepared").eq("execution_policy", "automatic_after_settings").eq("validation_required", false)
    .order("scheduled_for", { ascending: true }).limit(30);
  if (error) throw error;
  const results: Array<{ actionId: string; status: "scheduled" | "parked" | "retry" | "manual_review"; errorCode?: string }> = [];
  for (const row of Array.isArray(data) ? data : []) {
    let prepared = row;
    const marker = readInrAgentAdminAutomaticPublish(asRecord(row.metadata).adminAutomaticPublish);
    if (!marker || !await isInrAgentAdminAutomaticPublicationAuthorized({ supabase: args.supabase,
      accountId: args.userId, isCron: true, marker, sourceActionId: row.id })) {
      await parkInrAgentAdminAutomaticPublications({ supabase: args.supabase, accountId: args.userId, optInId: marker?.optInId, actionId: row.id });
      results.push({ actionId: row.id, status: "parked" });
      continue;
    }
    // Read the provider exception freshly; it never authorizes automatic TikTok.
    const automation = await args.supabase.from("inr_agent_automation_settings")
      .select("enabled,validation_mode,metadata").eq("user_id", args.userId).eq("automation_key", "publish").maybeSingle();
    if (automation.error || automation.data?.enabled !== true || automation.data.validation_mode !== INR_AGENT_ADMIN_PUBLISH_MODE
      || !inrAgentAdminMarkerMatchesOptIn(marker, automation.data.metadata?.adminPublishOptIn, args.userId)) {
      results.push({ actionId: row.id, status: "retry" });
      continue;
    }
    const reviewChannels = inrAgentManualReviewPublicationChannels(automation.data.metadata);
    const payload = asRecord(row.payload);
    const preparedChannels = preparedInrAgentPublicationChannels(payload, row.target_channels || []);
    const snapchatAccess = preparedChannels.includes("snapchat") && await (await import("@/lib/premiumSocialAccess")).hasSnapchatAccess(args.userId);
    const reviewedPayload = withInrAgentPublicationChannelReview(payload, preparedChannels, reviewChannels, row.id, snapchatAccess);
    const heldChannels = unvalidatedInrAgentPublicationChannels(reviewedPayload, snapchatAccess);
    const onlyManualChannels = heldChannels.length > 0
      && filterInrAgentPublicationChannels(reviewedPayload, preparedChannels, snapchatAccess).length === 0;
    const manualReviewError = heldChannels.includes("dailymotion")
      ? "Indiquez si la vidéo Dailymotion est destinée aux enfants avant programmation."
      : "TikTok attend la validation de ses paramètres avant programmation.";
    if (reviewedPayload !== payload || (onlyManualChannels && row.last_error !== manualReviewError)) {
      const reviewedAt = new Date().toISOString();
      const { data: updated, error: updateError } = await args.supabase.from("inr_agent_actions")
        .update({ payload: reviewedPayload,
          ...(onlyManualChannels ? { last_error: manualReviewError } : {}),
          updated_at: reviewedAt })
        .eq("id", row.id).eq("user_id", args.userId).eq("status", "prepared")
        .eq("execution_policy", "automatic_after_settings").eq("validation_required", false)
        .eq("updated_at", row.updated_at).select(AUTOMATIC_SCHEDULE_FIELDS).maybeSingle();
      if (updateError || !updated) {
        results.push({ actionId: row.id, status: "retry" });
        continue;
      }
      prepared = updated;
    }
    if (onlyManualChannels) {
      results.push({ actionId: row.id, status: "manual_review" });
      continue;
    }
    const settings = asRecord(automation.data.metadata);
    const revision = automaticScheduleRevision(prepared, settings);
    const previous = asRecord(asRecord(prepared.metadata).automaticScheduleRetry);
    const sameRevision = previous.revision === revision;
    if (sameRevision && (previous.retryAt === null ||
        Date.parse(String(previous.retryAt)) > (args.now?.getTime() ?? Date.now()))) continue;

    let status = 0;
    let code: unknown;
    try {
      const response = await fetch(`${args.origin.replace(/\/$/, "")}/api/agent/actions/schedule`, {
        method: "POST", headers: buildInternalCronHeaders(args.userId), cache: "no-store",
        body: JSON.stringify({ cronUserId: args.userId, actionId: row.id, executionSource: "automatic" }),
      });
      if (response.ok) {
        // The schedule service clears last_error together with its durable claim.
        results.push({ actionId: row.id, status: "scheduled" });
        continue;
      }
      status = response.status;
      code = asRecord(await response.json().catch(() => null)).code;
    } catch {
      // A network interruption can also occur after the durable schedule was created.
    }
    // The service may have released a claim. Re-read before recording the
    // failure, without overwriting an edit, another worker's result or a success.
    const { data: current, error: readError } = await args.supabase.from("inr_agent_actions").select(AUTOMATIC_SCHEDULE_FIELDS)
      .eq("id", row.id).eq("user_id", args.userId).eq("automation_key", "publish")
      .eq("status", "prepared").eq("execution_policy", "automatic_after_settings").eq("validation_required", false)
      .maybeSingle();
    if (readError) throw readError;
    if (!current || (status >= 400 && status < 500 && current.updated_at !== prepared.updated_at)) continue;
    const currentRetry = asRecord(asRecord(current.metadata).automaticScheduleRetry);
    if (automaticScheduleRevision(current, settings) !== revision || JSON.stringify(currentRetry) !== JSON.stringify(previous)) continue;
    const attempts = sameRevision ? Math.max(0, Number(previous.attempts) || 0) + 1 : 1;
    const { errorCode, message, retryAt } = automaticScheduleFailure(status, code, attempts, args.now?.getTime() ?? Date.now());
    const metadata = { ...asRecord(current.metadata), automaticScheduleRetry: { revision, attempts, retryAt, errorCode, status } };
    const { data: saved, error: saveError } = await args.supabase.from("inr_agent_actions")
      .update({ last_error: message, metadata, updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("user_id", args.userId).eq("automation_key", "publish")
      .eq("status", "prepared").eq("execution_policy", "automatic_after_settings").eq("validation_required", false)
      .eq("updated_at", current.updated_at).select("id").maybeSingle();
    if (saveError) throw saveError;
    if (saved) results.push({ actionId: row.id, status: retryAt ? "retry" : "manual_review", errorCode });
  }
  return results;
}

export async function prepareNextInrAgentEditorialSlot(args: {
  supabase: SupabaseLike;
  userId: string;
  origin: string;
  now?: Date;
}) {
  return withInrAgentEditorialGenerationLease(args, async () => {
  let generationStarted = false;
  let actionId: string | null = null;
  try {
  const now = args.now ?? new Date();
  const { data, error } = await args.supabase
    .from("inr_agent_actions")
    .select(EDITORIAL_ACTION_SELECT)
    .eq("user_id", args.userId)
    .eq("automation_key", "publish")
    .eq("status", "draft")
    .order("scheduled_for", { ascending: true })
    .limit(40);
  if (error) throw error;

  const candidate = ((Array.isArray(data) ? data : []) as EditorialActionRow[])
    .filter((row) => {
      const metadata = asRecord(row.metadata);
      if (metadata.editorialPlan !== true) return false;
      if (metadata.editorialRetryable === false) return false;
      const state = cleanText(metadata.editorialState, 40) || "queued";
      if (!['queued', 'retry'].includes(state)) return false;
      const retryAt = Date.parse(cleanText(metadata.editorialNextRetryAt, 80));
      // Re-evaluate only still-pending drafts delayed by the old 6-hour
      // quota rule. Keep the original attempts, lease and credit checks.
      if (state === "retry" && metadata.editorialRetryReason === "quota" &&
        metadata.editorialLastErrorCode === "AI_QUOTA_UNAVAILABLE" && retryAt > now.getTime()) {
        const failedAt = Date.parse(cleanText(metadata.editorialLastErrorAt, 80));
        if (Number.isFinite(failedAt)) {
          const decision = inrAgentEditorialRetryDecision({
            error: { code: metadata.editorialLastErrorCode },
            attempts: Number(metadata.editorialAttempts) || 0,
            nowMs: failedAt,
          });
          return !!decision.retryAt && Date.parse(decision.retryAt) <= now.getTime();
        }
      }
      return !Number.isFinite(retryAt) || retryAt <= now.getTime();
    })[0];
  if (!candidate) return { status: "idle" as const, actionId: null, generationStarted: false as const };
  actionId = candidate.id;

  const metadata = asRecord(candidate.metadata);
  const attempts = Math.max(0, Number(metadata.editorialAttempts) || 0) + 1;
  const claimedAt = now.toISOString();
  const claimedMetadata = {
    ...metadata,
    editorialState: "generating",
    editorialAttempts: attempts,
    editorialLastAttemptAt: claimedAt,
    editorialNextRetryAt: null,
    editorialIdeaReservationTerminal: false,
  };
  const { data: claimed, error: claimError } = await args.supabase
    .from("inr_agent_actions")
    .update({
      status: "executing",
      metadata: claimedMetadata,
      last_error: null,
      updated_at: claimedAt,
    })
    .eq("id", candidate.id)
    .eq("user_id", args.userId)
    .eq("status", "draft")
    .select("id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return { status: "contended" as const, actionId: candidate.id, generationStarted: false as const };
  generationStarted = true;

  try {
    const endpoint = `${args.origin.replace(/\/$/, "")}/api/agent/actions/prepare-publish`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: buildInternalCronHeaders(args.userId),
      body: JSON.stringify({
        cronUserId: args.userId,
        triggeredBy: "inr_agent_editorial_plan",
        targetActionId: candidate.id,
        editorialPlan: rowEditorialPlan(candidate),
      }),
      cache: "no-store",
    });
    const responseText = await response.text().catch(() => "");
    if (!response.ok) {
      let parsed: JsonRecord = {};
      try {
        parsed = asRecord(JSON.parse(responseText));
      } catch {
        parsed = {};
      }
      if (response.status === 409 && parsed.code === INR_AGENT_EDITORIAL_SLOT_CHANGED) {
        return { status: "contended" as const, actionId: candidate.id, generationStarted: true as const };
      }
      throw inrAgentEditorialPreparationError(parsed, response.status);
    }
    return { status: "prepared" as const, actionId: candidate.id, generationStarted: true as const };
  } catch (cause) {
    const message = inrAgentEditorialPublicErrorMessage(cause);
    const errorCode = inrAgentEditorialErrorCode(cause);
    const retryDecision = inrAgentEditorialRetryDecision({
      error: cause,
      attempts,
      nowMs: now.getTime(),
    });
    const { retry, retryAt } = retryDecision;
    const retryReason = inrAgentEditorialRetryReason(cause);
    // La préparation peut avoir figé les parties d'un carrousel avant un
    // échec partiel. Conserver ces données récentes pour reprendre sans débit double.
    const latest = await args.supabase.from("inr_agent_actions")
      .select("metadata,status").eq("id", candidate.id).eq("user_id", args.userId).maybeSingle();
    if (latest.error) throw latest.error;
    if (!latest.data || latest.data.status !== "executing") {
      return { status: "contended" as const, actionId: candidate.id, generationStarted: true as const };
    }
    await args.supabase
      .from("inr_agent_actions")
      .update({
        status: retry ? "draft" : "failed",
        last_error: message,
        metadata: {
          ...claimedMetadata,
          ...asRecord(latest.data.metadata),
          editorialState: retry ? "retry" : "failed",
          editorialNextRetryAt: retryAt,
          editorialIdeaReservationTerminal: !retry,
          editorialLastError: message,
          editorialLastErrorCode: errorCode,
          editorialLastErrorStatus: cause && typeof cause === "object" && "status" in cause ? cause.status : null,
          editorialRetryable: retry,
          editorialLastErrorAt: new Date().toISOString(),
          editorialRetryReason: retryReason,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", candidate.id)
      .eq("user_id", args.userId)
      .eq("status", "executing");
    return {
      status: retry ? ("retry" as const) : ("failed" as const),
      actionId: candidate.id,
      error: message,
      retryAt,
      generationStarted: true as const,
    };
  }
  } catch (error) {
    // Only a confirmed pre-generation refusal can leave the provider budget unused.
    if (generationStarted) throw error;
    return { status: "failed" as const, actionId, generationStarted: false as const, error: errorMessage(error) };
  }
  });
}
