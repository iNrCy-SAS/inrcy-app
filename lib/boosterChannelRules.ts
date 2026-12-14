import {
  normalizeAiContentLength,
  type AiContentLength,
} from "./aiContentLength.ts";

export type BoosterChannelKey =
  | "site_web"
  | "inr_search"
  | "gmb"
  | "facebook"
  | "instagram"
  | "threads"
  | "bluesky"
  | "snapchat"
  | "dailymotion"
  | "linkedin"
  | "x"
  | "tiktok"
  | "youtube_shorts"
  | "pinterest";

export type BoosterContentLengthPreference = AiContentLength | "detailed";

type BoosterContentLengthRange = {
  min: number;
  max: number;
};

type BoosterChannelContentRule = {
  adapted: BoosterContentLengthRange;
  short: BoosterContentLengthRange;
  medium: BoosterContentLengthRange;
  long: BoosterContentLengthRange;
  deep: BoosterContentLengthRange;
  /** Alias de lecture pour les anciens tests, caches et appels historiques. */
  detailed: BoosterContentLengthRange;
  max: number;
};

/**
 * Plages éditoriales du contenu principal généré par l'IA.
 *
 * Le titre, le CTA et les hashtags sont gérés séparément. `max` est le plafond
 * iNrCy du champ `content`, volontairement confortable par rapport aux limites
 * techniques des plateformes afin de garder une publication lisible et utile.
 */
export const BOOSTER_CHANNEL_CONTENT_RULES: Record<
  BoosterChannelKey,
  BoosterChannelContentRule
> = {
  site_web: {
    adapted: { min: 1100, max: 2100 },
    short: { min: 600, max: 950 },
    medium: { min: 1100, max: 1700 },
    long: { min: 1800, max: 2800 },
    deep: { min: 3000, max: 4500 },
    detailed: { min: 1800, max: 2400 },
    max: 5000,
  },
  inr_search: {
    adapted: { min: 140, max: 240 },
    short: { min: 90, max: 140 },
    medium: { min: 150, max: 210 },
    long: { min: 220, max: 275 },
    deep: { min: 275, max: 300 },
    detailed: { min: 230, max: 290 },
    max: 300,
  },
  gmb: {
    adapted: { min: 350, max: 750 },
    short: { min: 220, max: 350 },
    medium: { min: 400, max: 650 },
    long: { min: 700, max: 1050 },
    deep: { min: 1000, max: 1400 },
    detailed: { min: 700, max: 1000 },
    max: 1500,
  },
  facebook: {
    adapted: { min: 350, max: 900 },
    short: { min: 220, max: 400 },
    medium: { min: 450, max: 750 },
    long: { min: 800, max: 1300 },
    deep: { min: 1300, max: 2000 },
    detailed: { min: 800, max: 1200 },
    max: 2200,
  },
  instagram: {
    adapted: { min: 260, max: 650 },
    short: { min: 150, max: 280 },
    medium: { min: 300, max: 500 },
    long: { min: 620, max: 1000 },
    deep: { min: 1000, max: 1800 },
    detailed: { min: 620, max: 950 },
    // Generated body only: leave room for the title, configured CTA and tags.
    // Existing professional edits keep the full 2,200-character caption check.
    max: 1800,
  },
  threads: {
    adapted: { min: 180, max: 300 },
    short: { min: 100, max: 180 },
    medium: { min: 180, max: 280 },
    long: { min: 280, max: 350 },
    deep: { min: 320, max: 400 },
    detailed: { min: 280, max: 350 },
    max: 400,
  },
  bluesky: {
    adapted: { min: 85, max: 180 }, short: { min: 45, max: 100 }, medium: { min: 95, max: 155 },
    long: { min: 145, max: 195 }, deep: { min: 160, max: 210 }, detailed: { min: 145, max: 195 }, max: 210,
  },
  dailymotion: {
    adapted: { min: 350, max: 850 }, short: { min: 150, max: 350 }, medium: { min: 450, max: 850 },
    long: { min: 900, max: 1600 }, deep: { min: 1600, max: 2400 }, detailed: { min: 900, max: 1500 }, max: 3000,
  },
  snapchat: {
    adapted: { min: 20, max: 90 }, short: { min: 10, max: 40 }, medium: { min: 35, max: 75 },
    long: { min: 65, max: 110 }, deep: { min: 75, max: 130 }, detailed: { min: 65, max: 110 }, max: 130,
  },
  linkedin: {
    adapted: { min: 550, max: 1100 },
    short: { min: 350, max: 600 },
    medium: { min: 650, max: 1000 },
    long: { min: 1100, max: 1800 },
    deep: { min: 1800, max: 2700 },
    detailed: { min: 1100, max: 1700 },
    max: 3000,
  },
  x: {
    // La limite X de 280 caractères pondérés concerne le post complet
    // (titre, contenu, CTA et hashtags). Le corps exploite désormais vraiment
    // l'espace disponible, tandis que l'assemblage final reste contrôlé à 280.
    adapted: { min: 120, max: 175 },
    short: { min: 90, max: 125 },
    medium: { min: 135, max: 175 },
    long: { min: 165, max: 195 },
    deep: { min: 185, max: 210 },
    detailed: { min: 165, max: 195 },
    max: 220,
  },
  tiktok: {
    adapted: { min: 140, max: 360 },
    short: { min: 80, max: 150 },
    medium: { min: 160, max: 300 },
    long: { min: 380, max: 700 },
    deep: { min: 700, max: 1050 },
    detailed: { min: 380, max: 650 },
    max: 1200,
  },
  youtube_shorts: {
    adapted: { min: 500, max: 1100 },
    short: { min: 300, max: 500 },
    medium: { min: 600, max: 950 },
    long: { min: 1000, max: 1700 },
    deep: { min: 1700, max: 2500 },
    detailed: { min: 1000, max: 1600 },
    max: 2800,
  },
  pinterest: {
    adapted: { min: 160, max: 300 },
    short: { min: 100, max: 160 },
    medium: { min: 180, max: 260 },
    long: { min: 320, max: 460 },
    deep: { min: 440, max: 500 },
    detailed: { min: 320, max: 460 },
    max: 500,
  },
};

