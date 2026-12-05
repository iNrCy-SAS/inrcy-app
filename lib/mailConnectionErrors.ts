export type MailConnectionErrorCode =
  | "MAIL_INVALID_HOST"
  | "MAIL_BLOCKED_HOST"
  | "MAIL_INVALID_PORT"
  | "MAIL_DNS_FAILED"
  | "MAIL_DNS_TIMEOUT";

const messages: Record<MailConnectionErrorCode, string> = {
  MAIL_INVALID_HOST: "L’adresse du serveur de messagerie est invalide.",
  MAIL_BLOCKED_HOST: "Ce serveur de messagerie n’est pas autorisé : une adresse publique est nécessaire.",
  MAIL_INVALID_PORT: "Le numéro de port renseigné n’est pas valide.",
  MAIL_DNS_FAILED: "Impossible de résoudre l’adresse du serveur de messagerie. Vérifiez son nom.",
  MAIL_DNS_TIMEOUT: "Le serveur de noms de la messagerie n’a pas répondu dans le délai imparti.",
};

export class MailConnectionError extends Error {
  readonly code: MailConnectionErrorCode;

  constructor(code: MailConnectionErrorCode) {
    super(messages[code]);
    this.name = "MailConnectionError";
    this.code = code;
  }
}

/** Only return fixed messages: server responses can contain private information. */
export function mailConnectionSecurityMessage(error: unknown): string | null {
  const record = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = typeof record.code === "string" ? record.code : "";
  if (Object.hasOwn(messages, code)) return messages[code as MailConnectionErrorCode];
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/i.test(code)
    || /certificate|self.signed|hostname.*(?:match|altnames)/i.test(message)) {
    return "Le certificat TLS du serveur de messagerie est invalide ou non reconnu. Vérifiez les paramètres auprès de votre fournisseur de messagerie.";
  }
  if (code === "TLS_NOT_AVAILABLE" || code === "ETLS" || record.tlsFailed === true
    || /STARTTLS|TLS.*(?:required|not available|not supported)/i.test(message)) {
    return "Le serveur de messagerie doit accepter une connexion TLS ou STARTTLS sécurisée avant l’authentification.";
  }
  return null;
}

export function translateMailConnectionError(error: unknown, fallback: string): string {
  const securityMessage = mailConnectionSecurityMessage(error);
  if (securityMessage) return securityMessage;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (/authentication failed|invalid login|535 5\.7|username and password not accepted|login failed/i.test(message)) {
    return "Identifiant ou mot de passe incorrect pour ce serveur mail.";
  }
  if (/econnrefused|enotfound|getaddrinfo|server is unreachable|connection timeout|timed out|CONNECT_TIMEOUT|GREETING_TIMEOUT/i.test(message)) {
    return "Impossible de joindre le serveur mail. Vérifiez l’adresse du serveur et le port.";
  }
  return fallback;
}
