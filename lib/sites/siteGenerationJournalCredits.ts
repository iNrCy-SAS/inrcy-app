import "server-only";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { AI_QUOTA_PERIODS, getAiQuotaLimits, getRedis, quotaKeys } from "@/lib/aiUsageQuota";
import type { supabaseAdmin } from "@/lib/supabaseAdmin";
import { shouldBypassUpstashInCurrentEnv } from "@/lib/upstashMode";
import { isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";
import { SITE_GENERATION_CREDIT_LUA, SITE_GENERATION_CREDIT_RECEIPT_SECONDS } from "./siteGenerationJournalCreditLua";
import { siteGenerationJournalUuid } from "./siteGenerationJournalContracts";
import { SiteApiError } from "./access";
export type SiteGenerationCreditIdentity = { journalId: string; accountId: string; attempt: number };
export type SiteGenerationCreditState = "not_required" | "reserved" | "committed" | "rolled_back" | "refunded" | "denied" | "unknown";
export type SiteGenerationCreditReceipt = { version: 1; reference: string; state: SiteGenerationCreditState; credits: 1; reason: string; proofHash: string; observedAt: string };
export type SiteGenerationCreditCommand = "reserve" | "observe" | "commit" | "rollback" | "refund";
type RedisExecutor = { eval(script: string, keys: string[], arguments_: (number | string)[]): Promise<unknown> };
const states = new Set(["not_required", "reserved", "committed", "rolled_back", "refunded", "denied", "unknown"]);
export function siteGenerationCreditReference(identity: SiteGenerationCreditIdentity): string {
  if (!siteGenerationJournalUuid(identity.journalId) || !siteGenerationJournalUuid(identity.accountId) || !Number.isSafeInteger(identity.attempt) || identity.attempt < 1) throw Error("SITE_GENERATION_JOURNAL_INVALID_REQUEST");
  return `site-generation:${identity.journalId.toLowerCase()}:${identity.attempt}`;
}
function receiptProof(raw: Record<string, unknown>, reference: string): SiteGenerationCreditReceipt {
  if (raw.version !== 1 || raw.reference !== reference || raw.credits !== 1 || !states.has(String(raw.state)) || typeof raw.reason !== "string" || !/^[a-z_]{1,60}$/u.test(raw.reason)) throw Error("SITE_GENERATION_JOURNAL_CREDIT_INVALID_RESPONSE");
  const canonical = JSON.stringify(Object.fromEntries(Object.entries(raw).sort(([a],[b]) => a.localeCompare(b))));
  return { version: 1, reference, state: raw.state as SiteGenerationCreditState, credits: 1, reason: raw.reason, proofHash: createHash("sha256").update(canonical).digest("hex"), observedAt: new Date().toISOString() };
}
/** Injectable keys/arguments are for the isolated QA runner only. Product calls construct fixed account keys below. */
export async function executeSiteGenerationCreditLua(redis: RedisExecutor, keys: string[], args: (number | string)[], reference: string): Promise<SiteGenerationCreditReceipt> {
  if (keys.length !== 10 || new Set(keys).size !== 10 || args.length !== 10 || args[0] !== 1 || args[7] !== reference) throw Error("SITE_GENERATION_JOURNAL_CREDIT_INVALID_REQUEST");
  const result = await redis.eval(SITE_GENERATION_CREDIT_LUA, keys, args), parsed = typeof result === "string" ? JSON.parse(result) : result;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Error("SITE_GENERATION_JOURNAL_CREDIT_INVALID_RESPONSE");
  return receiptProof(parsed as Record<string, unknown>, reference);
}
export async function operateSiteGenerationCredits(identity: SiteGenerationCreditIdentity, command: SiteGenerationCreditCommand): Promise<SiteGenerationCreditReceipt> {
  const reference = siteGenerationCreditReference(identity), keys = quotaKeys(identity.accountId, reference), limits = getAiQuotaLimits();
  return executeSiteGenerationCreditLua(getRedis() as unknown as RedisExecutor, [...keys.used, ...keys.reserved, keys.marker, `inrcy_aiq:v2:site-generation-receipt:${identity.accountId}:${identity.journalId}:${identity.attempt}`, ...keys.epochs],
    [1, 15 * 60, limits.week, limits.month, AI_QUOTA_PERIODS.week, AI_QUOTA_PERIODS.month, SITE_GENERATION_CREDIT_RECEIPT_SECONDS, reference, command, 3600], reference);
}
export async function reserveSiteGenerationCredits(identity: SiteGenerationCreditIdentity, supabase: Pick<typeof supabaseAdmin,"rpc">, actorId: string, beforeWallet: () => void): Promise<{ receipt: SiteGenerationCreditReceipt; errorResponse: Response | null }> {
  const reference = siteGenerationCreditReference(identity);
  const {data:included,error} = await supabase.rpc("inrcy_site_workspace_generation_included",{
    p_account_id:identity.accountId,p_actor_id:actorId,p_journal_id:identity.journalId,p_attempt:identity.attempt,
  }).abortSignal(AbortSignal.timeout(10000));
  if (error || typeof included !== "boolean") throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
  if (included) {
    const raw = {version:1,reference,credits:1,state:"not_required",reason:"site_plan_allowance"};
    return {receipt:receiptProof(raw,reference),errorResponse:null};
  }
  if (await isSiteAdminPilotIdentityAllowed(identity.accountId,actorId) || shouldBypassUpstashInCurrentEnv() && process.env.NODE_ENV !== "production") {
    const raw = { version: 1, reference, credits: 1, state: "not_required", reason: "server_quota_exemption" };
    return { receipt: receiptProof(raw, reference), errorResponse: null };
  }
  const unavailable = () => NextResponse.json({ ok: false, code: "SITE_AI_UNAVAILABLE", error: "La protection du quota IA est indisponible." }, { status: 503, headers: { "Retry-After": "5" } });
  if (shouldBypassUpstashInCurrentEnv()) return { receipt: receiptProof({ version: 1, reference, credits: 1, state: "unknown", reason: "quota_unavailable" }, reference), errorResponse: unavailable() };
  try {
    beforeWallet();
    const receipt = await operateSiteGenerationCredits(identity, "reserve");
    return { receipt, errorResponse: receipt.state === "reserved" || receipt.state === "not_required" ? null : receipt.state === "denied"
      ? NextResponse.json({ ok: false, code: "SITE_AI_QUOTA_EXCEEDED", error: "Le quota IA de ce compte est atteint." }, { status: 429 }) : unavailable() };
  } catch { return { receipt: receiptProof({ version: 1, reference, credits: 1, state: "unknown", reason: "quota_unavailable" }, reference), errorResponse: unavailable() }; }
}
