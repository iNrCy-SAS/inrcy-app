import "server-only";
import { requireSiteCreationAccess } from "./creationAccess";
import { createHash } from "node:crypto";
import type { AiPreferredEngine } from "@/lib/aiEnginePreference";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { buildNormalizedAiGenerationProfile } from "@/lib/aiGenerationProfile";
import { sanitizeProfessionalIdentityText } from "@/lib/professionalBusinessIdentity";
import { siteEditorialDna, SITE_COMMUNICATION_FIELDS, type SiteEditorialDna } from "./siteEditorialDna";
import { SiteApiError, readSiteBody, requireSiteMutation, type SiteAccess } from "./access";
import { SITE_CREATION_QUESTIONS, buildSiteCreationPlan, buildSiteCreationQuestionnaire, type SiteCreationAnswers, type SiteCreationDna, type SiteCreationQuestionnaire } from "./siteCreationPlan";
import type { SiteCreationProjectAnswers, SiteCreationProjectFieldId, SiteCreationProjectPlan, SiteCreationProjectQuestion, SiteCreationProjectQuestionnaire, SiteCreationProjectRequirement, SiteCreationProjectRequirementCode, SiteCreationProjectState, SiteCreationProjectStatus } from "./step4Contracts";

const questions = SITE_CREATION_QUESTIONS.filter((question): question is SiteCreationProjectQuestion => question.id !== "logoAssetId" && question.id !== "mediaAssetIds");
const fieldIds = new Set<string>(questions.map(question => question.id));
const PUBLIC_REQUIREMENTS = new Set<string>(["brief_field_missing", "brief_field_invalid", "brief_confirmation_required", "domain_decision_pending", "domain_ownership_unverified", "domain_availability_not_checked", "commerce_scope_required", "booking_scope_required"]);
const BUSINESS_FIELDS = ["company_legal_name", "companyLegalName", "company_name", "business_name", "name", "business_description", "activity_description", "company_description", "description", "services", "services_text", "intervention_zones", "intervention_zones_text", "zones", "strengths", "strengths_text", "customer_typologies", "customer_types", "audiences", "sector", "activity_sector", "sector_category", "profession", "job", "business_job", "activity_job", "ai_language", "language", "generation_language", "tone", "ai_tone", "phone", "business_phone", "contact_email", "contactEmail", "email", "business_email", "ai_preferred_engine", "preferred_engine", "engine"] as const;
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const isPublicField = (id: string): id is SiteCreationProjectFieldId => fieldIds.has(id);

