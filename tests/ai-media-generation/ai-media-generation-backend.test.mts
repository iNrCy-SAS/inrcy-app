import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import {
  AiMediaRequestValidationError,
  normalizeAiMediaGenerationRequest,
} from "../../lib/aiMediaGenerationContracts.ts";
import { bufferFromUint8ArrayView } from "../../lib/aiMediaBuffer.ts";
import { cleanAiMediaProfilePhone } from "../../lib/aiMediaVisibleContact.ts";
import { getAiMediaVideoSegmentDurations } from "../../lib/aiMediaVideoTimeline.ts";
import { resolveVeoApiBackend, resolveVeoModelCandidates, resolveVeoVertexClientOptions } from "../../lib/aiVideoReliability.ts";
import { getMetaImageMotionDuration, META_IMAGE_SOUNDTRACK_ASSET_SECONDS } from "../../lib/metaImageMotionTiming.ts";
import {
  AI_MEDIA_SOUNDTRACKS,
  LEGACY_AI_MEDIA_SOUNDTRACKS,
  selectAiMediaSoundtrack,
} from "../../lib/aiMediaSoundtrackCatalog.ts";
import {
  buildAiMediaNarrationFallback,
  getAiMediaLanguageCopy,
} from "../../lib/aiMediaLanguage.ts";

const ROOT = process.cwd();
const read = (relativePath: string) =>
  readFileSync(path.join(ROOT, relativePath), "utf8");
const readPromptArchitecture = () =>
  [
    "lib/aiMediaGenerationPrompt.ts",
    "lib/aiMediaPromptShared.ts",
    "lib/aiMediaImageGenerationPrompt.ts",
    "lib/aiMediaVideoGenerationPrompt.ts",
    "lib/aiMediaVideoPromptModules.ts",
    "lib/aiMediaModificationPrompt.ts",
    "lib/aiMediaPromptOutputSpec.ts",
  ]
    .map(read)
    .join("\n");

test("le contrat réduit les options au média demandé", () => {
  const inspirationData = Buffer.alloc(96, 7).toString("base64");
  const image = normalizeAiMediaGenerationRequest({
    requestId: "media-request-0001",
    kind: "image",
    subjectSource: "publication",
    idea: "Présenter le nouveau menu de printemps",
    withText: true,
    textKeywords: [
      " printemps ",
      "Nouveauté",
      "nouveauté",
      "menu",
      "local",
      "gourmand",
      "réservation",
      "en trop",
    ],
    withMusic: true,
    withNarration: true,
    source: "booster",
  });
  assert.equal(image.withText, true);
  assert.deepEqual(image.textKeywords, [
    "printemps",
    "Nouveauté",
    "menu",
    "local",
    "gourmand",
    "réservation",
  ]);
  assert.equal(image.withMusic, false);
  assert.equal(image.withNarration, false);
  assert.equal(image.narrationVoice, null);
  assert.equal(image.narrationVoiceVariant, null);
  assert.equal(image.format, "square");
  assert.equal(image.typology, "service");
  assert.equal(image.visualStyle, "brand");
  assert.equal(image.imageStyle, "photo");
  assert.equal(image.shotType, "auto");
  assert.equal(image.peopleMode, "auto");
  assert.equal(image.creativity, "faithful");
  assert.equal(image.useBrandColors, true);
  assert.equal(image.logoMode, "discreet");
  assert.equal(image.videoEngine, null);
  assert.equal(image.aiInstruction, "");
  assert.equal(image.videoCharacterMode, "auto");
  assert.equal(image.identityConsent, false);
  assert.equal(image.teamVideoMode, "montage");
  assert.equal(image.teamVideoSpeechMode, "voiceover");
  assert.equal(image.teamVideoVeoConsent, false);
  assert.deepEqual(image.inspirationImages, []);

  const video = normalizeAiMediaGenerationRequest({
    requestId: "media-request-0002",
    kind: "video",
    subjectSource: "custom",
    idea: "Montrer le savoir-faire de l'atelier",
    withText: true,
    withMusic: true,
    withNarration: true,
    narrationVoice: "male",
    narrationVoiceVariant: "Orus",
    format: "story",
    typology: "showcase",
    visualStyle: "dynamic",
    imageStyle: "three_d",
    shotType: "wide",
    peopleMode: "team",
    creativity: "bold",
    useBrandColors: false,
    logoMode: "visible",
    durationSeconds: 20,
    identityConsent: true,
    inspirationImages: [
      { mimeType: "image/jpeg", data: inspirationData },
      { mimeType: "image/png", data: inspirationData },
      { mimeType: "image/webp", data: inspirationData },
    ],
    source: "studio",
  });
  assert.equal(video.withText, true);
  assert.equal(video.withMusic, true);
  assert.equal(video.withNarration, true);
  assert.equal(video.narrationVoice, "male");
  assert.equal(video.narrationVoiceVariant, "Orus");
  assert.equal(video.format, "story");
  assert.equal(video.typology, "showcase");
  assert.equal(video.visualStyle, "dynamic");
  assert.equal(video.imageStyle, "three_d");
  assert.equal(video.shotType, "wide");
  assert.equal(video.peopleMode, "team");
  assert.equal(video.creativity, "bold");
  assert.equal(video.useBrandColors, false);
  assert.equal(video.logoMode, "visible");
  assert.equal(video.videoEngine, "omni");
  assert.equal(video.videoCharacterMode, "auto");
  assert.equal(video.identityConsent, false);
  assert.equal(video.teamVideoMode, "montage");
  assert.equal(video.teamVideoSpeechMode, "voiceover");
  assert.equal(video.teamVideoVeoConsent, false);
  assert.equal(video.durationSeconds, 20);
  assert.equal(video.inspirationImages.length, 3);
  assert.deepEqual(
    video.inspirationImages.map((item) => item.mimeType),
    ["image/jpeg", "image/png", "image/webp"]
  );
  const veoVideo = normalizeAiMediaGenerationRequest({
    requestId: "media-request-veo-fast",
    kind: "video",
    subjectSource: "profile",
    videoEngine: "veo",
    source: "studio",
  });
  assert.equal(veoVideo.videoEngine, "veo");
  assert.equal(veoVideo.narrationVoice, null);
  const legacyVoiceVideo = normalizeAiMediaGenerationRequest({
    requestId: "media-request-default-voice",
    kind: "video",
    subjectSource: "profile",
    withNarration: true,
    source: "studio",
  });
  assert.equal(legacyVoiceVideo.narrationVoice, "female");
  assert.equal(legacyVoiceVideo.narrationVoiceVariant, null);
  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-request-bad-voice",
        kind: "video",
        subjectSource: "profile",
        withNarration: true,
        narrationVoice: "robot",
        source: "studio",
      }),
    AiMediaRequestValidationError
  );
  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-request-wrong-voice-variant",
        kind: "video",
        subjectSource: "profile",
        withNarration: true,
        narrationVoice: "male",
        narrationVoiceVariant: "Aoede",
        source: "studio",
      }),
    AiMediaRequestValidationError
  );
  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-request-bad-engine",
        kind: "video",
        subjectSource: "profile",
        videoEngine: "standard",
        source: "studio",
      }),
    AiMediaRequestValidationError
  );
  const genericImageReference = normalizeAiMediaGenerationRequest({
    requestId: "media-request-image-ref",
    kind: "image",
    subjectSource: "profile",
    inspirationImages: [{ mimeType: "image/jpeg", data: inspirationData }],
    source: "studio",
  });
  assert.equal(genericImageReference.identityMode, "auto");
  assert.equal(genericImageReference.identityConsent, false);
  assert.equal(genericImageReference.inspirationImages.length, 1);
  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-request-six-refs",
        kind: "video",
        subjectSource: "profile",
        inspirationImages: Array.from({ length: 6 }, () => ({
          mimeType: "image/jpeg",
          data: inspirationData,
        })),
        source: "studio",
      }),
    AiMediaRequestValidationError
  );

  const essentialReferences = normalizeAiMediaGenerationRequest({
    requestId: "media-essential-role-aware",
    inputMode: "essential",
    kind: "video",
    subjectSource: "profile",
    peopleMode: "team",
    identityMode: "reference_team",
    identityConsent: true,
    teamVideoSpeechMode: "characters",
    teamVideoVeoConsent: true,
    inspirationImages: [
      {
        mimeType: "image/jpeg",
        data: inspirationData,
        role: "character",
        characterIndex: 1,
      },
      {
        mimeType: "image/png",
        data: inspirationData,
        role: "character",
        characterIndex: 2,
      },
      { mimeType: "image/webp", data: inspirationData, role: "environment" },
      { mimeType: "image/png", data: inspirationData, role: "product" },
    ],
    source: "studio",
  });
  assert.equal(essentialReferences.inputMode, "essential");
  assert.equal(essentialReferences.inspirationImages.length, 4);
  assert.deepEqual(
    essentialReferences.inspirationImages.map((item) => item.role),
    ["character", "character", "environment", "product"]
  );
  assert.deepEqual(
    essentialReferences.inspirationImages
      .filter((item) => item.role === "character")
      .map((item) => item.characterIndex),
    [1, 2]
  );
  assert.equal(essentialReferences.teamVideoMode, "cinematic");
  assert.equal(essentialReferences.teamVideoSpeechMode, "characters");
  assert.equal(essentialReferences.videoEngine, "veo");
  assert.equal(essentialReferences.withNarration, false);

  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-essential-duplicate-person",
        inputMode: "essential",
        kind: "image",
        subjectSource: "profile",
        peopleMode: "team",
        identityMode: "reference_team",
        identityConsent: true,
        inspirationImages: [
          {
            mimeType: "image/jpeg",
            data: inspirationData,
            role: "character",
            characterIndex: 1,
          },
          {
            mimeType: "image/png",
            data: inspirationData,
            role: "character",
            characterIndex: 1,
          },
        ],
        source: "studio",
      }),
    /Chaque média Personnage doit occuper un emplacement distinct/
  );
  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-request-0060",
        kind: "video",
        subjectSource: "profile",
        durationSeconds: 60,
        source: "studio",
      }),
    AiMediaRequestValidationError
  );

  const profile = normalizeAiMediaGenerationRequest({
    requestId: "media-request-0003",
    kind: "image",
    subjectSource: "profile",
    idea: "Ce texte doit être ignoré au profit du profil",
    withText: false,
    textKeywords: ["ne doit pas rester"],
    source: "studio",
  });
  assert.equal(profile.subjectSource, "profile");
  assert.equal(profile.idea, "Ce texte doit être ignoré au profit du profil");
  assert.deepEqual(profile.textKeywords, []);
  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        kind: "image",
        subjectSource: "custom",
        idea: "x",
      }),
    AiMediaRequestValidationError
  );
});

