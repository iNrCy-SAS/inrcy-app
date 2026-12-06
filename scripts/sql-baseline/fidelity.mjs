export function assessLocalFidelity({ comparison, version, bodyValidation, history, targetServerVersion = "17.12" }) {
  const nonExtensionSections = Object.entries(comparison.sections).filter(([name]) => name !== "extensions");
  const capturedSqlCatalogueEquivalent = nonExtensionSections.every(([, value]) => value.equivalent)
    && comparison.differences.every(value => value.section === "extensions");
  const platformGaps = comparison.differences.filter(value => value.section === "extensions");
  const majorVersion = Number(/PostgreSQL\s+(\d+)/.exec(version)?.[1]);
  const exactServerVersion = /^PostgreSQL\s+([^\s]+)/.exec(version)?.[1] === targetServerVersion;
  return {
    status: !capturedSqlCatalogueEquivalent ? "catalogue-drift" : "captured-sql-reproduced-platform-unverified",
    capturedSqlCatalogueEquivalent,
    expectedAndActualObjectCountsAgree: nonExtensionSections.every(([, value]) => value.expectedObjects === value.actualObjects),
    historyUnchanged: history.unchanged,
    pendingForwardMigrations: history.pendingForwardFiles,
    engine: { kind: "isolated-in-memory-pglite", version, majorVersion, targetServerVersion, exactServerVersion },
    platformGaps,
    functionDefinitionChecks: bodyValidation,
    // This tool starts no Supabase services and imports no application users,
    // integrations or queues. Metadata equivalence cannot prove restored Auth,
    // Storage HTTP behavior, cron/pg_net, Realtime or customer operation.
    fullPlatformVerified: false,
    applicationReadyForTraffic: false,
    externalServicesStarted: [],
    outstandingVerification: [
      "Native isolated Supabase PostgreSQL17.12 stack with all nine matching extension versions and platform-managed schemas",
      "Auth/Storage/PostgREST/Realtime integration checks with independent disposable credentials and synthetic identities",
      "Scheduler/network/vault/queue integrations tested in an isolated environment without production cron jobs, secrets or customer data",
      ...(exactServerVersion ? [] : ["The local engine is not the exact deployed PostgreSQL patch version"]),
      ...(bodyValidation.findings.length ? ["One captured legacy routine references a missing table; definition acceptance is not execution coverage"] : []),
      "PL/pgSQL statements and every runtime branch are not all executed by check_function_bodies",
      "Authorization behavior is sampled on two synthetic tenants and selected CRM/account/Auth operations; all154 policy definitions are compared, not every authorization path executed",
    ],
    productionWrites: 0, customerRowsImported: 0, credentialsImported: 0,
  };
}
export function requireFullPlatform(proof) {
  if (!proof.fullPlatformVerified || !proof.applicationReadyForTraffic) throw new Error("Full platform verification is pending; isolated SQL catalogue equivalence cannot authorize traffic or a production restore");
}
