type HeygenRouteInput = {
  heygenVideoMode?: unknown;
  teamVideoSpeechMode?: string;
  inspirationImages?: readonly { role?: string }[];
};

/** Speaking reference people retain their proven avatar/voice binding. */
export function usesHeygenAvatarRoute(input: HeygenRouteInput): boolean {
  return input.heygenVideoMode !== "cinematic" && input.teamVideoSpeechMode === "characters" &&
    input.inspirationImages?.some(image => image.role === "character") === true;
}

/** An explicit new choice only; omitted fields retain the historical routes. */
export function usesHeygenCinematicAvatarRoute(input: HeygenRouteInput): boolean {
  return input.heygenVideoMode === "cinematic" &&
    input.inspirationImages?.some(image => image.role === "character") === true;
}

export function getHeygenCinematicAvatarSettings(input: {
  format?: unknown; videoResolution?: unknown; durationSeconds?: number | null;
  sceneMode?: unknown;
}): { duration: number; resolution: "720p"; aspectRatio: "9:16" | "16:9" } {
  const duration = input.durationSeconds ?? 8;
  if (!Number.isInteger(duration) || duration < 5 || duration > 15) throw new RangeError("ai_media_heygen_cinematic_avatar_duration_unsupported");
  if (input.videoResolution !== undefined && input.videoResolution !== null && input.videoResolution !== "720p") throw new TypeError("ai_media_heygen_cinematic_avatar_resolution_unsupported");
  const format = input.format ?? "story";
  if (format !== "story" && format !== "landscape") throw new TypeError("ai_media_heygen_cinematic_avatar_format_unsupported");
  return { duration, resolution: "720p", aspectRatio: format === "story" ? "9:16" : "16:9" };
}

type CinematicAvatarIssueInput = {
  kind?: string; videoEngine?: unknown; heygenVideoMode?: unknown;
  format?: unknown; videoResolution?: unknown; durationSeconds?: number | null;
  sceneMode?: unknown;
  inspirationImages?: readonly { role?: string }[]; inspirationImagesCount?: number;
  withNarration?: boolean; withCharacterVoiceover?: boolean; narrationVoiceMode?: string;
  exactDialogue?: readonly { speaker?: string }[];
};

/** Shared preflight; unsupported narration never silently loses its selected voice. */
export function getAiMediaHeygenCinematicAvatarIssue(input: CinematicAvatarIssueInput): {
  code: "AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED"; reason: "context" | "references" | "narration" | "settings"; message: string;
} | null {
  if (input.heygenVideoMode === undefined) return null;
  const issue = (reason: "context" | "references" | "narration" | "settings", message: string) => ({ code: "AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED" as const, reason, message });
  if (input.heygenVideoMode !== "cinematic" || input.kind !== undefined && input.kind !== "video" || input.videoEngine !== undefined && input.videoEngine !== "heygen-avatar") {
    return issue("context", "Le mode Scène cinématique est réservé aux vidéos HeyGen avec une photo Personnage.");
  }
  const characters = input.inspirationImages?.filter(image => image.role === "character").length ?? 0;
  if (characters < 1 || characters > 3 || Math.max(input.inspirationImagesCount ?? 0, input.inspirationImages?.length ?? 0) > 5) {
    return issue("references", "La scène cinématique HeyGen accepte de un à trois personnages et cinq photos au total. Conservez vos médias et choisissez Présentateur ou un autre moteur si nécessaire.");
  }
  if (input.withNarration || input.withCharacterVoiceover || input.exactDialogue?.some(turn => turn.speaker !== "character")) {
    return issue("narration", "La scène cinématique utilise les voix des personnages visibles. Pour une voix off distincte, choisissez Présentateur ou un autre moteur ; vos choix de voix sont conservés.");
  }
  try {
    getHeygenCinematicAvatarSettings(input);
    if (input.sceneMode === "multi" && (input.durationSeconds ?? 8) < 8) throw new RangeError("ai_media_heygen_cinematic_avatar_duration_unsupported");
  }
  catch { return issue("settings", "La scène cinématique HeyGen est disponible en 720p, aux formats Story ou Paysage, pendant 5 à 15 secondes."); }
  return null;
}

