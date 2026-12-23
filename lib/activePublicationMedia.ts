import type { SupabaseClient } from "@supabase/supabase-js";

type Usage = "scheduled" | "processing";
type RecordValue = Record<string, unknown>;
const record = (value: unknown) => value && typeof value === "object" ? value as RecordValue : {};
type Media = {
  id?: string;
  storage_path?: string | null;
  canonical_storage_path?: string | null;
  variant_storage_paths?: readonly string[];
};
const MEDIA_FIELDS = [
  "image", "imageAsset", "images", "imagesByChannel", "imagesByPlacement", "imageAssets", "image_assets",
  "video", "videoAsset", "videoByChannel", "videoByPlacement", "videos", "videosByChannel",
  "media", "mediaAsset", "mediaAssets", "mediaFormatVariants", "attachments",
  "mediaId", "mediaIds", "media_id", "storagePath", "storage_path",
  "publishableUrls", "instagramPublishableUrls", "socialFeedPublishableUrls", "siteCardPublishableUrls", "gmbPublishableUrls",
];

// Count + actual row count also covers PostgREST servers whose maximum page
// size is smaller than the requested range. Never authorize a partial scan.
async function scan(read: (start: number, end: number) => PromiseLike<{
  data: RecordValue[] | null; error: unknown; count: number | null;
}>, visit: (row: RecordValue) => void) {
  let start = 0;
  for (;;) {
    const { data, error, count } = await read(start, start + 49);
    if (error) throw error;
    if (!data || (!data.length && count != null && count > start)) {
      throw new Error("active_publication_media_incomplete");
    }
    data.forEach(visit);
    start += data.length;
    if (!data.length || (count != null && start >= count)) break;
  }
}

/**
 * Legacy iNr’Agent schedules carry their sources directly. Booster snapshots
 * instead share library rows via private workspace links. Match identities and
 * exact object paths, never filenames, content hashes or arbitrary post text.
 */
export async function activePublicationMedia(db: SupabaseClient, accountId: string, resolveLinks = true) {
  const references = new Map<string, Usage>();
  const workspaces = new Map<string, Usage>();
  function remember(value: unknown, usage: Usage): void {
    if (Array.isArray(value)) return value.forEach(item => remember(item, usage));
    if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        if (!/^(?:name|fileName|title|caption|description|alt|hash|checksum)$/i.test(key)) remember(item, usage);
      }
      return;
    }
    if (typeof value !== "string" || !value.trim() || /^(?:data|blob):/i.test(value)) return;
    const raw = value.trim();
    references.set(raw, usage);
    if (!/^(?:https?:\/\/|\/)/i.test(raw)) return;
    try {
      const url = new URL(raw, "https://app.inrcy.com");
      const path = decodeURIComponent(url.pathname);
      const mediaId = path.match(/^\/api\/media-library\/items\/([^/]+)\/content$/)?.[1];
      const stored = path.match(/\/storage\/v1\/(?:object|render\/image)\/(?:public|sign|authenticated)\/[^/]+\/(.+)$/)?.[1];
      for (const key of [mediaId, stored, url.searchParams.get("path"), url.searchParams.get("mediaId")]) {
        if (key) references.set(key, usage);
      }
    } catch { /* The unmodified storage key is still indexed. */ }
  }

  function publication(value: unknown, usage: Usage, includeWorkspace = true) {
    const root = record(value);
    const publish = record(root.publishPayload);
    const workspace = String(publish.mediaWorkspaceId || root.mediaWorkspaceId || "").trim();
    if (workspace && includeWorkspace) workspaces.set(workspace, usage);
    for (const payload of [root, publish]) {
      // Older iNr’Agent posts can carry an asset directly on the channel post.
      // Never traverse the post itself as a media object (text, CTA links...).
      for (const source of [payload, payload.post, ...Object.values(record(payload.postByChannel))]) {
        if (!source || typeof source !== "object") continue;
        const fields = record(source);
        for (const key of MEDIA_FIELDS) remember(fields[key], usage);
      }
    }
  }

  await scan((start, end) => db.from("inr_agent_scheduled_actions")
    .select("id,status,payload", { count: "exact" })
    .eq("user_id", accountId).in("status", ["scheduled", "running"])
    .order("id").range(start, end),
  row => publication(row.payload, row.status === "running" ? "processing" : "scheduled"));

  // The source action can be the only record holding the library IDs. Its
  // editable workspace is no longer authoritative after a private snapshot.
  await scan((start, end) => db.from("inr_agent_actions")
    .select("id,payload,image_assets", { count: "exact" })
    .eq("user_id", accountId).eq("status", "scheduled").eq("action_type", "publication")
    .order("id").range(start, end), row => {
    const execution = record(record(row.payload).scheduledExecution);
    const linked = Array.isArray(execution.scheduledActionIds) && execution.scheduledActionIds.length > 0;
    publication(row.payload, "scheduled", !linked);
    remember(row.image_assets, "scheduled");
  });

  // HTTP 202 can mark a schedule done before Booster consumes the media.
  // Preparation clears preparationRequest once the parent and the individual
  // dispatch requests are durable. The parent changes type after dispatch.
  const channelIds = new Set<string>();
  await scan((start, end) => db.from("app_events")
    .select("id,payload", { count: "exact" })
    .eq("user_id", accountId).eq("type", "publish_async_job")
    .order("id").range(start, end), row => {
    const payload = record(row.payload);
    publication(payload, "processing");
    publication(payload.preparationRequest, "processing");
    publication(payload.finalPayloadBase, "processing");
    for (const id of Object.values(record(payload.channelEventIds))) {
      if (typeof id === "string" && id.trim()) channelIds.add(id.trim());
    }
  });

  // A Story or a transformed video may exist only on its channel. Use the
  // active parents' IDs so historical events never enter this scan.
  const targets = [...channelIds];
  for (let i = 0; i < targets.length; i += 40) {
    await scan((start, end) => db.from("app_events")
      .select("id,payload", { count: "exact" })
      .eq("user_id", accountId).eq("type", "publish_async_channel")
      .in("id", targets.slice(i, i + 40))
      .order("id").range(start, end), row => {
      const payload = record(row.payload);
      if (payload.status !== "completed" && payload.status !== "failed") {
        publication(payload.dispatchRequest, "processing");
      }
    });
  }

  // Limit the URL size independently of the number of schedules / media in
  // a bulk delete. A reference to the editable source workspace is not a link.
  const ids = resolveLinks ? [...workspaces.keys()] : [];
  for (let i = 0; i < ids.length; i += 40) {
    await scan((start, end) => db.from("publication_workspace_media")
      .select("workspace_id,media_id,publication_workspaces!inner(account_id),pro_media_library!inner(user_id,storage_path)", { count: "exact" })
      .eq("publication_workspaces.account_id", accountId)
      .eq("pro_media_library.user_id", accountId)
      .in("workspace_id", ids.slice(i, i + 40))
      .order("workspace_id").order("media_id").range(start, end), row => {
      const usage = workspaces.get(String(row.workspace_id));
      if (!usage) return;
      remember(row.media_id, usage);
      const media = Array.isArray(row.pro_media_library) ? row.pro_media_library[0] : row.pro_media_library;
      remember(record(media).storage_path, usage);
    });
  }
  return {
    workspace: (id: string) => workspaces.get(id),
    media(item: Media) {
      for (const ref of [item.id, item.storage_path, item.canonical_storage_path, ...(item.variant_storage_paths || [])]) {
        if (ref && references.has(ref)) return references.get(ref);
      }
      return undefined;
    },
  };
}
