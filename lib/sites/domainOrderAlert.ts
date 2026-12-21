import "server-only";
import { createHash } from "node:crypto";
import { optionalEnv } from "@/lib/env";
import { sendMonitoringMailWithResult } from "@/lib/txMailer";
import { normalizeSiteDomain } from "./domainName";

export type DomainOrderAlertInput = {
  id: string;
  domain: string;
  providerOrderId: number | null;
  amountCents: number;
  status: string;
};

const manager = "https://www.ovh.com/manager/";
const defaultDestination = "contact@admin-inrcy.com";
const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: string) => value.replace(/[&<>"']/gu, character => entities[character]!);
const mailbox = (value: string) => value.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/iu.test(value);
const acceptedMailbox = (value: unknown, expected: string) => Array.isArray(value) && value.some(recipient => {
  const address = typeof recipient === "string" ? recipient : recipient && typeof recipient === "object" && "address" in recipient ? recipient.address : null;
  return typeof address === "string" && address.trim().toLowerCase() === expected.toLowerCase();
});

export async function sendDomainOrderAlert(input: DomainOrderAlertInput): Promise<boolean> {
  return sendDomainOrder(input, "alert");
}

/** A late observation of registration is still the same order notification.
 * Keep the body and transport identifiers identical when the order progresses. */
export async function sendDomainOrderNotification(input: DomainOrderAlertInput): Promise<boolean> {
  return sendDomainOrder(input, "notification");
}

function alertCopy(input: DomainOrderAlertInput) {
  const status = input.status.toLowerCase().replace(/[ -]/gu, "_");
  const uncertain = ["unknown", "needs_attention", "checkout_requested", "unconfirmed"].includes(status);
  const unpaid = ["notpaid", "not_paid", "unpaid", "payment_pending", "pending_payment", "awaiting_payment"].includes(status);
  const title = uncertain ? "État de la commande OVH non confirmé" : unpaid ? "Paiement OVH en attente de vérification" : "Commande OVH en attente de vérification";
  const explanation = uncertain
    ? "Le résultat de la commande n’a pas pu être confirmé. Elle peut déjà exister chez OVH. Vérifiez son état et son paiement avant toute reprise."
    : unpaid
      ? "Le dernier état observé indique un paiement en attente. Vérifiez le bon de commande existant dans OVH et validez son paiement uniquement s’il reste réellement dû."
      : "La commande n’est pas encore confirmée comme livrée. Vérifiez son état et son paiement dans OVH avant de poursuivre.";
  const detail = input.providerOrderId === null
    ? "Le numéro OVH n’est pas confirmé. Recherchez la commande existante par domaine et référence iNrCy. L’absence de numéro ne prouve pas qu’aucune commande n’a été créée."
    : `Ouvrez la commande OVH ${input.providerOrderId} et rapprochez le domaine et le montant avant d’intervenir.`;
  const caution = "Ne recréez pas la commande et ne payez pas deux fois. Si OVH confirme un paiement ou une livraison déjà effectué, vérifiez l’état enregistré dans iNrCy avant toute nouvelle action.";
  return { title, explanation, detail, caution, action: "Vérifier la commande dans OVH" };
}

/** Durable claiming/deduplication belongs to the caller. A deterministic
 * Message-ID helps SMTP retries but cannot guarantee exactly-once delivery. */
async function sendDomainOrder(input: DomainOrderAlertInput, kind: "alert" | "notification"): Promise<boolean> {
  try {
    if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,127}$/iu.test(input.id)
      || typeof input.status !== "string" || !/^[a-z0-9][a-z0-9_ -]{0,63}$/iu.test(input.status)
      || typeof input.domain !== "string" || /[\p{C}\u2028\u2029]/u.test(input.domain)
      || !Number.isSafeInteger(input.amountCents) || input.amountCents < 0
      || input.providerOrderId !== null && (!Number.isSafeInteger(input.providerOrderId) || input.providerOrderId <= 0)) return false;
    const notification = kind === "notification";
    if (notification && (input.providerOrderId === null || !["ordered", "registered"].includes(input.status))) return false;
    const domain = normalizeSiteDomain(input.domain)?.asciiDomain;
    if (!domain) return false;
    // Neither registrant data nor the subscription mailbox can route this mail.
    const configured = optionalEnv("INRCY_DOMAIN_ORDER_ALERT_EMAIL");
    const destination = configured.trim() || defaultDestination;
    if (/[\p{C}\u2028\u2029]/u.test(configured) || !mailbox(destination)) return false;
    const { title, explanation, detail, caution, action } = notification ? {
      title: "Commande de domaine transmise à OVH",
      explanation: "OVH a attribué un numéro à la commande de domaine transmise depuis iNrCy.",
      detail: "Le paiement, l’enregistrement du domaine et la mise en ligne du site font l’objet de vérifications distinctes.",
      caution: "Cet avis confirme uniquement la transmission de la commande.",
      action: "Consulter la commande dans OVH",
    } : alertCopy(input);
    const rows: Array<[string, string]> = [
      ["Domaine", domain], ["Référence iNrCy", input.id],
      ["Commande OVH", input.providerOrderId === null ? "Numéro non confirmé" : String(input.providerOrderId)],
      ["Montant du devis TTC", new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(input.amountCents / 100)],
    ];
    if (!notification) rows.push(["Dernier état observé", input.status]);
    const key = `inrcy-domain-order-${kind}-v1-` + createHash("sha256").update(input.id).digest("hex");
    const delivery = await sendMonitoringMailWithResult({
      to: destination,
      subject: `iNrCy — ${title} — ${domain}`,
      text: [title, explanation, ...rows.map(([label, value]) => `${label} : ${value}`), detail, caution, action, manager].join("\n\n"),
      html: `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.55;color:#17233a"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(explanation)}</p><table style="border-collapse:collapse">${rows.map(([label, value]) => `<tr><th style="padding:6px 16px 6px 0;text-align:left;vertical-align:top">${escapeHtml(label)}</th><td style="padding:6px 0">${escapeHtml(value)}</td></tr>`).join("")}</table><p>${escapeHtml(detail)}</p><p><strong>${escapeHtml(caution)}</strong></p><p><a href="${manager}" style="display:inline-block;background:#294a83;color:#fff;text-decoration:none;padding:11px 16px;border-radius:7px">${escapeHtml(action)}</a></p></div>`,
      messageId: `<${key}@inrcy.com>`,
      idempotencyKey: key,
    });
    return acceptedMailbox(delivery?.accepted, destination) && !acceptedMailbox(delivery?.rejected, destination);
  } catch {
    // No failure details are logged here because SMTP errors can contain secrets.
    // false includes an unknown delivery result; the durable caller must retain it.
    return false;
  }
}
