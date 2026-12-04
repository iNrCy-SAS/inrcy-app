import assert from "node:assert/strict";
import test from "node:test";
import { buildAiMediaCharacterAiVoiceDirection, getAiMediaCharacterAiVoiceChoice, selectAiMediaPublicCharacterVoice } from "../../lib/aiMediaCharacterAiVoice.ts";
import { buildAiMediaDirectVideoScenePrompt } from "../../lib/aiMediaDirectVideoPipeline.ts";
import type { AiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";

test("character directions ignore legacy, decorative and supplied voice preferences", () => {
  assert.equal(buildAiMediaCharacterAiVoiceDirection({ kind: "video", teamVideoSpeechMode: "characters", inspirationImages: [
    { role: "character", voiceMode: "ai" }, { role: "environment", aiVoiceGender: "male", aiVoiceVariant: "Puck" },
    { role: "character", voiceMode: "provided", aiVoiceGender: "female", aiVoiceVariant: "Aoede" },
  ] }), "");
  assert.equal(getAiMediaCharacterAiVoiceChoice({ role: "character", voiceMode: "provided", aiVoiceGender: "male" }), undefined);
});

test("direct video dialogue keeps character styles and a separate selected AI narrator", () => {
  const request = { kind: "video", teamVideoSpeechMode: "characters", videoEngine: "omni", format: "story", durationSeconds: 8,
    freePrompt: "Un artisan nous accueille.", narrationVoice: "female", narrationVoiceVariant: "Aoede", withNarration: false,
    inspirationImages: [{ role: "character", characterIndex: 1, voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Charon" }],
    exactDialogue: [{ speaker: "character", characterIndex: 1, text: "Bienvenue." }, { speaker: "ai_voice", text: "Découvrons son atelier." }],
  } as AiMediaGenerationRequest;
  const prompt = buildAiMediaDirectVideoScenePrompt({ request, plan: { scenes: [{ visualBrief: "Atelier" }] } as never }, 0, 8);
  assert.match(prompt, /Character 1\/Image 1: male, calm, clear and informative/);
  assert.match(prompt, /Separate off-screen AI narrator: female, natural, fluid and spontaneous/);
  assert.match(prompt, /Bienvenue\./); assert.match(prompt, /Découvrons son atelier\./);
  request.kind = "image";
  assert.equal(buildAiMediaCharacterAiVoiceDirection(request), "");
});

test("catalog selection cannot cross gender, is stable under catalog order and uses all configured styles", () => {
  const catalog = [
    { id: "female", name: "Female", gender: "female" as const, language: "fr", tags: [] },
    ...["a", "b", "c"].map(id => ({ id, name: "Neutral", gender: "male" as const, language: "fr", tags: [] })),
  ];
  for (const [index, variant] of (["Charon", "Orus", "Puck"] as const).entries()) {
    assert.equal(selectAiMediaPublicCharacterVoice(catalog, { gender: "male", variant }).id, ["a", "b", "c"][index]);
    assert.equal(selectAiMediaPublicCharacterVoice([...catalog].reverse(), { gender: "male", variant }).id, ["a", "b", "c"][index]);
  }
  assert.throws(() => selectAiMediaPublicCharacterVoice([catalog[0]], { gender: "male", variant: "Charon" }), /voice_gender_unavailable/);
});
