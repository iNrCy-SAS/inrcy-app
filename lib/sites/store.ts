import "server-only";
import { withSiteSignal } from "./siteOperationSignal";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { SiteApiError } from "./access";
import type { SiteWordPressConnection } from "./contracts";
import type { WordPressConnectionInspection } from "./wordpress";

export type WordPressStoredConnection = {
  id: string; account_id: string; snapshot: WordPressConnectionInspection; version: number; credential_enc?: string;
};
function databaseError(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.message === "SITE_POOL_CONFLICT") throw new SiteApiError("SITE_CONFLICT", 409);
  if (error.code === "23505" || error.code === "23503") throw new SiteApiError("SITE_CONFLICT", 409);
  throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
}
export function wordPressConnectionDto(row: WordPressStoredConnection): SiteWordPressConnection {
  const info = row.snapshot;
  return {
    id: row.id, version: row.version, status: "connected", siteUrl: info.siteUrl, siteName: info.siteName,
    connectedAs: info.connectedAs.name, checkedAt: info.checkedAt,
    capabilities: { readPages: info.capabilities.readPages, editPages: info.capabilities.editPages,
      publishPages: info.capabilities.publishPages, uploadMedia: info.capabilities.uploadMedia, manageOptions: info.capabilities.manageOptions },
    totals: { pages: info.inventory.pages.total, posts: info.inventory.posts.total, media: info.inventory.media.total },
    lastErrorCode: null,
  };
}
export async function readWordPressStoredConnection(accountId: string, includeSecret = false, signal?: AbortSignal): Promise<WordPressStoredConnection | null> {
  const result = await withSiteSignal(supabaseAdmin.from("site_wordpress_connections")
    .select(includeSecret ? "id,account_id,snapshot,version,credential_enc" : "id,account_id,snapshot,version")
    .eq("account_id", accountId), signal).maybeSingle();
  signal?.throwIfAborted();
  databaseError(result.error);
  return result.data as unknown as WordPressStoredConnection | null;
}
export function assertWordPressExpected(current: WordPressStoredConnection | null, id: string | null, version: number | null) {
  if (current ? current.id !== id || current.version !== version : id !== null || version !== null) throw new SiteApiError("SITE_CONFLICT", 409);
}
export async function saveWordPressConnection(input: {
  accountId: string; actorId: string; id: string; expected: WordPressStoredConnection | null;
  encrypted: string; inspection: WordPressConnectionInspection;
}): Promise<SiteWordPressConnection> {
  const patch = { credential_enc: input.encrypted, snapshot: input.inspection, updated_at: new Date().toISOString(), version: (input.expected?.version ?? 0) + 1 };
  const query = input.expected
    ? supabaseAdmin.from("site_wordpress_connections").update(patch).eq("account_id", input.accountId).eq("id", input.expected.id).eq("version", input.expected.version)
    : supabaseAdmin.from("site_wordpress_connections").insert({ ...patch, id: input.id, account_id: input.accountId, created_by: input.actorId });
  const result = await query.select("id,account_id,snapshot,version").maybeSingle();
  databaseError(result.error);
  if (!result.data) throw new SiteApiError("SITE_CONFLICT", 409);
  return wordPressConnectionDto(result.data as unknown as WordPressStoredConnection);
}
export async function deleteWordPressConnection(accountId: string, id: string, version: number) {
  const result = await supabaseAdmin.from("site_wordpress_connections").delete().eq("account_id", accountId).eq("id", id).eq("version", version).select("id").maybeSingle();
  databaseError(result.error);
  if (!result.data) throw new SiteApiError("SITE_CONFLICT", 409);
}
