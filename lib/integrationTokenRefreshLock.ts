import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { Redis } from "@upstash/redis";
import { shouldBypassUpstashInCurrentEnv } from "@/lib/upstashMode";

export const INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS = 30_000;
const LEASE_SECONDS = 120;
const WAIT_MS = 10_000;
const RETRY_MS = 100;
const KV_TIMEOUT_MS = 5_000;
const RENEW = "-- integration-refresh-renew\nif redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end; redis.call('EXPIRE', KEYS[1], ARGV[2]); return 1";
const RELEASE = "-- integration-refresh-release\nif redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end; return 0";

export type IntegrationTokenRefreshIdentity = { userId: string; provider: string; source: string; product: string };
export type IntegrationTokenRefreshGuard = { assertOwned(): Promise<void> };
type LockCode = "refresh_in_progress" | "refresh_guard_unavailable" | "refresh_lock_lost";

export class IntegrationTokenRefreshLockError extends Error {
  readonly retryable = true;
  readonly status = 503;

  constructor(readonly code: LockCode) {
    super(code === "refresh_in_progress"
      ? "Le renouvellement de cette connexion est déjà en cours. Réessayez dans quelques instants."
      : "Le renouvellement de cette connexion ne peut pas être sécurisé pour le moment. Réessayez.");
    this.name = "IntegrationTokenRefreshLockError";
  }
}

const localLocks = new Map<string, { token: string; expiresAt: number }>();
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function connectionKey(identity: IntegrationTokenRefreshIdentity): string {
  const fields = [identity.userId?.trim(), identity.provider?.trim().toLowerCase(), identity.source?.trim().toLowerCase(), identity.product?.trim().toLowerCase()];
  if (fields.some(value => !value || value.length > 200)) throw new IntegrationTokenRefreshLockError("refresh_guard_unavailable");
  return `integration-token-refresh:v1:${createHash("sha256").update(JSON.stringify(fields)).digest("hex")}`;
}

async function retryOrThrow(deadline: number) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new IntegrationTokenRefreshLockError("refresh_in_progress");
  await wait(Math.min(RETRY_MS, remaining));
}

/** Local development only; production always uses the existing distributed KV. */
async function withLocalLock<T>(key: string, work: (guard: IntegrationTokenRefreshGuard) => Promise<T>): Promise<T> {
  const token = randomUUID();
  const deadline = Date.now() + WAIT_MS;
  while (true) {
    const current = localLocks.get(key);
    if (!current || current.expiresAt <= Date.now()) {
      localLocks.set(key, { token, expiresAt: Date.now() + LEASE_SECONDS * 1_000 });
      break;
    }
    await retryOrThrow(deadline);
  }
  const assertOwned = async () => {
    const current = localLocks.get(key);
    if (current?.token !== token || current.expiresAt <= Date.now()) throw new IntegrationTokenRefreshLockError("refresh_lock_lost");
    current.expiresAt = Date.now() + LEASE_SECONDS * 1_000;
  };
  try { return await work({ assertOwned }); }
  finally { if (localLocks.get(key)?.token === token) localLocks.delete(key); }
}

/** Serialize the entire refresh, not just its UPDATE. Callers must re-read the
 * connection after acquisition and assert ownership before provider calls and
 * persistence. Keep CAS as a separate defence against a concurrent reconnect.
 */
export async function withIntegrationTokenRefreshLock<T>(identity: IntegrationTokenRefreshIdentity, work: (guard: IntegrationTokenRefreshGuard) => Promise<T>): Promise<T> {
  const key = connectionKey(identity);
  const url = process.env.KV_REST_API_URL?.trim();
  const secret = process.env.KV_REST_API_TOKEN?.trim();
  if (shouldBypassUpstashInCurrentEnv() || !url || !secret) {
    if (process.env.NODE_ENV === "production") throw new IntegrationTokenRefreshLockError("refresh_guard_unavailable");
    return withLocalLock(key, work);
  }

  const token = randomUUID();
  const deadline = Date.now() + WAIT_MS;
  let acquiring = true;
  let redis: Redis;
  try {
    // The installed SDK interprets retry:false as one retry; use an exact count.
    redis = new Redis({ url, token: secret, retry: { retries: 0 }, signal: () => AbortSignal.timeout(acquiring ? Math.max(1, Math.min(KV_TIMEOUT_MS, deadline - Date.now())) : KV_TIMEOUT_MS) });
    while (true) {
      if (Date.now() >= deadline) throw new IntegrationTokenRefreshLockError("refresh_in_progress");
      const acquired = await redis.set(key, token, { nx: true, ex: LEASE_SECONDS });
      if (acquired === "OK") break;
      await retryOrThrow(deadline);
    }
    acquiring = false;
  } catch (error) {
    if (error instanceof IntegrationTokenRefreshLockError) throw error;
    throw new IntegrationTokenRefreshLockError("refresh_guard_unavailable");
  }

  const assertOwned = async () => {
    let owned;
    try { owned = await redis.eval(RENEW, [key], [token, LEASE_SECONDS]); }
    catch { throw new IntegrationTokenRefreshLockError("refresh_guard_unavailable"); }
    if (Number(owned) !== 1) throw new IntegrationTokenRefreshLockError("refresh_lock_lost");
  };
  try { return await work({ assertOwned }); }
  finally {
    // A failed release must not mask a completed save or delete a new owner's
    // lease. The TTL bounds recovery when KV cannot be reached during cleanup.
    try { await redis.eval(RELEASE, [key], [token]); } catch { /* expires automatically */ }
  }
}
