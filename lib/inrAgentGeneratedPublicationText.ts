import { graphemeSegments } from "unicode-segmenter/grapheme";
import { BOOSTER_CHANNEL_TITLE_MAX_LENGTH, limitBoosterGeneratedContent, limitBoosterGeneratedTitle } from "./boosterChannelRules.ts";
import { buildBoosterXPostText, type BoosterCtaContext, type BoosterPostLike } from "./boosterCta.ts";
import { buildPinterestPublicationText, PinterestTextValidationError } from "./pinterestTextRules.ts";
import { textWordSegments } from "./textSegmentation.ts";
import { getXPostTextMetrics } from "./xChannel.ts";

type Channel = "x" | "pinterest";

// The general length helper can fall back to a UTF-16 boundary in scripts
// without spaces. Move it back to a complete word or emoji cluster.
function completePrefix(text: string, prefix: string) {
  if (!prefix || prefix.length >= text.length) return prefix;
  const segments = typeof Intl.Segmenter === "function" ? textWordSegments(text) : graphemeSegments(text);
  for (const { index, segment } of segments) {
    if (index >= prefix.length) break;
    if (index + segment.length > prefix.length) return prefix.slice(0, index).trimEnd();
  }
  return prefix;
}

function fitBody(channel: Channel, text: string, budget?: number) {
  return completePrefix(text, limitBoosterGeneratedContent(channel, text, budget));
}

function requireIntactLinks(original: string, fitted: string) {
  const links = original.match(/(?:https?:\/\/|www\.)[^\s<>]+/giu) || [];
  if (links.some(link => !fitted.includes(link))) {
    throw new Error("Impossible de raccourcir cette proposition sans modifier un lien.");
  }
}

export function limitInrAgentGeneratedFields(channel: Channel, title: string, content: string) {
  const heading = title.replace(/\s+/gu, " ").trim();
  const limited = limitBoosterGeneratedTitle(channel, heading) || heading.slice(0, BOOSTER_CHANNEL_TITLE_MAX_LENGTH[channel]);
  const fields = { title: completePrefix(heading, limited), content: fitBody(channel, content.trim()) };
  requireIntactLinks(heading, fields.title);
  requireIntactLinks(content, fields.content);
  return fields;
}

/** Fresh Agent copy only, after the final CTA choice and before review.
 * Never fit an existing draft, approved payload or provider request here. */
export function fitInrAgentGeneratedPost<T extends BoosterPostLike & { title: string; content: string; hashtags: string[] }>(
  channel: Channel,
  post: T,
  context: BoosterCtaContext,
) {
  const { title, content } = limitInrAgentGeneratedFields(channel, post.title, post.content);
  let candidate = { ...post, title, content };
  const pin = () => buildPinterestPublicationText(candidate, context, { includeTitle: false });
  const excess = () => {
    if (channel === "pinterest") return pin().issues[0]?.excess ?? 0;
    const metrics = getXPostTextMetrics(buildBoosterXPostText(candidate, context));
    return metrics.weightedLength - metrics.max;
  };
  // Keep the CTA and destination intact. Drop only whole generated tags
  // before spending the remaining space on a shorter, natural text boundary.
  while (candidate.hashtags.length && excess() > 0) {
    candidate = { ...candidate, hashtags: candidate.hashtags.slice(0, -1) };
  }
  let over = excess();
  for (let budget = content.length; over > 0 && budget > 0;) {
    budget = Math.min(budget - 1, candidate.content.length - Math.ceil(over / 2));
    if (budget <= 0) break;
    const shorter = fitBody(channel, content, budget);
    if (!shorter || shorter.length >= candidate.content.length) break;
    candidate = { ...candidate, content: shorter };
    over = excess();
  }
  requireIntactLinks(content, candidate.content);
  if (channel === "pinterest") {
    const issue = pin().issues[0];
    if (issue) throw new PinterestTextValidationError(issue);
  }
  if (over > 0 || !candidate.content.trim() || !candidate.title.trim()) {
    throw new Error(`Le texte et le bouton ne laissent pas assez de place pour cette proposition sur ${channel === "x" ? "X" : "Pinterest"}.`);
  }
  return candidate;
}
