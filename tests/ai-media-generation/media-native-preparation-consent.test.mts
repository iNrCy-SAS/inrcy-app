import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getMediaVideoPreparationConsent } from "../../lib/aiMediaVideoClientOptions.ts";

test("extra preparation recipient is scoped to the real avatar path or a Studio single-reference logo path", () => {
  const avatar={source:"studio",videoEngine:"heygen-avatar",teamVideoSpeechMode:"characters",hasCharacterReferences:true};
  assert.equal(getMediaVideoPreparationConsent(avatar),"avatar");
  assert.equal(getMediaVideoPreparationConsent({...avatar,teamVideoSpeechMode:"voiceover"}),null);
  assert.equal(getMediaVideoPreparationConsent({...avatar,hasCharacterReferences:false}),null);
  assert.equal(getMediaVideoPreparationConsent({...avatar,videoEngine:"kling"}),null);
  assert.equal(getMediaVideoPreparationConsent({source:"studio",videoEngine:"wan-flash",logoRequested:true}),"logo");
  assert.equal(getMediaVideoPreparationConsent({source:"studio",videoEngine:"wan-flash",logoRequested:false}),null);
  assert.equal(getMediaVideoPreparationConsent({source:"agent",videoEngine:"wan-flash",logoRequested:true}),null);
  assert.equal(getMediaVideoPreparationConsent({source:"studio",videoEngine:"kling",logoRequested:true}),null);
});

test("every guided scene prepared from photos discloses FLUX independently of reference role or logo availability", () => {
  const scene={source:"studio",creationMode:"guided",inspirationImagesCount:1,logoRequested:false,hasProvidedCharacterVoice:false};
  for(const videoEngine of ["omni","veo","veo-lite","grok","grok-lite","wan-flash","heygen-avatar"]){
    assert.equal(getMediaVideoPreparationConsent({...scene,videoEngine,hasCharacterReferences:false}),"scene",videoEngine);
    assert.equal(getMediaVideoPreparationConsent({...scene,videoEngine,hasCharacterReferences:true,teamVideoSpeechMode:"voiceover"}),"scene",videoEngine);
    assert.equal(getMediaVideoPreparationConsent({...scene,videoEngine,inspirationImagesCount:0}),null,videoEngine);
    assert.equal(getMediaVideoPreparationConsent({...scene,videoEngine,source:"agent"}),null,videoEngine);
    assert.equal(getMediaVideoPreparationConsent({...scene,videoEngine,creationMode:"free"}),null,videoEngine);
    assert.equal(getMediaVideoPreparationConsent({...scene,videoEngine,hasProvidedCharacterVoice:true}),null,videoEngine);
  }
  for(const videoEngine of ["wan27","kling","kling-flash"]){
    assert.equal(getMediaVideoPreparationConsent({...scene,videoEngine,logoRequested:true}),null,videoEngine);
  }
  assert.equal(getMediaVideoPreparationConsent({...scene,videoEngine:"heygen-avatar",teamVideoSpeechMode:"characters",hasCharacterReferences:true,hasProvidedCharacterVoice:true}),"avatar");
});

test("both real editors disclose native preparation even for decor or product references without identity consent", () => {
  const guided=readFileSync(new URL("../../app/dashboard/_components/MediaGenerator.tsx",import.meta.url),"utf8");
  const free=readFileSync(new URL("../../app/dashboard/_components/MediaFreeGenerator.tsx",import.meta.url),"utf8");
  assert.match(guided,/getMediaVideoPreparationConsent\(\{ source, creationMode: "guided"[\s\S]*?inspirationImagesCount: mediaSourceMode === "real" \? inspirationImages\.length : 0,[\s\S]*?hasProvidedCharacterVoice: characterVoiceSelection\.hasProvidedVoice/);
  assert.match(guided,/preparationConsent && !identityConsentRequired \? <small data-media-native-preparation/);
  assert.match(free,/getMediaVideoPreparationConsent\(\{ source, creationMode: "free"[\s\S]*?inspirationImagesCount: generationReferences\.length,[\s\S]*?hasProvidedCharacterVoice: characterVoiceSelection\.hasProvidedVoice/);
  assert.match(free,/preparationConsent && !authorizationRequired \? <small data-media-native-preparation/);
});

test("all supported catalogues disclose FLUX photo preparation and keep separate video and voice recipients", () => {
  for(const locale of ["fr-FR","en-GB","de-DE","es-ES","it-IT","nl-NL","pt-PT","th-TH","zh-CN"]){
    const messages=JSON.parse(readFileSync(new URL(`../../messages/${locale}/media.json`,import.meta.url),"utf8")) as Record<string,string>;
    for(const key of ["ai_generator_native_preparation_images_label","ai_generator_native_preparation_voices_label","ai_generator_native_preparation_hint"]){
      assert.match(messages[key],/FLUX\.2 Pro/,`${locale}: ${key}`);assert.match(messages[key],/\{provider\}/,`${locale}: ${key}`);
      assert.doesNotMatch(messages[key],/\{(?!provider\})/);
    }
    assert.equal(messages.ai_generator_native_preparation_voices_label.match(/\{provider\}/g)?.length,2,"voice recipients must be stated independently");
    assert.ok(messages.ai_generator_video_text_hint.length>20);
  }
});