test("le mode cinématique anime toute identité référencée et protège l’egress d’équipe", () => {
  const inspirationData = Buffer.alloc(96, 17).toString("base64");
  const references = [
    { mimeType: "image/jpeg", data: inspirationData },
    { mimeType: "image/png", data: inspirationData },
  ];

  const withoutGoogleConsent = normalizeAiMediaGenerationRequest({
    requestId: "media-team-cinematic-without-google-consent",
    kind: "video",
    subjectSource: "profile",
    identityMode: "reference_team",
    identityConsent: true,
    teamVideoMode: "cinematic",
    inspirationImages: references,
    source: "studio",
  });
  assert.equal(withoutGoogleConsent.teamVideoMode, "cinematic");
  assert.equal(withoutGoogleConsent.teamVideoSpeechMode, "voiceover");
  assert.equal(withoutGoogleConsent.teamVideoVeoConsent, false);

  const cinematic = normalizeAiMediaGenerationRequest({
    requestId: "media-team-cinematic-with-google-consent",
    kind: "video",
    subjectSource: "profile",
    identityMode: "reference_team",
    identityConsent: true,
    teamVideoMode: "cinematic",
    teamVideoSpeechMode: "characters",
    teamVideoVeoConsent: true,
    withNarration: true,
    narrationVoice: "male",
    inspirationImages: references,
    source: "studio",
  });
  assert.equal(cinematic.teamVideoMode, "cinematic");
  assert.equal(cinematic.teamVideoSpeechMode, "characters");
  assert.equal(cinematic.teamVideoVeoConsent, true);
  assert.equal(cinematic.withNarration, false);
  assert.equal(cinematic.narrationVoice, null);

  const cinematicVoiceover = normalizeAiMediaGenerationRequest({
    requestId: "media-team-cinematic-voiceover",
    kind: "video",
    subjectSource: "profile",
    identityMode: "reference_team",
    identityConsent: true,
    teamVideoMode: "cinematic",
    teamVideoSpeechMode: "voiceover",
    teamVideoVeoConsent: true,
    withNarration: true,
    narrationVoice: "male",
    inspirationImages: references,
    source: "studio",
  });
  assert.equal(cinematicVoiceover.teamVideoSpeechMode, "voiceover");
  assert.equal(cinematicVoiceover.withNarration, true);
  assert.equal(cinematicVoiceover.narrationVoice, "male");

  const image = normalizeAiMediaGenerationRequest({
    requestId: "media-team-image-cinematic-ignored",
    kind: "image",
    subjectSource: "profile",
    identityMode: "reference_team",
    identityConsent: true,
    teamVideoMode: "cinematic",
    teamVideoSpeechMode: "characters",
    teamVideoVeoConsent: true,
    inspirationImages: references,
    source: "studio",
  });
  assert.equal(image.teamVideoMode, "montage");
  assert.equal(image.teamVideoSpeechMode, "voiceover");
  assert.equal(image.teamVideoVeoConsent, false);

  const professionalCinematic = normalizeAiMediaGenerationRequest({
    requestId: "media-professional-cinematic",
    kind: "video",
    subjectSource: "profile",
    peopleMode: "solo",
    identityMode: "professional",
    identityConsent: true,
    teamVideoMode: "cinematic",
    teamVideoSpeechMode: "characters",
    teamVideoVeoConsent: true,
    withNarration: true,
    inspirationImages: [references[0]],
    source: "studio",
  });
  assert.equal(professionalCinematic.teamVideoMode, "cinematic");
  assert.equal(professionalCinematic.teamVideoSpeechMode, "characters");
  assert.equal(professionalCinematic.teamVideoVeoConsent, false);
  assert.equal(professionalCinematic.withNarration, false);

  const genericImageCinematic = normalizeAiMediaGenerationRequest({
    requestId: "media-generic-image-cinematic",
    kind: "video",
    subjectSource: "profile",
    peopleMode: "solo",
    identityMode: "auto",
    identityConsent: true,
    teamVideoMode: "cinematic",
    teamVideoSpeechMode: "characters",
    withNarration: true,
    inspirationImages: [references[0]],
    source: "studio",
  });
  assert.equal(genericImageCinematic.identityMode, "auto");
  assert.equal(genericImageCinematic.teamVideoMode, "cinematic");
  assert.equal(genericImageCinematic.teamVideoSpeechMode, "characters");
  assert.equal(genericImageCinematic.withNarration, false);

  const nonTeamVideo = normalizeAiMediaGenerationRequest({
    requestId: "media-non-team-cinematic-ignored",
    kind: "video",
    subjectSource: "profile",
    teamVideoMode: "cinematic",
    teamVideoSpeechMode: "characters",
    teamVideoVeoConsent: true,
    source: "studio",
  });
  assert.equal(nonTeamVideo.teamVideoMode, "montage");
  assert.equal(nonTeamVideo.teamVideoSpeechMode, "voiceover");
  assert.equal(nonTeamVideo.teamVideoVeoConsent, false);

  const montage = normalizeAiMediaGenerationRequest({
    requestId: "media-team-montage-characters-ignored",
    kind: "video",
    subjectSource: "profile",
    identityMode: "reference_team",
    identityConsent: true,
    teamVideoMode: "montage",
    teamVideoSpeechMode: "characters",
    inspirationImages: references,
    source: "studio",
  });
  assert.equal(montage.teamVideoSpeechMode, "voiceover");

  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-team-invalid-animation-mode",
        kind: "video",
        subjectSource: "profile",
        teamVideoMode: "faceswap",
        source: "studio",
      }),
    AiMediaRequestValidationError
  );
  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-team-invalid-speech-mode",
        kind: "video",
        subjectSource: "profile",
        identityMode: "reference_team",
        identityConsent: true,
        teamVideoMode: "cinematic",
        teamVideoSpeechMode: "voice-clone",
        inspirationImages: references,
        source: "studio",
      }),
    AiMediaRequestValidationError
  );
});

