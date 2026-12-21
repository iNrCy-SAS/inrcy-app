import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getRedis } from "@/lib/aiUsageQuota";
import { SiteApiError, type SiteAccess } from "./access";
import type { SiteDomainSuggestion } from "./domainContracts";
import { operateSiteGenerationCredits } from "./siteGenerationJournalCredits";
import { siteGenerationJournalUuid } from "./siteGenerationJournalContracts";

// Keep only the validated suggestions, never the business brief or a registrar observation.
// The lease exceeds this route's 60s lifetime. Only its holder can stage or discard it.
const STAGE = `if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
redis.call("SET", KEYS[1], ARGV[2], "EX", 600)
return 1`;
const DISCARD = `if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) end
return 0`;

/** One general text quota unit per new batch. Use the same idempotent quota transaction
 * as Sites generation, independently of the paid iNrStudio edit wallet. */
export async function meteredDomainSuggestions(
  access: SiteAccess, revision: string, input: string,
  generate: () => Promise<SiteDomainSuggestion[]>,
  validate: (value: unknown) => SiteDomainSuggestion[],
) {
  const { accountId, actorId } = access;
  const digest = createHash("sha256").update(JSON.stringify([accountId, actorId, revision, input])).digest("hex");
  const key = "inrcy:sites:domain-ideas:v1:" + digest;
  const redis = getRedis();
  const id = randomUUID();
  const unavailable = () => new SiteApiError("SITE_AI_UNAVAILABLE", 503);
  const settle = async (journalId: string, suggestions: SiteDomainSuggestion[]) => {
    const receipt = await operateSiteGenerationCredits({ accountId, journalId, attempt: 1 }, "commit");
    if (receipt.state !== "committed") throw unavailable();
    return suggestions;
  };
  if (await redis.set(key, id, { nx: true, ex: 120 }) !== "OK") {
    const cached = await redis.get<{ id: string; suggestions: unknown } | string>(key);
    if (!cached || typeof cached === "string" || !siteGenerationJournalUuid(cached.id)) throw unavailable();
    // Both a lost delivery and a lost commit response replay the original receipt.
    return settle(cached.id, validate({ suggestions: cached.suggestions }));
  }
  const identity = { accountId, journalId: id, attempt: 1 };
  let staging = false;
  try {
    const receipt = await operateSiteGenerationCredits(identity, "reserve");
    if (receipt.state === "denied") throw new SiteApiError("SITE_AI_QUOTA_EXCEEDED", 429);
    if (receipt.state !== "reserved") throw unavailable();
    const suggestions = await generate();
    // A lost acknowledgement after staging must not roll back a concurrently settled result.
    staging = true;
    if (await redis.eval(STAGE, [key], [id, JSON.stringify({ id, suggestions })]) !== 1) throw unavailable();
    return settle(id, suggestions);
  } finally {
    if (!staging) {
      await operateSiteGenerationCredits(identity, "rollback").catch(() => undefined);
      await redis.eval(DISCARD, [key], [id]).catch(() => undefined);
    }
  }
}
