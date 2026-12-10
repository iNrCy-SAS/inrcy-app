import { createHash } from "node:crypto";

import { describeAiMediaBrandColors } from "./aiMediaColorDirection.ts";
import { usesSeparateAiMediaFreeVoiceover } from "./aiMediaFreeVoiceoverPolicy.ts";
import type {
  AiMediaGenerationRequest,
  AiMediaInspirationImage,
} from "./aiMediaGenerationContracts.ts";

export const AI_MEDIA_VIDEO_PROVIDER_CONTRACT_VERSION =
  "inrcy-video-provider-v1" as const;

export type AiMediaVideoProviderContract = Readonly<{
  version: typeof AI_MEDIA_VIDEO_PROVIDER_CONTRACT_VERSION;
  /** Sujet complet conservé pour le contexte et les plans courts. */
  subject: string;
  /** Brief utilisateur autoritaire, jamais résumé ni tronqué silencieusement. */
  instruction: string;
  /** Toutes les options structurées visibles dans le Studio. */
  parameters: string;
  /** Inventaire et politique de fidélité de chaque média transmis au moteur. */
  references: string;
  /** Complete account media rules, independent of the ADN checkbox or subject. */
  globalMediaConstraints?: string;
  /** Empreinte du contenu ci-dessus, vérifiée avant tout appel réseau payant. */
  sha256: string;
}>;

type ReferenceDescriptor = Pick<
  AiMediaInspirationImage,
  "role" | "usage" | "characterIndex"
  | "characterName"
>;

function clean(value: unknown, max: number) {
  const normalized = String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (normalized.length > max) {
    throw new Error(`ai_video_instruction_contract_too_long:${normalized.length}:${max}`);
  }
  return normalized;
}

/** Explicit Studio video requests receive provider-rendered visuals. Other
 * surfaces and source-less legacy callers retain local-finishing semantics. */
export function usesAiMediaStudioNativeVideoVisuals(request: Pick<AiMediaGenerationRequest, "kind" | "source">): boolean {
  return request.kind === "video" && request.source === "studio";
}

/** Keep visual copy separate from spoken dialogue and subtitles. This is sent
 * once to the visual provider, never interpreted as an audio instruction. */
export function buildAiMediaStudioVideoVisualDirection(request: AiMediaGenerationRequest, options: { compact?: boolean } = {}): string {
  if (!usesAiMediaStudioNativeVideoVisuals(request)) return "";
  const exactText = request.withText && request.textMode === "exact" ? clean(request.exactText, 600) : "";
  const aiText = request.withText && request.textMode !== "exact";
  const keywords = aiText ? request.textKeywords : [];
  return [
    options.compact ? "NATIVE VISUALS: requested text/logos once; no unrequested notes."
      : "NATIVE VISUALS: integrate requested text and supplied logos once. No unrequested text, numbers, UI, logos, watermarks, swatches, color charts, hex codes or technical annotations. Never draw PARAMS.",
    exactText ? `VISIBLE TEXT: ${JSON.stringify(exactText)}; exact spelling, once, ${request.videoTextPosition || "bottom"}.` : "",
    aiText ? keywords?.length ? `VISIBLE TEXT: create concise brief-led wording including these keywords: ${JSON.stringify(keywords)}; once.`
      : "VISIBLE TEXT: create concise wording matching the user brief; once." : "",
  ].filter(Boolean).join(" ");
}

function nativeVisualTextFingerprint(request: AiMediaGenerationRequest): string {
  if (!usesAiMediaStudioNativeVideoVisuals(request) || !request.withText) return "";
  return `;visible_text_sha256=${createHash("sha256").update(JSON.stringify({
    mode: request.textMode, exactText: request.exactText, keywords: request.textKeywords, position: request.videoTextPosition,
  })).digest("hex")}`;
}