test("la consigne ponctuelle et l'identité image/vidéo sont normalisées sans casser les anciens appels", () => {
  const inspirationData = Buffer.alloc(96, 9).toString("base64");
  const normalizedInstruction = normalizeAiMediaGenerationRequest({
    requestId: "media-instruction-0001",
    kind: "image",
    subjectSource: "profile",
    aiInstruction: `  Plus\u0001    lumineux\r\n\r\n\r\nsans texte ${"x".repeat(
      700
    )}`,
    source: "studio",
  });
  assert.equal(normalizedInstruction.aiInstruction.includes("\u0001"), false);
  assert.equal(normalizedInstruction.aiInstruction.includes("  "), false);
  assert.equal(normalizedInstruction.aiInstruction.length, 726);
  assert.ok(normalizedInstruction.aiInstruction.length <= 2_400);

  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-professional-no-photo",
        kind: "video",
        subjectSource: "profile",
        peopleMode: "solo",
        videoCharacterMode: "professional",
        source: "studio",
      }),
    /photo du professionnel/
  );
  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-avatar-no-reference",
        kind: "video",
        subjectSource: "profile",
        peopleMode: "solo",
        videoCharacterMode: "brand_avatar",
        source: "studio",
      }),
    /dessin d.avatar|photo autorisée/
  );
  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "media-professional-no-consent",
        kind: "video",
        subjectSource: "profile",
        peopleMode: "solo",
        videoCharacterMode: "professional",
        inspirationImages: [{ mimeType: "image/jpeg", data: inspirationData }],
        source: "studio",
      }),
    /autoris/
  );

  const professional = normalizeAiMediaGenerationRequest({
    requestId: "media-professional-consent",
    kind: "video",
    subjectSource: "profile",
    peopleMode: "solo",
    videoCharacterMode: "professional",
    identityConsent: true,
    inspirationImages: [{ mimeType: "image/jpeg", data: inspirationData }],
    source: "studio",
  });
  assert.equal(professional.videoCharacterMode, "professional");
  assert.equal(professional.identityMode, "professional");
  assert.equal(professional.identityConsent, true);
  assert.equal(professional.inspirationImages.length, 1);

  const noPeople = normalizeAiMediaGenerationRequest({
    requestId: "media-no-people-identity",
    kind: "video",
    subjectSource: "profile",
    peopleMode: "none",
    videoCharacterMode: "professional",
    identityConsent: true,
    inspirationImages: [{ mimeType: "image/jpeg", data: inspirationData }],
    source: "studio",
  });
  // Une référence personnage impérative est un contrat d'identité, même si un
  // ancien appelant envoie encore peopleMode="none". Elle ne doit jamais être
  // neutralisée ni remplacée par un personnage générique.
  assert.equal(noPeople.peopleMode, "auto");
  assert.equal(noPeople.videoCharacterMode, "professional");
  assert.equal(noPeople.identityMode, "professional");
  assert.equal(noPeople.identityConsent, true);
  assert.equal(noPeople.inspirationImages.length, 1);
  assert.equal(
    noPeople.identityReferenceSetId,
    "legacy:media-no-people-identity"
  );

  assert.throws(
    () =>
      normalizeAiMediaGenerationRequest({
        requestId: "image-professional-no-consent",
        kind: "image",
        subjectSource: "profile",
        peopleMode: "solo",
        identityMode: "professional",
        inspirationImages: [{ mimeType: "image/jpeg", data: inspirationData }],
        source: "studio",
      }),
    /autoris/
  );
  const professionalImage = normalizeAiMediaGenerationRequest({
    requestId: "image-professional-consent",
    kind: "image",
    subjectSource: "profile",
    peopleMode: "solo",
    identityMode: "professional",
    identityConsent: true,
    inspirationImages: [{ mimeType: "image/jpeg", data: inspirationData }],
    source: "studio",
  });
  assert.equal(professionalImage.identityMode, "professional");
  assert.equal(professionalImage.videoCharacterMode, "professional");
  assert.equal(professionalImage.identityConsent, true);
  assert.equal(professionalImage.inspirationImages.length, 1);
});

test("les 24 univers musicaux historiques gardent leurs versions natives de 8, 16 et 24 secondes", () => {
  const manifest = JSON.parse(
    read("assets/media-generation/soundtracks/manifest.json")
  ) as {
    generatedBy: string;
    tracks: Array<{
      id: string;
      soundtrackId: string;
      fileName: string;
      durationSeconds: number;
      sha256: string;
      sizeBytes: number;
      license: string;
    }>;
  };

  assert.equal(LEGACY_AI_MEDIA_SOUNDTRACKS.length, 24);
  assert.equal(new Set(LEGACY_AI_MEDIA_SOUNDTRACKS.map((item) => item.id)).size, 24);
  assert.equal(manifest.generatedBy, "inrcy-procedural-synth");
  assert.equal(manifest.tracks.length, 72);
  assert.equal(new Set(manifest.tracks.map((track) => track.id)).size, 72);
  assert.equal(new Set(manifest.tracks.map((track) => track.sha256)).size, 72);
  assert.deepEqual(
    Array.from(
      manifest.tracks.reduce((counts, track) => {
        counts.set(
          track.durationSeconds,
          (counts.get(track.durationSeconds) || 0) + 1,
        );
        return counts;
      }, new Map<number, number>()),
    ),
    [
      [8, 24],
      [16, 24],
      [24, 24],
    ],
  );
  for (const soundtrackId of LEGACY_AI_MEDIA_SOUNDTRACKS.map((item) => item.id)) {
    assert.deepEqual(
      manifest.tracks
        .filter((track) => track.soundtrackId === soundtrackId)
        .map((track) => track.durationSeconds),
      [8, 16, 24],
    );
  }
  assert.equal(
    selectAiMediaSoundtrack("atelier artisan savoir-faire", {
      selectionKey: "generation-stable",
    }).id,
    selectAiMediaSoundtrack("atelier artisan savoir-faire", {
      selectionKey: "generation-stable",
    }).id,
  );
  const variedWorkshopTracks = new Set(
    Array.from({ length: 16 }, (_, index) =>
      selectAiMediaSoundtrack("atelier artisan savoir-faire", {
        selectionKey: `generation-${index}`,
      }).id,
    ),
  );
  assert.ok(variedWorkshopTracks.size >= 2);
  const previousTrack = selectAiMediaSoundtrack("innovation digitale moderne", {
    selectionKey: "account-job",
  });
  const rotatedTrack = selectAiMediaSoundtrack("innovation digitale moderne", {
    selectionKey: "account-job",
    excludedIds: [previousTrack.id],
  });
  assert.notEqual(rotatedTrack.id, previousTrack.id);

  for (const track of manifest.tracks) {
    const buffer = readFileSync(
      path.join(ROOT, "assets/media-generation/soundtracks", track.fileName)
    );
    assert.equal(buffer.toString("ascii", 0, 4), "RIFF");
    assert.equal(buffer.toString("ascii", 8, 12), "WAVE");
    const channels = buffer.readUInt16LE(22);
    const sampleRate = buffer.readUInt32LE(24);
    const bitsPerSample = buffer.readUInt16LE(34);
    const dataBytes = buffer.readUInt32LE(40);
    const duration = dataBytes / (sampleRate * channels * (bitsPerSample / 8));
    assert.equal(duration, track.durationSeconds);
    assert.equal(track.sizeBytes, buffer.byteLength);
    assert.equal(track.license, "inrcy-original-procedural-v1");
    assert.equal(
      track.sha256,
      createHash("sha256").update(buffer).digest("hex")
    );
  }
});

