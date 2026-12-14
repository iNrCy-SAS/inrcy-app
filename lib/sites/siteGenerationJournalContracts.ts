import type { SiteBlockTarget, SiteGeneratedProject, SiteRefinementMode } from "@/lib/sites/generationContracts";
import type { SitePreflightDraft } from "@/lib/sites/preflightDraftContracts";

export type SiteProjectRedesign = { mode: "extend" | "rebuild"; pageCount: 4 | 6 | 8; designIdentity: "luxury" | "dynamic" | "authentic" };
export function normalizeSiteProjectRedesign(value: unknown): SiteProjectRedesign | undefined {
  if (value === undefined) return undefined;
  if (!object(value) || Object.keys(value).length !== 3 || (value.mode !== "extend" && value.mode !== "rebuild")
    || (value.pageCount !== 4 && value.pageCount !== 6 && value.pageCount !== 8)
    || (value.designIdentity !== "luxury" && value.designIdentity !== "dynamic" && value.designIdentity !== "authentic")) throw new SiteGenerationContractError();
  return { mode: value.mode, pageCount: value.pageCount, designIdentity: value.designIdentity };
}
export type SiteGenerationOperation = "generate" | "refine";
export type SiteGenerationJournalStatus = "processing" | "completed" | "known_failed" | "unknown";
export type SiteGenerationRecoveryEnvelope = {
  version: 1; operation: SiteGenerationOperation; draftKey: string; prepareKey: string; publicationKey: string;
  expectedDraftVersion: 0; inputHash: string; dnaRevision: string; publicationExpectedVersion: number | null;
};
export type SiteGenerationPreferences = { goal: string | null; callToAction: string | null; pages: string[] | null; language: string | null; tone: string | null; visualDirection: string | null };
export type SiteGenerationCanonicalInput = { operation: SiteGenerationOperation; accountId: string; dnaRevision: string; preferences: unknown; instruction: string; sourceProjectHash: string | null; refinementMode?: SiteRefinementMode; blockTarget?: SiteBlockTarget; redesign?: SiteProjectRedesign };
export type SiteGenerationJournalSnapshot = {
  status: SiteGenerationJournalStatus; recovery: SiteGenerationRecoveryEnvelope; version: number;
  resultAvailable: boolean; projectHash: string | null; stagedProject: SiteGeneratedProject | null; draft: SitePreflightDraft | null;
  errorCode: string | null; retryAllowed: false; newAttemptAllowed: boolean; leaseExpiresAt: string | null;
  reconcileAllowed: boolean;
  abandonAllowed?: boolean;
  creditState: "not_started" | "not_required" | "reserved" | "committed" | "rolled_back" | "refunded" | "unknown";
};
export class SiteGenerationContractError extends Error { readonly code = "SITE_INVALID_REQUEST"; readonly status = 400; constructor() { super("SITE_INVALID_REQUEST"); } }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const siteGenerationJournalUuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
export const siteGenerationJournalHash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
const revision = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) < 2147483647;
const plain = (v: unknown): v is string => typeof v === "string" && v.length <= 1200 && !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v);
const PAGES = ["home", "services", "service2", "service3", "area", "about", "approach", "faq", "contact"];
function choice(value: unknown, options: readonly string[]): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !options.includes(value)) throw new SiteGenerationContractError(); return value;
}
/** Fixed key order and defaults; business/ADN overrides and reviewedFields never become model preferences. */
export function normalizeSiteGenerationPreferences(value: unknown): SiteGenerationPreferences {
  if (!object(value)) throw new SiteGenerationContractError();
  let pages: string[] | null = null;
  if (value.pages !== undefined && value.pages !== null) {
    if (!Array.isArray(value.pages) || value.pages.length > PAGES.length || value.pages.some(v => typeof v !== "string" || !PAGES.includes(v)) || new Set(value.pages).size !== value.pages.length) throw new SiteGenerationContractError();
    pages = value.pages.length ? PAGES.filter(id => (value.pages as string[]).includes(id)) : null;
  }
  if (value.visualDirection !== undefined && value.visualDirection !== null && !plain(value.visualDirection)) throw new SiteGenerationContractError();
  return { goal: choice(value.goal, ["present_business", "generate_contacts", "request_quotes", "book_appointments", "sell_online"]),
    callToAction: choice(value.callToAction, ["contact", "request_quote", "call", "book"]), pages,
    language: choice(value.language, ["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh", "tr"]),
    tone: choice(value.tone, ["serious", "warm", "fun", "premium", "direct"]),
    visualDirection: typeof value.visualDirection === "string" && value.visualDirection.trim() ? value.visualDirection.trim() : null };
}
export function normalizeSiteRefinementMode(value: unknown): SiteRefinementMode | undefined {
  if (value === undefined || value === "auto") return undefined;
  if (value === "design" || value === "text" || value === "seo" || value === "footer_surface" || value === "news_surface" || value === "news_title") return value;
  throw new SiteGenerationContractError();
}
export function normalizeSiteBlockTarget(value: unknown): SiteBlockTarget | undefined {
  if (value === undefined) return undefined;
  if (!object(value) || Object.keys(value).length !== 3 || (typeof value.pageId !== "string" || !PAGES.includes(value.pageId)) || !Number.isInteger(value.sectionIndex)
    || Number(value.sectionIndex) < 0 || Number(value.sectionIndex) > 5 || (typeof value.part !== "string" || !["auto", "design", "text", "images"].includes(value.part))) throw new SiteGenerationContractError();
  return { pageId: value.pageId, sectionIndex: value.sectionIndex, part: value.part } as SiteBlockTarget;
}
/** Hash this exact UTF-8 string using SHA256 in browser and server. No source project is sent to a different account. */
export function canonicalSiteGenerationInput(input: SiteGenerationCanonicalInput): string {
  if (!["generate", "refine"].includes(input.operation) || !siteGenerationJournalUuid(input.accountId) || !siteGenerationJournalHash(input.dnaRevision) || !plain(input.instruction)
    || input.operation === "generate" && input.sourceProjectHash !== null || input.operation === "refine" && !siteGenerationJournalHash(input.sourceProjectHash)) throw new SiteGenerationContractError();
  const redesign = normalizeSiteProjectRedesign(input.redesign);
  if (redesign && (input.operation !== "refine" || input.blockTarget || input.refinementMode)) throw new SiteGenerationContractError();
  const blockTarget = normalizeSiteBlockTarget(input.blockTarget);
  if (blockTarget && (input.operation !== "refine" || normalizeSiteRefinementMode(input.refinementMode))) throw new SiteGenerationContractError();
  return JSON.stringify({ version: 1, operation: input.operation, accountId: input.accountId.toLowerCase(), dnaRevision: input.dnaRevision,
    preferences: normalizeSiteGenerationPreferences(input.preferences), instruction: input.instruction.trim(), sourceProjectHash: input.sourceProjectHash,
    ...(input.operation === "refine" && normalizeSiteRefinementMode(input.refinementMode) ? { refinementMode: normalizeSiteRefinementMode(input.refinementMode) } : {}), ...(blockTarget ? { blockTarget } : {}), ...(redesign ? { redesign } : {}) });
}
export function parseSiteGenerationRecoveryEnvelope(value: unknown): SiteGenerationRecoveryEnvelope {
  const keys = ["version", "operation", "draftKey", "prepareKey", "publicationKey", "expectedDraftVersion", "inputHash", "dnaRevision", "publicationExpectedVersion"];
  if (!object(value) || Object.keys(value).length !== keys.length || Object.keys(value).some(key => !keys.includes(key)) || value.version !== 1 || !["generate", "refine"].includes(String(value.operation))
    || !siteGenerationJournalUuid(value.draftKey) || !siteGenerationJournalUuid(value.prepareKey) || !siteGenerationJournalUuid(value.publicationKey) || value.expectedDraftVersion !== 0
    || !siteGenerationJournalHash(value.inputHash) || !siteGenerationJournalHash(value.dnaRevision) || value.publicationExpectedVersion !== null && !revision(value.publicationExpectedVersion)) throw new SiteGenerationContractError();
  return { version: 1, operation: value.operation as SiteGenerationOperation, draftKey: value.draftKey.toLowerCase(), prepareKey: value.prepareKey.toLowerCase(), publicationKey: value.publicationKey.toLowerCase(), expectedDraftVersion: 0,
    inputHash: value.inputHash, dnaRevision: value.dnaRevision, publicationExpectedVersion: value.publicationExpectedVersion as number | null };
}