async function loadActiveDna(accountId: string): Promise<SiteCreationDna & { engine: AiPreferredEngine; editorialDna?: SiteEditorialDna }> {
  const [businessResult, profileResult, memoryResult] = await Promise.all([
    supabaseAdmin.from("business_profiles").select("*").eq("user_id", accountId).order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from("profiles").select("company_legal_name,phone,contact_email,hq_city,hq_country").eq("user_id", accountId).maybeSingle(),
    supabaseAdmin.from("business_ai_memories").select("memory").eq("account_id", accountId).maybeSingle(),
  ]);
  if (businessResult.error || profileResult.error || memoryResult.error) throw new SiteApiError("SITE_UNAVAILABLE", 503);
  const rawBusiness = record(businessResult.data), rawProfile = record(profileResult.data), rawMemory = record(memoryResult.data);
  // Current central ADN wins over any legacy business-row memory, including an intentionally emptied ADN.
  const business = Object.fromEntries([...BUSINESS_FIELDS, ...SITE_COMMUNICATION_FIELDS].filter(key => Object.hasOwn(rawBusiness, key)).map(key => [key, rawBusiness[key]]));
  business.ai_memory = Object.hasOwn(rawMemory, "memory") ? rawMemory.memory : rawBusiness.ai_memory ?? rawBusiness.memory;
  const normalized = buildNormalizedAiGenerationProfile({ business, profile: rawProfile });
  // Personnaliser reads the editable company description before its historical
  // memory copy. The shared generation profile shortens it to 1,200 characters,
  // while the website brief accepts 2,400.
  const description = [business.business_description, business.activity_description]
    .find(value => typeof value === "string" && value.trim());
  const hasPreference = (keys: string[]) => keys.some(key => typeof business[key] === "string" && String(business[key]).trim());
  return {
    engine: normalized.preferences.engine,
    editorialDna: siteEditorialDna(normalized, business),
    business: {
      ...normalized.business,
      description: description ? sanitizeProfessionalIdentityText(description, normalized.business.companyName) : normalized.business.description,
    },
    memory: normalized.memory,
    // Defaults used by the text generator are not falsely presented as saved ADN answers.
    preferences: {
      ...(hasPreference(["ai_language", "language", "generation_language"]) ? { language: normalized.preferences.language } : {}),
      ...(hasPreference(["tone", "ai_tone"]) ? { tone: normalized.preferences.tone } : {}),
    },
  };
}
function publicQuestionnaire(value: SiteCreationQuestionnaire): SiteCreationProjectQuestionnaire {
  return {
    version: 1, status: value.status,
    fields: Object.fromEntries(questions.map(question => [question.id, value.fields[question.id]])) as SiteCreationProjectQuestionnaire["fields"],
    missing: value.missing.filter((id): id is SiteCreationProjectFieldId | "publicContact" => id === "publicContact" || isPublicField(id)),
    invalidFields: value.invalidFields.filter(isPublicField), needsConfirmation: value.needsConfirmation.filter(isPublicField),
    dnaContext: value.dnaContext,
  };
}
function publicPlan(questionnaire: SiteCreationQuestionnaire): SiteCreationProjectPlan {
  // Deliberately never read or pass fleet inventory, selections or provider configuration here.
  const internal = buildSiteCreationPlan({ questionnaire });
  const requirements: SiteCreationProjectRequirement[] = internal.requirements.flatMap(requirement => {
    if (requirement.code === "assets_not_selected") return [{ code: "media_not_selected" as const }];
    if (!PUBLIC_REQUIREMENTS.has(requirement.code)) return [];
    const field = requirement.field;
    return [{ code: requirement.code as SiteCreationProjectRequirementCode, ...(field && (field === "publicContact" || isPublicField(field)) ? { field } : {}) }];
  });
  requirements.push({ code: "technical_preparation_pending" });
  const sectionStatus = (ids: SiteCreationProjectFieldId[], contact = false): SiteCreationProjectStatus => {
    if (questionnaire.missing.some(id => id === "publicContact" ? contact : ids.includes(id as SiteCreationProjectFieldId)) || questionnaire.invalidFields.some(id => ids.includes(id as SiteCreationProjectFieldId))) return "needs_answers";
    return questionnaire.needsConfirmation.some(id => ids.includes(id as SiteCreationProjectFieldId)) ? "needs_confirmation" : "ready_for_review";
  };
  return {
    version: 1, kind: "site_creation_preparation", status: questionnaire.status, executionAllowed: false,
    technicalPreparation: "pending_internal_review", media: { status: "not_selected", selectionAvailable: false },
    domain: { name: internal.domain.name, strategy: internal.domain.strategy, ownership: "not_verified", availability: "not_checked" },
    requirements,
    steps: [
      { id: "confirm_business_brief", status: sectionStatus(["companyName", "description", "services", "audiences", "serviceAreas", "publicEmail", "publicPhone"], true) },
      { id: "define_structure", status: sectionStatus(["goal", "callToAction", "pages"]) },
      { id: "prepare_visual_identity", status: sectionStatus(["language", "tone", "visualDirection"]) },
      { id: "choose_media", status: "pending" },
      { id: "review_domain", status: sectionStatus(["domainStrategy", "domainName"]) },
      { id: "review_project", status: questionnaire.status },
    ],
  };
}
export function parseSiteCreationProjectRequest(body: Record<string, unknown>): { revision: string; answers: SiteCreationProjectAnswers } {
  if (Object.keys(body).some(key => key !== "dnaRevision" && key !== "answers") || typeof body.dnaRevision !== "string" || !/^[a-f0-9]{64}$/u.test(body.dnaRevision)
    || !body.answers || typeof body.answers !== "object" || Array.isArray(body.answers)) throw new SiteApiError("SITE_INVALID_REQUEST");
  const answers = record(body.answers);
  if (Object.keys(answers).some(key => key !== "reviewedFields" && !isPublicField(key))) throw new SiteApiError("SITE_INVALID_REQUEST");
  if (answers.reviewedFields !== undefined && (!Array.isArray(answers.reviewedFields) || answers.reviewedFields.length > questions.length || answers.reviewedFields.some(id => typeof id !== "string" || !isPublicField(id)))) throw new SiteApiError("SITE_INVALID_REQUEST");
  return { revision: body.dnaRevision, answers: answers as SiteCreationProjectAnswers };
}
function questionnaireRevision(base: SiteCreationQuestionnaire, editorialDna?: SiteEditorialDna) {
  const basePublic = publicQuestionnaire(base);
  const facts = { version: 1, fields: basePublic.fields, dnaContext: basePublic.dnaContext, ...(editorialDna ? { editorialDna } : {}) };
  return createHash("sha256").update(JSON.stringify(facts)).digest("hex");
}

