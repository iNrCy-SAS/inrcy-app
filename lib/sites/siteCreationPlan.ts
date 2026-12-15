import type { NormalizedAiGenerationProfile } from "../aiGenerationProfile";
import type { SiteEditorialDna } from "./siteEditorialDna";
import type { OvhDiskInventory, OvhHostingInventory, OvhInfrastructureInventory, OvhQuantity, OvhSqlInventory } from "./ovhInfrastructure";
import { SITE_CREATION_PAGE_IDS } from "./step4Contracts.ts";

/** Pure preparation only. Callers remain responsible for authorizing ADN and fleet reads. */
export const SITE_CREATION_PLAN_VERSION = 1 as const;
const GOALS = ["present_business", "generate_contacts", "request_quotes", "book_appointments", "sell_online"] as const;
const CALLS_TO_ACTION = ["contact", "request_quote", "call", "book"] as const;
const PAGES = SITE_CREATION_PAGE_IDS;
const LEGACY_DEFAULT_PAGES = ["home", "services", "about", "approach", "faq", "contact"] as const;
const LANGUAGES = ["fr", "en", "es", "it", "de", "nl", "pt", "th", "zh", "tr"] as const;
const TONES = ["serious", "warm", "fun", "premium", "direct"] as const;
const DOMAIN_STRATEGIES = ["existing_domain", "requested_domain", "decide_later"] as const;

export const SITE_CREATION_QUESTIONS = [
  { id: "companyName", section: "business", kind: "text", required: true },
  { id: "description", section: "business", kind: "long_text", required: true },
  { id: "services", section: "business", kind: "list", required: true },
  { id: "audiences", section: "business", kind: "list", required: false },
  { id: "serviceAreas", section: "business", kind: "list", required: false },
  { id: "goal", section: "structure", kind: "choice", required: true, options: GOALS },
  { id: "callToAction", section: "structure", kind: "choice", required: true, options: CALLS_TO_ACTION },
  { id: "pages", section: "structure", kind: "multiple_choice", required: true, options: PAGES },
  { id: "language", section: "identity", kind: "choice", required: true, options: LANGUAGES },
  { id: "tone", section: "identity", kind: "choice", required: false, options: TONES },
  { id: "visualDirection", section: "identity", kind: "long_text", required: true },
  { id: "logoAssetId", section: "identity", kind: "asset_reference", required: false },
  { id: "mediaAssetIds", section: "identity", kind: "asset_references", required: false },
  { id: "publicEmail", section: "contact", kind: "email", required: false },
  { id: "publicPhone", section: "contact", kind: "phone", required: false },
  { id: "domainStrategy", section: "domain", kind: "choice", required: true, options: DOMAIN_STRATEGIES },
  { id: "domainName", section: "domain", kind: "domain", required: false },
] as const;

export type SiteCreationFieldId = typeof SITE_CREATION_QUESTIONS[number]["id"];
export type SiteCreationAnswers = Partial<Record<SiteCreationFieldId, unknown>> & { reviewedFields?: readonly SiteCreationFieldId[] };
export type SiteCreationDna = {
  business?: Partial<Pick<NormalizedAiGenerationProfile["business"], "companyName" | "description" | "services" | "customerTypologies" | "interventionZones" | "strengths" | "email" | "phone">>;
  memory?: Partial<Pick<NormalizedAiGenerationProfile["memory"], "detailedDescription" | "targetAudiences" | "mission" | "differentiators" | "values" | "brandPersonality" | "preferredVocabulary" | "forbiddenVocabulary">>;
  preferences?: Partial<Pick<NormalizedAiGenerationProfile["preferences"], "language" | "tone">>;
  editorialDna?: Pick<SiteEditorialDna, "communication">;
};
export type SiteCreationField<T> = { value: T | null; source: "answer" | "dna" | "suggested" | "missing"; confirmed: boolean };

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
function text(value: unknown, limit = 600): string | null {
  if (typeof value !== "string") return null;
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\r\n?/g, "\n").trim().slice(0, limit) || null;
}
function list(value: unknown, limit = 12): string[] | null {
  if (!Array.isArray(value)) return null;
  const result: string[] = [], seen = new Set<string>();
  for (const raw of value.slice(0, 100)) {
    const item = text(raw, 160), key = item?.toLowerCase();
    if (!item || !key || seen.has(key)) continue;
    seen.add(key); result.push(item);
    if (result.length >= limit) break;
  }
  return result.length ? result : null;
}
function choice<T extends string>(options: readonly T[], value: unknown): T | null { return typeof value === "string" && options.includes(value as T) ? value as T : null; }
function assetId(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length > 160) return null;
  const id = text(value, 160);
  return id && !id.includes("://") && /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/u.test(id) ? id : null;
}
function domain(value: unknown): string | null {
  const raw = text(value, 254);
  if (!raw || raw.length > 253 || /[\s/@:#?\\]/u.test(raw)) return null;
  let hostname: string;
  try { hostname = new URL(`https://${raw}`).hostname.toLowerCase(); } catch { return null; }
  const labels = hostname.split(".");
  if (labels.length < 2 || /^\d+(?:\.\d+){3}$/u.test(hostname) || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))) return null;
  return hostname.length <= 253 ? hostname : null;
}
function field<T>(id: SiteCreationFieldId, answers: Record<string, unknown>, fallback: unknown, normalize: (value: unknown) => T | null, fallbackSource: "dna" | "suggested" = "dna"): SiteCreationField<T> {
  const answered = Object.hasOwn(answers, id), value = normalize(answered ? answers[id] : fallback);
  const reviewed = Array.isArray(answers.reviewedFields) && answers.reviewedFields.includes(id);
  return { value, source: value === null ? "missing" : answered ? "answer" : fallbackSource, confirmed: value !== null && (answered || reviewed) };
}

