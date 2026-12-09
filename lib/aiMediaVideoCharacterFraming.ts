import type { AiMediaGenerationRequest } from "./aiMediaGenerationContracts.ts";

type FramingRequest = Pick<AiMediaGenerationRequest, "format" | "videoEngine" | "videoResolution" | "inspirationImages">;
type AspectRatio = "1:1" | "4:5" | "3:4" | "9:16" | "16:9";
const FINAL_ASPECTS = { square: "1:1", portrait: "4:5", story: "9:16", landscape: "16:9" } as const;
const ratio = (value: AspectRatio) => { const [width, height] = value.split(":").map(Number); return width / height; };

/** Mirrors the native canvases selected by the existing provider adapters.
 * It changes framing instructions only: references and the final crop stay intact. */
function nativeAspect(request: FramingRequest): AspectRatio {
  if (["omni", "veo", "veo-lite"].includes(request.videoEngine || "omni")) {
    return request.format === "portrait" || request.format === "story" ? "9:16" : "16:9";
  }
  if (request.videoEngine === "heygen-avatar") return FINAL_ASPECTS[request.format];
  if (request.videoEngine === "kling" || request.videoEngine === "kling-flash") {
    return request.format === "story" ? "9:16" : request.format === "landscape" ? "16:9" : "1:1";
  }
  if (request.videoEngine === "heygen" && request.videoResolution === "1080p") {
    return request.format === "portrait" || request.format === "story" ? "9:16" : "16:9";
  }
  return request.format === "portrait" ? "3:4" : FINAL_ASPECTS[request.format];
}

/** Visible normalized bounds after aiMediaGeneratedVideo's fill-and-crop:
 * horizontal crop is centred; vertical crop is top-anchored for square,
 * 16% down for portrait/story, centred for landscape. */
export function getAiMediaVideoFinalCropBounds(request: FramingRequest, sourceAspect = nativeAspect(request)) {
  const source = ratio(sourceAspect), finalAspect = FINAL_ASPECTS[request.format], target = ratio(finalAspect);
  const visibleWidth = Math.min(1, target / source), visibleHeight = Math.min(1, source / target);
  const left = (1 - visibleWidth) / 2;
  const top = (1 - visibleHeight) * (request.format === "square" ? 0 : target < 1 ? 0.16 : 0.5);
  return { sourceAspect, finalAspect, left, top, right: left + visibleWidth, bottom: top + visibleHeight };
}

/** Native integration, never a request to paste or redraw a local character.
 * Explicit close-ups, full-body shots and intentional clipping remain user choices. */
export function buildAiMediaVideoCharacterFramingDirection(request: FramingRequest, options: { nativeAspectRatio?: AspectRatio; compact?: boolean } = {}) {
  const bounds = getAiMediaVideoFinalCropBounds(request, options.nativeAspectRatio);
  const hasCharacters = request.inspirationImages.some(image => image.role === "character" && image.usage !== "inspiration");
  const integration = hasCharacters
    ? options.compact ? "CAST: Native scene integration; same identities, coherent scale/perspective/light/shadows/occlusion. No pasted cards/floating cut-outs: cropped torsos continue out of frame or behind scene objects. Explicit framing wins; otherwise full heads/headroom, never forced full bodies or extra people."
      : "CHARACTER STAGING: Integrate referenced people natively into the scene, preserving identity with coherent scale, perspective, light, shadows and occlusion. A cropped portrait is an identity guide, never a pasted card or floating cut-out: let its torso continue beyond the final frame or behind a plausible scene occluder. Follow explicit user framing; otherwise keep the whole head with headroom. Do not force a full-body shot or add people."
    : "";
  const cropped = bounds.left > 0.001 || bounds.top > 0.001 || bounds.right < 0.999 || bounds.bottom < 0.999;
  const safeFrame = cropped
    ? `FINAL ${bounds.finalAspect} CROP from native ${bounds.sourceAspect}: ${options.compact ? "faces/heads/action within" : "keep essential faces, heads and action inside"} x=${Math.ceil(bounds.left * 100)}–${Math.floor(bounds.right * 100)}%, y=${Math.ceil(bounds.top * 100)}–${Math.floor(bounds.bottom * 100)}%. ${options.compact ? "Explicit clipping wins. Fill frame; no guides." : "Leave breathing room unless intentional clipping is explicitly requested. Fill the canvas; never draw these guides."}`
    : "";
  return [integration, safeFrame].filter(Boolean).join("\n");
}
