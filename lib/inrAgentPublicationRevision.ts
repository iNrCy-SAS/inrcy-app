import { preparedInrAgentPublicationChannels, selectedInrAgentPublicationChannels } from "./inrAgentPublicationChannelSelection.ts";

type PublicationRevisionAction = {
  automationKey: string | null;
  actionType: string;
  targetTool: string;
  status: string;
  validatedAt?: string | null;
  completedAt?: string | null;
  scheduledFor?: string | null;
  payload: Record<string, unknown>;
};

const editableStatuses = new Set([
  "prepared", "pending_validation", "pending", "draft", "validated", "scheduled",
]);

/** A revision never reopens an action whose publication has already started. */
export function canReviseInrAgentPublication(action: PublicationRevisionAction | null | undefined) {
  return Boolean(action && action.automationKey === "publish" && action.actionType === "publication"
    && action.targetTool === "booster" && !action.completedAt
    && (editableStatuses.has(action.status) || action.status === "failed" && !action.validatedAt));
}

export function inrAgentPublicationNeedsRevisionReview(payload: Record<string, unknown> | null | undefined) {
  const review = payload?.publicationRevisionReview;
  return Boolean(review && typeof review === "object" && !Array.isArray(review)
    && (review as Record<string, unknown>).required === true);
}

export function inrAgentPublicationRevisionSchedule(payload: Record<string, unknown>) {
  const review = payload.publicationRevisionReview as Record<string, unknown> | undefined;
  return inrAgentPublicationNeedsRevisionReview(payload) && Array.isArray(review?.scheduleSelections)
    ? review.scheduleSelections as Array<{ channel: string; scheduledAt: string }>
    : [];
}

type RevisionPlanAction = {
  payload?: Record<string, unknown> | null;
  scheduledFor?: string | null;
  targetChannels?: string[];
};

/** The selected per-channel dates are authoritative; scheduledFor is only their summary. */
export function resolveInrAgentPublicationRevisionPlan(args: {
  payload?: Record<string, unknown> | null; scheduledFor?: string | null;
  channels: readonly string[]; now?: number;
}) {
  const raw = inrAgentPublicationRevisionSchedule(args.payload || {});
  const channels = [...new Set(args.channels.filter(Boolean))];
  const selected = raw.filter(item => item && channels.includes(String(item.channel)));
  const selections = selected.map(item => ({ channel: String(item.channel), scheduledAt: String(item.scheduledAt || "") }));
  for (const channel of channels) if (!selections.some(item => item.channel === channel)) {
    selections.push({ channel, scheduledAt: String(args.scheduledFor || "") });
  }
  const unique = [...new Map(selections.map(item => [`${item.channel}:${item.scheduledAt}`, item])).values()];
  const timestamps = unique.map(item => Date.parse(item.scheduledAt));
  const valid = unique.length > 0 && timestamps.every(value => Number.isFinite(value) && value > (args.now ?? Date.now()) + 30_000);
  const finite = timestamps.filter(Number.isFinite);
  return { valid, selections: unique, scheduledFor: finite.length ? new Date(Math.min(...finite)).toISOString() : null };
}

export function getInrAgentPublicationRevisionScheduleState(action: RevisionPlanAction | null | undefined, now = Date.now(), snapchatAccess = false): "none" | "ready" | "needs_reschedule" {
  if (!action || !inrAgentPublicationNeedsRevisionReview(action.payload)) return "none";
  const payload = action.payload || {};
  const channels = selectedInrAgentPublicationChannels(payload, preparedInrAgentPublicationChannels(payload, action.targetChannels || []), snapchatAccess);
  return resolveInrAgentPublicationRevisionPlan({ payload, scheduledFor: action.scheduledFor, channels, now }).valid ? "ready" : "needs_reschedule";
}
