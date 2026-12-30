"use client";

import { isTransientBrowserNetworkError } from "@/lib/clientExpectedErrors";
import {
  normalizeBoosterGenerationRequestId,
  type BoosterGenerationRecoveryPayload,
} from "@/lib/boosterGenerationRecovery";

export type BoosterGenerationRecoveryResult =
  | {
      status: "ready";
      payload: BoosterGenerationRecoveryPayload;
      attempts: number;
      elapsedMs: number;
    }
  | {
      status: "unavailable";
      attempts: number;
      elapsedMs: number;
      lastHttpStatus: number | null;
    };

// Receipt reads only. Cover the full 105 s generation budget plus the 8 s
// delivery margin even when the connection drops just after sending the POST.
const RECOVERY_MAX_ATTEMPTS = 22;
const RECOVERY_MAX_WAIT_MS = 113_000;
const RECOVERY_FETCH_TIMEOUT_MS = 4_000;
const EARLY_RECEIPT_CHECK_MS = 80_000;

class IncompleteGenerationResponse extends Error {}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function errorName(value: unknown) {
  return String((value as { name?: unknown } | null)?.name || "")
    .toLowerCase()
    .trim();
}

function errorMessage(value: unknown) {
  return String(
    value instanceof Error
      ? value.message
      : (value as { message?: unknown } | null)?.message || value || "",
  )
    .toLowerCase()
    .trim();
}

export function isBoosterGenerationTransportLoss(value: unknown): boolean {
  if (value instanceof IncompleteGenerationResponse) return true;
  if (isTransientBrowserNetworkError(value)) return true;
  if (errorName(value) === "aborterror") return true;

  const message = errorMessage(value);
  return [
    "the network connection was lost",
    "not connected to the internet",
    "internet connection was lost",
    "connexion réseau perdue",
    "connexion a été interrompue",
    "délai de sécurité",
    "delai de securite",
  ].some((pattern) => message.includes(pattern));
}

