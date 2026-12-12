import type { SiteGeneratedPageId, SiteRefinementMode } from "./generationContracts";
import { planSitePagesForIds } from "./sitePagePlanning";

export const SITE_PIPELINE_MODELS = {
  direction: "anthropic/claude-opus-5.5",
  writing: "anthropic/claude-opus-5.5",
  seo: "openai/gpt-6.1-sol",
} as const;
export type SitePipelineStage = keyof typeof SITE_PIPELINE_MODELS;
export type SitePipelineScope = "fresh" | "design" | "text" | "seo" | "mixed";
export type SitePipelinePlan = { version: 1; scope: SitePipelineScope; pageIds: SiteGeneratedPageId[];
  stages: { stage: SitePipelineStage; model: string; maxOutputTokens: number; timeoutMs: number }[] };
export type SitePipelineIdentity = { accountId: string; actorId: string; journalId: string; attempt: number; workerId: string; fence: number; inputHash: string };
export type SitePipelineEnvelope = {
  run: { planHash: string; startedAt: string; deadlineAt: string; calls: number; reservedOutputTokens: number; repairUsed: boolean };
  stage: null | { stage: SitePipelineStage; generation: number; state: "started" | "completed" | "invalid" | "unknown";
    contextHash: string; requestHash: string; model: string; outputSerialized: string | null; outputHash: string | null };
  dispatchAllowed: boolean;
};
const stages: SitePipelineStage[] = ["direction", "writing", "seo"];
// Object-only continuations can share the previous verb: "keep the palette, all pages and the copy".
// A new predicate such as "the text needs rewriting" must still be classified.
const listDeterminer = "tous|tout|toutes?|all|of|le|la|les|a|au|aux|mon|ma|mes|nos|notre|the|this|these|my|our|your|existing|original|current|white|trois|quatre|cinq|six|sept|huit|three|four|five|seven|eight|\\d+";
const listObject = "fond|background|palette|logo|coordonnees|photos?|pages?|textes?|text|copy|wording|contenus?|content|seo|referencement|balises?|meta(?:donnees|data)?|descriptions?|titres?|titles?|headings?|colou?rs?|couleurs?|typographie|typography|polices?|fonts?|layout|design|mise en page";
const listQualifier = "blanc|white|actuels?|actuelles?|existants?|existantes?|existing|current|original|unchanged|alone|intacte?s?|tels?|quels?|as|is|issues?|de|du|des|mon|ma|mes|from|my|the|logo|seo|pages?|titles?|descriptions?";
const objectPhrase = "(?:(?:" + listDeterminer + ")\\s+)*(?:l')?(?:" + listObject + ")\\b(?:\\s+(?:" + listQualifier + ")\\b)*";
const retainedObject = new RegExp("^" + objectPhrase + "$", "u");
const retainVerb = "(?:gard|conserv|preserv)(?:e|er|ez|ant)|keep(?:ing)?|retain(?:ing)?|preserving|leave";
const negated = /\b(?:ne\s+|n').{0,35}\b(?:pas|jamais)\b|\b(?:do not|don't|without|sans(?![- ](?:serifs?|empattements?)\b))\b/u;
const retainedInstruction = new RegExp("\\b(?:" + retainVerb + ")\\s+(?:exactement\\s+)?" + objectPhrase, "gu");
const explicitListIntro = new RegExp("\\b(" + retainVerb + ")\\s+(?:les elements suivants|the following(?: items| elements)?)\\s*:\\s*", "gu");
const wordOperand = "(?:«[^»]+»|“[^”]+”|\"[^\"]+\"|'[^']+'|[\\p{L}\\p{N}-]+)";
const wordEdit = new RegExp("\\b(?:remplac|chang)(?:e|er|ez)\\s+le\\s+(?:mot|terme)\\s+" + wordOperand + "(?:\\s+(?:par|en)\\s+" + wordOperand + ")?", "gu");
/** The same bounded local analysis governs auto routing and explicit-mode conflicts.
 * Appearance phrases consume their text/title nouns before editorial detection. */
