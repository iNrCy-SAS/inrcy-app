import type { SiteGeneratedPageId, SiteRefinementMode } from "./generationContracts";
import { planSitePagesForIds } from "./sitePagePlanning";

export const SITE_PIPELINE_MODELS = {
  direction: "anthropic/claude-opus-5.5",
  writing: "anthropic/claude-opus-5.5",
  seo: "openai/gpt-6.1-sol",
} as const;
export type SitePipelineStage = keyof typeof SITE_PIPELINE_MODELS;
export type SitePipelineCheckpoint = SitePipelineStage | `write_${SiteGeneratedPageId}`;
export type SitePipelineScope = "fresh" | "design" | "text" | "seo" | "mixed";
export type SiteCopyEdition = "legacy" | "concise-v2" | "light-v3" | "brief-v4";
export type SitePipelinePlan = { version: 1 | 2; scope: SitePipelineScope; pageIds: SiteGeneratedPageId[]; copyEdition?: Exclude<SiteCopyEdition, "legacy">;
  stages: { stage: SitePipelineCheckpoint; model: string; maxOutputTokens: number; timeoutMs: number }[] };
export type SitePipelineIdentity = { accountId: string; actorId: string; journalId: string; attempt: number; workerId: string; fence: number; inputHash: string };
export type SitePipelineEnvelope = {
  run: { planHash: string; startedAt: string; deadlineAt: string; calls: number; reservedOutputTokens: number; repairUsed: boolean };
  stage: null | { stage: SitePipelineCheckpoint; generation: number; state: "started" | "completed" | "invalid" | "unknown";
    contextHash: string; requestHash: string; model: string; outputSerialized: string | null; outputHash: string | null };
  dispatchAllowed: boolean;
};
const stages: SitePipelineStage[] = ["direction", "writing", "seo"];
// Object-only continuations can share the previous verb: "keep the palette, all pages and the copy".
// A new predicate such as "the text needs rewriting" must still be classified.
// Header nouns alone carry no design intent; only active colour requests do.
const headerObject = "headers?|en[- ]?tetes?|bandeaux?";
const headerColour = "bleu(?:e)?s?|blanc(?:he)?s?|rouges?|vert(?:e)?s?|noir(?:e)?s?|oranges?|jaunes?|roses?|violet(?:te)?s?|gris(?:e)?s?|beiges?|marrons?|turquoises?|#[a-f0-9]{6}";
const headerTarget = "(?:l')?(?:" + headerObject + ")(?:\\s+(?:principal|du site|d'accueil))?";
// A coloured header can identify the object of an editorial edit. Text colour requires explicit "en".
const headerColourTarget = "(?:(?<surface>" + headerTarget + "\\s+(?:en\\s+)?(?:" + headerColour + "))|(?<text>(?:textes?|text)\\s+(?:du|de)\\s+" + headerTarget + "\\s+en\\s+(?:" + headerColour + ")))";
const activeHeaderColour = new RegExp("\\b(?:fais|faites|faire|cree|creez|creer|mets|mettez|mettre|rends|rendez|rendre|passe|passez|passer|change|changez|changer|modifie|modifiez|modifier|colore|colorez|colorer|veux|voudrais|souhaite)[- ]+(?:(?:moi|nous)\\s+)?(?:(?:un|une|le|la|les|ce|cette|mon|ma|notre)\\s+)?" + headerColourTarget + "\\b", "gu");
const shortHeaderColour = new RegExp("^\\s*(?:(?:un|une|le|la|mon|ma|notre)\\s+)?" + headerColourTarget + "\\s*$", "u");
const listDeterminer = "tous|tout|toutes?|all|of|le|la|les|a|au|aux|mon|ma|mes|nos|notre|the|this|these|my|our|your|existing|original|current|white|trois|quatre|cinq|six|sept|huit|three|four|five|seven|eight|\\d+";
const listObject = headerObject + "|fond|background|palette|logo|coordonnees|photos?|pages?|textes?|text|copy|wording|contenus?|content|seo|referencement|balises?|meta(?:donnees|data)?|descriptions?|titres?|titles?|headings?|colou?rs?|couleurs?|typographie|typography|polices?|fonts?|layout|design|mise en page";
const listQualifier = headerColour + "|blanc|white|actuels?|actuelles?|existants?|existantes?|existing|current|original|unchanged|alone|intacte?s?|tels?|quels?|as|is|issues?|de|du|des|mon|ma|mes|from|my|the|logo|seo|pages?|titles?|descriptions?";
const objectPhrase = "(?:(?:" + listDeterminer + ")\\s+)*(?:l')?(?:" + listObject + ")\\b(?:\\s+(?:" + listQualifier + ")\\b)*";
const retainedObject = new RegExp("^" + objectPhrase + "$", "u");
const retainVerb = "(?:gard|conserv|preserv)(?:e|er|ez|ant)|keep(?:ing)?|retain(?:ing)?|preserving|leave";
const negated = /\b(?:ne\s+|n').{0,35}\b(?:pas|jamais)\b|\b(?:do not|don't|without|sans(?![- ](?:serifs?|empattements?)\b))\b/u;
const retainedInstruction = new RegExp("\\b(?:" + retainVerb + ")\\s+(?:exactement\\s+)?" + objectPhrase, "gu");
const explicitListIntro = new RegExp("\\b(" + retainVerb + ")\\s+(?:les elements suivants|the following(?: items| elements)?)\\s*:\\s*", "gu");
const wordOperand = "(?:«[^»]+»|“[^”]+”|\"[^\"]+\"|'[^']+'|[\\p{L}\\p{N}-]+)";
const wordEdit = new RegExp("\\b(?:remplac|chang)(?:e|er|ez)\\s+le\\s+(?:mot|terme)\\s+" + wordOperand + "(?:\\s+(?:par|en)\\s+" + wordOperand + ")?", "gu");
const quotedHeaderSegments = /«[^»]*»|“[^”]*”|"[^"]*"|(?<![\p{L}\p{N}])'(?:[^']|'(?=\p{L}))*?'(?![\p{L}\p{N}])/gu;
const quotedHeaderObject = new RegExp("\\b(?:" + headerObject + ")\\b", "gu");
/** The same bounded local analysis governs auto routing and explicit-mode conflicts.
 * Appearance phrases consume their text/title nouns before editorial detection. */
