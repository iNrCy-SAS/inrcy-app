import "server-only";
import { isCommonPoolPublisherEvidence } from "./commonPoolPublisherEvidence";
import { inspectWordPressConnection, withWordPressRestSession, type WordPressCredentials } from "./wordpress";
import { encryptWordPressPoolCredentials } from "./poolCredentials";
import { NativeGatewayError, gatewayCanonicalHash, gatewayExact, gatewayHash, gatewayHex, gatewayObject } from "./nativeGatewayProtocol";
import type { GatewayOvhAuthority, GatewayOvhSlot } from "./nativeGatewayOvh";
import type { GatewayPool } from "./nativeGatewayStore";

const PROOF_FIELDS = ["sqlCredentialPolicyVersion", "sqlNamespaceBindingHash", "operationId", "authorityFingerprint", "prefix", "schemaName", "databaseUser", "installationHash", "blankVerified", "namespaceVerified", "tlsVerified", "publisherV4Verified", "exclusiveCredentialsVerified", "databaseCredentialsScopedVerified", "sqlPrincipalIdentityHash", "sqlPasswordHash", "editorIdentityHash", "editorApplicationPasswordHash", "baseIdentity", "proofHash", "publisherRelease", "publisherManifestSha256", "projectMaxPages", "publisherPageIds", "publisherCapabilitiesHash"];
export type GatewayQualification = { credentials: WordPressCredentials; proof: Record<string, unknown>; baseIdentity: string; installationHash: string };
function bad(): never { throw new NativeGatewayError("SITE_SQL_GATEWAY_QUALIFICATION_REJECTED", 409); }
export function nativeGatewayQualification(authority: GatewayOvhAuthority, slot: GatewayOvhSlot, pool: GatewayPool, payload: Record<string, unknown>): GatewayQualification {
  gatewayExact(payload, ["slotId", "lease", "scope", "proof", "credentials", "backupVerified"]);
  const { scope, proof, credentials } = payload;
  if (!gatewayObject(scope) || !gatewayObject(proof) || !gatewayObject(credentials) || payload.backupVerified !== true || !slot.placement || !slot.native_proof || slot.phase !== "verifying") bad();
  gatewayExact(proof, PROOF_FIELDS); gatewayExact(credentials, ["siteUrl", "username", "applicationPassword"]);
  gatewayExact(scope, ["sqlCredentialPolicyVersion", "sqlNamespaceBindingHash", "operationId", "slotId", "poolId", "databaseAuthorityId", "authorityFingerprint", "namespaceMode", "schemaName", "sqlPrincipal", "prefix", "root", "technicalUrl", "installationHash"]);
  const binding: Record<string, unknown> = { operationId: slot.operation_id, slotId: slot.id, poolId: slot.pool_id, databaseAuthorityId: authority.id, authorityFingerprint: authority.identity_fingerprint, namespaceMode: "database_per_site", schemaName: slot.schema_name, sqlPrincipal: slot.database_user, prefix: slot.prefix, root: slot.placement.root, technicalUrl: slot.placement.technicalUrl, sqlCredentialPolicyVersion: slot.sql_credential_policy_version, sqlNamespaceBindingHash: slot.sql_namespace_binding_hash };
  if (Object.entries(binding).some(([k, v]) => scope[k] !== v) || !gatewayHex(scope.installationHash)) bad();
  const installationScope = { slotId: slot.id, authorityId: authority.id, authorityFingerprint: authority.identity_fingerprint, operationId: slot.operation_id, prefix: slot.prefix, namespaceMode: "database_per_site", schemaName: slot.schema_name, databaseUser: slot.database_user, poolId: slot.pool_id, placement: slot.placement, kind: slot.kind, ...(slot.sql_credential_policy_version === 2 ? { sqlCredentialPolicyVersion: 2, sqlNamespaceBindingHash: slot.sql_namespace_binding_hash } : {}) };
  if (gatewayCanonicalHash(installationScope) !== scope.installationHash || gatewayCanonicalHash(proof) !== gatewayCanonicalHash(slot.native_proof)) bad();
  const { proofHash, ...unsigned } = proof;
  if (!gatewayHex(proofHash) || gatewayCanonicalHash(unsigned) !== proofHash || proof.operationId !== slot.operation_id || proof.installationHash !== scope.installationHash || proof.authorityFingerprint !== authority.identity_fingerprint || proof.prefix !== slot.prefix || proof.schemaName !== slot.schema_name || proof.databaseUser !== slot.database_user || proof.sqlCredentialPolicyVersion !== slot.sql_credential_policy_version || proof.sqlNamespaceBindingHash !== slot.sql_namespace_binding_hash) bad();
  if (!["blankVerified", "namespaceVerified", "tlsVerified", "publisherV4Verified", "exclusiveCredentialsVerified", "databaseCredentialsScopedVerified"].every(k => proof[k] === true) || !["sqlPrincipalIdentityHash", "sqlPasswordHash", "editorIdentityHash", "editorApplicationPasswordHash", "baseIdentity"].every(k => gatewayHex(proof[k]))) bad();
  if (proof.sqlPrincipalIdentityHash === authority.control_principal_hash || credentials.siteUrl !== pool.technical_url || typeof credentials.username !== "string" || !/^[A-Za-z0-9_.-]{1,60}$/u.test(credentials.username) || typeof credentials.applicationPassword !== "string" || !/^[a-zA-Z0-9]{24}$/u.test(credentials.applicationPassword)) bad();
  const baseIdentity = gatewayHash(`inrcy-domain-base-v1|${slot.prefix}|${credentials.username}|${pool.technical_url}`);
  if (proof.baseIdentity !== baseIdentity || proof.editorApplicationPasswordHash !== gatewayHash(credentials.applicationPassword)) bad();
  if (!isCommonPoolPublisherEvidence(proof)) bad();
  return { credentials: credentials as WordPressCredentials, proof, baseIdentity, installationHash: String(scope.installationHash) };
}
/** Independent app-side GETs; native assertions alone cannot qualify a reserve. */
export async function nativeGatewayVerifyWordPress(input: GatewayQualification, signal: AbortSignal) {
  const inspection = await inspectWordPressConnection(input.credentials, { signal, perPage: 1 });
  if (inspection.siteUrl !== input.credentials.siteUrl || inspection.authentication !== "application-password" || inspection.connectedAs.roles.length !== 1 || inspection.connectedAs.roles[0] !== "editor" || inspection.capabilities.manageOptions !== false || inspection.capabilities.editPages !== true || Object.values(inspection.inventory).some(c => c.access !== "available" || c.total !== 0 || c.items.length !== 0)) bad();
  await withWordPressRestSession(input.credentials, { signal }, async session => {
    const [site, domain] = await Promise.all([session.get("inrcy/v1/site", { _inrcy: String(Date.now()) }), session.get("inrcy/v1/domain", { _inrcy: String(Date.now()) })]);
    if (site.status !== 200 || domain.status !== 200 || !gatewayObject(site.data) || !gatewayObject(domain.data) || site.data.version !== 0 || site.data.noindex !== true || !Array.isArray(site.data.pages) || site.data.pages.length !== 0 || domain.data.baseIdentity !== input.baseIdentity || domain.data.technicalUrl !== input.credentials.siteUrl || domain.data.domain !== null) bad();
  });
}
export function nativeGatewayEncryptedQualification(slot: GatewayOvhSlot, pool: GatewayPool, input: GatewayQualification) {
  const revision = pool.qualification_status === "ready" ? pool.qualification_revision : pool.qualification_revision + 1;
  return { revision, encrypted: encryptWordPressPoolCredentials({ poolId: slot.pool_id!, qualificationRevision: revision, technicalUrl: pool.technical_url }, input.credentials), proof: { version: 1, proofId: `native:${slot.operation_id}`, backupVerified: true, installationScopeVerified: true, blankWordPressVerified: true, exclusiveCredentialsVerified: true, technicalUrlVerified: true }, ack: { installationHash: input.installationHash, proofHash: input.proof.proofHash, poolId: slot.pool_id, qualificationRevision: revision } };
}
