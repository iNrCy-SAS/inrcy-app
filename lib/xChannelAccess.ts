import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { hasPremiumSocialAccess } from "@/lib/premiumSocialAccess";

// 14 December 2026, 16:46:16 in Paris. Applies to every existing professional,
// even on trial and even without an X token. Only the server can create or
// update owner memberships. New establishments do not inherit an older one.
const X_PREMIUM_FROM = "2026-12-14T15:46:16.000Z";

export async function hasLegacyXChannelAccess(accountId: string): Promise<boolean> {
  if (!accountId) return false;
  try {
    const { data, error } = await supabaseAdmin.from("inrcy_account_members")
      .select("account_id,auth_user_id,created_at")
      .eq("account_id", accountId).eq("role", "owner")
      .lt("created_at", X_PREMIUM_FROM)
      .abortSignal(AbortSignal.timeout(6000)).maybeSingle();
    return !error && data?.account_id === accountId && !!data.auth_user_id &&
      Date.parse(data.created_at) < Date.parse(X_PREMIUM_FROM);
  } catch {
    return false;
  }
}

/** Additional channel gate only. Normal dashboard, billing and account
 * restrictions still apply, including on background dispatch. */
export async function hasXChannelAccess(accountId: string, actorAuthUserId?: string): Promise<boolean> {
  if (!accountId) return false;
  return await hasLegacyXChannelAccess(accountId) || await hasPremiumSocialAccess(accountId, [], actorAuthUserId);
}
