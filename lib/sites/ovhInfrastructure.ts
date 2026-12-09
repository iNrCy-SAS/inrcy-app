import "server-only";

import { createHash } from "node:crypto";
import { createOvhReadOnlyClient, getOvhConfigurationStatus, OvhApiError, readOvhEnvironmentConfiguration, type OvhConfiguration, type OvhConfigurationStatus, type OvhEndpoint, type OvhErrorCode } from "./ovh.ts";

export type OvhQuantity = { value: number; unit: string; bytes: number | null };
export type OvhDiskInventory = { quota: OvhQuantity | null; used: OvhQuantity | null; usedPercent: number | null };
export type OvhDatabaseInventory = {
  name: string;
  engine: string | null;
  version: string | null;
  mode: string | null;
  state: string | null;
  status: string | null;
  disk: OvhDiskInventory;
  availableDumpCount: number | null;
  nextBackupTime: string | null;
};
export type OvhHostingInventory = {
  serviceName: string;
  displayName: string | null;
  offer: string | null;
  state: string | null;
  datacenter: string | null;
  cluster: string | null;
  filer: string | null;
  disk: OvhDiskInventory;
  webRam: null;
  attachedDomainCount: number | null;
  wordpressInstallationCount: null;
  databaseCount: number | null;
  databases: OvhDatabaseInventory[];
  databaseDumpCount: number | null;
  websiteBackups: "not_checked";
  restoreTested: false;
  expiration: string | null;
};
export type OvhSqlInventory = {
  serviceName: string;
  displayName: string | null;
  offer: string | null;
  state: string | null;
  datacenter: string | null;
  infrastructure: string | null;
  engine: string | null;
  version: string | null;
  cpuCount: number | null;
  ram: OvhQuantity | null;
  ramUsage: null;
  recentMemoryOverflows: null;
  disk: OvhDiskInventory;
  databaseCount: number | null;
  databases: OvhDatabaseInventory[];
  databaseDumpCount: number | null;
  restoreTested: false;
  includedInHosting: null;
  expiration: string | null;
};
export type OvhInventoryIssue = {
  code: OvhErrorCode | "service_limit" | "database_limit";
  resource: "hosting" | "sql" | "inventory";
  serviceName: string | null;
  stage: "list" | "details" | "databases" | "database_details" | "attachments" | "backups" | "renewal";
};
export type OvhInfrastructureInventory = {
  status: "not_configured" | "available" | "partial" | "unavailable";
  configuration: OvhConfigurationStatus;
  endpoint: OvhEndpoint | null;
  observedAt: string;
  cached: boolean;
  hosting: OvhHostingInventory[];
  sqlServices: OvhSqlInventory[];
  issues: OvhInventoryIssue[];
  truncated: boolean;
  costPolicy: "reuse_existing_resources";
  recurringPrice: null;
  capacityAssessment: "not_established";
  limitations: readonly string[];
};
export type OvhInventoryLimits = { maxHostings: number; maxSqlServices: number; maxDatabasesPerService: number; maxRequests: number; concurrency: number; deadlineMs: number };
export type OvhInventoryOptions = {
  configuration?: OvhConfiguration;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  now?: () => number;
  cacheTtlMs?: number;
  limits?: Partial<OvhInventoryLimits>;
};

