import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGenerationAttemptKey,
  hasStrictIdentityReferences,
  normalizeMediaGenerationAiInstruction,
  type MediaGenerationRequest,
} from "../../lib/mediaGenerationClientRequest.ts";
import { AI_MEDIA_MODIFICATION_INSTRUCTION_MAX_CHARS } from "../../lib/aiMediaGenerationContracts.ts";

const request = (overrides: Partial<MediaGenerationRequest> = {}): MediaGenerationRequest => ({
  kind: "video", subjectSource: "custom", idea: "Une équipe dans son atelier",
  textKeywords: [], format: "square", imageStyle: "photo", peopleMode: "team",
  useBrandColors: true, logoMode: "discreet", source: "studio", ...overrides,
});
const key = (input: MediaGenerationRequest) => buildGenerationAttemptKey(input, input.idea);

test("the explicit cinematic choice owns a new attempt while absent and undefined preserve legacy identity",()=>{
  const legacy=request({videoEngine:"heygen-avatar"});const before=key(legacy);
  assert.equal(Object.hasOwn(JSON.parse(before),"heygenVideoMode"),false);
  assert.equal(key({...legacy,heygenVideoMode:undefined}),before);
  assert.notEqual(key({...legacy,heygenVideoMode:"cinematic"}),before);
  assert.equal(JSON.parse(key({...legacy,heygenVideoMode:"cinematic"})).heygenVideoMode,"cinematic");
});

test("an exact video overlay and each selected position identify distinct generation attempts", () => {
  const input = request({ creationMode: "free", textMode: "exact", withText: true, exactText: "Pack été — 39,90 €", videoTextPosition: "bottom" });
  assert.notEqual(key(input), key({ ...input, videoTextPosition: "top" }));
  assert.notEqual(key(input), key({ ...input, videoTextPosition: "center" }));
  assert.notEqual(key(input), key({ ...input, exactText: "Pack été — 49,90 €" }));
  assert.equal(key(input), key({ ...input, videoTextPosition: undefined }), "bottom is the stable default");
  const off = { ...input, textMode: "none" as const, withText: false };
  assert.equal(key(off), key({ ...off, videoTextPosition: "top" }), "inactive positioning is irrelevant");
});

test("image attempts distinguish exact positions and explicit text OFF from the legacy prompt-rendered path", () => {
  const on=request({kind:"image",creationMode:"free",textMode:"exact",withText:true,exactText:"Offre d’été — 39,90 €",imageTextPosition:"bottom"});
  for(const imageTextPosition of ["top","center"] as const)assert.notEqual(key(on),key({...on,imageTextPosition}));
  assert.notEqual(key(on),key({...on,exactText:"Offre d’été — 49,90 €"}));
  const off={...on,textMode:"none" as const,withText:false};
  assert.equal(key(off),key({...off,imageTextPosition:"top",exactText:"Brouillon inactif"}),"inactive text and position do not alter explicit OFF output");
  assert.notEqual(key(off),key({...off,imageTextPosition:undefined}),"legacy prompt-rendered lettering and explicit OFF have different results");
});

test("attempt identity keeps consent and reference changes distinct without mutating the request", () => {
  const original = request({ identityMode: "reference_team", identityConsent: true,
    identityReferenceSetId: "selection-a", inspirationImages: [{ mimeType: "image/jpeg", data: "aGVsbG8=", name: "photo.jpg", role: "character", usage: "required" }] });
  const before = structuredClone(original);
  assert.equal(key(original), key(structuredClone(original)));
  for (const patch of [
    { identityConsent: false }, { identityReferenceSetId: "selection-b" },
    { teamVideoProviderConsent: "veo" as const }, { videoEngine: "veo" as const },
    { format: "portrait" as const }, { source: "booster" as const },
  ]) assert.notEqual(key(original), key({ ...original, ...patch }));
  assert.deepEqual(original, before);
});

test("provided character voice remains a strict identity reference even without visible people", () => {
  const input = request({ peopleMode: "none", identityConsent: true, inspirationImages: [{
    mimeType: "image/jpeg", data: "aGVsbG8=", name: "voice.jpg", role: "character", voiceMode: "provided",
    voiceSample: { path: "account/voice-a.webm" } as NonNullable<MediaGenerationRequest["inspirationImages"]>[number]["voiceSample"],
  }] });
  assert.equal(hasStrictIdentityReferences(input), true);
  assert.equal(JSON.parse(key(input)).identityConsent, true);
  const changed = structuredClone(input);
  changed.inspirationImages![0].voiceSample!.path = "account/voice-b.webm";
  assert.notEqual(key(input), key(changed));
  assert.equal(hasStrictIdentityReferences({ ...input, kind: "image" }), false);
});