/**
 * Plafonds des titres générés. Ils sont distincts des longueurs de contenu :
 * faire évoluer un titre ne modifie donc jamais la densité des autres canaux.
 */
export const BOOSTER_CHANNEL_TITLE_MAX_LENGTH: Record<
  BoosterChannelKey,
  number
> = {
  site_web: 120,
  inr_search: 100,
  gmb: 120,
  facebook: 120,
  instagram: 120,
  threads: 60,
  bluesky: 30,
  snapchat: 8,
  dailymotion: 255,
  linkedin: 120,
  x: 48,
  // Contraintes techniques propres aux destinations concernées.
  tiktok: 90,
  youtube_shorts: 100,
  pinterest: 100,
};

export const INR_SEARCH_CONTENT_MAX_LENGTH =
  BOOSTER_CHANNEL_CONTENT_RULES.inr_search.max;

function removeTrailingHighSurrogate(text: string) {
  return text.replace(/[\uD800-\uDBFF]$/u, "");
}

export function limitInrSearchContent(content: string) {
  return removeTrailingHighSurrogate(content.slice(0, INR_SEARCH_CONTENT_MAX_LENGTH)).trim();
}

export function getBoosterGeneratedContentRule(
  channel: BoosterChannelKey,
  length: BoosterContentLengthPreference,
) {
  const channelRule = BOOSTER_CHANNEL_CONTENT_RULES[channel];
  const normalizedLength = length === "detailed"
    ? "long"
    : normalizeAiContentLength(length);
  return {
    ...channelRule[normalizedLength],
    absoluteMax: channelRule.max,
  };
}

export function isBoosterWebChannel(channel: BoosterChannelKey) {
  return channel === "site_web" || channel === "inr_search";
}

export function getBoosterContentLengthForChannel(
  preferences: {
    length?: BoosterContentLengthPreference;
    webLength?: BoosterContentLengthPreference;
    socialLength?: BoosterContentLengthPreference;
  },
  channel: BoosterChannelKey,
): AiContentLength {
  const fallback = preferences.length === "detailed"
    ? "long"
    : normalizeAiContentLength(preferences.length, "medium");
  const selected = isBoosterWebChannel(channel)
    ? preferences.webLength
    : preferences.socialLength;
  return selected === "detailed"
    ? "long"
    : normalizeAiContentLength(selected, fallback);
}

export function formatBoosterGeneratedContentRule(
  channel: BoosterChannelKey,
  length: BoosterContentLengthPreference,
) {
  const rule = getBoosterGeneratedContentRule(channel, length);
  return `${rule.min}–${rule.max} caractères de contenu principal. Maximum absolu : ${rule.absoluteMax} caractères dans content, à ne jamais dépasser.`;
}

