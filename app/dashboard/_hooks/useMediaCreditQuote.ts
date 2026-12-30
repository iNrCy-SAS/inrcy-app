"use client";
import { getClientUserFacingErrorMessage as getSafeClientErrorMessage } from "@/lib/userFacingErrors";
import { getClientAiMediaGenerationErrorMessage } from "@/lib/aiMediaGenerationPublicErrorI18n";

import { useEffect, useRef, useState } from "react";
import { ACTIVE_INRCY_ACCOUNT_EVENT } from "@/lib/multicompte/constants";
import { quoteAiMediaCredits } from "@/lib/aiMediaCreditsPricing";
import { AI_MEDIA_VIDEO_MODELS, normalizeAiMediaVideoEngine } from "@/lib/aiMediaModelCatalog";
import { usesHeygenAvatarRoute } from "@/lib/aiMediaHeygenRoute";
import { resolveAiMediaProfileLogo } from "@/lib/aiMediaImageLogoPolicy";
import type { MediaGenerationQuota, MediaGenerationRequest } from "./useMediaGeneration";

export type MediaCreditQuoteInput = Pick<MediaGenerationRequest,
  "kind" | "operation" | "creationMode" | "freePrompt" | "spokenScript" | "withSubtitles" | "videoEngine" | "imageEngine" | "format" | "durationSeconds" | "sceneMode" | "videoResolution" | "withNarration" | "teamVideoSpeechMode" | "narrationVoiceMode" | "narrationVoice" | "narrationVoiceVariant" | "withCharacterVoiceover" | "identityMode" | "inputMode"
> & Partial<Pick<MediaGenerationRequest, "source" | "idea" | "aiInstruction" | "logoMode" | "useBusinessDna" | "heygenVideoMode">> & { officialLogoIncluded?: boolean; inspirationImagesCount: number; hasProvidedCharacterVoice?: boolean; providedCharacterVoicesCount?: number;
  exactDialogue?: import("@/lib/aiMediaExactDialogue").AiMediaExactDialogueTurn[];
  inspirationImages?: readonly { role?: string; usage?: string; characterIndex?: number }[] };
export type ConfirmedMediaCreditQuote = {
  totalCredits: number;
  tariffVersion: string;
  quoteId: string;
  modelLabel: string;
  engine: string;
  durationSeconds?: number | null;
  billableDurationSeconds?: number;
  resolution?: string | null;
  breakdown: readonly { key: string; label: string; credits: number }[];
};

