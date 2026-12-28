import { log } from "@/lib/observability/logger";

export class FetchDeadlineExceededError extends Error {
  code = "ai_operation_deadline_exceeded" as const;

  constructor(message = "La durée maximale de l'opération a été atteinte.") {
    super(message);
    this.name = "FetchDeadlineExceededError";
  }
}

export class FetchTimeoutError extends Error {
  code = "fetch_timeout" as const;

  constructor(timeoutMs: number, cause?: unknown) {
    super(`Request timed out after ${timeoutMs} ms.`, { cause });
    this.name = "FetchTimeoutError";
  }
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit & { timeoutMs?: number; requestId?: string; route?: string } = {}
): Promise<Response> {
  return fetchAttempt(input, init);
}

type AttemptOptions = RequestInit & {
  timeoutMs?: number;
  requestId?: string;
  route?: string;
  /** The caller logs the final transport failure with operation-specific context. */
  callerReportsFailure?: boolean;
};
async function fetchAttempt(
  input: RequestInfo | URL,
  init: AttemptOptions,
  bufferBody = false,
  onDispatch?: () => void,
  onHeaders?: (response: Response) => void,
): Promise<Response> {
  const { timeoutMs = 15_000, requestId, route, callerReportsFailure, signal: upstreamSignal, ...rest } = init;
  const ctrl = new AbortController();
  const effectiveTimeout = Math.max(1, Math.floor(timeoutMs));
  const expiresAt = Date.now() + effectiveTimeout;
  let timedOut = false;
  const t = setTimeout(() => {
    if (ctrl.signal.aborted) return;
    timedOut = true;
    ctrl.abort();
  }, effectiveTimeout);
  const abortFromUpstream = () => ctrl.abort(upstreamSignal?.reason);
  if (upstreamSignal) {
    if (upstreamSignal.aborted) abortFromUpstream();
    else upstreamSignal.addEventListener("abort", abortFromUpstream, { once: true });
  }
  let rejectAborted: (() => void) | undefined;
  try {
    ctrl.signal.throwIfAborted();
    onDispatch?.();
    const request = fetch(input, { ...rest, signal: ctrl.signal });
    if (!bufferBody) return await request;
    // For a paid JSON request the response is only available after the last byte.
    // Keep cancellation effective even for a transport/stream that ignores abort.
    const interrupted = new Promise<never>((_, reject) => {
      rejectAborted = () => reject(ctrl.signal.reason);
      ctrl.signal.addEventListener("abort", rejectAborted, { once: true });
      if (ctrl.signal.aborted) rejectAborted();
    });
    const res = await Promise.race([request, interrupted]);
    onHeaders?.(res);
    const bytes = res.body === null ? null : await Promise.race([res.arrayBuffer(), interrupted]);
    if (Date.now() >= expiresAt) throw new FetchTimeoutError(effectiveTimeout);
    return new Response(bytes, { status: res.status, statusText: res.statusText, headers: res.headers });
  } catch (e: any) {
    const error = timedOut ? new FetchTimeoutError(effectiveTimeout, e) : e;
    if (!callerReportsFailure) log.error("fetch_error", {
      request_id: requestId,
      route,
      error_message: error?.message || "fetch failed",
    });
    throw error;
  } finally {
    clearTimeout(t);
    if (rejectAborted) ctrl.signal.removeEventListener("abort", rejectAborted);
    upstreamSignal?.removeEventListener("abort", abortFromUpstream);
  }
}

type AttemptSettledContext = {
  attempt: number;
  dispatched: boolean;
  response?: Response;
  error?: unknown;
  willRetry: boolean;
};

function parseRetryAfterMs(response: Response | undefined): number | null {
  const raw = response?.headers.get("Retry-After");
  if (!raw) return null;
  const seconds = Number.parseInt(raw, 10);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
}

function computeBackoffMs(attempt: number, response?: Response) {
  const retryAfterMs = parseRetryAfterMs(response);
  if (retryAfterMs !== null) return Math.min(8_000, retryAfterMs);
  const base = Math.min(750 * 2 ** attempt, 6_000);
  // Petit jitter pour éviter que plusieurs instances repartent exactement ensemble.
  return Math.round(base * (0.85 + Math.random() * 0.3));
}

