import "server-only";
import { SITE_PROJECT_MAX_BYTES } from "./siteProjectLimits";
import { createHash, randomUUID } from "node:crypto";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import type { SiteAccess } from "./access";
import { requireSiteCreationRecoveryAccess } from "./creationAccess";
import { parseGeneratedSite } from "./generatedProject";
import type { SiteGeneratedProject } from "./generationContracts";
import { readWordPressPoolReservation } from "./poolStore";
import { finalizeWordPressPoolAssignmentForRecovery, reconcileWordPressPoolReservationForRecovery,
  quarantineRejectedWordPressPoolCandidateForRecovery, WordPressPoolCandidateRejectedError,
  WordPressPoolPrecommitInspectionUnavailableError, deferUnavailableWordPressPoolCandidateForRecovery } from "./poolAssignments";
import { publishSiteProjectForRecovery } from "./publishing";
import { isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";

export type PoolPublicationJob = { demandId: string; accountId: string; actorId: string; assignmentId: string;
  project: SiteGeneratedProject; projectHash: string; idempotencyKey: string; publicationKey: string;
  publicationExpectedVersion: number;
  epoch: number; fence: string; leaseExpiresAt: string; attempts: number };
type Outcome = "completed" | "retry" | "attention";
type Result = { claimed: number; completed: number; retry: number; attention: number; leaseLost: number };
export type PoolPublicationRecoveryDependencies = {
  claim(workerId: string): Promise<unknown>;
  renew(job: PoolPublicationJob): Promise<unknown>;
  settle(job: PoolPublicationJob, outcome: Outcome, code: string | null): Promise<void>;
  access(accountId: string, actorId: string): Promise<SiteAccess>;
  prepare(job: PoolPublicationJob, access: SiteAccess, signal: AbortSignal, verify: () => Promise<void>): Promise<void>;
  publish(job: PoolPublicationJob, access: SiteAccess, signal: AbortSignal, verify: () => Promise<void>): Promise<{ status: string; projectHash: string; idempotencyKey: string }>;
  now?: () => number;
};
const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function failure(code: string): Error & { code: string } { return Object.assign(new Error(code), { code }); }
function errorCode(error: unknown): string {
  const raw = object(error) && typeof error.code === "string" ? error.code : error instanceof Error ? error.message : "";
  return /^SITE_(?:SQL|POOL|PUBLISH|PRESTIGE|ACCESS|ACCOUNT|AUTH|ENCRYPTION)_[A-Z_]{1,60}$/u.test(raw) ? raw : "SITE_PUBLISH_RECONCILIATION_REQUIRED";
}
export function parsePoolPublicationJob(value: unknown): PoolPublicationJob {
  if (!object(value) || ![value.demandId, value.accountId, value.actorId, value.assignmentId, value.idempotencyKey, value.publicationKey, value.fence].every(uuid)
    || value.status !== "reserved" || value.jobStatus !== "processing" || !["reserved", "assigned"].includes(String(value.assignmentStatus))
    || !Number.isSafeInteger(value.epoch) || Number(value.epoch) < 1 || !Number.isSafeInteger(value.attempts) || Number(value.attempts) < 1
    || !Number.isSafeInteger(value.publicationExpectedVersion)||Number(value.publicationExpectedVersion)<0||Number(value.publicationExpectedVersion)>=2147483647
    || typeof value.leaseExpiresAt !== "string" || !Number.isFinite(Date.parse(value.leaseExpiresAt))
    || typeof value.projectHash !== "string" || !/^[a-f0-9]{64}$/u.test(value.projectHash)) throw failure("SITE_SQL_INVALID_RESPONSE");
  const project = parseGeneratedSite(value.project);
  if (!project || Buffer.byteLength(JSON.stringify(project)) > SITE_PROJECT_MAX_BYTES || createHash("sha256").update(JSON.stringify(project)).digest("hex") !== value.projectHash) throw failure("SITE_SQL_INVALID_RESPONSE");
  return { demandId: value.demandId as string, accountId: value.accountId as string, actorId: value.actorId as string,
    assignmentId: value.assignmentId as string, project, projectHash: value.projectHash, idempotencyKey: value.idempotencyKey as string,
    publicationKey: value.publicationKey as string,publicationExpectedVersion:Number(value.publicationExpectedVersion),epoch: Number(value.epoch), fence: value.fence as string,
    leaseExpiresAt: value.leaseExpiresAt, attempts: Number(value.attempts) };
}
function sameJob(a: PoolPublicationJob, b: PoolPublicationJob) {
  return ["demandId", "accountId", "actorId", "assignmentId", "projectHash", "idempotencyKey", "publicationKey", "publicationExpectedVersion", "epoch", "fence"].every(key => a[key as keyof PoolPublicationJob] === b[key as keyof PoolPublicationJob]);
}

/** Bounded queue consumer. It never generates AI, orders a domain, or selects another base after an unknown result. */
export async function recoverPoolPublications(deps: PoolPublicationRecoveryDependencies, signal: AbortSignal, workerId = randomUUID()): Promise<Result> {
  if (!uuid(workerId)) throw failure("SITE_SQL_INVALID_REQUEST");
  signal.throwIfAborted();
  const raw = await deps.claim(workerId);
  if (!Array.isArray(raw) || raw.length > 16) throw failure("SITE_SQL_INVALID_RESPONSE");
  const jobs = raw.map(parsePoolPublicationJob);
  if (new Set(jobs.map(job => job.demandId)).size !== jobs.length) throw failure("SITE_SQL_INVALID_RESPONSE");
  const result: Result = { claimed: jobs.length, completed: 0, retry: 0, attention: 0, leaseLost: 0 }, now = deps.now ?? Date.now;
  await Promise.all(jobs.map(async initial => {
    let job = initial;
    const verify = async () => {
      signal.throwIfAborted();
      if (Date.parse(job.leaseExpiresAt) <= now()) throw failure("SITE_SQL_LEASE_CONFLICT");
      const current = await deps.access(job.accountId, job.actorId);
      if (current.accountId !== job.accountId || current.actorId !== job.actorId) throw failure("SITE_ACCOUNT_CHANGED");
      const renewed = parsePoolPublicationJob(await deps.renew(job));
      if (!sameJob(job, renewed) || Date.parse(renewed.leaseExpiresAt) <= now()) throw failure("SITE_SQL_LEASE_CONFLICT");
      job = renewed; signal.throwIfAborted();
      return current;
    };
    try {
      const access = await verify();
      await deps.prepare(job, access, signal, async () => { await verify(); });
      await verify();
      const published = await deps.publish(job, access, signal, async () => { await verify(); });
      if (published.status !== "applied" || published.projectHash !== job.projectHash || published.idempotencyKey !== job.publicationKey) throw failure("SITE_PUBLISH_RECONCILIATION_REQUIRED");
      // The publisher's receipt completion also settles the matching SQL job.
      // Renewing it as processing here would reject a proven inline/cron success.
      await deps.settle(job, "completed", null); result.completed++;
    } catch (error) {
      const code = errorCode(error);
      if (code === "SITE_SQL_LEASE_CONFLICT") { result.leaseLost++; return; }
      // Payment or membership can be restored. Keep the same durable intent with a bounded backoff.
      const outcome: Outcome = ["SITE_SQL_INVALID_RESPONSE", "SITE_PUBLISH_INVALID_REQUEST", "SITE_PUBLISH_CONFLICT", "SITE_ACCOUNT_CHANGED"].includes(code) ? "attention" : "retry";
      try { await deps.settle(job, outcome, code); result[outcome]++; }
      catch { result.leaseLost++; } // A failed CAS leaves its lease to expire; no guessed success.
    }
  }));
  return result;
}

async function rpc(name: string, args: Record<string, unknown>) {
  const response = await supabaseAdmin.rpc(name, args).abortSignal(AbortSignal.timeout(15000));
  if (response.error) throw failure(/^SITE_SQL_[A-Z_]{3,60}$/u.test(response.error.message ?? "") ? response.error.message : "SITE_SQL_RECONCILIATION_REQUIRED");
  return response.data;
}
const fence = (job: PoolPublicationJob) => ({ p_demand_id: job.demandId, p_epoch: job.epoch, p_fence: job.fence });
export async function runConfiguredPoolPublicationRecovery(signal: AbortSignal, scope?: { accountId: string; actorId: string }) {
  // An unscoped invocation remains closed. The cron supplies only the validated
  // server-configured pilot pair; it never accepts an account from its request.
  if (!scope || !uuid(scope.accountId) || !uuid(scope.actorId)
    || !await isSiteAdminPilotIdentityAllowed(scope.accountId, scope.actorId)) throw failure("SITE_ACCESS_DENIED");
  const current = await requireSiteCreationRecoveryAccess(scope.accountId, scope.actorId);
  if (!current.canManageInfrastructure) throw failure("SITE_ACCESS_DENIED");
  const policy = await supabaseAdmin.from("site_sql_pool_policy").select("publication_max_parallel,global_max_parallel").eq("id",1)
    .abortSignal(AbortSignal.timeout(15_000)).maybeSingle();
  if (policy.error || !policy.data || ![policy.data.publication_max_parallel,policy.data.global_max_parallel].every(value=>Number.isSafeInteger(value)&&value>=1&&value<=32)) throw failure("SITE_SQL_INVALID_RESPONSE");
  const limit = Math.min(16,policy.data.publication_max_parallel,policy.data.global_max_parallel);
  return recoverPoolPublications({
    async claim(workerId) {
      if (!await isSiteAdminPilotIdentityAllowed(scope.accountId, scope.actorId)) throw failure("SITE_ACCESS_DENIED");
      const value = await rpc("site_admin_pool_publication_claim", { p_account_id: scope.accountId, p_actor_id: scope.actorId, p_worker_id: workerId, p_limit: limit });
      if (!Array.isArray(value) || value.some(job => !object(job) || job.accountId !== scope.accountId || job.actorId !== scope.actorId)) throw failure("SITE_SQL_INVALID_RESPONSE");
      return value;
    },
    renew: job => rpc("site_sql_pool_publication_renew", fence(job)),
    async settle(job, outcome, code) {
      const value = await rpc("site_sql_pool_publication_settle", { ...fence(job), p_outcome: outcome, p_code: code });
      const status = outcome === "completed" ? "completed" : outcome === "attention" ? "needs_attention" : "waiting";
      if (!object(value) || value.demandId !== job.demandId || value.status !== status || (outcome === "completed") !== (typeof value.completedAt === "string" && Number.isFinite(Date.parse(value.completedAt)))) throw failure("SITE_SQL_INVALID_RESPONSE");
    },
    access: requireSiteCreationRecoveryAccess,
    async prepare(job, access, workerSignal, verify) {
      const reservation = await readWordPressPoolReservation(access, job.assignmentId);
      if (reservation.status === "reserved" && Date.parse(reservation.lease_expires_at) <= Date.now()) await reconcileWordPressPoolReservationForRecovery(access, reservation, workerSignal, verify);
      try { await finalizeWordPressPoolAssignmentForRecovery(access, job.assignmentId, workerSignal, verify); }
      catch (error) {
        if (error instanceof WordPressPoolPrecommitInspectionUnavailableError) {
          await deferUnavailableWordPressPoolCandidateForRecovery(access, error, workerSignal, verify);
          throw failure("SITE_POOL_NOT_READY"); // Read failed before assignment; DB CAS proves fallback is safe.
        }
        if (!(error instanceof WordPressPoolCandidateRejectedError)) throw error;
        await quarantineRejectedWordPressPoolCandidateForRecovery(access, error, workerSignal, verify);
        throw failure("SITE_POOL_NOT_READY"); // Known unused rejection only; next claim reads the new demand candidate.
      }
    },
    publish: (job, access, workerSignal, verify) => publishSiteProjectForRecovery(access, { project: job.project, idempotencyKey: job.publicationKey, expectedVersion: job.publicationExpectedVersion }, workerSignal, verify),
  }, signal);
}