/**
 * Conserve la consigne ponctuelle distincte du sujet. Un sujet custom reste
 * intégral comme repli si l'UI n'a pas rempli `aiInstruction` : auparavant il
 * était réduit à un extrait d'environ 190 caractères dans le provider vidéo.
 * Le sujet complet voyage déjà dans `contract.subject`, donc le recopier ici
 * gaspillerait le budget fournisseur sans ajouter d'information.
 */
export function buildAiMediaVideoProviderInstruction(
  request: AiMediaGenerationRequest,
  profileFallback = "",
) {
  const subject = clean(request.idea, 2_000);
  const instruction = clean(request.aiInstruction, 2_400);
  const profileSubject =
    request.subjectSource === "profile" ? clean(profileFallback, 2_000) : "";
  return instruction || subject || profileSubject;
}

function normalizedReference(
  reference: ReferenceDescriptor,
  index: number,
  request: AiMediaGenerationRequest,
) {
  const strictIdentity = request.identityMode !== "auto";
  const role = reference.role || (strictIdentity ? "character" : "inspiration");
  const usage =
    reference.usage ||
    (strictIdentity && role === "character" ? "required" : "inspiration");
  const character = reference.characterIndex
    ? `/character-${reference.characterIndex}`
    : "";
  return {
    role,
    usage,
    character,
    inventory: `#${index + 1}:${role}/${usage}${character}${role === "character" && reference.characterName ? `/name=${JSON.stringify(reference.characterName)}` : ""}`,
  };
}

export function buildAiMediaVideoReferenceContract(args: {
  request: AiMediaGenerationRequest;
  identityTeamPrecomposed?: boolean;
  identityTeamMemberCount?: 2 | 3;
}) {
  const references = args.request.inspirationImages.map((reference, index) =>
    normalizedReference(reference, index, args.request),
  );
  if (!references.length) return "none; create an original scene";
  const inventory = references.map((reference) => reference.inventory).join(",");
  const requiredRoles = Array.from(
    new Set(
      references
        .filter((reference) => reference.usage === "required")
        .map((reference) => reference.role),
    ),
  );
  const inspirationRoles = Array.from(
    new Set(
      references
        .filter((reference) => reference.usage === "inspiration")
        .map((reference) => reference.role),
    ),
  );
  const policies = [
    requiredRoles.includes("character")
      ? "required characters: preserve every distinct adult identity exactly once; no merge/omit/duplicate/swap"
      : "",
    requiredRoles.includes("product")
      ? "required products: preserve exact shape/material/distinctive details and integrate naturally"
      : "",
    requiredRoles.includes("environment")
      ? "required environments: preserve recognizable place/layout/ambience as the scene"
      : "",
    requiredRoles.includes("inspiration")
      ? "required uncategorized media: preserve every brief-relevant recognizable element"
      : "",
    inspirationRoles.length
      ? `inspiration-only ${inspirationRoles.join("/")}: guide mood/style/composition only; never copy identity, product, place, pose or framing exactly`
      : "",
  ].filter(Boolean);

  if (args.request.identityMode === "reference_team") {
    policies.unshift(
      `group=${
        args.identityTeamMemberCount === 3 ? 3 : 2
      } adults, each once; identities locked; all move 0.0s; no merge/omit/duplicate/swap`,
    );
  } else if (args.request.identityMode === "professional") {
    policies.unshift(
      "all distinct approved adults visible in required character refs; each once; same face/hair/build each act; motion 0.0s",
    );
  } else if (args.request.identityMode === "brand_avatar") {
    policies.unshift(
      "approved brand avatar: same design/features each act; real motion at 0.0s",
    );
  }
  if (args.identityTeamPrecomposed) {
    policies.unshift(
      "the supplied file is the single sanitized master composition, never the original separate portraits",
    );
  }
  return `files=${inventory}; ${policies.join("; ")}`;
}

/**
 * Dense visible-option contract. New Studio requests render text/logo natively;
 * older jobs and non-Studio sources retain their local-finishing semantics.
 */
