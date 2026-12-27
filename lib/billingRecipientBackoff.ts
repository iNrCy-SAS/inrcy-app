import "server-only";
import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { shouldBypassUpstashInCurrentEnv } from "@/lib/upstashMode";
import { requireEnv } from "@/lib/env";

// The two daily runs are nine hours apart. Never extend the cooldown on a
// skipped run, and allow a corrected address or a new reminder immediately.
const BACKOFF_SECONDS = 12 * 60 * 60;
let client: Redis | undefined;

function redis() {
  if (shouldBypassUpstashInCurrentEnv()) return null;
  return client ??= new Redis({
    url: requireEnv("KV_REST_API_URL"),
    token: requireEnv("KV_REST_API_TOKEN"),
    retry: { retries: 0 },
    signal: () => AbortSignal.timeout(1500),
  });
}

export function billingRecipientBackoff(userId: string, operation: string, marker: number, to: string) {
  const digest = createHash("sha256")
    .update(JSON.stringify([userId, operation, marker, to.trim().toLowerCase()])).digest("hex");
  const key = "billing:recipient-backoff:" + digest;
  return {
    async active() {
      try {
        return (await redis()?.exists(key)) === 1;
      } catch {
        // Only a delivery optimization. A store outage cannot block a reminder.
        return false;
      }
    },
    async remember() {
      try {
        await redis()?.set(key, "1", { ex: BACKOFF_SECONDS, nx: true });
      } catch {
        // The original SMTP error remains authoritative and is reported.
      }
    },
  };
}