function analyzeSiteRefinementInstruction(instruction: string) {
  const normalized = instruction.normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("’", "'").toLowerCase();
  const positive = normalized.replace(wordEdit, " reecris ").replace(explicitListIntro, "$1 ").split(/[:;.!?\n]|\b(?:mais|but|puis|then|seulement|only)\b/u).map(sentence => {
    let preserving = false;
    return sentence.split(/,|\b(?:et|and|ni|nor|ou|or)\b|\b(?:(?:tout\s+)?en\s+(?=\w+ant\b)|(?:while|by)\s+(?=\w+ing\b))/u).map(part => {
      const clause = part.trim();
      if (!clause) return "";
      if (preserving && retainedObject.test(clause)) return "";
      const negative = clause.match(negated);
      preserving = Boolean(negative);
      const active = negative ? clause.slice(0, negative.index) : clause;
      // Remove only the protected object; an active request can follow it in the same clause.
      return active.replace(retainedInstruction, (match: string, offset: number) => {
        preserving = Boolean(negative) || offset + match.length === clause.length;
        return " ";
      });
    }).join(" ");
  }).join(" ");
  const appearance = positive
    .replace(/\b(?:couleurs?|colou?rs?|teintes?|typographie|typography|police|fonts?|taille|size|epaisseur|graisse|weight|alignement|alignment|espacement|spacing|style)\s+(?:(?:du|de|des|la|le|l'|pour|sur|au|aux|of|the|for)\s+)*(?:textes?|text|titres?|headings?|titles?|paragraphes?|paragraphs?|lettres|copy)\b/gu, " apparencedesign ")
    .replace(/\b(?:text|headings?|titles?|paragraphs?|copy)\s+(?:colou?rs?|typography|fonts?|size|weight|alignment|spacing|style)\b/gu, " apparencedesign ")
    .replace(/\b(?:textes?|titres?)\s+(?:en\s+)?(?:noirs?|blancs?|rouges?|bleus?|verts?|gras|italique|grand|petit)\b|\b(?:black|white|bold|italic|large|small)\s+(?:text|headings?|titles?)\b/gu, " apparencedesign ");
  const design = /\b(apparencedesign|design|layout|font|fonts|colour|colours|color|colors|couleur|couleurs|palette|charte|visuel|visuelle|typographie|typography|police|mise en page|composition|recompose|recomposer|reorganise|reorganiser|section|sections|faq|ajoute|ajouter|supprime|supprimer)\b/u.test(appearance)
    || /\b(?:en carrousel|(?:avec|cree|utilise|applique) (?:un|des) (?:carrousels?|aplats?))\b/u.test(appearance);
  const seo = /\b(seo|referencement|meta|metadescription|metadonnees|metadata|moteurs de recherche|search)\b/u.test(appearance);
  const writing = /\b(text|rewrite|rewriting|rephrase|rephrasing|rewording|copy|copywriting|grammar|texte|textes|redige|rediger|redigeant|reecris|reecrire|reecrivant|reformule|reformuler|reformulant|orthographe|phrase|phrases|ton|contenu|contenus|faq|ajoute|ajouter|supprime|supprimer)\b/u.test(appearance)
    || !seo && /\b(description|titre|titres)\b/u.test(appearance) || /\b(reorganise|reorganiser|recompose|recomposer)\b/u.test(appearance);
  const structural = /\b(ajoute|ajouter|supprime|supprimer|retire|reorganise|reorganiser|recompose|recomposer)\b.{0,80}\b(section|sections|page|pages|faq|composition)\b/u.test(appearance);
  return { design, writing, seo, structural };
}
/** Local intent classification never spends a model call and never accepts a model ID from a client. */
export function resolveSiteRefinementStages(instruction: string, mode: SiteRefinementMode = "auto"): { scope: SitePipelineScope; stages: SitePipelineStage[]; recompose: boolean } {
  if (mode === "design") return { scope: "design", stages: ["direction"], recompose: false };
  if (mode === "text") return { scope: "text", stages: ["writing"], recompose: false };
  if (mode === "seo") return { scope: "seo", stages: ["seo"], recompose: false };
  const { design, writing, seo } = analyzeSiteRefinementInstruction(instruction);
  const picked = stages.filter(stage => stage === "direction" ? design : stage === "writing" ? writing : seo);
  if (!picked.length) return { scope: "mixed", stages: [...stages], recompose: true };
  const scope = picked.length === 1 ? ({ direction: "design", writing: "text", seo: "seo" } as const)[picked[0]] : "mixed";
  return { scope, stages: picked, recompose: design && writing };
}
export function siteRefinementModeConflicts(instruction: string, mode: SiteRefinementMode = "auto"): boolean {
  if (mode === "auto") return false;
  const { design, writing, seo, structural } = analyzeSiteRefinementInstruction(instruction);
  return structural || (mode === "design" ? writing || seo : mode === "text" ? design || seo : design || writing);
}
/** Same models for every count. Only the work volume grows; the one repair shares these ceilings. */
export function sitePipelinePlan(pageIds: readonly SiteGeneratedPageId[], scope: SitePipelineScope, selected: readonly SitePipelineStage[] = scope === "design" ? ["direction"] : scope === "text" ? ["writing"] : scope === "seo" ? ["seo"] : stages): SitePipelinePlan {
  if (!planSitePagesForIds(pageIds) || !selected.length
    || selected.some((stage, index) => !stages.includes(stage) || index && stages.indexOf(stage) <= stages.indexOf(selected[index - 1]))) throw new Error("SITE_INVALID_REQUEST");
  if (scope === "fresh" && selected.length !== 3 || scope === "mixed" && selected.length < 2
    || scope === "design" && (selected.length !== 1 || selected[0] !== "direction") || scope === "text" && (selected.length !== 1 || selected[0] !== "writing")
    || scope === "seo" && (selected.length !== 1 || selected[0] !== "seo")) throw new Error("SITE_INVALID_REQUEST");
  const tokens = [[4000, 10000, 3000], [4500, 12000, 3500], [5000, 14000, 4000], [5500, 16000, 4500], [6000, 17000, 5000], [6500, 18000, 5500]][pageIds.length - 3];
  return { version: 1, scope, pageIds: [...pageIds], stages: selected.map(stage => ({ stage, model: SITE_PIPELINE_MODELS[stage], maxOutputTokens: tokens[stages.indexOf(stage)], timeoutMs: stage === "direction" ? 90000 : stage === "writing" ? 100000 : 40000 })) };
}
