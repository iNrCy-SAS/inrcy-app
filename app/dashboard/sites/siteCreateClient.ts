import type { SiteBlockTarget, SiteGeneratedProject, SiteGenerationResult, SiteRefinementMode } from "@/lib/sites/generationContracts";
import type { SiteProjectRedesign } from "@/lib/sites/siteGenerationJournalContracts";
import type { SiteCreationProjectAnswers } from "@/lib/sites/step4Contracts";
import { isLegacyFileSite } from "@/lib/sites/siteLegacyFileProject";
import { parseGeneratedSite, parseSiteGenerationResult } from "@/lib/sites/generatedProject";
import { pageImageDescriptions } from "@/lib/sites/generatedSeoCorrections";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";
import type { SitePreflightDraft } from "@/lib/sites/preflightDraftContracts";
import { requestRecoverableSiteGeneration, type SiteGenerationRequestJournal } from "./siteGenerationRecoveryClient";

export type SiteGenerationRecoveryOptions = { intent: SiteLaunchIntent; previous?: SiteGenerationRequestJournal | null;
  persist: (journal: SiteGenerationRequestJournal | null) => void | Promise<void>; onWaiting?: () => void };
export type SiteRecoverableGenerationResult = SiteGenerationResult & { recoveryDraft?: SitePreflightDraft; generationJournal?: SiteGenerationRequestJournal };

function checkedInstructions(value: string | undefined, required = false): string {
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > 1200 || required && !value.trim()) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  return value.trim();
}
export async function generatePreview({ accountId, dnaRevision, answers, instructions, signal, recovery }: {
  accountId: string; dnaRevision: string; answers: SiteCreationProjectAnswers; instructions?: string; signal: AbortSignal; recovery?: SiteGenerationRecoveryOptions;
}): Promise<SiteRecoverableGenerationResult> {
  const prompt = checkedInstructions(instructions);
  if (recovery) {
    const saved = await requestRecoverableSiteGeneration({ accountId, dnaRevision, preferences: answers, instruction: prompt, signal, operation: "generate", ...recovery });
    return { ...saved.result, recoveryDraft: saved.draft, generationJournal: saved.journal };
  }
  const value = await requestSiteJson<unknown>("/api/sites/generate", accountId, signal, "POST", { dnaRevision, answers, ...(prompt ? { instructions: prompt } : {}) });
  signal.throwIfAborted(); const parsed = parseSiteGenerationResult(value, accountId);
  if (!parsed) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE"); return parsed;
}
function validRefinementMedia(current: SiteGeneratedProject, next: SiteGeneratedProject, instruction: string, mode?: SiteRefinementMode) {
  if (next.id !== current.id || JSON.stringify(next.video) !== JSON.stringify(current.video)) return false;
  const page = mode === "seo" && current.pages.find(item => instruction.startsWith(`[GENERATED_SEO:${item.id}:imageAlt] `));
  if (!page) return JSON.stringify(next.visuals) === JSON.stringify(current.visuals);
  if (!next.visuals || !current.visuals) return false;
  // Restore only the approved page's descriptions. Every other property must be identical.
  const originals = new Map(pageImageDescriptions(current, page.id));
  const restored = structuredClone(next);
  const {hero, logo, gallery} = restored.visuals!;
  for (const image of [hero, logo, ...gallery]) {
    if (image && originals.has(image.id)) image.alt = originals.get(image.id)!;
  }
  return JSON.stringify(restored) === JSON.stringify(current);
}
export async function refinePreview({ accountId, dnaRevision, answers, project, instructions, refinementMode, blockTarget, redesign, signal, recovery, publishedFileProjectId }: {
  accountId: string; dnaRevision: string; answers: SiteCreationProjectAnswers; project: SiteGeneratedProject; instructions: string; refinementMode?: SiteRefinementMode; blockTarget?: SiteBlockTarget; redesign?: SiteProjectRedesign; signal: AbortSignal; recovery?: SiteGenerationRecoveryOptions; publishedFileProjectId?:string;
}): Promise<SiteRecoverableGenerationResult> {
  if (refinementMode !== undefined && !["auto", "design", "text", "seo", "footer_surface", "news_surface", "news_title"].includes(refinementMode)) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  const mode = { ...(redesign ? { redesign } : {}), ...(refinementMode && refinementMode !== "auto" ? { refinementMode } : {}), ...(blockTarget ? { blockTarget } : {}) };
  const current = parseGeneratedSite(project); if (!current) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  if (isLegacyFileSite(current) && current.id!==publishedFileProjectId) throw new SiteConnectionRequestError("SITE_IMPORT_REFINEMENT_UNAVAILABLE");
  const instruction = checkedInstructions(instructions, true);
  if (recovery) {
    const saved = await requestRecoverableSiteGeneration({ accountId, dnaRevision, preferences: answers, instruction, project: current, ...mode, signal, operation: "refine", ...recovery });
    if (!validRefinementMedia(current, saved.result.project, instruction, refinementMode)) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
    return { ...saved.result, recoveryDraft: saved.draft, generationJournal: saved.journal };
  }
  const value = await requestSiteJson<unknown>("/api/sites/refine", accountId, signal, "POST", { dnaRevision, answers, project: current, instruction, ...mode });
  signal.throwIfAborted(); const parsed = parseSiteGenerationResult(value, accountId);
  if (!parsed || !validRefinementMedia(current, parsed.project, instruction, refinementMode)) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return parsed;
}

