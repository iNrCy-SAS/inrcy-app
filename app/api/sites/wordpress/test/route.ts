import { requireSiteAccess, requireSiteMutation, readSiteBody, siteError, siteId, siteJson, siteVersion, SiteApiError } from "@/lib/sites/access";
import { inspectWordPressConnection, type WordPressCredentials } from "@/lib/sites/wordpress";
import { decryptSiteCredentials, siteEncryptionReady } from "@/lib/sites/credentials";
import { assertWordPressExpected, readWordPressStoredConnection, saveWordPressConnection } from "@/lib/sites/store";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    if (!siteEncryptionReady()) throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503);
    const body = await readSiteBody(request);
    const id = siteId(body.id), version = siteVersion(body.version);
    const current = await readWordPressStoredConnection(access.accountId, true);
    if (!current) throw new SiteApiError("SITE_NOT_CONNECTED", 404);
    assertWordPressExpected(current, id, version);
    if (!current.credential_enc) throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503);
    const credentials = decryptSiteCredentials<WordPressCredentials>({ provider: "wordpress", accountId: access.accountId, connectionId: id }, current.credential_enc);
    const inspection = await inspectWordPressConnection(credentials, { signal: request.signal, onboarding:true });
    await requireSiteAccess(request);
    const connection = await saveWordPressConnection({ ...access, id, encrypted: current.credential_enc, inspection, expected: current });
    return siteJson({ ok: true, connection });
  } catch (error) { return siteError(error); }
}