const DEFAULT_LIMITS: OvhInventoryLimits = { maxHostings: 8, maxSqlServices: 8, maxDatabasesPerService: 24, maxRequests: 100, concurrency: 3, deadlineMs: 25_000 };
const LIMITATIONS = ["attached_domains_are_not_wordpress_installations", "web_ram_not_exposed_by_inventory", "live_sql_memory_metrics_not_checked", "hosting_sql_inclusion_not_verified", "backup_listing_does_not_verify_restore", "no_capacity_or_cost_guarantee"] as const;
const cache = new Map<string, { expiresAt: number; value: OvhInfrastructureInventory }>();
const inflight = new Map<string, Promise<OvhInfrastructureInventory>>();
type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new OvhApiError("invalid_response");
  return value as RecordValue;
}
function text(value: unknown, max = 256): string | null { return typeof value === "string" && value.length <= max && !/[\0-\x1f]/u.test(value) ? value : null; }
function number(value: unknown): number | null { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null; }
function names(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 10_000 || value.some(entry => typeof entry !== "string" || !entry || entry.length > 256)) throw new OvhApiError("invalid_response");
  return [...new Set(value as string[])].sort();
}
function dumpCount(value: unknown): number {
  if (!Array.isArray(value) || value.some(entry => !Number.isSafeInteger(entry) || entry < 0)) throw new OvhApiError("invalid_response");
  return value.length;
}
function quantity(value: unknown): OvhQuantity | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as RecordValue;
  const amount = number(item.value), unit = text(item.unit, 24);
  if (amount === null || !unit) return null;
  const multipliers: Record<string, number> = { B: 1, bytes: 1, KB: 1e3, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 };
  const bytes = Object.hasOwn(multipliers, unit) ? amount * multipliers[unit] : null;
  return { value: amount, unit, bytes: bytes !== null && Number.isFinite(bytes) && bytes <= Number.MAX_SAFE_INTEGER ? bytes : null };
}
function disk(value: RecordValue): OvhDiskInventory {
  const quota = quantity(value.quotaSize), used = quantity(value.quotaUsed);
  const sameUnit = quota && used && quota.unit === used.unit;
  const denominator = sameUnit ? quota.value : quota?.bytes;
  const numerator = sameUnit ? used.value : used?.bytes;
  return { quota, used, usedPercent: typeof denominator === "number" && denominator > 0 && typeof numerator === "number" ? Math.round(numerator / denominator * 10000) / 100 : null };
}
function bounds(options: Partial<OvhInventoryLimits> = {}): OvhInventoryLimits {
  const limits = { ...DEFAULT_LIMITS };
  for (const key of Object.keys(DEFAULT_LIMITS) as (keyof OvhInventoryLimits)[]) {
    const value = options[key];
    if (typeof value === "number" && Number.isFinite(value)) limits[key] = Math.max(1, Math.min(DEFAULT_LIMITS[key], Math.floor(value)));
  }
  return limits;
}

/** Admin iNrCy only: the route must authorize the actor before calling this fleet-wide inventory. */
export async function readOvhInfrastructureInventory(options: OvhInventoryOptions = {}): Promise<OvhInfrastructureInventory> {
  const configuration = options.configuration ?? readOvhEnvironmentConfiguration();
  const status = getOvhConfigurationStatus(configuration);
  const now = options.now ?? Date.now;
  const initial: OvhInfrastructureInventory = { status: "not_configured", configuration: status, endpoint: status.endpoint, observedAt: new Date(now()).toISOString(), cached: false, hosting: [], sqlServices: [], issues: [], truncated: false, costPolicy: "reuse_existing_resources", recurringPrice: null, capacityAssessment: "not_established", limitations: LIMITATIONS };
  if (!status.ready) return initial;
  const ttl = options.cacheTtlMs ?? (options.fetcher || options.now ? 0 : 30_000);
  const cacheTtl = Math.max(0, Math.min(60_000, Number.isFinite(ttl) ? ttl : 0));
  // All three keys participate, so rotating a key or changing OVH accounts cannot reuse a prior account's inventory.
  const key = createHash("sha256").update(JSON.stringify([configuration.endpoint, configuration.applicationKey, configuration.applicationSecret, configuration.consumerKey])).digest("hex");
  if (cacheTtl > 0 && !options.signal?.aborted) {
    const existing = cache.get(key);
    if (existing && existing.expiresAt > now()) return { ...structuredClone(existing.value), cached: true };
    if (inflight.has(key)) return structuredClone(await inflight.get(key)!);
  }
  const work = collect(configuration, options, initial);
  if (cacheTtl > 0) inflight.set(key, work);
  try {
    const result = await work;
    if (cacheTtl > 0 && (result.status === "available" || result.status === "partial")) {
      if (cache.size >= 4) cache.delete(cache.keys().next().value!);
      cache.set(key, { value: structuredClone(result), expiresAt: now() + cacheTtl });
    }
    return result;
  } finally { if (inflight.get(key) === work) inflight.delete(key); }
}

