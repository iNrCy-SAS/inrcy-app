const legacyChoices = ["singleImage", "carousel3", "carousel5", "video8s", "imageBank"] as const;
export const INR_AGENT_PUBLICATION_MEDIA_CHOICES = [...legacyChoices, "librarySingle", "libraryVideo"] as const;
export type InrAgentPublicationMediaChoice = typeof INR_AGENT_PUBLICATION_MEDIA_CHOICES[number];
export type InrAgentPublicationMediaMix = Record<InrAgentPublicationMediaChoice, number>;

const mixedVideoPercent = 10;

/** Automatic photo/video selections share a common cadence even across source changes. */
export function inrAgentMixedVideoInterval(mix?: InrAgentPublicationMediaMix): number | undefined {
  return mix && mix.video8s + (mix.libraryVideo ?? 0) === mixedVideoPercent ? 100 / mixedVideoPercent : undefined;
}

const empty = (): InrAgentPublicationMediaMix => ({
  singleImage: 0, carousel3: 0, carousel5: 0, video8s: 0, imageBank: 0, librarySingle: 0, libraryVideo: 0,
});

export function isInrAgentLibraryChoice(value: unknown): value is "librarySingle" | "libraryVideo" {
  return value === "librarySingle" || value === "libraryVideo";
}

export function isInrAgentExistingMediaChoice(value: unknown): value is "imageBank" | "librarySingle" | "libraryVideo" {
  return value === "imageBank" || isInrAgentLibraryChoice(value);
}

export function isInrAgentVideoChoice(value: unknown): value is "video8s" | "libraryVideo" {
  return value === "video8s" || value === "libraryVideo";
}

export function inrAgentPublicationImageCount(value: unknown): 0 | 1 | 3 | 5 {
  return isInrAgentVideoChoice(value) ? 0 : value === "carousel5" ? 5 : value === "carousel3" ? 3 : 1;
}

/** Do not invalidate scheduled slots and paid checkpoints on an upgrade alone. */
export function inrAgentPublicationMediaMixSignature(mix: InrAgentPublicationMediaMix) {
  return mix.librarySingle || mix.libraryVideo ? JSON.stringify(mix) : JSON.stringify(mix, [...legacyChoices]);
}

export function isInrAgentPublicationMediaChoice(value: unknown): value is InrAgentPublicationMediaChoice {
  return INR_AGENT_PUBLICATION_MEDIA_CHOICES.some(choice => choice === value);
}

export function parseInrAgentPublicationMediaMix(value: unknown): InrAgentPublicationMediaMix | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const size = Object.keys(value).length;
  const choices = size === legacyChoices.length ? legacyChoices : INR_AGENT_PUBLICATION_MEDIA_CHOICES;
  if (size !== choices.length) return undefined;
  const record = value as Record<string, unknown>, mix = empty();
  for (const choice of choices) {
    if (!Object.hasOwn(record, choice)) return undefined;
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

  // Split a family's share across its selected sources, with deterministic
  // integer rounding so the visible percentages and the 100-slot cycle agree.
  const videos = active.filter(isInrAgentVideoChoice);
  const singles = active.filter(key => key === "singleImage" || key === "imageBank" || key === "librarySingle");
  const videoShare = !videos.length ? 0 : videos.length === active.length ? 100 : mixedVideoPercent;
  for (const key of videos) mix[key] = videoShare / videos.length;
  if (videoShare === 100) return mix;
  const stillShare = 100 - videoShare;
  if (singles.length) {
    mix.carousel3 = selected.carousel3 > 0 ? 20 : 0;
    mix.carousel5 = selected.carousel5 > 0 ? 10 : 0;
    const share = stillShare - mix.carousel3 - mix.carousel5;
    singles.forEach((key, index) => {
      mix[key] = Math.floor(share / singles.length) + (index < share % singles.length ? 1 : 0);
    });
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
  const index = (Math.max(1, Number.isFinite(sequence) ? Math.floor(sequence) : 1) - 1) % 100;
  // Place video independently of the mix of still images. Sharing the same
  // slot across selections avoids bunching videos when a box is toggled.
  const interval = inrAgentMixedVideoInterval(mix);
  const offset = interval ? Math.floor(interval / 2) : 0;
  if (interval && (index + 1) % interval === offset) {
    const videoIndex = Math.floor(index / interval);
    const generatedThrough = (count: number) => Math.round(count * mix.video8s / mixedVideoPercent);
    return generatedThrough(videoIndex + 1) > generatedThrough(videoIndex) ? "video8s" : "libraryVideo";
  }
  const active = INR_AGENT_PUBLICATION_MEDIA_CHOICES.filter(key => mix[key] > 0 && !(interval && isInrAgentVideoChoice(key)));
  const balance = empty();
  const videoSlotsBefore = interval ? Math.floor((index + offset) / interval) : 0;
  const position = index - videoSlotsBefore;
  let choice = active[0];
  for (let slot = 0; slot <= position; slot++) {
    choice = active[0];
    for (const key of active) {
      balance[key] += mix[key];
      if (balance[key] > balance[choice]) choice = key;
    }
    balance[choice] -= interval ? 100 - mixedVideoPercent : 100;
  }
  return choice;
}
