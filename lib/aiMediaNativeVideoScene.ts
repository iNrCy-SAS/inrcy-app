import "server-only";
import sharp from "sharp";
import { generateAiMediaImage } from "@/lib/aiMediaGateway";
import { resolveAiMediaNativeImageSize } from "./aiMediaImageProviderRequest.ts";
import type { AiVideoProviderGenerationArgs } from "./aiVideoProviderTypes.ts";
import { buildAiMediaVideoCharacterFramingDirection } from "./aiMediaVideoCharacterFraming.ts";
import { deduplicateAiMediaNativeVideoText, getAiMediaNativeVideoVisibleText } from "./aiMediaVideoNativePresentation.ts";

/** A complete camera shot is generated before animation. Photo boundaries must
 * never become the outline of a foreground cutout on a second background. */
export function buildAiMediaNativeVideoScenePrompt(args: AiVideoProviderGenerationArgs, characterReference?: number): string {
  const selected = args.request.inspirationImages.flatMap((image, index) =>
    image.role !== "character" || characterReference === undefined || index + 1 === characterReference
      ? [image] : []);
  const references = selected.map((image, index) => `#${index + 1}: ${image.role || "inspiration"}${image.characterIndex ? `, character ${image.characterIndex}` : ""}, ${image.usage || "required"}`);
  return [
    "Generate one complete, visually coherent video scene, not a collage or an empty background for a later overlay. Follow the user's requested visual style; otherwise use a photorealistic camera shot.",
    args.providerContract?.globalMediaConstraints ? "MANDATORY ACCOUNT DIRECTIONS AND PROHIBITIONS: " + args.providerContract.globalMediaConstraints : "",
    "Integrate all supplied visual references into this same camera shot according to their declared roles. For required references preserve exact character identity, product appearance and the requested location. For inspiration-only references use their style and composition without copying an identity, brand or exact place.",
    references.length ? `SUPPLIED REFERENCES: ${references.join("; ")}.` : "Create the scene described by the user.",
    characterReference !== undefined
      ? "This shot features only the selected speaking character. Preserve their face and clothing. Frame them naturally in the requested location; use a continuous torso extending beyond the bottom of the frame when the source is a cropped bust. Never leave a straight photo edge floating inside the scene."
      : "Include all selected characters naturally in the scene when present. Do not invent extra people.",
    "Match perspective, lens, scale, light direction, color temperature, contact shadows and occlusion across the whole scene. Keep a complete head and natural headroom unless an explicit close-up requests otherwise. Do not force a full-body shot.",
    "Fill the requested frame edge to edge, without panels, borders, inset portraits, letterboxing or blurred duplicate backgrounds.",
    buildAiMediaVideoCharacterFramingDirection(args.request),
    args.officialLogo ? "The separately supplied official logo must be integrated faithfully into this scene, legible and without invented branding. It will not be added later." : "Do not invent a logo.",
    getAiMediaNativeVideoVisibleText(args.request, args.plan.headline).trim()
      ? `Integrate this exact visible text once in the scene at ${args.request.videoTextPosition || "bottom"}, readable inside the safe frame. Preserve spelling, punctuation and accents without translating or duplicating text already requested in the brief: ` + JSON.stringify(getAiMediaNativeVideoVisibleText(args.request, args.plan.headline).trim())
      : "Only include written text expressly requested in the user brief. Never display the spoken dialogue as text.",
    "User visual brief: " + JSON.stringify(deduplicateAiMediaNativeVideoText(args.request.freePrompt || args.creativeBrief || "", args.request, args.plan.headline)),
    ...(args.request.creationMode !== "free" ? [
      "GUIDED SUBJECT: " + JSON.stringify(deduplicateAiMediaNativeVideoText(args.request.idea || args.providerContract?.subject || "", args.request, args.plan.headline)),
      "GUIDED USER DIRECTIONS: " + JSON.stringify(deduplicateAiMediaNativeVideoText(args.request.aiInstruction || "", args.request, args.plan.headline)),
      "GUIDED SHOT: " + JSON.stringify(deduplicateAiMediaNativeVideoText(args.plan.scenes[0]?.visualBrief || "", args.request, args.plan.headline)),
      `Visual criteria (direction only, never visible labels): style=${args.request.visualStyle}; rendering=${args.request.imageStyle}; framing=${args.request.shotType}; people=${args.request.peopleCriterion}; location=${args.request.settingCriterion}; focus=${args.request.focusCriterion}.`,
    ] : []),
    args.businessDnaDirection ? "Account visual context: " + args.businessDnaDirection : "",
    "This is the visual frame only. Speech, voice and animation are handled by the video engine; do not turn dialogue into captions.",
  ].filter(Boolean).join("\n");
}

export async function prepareAiMediaNativeVideoScene(args: AiVideoProviderGenerationArgs, preparedReferences: readonly Buffer[], characterReference?: number): Promise<Buffer> {
  args.signal?.throwIfAborted();
  if (preparedReferences.length !== args.request.inspirationImages.length ||
      (characterReference !== undefined && (!Number.isInteger(characterReference) || characterReference < 1 ||
        args.request.inspirationImages[characterReference - 1]?.role !== "character"))) throw new Error("ai_media_heygen_scene_reference_invalid");
  const indices = args.request.inspirationImages.flatMap((image, index) =>
    image.role !== "character" || characterReference === undefined || index + 1 === characterReference ? [index] : []);
  const result = await generateAiMediaImage({ accountId: args.accountId, imageEngine: "flux", operation: "generate",
    format: args.request.format, creationMode: "free", identityMode: args.request.identityMode,
    identityReferences: indices.map(index => preparedReferences[index]),
    referenceRoles: indices.map(index => { const { role, usage, characterIndex } = args.request.inspirationImages[index]; return { role, usage, characterIndex }; }),
    officialLogo: args.officialLogo || null, size: resolveAiMediaNativeImageSize(args.request.format),
    prompt: buildAiMediaNativeVideoScenePrompt(args, characterReference), signal: args.signal });
  args.signal?.throwIfAborted();
  if (!result.buffer?.length) throw new Error("ai_media_heygen_scene_missing");
  return normalizeNativeSceneImage(result.buffer, args.request.format);
}

async function normalizeNativeSceneImage(source: Buffer, format: AiVideoProviderGenerationArgs["request"]["format"]): Promise<Buffer> {
  const [width,height] = resolveAiMediaNativeImageSize(format).split("x").map(Number);
  const scale = Math.min(1,1280/Math.max(width,height));
  const image = sharp(source,{failOn:"error",limitInputPixels:50_000_000}).rotate();
  image.resize({width:Math.round(width*scale),height:Math.round(height*scale),fit:"cover",position:"centre"});
  image.removeAlpha().toColourspace("srgb");
  let buffer = await image.clone().png({compressionLevel:9,adaptiveFiltering:true}).toBuffer();
  if (buffer.length > 4*1024*1024) buffer = await image.png({compressionLevel:9,palette:true,colours:256}).toBuffer();
  return buffer;
}