async function collect(configuration: OvhConfiguration, options: OvhInventoryOptions, result: OvhInfrastructureInventory): Promise<OvhInfrastructureInventory> {
  const limits = bounds(options.limits);
  const deadline = AbortSignal.timeout(limits.deadlineMs);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const client = createOvhReadOnlyClient(configuration, { fetcher: options.fetcher, now: options.now, signal });
  let active = 0, requests = 0;
  const waiters: (() => void)[] = [];
  async function read<T>(path: string, resource: OvhInventoryIssue["resource"], serviceName: string | null, stage: OvhInventoryIssue["stage"], normalize: (value: unknown) => T): Promise<T | null> {
    let entered = false;
    try {
      if (active >= limits.concurrency) await new Promise<void>(resolve => waiters.push(resolve));
      else active++;
      entered = true;
      if (signal.aborted) throw new OvhApiError("timeout");
      if (requests >= limits.maxRequests) throw new OvhApiError("request_limit");
      requests++;
      return normalize(await client.get(path));
    } catch (error) {
      const code = error instanceof OvhApiError ? error.code : "unavailable";
      result.issues.push({ code, resource, serviceName, stage });
      if (code === "request_limit") result.truncated = true;
      return null;
    } finally { if (entered) { const next = waiters.shift(); if (next) next(); else active--; } }
  }
  const [hostingNames, sqlNames] = await Promise.all([
    read("/hosting/web", "hosting", null, "list", names),
    read("/hosting/privateDatabase", "sql", null, "list", names),
  ]);
  function cap(list: string[] | null, max: number, resource: "hosting" | "sql") {
    if (list && list.length > max) { result.truncated = true; result.issues.push({ code: "service_limit", resource, serviceName: null, stage: "list" }); }
    return (list ?? []).slice(0, max);
  }
  async function databases(serviceName: string, resource: "hosting" | "sql", base: string, list: string[] | null): Promise<OvhDatabaseInventory[]> {
    if (list && list.length > limits.maxDatabasesPerService) { result.truncated = true; result.issues.push({ code: "database_limit", resource, serviceName, stage: "databases" }); }
    return (await Promise.all((list ?? []).slice(0, limits.maxDatabasesPerService).map(async name => {
      const value = await read(`${base}/database/${encodeURIComponent(name)}`, resource, serviceName, "database_details", record);
      return value ? { name, engine: text(value.type), version: text(value.version), mode: text(value.mode), state: text(value.state), status: text(value.status), disk: disk(value), availableDumpCount: number(value.dumps), nextBackupTime: text(value.backupTime, 32) } : null;
    }))).filter((value): value is OvhDatabaseInventory => value !== null);
  }
  const hostingWork = cap(hostingNames, limits.maxHostings, "hosting").map(async serviceName => {
    const base = `/hosting/web/${encodeURIComponent(serviceName)}`;
    const [value, attachments, databaseNames, dumps, renewal] = await Promise.all([
      read(base, "hosting", serviceName, "details", record),
      read(`${base}/attachedDomain`, "hosting", serviceName, "attachments", names),
      read(`${base}/database`, "hosting", serviceName, "databases", names),
      read(`${base}/dump`, "hosting", serviceName, "backups", dumpCount),
      read(`${base}/serviceInfos`, "hosting", serviceName, "renewal", record),
    ]);
    const details = value ?? {};
    return { serviceName, displayName: text(details.displayName), offer: text(details.offer), state: text(details.state), datacenter: text(details.datacenter), cluster: text(details.cluster), filer: text(details.filer), disk: disk(details), webRam: null, attachedDomainCount: attachments?.length ?? null, wordpressInstallationCount: null, databaseCount: databaseNames?.length ?? null, databases: await databases(serviceName, "hosting", base, databaseNames), databaseDumpCount: dumps, websiteBackups: "not_checked", restoreTested: false, expiration: text(renewal?.expiration, 64) } satisfies OvhHostingInventory;
  });
  const sqlWork = cap(sqlNames, limits.maxSqlServices, "sql").map(async serviceName => {
    const base = `/hosting/privateDatabase/${encodeURIComponent(serviceName)}`;
    const [value, databaseNames, dumps, renewal] = await Promise.all([
      read(base, "sql", serviceName, "details", record),
      read(`${base}/database`, "sql", serviceName, "databases", names),
      read(`${base}/dump`, "sql", serviceName, "backups", dumpCount),
      read(`${base}/serviceInfos`, "sql", serviceName, "renewal", record),
    ]);
    const details = value ?? {};
    return { serviceName, displayName: text(details.displayName), offer: text(details.offer), state: text(details.state), datacenter: text(details.datacenter), infrastructure: text(details.infrastructure), engine: text(details.type), version: text(details.version), cpuCount: number(details.cpu), ram: quantity(details.ram), ramUsage: null, recentMemoryOverflows: null, disk: disk(details), databaseCount: databaseNames?.length ?? null, databases: await databases(serviceName, "sql", base, databaseNames), databaseDumpCount: dumps, restoreTested: false, includedInHosting: null, expiration: text(renewal?.expiration, 64) } satisfies OvhSqlInventory;
  });
  [result.hosting, result.sqlServices] = await Promise.all([Promise.all(hostingWork), Promise.all(sqlWork)]);
  result.status = hostingNames === null && sqlNames === null ? "unavailable" : result.issues.length ? "partial" : "available";
  return result;
}
