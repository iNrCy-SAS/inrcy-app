import { isTxSmtpAuthenticationFailure, isTxSmtpCircuitOpenError } from "@/lib/txSmtpCircuit";

type MailFailureContext = {
  operation: "trial_reminder" | "annual_renewal_reminder" | "admin_trial_followup";
  userId: string;
};

export function isRecipientDomainFailure(error: unknown) {
  const smtp = error as { code?: string; command?: string; responseCode?: number; response?: string } | null;
  if (smtp?.code !== "EENVELOPE" || smtp.command?.toUpperCase() !== "RCPT TO") return false;
  const reply = smtp.response?.trim() || "";
  return (smtp.responseCode === 450 && /^450[ -]4\.1\.2\b/.test(reply)) ||
    (smtp.responseCode === 550 && /^550[ -]5\.1\.2\b/.test(reply));
}

/** Deferred reminders remain pending; a known SMTP outage is not a new error per customer. */
export function createBillingMailFailureTracker(report: (error: unknown, context: MailFailureContext) => void) {
  let failures = 0;
  let deferred = 0;
  let smtpAuthBlocked = false;
  let authFailureReported = false;
  return {
    deferRecipient() {
      failures++;
      deferred++;
    },
    record(error: unknown, context: MailFailureContext) {
      failures++;
      if (isRecipientDomainFailure(error)) {
        report(new Error("billing_recipient_domain_unavailable"), context);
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
      return { mail_failures: failures, mail_deferred: deferred, smtp_auth_blocked: smtpAuthBlocked, degraded: failures > 0 };
    },
  };
}
