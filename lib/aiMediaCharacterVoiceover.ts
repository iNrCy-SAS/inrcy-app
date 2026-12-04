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
