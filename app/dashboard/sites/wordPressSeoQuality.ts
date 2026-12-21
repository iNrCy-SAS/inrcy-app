import type { SiteWordPressSeoAudit } from "@/lib/sites/workspaceContracts";

export type WordPressSeoQuality = SiteWordPressSeoAudit["quality"];
export type WordPressSeoQualityLevel = WordPressSeoQuality["level"];
const levels: readonly WordPressSeoQualityLevel[] = ["good", "warning", "poor", "blocked", "unknown"];
const metric = (value: unknown) => value === null || typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;

/** Old caches carry a number only. Never infer a reassuring grade from that number. */
export function checkedWordPressSeoQuality(value: unknown): WordPressSeoQuality | null {
  if (!value || typeof value !== "object") return null;
  const quality = value as WordPressSeoQuality;
  if (quality.version !== 2 || !levels.includes(quality.level) || !metric(quality.score) || !metric(quality.technicalScore) || !metric(quality.contentScore)
    || ![quality.blockers, quality.known, quality.total].every(count => Number.isInteger(count) && count >= 0)
    || quality.known > quality.total || quality.blockers > quality.known) return null;
  // Model 2 separates indexing instructions from page quality. A legacy grade
  // that folds noindex into its score must not survive the model transition.
  if (quality.blockers > 0) return null;
  if (quality.level === "blocked" || quality.level !== "unknown" && quality.score === null) return null;
  if (quality.level === "good" && (quality.score! < 85 || (quality.technicalScore ?? 0) < 80 || (quality.contentScore ?? 0) < 75
    || !quality.total || quality.known / quality.total < 0.75)) return null;
  return { ...quality };
}

export function wordPressSeoQualityTone(level: WordPressSeoQualityLevel) {
  return level === "good" ? "good" : level === "warning" ? "improve" : level === "blocked" || level === "poor" ? "low" : "unknown";
}

export function wordPressSeoFindingCategory(code: string): "technical" | "content" | "information" {
  if (["SEO_CONTENT_COMPLETE", "SEO_EDITOR_SUPPORT", "SEO_INDEXABILITY"].includes(code)) return "information";
  return ["SEO_WORD_COUNT", "SEO_LINK_TEXT", "SEO_TOPIC_ALIGNMENT", "SEO_HEADING_RELEVANCE", "SEO_DESCRIPTION_ALIGNMENT", "SEO_TEXT_REPETITION", "SEO_PARAGRAPH_DUPLICATION", "SEO_INTERNAL_LINKS"].includes(code) ? "content" : "technical";
}

/** Only verified, writable checks are eligible for automatic optimization. */
export function automaticWordPressSeoActions(audit: SiteWordPressSeoAudit, rankMath: boolean) {
  return audit.findings.filter(f => (f.status === "fail" || f.status === "warning") && f.action?.kind === "ai"
    && f.action.instruction && f.action.automatic !== false && !(rankMath && (f.code === "SEO_TITLE" || f.code === "SEO_DESCRIPTION")))
    .sort((a,b) => b.weight - a.weight);
}

export function primaryWordPressSeoAction(audit: SiteWordPressSeoAudit, rankMath: boolean) {
  return automaticWordPressSeoActions(audit, rankMath)[0];
}
