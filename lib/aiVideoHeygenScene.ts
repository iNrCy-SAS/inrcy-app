import "server-only";
import { generateAiMediaImage } from "@/lib/aiMediaGateway";
import { resolveAiMediaNativeImageSize } from "./aiMediaImageProviderRequest.ts";
import { deduplicateAiMediaNativeImageText } from "./aiMediaNativeImageText.ts";
import { prepareHeygenAvatarImage } from "./aiVideoHeygenBackground.ts";
import type { AiVideoProviderGenerationArgs } from "./aiVideoProviderTypes.ts";

function sceneReferences(args: AiVideoProviderGenerationArgs, characterReference: number) {
  if (!Number.isInteger(characterReference) || characterReference < 1 ||
      args.request.inspirationImages[characterReference - 1]?.role !== "character") {
    throw new Error("ai_media_heygen_speaker_missing");
  }
  // Photo-avatar creation has no face selector. Each existing character/voice
  // binding keeps its own complete shot, with every non-character reference.
  return args.request.inspirationImages.flatMap((image, index) =>
    image.role !== "character" || index + 1 === characterReference ? [{ image, index }] : []);
}

function visibleCopy(args: AiVideoProviderGenerationArgs, characterReference: number): string[] {
  const request = args.request;
  if (!request.withText || request.textMode === "none") return [];
  const mode = request.textMode || (request.withText ? "ai" : "none");
  const scene = args.plan.scenes.find(item => item.spokenTurns?.some(turn => turn.reference === characterReference)) || args.plan.scenes[0];
  const sceneCopy = [scene?.eyebrow, scene?.title, scene?.body].filter(value => value?.trim());
  const values = mode === "exact" ? [request.exactText] : mode === "ai"
    ? sceneCopy.length ? sceneCopy : [args.plan.headline, args.plan.subline, args.plan.cta] : [];
  const seen = new Set<string>();
  return values.map(value => String(value || "").trim()).filter(value => {
    const key = value.replace(/\s+/gu, " ").toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
}

/** Prepare a single camera shot, rather than a portrait cut out onto a second
 * background. This changes neither dialogue turns nor their voice bindings. */
export function buildHeygenCompleteScenePrompt(args: AiVideoProviderGenerationArgs, characterReference: number): string {
  const references = sceneReferences(args, characterReference);
  const subject = references.find(reference => reference.index + 1 === characterReference);
  const copy = visibleCopy(args, characterReference);
  const noCopyDirection = !args.request.withText || args.request.textMode === "none"
    ? "The Texts control is OFF: no editorial text, headings, captions or contact details, even when the visual brief mentions words to display. Preserve only authentic lettering already present in supplied products or the official logo."
    : "No approved visible copy is available: do not invent editorial text, headings or contact details. Preserve authentic lettering in supplied products or the official logo.";
  const withoutRepeatedCopy = (value: string) => copy.reduce((text, words) => deduplicateAiMediaNativeImageText(text, words), value);
  const selectedShot = args.plan.scenes.find(scene => scene.spokenTurns?.some(turn => turn.reference === characterReference)) || args.plan.scenes[0];
  const position = args.request.videoTextPosition === "top" ? "top" : args.request.videoTextPosition === "center" ? "centre" : "bottom";
  return [
    "Generate one complete, coherent camera shot for a talking photo avatar. Follow the user's visual style; otherwise use a photorealistic shot. This is the final visual scene, not an empty location or a collage for a later portrait overlay.",
    `The only visible presenter is supplied image ${references.findIndex(reference => reference === subject) + 1}${subject?.image.characterIndex ? `, original character ${subject.image.characterIndex}` : ""}. Preserve this person's exact face, hair, clothing and identity. Other selected characters retain their own separate shots; do not invent or merge faces in this shot.`,
    references.map(({ image }, index) => `Image ${index + 1}: ${image.role || "inspiration"}, ${image.usage || "required"}${image.characterIndex ? `, character ${image.characterIndex}` : ""}.`).join("\n"),
    "Integrate all supplied decor and product references according to their roles. Required references preserve the real place and exact product; inspiration-only references guide style without copying an unrelated identity or brand.",
    "Professional framing: honour an explicit close-up, medium or full-body request. Otherwise retain the complete head and natural headroom; do not force a full-body view. A cropped bust is an identity reference, not a rectangular cutout: its torso must continue naturally beyond the bottom frame or behind a plausible scene object, never end at a straight edge floating inside the scene.",
    "Unify perspective, lens, scale, light direction, colour temperature, contact shadows and occlusion. No pasted photo cards, white side panels, inset portraits, blurred duplicate backgrounds or added frames. Fill the output canvas edge to edge, keeping essential faces and text inside safe margins.",
    `Output canvas: ${args.request.format} (${resolveAiMediaNativeImageSize(args.request.format)}).`,
    args.providerContract.globalMediaConstraints ? "MANDATORY ACCOUNT DIRECTIONS AND PROHIBITIONS: " + args.providerContract.globalMediaConstraints : "",
    "User visual brief: " + JSON.stringify(withoutRepeatedCopy(args.request.freePrompt || args.creativeBrief || "")),
    args.request.creationMode !== "free" ? "Guided subject: " + JSON.stringify(withoutRepeatedCopy(args.request.idea || args.providerContract.subject || "")) : "",
    args.request.aiInstruction ? "User directions: " + JSON.stringify(withoutRepeatedCopy(args.request.aiInstruction)) : "",
    selectedShot?.visualBrief ? "Selected shot: " + JSON.stringify(withoutRepeatedCopy(selectedShot.visualBrief)) : "",
    args.request.creationMode !== "free" ? `Visual choices: style=${args.request.visualStyle}; rendering=${args.request.imageStyle}; framing=${args.request.shotType}; setting=${args.request.settingCriterion}; focus=${args.request.focusCriterion}. These are directions, never written labels.` : "",
    args.businessDnaDirection ? "Account visual context: " + withoutRepeatedCopy(args.businessDnaDirection) : "",
    args.brandColors.length ? `Brand colours are restrained accents only: ${args.brandColors.join(", ")}. Preserve natural skin, clothing, sky and decor; never show swatches, hex codes or a palette.` : "",
    args.officialLogo?.length ? "The separately supplied last image is the official logo: integrate it faithfully once in the scene, preserving its exact lettering, colours, proportions and transparency. Place it legibly even over a busy decor, using a restrained native contrast treatment if needed. No later logo overlay will be added." : "Do not invent a logo.",
    copy.length ? `VISIBLE COPY, ONCE ONLY, at the ${position} with safe margins. Preserve every word, accent, case and punctuation without translation. Mentions in the brief refer to the same copy, never another occurrence:\n${copy.join("\n")}\nEND VISIBLE COPY. Do not invent other headlines or contact details.` : noCopyDirection,
    "Prepare only the visual scene. The existing video pipeline owns speech, selected voices, music and subtitles; never render dialogue or technical instructions as visible words.",
  ].filter(Boolean).join("\n");
}

export async function prepareHeygenCompleteScene(args: AiVideoProviderGenerationArgs, preparedReferences: readonly Buffer[], characterReference: number): Promise<Buffer> {
  args.signal?.throwIfAborted();
  const references = sceneReferences(args, characterReference);
  if (references.some(reference => !Buffer.isBuffer(preparedReferences[reference.index]) || !preparedReferences[reference.index].length)) {
    throw new Error("ai_media_heygen_scene_reference_missing");
  }
  const result = await generateAiMediaImage({ accountId: args.accountId, imageEngine: "flux", operation: "generate",
    format: args.request.format, creationMode: "free", identityMode: args.request.identityMode,
    identityReferences: references.map(reference => preparedReferences[reference.index]),
    referenceRoles: references.map(({ image }) => ({ role: image.role, usage: image.usage, characterIndex: image.characterIndex })),
    officialLogo: args.officialLogo || null, size: resolveAiMediaNativeImageSize(args.request.format),
    prompt: buildHeygenCompleteScenePrompt(args, characterReference), signal: args.signal });
  args.signal?.throwIfAborted();
  if (!result.buffer?.length) throw new Error("ai_media_heygen_scene_missing");
  // Resizing preserves the whole AI-composed shot; no extraction, local person
  // overlay or cover crop can recreate the floating-bust defect afterwards.
  return prepareHeygenAvatarImage(result.buffer, args.request.format);
}