export function buildAiMediaVideoParameterContract(args: {
  request: AiMediaGenerationRequest;
  durationSeconds: number;
  brandColors: readonly string[];
}) {
  const { request } = args;
  const palette = request.useBrandColors
    ? describeAiMediaBrandColors(args.brandColors).join("/") || "subject-led"
    : "subject-led";
  const sceneMode =
    request.sceneMode || "single";
  const textMode = request.textMode || (request.withText ? "ai" : "none");
  const visualMethod = usesAiMediaStudioNativeVideoVisuals(request) ? "native" : "local";
  const audioMode =
    request.teamVideoSpeechMode === "characters"
      ? "characters"
      : request.withNarration
        ? `voiceover-${request.narrationVoice || "female"}-${
            request.narrationVoiceVariant || "default"
          }`
        : "silent";
  return [
    `film=${request.durationSeconds || args.durationSeconds}s`,
    `fmt=${request.format}`,
    `type=${request.typology}`,
    `mode=${request.generationMode || "ai_free"}`,
    `crit=${request.peopleCriterion || "auto"}/${
      request.settingCriterion || "auto"
    }/${request.focusCriterion || "auto"}`,
    `dir=${request.visualDirection || "auto"}`,
    `look=${request.visualStyle}/${request.imageStyle}/${request.shotType}/${
      request.peopleMode
    }/${request.creativity}`,
    `story=${sceneMode}/${request.connectScenes ? "linked" : "unlinked"}`,
    `text=${textMode}/${visualMethod}${nativeVisualTextFingerprint(request)}`,
    `audio=${audioMode}/${request.withMusic ? "music" : "no-music"}`,
    `id=${request.identityMode}/${request.teamVideoMode}`,
    `logo=${request.logoMode}/${visualMethod}`,
    `pal=${palette}`,
  ].join(";");
}

function serializeContract(
  contract: Omit<AiMediaVideoProviderContract, "sha256">,
) {
  const sections = [
    contract.version,
    contract.subject,
    contract.instruction,
    contract.parameters,
    contract.references,
  ];
  // Preserve existing fingerprints when no global rules are configured.
  if (contract.globalMediaConstraints) sections.push(contract.globalMediaConstraints);
  return sections.join("\u001e");
}

export function hashAiMediaVideoProviderContract(
  contract: Omit<AiMediaVideoProviderContract, "sha256">,
) {
  return createHash("sha256").update(serializeContract(contract)).digest("hex");
}

