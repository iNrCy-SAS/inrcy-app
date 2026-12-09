import { buildBoosterMessage, buildBoosterThreadsPostText, type BoosterCtaContext, type BoosterPostLike } from "./boosterCta.ts";
import { applySafePreferredCta, getPreferredWebsiteUrlForChannel, type BoosterCtaDefaults } from "./boosterCtaPreferences.ts";
import { limitBoosterGeneratedContent } from "./boosterChannelRules.ts";

const MAX_THREADS_CODE_POINTS = 500;
const count = (value: string) => Array.from(value).length;

/** Fresh generated copy only, before review/automatic readiness. The publisher
 * continues rejecting oversized manual edits without silently changing them. */
export function fitGeneratedThreadsPost<T extends BoosterPostLike>(post: T, context?: BoosterCtaContext): T {
  const original = buildBoosterMessage("threads", post, context);
  if (count(original) <= MAX_THREADS_CODE_POINTS) return post;
  // Use exactly the publisher's title/CTA/context formatting, not a second
  // calculation of labels, URL lengths, phone formatting or separators.
  const fixed = buildBoosterThreadsPostText({ ...post, content: "" }, context);
  let bodyBudget = Math.max(0, MAX_THREADS_CODE_POINTS - count(fixed) - (fixed ? 2 : 0));
  const fitBody = () => limitBoosterGeneratedContent("threads", String(post.content || ""), bodyBudget)
    .replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  let content = fitBody();
  let candidate = { ...post, content };
  // Judge the actual canonical output after every text/Markdown normalizer.
  // Budgets decrease strictly, bounded by 500, with no second AI operation.
  let excess = count(buildBoosterMessage("threads", candidate, context)) - MAX_THREADS_CODE_POINTS;
  while (excess > 0 && bodyBudget > 0) {
    bodyBudget = Math.max(0, bodyBudget - Math.max(1, excess));
    content = fitBody();
    candidate = { ...post, content };
    excess = count(buildBoosterMessage("threads", candidate, context)) - MAX_THREADS_CODE_POINTS;
  }
  const complete = buildBoosterThreadsPostText(candidate, context);
  if (String(post.content || "").trim() && !content) {
    throw new Error("Le CTA Threads ne laisse pas assez de place pour le contenu généré. Raccourcissez le CTA ou son lien.");
  }
  // Never make a link fit by changing or truncating its destination. This also
  // protects links that the model placed in the generated body itself.
  const urls = original.match(/https?:\/\/[^\s<>]+/gu) || [];
  if (urls.some(url => !complete.includes(url))) {
    throw new Error("Le texte Threads ne peut pas être raccourci sans retirer un lien. Raccourcissez le texte ou le CTA.");
  }
  return candidate;
}

/** All generated entry points resolve the same configured destination and
 * phone used by the canonical publication composer. Manual inputs skip this. */
export function fitConfiguredGeneratedThreadsPost<T extends BoosterPostLike>(post: T, defaults?: BoosterCtaDefaults | null): T {
  const configured = defaults ? applySafePreferredCta({ channel: "threads", post, defaults, preserveExplicit: false }) : post;
  return fitGeneratedThreadsPost(configured, {
    websiteUrl: getPreferredWebsiteUrlForChannel("threads", defaults),
    phone: defaults?.phone || "",
  });
}
