import "server-only";
import type { AiMediaLibraryPickerItem } from "./aiMediaGenerationContracts.ts";
import { inrAgentLibraryOrigin } from "./inrAgentLibraryImages.ts";
import type { InrAgentMediaFormat, InrAgentMediaFormatPlan } from "./inrAgentMediaFormats.ts";
import { assistantActionFingerprint, createAssistantActionPreview, verifyAssistantActionPreview } from "./inrAssistantActionPreview.ts";
import { INR_MEDIA_PUBLICATION_MAX_IMAGE_COUNT } from "./mediaRules.ts";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

type Kind = "image" | "video";
type ByFormat<T> = Partial<Record<InrAgentMediaFormat, T[]>>;
type Row = Pick<AiMediaLibraryPickerItem,
  "id" | "bucket_name" | "storage_path" | "original_file_name" | "media_type" | "mime_type" |
  "size_bytes" | "title" | "width" | "height" | "duration_seconds">;

export type InrAgentMediaRecoveryScope = {
  accountId: string; actorUserId: string; actionId: string; channel: string; requestedScope: string;
  mediaKind: Kind; expectedCount: number; formatPlan: InrAgentMediaFormatPlan;
  fallbackImagePlan: InrAgentMediaFormatPlan; videoDurationSeconds?: number;
};

const PURPOSE = "inr_agent_media_recovery";
const MEDIA_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/** Match the complete generation plan, including order within each series. */
function references(scope: InrAgentMediaRecoveryScope, kind: Kind, values: Record<string, unknown>) {
  const plan = kind === scope.mediaKind ? scope.formatPlan : scope.fallbackImagePlan;
  const count = scope.expectedCount;
  if (!scope.accountId || !scope.actorUserId || !scope.actionId || !scope.channel ||
      !["channel", "publication"].includes(scope.requestedScope) ||
      scope.formatPlan.kind !== scope.mediaKind || plan.kind !== kind || plan.version !== 1 ||
      (kind !== scope.mediaKind && !(scope.mediaKind === "video" && kind === "image")) ||
      !Number.isInteger(count) || count < 1 || count > (scope.mediaKind === "video" ? 1 : INR_MEDIA_PUBLICATION_MAX_IMAGE_COUNT) ||
      !plan.formats.includes(plan.defaultFormat) || Object.keys(values).length !== plan.formats.length ||
      !Object.keys(plan.byChannel).length || Object.values(plan.byChannel).some(format => !plan.formats.includes(format))) return null;
  const unique = new Set<string>();
  const byFormat: ByFormat<string> = {};
  for (const format of plan.formats) {
    const ids = values[format];
    if (!["portrait", "story", "landscape", "square"].includes(format) || !Array.isArray(ids) || ids.length !== count) return null;
    const ordered: string[] = [];
    for (const id of ids) {
      if (typeof id !== "string" || !MEDIA_ID.test(id) || unique.has(id.toLowerCase())) return null;
      unique.add(id.toLowerCase());
      ordered.push(id.toLowerCase());
    }
    byFormat[format] = ordered;
  }
  return { ids: [...unique], byFormat, formats: plan.formats };
}

export function createInrAgentMediaRecovery(
  scope: InrAgentMediaRecoveryScope,
  byFormat: ByFormat<{ id?: string | null; kind?: string | null }>,
): string | null {
  try {
    const items = Object.values(byFormat).flat();
    const kind = items[0]?.kind;
    if ((kind !== "image" && kind !== "video") || items.some(item => item.kind !== kind)) return null;
    const refs = references(scope, kind, Object.fromEntries(
      Object.entries(byFormat).map(([format, media]) => [format, media.map(item => item.id)]),
    ));
    if (!refs) return null;
    // The preview is signed, not encrypted. Never include a path, URL, title or prompt.
    return createAssistantActionPreview({
      accountId: scope.accountId, actorUserId: scope.actorUserId, targetId: scope.actionId,
      kind: PURPOSE, fingerprint: assistantActionFingerprint({ scope, kind }), patch: refs.byFormat,
    }).token;
  } catch {
    // Signing is optional. A conflict still leaves the accepted items in the library.
    return null;
  }
}

export async function readInrAgentMediaRecovery(
  scope: InrAgentMediaRecoveryScope, token: unknown,
): Promise<ByFormat<Row> | null> {
  if (typeof token !== "string" || token.length > 24_000 || token.split(".").length !== 2) return null;
  const preview = verifyAssistantActionPreview(token, { accountId: scope.accountId, actorUserId: scope.actorUserId, kind: PURPOSE });
  if (!preview || preview.targetId !== scope.actionId) return null;
  const kind = scope.mediaKind === "video" && preview.fingerprint === assistantActionFingerprint({ scope, kind: "image" })
    ? "image" : scope.mediaKind;
  if (preview.fingerprint !== assistantActionFingerprint({ scope, kind })) return null;
  const refs = references(scope, kind, preview.patch);
  if (!refs) return null;

  try {
    const { data, error } = await supabaseAdmin.from("pro_media_library")
      .select("id,user_id,bucket_name,storage_path,original_file_name,media_type,mime_type,size_bytes,title,width,height,duration_seconds,source,is_active,upload_status,original_deleted_at")
      .eq("user_id", scope.accountId).eq("source", "ai_media_generation").eq("bucket_name", "inrcy-pro-media")
      .eq("is_active", true).eq("upload_status", "uploaded").is("original_deleted_at", null)
      .eq("media_type", kind).in("id", refs.ids);
    if (error || !data || data.length !== refs.ids.length) return null;
    const found = new Map<string, Row>();
    for (const row of data) {
      if (!refs.ids.includes(row.id) || found.has(row.id) || row.user_id !== scope.accountId ||
          row.media_type !== kind || row.is_active !== true || row.upload_status !== "uploaded" ||
          row.original_deleted_at !== null || inrAgentLibraryOrigin(row) !== "ai" ||
          !Number.isSafeInteger(row.size_bytes) || row.size_bytes <= 0 ||
          row.mime_type !== (kind === "image" ? "image/jpeg" : "video/mp4")) return null;
      found.set(row.id, row);
    }
    const restored: ByFormat<Row> = {};
    for (const format of refs.formats) restored[format] = refs.byFormat[format]!.map(id => found.get(id)!);
    return restored;
  } catch {
    return null;
  }
}
