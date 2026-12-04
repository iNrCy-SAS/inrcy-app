import "server-only";

import path from "node:path";
import sharp from "sharp";

import type { AiMediaCreativeScene } from "@/lib/aiMediaCreativePlan";
import type { AiMediaFreeLogoPlacement } from "@/lib/aiMediaFreeGenerationPrompt";
import type { AiMediaImageLogoReservation } from "./aiMediaLocalLogoCompositionPrompt.ts";
import type {
  AiMediaImagePurpose,
  AiMediaLogoMode,
  AiMediaVisualStyle,
} from "@/lib/aiMediaGenerationContracts";
import {
  AI_MEDIA_VISIBLE_BODY_MAX_CHARACTERS,
  AI_MEDIA_VISIBLE_TITLE_MAX_CHARACTERS,
  acceptCompleteAiMediaVisibleCopy,
} from "@/lib/aiMediaTextIntegrity";
import {
  resolveAiMediaVideoCopyPlacement,
  resolveAiMediaVideoOverlayLayout,
} from "@/lib/aiMediaVideoLayout";

type RenderBaseArgs = {
  width: number;
  height: number;
  logo: Buffer | null;
  /** A requested official asset must not silently disappear from the result. */
  requireLogo?: boolean;
  colors: [string, string, string];
  companyName: string;
  visualStyle: AiMediaVisualStyle;
  logoMode: AiMediaLogoMode;
  logoPlacement?: AiMediaFreeLogoPlacement;
  /** A new free image reserves this exact region before the provider renders text. */
  imageLogoReservation?: AiMediaImageLogoReservation;
  imagePurpose?: AiMediaImagePurpose;
  /**
   * Copie saisie par l'utilisateur en mode `exact`. Elle suit un compositeur
   * dédié : les garde-fous courts des titres générés ne doivent jamais la
   * rejeter ni la condenser dans trois lignes illisibles.
   */
  exactText?: string;
  /** Explicit Free video copy is positioned independently from guided layouts. */
  videoTextPosition?: "top" | "center" | "bottom";
  imageTextPosition?: "top" | "center" | "bottom";
  videoTextWithSubtitles?: boolean;
  /** Numéro vérifié du profil, composé localement avec le texte exact. */
  contactPhone?: string;
  /** Image-only copy stays in its promised half, preserving a provider-integrated logo. */
  nativeLogoTextSafeZone?: boolean;
};

export type AiMediaImageCompositionCopy = {
  headline: string;
  subline: string;
  cta: string;
};

// Sharp/Pango cannot rely on the fonts installed by a serverless host. Vercel
// was therefore replacing every caption character with the missing-glyph box.
// Next ships Geist with the application; the route trace below explicitly
// retains it and every text layer supplies the file directly to Pango.
const OVERLAY_FONT_FILE = path.join(
  process.cwd(),
  "node_modules",
  "next",
  "dist",
  "compiled",
  "@vercel",
  "og",
  "Geist-Regular.ttf"
);

function escapeXml(value: string) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeOverlayText(value: string) {
  return (
    String(value || "")
      .normalize("NFKC")
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
      // Geist couvre les alphabets latins utilisés par l'application. Les emoji
      // et pictogrammes couleur, eux, seraient à nouveau rendus en carrés.
      .replace(
        /[^\p{Script=Latin}\p{M}\p{N}\s.,;:!?…'’"“”()&+#\-–—/%€@·•]/gu,
        " "
      )
      .replace(/\s+/g, " ")
      .trim()
  );
}

type WrappedOverlayText = {
  lines: string[];
};

function wrapNormalizedOverlayText(
  normalized: string,
  maxCharacters: number
): WrappedOverlayText {
  const words = normalized.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharacters || !current) {
      current = candidate;
      continue;
    }
    lines.push(current);
    current = word;
  }
  if (current) lines.push(current);
  return { lines };
}

function wrapCompleteOverlayText(
  value: string,
  maxCharacters: number,
  maxLines: number,
  maximum: number
) {
  const validated = acceptCompleteAiMediaVisibleCopy(value, maximum);
  const normalized = safeOverlayText(validated);
  const lineLimit = Math.max(1, Math.round(maxLines));
  if (!normalized) return [];

  // Widen only as much as needed to keep every word in the available lines.
  // Rasterization then scales the complete line to its box; no suffix is lost.
  for (
    let measure = Math.max(1, Math.round(maxCharacters));
    measure <= normalized.length;
    measure += 1
  ) {
    const wrapped = wrapNormalizedOverlayText(normalized, measure).lines;
    if (wrapped.length <= lineLimit) return wrapped;
  }
  return [normalized];
}

export function wrapAiMediaOverlayText(
  value: string,
  maxCharacters: number,
  maxLines: number
) {
  return wrapCompleteOverlayText(
    value,
    maxCharacters,
    maxLines,
    AI_MEDIA_VISIBLE_TITLE_MAX_CHARACTERS
  );
}

export function wrapAiMediaOverlayBodyText(
  value: string,
  maxCharacters: number,
  maxLines: number
) {
  return wrapCompleteOverlayText(
    value,
    maxCharacters,
    maxLines,
    AI_MEDIA_VISIBLE_BODY_MAX_CHARACTERS
  );
}

/**
 * Répartit un texte exact complet sans appliquer les plafonds éditoriaux des
 * accroches IA. Le nombre de caractères par ligne peut seulement être élargi
 * pour faire tenir toutes les lignes : aucun préfixe, suffixe ou mot n'est
 * supprimé.
 */
export function wrapAiMediaExactOverlayText(
  value: string,
  maxCharacters: number,
  maxLines: number
) {
  const normalized = safeOverlayText(value);
  const lineLimit = Math.max(1, Math.round(maxLines));
  if (!normalized) return [];
  for (
    let measure = Math.max(1, Math.round(maxCharacters));
    measure <= normalized.length;
    measure += 1
  ) {
    const wrapped = wrapNormalizedOverlayText(normalized, measure).lines;
    if (wrapped.length <= lineLimit) return wrapped;
  }
  return [normalized];
}

