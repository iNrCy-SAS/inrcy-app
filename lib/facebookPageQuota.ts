import "server-only";
import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { requireEnv } from "@/lib/env";
import { shouldBypassUpstashInCurrentEnv } from "@/lib/upstashMode";
import {
  FACEBOOK_PAGE_QUOTA_MIN_SECONDS as MIN_WAIT,
  FACEBOOK_PAGE_QUOTA_MAX_SECONDS as MAX_WAIT,
  facebookPageQuotaDelay, isFacebookPageQuotaError,
} from "@/lib/metaGraphErrorClassification";
import { FACEBOOK_PAGE_RATE_LIMITED_USER_MESSAGE } from "@/lib/publicationErrorFrench";

let client: Redis | undefined;

function redis() {
  if (shouldBypassUpstashInCurrentEnv()) return null;
  return client ??= new Redis({
    url: requireEnv("KV_REST_API_URL"), token: requireEnv("KV_REST_API_TOKEN"),
    retry: { retries: 0 }, signal: () => AbortSignal.timeout(600),
  });
}

export function facebookQuotaFailure(retryAfterSeconds: number) {
  return {
    ok: false as const,
    code: "facebook_page_rate_limited" as const,
    retryable: false,
    retryAfterSeconds,
    error: FACEBOOK_PAGE_RATE_LIMITED_USER_MESSAGE,
    safeTextFallback: false,
    requestMayHaveSucceeded: false,
  };
}

export class FacebookPageQuotaError extends Error {
  readonly retryAfterSeconds: number;
  constructor(seconds: number) {
    super(FACEBOOK_PAGE_RATE_LIMITED_USER_MESSAGE);
    this.retryAfterSeconds = seconds;
  }
}

export function facebookQuotaResponse(seconds: number) {
  const { code, error, retryAfterSeconds, retryable } = facebookQuotaFailure(seconds);
  return Response.json({ ok: false, code, error, user_message: error, retryable, retryAfterSeconds }, {
    status: 429,
    headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" },
  });
}

/** Only an explicit rejection is safe. A timeout, server error or response
 * carrying a post identifier must never be treated as a refused creation. */
export function facebookQuotaRejection(response: Response, body: unknown) {
  if (response.status < 400 || response.status >= 500 || response.status === 408) return null;
  const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (data.id || data.post_id || data.video_id || data.success === true || !isFacebookPageQuotaError(data.error)) return null;
  return facebookQuotaFailure(facebookPageQuotaDelay(response));
}

/** Shared advisory cooldown. A KV outage must neither create a false quota
 * nor clear a delivery receipt. Reading a block never renews its TTL. */
export function facebookPageQuota(accountId: string, pageId: string) {
  const scope = [process.env.VERCEL_PROJECT_ID, process.env.VERCEL_ENV, accountId, pageId];
  const key = "facebook:page-quota:v1:" + createHash("sha256").update(JSON.stringify(scope)).digest("hex");
  return {
    async remaining() {
      try {
        const ttl = await redis()?.ttl(key);
        return ttl && ttl > 0 && ttl <= MAX_WAIT ? ttl : 0;
      } catch {
        return 0;
      }
    },
    async remember(seconds = MIN_WAIT) {
      try {
        await redis()?.set(key, "1", { ex: Math.max(MIN_WAIT, Math.min(MAX_WAIT, seconds)), nx: true });
      } catch {
        // The provider refusal remains authoritative for this attempt.
      }
    },
  };
}
