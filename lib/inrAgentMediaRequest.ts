import { INR_AGENT_VIDEO_ENGINE, INR_AGENT_VIDEO_RESOLUTION } from "./inrAgentVideoPolicy.ts";
import type { InrAgentMediaEngineSelection } from "./inrAgentMediaEngines.ts";
import {
  normalizeAiMediaGenerationRequest,
  type AiMediaGenerationMode,
  type AiMediaGenerationRequest,
  type AiMediaKind,
  type AiMediaInspirationImage,
  type AiMediaPeopleCriterion,
  type AiMediaTypology,
  type AiMediaVideoSceneMode,
} from "./aiMediaGenerationContracts.ts";
import type { InrAgentMediaMixResolution } from "./inrAgentMediaMix.ts";
import type { InrAgentTheme } from "./inrAgentSettings.ts";

function typologyForTheme(theme: InrAgentTheme): AiMediaTypology {
  if (["realisations", "temoignages"].includes(theme)) return "showcase";
  if (theme === "offres") return "offer";
  if (theme === "services") return "service";
  if (theme === "coulisses") return "behind_scenes";
  if (theme === "recrutement") return "recruitment";
  if (theme === "actualites") return "event";
  return "advice";
}

function peopleCriterionForMode(
  peopleMode: InrAgentMediaMixResolution["peopleMode"]
): AiMediaPeopleCriterion {
  if (peopleMode === "none") return "none";
  if (peopleMode === "solo") return "one";
  if (peopleMode === "team") return "group";
  return "auto";
}

function videoSceneMode(args: {
  kind: AiMediaKind;
  durationSeconds: InrAgentMediaMixResolution["durationSeconds"];
  connectScenes: boolean;
}): AiMediaVideoSceneMode {
  if (
    args.kind !== "video" ||
    (args.durationSeconds || 8) <= 8 ||
    args.connectScenes
  ) {
    return "single";
  }
  return "multi";
}

/**
 * Adapte les choix éditoriaux iNrAgent au contrat public d'iNrStudio, puis les
 * fait passer par le normaliseur central. Ce module ne compose aucun prompt :
 * `generateAndSaveAiMedia` reste l'unique porte d'entrée vers le routeur v23.
 */
export function buildInrAgentMediaGenerationRequest(args: {
  requestId: string;
  idea: string;
  theme: InrAgentTheme;
  kind: AiMediaKind;
  mediaMix: InrAgentMediaMixResolution;
  /** Les nouveaux formats Publier utilisent un seul clip de huit secondes. */
  videoDurationSeconds?: 8;
  /** Destination format is chosen once for a group of compatible channels. */
  outputFormat?: AiMediaGenerationRequest["format"];
  inspirationImages?: AiMediaInspirationImage[];
  identityConsent?: boolean;
  identityReferenceSetId?: string;
  animationProviderConsent?: string | null;
  engineSelection?: InrAgentMediaEngineSelection | null;
}): AiMediaGenerationRequest {
  const inspirationImages = args.inspirationImages || [];
  const peopleCriterion = peopleCriterionForMode(args.mediaMix.peopleMode);
  const generationMode: AiMediaGenerationMode =
    inspirationImages.length ? "inspiration" : peopleCriterion === "auto" ? "ai_free" : "ai_criteria";
  const durationSeconds = args.kind === "video"
    ? args.videoDurationSeconds ?? args.mediaMix.durationSeconds
    : null;

  return normalizeAiMediaGenerationRequest({
    operation: "generate",
    inputMode: "essential",
    requestId: args.requestId,
    kind: args.kind,
    generationMode,
    peopleCriterion,
    settingCriterion: "auto",
    focusCriterion: "auto",
    // The publication focus stays authoritative, with the same factual ADN
    // context as its text. Studio's custom source deliberately excludes that
    // context and would turn a broad focus into an unrelated generic trade.
    subjectSource: "publication",
    idea: args.idea,
    aiInstruction: inspirationImages.length
      ? "Créer une nouvelle mise en scène adaptée au sujet de cette publication. Conserver les personnes, produits et décors marqués obligatoires, tout en variant naturellement le cadrage, l’action et la composition. Ne pas simplement recopier la photo de référence. Les médias marqués inspiration guident uniquement l’ambiance."
      : "",
    // Le texte social appartient à Booster. Ce contrat bloque explicitement
    // toute lettre, accroche, enseigne, interface ou sous-titre fournisseur.
    textMode: "none",
    exactText: "",
    withText: false,
    textKeywords: [],
    withMusic: args.mediaMix.withMusic,
    withNarration: args.mediaMix.withNarration,
    narrationVoice: args.mediaMix.narrationVoice,
    narrationVoiceVariant: null,
    format: args.outputFormat || args.mediaMix.format,
    typology: typologyForTheme(args.theme),
    visualStyle: args.mediaMix.visualStyle,
    imageStyle: args.mediaMix.imageStyle,
    shotType: args.mediaMix.shotType,
    peopleMode: inspirationImages.length ? "auto" : args.mediaMix.peopleMode,
    creativity: args.mediaMix.creativity,
    useBrandColors: args.mediaMix.useBrandColors,
    logoMode: args.mediaMix.logoMode,
    ...(args.kind === "image" && args.engineSelection?.imageEngine ? { imageEngine: args.engineSelection.imageEngine } : {}),
    videoEngine: args.kind === "video" ? args.engineSelection?.videoEngine || INR_AGENT_VIDEO_ENGINE : null,
    videoResolution: args.kind === "video" ? args.engineSelection?.videoResolution || INR_AGENT_VIDEO_RESOLUTION : null,
    identityMode: "auto",
    videoCharacterMode: "auto",
    identityConsent: inspirationImages.length > 0 && args.identityConsent === true,
    teamVideoMode: inspirationImages.length ? "cinematic" : args.mediaMix.teamVideoMode,
    // iNrAgent n'envoie aucune identité autorisée. Les dialogues natifs
    // « personnages » sont donc ramenés à la voix off historique afin de ne
    // pas couper la narration ni inventer un consentement biométrique.
    teamVideoSpeechMode: "voiceover",
    teamVideoVeoConsent: false,
    teamVideoProviderConsent: args.animationProviderConsent || null,
    identityReferenceSetId: inspirationImages.length ? args.identityReferenceSetId || "" : "",
    durationSeconds,
    sceneMode: videoSceneMode({
      kind: args.kind,
      durationSeconds,
      connectScenes: args.mediaMix.connectScenes,
    }),
    connectScenes: args.mediaMix.connectScenes,
    inspirationImages,
    // Le quota et la médiathèque iNrAgent restent historiquement rattachés à
    // Booster ; seul le contrat de composition est désormais celui du Studio.
    source: "booster",
  });
}
