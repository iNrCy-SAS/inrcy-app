import "server-only";

import { getCurrentInrcyAccountScope } from "@/lib/multicompte/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SITE_ADMIN_PILOT_ACCOUNT_ID } from "./siteAdminPilotPrincipal";

// Only this explicitly approved principal account may opt into the new Sites pilot.
// Existing administrator roles and every other product remain unchanged.
const APPROVED_ACTOR_ID = "636340f6-2017-4b1c-b698-49b3e1c7c482";
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
export type SiteAdminPilotIdentity = { actorId: string; accountId: string };

export function readSiteAdminPilotConfig(environment: NodeJS.ProcessEnv = process.env): SiteAdminPilotIdentity | null {
  if (environment.INRCY_SITE_ADMIN_PILOT_ENABLED !== "true") return null;
  const actorId = environment.INRCY_SITE_ADMIN_PILOT_ACTOR_ID;
  const accountId = environment.INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID;
  if (!actorId || !accountId || !UUID.test(actorId) || !UUID.test(accountId)
    || actorId !== APPROVED_ACTOR_ID || accountId !== SITE_ADMIN_PILOT_ACCOUNT_ID) return null;
  return { actorId, accountId };
}

export function isSiteAdminPilotConfigured(): boolean {
  return readSiteAdminPilotConfig() !== null;
}

/** Fresh authoritative checks, also usable by a deferred job with persisted IDs.
 * No user metadata, client flag, administrator role alone or hard-admin fallback
 * grants this pilot. A missing/error/ambiguous record is a denial. */
export async function isSiteAdminPilotIdentityAllowed(accountId: string, actorId: string, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  const configured = readSiteAdminPilotConfig();
  if (!configured || actorId !== configured.actorId || accountId !== configured.accountId) return false;
  try {
    const [profile, membership] = await Promise.all([
      supabaseAdmin.from("profiles").select("user_id,role").eq("user_id", actorId)
        .abortSignal(signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000)).maybeSingle(),
      supabaseAdmin.from("inrcy_account_members").select("account_id,auth_user_id,role,is_default")
        .eq("account_id", accountId).eq("auth_user_id", actorId).limit(2)
        .abortSignal(signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000)),
    ]);
    signal?.throwIfAborted();
    if (profile.error || membership.error || profile.data?.user_id !== actorId || profile.data.role !== "admin"
      || !Array.isArray(membership.data) || membership.data.length !== 1) return false;
    const owner = membership.data[0];
    return owner.account_id === accountId && owner.auth_user_id === actorId
      && owner.role === "owner" && owner.is_default === true;
  } catch { signal?.throwIfAborted(); return false; }
}

/** Server page gate. Account selection/membership comes from the authenticated
 * server scope; an account header or URL is never the identity source. */
export async function readCurrentSiteAdminPilotIdentity(): Promise<SiteAdminPilotIdentity | null> {
  if (!isSiteAdminPilotConfigured()) return null;
  try {
    const current = await getCurrentInrcyAccountScope();
    if (!current) return null;
    const actorId = current.user.id, accountId = current.scope.activeAccount.id;
    return await isSiteAdminPilotIdentityAllowed(accountId, actorId) ? { actorId, accountId } : null;
  } catch { return null; }
}

/** Safe server projection for the existing dashboard navigation. */
export async function canUsePilot(): Promise<boolean> {
  return await readCurrentSiteAdminPilotIdentity() !== null;
}
