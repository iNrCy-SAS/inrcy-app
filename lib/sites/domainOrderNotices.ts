import "server-only";
import { randomUUID } from "node:crypto";
import { sendDomainOrderNotification } from "./domainOrderAlert";
import { registrationObject, registrationUuid } from "./domainRegistrationContracts";
import { siteAdminDatabase } from "./siteAdminDatabase";

/** Internal receipts use a dedicated lease. This worker cannot buy, renew or invoice a domain. */
export async function runDomainOrderNotices(signal: AbortSignal) {
  const claim = randomUUID();
  const timeout = () => AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  const { data, error } = await siteAdminDatabase.rpc("site_domain_order_notice_claim", {
    p_claim: claim,
  }).abortSignal(timeout());
  if (error || !Array.isArray(data) || data.length > 4) throw Error("SITE_ORDER_NOTICES_UNAVAILABLE");

  const seen = new Set<string>();
  const attempts = await Promise.allSettled(data.map(async (row: unknown) => {
    signal.throwIfAborted();
    if (!registrationObject(row) || !registrationUuid(row.id) || seen.has(row.id)
      || typeof row.domain !== "string" || (row.phase !== "registered" && row.phase !== "ordered")
      || !Number.isSafeInteger(row.provider_order_id) || Number(row.provider_order_id) <= 0
      || !Number.isSafeInteger(row.amount_cents) || Number(row.amount_cents) <= 0) return false;
    seen.add(row.id);
    const accepted = await sendDomainOrderNotification({
      id: row.id, domain: row.domain, providerOrderId: Number(row.provider_order_id),
      amountCents: Number(row.amount_cents), status: row.phase,
    });
    if (!accepted) return false;
    const ack = await siteAdminDatabase.rpc("site_domain_order_notice_sent", {
      p_id: row.id, p_claim: claim,
    }).abortSignal(timeout());
    return !ack.error && ack.data === true;
  }));
  const sent = attempts.filter(attempt => attempt.status === "fulfilled" && attempt.value).length;
  return { sent, pending: attempts.length - sent };
}
