import "server-only";

import { GoogleGenAI } from "@google/genai";

import {
  commitAiGatewayAccountAttempt,
  recordAiGatewayAccountFailure,
  reserveAiGatewayAccountAttempt,
  rollbackAiGatewayAccountAttempt,
} from "@/lib/aiGatewayAccountGuard";
import type { AiMediaNarration } from "@/lib/aiMediaNarration";
import type {
  AiMediaNarrationVoice,
  AiMediaNarrationVoiceVariant,
} from "@/lib/aiMediaGenerationContracts";
import { isAiMediaNarrationVoiceVariantForGender } from "./aiMediaNarrationVoices.ts";
import type { AiMediaPronunciationAlias } from "./aiMediaPronunciation.ts";

// Stable replacement for the preview scheduled to retire on 2026-12-18.
// Flash retains the Studio's languages, including Thai (unavailable in Lite).
const DEFAULT_TTS_MODEL = "gemini-3.8-flash-tts";
const DEFAULT_TTS_VOICE_FEMALE = "Kore";
const DEFAULT_TTS_VOICE_MALE = "Charon";
const DEFAULT_TTS_COST_MICRO_USD = 15_000;
const DEFAULT_TTS_TIMEOUT_MS = 45_000;
const MAX_AUDIO_BYTES = 16 * 1024 * 1024;

const LANGUAGE_CODES: Record<string, string> = {
  fr: "fr-FR",
  en: "en-GB",
  es: "es-ES",
  it: "it-IT",
  de: "de-DE",
  nl: "nl-NL",
  pt: "pt-PT",
  th: "th-TH",
  zh: "zh-CN",
};

export type GeneratedAiNarrationAudio = {
  buffer: Buffer;
  mimeType: string;
  extension: "wav" | "mp3" | "ogg" | "aac";
  model: string;
  voice: string;
};

function positiveInt(value: unknown, fallback: number, maximum: number) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.min(maximum, parsed)
    : fallback;
}

