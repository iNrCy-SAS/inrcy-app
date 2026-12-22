import "server-only";

import { studioMusicCredit } from "@/lib/epidemicCredit";
import { buildMediaLibraryContentUrl } from "@/lib/mediaLibraryContentUrl";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export async function resolveStudioMusicDownloads(activeUserId: string, ids: string[]) {
  const { data, error } = await supabaseAdmin.from("pro_media_library")
    .select("id,bucket_name,storage_path,source,media_type,soundtrack:media_metadata->soundtrack")
    .eq("user_id", activeUserId).eq("media_type", "video").eq("is_active", true).in("id", ids);
  if (error) throw error;
  const links = new Map<string, { bucket: string; path: string; href: string | null }>();
  for (const row of data ?? []) {
    if (!studioMusicCredit(row)) continue;
    const url = buildMediaLibraryContentUrl(row.id);
    links.set(row.id, { bucket: row.bucket_name, path: row.storage_path, href: url && url + "&download=1" });
  }
  return links;
}
