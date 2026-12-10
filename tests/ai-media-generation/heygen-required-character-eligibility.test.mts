import assert from "node:assert/strict";
import test from "node:test";
import { getAiMediaHeygenRequiredCharacterIssue, getAiMediaHeygenCinematicAvatarIssue, getHeygenCinematicAvatarSettings, usesHeygenAvatarRoute, usesHeygenCinematicAvatarRoute, type AiMediaHeygenRequiredCharacterInput } from "../../lib/aiMediaHeygenRoute.ts";
import { normalizeAiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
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

test("only an explicit cinematic choice selects the new photo route and legacy presenter guards remain intact",()=>{
  const legacy=input({exactDialogue:undefined});
  assert.equal(usesHeygenAvatarRoute(legacy),true);assert.equal(usesHeygenCinematicAvatarRoute(legacy),false);
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(legacy)?.reason,"automatic_required_characters");
  const cinematic={...legacy,heygenVideoMode:"cinematic" as const};
  assert.equal(usesHeygenAvatarRoute(cinematic),false);assert.equal(usesHeygenCinematicAvatarRoute(cinematic),true);
  assert.equal(getAiMediaHeygenRequiredCharacterIssue(cinematic),null);
  assert.equal(usesHeygenCinematicAvatarRoute({...cinematic,inspirationImages:[{role:"environment"}]}),false);
});

test("cinematic avatar settings strictly accept720p wide or tall and five to fifteen seconds",()=>{
  for(const durationSeconds of [5,8,15])for(const format of ["story","landscape"]){
    assert.deepEqual(getHeygenCinematicAvatarSettings({durationSeconds,format,videoResolution:"720p"}),{duration:durationSeconds,resolution:"720p",aspectRatio:format==="story"?"9:16":"16:9"});
  }
  for(const durationSeconds of [4,16,NaN,8.5])assert.throws(()=>getHeygenCinematicAvatarSettings({durationSeconds}));
  for(const format of ["square","portrait"])assert.throws(()=>getHeygenCinematicAvatarSettings({format}));
  for(const videoResolution of ["1080p","768p"])assert.throws(()=>getHeygenCinematicAvatarSettings({videoResolution}));
});

test("the cinematic preflight retains voices and references while refusing distinct narrators or unsupported casts",()=>{
  const valid={...input(),heygenVideoMode:"cinematic" as const,format:"story",videoResolution:"720p",durationSeconds:8};
  const before=structuredClone(valid);assert.equal(getAiMediaHeygenCinematicAvatarIssue(valid),null);
  for(const patch of [{withNarration:true},{withCharacterVoiceover:true},{exactDialogue:[{speaker:"ai_voice"}]},{exactDialogue:[{speaker:"provided_voice"}]}]){
    assert.equal(getAiMediaHeygenCinematicAvatarIssue({...valid,...patch})?.reason,"narration");
  }
  assert.equal(getAiMediaHeygenCinematicAvatarIssue({...valid,inspirationImages:[]})?.reason,"references");
  assert.equal(getAiMediaHeygenCinematicAvatarIssue({...valid,inspirationImages:Array.from({length:4},()=>({role:"character"}))})?.reason,"references");
  assert.equal(getAiMediaHeygenCinematicAvatarIssue({...valid,inspirationImages:[...originalImages,{role:"environment"}],inspirationImagesCount:1})?.reason,"references");
  assert.equal(getAiMediaHeygenCinematicAvatarIssue({...valid,format:"square"})?.reason,"settings");
  assert.equal(getAiMediaHeygenCinematicAvatarIssue({...valid,durationSeconds:5,sceneMode:"multi"})?.reason,"settings");
  assert.equal(getAiMediaHeygenCinematicAvatarIssue({...valid,durationSeconds:8,sceneMode:"multi"}),null);
  assert.equal(getAiMediaHeygenCinematicAvatarIssue({...valid,videoEngine:"kling"})?.reason,"context");
  assert.equal(getAiMediaHeygenCinematicAvatarIssue({...valid,heygenVideoMode:undefined,withNarration:true}),null);
  assert.deepEqual(valid,before);
});

test("free request normalization retains only the explicit new choice and rejects unsupported settings before generation",()=>{
  const raw={requestId:"cinematic-photo-test",source:"studio",operation:"generate",kind:"video",creationMode:"free",freePrompt:"La personne présente son atelier.",
    format:"story",videoEngine:"heygen-avatar",videoResolution:"720p",durationSeconds:8,teamVideoSpeechMode:"characters",withNarration:false,
    identityMode:"reference_team",identityConsent:true,teamVideoProviderConsent:"heygen-avatar",inspirationImages:[{role:"character",usage:"required",characterIndex:1,mimeType:"image/png",data:"A".repeat(64)}]};
  const legacy=normalizeAiMediaGenerationRequest(raw);assert.equal(Object.hasOwn(legacy,"heygenVideoMode"),false);
  const cinematic=normalizeAiMediaGenerationRequest({...raw,heygenVideoMode:"cinematic"});assert.equal(cinematic.heygenVideoMode,"cinematic");
  assert.deepEqual(cinematic.inspirationImages,legacy.inspirationImages);
  for(const patch of [{format:"square"},{videoResolution:"1080p"},{durationSeconds:16},{withNarration:true,teamVideoSpeechMode:"voiceover"},{heygenVideoMode:"presenter"}]){
    assert.throws(()=>normalizeAiMediaGenerationRequest({...raw,heygenVideoMode:"cinematic",...patch}));
  }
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
