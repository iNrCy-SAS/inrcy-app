import { requiresPremiumSocialAccess } from "@/lib/premiumSocialTypes";
import { inrAgentChannelMediaSelection } from "@/lib/inrAgentChannelMedia";
import { filterInrAgentPublicationChannels, pendingInrAgentPublicationChannels, unvalidatedInrAgentPublicationChannels } from "@/lib/inrAgentPublicationChannelSelection";
import { readInrAgentThreadsPublicationSettings, projectInrAgentThreadsPublishPayload } from "@/lib/inrAgentThreadsPublication";
import { isMetaChannelPilotEnabledForActorAndAccount, metaChannelPilotDeniedResponse } from "@/lib/metaChannelRolloutServer";
import { canonicalSiteWebChannel } from "@/lib/siteWebChannel";
import { normalizeCtaCallPhones } from "@/lib/ctaPhoneNumbers";
import { NextResponse } from "next/server";
import { normalizeRichMailHtmlForSend } from "@/lib/mailRichText";
import { normalizeBoosterSoundtrackByChannel, normalizeBoosterSoundtrackId } from "@/lib/boosterSoundtracks";
import { normalizeSoundtrackStarts, selectedSoundtrackStarts, type SoundtrackStartMsByChannel } from "@/lib/publicationSoundtrackStart";
import { POST as publishNowBooster } from "@/app/api/booster/publish-now/route";
import { buildVideoSettingsByChannel } from "@/lib/boosterVideoSettings";
import { inrAgentChannelImages } from "@/lib/inrAgentMediaFormats";
import { prepareInrAgentPublicationImages } from "@/lib/inrAgentMediaPreparation";
import { getPublicationMaxImageCountForChannel } from "@/lib/mediaRules";
import { ensureInrAgentMediaFormats } from "@/lib/inrAgentMediaFormatGeneration";
import { POST as createCrmCampaign } from "@/app/api/crm/campaigns/route";
import { requireUser } from "@/lib/requireUser";
import { enforceRateLimit } from "@/lib/rateLimit";
import { rowToInrAgentAction } from "@/lib/inrAgentActions";
import { buildAbsoluteStorageContentUrl } from "@/lib/storageContentUrl";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { captureApiException } from "@/lib/observability/sentry";
import { withApi } from "@/lib/observability/withApi";
import { getSimpleFrenchErrorMessage } from "@/lib/userFacingErrors";
import {
  getDashboardEditionForAuthUser,
  premiumRequiredApiResponse,
} from "@/lib/dashboardEditionServer";
import { isStandardAgentActionDescriptor } from "@/lib/standardAgentPolicy";
import type { BoosterCtaMode } from "@/lib/boosterCta";
import {
  applySafePreferredCta,
  normalizeCtaPhone,
  normalizeCtaWebsiteUrl,
} from "@/lib/boosterCtaPreferences";
import { loadBoosterCtaDefaults } from "@/lib/boosterCtaDefaultsServer";
import {
  publicationSettingsForInrAgentChannel,
} from "@/lib/inrAgentPublicationPlacement";
import { readInrAgentPinterestBoardSelection } from "@/lib/inrAgentPinterestBoard";
import { normalizeTiktokPublicationSettings } from "@/app/api/booster/publish-now/publishNow.foundations";
import {
  getMediaImageInteractions,
  normalizeImageInteractions,
} from "@/lib/imageInteractions";

export const maxDuration = 180;
export const runtime = "nodejs";

type JsonRecord = Record<string, unknown>;
type BoosterChannel =
  | "site_web"
  | "inr_search"
  | "gmb"
  | "facebook"
  | "instagram"
  | "threads"
  | "bluesky"
  | "snapchat"
  | "dailymotion"
  | "linkedin"
  | "tiktok"
  | "youtube_shorts"
  | "pinterest"
  | "x";

type BoosterPost = {
  title: string;
  content: string;
  cta: string;
  hashtags: string[];
  ctaMode?: BoosterCtaMode;
  ctaUrl?: string;
  ctaPhone?: string;
};

const ACTION_SELECT =
  "id, automation_key, action_type, target_tool, title, summary, preview_text, target_channels, target_themes, recipients, image_assets, payload, validation_required, execution_policy, status, scheduled_for, prepared_at, validated_at, refused_at, completed_at, last_error, created_at, updated_at";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const executableStatuses = new Set([
  "prepared",
  "pending_validation",
  "pending",
  "draft",
  "validated",
  "failed",
]);

const allowedBoosterChannels = new Set<BoosterChannel>([
  "site_web",
  "inr_search",
  "gmb",
  "facebook",
  "instagram",
  "threads",
  "bluesky",
  "snapchat",
  "dailymotion",
  "linkedin",
  "tiktok",
  "youtube_shorts",
  "pinterest",
  "x",
]);

function canPublishWithoutMedia(channel: BoosterChannel) {
  return ["site_web", "inr_search", "gmb", "facebook", "threads", "linkedin", "x", "bluesky"].includes(
    channel,
  );
}

function isVideoOnlyChannel(channel: BoosterChannel) {
  return channel === "youtube_shorts" || channel === "dailymotion";
}

function isImageRequiredChannel(channel: BoosterChannel) {
  return channel === "instagram" || channel === "tiktok" || channel === "pinterest" || channel === "snapchat";
}

const agentToBoosterChannel: Record<string, BoosterChannel> = {
  site_web: "site_web",
  siteWeb: "site_web",
  inr_search: "inr_search",
  inrSearch: "inr_search",
  gmb: "gmb",
  google_business: "gmb",
  facebook: "facebook",
  instagram: "instagram",
  threads: "threads",
  bluesky: "bluesky",
  snapchat: "snapchat",
  dailymotion: "dailymotion",
  linkedin: "linkedin",
  tiktok: "tiktok",
  youtube: "youtube_shorts",
  youtube_shorts: "youtube_shorts",
  pinterest: "pinterest",
  x: "x",
  twitter: "x",
};

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function cleanText(value: unknown, maxLength = 5000) {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .trim()
    .slice(0, maxLength);
}