function compact(value: unknown, max = 500) {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function apiKey() {
  const value = String(
    process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || ""
  ).trim();
  if (!value) throw new Error("ai_video_veo_credentials_missing");
  return value;
}

function safeIdentifier(value: unknown, fallback: string) {
  const normalized = String(value ?? "").trim();
  return /^[a-z0-9][a-z0-9._-]{1,100}$/i.test(normalized)
    ? normalized
    : fallback;
}

function narrationVoicePreset(
  narrationVoice: AiMediaNarrationVoice,
  narrationVoiceVariant?: AiMediaNarrationVoiceVariant | null,
) {
  if (
    isAiMediaNarrationVoiceVariantForGender(
      narrationVoiceVariant,
      narrationVoice,
    )
  ) {
    return narrationVoiceVariant;
  }
  if (narrationVoice === "male") {
    return safeIdentifier(
      process.env.AI_MEDIA_TTS_VOICE_MALE,
      DEFAULT_TTS_VOICE_MALE
    );
  }
  return safeIdentifier(
    process.env.AI_MEDIA_TTS_VOICE_FEMALE || process.env.AI_MEDIA_TTS_VOICE,
    DEFAULT_TTS_VOICE_FEMALE
  );
}

function statusFromError(error: unknown) {
  const source =
    error && typeof error === "object"
      ? (error as { status?: unknown; code?: unknown; message?: unknown })
      : null;
  const explicit = Number(source?.status || source?.code || 0);
  if (Number.isFinite(explicit) && explicit >= 100 && explicit <= 599)
    return explicit;
  const match = String(source?.message || error || "").match(
    /\b(400|429|500|502|503|504)\b/
  );
  return match ? Number(match[1]) : 0;
}

function retryable(error: unknown) {
  const status = statusFromError(error);
  if ([429, 500, 502, 503, 504].includes(status)) return true;
  // Gemini can label a transient synthesis failure as HTTP 400 even for our
  // unary request. Retry only its explicit retryable audio-completion message;
  // malformed requests and policy refusals must still fail immediately.
  const message = error instanceof Error ? error.message : String(error);
  return status === 400
    && /audio stream could not be completed/i.test(message)
    && /please retry your request/i.test(message)
    && !/content_blocked|\bsafety\b|\bblocked\b|\bprohibited\b/i.test(message);
}

function delay(ms: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      try {
        signal?.throwIfAborted();
      } catch (error) {
        reject(error);
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function hasWavHeader(buffer: Buffer) {
  return (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WAVE"
  );
}

function pcm16ToWav(buffer: Buffer, sampleRate: number, channels: number) {
  const header = Buffer.alloc(44);
  const safeChannels = channels === 2 ? 2 : 1;
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + buffer.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(safeChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * safeChannels * 2, 28);
  header.writeUInt16LE(safeChannels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(buffer.length, 40);
  return Buffer.concat([header, buffer]);
}

function normalizeAudio(args: {
  data: string;
  mimeType?: string;
  sampleRate?: number;
  channels?: number;
}) {
  const raw = Buffer.from(args.data, "base64");
  if (!raw.length) throw new Error("ai_media_narration_audio_empty");
  if (raw.length > MAX_AUDIO_BYTES)
    throw new Error("ai_media_narration_audio_too_large");
  const mimeType = compact(args.mimeType, 80).toLocaleLowerCase();
  if (hasWavHeader(raw)) {
    return { buffer: raw, mimeType: "audio/wav", extension: "wav" as const };
  }
  if (/mpeg|mp3/.test(mimeType)) {
    return { buffer: raw, mimeType: "audio/mpeg", extension: "mp3" as const };
  }
  if (/ogg|opus/.test(mimeType)) {
    return { buffer: raw, mimeType: "audio/ogg", extension: "ogg" as const };
  }
  if (/aac|m4a/.test(mimeType)) {
    return { buffer: raw, mimeType: "audio/aac", extension: "aac" as const };
  }
  // Les modèles TTS peuvent renvoyer du PCM 16 bits même lorsqu'un WAV a été
  // demandé. L'encapsulation locale évite un décodage ambigu dans FFmpeg.
  const wav = pcm16ToWav(
    raw,
    positiveInt(args.sampleRate, 24_000, 96_000),
    positiveInt(args.channels, 1, 2)
  );
  return { buffer: wav, mimeType: "audio/wav", extension: "wav" as const };
}

/**
 * Lit mot pour mot le script validé. Veo n'est jamais autorisé à inventer une
 * voix ou des lettres ; la narration contrôlée est une piste indépendante.
 */
export async function generateAiMediaNarrationAudio(args: {
  accountId: string;
  narration: AiMediaNarration;
  durationSeconds: number;
  narrationVoice: AiMediaNarrationVoice;
  narrationVoiceVariant?: AiMediaNarrationVoiceVariant | null;
  pronunciationAliases?: readonly AiMediaPronunciationAlias[];
  signal?: AbortSignal;
}): Promise<GeneratedAiNarrationAudio> {
  args.signal?.throwIfAborted();
  const model = safeIdentifier(
    process.env.AI_MEDIA_TTS_MODEL,
    DEFAULT_TTS_MODEL
  );
  const voice = narrationVoicePreset(
    args.narrationVoice,
    args.narrationVoiceVariant,
  );
  const costMicroUsd = positiveInt(
    process.env.AI_MEDIA_TTS_COST_MICRO_USD,
    DEFAULT_TTS_COST_MICRO_USD,
    1_000_000
  );
  const timeoutMs = positiveInt(
    process.env.AI_MEDIA_TTS_TIMEOUT_MS,
    DEFAULT_TTS_TIMEOUT_MS,
    90_000
  );
  const ai = new GoogleGenAI({
    apiKey: apiKey(),
    httpOptions: { apiVersion: "v1beta" },
  });
  const language = LANGUAGE_CODES[args.narration.language] || LANGUAGE_CODES.fr;
  const usesSpeechMetadata = model === "gemini-3.8-flash-tts"
    || model === "gemini-3.8-flash-lite-tts";
  const deliveryStyle = [
    `Voix ${
      args.narrationVoice === "male" ? "masculine" : "féminine"
    }, professionnelle, chaleureuse et naturelle. Langue ${language}. Débit posé de conversation, environ 120 à 140 mots par minute, avec des respirations naturelles. La vidéo dure ${
      args.durationSeconds
    } secondes, mais ne compresse jamais les mots et n'accélère jamais la diction pour remplir la durée. Sans chant ni emphase artificielle.`,
    "Lis comme un discours continu adressé à une personne : enchaîne naturellement les groupes de mots, sans pause entre chaque mot. Marque seulement les respirations indiquées par la ponctuation.",
    ...(args.pronunciationAliases?.length ? [
      "GUIDE DE PRONONCIATION — ne pas lire ce guide : appliquer ces équivalences aux noms présents dans la transcription, sans ajouter, retirer ni remplacer de mot dans le script.",
      ...args.pronunciationAliases.map(({ spelling, pronunciation }) =>
        `${JSON.stringify(spelling)} se prononce ${JSON.stringify(pronunciation)}.`),
    ] : []),
  ].join("\n");
  const reservation = await reserveAiGatewayAccountAttempt(args.accountId, {
    feature: "media.video",
    estimatedInputTokens: 0,
    reservedOutputTokens: 0,
    estimatedCostMicroUsd: costMicroUsd,
  });

  try {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      args.signal?.throwIfAborted();
      let normalized: ReturnType<typeof normalizeAudio>;
      try {
        // SDK 2.20 ignores its timeout option when fetchOptions.signal is set.
        // Give every attempt its own deadline while preserving caller aborts.
        const attemptSignal = AbortSignal.any([
          AbortSignal.timeout(timeoutMs),
          ...(args.signal ? [args.signal] : []),
        ]);
        const interaction = await ai.interactions.create(
          {
            model,
            stream: false,
            input: usesSpeechMetadata ? args.narration.script : [
              "INSTRUCTION DE JEU — ne prononce pas cette ligne :",
              deliveryStyle,
              "TRANSCRIPTION À LIRE MOT POUR MOT :",
              args.narration.script,
            ].join("\n"),
            store: false,
            response_format: {
              type: "audio",
              ...(usesSpeechMetadata ? { mime_type: "audio/wav" as const } : {}),
            },
            generation_config: {
              speech_config: [{ voice, language }],
            },
          },
          {
            timeout: timeoutMs,
            maxRetries: 0,
            // @google/genai 2.20 supports raw JSON body extensions, but its
            // annotation types predate speech_metadata. Its body merge sends
            // the documented 3.8 schema without dropping the new annotation.
            // https://aistudio.google.com/docs/speech-generation#migration
            ...(usesSpeechMetadata ? {
              body: {
                input: [{
                  type: "user_input",
                  content: [{
                    type: "text",
                    text: args.narration.script,
                    annotations: [{ type: "speech_metadata", style: deliveryStyle }],
                  }],
                }],
              },
            } : {}),
            fetchOptions: { signal: attemptSignal },
          }
        );
        const audio = interaction.output_audio;
        if (!audio?.data) throw new Error("ai_media_narration_audio_empty");
        normalized = normalizeAudio({
          data: audio.data,
          mimeType: audio.mime_type,
          sampleRate: audio.sample_rate,
          channels: audio.channels,
        });
      } catch (error) {
        lastError = error;
        if (
          attempt >= 2 ||
          (!retryable(error) && !String(error).includes("audio_empty"))
        ) {
          throw error;
        }
        await delay(attempt === 0 ? 1_500 : 4_000, args.signal);
        continue;
      }
      // Le fournisseur a déjà produit la piste. Un incident comptable doit
      // remonter sans relancer une synthèse qui serait facturée à nouveau.
      await commitAiGatewayAccountAttempt({
        reservation,
        feature: "media.video",
        model,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        actualCostMicroUsd: costMicroUsd,
      });
      return { ...normalized, model, voice };
    }
    throw lastError;
  } catch (error) {
    await rollbackAiGatewayAccountAttempt(reservation).catch(() => undefined);
    if (args.signal?.aborted) {
      throw args.signal.reason instanceof Error ? args.signal.reason : error;
    }
    await recordAiGatewayAccountFailure({
      accountId: args.accountId,
      feature: "media.video",
      model,
      status: statusFromError(error),
    }).catch(() => undefined);
    throw new Error(`ai_media_narration_failed:${compact(error, 700)}`);
  }
}
