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

/** Only the checked formats matter for a new selection. Keep the saved weights
 * intact for execution and retries until the publication settings are saved. */
export function automaticInrAgentPublicationMediaMix(selected: InrAgentPublicationMediaMix): InrAgentPublicationMediaMix {
  const active = INR_AGENT_PUBLICATION_MEDIA_CHOICES.filter(key => selected[key] > 0);
  const mix = empty();
  if (active.length < 2) {
    mix[active[0] ?? "imageBank"] = 100;
    return mix;
  }

  // With alternatives, one video per ten posts. A bank image is a single
  // image as well. Split their remaining share equally if both are enabled.
  mix.video8s = selected.video8s > 0 ? 10 : 0;
  const stillShare = 100 - mix.video8s;
  if (selected.singleImage > 0 || selected.imageBank > 0) {
    mix.carousel3 = selected.carousel3 > 0 ? 20 : 0;
    mix.carousel5 = selected.carousel5 > 0 ? 10 : 0;
    const singles = stillShare - mix.carousel3 - mix.carousel5;
    mix.singleImage = selected.singleImage > 0 ? (selected.imageBank > 0 ? singles / 2 : singles) : 0;
    mix.imageBank = singles - mix.singleImage;
  } else {
    // When only carousels are available, prefer the shorter one.
    mix.carousel5 = selected.carousel5 > 0 ? (selected.carousel3 > 0 ? 30 : stillShare) : 0;
    mix.carousel3 = stillShare - mix.carousel5;
  }
  return mix;
}

/** A preview does not migrate a legacy account or change its media source. */
export function initialInrAgentPublicationMediaMix(settings: { publicationMediaMix?: InrAgentPublicationMediaMix; preferredMediaSource?: string; publicationMediaTypes?: { singleImage?: boolean; carousel?: boolean; video?: boolean }; metadata?: Record<string, unknown> }): InrAgentPublicationMediaMix {
  const saved = parseInrAgentPublicationMediaMix(settings.publicationMediaMix ?? settings.metadata?.publicationMediaMix);
  if (saved) return automaticInrAgentPublicationMediaMix(saved);
  const mix = empty();
  mix[settings.preferredMediaSource === "ai_generation" ? "singleImage" : "imageBank"] = 1;
  mix.carousel3 = settings.publicationMediaTypes?.carousel ? 1 : 0;
  mix.video8s = settings.publicationMediaTypes?.video ? 1 : 0;
  return automaticInrAgentPublicationMediaMix(mix);
}

export function toggleInrAgentPublicationMediaChoice(mix: InrAgentPublicationMediaMix, choice: InrAgentPublicationMediaChoice, enabled: boolean) {
  const next = { ...mix, [choice]: enabled ? 1 : 0 };
  return Object.values(next).some(value => value > 0) ? automaticInrAgentPublicationMediaMix(next) : mix;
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