type SiteGoal = typeof GOALS[number];
type SiteCta = typeof CALLS_TO_ACTION[number];
const COMMUNICATION_ACTIONS: ReadonlyMap<string, { goal: SiteGoal; callToAction?: SiteCta }> = new Map([
  ["devis", { goal: "request_quotes", callToAction: "request_quote" }],
  ["appeler", { goal: "generate_contacts", callToAction: "call" }],
  ["reserver", { goal: "book_appointments", callToAction: "book" }],
  ["message", { goal: "generate_contacts", callToAction: "contact" }],
  ["whatsapp", { goal: "generate_contacts", callToAction: "contact" }],
  ["site", { goal: "present_business" }],
  ["acheter", { goal: "sell_online" }],
  ["commander", { goal: "sell_online" }],
]);

function siteCommunicationDefaults(communication?: SiteEditorialDna["communication"]) {
  const channel = communication?.websiteAction;
  const action = COMMUNICATION_ACTIONS.get(channel ?? communication?.preferredCta ?? "");
  const declaredGoal = communication?.mainGoal;
  const generalGoal = declaredGoal === "contacts" ? "generate_contacts" : declaredGoal ? "present_business" : undefined;
  const goal = channel && action ? action.goal : generalGoal === "generate_contacts" && action?.goal === "request_quotes"
    ? "request_quotes" : generalGoal ?? action?.goal;
  return { goal, callToAction: action?.callToAction };
}

