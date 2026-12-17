import 'server-only';

import { canUseInrAgentAdminOptions, type InrAgentAdminRoleClient } from '@/lib/inrAgentAdminOptionsServer';
import { inrAgentMaximumPublicationsPerDay, inrAgentPublishUsesRestrictedOptions, isInrAgentPublicationSettingAllowed, type InrAgentPublicationOptionSettings } from '@/lib/inrAgentAdminPublishPolicy';
import { normalizeInrAgentPublicationsPerDay } from '@/lib/inrAgentSettings';

type Identity = { accountId: string; actorAuthUserId?: string | null; isCron?: boolean };
export type InrAgentPublicationOptionClient = InrAgentAdminRoleClient & {
  rpc(name: 'inrcy_inr_agent_publication_plan_rights' | 'inrcy_inr_agent_daily_option_rights', args: { p_user_id: string } | { p_account_id: string }): PromiseLike<{
    data: unknown; error: unknown;
  }>;
};

/** The caller authenticates membership or the cron. Billing belongs to the active account. */
export async function resolveInrAgentPublicationOptionAccess(client: InrAgentPublicationOptionClient, identity: Identity) {
  const denied = { highFrequency: false, automaticPublish: false, maxPublicationsPerDay: 1 as const };
  if (!identity.accountId || (identity.isCron !== true && !identity.actorAuthUserId)) return { ...denied, adminOverride: false };
  const [adminOverride, plan] = await Promise.all([
    canUseInrAgentAdminOptions(client, identity),
    client.rpc('inrcy_inr_agent_publication_plan_rights', { p_user_id: identity.accountId }),
  ]);
  const row = Array.isArray(plan.data) ? plan.data[0] : null;
  let threeDaily = false;
  if (!plan.error && row?.can_use_high_frequency === true) {
    try {
      const entitlement = await client.rpc('inrcy_inr_agent_daily_option_rights', { p_account_id: identity.accountId });
      threeDaily = !entitlement.error && Array.isArray(entitlement.data) && entitlement.data[0]?.can_use_three_daily === true;
    } catch { /* An unavailable or undeployed paid entitlement never grants a third publication. */ }
  }
  if (adminOverride) return { highFrequency: true, automaticPublish: true, maxPublicationsPerDay: threeDaily ? 3 as const : 2 as const, adminOverride };
  if (plan.error || typeof row?.can_use_high_frequency !== 'boolean' || typeof row?.can_publish_without_validation !== 'boolean') {
    throw new Error('Les droits de publication du compte sont temporairement indisponibles.');
  }
  return { highFrequency: row.can_use_high_frequency === true, automaticPublish: row.can_publish_without_validation === true,
    maxPublicationsPerDay: threeDaily ? 3 as const : row.can_use_high_frequency === true ? 2 as const : 1 as const, adminOverride };
}

export async function canUseInrAgentPublicationSettings(client: InrAgentPublicationOptionClient, identity: Identity, automation: InrAgentPublicationOptionSettings) {
  if (!inrAgentPublishUsesRestrictedOptions(automation)) return true;
  return isInrAgentPublicationSettingAllowed(automation, await resolveInrAgentPublicationOptionAccess(client, identity));
}

export type InrAgentEditorialQuotaClient = InrAgentPublicationOptionClient & {
  from(table: 'inr_agent_automation_settings'): {
    select(columns: 'metadata'): {
      eq(column: 'user_id', value: string): {
        eq(column: 'automation_key', value: 'publish'): {
          maybeSingle(): PromiseLike<{ data: { metadata?: unknown } | null; error: unknown }>;
        };
      };
    };
  };
};

/** Read the stored cadence and current account rights again at the quota boundary. */
export async function resolveInrAgentEditorialQuotaPublicationsPerDay(client: InrAgentEditorialQuotaClient, identity: Identity): Promise<1 | 2 | 3> {
  try {
    if (!identity.accountId || (identity.isCron !== true && !identity.actorAuthUserId)) return 1;
    const stored = await client.from('inr_agent_automation_settings').select('metadata')
      .eq('user_id', identity.accountId).eq('automation_key', 'publish').maybeSingle();
    if (stored.error) return 1;
    const metadata = stored.data?.metadata;
    const count = normalizeInrAgentPublicationsPerDay(metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>).publicationsPerDay : undefined);
    if (count === 1) return 1;
    const access = await resolveInrAgentPublicationOptionAccess(client, identity);
    return Math.min(count, inrAgentMaximumPublicationsPerDay(access)) as 1 | 2 | 3;
  } catch { return 1; }
}
