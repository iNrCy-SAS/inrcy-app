import {
  isAiMediaNarrationVoiceVariantForGender,
  type AiMediaNarrationVoiceVariant,
} from "./aiMediaNarrationVoices.ts";
import { INR_MEDIA_IMAGE_MAX_BYTES } from "./mediaRules.ts";
import { getAiMediaHeygenCinematicAvatarIssue } from "./aiMediaHeygenRoute.ts";
import { assertAiMediaCharacterVoiceover, assertExplicitAiMediaCharacterVoiceGender } from "./aiMediaCharacterVoiceover.ts";
import { normalizeAiMediaExactDialogue, aiMediaExactDialogueScript, assertAiMediaExactDialogueBindings, type AiMediaExactDialogueTurn } from "./aiMediaExactDialogue.ts";
export type { AiMediaExactDialogueTurn } from "./aiMediaExactDialogue.ts";
import { findAiMediaSoundtrack } from "./aiMediaSoundtrackDefinitions.ts";
import { isEpidemicSoundtrackId } from "./mediaSoundtrackSelection.ts";
export { isEpidemicSoundtrackId };
import { AI_MEDIA_VIDEO_SPOKEN_SCRIPT_MAX_CHARS, getAiMediaVisualBriefMaxChars, getAiMediaVideoSpeechState } from "./aiMediaVideoSpeechBudget.ts";
import { isStudioInspirationVideoReference, studioInspirationBase64IsVideo, STUDIO_INSPIRATION_IMAGES_ONLY_MESSAGE } from "./studioInspirationImagePolicy.ts";
import { normalizeAiMediaCharacterVoiceSample, normalizeAiMediaCharacterName, hasProvidedAiMediaCharacterVoice, isAiMediaCharacterVoiceEngine, exceedsAiMediaCharacterVoiceEngineDuration, hasTooShortAiMediaCharacterVoice, AI_MEDIA_NARRATION_VOICE_MIN_SECONDS, type AiMediaCharacterVoiceSample } from "./aiMediaCharacterVoices.ts";
import {
  getAiMediaVideoDurations, getAiMediaVideoNativeDurations, getAiMediaVideoResolution, getAiMediaVideoEngineRetirementIssue,
  normalizeAiMediaVideoEngine, normalizeAiMediaImageEngine, isAiMediaImageModelCompatible,
  type AiMediaVideoEngine, type AiMediaImageEngine, type AiMediaVideoResolution,
} from "./aiMediaModelCatalog.ts";
export type { AiMediaVideoEngine, AiMediaImageEngine, AiMediaVideoResolution } from "./aiMediaModelCatalog.ts";

export type AiMediaKind = "image" | "video";
export type AiMediaOperation = "generate" | "modify";
export type AiMediaCreationMode = "guided" | "free";
export type AiMediaSurface = "booster" | "studio";
export type AiMediaSubjectSource = "publication" | "profile" | "custom";
export type AiMediaOutputFormat = "square" | "portrait" | "story" | "landscape";
export type AiMediaTypology =
  | "company"
  | "service"
  | "advice"
  | "showcase"
  | "offer"
  | "event"
  | "behind_scenes"
  | "recruitment";
export type AiMediaVisualStyle =
  | "brand"
  | "clean"
  | "premium"
  | "warm"
  | "dynamic"
  | "expert"
  | "local"
  | "colorful";
/** Intention visuelle choisie explicitement dans iNrStudio. */
export type AiMediaVisualDirection =
  | "auto"
  | "clean"
  | "premium"
  | "warm"
  | "dynamic"
  | "bold";
/** Type de composition image demandé explicitement dans iNrStudio. */
export type AiMediaImagePurpose =
  | "auto"
  | "simple"
  | "social"
  | "flyer"
  | "product_sheet"
  | "poster"
  | "banner"
  | "infographic";
export type AiMediaImageStyle =
  | "photo"
  | "illustration"
  | "three_d"
  | "graphic";
export type AiMediaShotType = "auto" | "close" | "medium" | "wide";
export type AiMediaPeopleMode = "auto" | "none" | "solo" | "team";
export type AiMediaCreativity = "faithful" | "bold";
export type AiMediaLogoMode = "discreet" | "visible" | "none";
export type AiMediaVideoDuration = number;
export type AiMediaVideoSceneMode = "single" | "multi";
export type AiMediaTeamVideoMode = "cinematic" | "montage";
export type AiMediaTeamVideoSpeechMode = "voiceover" | "characters";
export type AiMediaNarrationVoice = "female" | "male";
export type AiMediaNarrationVoiceMode = "ai" | "provided";
/** Descriptive for a cloned voice; never changes its original timbre. */
export type AiMediaNarrationVoiceGender = "auto" | "female" | "male";
export type AiMediaInputMode = "legacy" | "essential";
export type AiMediaTextMode = "none" | "ai" | "exact";
export type AiMediaVideoTextPosition = "top" | "center" | "bottom";
/** Parcours créatif explicite de Générer ; Modifier n'en consomme aucun. */
export type AiMediaGenerationMode =
  | "ai_free"
  | "ai_criteria"
  | "inspiration";
export type AiMediaPeopleCriterion =
  | "auto"
  | "none"
  | "one"
  | "two"
  | "three"
  | "group";
export type AiMediaSettingCriterion =
  | "auto"
  | "interior"
  | "exterior"
  | "studio"
  | "neutral";
export type AiMediaFocusCriterion =
  | "auto"
  | "people"
  | "product"
  | "environment";
export type AiMediaReferenceRole =
  | "character"
  | "environment"
  | "product"
  | "inspiration";
export type AiMediaReferenceUsage = "required" | "inspiration";
export type { AiMediaNarrationVoiceVariant } from "./aiMediaNarrationVoices.ts";
export type AiMediaIdentityMode =
  | "auto"
  | "professional"
  | "brand_avatar"
  | "reference_team";
/** @deprecated Nom historique conservé pour les anciens appelants vidéo. */
export type AiMediaVideoCharacterMode = AiMediaIdentityMode;
export type AiMediaInspirationImage = {
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  /** Octets de l'image encodes en base64, sans prefixe data:. */
  data: string;
  /** Rôle explicite de la référence dans la nouvelle scène à composer. */
  role?: AiMediaReferenceRole;
  /** Contrainte obligatoire ou simple source d'inspiration non fidèle. */
  usage?: AiMediaReferenceUsage;
  /** Index stable du média Personnage ; un média peut contenir une ou plusieurs personnes. */
  characterIndex?: 1 | 2 | 3;
  /** Optional name explicitly bound to this photo by the professional. */
  characterName?: string;
  /** Vocal reference associated only with this character, independently of visual usage. */
  voiceMode?: "ai" | "provided";
  voiceSample?: AiMediaCharacterVoiceSample;
  aiVoiceGender?: "female" | "male";
  aiVoiceVariant?: AiMediaNarrationVoiceVariant;
};

export const AI_MEDIA_INSPIRATION_MAX_COUNT = 5;
export const AI_MEDIA_INSPIRATION_SOURCE_MAX_BYTES = INR_MEDIA_IMAGE_MAX_BYTES;
export const AI_MEDIA_INSPIRATION_NORMALIZED_MAX_BYTES = 560_000;
export const AI_MEDIA_INSPIRATION_MAX_DIMENSION = 1_280;
export const AI_MEDIA_INSPIRATION_MAX_IMAGE_BASE64_CHARS = 800_000;
/** Five encoded references plus the brief, below the platform's 4.5 MB body cap. */
export const AI_MEDIA_GENERATION_MAX_BODY_BYTES = 4 * 1024 * 1024;
/** Limite propre au brief de Modifier Image, de l'interface au fournisseur. */
export const AI_MEDIA_MODIFICATION_INSTRUCTION_MAX_CHARS = 1_200;
export const AI_MEDIA_FREE_PROMPT_MAX_CHARS = 4_000;
/** Optional exact speech, separate from the visual brief. */
export const AI_MEDIA_SPOKEN_SCRIPT_MAX_CHARS = AI_MEDIA_VIDEO_SPOKEN_SCRIPT_MAX_CHARS;

export type AiMediaFormatSpec = {
  format: AiMediaOutputFormat;
  label: string;
  aspectRatio: "1:1" | "4:5" | "9:16" | "16:9";
  width: number;
  height: number;
  generationSize: "1024x1024" | "1024x1536" | "1536x1024";
};

export const AI_MEDIA_FORMAT_SPECS: Record<
  AiMediaOutputFormat,
  AiMediaFormatSpec
> = {
  square: {
    format: "square",
    label: "Carré",
    aspectRatio: "1:1",
    width: 1080,
    height: 1080,
    generationSize: "1024x1024",
  },
  portrait: {
    format: "portrait",
    label: "Portrait",
    aspectRatio: "4:5",
    width: 1080,
    height: 1350,
    generationSize: "1024x1536",
  },
  story: {
    format: "story",
    label: "Story / Reel",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    generationSize: "1024x1536",
  },
  landscape: {
    format: "landscape",
    label: "Paysage",
    aspectRatio: "16:9",
    width: 1920,
    height: 1080,
    generationSize: "1536x1024",
  },
};