export function buildSiteCreationQuestionnaire(input: { dna?: SiteCreationDna | null; answers?: SiteCreationAnswers | null; useCommunicationDefaults?: boolean } = {}) {
  const dna = record(input.dna), business = record(dna.business), memory = record(dna.memory), preferences = record(dna.preferences), answers = record(input.answers);
  const contact = siteCommunicationDefaults(input.useCommunicationDefaults === false ? undefined : input.dna?.editorialDna?.communication);
  // Mon entreprise presents customer types and specific audiences separately.
  const audiences = [...(list(business.customerTypologies) ?? []), ...(list(memory.targetAudiences) ?? [])];
  const fields = {
    companyName: field("companyName", answers, business.companyName, value => text(value, 160)),
    description: field("description", answers, text(business.description, 2400) || memory.detailedDescription, value => text(value, 2400)),
    services: field("services", answers, business.services, value => list(value)),
    audiences: field("audiences", answers, audiences, value => list(value)),
    serviceAreas: field("serviceAreas", answers, business.interventionZones, value => list(value)),
    goal: field("goal", answers, contact.goal, value => choice(GOALS, value)),
    callToAction: field("callToAction", answers, contact.callToAction, value => choice(CALLS_TO_ACTION, value)),
    pages: field("pages", answers, [...LEGACY_DEFAULT_PAGES], value => {
      const entries = list(value, 12);
      return entries && entries.length <= 8 && entries.every(entry => choice(PAGES, entry)) ? entries as (typeof PAGES[number])[] : null;
    }, "suggested"),
    language: field("language", answers, preferences.language, value => choice(LANGUAGES, value)),
    tone: field("tone", answers, preferences.tone, value => choice(TONES, value)),
    visualDirection: field("visualDirection", answers, null, value => text(value, 1200)),
    domainStrategy: field("domainStrategy", answers, null, value => choice(DOMAIN_STRATEGIES, value)),
    domainName: field("domainName", answers, null, domain),
    publicEmail: field("publicEmail", answers, business.email, value => { const email = text(value, 254); return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ? email : null; }),
    publicPhone: field("publicPhone", answers, business.phone, value => { const phone = text(value, 40); return phone && /^[+\d\s().-]+$/u.test(phone) && phone.replace(/\D/g, "").length >= 6 ? phone : null; }),
    logoAssetId: field("logoAssetId", answers, null, assetId),
    mediaAssetIds: field("mediaAssetIds", answers, null, value => { if (!Array.isArray(value) || !value.slice(0, 100).every(entry => assetId(entry))) return null; return list(value); }),
  };
  const missing: (SiteCreationFieldId | "publicContact")[] = SITE_CREATION_QUESTIONS.filter(question => question.required && fields[question.id].value === null).map(question => question.id);
  if (fields.publicEmail.value === null && fields.publicPhone.value === null) missing.push("publicContact");
  if (fields.domainStrategy.value && fields.domainStrategy.value !== "decide_later" && !fields.domainName.value) missing.push("domainName");
  const needsConfirmation = SITE_CREATION_QUESTIONS.filter(question => fields[question.id].value !== null && !fields[question.id].confirmed).map(question => question.id);
  const invalidFields = SITE_CREATION_QUESTIONS.filter(question => Object.hasOwn(answers, question.id) && answers[question.id] !== null && answers[question.id] !== "" && fields[question.id].value === null).map(question => question.id);
  return {
    version: SITE_CREATION_PLAN_VERSION,
    status: missing.length || invalidFields.length ? "needs_answers" as const : needsConfirmation.length ? "needs_confirmation" as const : "ready_for_review" as const,
    fields, missing, invalidFields, needsConfirmation,
    dnaContext: {
      mission: text(memory.mission, 700), values: list(memory.values), brandPersonality: list(memory.brandPersonality),
      differentiators: list(memory.differentiators), strengths: list(business.strengths),
      preferredVocabulary: list(memory.preferredVocabulary), forbiddenVocabulary: list(memory.forbiddenVocabulary),
    },
  };
}
export type SiteCreationQuestionnaire = ReturnType<typeof buildSiteCreationQuestionnaire>;
export type SiteCreationInventory = Pick<OvhInfrastructureInventory, "status" | "observedAt" | "hosting" | "sqlServices" | "truncated">;
export type SiteCreationRequirementCode =
  | "brief_field_missing" | "brief_field_invalid" | "brief_confirmation_required" | "inventory_unavailable" | "inventory_partial"
  | "hosting_selection_required" | "sql_selection_required" | "hosting_selection_unavailable" | "sql_selection_unavailable"
  | "hosting_state_unverified" | "sql_state_unverified" | "hosting_disk_unknown" | "sql_disk_unknown" | "hosting_disk_full" | "sql_disk_full"
  | "sql_ram_unknown" | "sql_live_load_unknown" | "web_load_unknown" | "database_slots_unknown" | "capacity_not_established"
  | "domain_decision_pending" | "domain_ownership_unverified" | "domain_availability_not_checked" | "backup_restore_not_tested"
  | "assets_not_selected" | "wordpress_package_review_required" | "commerce_scope_required" | "booking_scope_required";
export type SiteCreationRequirement = { code: SiteCreationRequirementCode; field?: SiteCreationFieldId | "publicContact" };

function bytes(quantity: OvhQuantity | null): number | null { return quantity && typeof quantity.bytes === "number" && Number.isFinite(quantity.bytes) && quantity.bytes >= 0 && quantity.bytes <= Number.MAX_SAFE_INTEGER ? quantity.bytes : null; }
function diskFacts(disk: OvhDiskInventory) {
  const quotaBytes = bytes(disk.quota), usedBytes = bytes(disk.used);
  return { quotaBytes, usedBytes, availableBytes: quotaBytes === null || usedBytes === null ? null : Math.max(0, quotaBytes - usedBytes) };
}
function count(value: number | null): number | null { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null; }
function hostingFacts(item: OvhHostingInventory) {
  return { serviceName: item.serviceName, offer: item.offer, state: item.state, disk: diskFacts(item.disk), attachedDomainCount: count(item.attachedDomainCount), wordpressInstallationCount: null, databaseCount: count(item.databaseCount), availableDatabaseCopyCount: count(item.databaseDumpCount), restoreTested: false as const, webRam: null };
}
function sqlFacts(item: OvhSqlInventory) {
  return { serviceName: item.serviceName, offer: item.offer, state: item.state, disk: diskFacts(item.disk), ramBytes: bytes(item.ram), actualRamUsage: null, databaseCount: count(item.databaseCount), availableDatabaseCopyCount: count(item.databaseDumpCount), restoreTested: false as const, includedInHosting: null };
}