export async function readSiteCreationGenerationContext(request: Request, access: SiteAccess, answers?: SiteCreationProjectAnswers, expectedRevision?: string): Promise<{ state: SiteCreationProjectState; engine: AiPreferredEngine; editorialDna?: SiteEditorialDna }> {
  const dna = await loadActiveDna(access.accountId);
  let base = buildSiteCreationQuestionnaire({ dna }), editorialDna = dna.editorialDna;
  let dnaRevision = questionnaireRevision(base, editorialDna), useCommunicationDefaults = true;
  // Previously admitted briefs signed empty goal/CTA fields, with or without editorial DNA.
  if (expectedRevision !== undefined && expectedRevision !== dnaRevision) {
    useCommunicationDefaults = false;
    base = buildSiteCreationQuestionnaire({ dna, useCommunicationDefaults });
    if (expectedRevision === questionnaireRevision(base)) editorialDna = undefined;
    dnaRevision = questionnaireRevision(base, editorialDna);
  }
  const current = await requireSiteCreationAccess(request);
  if (current.actorId !== access.actorId || current.accountId !== access.accountId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  if (expectedRevision !== undefined && expectedRevision !== dnaRevision) throw new SiteApiError("SITE_CONFLICT", 409);
  const questionnaire = buildSiteCreationQuestionnaire({ dna, answers: answers as SiteCreationAnswers | undefined, useCommunicationDefaults });
  const dnaAvailable = Object.values(base.fields).some(field => field.source === "dna" && field.value !== null)
    || Object.values(base.dnaContext).some(value => Array.isArray(value) ? value.length > 0 : Boolean(value));
  return { engine: dna.engine, ...(editorialDna ? { editorialDna } : {}), state: { ok: true, accountId: access.accountId, version: 1, dnaRevision, dnaAvailable, persisted: false, questions,
    questionnaire: publicQuestionnaire(questionnaire), plan: publicPlan(questionnaire) } };
}

export async function readSiteCreationProject(request: Request): Promise<SiteCreationProjectState> {
  const access = await requireSiteCreationAccess(request);
  return (await readSiteCreationGenerationContext(request, access)).state;
}
export async function prepareSiteCreationProject(request: Request): Promise<SiteCreationProjectState | Response> {
  const access = await requireSiteCreationAccess(request);
  const limited = await requireSiteMutation(request, access);
  if (limited) return limited;
  const input = parseSiteCreationProjectRequest(await readSiteBody(request, 65_536));
  return (await readSiteCreationGenerationContext(request, access, input.answers, input.revision)).state;
}
