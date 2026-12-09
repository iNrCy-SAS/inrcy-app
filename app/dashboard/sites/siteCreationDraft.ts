export const CREATION_FIELDS = ["companyName", "description", "services", "audiences", "serviceAreas", "goal", "callToAction", "pages", "language", "tone", "visualDirection", "publicEmail", "publicPhone", "domainStrategy", "domainName"] as const;
export type CreationField = typeof CREATION_FIELDS[number];
export type CreationAnswers = Partial<Record<CreationField, string | string[] | null>> & { reviewedFields?: CreationField[] };
export type CreationDraft = { version: 1; dnaRevision: string | null; answers: CreationAnswers };
export const CREATION_STEPS: readonly (readonly CreationField[])[] = [["companyName", "description"], ["services", "audiences"], ["serviceAreas", "goal"], ["callToAction", "pages"], ["language", "tone"], ["visualDirection"], ["publicEmail", "publicPhone"], ["domainStrategy", "domainName"]];
export const creationDraftKey = (preparationKey: string | null) => preparationKey ? `${preparationKey}:create-brief:v1` : null;
export function creationFieldLimit(field: CreationField) { return ({ description: 2400, visualDirection: 1200, publicEmail: 254, publicPhone: 40, domainName: 253 } as Partial<Record<CreationField, number>>)[field] || 160; }
export function parseCreationDraft(value: unknown): CreationDraft | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || !raw.answers || typeof raw.answers !== "object" || Array.isArray(raw.answers)) return null;
  const source = raw.answers as Record<string, unknown>, answers: CreationAnswers = {};
  for (const field of CREATION_FIELDS) {
    const entry = source[field];
    if (entry === null) answers[field] = null;
    else if (typeof entry === "string") answers[field] = entry.slice(0, creationFieldLimit(field));
    else if (Array.isArray(entry) && ["services", "audiences", "serviceAreas", "pages"].includes(field)) answers[field] = [...new Set(entry.filter((item): item is string => typeof item === "string").slice(0, 12).map(item => item.slice(0, 160)))];
  }
  if (Array.isArray(source.reviewedFields)) answers.reviewedFields = [...new Set(source.reviewedFields.filter((item): item is CreationField => typeof item === "string" && CREATION_FIELDS.includes(item as CreationField)))];
  return { version: 1, dnaRevision: typeof raw.dnaRevision === "string" ? raw.dnaRevision.slice(0, 200) : null, answers };
}

type CreationReviewField = { value: unknown; source: string; confirmed: boolean };
/** Review is local and explicit: opening a step never confirms its prefilled
 * answers. This count describes confirmation only, not project readiness. */
export function creationConfirmationProgress(fields: Partial<Record<CreationField, CreationReviewField>>, answers: CreationAnswers) {
  const reviewed = new Set(answers.reviewedFields ?? []);
  const byStep = CREATION_STEPS.map(items => items.reduce((count, id) => {
    const original = fields[id];
    if (!original || Object.hasOwn(answers, id) || original.confirmed || reviewed.has(id)
      || !["dna", "suggested"].includes(original.source)) return count;
    const value = original.value;
    const present = typeof value === "string" ? !!value.trim() : Array.isArray(value) && value.some(item => typeof item === "string" && !!item.trim());
    return count + Number(present);
  }, 0));
  return { byStep, remaining: byStep.reduce((sum, count) => sum + count, 0) };
}
