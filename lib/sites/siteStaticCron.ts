import "server-only";
import { readSiteAdminPilotConfig } from "./adminPilotAccess";
import { requireSiteCreationRecoveryAccess } from "./creationAccess";
import { readStaticHosts } from "./siteStaticHost";
import { siteAdminDatabase } from "./siteAdminDatabase";
import { recoverStaticSitePublication } from "./siteStaticPublishing";
import { recoverStaticDomain } from "./siteStaticDomains";
import { runIncludedDomainRegistrationRecovery } from "./domainRegistrationService";
import { siteProfessionalPublicationEnabled } from "./siteProfessionalPublicationPolicy";
import { recoverProfessionalStaticPublications } from "./siteProfessionalPublicationCron";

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

export async function runStaticSiteCron(requestSignal: AbortSignal) {
  if (!siteProfessionalPublicationEnabled()) return recoverPilot(requestSignal);
  const [pilot, professional] = await Promise.allSettled([recoverPilot(requestSignal), recoverProfessionalStaticPublications(requestSignal)]);
  if (pilot.status === "rejected" || professional.status === "rejected") throw Error("SITE_STATIC_RETRY_PENDING");
  return { status: "processed" as const, publications: (pilot.value.publications ?? 0) + professional.value.publications,
    domains: pilot.value.domains ?? 0, registrations: pilot.value.registrations ?? 0,
    retryPending: (pilot.value.retryPending ?? 0) + professional.value.retryPending };
}