function analyzeSiteRefinementInstruction(instruction: string, signedSystem = false) {
  const normalized = instruction.normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("’", "'").toLowerCase().replaceAll("ı", "i");
  // Hide only header nouns inside citations while the new header-colour cues run.
  // Restoring them before the historical classifiers preserves their existing handling of quoted copy.
  const quotedNames: string[] = [];
  let quotedPrefix = "quotedheaderliteral";
  while (normalized.includes(quotedPrefix)) quotedPrefix += "q";
  const headerMarker = quotedPrefix + "surface", headerTextMarker = quotedPrefix + "text";
  const colourMarker = (_match: string, surface: string | undefined) => " " + (surface ? headerMarker : headerTextMarker) + " ";
  const headerSafe = normalized.replace(wordEdit, " reecris ").replace(quotedHeaderSegments, quote => quote.replace(quotedHeaderObject, name => quotedPrefix + (quotedNames.push(name) - 1) + "q"));
  const positive = headerSafe.replace(explicitListIntro, "$1 ").split(/[:;.!?\n]|\b(?:mais|but|puis|then|seulement|only)\b/u).map(sentence => {
    let preserving = false;
    return sentence.split(/,|\b(?:et|and|ni|nor|ou|or)\b|\b(?:(?:tout\s+)?en\s+(?=\w+ant\b)|(?:while|by)\s+(?=\w+ing\b))/u).map(part => {
      const clause = part.trim();
      if (!clause) return "";
      if (preserving && retainedObject.test(clause)) return "";
      const negative = clause.match(negated);
      preserving = Boolean(negative);
      const active = negative ? clause.slice(0, negative.index) : clause;
      // Remove only the protected object; an active request can follow it in the same clause.
      const request = active.replace(retainedInstruction, (match: string, offset: number) => {
        preserving = Boolean(negative) || offset + match.length === clause.length;
        return " ";
      });
      // A short colour fragment must fill its own clause, never an editorial reference.
      if (/^(?:lutfen )?(?:sitenin )?(?:ust ?bilgi(?:yi|nin)?|header(?:i|in)?)(?: arka plan(?:i|ini)?)?(?: rengini)? (?:mavi|yesil|kirmizi|siyah|beyaz|mor|sari|turuncu|lacivert|pembe|gri|turkuaz|bordo|#[a-f0-9]{6})(?: yap| olarak (?:degistir|ayarla))?$/u.test(request.trim())) return headerMarker;
      return request.replace(activeHeaderColour, colourMarker).replace(shortHeaderColour, colourMarker);
    }).join(" ");
  }).join(" ");
  const appearance = positive
    .replace(/\b(?:metni(?:n|ni)?|metin|basligi(?:n|ni)?|baslik|paragrafi?|dugmeyi|butonu)\s+(?=(?:renk|rengini|boyutunu|mavi|yesil|kirmizi|siyah|beyaz|mor|sari|turuncu|lacivert|pembe|gri|turkuaz|bordo|ortala|ortaya|merkeze|saga|sola|hizala|buyut|kucult)\b|#[a-f0-9]{6}\b)/gu, " apparencedesign ")
    .replaceAll(headerMarker, " apparencedesign ").replaceAll(headerTextMarker, " apparencedesign ")
    .replace(new RegExp(quotedPrefix + "(\\d+)q", "gu"), (match, index: string) => quotedNames[Number(index)] ?? match)
    .replace(/\b(?:couleurs?|colou?rs?|teintes?|typographie|typography|police|fonts?|taille|size|epaisseur|graisse|weight|alignement|alignment|espacement|spacing|style)\s+(?:(?:du|de|des|la|le|l'|pour|sur|au|aux|of|the|for)\s+)*(?:textes?|text|titres?|headings?|titles?|paragraphes?|paragraphs?|lettres|copy)\b/gu, " apparencedesign ")
    .replace(/\b(?:text|headings?|titles?|paragraphs?|copy)\s+(?:colou?rs?|typography|fonts?|size|weight|alignment|spacing|style)\b/gu, " apparencedesign ")
    .replace(/\b(?:textes?|titres?)\s+(?:en\s+)?(?:noirs?|blancs?|rouges?|bleus?|verts?|gras|italique|grand|petit)\b|\b(?:black|white|bold|italic|large|small)\s+(?:text|headings?|titles?)\b/gu, " apparencedesign ");
  const shellArrangement = signedSystem && /\b(?:agencement|disposition|arrangement|alignement|alignment)\b.{0,42}\b(?:header|en[- ]?tete|couverture|cover|hero|masthead)\b|\b(?:header|cover|hero|masthead)\b.{0,32}\b(?:arrangement|layout|alignment)\b/u.test(appearance.replace(quotedHeaderSegments, " "));
  const design = shellArrangement || /\b(apparencedesign|tasarimi?|yerlesim|arka plan(?:i|ini)?|renk(?:ler(?:i)?)?|rengini|ortala|hizala|buyut|kucult|yazi tipi|mavi|yesil|kirmizi|siyah|beyaz|mor|sari|turuncu|lacivert|pembe|gri|turkuaz|bordo|design|layout|font|fonts|colour|colours|color|colors|couleur|couleurs|palette|charte|visuel|visuelle|typographie|typography|police|mise en page|composition|recompose|recomposer|reorganise|reorganiser|section|sections|faq|ajoute|ajouter|supprime|supprimer)\b/u.test(appearance)
    || /\b(?:en carrousel|(?:avec|cree|utilise|applique) (?:un|des) (?:carrousels?|aplats?))\b/u.test(appearance);
  const seo = /\b(seo|referencement|meta|metadescription|metadonnees|metadata|moteurs de recherche|search|arama motoru|arama motorlari)\b/u.test(appearance);
  const writing = /\b(metin|metni(?:ni)?|paragrafi?|kisalt|yeniden yaz|sadelestir|icerik|icerigi|text|rewrite|rewriting|rephrase|rephrasing|rewording|copy|copywriting|grammar|texte|textes|redige|rediger|redigeant|reecris|reecrire|reecrivant|reformule|reformuler|reformulant|orthographe|phrase|phrases|ton|contenu|contenus|faq|ajoute|ajouter|supprime|supprimer)\b/u.test(appearance)
    || !seo && /\b(description|titre|titres|aciklama(?:yi|sini)?|baslik|basligi(?:ni)?)\b/u.test(appearance) || /\b(reorganise|reorganiser|recompose|recomposer)\b/u.test(appearance);
  const structural = /\b(ajoute|ajouter|supprime|supprimer|retire|reorganise|reorganiser|recompose|recomposer)\b.{0,80}\b(section|sections|page|pages|faq|composition)\b/u.test(appearance);
  // Narrow target: do not infer missing intent or accept a second active instruction.
  const headerRemainder = positive.replaceAll(headerMarker, " ")
    .replace(/\b(?:s'il (?:te|vous) plait|peux[- ]tu|pouvez[- ]vous|tu peux|vous pouvez|stp|svp|please|merci|je|me)\b/gu, " ").trim();
  const headerOnly = positive.includes(headerMarker) && !writing && !seo && !structural && !headerRemainder;
  return { design, writing, seo, structural, headerOnly };
}
/** An exclusive colour request for the header surface, never its text or a global palette edit. */
export function resolveSiteRefinementTarget(instruction: string): { target: "header-color" } | null {
  return analyzeSiteRefinementInstruction(instruction).headerOnly ? { target: "header-color" } : null;
}
/** Local intent classification never spends a model call and never accepts a model ID from a client. */
export function resolveSiteRefinementStages(instruction: string, mode: SiteRefinementMode = "auto", signedSystem = false): { scope: SitePipelineScope; stages: SitePipelineStage[]; recompose: boolean } {
  if (mode === "design") return { scope: "design", stages: ["direction"], recompose: false };
  if (mode === "text") return { scope: "text", stages: ["writing"], recompose: false };
  if (mode === "seo") return { scope: "seo", stages: ["seo"], recompose: false };
  const { design, writing, seo } = analyzeSiteRefinementInstruction(instruction, signedSystem);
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
export function sitePipelinePlan(pageIds: readonly SiteGeneratedPageId[], scope: SitePipelineScope, selected: readonly SitePipelineStage[] = scope === "design" ? ["direction"] : scope === "text" ? ["writing"] : scope === "seo" ? ["seo"] : stages, programSeo = false): SitePipelinePlan {
  if (!planSitePagesForIds(pageIds) || !selected.length
    || selected.some((stage, index) => !stages.includes(stage) || index && stages.indexOf(stage) <= stages.indexOf(selected[index - 1]))) throw new Error("SITE_INVALID_REQUEST");
  if (scope === "fresh" && selected.length !== 3 || scope === "mixed" && selected.length < 2
    || scope === "design" && (selected.length !== 1 || selected[0] !== "direction") || scope === "text" && (selected.length !== 1 || selected[0] !== "writing")
    || scope === "seo" && (selected.length !== 1 || selected[0] !== "seo")) throw new Error("SITE_INVALID_REQUEST");
  const tokens = [[4000, 10000, 3000], [4500, 12000, 3500], [5000, 14000, 4000], [5500, 16000, 4500], [6000, 17000, 5000], [6500, 18000, 5500]][pageIds.length - 3];
  return { version: 1, scope, pageIds: [...pageIds], stages: selected.map(stage => ({ stage, model: scope === "fresh" && programSeo && stage === "seo" ? "openai/gpt-6.2-sol" : SITE_PIPELINE_MODELS[stage], maxOutputTokens: tokens[stages.indexOf(stage)], timeoutMs: stage === "direction" ? 90000 : stage === "writing" ? 100000 : 40000 })) };
}
export const isSiteEditorialPillar = (id: SiteGeneratedPageId) => ["home", "services", "service2", "service3", "approach"].includes(id);

/** Separate paid/checkpointed writers make the full brief feasible without increasing any one model's output ceiling. */
export function siteLongFormPlan(previous: SitePipelinePlan, copyEdition?: SitePipelinePlan["copyEdition"]): SitePipelinePlan {
  if (previous.version !== 1 || previous.scope !== "fresh" || ![4, 6, 8].includes(previous.pageIds.length)
    || previous.stages.map(step => step.stage).join(",") !== "direction,writing,seo") throw new Error("SITE_INVALID_REQUEST");
  return { ...previous, version: 2, stages: [previous.stages[0], ...previous.pageIds.map(id => ({
    stage: `write_${id}` as const, model: SITE_PIPELINE_MODELS.writing,
    maxOutputTokens: isSiteEditorialPillar(id) ? 9000 : 6000, timeoutMs: isSiteEditorialPillar(id) ? 105000 : 90000,
  })), previous.stages[2]], ...(copyEdition ? { copyEdition } : {}) };
}

/** Reconstruct only the exact old plans this edition supersedes, even if no stage was started. */
export function sitePipelineCandidates(plan: SitePipelinePlan, historical?: SitePipelinePlan): SitePipelinePlan[] {
  const candidates = [plan];
  if (plan.version !== 2) return candidates;
  if (plan.copyEdition === "brief-v4") candidates.push({ ...plan, copyEdition: "light-v3" });
  if (plan.copyEdition === "brief-v4" || plan.copyEdition === "light-v3") candidates.push({ ...plan, copyEdition: "concise-v2" });
  if (plan.copyEdition) {
    const previous = {...plan};
    delete previous.copyEdition;
    candidates.push(previous);
  }
  if (historical?.version === 1) candidates.push(historical);
  return candidates;
}