/**
 * Choisit le cadre d'aperçu qui correspond au fichier réellement produit.
 * Le format demandé reste le repli autoritaire lorsque les dimensions ne sont
 * pas encore disponibles (ancien média, métadonnées en cours d'extraction).
 */
export function resolveAiMediaPreviewFormat(args: {
  width: number | null | undefined;
  height: number | null | undefined;
  fallback: AiMediaOutputFormat;
}): AiMediaOutputFormat {
  const width = Number(args.width);
  const height = Number(args.height);
  if (
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return args.fallback;
  }

  const measuredRatio = width / height;
  const formats = Object.values(AI_MEDIA_FORMAT_SPECS);
  return formats.reduce((closest, candidate) => {
    const closestRatio = closest.width / closest.height;
    const candidateRatio = candidate.width / candidate.height;
    const closestDistance = Math.abs(Math.log(measuredRatio / closestRatio));
    const candidateDistance = Math.abs(
      Math.log(measuredRatio / candidateRatio)
    );
    return candidateDistance < closestDistance ? candidate : closest;
  }, AI_MEDIA_FORMAT_SPECS[args.fallback]).format;
}

export type AiMediaGenerationRequest = {
  requestId: string;
  /** Independent free-form creative path; never the legacy `ai_free` casting option. */
  creationMode?: AiMediaCreationMode;
  freePrompt?: string;
  /** Booster topic is editorial context, never literal image lettering by default. */
  publicationSubject?: string;
  /** Exact speech for free Studio video. An explicit empty string overrides legacy quoted speech. */
  spokenScript?: string;
  /** Ordered, explicit speaker targets from the Exact dialogue editor. */
  exactDialogue?: AiMediaExactDialogueTurn[];
  /** Automatic character dialogue with a separate native AI narrator. */
  withCharacterVoiceover?: boolean;
  /** New Free Studio clients require an explicit gender for active AI photo voices. */
  requireExplicitCharacterVoiceGender?: true;
  /** Optional native subtitles for free Studio video only. */
  withSubtitles?: boolean;
  /** Optional verified business facts; never restores hidden guided settings. */
  useBusinessDna?: boolean;
  /** `modify` conserve une image source et applique uniquement la consigne. */
  operation?: AiMediaOperation;
  /** Le Studio essentiel omet les anciens réglages décoratifs du payload. */
  inputMode?: AiMediaInputMode;
  /** Contrat de composition de Générer, distinct des références de Modifier. */
  generationMode: AiMediaGenerationMode;
  /** Critères structurés, actifs uniquement avec `generationMode=ai_criteria`. */
  peopleCriterion: AiMediaPeopleCriterion;
  settingCriterion: AiMediaSettingCriterion;
  focusCriterion: AiMediaFocusCriterion;
  /** Dimensions orientées du canvas autoritaire, exclusivement pour `modify`. */
  modificationSourceWidth?: number | null;
  modificationSourceHeight?: number | null;
  kind: AiMediaKind;
  subjectSource: AiMediaSubjectSource;
  idea: string;
  /** Consigne ponctuelle facultative, appliquée à cette génération uniquement. */
  aiInstruction: string;
  /** Politique du texte visible. Toujours normalisée sur les nouvelles requêtes. */
  textMode?: AiMediaTextMode;
  /** Texte utilisateur à composer sans reformulation lorsque `textMode=exact`. */
  exactText?: string;
  videoTextPosition?: AiMediaVideoTextPosition;
  /** Presence opts Free images into their explicit local text controls, including OFF. */
  imageTextPosition?: AiMediaVideoTextPosition;
  withText: boolean;
  textKeywords: string[];
  withMusic: boolean;
  /** Explicit track from the catalogue. A missing ID retains the Auto choice. */
  soundtrackId?: string | null;
  /** Studio music only. Omitted and zero both start at the beginning. */
  soundtrackStartMs?: number;
  withNarration: boolean;
  narrationVoice: AiMediaNarrationVoice | null;
  narrationVoiceVariant: AiMediaNarrationVoiceVariant | null;
  narrationVoiceMode?: AiMediaNarrationVoiceMode;
  narrationVoiceSample?: AiMediaCharacterVoiceSample | null;
  narrationVoiceConsent?: boolean;
  narrationVoiceGender?: AiMediaNarrationVoiceGender;
  /** AI dialogue for characters created without a reference photo. */
  characterVoiceGender?: "female" | "male";
  characterVoiceVariant?: AiMediaNarrationVoiceVariant;
  format: AiMediaOutputFormat;
  typology: AiMediaTypology;
  visualStyle: AiMediaVisualStyle;
  /** Contrat Studio structuré, distinct de la consigne libre. */
  visualDirection: AiMediaVisualDirection;
  /** Contrat Studio structuré, actif uniquement pour une image. */
  imagePurpose: AiMediaImagePurpose;
  imageStyle: AiMediaImageStyle;
  shotType: AiMediaShotType;
  peopleMode: AiMediaPeopleMode;
  creativity: AiMediaCreativity;
  useBrandColors: boolean;
  logoMode: AiMediaLogoMode;
  videoEngine: AiMediaVideoEngine | null;
  heygenVideoMode?: "cinematic";
  imageEngine?: AiMediaImageEngine | null;
  videoResolution?: AiMediaVideoResolution | null;
  expectedCredits?: number;
  creditTariffVersion?: string;
  creditQuoteId?: string;
  identityMode: AiMediaIdentityMode;
  /** @deprecated Alias de compatibilité pour les anciennes générations vidéo. */
  videoCharacterMode: AiMediaVideoCharacterMode;
  /** Accord ponctuel, jamais réutilisé pour une autre génération. */
  identityConsent: boolean;
  /**
   * Rendu demandé pour une identité de référence. `cinematic` demande de vrais
   * mouvements ; une équipe exige en plus le consentement Google ponctuel.
   */
  teamVideoMode: AiMediaTeamVideoMode;
  /**
   * `characters` conserve les dialogues natifs synchronisés du moteur vidéo.
   * `voiceover` garde les personnes silencieuses et autorise la narration iNrCy.
   */
  teamVideoSpeechMode: AiMediaTeamVideoSpeechMode;
  /** Accord ponctuel pour transmettre à Google la seule image de groupe déjà composée. */
  teamVideoVeoConsent: boolean;
  /** Consentement ponctuel pour le fournisseur choisi, lié à son identifiant. */
  teamVideoProviderConsent?: AiMediaVideoEngine | null;
  /** Identifiant aléatoire du jeu de références, jamais dérivé de leur contenu. */
  identityReferenceSetId: string;
  durationSeconds: AiMediaVideoDuration | null;
  /** Contrat produit explicite ; `connectScenes` reste l'alias moteur historique. */
  sceneMode?: AiMediaVideoSceneMode;
  /** Opt-in: chain generated scenes from the preceding frame; otherwise render in parallel. */
  connectScenes: boolean;
  inspirationImages: AiMediaInspirationImage[];
  source: AiMediaSurface;
};

const AI_MEDIA_VISIBLE_TEXT_NEGATION =
  /\b(?:sans|aucun(?:e)?|pas\s+de)\s+(?:texte|titre|prix|tarif|montant|mot|lettre|chiffre|slogan|accroche)\b/i;
const AI_MEDIA_VISIBLE_TEXT_REQUEST =
  /\b(?:affich(?:e|er|ez)|[ée]cri(?:re|vez)|inscri(?:re|vez)|mentionn(?:e|er|ez)|texte|titre|sous[- ]?titre|accroche|slogan|cta|appel\s+[àa]\s+l['’]action|prix|tarif|montant|pack|forfait|formule|abonnement|promotion|promo|remise|comparatif|comparer)\b/i;
const AI_MEDIA_COMMERCIAL_VALUE =
  /(?:\b\d{1,4}(?:[.,]\d{1,2})?\s*(?:€|euros?|%|jours?|mois|ans?)\b|\b(?:prix|tarif|montant)\s*[:=]?\s*\d)/i;

/**
 * Détecte un brief qui exige explicitement des informations lisibles. Cette
 * décision produit est partagée par l'UI et le serveur : aucun prix, pack ou
 * texte demandé ne peut ainsi disparaître silencieusement en mode sans texte.
 */
export function aiMediaBriefRequestsVisibleText(args: {
  kind: AiMediaKind;
  imagePurpose?: AiMediaImagePurpose | null;
  idea?: unknown;
  aiInstruction?: unknown;
}) {
  if (args.kind !== "image") return false;
  const brief = [args.idea, args.aiInstruction]
    .map((value) => String(value || "").normalize("NFKC").trim())
    .filter(Boolean)
    .join(" ");
  if (!brief || AI_MEDIA_VISIBLE_TEXT_NEGATION.test(brief)) return false;
  const asksForVisibleCopy = AI_MEDIA_VISIBLE_TEXT_REQUEST.test(brief);
  const includesCommercialValue = AI_MEDIA_COMMERCIAL_VALUE.test(brief);
  const isCommercialGraphic = [
    "flyer",
    "product_sheet",
    "poster",
    "banner",
    "infographic",
  ].includes(args.imagePurpose || "auto");
  return asksForVisibleCopy && (includesCommercialValue || isCommercialGraphic);
}

export type AiMediaLibraryPickerItem = {
  id: string;
  bucket_name: string | null;
  storage_path: string;
  original_file_name?: string | null;
  media_type: AiMediaKind;
  mime_type: string | null;
  size_bytes: number | null;
  title: string | null;
  tags: string[] | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  created_at: string | null;
  signed_url: string | null;
  /** Validated result provenance, independent of the current editor settings. */
  heygen_video_mode?: "cinematic";
  /** A non-blocking server QA notice; raw transcripts and diagnostics stay private. */
  speech_review_recommended?: true;
  finishing_unavailable?: true;
};

export type AiMediaSoundtrackResponse = {
  id: string;
  name: string;
  startMs?: number;
};

export class AiMediaRequestValidationError extends Error {
  code = "invalid_ai_media_request" as const;

  constructor(message: string) {
    super(message);
    this.name = "AiMediaRequestValidationError";
  }
}

/** Preserve exact copy and the distinction between an absent field and an empty explicit script. */
export function normalizeAiMediaSpokenScript(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new AiMediaRequestValidationError("Le texte des paroles est invalide.");
  }
  const script = value.replace(/\r\n?/g, "\n");
  if (script.length > AI_MEDIA_SPOKEN_SCRIPT_MAX_CHARS) {
    throw new AiMediaRequestValidationError(
      `Les paroles ne peuvent pas dépasser ${AI_MEDIA_SPOKEN_SCRIPT_MAX_CHARS.toLocaleString("fr-FR")} caractères.`
    );
  }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(script)) {
    throw new AiMediaRequestValidationError("Le texte des paroles contient des caractères invalides.");
  }
  return script;
}