test("les 30 arrangements instrumentaux sont versionnés avec leurs propres variantes WAV sans remplacer les pistes historiques", () => {
  const manifest = JSON.parse(read("assets/media-generation/soundtracks/v2/manifest.json")) as {
    tracks: Array<{ id: string; soundtrackId: string; fileName: string; durationSeconds: number; sizeBytes: number; sha256: string; license: string }>;
  };
  assert.equal(AI_MEDIA_SOUNDTRACKS.length, 30);
  assert.equal(new Set(AI_MEDIA_SOUNDTRACKS.map(track => track.id)).size, 30);
  assert.equal(manifest.tracks.length, 90);
  assert.equal(new Set(manifest.tracks.map(track => track.id)).size, 90);
  assert.equal(new Set(manifest.tracks.map(track => track.sha256)).size, 90);
  for (const definition of AI_MEDIA_SOUNDTRACKS) {
    assert.equal(definition.assetVersion, 2);
    assert.equal(definition.license, "inrcy-original-instrumental-v2");
    assert.ok(!LEGACY_AI_MEDIA_SOUNDTRACKS.some(track => track.id === definition.id));
    assert.deepEqual(manifest.tracks.filter(track => track.soundtrackId === definition.id).map(track => track.durationSeconds), [8, 16, 24]);
  }
  for (const track of manifest.tracks) {
    assert.equal(track.fileName, `${track.soundtrackId}-${track.durationSeconds}s.wav`);
    const bytes = readFileSync(path.join(ROOT, "assets/media-generation/soundtracks/v2", track.fileName));
    assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
    assert.equal(bytes.toString("ascii", 8, 12), "WAVE");
    assert.equal(bytes.readUInt32LE(40) / (bytes.readUInt32LE(24) * bytes.readUInt16LE(22) * bytes.readUInt16LE(34) / 8), track.durationSeconds);
    assert.equal(track.sizeBytes, bytes.byteLength);
    assert.equal(track.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(track.license, "inrcy-original-instrumental-v2");
  }
});

test("la rotation musicale est propre à chaque génération et évite l'historique du compte", () => {
  const server = read("lib/aiMediaGenerationServer.ts");
  const motionVideo = read("lib/instagramImageMotionVideo.ts");

  assert.match(server, /from\("ai_media_generation_jobs"\)/);
  assert.match(server, /eq\("account_id", args\.accountId\)/);
  assert.match(server, /eq\("media_kind", "video"\)/);
  assert.match(server, /limit: 8/);
  assert.match(server, /selectionKey: `\$\{args\.accountId\}:\$\{args\.jobId\}`/);
  assert.match(server, /excludedIds: recentSoundtrackIds/);
  assert.match(server, /durationSeconds,/);
  assert.match(
    motionVideo,
    /selectionKey: `\$\{args\.accountId\}:\$\{args\.publicationId\}:\$\{args\.placement\}`/,
  );
  assert.match(motionVideo, /durationSeconds: META_IMAGE_SOUNDTRACK_ASSET_SECONDS/);
  assert.equal(META_IMAGE_SOUNDTRACK_ASSET_SECONDS, 24, "Meta previews and photo videos must select the same original soundtrack asset");
  assert.match(motionVideo, /getMetaImageMotionDuration\(imageStoragePaths\.length, args\.placement\)/);
  for (const count of [1, 2, 3, 5]) {
    assert.equal(getMetaImageMotionDuration(count, "reel"), count * 3);
    assert.equal(getMetaImageMotionDuration(count, "story"), 4);
  }
});

test("le prompt donne à GPT Image le sujet, l’ADN, l’identité autorisée et le logo officiel", () => {
  const source = readPromptArchitecture();
  const dna = read("lib/aiMediaBusinessDna.ts");
  assert.match(
    source,
    /AI_MEDIA_PROMPT_VERSION =\s*\n?\s*"media-v28-global-media-rules"/
  );
  assert.match(source, /CONTRAT GÉNÉRER IMAGE/);
  assert.match(source, /SUJET CENTRAL OBLIGATOIRE/);
  assert.match(source, /CONSIGNE DE RÉALISATION PRIORITAIRE/);
  assert.match(source, /getAiMediaImageQualityBar/);
  assert.match(source, /image digne d’une campagne de marque/);
  assert.match(source, /point focal fort, une profondeur en plusieurs plans/);
  assert.match(source, /accessoires aléatoires/);
  assert.match(source, /buildAiMediaBusinessDnaPayload/);
  assert.match(source, /ADN PROFESSIONNEL AUTORISÉ/);
  assert.match(
    source,
    /Couleurs de marque à utiliser uniquement comme accents dans la lumière, les matières et le décor/
  );
  assert.match(
    source,
    /référence(?:s)? obligatoires? de personnages|RÉFÉRENCE OBLIGATOIRE — PERSONNAGE/,
  );
  assert.match(source, /environmentReferences/);
  assert.match(source, /productReferences/);
  assert.match(source, /logo officiel/);
  assert.match(source, /Aucune photo de Médiathèque/);
  assert.match(
    source,
    /imaginer une scène originale strictement adaptée au sujet actuel/
  );
  assert.match(
    source,
    /Respecter fidèlement sa forme, ses proportions, ses couleurs et son orthographe/
  );
  assert.match(source, /TEXTE IA CONTEXTUALISÉ/);
  assert.match(source, /Interdiction de recopier cette phrase/);
  assert.match(source, /request\.textKeywords/);
  assert.match(source, /HISTORIQUE RÉCENT À NE PAS COPIER/);
  assert.match(dna, /interventionZones/);
  assert.match(dna, /customerTypologies/);
  assert.match(dna, /openingHours/);
  assert.match(dna, /preferredVocabulary/);
  assert.match(dna, /technicalityLevel/);
  assert.match(dna, /humorLevel/);
  assert.doesNotMatch(dna, /business\.phone|business\.email/);
  assert.match(source, /Ne jamais inventer de prix, promotion, certification/);
  assert.match(source, /DIRECTION ARTISTIQUE IMAGE|MODULE STYLE ET RÉALISATION/);
  assert.match(source, /FORMAT ET ZONES SÛRES/);
  assert.match(source, /Palette créative libre/);
  assert.match(
    source,
    /Ne jamais couper un mot, un visage, le logo ou le sujet principal/
  );
  assert.doesNotMatch(source, /exactement pensée pour 8 secondes/);
  assert.match(source, /AI_MEDIA_FORMAT_SPECS/);
});

test("une demande de téléphone utilise le profil local sans exposer ses coordonnées au moteur", () => {
  const prompt = readPromptArchitecture();
  const server = read("lib/aiMediaGenerationServer.ts");
  const detector = read("lib/aiMediaVisibleContact.ts");
  const composer = read("lib/aiMediaImageContactComposer.ts");

  assert.match(server, /cleanAiMediaProfilePhone\(profile\.business\.phone\)/);
  assert.match(
    server,
    /buildAiMediaImageProviderRequest\(\{[\s\S]*?officialLogo,/
  );
  assert.match(server, /profile_phone_display_applied/);
  assert.match(detector, /isAiMediaProfilePhoneDisplayRequested/);
  assert.equal(cleanAiMediaProfilePhone("+243981837026 / +8618666071730"), "+243981837026 / +8618666071730");
  assert.equal(cleanAiMediaProfilePhone("+243981837026 / numéro inventé"), "");
  assert.match(
    prompt,
    /produire exclusivement le fond sans texte, chiffre, téléphone/
  );
  assert.doesNotMatch(prompt, /profile\.business\.phone/);
  assert.match(composer, /wrapWholeWords/);
  assert.match(composer, /parseCtaPhoneNumbers\(args\.phone\)/);
});

test("les textes d’image guidée sont composés localement et jamais dessinés par le fournisseur", () => {
  const server = read("lib/aiMediaGenerationServer.ts");
  const prompt = readPromptArchitecture();
  const renderer = read("lib/aiMediaBrandRenderer.ts");

  const syntax = ts.createSourceFile("aiMediaGenerationServer.ts", server, ts.ScriptTarget.Latest, true);
  const initializers: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
        node.name.text === "useDeterministicImageComposition" && node.initializer) {
      initializers.push(node.initializer.getText(syntax));
    }
    ts.forEachChild(node, visit);
  };
  visit(syntax);
  assert.equal(initializers.length, 1);
  const cases = [
    { label: "guided exact text", free: false, kind: "image", operation: "generate", text: true, contact: false, explicit: false, expected: true },
    { label: "guided exact contact", free: false, kind: "image", operation: "generate", text: false, contact: true, explicit: false, expected: true },
    { label: "guided image without copy", free: false, kind: "image", operation: "generate", text: false, contact: false, explicit: false, expected: false },
    { label: "Free Texts ON uses the local composer", free: true, kind: "image", operation: "generate", text: true, contact: false, explicit: true, expected: true },
    { label: "Free Texts OFF keeps provider copy suppressed", free: true, kind: "image", operation: "generate", text: false, contact: false, explicit: true, expected: true },
    { label: "legacy Free image remains unchanged", free: true, kind: "image", operation: "generate", text: true, contact: false, explicit: false, expected: false },
    { label: "Modifier keeps text corrections in its edit prompt", free: false, kind: "image", operation: "modify", text: true, contact: true, explicit: false, expected: false },
    { label: "Free Modifier cannot invoke this composer", free: true, kind: "image", operation: "modify", text: true, contact: true, explicit: true, expected: false },
    { label: "video never invokes the image composer", free: false, kind: "video", operation: "generate", text: true, contact: true, explicit: true, expected: false },
  ];
  for (const entry of cases) {
    assert.equal(vm.runInNewContext(`(${initializers[0]})`, {
      isFreeCreation: entry.free,
      providerRequest: { operation: entry.operation, kind: entry.kind, withText: entry.text },
      useExactContactComposition: entry.contact,
      explicitImageTextControls: entry.explicit,
    }), entry.expected, entry.label);
  }
  assert.match(
    server,
    /deferVisibleElementsToComposer: useDeterministicImageComposition/
  );
  assert.match(server, /composeAiMediaBrandedImage\(\{/);
  assert.match(server, /deterministic_image_composition_applied/);
  assert.match(
    prompt,
    /produire exclusivement le fond sans texte, chiffre, téléphone/
  );
  assert.match(renderer, /renderAiMediaVideoOverlay\(copyArgs\)/);
  assert.match(renderer, /buildImageBrandOverlays\(\{ \.\.\.args, input: imageWithCopy \}\)/);
  assert.match(
    renderer,
    /\.composite\(\[\{ input: overlay, left: 0, top: 0 \}\]\)/
  );
});

test("les médias IA verrouillent les textes visibles et la narration dans la langue du profil", () => {
  const languages = [
    "fr",
    "en",
    "es",
    "it",
    "de",
    "nl",
    "pt",
    "th",
    "zh",
  ] as const;
  for (const language of languages) {
    const copy = getAiMediaLanguageCopy(language);
    assert.ok(
      copy.headlines.service.length >= 3,
      `${language}: accroche de secours`
    );
    assert.ok(copy.ctas.appeler.length >= 3, `${language}: CTA Appeler`);
    assert.ok(
      copy.supportingTitle.length >= 3,
      `${language}: scène de secours`
    );
    const narration = buildAiMediaNarrationFallback({
      language,
      company: "iNrCy",
      location: "Paris",
    });
    assert.match(narration, /iNrCy/);
    assert.match(narration, /Paris/);
  }

  assert.equal(getAiMediaLanguageCopy("en").ctas.appeler, "Call us");
  assert.equal(
    getAiMediaLanguageCopy("es").ctas.devis,
    "Solicite su presupuesto"
  );
  assert.equal(
    getAiMediaLanguageCopy("zh").headlines.recruitment,
    "加入我们的团队"
  );

  const prompt = readPromptArchitecture();
  const copywriter = read("lib/aiMediaCopywriter.ts");
  const creativePlan = read("lib/aiMediaCreativePlan.ts");
  const narration = read("lib/aiMediaNarration.ts");
  const server = read("lib/aiMediaGenerationServer.ts");

  assert.match(prompt, /LANGUE DU TEXTE VISIBLE — RÈGLE ABSOLUE/);
  assert.match(prompt, /getAiLanguageLabel\((?:args\.)?profile\)/);
  assert.match(copywriter, /buildAiLanguageInstruction\(args\.profile\)/);
  assert.match(copywriter, /hasAiLanguageMismatch\(language, visibleCopy\)/);
  assert.match(copywriter, /langue_cible: getAiLanguageLabel\(args\.profile\)/);
  assert.doesNotMatch(
    copywriter,
    /!args\.request\.idea[\s\S]*?args\.request\.subjectSource !== "profile"[\s\S]*?return args\.plan/
  );
  assert.match(
    copywriter,
    /Tout texte visible ou prononcé passe par ce contrat éditorial central/
  );
  assert.match(copywriter, /timeoutMs: 30_000/);
  assert.match(
    copywriter,
    /deadlineAt: Date\.now\(\) \+ 31_000/
  );
  assert.match(
    copywriter,
    /maxOutputTokens: args\.request\.kind === "video" \? 1_536 : 1_024/
  );
  assert.match(
    copywriter,
    /headlineRespectsIdea\(value, idea, language === "fr"\)/
  );
  assert.match(creativePlan, /if \(language !== "fr"\)/);
  assert.match(creativePlan, /getAiMediaLanguageCopy\(language\)/);
  assert.doesNotMatch(narration, /buildAiMediaNarrationFallback/);
  assert.match(narration, /update\(args\.request\.requestId\)/);
  assert.match(narration, /business\.services/);
  assert.match(narration, /speechUnitCount/);
  assert.match(narration, /hasAiLanguageMismatch\(language, value\)/);
  assert.match(
    server,
    /const creativePlanTask =\s*isDirectVideo\s*\? measure\("direct_video_inputs",[\s\S]*?prepareAiMediaDirectAvatarDialogue\([\s\S]*?:\s*isFreeCreation\s*\? measure\("free_creative_plan", async \(\) => \{[\s\S]*?if \(!useFreeDna\) return prepareAiMediaFreeCreativePlan\([\s\S]*?\}\)\s*: providerRequest\.withText \|\|[\s\S]*?teamVideoSpeechMode === "characters"/
  );
});

test("chaque critère créatif participe réellement au brief envoyé au moteur", () => {
  const source = readPromptArchitecture();
  for (const expression of [
    "VISUAL_DIRECTIONS[request.visualStyle]",
    "IMAGE_DIRECTIONS[request.imageStyle]",
    "SHOT_DIRECTIONS[request.shotType]",
    "PEOPLE_DIRECTIONS[request.peopleMode]",
    "CREATIVE_DIRECTIONS[request.creativity]",
  ]) {
    assert.ok(
      source.includes(expression),
      `${expression} doit construire le brief`
    );
  }
  assert.match(source, /request\.useBrandColors && palette\.length/);
  assert.match(source, /request\.logoMode === "visible"/);
  assert.match(source, /getAiMediaImageSafeCompositionGuide\(request\)/);
  const creativePlan = read("lib/aiMediaCreativePlan.ts");
  assert.match(
    creativePlan,
    /request\.withText \? request\.textKeywords : \[\]/
  );
  assert.doesNotMatch(creativePlan, /idea: request\.idea/);
});

test("la vue Buffer des médias Gateway ne duplique pas le Uint8Array", () => {
  const backing = new Uint8Array([10, 20, 30, 40, 50, 60]);
  const source = backing.subarray(2, 5);
  const buffer = bufferFromUint8ArrayView(source);

  assert.equal(buffer.byteLength, 3);
  assert.deepEqual([...buffer], [30, 40, 50]);
  source[1] = 99;
  assert.equal(buffer[1], 99);
  buffer[2] = 77;
  assert.equal(source[2], 77);
  assert.equal(buffer.buffer, source.buffer);
});

test("la route applique scope, abonnement et quota à l'établissement actif", () => {
  const route = read("app/api/media-generation/generate/route.ts");
  const quotaRoute = read("app/api/media-generation/quota/route.ts");

  assert.match(route, /context\.accountId = current\.scope\.activeUserId/);
  assert.match(route, /getDashboardEditionForAccountId\(context\.accountId\)/);
  assert.match(route, /identifier: context\.accountId/);
  assert.match(route, /accountId: context\.accountId/);
  assert.doesNotMatch(route, /body\.accountId|body\.userId/);
  assert.match(quotaRoute, /getDashboardEditionForAccountId\(activeUserId\)/);
  assert.match(quotaRoute, /accountId: activeUserId/);
  assert.match(route, /reservation\.outcome === "premium_required"/);
  assert.match(route, /code: "AI_MEDIA_STUDIO_DISABLED"/);
  assert.doesNotMatch(route, /code: "PREMIUM_REQUIRED"/);
  assert.doesNotMatch(route, /réservé à iNrCy Premium/);
  assert.match(route, /normalizedRequest\.source/);
  assert.match(route, /isAdminUserForAi\(/);
  assert.match(route, /AI_MEDIA_ADMIN_LIMIT_OVERRIDE/);
  assert.match(route, /limitOverride: adminUnlimited/);
  assert.match(
    route,
    /\(normalizedRequest\.durationSeconds \|\| 16\) > videoMaxDurationSeconds/
  );
  assert.match(route, /AI_MEDIA_VIDEO_DURATION_NOT_ALLOWED/);
  assert.doesNotMatch(route, /AI_MEDIA_VIDEO_LONG_FORM_PREMIUM_REQUIRED/);
  assert.match(route, /getAiMediaVideoEntitlement/);
  assert.match(route, /videoMaxDurationSeconds/);
  assert.match(route, /presentAiMediaQuota\([\s\S]*?videoMaxDurationSeconds/);
  assert.match(quotaRoute, /isAdminUserForAi\(current\.supabase, authUserId\)/);
  assert.match(quotaRoute, /getAiMediaVideoEntitlement/);
  assert.match(quotaRoute, /videoEntitlement\.maxDurationSeconds/);
});

test("un média persisté n'est jamais libéré du quota", () => {
  const route = read("app/api/media-generation/generate/route.ts");
  assert.match(route, /getPersistedGeneratedAiMediaId/);
  assert.match(route, /recovered_after_persistence_error/);
  assert.match(route, /quotaReserved && !quotaCompleted && !mediaPersisted/);
  assert.match(route, /AI_MEDIA_FINALIZATION_PENDING/);
});

test("la CSP autorise explicitement les aperçus audio et vidéo de l'application", () => {
  const nextConfig = read("next.config.ts");
  assert.match(nextConfig, /"media-src 'self' blob: https:"/);
});

test("image Gateway, vidéo Omni/Veo et médiathèque respectent le contrat universel", () => {
  const gateway = read("lib/aiMediaGateway.ts");
  const normalizer = read("lib/aiMediaNormalizer.ts");
  const registry = read("lib/aiGeneratedMediaRegistry.ts");
  const server = read("lib/aiMediaGenerationServer.ts");
  const dnaHelper = read("lib/aiMediaBusinessDna.ts");
  const brandKit = read("lib/aiMediaBrandKit.ts");
  const renderer = read("lib/aiMediaBrandRenderer.ts");
  const provider = read("lib/aiVideoProvider.ts");
  const omni = read("lib/aiVideoProviderGoogleOmni.ts");
  const veo = read("lib/aiVideoProviderGoogleVeo.ts");
  const videoProviderContract = read("lib/aiMediaVideoProviderContract.ts");
  const timeline = read("lib/aiMediaVideoTimeline.ts");
  const copywriter = read("lib/aiMediaCopywriter.ts");
  const composer = read("lib/aiMediaGeneratedVideo.ts");
  const narration = read("lib/aiMediaNarration.ts");
  const narrationAudio = read("lib/aiMediaNarrationAudio.ts");
  const narrationPreparation = read("lib/aiMediaNarrationPreparation.ts");
  const quotaPresentation = read("lib/aiMediaQuotaPresentation.ts");
  const nextConfig = read("next.config.ts");
  const vercelConfig = read("vercel.json");

  assert.match(gateway, /openai\/gpt-image-2\.5-flare/);
  assert.match(gateway, /AI_GATEWAY_IMAGE_MODEL/);
  assert.doesNotMatch(gateway, /AI_GATEWAY_VIDEO_MODEL|storyboard-v1/);
  assert.match(gateway, /size: args\.size \|\| "1024x1024"/);
  assert.match(
    gateway,
    /AbortSignal\.any\(\[args\.signal, AbortSignal\.timeout\(timeoutMs\)\]\)/
  );
  assert.match(gateway, /if \(!args\.signal\?\.aborted\)/);
  assert.match(gateway, /officialLogo\?: Buffer \| null/);
  assert.match(gateway, /identityReferences\?: readonly Buffer\[\]/);
  assert.match(gateway, /\.\.\.providedReferences/);
  assert.match(gateway, /images: referenceImages/);
  assert.match(gateway, /referenceImagesCount/);
  assert.match(gateway, /identityReferenceImagesCount/);
  assert.match(gateway, /officialLogoIncluded/);
  assert.doesNotMatch(gateway, /libraryImages|pro_media_library/);
  assert.doesNotMatch(gateway, /featureKind\?: AiMediaKind/);
  assert.doesNotMatch(gateway, /experimental_generateVideo/);
  assert.doesNotMatch(gateway, /flux-3-video/);
  assert.match(gateway, /bufferFromUint8ArrayView\(image\.uint8Array\)/);
  assert.doesNotMatch(gateway, /Buffer\.from\(image\.uint8Array\)/);
  assert.match(normalizer, /durationSeconds: number/);
  assert.match(
    normalizer,
    /options:\s*\{[\s\S]*?width\?: number;[\s\S]*?height\?: number;[\s\S]*?canvasMode\?: AiImageNormalizationCanvasMode;/
  );
  assert.match(normalizer, /fit: alignNativePixelGrid \? "fill" : "cover", position: preservesSourceCanvas \? "attention" : "centre"/);
  assert.equal(
    existsSync(path.join(ROOT, "lib/aiMediaStoryboardVideo.ts")),
    false
  );
  assert.match(provider, /configured === "auto"/);
  assert.match(provider, /normalizeAiMediaVideoEngine\(args\?\.request\.videoEngine/);
  assert.match(provider, /requestedEngine === "veo"/);
  assert.match(provider, /selectedModel\.transport === "gateway"/);
  assert.match(provider, /googleOmniVideoProvider/);
  assert.match(provider, /googleVeoVideoProvider/);
  assert.match(provider, /generateOriginalAiVideoClips/);
  assert.equal(
    existsSync(path.join(ROOT, "lib/aiVideoProviderFalOvi.ts")),
    false
  );
  assert.match(omni, /gemini-omni-1\.2-flash/);
  assert.match(omni, /ai\.interactions\.create/);
  assert.match(omni, /response_format:\s*\{[\s\S]*?type: "video"/);
  assert.match(omni, /resolution: args\.generationArgs\.request\.videoResolution \|\| "720p"/);
  assert.match(omni, /duration: `\$\{args\.durationSeconds\}s`/);
  assert.match(omni, /delivery: "uri"/);
  assert.doesNotMatch(omni, /delivery: "inline"/);
  assert.match(omni, /ai\.files\.get/);
  assert.match(omni, /state === "ACTIVE"/);
  assert.match(omni, /AI_MEDIA_OMNI_FILE_POLL_MS/);
  assert.match(omni, /background: false/);
  assert.match(omni, /store: true/);
  assert.match(omni, /stream: false/);
  for (const videoProvider of [omni, veo]) {
    assert.match(
      videoProvider,
      /const generationDeadline = Date\.now\(\) \+ Math\.min\(600_000, timeoutMs \* durations\.length\)/
    );
    assert.match(
      videoProvider,
      /const remainingMs = generationDeadline - Date\.now\(\)/
    );
    assert.match(videoProvider, /if \(remainingMs <= 0\) throw new Error/);
    assert.match(
      videoProvider,
      /timeoutMs: Math\.min\(timeoutMs, remainingMs\)/
    );
    assert.match(
      videoProvider,
      /const connectScenes = durations\.length > 1 && args\.request\.sceneMode !== "multi"/
    );
    assert.match(
      videoProvider,
      /const concurrency = connectScenes \? 1 : Math\.min\(configuredConcurrency, durations\.length\)/
    );
    assert.match(videoProvider, /await Promise\.allSettled/);
    assert.match(videoProvider, /AI_MEDIA_(?:OMNI|VEO)_CONCURRENCY/);
  }
  assert.match(
    omni,
    /durations\.length > 1 &&\s*completedClips\.some\(\(clip\) => clip\.model !== model\)/
  );
  assert.match(omni, /ai_video_omni_film_model_mixed/);
  assert.match(omni, /AI_MEDIA_OMNI_FALLBACK_TO_VEO/);
  assert.match(omni, /omni_scene_fallback_to_veo/);
  assert.match(omni, /ai_video_omni_clip_billable_failure/);
  assert.match(
    omni,
    /details\.includes\("ai_video_omni_clip_billable_failure"\)/
  );
  assert.match(omni, /createGatewayAiVideoProvider\("veo"\)\.generate/);
  assert.doesNotMatch(omni, /googleVeoVideoProvider\.generate/);
  assert.match(omni, /actualCostMicroUsd \+ fallbackCostMicroUsd/);
  assert.match(omni, /reserveAiGatewayAccountAttempt/);
  assert.match(omni, /commitAiGatewayAccountAttempt/);
  assert.match(omni, /rollbackAiGatewayAccountAttempt/);
  assert.match(omni, /buildGoogleVideoScenePrompt/);
  assert.match(omni, /if \(isAiMediaContentPolicyRejection\(error\)\) throw error/);
  assert.doesNotMatch(omni, /buildGoogleVideoSafetyFallbackPrompt|canUseSafetyPrompt|safetyRecovery/);
  assert.match(server, /videoEngineResult/);
  assert.match(server, /omni_veo_fallback/);
  assert.match(server, /veo_omni_fallback/);
  assert.match(server, /local_fallback/);
  assert.match(server, /generateAiMediaVideoWithTechnicalFallback/);
  assert.match(server, /video engine attempt failed/);
  assert.match(server, /redactAiMediaSensitiveText\(failure\.details, 500\)/);
  assert.match(veo, /DEFAULT_VEO_MODEL/);
  assert.match(veo, /AI_MEDIA_VEO_FALLBACK_MODELS/);
  const veoBackend = resolveVeoApiBackend(undefined);
  assert.equal(veoBackend, "vertex");
  assert.throws(() => resolveVeoApiBackend("gemini"), /ai_video_veo_legacy_backend_retired/);
  assert.deepEqual(resolveVeoModelCandidates({ backend: veoBackend }), ["veo-3.1-fast-generate-001"]);
  assert.deepEqual(resolveVeoVertexClientOptions({
    AI_MEDIA_VEO_VERTEX_PROJECT: "fixture-project", GEMINI_API_KEY: "synthetic-developer-key",
  }), { vertexai: true, project: "fixture-project", location: "us-central1", apiVersion: "v1beta1" });
  assert.match(veo, /new GoogleGenAI\(await createVeoVertexClientOptions\(process\.env\)\)/);
  assert.doesNotMatch(veo, /process\.env\.(?:GEMINI_API_KEY|GOOGLE_GENERATIVE_AI_API_KEY)|vertexai:\s*false/);
  assert.match(veo, /new GoogleGenAI/);
  assert.match(veo, /generateVideos/);
  assert.match(veo, /source:\s*\{[\s\S]*?prompt: args\.prompt/);
  assert.doesNotMatch(veo, /\bseed:/);
  assert.doesNotMatch(veo, /stableSeed/);
  assert.doesNotMatch(veo, /enhancePrompt/);
  assert.doesNotMatch(veo, /negativePrompt/);
  assert.match(veo, /personGeneration: "allow_adult"/);
  assert.match(veo, /Veo scene failed/);
  assert.match(veo, /redactAiMediaSensitiveText\(failure\.details, 500\)/);
  assert.match(veo, /classifyVeoFailure/);
  assert.match(veo, /nextVeoInspirationMode/);
  assert.match(veo, /PEOPLE: mature adults 25\+ only; no minors/);
  assert.match(veo, /Family-facing context/);
  assert.match(veo, /buildGoogleVideoSafetyFallbackPrompt/);
  assert.match(veo, /if \(isAiMediaContentPolicyRejection\(error\)\) throw error/);
  assert.doesNotMatch(veo, /canRetryAfterSafety|safetyRecovery|veo_inspiration_safety_downgraded/);
  assert.match(veo, /PROFESSIONAL SAFETY/);
  assert.match(veo, /Professional wellness service only/);
  assert.match(veo, /modestly covered by towels or sheets/);
  assert.match(veo, /no intimate body area/);
  assert.match(veo, /referenceImages:/);
  assert.match(veo, /VideoGenerationReferenceType\.ASSET/);
  assert.match(veo, /imageBytes: sourceImage\.data/);
  assert.match(veo, /getVideosOperation/);
  assert.match(veo, /raiMediaFilteredReasons/);
  assert.match(veo, /safetyFilteredError/);
  assert.match(veo, /durationSeconds: args\.durationSeconds/);
  assert.match(veo, /aspectRatio: args\.aspectRatio/);
  assert.match(veo, /DEFAULT_TIMEOUT_MS = 420_000/);
  assert.match(veo, /DEFAULT_SUBMIT_ATTEMPTS = 4/);
  assert.match(veo, /DEFAULT_DOWNLOAD_ATTEMPTS = 3/);
  assert.match(veo, /MAX_VEO_PROMPT_CHARS = 3_200/);
  assert.match(veo, /maximumPromptChars = options\.maximumPromptChars \?\? MAX_VEO_PROMPT_CHARS/);
  assert.match(veo, /requiredPrompt\.length > maximumPromptChars/);
  assert.match(
    veo,
    /const filmModels = durations\.length > 1 \? \[primaryModel\] : models/
  );
  assert.match(veo, /durations\.length > 1 && usedModels\.length !== 1/);
  assert.match(veo, /ai_video_veo_film_model_mixed/);
  assert.match(veo, /retryDelayMs/);
  assert.match(veo, /actualCostMicroUsd \+=/);
  assert.match(veo, /costMicroUsdPerSecond\(usedModel, videoResolution\)/);
  assert.match(veo, /Math\.max\([\s\S]*costMicroUsdPerSecond/);
  for (const criterion of [
    "request.visualStyle",
    "request.imageStyle",
    "request.shotType",
    "request.peopleMode",
    "request.creativity",
  ]) {
    assert.ok(
      videoProviderContract.includes(criterion),
      `${criterion} doit rester dans le contrat universel transmis à chaque plan vidéo`
    );
  }
  assert.match(veo, /const selectedParameters = providerContract\.parameters/);
  assert.match(veo, /`PARAMS: \$\{selectedParameters\}\.`/);
  assert.match(veo, /SUBJECT: see USER; keep all entities\/actions\/relations; no swaps/);
  assert.match(veo, /`SUBJECT: \$\{subjectSource\}/);
  assert.match(veo, /Keep entities\/actions\/relations; no swaps/);
  assert.doesNotMatch(veo, /smartphone, tablet or laptop in the foreground/);
  assert.match(veo, /Any requested device must match the brief exactly/);
  assert.match(veo, /masonry or construction site/);
  assert.match(veo, /real horses as central subjects/);
  assert.match(veo, /function subjectDigitalDirection/);
  assert.match(
    veo,
    /digitalDirection \? `\$\{promptSnippet\(digitalDirection, 110\)\}\.\` : ""/
  );
  assert.match(veo, /buildGoogleVideoReferenceContract/);
  assert.match(veo, /buildGoogleVideoParameterContract/);
  assert.match(veo, /buildGoogleVideoContinuityContract/);
  assert.match(veo, /priorityPromptSnippet/);
  assert.match(veo, /NO VISUAL TEXT/);
  assert.match(veo, /Animate from 0\.0s throughout/);
  assert.doesNotMatch(veo, /watermarks, interfaces, posters/);
  assert.deepEqual(getAiMediaVideoSegmentDurations(8, "omni"), [8]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(16, "omni"), [8, 8]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(20, "omni"), [10, 10]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(16, "veo"), [8, 8]);
  assert.throws(() => getAiMediaVideoSegmentDurations(24, "veo"), /ai_media_video_duration_unsupported/);
  assert.deepEqual(getAiMediaVideoSegmentDurations(15, "minimax-h3"), [15]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(16, "wan3"), [16]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(30, "minimax-h3"), [15, 15]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(30, "wan3"), [30]);
  assert.deepEqual(getAiMediaVideoSegmentDurations(30, "wan3", "720p", "multi"), [15, 15]);
  assert.match(timeline, /return \[durationSeconds\]/);
  assert.match(copywriter, /ne les additionne jamais/);
  assert.match(copywriter, /une accroche publicitaire courte, naturelle/i);
  assert.match(copywriter, /mots_a_evoquer: args\.request\.textKeywords/);
  assert.match(
    copywriter,
    /adn_de_l_entreprise: args\.request\.subjectSource === "custom"\s*\? null\s*: buildAiMediaBusinessDnaPayload/
  );
  assert.match(copywriter, /applyLocalizedCopy/);
  assert.doesNotMatch(copywriter, /\.join\(" \+ "\)/);
  assert.match(composer, /composeOriginalAiVideo/);
  assert.match(composer, /libx264/);
  assert.match(composer, /h264Video/);
  assert.match(composer, /yuv420Video/);
  assert.match(composer, /compatibleAudio/);
  assert.match(
    composer,
    /MAX_GOOGLE_BUSINESS_VIDEO_BYTES = 74 \* 1024 \* 1024/
  );
  assert.match(composer, /durationSeconds: AiMediaVideoDuration/);
  assert.match(composer, /narration\?: GeneratedAiNarrationAudio/);
  assert.match(
    composer,
    /const soundtrackVolume =[\s\S]*?args\.nativeAudioMode === "dialogue"[\s\S]*?\? "0\.035"/
  );
  assert.match(
    composer,
    /const soundtrackVolume =[\s\S]*?args\.narrationInputIndex === null[\s\S]*?\? "0\.16"[\s\S]*?: "0\.08"/
  );
  assert.match(composer, /\[voice\]/);
  assert.match(narration, /idee_du_professionnel/);
  assert.match(
    narration,
    /adn_de_l_entreprise: args\.request\.subjectSource === "custom"\s*\? null\s*: buildAiMediaBusinessDnaPayload\(args\.profile\)/
  );
  assert.match(server, /creativeBrief: request\.subjectSource === "custom" \? "" : buildAiMediaVideoDnaBrief\(profile\)/);
  assert.match(narration, /N'invente aucun prix, résultat, certification/);
  assert.match(narration, /WORD_TARGETS/);
  assert.match(narrationAudio, /gemini-3\.8-flash-tts/);
  assert.match(narrationAudio, /type: "speech_metadata", style: deliveryStyle/);
  assert.match(narrationAudio, /TRANSCRIPTION À LIRE MOT POUR MOT/);
  assert.match(narrationAudio, /response_format:[\s\S]*?type: "audio"/);
  assert.match(narrationAudio, /pcm16ToWav/);
  assert.match(brandKit, /LOGO_BUCKET/);
  assert.doesNotMatch(brandKit, /pro_media_library|libraryImages/);
  assert.match(brandKit, /extractPalette/);
  assert.match(brandKit, /\.png\(\{ compressionLevel: 9/);
  assert.match(brandKit, /\.select\("logo_path,logo_url"\)/);
  assert.match(brandKit, /\.eq\("user_id", accountId\)/);
  assert.match(brandKit, /searchParams\.set\([\s\S]*?"cacheNonce"/);
  assert.match(brandKit, /cache: "no-store"/);
  assert.doesNotMatch(renderer, /renderBrandedAiImage|imageCopySvg/);
  assert.match(renderer, /renderAiMediaVideoOverlay/);
  assert.match(renderer, /args\.logoMode === "none"/);
  assert.match(renderer, /fontfile: OVERLAY_FONT_FILE/);
  assert.match(renderer, /Geist-Regular\.ttf/);
  assert.match(renderer, /safeOverlayText/);
  assert.doesNotMatch(renderer, /font-family="Arial, Helvetica, sans-serif"/);
  assert.match(nextConfig, /Geist-Regular\.ttf/);
  assert.match(renderer, /background: \{ r: 0, g: 0, b: 0, alpha: 0 \}/);
  assert.match(renderer, /placement\?\.size === "large" \? 0\.32[\s\S]*?visible \? 0\.16 : 0\.12/);
  assert.match(
    renderer,
    /args\.width - logoLayout\.marginX - preparedLogo\.width/
  );
  assert.doesNotMatch(renderer, /caption-band|renderVideoCaptionBand/);
  assert.doesNotMatch(renderer, /brandPlateSvg|fill="#ffffff" fill-opacity/);
  assert.doesNotMatch(renderer, /renderAiMediaVideoScenes/);

  assert.match(registry, /const BUCKET = "inrcy-pro-media"/);
  assert.match(registry, /users\/\$\{safePathSegment\(args\.accountId/);
  assert.match(registry, /ai-generated\/\$\{args\.kind\}/);
  assert.match(registry, /`ai-media:\$\{jobId\}`/);
  assert.match(registry, /upload_protocol: "server_legacy"/);
  assert.match(registry, /active_account_id: args\.accountId/);
  assert.match(server, /prompt_sha256: promptHash/);
  assert.match(server, /generationContext\.recentPublications/);
  assert.doesNotMatch(
    server,
    /brandKit\.libraryImages|composeAiMediaStoryboardVideo/
  );
  assert.match(
    server,
    /const officialLogo = profileLogoRequested \? brandKit\.logo : null/
  );
  assert.match(server, /providerRequest\.operation === "modify" \? providerRequest\.kind === "image" && explicitProfileLogo/);
  assert.match(
    server,
    /generateAiMediaImage\(\{[\s\S]*?identityReferences: preparedIdentityReferences\.buffers,[\s\S]*?officialLogo,/
  );
  assert.match(
    server,
    /const effectiveColors: \[string, string, string\] = isFreeCreation \? \(promptBrandColors\.length \? brandKit\.colors : \["#000000", "#FFFFFF", "#808080"\]\) : providerRequest\.useBrandColors/
  );
  assert.match(server, /authorized_identity_and_official_logo/);
  assert.doesNotMatch(server, /inspiration_image_sha256/);
  assert.match(server, /normalizeGeneratedAiImage\(imageBuffer/);
  assert.match(server, /generateOriginalAiVideoClips/);
  assert.match(server, /creativeBrief: request\.subjectSource === "custom" \? "" : buildAiMediaVideoDnaBrief\(profile\)/);
  assert.match(dnaHelper, /\["Prestation", first\(business\.services, 120\)\]/);
  assert.match(veo, /adultSafePromptText\(args\.creativeBrief, 180\)/);
  assert.doesNotMatch(veo, /compact\(args\.creativeBrief, 6_000\)/);
  assert.match(server, /writeAiMediaHeadline/);
  assert.match(server, /\) => prepareAiMediaNarration\(\{/);
  assert.match(narrationPreparation, /writeAiMediaNarration/);
  assert.match(narrationPreparation, /generateAiMediaNarrationAudio/);
  assert.match(server, /composeOriginalAiVideo/);
  assert.match(server, /branding_overlay_unavailable_video_continued/);
  assert.match(server, /video_enhancements_unavailable_video_continued/);
  assert.match(server, /soundtrack:\s*null/);
  assert.match(server, /narration:\s*null/);
  assert.match(server, /args\.agentVideoFallback && modelRequest\.videoEngine === "veo-lite"\s*\? await generateInrAgentVideoWithFallback\(providerArgs, generateOriginalAiVideoClips\)\s*: await generateAiMediaVideoWithTechnicalFallback\(providerArgs, generateOriginalAiVideoClips\)/);
  assert.match(
    server,
    /const durationSeconds = providerRequest\.durationSeconds \|\| 8/
  );
  assert.match(server, /const generateVideoGateway = \(\) => measure\("video_generation"/);
  assert.match(
    server,
    /if \(narrationRequired\) \{[\s\S]*?const preparedNarration = await narrationTask;[\s\S]*?if \(!preparedNarration\.narration \|\| !preparedNarration\.audio\)[\s\S]*?throw new Error\("ai_media_narration_unavailable"\)/,
  );
  assert.ok(
    server.indexOf("const preparedNarration = await narrationTask;") <
      server.indexOf("const videoGatewayTask = generateVideoGateway();"),
    "Required narration is validated before starting paid video generation",
  );
  assert.match(
    server,
    /const narrationTask =[\s\S]*?measure\("narration_pipeline"/
  );
  assert.match(server, /const soundtrackTask = measure\("soundtrack"/);
  assert.match(server, /const overlaysTask = measure\("video_overlays"/);
  assert.match(server, /videoGateway = await videoGatewayTask/);
  assert.match(server, /AI_MEDIA_NARRATION_AFTER_VIDEO_GRACE_MS/);
  assert.match(narrationAudio, /const attemptSignal = AbortSignal\.any/);
  assert.match(narrationAudio, /AbortSignal\.timeout\(timeoutMs\)/);
  assert.match(narrationAudio, /fetchOptions: \{ signal: attemptSignal \}/);
  assert.match(narrationAudio, /if \(args\.signal\?\.aborted\)/);
  assert.match(narrationAudio, /DEFAULT_TTS_VOICE_FEMALE = "Kore"/);
  assert.match(narrationAudio, /DEFAULT_TTS_VOICE_MALE = "Charon"/);
  assert.match(narrationAudio, /AI_MEDIA_TTS_VOICE_MALE/);
  assert.match(
    narrationAudio,
    /narrationVoicePreset\([\s\S]*?args\.narrationVoiceVariant/,
  );
  assert.match(
    narrationPreparation,
    /narrationVoiceVariant: narrationRequest\.narrationVoiceVariant/,
  );
  assert.match(
    server,
    /providerRequest\.teamVideoSpeechMode === "characters"[\s\S]*?Promise\.resolve\(emptyNarrationResult\(\)\)/
  );
  assert.doesNotMatch(server, /character_dialogue_fallback_narration/);
  assert.match(veo, /DEFAULT_POLL_MS = 2_500/);
  assert.match(server, /withText: providerRequest\.withText/);
  assert.doesNotMatch(server, /prompt_sha256: promptHash,\s*prompt,/);
  assert.match(nextConfig, /assets\/media-generation\/soundtracks\/\*\*\/\*/);
  assert.match(nextConfig, /node_modules\/ffmpeg-static\/\*\*\/\*/);
  assert.match(vercelConfig, /media-generation\/generate\/route\.ts/);
  assert.match(vercelConfig, /assets\/media-generation\/soundtracks/);
  assert.equal((JSON.parse(vercelConfig) as { fluid?: boolean }).fluid, true);
  assert.match(quotaPresentation, /AI_MEDIA_ADMIN_LIMIT_OVERRIDE = 10_000/);
  assert.match(quotaPresentation, /videoLongFormPremiumRequired/);
  assert.match(quotaPresentation, /videoLongFormPremiumRequired: false/);
  assert.match(quotaPresentation, /getAiMediaVideoMaxDuration\(quota\.edition\)/);
  assert.doesNotMatch(quotaPresentation, /quota\.edition === "standard"/);
  assert.match(quotaPresentation, /limit: null, remaining: null/);
});
