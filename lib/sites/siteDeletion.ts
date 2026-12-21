import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SiteApiError, type SiteAccess } from "./access";
import { readGenerationWindow, requireSiteCreationAccess } from "./creationAccess";
import { siteProfessionalPublicationEnabled } from "./siteProfessionalPublicationPolicy";
import { staticSiteHash, staticSiteUuid } from "./siteStaticContracts";
import { canDeleteStaticSite, deleteStaticSiteFiles, getStaticHost } from "./siteStaticHost";

const blocked = {
  no_site: "SITE_DELETE_CONFLICT", conflict: "SITE_DELETE_CONFLICT", busy: "SITE_DELETE_BUSY",
  domain: "SITE_DELETE_DOMAIN", billing: "SITE_DELETE_BILLING", wordpress: "SITE_DELETE_WORDPRESS",
  host: "SITE_DELETE_HOST", disabled: "SITE_DELETE_DISABLED",
} as const;
type Block = keyof typeof blocked;
type Command = { projectId: string; version: string; operationId: string };
type Publication = { hostId: string; siteId: string; publicationId: string; manifestHash: string; technicalUrl: string; version: number };
type Receipt = { deleted: true; accountId: string; siteId: string; operationId: string; version: number };
type State = {
  projectId: string | null; version: string | null; operationId: string | null;
  deleted: boolean; allowed: boolean; reason: Block | null; host: Publication | null;
};

export class SiteDeletionError extends Error {
  constructor(readonly code: (typeof blocked)[Block] | "SITE_DELETE_UNCONFIRMED", readonly status = 409) { super(code); }
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const project = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 120 && id.trim() === id && !/\p{Cc}/u.test(id);
const operation = (id: unknown): id is string => staticSiteUuid(id) && id.toLowerCase() === id && id !== "00000000-0000-0000-0000-000000000000";
const block = (value: unknown): value is Block => typeof value === "string" && Object.hasOwn(blocked, value);
function unavailable(): never { throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503); }

function parseCommand(body: Record<string, unknown>): Command {
  const { projectId, version, operationId } = body;
  if (Object.keys(body).length !== 4 || body.confirm !== true || !project(projectId) || !staticSiteHash(version) || !operation(operationId)) {
    throw new SiteApiError("SITE_INVALID_REQUEST");
  }
  return { projectId, version, operationId };
}

function parsePublication(value: unknown): Publication | null {
  if (value === null) return null;
  if (!object(value)) unavailable();
  const { hostId, siteId, publicationId, manifestHash, technicalUrl, version } = value;
  if (typeof hostId !== "string" || !hostId || !staticSiteUuid(siteId) || !staticSiteUuid(publicationId) || !staticSiteHash(manifestHash)
    || typeof technicalUrl !== "string" || !Number.isSafeInteger(version) || Number(version) < 1) unavailable();
  return { hostId, siteId, publicationId, manifestHash, technicalUrl, version: Number(version) };
}

function parseState(value: unknown, accountId: string, command: Command | null): State {
  if (!object(value) || value.accountId !== accountId) unavailable();
  const { projectId, version, operationId, reason, deleted, allowed } = value;
  if ((projectId !== null && !project(projectId)) || (version !== null && !staticSiteHash(version)) || (operationId !== null && !operation(operationId))
    || typeof deleted !== "boolean" || typeof allowed !== "boolean" || (reason !== null && !block(reason))
    || (allowed || deleted ? reason !== null || !projectId || !version : !reason)) unavailable();
  const host = parsePublication(value.host);
  if (deleted && (allowed || host || !command || operationId !== command.operationId || version !== command.version || projectId !== command.projectId)) unavailable();
  return { projectId, version, operationId, reason, deleted, allowed, host };
}