test("inspiration-only photos do not activate strict identity consent", () => {
  const input = request({ identityMode: "reference_team", identityConsent: true, inspirationImages: [{
    mimeType: "image/png", data: "cGhvdG8=", name: "mood.png", role: "character", usage: "inspiration",
  }] });
  assert.equal(hasStrictIdentityReferences(input), false);
  assert.equal(JSON.parse(key(input)).identityConsent, false);
  assert.equal(hasStrictIdentityReferences({ ...input, inspirationImages: [{ ...input.inspirationImages![0], usage: "required" }] }), true);
});

test("free video speech and optional DNA are part of identity only in their applicable modes", () => {
  const input = request({ creationMode: "free", freePrompt: "Dans un atelier", spokenScript: "Bonjour !", withNarration: true, withSubtitles: true, useBusinessDna: true });
  const serialized = JSON.parse(key(input));
  assert.equal(serialized.spokenScript, "Bonjour !");
  assert.equal(serialized.withSubtitles, true);
  assert.equal(serialized.useBusinessDna, true);
  assert.notEqual(key(input), key({ ...input, spokenScript: "Bonsoir !" }));
  const guided = JSON.parse(key({ ...input, creationMode: "guided" }));
  for (const field of ["freePrompt", "spokenScript", "withSubtitles", "useBusinessDna"]) assert.equal(Object.hasOwn(guided, field), false);
});

test("an extra automatic narrator and its selected voice invalidate a pending generation identity", () => {
  const base = request({ creationMode: "free", teamVideoSpeechMode: "characters", withNarration: false, videoEngine: "kling" });
  const narrator = { ...base, withCharacterVoiceover: true, narrationVoice: "male" as const, narrationVoiceVariant: "Puck" as const };
  assert.notEqual(key(base), key(narrator));
  assert.equal(JSON.parse(key(narrator)).withCharacterVoiceover, true);
  assert.equal(JSON.parse(key(narrator)).narrationVoiceVariant, "Puck");
  assert.notEqual(key(narrator), key({ ...narrator, narrationVoiceVariant: "Orus" }));
  assert.equal(key(base), key({ ...base, withCharacterVoiceover: false }));
});

test("modification instructions preserve the exact trimmed text and enforce their existing limit", () => {
  const input = request({ operation: "modify", aiInstruction: "  Ajouter une tasse bleue.\n", modificationSourceWidth: 1920, modificationSourceHeight: 1080 });
  assert.equal(normalizeMediaGenerationAiInstruction(input), "Ajouter une tasse bleue.");
  assert.equal(JSON.parse(key(input)).aiInstruction, "Ajouter une tasse bleue.");
  assert.equal(key(input), key({ ...input, aiInstruction: "Ajouter une tasse bleue." }));
  assert.notEqual(key(input), key({ ...input, modificationSourceWidth: 1080 }));
  assert.doesNotThrow(() => key({ ...input, aiInstruction: "a".repeat(AI_MEDIA_MODIFICATION_INSTRUCTION_MAX_CHARS) }));
  assert.throws(() => key({ ...input, aiInstruction: "a".repeat(AI_MEDIA_MODIFICATION_INSTRUCTION_MAX_CHARS + 1) }), /La consigne de modification ne peut pas dépasser/);
});

test("the editorial role of an image subject changes request identity without changing video or guided jobs", () => {
  const input = request({ kind: "image", creationMode: "free", freePrompt: "Nos nouveaux services", publicationSubject: "Nos nouveaux services" });
  assert.equal(JSON.parse(key(input)).publicationSubject, "Nos nouveaux services");
  assert.notEqual(key(input), key({ ...input, publicationSubject: undefined }));
  for (const patch of [{ kind: "video" as const }, { creationMode: "guided" as const }]) {
    assert.equal(Object.hasOwn(JSON.parse(key({ ...input, ...patch })), "publicationSubject"), false);
  }
});
