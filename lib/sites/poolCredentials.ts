import "server-only";
import { decryptToken, encryptToken } from "@/lib/oauthCrypto";
import { normalizeWordPressSiteUrl, type WordPressCredentials } from "@/lib/sites/wordpress";
import { WordPressPoolError } from "./poolContracts";

export type WordPressPoolCredentialScope = { poolId: string; qualificationRevision: number; technicalUrl: string };
function normalizedCredentials(value: WordPressCredentials, technicalUrl: string): WordPressCredentials {
  const siteUrl = normalizeWordPressSiteUrl(value?.siteUrl);
  if (siteUrl !== normalizeWordPressSiteUrl(technicalUrl) || typeof value.username !== "string"
    || !value.username.trim() || value.username.length > 250 || /[:\p{C}]/u.test(value.username)
    || typeof value.applicationPassword !== "string" || value.applicationPassword.length > 128
    || !/^[a-zA-Z0-9]{24}$/u.test(value.applicationPassword.replace(/\s/gu, ""))
    || [value.applicationPassword, value.applicationPassword.replace(/\s/gu, "")].some(secret => secret && siteUrl.includes(secret))) throw new Error();
  return { siteUrl, username: value.username.trim(), applicationPassword: value.applicationPassword };
}
function normalizedScope(scope: WordPressPoolCredentialScope): WordPressPoolCredentialScope {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(scope.poolId)
    || !Number.isSafeInteger(scope.qualificationRevision) || scope.qualificationRevision < 1) throw new Error();
  return { poolId: scope.poolId, qualificationRevision: scope.qualificationRevision, technicalUrl: normalizeWordPressSiteUrl(scope.technicalUrl) };
}
export function encryptWordPressPoolCredentials(scope: WordPressPoolCredentialScope, credentials: WordPressCredentials): string {
  try {
    const checked = normalizedScope(scope);
    return encryptToken(JSON.stringify({ schema: 1, purpose: "wordpress-pool", ...checked, credentials: normalizedCredentials(credentials, checked.technicalUrl) }));
  } catch { throw new WordPressPoolError("SITE_POOL_CREDENTIALS_UNAVAILABLE", 503); }
}
export function decryptWordPressPoolCredentials(scope: WordPressPoolCredentialScope, encrypted: string): WordPressCredentials {
  try {
    const checked = normalizedScope(scope), envelope = JSON.parse(decryptToken(encrypted));
    if (envelope.schema !== 1 || envelope.purpose !== "wordpress-pool" || envelope.poolId !== checked.poolId
      || envelope.qualificationRevision !== checked.qualificationRevision || envelope.technicalUrl !== checked.technicalUrl) throw new Error();
    return normalizedCredentials(envelope.credentials, checked.technicalUrl);
  } catch { throw new WordPressPoolError("SITE_POOL_CREDENTIALS_UNAVAILABLE", 503); }
}
