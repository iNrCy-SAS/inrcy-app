import { isInrAgentVideoChoice } from "./inrAgentPublicationMediaMix.ts";

type Preparation = {
  automationKey: string | null;
  actionType: string;
  targetTool: string;
  status: string;
  validationRequired: boolean;
  executionPolicy: string;
  scheduledFor: string | null;
  validatedAt?: string | null;
  refusedAt?: string | null;
  completedAt?: string | null;
  updatedAt?: string | null;
  payload: Record<string, unknown>;
};

const correctionTypes = new Set([
  "publish_channel_text", "publish_channel_media",
  "regenerate_publish_channel_content", "regenerate_publish_global_content",
  "regenerate_publish_channel_media", "regenerate_publish_global_media",
]);

/** The UI can offer review, but only the server can check the original failure and the current revision. */
export function canReviewCorrectedEditorialPreparation(action: Preparation | null, now: number) {
  if (!action || action.automationKey !== "publish" || action.actionType !== "publication" || action.targetTool !== "booster"
    || action.status !== "failed" || !action.validationRequired || action.executionPolicy !== "manual_validation"
    || action.validatedAt || action.completedAt || action.refusedAt || !action.updatedAt
    || !(Date.parse(action.scheduledFor || "") > now)) return false;
  const plan = action.payload.editorialPlan as Record<string, unknown> | undefined;
  const edit = action.payload.lastManualEdit as Record<string, unknown> | undefined;
  return Boolean(plan && ["queued", "generating", "failed"].includes(String(plan.state))
    && !plan.generatedAt && edit && correctionTypes.has(String(edit.editType))
    && Number.isFinite(Date.parse(String(edit.editedAt))));
}

/** An empty failed slot may carry the default "image" type even for a planned eight-second video. */
export function editorialPlanRequiresVideo(plan: Record<string, unknown>) {
  return plan.mediaKind === "video" || isInrAgentVideoChoice(plan.mediaChoice);
}