function cleanHashtags(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((tag) =>
      String(tag || "")
        .trim()
        .replace(/^#+/, "")
        .replace(/[^\p{L}\p{N}_]/gu, "")
        .slice(0, 40),
    )
    .filter(Boolean)
    .slice(0, 20);
}

function normalizePost(raw: unknown, fallback?: BoosterPost, channel?: BoosterChannel): BoosterPost {
  const record = asRecord(raw) || {};
  const title = cleanText(record.title ?? fallback?.title ?? "", channel === "dailymotion" ? 255 : 140);
  const content = cleanText(
    record.content ?? record.text ?? record.caption ?? fallback?.content ?? "",
    6000,
  );
  const cta = cleanText(record.cta ?? fallback?.cta ?? "", 220);
  const hashtags = cleanHashtags(record.hashtags).length
    ? cleanHashtags(record.hashtags)
    : fallback?.hashtags || [];
  const rawCtaMode = cleanText(
    record.ctaMode ?? record.cta_mode ?? fallback?.ctaMode ?? "",
    24,
  );
  const ctaMode = ["none", "website", "call", "message", "custom"].includes(
    rawCtaMode,
  )
    ? (rawCtaMode as BoosterCtaMode)
    : undefined;
  const ctaUrl = normalizeCtaWebsiteUrl(
    record.ctaUrl ?? record.cta_url ?? fallback?.ctaUrl,
  );
  const ctaPhone = (ctaMode === "call" ? normalizeCtaCallPhones : normalizeCtaPhone)(
    record.ctaPhone ?? record.cta_phone ?? fallback?.ctaPhone,
  );

  return {
    title,
    content,
    cta,
    hashtags,
    ...(ctaMode ? { ctaMode } : {}),
    ...(ctaUrl ? { ctaUrl } : {}),
    ...(ctaPhone ? { ctaPhone } : {}),
  };
}

function ensurePublishablePost(
  post: BoosterPost,
  fallbackText: string,
  channel?: BoosterChannel,
): BoosterPost {
  if (channel === "snapchat" || channel === "dailymotion") return post;
  const fallback =
    cleanText(fallbackText, 1000) || "Publication préparée par iNr’Agent.";
  return {
    ...post,
    title: post.title,
    content: post.content || post.title || fallback,
  };
}

function normalizeBoosterChannels(input: unknown): BoosterChannel[] {
  const raw = Array.isArray(input) ? input : [];
  return Array.from(
    new Set(
      raw
        .map((channel) => {
          const value = canonicalSiteWebChannel(channel);
          return agentToBoosterChannel[value] || value;
        })
        .filter((channel): channel is BoosterChannel =>
          allowedBoosterChannels.has(channel as BoosterChannel),
        ),
    ),
  );
}

function getFirstPost(
  postByChannel: Record<string, BoosterPost>,
  channels: BoosterChannel[],
) {
  const preferred: BoosterChannel[] = [
    "facebook",
    "instagram",
    "threads",
    "bluesky",
    "snapchat",
    "dailymotion",
    "gmb",
    "linkedin",
    "site_web",
    "inr_search",
    "tiktok",
    "youtube_shorts",
    "x",
  ];
  const ordered = [...preferred, ...channels];
  return (
    ordered
      .map((channel) => postByChannel[channel])
      .find((post) => post?.title || post?.content) || {
      title: "Publication iNr’Agent",
      content: "",
      cta: "",
      hashtags: [],
    }
  );
}

function mimeFromPath(path: string) {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov")) return "video/quicktime";
  return "image/jpeg";
}

function isVideoMedia(record: JsonRecord | null) {
  const hint = cleanText(
    record?.kind ||
      record?.mediaType ||
      record?.media_type ||
      record?.mimeType ||
      record?.mime_type ||
      record?.type ||
      record?.url ||
      record?.storagePath ||
      record?.storage_path ||
      record?.path,
    500,
  ).toLowerCase();
  return hint.includes("video") || /\.(mp4|mov|m4v|webm)(\?|#|$)/i.test(hint);
}

function readMediaFromChannelPosts(payload: JsonRecord) {
  const postByChannel = asRecord(payload.postByChannel);
  if (!postByChannel) return null;
  for (const rawPost of Object.values(postByChannel)) {
    const post = asRecord(rawPost);
    if (!post) continue;
    for (const key of [
      "media",
      "mediaAsset",
      "video",
      "videoAsset",
      "image",
      "imageAsset",
    ] as const) {
      const media = asRecord(post[key]);
      if (media) return media;
    }
  }
  return null;
}

function getAgentMediaRecord(payload: JsonRecord) {
  return (
    asRecord(payload.mediaAsset) ||
    asRecord(payload.media) ||
    asRecord(payload.videoAsset) ||
    asRecord(payload.video) ||
    asRecord(payload.imageAsset) ||
    asRecord(payload.image) ||
    readMediaFromChannelPosts(payload)
  );
}

async function buildImagePayloadFromAgentAction(
  payload: JsonRecord,
  actionId: string,
  mediaOverride?: JsonRecord,
) {
  const media = mediaOverride || getAgentMediaRecord(payload);
  if (!media || isVideoMedia(media)) return null;

  const imageMeta = asRecord(media.imageMeta) || {};
  const imageInteractions =
    normalizeImageInteractions(imageMeta.interactions) ||
    getMediaImageInteractions(media);
  const preservedImageMeta = {
    ...imageMeta,
    ...(Number(media.width) > 0 && Number(media.height) > 0 ? { width: Number(media.width), height: Number(media.height) } : {}),
    ...(imageInteractions ? { interactions: imageInteractions } : {}),
  };
  const sourceMetadata = asRecord(media.sourceMetadata) || {};
  const bucket =
    cleanText(
      media.bucket ||
        media.bucketName ||
        media.bucket_name ||
        imageMeta.bucket ||
        sourceMetadata.bucket ||
        "inrcy-image-bank",
      120,
    ) || "inrcy-image-bank";
  const storagePath = cleanText(
    media.storagePath ||
      media.storage_path ||
      media.path ||
      imageMeta.storagePath ||
      imageMeta.storage_path ||
      imageMeta.path ||
      sourceMetadata.storagePath ||
      sourceMetadata.storage_path ||
      sourceMetadata.path ||
      "",
    800,
  );
  const title = cleanText(media.title || media.name || "image-iNrAgent", 120);
  const rawMediaId = cleanText(media.mediaId || media.id, 120);
  const mediaId = UUID_PATTERN.test(rawMediaId) ? rawMediaId : "";

  if (storagePath) {
    const mime =
      cleanText(media.mimeType || media.mime_type || media.type, 120) ||
      mimeFromPath(storagePath);
    const extension =
      mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
    const durableUrl =
      buildAbsoluteStorageContentUrl(bucket, storagePath) ||
      cleanText(media.publicUrl || media.url || media.src, 2000);
    return {
      ...media,
      ...(mediaId ? { mediaId } : {}),
      name: cleanText(media.name, 180) || `${title}.${extension}`,
      type: mime,
      bucket,
      storagePath,
      publicUrl: durableUrl,
      renderedUrl: durableUrl,
      originalUrl: durableUrl,
      originalPublicUrl: durableUrl,
      originalStoragePath:
        cleanText(media.originalStoragePath, 800) || storagePath,
      originalName: cleanText(media.originalName, 180) || title,
      originalType: cleanText(media.originalType, 120) || mime,
      imageKey: cleanText(media.imageKey || media.id || actionId, 120),
      imageMeta: {
        ...preservedImageMeta,
        source: cleanText(media.source, 120) || "inr_agent",
        bucket,
        storagePath,
        title,
      },
      publicationReady: true,
    };
  }

  const dataUrl = cleanText(media.dataUrl || media.data_url, 20_000_000);
  if (dataUrl.startsWith("data:image/")) {
    const mime =
      cleanText(media.type || media.mimeType || media.mime_type, 120) ||
      dataUrl.slice(5, dataUrl.indexOf(";")) ||
      "image/jpeg";
    return {
      ...media,
      ...(mediaId ? { mediaId } : {}),
      name: cleanText(media.name, 180) || `${title}.jpg`,
      type: mime,
      dataUrl,
      originalName: cleanText(media.originalName, 180) || title,
      originalType: cleanText(media.originalType, 120) || mime,
      imageKey: cleanText(media.imageKey || media.id || actionId, 120),
      imageMeta: {
        ...preservedImageMeta,
        source: cleanText(media.source, 120) || "inr_agent",
        title,
      },
    };
  }

  const publicUrl = cleanText(
    media.url || media.publicUrl || media.src || "",
    2000,
  );
  if (!publicUrl) return null;

  return {
    ...(mediaId ? { mediaId } : {}),
    name: `${title || "image-iNrAgent"}.jpg`,
    type:
      cleanText(media.mimeType || media.mime_type || media.type, 120) ||
      "image/jpeg",
    publicUrl,
    originalPublicUrl: publicUrl,
    originalName: title || `image-iNrAgent-${actionId}`,
    originalType:
      cleanText(media.mimeType || media.mime_type || media.type, 120) ||
      "image/jpeg",
    imageKey: cleanText(media.id || actionId, 120),
    imageMeta: {
      ...preservedImageMeta,
      source: cleanText(media.source, 120) || "inr_agent",
      title,
    },
  };
}

function imageCandidatesFromChannelMap(value: unknown) {
  const record = asRecord(value);
  if (!record) return [];
  return Object.values(record).flatMap((item) =>
    Array.isArray(item) ? item : item ? [item] : [],
  );
}

async function buildImagePayloadsFromAgentAction(
  payload: JsonRecord,
  actionId: string,
  actionImageAssets: unknown[],
  channel?: string,
  override?: unknown[],
) {
  const publishPayload = asRecord(payload.publishPayload) || {};
  const selected = override || inrAgentChannelImages(payload, channel);
  const candidates = (selected || [
    ...imageCandidatesFromChannelMap(payload.imagesByChannel),
    ...imageCandidatesFromChannelMap(publishPayload.imagesByChannel),
    ...(Array.isArray(payload.images) ? payload.images : []),
    ...(Array.isArray(publishPayload.images) ? publishPayload.images : []),
    ...(Array.isArray(payload.mediaAssets) ? payload.mediaAssets : []),
    ...(Array.isArray(actionImageAssets) ? actionImageAssets : []),
    getAgentMediaRecord(payload),
  ])
    .map((item) => asRecord(item))
    .filter((item): item is JsonRecord => Boolean(item) && !isVideoMedia(item));
  const seen = new Set<string>();
  const unique = candidates.filter((media) => {
    const key = cleanText(
      media.imageKey ||
        media.id ||
        media.storagePath ||
        media.storage_path ||
        media.path ||
        media.url ||
        media.publicUrl ||
        media.dataUrl,
      20_000_000,
    );
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const images: Array<
    NonNullable<Awaited<ReturnType<typeof buildImagePayloadFromAgentAction>>>
  > = [];
  for (const media of unique.slice(0, getPublicationMaxImageCountForChannel(channel))) {
    const image = await buildImagePayloadFromAgentAction(
      payload,
      actionId,
      media,
    );
    if (image) images.push(image);
  }
  return images;
}

async function buildVideoPayloadFromAgentAction(
  payload: JsonRecord,
  channel?: BoosterChannel,
) {
  const publishPayload = asRecord(payload.publishPayload) || {};
  const channelVideoMap = { ...asRecord(publishPayload.videoByChannel), ...asRecord(payload.videoByChannel) };
  const media = channel && Object.hasOwn(channelVideoMap, channel)
    ? asRecord(channelVideoMap[channel]) : getAgentMediaRecord(payload);
  if (!media || !isVideoMedia(media)) return null;
  const storagePath = cleanText(
    media.storagePath || media.storage_path || media.path || "",
    900,
  );
  const bucket =
    cleanText(
      media.bucket || media.bucketName || media.bucket_name || "booster",
      120,
    ) || "booster";
  const publicUrl = storagePath
    ? bucket === "booster"
      ? String(
          supabaseAdmin.storage.from(bucket).getPublicUrl(storagePath)?.data
            ?.publicUrl || "",
        ).trim()
      : buildAbsoluteStorageContentUrl(bucket, storagePath) || ""
    : cleanText(media.url || media.publicUrl || media.src || "", 2000);
  if (!publicUrl && !storagePath) return null;
  const transformedVariants = Array.isArray(media.transformedVariants)
    ? media.transformedVariants.filter(Boolean).slice(0, 12)
    : [];
  const videoSettingsByChannel = asRecord(media.videoSettingsByChannel) || null;

  return {
    mediaId:
      cleanText(media.mediaId || media.media_id || media.id, 100) || null,
    name:
      cleanText(media.name || media.title || "video-iNrAgent.mp4", 180) ||
      "video-iNrAgent.mp4",
    type:
      cleanText(media.mimeType || media.mime_type || media.type, 120) ||
      mimeFromPath(storagePath) ||
      "video/mp4",
    size: Number(media.size || media.sizeBytes || media.size_bytes || 0) || 0,
    duration: Number(media.duration || media.duration_seconds || 0) || null,
    storagePath,
    bucket,
    publicUrl,
    url: publicUrl,
    thumbnailUrl:
      cleanText(media.thumbnailUrl || media.thumbnail_url, 1200) || null,
    thumbnailStoragePath:
      cleanText(
        media.thumbnailStoragePath || media.thumbnail_storage_path,
        900,
      ) || null,
    thumbnailBucket:
      cleanText(media.thumbnailBucket || media.thumbnail_bucket, 120) ||
      bucket,
    transformedVariants,
    videoSettingsByChannel,
  };
}

async function updateActionRow(
  actionId: string,
  userId: string,
  patch: Record<string, unknown>,
) {
  const { data, error } = await supabaseAdmin
    .from("inr_agent_actions")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", actionId)
    .eq("user_id", userId)
    .select(ACTION_SELECT)
    .single();

  if (error) throw error;
  return rowToInrAgentAction(data as any);
}

function getPublishError(payload: JsonRecord | null, fallback: string) {
  return cleanText(
    payload?.error ||
      asRecord(payload?.summary)?.error ||
      payload?.message ||
      fallback,
    600,
  );
}

type CampaignRecipient = {
  contact_id?: string | null;
  display_name?: string | null;
  email: string;
};

function normalizeCampaignRecipients(input: unknown): CampaignRecipient[] {
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const recipients: CampaignRecipient[] = [];

  for (const item of raw) {
    const record = asRecord(item);
    const email = cleanText(record?.email || item, 260).toLowerCase();
    if (
      !email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(email) ||
      seen.has(email)
    ) {
      continue;
    }
    seen.add(email);
    recipients.push({
      contact_id:
        cleanText(record?.contact_id || record?.contactId || "", 140) || null,
      display_name:
        cleanText(
          record?.display_name || record?.displayName || record?.name || "",
          220,
        ) || null,
      email,
    });
  }

  return recipients;
}

function normalizeCampaignAttachments(input: unknown) {
  const raw = Array.isArray(input) ? input : [];
  return raw
    .map((item) => {
      const record = asRecord(item);
      if (!record) return null;
      const bucket = cleanText(record.bucket, 120);
      const path = cleanText(
        record.path || record.storagePath || record.storage_path,
        500,
      );
      if (!bucket || !path) return null;
      const size = Number(
        record.size ??
          record.bytes ??
          record.sizeBytes ??
          record.size_bytes ??
          0,
      );
      return {
        bucket,
        path,
        name:
          cleanText(record.name || record.filename || record.fileName, 240) ||
          path.split("/").pop() ||
          "piece-jointe",
        type:
          cleanText(record.type || record.mimeType || record.mime_type, 140) ||
          "application/octet-stream",
        size: Number.isFinite(size) && size > 0 ? size : null,
      };
    })
    .filter(Boolean)
    .slice(0, 10);
}

function isCampaignAgentAction(action: ReturnType<typeof rowToInrAgentAction>) {
  return (
    (action.automationKey === "grow" || action.automationKey === "loyalty") &&
    (action.targetTool === "propulser" ||
      action.targetTool === "fideliser" ||
      action.targetTool === "mails") &&
    (action.actionType === "campaign" ||
      action.actionType === "loyalty" ||
      action.actionType === "mailing")
  );
}

async function executeCampaignAction(args: {
  action: ReturnType<typeof rowToInrAgentAction>;
  actionId: string;
  userId: string;
}) {
  const { action, actionId, userId } = args;
  const payload = action.payload || {};
  const accountId = cleanText(
    payload.accountId || payload.mailAccountId || "",
    140,
  );
  const subject = cleanText(payload.campaignSubject || payload.subject, 220);
  const text = cleanText(
    payload.campaignBody || payload.bodyText || payload.text,
    6000,
  );
  const html = normalizeRichMailHtmlForSend(
    text,
    typeof payload.bodyHtml === "string" ? payload.bodyHtml : typeof payload.html === "string" ? payload.html : "",
  );
  const recipients = normalizeCampaignRecipients(
    payload.recipients || action.recipients,
  );
  const folder =
    cleanText(payload.folder, 80) ||
    (action.automationKey === "loyalty" ? "fidelisations" : "propulsions");
  const trackKind =
    cleanText(payload.trackKind, 80) ||
    (action.automationKey === "loyalty" ? "fideliser" : "propulser");
  const trackType = cleanText(payload.trackType, 80);
  const templateKey = cleanText(payload.templateKey, 180);
  const attachments = normalizeCampaignAttachments(payload.attachments);

  if (!accountId) {
    return NextResponse.json(
      { error: "Boîte d’envoi manquante pour cette campagne." },
      { status: 400 },
    );
  }
  if (!subject || !text) {
    return NextResponse.json(
      { error: "La campagne préparée est incomplète." },
      { status: 400 },
    );
  }
  if (!recipients.length) {
    return NextResponse.json(
      { error: "Aucun destinataire CRM valide pour cette campagne." },
      { status: 400 },
    );
  }

  const now = new Date().toISOString();
  const claim = await supabaseAdmin.from("inr_agent_actions").update({
    status: "executing", validated_at: action.validatedAt || now,
    refused_at: null, last_error: null, updated_at: now,
  }).eq("id", actionId).eq("user_id", userId).eq("status", action.status)
    .eq("updated_at", action.updatedAt).select("id").maybeSingle();
  if (claim.error || !claim.data) return NextResponse.json({ error: "La publication a changé. Actualisez puis vérifiez les canaux avant de valider." }, { status: 409 });

  const campaignIdempotencyKey = `inr_agent_action:${actionId}:campaign_now`;
  const campaignBody = {
    accountId,
    type: "mail",
    subject,
    text,
    html,
    recipients,
    folder,
    trackKind,
    trackType,
    templateKey,
    attachments,
    idempotencyKey: campaignIdempotencyKey,
    metadata: {
      source: "inr_agent",
      label: "iNr'Agent",
      agentActionId: actionId,
      automationKey: action.automationKey,
      targetTool: action.targetTool,
      actionType: action.actionType,
      theme: trackType || null,
      signatureAutomatic: payload.signatureAutomatic !== false,
      idempotencyKey: campaignIdempotencyKey,
    },
  };

  try {
    const response = await createCrmCampaign(
      new Request("http://inrcy.local/api/crm/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(campaignBody),
      }),
    );
    const campaignPayload = (await response
      .json()
      .catch(() => null)) as JsonRecord | null;

    if (!response.ok || campaignPayload?.success === false) {
      const errorMessage = cleanText(
        campaignPayload?.error || "La campagne mail n’a pas pu être exécutée.",
        700,
      );
      const duplicateBlocked =
        String(campaignPayload?.code || "") === "scheduled_campaign_duplicate";
      const failedAction = await updateActionRow(actionId, userId, {
        status: duplicateBlocked ? "pending_validation" : "failed",
        validated_at: duplicateBlocked ? null : action.validatedAt || now,
        last_error: errorMessage,
        payload: {
          ...payload,
          execution: {
            ok: false,
            blockedByDuplicate: duplicateBlocked,
            executedAt: new Date().toISOString(),
            campaignBody,
            campaignResult: campaignPayload,
          },
        },
      });

      return NextResponse.json(
        {
          action: failedAction,
          campaignResult: campaignPayload,
          error: errorMessage,
          code: campaignPayload?.code || null,
        },
        { status: response.ok ? 400 : response.status },
      );
    }

    const completedAt = new Date().toISOString();
    const completedAction = await updateActionRow(actionId, userId, {
      status: "completed",
      completed_at: completedAt,
      validated_at: action.validatedAt || now,
      refused_at: null,
      last_error: null,
      payload: {
        ...payload,
        execution: {
          ok: true,
          executedAt: completedAt,
          campaignId: campaignPayload?.campaignId || null,
          campaignStatus: campaignPayload?.campaignStatus || null,
          queued: campaignPayload?.queued || recipients.length,
          campaignResult: campaignPayload,
        },
      },
    });

    if (action.automationKey) {
      await supabaseAdmin
        .from("inr_agent_automation_settings")
        .update({ last_executed_at: completedAt, updated_at: completedAt })
        .eq("user_id", userId)
        .eq("automation_key", action.automationKey);
    }

    return NextResponse.json({
      action: completedAction,
      campaignResult: campaignPayload,
      executed: true,
    });
  } catch (error) {
    const message = getSimpleFrenchErrorMessage(error, "Exécution de campagne iNr’Agent impossible.");
    const failedAction = await updateActionRow(actionId, userId, {
      status: "failed",
      last_error: message,
      payload: {
        ...payload,
        execution: {
          ok: false,
          executedAt: new Date().toISOString(),
          error: message,
          campaignBody,
        },
      },
    });

    return NextResponse.json(
      { action: failedAction, error: message },
      { status: 500 },
    );
  }
}

async function executeAgentActionHandler(request: Request) {
  const { supabase, errorResponse, authUserId, activeUserId } =
    await requireUser();
  if (errorResponse) return errorResponse;
  const standardMode =
    (await getDashboardEditionForAuthUser(authUserId)) === "standard";

  const userId = activeUserId;
  const rl = await enforceRateLimit({
    name: "inr_agent_execute_action",
    identifier: userId,
    limit: 10,
    window: "1 m",
  });
  if (rl) return rl;

  const body = (await request.json().catch(() => null)) as {
    actionId?: unknown;
    channels?: unknown;
    preserveActionStatus?: unknown;
    tiktokPublicationSettings?: unknown;
  } | null;
  const actionId = cleanText(body?.actionId, 120);
  const requestedChannels = normalizeBoosterChannels(body?.channels);
  const hasChannelOverride = requestedChannels.length > 0;
  const preserveActionStatus = body?.preserveActionStatus === true;
  if (!actionId) {
    return NextResponse.json(
      { error: "Action iNr’Agent introuvable." },
      { status: 400 },
    );
  }

  const { data: actionRow, error: readError } = await supabaseAdmin
    .from("inr_agent_actions")
    .select(ACTION_SELECT)
    .eq("id", actionId)
    .eq("user_id", userId)
    .maybeSingle();

  if (readError) {
    return NextResponse.json(
      {
        error: "Lecture de l’action iNr’Agent impossible.",
      },
      { status: 500 },
    );
  }

  if (!actionRow) {
    return NextResponse.json(
      { error: "Action iNr’Agent introuvable." },
      { status: 404 },
    );
  }

  const action = rowToInrAgentAction(actionRow as any);
  if (standardMode && !isStandardAgentActionDescriptor(action)) {
    return premiumRequiredApiResponse();
  }
  if (action.status === "completed") {
    return NextResponse.json({ action, alreadyCompleted: true });
  }

  if (
    action.automationKey === "publish" &&
    action.actionType === "publication" &&
    action.targetTool === "booster" &&
    action.scheduledFor &&
    asRecord(action.payload?.editorialPlan)
  ) {
    return NextResponse.json(
      {
        error:
          "Cette actu iNr’Agent est déjà datée : Valider confirme sa date et ses canaux, sans publication immédiate.",
        code: "INR_AGENT_EDITORIAL_SCHEDULE_REQUIRED",
      },
      { status: 409 },
    );
  }

  if (action.status === "executing") {
    return NextResponse.json(
      { error: "Cette action est déjà en cours d’exécution." },
      { status: 409 },
    );
  }

  if (
    !executableStatuses.has(action.status) &&
    !(hasChannelOverride && action.status === "scheduled")
  ) {
    return NextResponse.json(
      { error: "Cette action ne peut pas être exécutée dans son état actuel." },
      { status: 400 },
    );
  }

  if (isCampaignAgentAction(action)) {
    return executeCampaignAction({ action, actionId, userId });
  }

  if (
    action.automationKey !== "publish" ||
    action.targetTool !== "booster" ||
    action.actionType !== "publication"
  ) {
    return NextResponse.json(
      { error: "L’exécution de cette action n’est pas encore branchée." },
      { status: 400 },
    );
  }

  let payload = action.payload || {};
  const snapchatAccess = await import("@/lib/premiumSocialAccess").then(mod => mod.hasSnapchatAccess(userId, authUserId)).catch(() => false);
  if (pendingInrAgentPublicationChannels(payload, snapchatAccess).length || unvalidatedInrAgentPublicationChannels(payload, snapchatAccess).length) return NextResponse.json({ error: "Un canal sélectionné est vide ou attend sa validation.", code: "INR_AGENT_CHANNEL_REVIEW_REQUIRED" }, { status: 409 });
  const nestedPublishPayload = asRecord(payload.publishPayload) || {};
  const selectedChannels = filterInrAgentPublicationChannels(payload, hasChannelOverride
    ? requestedChannels
    : normalizeBoosterChannels(
        payload.selectedChannels || payload.channels || action.targetChannels,
      ), snapchatAccess);
  if (!selectedChannels.length) return NextResponse.json({ error: "Choisissez au moins un canal avant de valider." }, { status: 409 });
  if (payload.mediaFormatVariants) {
    try {
      payload = (await ensureInrAgentMediaFormats({ supabase, accountId: userId, actorAuthUserId: authUserId || userId,
        actionId, payload, channels: selectedChannels, fallbackAssets: action.imageAssets, allowGeneration: false })).payload;
    } catch (formatError) {
      return NextResponse.json({ error: formatError instanceof Error ? formatError.message : "Le format du média n’est pas prêt.", code: "INR_AGENT_FORMAT_REVIEW_REQUIRED" }, { status: 409 });
    }
  }
  if (selectedChannels.includes("x") && !await (await import("@/lib/xChannelAccess")).hasXChannelAccess(userId, authUserId)) {
    return NextResponse.json({ error: "X nécessite le pack Premium pour les nouveaux inscrits.", code: "x_premium_required" }, { status: 403 });
  }
  if (selectedChannels.some(requiresPremiumSocialAccess) &&
      !await (await import("@/lib/premiumSocialAccess")).hasPremiumSocialAccess(userId, selectedChannels, authUserId)) {
    return NextResponse.json({ error: "Snapchat et Dailymotion nécessitent un abonnement Premium actif.", code: "premium_required" }, { status: 403 });
  }
  if (selectedChannels.includes("threads") && !(await isMetaChannelPilotEnabledForActorAndAccount(supabaseAdmin, userId))) return metaChannelPilotDeniedResponse();
  const tiktokPublicationSettings = selectedChannels.includes("tiktok")
    ? normalizeTiktokPublicationSettings(
        body?.tiktokPublicationSettings ||
          payload.tiktokPublicationSettings ||
          nestedPublishPayload.tiktokPublicationSettings,
      )
    : null;
  if (
    selectedChannels.includes("tiktok") &&
    (!tiktokPublicationSettings ||
      tiktokPublicationSettings.musicUsageConfirmed !== true)
  ) {
    return NextResponse.json(
      {
        error: "Validez les paramètres TikTok avant publication.",
        code: "INR_AGENT_TIKTOK_SETTINGS_REQUIRED",
      },
      { status: 400 },
    );
  }
  let soundtrackId: string | null;
  let soundtrackByChannel: ReturnType<typeof normalizeBoosterSoundtrackByChannel>;
  let soundtrackStartMsByChannel: SoundtrackStartMsByChannel;
  try {
    soundtrackId = normalizeBoosterSoundtrackId(Object.hasOwn(payload, "soundtrackId") ? payload.soundtrackId : nestedPublishPayload.soundtrackId);
    soundtrackByChannel = {
      ...normalizeBoosterSoundtrackByChannel(nestedPublishPayload.soundtrackByChannel),
      ...normalizeBoosterSoundtrackByChannel(payload.soundtrackByChannel),
    };
    soundtrackStartMsByChannel = selectedSoundtrackStarts({
      ...normalizeSoundtrackStarts(nestedPublishPayload.soundtrackStartMsByChannel),
      ...normalizeSoundtrackStarts(payload.soundtrackStartMsByChannel),
    }, soundtrackByChannel, soundtrackId);
  } catch {
    return NextResponse.json({ error: "Une musique sélectionnée n’est plus valide.", code: "booster_soundtrack_invalid" }, { status: 400 });
  }
  const imagePayloads = await buildImagePayloadsFromAgentAction(
    payload,
    actionId,
    action.imageAssets,
      selectedChannels.length === 1 ? selectedChannels[0] : undefined,
  );
  const imagePayload = imagePayloads[0] || null;
  const videoPayload = await buildVideoPayloadFromAgentAction(
    payload,
    selectedChannels.length === 1 ? selectedChannels[0] : undefined,
  );
  const hasImagePayload = Boolean(imagePayload);
  const hasVideoPayload = Boolean(videoPayload);
  const activeMediaMode = hasVideoPayload
    ? "video"
    : hasImagePayload
      ? "images"
      : "none";
  const threadsPublicationSettings = selectedChannels.includes("threads")
    ? readInrAgentThreadsPublicationSettings(payload)
    : null;
  const instagramPublicationSettings = selectedChannels.includes("instagram")
    ? publicationSettingsForInrAgentChannel(payload, "instagram")
    : null;
  const facebookPublicationSettings = selectedChannels.includes("facebook")
    ? publicationSettingsForInrAgentChannel(payload, "facebook")
    : null;
  const pinterestPublicationSettings = selectedChannels.includes("pinterest")
    ? readInrAgentPinterestBoardSelection(payload)
    : null;
  const channelMedia = inrAgentChannelMediaSelection({ payload, hasImages: hasImagePayload,
    hasVideo: hasVideoPayload, ghostThreads: threadsPublicationSettings?.mode === "ghost" });
  const publishChannels = selectedChannels.filter((channel) => {
    const selectedMedia = channelMedia(channel);
    if (selectedMedia.mode === "video") return selectedMedia.video;
    if (isVideoOnlyChannel(channel)) return false;
    if (channel === "facebook" && facebookPublicationSettings) {
      return selectedMedia.images;
    }
    if (isImageRequiredChannel(channel)) return selectedMedia.images;
    return canPublishWithoutMedia(channel) || selectedMedia.images;
  });
  const publishChannelSet = new Set<BoosterChannel>(publishChannels);
  const autoDisabledChannels = selectedChannels.filter(
    (channel) =>
      isVideoOnlyChannel(channel) && !publishChannelSet.has(channel),
  );
  const blockedChannels = selectedChannels.filter(
    (channel) =>
      !publishChannelSet.has(channel) &&
      !autoDisabledChannels.includes(channel),
  );

  if (blockedChannels.length) {
    return NextResponse.json(
      {
        error: `Publication complète impossible : média requis pour ${blockedChannels.join(", ")}. Ajoutez le média attendu puis relancez.`,
        code: "INR_AGENT_PUBLICATION_MEDIA_REQUIRED",
        blockedChannels,
      },
      { status: 409 },
    );
  }

  if (!publishChannels.length && autoDisabledChannels.length) {
    return NextResponse.json(
      {
        error:
          autoDisabledChannels.includes("dailymotion") ? "Dailymotion nécessite une vidéo. Ajoutez-en une ou choisissez un canal compatible avec les images." :
          "YouTube a été désactivé automatiquement : une vidéo est obligatoire pour publier sur ce canal. Activez un autre canal compatible avec les images.",
        code: "INR_AGENT_IMAGE_NO_COMPATIBLE_CHANNEL",
        autoDisabledChannels,
      },
      { status: 400 },
    );
  }

  if (!publishChannels.length) {
    return NextResponse.json(
      {
        error:
          "Aucun canal prêt à publier. Les canaux sélectionnés nécessitent un média ou une vidéo.",
      },
      { status: 400 },
    );
  }

  const dailymotionForKids = payload.dailymotionForKids ?? nestedPublishPayload.dailymotionForKids;
  if (publishChannels.includes("dailymotion") && typeof dailymotionForKids !== "boolean") {
    return NextResponse.json({ error: "Indiquez si la vidéo Dailymotion est destinée aux enfants.", code: "dailymotion_audience_required" }, { status: 409 });
  }
  const rawPostByChannel = asRecord(payload.postByChannel) || {};
  const ctaDefaults = await loadBoosterCtaDefaults({ supabase, userId });
  const fallbackText = cleanText(
    action.summary || payload.idea || action.title,
    1000,
  );
  const normalizedPostByChannel = Object.fromEntries(
    publishChannels.map((channel) => [
      channel,
      applySafePreferredCta({
        channel,
        post: ensurePublishablePost(
          normalizePost(rawPostByChannel[channel], undefined, channel),
          fallbackText,
          channel,
        ),
        defaults: ctaDefaults,
      }),
    ]),
  ) as Record<string, BoosterPost>;
  const firstPost = ensurePublishablePost(
    getFirstPost(normalizedPostByChannel, publishChannels),
    fallbackText,
  );

  const now = new Date().toISOString();
  await updateActionRow(actionId, userId, {
    status: "executing",
    validated_at: action.validatedAt || now,
    refused_at: null,
    last_error: null,
  });

  try {
    const mediaModeByChannel = Object.fromEntries(
      publishChannels.map((channel) => [channel, channelMedia(channel).mode]),
    );
    const videoChannels = publishChannels.filter(channel => mediaModeByChannel[channel] === "video");
    const imageChannels = publishChannels.filter(channel => mediaModeByChannel[channel] === "images");
    const videoByChannel = Object.fromEntries(await Promise.all(videoChannels.map(async channel =>
      [channel, await buildVideoPayloadFromAgentAction(payload, channel)] as const)));
    if (videoChannels.some(channel => !videoByChannel[channel])) throw new Error("Une vidéo sélectionnée n’est plus disponible. Vérifiez les médias avant publication.");
    const videoSettingsByChannel =
      videoChannels.length
        ? buildVideoSettingsByChannel({
            channels: videoChannels,
            videoSettingsByChannel:
              (videoPayload as any)?.videoSettingsByChannel ||
              payload.videoSettingsByChannel,
            sourceMetadata: (videoPayload as any)?.sourceMetadata || null,
          })
        : {};
    const preparedImages =
      imageChannels.length
        ? await prepareInrAgentPublicationImages({
            accountId: userId,
            channels: imageChannels,
            payload,
            readImages: (channel, override) => buildImagePayloadsFromAgentAction(payload, actionId, action.imageAssets, channel, override),
          })
        : {
            imagesByChannel: {},
            imageSettingsByChannel: {},
            warnings: [],
            failuresByChannel: {},
            failuresByTarget: {},
            dispatchFailuresByChannel: {},
            imagesByPlacement: {},
          };

    const publishBody = projectInrAgentThreadsPublishPayload({
      channels: publishChannels,
      post: firstPost,
      postByChannel: normalizedPostByChannel,
      idea: cleanText(payload.idea || action.summary, 500),
      mediaType: activeMediaMode === "video" ? "video" : "images",
      mediaModeByChannel,
      videoSettingsByChannel,
      soundtrackId,
      soundtrackByChannel,
      soundtrackStartMsByChannel,
      images: imagePayloads,
      imagesByChannel: preparedImages.imagesByChannel,
      imagesByPlacement: preparedImages.imagesByPlacement,
      mediaFormatVariants: payload.mediaFormatVariants,
      clientPreflightFailuresByChannel: preparedImages.dispatchFailuresByChannel,
      clientPreflightFailuresByTarget: preparedImages.failuresByTarget,
      imageSettingsByChannel: preparedImages.imageSettingsByChannel,
      imagePreparationWarnings: preparedImages.warnings,
      video: videoPayload,
      ...(Object.values(mediaModeByChannel).includes("video") ? { videoByChannel } : {}),
      ...(publishChannels.includes("dailymotion") ? { dailymotionForKids } : {}),
      ...(instagramPublicationSettings
        ? { instagramPublicationSettings }
        : {}),
      ...(facebookPublicationSettings ? { facebookPublicationSettings } : {}),
      ...(publishChannels.includes("snapchat") ? { snapchatMode: (payload.snapchatMode ?? nestedPublishPayload.snapchatMode) === "spotlight" ? "spotlight" : "story" } : {}),
      ...(threadsPublicationSettings ? { threadsPublicationSettings } : {}),
      ...(pinterestPublicationSettings ? { pinterestPublicationSettings } : {}),
      ...(tiktokPublicationSettings ? { tiktokPublicationSettings } : {}),
      workflowTool: "booster",
      workflowAction: "publier",
      source: "inr_agent",
      inrAgentActionId: actionId,
      autoDisabledChannels,
      idempotencyKey: hasChannelOverride
        ? `inr_agent_action:${actionId}:publish_now:${publishChannels.join(",")}`
        : `inr_agent_action:${actionId}:publish_now`,
      origin: {
        source: "inr_agent",
        label: "iNr’Agent validé",
        agentActionId: actionId,
        workflowTool: "booster",
        workflowAction: "publier",
        runMode: "manual_validation",
      },
    });

    const publishResponse = await publishNowBooster(
      new Request("http://inrcy.local/api/booster/publish-now", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(publishBody),
      }),
    );
    const publishPayload = (await publishResponse
      .json()
      .catch(() => null)) as JsonRecord | null;

    if (!publishResponse.ok || publishPayload?.ok === false) {
      const errorMessage = getPublishError(
        publishPayload,
        "La publication Booster n’a pas pu être exécutée.",
      );
      const duplicateBlocked =
        String(publishPayload?.code || "") ===
        "scheduled_publication_duplicate";
      const failedAction = await updateActionRow(actionId, userId, {
        status: duplicateBlocked ? "pending_validation" : "failed",
        validated_at: duplicateBlocked ? null : action.validatedAt || now,
        last_error: errorMessage,
        payload: {
          ...payload,
          execution: {
            ok: false,
            blockedByDuplicate: duplicateBlocked,
            executedAt: new Date().toISOString(),
            skippedChannels: selectedChannels.filter(
              (channel) => !publishChannelSet.has(channel),
            ),
            autoDisabledChannels,
            publicationId: publishPayload?.publication_id || null,
            historyEventId: publishPayload?.historyEventId || null,
            historyPersisted: publishPayload?.historyPersisted === true,
            summary: publishPayload?.summary || null,
            results: publishPayload?.results || null,
            publishResult: publishPayload,
          },
        },
      });

      return NextResponse.json(
        {
          action: failedAction,
          publishResult: publishPayload,
          error: errorMessage,
          code: publishPayload?.code || null,
        },
        { status: publishResponse.ok ? 400 : publishResponse.status },
      );
    }

    const completedAt = new Date().toISOString();
    const completedPatch: Record<string, unknown> = {
      status: preserveActionStatus ? action.status : "completed",
      validated_at: action.validatedAt || now,
      refused_at: null,
      last_error: null,
      payload: {
        ...payload,
        [preserveActionStatus ? "partialImmediateExecution" : "execution"]: {
          ok: true,
          executedAt: completedAt,
          channels: publishChannels,
          skippedChannels: selectedChannels.filter(
            (channel) => !publishChannelSet.has(channel),
          ),
          autoDisabledChannels,
          publicationId: publishPayload?.publication_id || null,
          historyEventId: publishPayload?.historyEventId || null,
          historyPersisted: publishPayload?.historyPersisted === true,
          summary: publishPayload?.summary || null,
          results: publishPayload?.results || null,
        },
      },
    };
    if (!preserveActionStatus) {
      completedPatch.completed_at = completedAt;
    }
    const completedAction = await updateActionRow(
      actionId,
      userId,
      completedPatch,
    );

    await supabaseAdmin
      .from("inr_agent_automation_settings")
      .update({ last_executed_at: completedAt, updated_at: completedAt })
      .eq("user_id", userId)
      .eq("automation_key", "publish");

    return NextResponse.json({
      action: completedAction,
      publishResult: publishPayload,
      executed: true,
    });
  } catch (error) {
    captureApiException(request, error, {
      area: "inragent",
      operation: "POST /api/agent/actions/execute",
      statusCode: 500,
    });
    const message = getSimpleFrenchErrorMessage(error, "Exécution iNr’Agent impossible.");
    const failedAction = await updateActionRow(actionId, userId, {
      status: preserveActionStatus ? action.status : "failed",
      last_error: message,
      payload: {
        ...payload,
        execution: {
          ok: false,
          executedAt: new Date().toISOString(),
          error: message,
        },
      },
    });

    return NextResponse.json(
      { action: failedAction, error: message },
      { status: 500 },
    );
  }
}

export const POST = withApi(executeAgentActionHandler, { route: "/api/agent/actions/execute" });