export function createBoosterGenerationRequestId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const bytes = new Uint32Array(4);
      crypto.getRandomValues(bytes);
      const randomPart = Array.from(bytes, (value) => value.toString(36)).join("");
      const candidate = `bg_${Date.now().toString(36)}_${randomPart}`.slice(0, 80);
      if (normalizeBoosterGenerationRequestId(candidate)) return candidate;
    }
  } catch {}

  return `bg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`.slice(
    0,
    80,
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

type GenerationIdentity = {
  requestId: string;
  channels: readonly string[];
};

function hasCompleteVersions(value: unknown, expected: GenerationIdentity) {
  const json = asRecord(value);
  const versions = asRecord(json.versions);
  return json.generationRequestId === expected.requestId && json.ok !== false &&
    expected.channels.length > 0 && expected.channels.every(channel => {
      const post = asRecord(versions[channel]);
      return typeof post.title === "string" && post.title.trim().length > 0 &&
        typeof post.content === "string" && post.content.trim().length > 0;
    });
}

async function readRecoveryResultOnce(params: {
  workspaceId: string;
  timeoutMs: number;
  controller?: AbortController;
} & GenerationIdentity) {
  const controller = params.controller ?? (
    typeof AbortController === "function" ? new AbortController() : null
  );
  const timeoutId = controller
    ? setTimeout(() => controller.abort(), params.timeoutMs)
    : null;
  try {
    const query = new URLSearchParams({
      workspaceId: params.workspaceId,
      requestId: params.requestId,
    });
    const response = await fetch(`/api/booster/generation-result?${query}`, {
      cache: "no-store",
      ...(controller ? { signal: controller.signal } : {}),
    });
    const json = asRecord(await response.json().catch(() => null));
    const payload = response.ok && json.status === "ready" && hasCompleteVersions(json, params)
      ? json as BoosterGenerationRecoveryPayload
      : null;
    return { status: response.status, payload };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function readGenerationResponse(pending: Promise<Response>, expected: GenerationIdentity) {
  const response = await pending;
  const responseJson = await response.json().catch((error: unknown) => {
    if (isBoosterGenerationTransportLoss(error)) throw error;
    if (response.ok || response.status >= 500) throw new IncompleteGenerationResponse();
    return {};
  });
  if (response.ok && !hasCompleteVersions(responseJson, expected)) {
    throw new IncompleteGenerationResponse();
  }
  return { response, responseJson };
}

/** A slow POST keeps running while one read checks its already committed result. */
export async function waitForBoosterGenerationResponse(params: GenerationIdentity & {
  pending: Promise<Response>;
  workspaceId?: string;
  deadlineAt: number;
  controller: AbortController;
}) {
  const direct = readGenerationResponse(params.pending, params);
  const workspaceId = params.workspaceId?.trim();
  if (!workspaceId || params.deadlineAt - Date.now() <= EARLY_RECEIPT_CHECK_MS + RECOVERY_FETCH_TIMEOUT_MS) {
    return direct;
  }
  const probe = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const receipt = new Promise<{ response: null; responseJson: BoosterGenerationRecoveryPayload }>(resolve => {
    timer = setTimeout(() => {
      if (params.controller.signal.aborted || Date.now() >= params.deadlineAt) return;
      void readRecoveryResultOnce({
        workspaceId, requestId: params.requestId, channels: params.channels,
        timeoutMs: RECOVERY_FETCH_TIMEOUT_MS, controller: probe,
      }).then(({ payload }) => {
        if (payload) resolve({ response: null, responseJson: payload });
      }).catch(() => {
        // A missing receipt never cancels the original response.
      });
    }, EARLY_RECEIPT_CHECK_MS);
  });
  try {
    const result = await Promise.race([direct, receipt]);
    if (result.response === null) params.controller.abort();
    return result;
  } finally {
    clearTimeout(timer!);
    probe.abort();
  }
}

export async function recoverBoosterGenerationResult(params: {
  workspaceId: string;
  maxWaitMs?: number;
} & GenerationIdentity): Promise<BoosterGenerationRecoveryResult> {
  const startedAt = Date.now();
  const workspaceId = String(params.workspaceId || "").trim();
  const requestId = normalizeBoosterGenerationRequestId(params.requestId);
  if (!workspaceId || !requestId) {
    return {
      status: "unavailable",
      attempts: 0,
      elapsedMs: 0,
      lastHttpStatus: null,
    };
  }

  const maxWaitMs = Math.max(
    1_000,
    Math.min(RECOVERY_MAX_WAIT_MS, params.maxWaitMs || RECOVERY_MAX_WAIT_MS),
  );
  const deadlineAt = startedAt + maxWaitMs;
  let attempts = 0;
  let lastHttpStatus: number | null = null;

  for (let attempt = 0; attempt < RECOVERY_MAX_ATTEMPTS; attempt += 1) {
    const delayMs =
      attempt === 0 ? 0 : Math.min(6_000, 800 * 2 ** (attempt - 1));
    const remainingBeforeDelay = deadlineAt - Date.now();
    if (remainingBeforeDelay <= 0) break;
    if (delayMs > 0) {
      // Leave enough time for a final GET instead of sleeping to the deadline.
      const waitMs = Math.min(delayMs, remainingBeforeDelay - 1_000);
      if (waitMs <= 0) break;
      await wait(waitMs);
    }
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) break;

    attempts += 1;
    try {
      const { status, payload } = await readRecoveryResultOnce({
        workspaceId,
        requestId,
        channels: params.channels,
        timeoutMs: Math.min(RECOVERY_FETCH_TIMEOUT_MS, remainingMs),
      });
      lastHttpStatus = status;
      if (payload) {
        return {
          status: "ready",
          payload,
          attempts,
          elapsedMs: Date.now() - startedAt,
        };
      }

      if ([400, 401, 403, 404].includes(status)) break;
    } catch {
      // Le réseau peut revenir pendant la courte fenêtre de récupération.
      // Aucun de ces essais ne relance le moteur IA.
    }
  }

  return {
    status: "unavailable",
    attempts,
    elapsedMs: Date.now() - startedAt,
    lastHttpStatus,
  };
}

function transportReason(error: unknown) {
  if (error instanceof IncompleteGenerationResponse) return "incomplete_response";
  if (errorName(error) === "aborterror") return "browser_abort";
  const message = errorMessage(error);
  if (message.includes("délai de sécurité") || message.includes("delai de securite")) {
    return "client_deadline";
  }
  if (isTransientBrowserNetworkError(error)) return "browser_network";
  return "connection_interrupted";
}

export function reportBoosterGenerationResponseLoss(params: {
  error: unknown;
  recovered: boolean;
  attempts: number;
  elapsedMs: number;
  lastHttpStatus: number | null;
  channelCount: number;
  mediaType: "images" | "video";
  engine: string;
}) {
  const details = {
    recovered: params.recovered,
    reason: transportReason(params.error),
    attempts: params.attempts,
    elapsedMs: params.elapsedMs,
    lastHttpStatus: params.lastHttpStatus,
    channelCount: params.channelCount,
    mediaType: params.mediaType,
    engine: String(params.engine || "unknown").slice(0, 40),
    browserOnline:
      typeof navigator === "undefined" ? null : navigator.onLine,
    pageVisibility:
      typeof document === "undefined" ? "unknown" : document.visibilityState,
  };

  if (!details.recovered) console.warn("[booster-generation] response lost", details);
  void import("@sentry/nextjs")
    .then((Sentry) => {
      if (details.recovered) {
        Sentry.addBreadcrumb({
          category: "booster.generation",
          message: "booster_generation_response_recovered",
          level: "info",
          data: details,
        });
        return;
      }
      Sentry.withScope((scope) => {
        scope.setLevel("warning");
        scope.setTag("booster.recovered", String(details.recovered));
        scope.setTag("booster.transport_reason", details.reason);
        scope.setTag("booster.media_type", details.mediaType);
        scope.setContext("booster_generation_transport", details);
        Sentry.captureMessage("booster_generation_response_lost", "warning");
      });
    })
    .catch(() => undefined);
}
