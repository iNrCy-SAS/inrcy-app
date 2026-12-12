import "server-only";
import { isSiteAdminPilotConfigured, isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";
import { professionalSiteCreationEnabled } from "./siteProfessionalCreation";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { SITE_PROJECT_MAX_BYTES } from "./siteProjectLimits";
import { createHash } from "node:crypto";
import { getCurrentInrcyAccountScope } from "@/lib/multicompte/server";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { siteId, SiteApiError, type SiteAccess } from "./access";
import { requireSiteCreationAccess } from "./creationAccess";
import { parseGeneratedSite } from "./generatedProject";
import { isLegacyFileSite } from "./siteImportComposition";
import { readPublishedSiteImport } from "./sitePublishedImport";
import { parseSitePreflightDomainContext, parseSitePreflightDraft, preflightHash, preflightVersion, type SitePreflightDraft } from "./preflightDraftContracts";

const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const unavailable = () => new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
function dbError(error: { message?: string } | null) {
  if (!error) return;
  const code = error.message;
  if (code === "SITE_BASE_ALREADY_EXISTS") throw new SiteApiError("SITE_BASE_ALREADY_EXISTS",409);
  throw code === "SITE_DRAFT_INVALID_REQUEST" ? new SiteApiError("SITE_INVALID_REQUEST", 400)
    : code === "SITE_DRAFT_CONFLICT" ? new SiteApiError("SITE_CONFLICT", 409)
    : code === "SITE_DRAFT_ACCESS_DENIED" || code === "SITE_GENERATION_JOURNAL_ACCESS_DENIED" ? new SiteApiError("SITE_ACCESS_DENIED", 403) : unavailable();
}
/** Historical project reads require the authenticated account membership, never a paid creation right. */
export async function requireSiteDraftReadAccess(request: Request): Promise<SiteAccess> {
  if (!isSiteAdminPilotConfigured() && !professionalSiteCreationEnabled()) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  let current;
  try { current = await getCurrentInrcyAccountScope(); } catch { throw new SiteApiError("SITE_ACCESS_DENIED", 403); }
  if (!current) throw new SiteApiError("SITE_AUTH_REQUIRED", 401);
  const accountId = siteId(current.scope.activeAccount.id), actorId = siteId(current.user.id);
  if (request.headers.get("X-Inrcy-Account-Id") !== accountId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  if (isSiteAdminPilotAccount(accountId) ? !await isSiteAdminPilotIdentityAllowed(accountId,actorId) : !professionalSiteCreationEnabled()) throw new SiteApiError("SITE_ACCESS_DENIED",403);
  return { accountId, actorId, canManageInfrastructure: false };
}
async function revalidate(request: Request, access: SiteAccess, creation: boolean) {
  request.signal.throwIfAborted();
  const fresh = await (creation ? requireSiteCreationAccess(request) : requireSiteDraftReadAccess(request));
  if (fresh.accountId !== access.accountId || fresh.actorId !== access.actorId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
}
function checked(value: unknown): SitePreflightDraft {
  const draft = parseSitePreflightDraft(value);
  if (!draft || sha(JSON.stringify(draft.project)) !== draft.projectHash) throw unavailable();
  return draft;
}
/** Copy only, including generation/import before domain choice. This RPC cannot allocate a reserve, create a demand/job, generate media or publish. */
export async function saveSitePreflightDraft(request: Request, body: Record<string, unknown>) {
  const access = await requireSiteCreationAccess(request), draftKey = siteId(body.draftKey), prepareKey = siteId(body.prepareKey), publicationKey = siteId(body.publicationKey);
  const project = parseGeneratedSite(body.project), domainContext = body.domainContext === null ? null : parseSitePreflightDomainContext(body.domainContext);
  const expectedVersion = body.publicationExpectedVersion == null ? null : body.publicationExpectedVersion;
  if (!project || !Object.hasOwn(body, "domainContext") || body.domainContext !== null && !domainContext
    || !preflightHash(body.projectHash) || !preflightVersion(body.expectedDraftVersion)
    || expectedVersion !== null && !preflightVersion(expectedVersion)) throw new SiteApiError("SITE_INVALID_REQUEST", 400);
  const serialized = JSON.stringify(project);
  if (Buffer.byteLength(serialized) > SITE_PROJECT_MAX_BYTES || sha(serialized) !== body.projectHash) throw new SiteApiError("SITE_INVALID_REQUEST", 400);
  await revalidate(request, access, true);
  const response = await supabaseAdmin.rpc("site_creation_draft_save", {
    p_account_id: access.accountId, p_actor_id: access.actorId, p_draft_key: draftKey, p_prepare_key: prepareKey,
    p_expected_draft_version: body.expectedDraftVersion, p_project_serialized: serialized, p_project_hash: body.projectHash,
    p_domain_context: domainContext, p_publication_key: publicationKey, p_publication_expected_version: expectedVersion,
  }).abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(15000)]));
  dbError(response.error);
  const draft = checked(response.data);
  if (draft.draftKey !== draftKey || draft.prepareKey !== prepareKey || draft.publicationKey !== publicationKey || draft.projectHash !== body.projectHash
    || JSON.stringify(draft.domainContext) !== JSON.stringify(domainContext) || expectedVersion !== null && draft.publicationExpectedVersion !== expectedVersion) throw unavailable();
  await revalidate(request, access, true);
  return { accountId: access.accountId, draft };
}
export async function readSitePreflightDraft(request: Request) {
  const access = await requireSiteDraftReadAccess(request), params = new URL(request.url).searchParams;
  const draftKey = params.has("draftKey") ? siteId(params.get("draftKey")) : null, prepareKey = params.has("prepareKey") ? siteId(params.get("prepareKey")) : null;
  const response = await supabaseAdmin.rpc("site_creation_draft_read", {
    p_account_id: access.accountId, p_actor_id: access.actorId,
    p_draft_key: draftKey, p_prepare_key: prepareKey,
  }).abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(15000)]));
  dbError(response.error); await revalidate(request, access, false);
  const draft = response.data == null ? null : checked(response.data);
  if (draft && (draftKey !== null && draft.draftKey !== draftKey || prepareKey !== null && draft.prepareKey !== prepareKey)) throw unavailable();
  if (!draftKey && !prepareKey && draft && isLegacyFileSite(draft.project)) {
    // Keep an existing live site's subsequent revisions editable. File history
    // alone cannot establish that this account actually published the project.
    const published = await readPublishedSiteImport(access,draft.project.id,request.signal);
    await revalidate(request,access,false);
    if (!published || published.id !== draft.project.id) return {accountId:access.accountId,draft:null};
    return {accountId:access.accountId,draft,publishedFileProjectId:published.id};
  }
  return { accountId: access.accountId, draft };
}
