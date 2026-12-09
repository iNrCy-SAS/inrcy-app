import type { AiMediaGenerationRequest } from "./aiMediaGenerationContracts.ts";
import { deduplicateAiMediaNativeImageText } from "./aiMediaNativeImageText.ts";

export function getAiMediaNativeVideoVisibleText(request: AiMediaGenerationRequest, headline?: string) {
  if (!request.withText || request.textMode === "none") return "";
  return request.textMode === "exact" ? request.exactText || "" : headline || "";
}

/** Deduplicate only the display copy; the saved brief and spoken lines stay intact. */
export function deduplicateAiMediaNativeVideoText(value: string, request: AiMediaGenerationRequest, headline?: string) {
  return deduplicateAiMediaNativeImageText(value, getAiMediaNativeVideoVisibleText(request, headline));
}

export function buildAiMediaNativeVideoPresentation(args: {
  request: AiMediaGenerationRequest;
  contentLanguage?: string;
  headline?: string;
  hasOfficialLogo?: boolean;
  nativeScenePrepared?: boolean;
}, compact = false) {
  const { request } = args, text = getAiMediaNativeVideoVisibleText(request, args.headline);
  const position = request.videoTextPosition || "bottom";
  if (args.nativeScenePrepared) return [
    "PREPARED FIRST FRAME: preserve its complete native scene, distinct people, decor and any already-integrated text/logo; animate coherently without adding another title, logo, person or visual overlay.",
    request.withMusic ? "MUSIC: generate suitable instrumental music natively below speech; no sung lyrics."
      : "MUSIC OFF: no soundtrack or generated music; natural ambience is allowed.",
  ].join("\n");
  return [
    compact ? "NATIVE FINISHED VIDEO: all selected visuals/audio are native; nothing added afterwards."
      : "NATIVE FINISHED VIDEO: the selected engine integrates the whole scene, people, text, logo and requested audio; no visual or sound elements are added afterwards.",
    text ? `VISIBLE TEXT (once, exact case/accents/punctuation, never translate; ${position}, readable inside the final safe frame):\n${text}\nEND VISIBLE TEXT.${compact ? " Never duplicate." : " Any matching mention in the brief refers to this same single element, never a second title."}`
      : request.withText && request.textMode !== "none" ? `VISIBLE TEXT: create one brief-relevant, short factual title in ${args.contentLanguage || "fr"}; render it natively once, never copy the whole brief.`
        : "No unsolicited titles, prices, contact details or promotional lettering; preserve other visual text explicitly requested in the brief.",
    request.withText && request.textMode === "ai" ? `VISIBLE TEXT LANGUAGE: ${args.contentLanguage || "fr"}; keep the selected title word for word.` : "",
    args.hasOfficialLogo ? compact ? "LOGO: last reference, official; integrate natively once, exact letters/colours/shape/proportions, legible over decor, never covering faces."
      : "OFFICIAL LOGO: the additional final image reference is the official logo, not a person/product. Integrate it natively once, with exact lettering, colours, shape and proportions; place it legibly even over a busy scene without hiding faces or essential details. Never duplicate it or invent a replacement."
      : request.logoMode === "none" ? "No added brand logo." : "Do not invent an unavailable official logo.",
    request.withMusic ? "MUSIC: generate instrumental music natively below speech; no sung lyrics."
      : "MUSIC OFF: no generated music despite brief; natural ambience allowed.",
  ].join("\n");
}