// The RPC restricts deletion to the current owner, locks the project and rechecks
// commercial/domain exclusions. It only clears the workspace on a verified finish.
async function transition(access: SiteAccess, signal: AbortSignal, action: "read" | "begin" | "finish", command: Command | null = null, receipt: Receipt | null = null): Promise<State> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  deadline.throwIfAborted();
  const { data, error } = await supabaseAdmin.rpc("inrcy_site_generated_deletion", {
    p_account_id: access.accountId, p_actor_id: access.actorId, p_action: action,
    p_project_id: command?.projectId ?? null, p_version: command?.version ?? null, p_operation_id: command?.operationId ?? null, p_receipt: receipt,
  }).abortSignal(deadline);
  deadline.throwIfAborted();
  if (error) {
    switch (error.message) {
      case "SITE_ACCESS_DENIED": case "SITE_ADMIN_PILOT_SCOPE_DENIED": throw new SiteApiError("SITE_ACCESS_DENIED", 403);
      case "SITE_INVALID_REQUEST": throw new SiteApiError("SITE_INVALID_REQUEST");
      case "SITE_DELETE_DOMAIN_PROTECTED": throw new SiteDeletionError(blocked.domain);
      case "SITE_DELETE_BUSY": throw new SiteDeletionError(blocked.busy);
      case "SITE_DELETE_CONFLICT": throw new SiteDeletionError(blocked.conflict);
      default: unavailable();
    }
  }
  return parseState(data, access.accountId, command);
}

function exclusion(access: SiteAccess, state: State): Block | null {
  if (!state.allowed) return state.reason ?? "conflict";
  const { host } = state;
  if (!host) return null;
  if (!access.canManageInfrastructure && !siteProfessionalPublicationEnabled()) return "disabled";
  try {
    if (!canDeleteStaticSite(host.hostId) || getStaticHost(host.hostId).getTechnicalUrl(host.siteId) !== host.technicalUrl) return "host";
  } catch { return "host"; }
  return null;
}

export async function readSiteDeletion(access: SiteAccess, signal: AbortSignal) {
  const state = await transition(access, signal, "read");
  let reason = exclusion(access, state);
  const timing = reason ? null : await readGenerationWindow(access, signal);
  if (!reason && !timing) unavailable();
  if (timing?.pending) reason = "busy";
  return {
    ok: true, accountId: access.accountId, projectId: state.projectId, version: state.version, operationId: state.operationId,
    allowed: !reason, reason, published: !!state.host, siteUrl: reason ? null : state.host?.technicalUrl ?? null,
    nextEligibleAt: timing?.nextEligibleAt ?? null,
  };
}

function checkScope(access: SiteAccess, state: State, command: Command, reserved: boolean) {
  const reason = exclusion(access, state);
  if (reason) throw new SiteDeletionError(blocked[reason], reason === "host" ? 503 : reason === "disabled" ? 403 : 409);
  if (state.projectId !== command.projectId || state.version !== command.version || state.host?.publicationId === command.operationId
    || (reserved || state.operationId) && state.operationId !== command.operationId) {
    throw new SiteDeletionError(blocked.conflict);
  }
}

export async function deleteGeneratedSite(request: Request, access: SiteAccess, body: Record<string, unknown>) {
  const command = parseCommand(body);
  const { accountId } = access, { operationId, projectId } = command, { signal } = request;
  const success = { ok: true, deleted: true, accountId, projectId, operationId };
  // A lost response can be replayed after the path was reset, even if a different
  // project has been created since. Only a matching durable receipt authorizes it.
  const current = await transition(access, signal, "read", command);
  if (current.deleted) return success;
  checkScope(access, current, command, false);
  const fresh = await requireSiteCreationAccess(request);
  if (fresh.accountId !== accountId || fresh.actorId !== access.actorId || fresh.canManageInfrastructure !== access.canManageInfrastructure) {
    throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  }
  const reserved = await transition(access, signal, "begin", command);
  if (reserved.deleted) return success;
  checkScope(fresh, reserved, command, true);
  const { host } = reserved;
  if (JSON.stringify(host) !== JSON.stringify(current.host)) throw new SiteDeletionError(blocked.conflict);
  let receipt: Receipt | null = null;
  try {
    if (host) {
      const { siteId, version, publicationId, manifestHash } = host;
      const result = await deleteStaticSiteFiles(host.hostId, { siteId, accountId, operationId, expectedVersion: version, publicationId, manifestHash }, signal);
      if (result?.deleted !== true || result.siteId !== siteId || result.accountId !== accountId || result.operationId !== operationId || result.version !== version) unavailable();
      receipt = { deleted: true, siteId, accountId, operationId, version };
    }
    const final = await transition(access, signal, "finish", command, receipt);
    if (!final.deleted) unavailable();
    return success;
  } catch {
    // Never release a reservation once the host or the commit may have acted.
    // Retry with this same operationId to recover either receipt safely.
    throw new SiteDeletionError("SITE_DELETE_UNCONFIRMED", 503);
  }
}
