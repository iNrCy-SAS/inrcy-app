import "server-only";
import { createHmac } from "node:crypto";
import { Redis } from "@upstash/redis";
import { shouldBypassUpstashInCurrentEnv } from "@/lib/upstashMode";

const HOLD_MS = 30 * 60_000;
const KV_TIMEOUT_MS = 250;

// A rejection is a positive timestamp, an acceptance a negative one. Keeping
// the latter until expiry lets other workers discard an older local rejection.
// Late writes must not undo newer evidence, including after a top-up.
const SAVE_OBSERVATION = `
local previous = tonumber(redis.call("GET", KEYS[1])) or 0
local observed = tonumber(ARGV[1])
if math.abs(previous) > math.abs(observed) then return previous end
redis.call("SET", KEYS[1], ARGV[1], "PX", ARGV[2])
return observed`;

let local: { key: string; observed: number } | undefined;

function balanceKey(apiKey: string) {
  const { VERCEL_PROJECT_ID, VERCEL_ENV, VERCEL_TARGET_ENV, NODE_ENV } = process.env;
  const scope = JSON.stringify([VERCEL_PROJECT_ID, VERCEL_ENV, VERCEL_TARGET_ENV, NODE_ENV]);
  return "inrcy:kling:balance:v1:" + createHmac("sha256", apiKey).update(scope).digest("hex");
}

/** Availability is advisory. A slow or unavailable KV cannot change a provider result. */
async function sharedObservation(key: string, observed?: number): Promise<number | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const url = process.env.KV_REST_API_URL?.trim();
    const token = process.env.KV_REST_API_TOKEN?.trim();
    if (shouldBypassUpstashInCurrentEnv() || !url || !token) return;
    const controller = new AbortController();
    const redis = new Redis({ url, token, retry: { retries: 0 }, signal: controller.signal, enableAutoPipelining: false });
    const timeout = new Promise<undefined>(resolve => {
      timer = setTimeout(() => { controller.abort(); resolve(undefined); }, KV_TIMEOUT_MS);
    });
    const value = await Promise.race([timeout, observed === undefined
      ? redis.get(key) : redis.eval(SAVE_OBSERVATION, [key], [observed, HOLD_MS])]);
    if (typeof value !== "number" || !Number.isSafeInteger(value)) return;
    const age = Date.now() - Math.abs(value);
    if (age >= 0 && age < HOLD_MS) return value;
  } catch {
    // Keep the last confirmed local observation without extending its expiry.
  } finally {
    clearTimeout(timer);
  }
}

async function refresh(key: string, observed?: number) {
  if (observed !== undefined) local = { key, observed };
  const remote = await sharedObservation(key, observed);
  const current = local?.key === key ? local.observed : 0;
  if (remote !== undefined && Math.abs(remote) >= Math.abs(current)) {
    local = { key, observed: remote };
    return remote;
  }
  return current;
}

export async function recordKlingVideoSubmission(apiKey: string, outcome: "accepted" | "balance_rejected") {
  if (!apiKey || apiKey !== process.env.KLING_API_KEY?.trim()) return;
  await refresh(balanceKey(apiKey), outcome === "accepted" ? -Date.now() : Date.now());
}

export async function isKlingVideoBalanceUnavailable() {
  const apiKey = process.env.KLING_API_KEY?.trim();
  if (!apiKey) return false;
  const observed = await refresh(balanceKey(apiKey));
  return observed > 0 && Date.now() - observed < HOLD_MS;
}
