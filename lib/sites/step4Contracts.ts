import type { SITE_CREATION_QUESTIONS, SiteCreationFieldId, SiteCreationQuestionnaire } from "./siteCreationPlan";
/** Canonical relative order of historical IDs is preserved. New choices explicitly select three to eight pages. */
export const SITE_CREATION_PAGE_IDS = ["home", "services", "service2", "service3", "area", "about", "approach", "faq", "contact"] as const;

/** Public project preparation. No infrastructure, provider credentials or executable plan is exposed. */
export type SiteCreationProjectFieldId = Exclude<SiteCreationFieldId, "logoAssetId" | "mediaAssetIds">;
export type SiteCreationProjectQuestion = Exclude<typeof SITE_CREATION_QUESTIONS[number], { id: "logoAssetId" } | { id: "mediaAssetIds" }>;
export type SiteCreationProjectAnswers = Partial<Record<SiteCreationProjectFieldId, unknown>> & { reviewedFields?: readonly SiteCreationProjectFieldId[] };
export type SiteCreationProjectRequest = { dnaRevision: string; answers: SiteCreationProjectAnswers };
export type SiteCreationProjectStatus = "needs_answers" | "needs_confirmation" | "ready_for_review";
export type SiteCreationProjectQuestionnaire = {
  version: 1;
  status: SiteCreationProjectStatus;
  fields: Pick<SiteCreationQuestionnaire["fields"], SiteCreationProjectFieldId>;
  missing: (SiteCreationProjectFieldId | "publicContact")[];
  invalidFields: SiteCreationProjectFieldId[];
  needsConfirmation: SiteCreationProjectFieldId[];
  dnaContext: SiteCreationQuestionnaire["dnaContext"];
};
export type SiteCreationProjectRequirementCode = "brief_field_missing" | "brief_field_invalid" | "brief_confirmation_required"
  | "domain_decision_pending" | "domain_ownership_unverified" | "domain_availability_not_checked" | "media_not_selected"
  | "commerce_scope_required" | "booking_scope_required" | "technical_preparation_pending";
export type SiteCreationProjectRequirement = { code: SiteCreationProjectRequirementCode; field?: SiteCreationProjectFieldId | "publicContact" };
export type SiteCreationProjectStep = {
  id: "confirm_business_brief" | "define_structure" | "prepare_visual_identity" | "choose_media" | "review_domain" | "review_project";
  status: SiteCreationProjectStatus | "pending";
};
export type SiteCreationProjectPlan = {
  version: 1;
  kind: "site_creation_preparation";
  status: SiteCreationProjectStatus;
  executionAllowed: false;
  technicalPreparation: "pending_internal_review";
  media: { status: "not_selected"; selectionAvailable: false };
  domain: { name: string | null; strategy: "existing_domain" | "requested_domain" | "decide_later" | null; ownership: "not_verified"; availability: "not_checked" };
  requirements: SiteCreationProjectRequirement[];
  steps: SiteCreationProjectStep[];
};
export type SiteCreationProjectState = {
  ok: true;
  accountId: string;
  version: 1;
  dnaRevision: string;
  dnaAvailable: boolean;
  persisted: false;
  questions: readonly SiteCreationProjectQuestion[];
  questionnaire: SiteCreationProjectQuestionnaire;
  plan: SiteCreationProjectPlan;
};
