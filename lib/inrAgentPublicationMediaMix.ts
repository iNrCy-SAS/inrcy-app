export const INR_AGENT_PUBLICATION_MEDIA_CHOICES = ["singleImage", "carousel3", "carousel5", "video8s", "imageBank"] as const;
export type InrAgentPublicationMediaChoice = typeof INR_AGENT_PUBLICATION_MEDIA_CHOICES[number];
export type InrAgentPublicationMediaMix = Record<InrAgentPublicationMediaChoice, number>;

const empty = (): InrAgentPublicationMediaMix => ({ singleImage: 0, carousel3: 0, carousel5: 0, video8s: 0, imageBank: 0 });

export function isInrAgentPublicationMediaChoice(value: unknown): value is InrAgentPublicationMediaChoice {
  return INR_AGENT_PUBLICATION_MEDIA_CHOICES.some(choice => choice === value);
}

export function parseInrAgentPublicationMediaMix(value: unknown): InrAgentPublicationMediaMix | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== INR_AGENT_PUBLICATION_MEDIA_CHOICES.length) return undefined;
  const record = value as Record<string, unknown>, mix = empty();
  for (const choice of INR_AGENT_PUBLICATION_MEDIA_CHOICES) {
    const percent = record[choice];
    if (typeof percent !== "number" || !Number.isInteger(percent) || percent < 0 || percent > 100) return undefined;
    mix[choice] = percent;
  }
  return Object.values(mix).reduce((a, b) => a + b, 0) === 100 ? mix : undefined;
}

/** Suggested display for a legacy account. Merely viewing it never switches the execution plan. */
export function initialInrAgentPublicationMediaMix(settings: { publicationMediaMix?: InrAgentPublicationMediaMix; preferredMediaSource?: string; publicationMediaTypes?: { singleImage?: boolean; carousel?: boolean; video?: boolean }; publicationMediaRotation?: unknown; metadata?: Record<string, unknown> }): InrAgentPublicationMediaMix {
  const saved = parseInrAgentPublicationMediaMix(settings.publicationMediaMix ?? settings.metadata?.publicationMediaMix);
  if (saved) return saved;
  const mix = empty();
  const { carousel, video } = settings.publicationMediaTypes ?? {};
  if ((settings.publicationMediaRotation ?? settings.metadata?.publicationMediaRotation) === "alternating") {
    const count = 1 + Number(!!carousel) + Number(!!video);
    mix.carousel3 = carousel ? Math.floor(100 / count) : 0;
    mix.video8s = video ? Math.floor(100 / count) : 0;
  } else {
    mix.carousel3 = carousel ? 20 : 0;
    mix.video8s = video ? 10 : 0;
  }
  const singleSource = settings.preferredMediaSource === "ai_generation" ? "singleImage" : "imageBank";
  mix[singleSource] = 100 - mix.carousel3 - mix.video8s;
  return mix;
}

/** Allocate a whole-number remainder proportionally while keeping each checked choice at least 1%. */
function distribute(mix: InrAgentPublicationMediaMix, choice: InrAgentPublicationMediaChoice, percent: number) {
  const others = INR_AGENT_PUBLICATION_MEDIA_CHOICES.filter(key => key !== choice && mix[key] > 0);
  if (!others.length) return mix;
  const adjusted = empty();
  adjusted[choice] = percent;
  const available = 100 - percent - others.length;
  const total = others.reduce((sum, key) => sum + mix[key], 0);
  const shares = others.map(key => ({ key, scaled: available * mix[key] / total }));
  for (const {key, scaled} of shares) adjusted[key] = 1 + Math.floor(scaled);
  const left = 100 - Object.values(adjusted).reduce((a, b) => a + b, 0);
  shares.sort((a, b) => (b.scaled % 1) - (a.scaled % 1));
  for (const {key} of shares.slice(0, left)) adjusted[key]++;
  return adjusted;
}

export function toggleInrAgentPublicationMediaChoice(mix: InrAgentPublicationMediaMix, choice: InrAgentPublicationMediaChoice, enabled: boolean) {
  if ((mix[choice] > 0) === enabled) return mix;
  const count = Object.values(mix).filter(value => value > 0).length;
  return distribute(mix, choice, enabled ? Math.round(100 / (count + 1)) : 0);
}

export function setInrAgentPublicationMediaPercent(mix: InrAgentPublicationMediaMix, choice: InrAgentPublicationMediaChoice, percent: number) {
  if (!mix[choice] || !Number.isFinite(percent)) return mix;
  const others = INR_AGENT_PUBLICATION_MEDIA_CHOICES.filter(key => key !== choice && mix[key] > 0);
  const next = Math.max(1, Math.min(100 - others.length, Math.round(percent)));
  return next === mix[choice] ? mix : distribute(mix, choice, next);
}

/** Smooth weighted rotation over a deterministic cycle of 100 publications.
 * The ordinal is independent of the current planning window and survives retries. */
export function inrAgentWeightedPublicationChoice(sequence: number, mix: InrAgentPublicationMediaMix): InrAgentPublicationMediaChoice {
  const active = INR_AGENT_PUBLICATION_MEDIA_CHOICES.filter(key => mix[key] > 0);
  const balance = empty();
  const index = (Math.max(1, Number.isFinite(sequence) ? Math.floor(sequence) : 1) - 1) % 100;
  let choice = active[0];
  for (let slot = 0; slot <= index; slot++) {
    choice = active[0];
    for (const key of active) {
      balance[key] += mix[key];
      if (balance[key] > balance[choice]) choice = key;
    }
    balance[choice] -= 100;
  }
  return choice;
}
