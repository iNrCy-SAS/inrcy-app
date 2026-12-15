import "server-only";
import { readSiteAdminPilotConfig } from "./adminPilotAccess";
import { requireSiteCreationRecoveryAccess } from "./creationAccess";
import { readStaticHosts } from "./siteStaticHost";
import { siteAdminDatabase } from "./siteAdminDatabase";
import { recoverStaticSitePublication } from "./siteStaticPublishing";
import { recoverStaticDomain } from "./siteStaticDomains";
import { runIncludedDomainRegistrationRecovery, runProfessionalDomainRegistrationRecovery } from "./domainRegistrationService";
import { siteProfessionalPublicationEnabled } from "./siteProfessionalPublicationPolicy";
import { recoverProfessionalStaticPublications } from "./siteProfessionalPublicationCron";
import { siteProfessionalDomainsEnabled, siteProfessionalRegistrationEnabled } from "./siteProfessionalDomains";
import { staticSiteUuid } from "./siteStaticContracts";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";

/** Continues accepted snapshots and explicitly approved orders only. No generation or pool preparation. */
async function recoverPilot(requestSignal: AbortSignal) {
  const identity = readSiteAdminPilotConfig();
  if (!identity || !readStaticHosts().length) return { status: "disabled" as const };
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(105000)]);
  await requireSiteCreationRecoveryAccess(identity.accountId, identity.actorId, { signal, infrastructureOnly: true });
  const pending = await siteAdminDatabase.from("site_static_publications").select("id")
    .eq("account_id", identity.accountId).eq("actor_id", identity.actorId).in("status", ["pending", "needs_attention"])
    .order("updated_at", { ascending: true }).limit(2).abortSignal(signal);
  if (pending.error) throw Error("SITE_STATIC_UNAVAILABLE");
  const publications = await Promise.allSettled((pending.data ?? []).map(row => recoverStaticSitePublication(identity.accountId, identity.actorId, row.id, signal)));
  let registrations: Awaited<ReturnType<typeof runIncludedDomainRegistrationRecovery>>;
  try { registrations = await runIncludedDomainRegistrationRecovery(identity.accountId, identity.actorId, signal); }
  catch {
    signal.throwIfAborted();
    await requireSiteCreationRecoveryAccess(identity.accountId, identity.actorId, { signal, infrastructureOnly: true });
    registrations = { status: "retry_pending", orders: [] };
  }
  signal.throwIfAborted();
  await requireSiteCreationRecoveryAccess(identity.accountId, identity.actorId, { signal, infrastructureOnly: true });
  const domains = await siteAdminDatabase.from("site_static_domain_launches").select("id")
    .eq("account_id", identity.accountId).eq("actor_id", identity.actorId).not("phase", "in", "(live,cancelled)")
    .order("updated_at", { ascending: true }).limit(2).abortSignal(signal);
  if (domains.error) throw Error("SITE_DOMAIN_UNAVAILABLE");
  const launches = await Promise.allSettled((domains.data ?? []).map(row => recoverStaticDomain(identity.accountId, identity.actorId, row.id, signal)));
  return { status: "processed" as const, publications: publications.length, domains: launches.length, registrations: registrations.orders.length,
    retryPending: [...publications, ...launches].filter(result => result.status === "rejected").length
      + (registrations.status === "retry_pending" ? 1 : registrations.orders.filter(order => order.status !== "registered").length) };
}

async function recoverProfessionalLaunches(signal: AbortSignal, registration: boolean) {
  const candidates = await siteAdminDatabase.rpc("site_domain_professional_launch_pending", { p_registration: registration }).abortSignal(signal);
  if (candidates.error || !Array.isArray(candidates.data) || candidates.data.length > 2
    || new Set(candidates.data.map(row => row?.id)).size !== candidates.data.length) throw Error("SITE_DOMAIN_UNAVAILABLE");
  const results = await Promise.allSettled(candidates.data.map(async row => {
    signal.throwIfAborted();
    if (!row || !staticSiteUuid(row.id) || !staticSiteUuid(row.account_id) || isSiteAdminPilotAccount(row.account_id)
      || !staticSiteUuid(row.actor_id)) throw Error("SITE_DOMAIN_CONFLICT");
    // The RPC only rotates work. The coordinator rechecks the owner, the
    // subscription and fresh proof of control before changing any routing.
    const launch = await recoverStaticDomain(row.account_id, row.actor_id, row.id, signal);
    return launch.live;
  }));
  signal.throwIfAborted();
  return { domains: results.length, retryPending: results.filter(result => result.status === "rejected" || !result.value).length };
}

async function recoverProfessionalDomains(parentSignal: AbortSignal) {
  if (!siteProfessionalDomainsEnabled() || !readStaticHosts().length) return { domains: 0, registrations: 0, retryPending: 0 };
  parentSignal.throwIfAborted();
  // Orders and DNS are independent. An order still awaiting confirmation cannot
  // enter the launch queue. Keep DNS attempts shorter than the one-minute lease.
  const registration = siteProfessionalRegistrationEnabled();
  const [launches, orders] = await Promise.allSettled([
    recoverProfessionalLaunches(AbortSignal.any([parentSignal, AbortSignal.timeout(55000)]), registration),
    registration ? runProfessionalDomainRegistrationRecovery(AbortSignal.any([parentSignal, AbortSignal.timeout(105000)]))
      : Promise.resolve({ orders: 0, retryPending: 0 }),
  ]);
  parentSignal.throwIfAborted();
  if (launches.status === "rejected") throw Error("SITE_DOMAIN_UNAVAILABLE");
  return { domains: launches.value.domains, registrations: orders.status === "fulfilled" ? orders.value.orders : 0,
    retryPending: launches.value.retryPending + (orders.status === "fulfilled" ? orders.value.retryPending : 1) };
}

export async function runStaticSiteCron(requestSignal: AbortSignal) {
  if (!siteProfessionalPublicationEnabled()) return recoverPilot(requestSignal);
  const [pilot, professional, domains] = await Promise.allSettled([recoverPilot(requestSignal),
    recoverProfessionalStaticPublications(requestSignal), recoverProfessionalDomains(requestSignal)]);
  if (pilot.status === "rejected" || professional.status === "rejected" || domains.status === "rejected") throw Error("SITE_STATIC_RETRY_PENDING");
  return { status: "processed" as const, publications: (pilot.value.publications ?? 0) + professional.value.publications,
    domains: (pilot.value.domains ?? 0) + domains.value.domains, registrations: (pilot.value.registrations ?? 0) + domains.value.registrations,
    retryPending: (pilot.value.retryPending ?? 0) + professional.value.retryPending + domains.value.retryPending };
}
