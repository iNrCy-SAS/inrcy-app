import assert from "node:assert/strict";
import test from "node:test";
import { getAiMediaHeygenRequiredCharacterIssue, type AiMediaHeygenRequiredCharacterInput } from "../../lib/aiMediaHeygenRoute.ts";
import { assertAiMediaExactDialogueBindings, type AiMediaExactDialogueTurn } from "../../lib/aiMediaExactDialogue.ts";

const alice: AiMediaExactDialogueTurn = { speaker: "character", characterIndex: 1, text: "Bonjour, je suis Alice." };
const bob: AiMediaExactDialogueTurn = { speaker: "character", characterIndex: 2, text: "Bienvenue, je suis Bob." };
const originalImages = [
  { role: "environment", usage: "required" },
  { role: "character", usage: "required", characterIndex: 2, characterName: "Bob" },
  { role: "product", usage: "required" },
  { role: "inspiration", usage: "inspiration" },
  { role: "character", usage: "required", characterIndex: 1, characterName: "Alice" },
];
function input(patch: Partial<AiMediaHeygenRequiredCharacterInput> = {}): AiMediaHeygenRequiredCharacterInput {
  return { kind: "video", source: "studio", operation: "generate", creationMode: "free", videoEngine: "heygen-avatar",
    teamVideoSpeechMode: "characters", inspirationImages: originalImages, exactDialogue: [alice, bob], ...patch };
}

test("a required silent character is rejected using canonical character slots rather than image order or names", () => {
  const request = input({ exactDialogue: [alice] }), before = structuredClone(request);
  assertAiMediaExactDialogueBindings([alice], originalImages, "heygen-avatar");
  const issue = getAiMediaHeygenRequiredCharacterIssue(request);
  assert.equal(issue?.code, "AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED");
  assert.equal(issue?.reason, "uncovered_required_character");
  assert.match(issue!.message, /autre moteur.*Paroles exactes/);
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(input()), null);
  assertAiMediaExactDialogueBindings([alice, bob], originalImages, "heygen-avatar");
  assert.deepEqual(request, before, "no dialogue, usage or reference can be rewritten to make the cast eligible");
});

test("automatic multi-required casts are refused before a plan can omit their silent character", () => {
  for (const creationMode of ["free", "guided"]) {
    const issue = getAiMediaHeygenRequiredCharacterIssue(input({ creationMode, exactDialogue: undefined }));
    assert.equal(issue?.reason, "automatic_required_characters");
    assert.equal(issue?.code, "AI_MEDIA_VIDEO_REFERENCES_UNSUPPORTED");
  }
});

test("provider coverage refers to original one-based images, including valid deliberately silent shots", () => {
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(input(), [5, 2]), null);
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(input(), [1, 2])?.reason, "uncovered_required_character");
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(input({ exactDialogue: undefined }), [5, 2]), null);
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(input({ exactDialogue: undefined }), [5])?.reason, "uncovered_required_character");
});

test("one presenter with required decor and product remains eligible in Auto and Exact", () => {
  const inspirationImages = originalImages.filter(image => image.characterIndex !== 2);
  for (const exactDialogue of [undefined, [alice]]) assert.equal(getAiMediaHeygenRequiredCharacterIssue(input({ inspirationImages, exactDialogue })), null);
});

test("a silent inspiration-only character is not silently promoted to required", () => {
  const inspirationImages = originalImages.map(image => image.characterIndex === 2 ? { ...image, usage: "inspiration" } : image);
  for (const exactDialogue of [undefined, [alice]]) assert.equal(getAiMediaHeygenRequiredCharacterIssue(input({ inspirationImages, exactDialogue })), null);
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(input({ inspirationImages }), [5]), null);
  const noUsage = originalImages.map(image => ({ role: image.role, characterIndex: image.characterIndex, characterName: image.characterName }));
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(input({ inspirationImages: noUsage, exactDialogue: [alice] }))?.reason, "uncovered_required_character");
});

test("cinematic, historical Booster, other engines and non-video requests keep their existing route", () => {
  for (const patch of [{ teamVideoSpeechMode: "voiceover" }, { source: "booster" }, { source: undefined }, { videoEngine: "kling" }, { kind: "image" }]) {
    assert.equal(getAiMediaHeygenRequiredCharacterIssue(input({ ...patch, exactDialogue: undefined })), null);
  }
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(input({ exactDialogue: [{ speaker: "ai_voice" }] })), null);
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(input({ teamVideoSpeechMode: "voiceover", exactDialogue: [alice] }))?.reason, "uncovered_required_character");
});
