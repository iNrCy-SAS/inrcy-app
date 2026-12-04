import {
  defaultAiMediaNarrationVoiceVariant,
  getAiMediaNativeNarrationTone,
  isAiMediaNarrationVoiceVariantForGender,
  type AiMediaNarrationVoiceVariant,
} from "./aiMediaNarrationVoices.ts";

export type AiMediaCharacterAiVoiceChoice = {
  gender: "female" | "male";
  variant: AiMediaNarrationVoiceVariant;
};

export type AiMediaPublicCharacterVoice = {
  id: string;
  name: string;
  language: string;
  gender?: "female" | "male";
  tags: readonly string[];
  description?: string;
};

const STYLE_KEYWORDS: Record<AiMediaNarrationVoiceVariant, readonly string[]> = {
  Kore: ["confident", "professional", "composed", "assertive"],
  Aoede: ["conversational", "natural", "fluid", "spontaneous"],
  Sulafat: ["warm", "gentle", "soft", "welcoming"],
  Charon: ["calm", "clear", "informative", "narration"],
  Orus: ["assertive", "confident", "professional", "deep"],
  Puck: ["upbeat", "energetic", "positive", "expressive"],
};

/** Select only a compatible catalog voice. Provider IDs never depend on decor position. */
export function selectAiMediaPublicCharacterVoice(
  voices: readonly AiMediaPublicCharacterVoice[],
  choice?: AiMediaCharacterAiVoiceChoice,
  legacyCharacterIndex = 1,
): AiMediaPublicCharacterVoice {
  if (!choice) {
    const legacy = voices[(Math.max(1, legacyCharacterIndex) - 1) % voices.length];
    if (!legacy) throw new Error("ai_media_heygen_voice_unavailable");
    return legacy;
  }
  const candidates = voices.filter(voice => voice.gender === choice.gender);
  if (!candidates.length) throw new Error("ai_media_heygen_voice_gender_unavailable");
  const score = (voice: AiMediaPublicCharacterVoice) => {
    const description = [voice.name, voice.description || "", ...voice.tags].join(" ").toLowerCase();
    return STYLE_KEYWORDS[choice.variant].reduce((sum, word) => sum + (description.includes(word) ? 1 : 0), 0);
  };
  // Metadata is preferred; ID order gives a reproducible tie-break independent
  // of the provider's library order. Style labels describe a direction, not a
  // guarantee of a particular proprietary voice or an acoustic match.
  const sorted = [...candidates].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
  if (score(sorted[0]) > 0) return sorted[0];
  const variants = choice.gender === "female" ? ["Kore", "Aoede", "Sulafat"] : ["Charon", "Orus", "Puck"];
  return sorted[Math.max(0, variants.indexOf(choice.variant)) % sorted.length];
}

type Character = {
  role?: string;
  characterIndex?: number;
  voiceMode?: string;
  aiVoiceGender?: "female" | "male";
  aiVoiceVariant?: AiMediaNarrationVoiceVariant;
};
type CharacterVoiceRequest = {
  kind?: string;
  teamVideoSpeechMode?: string;
  inspirationImages?: readonly Character[];
  characterVoiceGender?: "female" | "male";
  characterVoiceVariant?: AiMediaNarrationVoiceVariant;
  exactDialogue?: readonly { speaker: string }[];
  withCharacterVoiceover?: boolean;
  narrationVoice?: "female" | "male" | null;
  narrationVoiceGender?: "auto" | "female" | "male";
  narrationVoiceVariant?: AiMediaNarrationVoiceVariant | null;
};

/** Explicit selections only: never infer a person's voice from a photo or name. */
export function getAiMediaCharacterAiVoiceChoice(image: Character): AiMediaCharacterAiVoiceChoice | undefined {
  if (image.role !== "character" || image.voiceMode === "provided" || !image.aiVoiceGender) return undefined;
  return {
    gender: image.aiVoiceGender,
    variant: isAiMediaNarrationVoiceVariantForGender(image.aiVoiceVariant, image.aiVoiceGender)
      ? image.aiVoiceVariant
      : defaultAiMediaNarrationVoiceVariant(image.aiVoiceGender),
  };
}

export function getAiMediaOffscreenAiVoiceChoice(request: CharacterVoiceRequest): AiMediaCharacterAiVoiceChoice | undefined {
  const gender = request.narrationVoice ||
    (request.narrationVoiceGender === "female" || request.narrationVoiceGender === "male" ? request.narrationVoiceGender : undefined);
  if (!gender) return undefined;
  return { gender, variant: isAiMediaNarrationVoiceVariantForGender(request.narrationVoiceVariant, gender)
    ? request.narrationVoiceVariant : defaultAiMediaNarrationVoiceVariant(gender) };
}

/** Native engines receive gender/style directions, not a claim to a vendor voice identity. */
export function buildAiMediaCharacterAiVoiceDirection(request: CharacterVoiceRequest): string {
  if ((request.kind && request.kind !== "video") || request.teamVideoSpeechMode !== "characters") return "";
  const characters = (request.inspirationImages || []).filter(image => image.role === "character");
  const directions = (request.inspirationImages || []).flatMap((image, index) => {
    const choice = getAiMediaCharacterAiVoiceChoice(image);
    return choice ? [`Character ${image.characterIndex || index + 1}/Image ${index + 1}: ${choice.gender}, ${getAiMediaNativeNarrationTone(choice.variant)}`] : [];
  });
  if (!characters.length && request.characterVoiceGender) {
    const choice = getAiMediaCharacterAiVoiceChoice({ role: "character", aiVoiceGender: request.characterVoiceGender, aiVoiceVariant: request.characterVoiceVariant })!;
    directions.push(`Generated speaking characters: ${choice.gender}, ${getAiMediaNativeNarrationTone(choice.variant)}`);
  }
  if (request.withCharacterVoiceover || request.exactDialogue?.some(turn => turn.speaker === "ai_voice")) {
    const narrator = getAiMediaOffscreenAiVoiceChoice(request);
    if (narrator) directions.push(`Separate off-screen AI narrator: ${narrator.gender}, ${getAiMediaNativeNarrationTone(narrator.variant)}`);
  }
  return directions.length ? `CHARACTER AI VOICES: ${directions.join("; ")}. Keep each voice with its own speaker.` : "";
}
