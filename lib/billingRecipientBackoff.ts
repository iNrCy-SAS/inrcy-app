import "server-only";
import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { shouldBypassUpstashInCurrentEnv } from "@/lib/upstashMode";
import { requireEnv } from "@/lib/env";
import type { RecipientDomainFailure } from "@/lib/billingMailFailures";

// The two daily runs are nine hours apart. A skipped run never extends a delay.
const BACKOFF_SECONDS = 12 * 60 * 60;
const TRIAL_RETRY_SECONDS = [BACKOFF_SECONDS, 36 * 60 * 60, 72 * 60 * 60];
export type TrialReminderScope = { endAt: Date; isFinal: boolean };
type TrialState = { attempts: number; retryAt: number };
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

export function billingRecipientBackoff(userId: string, operation: string, marker: number, to: string, trial?: TrialReminderScope) {
  // Share domain failures across the early reminders of this trial only.
  // J-1 gets an independent attempt. Annual reminders retain their marker.
  const end = operation === "trial_reminder" && trial ? trial.endAt.getTime() : 0;
  const scope = end ? [end, trial?.isFinal] : marker;
  const digest = (period: unknown) => createHash("sha256")
    .update(JSON.stringify([userId, operation, period, to.trim().toLowerCase()])).digest("hex");
  const key = "billing:recipient-backoff:" + digest(scope);
  // The annual marker is YYYYMMDD followed by the two-digit reminder step.
  // Share only the alert across steps. Delivery still has its own schedule.
  const period = end || (operation === "annual_renewal_reminder" ? Math.trunc(marker / 100) : marker);
  const alertKey = (kind: RecipientDomainFailure) => "billing:recipient-alert:" + digest([period, kind]);
  let state: TrialState | null = null;
  return {
    async wasDomainAlertReported(kind: RecipientDomainFailure) {
      try {
        const ttl = end ? Math.ceil((end - Date.now()) / 1000) : 31 * 86400;
        if (ttl <= 0) return false;
        const claimed = await redis()?.set(alertKey(kind), "1", { nx: true, ex: ttl });
        // Only a confirmed existing key suppresses an alert. Missing Redis
        // configuration, outages and ambiguous responses must leave it visible.
        return claimed === null;
      } catch {
        return false;
      }
    },
    async active() {
      try {
        if (!end) return (await redis()?.exists(key)) === 1;
        state = await redis()?.get<TrialState>(key) ?? null;
        return !!state && state.retryAt > Date.now();
      } catch {
        // Only a delivery optimization. A store outage cannot block a reminder.
        return false;
      }
    },
    async remember(kind: RecipientDomainFailure = "temporary") {
      try {
        if (!end) {
          await redis()?.set(key, "1", { ex: BACKOFF_SECONDS, nx: true });
          return;
        }
        const now = Date.now();
        if (end <= now || (state && state.retryAt > now)) return;
        const attempts = Math.min((state?.attempts || 0) + 1, TRIAL_RETRY_SECONDS.length);
        const retryAt = kind === "permanent" ? end : Math.min(end, now + TRIAL_RETRY_SECONDS[attempts - 1] * 1000);
        // Retain the count past retryAt, but never beyond this trial.
        state = { attempts, retryAt };
        await redis()?.set(key, state, { ex: Math.ceil((end - now) / 1000) });
      } catch {
        // The original SMTP error remains authoritative and is reported.
      }
    },
    async clearAfterDelivery() {
      try {
        await redis()?.del(key, alertKey("temporary"), alertKey("permanent"));
        state = null;
      } catch {
        // A successful delivery must still advance the subscription marker.
      }
    },
  };
}