export function buildSiteCreationPlan(input: { questionnaire: SiteCreationQuestionnaire; inventory?: SiteCreationInventory | null; selection?: { hostingServiceName?: string | null; sqlServiceName?: string | null } }) {
  const { questionnaire } = input, inventory = input.inventory;
  const inventoryReadable = inventory?.status === "available" || inventory?.status === "partial";
  const hostings = inventoryReadable ? inventory.hosting.slice(0, 8) : [], sqlServices = inventoryReadable ? inventory.sqlServices.slice(0, 8) : [];
  // An explicit choice must refer to an existing resource. Never silently provision or substitute one.
  const hosting = hostings.find(item => item.serviceName === input.selection?.hostingServiceName);
  const sql = sqlServices.find(item => item.serviceName === input.selection?.sqlServiceName);
  const selectedHosting = hosting ? hostingFacts(hosting) : null, selectedSql = sql ? sqlFacts(sql) : null;
  const requirements: SiteCreationRequirement[] = [
    ...questionnaire.missing.map(field => ({ code: "brief_field_missing" as const, field })),
    ...questionnaire.invalidFields.map(field => ({ code: "brief_field_invalid" as const, field })),
    ...questionnaire.needsConfirmation.map(field => ({ code: "brief_confirmation_required" as const, field })),
  ];
  const add = (code: SiteCreationRequirementCode) => requirements.push({ code });
  if (!inventoryReadable) add("inventory_unavailable");
  if (inventory?.status === "partial" || inventory?.truncated) add("inventory_partial");
  if (!hosting) add(input.selection?.hostingServiceName ? "hosting_selection_unavailable" : "hosting_selection_required");
  if (!sql) add(input.selection?.sqlServiceName ? "sql_selection_unavailable" : "sql_selection_required");
  for (const [kind, selected] of [["hosting", selectedHosting], ["sql", selectedSql]] as const) if (selected) {
    if (!selected.state || !["active", "started", "running", "ok"].includes(selected.state.toLowerCase())) add(kind === "hosting" ? "hosting_state_unverified" : "sql_state_unverified");
    if (selected.disk.availableBytes === null) add(kind === "hosting" ? "hosting_disk_unknown" : "sql_disk_unknown");
    else if (selected.disk.availableBytes === 0) add(kind === "hosting" ? "hosting_disk_full" : "sql_disk_full");
  }
  if (selectedSql && selectedSql.ramBytes === null) add("sql_ram_unknown");
  if (!questionnaire.fields.domainName.value || questionnaire.fields.domainStrategy.value === "decide_later") add("domain_decision_pending");
  else { add("domain_ownership_unverified"); add("domain_availability_not_checked"); }
  if (!questionnaire.fields.logoAssetId.value && !questionnaire.fields.mediaAssetIds.value) add("assets_not_selected");
  if (questionnaire.fields.goal.value === "sell_online") add("commerce_scope_required");
  if (questionnaire.fields.goal.value === "book_appointments" || questionnaire.fields.callToAction.value === "book") add("booking_scope_required");
  for (const code of ["web_load_unknown", "sql_live_load_unknown", "database_slots_unknown", "capacity_not_established", "backup_restore_not_tested", "wordpress_package_review_required"] as const) add(code);
  return {
    version: SITE_CREATION_PLAN_VERSION,
    kind: "site_creation_preparation" as const,
    executionAllowed: false as const,
    platform: "wordpress" as const,
    topology: "separate_site_on_existing_shared_resources" as const,
    costPolicy: "reuse_existing_resources" as const,
    recurringPrice: null,
    capacityAssessment: "not_established" as const,
    briefStatus: questionnaire.status,
    observedAt: inventoryReadable ? inventory.observedAt : null,
    candidates: { hosting: hostings.map(hostingFacts), sql: sqlServices.map(sqlFacts) },
    selected: { hosting: selectedHosting, sql: selectedSql },
    domain: { name: questionnaire.fields.domainName.value, strategy: questionnaire.fields.domainStrategy.value, ownership: "not_verified" as const, availability: "not_checked" as const, dnsChangesAllowed: false as const },
    requirements,
    steps: [
      { id: "confirm_business_brief", status: questionnaire.status === "ready_for_review" ? "ready_for_review" : "incomplete" },
      { id: "select_existing_resources", status: selectedHosting && selectedSql ? "ready_for_review" : "incomplete" },
      { id: "measure_capacity_and_current_load", status: "pending" },
      { id: "prepare_separate_directory_database_and_user", status: "pending" },
      { id: "review_wordpress_theme_and_plugins", status: "pending" },
      { id: "prepare_content_and_asset_rights", status: "pending" },
      { id: "prepare_private_preview", status: "pending" },
      { id: "verify_backup_and_restore_procedure", status: "pending" },
      { id: "review_domain_and_tls", status: "pending" },
      { id: "review_publication", status: "not_authorized" },
    ] as const,
  };
}
export type SiteCreationPlan = ReturnType<typeof buildSiteCreationPlan>;
