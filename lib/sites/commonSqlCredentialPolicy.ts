import "server-only";
import { createHash } from "node:crypto";
export type SqlPolicyJob = {
  slotId: string; authorityId: string; operationId: string; prefix: string; schemaName: string; databaseUser: string;
  sqlCredentialPolicyVersion: 1 | 2; sqlNamespaceBindingHash: string | null;
  placement: { root: string; technicalUrl: string; hostingKey: string; resourceKey: string } | null;
};
export function commonSqlNamespaceBinding(job: SqlPolicyJob): string {
  const p = job.placement; if (!p) throw Error("SITE_SQL_NAMESPACE_BINDING_REQUIRED");
  const values = ["inrcy-sql-namespace-v2",job.authorityId,job.slotId,job.operationId,job.schemaName,job.databaseUser,job.prefix,p.root,p.technicalUrl,p.hostingKey,p.resourceKey];
  if (values.some(value => typeof value !== "string" || !value || /[\r\n]/u.test(value))) throw Error("SITE_SQL_NAMESPACE_BINDING_REQUIRED");
  return createHash("sha256").update(values.join("\n")).digest("hex");
}
export function assertCommonSqlCredentialPolicy(job: SqlPolicyJob): void {
  if (job.sqlCredentialPolicyVersion === 1) { if (job.sqlNamespaceBindingHash !== null) throw Error("SITE_SQL_CREDENTIAL_POLICY_REVIEW_REQUIRED"); return; }
  const match = /^inrcy_pool_([a-f0-9]{10})_$/u.exec(job.prefix);
  if (job.sqlCredentialPolicyVersion !== 2 || !match || job.schemaName !== "inrcy_site_"+match[1] || job.databaseUser !== "inrcy_s_"+match[1].slice(0,8) || job.databaseUser.length !== 16) throw Error("SITE_SQL_CREDENTIAL_POLICY_REVIEW_REQUIRED");
  if (job.placement === null) { if (job.sqlNamespaceBindingHash !== null) throw Error("SITE_SQL_NAMESPACE_BINDING_REQUIRED"); return; }
  if (job.sqlNamespaceBindingHash !== commonSqlNamespaceBinding(job)) throw Error("SITE_SQL_NAMESPACE_BINDING_CONFLICT");
}
