import { randomUUID } from "node:crypto";
import { requireSiteAccess, requireSiteMutation, readSiteBody, siteError, siteId, siteJson, siteVersion, SiteApiError } from "@/lib/sites/access";
import { inspectWordPressConnection, normalizeWordPressSiteUrl } from "@/lib/sites/wordpress";
import { encryptSiteCredentials, siteEncryptionReady } from "@/lib/sites/credentials";
import { assertWordPressExpected, deleteWordPressConnection, readWordPressStoredConnection, saveWordPressConnection, wordPressConnectionDto } from "@/lib/sites/store";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    try {
      const stored = await readWordPressStoredConnection(access.accountId);
      const ready = siteEncryptionReady();
      return siteJson({ ok: true, accountId: access.accountId, persistence: { ready, code: ready ? null : "SITE_ENCRYPTION_UNAVAILABLE" },
        connection: stored ? wordPressConnectionDto(stored) : null, canManageInfrastructure: access.canManageInfrastructure });
    } catch (error) {
      if (!(error instanceof SiteApiError) || error.code !== "SITE_STORAGE_UNAVAILABLE") throw error;
      return siteJson({ ok: true, accountId: access.accountId, persistence: { ready: false, code: error.code }, connection: null, canManageInfrastructure: access.canManageInfrastructure });
    }
  } catch (error) { return siteError(error); }
}
export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    if (!siteEncryptionReady()) throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503);
    const body = await readSiteBody(request);
    const expectedId = body.expectedConnectionId === null ? null : siteId(body.expectedConnectionId);
    const expectedVersion = body.expectedVersion === null ? null : siteVersion(body.expectedVersion);
    if (typeof body.username !== "string" || typeof body.applicationPassword !== "string") throw new SiteApiError("SITE_INVALID_CREDENTIALS");
    const siteUrl = normalizeWordPressSiteUrl(body.siteUrl);
    const current = await readWordPressStoredConnection(access.accountId);
    assertWordPressExpected(current, expectedId, expectedVersion);
    const id = current?.id ?? randomUUID();
    const credentials = { siteUrl, username: body.username, applicationPassword: body.applicationPassword };
    const inspection = await inspectWordPressConnection(credentials, { signal: request.signal, onboarding:true });
    // Recheck authority after the remote operation; the save also compares the row version atomically.
    await requireSiteAccess(request);
    const encrypted = encryptSiteCredentials({ provider: "wordpress", accountId: access.accountId, connectionId: id }, credentials);
    const connection = await saveWordPressConnection({ ...access, id, encrypted, inspection, expected: current });
    return siteJson({ ok: true, connection });
  } catch (error) { return siteError(error); }
}
export async function DELETE(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request);
    await deleteWordPressConnection(access.accountId, siteId(body.id), siteVersion(body.version));
    return siteJson({ ok: true, disconnected: true });
  } catch (error) { return siteError(error); }
}
