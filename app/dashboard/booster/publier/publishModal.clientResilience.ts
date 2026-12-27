export type OptionalMediaEnrichmentResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "timeout" | "error"; error?: unknown };

/**
 * Media decoding is an optional enrichment for AI generation. This helper
 * bounds browser-only work (FileReader, canvas and video decoders) without
 * cancelling the underlying warm-up: a late result can still populate its
 * cache for the next generation, while the current request continues with
 * the professional's phrase and profile.
 */
export async function settleOptionalMediaEnrichment<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
): Promise<OptionalMediaEnrichmentResult<T>> {
  const boundedTimeoutMs = Math.max(1, Math.floor(timeoutMs));
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const operationResult = Promise.resolve()
    .then(operation)
    .then(
      (value): OptionalMediaEnrichmentResult<T> => ({ ok: true, value }),
      (error): OptionalMediaEnrichmentResult<T> => ({
        ok: false,
        reason: "error",
        error,
      }),
    );
  const timeoutResult = new Promise<OptionalMediaEnrichmentResult<T>>(
    (resolve) => {
      timeoutId = setTimeout(
        () => resolve({ ok: false, reason: "timeout" }),
        boundedTimeoutMs,
      );
    },
  );

  try {
    return await Promise.race([operationResult, timeoutResult]);
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }
}