/** Selecting subtitles does not create speech when the selected mode is silent. */
export function normalizeAiMediaWithSubtitles(value: unknown, hasSpeech: boolean): boolean {
  if (value !== undefined && typeof value !== "boolean") {
    throw new AiMediaRequestValidationError("L’option de sous-titres est invalide.");
  }
  return value === true && hasSpeech;
}

function cleanText(value: unknown, max: number) {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);
}

function normalizeAiInstruction(
  value: unknown,
  max = 2_400,
  rejectOverflow = false
) {
  const normalized = String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (rejectOverflow && normalized.length > max) {
    throw new AiMediaRequestValidationError(
      `La consigne de modification ne peut pas dépasser ${max.toLocaleString("fr-FR")} caractères.`
    );
  }
  return normalized.slice(0, max);
}

function readRequestId(value: unknown) {
  const id = cleanText(value, 180);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,179}$/.test(id)) {
    throw new AiMediaRequestValidationError(
      "Identifiant de génération invalide. Merci de relancer la création."
    );
  }
  return id;
}

function readModificationSourceDimension(
  value: unknown,
  label: "largeur" | "hauteur"
) {
  const dimension = Number(value);
  if (
    !Number.isInteger(dimension) ||
    dimension < 1 ||
    dimension > 32_768
  ) {
    throw new AiMediaRequestValidationError(
      `La ${label} de l’image source est invalide.`
    );
  }
  return dimension;
}

