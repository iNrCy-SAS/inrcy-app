import { isTxSmtpAuthenticationFailure, isTxSmtpCircuitOpenError } from "@/lib/txSmtpCircuit";

type MailFailureContext = {
  operation: "trial_reminder" | "annual_renewal_reminder" | "admin_trial_followup";
  userId?: string;
};

export type RecipientDomainFailure = "temporary" | "permanent";

export function recipientDomainFailureKind(error: unknown): RecipientDomainFailure | null {
  const smtp = error as { code?: string; command?: string; responseCode?: number; response?: string } | null;
  if (smtp?.code !== "EENVELOPE" || smtp.command?.toUpperCase() !== "RCPT TO") return null;
  const reply = smtp.response?.trim() || "";
  if (smtp.responseCode === 450 && /^450[ -]4\.1\.2\b/.test(reply)) return "temporary";
  if (smtp.responseCode === 550 && /^550[ -]5\.1\.2\b/.test(reply)) return "permanent";
  return null;
}

export function isRecipientDomainFailure(error: unknown) {
  return recipientDomainFailureKind(error) !== null;
}

/** Deferred reminders remain pending; a known SMTP outage is not a new error per customer. */
export function createBillingMailFailureTracker(report: (error: unknown, context: MailFailureContext) => void) {
  let failures = 0;
  let deferred = 0;
  let repeatedRecipientFailures = 0;
  let smtpAuthBlocked = false;
  let authFailureReported = false;
  return {
    deferRecipient() {
      failures++;
      deferred++;
    },
    record(error: unknown, context: MailFailureContext, domainAlertAlreadyReported = false) {
      failures++;
      const domainFailure = recipientDomainFailureKind(error);
      if (domainFailure) {
        if (domainAlertAlreadyReported) {
          repeatedRecipientFailures++;
          return;
        }
        const code = domainFailure === "temporary" ? "SMTP_450_4_1_2" : "SMTP_550_5_1_2";
        report(Object.assign(new Error("billing_recipient_domain_unavailable"), { code }), { operation: context.operation });
        return;
      }
      if (isTxSmtpCircuitOpenError(error)) {
        deferred++;
        smtpAuthBlocked = true;
        return;
      }
      if (isTxSmtpAuthenticationFailure(error)) {
        smtpAuthBlocked = true;
        if (authFailureReported) return;
        authFailureReported = true;
      }
      report(error, context);
    },
    summary() {
      return {
        mail_failures: failures, mail_deferred: deferred, smtp_auth_blocked: smtpAuthBlocked, degraded: failures > 0,
        ...(repeatedRecipientFailures ? { mail_recipient_repeats: repeatedRecipientFailures } : {}),
      };
    },
  };
}
