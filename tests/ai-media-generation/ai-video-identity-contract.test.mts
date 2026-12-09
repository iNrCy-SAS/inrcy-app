import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { normalizeAiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
import { assertAiVideoReferenceTeamGoogleEgress } from "../../lib/aiVideoProviderTypes.ts";
import { usesSeparateAiMediaFreeVoiceover } from "../../lib/aiMediaFreeVoiceoverPolicy.ts";

const ROOT = process.cwd();
const read = (relativePath: string) =>
  readFileSync(path.join(ROOT, relativePath), "utf8");

test("le prompt vidéo distingue le professionnel, l’avatar et le mode générique", () => {
  const veo = read("lib/aiVideoProviderGoogleVeo.ts");
  const providerContract = read("lib/aiMediaVideoProviderContract.ts");

  assert.match(veo, /buildGoogleVideoReferenceContract/);
  assert.match(veo, /providerContract\.references/);
  assert.match(providerContract, /request\.identityMode === "professional"/);
  assert.match(providerContract, /same face\/hair\/build each act/);
  assert.match(providerContract, /request\.identityMode === "brand_avatar"/);
  assert.match(providerContract, /same design\/features each act/);
  assert.match(providerContract, /request\.identityMode === "reference_team"/);
  assert.match(providerContract, /identities locked; all move 0\.0s/);
  assert.match(
    providerContract,
    /required characters: preserve every distinct adult identity exactly once/,
  );
  assert.match(
    providerContract,
    /inspiration-only \$\{inspirationRoles\.join\("\/"\)\}: guide mood\/style\/composition only; never copy identity, product, place, pose or framing exactly/,
  );
  assert.match(veo, /USER: \$\{userDirection\}/);
});

test("les identités gardent leurs références en parallèle et héritent des frames avec raccords", () => {
  const veo = read("lib/aiVideoProviderGoogleVeo.ts");
  const omni = read("lib/aiVideoProviderGoogleOmni.ts");

  for (const provider of [veo, omni]) {
    assert.match(provider, /inspirationImages:\s*index === 0 \|\| !connectScenes\s*\? args\.request\.inspirationImages\s*: \[\]/);
    assert.match(provider, /const previousClip =[^;]*index > 0 \? clips\[index - 1\] : undefined/);
    assert.match(provider, /ai_video_continuity_context_missing/);
    assert.match(provider, /const continuityFrame = previousClip\s*\? await extractAiMediaVideoContinuityFrame\(\{ \.\.\.previousClip, signal: args\.signal \}\)/);
    assert.match(provider, /continuityFrame,\s*preserveIdentityReferences,/);
    assert.match(provider, /request\.teamVideoMode === "cinematic"/);
    assert.match(provider, /videoCharacterMode === "professional"/);
    assert.match(provider, /videoCharacterMode === "brand_avatar"/);
    assert.match(provider, /videoCharacterMode === "reference_team"/);
    assert.match(provider, /assertAiVideoReferenceTeamGoogleEgress\(args\)/);
  }

  assert.match(
    veo,
    /\(inspirationImages\.length && args\.preserveIdentityReferences\) \|\| args\.continuityFrame\s*\? \[\{ prompt: args\.prompt, inspirationImages \}\]/
  );
  assert.match(
    veo,
    /preserveIdentityReferences && args\.request\.inspirationImages\.length > 0[\s\S]*?configuredModels\.filter\(supportsVeoReferenceImages\)/,
  );
  assert.match(veo, /personGeneration: "allow_adult"/);
  assert.match(veo, /const sourceImage =\s*args\.continuityFrame \|\|/);
  assert.match(veo, /imageBytes: sourceImage\.data/);
  assert.match(veo, /!args\.continuityFrame && inspirationMode === "references"/);
  assert.match(
    omni,
    /args\.preserveIdentityReferences \|\| args\.continuityFrame\s*\? \[\s*\{\s*prompt: args\.prompt,\s*images: args\.inspirationImages/
  );
  assert.match(omni, /args\.continuityFrame \? \[\{\s*type: "image" as const,\s*data: args\.continuityFrame\.data,\s*mime_type: args\.continuityFrame\.mimeType/);
});

test("un fournisseur qui refuse l’identité échoue explicitement sans rendu générique", () => {
  const veo = read("lib/aiVideoProviderGoogleVeo.ts");
  const omni = read("lib/aiVideoProviderGoogleOmni.ts");
  const publicErrors = read("lib/aiMediaGenerationPublicErrors.ts");

  for (const provider of [veo, omni]) {
    assert.match(provider, /ai_video_identity_reference_rejected/);
  }
  assert.match(
    veo,
    /const canRetryWithoutInspiration =\s*!args\.preserveIdentityReferences/
  );
  assert.match(
    omni,
    /const canDropInspiration =\s*!args\.preserveIdentityReferences/
  );
  assert.match(publicErrors, /AI_MEDIA_VIDEO_IDENTITY_REFERENCE_REJECTED/);
  assert.match(publicErrors, /Le moteur vidéo n’a pas pu préserver l’identité/);
});

test("l’équipe cinématique conserve le moteur et les consentements choisis sans transfert automatique des portraits", () => {
  const server = read("lib/aiMediaGenerationServer.ts");
  const route = read("app/api/media-generation/generate/route.ts");
  const fallback = read("lib/aiMediaVideoFallback.ts");

  assert.match(server, /providerRequest\.teamVideoMode === "cinematic"/);
  assert.match(server, /providerRequest\.teamVideoVeoConsent/);
  assert.match(server, /videoEngine: providerRequest\.videoEngine/);
  assert.doesNotMatch(
    server,
    /request:\s*\{[\s\S]{0,500}?\.\.\.providerRequest[\s\S]{0,500}?videoEngine: "veo"/,
  );
  assert.match(
    server,
    /inspirationImages:\s*\[\s*\{\s*\.\.\.groupImage,\s*role: "character",\s*usage: "required",\s*\},\s*\]/,
  );
  assert.match(server, /identityTeamPrecomposed: true/);
  assert.match(server, /identityTeamGoogleEgressConsent: providerRequest\.teamVideoVeoConsent/);
  assert.match(server, /identityTeamProviderEgressConsent: request\.teamVideoProviderConsent/);
  assert.match(fallback, /request\.identityMode !== "auto"/);
  assert.match(fallback, /request\.teamVideoProviderConsent \|\| request\.teamVideoVeoConsent/);
  assert.match(fallback, /args\.identityTeamPrecomposed \|\| args\.identityTeamProviderEgressConsent/);
  const syntax = ts.createSourceFile("aiMediaGenerationServer.ts", server, ts.ScriptTarget.Latest, true);
  const initializers = new Map<string, string>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
        ["separateVoiceover", "modelRequest"].includes(node.name.text) && node.initializer) {
      assert.equal(initializers.has(node.name.text), false);
      initializers.set(node.name.text, node.initializer.getText(syntax));
    }
    ts.forEachChild(node, visit);
  };
  visit(syntax);
  assert.equal(initializers.size, 2);
  for (const narrationVoiceMode of ["ai", "provided"] as const) {
    for (const nativeSubtitleScript of [undefined, "Bonjour, bienvenue."]) {
      const request = Object.freeze({
        creationMode: "free" as const, operation: "generate" as const, kind: "video" as const,
        videoEngine: "veo" as const, teamVideoSpeechMode: "voiceover" as const,
        teamVideoVeoConsent: true, teamVideoProviderConsent: true,
        inspirationImages: [{ role: "character", data: "unchanged-original-portrait" }],
        withNarration: true, withSubtitles: true, narrationVoiceMode,
      });
      const modelRequest = vm.runInNewContext(
        `const separateVoiceover = ${initializers.get("separateVoiceover")}; (${initializers.get("modelRequest")})`,
        { request, nativeSubtitleScript, usesSeparateAiMediaFreeVoiceover, nativeStudioVideo: false },
      ) as typeof request;
      const separateVoiceover = narrationVoiceMode === "provided";
      assert.deepEqual({ ...modelRequest }, {
        ...request,
        withNarration: !separateVoiceover,
        withSubtitles: !separateVoiceover && !nativeSubtitleScript,
      });
      assert.equal(modelRequest.inspirationImages, request.inspirationImages);
      if (!separateVoiceover && !nativeSubtitleScript) assert.equal(modelRequest, request);
    }
  }
  assert.match(server, /generateAiMediaVideoWithTechnicalFallback\(providerArgs, generateOriginalAiVideoClips\)/);
  assert.doesNotMatch(server, /request: \{ \.\.\.request, videoEngine: "omni" \}/);
  assert.match(fallback, /request: \{ \.\.\.args\.request, videoEngine: engine \}/);
  assert.match(server, /video_engine_\$\{failureArgs\.engine\}_failure_\$\{failure\.kind\}/);
  assert.match(server, /redactAiMediaSensitiveText\(failure\.details, 500\)/);
  assert.match(
    server,
    /identity_team_cinematic_unavailable_local_motion[\s\S]*?createAiMediaFallbackVideo/,
  );
  assert.match(
    server,
    /identity_team_google_consent_missing_local_motion[\s\S]*?createAiMediaFallbackVideo/,
  );
  assert.match(server, /team_video_mode: providerRequest\.teamVideoMode/);
  assert.match(
    server,
    /team_video_speech_mode: providerRequest\.teamVideoSpeechMode/,
  );
  assert.match(route, /team_video_mode: normalizedRequest\.teamVideoMode/);
  assert.match(
    route,
    /team_video_speech_mode: normalizedRequest\.teamVideoSpeechMode/,
  );
  assert.match(route, /teamVideoSpeechMode: request\.teamVideoSpeechMode/);
  assert.doesNotMatch(server, /team_video_veo_consent/);
  assert.doesNotMatch(route, /team_video_veo_consent/);
});

test("les garde-fous Google sont évalués avant toute création de client réseau", () => {
  const guard = read("lib/aiVideoProviderTypes.ts");
  assert.match(guard, /identityTeamPrecomposed/);
  assert.match(guard, /identityTeamGoogleEgressConsent/);
  assert.match(guard, /ai_video_reference_team_precomposition_required/);
  assert.match(guard, /ai_video_reference_team_google_consent_required/);
  assert.match(guard, /ai_video_reference_team_single_group_image_required/);

  for (const relativePath of [
    "lib/aiVideoProviderGoogleVeo.ts",
    "lib/aiVideoProviderGoogleOmni.ts",
  ]) {
    const provider = read(relativePath);
    const guardCall = provider.indexOf(
      "assertAiVideoReferenceTeamGoogleEgress(args)",
    );
    const googleClient = provider.indexOf("new GoogleGenAI", guardCall);
    assert.ok(guardCall > 0, `${relativePath}: garde réseau`);
    assert.ok(googleClient > guardCall, `${relativePath}: aucun egress avant gardes`);
  }
});

test("la garde réseau refuse à l’exécution une équipe brute, non consentie ou multiple", () => {
  const data = Buffer.alloc(96, 31).toString("base64");
  const request = normalizeAiMediaGenerationRequest({
    requestId: "team-google-egress-runtime-guard",
    kind: "video",
    subjectSource: "profile",
    identityMode: "reference_team",
    identityConsent: true,
    teamVideoMode: "cinematic",
    teamVideoVeoConsent: true,
    inspirationImages: [
      { mimeType: "image/jpeg", data },
      { mimeType: "image/jpeg", data },
    ],
    source: "studio",
  });

  assert.throws(
    () => assertAiVideoReferenceTeamGoogleEgress({ request }),
    /precomposition_required/,
  );
  assert.throws(
    () =>
      assertAiVideoReferenceTeamGoogleEgress({
        request,
        identityTeamPrecomposed: true,
      }),
    /google_consent_required/,
  );
  assert.throws(
    () =>
      assertAiVideoReferenceTeamGoogleEgress({
        request,
        identityTeamPrecomposed: true,
        identityTeamGoogleEgressConsent: true,
      }),
    /single_group_image_required/,
  );
  assert.doesNotThrow(() =>
    assertAiVideoReferenceTeamGoogleEgress({
      request: { ...request, inspirationImages: [request.inspirationImages[0]!] },
      identityTeamPrecomposed: true,
      identityTeamGoogleEgressConsent: true,
    }),
  );
});

test("la direction Veo impose une scène animée continue sans diaporama ni altération d’équipe", () => {
  const veo = read("lib/aiVideoProviderGoogleVeo.ts");
  const server = read("lib/aiMediaGenerationServer.ts");
  const providerContract = read("lib/aiMediaVideoProviderContract.ts");

  assert.match(veo, /one continuous take/);
  assert.match(veo, /no still\/freeze\/slideshow\/pan-zoom\/reset\/cut/);
  assert.match(
    providerContract,
    /group=\$\{[\s\S]*?args\.identityTeamMemberCount === 3 \? 3 : 2[\s\S]*?\} adults/,
  );
  assert.match(providerContract, /no merge\/omit\/duplicate\/swap/);
  assert.match(veo, /FRAME medium-wide\/full heads/);
  assert.match(veo, /OPENING: requested action moves at frame 1/);
  assert.match(veo, /MIDDLE: new proof step; no opening replay/);
  assert.match(veo, /FINAL: same task reaches requested result/);
  assert.match(
    veo,
    /Continue prior frame:[\s\S]*?no intro\/reset\/recap\/cut/,
  );
  assert.match(server, /jamais un collage, un écran partagé, des cartes portrait ni un diaporama/);
  assert.match(server, /regards, expressions, gestes, pas, interactions et mouvements de caméra naturels/);
});

test("Veo sépare strictement les dialogues natifs et la voix off sans inférer le genre réel", () => {
  const veo = read("lib/aiVideoProviderGoogleVeo.ts");
  const contracts = read("lib/aiMediaGenerationContracts.ts");
  const dialogue = read("lib/aiMediaDialogue.ts");

  assert.match(contracts, /teamVideoSpeechMode: AiMediaTeamVideoSpeechMode/);
  assert.match(contracts, /teamVideoSpeechMode !== "characters"/);
  assert.match(veo, /buildGoogleVideoTeamSpeechDirection/);
  assert.match(veo, /resolveAiMediaDialogueSequence/);
  assert.match(dialogue, /value: scene\.spokenLine \|\| scene\.body \|\| scene\.title \|\| args\.headline/);
  assert.match(dialogue, /usedSignatures: used/);
  assert.match(dialogue, /const line = completeAiMediaSpeechSentence\(selected, args\.language\);\s*used\.add\(aiMediaDialogueSignature\(line\)\)/);
  assert.doesNotMatch(veo, /selectAiMediaDialogueLine|usedDialogue/);
  assert.doesNotMatch(veo, /\["On s’y met \?", "Avec plaisir\."\]/);
  assert.match(veo, /VOICE-OVER: people stay silent with closed mouths/);
  assert.match(veo, /no native speech, lip-sync, vocalisation/);
  assert.match(veo, /DIALOGUE: recurring character lip-syncs once 0\.2–\$\{speechEnd\}s/);
  assert.match(veo, /DIALOGUE: Person \$\{firstSpeaker\} left-to-right lip-syncs once/);
  assert.match(veo, /const firstLine = resolveAiMediaDialogueSequence\(\{[\s\S]*?\}\)\[index\]/);
  assert.match(veo, /Then mouth closed\/silent/);
  assert.match(veo, /No repeat\/old line\/narrator\/music\/cloning/);
  assert.match(veo, /stable adult synthetic voice/);
  assert.match(veo, /narrator\/music/);

  const requiredPosition = veo.indexOf("const requiredSections = () => [");
  const subjectPosition = veo.indexOf('"SUBJECT: see USER;', requiredPosition);
  const inlineSubjectPosition = veo.indexOf("`SUBJECT: ${subjectSource}", requiredPosition);
  const userPosition = veo.indexOf("`USER: ${userDirection}", requiredPosition);
  const referencePosition = veo.indexOf("`REFERENCE: ${compactGeneratedDirections", requiredPosition);
  const actPosition = veo.indexOf("`ACT: ${promptSnippet(sequenceDirection", requiredPosition);
  const noTextPosition = veo.indexOf('"NO VISUAL TEXT:', requiredPosition);
  const speechPosition = veo.indexOf("speechDirection,", requiredPosition);
  const parametersPosition = veo.indexOf("`PARAMS: ${selectedParameters}", requiredPosition);
  assert.ok(requiredPosition > 0, "contrat critique présent");
  assert.ok(subjectPosition > requiredPosition, "sujet prioritaire présent");
  assert.ok(inlineSubjectPosition > subjectPosition, "sujet non dupliqué ou explicitement inclus");
  assert.ok(userPosition > inlineSubjectPosition, "consigne après le sujet");
  assert.ok(referencePosition > userPosition, "rôle des références après la consigne");
  assert.ok(actPosition > referencePosition, "action de l’acte après la référence");
  assert.ok(noTextPosition > actPosition, "anti-texte avant le dialogue");
  assert.ok(speechPosition > noTextPosition, "dialogue après l’anti-texte");
  assert.ok(parametersPosition > speechPosition, "réglages après le dialogue");
});

test("le cadrage vidéo protège la tête lors du recadrage carré", () => {
  const veo = read("lib/aiVideoProviderGoogleVeo.ts");
  const composer = read("lib/aiMediaGeneratedVideo.ts");
  const copywriter = read("lib/aiMediaCopywriter.ts");

  assert.match(veo, /buildGoogleVideoFramingDirection/);
  assert.match(veo, /Stable medium-wide shot, never extreme close-up/);
  assert.match(veo, /complete hairline, entire head, chin, shoulders and upper torso/);
  assert.match(veo, /FINAL 1:1 SAFE FRAME/);
  assert.match(composer, /args\.width === args\.height[\s\S]*?\? "0"/);
  assert.match(composer, /crop=\$\{args\.width\}:\$\{args\.height\}:\(in_w-out_w\)\/2:\$\{verticalCropY\}/);
  assert.match(copywriter, /spokenLine/);
  assert.match(copywriter, /spokenReply/);
  assert.match(copywriter, /directement liée au sujet central exact et à l'action demandée/);
});

test("le montage audio préserve le dialogue natif sans jamais recoller un TTS sur les lèvres", () => {
  const composer = read("lib/aiMediaGeneratedVideo.ts");
  const server = read("lib/aiMediaGenerationServer.ts");

  assert.match(composer, /AiMediaNativeAudioMode = "ambience" \| "dialogue" \| "mute"/);
  assert.match(composer, /args\.nativeAudioMode === "dialogue"[\s\S]*?"1\.0"/);
  assert.match(composer, /args\.nativeAudioMode === "dialogue"[\s\S]*?"0\.035"/);
  assert.match(composer, /ai_original_video_dialogue_narration_conflict/);
  assert.doesNotMatch(composer, /throw new Error\("ai_original_video_native_dialogue_missing"\)/,
    "une vidéo décodable sans piste native reste disponible à vérifier");
  assert.match(composer, /sourceHasNativeAudio = probes\.some\(\(probe\) => probe\.hasAudio\)/,
    "une piste native présente dans un seul segment doit être conservée");
  assert.match(composer, /args\.clipHasNativeAudio\?\.\[index\] === false[\s\S]*?anullsrc/,
    "seul le segment dépourvu de piste reçoit du silence technique");
  assert.match(
    composer,
    /const nativeAudioMode = args\.narration\s*\? "mute"\s*:\s*requestedNativeAudioMode/,
    "une voix off coupe toujours l'audio natif Veo pour empêcher une seconde voix en fond",
  );
  assert.doesNotMatch(server, /auditAiMediaNativeDialogueWithGoogle/);
  assert.doesNotMatch(server, /native_character_dialogue_qa_(?:rejected_native_audio_muted|unavailable_native_audio_preserved)/);
  assert.match(
    server,
    /nativeCharacterDialoguePreserved\s*=\s*characterDialogueRequested &&\s*!characterDialogueProviderFallback/,
  );
  assert.doesNotMatch(server, /character_dialogue_fallback_narration/);
  assert.doesNotMatch(server, /character_dialogue_audio_fallback/);
  assert.doesNotMatch(server, /identity_team_character_dialogue_fallback_voiceover/);
  assert.doesNotMatch(server, /auditAiMediaNativeDialogueWithGoogle/);
  assert.match(server, /policy: "provider_output"/);
  assert.doesNotMatch(server, /nativeDialogueDelivery\.status === "blocked"/);
  assert.doesNotMatch(server, /throw new AiMediaNativeDialogueVerificationUnavailableError/);
  assert.doesNotMatch(server, /ai_media_character_dialogue_quality_unverified/);
  assert.match(server, /minimalNativeDialogueSucceeded/);
  assert.match(server, /video_composition_minimal_native_dialogue/);
  assert.match(server, /identity_team_character_dialogue_unavailable_silent_motion/);
  assert.match(
    server,
    /video_composition_fallback[\s\S]*?nativeAudioMode: "mute"/,
  );
  assert.match(
    server,
    /nativeAudioMode: nativeStudioVideo \|\| nativeCharacterDialoguePreserved \|\| nativeVoiceoverPreserved\s*\? "dialogue"\s*:\s*"mute"/,
    "new native Studio audio is preserved while legacy unwanted speech keeps its existing policy",
  );
  assert.match(server, /video_composition_silent_fallback/);
  assert.match(server, /nativeAudioMode: "mute"/);
  assert.match(server, /native_character_dialogue_preserved/);
  assert.match(server, /quality_assurance/);
  assert.doesNotMatch(server, /inspectAiMediaVideoBufferLocally/);
  assert.match(server, /inrcy\/video-composer-v7-edge-to-edge/);
  assert.doesNotMatch(server, /caption-band|videoCaptionLayout/);
  assert.doesNotMatch(composer, /caption-band|captionLayout|pad=.*020617/);
  assert.doesNotMatch(server, /await measure\("video_local_quality_check"/);
});