async function rasterTextLayer(args: {
  text: string;
  fontSize: number;
  fontWeight: 500 | 700 | 800;
  color: string;
  left: number;
  top: number;
  maxWidth: number;
}) {
  const text = safeOverlayText(args.text);
  if (!text) return null;
  const maximumWidth = Math.max(1, Math.round(args.maxWidth));
  const rendered = await sharp({
    text: {
      text: `<span foreground="${args.color}" weight="${
        args.fontWeight
      }">${escapeXml(text)}</span>`,
      font: `Geist ${args.fontSize}`,
      fontfile: OVERLAY_FONT_FILE,
      rgba: true,
      dpi: 72,
      wrap: "none",
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  const input =
    rendered.info.width > maximumWidth
      ? await sharp(rendered.data)
          .resize({
            width: maximumWidth,
            fit: "inside",
            withoutEnlargement: true,
          })
          .png()
          .toBuffer()
      : rendered.data;
  return {
    input,
    left: Math.max(0, Math.round(args.left)),
    top: Math.max(0, Math.round(args.top)),
  };
}

function styleOverlayOpacity(style: AiMediaVisualStyle) {
  if (style === "clean") return 0.64;
  if (style === "premium" || style === "expert") return 0.78;
  if (style === "colorful" || style === "dynamic") return 0.68;
  return 0.72;
}

function isNearWhiteCanvasPixel(
  data: Buffer,
  offset: number,
  minimumChannel = 208,
  maximumChroma = 48
) {
  const red = data[offset] || 0;
  const green = data[offset + 1] || 0;
  const blue = data[offset + 2] || 0;
  const alpha = data[offset + 3] || 0;
  const minimum = Math.min(red, green, blue);
  const chroma = Math.max(red, green, blue) - minimum;
  return alpha >= 16 && minimum >= minimumChannel && chroma <= maximumChroma;
}

/**
 * Les anciens logos JPEG/PNG ont parfois été enregistrés sur un rectangle
 * blanc. On ne le détoure que lorsque le bord de l'image prouve qu'il s'agit
 * bien d'un canvas blanc opaque. Les réserves blanches enfermées dans les
 * contours font partie de ce même fond. Un logo blanc dont le bord est
 * transparent ne déclenche donc jamais ce traitement.
 */
async function removeOpaqueNearWhiteEdgeCanvas(input: Buffer) {
  const decoded = await sharp(input, {
    failOn: "none",
    pages: 1,
    limitInputPixels: 16_000_000,
  })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = decoded.info;
  if (width < 3 || height < 3 || channels !== 4) return input;

  const border = new Set<number>();
  for (let x = 0; x < width; x += 1) {
    border.add(x);
    border.add((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    border.add(y * width);
    border.add(y * width + width - 1);
  }
  let opaqueWhiteBorderPixels = 0;
  for (const index of border) {
    const offset = index * 4;
    const alpha = decoded.data[offset + 3] || 0;
    if (alpha >= 224 && isNearWhiteCanvasPixel(decoded.data, offset, 234, 24)) {
      opaqueWhiteBorderPixels += 1;
    }
  }
  if (opaqueWhiteBorderPixels / border.size < 0.68) return input;

  const visited = new Uint8Array(width * height);
  const queue = new Uint32Array(width * height);
  let head = 0;
  let tail = 0;
  const enqueue = (index: number) => {
    if (visited[index]) return;
    if (!isNearWhiteCanvasPixel(decoded.data, index * 4)) return;
    visited[index] = 1;
    queue[tail] = index;
    tail += 1;
  };
  for (const index of border) enqueue(index);
  // Un contour fermé peut enfermer une partie du fond d'origine (ex. entre
  // deux tiges reliées). Le flood-fill extérieur seul laisse alors une bande
  // blanche. On amorce aussi ces réserves, uniquement après avoir prouvé le
  // fond blanc opaque ; les vrais logos blancs sur alpha restent intacts.
  for (let index = 0; index < width * height; index += 1) {
    if (isNearWhiteCanvasPixel(decoded.data, index * 4, 234, 24)) enqueue(index);
  }

  while (head < tail) {
    const index = queue[head] || 0;
    head += 1;
    const x = index % width;
    const y = Math.floor(index / width);
    const offset = index * 4;
    const red = decoded.data[offset] || 0;
    const green = decoded.data[offset + 1] || 0;
    const blue = decoded.data[offset + 2] || 0;
    const alpha = decoded.data[offset + 3] || 0;
    const minimum = Math.min(red, green, blue);
    const chroma = Math.max(red, green, blue) - minimum;
    // Le coeur blanc devient transparent ; la frange quasi blanche garde une
    // fraction d'alpha pour un contour antialiasé sans halo dur.
    const luminanceStrength = Math.max(0, Math.min(1, (minimum - 208) / 38));
    const neutralityStrength = Math.max(0, Math.min(1, 1 - chroma / 48));
    decoded.data[offset + 3] = Math.round(
      alpha * (1 - luminanceStrength * neutralityStrength)
    );
    if (x > 0) enqueue(index - 1);
    if (x + 1 < width) enqueue(index + 1);
    if (y > 0) enqueue(index - width);
    if (y + 1 < height) enqueue(index + width);
  }

  return await sharp(decoded.data, {
    raw: { width, height, channels: 4 },
  })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}

async function prepareLogo(
  logo: Buffer | null,
  width: number,
  height: number,
  logoMode: AiMediaLogoMode,
  placement?: AiMediaFreeLogoPlacement,
  imageOutput = false
) {
  if (!logo) return null;
  const visible = logoMode === "visible";
  try {
    const orientedLogo = await sharp(logo, {
      failOn: "none",
      pages: 1,
      density: 220,
      limitInputPixels: 40_000_000,
    })
      .rotate()
      .resize({
        width: 1_600,
        height: 1_600,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer();
    const transparentLogo = await removeOpaqueNearWhiteEdgeCanvas(orientedLogo);
    // Image branding is readable at phone size. The video dimensions retain
    // their existing discreet overlay contract, including no enlargement.
    const imageSize = placement?.size === "large"
      ? { width: width * 0.36, height: Math.min(width, height) * 0.3 }
      : placement?.size === "small"
      ? { width: width * 0.13, height: Math.min(width, height) * 0.1 }
      : { width: width * (visible ? 0.27 : 0.23), height: Math.min(width, height) * (visible ? 0.22 : 0.19) };
    const rendered = await sharp(transparentLogo, {
      failOn: "none",
      pages: 1,
      limitInputPixels: 16_000_000,
    })
      // Ne jamais fabriquer de fond : un logo PNG/WebP transparent reste
      // transparent jusque dans le calque vidéo final. On retire uniquement
      // les marges alpha réellement vides, sans effacer les éléments blancs
      // qui peuvent faire partie du logo officiel.
      .trim({
        background: { r: 0, g: 0, b: 0, alpha: 0 },
        threshold: 8,
      })
      .resize({
        width: imageOutput ? Math.max(1, Math.round(imageSize.width)) : Math.round(width * (placement?.size === "large" ? 0.32 : placement?.size === "small" ? 0.09 : visible ? 0.16 : 0.12)),
        height: imageOutput ? Math.max(1, Math.round(imageSize.height)) : Math.round(height * (placement?.size === "large" ? 0.22 : placement?.size === "small" ? 0.04 : visible ? 0.06 : 0.048)),
        fit: "inside",
        withoutEnlargement: !imageOutput,
      })
      .png()
      .toBuffer({ resolveWithObject: true });
    return {
      buffer: rendered.data,
      width: rendered.info.width,
      height: rendered.info.height,
    };
  } catch {
    return null;
  }
}

type ImageLogoOverlay = { input: Buffer; left: number; top: number };

export type AiMediaImageLogoLayout = {
  width: number;
  height: number;
  left: number;
  top: number;
  /** Display scale relative to the default footprint for this output format. */
  scale: number;
  fallback?: "reserved-band";
  photo?: { left: number; top: number; width: number; height: number };
};

/** An Agent-only last resort: keep the complete image and logo in disjoint regions. */
async function composeImageWithReservedLogoBand(
  args: RenderBaseArgs & { input: Buffer; onLogoLayout?: (layout: AiMediaImageLogoLayout) => void }
) {
  const logo = await prepareLogo(args.logo, args.width, args.height, args.logoMode, args.logoPlacement, true);
  if (!logo || args.logoMode === "none") throw new Error("ai_media_required_logo_not_composed");
  const padding = Math.max(4, Math.round(Math.min(args.width, args.height) * 0.045));
  const bandHeight = logo.height + padding * 2;
  const vertical = args.logoPlacement?.vertical || "bottom";
  const bandTop = vertical === "top" ? 0 : vertical === "center" ? Math.floor((args.height - bandHeight) / 2) : args.height - bandHeight;
  const photoTop = vertical === "top" ? bandHeight : 0;
  const photoHeight = vertical === "center" ? bandTop : args.height - bandHeight;
  if (bandTop < 0 || photoHeight < 1 || logo.width > args.width - padding * 2) throw new Error("ai_media_logo_no_safe_placement");
  const decoded = await sharp(logo.buffer).toColourspace("srgb").ensureAlpha().raw().toBuffer();
  let luminance = 0, opacity = 0;
  for (let offset = 0; offset < decoded.length; offset += 4) {
    const alpha = decoded[offset + 3] / 255;
    luminance += (0.2126 * decoded[offset] + 0.7152 * decoded[offset + 1] + 0.0722 * decoded[offset + 2]) * alpha;
    opacity += alpha;
  }
  if (!opacity) throw new Error("ai_media_required_logo_not_composed");
  const background = luminance / opacity > 150 ? "#101c30" : "#ffffff";
  const contained = await sharp(args.input, { failOn: "error", pages: 1, limitInputPixels: 50_000_000 })
    .resize({ width: args.width, height: photoHeight, fit: "inside", withoutEnlargement: true })
    .png().toBuffer({ resolveWithObject: true });
  const photo = { left: Math.floor((args.width - contained.info.width) / 2),
    top: photoTop + Math.floor((photoHeight - contained.info.height) / 2), width: contained.info.width, height: contained.info.height };
  const horizontal = args.logoPlacement?.horizontal || "right";
  const left = horizontal === "left" ? padding : horizontal === "center" ? Math.floor((args.width - logo.width) / 2) : args.width - padding - logo.width;
  const top = bandTop + padding;
  const buffer = await sharp({ create: { width: args.width, height: args.height, channels: 3, background } })
    .composite([{ input: contained.data, left: photo.left, top: photo.top }, { input: logo.buffer, left, top }])
    .jpeg({ quality: 90, mozjpeg: true, progressive: true, chromaSubsampling: "4:2:0", optimiseCoding: true, optimiseScans: true }).toBuffer();
  args.onLogoLayout?.({ width: logo.width, height: logo.height, left, top, scale: 1, fallback: "reserved-band", photo });
  return buffer;
}

/**
 * Choose a quiet, contrasting edge of this image, not a fixed corner. This
 * bounded pixel analysis rejects busy edges; it does not recognize text,
 * faces or objects. A provider reservation is a preference, never evidence
 * that the received pixels are clear. Explicit user axes remain authoritative.
 */
async function buildImageBrandOverlays(
  args: RenderBaseArgs & { input: Buffer; withText: boolean; onLogoLayout?: (layout: AiMediaImageLogoLayout) => void }
): Promise<ImageLogoOverlay[]> {
  if (args.logoMode === "none") {
    if (args.requireLogo) throw new Error("ai_media_required_logo_not_composed");
    return [];
  }
  const preparedLogo = await prepareLogo(args.logo, args.width, args.height, args.logoMode, args.logoPlacement, true);
  if (!preparedLogo) {
    if (args.requireLogo) throw new Error("ai_media_required_logo_not_composed");
    return [];
  }
  let logo = preparedLogo;
  const [background, logoSample] = await Promise.all([
    sharp(args.input).resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true }).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(logo.buffer).resize(32, 32, { fit: "fill" }).toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
  ]);
  const marginX = Math.min(Math.round(args.width * 0.045), Math.floor((args.width - logo.width) / 2));
  const marginY = Math.min(Math.round(args.height * 0.045), Math.floor((args.height - logo.height) / 2));
  const reservation = args.imageLogoReservation;
  const axesX = args.logoPlacement?.horizontal ? [args.logoPlacement.horizontal] : ["left", "right"] as const;
  const axesY = args.logoPlacement?.vertical ? [args.logoPlacement.vertical] : ["top", "bottom"] as const;
  const luminance = (red: number, green: number, blue: number) => (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  const backgroundOffset = (x: number, y: number) => {
    const sampleX = Math.max(0, Math.min(background.info.width - 1, Math.round(x * background.info.width / args.width)));
    const sampleY = Math.max(0, Math.min(background.info.height - 1, Math.round(y * background.info.height / args.height)));
    return (sampleY * background.info.width + sampleX) * background.info.channels;
  };
  const backgroundPixel = (x: number, y: number) => {
    const offset = backgroundOffset(x, y);
    return luminance(background.data[offset], background.data[offset + 1], background.data[offset + 2]);
  };
  const colorDifference = (x: number, y: number, nextX: number, nextY: number) => {
    const from = backgroundOffset(x, y), to = backgroundOffset(nextX, nextY);
    return Math.max(...[0, 1, 2].map(channel => Math.abs(background.data[from + channel] - background.data[to + channel]) / 255));
  };
  const positionsForSize = () => axesY.flatMap(vertical => axesX.map(horizontal => {
    const preferred = reservation?.horizontal === horizontal && reservation.vertical === vertical;
    const left = preferred && reservation
      ? Math.round(reservation.left * args.width + (reservation.width * args.width - logo.width) * (horizontal === "left" ? 0 : horizontal === "center" ? 0.5 : 1))
      : horizontal === "left" ? marginX : horizontal === "center" ? Math.round((args.width - logo.width) / 2) : args.width - marginX - logo.width;
    const top = preferred && reservation
      ? Math.round(reservation.top * args.height + (reservation.height * args.height - logo.height) * (vertical === "top" ? 0 : vertical === "center" ? 0.5 : 1))
      : vertical === "top" ? marginY : vertical === "center" ? Math.round((args.height - logo.height) / 2) : args.height - marginY - logo.height;
    const regionWidth = preferred && reservation ? reservation.width * args.width
      : args.width * (args.logoPlacement?.size === "large" ? 0.36 : args.logoPlacement?.size === "small" ? 0.13 : args.logoMode === "visible" ? 0.27 : 0.23);
    const regionHeight = preferred && reservation ? reservation.height * args.height
      : Math.min(args.width, args.height) * (args.logoPlacement?.size === "large" ? 0.3 : args.logoPlacement?.size === "small" ? 0.1 : args.logoMode === "visible" ? 0.22 : 0.19);
    return { left, top, preferred, horizontal, vertical, regionWidth, regionHeight };
  }));
  const inspect = ({ left, top, preferred, vertical }: ReturnType<typeof positionsForSize>[number]) => {
    // Inspect the real, alpha-trimmed logo rectangle plus breathing room. The
    // small tiles prevent sparse lettering from disappearing in a whole-box
    // average. These conservative texture limits are deliberately not OCR.
    const padding = Math.max(4, Math.round(Math.min(args.width, args.height) * 0.012));
    const sampleLeft = Math.max(0, left - padding), sampleTop = Math.max(0, top - padding);
    const sampleWidth = Math.min(args.width, left + logo.width + padding) - sampleLeft;
    const sampleHeight = Math.min(args.height, top + logo.height + padding) - sampleTop;
    const tileEdges = new Array<number>(64).fill(0);
    let edgeCount = 0, colorDetail = 0;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const sampleX = sampleLeft + (x + 0.5) * sampleWidth / 64;
      const sampleY = sampleTop + (y + 0.5) * sampleHeight / 64;
      const dx = colorDifference(sampleX, sampleY, sampleX + args.width / background.info.width, sampleY);
      const dy = colorDifference(sampleX, sampleY, sampleX, sampleY + args.height / background.info.height);
      const edges = Number(dx > 0.12) + Number(dy > 0.12);
      edgeCount += edges; colorDetail += dx + dy;
      tileEdges[Math.floor(y / 8) * 8 + Math.floor(x / 8)] += edges;
    }
    const clearEnough = colorDetail / 8192 <= 0.03 && edgeCount / 8192 <= 0.04
      && Math.max(...tileEdges) / 128 <= 0.12;
    let sum = 0, squared = 0, detail = 0, contrast = 0, opacity = 0, logoLuminance = 0;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const sampleX = left + (x + 0.5) * logo.width / 32;
      const sampleY = top + (y + 0.5) * logo.height / 32;
      const value = backgroundPixel(sampleX, sampleY);
      sum += value; squared += value * value;
      detail += Math.abs(value - backgroundPixel(sampleX + args.width / background.info.width, sampleY))
        + Math.abs(value - backgroundPixel(sampleX, sampleY + args.height / background.info.height));
      const offset = (y * 32 + x) * 4;
      const alpha = logoSample.data[offset + 3] / 255;
      const logoValue = luminance(logoSample.data[offset], logoSample.data[offset + 1], logoSample.data[offset + 2]);
      contrast += Math.abs(value - logoValue) * alpha;
      logoLuminance += logoValue * alpha; opacity += alpha;
    }
    const mean = sum / 1024;
    const variance = Math.sqrt(Math.max(0, squared / 1024 - mean * mean));
    const meanContrast = opacity ? contrast / opacity : 0;
    // Editorial copy is rendered first and also appears in the detail sample.
    // Prefer its upper counterpart when no vertical position was requested.
    const copyPenalty = args.withText && !args.logoPlacement?.vertical && vertical === "bottom" ? 0.4 : 0;
    return { left, top, preferred, clearEnough, contrast: meanContrast, logoLuminance: opacity ? logoLuminance / opacity : 0,
      score: detail / 1024 * 2 + variance * 0.7 + Math.max(0, 0.35 - meanContrast) * 1.5 + copyPenalty };
  };
  const findClearPlacements = () => {
    const positions = positionsForSize();
    const anchors = positions.map(inspect).filter(candidate => candidate.clearEnough);
    if (anchors.length || (args.logoPlacement?.horizontal && args.logoPlacement?.vertical)) return anchors;
    // A wide/tall logo occupies only part of its reserved corner rectangle.
    // Search that remaining space with the same pixel checks and requested axes.
    const nearby = positions.flatMap(position => {
      const offsetsX = args.logoPlacement?.horizontal || position.regionWidth - logo.width < 1 ? [0] : [0, 0.25, 0.5, 0.75, 1];
      const offsetsY = args.logoPlacement?.vertical || position.regionHeight - logo.height < 1 ? [0] : [0, 0.25, 0.5, 0.75, 1];
      return offsetsY.flatMap(y => offsetsX.flatMap(x => {
        if (!x && !y) return [];
        const left = Math.round(position.left + x * Math.max(0, position.regionWidth - logo.width) * (position.horizontal === "right" ? -1 : 1));
        const top = Math.round(position.top + y * Math.max(0, position.regionHeight - logo.height) * (position.vertical === "bottom" ? -1 : 1));
        return left < 0 || top < 0 || left + logo.width > args.width || top + logo.height > args.height
          ? [] : [{ ...position, left, top }];
      }));
    });
    return nearby.map(inspect).filter(candidate => candidate.clearEnough);
  };
  let acceptable = findClearPlacements();
  if (!acceptable.length && !args.logoPlacement?.size) {
    // Source pixels are not display pixels. Fit a default-size official asset
    // to this output's free space before rejecting the already generated image.
    // Keep its aspect ratio, original file, requested axes and safe-pixel checks;
    // never make it arbitrarily tiny or reinterpret an explicit size instruction.
    const originalLogo = logo;
    for (const scale of [0.85, 0.7, 0.65]) {
      const resized = await sharp(originalLogo.buffer).resize({
        width: Math.max(1, Math.round(originalLogo.width * scale)),
        height: Math.max(1, Math.round(originalLogo.height * scale)),
        fit: "inside", withoutEnlargement: true,
      }).png().toBuffer({ resolveWithObject: true });
      logo = { buffer: resized.data, width: resized.info.width, height: resized.info.height };
      acceptable = findClearPlacements();
      if (acceptable.length) break;
    }
  }
  if (!acceptable.length) {
    // Optional branding must not discard a generated image or cover busy
    // content. Explicitly required logos retain the same safe-placement rule.
    if (args.requireLogo !== false) throw new Error("ai_media_logo_no_safe_placement");
    return [];
  }
  const chosen = acceptable.find(candidate => candidate.preferred)
    || acceptable.reduce((best, candidate) => candidate.score < best.score ? candidate : best);
  args.onLogoLayout?.({ width: logo.width, height: logo.height, left: chosen.left, top: chosen.top,
    scale: Math.round(logo.width / preparedLogo.width * 1_000) / 1_000 });
  const overlays: ImageLogoOverlay[] = [];
  if (chosen.contrast < 0.2) {
    // A small alpha-shaped halo improves separation on an unavoidable matching
    // background; the actual logo pixels stay unchanged, with no solid badge.
    const decoded = await sharp(logo.buffer).toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const shadow = Buffer.from(decoded.data);
    const tone = chosen.logoLuminance < 0.5 ? 255 : 0;
    for (let offset = 0; offset < shadow.length; offset += 4) {
      shadow[offset] = tone; shadow[offset + 1] = tone; shadow[offset + 2] = tone;
      shadow[offset + 3] = Math.round(shadow[offset + 3] * 0.7);
    }
    const padding = Math.max(2, Math.round(Math.min(args.width, args.height) * 0.003));
    const halo = await sharp(shadow, { raw: { width: decoded.info.width, height: decoded.info.height, channels: 4 } }).extend({ top: padding, bottom: padding, left: padding, right: padding, background: { r: 0, g: 0, b: 0, alpha: 0 } }).blur(Math.max(0.5, padding / 2)).png().toBuffer();
    overlays.push({ input: halo, left: Math.max(0, chosen.left - padding), top: Math.max(0, chosen.top - padding) });
  }
  overlays.push({ input: logo.buffer, left: chosen.left, top: chosen.top });
  return overlays;
}

function resolveSceneCopyLayout(
  args: RenderBaseArgs & { scene: AiMediaCreativeScene }
) {
  const layout = resolveAiMediaVideoOverlayLayout(args);
  const titleLines = wrapAiMediaOverlayText(
    args.scene.title,
    layout.copy.titleMaxCharacters,
    layout.copy.titleMaxLines
  );
  const bodyLines = wrapAiMediaOverlayBodyText(
    args.scene.body,
    layout.copy.bodyMaxCharacters,
    layout.copy.bodyMaxLines
  );
  const placement = resolveAiMediaVideoCopyPlacement({
    layout,
    titleLineCount: titleLines.length,
    bodyLineCount: bodyLines.length,
  });
  return { layout, placement, titleLines, bodyLines };
}

type ResolvedSceneCopyLayout = ReturnType<typeof resolveSceneCopyLayout>;

function sceneCopyBackdropSvg(
  args: RenderBaseArgs & { scene: AiMediaCreativeScene },
  resolved: ResolvedSceneCopyLayout
) {
  const { layout, placement } = resolved;
  const statement =
    args.scene.layout === "statement" || args.scene.layout === "cta";
  const shadeOpacity = statement ? 0.78 : styleOverlayOpacity(args.visualStyle);
  return Buffer.from(`
    <svg width="${args.width}" height="${
    args.height
  }" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#020617" stop-opacity="0"/>
          <stop offset="${
            placement.gradientStartPercent
          }%" stop-color="#020617" stop-opacity="0"/>
          <stop offset="${
            placement.gradientMiddlePercent
          }%" stop-color="#020617" stop-opacity="0.18"/>
          <stop offset="100%" stop-color="#020617" stop-opacity="${shadeOpacity}"/>
        </linearGradient>
        <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="${args.colors[0]}"/>
          <stop offset="0.5" stop-color="${args.colors[1]}"/>
          <stop offset="1" stop-color="${args.colors[2]}"/>
        </linearGradient>
      </defs>
      <rect width="${args.width}" height="${args.height}" fill="url(#shade)"/>
      <rect x="${layout.copy.left}" y="${placement.accentTop}" width="${
    layout.copy.accentWidth
  }" height="${layout.copy.accentHeight}" rx="${Math.ceil(
    layout.copy.accentHeight / 2
  )}" fill="url(#brand)"/>
    </svg>
  `);
}

async function renderSceneCopyOverlay(
  args: RenderBaseArgs & { scene: AiMediaCreativeScene }
) {
  const resolved = resolveSceneCopyLayout(args);
  const { layout, placement, titleLines, bodyLines } = resolved;
  const transparent = await sharp({
    create: {
      width: args.width,
      height: args.height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
  const hasVisibleCopy = [
    args.scene.eyebrow,
    ...titleLines,
    ...bodyLines,
  ].some((value) => String(value || "").trim().length > 0);
  if (!hasVisibleCopy) return transparent;
  const textLayers = await Promise.all([
    rasterTextLayer({
      text: args.scene.eyebrow.toLocaleUpperCase(),
      fontSize: layout.copy.eyebrowSize,
      fontWeight: 700,
      color: "#d5deed",
      left: layout.copy.left,
      top: placement.eyebrowTop,
      maxWidth: layout.copy.maxWidth,
    }),
    ...titleLines.map((line, index) =>
      rasterTextLayer({
        text: line,
        fontSize: layout.copy.titleSize,
        fontWeight: 800,
        color: "#ffffff",
        left: layout.copy.left,
        top: placement.titleFirstTop + index * layout.copy.titleLineHeight,
        maxWidth: layout.copy.maxWidth,
      })
    ),
    ...bodyLines.map((line, index) =>
      rasterTextLayer({
        text: line,
        fontSize: layout.copy.bodySize,
        fontWeight: 500,
        color: "#dbe3f0",
        left: layout.copy.left,
        top: placement.bodyFirstTop + index * layout.copy.bodyLineHeight,
        maxWidth: layout.copy.maxWidth,
      })
    ),
  ]);
  return await sharp(transparent)
    .composite([
      { input: sceneCopyBackdropSvg(args, resolved), top: 0, left: 0 },
      ...textLayers.filter((layer): layer is NonNullable<typeof layer> =>
        Boolean(layer)
      ),
    ])
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}

function resolveExactTextLayout(args: RenderBaseArgs) {
  const normalized = safeOverlayText(args.exactText || "");
  const contactPhone = safeOverlayText(args.contactPhone || "");
  const minimumDimension = Math.min(args.width, args.height);
  const portrait = args.height > args.width * 1.12;
  const marginX = Math.max(14, Math.round(args.width * (portrait ? 0.065 : 0.075)));
  const marginY = Math.max(14, Math.round(args.height * 0.065));
  const copyRegionWidth = args.nativeLogoTextSafeZone && !portrait ? Math.round(args.width * 0.5) : args.width;
  const copyRegionHeight = args.nativeLogoTextSafeZone && portrait ? Math.round(args.height * 0.5) : args.height;
  const panelLeft = marginX;
  const panelTop = args.height - copyRegionHeight + marginY;
  const panelWidth = Math.max(1, copyRegionWidth - marginX * 2);
  const panelHeight = Math.max(1, copyRegionHeight - marginY * 2);
  const padding = Math.max(14, Math.round(minimumDimension * 0.035));
  const contentWidth = Math.max(1, panelWidth - padding * 2);
  const eyebrowSize = Math.max(9, Math.round(minimumDimension * 0.018));
  const eyebrowHeight = args.companyName.trim()
    ? Math.round(eyebrowSize * 1.45)
    : 0;
  const contactSize = Math.max(10, Math.round(minimumDimension * 0.022));
  const contactHeight = contactPhone
    ? Math.round(contactSize * 2.15) + Math.round(padding * 0.45)
    : 0;
  const contentHeight = Math.max(
    1,
    panelHeight -
      padding * 2 -
      eyebrowHeight -
      Math.round(padding * 0.45) -
      contactHeight
  );
  const minimumFontSize = Math.max(9, Math.round(minimumDimension * 0.019));
  let fontSize = Math.max(
    minimumFontSize,
    Math.min(48, Math.round(minimumDimension * 0.037))
  );
  let lineHeight = Math.round(fontSize * 1.31);
  let maxCharacters = 24;
  let lines: string[] = [];

  for (;;) {
    maxCharacters = Math.max(
      22,
      Math.min(
        portrait ? 48 : 64,
        Math.floor(contentWidth / Math.max(1, fontSize * 0.55))
      )
    );
    lines = wrapNormalizedOverlayText(normalized, maxCharacters).lines;
    lineHeight = Math.round(fontSize * 1.31);
    if (
      lines.length * lineHeight <= contentHeight ||
      fontSize <= minimumFontSize
    ) {
      break;
    }
    fontSize -= 1;
  }

  const maximumLines = Math.max(1, Math.floor(contentHeight / lineHeight));
  lines = wrapAiMediaExactOverlayText(
    normalized,
    maxCharacters,
    maximumLines
  );
  const copyHeight = Math.min(contentHeight, lines.length * lineHeight);
  const copyTop =
    panelTop +
    padding +
    eyebrowHeight +
    Math.round(padding * 0.45) +
    Math.max(0, Math.round((contentHeight - copyHeight) / 2));
  return {
    lines,
    fontSize,
    lineHeight,
    marginX,
    marginY,
    panelLeft,
    panelTop,
    panelWidth,
    panelHeight,
    padding,
    contentWidth,
    eyebrowSize,
    contactPhone,
    contactSize,
    contactHeight,
    copyTop,
  };
}

type ExactTextLayout = ReturnType<typeof resolveExactTextLayout>;

function exactTextBackdropSvg(args: RenderBaseArgs, layout: ExactTextLayout) {
  const radius = Math.max(12, Math.round(Math.min(args.width, args.height) * 0.025));
  return Buffer.from(`
    <svg width="${args.width}" height="${args.height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="pageShade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#020617" stop-opacity="0.18"/>
          <stop offset="1" stop-color="#020617" stop-opacity="0.52"/>
        </linearGradient>
        <linearGradient id="brandLine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="${args.colors[0]}"/>
          <stop offset="0.5" stop-color="${args.colors[1]}"/>
          <stop offset="1" stop-color="${args.colors[2]}"/>
        </linearGradient>
      </defs>
      ${args.nativeLogoTextSafeZone ? "" : `<rect width="${args.width}" height="${args.height}" fill="url(#pageShade)"/>`}
      <rect x="${layout.panelLeft}" y="${layout.panelTop}" width="${layout.panelWidth}"
        height="${layout.panelHeight}" rx="${radius}" fill="#061225" fill-opacity="0.86"
        stroke="#ffffff" stroke-opacity="0.18"/>
      <rect x="${layout.panelLeft + layout.padding}" y="${
        layout.panelTop + layout.padding
      }" width="${Math.max(44, Math.round(layout.panelWidth * 0.16))}"
        height="${Math.max(4, Math.round(layout.eyebrowSize * 0.24))}" rx="4"
        fill="url(#brandLine)"/>
      ${
        layout.contactPhone
          ? `<rect x="${layout.panelLeft + layout.padding}" y="${
              layout.panelTop + layout.panelHeight - layout.padding - layout.contactSize * 1.9
            }" width="${Math.min(
              layout.contentWidth,
              Math.max(
                layout.contactSize * 7,
                layout.contactPhone.length * layout.contactSize * 0.62 + layout.contactSize * 4
              )
            )}" height="${layout.contactSize * 1.9}" rx="${layout.contactSize}"
            fill="url(#brandLine)" fill-opacity="0.94"/>`
          : ""
      }
    </svg>
  `);
}

/**
 * Compositeur longue copie utilisé exclusivement pour le texte exact. Une
 * zone éditoriale large et plusieurs lignes lisibles remplacent la légende
 * courte : jusqu'à 600 caractères sont réellement rasterisés, sans ellipse.
 */
async function renderExactTextOverlay(args: RenderBaseArgs) {
  const transparent = await sharp({
    create: {
      width: args.width,
      height: args.height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
  const layout = resolveExactTextLayout(args);
  if (!layout.lines.length) return transparent;
  const eyebrowTop =
    layout.panelTop + layout.padding + Math.max(7, Math.round(layout.eyebrowSize * 0.35));
  const textLayers = await Promise.all([
    rasterTextLayer({
      text: args.companyName.toLocaleUpperCase(),
      fontSize: layout.eyebrowSize,
      fontWeight: 700,
      color: "#dbeafe",
      left: layout.panelLeft + layout.padding,
      top: eyebrowTop,
      maxWidth: layout.contentWidth,
    }),
    layout.contactPhone
      ? rasterTextLayer({
          text: `Tél. ${layout.contactPhone}`,
          fontSize: layout.contactSize,
          fontWeight: 700,
          color: "#ffffff",
          left: layout.panelLeft + layout.padding + layout.contactSize,
          top:
            layout.panelTop +
            layout.panelHeight -
            layout.padding -
            Math.round(layout.contactSize * 1.48),
          maxWidth: layout.contentWidth - layout.contactSize * 2,
        })
      : null,
    ...layout.lines.map((line, index) =>
      rasterTextLayer({
        text: line,
        fontSize: layout.fontSize,
        fontWeight: 700,
        color: "#ffffff",
        left: layout.panelLeft + layout.padding,
        top: layout.copyTop + index * layout.lineHeight,
        maxWidth: layout.contentWidth,
      })
    ),
  ]);
  return await sharp(transparent)
    .composite([
      { input: exactTextBackdropSvg(args, layout), left: 0, top: 0 },
      ...textLayers.filter((layer): layer is NonNullable<typeof layer> =>
        Boolean(layer)
      ),
    ])
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}

const STRUCTURED_COMMERCIAL_IMAGE_PURPOSES = new Set<AiMediaImagePurpose>([
  "flyer",
  "product_sheet",
  "poster",
  "banner",
  "infographic",
]);

function isStructuredCommercialImagePurpose(
  purpose: AiMediaImagePurpose | undefined,
) {
  return Boolean(purpose && STRUCTURED_COMMERCIAL_IMAGE_PURPOSES.has(purpose));
}

function splitStructuredSections(
  value: string,
  purpose: AiMediaImagePurpose | undefined,
) {
  const normalized = safeOverlayText(value);
  if (!normalized) return [];
  const sections = normalized
    .split(/\s+(?:·|•|\|)\s+|(?<=[.!?])\s+/u)
    .map((section) => section.trim())
    .filter(Boolean);
  const maximumSections =
    purpose === "infographic"
      ? 3
      : purpose === "poster" || purpose === "banner"
        ? 1
        : 2;
  if (sections.length <= maximumSections) return sections;
  return [
    ...sections.slice(0, maximumSections - 1),
    sections.slice(maximumSections - 1).join(" · "),
  ].filter((section): section is string => Boolean(section));
}

type StructuredCommercialLayout = ReturnType<
  typeof resolveStructuredCommercialLayout
>;

/** Keep a price and all its qualifiers separate without rewriting any fact. */
export function resolveAiMediaCommercialCardCopy(value: string) {
  const text = safeOverlayText(value);
  const price = /\d[\d\s.,]*\s*(?:€|euros?|\$|£)/iu.exec(text);
  if (!price) return { label: "", price: "", detail: text };
  return {
    label: text.slice(0, price.index).replace(/\s*(?:à|:|–|—|-)\s*$/u, "").trim(),
    price: price[0].trim(),
    detail: text.slice(price.index + price[0].length).trim(),
  };
}

/** Word-wrap and fit the whole copy to its actual box; never clip a suffix. */
async function commercialTextBox(args: {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
  fontSize: number;
  color?: string;
  weight?: 500 | 700 | 800;
  center?: boolean;
}) {
  const text = safeOverlayText(args.text);
  if (!text) return null;
  const width = Math.max(1, Math.floor(args.width));
  const height = Math.max(1, Math.floor(args.height));
  const rendered = await sharp({
    text: {
      text: `<span foreground="${args.color || "#ffffff"}" weight="${args.weight || 700}">${escapeXml(text)}</span>`,
      font: `Geist ${Math.round(args.fontSize)}`,
      fontfile: OVERLAY_FONT_FILE,
      rgba: true,
      dpi: 72,
      width,
      wrap: "word",
      align: args.center ? "center" : "left",
    },
  }).png().toBuffer();
  const fitted = await sharp(rendered)
    .resize({ width, height, fit: "inside", withoutEnlargement: true })
    .png().toBuffer({ resolveWithObject: true });
  return {
    input: fitted.data,
    left: Math.max(0, Math.round(args.left + (args.center ? (width - fitted.info.width) / 2 : 0))),
    top: Math.max(0, Math.round(args.top + (height - fitted.info.height) / 2)),
  };
}

function resolveStructuredCommercialLayout(args: {
  width: number;
  height: number;
  titleLineCount: number;
  offerCount: number;
}) {
  const minimumSide = Math.min(args.width, args.height);
  const portrait = args.height > args.width * 1.12;
  const margin = Math.max(18, Math.round(minimumSide * 0.055));
  const panelLeft = margin;
  const panelTop = Math.max(margin, Math.round(args.height * 0.13));
  const panelWidth = args.width - margin * 2;
  const panelHeight = args.height - panelTop - margin;
  const padding = Math.max(18, Math.round(minimumSide * 0.045));
  const innerLeft = panelLeft + padding;
  const innerWidth = panelWidth - padding * 2;
  const eyebrowSize = Math.max(13, Math.round(minimumSide * 0.022));
  const titleSize = Math.max(26, Math.round(minimumSide * 0.06));
  const titleLineHeight = Math.round(titleSize * 1.1);
  const eyebrowTop = panelTop + padding;
  const titleFirstTop = eyebrowTop + Math.round(eyebrowSize * 1.75);
  const gap = Math.max(12, Math.round(minimumSide * 0.022));
  const cardsTop =
    titleFirstTop +
    Math.max(1, args.titleLineCount) * titleLineHeight +
    gap;
  const ctaHeight = Math.max(38, Math.round(minimumSide * 0.075));
  const ctaTop = panelTop + panelHeight - padding - ctaHeight;
  const cardsBottom = ctaTop - gap;
  const cardsHeight = Math.max(
    Math.round(minimumSide * 0.14),
    cardsBottom - cardsTop
  );
  const stacked = portrait && args.offerCount > 1;
  const cardGap = gap;
  const cardCount = Math.max(1, Math.min(3, args.offerCount || 1));
  const cardWidth = stacked
    ? innerWidth
    : Math.floor((innerWidth - cardGap * (cardCount - 1)) / cardCount);
  const cardHeight = stacked
    ? Math.floor((cardsHeight - cardGap * (cardCount - 1)) / cardCount)
    : cardsHeight;
  const cards = Array.from({ length: cardCount }, (_, index) => ({
    left: stacked ? innerLeft : innerLeft + index * (cardWidth + cardGap),
    top: stacked ? cardsTop + index * (cardHeight + cardGap) : cardsTop,
    width: cardWidth,
    height: cardHeight,
  }));
  const ctaWidth = Math.min(
    innerWidth,
    Math.max(Math.round(innerWidth * 0.38), Math.round(minimumSide * 0.32))
  );
  return {
    margin,
    panelLeft,
    panelTop,
    panelWidth,
    panelHeight,
    padding,
    innerLeft,
    innerWidth,
    eyebrowSize,
    eyebrowTop,
    titleSize,
    titleLineHeight,
    titleFirstTop,
    gap,
    cards,
    ctaHeight,
    ctaTop,
    ctaWidth,
    ctaLeft: innerLeft,
    offerFontSize: Math.max(20, Math.round(minimumSide * (portrait ? 0.038 : 0.044))),
    ctaFontSize: Math.max(16, Math.round(minimumSide * 0.027)),
  };
}

function structuredCommercialBackdropSvg(
  args: RenderBaseArgs,
  layout: StructuredCommercialLayout
) {
  const cardShapes = layout.cards
    .map(
      (card, index) => `
        <rect x="${card.left}" y="${card.top}" width="${card.width}" height="${card.height}"
          rx="${Math.round(layout.gap * 0.9)}" fill="#0b1426" fill-opacity="0.9"
          stroke="${args.colors[index % args.colors.length]}" stroke-width="${Math.max(
            2,
            Math.round(layout.margin * 0.07)
          )}"/>
        <rect x="${card.left}" y="${card.top}" width="${Math.max(
          6,
          Math.round(layout.margin * 0.18)
        )}" height="${card.height}" rx="${Math.max(
          3,
          Math.round(layout.margin * 0.09)
        )}" fill="${args.colors[index % args.colors.length]}"/>
      `
    )
    .join("");
  return Buffer.from(`
    <svg width="${args.width}" height="${args.height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="pageShade" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#020617" stop-opacity="0.64"/>
          <stop offset="1" stop-color="#020617" stop-opacity="0.82"/>
        </linearGradient>
        <linearGradient id="brandLine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="${args.colors[0]}"/>
          <stop offset="0.5" stop-color="${args.colors[1]}"/>
          <stop offset="1" stop-color="${args.colors[2]}"/>
        </linearGradient>
      </defs>
      <rect width="${args.width}" height="${args.height}" fill="url(#pageShade)"/>
      <rect x="${layout.panelLeft}" y="${layout.panelTop}" width="${layout.panelWidth}"
        height="${layout.panelHeight}" rx="${Math.round(layout.margin * 0.75)}"
        fill="#071225" fill-opacity="0.88" stroke="#ffffff" stroke-opacity="0.16"/>
      <rect x="${layout.innerLeft}" y="${layout.panelTop + layout.padding * 0.55}"
        width="${Math.max(50, Math.round(layout.innerWidth * 0.15))}" height="${Math.max(
          5,
          Math.round(layout.margin * 0.12)
        )}" rx="4" fill="url(#brandLine)"/>
      ${cardShapes}
      <rect x="${layout.ctaLeft}" y="${layout.ctaTop}" width="${layout.ctaWidth}"
        height="${layout.ctaHeight}" rx="${Math.round(layout.ctaHeight / 2)}"
        fill="url(#brandLine)"/>
    </svg>
  `);
}

/**
 * Un flyer, une fiche produit, une affiche, une bannière ou une infographie
 * ne peut pas être une photographie avec une simple légende. Cette composition
 * déterministe construit une vraie hiérarchie éditoriale après le fournisseur :
 * titre, sections, CTA, couleurs et logo restent exacts et parfaitement lisibles.
 */
export async function renderAiMediaStructuredCommercialOverlay(
  args: RenderBaseArgs & {
    scene: AiMediaCreativeScene;
    withText: boolean;
    copy?: AiMediaImageCompositionCopy;
  }
) {
  const transparent = await sharp({
    create: {
      width: args.width,
      height: args.height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
  if (!args.withText) {
    const overlays = await buildBrandOverlays({
      ...args,
      copyOverlay: transparent,
    });
    return await sharp(transparent).composite(overlays).png().toBuffer();
  }

  const headline = args.copy?.headline || args.scene.title;
  const subline = args.copy?.subline || args.scene.body;
  const cta = args.copy?.cta || "";
  const sections = splitStructuredSections(subline, args.imagePurpose);
  const titleLines = wrapAiMediaOverlayText(
    headline,
    args.height > args.width * 1.12 ? 24 : 38,
    2
  );
  const layout = resolveStructuredCommercialLayout({
    width: args.width,
    height: args.height,
    titleLineCount: titleLines.length,
    offerCount: sections.length,
  });
  const flyerLayers = await Promise.all([
    rasterTextLayer({
      text: (args.scene.eyebrow || args.companyName).toLocaleUpperCase(),
      fontSize: layout.eyebrowSize,
      fontWeight: 700,
      color: "#dbeafe",
      left: layout.innerLeft,
      top: layout.eyebrowTop,
      maxWidth: layout.innerWidth,
    }),
    ...titleLines.map((line, index) =>
      rasterTextLayer({
        text: line,
        fontSize: layout.titleSize,
        fontWeight: 800,
        color: "#ffffff",
        left: layout.innerLeft,
        top: layout.titleFirstTop + index * layout.titleLineHeight,
        maxWidth: layout.innerWidth,
      })
    ),
    ...layout.cards.flatMap((card, index) => {
      const copy = resolveAiMediaCommercialCardCopy(sections[index] || subline);
      const inset = Math.min(layout.padding, card.height * 0.12);
      const left = card.left + layout.gap * 1.5;
      const width = card.width - layout.gap * 3;
      const top = card.top + inset;
      const height = card.height - inset * 2;
      if (!copy.price) {
        return [commercialTextBox({ text: copy.detail, left, top, width, height,
          fontSize: layout.offerFontSize, weight: 700 })];
      }
      const labelHeight = copy.label ? height * 0.26 : 0;
      const detailHeight = copy.detail ? height * 0.25 : 0;
      const priceHeight = height - labelHeight - detailHeight;
      return [
        commercialTextBox({ text: copy.label, left, top, width, height: labelHeight,
          fontSize: layout.offerFontSize * 0.9, color: "#dbeafe" }),
        commercialTextBox({ text: copy.price, left, top: top + labelHeight, width,
          height: priceHeight, fontSize: Math.min(card.width * 0.24, priceHeight * 0.84), weight: 800 }),
        commercialTextBox({ text: copy.detail, left, top: top + labelHeight + priceHeight,
          width, height: detailHeight, fontSize: layout.offerFontSize * 0.7, color: "#dbeafe", weight: 500 }),
      ];
    }),
    commercialTextBox({
      text: cta,
      fontSize: layout.ctaFontSize,
      weight: 800,
      color: "#ffffff",
      left: layout.ctaLeft + layout.gap,
      top: layout.ctaTop + 4,
      width: layout.ctaWidth - layout.gap * 2,
      height: layout.ctaHeight - 8,
      center: true,
    }),
  ]);
  const copyOverlay = await sharp(transparent)
    .composite([
      { input: structuredCommercialBackdropSvg(args, layout), left: 0, top: 0 },
      ...flyerLayers.filter((layer): layer is NonNullable<typeof layer> =>
        Boolean(layer)
      ),
    ])
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
  const overlays = await buildBrandOverlays({ ...args, copyOverlay });
  return await sharp(transparent)
    .composite(overlays)
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}

async function buildBrandOverlays(
  args: RenderBaseArgs & {
    copyOverlay: Buffer;
  }
) {
  const overlays: Array<{ input: Buffer; top?: number; left?: number }> = [
    { input: args.copyOverlay, top: 0, left: 0 },
  ];
  if (args.logoMode === "none") {
    if (args.requireLogo) throw new Error("ai_media_required_logo_not_composed");
    return overlays;
  }

  const preparedLogo = await prepareLogo(
    args.logo,
    args.width,
    args.height,
    args.logoMode,
    args.logoPlacement
  );
  if (!preparedLogo) {
    if (args.requireLogo) throw new Error("ai_media_required_logo_not_composed");
    return overlays;
  }

  // La copie éditoriale occupe la zone basse. Le logo reste donc dans le
  // coin supérieur droit, à taille discrète et avec une marge sûre de 4,5 %.
  // Il est posé directement avec son alpha : aucune pastille blanche n'est
  // ajoutée et le sujet central demeure dégagé.
  const { logo: logoLayout } = resolveAiMediaVideoOverlayLayout(args);
  overlays.push({
    input: preparedLogo.buffer,
    left: args.logoPlacement?.horizontal === "left" ? logoLayout.marginX
      : args.logoPlacement?.horizontal === "center" ? Math.round((args.width - preparedLogo.width) / 2)
      : Math.max(0, args.width - logoLayout.marginX - preparedLogo.width),
    top: args.logoPlacement?.vertical === "bottom" ? Math.max(0, args.height - logoLayout.marginY - preparedLogo.height)
      : args.logoPlacement?.vertical === "center" ? Math.round((args.height - preparedLogo.height) / 2)
      : logoLayout.marginY,
  });
  return overlays;
}

/**
 * Calque PNG exact appliqué après la génération vidéo : l'IA ne dessine
 * jamais le logo ni les textes de marque. Cela évite les pseudo-logos et
 * garantit un habillage net, identique sur tous les fournisseurs vidéo.
 */
export async function renderAiMediaVideoOverlay(
  args: RenderBaseArgs & {
    scene: AiMediaCreativeScene;
    withText: boolean;
  }
) {
  const transparent = await sharp({
    create: {
      width: args.width,
      height: args.height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
  const overlays = await buildBrandOverlays({
    ...args,
    copyOverlay: args.withText
      ? args.exactText?.trim()
        ? args.videoTextPosition ? await renderPositionedVideoTextOverlay(args) : await renderExactTextOverlay(args)
        : await renderSceneCopyOverlay(args)
      : transparent,
  });
  return await sharp(transparent)
    .composite(overlays)
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}

/** Rasterize the complete user copy locally; no generative model draws these words. */
async function renderPositionedVideoTextOverlay(args: RenderBaseArgs) {
  const text = String(args.exactText || "").replace(/\r\n?/g, "\n").trim();
  if (!text || text.length > 600) throw new Error("ai_media_video_exact_text_invalid");
  const margin = Math.max(12, Math.round(Math.min(args.width, args.height) * 0.045));
  const padding = Math.max(10, Math.round(Math.min(args.width, args.height) * 0.022));
  const panelWidth = args.width - margin * 2;
  const contentWidth = Math.max(1, panelWidth - padding * 2);
  const subtitleReserve = args.videoTextWithSubtitles ? Math.ceil(args.height * 0.28) : 0;
  const availableHeight = args.height - subtitleReserve;
  const maximumHeight = Math.max(1, Math.min(Math.floor(args.height * 0.7), availableHeight - margin * 2) - padding * 2);
  let fontSize = Math.max(16, Math.min(48, Math.round(Math.min(args.width, args.height) * 0.043)));
  let rendered: { data: Buffer; info: { width: number; height: number } };
  for (;;) {
    rendered = await sharp({ text: { text: `<span foreground="#ffffff" weight="700">${escapeXml(text)}</span>`,
      font: `Geist ${fontSize}`, fontfile: OVERLAY_FONT_FILE, rgba: true, dpi: 72,
      width: contentWidth, align: "center", wrap: "word-char", spacing: Math.round(fontSize * 0.15),
    } }).png().toBuffer({ resolveWithObject: true });
    if (rendered.info.height <= maximumHeight) break;
    if (fontSize <= 12) throw new Error("ai_media_video_exact_text_does_not_fit");
    fontSize -= 1;
  }
  const panelHeight = rendered.info.height + padding * 2;
  const top = args.videoTextPosition === "top" ? margin : args.videoTextPosition === "center"
    ? Math.round((availableHeight - panelHeight) / 2) : availableHeight - margin - panelHeight;
  const panel = await sharp({ create: { width: panelWidth, height: panelHeight, channels: 4,
    background: { r: 9, g: 18, b: 34, alpha: 0.84 } } }).png().toBuffer();
  return sharp({ create: { width: args.width, height: args.height, channels: 4,
    background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([
    { input: panel, left: margin, top },
    { input: rendered.data, left: margin + Math.round((panelWidth - rendered.info.width) / 2), top: top + padding },
  ]).png().toBuffer();
}

/**
 * Compose les éléments lisibles d'une image après la génération du fond.
 * Le fournisseur d'images ne dessine ainsi aucune lettre : iNrCy maîtrise
 * exactement les mots, les retours à la ligne, les marges et le logo.
 */
async function renderPositionedImageTextOverlay(args: RenderBaseArgs) {
  if (!args.exactText?.trim() || args.exactText.length > 600) throw new Error("ai_media_image_exact_text_invalid");
  const reservation = args.imageLogoReservation;
  // Keep the requested vertical position while reserving a separate column
  // for the original logo. The provider never receives either local layer.
  let left = 0, width = args.width;
  if (reservation) {
    const before = Math.max(1, Math.floor((reservation.left - 0.02) * args.width));
    const afterLeft = Math.min(args.width - 1, Math.ceil((reservation.left + reservation.width + 0.02) * args.width));
    const after = args.width - afterLeft;
    if (before >= after) width = before;
    else { left = afterLeft; width = after; }
  }
  const overlay = await renderPositionedVideoTextOverlay({ ...args, width, videoTextPosition: args.imageTextPosition, videoTextWithSubtitles: false });
  if (!reservation) return overlay;
  return sharp({ create: { width: args.width, height: args.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: overlay, left, top: 0 }]).png().toBuffer();
}

export async function composeAiMediaBrandedImage(
  args: RenderBaseArgs & {
    input: Buffer;
    scene: AiMediaCreativeScene;
    withText: boolean;
    copy?: AiMediaImageCompositionCopy;
    onLogoLayout?: (layout: AiMediaImageLogoLayout) => void;
    /** Trusted Agent orchestration only. Studio retains strict safe placement. */
    logoFallback?: "reserved-band";
  }
) {
  // Image logos have their own sizing and scene-aware placement. Rendering
  // copy separately keeps every video overlay and its dimensions unchanged.
  const copyArgs = { ...args, logo: null, requireLogo: false, logoMode: "none" as const };
  const portrait = args.height > args.width * 1.12;
  const positionedImageCopy = Boolean(args.withText && args.exactText?.trim() && args.imageTextPosition);
  const restrictCopy = !positionedImageCopy && args.nativeLogoTextSafeZone && !args.exactText?.trim();
  const moveCopy = !positionedImageCopy && args.nativeLogoTextSafeZone && (portrait
    ? args.logoPlacement?.vertical === "bottom" : args.logoPlacement?.horizontal === "left");
  const copyCanvasArgs = restrictCopy ? { ...copyArgs,
    width: portrait ? args.width : Math.round(args.width * 0.5),
    height: portrait ? Math.round(args.height * 0.5) : args.height,
    nativeLogoTextSafeZone: false,
  } : copyArgs;
  let overlay =
    positionedImageCopy ? await renderPositionedImageTextOverlay(copyArgs) : args.withText && args.exactText?.trim()
      ? await renderAiMediaVideoOverlay(copyArgs)
      : isStructuredCommercialImagePurpose(args.imagePurpose)
      ? await renderAiMediaStructuredCommercialOverlay(copyCanvasArgs)
      : await renderAiMediaVideoOverlay(copyCanvasArgs);
  if (restrictCopy || moveCopy) {
    const copyWidth = portrait ? args.width : Math.round(args.width * 0.5);
    const copyHeight = portrait ? Math.round(args.height * 0.5) : args.height;
    const copyOverlay = restrictCopy ? overlay : await sharp(overlay)
      .extract({ left: 0, top: portrait ? args.height - copyHeight : 0, width: copyWidth, height: copyHeight }).png().toBuffer();
    overlay = await sharp({ create: { width: args.width, height: args.height, channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: copyOverlay, left: !portrait && moveCopy ? args.width - copyWidth : 0,
        top: portrait && !moveCopy ? args.height - copyHeight : 0 }])
      .png().toBuffer();
  }
  const imageWithCopy = await sharp(args.input, {
    failOn: "error",
    limitInputPixels: 50_000_000,
    pages: 1,
  })
    .rotate()
    .resize(args.width, args.height, {
      fit: "cover",
      position: "centre",
    })
    .composite([{ input: overlay, left: 0, top: 0 }])
    .toColourspace("srgb")
    .png()
    .toBuffer();
  let logos: ImageLogoOverlay[];
  try {
    logos = await buildImageBrandOverlays({ ...args, input: imageWithCopy });
  } catch (error) {
    if (args.logoFallback !== "reserved-band" || !(error instanceof Error) || error.message !== "ai_media_logo_no_safe_placement") throw error;
    return composeImageWithReservedLogoBand({ ...args, input: imageWithCopy });
  }
  return await sharp(imageWithCopy)
    .composite(logos)
    .jpeg({
      quality: 90,
      mozjpeg: true,
      progressive: true,
      chromaSubsampling: "4:2:0",
      optimiseCoding: true,
      optimiseScans: true,
    })
    .toBuffer();
}
