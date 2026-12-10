import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import {
  reserveAiGatewayAccountAttempt,
  commitAiGatewayAccountAttempt,
  rollbackAiGatewayAccountAttempt,
  recordAiGatewayAccountFailure,
} from "@/lib/aiGatewayAccountGuard";
import { HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD } from "./aiMediaHeygenBilling.ts";
import {
  createHeygenApiClient,
  HeygenApiError,
  type HeygenAsset,
  type HeygenCinematicAvatarRequest,
} from "./aiVideoHeygenApi.ts";
import {
  AiVideoProviderPending,
  isAiMediaPendingVideo,
  type AiMediaPendingVideo,
} from "./aiMediaPendingVideo.ts";
import {
  assertHeygenPreparedVideo,
  type HeygenPreparedVideo,
} from "./aiVideoHeygenPreparation.ts";
import {
  getHeygenCinematicAvatarSettings,
  getAiMediaHeygenCinematicAvatarIssue,
} from "./aiMediaHeygenRoute.ts";
import { estimateAiMediaVideoSupplierCostMicroUsd } from "./aiMediaCreditsPricing.ts";
import { prepareAiMediaIdentityReferences } from "./aiMediaIdentityReferences.ts";
import { getAiMediaCharacterVoiceSignedUrls } from "./aiMediaCharacterVoiceStorage.ts";
import {
  getAiMediaCharacterAiVoiceChoice,
  selectAiMediaPublicCharacterVoice,
  type AiMediaPublicCharacterVoice,
} from "./aiMediaCharacterAiVoice.ts";
import {
  assertAiMediaVideoProviderBoundary,
  buildAiMediaStudioVideoVisualDirection,
} from "./aiMediaVideoProviderContract.ts";
import {
  assertAiVideoReferenceTeamProviderEgress,
  type AiVideoProviderGenerationArgs,
} from "./aiVideoProviderTypes.ts";

type Turn = { reference: number; text: string; offscreen: boolean };
type Cast = { reference: number; lookName: string };