export type AiMediaHeygenRequiredCharacterInput = Omit<HeygenRouteInput, "inspirationImages"> & {
  kind?: string;
  source?: string;
  operation?: string;
  creationMode?: string;
  videoEngine?: unknown;
  inspirationImages?: readonly { role?: string; usage?: string; characterIndex?: number }[];
  exactDialogue?: readonly { speaker?: string; characterIndex?: number }[];
};
export type AiMediaHeygenRequiredCharacterIssue = {
  code: "AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED";
  reason: "uncovered_required_character" | "automatic_required_characters";
  message: string;
};

/** Avatar shots bind one face each. A supplied photo alone does not give a
 * silent character a shot; reject uncertain casts before accepting a quote.
 * Provider validation can additionally check the actual one-based turn refs. */
export function getAiMediaHeygenRequiredCharacterIssue(
  input: AiMediaHeygenRequiredCharacterInput,
  coveredCharacterReferences?: readonly number[],
): AiMediaHeygenRequiredCharacterIssue | null {
  // Structured Exact selections own the speech mode, as in credit pricing and
  // request normalization; a stale mode cannot bypass the actual avatar route.
  const teamVideoSpeechMode = input.exactDialogue?.length
    ? input.exactDialogue.some(turn => turn.speaker === "character") ? "characters" : "voiceover"
    : input.teamVideoSpeechMode;
  if (input.kind !== "video" || input.source !== "studio" || input.videoEngine !== "heygen-avatar" || !usesHeygenAvatarRoute({ ...input, teamVideoSpeechMode })) return null;
  const characters = (input.inspirationImages || []).flatMap((image, index) =>
    image.role === "character" ? [{ image, reference: index + 1 }] : []);
  // Keep the established single-presenter route and optional inspirations.
  if (characters.length <= 1) return null;
  const required = characters.filter(({ image }) => image.usage !== "inspiration");
  if (!required.length) return null;
  let uncovered = false;
  if (coveredCharacterReferences !== undefined) {
    const covered = new Set(coveredCharacterReferences);
    uncovered = required.some(character => !covered.has(character.reference));
  } else if (input.exactDialogue?.length) {
    const speakers = new Set(input.exactDialogue.filter(turn => turn.speaker === "character").map(turn => turn.characterIndex));
    uncovered = required.some(({ image }) => image.characterIndex === undefined || !speakers.has(image.characterIndex));
  } else if (required.length > 1) {
    return { code: "AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED", reason: "automatic_required_characters",
      message: "Avec plusieurs personnages obligatoires, HeyGen ne garantit pas leur présence en mode automatique. Renseignez vous-même une réplique pour chacun dans Paroles exactes, ou choisissez un autre moteur adapté à votre scène." };
  }
  return uncovered ? { code: "AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED", reason: "uncovered_required_character",
    message: "HeyGen utilise un plan séparé par personnage. Un personnage obligatoire n’a aucune réplique et sa présence à l’image ne peut pas être garantie. Choisissez un autre moteur adapté à votre scène, ou renseignez vous-même sa réplique dans Paroles exactes." } : null;
}

export type HeygenCinematicSettings = {
  duration: number;
  resolution: "768p" | "1080p";
  aspectRatio: "16:9" | "9:16" | "1:1" | "3:4";
  resolutionAdapted: boolean;
  canvasCropRequired: boolean;
};

/** Public quote and provider share native capabilities before any reservation. */
export function getHeygenCinematicSettings(input: {
  format?: string;
  videoResolution?: string | null;
  durationSeconds?: number | null;
}): HeygenCinematicSettings {
  const duration = input.durationSeconds ?? 8;
  if (!Number.isInteger(duration) || duration < 5 || duration > 30) {
    throw new RangeError("ai_media_heygen_cinematic_duration_unsupported");
  }
  const format = input.format ?? "story";
  if (!["story", "portrait", "square", "landscape"].includes(format)) {
    throw new TypeError("ai_media_heygen_cinematic_format_unsupported");
  }
  const requestedResolution = input.videoResolution ?? "1080p";
  if (!["720p", "768p", "1080p"].includes(requestedResolution)) throw new TypeError("ai_media_heygen_cinematic_resolution_unsupported");
  const wideOrTall = format === "story" || format === "landscape";
  const resolution = requestedResolution === "1080p" && wideOrTall ? "1080p" : "768p";
  return {
    duration, resolution,
    aspectRatio: format === "story" ? "9:16" : format === "landscape" ? "16:9" : format === "square" ? "1:1" : "3:4",
    resolutionAdapted: requestedResolution === "1080p" && !wideOrTall,
    canvasCropRequired: format === "portrait",
  };
}