/** A changed parameter or account immediately makes the previous quote unusable. */
export default function useMediaCreditQuote(input: MediaCreditQuoteInput, quota: MediaGenerationQuota | null, eligible = true) {
  const [accountEpoch, setAccountEpoch] = useState(0);
  const [scopeInvalidated, setScopeInvalidated] = useState(false);
  // Only native HeyGen dialogue can price speech embedded in the visual brief.
  // Ordinary visual edits keep the current confirmed quote and pending request.
  const inlineSpeechAffectsPrice = input.kind === "video" &&
    AI_MEDIA_VIDEO_MODELS.find(model => model.id === normalizeAiMediaVideoEngine(input.videoEngine ?? "omni"))?.transport === "heygen-direct" &&
    usesHeygenAvatarRoute(input) && input.spokenScript === undefined && !input.exactDialogue?.length;
  const requiresProfileLogo = resolveAiMediaProfileLogo(input, quota?.imageBranding?.companyName).required;
  const quoteInput = { ...input };
  if (input.kind !== "image" && !requiresProfileLogo) {
    if (!inlineSpeechAffectsPrice) delete quoteInput.freePrompt;
    delete quoteInput.idea;
    delete quoteInput.aiInstruction;
  }
  const requestBody = JSON.stringify(quoteInput);
  const requestBodyRef = useRef(requestBody);
  useEffect(() => {
    requestBodyRef.current = requestBody;
  }, [requestBody]);
  const quoteIdentity = { ...quoteInput };
  // Keep the visual wording out of the key, but invalidate even if the quota
  // reports no logo and officialLogoIncluded therefore stays false.
  if (!inlineSpeechAffectsPrice) delete quoteIdentity.freePrompt;
  delete quoteIdentity.idea;
  delete quoteIdentity.aiInstruction;
  const accountId = quota?.accountId;
  const key = JSON.stringify({ accountId: quota?.accountId, accountEpoch, eligible, requiresProfileLogo, availableCredits: quota?.credits.remaining, reservedCredits: quota?.credits.reserved, ...quoteIdentity });
  const [state, setState] = useState<{ key: string; quote: ConfirmedMediaCreditQuote | null; error: string; loading: boolean; remaining?: number | null }>({ key: "", quote: null, error: "", loading: false });
  const [retryEpoch, setRetryEpoch] = useState(0);
  const previousQuota = useRef(quota);
  useEffect(() => {
    if (previousQuota.current !== quota) {
      previousQuota.current = quota;
      setScopeInvalidated(false);
    }
  }, [quota]);
  useEffect(() => {
    const changed = () => { setScopeInvalidated(true); setAccountEpoch((value) => value + 1); };
    window.addEventListener(ACTIVE_INRCY_ACCOUNT_EVENT, changed);
    return () => window.removeEventListener(ACTIVE_INRCY_ACCOUNT_EVENT, changed);
  }, [quota?.accountId]);
  useEffect(() => {
    if (!eligible) { setState({ key, quote: null, error: "", loading: false }); return; }
    if (!accountId || !quota?.creditsReady || scopeInvalidated) return;
    const controller = new AbortController();
    setState({ key, quote: null, error: "", loading: true });
    const timer = window.setTimeout(() => {
      void fetch("/api/media-generation/quote", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" }, signal: controller.signal,
        body: requestBodyRef.current,
      }).then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.quote || typeof data.quote.totalCredits !== "number" || !data.quote.quoteId) {
          throw new Error(getClientAiMediaGenerationErrorMessage({ ...data, status: response.status }));
        }
        if (!controller.signal.aborted) setState({ key, quote: data.quote, error: "", loading: false, remaining: typeof data.credits?.remaining === "number" ? data.credits.remaining : undefined });
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ key, quote: null, error: getSafeClientErrorMessage(error, ""), loading: false });
      });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  // The serialized pricing identity avoids refetching for equivalent inputs;
  // the latest brief is still sent whenever a new quote is actually needed.
  }, [key, accountId, quota?.creditsReady, scopeInvalidated, retryEpoch, eligible]);
  let estimate: ReturnType<typeof quoteAiMediaCredits> | null = null;
  try { if (eligible) estimate = quoteAiMediaCredits(quoteInput); } catch { /* The confirmed quote reports unsupported settings. */ }
  const matching = eligible && state.key === key && !scopeInvalidated && quota?.creditsReady === true;
  const quote = matching ? state.quote : null;
  const remaining = quota?.unlimited ? null : matching && state.remaining !== undefined ? state.remaining : quota?.credits.remaining ?? null;
  const insufficient = remaining !== null && remaining < (quote?.totalCredits ?? estimate?.totalCredits ?? 0);
  return {
    quote, estimate,
    loading: eligible && Boolean(quota?.creditsReady) && (!matching || state.loading),
    error: matching ? state.error : "",
    ready: Boolean(quota?.creditsReady && quote), insufficient,
    remainingAfter: remaining === null ? null : Math.max(0, remaining - (quote?.totalCredits ?? estimate?.totalCredits ?? 0)),
    retry: () => setRetryEpoch((value) => value + 1),
    authorization: quote ? { expectedCredits: quote.totalCredits, creditTariffVersion: quote.tariffVersion, creditQuoteId: quote.quoteId } : {},
  };
}
