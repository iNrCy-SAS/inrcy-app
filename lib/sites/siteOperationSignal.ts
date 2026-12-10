/** Attach a caller's existing budget to a lazy PostgREST query. No detached
 * work, retry, extra deadline or change to callers that supply no budget. */
export function withSiteSignal<T extends { abortSignal(signal: AbortSignal): T }>(query: T, signal?: AbortSignal): T {
  signal?.throwIfAborted();
  return signal ? query.abortSignal(signal) : query;
}
