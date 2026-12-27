import type { InrAgentTiktokCreatorInfo } from "@/lib/inrAgentTiktokValidationSession";
import { normalizeTiktokCreatorDurationLimit } from "../../../../lib/tiktokCreatorDuration.ts";

export type TiktokCreatorInfo = InrAgentTiktokCreatorInfo & { avatarUrl?: string | null };
type ReadOptions = {
  actorId: string;
  accountId: string;
  video: boolean;
  signal: AbortSignal;
  isCurrent: () => boolean;
};

const retryable = new Set([408, 429, 500, 502, 503, 504]);
// Share only cooldown deadlines between the preview and the consent dialog.
// Never cache permissions, approvals, or a previous creator's duration limit.
const deadlines = new Map<string, number>();

function retryDelay(header: string | null) {
  if (!header) return 1_000;
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isNaN(delay) ? 1_000 : Math.max(1_000, delay);
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

/** Re-read only the creator's current capabilities, at most once after a transient failure. */
export async function readTiktokCreatorInfo(options: ReadOptions): Promise<TiktokCreatorInfo> {
  const { signal, actorId, accountId } = options;
  const key = JSON.stringify([actorId, accountId]);
  const check = () => {
    if (signal.aborted || !actorId || !accountId || !options.isCurrent()) throw new DOMException("Stale creator request", "AbortError");
  };
  const unavailable = () => new Error("tiktok_creator_info_load_failed");
  let observedCreator = "";
  for (const [scope, deadline] of deadlines) if (deadline <= Date.now()) deadlines.delete(scope);
  for (let attempt = 0; attempt < 2; attempt++) {
    check();
    const delay = (deadlines.get(key) ?? 0) - Date.now();
    if (delay > 60_000) throw unavailable();
    if (delay > 0) await sleep(delay, signal);
    check();
    if ((deadlines.get(key) ?? 0) > Date.now()) throw unavailable();
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, 45_000);
    let response: Response | undefined;
    let creator: TiktokCreatorInfo | null = null;
    try {
      response = await fetch("/api/integrations/tiktok/creator-info", {
        method: "GET", credentials: "include", cache: "no-store", signal: request.signal,
      });
      if (response.ok) {
        const body = await response.json();
        if (body?.ok === true && !request.signal.aborted) creator = body.creatorInfo ?? null;
      }
    } catch {
      // Transport failures and truncated responses can be read again.
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
    }
    check();
    if (response && !response.ok && !retryable.has(response.status)) throw unavailable();
    if (creator && typeof creator.accountKey === "string" && creator.accountKey.trim()) {
      if (observedCreator && observedCreator !== creator.accountKey) throw unavailable();
      observedCreator = creator.accountKey;
      const limit = normalizeTiktokCreatorDurationLimit(creator.maxVideoDurationSeconds);
      if (Array.isArray(creator.privacyLevelOptions) && (!options.video || limit !== null)) {
        return { ...creator, maxVideoDurationSeconds: limit };
      }
    }
    const header = response?.headers.get("Retry-After") ?? null;
    if (header || attempt === 0) {
      const deadline = Date.now() + retryDelay(header);
      deadlines.set(key, Math.max(deadlines.get(key) ?? 0, deadline));
    }
  }
  throw unavailable();
}
