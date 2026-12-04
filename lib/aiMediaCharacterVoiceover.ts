/** An explicit extra AI narrator is distinct from every photo's own voice. */
export function assertAiMediaCharacterVoiceover(input: {
  withCharacterVoiceover?: unknown;
  kind?: unknown;
  creationMode?: unknown;
  videoEngine?: unknown;
  teamVideoSpeechMode?: unknown;
  exactDialogue?: unknown;
  spokenScript?: unknown;
  narrationVoiceMode?: unknown;
  inspirationImages?: readonly { role?: string }[];
}): boolean {
  if (input.withCharacterVoiceover === undefined || input.withCharacterVoiceover === false) return false;
  if (input.withCharacterVoiceover !== true) throw new TypeError("L’option de voix off avec personnages est invalide.");
  if (input.kind !== "video" || input.creationMode !== "free" || input.teamVideoSpeechMode !== "characters" ||
    !Array.isArray(input.inspirationImages) || !input.inspirationImages.some(image => image?.role === "character")) {
    throw new TypeError("La voix off supplémentaire nécessite une vidéo Libre avec des personnages en photo.");
  }
  if (input.exactDialogue !== undefined || input.spokenScript !== undefined) {
    throw new TypeError("Utilisez les locuteurs des répliques exactes pour ajouter une voix off à un dialogue exact.");
  }
  if (input.narrationVoiceMode === "provided") {
    throw new TypeError("Le mélange voix off réelle et personnages n’est pas pris en charge. Choisissez une voix off IA.");
  }
  if (input.videoEngine !== "kling" && input.videoEngine !== "heygen-avatar") {
    throw new TypeError("Le mélange voix IA hors champ et personnages parlants nécessite Kling 4.0 ou HeyGen Avatar. Aucun moteur n’a été changé.");
  }
  return true;
}

/** New Studio requests require an explicit choice only for AI photos that speak. */
export function assertExplicitAiMediaCharacterVoiceGender(input: {
  requireExplicitCharacterVoiceGender?: unknown;
  kind?: unknown;
  creationMode?: unknown;
  teamVideoSpeechMode?: unknown;
  spokenScript?: unknown;
  exactDialogue?: readonly { speaker: string; characterIndex?: number }[];
  inspirationImages?: readonly { role?: string; characterIndex?: number; voiceMode?: string; aiVoiceGender?: string }[];
}): boolean {
  const flag = input.requireExplicitCharacterVoiceGender;
  if (flag === undefined || flag === false) return false;
  if (flag !== true) throw new TypeError("L’option de choix explicite du genre des voix IA est invalide.");
  if (input.kind !== "video" || input.creationMode !== "free") return false;
  const activeSlots = input.exactDialogue
    ? new Set(input.exactDialogue.filter(turn => turn.speaker === "character").map(turn => turn.characterIndex)) : null;
  const silent = !activeSlots && (input.teamVideoSpeechMode !== "characters" ||
    typeof input.spokenScript === "string" && !input.spokenScript.trim());
  if (!silent && input.inspirationImages?.some(image => image.role === "character" && image.voiceMode !== "provided" &&
    (!activeSlots || activeSlots.has(image.characterIndex)) && image.aiVoiceGender !== "female" && image.aiVoiceGender !== "male")) {
    throw new TypeError("Choisissez un genre de voix IA, femme ou homme, pour chaque personnage qui parle avant de générer.");
  }
  return true;
}