function normalizeTextKeywords(value: unknown) {
  const rawValues = Array.isArray(value)
    ? value
    : typeof value === "string"
    ? value.split(/[,;\n]+/)
    : [];
  const keywords: string[] = [];
  const seen = new Set<string>();
  for (const rawValue of rawValues) {
    const keyword = cleanText(rawValue, 48)
      .replace(/\s+/g, " ")
      .replace(/^[#,;\s]+|[#,;\s]+$/g, "")
      .trim();
    if (keyword.length < 2) continue;
    const comparable = keyword.toLocaleLowerCase();
    if (seen.has(comparable)) continue;
    seen.add(comparable);
    keywords.push(keyword);
    if (keywords.length >= 6) break;
  }
  return keywords;
}

function normalizeCharacterAiVoice(gender: unknown, variant: unknown) {
  if (gender !== undefined && gender !== "female" && gender !== "male") {
    throw new AiMediaRequestValidationError("Genre de voix IA du personnage invalide.");
  }
  if (variant !== undefined && (gender === undefined || !isAiMediaNarrationVoiceVariantForGender(variant, gender as "female" | "male"))) {
    throw new AiMediaRequestValidationError("Variante de voix IA du personnage invalide pour ce genre.");
  }
  return {
    ...(gender !== undefined ? { aiVoiceGender: gender as "female" | "male" } : {}),
    ...(variant !== undefined ? { aiVoiceVariant: variant as AiMediaNarrationVoiceVariant } : {}),
  };
}

function normalizeInspirationImages(
  value: unknown,
  inputMode: AiMediaInputMode,
  requireExplicitUsage = false
): AiMediaInspirationImage[] {
  if (
    value === null ||
    typeof value === "undefined" ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  ) {
    return [];
  }
  const values = Array.isArray(value) ? value : [value];
  if (!values.length || values.length > AI_MEDIA_INSPIRATION_MAX_COUNT) {
    throw new AiMediaRequestValidationError(
      "Ajoutez entre une et cinq images de référence."
    );
  }
  const normalized: AiMediaInspirationImage[] = values.map((candidate) => {
    const source =
      candidate && typeof candidate === "object" && !Array.isArray(candidate)
        ? (candidate as Record<string, unknown>)
        : null;
    const mimeType = String(source?.mimeType ?? "")
      .trim()
      .toLowerCase();
    if (isStudioInspirationVideoReference(source)) {
      throw new AiMediaRequestValidationError(STUDIO_INSPIRATION_IMAGES_ONLY_MESSAGE);
    }
    if (
      !(["image/jpeg", "image/png", "image/webp"] as string[]).includes(
        mimeType
      )
    ) {
      throw new AiMediaRequestValidationError(
        "Format d’image d’inspiration invalide. Utilisez JPG, PNG ou WebP."
      );
    }
    const data = typeof source?.data === "string" ? source.data.trim() : "";
    if (studioInspirationBase64IsVideo(data)) {
      throw new AiMediaRequestValidationError(STUDIO_INSPIRATION_IMAGES_ONLY_MESSAGE);
    }
    if (
      data.length < 64 ||
      data.length > AI_MEDIA_INSPIRATION_MAX_IMAGE_BASE64_CHARS ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
    ) {
      throw new AiMediaRequestValidationError(
        "Une image d’inspiration est invalide ou trop volumineuse."
      );
    }
    const rawRole = cleanText(source?.role, 24);
    if (
      rawRole &&
      !(["character", "environment", "product", "inspiration"] as string[]).includes(rawRole)
    ) {
      throw new AiMediaRequestValidationError("Rôle de référence invalide.");
    }
    if (inputMode === "essential" && !rawRole) {
      throw new AiMediaRequestValidationError(
        "Chaque média doit être identifié comme personnage, décor, produit ou inspiration."
      );
    }
    const rawUsage = cleanText(source?.usage, 24);
    if (
      rawUsage &&
      !(["required", "inspiration"] as string[]).includes(rawUsage)
    ) {
      throw new AiMediaRequestValidationError(
        "Usage de référence invalide."
      );
    }
    if (inputMode === "essential" && requireExplicitUsage && !rawUsage) {
      throw new AiMediaRequestValidationError(
        "Chaque média doit indiquer son rôle et son utilisation."
      );
    }
    // Role describes the content; usage describes whether it is mandatory.
    // A generic Image can therefore be required, while Inspiration is an
    // explicit optional-use choice. Preserve defaults for historical clients
    // that did not send a usage; the free editor still sends it explicitly.
    const usage = (rawUsage ||
      (rawRole && rawRole !== "inspiration"
        ? "required"
        : "inspiration")) as AiMediaReferenceUsage;
    const characterIndex = Number(source?.characterIndex);
    const characterName = source?.characterName === undefined ? "" : normalizeAiMediaCharacterName(source.characterName);
    if (characterName === null || (source?.characterName !== undefined && rawRole !== "character"))
      throw new AiMediaRequestValidationError("Le nom du personnage doit contenir au maximum 40 caractères, sans consigne ni ponctuation de dialogue.");
    const rawVoiceMode = source?.voiceMode;
    if (rawVoiceMode !== undefined && rawVoiceMode !== "ai" && rawVoiceMode !== "provided") {
      throw new AiMediaRequestValidationError("Choix de voix du personnage invalide.");
    }
    const voiceSample = rawVoiceMode === "provided" ? normalizeAiMediaCharacterVoiceSample(source?.voiceSample) : null;
    if ((rawVoiceMode === "provided" && (rawRole !== "character" || !voiceSample)) ||
      (source?.voiceSample !== undefined && rawVoiceMode !== "provided")) {
      throw new AiMediaRequestValidationError("Insérez un vocal valide pour chaque personnage en voix fournie.");
    }
    if ((source?.aiVoiceGender !== undefined || source?.aiVoiceVariant !== undefined) && rawRole !== "character") {
      throw new AiMediaRequestValidationError("Le choix de voix IA appartient uniquement à une référence Personnage.");
    }
    const aiVoice = rawVoiceMode === "provided" ? {} : normalizeCharacterAiVoice(source?.aiVoiceGender, source?.aiVoiceVariant);
    if (
      rawRole === "character" &&
      (usage === "required" || rawVoiceMode === "provided") &&
      !([1, 2, 3] as number[]).includes(characterIndex)
    ) {
      throw new AiMediaRequestValidationError(
        "Chaque média Personnage doit avoir un emplacement numéroté."
      );
    }
    return {
      mimeType: mimeType as AiMediaInspirationImage["mimeType"],
      data,
      ...(rawRole ? { role: rawRole as AiMediaReferenceRole } : {}),
      usage,
      ...(rawRole === "character" && [1, 2, 3].includes(characterIndex)
        ? { characterIndex: characterIndex as 1 | 2 | 3 }
        : {}),
      ...(rawRole === "character" && rawVoiceMode ? { voiceMode: rawVoiceMode } : {}),
      ...(characterName ? { characterName } : {}),
      ...(voiceSample ? { voiceSample } : {}),
      ...aiVoice,
    };
  });

  // Supplied voices count even when their photo is only an inspiration.
  const characterNames = normalized.flatMap(image => image.characterName ? [image.characterName.toLowerCase()] : []);
  if (new Set(characterNames).size !== characterNames.length)
    throw new AiMediaRequestValidationError("Utilisez un nom différent pour chaque personnage.");
  // Enforce the three-source contract for legacy clients as well as the UI.
  if (normalized.filter((image) => image.voiceMode === "provided").length > 3) {
    throw new AiMediaRequestValidationError(
      "Utilisez au maximum trois vocaux pour les personnages de cette vidéo."
    );
  }

  if (inputMode === "essential") {
    const characterIndexes = normalized
      .filter(
        (image) => image.role === "character" && (image.usage === "required" || image.voiceMode === "provided")
      )
      .map((image) => image.characterIndex);
    if (new Set(characterIndexes).size !== characterIndexes.length) {
      throw new AiMediaRequestValidationError(
        "Chaque média Personnage doit occuper un emplacement distinct."
      );
    }
  }
  return normalized;
}

export function normalizeAiMediaGenerationRequest(
  value: unknown
): AiMediaGenerationRequest {
  let body =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  if (!body) {
    throw new AiMediaRequestValidationError("Demande de média invalide.");
  }

  if (body.creationMode !== undefined && !["guided", "free"].includes(String(body.creationMode))) {
    throw new AiMediaRequestValidationError("Parcours de création invalide.");
  }
  const creationMode: AiMediaCreationMode = body.creationMode === "free" ? "free" : "guided";
  let publicationSubject: string | undefined;
  if (creationMode === "free" && body.kind === "image" && body.publicationSubject !== undefined) {
    if (typeof body.publicationSubject !== "string" || body.publicationSubject.length > 2_000) {
      throw new AiMediaRequestValidationError("Le sujet de publication doit contenir au maximum 2 000 caractères.");
    }
    publicationSubject = normalizeAiInstruction(body.publicationSubject, 2_000) || undefined;
  }
  const useBusinessDna = creationMode === "free" && body.useBusinessDna === true;
  let exactDialogue: AiMediaExactDialogueTurn[] | undefined;
  if (body.exactDialogue !== undefined) {
    if (creationMode !== "free" || body.kind !== "video" || body.spokenScript !== undefined) {
      throw new AiMediaRequestValidationError("Utilisez soit les répliques structurées, soit l’ancien texte exact, uniquement pour une vidéo Libre.");
    }
    try { exactDialogue = normalizeAiMediaExactDialogue(body.exactDialogue); }
    catch (error) { throw new AiMediaRequestValidationError(error instanceof Error ? error.message : "Répliques exactes invalides."); }
    const hasCharacter = exactDialogue!.some(turn => turn.speaker === "character");
    const providedNarrator = exactDialogue!.every(turn => turn.speaker === "provided_voice");
    if (providedNarrator && body.narrationVoiceMode !== "provided") {
      throw new AiMediaRequestValidationError("Sélectionnez et autorisez le vocal de la voix off réelle avant de générer.");
    }
    body = { ...body, teamVideoSpeechMode: hasCharacter ? "characters" : "voiceover", withNarration: !hasCharacter,
      // An explicit provided narrator retains the established ownership/consent/clone path.
      narrationVoiceMode: providedNarrator ? "provided" : "ai", narrationVoiceSample: providedNarrator ? body.narrationVoiceSample : undefined,
      narrationVoiceConsent: providedNarrator ? body.narrationVoiceConsent : false };
  }
  const spokenScript = exactDialogue ? aiMediaExactDialogueScript(exactDialogue) : creationMode === "free" && body.kind === "video"
    ? normalizeAiMediaSpokenScript(body.spokenScript)
    : undefined;
  const explicitEmptySpokenScript = typeof spokenScript === "string" && !spokenScript.trim();
  if (explicitEmptySpokenScript && body.narrationVoiceMode === "provided" && body.teamVideoSpeechMode !== "characters") {
    throw new AiMediaRequestValidationError("Ajoutez les paroles exactes à faire lire avec votre voix ou choisissez les paroles automatiques.");
  }
  const requestedWithSubtitles = creationMode === "free" && body.kind === "video"
    ? body.withSubtitles
    : undefined;
  let freePrompt = "";
  if (creationMode === "free") {
    if (body.useBusinessDna !== undefined && typeof body.useBusinessDna !== "boolean") {
      throw new AiMediaRequestValidationError("L’option ADN de l’entreprise est invalide.");
    }
    if (body.operation === "modify" || body.source !== "studio") {
      throw new AiMediaRequestValidationError("Le mode Libre est disponible dans Générer du Studio.");
    }
    const freePromptLimit = getAiMediaVisualBriefMaxChars(body.kind === "video" ? "video" : "image", "free");
    if (typeof body.freePrompt !== "string" || body.freePrompt.length > freePromptLimit) {
      throw new AiMediaRequestValidationError(`Décrivez votre ${body.kind === "video" ? "vidéo" : "image"} en ${freePromptLimit.toLocaleString("fr-FR")} caractères maximum. Les paroles ont leur champ séparé.`);
    }
    freePrompt = normalizeAiInstruction(body.freePrompt, freePromptLimit);
    if (freePrompt.length < 3) {
      throw new AiMediaRequestValidationError("Décrivez le média souhaité avant de générer.");
    }
    const videoTextMode = body.kind === "video" ? body.textMode ?? (body.withText === true ? "exact" : "none") : "none";
    const explicitImageText = body.kind === "image" && Object.hasOwn(body, "imageTextPosition");
    const imageTextMode = explicitImageText ? body.textMode ?? (body.withText === true ? "exact" : "none") : "none";
    if (explicitImageText) {
      if (!["top", "center", "bottom"].includes(String(body.imageTextPosition))) throw new AiMediaRequestValidationError("Position du texte image invalide.");
      if (!["none", "exact"].includes(String(imageTextMode))) throw new AiMediaRequestValidationError("Choisissez un texte image exact ou désactivez le texte.");
      if (body.withText !== undefined && typeof body.withText !== "boolean") throw new AiMediaRequestValidationError("L’option de texte image est invalide.");
      if (imageTextMode === "exact" && (typeof body.exactText !== "string" || !body.exactText.trim() || body.exactText.length > 600 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(body.exactText))) {
        throw new AiMediaRequestValidationError("Saisissez un texte image exact entre 1 et 600 caractères.");
      }
    }
    if (body.kind === "video" && !["none", "exact"].includes(String(videoTextMode))) {
      throw new AiMediaRequestValidationError("Choisissez un texte vidéo exact ou désactivez le texte.");
    }
    if (body.kind === "video" && body.withText !== undefined && typeof body.withText !== "boolean") {
      throw new AiMediaRequestValidationError("L’option de texte vidéo est invalide.");
    }
    if (videoTextMode === "exact" && (typeof body.exactText !== "string" || !body.exactText.trim() || body.exactText.length > 600 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(body.exactText))) {
      throw new AiMediaRequestValidationError("Saisissez un texte vidéo exact entre 1 et 600 caractères.");
    }
    if (body.kind === "video" && body.videoTextPosition !== undefined && !["top", "center", "bottom"].includes(String(body.videoTextPosition))) {
      throw new AiMediaRequestValidationError("Position du texte vidéo invalide.");
    }
    // Whitelist free controls. Hidden guided state must not influence a free
    // creation, including text grids, commercial defaults and stale casting.
    body = {
      requestId: body.requestId, operation: "generate", source: "studio",
      inputMode: "essential", kind: body.kind, format: body.format,
      subjectSource: "custom", idea: freePrompt.slice(0, 2_000),
      inspirationImages: body.inspirationImages,
      identityReferenceSetId: body.identityReferenceSetId,
      identityConsent: body.identityConsent,
      teamVideoVeoConsent: body.teamVideoVeoConsent,
      teamVideoProviderConsent: body.teamVideoProviderConsent,
      durationSeconds: body.durationSeconds, sceneMode: body.sceneMode,
      connectScenes: body.connectScenes,
      withMusic: body.withMusic,
      soundtrackId: body.soundtrackId,
      soundtrackStartMs: body.soundtrackStartMs,
      withNarration: explicitEmptySpokenScript || body.teamVideoSpeechMode === "characters" ? false : body.withNarration,
      narrationVoice: body.narrationVoice, narrationVoiceVariant: body.narrationVoiceVariant,
      narrationVoiceMode: body.narrationVoiceMode, narrationVoiceSample: body.narrationVoiceSample,
      narrationVoiceConsent: body.narrationVoiceConsent, narrationVoiceGender: body.narrationVoiceGender,
      characterVoiceGender: body.characterVoiceGender, characterVoiceVariant: body.characterVoiceVariant,
      withCharacterVoiceover: body.withCharacterVoiceover,
      requireExplicitCharacterVoiceGender: body.requireExplicitCharacterVoiceGender,
      videoEngine: body.videoEngine, imageEngine: body.imageEngine,
      heygenVideoMode: body.heygenVideoMode,
      videoResolution: body.videoResolution,
      expectedCredits: body.expectedCredits, creditTariffVersion: body.creditTariffVersion,
      creditQuoteId: body.creditQuoteId, teamVideoMode: "cinematic",
      teamVideoSpeechMode: explicitEmptySpokenScript ? "voiceover" : body.teamVideoSpeechMode,
      useBrandColors: false, logoMode: "none", textMode: body.kind === "image" ? imageTextMode : videoTextMode,
      ...(videoTextMode === "exact" ? { exactText: body.exactText, videoTextPosition: body.videoTextPosition ?? "bottom" } : {}),
      ...(explicitImageText ? { imageTextPosition: body.imageTextPosition,
        ...(imageTextMode === "exact" ? { exactText: body.exactText } : {}) } : {}),
    };
  }

  const requestId = readRequestId(body.requestId);
  const inputMode: AiMediaInputMode =
    body.inputMode === "essential" ? "essential" : "legacy";
  const operation: AiMediaOperation =
    body.operation === "modify" ? "modify" : "generate";

  const kind =
    body.kind === "image" || body.kind === "video" ? body.kind : null;
  if (!kind) {
    throw new AiMediaRequestValidationError("Type de média invalide.");
  }
  const withMusic = kind === "video" && body.withMusic === true;
  const requestedSoundtrackId = withMusic ? body.soundtrackId : null;
  const soundtrack = typeof requestedSoundtrackId === "string" && isEpidemicSoundtrackId(requestedSoundtrackId)
    ? { id: requestedSoundtrackId }
    : requestedSoundtrackId != null ? findAiMediaSoundtrack(requestedSoundtrackId) : undefined;
  if (requestedSoundtrackId != null && !soundtrack) {
    throw new AiMediaRequestValidationError("Cette musique n’est pas disponible. Choisissez une piste du catalogue iNrCy ou le mode automatique.");
  }

  const source =
    body.source === "booster" || body.source === "studio" ? body.source : null;
  if (!source) {
    throw new AiMediaRequestValidationError("Origine de génération invalide.");
  }
  const soundtrackStartMs = source === "studio" && soundtrack && body.soundtrackStartMs !== undefined
    ? body.soundtrackStartMs : 0;
  if (typeof soundtrackStartMs !== "number" || !Number.isInteger(soundtrackStartMs) || soundtrackStartMs < 0 ||
      soundtrackStartMs > 86_400_000 || (soundtrackStartMs >= 24_000 && !isEpidemicSoundtrackId(soundtrack?.id))) {
    throw new AiMediaRequestValidationError("Le point de départ de la musique est invalide.");
  }

  if (source === "studio" && kind === "video" && operation !== "modify" && creationMode !== "free" &&
    [body.idea, body.aiInstruction].some(value => typeof value === "string" && value.length > getAiMediaVisualBriefMaxChars("video", "guided"))) {
    throw new AiMediaRequestValidationError("Décrivez le visuel de votre vidéo en 500 caractères maximum. Votre texte a été conservé.");
  }
  const rawIdea = cleanText(body.idea, 2_000);
  const rawSubjectSource = cleanText(body.subjectSource, 40);
  if (
    rawSubjectSource &&
    !["publication", "profile", "custom"].includes(rawSubjectSource)
  ) {
    throw new AiMediaRequestValidationError("Source du sujet invalide.");
  }
  const subjectSource = (rawSubjectSource ||
    (rawIdea ? "custom" : "profile")) as AiMediaSubjectSource;
  // En génération, le brief écrit par le professionnel reste prioritaire
  // quelle que soit sa source. L'ADN n'est qu'un contexte : il ne doit jamais
  // effacer une demande explicite envoyée avec `subjectSource: profile`.
  // Le mode `modify`, lui, conserve son contrat minimal source + consigne.
  const idea = operation === "modify" ? "" : rawIdea;
  if (
    operation !== "modify" &&
    subjectSource !== "profile" &&
    idea.length < 3
  ) {
    throw new AiMediaRequestValidationError(
      "Décrivez votre idée en quelques mots avant de générer le média."
    );
  }
  const aiInstruction = normalizeAiInstruction(
    body.aiInstruction,
    operation === "modify"
      ? AI_MEDIA_MODIFICATION_INSTRUCTION_MAX_CHARS
      : 2_400,
    operation === "modify"
  );
  if (operation === "modify" && kind !== "image") {
    throw new AiMediaRequestValidationError(
      "La modification IA accepte uniquement une image pour le moment."
    );
  }
  if (operation === "modify" && aiInstruction.length < 3) {
    throw new AiMediaRequestValidationError(
      "Décrivez la modification à appliquer à l’image."
    );
  }
  const modificationSourceWidth =
    operation === "modify"
      ? readModificationSourceDimension(
          body.modificationSourceWidth,
          "largeur"
        )
      : null;
  const modificationSourceHeight =
    operation === "modify"
      ? readModificationSourceDimension(
          body.modificationSourceHeight,
          "hauteur"
        )
      : null;

  const format = cleanText(body.format, 30) || "square";
  if (!(format in AI_MEDIA_FORMAT_SPECS)) {
    throw new AiMediaRequestValidationError("Format de média invalide.");
  }

  const typology = cleanText(body.typology, 40) || "service";
  if (
    ![
      "company",
      "service",
      "advice",
      "showcase",
      "offer",
      "event",
      "behind_scenes",
      "recruitment",
    ].includes(typology)
  ) {
    throw new AiMediaRequestValidationError("Type de contenu invalide.");
  }

  const visualStyle = cleanText(body.visualStyle, 40) || "brand";
  if (
    ![
      "brand",
      "clean",
      "premium",
      "warm",
      "dynamic",
      "expert",
      "local",
      "colorful",
    ].includes(visualStyle)
  ) {
    throw new AiMediaRequestValidationError("Style visuel invalide.");
  }

  const rawVisualDirection = cleanText(body.visualDirection, 40) || "auto";
  if (
    !["auto", "clean", "premium", "warm", "dynamic", "bold"].includes(
      rawVisualDirection
    )
  ) {
    throw new AiMediaRequestValidationError("Direction visuelle invalide.");
  }
  const visualDirection = rawVisualDirection as AiMediaVisualDirection;

  const rawImagePurpose = cleanText(body.imagePurpose, 40) || "auto";
  if (
    ![
      "auto",
      "simple",
      "social",
      "flyer",
      "product_sheet",
      "poster",
      "banner",
      "infographic",
    ].includes(rawImagePurpose)
  ) {
    throw new AiMediaRequestValidationError("Type de création image invalide.");
  }
  const imagePurpose =
    kind === "image" ? (rawImagePurpose as AiMediaImagePurpose) : "auto";

  const imageStyle = cleanText(body.imageStyle, 40) || "photo";
  if (!["photo", "illustration", "three_d", "graphic"].includes(imageStyle)) {
    throw new AiMediaRequestValidationError("Type de rendu invalide.");
  }

  const shotType = cleanText(body.shotType, 40) || "auto";
  if (!["auto", "close", "medium", "wide"].includes(shotType)) {
    throw new AiMediaRequestValidationError("Cadrage invalide.");
  }

  let peopleMode = cleanText(body.peopleMode, 40) || "auto";
  if (!["auto", "none", "solo", "team"].includes(peopleMode)) {
    throw new AiMediaRequestValidationError("Présence humaine invalide.");
  }

  const creativity = cleanText(body.creativity, 40) || "faithful";
  if (!["faithful", "bold"].includes(creativity)) {
    throw new AiMediaRequestValidationError("Niveau de créativité invalide.");
  }

  const logoMode = operation === "modify" ? "none" : cleanText(body.logoMode, 40) || "discreet";
  if (!["discreet", "visible", "none"].includes(logoMode)) {
    throw new AiMediaRequestValidationError("Présence du logo invalide.");
  }

  const rawVideoEngine = cleanText(body.videoEngine, 80) ||
    (creationMode !== "free" && inputMode === "essential" && body.teamVideoSpeechMode === "characters" ? "veo" : "omni");
  const videoEngine = normalizeAiMediaVideoEngine(rawVideoEngine);
  if (kind === "video" && !videoEngine) {
    throw new AiMediaRequestValidationError("Moteur vidéo invalide.");
  }
  // Reject retired presets before narration preflight, job creation or billing.
  const retiredVideoEngine = kind === "video" ? getAiMediaVideoEngineRetirementIssue(videoEngine) : null;
  if (retiredVideoEngine) throw new AiMediaRequestValidationError(retiredVideoEngine.message);
  const imageEngine = normalizeAiMediaImageEngine(body.imageEngine || "openai");
  if (kind === "image" && !imageEngine) {
    throw new AiMediaRequestValidationError("Moteur image invalide.");
  }
  let videoResolution: AiMediaVideoResolution | null = null;
  try {
    if (kind === "video" && videoEngine) videoResolution = getAiMediaVideoResolution(videoEngine, (body.videoResolution ?? (body.heygenVideoMode === "cinematic" ? "720p" : undefined)) as string | undefined);
  } catch {
    throw new AiMediaRequestValidationError("Résolution indisponible pour ce moteur.");
  }
  const requestedDuration = Number(body.durationSeconds ?? 8);
  if (
    body.connectScenes !== undefined &&
    typeof body.connectScenes !== "boolean"
  ) {
    throw new AiMediaRequestValidationError(
      "L’option de raccord des scènes est invalide."
    );
  }
  const rawSceneMode = cleanText(body.sceneMode, 24);
  if (rawSceneMode && !["single", "multi"].includes(rawSceneMode)) {
    throw new AiMediaRequestValidationError("Mode de scènes invalide.");
  }
  // Une scène continue est le choix par défaut. Deux scènes demandent deux
  // clips natifs valides ; aucun chemin de création ne produit un troisième.
  const normalizedRequestedSceneMode: AiMediaVideoSceneMode =
    kind === "video" && rawSceneMode === "multi" ? "multi" : "single";
  if (kind === "video" && (!Number.isInteger(requestedDuration) || requestedDuration < 4 || requestedDuration > 30)) {
    throw new AiMediaRequestValidationError("Choisissez une durée entière entre 4 et 30 secondes.");
  }
  if (kind === "video" && normalizedRequestedSceneMode === "multi" && requestedDuration < 8) {
    throw new AiMediaRequestValidationError("Deux scènes demandent au moins 8 secondes, soit 4 secondes par scène.");
  }
  if (kind === "video" && !getAiMediaVideoDurations(videoEngine!, videoResolution!, normalizedRequestedSceneMode).includes(requestedDuration)) {
    throw new AiMediaRequestValidationError("Ce moteur ne peut pas produire cette durée avec deux clips maximum. Choisissez un moteur compatible.");
  }
  if (kind === "video" && videoEngine === "wan-flash" &&
    (creationMode === "free" ? freePrompt.length : `${body.idea || ""} ${body.aiInstruction || ""}`.trim().length) > 1_500) {
    throw new AiMediaRequestValidationError("Ce moteur accepte des demandes plus courtes. Choisissez un autre moteur pour conserver toute votre demande.");
  }
  const requestedSceneConnection =
    kind === "video" &&
    normalizedRequestedSceneMode === "single" &&
    !getAiMediaVideoNativeDurations(videoEngine!, videoResolution!).includes(requestedDuration);

  // Modifier has only a source canvas and an instruction. Generation controls
  // must not add a slogan, exact-text overlay or branding after the edit.
  const rawTextMode = operation === "modify" ? "none" : cleanText(body.textMode, 24);
  if (rawTextMode && !["none", "ai", "exact"].includes(rawTextMode)) {
    throw new AiMediaRequestValidationError("Mode de texte invalide.");
  }
  const normalizedTextKeywords = normalizeTextKeywords(body.textKeywords);
  const exactText = cleanText(body.exactText, 600);
  // Les anciens clients n'envoient que `withText`. Une demande vraiment
  // guidée reste compatible ; un simple booléen sur un brief ADN vide ne doit
  // plus forcer une accroche générique et répétitive.
  const inferredTextMode: AiMediaTextMode =
    body.withText === true &&
    Boolean(rawIdea || aiInstruction || normalizedTextKeywords.length)
      ? "ai"
      : "none";
  const textMode = (rawTextMode || inferredTextMode) as AiMediaTextMode;
  if (textMode === "exact" && exactText.length < 1) {
    throw new AiMediaRequestValidationError(
      "Saisissez le texte exact à afficher."
    );
  }
  if (
    operation === "generate" &&
    creationMode !== "free" &&
    source === "studio" &&
    textMode === "none" &&
    aiMediaBriefRequestsVisibleText({
      kind,
      imagePurpose,
      idea,
      aiInstruction,
    })
  ) {
    throw new AiMediaRequestValidationError(
      "Votre brief demande du texte visible. Choisissez « Texte rédigé par l’IA » ou « Texte exact » avant de générer."
    );
  }
  const withText = textMode !== "none";
  const requestedWithNarration =
    kind === "video" && body.withNarration === true;
  let withCharacterVoiceover = false;
  try { withCharacterVoiceover = assertAiMediaCharacterVoiceover({ ...body, kind, creationMode, videoEngine, exactDialogue,
    spokenScript, inspirationImages: Array.isArray(body.inspirationImages) ? body.inspirationImages : [] }); }
  catch (error) { throw new AiMediaRequestValidationError(error instanceof Error ? error.message : "Option de voix off invalide."); }
  const exactHasAiNarrator = kind === "video" && (withCharacterVoiceover || Boolean(exactDialogue?.some(turn => turn.speaker === "ai_voice")));
  const rawNarrationVoice = cleanText(body.narrationVoice, 24) || "female";
  if (
    kind === "video" &&
    (requestedWithNarration || exactHasAiNarrator) &&
    !["female", "male"].includes(rawNarrationVoice)
  ) {
    throw new AiMediaRequestValidationError("Voix de narration invalide.");
  }
  const rawNarrationVoiceVariant = cleanText(body.narrationVoiceVariant, 24);
  const characterAiVoice = normalizeCharacterAiVoice(body.characterVoiceGender, body.characterVoiceVariant);
  if (
    kind === "video" &&
    (requestedWithNarration || exactHasAiNarrator) &&
    rawNarrationVoiceVariant &&
    !isAiMediaNarrationVoiceVariantForGender(
      rawNarrationVoiceVariant,
      rawNarrationVoice as AiMediaNarrationVoice
    )
  ) {
    throw new AiMediaRequestValidationError(
      "Variante de voix de narration invalide."
    );
  }
  // Le rôle et l'usage sont normalisés avant l'identité : une référence de
  // personnage marquée obligatoire doit activer la fidélité même si un ancien
  // client simplifié envoie encore `identityMode: auto`.
  let inspirationImages = normalizeInspirationImages(
    body.inspirationImages,
    inputMode,
    creationMode === "free"
  );
  if (exactDialogue) {
    try { assertAiMediaExactDialogueBindings(exactDialogue, inspirationImages, videoEngine); }
    catch (error) { throw new AiMediaRequestValidationError(error instanceof Error ? error.message : "Locuteurs exacts invalides."); }
  }
  let requireExplicitCharacterVoiceGender = false;
  try { requireExplicitCharacterVoiceGender = assertExplicitAiMediaCharacterVoiceGender({ ...body, kind, creationMode,
    spokenScript, exactDialogue, inspirationImages }); }
  catch (error) { throw new AiMediaRequestValidationError(error instanceof Error ? error.message : "Choix de voix IA invalide."); }
  const providedCharacterVoice = hasProvidedAiMediaCharacterVoice(inspirationImages);
  if (providedCharacterVoice && (kind !== "video" || operation === "modify" || !isAiMediaCharacterVoiceEngine(videoEngine))) {
    throw new AiMediaRequestValidationError("Choisissez Wan 2.7, Kling ou HeyGen Avatar pour une vidéo avec une voix fournie.");
  }
  if (providedCharacterVoice && hasTooShortAiMediaCharacterVoice(videoEngine, inspirationImages)) {
    throw new AiMediaRequestValidationError("Kling nécessite un vocal de 5 à 10 secondes pour chaque personnage.");
  }
  if (providedCharacterVoice && exceedsAiMediaCharacterVoiceEngineDuration(videoEngine, inspirationImages)) {
    throw new AiMediaRequestValidationError("Les vocaux dépassent la durée acceptée par ce moteur. Raccourcissez vos échantillons ou choisissez Wan 2.7.");
  }
  if (kind === "video" && videoEngine === "wan27" && !inspirationImages.length) {
    throw new AiMediaRequestValidationError("Ajoutez au moins une photo de référence pour utiliser Wan 2.7.");
  }
  if (
    operation === "modify" &&
    (inspirationImages.length !== 1 ||
      inspirationImages[0]?.role !== "inspiration")
  ) {
    throw new AiMediaRequestValidationError(
      "Ajoutez une seule image source avant de lancer la modification."
    );
  }
  if (kind === "image" && !isAiMediaImageModelCompatible({
    engine: imageEngine,
    operation,
    inspirationImagesCount: inspirationImages.length,
  })) {
    throw new AiMediaRequestValidationError(
      "Ce moteur image ne prend pas en charge cette opération ou ce nombre de références."
    );
  }
  const rawGenerationMode = cleanText(body.generationMode, 32);
  if (
    rawGenerationMode &&
    !["ai_free", "ai_criteria", "inspiration"].includes(rawGenerationMode)
  ) {
    throw new AiMediaRequestValidationError("Mode de génération invalide.");
  }
  const rawPeopleCriterion = cleanText(body.peopleCriterion, 24) || "auto";
  if (
    !["auto", "none", "one", "two", "three", "group"].includes(
      rawPeopleCriterion
    )
  ) {
    throw new AiMediaRequestValidationError("Critère de personnages invalide.");
  }
  const rawSettingCriterion = cleanText(body.settingCriterion, 24) || "auto";
  if (
    !["auto", "interior", "exterior", "studio", "neutral"].includes(
      rawSettingCriterion
    )
  ) {
    throw new AiMediaRequestValidationError("Critère de décor invalide.");
  }
  const rawFocusCriterion = cleanText(body.focusCriterion, 24) || "auto";
  if (
    !["auto", "people", "product", "environment"].includes(
      rawFocusCriterion
    )
  ) {
    throw new AiMediaRequestValidationError("Critère de priorité invalide.");
  }
  const hasExplicitGenerationMode = Boolean(rawGenerationMode);
  const inferredGenerationMode: AiMediaGenerationMode = inspirationImages.length
    ? "inspiration"
    : rawPeopleCriterion !== "auto" ||
      rawSettingCriterion !== "auto" ||
      rawFocusCriterion !== "auto"
    ? "ai_criteria"
    : "ai_free";
  const generationMode: AiMediaGenerationMode =
    operation === "modify"
      ? "ai_free"
      : ((rawGenerationMode || inferredGenerationMode) as AiMediaGenerationMode);
  if (
    operation === "generate" &&
    hasExplicitGenerationMode &&
    generationMode === "inspiration" &&
    inspirationImages.length === 0
  ) {
    throw new AiMediaRequestValidationError(
      "Ajoutez au moins une référence pour utiliser le mode Inspiration."
    );
  }
  if (
    operation === "generate" &&
    hasExplicitGenerationMode &&
    generationMode !== "inspiration" &&
    inspirationImages.length > 0
  ) {
    throw new AiMediaRequestValidationError(
      "Sélectionnez le mode Inspiration pour utiliser des références."
    );
  }
  const peopleCriterion =
    generationMode === "ai_criteria"
      ? (rawPeopleCriterion as AiMediaPeopleCriterion)
      : "auto";
  const settingCriterion =
    generationMode === "ai_criteria"
      ? (rawSettingCriterion as AiMediaSettingCriterion)
      : "auto";
  const focusCriterion =
    generationMode === "ai_criteria" &&
    !(peopleCriterion === "none" && rawFocusCriterion === "people")
      ? (rawFocusCriterion as AiMediaFocusCriterion)
      : "auto";
  if (generationMode === "ai_criteria") {
    peopleMode =
      peopleCriterion === "none"
        ? "none"
        : peopleCriterion === "one"
        ? "solo"
        : peopleCriterion === "two" ||
          peopleCriterion === "three" ||
          peopleCriterion === "group"
        ? "team"
        : peopleMode;
  } else if (hasExplicitGenerationMode && generationMode === "ai_free") {
    // Le mode IA libre ne reçoit jamais une contrainte de casting résiduelle.
    peopleMode = "auto";
  }
  const rawIdentityMode =
    cleanText(body.identityMode ?? body.videoCharacterMode, 32) || "auto";
  if (
    !["auto", "professional", "brand_avatar", "reference_team"].includes(
      rawIdentityMode
    )
  ) {
    throw new AiMediaRequestValidationError("Mode d’identité invalide.");
  }
  // Une modification part de son image source ; elle ne déclare jamais cette
  // image comme référence d'identité pour une nouvelle composition.
  const requestedIdentityMode: AiMediaIdentityMode =
    operation === "modify" ? "auto" : (rawIdentityMode as AiMediaIdentityMode);
  // Migration des anciens payloads : le mode biométrique explicite donnait
  // autrefois son sens à des références sans rôle. On les transforme ici en
  // vrai couple rôle+usage ; en aval, aucune référence non structurée ou
  // marquée `inspiration` ne peut activer silencieusement la fidélité.
  if (inputMode === "legacy" && requestedIdentityMode !== "auto") {
    let legacyCharacterIndex = 0;
    inspirationImages = inspirationImages.map((image) => {
      if (image.role) return image;
      legacyCharacterIndex += 1;
      return {
        ...image,
        role: "character" as const,
        usage: "required" as const,
        characterIndex: Math.min(legacyCharacterIndex, 3) as 1 | 2 | 3,
      };
    });
  }
  const requiredCharacterReferences = inspirationImages.filter(
    (image) => image.role === "character" && image.usage === "required"
  );
  const requiredIdentityMode: AiMediaIdentityMode | null =
    requiredCharacterReferences.length >= 2
      ? "reference_team"
      : requiredCharacterReferences.length === 1
      ? "professional"
      : null;
  const identityMode = requiredIdentityMode
    ? requiredIdentityMode
    : requestedIdentityMode === "reference_team"
    ? "reference_team"
    : peopleMode !== "none"
    ? requestedIdentityMode
    : "auto";
  // Une équipe de référence décrit plusieurs adultes distincts : ce mode est
  // toujours ramené à une scène d'équipe, même si un ancien client envoie
  // encore `auto` ou `solo` pour la présence humaine.
  const normalizedPeopleMode =
    identityMode === "reference_team"
      ? "team"
      : requiredIdentityMode === "professional"
      ? "auto"
      : peopleMode;
  const characterReferences = inspirationImages.filter(
    (image) => image.role === "character" && image.usage === "required"
  );
  if (
    identityMode === "professional" &&
    (characterReferences.length === 0 ||
      (inputMode === "essential" && characterReferences.length !== 1))
  ) {
    throw new AiMediaRequestValidationError(
      "Ajoutez une photo du professionnel distincte pour guider son identité."
    );
  }
  if (identityMode === "brand_avatar" && characterReferences.length === 0) {
    throw new AiMediaRequestValidationError(
      "Ajoutez au moins un dessin d’avatar ou une photo autorisée à transformer."
    );
  }
  if (
    identityMode === "reference_team" &&
    (characterReferences.length < 2 || characterReferences.length > 3)
  ) {
    throw new AiMediaRequestValidationError(
      "Ajoutez deux ou trois photos, avec une personne adulte distincte et autorisée par image."
    );
  }
  // L'accord biométrique ne concerne que les modes qui demandent réellement
  // de préserver l'identité d'une personne. Une image de décor, de produit ou
  // d'ambiance en mode automatique reste une inspiration visuelle ordinaire.
  const strictIdentityReferenceRequested =
    identityMode !== "auto" && characterReferences.length > 0;
  if ((strictIdentityReferenceRequested || providedCharacterVoice) && body.identityConsent !== true) {
    throw new AiMediaRequestValidationError(
      providedCharacterVoice
        ? "Confirmez que vous disposez de l’autorisation d’utiliser ces visages et ces voix."
        : "Confirmez que chaque personne identifiable est majeure et vous a autorisé à utiliser son image."
    );
  }
  const rawTeamVideoMode =
    cleanText(body.teamVideoMode, 24) ||
    (inputMode === "essential" ? "cinematic" : "montage");
  if (!["cinematic", "montage"].includes(rawTeamVideoMode)) {
    throw new AiMediaRequestValidationError(
      "Mode d’animation des personnages invalide."
    );
  }
  // Le geste explicite « animer » porte sur l'image ajoutée, quel que soit le
  // libellé d'identité choisi dans l'interface (générique, pro, avatar, équipe).
  const identityAnimationSupported = inspirationImages.length > 0;
  const teamVideoMode =
    kind === "video" &&
    (identityAnimationSupported || inputMode === "essential")
      ? (rawTeamVideoMode as AiMediaTeamVideoMode)
      : "montage";
  const rawTeamVideoSpeechMode =
    cleanText(body.teamVideoSpeechMode, 24) || "voiceover";
  if (!["voiceover", "characters"].includes(rawTeamVideoSpeechMode)) {
    throw new AiMediaRequestValidationError(
      "Mode vocal des personnages animés invalide."
    );
  }
  const teamVideoSpeechMode =
    teamVideoMode === "cinematic"
      ? (rawTeamVideoSpeechMode as AiMediaTeamVideoSpeechMode)
      : "voiceover";
  if (providedCharacterVoice && teamVideoSpeechMode !== "characters") {
    throw new AiMediaRequestValidationError("Les voix fournies sont utilisées en mode Personnages.");
  }
  // Les dialogues natifs Veo et une voix off synthétique ne doivent jamais se
  // superposer. En mode personnages, l'audio applicatif est neutralisé au
  // contrat, avant même de démarrer le pipeline de narration.
  const withNarration =
    requestedWithNarration && teamVideoSpeechMode !== "characters";
  const rawNarrationMode = withNarration ? body.narrationVoiceMode : undefined;
  if (rawNarrationMode != null && !["ai", "provided"].includes(String(rawNarrationMode))) {
    throw new AiMediaRequestValidationError("Type de voix off invalide.");
  }
  const narrationVoiceMode: AiMediaNarrationVoiceMode = withNarration && rawNarrationMode === "provided" ? "provided" : "ai";
  const rawNarrationGender = withNarration ? body.narrationVoiceGender : undefined;
  if (rawNarrationGender != null && !["auto", "female", "male"].includes(String(rawNarrationGender))) {
    throw new AiMediaRequestValidationError("Indication de voix off invalide.");
  }
  const narrationVoiceGender: AiMediaNarrationVoiceGender = rawNarrationGender === "female" || rawNarrationGender === "male" ? rawNarrationGender : "auto";
  const narrationVoiceSample = narrationVoiceMode === "provided" ? normalizeAiMediaCharacterVoiceSample(body.narrationVoiceSample) : null;
  if (narrationVoiceMode === "provided" && (!narrationVoiceSample || narrationVoiceSample.durationSeconds < AI_MEDIA_NARRATION_VOICE_MIN_SECONDS)) {
    throw new AiMediaRequestValidationError("Ajoutez un vocal clair de 5 à 10 secondes pour faire lire de nouvelles paroles avec votre voix.");
  }
  const narrationVoiceConsent = narrationVoiceMode === "provided" && body.narrationVoiceConsent === true;
  if (narrationVoiceMode === "provided" && !narrationVoiceConsent) {
    throw new AiMediaRequestValidationError("Confirmez que vous disposez des droits sur cette voix et autorisez sa synthèse avant de générer.");
  }
  const withSubtitles = creationMode === "free" && kind === "video"
    ? normalizeAiMediaWithSubtitles(requestedWithSubtitles, withNarration || teamVideoSpeechMode === "characters")
    : undefined;
  if (spokenScript?.trim() && !withNarration && teamVideoSpeechMode !== "characters") {
    throw new AiMediaRequestValidationError(
      "Choisissez une voix off ou des personnages parlants pour utiliser les paroles."
    );
  }
  // Le consentement est volontairement lié à cette requête, à ce mode et à
  // cette destination. Un booléen isolé sur une image ou un autre mode ne peut
  // jamais ouvrir un egress Google par accident.
  const teamVideoVeoConsent =
    identityMode === "reference_team" &&
    teamVideoMode === "cinematic" &&
    body.teamVideoVeoConsent === true;
  const teamVideoProviderConsent = identityMode === "reference_team" &&
    teamVideoMode === "cinematic" && body.teamVideoProviderConsent === videoEngine
    ? videoEngine : null;
  if (
    inputMode === "essential" &&
    kind === "video" &&
    identityMode === "reference_team" &&
    !teamVideoProviderConsent && !((videoEngine === "omni" || videoEngine === "veo") && teamVideoVeoConsent)
  ) {
    throw new AiMediaRequestValidationError(
      "Confirmez l’animation de la scène composée avec ces personnages."
    );
  }
  const connectScenes = shouldConnectAiMediaVideoScenes({
    kind,
    durationSeconds: requestedDuration,
    connectScenes: requestedSceneConnection,
    identityMode,
    peopleMode: normalizedPeopleMode,
    teamVideoMode,
    videoEngine,
    videoResolution,
    sceneMode: normalizedRequestedSceneMode,
  });
  const sceneMode = normalizedRequestedSceneMode;

  const normalizedRequest: AiMediaGenerationRequest = {
    requestId,
    creationMode,
    freePrompt: creationMode === "free" ? freePrompt : undefined,
    publicationSubject,
    spokenScript,
    ...(exactDialogue ? { exactDialogue } : {}),
    ...(withCharacterVoiceover ? { withCharacterVoiceover: true } : {}),
    ...(requireExplicitCharacterVoiceGender ? { requireExplicitCharacterVoiceGender: true as const } : {}),
    withSubtitles,
    useBusinessDna: creationMode === "free" ? useBusinessDna : undefined,
    operation,
    inputMode,
    generationMode,
    peopleCriterion,
    settingCriterion,
    focusCriterion,
    modificationSourceWidth,
    modificationSourceHeight,
    kind,
    subjectSource,
    idea,
    aiInstruction,
    textMode,
    exactText: textMode === "exact" ? exactText : "",
    ...(creationMode === "free" && kind === "video" && textMode === "exact" ? { videoTextPosition: body.videoTextPosition as AiMediaVideoTextPosition } : {}),
    ...(creationMode === "free" && kind === "image" && body.imageTextPosition !== undefined ? { imageTextPosition: body.imageTextPosition as AiMediaVideoTextPosition } : {}),
    withText,
    textKeywords: textMode === "ai" ? normalizedTextKeywords : [],
    withMusic,
    soundtrackId: soundtrack?.id ?? null,
    ...(soundtrackStartMs ? { soundtrackStartMs } : {}),
    withNarration,
    narrationVoice:
      kind === "video" && (withNarration || exactHasAiNarrator)
        ? (rawNarrationVoice as AiMediaNarrationVoice)
        : null,
    narrationVoiceVariant:
      kind === "video" && (withNarration || exactHasAiNarrator) && rawNarrationVoiceVariant
        ? (rawNarrationVoiceVariant as AiMediaNarrationVoiceVariant)
        : null,
    narrationVoiceMode, narrationVoiceSample, narrationVoiceConsent, narrationVoiceGender,
    ...(kind === "video" && teamVideoSpeechMode === "characters" && !inspirationImages.some(image => image.role === "character") ? {
      ...(characterAiVoice.aiVoiceGender ? { characterVoiceGender: characterAiVoice.aiVoiceGender } : {}),
      ...(characterAiVoice.aiVoiceVariant ? { characterVoiceVariant: characterAiVoice.aiVoiceVariant } : {}),
    } : {}),
    format: format as AiMediaOutputFormat,
    typology: typology as AiMediaTypology,
    visualStyle: visualStyle as AiMediaVisualStyle,
    visualDirection,
    imagePurpose,
    imageStyle: imageStyle as AiMediaImageStyle,
    shotType: shotType as AiMediaShotType,
    peopleMode: normalizedPeopleMode as AiMediaPeopleMode,
    creativity: creativity as AiMediaCreativity,
    useBrandColors: operation !== "modify" && body.useBrandColors !== false,
    logoMode: logoMode as AiMediaLogoMode,
    videoEngine: kind === "video" ? videoEngine : null,
    ...(body.heygenVideoMode === "cinematic" ? { heygenVideoMode: "cinematic" as const } : {}),
    imageEngine: kind === "image" ? imageEngine : null,
    videoResolution,
    expectedCredits: body.expectedCredits === undefined ? undefined : readExpectedCredits(body.expectedCredits),
    creditTariffVersion: cleanText(body.creditTariffVersion, 120) || undefined,
    creditQuoteId: cleanText(body.creditQuoteId, 100) || undefined,
    identityMode,
    videoCharacterMode: identityMode,
    identityConsent:
      (strictIdentityReferenceRequested || providedCharacterVoice) && body.identityConsent === true,
    teamVideoMode,
    teamVideoSpeechMode,
    teamVideoVeoConsent,
    teamVideoProviderConsent,
    identityReferenceSetId: operation === "modify"
      ? ""
      : inspirationImages.length
      ? cleanText(body.identityReferenceSetId, 120) || `legacy:${requestId}`
      : "",
    durationSeconds:
      kind === "video" ? (requestedDuration as AiMediaVideoDuration) : null,
    sceneMode,
    connectScenes,
    inspirationImages,
    source,
  };
  if (body.heygenVideoMode !== undefined && body.heygenVideoMode !== "cinematic") throw new AiMediaRequestValidationError("Mode HeyGen invalide.");
  const cinematicAvatarIssue = getAiMediaHeygenCinematicAvatarIssue(normalizedRequest);
  if (cinematicAvatarIssue) throw new AiMediaRequestValidationError(cinematicAvatarIssue.message);
  if (normalizedRequest.kind === "video" && normalizedRequest.creationMode === "free") {
    const speech = getAiMediaVideoSpeechState(normalizedRequest);
    if (speech.issue) throw new AiMediaRequestValidationError(speech.issue.code);
  }
  return normalizedRequest;
}

/** Shared client/server applicability: local identity animation has no generated scene joins. */
export function shouldConnectAiMediaVideoScenes(request: {
  kind: string;
  durationSeconds?: number | null;
  connectScenes?: boolean;
  identityMode?: string;
  videoCharacterMode?: string;
  peopleMode?: string;
  teamVideoMode?: string;
  videoEngine?: string | null;
  videoResolution?: AiMediaVideoResolution | null;
  sceneMode?: AiMediaVideoSceneMode;
}): boolean {
  if (request.kind !== "video" || request.connectScenes !== true || request.sceneMode === "multi") return false;
  const engine = normalizeAiMediaVideoEngine(request.videoEngine || "omni");
  if (!engine) return false;
  const duration = request.durationSeconds ?? 8;
  let resolution: AiMediaVideoResolution;
  try { resolution = getAiMediaVideoResolution(engine, request.videoResolution); }
  catch { return false; }
  if (!getAiMediaVideoDurations(engine, resolution, "single").includes(duration) ||
    getAiMediaVideoNativeDurations(engine, resolution).includes(duration)) return false;
  const requestedIdentity =
    request.identityMode || request.videoCharacterMode || "auto";
  const identity =
    requestedIdentity === "reference_team" || request.peopleMode !== "none"
      ? requestedIdentity
      : "auto";
  return identity === "auto" || request.teamVideoMode === "cinematic";
}

function readExpectedCredits(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 100_000) {
    throw new AiMediaRequestValidationError("Devis de crédits invalide.");
  }
  return value;
}

export function buildAiMediaTitle(idea: string, kind: AiMediaKind) {
  const compact = cleanText(idea, 180)
    .replace(/\s+/g, " ")
    .replace(/[<>]/g, "")
    .replace(/[.!?,;:]+$/g, "")
    .trim();
  if (!compact) return kind === "image" ? "Image IA iNrCy" : "Vidéo IA iNrCy";
  return compact.length <= 90 ? compact : `${compact.slice(0, 87).trimEnd()}…`;
}