/** Technical upload adaptation only: no crop, palette reduction or synthesis. */
export async function prepareHeygenCinematicAvatarImage(
  source: Buffer
): Promise<Buffer> {
  const png = source
    .subarray(0, 8)
    .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (png && source.byteLength <= 4 * 1024 * 1024) return source;
  for (const maximum of [960, 720, 512]) {
    const result = await sharp(source, {
      failOn: "error",
      limitInputPixels: 20_000_000,
    })
      .rotate()
      .resize({
        width: maximum,
        height: maximum,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png({ compressionLevel: 9 })
      .toBuffer();
    if (result.byteLength <= 4 * 1024 * 1024) return result;
  }
  throw new Error("ai_video_heygen_image_size_invalid");
}

/** Original portraits are cast references, never first frames or foreground layers. */
export function buildHeygenCinematicAvatarPrompt(
  args: AiVideoProviderGenerationArgs,
  cast: readonly Cast[],
  turns: readonly Turn[]
): string {
  const request = args.request;
  const brief =
    request.creationMode === "free"
      ? request.freePrompt
      : [args.providerContract.subject, args.providerContract.instruction]
          .filter(Boolean)
          .join("\n");
  if (!brief?.trim())
    throw new Error("ai_media_heygen_cinematic_prompt_missing");
  const explicitlySilent =
    request.spokenScript === "" && !request.exactDialogue?.length;
  const speech =
    request.teamVideoSpeechMode === "characters" && !explicitlySilent;
  const spoken = turns.filter((turn) => turn.text.trim());
  if (
    spoken.some(
      (turn) =>
        turn.offscreen ||
        !cast.some((person) => person.reference === turn.reference)
    )
  )
    throw new Error("ai_media_heygen_speaker_missing");
  const references = request.inspirationImages.flatMap((image, index) => {
    const person = cast.find((item) => item.reference === index + 1);
    if (person)
      return [
        JSON.stringify(person.lookName) +
          " is the person in original reference " +
          (index + 1) +
          (image.characterIndex ? ", character " + image.characterIndex : "") +
          (image.characterName ? " (" + image.characterName + ")" : "") +
          ".",
      ];
    return [
      "Use the additional " +
        (image.role || "inspiration") +
        " photo as the " +
        (image.usage === "required" ? "required" : "inspiration") +
        " reference for that role. Preserve its appearance and assigned purpose in the scene.",
    ];
  });
  const lines = spoken.map(
    (turn) =>
      JSON.stringify(
        cast.find((person) => person.reference === turn.reference)!.lookName
      ) +
      " says: " +
      JSON.stringify(turn.text)
  );
  const prompt = [
    "VISUAL BRIEF (verbatim):\n" + brief,
    "Generate one coherent moving scene. The supplied people physically inhabit the setting with matching scale, perspective, light, contact shadows and foreground occlusion. Reconstruct the body as needed for the requested action. Preserve each person's facial features, hair, age and clothing. No beauty filter or facial retouching. No pasted photo, bust cutout, portrait panel, slideshow or separate presenter layer. Follow the requested movement and camera framing.",
    "CAST AND ORIGINAL REFERENCES:\n" + references.join("\n"),
    args.officialLogo
      ? "The final additional image is the official logo. Integrate it naturally in the requested scene once, preserving its design and lettering. Do not invent other branding."
      : "",
    args.businessDnaDirection
      ? "BUSINESS CONTEXT:\n" + args.businessDnaDirection
      : "",
    args.providerContract.globalMediaConstraints
      ? "ACCOUNT DIRECTIONS:\n" + args.providerContract.globalMediaConstraints
      : "",
    buildAiMediaStudioVideoVisualDirection(request),
    !request.withText || request.textMode === "none"
      ? "The Texts control is OFF: do not add titles, callouts or promotional text, even if the brief requests them. Preserve authentic lettering already present in reference objects. Speech subtitles follow the separate instructions below."
      : "",
    speech
      ? "AUDIO: Each named character uses their own linked voice and speaks naturally in " +
        (args.contentLanguage || "fr") +
        "."
      : "AUDIO: No dialogue, narration or intelligible speech. Visible people do not speak. Natural location ambience only.",
    speech && lines.length
      ? "SPOKEN WORDS (verbatim, once, in this order):\n" + lines.join("\n")
      : speech && request.spokenScript?.trim()
      ? "USER SPEECH (verbatim, retain the named speaker bindings):\n" +
        request.spokenScript
      : speech
      ? "Write concise speech matching the brief and the selected duration."
      : "",
    request.withMusic
      ? "Do not generate music: the selected soundtrack is added separately."
      : "No music.",
    request.withSubtitles &&
    speech &&
    !args.subtitleLines?.some((line) => line.trim())
      ? "Add synchronized subtitles faithful to the speech in " +
        (args.contentLanguage || "fr") +
        "."
      : "Do not burn speech captions into the clip; any selected exact subtitles are added separately.",
  ]
    .filter(Boolean)
    .join("\n\n");
  if (Array.from(prompt).length > 10_000)
    throw new RangeError("ai_media_heygen_cinematic_prompt_too_long");
  return prompt;
}

/** The durable worker binds voices and submits once, after this private payload is saved. */
export async function generateHeygenCinematicAvatarVideo(
  args: AiVideoProviderGenerationArgs,
  turns: readonly Turn[]
): Promise<never> {
  args.signal?.throwIfAborted();
  assertAiVideoReferenceTeamProviderEgress(args, "heygen");
  assertAiMediaVideoProviderBoundary(args);
  const issue = getAiMediaHeygenCinematicAvatarIssue(args.request);
  if (issue)
    throw Object.assign(new TypeError(issue.message), { code: issue.code });
  const settings = getHeygenCinematicAvatarSettings(args.request);
  if (!args.jobId) throw new Error("ai_media_heygen_preparation_scope_missing");
  const key =
    "inrcy-" +
    createHash("sha256")
      .update(args.accountId + ":" + args.jobId)
      .digest("hex")
      .slice(0, 40);
  const cast: Cast[] = args.request.inspirationImages.flatMap((image, index) =>
    image.role === "character"
      ? [
          {
            reference: index + 1,
            lookName: key + "-p" + (image.characterIndex || index + 1),
          },
        ]
      : []
  );
  const prompt = buildHeygenCinematicAvatarPrompt(args, cast, turns); // Before any paid look creation.
  const estimatedCostMicroUsd = estimateAiMediaVideoSupplierCostMicroUsd({
    ...args.request,
    inspirationImagesCount: args.request.inspirationImages.length,
    hasProvidedCharacterVoice: args.request.inspirationImages.some(
      (image) =>
        image.role === "character" &&
        image.voiceMode === "provided" &&
        Boolean(image.voiceSample)
    ),
  });
  const client = createHeygenApiClient({
    apiKey: process.env.HEYGEN_API_KEY || "",
  });
  const reservation = await reserveAiGatewayAccountAttempt(args.accountId, {
    feature: "media.video",
    estimatedInputTokens: 0,
    reservedOutputTokens: 0,
    estimatedCostMicroUsd,
  });
  const temporaryVoiceIds: string[] = [],
    temporaryAvatarGroupIds: string[] = [],
    temporaryAssetIds: string[] = [];
  let deferred = false;
  let photoCreationInFlight = false;
  try {
    const originals = await prepareAiMediaIdentityReferences(
      args.request.inspirationImages,
      { format: "png", signal: args.signal }
    );
    const voiceUrls = await getAiMediaCharacterVoiceSignedUrls({
      accountId: args.accountId,
      images: args.request.inspirationImages,
      videoEngine: "heygen-avatar",
      signal: args.signal,
    });
    const language = (args.contentLanguage || "fr").split(/[-_]/)[0];
    const catalogs = new Map<string, Promise<AiMediaPublicCharacterVoice[]>>();
    const publicVoiceIds = new Map<number, string>();
    // Resolve every requested public voice before creating any paid photo look.
    for (const person of cast) {
      const index = person.reference - 1;
      if (voiceUrls[index]) continue;
      const image = args.request.inspirationImages[index];
      const choice = getAiMediaCharacterAiVoiceChoice(image);
      const catalogKey = choice?.gender || "legacy";
      if (!catalogs.has(catalogKey))
        catalogs.set(
          catalogKey,
          client.publicVoices(language, args.signal, choice?.gender)
        );
      publicVoiceIds.set(
        person.reference,
        selectAiMediaPublicCharacterVoice(
          await catalogs.get(catalogKey)!,
          choice,
          image.characterIndex || 1
        ).id
      );
    }
    const uploadImages = await Promise.all(
      originals.buffers.map(prepareHeygenCinematicAvatarImage)
    );
    const logoImage = args.officialLogo
      ? await prepareHeygenCinematicAvatarImage(args.officialLogo)
      : null;
    const avatarIds: string[] = [],
      references: HeygenAsset[] = [];
    const voiceBindings: Array<{
      groupId: string;
      lookId: string;
      voiceId: string;
    }> = [];
    for (
      let index = 0;
      index < args.request.inspirationImages.length;
      index++
    ) {
      args.signal?.throwIfAborted();
      const original = uploadImages[index];
      if (!original?.length)
        throw new Error("ai_media_heygen_scene_reference_missing");
      const asset = await client.uploadImage(original, args.signal);
      temporaryAssetIds.push(asset.asset_id);
      const person = cast.find((item) => item.reference === index + 1);
      if (!person) {
        references.push(asset);
        continue;
      }
      photoCreationInFlight = true;
      const avatar = await client.createPhotoAvatar(
        asset,
        person.lookName,
        key + "-avatar-" + (index + 1),
        args.signal
      );
      photoCreationInFlight = false;
      temporaryAvatarGroupIds.push(avatar.groupId);
      avatarIds.push(avatar.id);
      await client.waitForAvatar(avatar.id, args.signal);
      await client.nameAvatarLook(
        avatar.id,
        person.lookName,
        key + "-look-name-" + (index + 1),
        args.signal
      );
      let voiceId: string;
      const voiceUrl = voiceUrls[index];
      if (voiceUrl) {
        voiceId = await client.createVoice(
          voiceUrl,
          key + "-voice-" + (index + 1),
          language,
          key + "-voice-" + (index + 1),
          args.signal,
          (id) => temporaryVoiceIds.push(id),
          false
        );
      } else {
        const selectedVoice = publicVoiceIds.get(person.reference);
        if (!selectedVoice) throw new Error("ai_media_heygen_voice_missing");
        voiceId = selectedVoice;
      }
      voiceBindings.push({
        groupId: avatar.groupId,
        lookId: avatar.id,
        voiceId,
      });
    }
    if (logoImage) {
      const logo = await client.uploadImage(logoImage, args.signal);
      temporaryAssetIds.push(logo.asset_id);
      references.push(logo);
    }
    const input: HeygenCinematicAvatarRequest = {
      type: "cinematic_avatar",
      model: "heygen_video_1",
      prompt,
      avatar_id: avatarIds,
      ...(references.length ? { references } : {}),
      aspect_ratio: settings.aspectRatio,
      resolution: settings.resolution,
      duration: settings.duration,
      title: key,
      enhance_prompt: cast.length > 1,
    };
    const task: AiMediaPendingVideo = {
      provider: "heygen-direct",
      model: "heygen-cinematic-avatar",
      videoId: "voice-preparation",
      temporaryVoiceIds,
      temporaryAvatarGroupIds,
      temporaryAssetIds,
      estimatedCostMicroUsd,
      stage: "voice_preparation",
      preparedVoice: true,
    };
    if (!isAiMediaPendingVideo(task))
      throw new Error("ai_media_pending_video_invalid");
    const preparation: HeygenPreparedVideo = {
      version: 2,
      kind: "cinematic_avatar",
      accountId: args.accountId,
      jobId: args.jobId,
      createdAt: Date.now(),
      state: "waiting",
      idempotencyKey: key,
      input,
      voiceBindings,
      reservation,
    };
    assertHeygenPreparedVideo(
      preparation,
      { accountId: args.accountId, jobId: args.jobId },
      task
    );
    deferred = true;
    throw new AiVideoProviderPending(task, undefined, preparation);
  } catch (error) {
    if (error instanceof AiVideoProviderPending) throw error;
    await recordAiGatewayAccountFailure({
      accountId: args.accountId,
      feature: "media.video",
      model: "heygen-cinematic-avatar",
    }).catch(() => undefined);
    const unconfirmedPhoto =
      photoCreationInFlight &&
      (!(error instanceof HeygenApiError) ||
        error.uncertain ||
        error.statusCode === 0 ||
        error.statusCode >= 500);
    const paidLooks =
      temporaryAvatarGroupIds.length + (unconfirmedPhoto ? 1 : 0);
    if (paidLooks) {
      await commitAiGatewayAccountAttempt({
        reservation,
        feature: "media.video",
        model: "heygen-cinematic-avatar",
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        actualCostMicroUsd:
          paidLooks * HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD,
      }).catch(() => undefined);
      // Preparation failed before a video submission. Preserve that distinction
      // for customer refunds, while preventing an automatic second paid attempt.
      throw new HeygenApiError(
        0,
        "photo_preparation_incomplete",
        unconfirmedPhoto
      );
    }
    await rollbackAiGatewayAccountAttempt(reservation).catch(() => undefined);
    throw error instanceof HeygenApiError
      ? error
      : new Error("ai_video_heygen_preparation_failed");
  } finally {
    if (!deferred) {
      const signal = AbortSignal.timeout(20_000);
      for (const id of temporaryAvatarGroupIds)
        await client.deleteAvatarGroup(id, signal).catch(() => undefined);
      for (const id of temporaryVoiceIds)
        await client.deleteVoice(id, signal).catch(() => undefined);
      for (const id of temporaryAssetIds)
        await client.deleteAsset(id, signal).catch(() => undefined);
    }
  }
}
