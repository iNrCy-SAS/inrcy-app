import "server-only";
import { decryptToken, encryptToken } from "@/lib/oauthCrypto";
import type { OvhConfiguration } from "./ovh";
import type { WordPressCredentials } from "./wordpress";

export type SiteCredentialScope = { provider: "wordpress" | "ovh"; accountId: string; connectionId: string };
export function siteEncryptionReady(): boolean {
  const secret = process.env.INRCY_CREDENTIALS_SECRET;
  return typeof secret === "string" && Buffer.from(secret, "base64").length === 32;
}
export function encryptSiteCredentials(scope: SiteCredentialScope, value: WordPressCredentials | OvhConfiguration): string {
  return encryptToken(JSON.stringify({ schema: 1, ...scope, credentials: value }));
}
export function decryptSiteCredentials<T extends WordPressCredentials | OvhConfiguration>(scope: SiteCredentialScope, encrypted: string): T {
  try {
    const envelope = JSON.parse(decryptToken(encrypted));
    if (envelope.schema !== 1 || envelope.provider !== scope.provider || envelope.accountId !== scope.accountId
      || envelope.connectionId !== scope.connectionId || !envelope.credentials || typeof envelope.credentials !== "object") throw new Error();
    return envelope.credentials as T;
  } catch { throw new Error("SITE_ENCRYPTION_UNAVAILABLE"); }
}
