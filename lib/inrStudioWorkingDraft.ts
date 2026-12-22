import type {
  MediaGenerationFormat,
  MediaGenerationKind,
  MediaGenerationNarrationVoice,
  MediaGenerationNarrationVoiceVariant,
  MediaGenerationVideoSceneMode,
} from "./mediaGenerationClientRequest";
import type { MediaExactDialogueRow } from "./mediaExactDialogueEditor";
import type { StudioReferenceDraft } from "./studioReferenceMemoryClient";
import { defaultAiMediaNarrationVoiceVariant, isAiMediaNarrationVoiceVariantForGender } from "./aiMediaNarrationVoices.ts";

export type StudioWorkingPanel = StudioReferenceDraft & {
  format: MediaGenerationFormat;
  useBusinessDna: boolean;
  duration: number;
  sceneMode: MediaGenerationVideoSceneMode;
  heygenVideoMode?: "cinematic";
  withMusic: boolean;
  soundtrackId: string | null;
  soundtrackStartMs?: number;
  spokenScript: string;
  spokenScriptOpen: boolean;
  exactRows: MediaExactDialogueRow[];
  withSubtitles: boolean;
  withVideoText?: boolean;
  videoText?: string;
  videoTextPosition?: "top" | "center" | "bottom";
  withImageText?: boolean;
  imageText?: string;
  imageTextPosition?: "top" | "center" | "bottom";
  speechMode: "voiceover" | "characters" | "silent";
  includeVoiceover?: boolean;
  voice: MediaGenerationNarrationVoice;
  voiceVariant: MediaGenerationNarrationVoiceVariant;
  characterVoiceGender: "female" | "male";
  characterVoiceVariant: MediaGenerationNarrationVoiceVariant;
  voiceSourcePreference: "ai" | "provided";
  voiceReferenceId: string | null;
};

export type StudioWorkingDraft = {
  prompt: string;
  mediaType: MediaGenerationKind;
  panels: Partial<Record<MediaGenerationKind, StudioWorkingPanel | null>>;
};

const CACHE = "inrcy-studio-working-draft-v1";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
type DraftWrite = { next: StudioWorkingDraft | null | undefined; done: Promise<void> };
const pendingWrites = new Map<string, DraftWrite>();

function draftRequest(key: string) {
  return new Request(`${window.location.origin}/__inrcy_studio_working_draft__/${encodeURIComponent(key)}`);
}

export async function readStudioWorkingDraft(key: string): Promise<StudioWorkingDraft | null> {
  await pendingWrites.get(key)?.done;
  try {
    const cache = await window.caches.open(CACHE);
    const request = draftRequest(key);
    const response = await cache.match(request);
    if (!response) return null;
    const entry = await response.json();
    if (typeof entry?.savedAt === "number" && Date.now() - entry.savedAt <= MAX_AGE_MS &&
        typeof entry.draft?.prompt === "string" && ["image", "video"].includes(entry.draft.mediaType) && entry.draft.panels) {
      const panels = { ...entry.draft.panels };
      for (const kind of ["image", "video"] as const) {
        const panel = panels[kind];
        if (!panel || typeof panel !== "object") continue;
        const characterVoiceGender = panel.characterVoiceGender === "male" ? "male" : "female";
        const { heygenVideoMode, includeVoiceover, withVideoText, videoText, videoTextPosition, withImageText, imageText, imageTextPosition, soundtrackStartMs, ...savedPanel } = panel;
        panels[kind] = { ...savedPanel,
          ...(kind === "video" && panel.withMusic && panel.soundtrackId && Number.isSafeInteger(soundtrackStartMs) &&
            soundtrackStartMs > 0 && soundtrackStartMs <= 86_400_000 ? { soundtrackStartMs } : {}),
          ...(heygenVideoMode === "cinematic" ? { heygenVideoMode: "cinematic" as const } : {}),
          ...(typeof includeVoiceover === "boolean" ? { includeVoiceover } : {}),
          ...(typeof withVideoText === "boolean" ? { withVideoText } : {}),
          ...(typeof videoText === "string" && videoText.length <= 600 ? { videoText } : {}),
          ...(["top", "center", "bottom"].includes(videoTextPosition) ? { videoTextPosition } : {}),
          ...(typeof withImageText === "boolean" ? { withImageText } : {}),
          ...(typeof imageText === "string" && imageText.length <= 600 ? { imageText } : {}),
          ...(["top", "center", "bottom"].includes(imageTextPosition) ? { imageTextPosition } : {}), characterVoiceGender,
          characterVoiceVariant: isAiMediaNarrationVoiceVariantForGender(panel.characterVoiceVariant, characterVoiceGender)
            ? panel.characterVoiceVariant : defaultAiMediaNarrationVoiceVariant(characterVoiceGender) };
      }
      return { ...entry.draft, panels };
    }
    await cache.delete(request);
  } catch {
    // Privacy modes can disable browser storage. The exit confirmation still works.
  }
  return null;
}

/** Keep one atomic revision and coalesce edits while a write is in flight. */
export function saveStudioWorkingDraft(key: string, draft: StudioWorkingDraft | null) {
  const pending = pendingWrites.get(key);
  if (pending) {
    pending.next = draft;
    return pending.done;
  }
  const write: DraftWrite = { next: draft, done: Promise.resolve() };
  pendingWrites.set(key, write);
  write.done = Promise.resolve().then(async () => {
    try {
      const cache = await window.caches.open(CACHE);
      const request = draftRequest(key);
      while (write.next !== undefined) {
        const next = write.next;
        write.next = undefined;
        if (next) await cache.put(request, Response.json({ savedAt: Date.now(), draft: next }));
        else await cache.delete(request);
      }
    } catch {
      // Keep editing and the confirmation available if the browser rejects storage.
    } finally {
      pendingWrites.delete(key);
    }
  });
  return write.done;
}
