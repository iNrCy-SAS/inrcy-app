import "server-only";
import { isInrAgentAdminAccount, type InrAgentAdminRoleClient } from "@/lib/inrAgentAdminOptionsServer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getApprovedAccountSubscription } from "@/lib/accountBillingSubscriptionServer";
import { normalizeBoosterAiLanguage } from "@/lib/boosterCtaPreferences";
import { isActivePremiumContract } from "./premiumSocialPolicy.ts";
import { isChannelReleased } from "./socialChannelRelease.ts";

/** Freeze the content language for provider metadata, including deferred retries. */
export async function premiumPublicationLanguage(accountId: string, saved?: unknown) {
  if (typeof saved === "string" && saved.trim()) return normalizeBoosterAiLanguage(saved);
  const { data, error } = await supabaseAdmin.from("business_profiles").select("ai_language")
    .eq("user_id", accountId).abortSignal(AbortSignal.timeout(4000)).maybeSingle();
  if (error) return undefined;
  return normalizeBoosterAiLanguage(data?.ai_language);
}

/** Scope the exception to the trusted owner of this establishment. No client flags. */
export function hasSnapchatAccess(accountId: string, actorAuthUserId?: string): Promise<boolean> {
  return hasPremiumSocialAccess(accountId, ["snapchat"], actorAuthUserId);
}

/** Evaluate the authorised establishment on every use, including scheduled jobs.
 * An admin's personal account is entitled independently of its commercial plan.
 * A second establishment, UI edition or account membership role cannot inherit this.
 * Interactive callers with a known actor pass the authenticated ID, never a request field. */
export async function hasPremiumSocialAccess(
  accountId: string,
  channels: readonly unknown[] = [],
  actorAuthUserId?: string,
): Promise<boolean> {
  if (!accountId || !Array.isArray(channels) || !channels.every(channel => isChannelReleased(channel, true))) return false;
  return checkAccountPremium(accountId, { channels, actorAuthUserId });
}

/** Paid features such as licensed music never inherit social or admin exceptions. */
export function hasActivePremiumSubscription(accountId: string): Promise<boolean> {
  return checkAccountPremium(accountId);
}

async function checkAccountPremium(
  accountId: string,
  social?: { channels: readonly unknown[]; actorAuthUserId?: string },
): Promise<boolean> {
  if (!accountId) return false;
  try {
    const { data: owner, error } = await supabaseAdmin.from("inrcy_account_members")
      .select("auth_user_id,account_id,is_default").eq("account_id", accountId).eq("role", "owner")
      .abortSignal(AbortSignal.timeout(6000)).maybeSingle();
    if (error || !owner?.auth_user_id || owner.account_id !== accountId) return false;
    if (social) {
      const { channels, actorAuthUserId } = social;
      // An empty list still checks the Premium plan (also used for X). Mixed selections keep their own restrictions.
      if (channels.length > 0 && channels.every(channel => channel === "bluesky")) return true;
      const primaryOwner = owner.is_default === true && owner.auth_user_id === accountId;
      if (primaryOwner && (actorAuthUserId === undefined || actorAuthUserId === accountId)
          && await isInrAgentAdminAccount(supabaseAdmin as unknown as InrAgentAdminRoleClient, accountId)) return true;

      // Until the public rollout, only the verified primary admin above may use Snap.
      if (!channels.every(channel => isChannelReleased(channel))) return false;
    }
    const subscription = await getApprovedAccountSubscription(accountId, owner.auth_user_id);
    if (subscription) return isActivePremiumContract(subscription);
    if (owner.is_default !== true) return false;
    const legacy = await supabaseAdmin.from("subscriptions").select("user_id,plan,status,start_date,end_date")
      .eq("user_id", owner.auth_user_id).abortSignal(AbortSignal.timeout(6000)).maybeSingle();
    return !legacy.error && legacy.data?.user_id === owner.auth_user_id && isActivePremiumContract(legacy.data);
  } catch {
    return false;
  }
}