function closeUnbalancedMarkdownBold(value: string) {
  const markers = value.match(/\*\*/g)?.length || 0;
  if (markers % 2 === 0) return value;
  const lastMarker = value.lastIndexOf("**");
  return lastMarker >= 0
    ? `${value.slice(0, lastMarker)}${value.slice(lastMarker + 2)}`.trimEnd()
    : value;
}

function truncateAtNaturalBoundary(value: string, maxLength: number) {
  const text = String(value || "").trim();
  if (!text || text.length <= maxLength) return text;

  const candidate = text.slice(0, maxLength);
  const preferredFloor = Math.floor(maxLength * 0.72);
  const acceptableFloor = Math.floor(maxLength * 0.55);
  let sentenceBoundary = -1;
  const sentencePattern = /[.!?…](?:["'»”)]*)?(?=\s|$)/g;
  let sentenceMatch: RegExpExecArray | null;
  while ((sentenceMatch = sentencePattern.exec(candidate))) {
    const sentenceEnd = sentenceMatch.index + sentenceMatch[0].length;
    if (sentenceEnd >= preferredFloor) sentenceBoundary = sentenceEnd;
  }

  const paragraphIndex = candidate.lastIndexOf("\n\n");
  const lineIndex = candidate.lastIndexOf("\n");
  const preferredSpace = candidate.lastIndexOf(" ");

  let cutAt =
    sentenceBoundary >= preferredFloor
      ? sentenceBoundary
      : paragraphIndex >= preferredFloor
        ? paragraphIndex
        : lineIndex >= preferredFloor
          ? lineIndex
          : preferredSpace >= preferredFloor
            ? preferredSpace
            : -1;

  if (cutAt < 0) {
    const fallbackSpace = candidate.lastIndexOf(" ");
    cutAt = fallbackSpace >= acceptableFloor ? fallbackSpace : maxLength;
  }

  return closeUnbalancedMarkdownBold(candidate.slice(0, cutAt).trimEnd());
}

/**
 * Garde-fou des titres générés : jamais de coupe brute en plein mot.
 * Le prompt demande déjà un titre complet sous le plafond ; cette fonction ne
 * s'active que si un moteur renvoie malgré tout une réponse trop longue.
 */
export function limitBoosterGeneratedTitle(
  channel: BoosterChannelKey,
  title: string,
) {
  const normalized = String(title || "").replace(/\s+/g, " ").trim();
  const maxLength = BOOSTER_CHANNEL_TITLE_MAX_LENGTH[channel];
  if (!normalized || normalized.length <= maxLength) return normalized;

  const candidate = normalized.slice(0, maxLength + 1);
  const safeBoundary = candidate.slice(0, maxLength + 1).search(/\s+\S*$/u);
  const cutAt = safeBoundary >= Math.floor(maxLength * 0.55)
    ? safeBoundary
    : candidate.lastIndexOf(" ", maxLength);

  if (cutAt <= 0) {
    // Un token pathologique ne peut pas être raccourci sans couper un mot.
    // Une valeur vide déclenche alors la réparation IA existante.
    return "";
  }

  return candidate
    .slice(0, cutAt)
    .replace(/[\s,:;\-–—/]+$/u, "")
    .trim();
}

/**
 * Filet de sécurité local et instantané après la réponse IA.
 * Aucun second appel IA n'est effectué : le temps de génération n'augmente pas.
 */
export function limitBoosterGeneratedContent(
  channel: BoosterChannelKey,
  content: string,
  contentBudget = BOOSTER_CHANNEL_CONTENT_RULES[channel].max,
) {
  const limited = truncateAtNaturalBoundary(
    content,
    Math.max(0, Math.min(BOOSTER_CHANNEL_CONTENT_RULES[channel].max, contentBudget)),
  );
  // The UTF-16 limits must preserve complete Unicode characters.
  return channel === "instagram" || channel === "inr_search"
    ? removeTrailingHighSurrogate(limited).trimEnd()
    : limited;
}

/**
 * Limite technique historique appliquée aux contenus modifiés avant publication.
 * Les autres canaux restent inchangés ici afin de ne jamais tronquer silencieusement
 * une modification manuelle du professionnel.
 */
export function limitBoosterChannelContent(channel: string, content: string) {
  const normalized = String(content || "").trim();
  return channel === "inr_search"
    ? limitInrSearchContent(normalized)
    : normalized;
}
