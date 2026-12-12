import "server-only";
import { SITE_PROJECT_MAX_BYTES } from "./siteProjectLimits";
import { createHash, randomUUID } from "node:crypto";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { requireSiteAccess, siteId, SiteApiError, type SiteAccess } from "./access";
import { assertSiteCreationAccess, requireSiteCreationAccess } from "./creationAccess";
import { decryptSiteCredentials } from "./credentials";
import { parseGeneratedSite } from "./generatedProject";
import { requirePublishedFileReference } from "./sitePublishedProjectGuard";
import { assertSiteProjectImages } from "./siteImages";
import type { SiteGeneratedProject } from "./generationContracts";
import { readCurrentWordPressPoolReservation } from "./poolStore";
import { readWordPressStoredConnection } from "./store";
import { withWordPressRestSession, type WordPressCredentials } from "./wordpress";
import { SitePublishError, type SitePublication, type SitePublicationReceipt, type SitePublicationLiveBinding } from "./publishingContracts";
import { readDomainLiveBinding } from "./domainLiveBinding";
import type { CommonPoolPublicationPermit } from "./commonSqlPoolContracts";

type PublicationRow = { id: string; account_id: string; assignment_id: string; idempotency_key: string; project_hash: string; project: SiteGeneratedProject;
  expected_remote_version: number; status: SitePublication["status"]; receipt: SitePublicationReceipt | null };