export type SiteLaunchIntent = {
  version: 1; accountId: string; prepareKey: string; publicationKey?: string; publicationExpectedVersion?:number|null;
  preparation?: { requestId: string | null; hash: string; project: SiteGeneratedProject } | null;
  publication: { key: string; hash: string; expectedVersion: number; project: SiteGeneratedProject | null; id: string | null; status: "prepared" | "submitting" | "applied" | "needs_attention" } | null;
};
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
export function createSiteLaunchIntent(accountId: string): SiteLaunchIntent {
  const key = crypto.randomUUID();
  return { version: 1, accountId, prepareKey:key, publicationKey:key,publicationExpectedVersion:null, preparation: null, publication: null };
}
export function parseSiteLaunchIntent(value: unknown, accountId: string): SiteLaunchIntent | null {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as SiteLaunchIntent : null;
  if (!source || source.version !== 1 || source.accountId !== accountId || !uuid(source.prepareKey) || source.publicationKey !== undefined && !uuid(source.publicationKey)) return null;
  const p = source.publication;
  const publicationExpectedVersion=source.publicationExpectedVersion??p?.expectedVersion??null;
  if(publicationExpectedVersion!==null&&(!Number.isSafeInteger(publicationExpectedVersion)||publicationExpectedVersion<0||publicationExpectedVersion>=2147483647))return null;
  const preparation = source.preparation ?? null;
  if (preparation && (!hash(preparation.hash) || preparation.requestId !== null && !uuid(preparation.requestId) || !parseGeneratedSite(preparation.project))) return null;
  if (p !== null && (!p || !uuid(p.key) || !hash(p.hash) || !Number.isSafeInteger(p.expectedVersion) || p.expectedVersion < 0 || p.expectedVersion >= 2147483647
    || p.id !== null && !uuid(p.id) || !["prepared", "submitting", "applied", "needs_attention"].includes(p.status) || p.project !== null && !parseGeneratedSite(p.project))) return null;
  return { version: 1, accountId, prepareKey: source.prepareKey, publicationKey:source.publicationKey ?? source.prepareKey,publicationExpectedVersion, preparation: preparation ? { requestId: preparation.requestId, hash: preparation.hash, project: parseGeneratedSite(preparation.project)! } : null, publication: p ? { key: p.key, hash: p.hash, expectedVersion: p.expectedVersion,
    id: p.id, status: p.status, project: p.project ? parseGeneratedSite(p.project) : null } : null };
}
/** Common preview/generation keys are separate from accepted historical WP work. */
export function sitePreviewIntent(value: unknown, accountId: string): SiteLaunchIntent {
  const intent = parseSiteLaunchIntent(value, accountId);
  return intent && !intent.publication && !intent.preparation?.requestId ? intent : createSiteLaunchIntent(accountId);
}