export function buildAiMediaVideoProviderContract(args: {
  request: AiMediaGenerationRequest;
  durationSeconds: number;
  brandColors: readonly string[];
  nativeNarrationLines?: readonly string[];
  subtitleLines?: readonly string[];
  identityTeamPrecomposed?: boolean;
  identityTeamMemberCount?: 2 | 3;
  profileFallback?: string;
  globalMediaConstraints?: string;
}): AiMediaVideoProviderContract {
  const globalMediaConstraints = clean(args.globalMediaConstraints, 3_000);
  if (args.request.creationMode === "free") {
    const separateVoiceover = usesSeparateAiMediaFreeVoiceover(args.request);
    const nativeNarrationFingerprint = !separateVoiceover && args.nativeNarrationLines?.length
      ? `;narration_sha256=${createHash("sha256").update(args.nativeNarrationLines.join("\n")).digest("hex")}`
      : "";
    const speechFingerprint = typeof args.request.spokenScript === "string"
      ? `;speech_sha256=${createHash("sha256").update(args.request.spokenScript).digest("hex")}` : "";
    const exactDialogueFingerprint = args.request.exactDialogue
      ? `;exact_dialogue_sha256=${createHash("sha256").update(JSON.stringify(args.request.exactDialogue)).digest("hex")}` : "";
    const explicitMixedNarrator = args.request.withCharacterVoiceover || (args.request.exactDialogue?.some(turn => turn.speaker === "ai_voice") &&
      args.request.exactDialogue.some(turn => turn.speaker === "character"));
    const subtitleFingerprint = args.request.withSubtitles && args.subtitleLines?.length
      ? `;captions_sha256=${createHash("sha256").update(args.subtitleLines.join("\n")).digest("hex")}` : "";
    const base = {
      version: AI_MEDIA_VIDEO_PROVIDER_CONTRACT_VERSION,
      subject: "",
      instruction: clean(args.request.freePrompt, 4_000),
      parameters: `mode=free;format=${args.request.format};film=${args.request.durationSeconds || 8}s;scenes=${args.request.sceneMode || "single"};characters=${args.request.teamVideoSpeechMode === "characters" ? "native-dialogue" : "silent"};voiceover=${explicitMixedNarrator ? "native" : args.request.withNarration ? separateVoiceover ? "separate" : "native" : "none"}${nativeNarrationFingerprint}${speechFingerprint}${exactDialogueFingerprint};subtitles=${args.request.withSubtitles ? "on" : "off"}${subtitleFingerprint};music=${args.request.withMusic ? "separate" : "none"};style/composition/text=brief-led${nativeVisualTextFingerprint(args.request)}`,
      references: buildAiMediaVideoReferenceContract(args),
      ...(globalMediaConstraints ? { globalMediaConstraints } : {}),
    } satisfies Omit<AiMediaVideoProviderContract, "sha256">;
    if (args.request.heygenVideoMode === "cinematic") base.parameters += ";heygen_video_mode=cinematic";
    return Object.freeze({ ...base, sha256: hashAiMediaVideoProviderContract(base) });
  }
  const profileFallback =
    args.request.subjectSource === "profile"
      ? clean(args.profileFallback, 2_000)
      : "";
  const base = {
    version: AI_MEDIA_VIDEO_PROVIDER_CONTRACT_VERSION,
    subject: clean(args.request.idea, 2_000) || profileFallback,
    instruction: buildAiMediaVideoProviderInstruction(
      args.request,
      profileFallback,
    ),
    parameters: buildAiMediaVideoParameterContract(args),
    references: buildAiMediaVideoReferenceContract(args),
    ...(globalMediaConstraints ? { globalMediaConstraints } : {}),
  } satisfies Omit<AiMediaVideoProviderContract, "sha256">;
  if (args.request.heygenVideoMode === "cinematic") base.parameters += ";heygen_video_mode=cinematic";
  return Object.freeze({
    ...base,
    sha256: hashAiMediaVideoProviderContract(base),
  });
}

export function assertAiMediaVideoProviderContract(
  contract: AiMediaVideoProviderContract,
) {
  if (contract.version !== AI_MEDIA_VIDEO_PROVIDER_CONTRACT_VERSION) {
    throw new Error("ai_video_provider_contract_version_invalid");
  }
  const { sha256, ...base } = contract;
  if (!/^[a-f0-9]{64}$/i.test(sha256)) {
    throw new Error("ai_video_provider_contract_hash_invalid");
  }
  if (hashAiMediaVideoProviderContract(base) !== sha256) {
    throw new Error("ai_video_provider_contract_integrity_failed");
  }
  if (!contract.instruction || !contract.parameters || !contract.references) {
    throw new Error("ai_video_provider_contract_incomplete");
  }
}

export function hashAiMediaCanonicalPrompt(prompt: string) {
  return createHash("sha256").update(prompt).digest("hex");
}

export function assertAiMediaVideoProviderBoundary(args: {
  canonicalPrompt: string;
  canonicalPromptSha256: string;
  providerContract: AiMediaVideoProviderContract;
}) {
  if (!args.canonicalPrompt.trim()) {
    throw new Error("ai_video_canonical_prompt_empty");
  }
  if (
    hashAiMediaCanonicalPrompt(args.canonicalPrompt) !==
    args.canonicalPromptSha256
  ) {
    throw new Error("ai_video_canonical_prompt_integrity_failed");
  }
  assertAiMediaVideoProviderContract(args.providerContract);
}