const COLUMNS = "id,account_id,assignment_id,idempotency_key,project_hash,project,expected_remote_version,status,receipt";
const ERRORS = new Set(["SITE_PUBLISH_INVALID_REQUEST", "SITE_PUBLISH_CONFLICT", "SITE_PUBLISH_NOT_PREPARED", "SITE_PUBLISH_RECONCILIATION_REQUIRED"]);
function dbError(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.message === "SITE_BASE_ALREADY_EXISTS") throw new SiteApiError("SITE_BASE_ALREADY_EXISTS",409);
  if (ERRORS.has(error.message || "")) throw new SitePublishError(error.message as ConstructorParameters<typeof SitePublishError>[0]);
  if (error.code === "23505") throw new SitePublishError("SITE_PUBLISH_CONFLICT");
  throw new SitePublishError("SITE_PUBLISH_UNAVAILABLE", 503);
}
const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function permitRpc(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  try {
    const result = await supabaseAdmin.rpc(name,args).abortSignal(signal ? AbortSignal.any([signal,AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000));
    if(result.error)throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED",503);
    return result.data;
  } catch(error) { if(error instanceof SitePublishError)throw error;throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED",503); }
}
const permitScope = (access: SiteAccess, row: PublicationRow) => ({p_publication_id:row.id,p_account_id:access.accountId,p_actor_id:access.actorId});
const permitFence = (access: SiteAccess,row: PublicationRow,permit:CommonPoolPublicationPermit) => ({...permitScope(access,row),p_epoch:permit.epoch,p_fence:permit.fence});
function parsePermit(value: unknown,row: PublicationRow,previous?:CommonPoolPublicationPermit):CommonPoolPublicationPermit {
  const p=record(value);
  if(!p||p.publicationId!==row.id||!uuid(p.authorityId)||!uuid(p.fence)||!Number.isSafeInteger(p.epoch)||Number(p.epoch)<1
    ||typeof p.reconciliationRequired!=="boolean"||typeof p.postStarted!=="boolean"||!["leased","unknown","released","completed"].includes(String(p.status))
    ||p.leaseExpiresAt!==null&&(typeof p.leaseExpiresAt!=="string"||!Number.isFinite(Date.parse(p.leaseExpiresAt)))
    ||["leased","unknown"].includes(String(p.status))&&(typeof p.leaseExpiresAt!=="string"||Date.parse(p.leaseExpiresAt)<=Date.now())
    ||previous&&(p.epoch!==previous.epoch||p.fence!==previous.fence||p.authorityId!==previous.authorityId))throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED",503);
  return p as unknown as CommonPoolPublicationPermit;
}
async function resolveCompleted(access: SiteAccess,row: PublicationRow):Promise<void>{
  if(await permitRpc("site_creation_publication_permit_resolve_completed",permitScope(access,row))!==true)throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED",503);
}
async function readPermitState(access:SiteAccess,row:PublicationRow):Promise<{postStarted:boolean;status:string}|null>{
  const result=await supabaseAdmin.from("site_creation_publication_permits").select("post_started,status").eq("publication_id",row.id).eq("account_id",access.accountId).maybeSingle();
  dbError(result.error);if(!result.data)return null;
  if(typeof result.data.post_started!=="boolean"||!["waiting","leased","unknown","released","completed"].includes(result.data.status))throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED",503);
  return{postStarted:result.data.post_started,status:result.data.status};
}
export function parsePublicationReceipt(value: unknown, technicalUrl: string, liveBinding:SitePublicationLiveBinding|null = null): SitePublicationReceipt {
  const data = record(value);
  if (!data || !Number.isSafeInteger(data.version) || Number(data.version) < 0 || typeof data.noindex !== "boolean" || data.noindex === false && (!liveBinding || Number(data.version)<1)
    || typeof data.projectHash !== "string" || (data.projectHash !== "" && !/^[a-f0-9]{64}$/u.test(data.projectHash))
    || !Array.isArray(data.pages) || data.pages.length > 6) throw new SitePublishError("SITE_PUBLISH_UNAVAILABLE", 502);
  const seen = new Set<string>();
  const pages = data.pages.map(value => {
    const page = record(value);
    if (!page || typeof page.key !== "string" || !["home", "services", "about", "approach", "faq", "contact"].includes(page.key)
      || seen.has(page.key) || !Number.isSafeInteger(page.id) || Number(page.id) < 1 || typeof page.slug !== "string" || page.slug.length > 200
      || typeof page.url !== "string" || page.owned !== true) throw new SitePublishError("SITE_PUBLISH_UNAVAILABLE", 502);
    let url: URL;
    try { url = new URL(page.url); } catch { throw new SitePublishError("SITE_PUBLISH_UNAVAILABLE", 502); }
    const origin = new URL(data.noindex === false && liveBinding ? liveBinding.publicUrl : technicalUrl);
    if (url.protocol !== "https:" || url.origin !== origin.origin || url.username || url.password || url.hash
      || !url.pathname.startsWith(origin.pathname)) throw new SitePublishError("SITE_PUBLISH_UNAVAILABLE", 502);
    seen.add(page.key);
    return { key: page.key, id: Number(page.id), slug: page.slug, url: url.href, owned: true as const };
  });
  const operation = data.lastOperation === null ? null : record(data.lastOperation);
  if (data.version === 0 ? pages.length !== 0 || data.projectHash !== "" || operation !== null
    : !["home", "services", "contact"].every(key => seen.has(key)) || !operation
      || operation.status !== "applied" || operation.projectHash !== data.projectHash || typeof operation.id !== "string"
      || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(operation.id)) throw new SitePublishError("SITE_PUBLISH_UNAVAILABLE", 502);
  return { version: Number(data.version), projectHash: data.projectHash, pages, lastOperation: operation ? { id: String(operation.id), status: "applied", projectHash: String(operation.projectHash) } : null, noindex: data.noindex };
}
async function managedCredentials(access: SiteAccess, expectedAssignment?: string) {
  const assignment = await readCurrentWordPressPoolReservation(access);
  if (!assignment || assignment.status !== "assigned" || expectedAssignment && assignment.id !== expectedAssignment) throw new SitePublishError("SITE_PUBLISH_NOT_PREPARED");
  const connection = await readWordPressStoredConnection(access.accountId, true);
  if (!connection?.credential_enc || connection.id !== assignment.connection_id) throw new SitePublishError("SITE_PUBLISH_NOT_PREPARED");
  const credentials = decryptSiteCredentials<WordPressCredentials>({ provider: "wordpress", accountId: access.accountId, connectionId: connection.id }, connection.credential_enc);
  return { assignment, credentials };
}
async function revalidate(request: Request, expected: SiteAccess) {
  const current = await requireSiteAccess(request);
  if (current.accountId !== expected.accountId || current.actorId !== expected.actorId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  request.signal.throwIfAborted();
}
async function remoteState(credentials: WordPressCredentials, signal: AbortSignal, liveBinding:SitePublicationLiveBinding|null = null) {
  const result = await withWordPressRestSession(credentials, { signal }, session => session.get("inrcy/v1/site", { _inrcy: String(Date.now()) }));
  if (result.status !== 200) throw new SitePublishError("SITE_PUBLISH_UNAVAILABLE", 502);
  return parsePublicationReceipt(result.data, credentials.siteUrl,liveBinding);
}
function dto(row: PublicationRow, technicalUrl: string, liveBinding:SitePublicationLiveBinding|null = null): SitePublication {
  return { id: row.id, idempotencyKey: row.idempotency_key, status: row.status, projectHash: row.project_hash,
    expectedVersion: row.expected_remote_version, technicalUrl, receipt: row.receipt ? parsePublicationReceipt(row.receipt, technicalUrl,liveBinding) : null,
    liveBinding: row.receipt?.noindex === false && liveBinding ? {...liveBinding,projectHash:row.project_hash}:null };
}
async function complete(row: PublicationRow, receipt: SitePublicationReceipt) {
  if (receipt.lastOperation?.id !== row.idempotency_key || receipt.projectHash !== row.project_hash
    || receipt.version !== row.expected_remote_version + 1) throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
  const result = await supabaseAdmin.from("site_creation_publications").update({ status: "applied", receipt, updated_at: new Date().toISOString() })
    .eq("id", row.id).eq("account_id", row.account_id).in("status", ["pending", "needs_attention"]).select(COLUMNS).maybeSingle();
  dbError(result.error);
  if (result.data) return result.data as unknown as PublicationRow;
  const reread = await supabaseAdmin.from("site_creation_publications").select(COLUMNS).eq("id", row.id).eq("account_id", row.account_id).single();
  dbError(reread.error);
  const current = reread.data as unknown as PublicationRow;
  if (!current || current.status !== "applied" || current.project_hash !== row.project_hash) throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
  return current;
}
export async function readSitePublication(request: Request) {
  const access = await requireSiteAccess(request);
  const currentAssignment = await readCurrentWordPressPoolReservation(access);
  if (!currentAssignment || currentAssignment.status !== "assigned") return { publication: null, remote: null, liveBinding:null };
  const { credentials } = await managedCredentials(access, currentAssignment.id);
  const result = await supabaseAdmin.from("site_creation_publications").select(COLUMNS).eq("account_id", access.accountId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  dbError(result.error);
  let latest = result.data as unknown as PublicationRow | null;
  const liveBinding=await readDomainLiveBinding(access,currentAssignment.id,latest?.project_hash??"0".repeat(64));
  if(latest&&latest.status!=="applied"){
    const permit=await readPermitState(access,latest);
    if(permit&&!permit.postStarted){
      await revalidate(request,access);
      return{publication:dto(latest,credentials.siteUrl,liveBinding),remote:null,liveBinding:null};
    }
  }
  const remote = await remoteState(credentials, request.signal,liveBinding);
  await revalidate(request, access);
  if (latest && latest.status !== "applied" && remote.lastOperation?.id === latest.idempotency_key) latest = await complete(latest, remote);
  if(latest?.status==="applied")await resolveCompleted(access,latest);
  return { publication: latest ? dto(latest, credentials.siteUrl,liveBinding) : null, remote, liveBinding: remote.noindex===false&&liveBinding?{...liveBinding,projectHash:remote.projectHash}:null };
}
/** Resume the account's exact durable intent; a new local preview never replaces it. */
export async function resumeSitePublication(request: Request, id: unknown): Promise<SitePublication> {
  const access = await requireSiteCreationAccess(request), publicationId = siteId(id);
  const stored = await supabaseAdmin.from("site_creation_publications").select(COLUMNS)
    .eq("id", publicationId).eq("account_id", access.accountId).maybeSingle();
  dbError(stored.error);
  const operation = stored.data as unknown as PublicationRow | null;
  if (!operation) throw new SitePublishError("SITE_PUBLISH_CONFLICT");
  await revalidate(request, access);
  return publishSiteProject(request, { project: operation.project, idempotencyKey: operation.idempotency_key, expectedVersion: operation.expected_remote_version });
}
/** Durable intent first, read-only reconciliation next, then exactly one explicit idempotent POST. */
export async function publishSiteProject(request: Request, input: Record<string, unknown>): Promise<SitePublication> {
  const access = await requireSiteCreationAccess(request);
  return publishSiteProjectWithExecution({ access, signal: request.signal, revalidate: async () => {
    await revalidate(request, access);
    await assertSiteCreationAccess(access);
  } }, input);
}

type PublicationExecution = { access: SiteAccess; signal: AbortSignal; revalidate: () => Promise<void> };

/** Private worker entry: the persisted explicit intent and fresh account rights are mandatory. */
export async function publishSiteProjectForRecovery(
  access: SiteAccess, input: Record<string, unknown>, signal: AbortSignal, revalidateAccess: () => Promise<void>,
): Promise<SitePublication> {
  if (typeof revalidateAccess !== "function") throw new SitePublishError("SITE_PUBLISH_INVALID_REQUEST", 400);
  const execution: PublicationExecution = { access, signal, revalidate: async () => {
    signal.throwIfAborted();
    await revalidateAccess();
    await assertSiteCreationAccess(access);
    signal.throwIfAborted();
  } };
  await execution.revalidate();
  return publishSiteProjectWithExecution(execution, input);
}

async function publishSiteProjectWithExecution(execution: PublicationExecution, input: Record<string, unknown>): Promise<SitePublication> {
  const { access, signal } = execution, project = parseGeneratedSite(input.project), idempotencyKey = siteId(input.idempotencyKey);
  if (!project || Buffer.byteLength(JSON.stringify(project)) > SITE_PROJECT_MAX_BYTES || !Number.isSafeInteger(input.expectedVersion) || Number(input.expectedVersion) < 0 || Number(input.expectedVersion) >= 2147483647) throw new SitePublishError("SITE_PUBLISH_INVALID_REQUEST", 400);
  const projectHash = createHash("sha256").update(JSON.stringify(project)).digest("hex");
  const { assignment, credentials } = await managedCredentials(access);
  const liveBinding=await readDomainLiveBinding(access,assignment.id,projectHash);
  // Read an existing intent before asset retention checks. A successful old
  // operation is reconciled by GET and cannot depend on a deleted image.
  const previous = await supabaseAdmin.from("site_creation_publications").select(COLUMNS)
    .eq("account_id", access.accountId).eq("idempotency_key", idempotencyKey).maybeSingle();
  dbError(previous.error);
  const existing = previous.data as unknown as PublicationRow | null;
  if (existing) {
    if(existing.assignment_id!==assignment.id||existing.project_hash!==projectHash||existing.expected_remote_version!==input.expectedVersion)throw new SitePublishError("SITE_PUBLISH_CONFLICT");
    if(existing.status==="applied"){
      await execution.revalidate();await resolveCompleted(access,existing);return dto(existing,credentials.siteUrl,liveBinding);
    }
    const state=await readPermitState(access,existing);
    if(!state||state.postStarted){
      const observed = await remoteState(credentials, signal,liveBinding);
      await execution.revalidate();
      if(observed.lastOperation?.id===existing.idempotency_key){const done=await complete(existing,observed);await resolveCompleted(access,done);return dto(done,credentials.siteUrl,liveBinding);}
    }
  }
  // The read above may settle an already sent legacy operation; starting or
  // replaying any remote write requires an existing publication of this site.
  await requirePublishedFileReference(access,project,signal);
  if (project.visuals?.hero || project.visuals?.gallery.length || project.visuals?.logo || project.video) {
    await assertSiteProjectImages(access.accountId, project, { signal });
    await execution.revalidate();
  }
  const started = await supabaseAdmin.rpc("site_creation_publication_begin", { p_account_id: access.accountId, p_actor_id: access.actorId,
    p_idempotency_key: idempotencyKey, p_project_hash: projectHash, p_project: project, p_expected_remote_version: input.expectedVersion });
  dbError(started.error);
  const operationId = siteId(started.data);
  const stored = await supabaseAdmin.from("site_creation_publications").select(COLUMNS).eq("id", operationId).eq("account_id", access.accountId).single();
  dbError(stored.error);
  const operation = stored.data as unknown as PublicationRow;
  if(!operation||operation.assignment_id!==assignment.id||operation.project_hash!==projectHash||operation.idempotency_key!==idempotencyKey||operation.expected_remote_version!==input.expectedVersion)throw new SitePublishError("SITE_PUBLISH_CONFLICT");
  if(operation.status==="applied"){await execution.revalidate();await resolveCompleted(access,operation);return dto(operation,credentials.siteUrl,liveBinding);}
  await execution.revalidate();
  const granted=await permitRpc("site_creation_publication_permit_acquire",{...permitScope(access,operation),p_request_id:randomUUID()},signal);
  if(granted===null)return dto({...operation,status:"pending"},credentials.siteUrl,liveBinding);
  let permit=parsePermit(granted,operation),markPostAttempted=false;
  try {
    const before = await remoteState(credentials, signal,liveBinding);
    await execution.revalidate();
    if(before.lastOperation?.id===operation.idempotency_key){const done=await complete(operation,before);await resolveCompleted(access,done);return dto(done,credentials.siteUrl,liveBinding);}
    if(before.version!==operation.expected_remote_version)throw new SitePublishError("SITE_PUBLISH_CONFLICT");
    const reconciliationHash=digest({version:1,publicationId:operation.id,assignmentId:operation.assignment_id,idempotencyKey:operation.idempotency_key,projectHash:operation.project_hash,
      expectedVersion:operation.expected_remote_version,technicalUrl:credentials.siteUrl,remote:before});
    await execution.revalidate();await managedCredentials(access,operation.assignment_id);
    const response = await withWordPressRestSession(credentials, { signal }, async session => {
      // Discovery and application-password authentication can take time. Recheck
      // the managed connection and authority after that preflight, before POST.
      // Resolve only the journal's immutable project, then revalidate authority
      // and the live managed connection after the bounded asset reads.
      await assertSiteProjectImages(access.accountId, operation.project, { signal });
      const current = await managedCredentials(access, operation.assignment_id);
      if (current.credentials.siteUrl !== credentials.siteUrl || current.credentials.username !== credentials.username
        || current.credentials.applicationPassword !== credentials.applicationPassword) throw new SitePublishError("SITE_PUBLISH_NOT_PREPARED");
      await execution.revalidate();
      permit=parsePermit(await permitRpc("site_creation_publication_permit_renew",permitFence(access,operation,permit),signal),operation,permit);
      await execution.revalidate();
      // The marker is durable before the HTTP call. A lost marker reply is
      // uncertain too; it cannot free a permit as if no POST had been started.
      markPostAttempted=true;
      permit=parsePermit(await permitRpc("site_creation_publication_permit_assert",{...permitFence(access,operation,permit),p_mark_post:true,p_reconciliation_hash:reconciliationHash},signal),operation,permit);
      await execution.revalidate();signal.throwIfAborted();
      return session.post("inrcy/v1/site", {
        idempotencyKey: operation.idempotency_key, expectedVersion: operation.expected_remote_version, project: operation.project,
      });
    });
    if (response.status !== 200) throw new SitePublishError(response.status === 409 ? "SITE_PUBLISH_CONFLICT" : "SITE_PUBLISH_RECONCILIATION_REQUIRED");
    const receipt = parsePublicationReceipt(response.data, credentials.siteUrl,liveBinding);
    const after = await remoteState(credentials, signal,liveBinding);
    if (JSON.stringify(receipt) !== JSON.stringify(after)) throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
    await execution.revalidate();
    const done=await complete(operation,after);
    parsePermit(await permitRpc("site_creation_publication_permit_release",{...permitFence(access,operation,permit),p_outcome:"completed",p_evidence_hash:digest(after)}),operation,permit);
    return dto(done, credentials.siteUrl,liveBinding);
  } catch (error) {
    try{
      await permitRpc("site_creation_publication_permit_release",{...permitFence(access,operation,permit),p_outcome:markPostAttempted?"unknown":"not_posted",
        p_evidence_hash:digest({publicationId:operation.id,epoch:permit.epoch,stage:markPostAttempted?"post_outcome_unknown":"before_post",code:error instanceof SitePublishError?error.code:"SITE_PUBLISH_RECONCILIATION_REQUIRED"})});
    }catch{ /* The durable permit remains held until scoped reconciliation or expiry. */ }
    // Ambiguous network results retain the same intent and base; GET can reconcile them.
    await supabaseAdmin.from("site_creation_publications").update({ status: "needs_attention", updated_at: new Date().toISOString() })
      .eq("id", operation.id).eq("account_id", access.accountId).eq("status", "pending");
    if (error instanceof SitePublishError||error instanceof SiteApiError) throw error;
    throw new SitePublishError("SITE_PUBLISH_RECONCILIATION_REQUIRED", 503);
  }
}
