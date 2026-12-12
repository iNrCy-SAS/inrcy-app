import "server-only";
import { createHash } from "node:crypto";
import { SiteApiError, type SiteAccess } from "./access";
import { siteAdminDatabase } from "./siteAdminDatabase";
import type { SiteGeneratedProject } from "./generationContracts";

async function baseRpc(name: string, access: SiteAccess, args: Record<string,unknown>, signal: AbortSignal) {
  const result = await siteAdminDatabase.rpc(name,{ p_account_id:access.accountId,p_actor_id:access.actorId,...args })
    .abortSignal(AbortSignal.any([signal,AbortSignal.timeout(15000)]));
  if (result.error) {
    if (result.error.message === "SITE_BASE_ALREADY_EXISTS") throw new SiteApiError("SITE_BASE_ALREADY_EXISTS",409);
    if (result.error.message === "SITE_GENERATION_JOURNAL_ACCESS_DENIED") throw new SiteApiError("SITE_ACCESS_DENIED",403);
    throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
  }
  return result.data;
}

export async function assertSiteBaseProject(access: SiteAccess, project: SiteGeneratedProject, signal: AbortSignal) {
  if (project.importSource && project.importSource.accountId !== access.accountId) throw new SiteApiError("SITE_BASE_ALREADY_EXISTS",409);
  const verified = await baseRpc("site_base_project_assert",access,{p_project_id:project.id,p_import_hash:project.importSource?.sourceHash ?? null,p_pages:project.pages.length},signal);
  if (verified !== true) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
}

export async function claimImportedSiteBase(access: SiteAccess, project: SiteGeneratedProject, sourceHash: string, signal: AbortSignal) {
  const args = {p_source_hash:sourceHash,p_candidate_id:project.id,p_pages:project.pages.length};
  let projectId = await baseRpc("site_base_import_claim",access,{...args,p_existing_only:true},signal);
  if (projectId === null) {
    await (await import("./sitePageSubscription")).requireSitePageEntitlement(access.accountId,project.pages.length);
    projectId = await baseRpc("site_base_import_claim",access,{...args,p_existing_only:false},signal);
  }
  if (typeof projectId !== "string" || !/^import-[a-f0-9]{32}$/u.test(projectId)) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
  return projectId;
}

export async function authorizeSiteBaseRevision(access: SiteAccess, project: SiteGeneratedProject, pages: number, journalId: string, signal: AbortSignal) {
  await assertSiteBaseProject(access,project,signal);
  if (pages > project.pages.length) await (await import("./sitePageSubscription")).requireSitePageEntitlement(access.accountId,pages);
  const sourceHash = createHash("sha256").update(JSON.stringify(project)).digest("hex");
  const allowed = await baseRpc("site_base_revision_authorize",access,{p_journal_id:journalId,p_project_id:project.id,p_source_hash:sourceHash,p_pages:pages},signal);
  if (allowed !== true) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
}