export async function fetchWithRetry(
  input: RequestInfo | URL,
  init: AttemptOptions & {
    retries?: number;
    /** Deadline absolue partagée entre toutes les tentatives + backoffs. */
    deadlineAt?: number;
    /** Buffer the complete response under the attempt timeout (JSON APIs only). */
    bufferResponseBody?: boolean;
    onDispatch?: (attempt: number) => void;
    onAttempt?: (attempt: number) => void | Promise<void>;
    onAttemptSettled?: (context: AttemptSettledContext) => void | Promise<void>;
    /** HTTP statuses eligible for an automatic retry. */
    retryStatuses?: number[];
  } = {}
): Promise<Response> {
  const {
    retries = 2,
    onAttempt,
    onAttemptSettled,
    onDispatch,
    bufferResponseBody = false,
    retryStatuses = [408, 500, 502, 503, 504],
    deadlineAt,
    timeoutMs = 15_000,
    ...rest
  } = init;

  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    // Older streaming callers use onAttempt to record admission themselves.
    // Only callers tracking dispatch separately can settle a pre-send failure.
    const tracksDispatch = !!onDispatch || bufferResponseBody;
    const remainingBeforeAttempt = deadlineAt ? deadlineAt - Date.now() : Number.POSITIVE_INFINITY;
    if (remainingBeforeAttempt <= 250) {
      const error = new FetchDeadlineExceededError();
      if (tracksDispatch) await onAttemptSettled?.({ attempt: i, dispatched: false, error, willRetry: false });
      throw error;
    }

    // Exécuté avant chaque vraie tentative HTTP. Une erreur de garde-fou ne doit
    // jamais être absorbée ni transformée en retry supplémentaire.
    let response: Response | undefined;
    let receivedHeaders: Response | undefined;
    let dispatched = false;
    let admitted = false;
    try {
      if (onAttempt) await onAttempt(i);
      admitted = true;
      const remaining = tracksDispatch && deadlineAt ? deadlineAt - Date.now() : remainingBeforeAttempt;
      if (remaining <= 250) throw new FetchDeadlineExceededError();
      const perAttemptTimeout = Math.min(Math.max(250, timeoutMs), remaining);
      response = await fetchAttempt(input, {
        ...rest, timeoutMs: perAttemptTimeout, callerReportsFailure: rest.callerReportsFailure && i === retries,
      }, bufferResponseBody,
        () => { dispatched = true; onDispatch?.(i); }, headers => { receivedHeaders = headers; });
    } catch (error) {
      const isDeadlineError = error instanceof FetchDeadlineExceededError ||
        (error && typeof error === "object" && "code" in error && String((error as { code?: unknown }).code) === "ai_operation_deadline_exceeded");
      const willRetry = dispatched && !rest.signal?.aborted && !bufferResponseBody && !isDeadlineError && i < retries;
      if (onAttemptSettled && (admitted || tracksDispatch)) {
        await onAttemptSettled({ attempt: i, dispatched, response: receivedHeaders, error, willRetry });
      }
      if (!willRetry) throw error;
      lastErr = error;
    }

    if (response) {
      if (response.ok) {
        if (onAttemptSettled) await onAttemptSettled({ attempt: i, dispatched, response, willRetry: false });
        return response;
      }

      const willRetry = i < retries && retryStatuses.includes(response.status);
      if (onAttemptSettled) await onAttemptSettled({ attempt: i, dispatched, response, willRetry });
      if (!willRetry) return response;
      lastErr = new Error(`HTTP ${response.status}`);
      // On ne garde pas un body de réponse transitoire ouvert entre les tentatives.
      try { await response.body?.cancel(); } catch {}
    }

    const remainingBeforeBackoff = deadlineAt ? deadlineAt - Date.now() : Number.POSITIVE_INFINITY;
    if (remainingBeforeBackoff <= 250) throw new FetchDeadlineExceededError();
    const delay = Math.min(
      computeBackoffMs(i, response),
      Number.isFinite(remainingBeforeBackoff) ? Math.max(0, remainingBeforeBackoff - 250) : 8_000,
    );
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw lastErr instanceof Error ? lastErr : new Error("fetch failed");
}
