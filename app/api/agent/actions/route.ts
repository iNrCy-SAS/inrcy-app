import { requiresPremiumSocialAccess } from "@/lib/premiumSocialTypes";
import { getBoosterLinkCtaChoice } from "@/lib/boosterCtaActions";
import {
  isSamePublicationMedia, planPublicationMediaApplication, publicationGalleryRemovalPatch,
  publicationRemovalSource, withoutPublicationMedia, type PublicationMediaSkipCode,
} from "@/lib/publicationMediaApplication";
import { restoreInrAgentPublicationReview, PublicationRefusalRestoreError } from "@/lib/inrAgentPublicationRefusalServer";
import { restoreEditorialPreparation } from "./restoreEditorialPreparation";
import { refuseUnvalidatedInrAgentPublication, UnvalidatedPublicationRefusalError } from "@/lib/inrAgentUnvalidatedPublicationRefusal";
import { isInrAgentActionId } from "@/lib/inrAgentActionId";
import { isMetaChannelPilotEnabledForActorAndAccount, metaChannelPilotDeniedResponse } from "@/lib/metaChannelRolloutServer";
import { normalizeThreadsPublicationMode, normalizeThreadsPublicationPreferences, isThreadsPublicationModeEnabled } from "@/lib/threadsPublicationPreferences";
import { applyInrAgentThreadsPublicationSettings, readInrAgentThreadsPublicationSettings, projectInrAgentThreadsPublishPayload } from "@/lib/inrAgentThreadsPublication";
import { NextResponse } from "next/server";
import { saveAgentPublicationChannels } from "@/lib/inrAgentPublicationChannelSelectionServer";
import { saveInrAgentPublicationRevision } from "@/lib/inrAgentPublicationRevisionServer";
import { inrAgentPublicationNeedsRevisionReview } from "@/lib/inrAgentPublicationRevision";
import { rescheduleAgentPublication, InrAgentScheduleMutationError } from "@/lib/inrAgentScheduleMutationServer";
import { assertBoosterSoundtrackAccess, normalizeBoosterSoundtrackId } from "@/lib/boosterSoundtracks";
import { validSoundtrackStartMs } from "@/lib/publicationSoundtrackStart";
import {
  applyInrAgentPublicationSoundtrack,
  isInrAgentPublicationSoundtrackLocked,
} from "@/lib/inrAgentPublicationSoundtrack";
import { filterInrAgentPublicationChannels, preparedInrAgentPublicationChannels, selectedInrAgentPublicationChannels } from "@/lib/inrAgentPublicationChannelSelection";
import { ensureInrAgentMediaFormats } from "@/lib/inrAgentMediaFormatGeneration";
import { readInrAgentMediaFormatVariants } from "@/lib/inrAgentMediaFormats";
import {
  rowToInrAgentAction,
  sanitizeInrAgentActionStatus,
  summarizeInrAgentActions,
} from "@/lib/inrAgentActions";
import { requireUser } from "@/lib/requireUser";
import { agentPublicationHistoryWindow } from "@/lib/inrAgentPublicationHistory";
import { refreshImageAssetUrls, refreshPublishMediaUrl, refreshPublishPayloadMediaUrls } from "@/lib/inrAgentMediaPreview";
import { buildStorageContentUrl } from "@/lib/storageContentUrl";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { toExactStorageArrayBuffer } from "@/lib/supabaseStorageBinary";
import { normalizeMailSubject } from "@/lib/mailEncoding";
import { normalizeRichMailHtmlForSend } from "@/lib/mailRichText";
import { buildVideoSettingsByChannel } from "@/lib/boosterVideoSettings";
import { randomUUID } from "crypto";
import {
  buildVideoAiContextReference,
  normalizeVideoAiContextReference,
  videoAiContextReferenceAliases,
  type VideoAiContextReference,
} from "@/lib/videoAiContextReference";
import {
  getPublicationMaxImageCountForChannel,
} from "@/lib/mediaRules";
import {
  isInstagramPublicationPlacementEnabled,
  normalizeInstagramPublicationPreferences,
} from "@/lib/instagramPublicationPreferences";
import {
  isFacebookPublicationPlacementEnabled,
  normalizeFacebookPublicationPreferences,
} from "@/lib/facebookPublicationPreferences";
import {
  applyInrAgentPublicationPlacement,
  readInrAgentPublicationPlacement,
  isInrAgentMetaChannel,
  normalizeInrAgentPublicationPlacement,
} from "@/lib/inrAgentPublicationPlacement";
import {
  applyInrAgentPinterestBoardSelection,
  normalizeInrAgentPinterestBoardSelection,
  readInrAgentPinterestBoardSelection,
} from "@/lib/inrAgentPinterestBoard";
import {
  getDashboardEditionForAuthUser,
  premiumRequiredApiResponse,
} from "@/lib/dashboardEditionServer";
import {
  filterStandardAgentItems,
  isStandardAgentActionDescriptor,
} from "@/lib/standardAgentPolicy";
import { validateXUrlFreeText } from "@/lib/xChannel";
import {
  asRecord,
  buildPublishMediaAdaptation,
  buildPublishMediaReadiness,
  buildPublishPreviewTextFromPosts,
  cleanBoosterPost,
  cleanPublishChannel,
  cleanPublishHashtags,
  cleanPublishMedia,
  cleanText,
  fileExtensionFromMimeOrPath,
  isPublishAction,
  normalizePublishChannels,
  publishCanRunWithoutMedia,
  publishChannelRequiresMedia,
  publishChannelRequiresVideo,
  readPublishChannelValue,
  readPublishPost,
  removePublishChannelValue,
  type PublishChannelKey,
  type PublishDraftMedia,
} from "./actionPublishDraft.foundations";

export const runtime = "nodejs";
export const maxDuration = 800;

function isMissingTableError(
  error: { code?: string; message?: string } | null | undefined,
) {
  const message = String(error?.message || "").toLowerCase();
  return (
    error?.code === "42P01" ||
    error?.code === "42703" ||
    error?.code === "PGRST205" ||
    message.includes("inr_agent_actions")
  );
}

const ACTION_SELECT =
  "id, automation_key, action_type, target_tool, title, summary, preview_text, target_channels, target_themes, recipients, image_assets, payload, validation_required, execution_policy, status, scheduled_for, prepared_at, validated_at, refused_at, completed_at, last_error, created_at, updated_at, editorial_state:metadata->>editorialState, editorial_last_error_code:metadata->>editorialLastErrorCode, editorial_last_error:metadata->>editorialLastError";
function withFreshReportDocument(payload: Record<string, unknown>) {
  const reportRecord = asRecord(payload.reportDocument);
  if (!reportRecord) return payload;

  const storagePath = String(
    reportRecord.storagePath ||
      reportRecord.storage_path ||
      reportRecord.path ||
      "",
  ).trim();
  const bucket = String(reportRecord.bucket || "inr-agent-reports").trim();
  if (!storagePath || !bucket) return payload;

  return Promise.resolve({
    ...payload,
    reportDocument: {
      ...reportRecord,
      bucket,
      storagePath,
      downloadUrl: buildStorageContentUrl(bucket, storagePath) || "",
    },
  });
}

async function refreshActionImageUrls(
  action: ReturnType<typeof rowToInrAgentAction>,
) {
  const imageAssets = await refreshImageAssetUrls(action.imageAssets);
  let payload = await refreshPublishPayloadMediaUrls({ ...action.payload });
  const nestedPublishPayload = asRecord(payload.publishPayload);
  if (nestedPublishPayload) {
    payload.publishPayload = await refreshPublishPayloadMediaUrls(
      nestedPublishPayload,
    );
  }
  const mediaRecord = asRecord(
    payload.media ||
      payload.mediaAsset ||
      payload.image ||
      payload.imageAsset ||
      payload.video ||
      payload.videoAsset,
  );
  if (mediaRecord) {
    const freshMedia = await refreshPublishMediaUrl(mediaRecord);
    const freshRecord = asRecord(freshMedia) || mediaRecord;
    payload.media = freshRecord;
    payload.mediaAsset = freshRecord;
    const kind = String(
      freshRecord.kind ||
        freshRecord.mediaType ||
        freshRecord.media_type ||
        freshRecord.mimeType ||
        freshRecord.type ||
        "",
    )
      .toLowerCase()
      .includes("video")
      ? "video"
      : "image";
    if (kind === "video") {
      payload.video = freshRecord;
      payload.videoAsset = freshRecord;
    } else {
      payload.image = freshRecord;
      payload.imageAsset = freshRecord;
    }
  }
  payload = await withFreshReportDocument(payload);
  return { ...action, imageAssets, payload };
}

function cleanEmail(value: unknown) {
  const email = String(value ?? "")
    .trim()
    .toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(email) ? email : "";
}

function isMissingDraftMetadataColumn(
  error:
    | { code?: string; message?: string; details?: string; hint?: string }
    | null
    | undefined,
) {
  const msg = String(
    error?.message || error?.details || error?.hint || "",
  ).toLowerCase();
  return (
    error?.code === "PGRST204" ||
    msg.includes("folder") ||
    msg.includes("track_kind") ||
    msg.includes("track_type") ||
    msg.includes("template_key") ||
    msg.includes("attachments")
  );
}

function cleanDraftAttachment(item: unknown) {
  const record = asRecord(item);
  if (!record) return null;

  const bucket = cleanText(record.bucket, 120);
  const path = cleanText(
    record.path || record.storagePath || record.storage_path,
    500,
  );
  if (!bucket || !path) return null;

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
    size:
      typeof record.size === "number" && Number.isFinite(record.size)
        ? record.size
        : null,
  };
}

function cleanDraftAttachments(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map(cleanDraftAttachment).filter(Boolean).slice(0, 10);
}

function recipientsToEmails(value: unknown) {
  const recipients = Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const emails: string[] = [];

  for (const item of recipients) {
    const record = asRecord(item);
    const email = cleanEmail(record?.email || item);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    emails.push(email);
  }

  return emails;
}

type CampaignRecipientInput = {
  contact_id: string | null;
  display_name: string | null;
  email: string;
  phone?: string | null;
  contact_type?: string | null;
  category?: string | null;
  company_name?: string | null;
  city?: string | null;
  postal_code?: string | null;
};

function normalizeCampaignRecipientInputs(
  value: unknown,
): CampaignRecipientInput[] {
  const recipients = Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const out: CampaignRecipientInput[] = [];

  for (const item of recipients) {
    const record = asRecord(item);
    const email = cleanEmail(record?.email || item);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push({
      contact_id:
        cleanText(record?.contact_id || record?.contactId || record?.id, 140) ||
        null,
      display_name:
        cleanText(
          record?.display_name ||
            record?.displayName ||
            record?.name ||
            record?.company_name ||
            record?.companyName,
          220,
        ) || null,
      email,
      phone: cleanText(record?.phone, 80) || null,
      contact_type:
        cleanText(record?.contact_type || record?.contactType, 80) || null,
      category: cleanText(record?.category, 80) || null,
      company_name:
        cleanText(record?.company_name || record?.companyName, 180) || null,
      city: cleanText(record?.city, 120) || null,
      postal_code:
        cleanText(record?.postal_code || record?.postalCode, 20) || null,
    });
  }

  return out.slice(0, 1000);
}

function isCampaignAction(action: ReturnType<typeof rowToInrAgentAction>) {
  return (
    (action.automationKey === "grow" || action.automationKey === "loyalty") &&
    (action.targetTool === "propulser" ||
      action.targetTool === "fideliser" ||
      action.targetTool === "mails")
  );
}

function buildCampaignPreviewText(
  subject: string,
  bodyText: string,
  recipients: CampaignRecipientInput[],
) {
  return [
    `Objet : ${subject}`,
    bodyText,
    `Destinataires proposés : ${recipients.length} contact${recipients.length > 1 ? "s" : ""} CRM`,
  ].join("\n\n");
}

async function readAgentMediaBuffer(media: NonNullable<PublishDraftMedia>) {
  const bucket = cleanText(media.bucket || "inrcy-pro-media", 120);
  const storagePath = cleanText(media.storagePath || media.path, 900);
  if (bucket && storagePath) {
    const downloaded = await supabaseAdmin.storage
      .from(bucket)
      .download(storagePath);
    if (downloaded.error || !downloaded.data) {
      throw new Error("Média iNr’Agent supprimé ou indisponible dans le stockage.");
    }
    return {
      buffer: Buffer.from(await downloaded.data.arrayBuffer()),
      mimeType:
        downloaded.data.type ||
        cleanText(media.mimeType || media.type, 140) ||
        "application/octet-stream",
      sourceBucket: bucket,
      sourceStoragePath: storagePath,
    };
  }

  const url = cleanText(media.url || media.publicUrl, 2000);
  if (!url) throw new Error("Média iNr’Agent indisponible.");
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Média iNr’Agent indisponible.");
  }
  return {
    buffer: Buffer.from(await response.arrayBuffer()),
    mimeType:
      response.headers.get("content-type") ||
      cleanText(media.mimeType || media.type, 140) ||
      "application/octet-stream",
    sourceBucket: bucket || null,
    sourceStoragePath: storagePath || null,
  };
}

function safeDraftFileName(value: string, fallback: string) {
  const raw = String(value || fallback || "media")
    .split(/[\\/]/)
    .pop() || fallback || "media";
  const clean = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/[-_]{2,}/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .toLowerCase();
  return clean || fallback || "media";
}

async function copyAgentMediaToBoosterDraft(args: {
  userId: string;
  media: NonNullable<PublishDraftMedia>;
  folder: "booster-drafts";
}) {
  const { media } = args;
  const read = await readAgentMediaBuffer(media);
  const extension = fileExtensionFromMimeOrPath(
    read.mimeType,
    cleanText(media.storagePath || media.path, 900),
  );
  const baseName = safeDraftFileName(
    cleanText(media.name || media.title, 180),
    media.kind === "video" ? "video-inragent" : "image-inragent",
  ).replace(/\.[^.]+$/, "");
  const storagePath = `${args.userId}/${args.folder}/${randomUUID()}-${baseName}.${extension}`;
  const { error: uploadError } = await supabaseAdmin.storage
    .from("booster")
    .upload(storagePath, toExactStorageArrayBuffer(read.buffer), {
      contentType: read.mimeType,
      upsert: false,
      cacheControl: "3600",
    });
  if (uploadError) {
    throw new Error(
      uploadError.message || "Impossible de créer le brouillon média.",
    );
  }
  const publicUrl = String(
    supabaseAdmin.storage.from("booster").getPublicUrl(storagePath)?.data
      ?.publicUrl || "",
  ).trim();
  if (!publicUrl) throw new Error("URL du brouillon média introuvable.");
  return {
    storagePath,
    publicUrl,
    mimeType: read.mimeType,
    size: read.buffer.byteLength,
    sourceBucket: read.sourceBucket,
    sourceStoragePath: read.sourceStoragePath,
  };
}

async function buildPublishDraftMediaPayload(args: {
  userId: string;
  actionId: string;
  media: PublishDraftMedia;
  videoAiContextRef: VideoAiContextReference | null;
}) {
  const { media } = args;
  if (!media) return { imageDrafts: [] as Record<string, unknown>[], videoDraft: null as Record<string, unknown> | null };

  const copied = await copyAgentMediaToBoosterDraft({
    userId: args.userId,
    media,
    folder: "booster-drafts",
  });

  if (media.kind === "video") {
    const transformedVariants = Array.isArray(media.transformedVariants)
      ? media.transformedVariants.filter(Boolean).slice(0, 12)
      : [];
    const sourceMetadata = {
      width: media.width || null,
      height: media.height || null,
      duration: media.duration_seconds || media.duration || null,
      size: copied.size || media.size || 0,
      type: copied.mimeType || media.mimeType || media.type || "video/mp4",
      ratio:
        media.width && media.height
          ? Number(media.width) / Number(media.height)
          : null,
      ratioLabel: "",
      orientation:
        media.width && media.height
          ? Number(media.width) > Number(media.height)
            ? "horizontal"
            : Number(media.width) < Number(media.height)
              ? "vertical"
              : "square"
          : "unknown",
      orientationLabel: "",
    };
    return {
      imageDrafts: [] as Record<string, unknown>[],
      videoDraft: {
        name: media.name || media.title || `video-iNrAgent-${args.actionId}.mp4`,
        type: copied.mimeType || media.mimeType || media.type || "video/mp4",
        size: copied.size || media.size || 0,
        lastModified: Date.now(),
        duration: media.duration_seconds || media.duration || null,
        sourceMetadata,
        storagePath: copied.storagePath,
        publicUrl: copied.publicUrl,
        url: copied.publicUrl,
        transformedVariants,
        ...videoAiContextReferenceAliases(args.videoAiContextRef),
      },
    };
  }

  return {
    imageDrafts: [
      {
        name: media.name || media.title || `image-iNrAgent-${args.actionId}.jpg`,
        type: copied.mimeType || media.mimeType || media.type || "image/jpeg",
        size: copied.size || media.size || 0,
        lastModified: Date.now(),
        storagePath: copied.storagePath,
        publicUrl: copied.publicUrl,
        url: copied.publicUrl,
        originalPublicUrl: media.publicUrl || media.url || null,
        originalStoragePath: media.storagePath || media.path || null,
        imageKey: media.id || args.actionId,
      },
    ],
    videoDraft: null as Record<string, unknown> | null,
  };
}

async function readCampaignAction(actionId: string, userId: string) {
  const { data: currentRow, error: readError } = await supabaseAdmin
    .from("inr_agent_actions")
    .select(ACTION_SELECT)
    .eq("id", actionId)
    .eq("user_id", userId)
    .single();

  if (readError || !currentRow) {
    return {
      action: null,
      response: isMissingTableError(readError)
        ? NextResponse.json(
            {
              error:
                "La table inr_agent_actions doit être créée dans Supabase.",
              tableMissing: true,
            },
            { status: 500 },
          )
        : NextResponse.json(
            { error: "Action iNr’Agent introuvable." },
            { status: 404 },
          ),
    };
  }

  const action = rowToInrAgentAction(currentRow as any);
  if (!isCampaignAction(action)) {
    return {
      action: null,
      response: NextResponse.json(
        {
          error:
            "Cette modification est réservée aux campagnes Propulser/Fidéliser préparées par iNr’Agent.",
        },
        { status: 400 },
      ),
    };
  }

  return { action, response: null };
}

async function updateCampaignAction(args: {
  actionId: string;
  userId: string;
  patch: Record<string, unknown>;
}) {
  const { data, error } = await supabaseAdmin
    .from("inr_agent_actions")
    .update({
      ...args.patch,
      updated_at: new Date().toISOString(),
      last_error: null,
    })
    .eq("id", args.actionId)
    .eq("user_id", args.userId)
    .select(ACTION_SELECT)
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      return {
        response: NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        ),
      };
    }
    return {
      response: NextResponse.json(
        {
          error:
            error.message || "Modification de l’action iNr’Agent impossible.",
        },
        { status: 500 },
      ),
    };
  }

  const action = await refreshActionImageUrls(rowToInrAgentAction(data));
  return { action };
}

async function fetchConnectedMailAccount(userId: string, accountId: string) {
  const { data, error } = await supabaseAdmin
    .from("integrations")
    .select(
      "id,provider,account_email,email_address,display_name,resource_label,status,settings",
    )
    .eq("id", accountId)
    .eq("user_id", userId)
    .eq("category", "mail")
    .eq("status", "connected")
    .maybeSingle();

  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  const settings = asRecord(row.settings) || {};
  const accountEmail = cleanText(
    row.account_email ||
      row.email_address ||
      settings.email ||
      settings.account_email,
    180,
  );
  const displayName = cleanText(row.display_name || settings.display_name, 180);
  return {
    id: cleanText(row.id, 140),
    provider: cleanText(row.provider, 80),
    email_address: accountEmail || null,
    account_email: accountEmail || null,
    email: accountEmail || null,
    display_name: displayName || null,
    label:
      accountEmail ||
      cleanText(row.resource_label || row.provider || "Boîte mail", 180),
  };
}

function buildDraftPayloadFromAgentAction(args: {
  action: ReturnType<typeof rowToInrAgentAction>;
  userId: string;
}) {
  const { action } = args;
  const payload = action.payload || {};
  const mailAccount = asRecord(payload.mailAccount) || {};
  const automationKey = action.automationKey === "loyalty" ? "loyalty" : "grow";
  const recipients = recipientsToEmails(
    payload.recipients || action.recipients,
  );
  const subject = normalizeMailSubject(
    cleanText(
      payload.campaignSubject || payload.subject || action.title,
      220,
    ) || "(sans objet)",
  );
  const bodyText = cleanText(
    payload.campaignBody ||
      payload.bodyText ||
      payload.text ||
      action.previewText,
    6000,
  );
  const bodyHtml = normalizeRichMailHtmlForSend(
    bodyText,
    typeof payload.bodyHtml === "string" ? payload.bodyHtml : typeof payload.html === "string" ? payload.html : "",
  );
  const folder =
    cleanText(payload.folder, 80) ||
    (automationKey === "loyalty" ? "fidelisations" : "propulsions");
  const trackKind =
    cleanText(payload.trackKind, 80) ||
    (automationKey === "loyalty" ? "fideliser" : "propulser");
  const trackType = cleanText(
    payload.trackType || payload.theme || action.targetThemes[0],
    80,
  );
  const templateKey = cleanText(payload.templateKey, 160);
  const accountId = cleanText(
    payload.accountId || payload.mailAccountId || mailAccount.id,
    120,
  );
  const provider = cleanText(
    mailAccount.provider || payload.provider || payload.mailProvider,
    80,
  );

  const draftPayload = {
    user_id: args.userId,
    integration_id: accountId || null,
    type: "mail",
    status: "draft",
    to_emails: recipients.join("; "),
    subject,
    body_text: bodyText || null,
    body_html: bodyHtml || null,
    provider: provider || null,
    source_doc_save_id: null,
    source_doc_type: null,
    source_doc_number: null,
    folder,
    track_kind: trackKind,
    track_type: trackType || null,
    template_key: templateKey || null,
    attachments: cleanDraftAttachments(payload.attachments),
  };

  const legacyPayload = {
    user_id: draftPayload.user_id,
    integration_id: draftPayload.integration_id,
    type: draftPayload.type,
    status: draftPayload.status,
    to_emails: draftPayload.to_emails,
    subject: draftPayload.subject,
    body_text: draftPayload.body_text,
    body_html: draftPayload.body_html,
    provider: draftPayload.provider,
    source_doc_save_id: draftPayload.source_doc_save_id,
    source_doc_type: draftPayload.source_doc_type,
    source_doc_number: draftPayload.source_doc_number,
  };

  return { payload, draftPayload, legacyPayload };
}


async function savePublishActionAsBoosterDraft(args: {
  actorAuthUserId: string;
  actionId: string;
  userId: string;
}) {
  const { data: currentRow, error: readError } = await supabaseAdmin
    .from("inr_agent_actions")
    .select(ACTION_SELECT)
    .eq("id", args.actionId)
    .eq("user_id", args.userId)
    .single();

  if (readError || !currentRow) {
    if (isMissingTableError(readError)) {
      return {
        response: NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        ),
      };
    }
    return {
      response: NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      ),
    };
  }

  const action = rowToInrAgentAction(currentRow as any);
  if (!isPublishAction(action)) {
    return {
      response: NextResponse.json(
        {
          error:
            "Seules les publications Booster peuvent être enregistrées en brouillon iNrSend.",
        },
        { status: 400 },
      ),
    };
  }

  const payload = action.payload || {};
  const candidates = normalizePublishChannels(payload.selectedChannels || payload.channels || action.targetChannels);
  const snapchatAccess = candidates.includes("snapchat") && await (await import("@/lib/premiumSocialAccess")).hasSnapchatAccess(args.userId, args.actorAuthUserId);
  const rawChannels = filterInrAgentPublicationChannels(payload, candidates, snapchatAccess);
  if (rawChannels.some(requiresPremiumSocialAccess) &&
      !await (await import("@/lib/premiumSocialAccess")).hasPremiumSocialAccess(args.userId, rawChannels, args.actorAuthUserId)) {
    return { response: NextResponse.json({ error: "Snapchat et Dailymotion nécessitent un abonnement Premium actif.", code: "premium_required" }, { status: 403 }) };
  }
  const media = cleanPublishMedia(
    payload.media ||
      payload.mediaAsset ||
      payload.video ||
      payload.videoAsset ||
      payload.image ||
      payload.imageAsset,
  );
  const activeMediaMode = media?.kind === "video" ? "video" : media?.kind === "image" ? "images" : "none";
  const channels = rawChannels.filter((channel) => {
    if (activeMediaMode === "video") return true;
    if (publishChannelRequiresVideo(channel)) return false;
    if (publishChannelRequiresMedia(channel)) return Boolean(media);
    return publishCanRunWithoutMedia(channel) || Boolean(media);
  });

  if (!channels.length) {
    return {
      response: NextResponse.json(
        {
          error:
            "Aucun canal prêt à enregistrer en brouillon. Les canaux sélectionnés nécessitent un média ou une vidéo.",
        },
        { status: 400 },
      ),
    };
  }

  const rawPostByChannel = asRecord(payload.postByChannel) || {};
  const fallbackText = cleanText(
    action.summary || payload.idea || action.title || "Publication préparée par iNr’Agent.",
    1200,
  );
  const postByChannel = Object.fromEntries(
    channels.map((channel) => [
      channel,
      cleanBoosterPost(readPublishPost(rawPostByChannel, channel), fallbackText, channel),
    ]),
  );
  const firstPost =
    channels.map((channel) => asRecord(postByChannel[channel])).find((post) => cleanText(post?.content || post?.title, 1200)) ||
    asRecord(Object.values(postByChannel)[0]) ||
    {};
  const firstTitle = cleanText(firstPost.title || firstPost.subject, 180);
  const firstContent = cleanText(firstPost.content || firstPost.text || firstPost.body, 1200);
  const channelMediaModes = Object.fromEntries(
    channels.map((channel) => [channel, activeMediaMode]),
  );

  const videoPreparation = asRecord(payload.videoAiPreparation) || {};
  const videoAiContextRef =
    normalizeVideoAiContextReference(payload.videoAiContextRef) ||
    buildVideoAiContextReference({
      mediaAssetId: payload.mediaAssetId || media?.id,
      mediaSource: media?.source,
      preparationVersion:
        payload.videoAiContextVersion || videoPreparation.version,
      sourceFingerprint:
        payload.videoFingerprint || videoPreparation.sourceFingerprint,
      persisted: videoPreparation.persisted,
    });

  const { imageDrafts, videoDraft } = await buildPublishDraftMediaPayload({
    userId: args.userId,
    actionId: action.id,
    media,
    videoAiContextRef,
  });

  const videoSettingsSource =
    media?.kind === "video"
      ? asRecord(media.videoSettingsByChannel) ||
        asRecord(payload.videoSettingsByChannel) ||
        (asRecord(media.videoSettings)
          ? Object.fromEntries(channels.map((channel) => [channel, media.videoSettings]))
          : null)
      : null;
  const videoSettingsByChannel =
    media?.kind === "video"
      ? buildVideoSettingsByChannel({
          channels: channels as any,
          videoSettingsByChannel: videoSettingsSource,
          sourceMetadata: asRecord(videoDraft?.sourceMetadata) || null,
        })
      : {};
  const videoFormatByChannel = Object.fromEntries(
    Object.entries(videoSettingsByChannel).map(([channel, settings]) => [
      channel,
      settings?.format || null,
    ]),
  );
  const videoAdaptationModeByChannel = Object.fromEntries(
    Object.entries(videoSettingsByChannel).map(([channel, settings]) => [
      channel,
      settings?.adaptationMode || null,
    ]),
  );
  const channelLabels = channels
    .map((channel) => channel)
    .join(" / ");
  const instagramPost = asRecord(postByChannel.instagram);
  const instagramHashtagsInput = Array.isArray(instagramPost?.hashtags)
    ? instagramPost.hashtags.map((tag) => `#${String(tag).replace(/^#+/, "")}`).join(" ")
    : "";
  const now = new Date().toISOString();
  const draftPayload = projectInrAgentThreadsPublishPayload({
    status: "draft",
    title: firstTitle || action.title || "Brouillon publication",
    preview: firstContent || fallbackText || channelLabels,
    content: firstContent || "",
    idea: cleanText(payload.idea || action.summary, 1000),
    theme: cleanText(payload.boosterTheme || payload.theme, 80) || "",
    contentStyle: cleanText(payload.contentStyle, 40) || "equilibre",
    channel: channelLabels,
    channels,
    postByChannel,
    mediaType: media?.kind === "video" ? "video" : "images",
    channelMediaModes,
    mediaModeByChannel: channelMediaModes,
    ...(channels.includes("dailymotion") ? { dailymotionForKids: payload.dailymotionForKids ?? asRecord(payload.publishPayload)?.dailymotionForKids } : {}),
    ...(channels.includes("snapchat") ? { snapchatMode: (payload.snapchatMode ?? asRecord(payload.publishPayload)?.snapchatMode) === "spotlight" ? "spotlight" : "story" } : {}),
    ...(channels.includes("threads") ? { threadsPublicationSettings: readInrAgentThreadsPublicationSettings(payload) } : {}),
    videoFormatByChannel,
    videoAdaptationModeByChannel,
    videoSettingsByChannel,
    imageNames: imageDrafts.map((image) => ({
      name: image.name,
      type: image.type,
      size: image.size,
    })),
    videoName: videoDraft
      ? {
          name: videoDraft.name,
          type: videoDraft.type,
          size: videoDraft.size,
          duration: videoDraft.duration,
        }
      : null,
    videoSourceMetadata: videoDraft?.sourceMetadata || null,
    imageDrafts,
    videoDraft,
    ...videoAiContextReferenceAliases(videoAiContextRef),
    useImagesForAI: true,
    imageSettingsByChannel: asRecord(payload.imageSettingsByChannel) || {},
    instagramHashtagsInput,
    saved_at: now,
    origin: {
      source: "inr_agent",
      label: "iNr’Agent",
      icon: "🤖",
      actionId: action.id,
      automationKey: action.automationKey,
    },
    source: "inr_agent",
    workflowTool: "booster",
    workflowAction: "publier",
    inrAgentActionId: action.id,
  });

  const { data: draft, error: draftError } = await supabaseAdmin
    .from("app_events")
    .insert({
      user_id: args.userId,
      module: "booster",
      type: "publish_draft",
      payload: draftPayload,
    })
    .select("id")
    .single();

  if (draftError) {
    return {
      response: NextResponse.json(
        {
          error:
            draftError.message ||
            "Impossible d’enregistrer la publication en brouillon iNrSend.",
        },
        { status: 500 },
      ),
    };
  }

  const draftId = cleanText((draft as Record<string, unknown> | null)?.id, 120) || null;
  const { data, error } = await supabaseAdmin
    .from("inr_agent_actions")
    .update({
      status: "cancelled",
      completed_at: now,
      last_error: null,
      summary: `${action.summary} Publication conservée en brouillon dans iNrSend.`,
      payload: {
        ...payload,
        movedToInrSendDraft: {
          ok: true,
          draftId,
          movedAt: now,
          reason: "user_saved_publish_from_inr_agent",
          type: "publish_draft",
        },
      },
      updated_at: now,
    })
    .eq("id", args.actionId)
    .eq("user_id", args.userId)
    .select(ACTION_SELECT)
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      return {
        response: NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        ),
      };
    }
    return {
      response: NextResponse.json(
        {
          error:
            error.message ||
            "Impossible de fermer l’action iNr’Agent après enregistrement du brouillon.",
        },
        { status: 500 },
      ),
    };
  }

  const updatedAction = await refreshActionImageUrls(rowToInrAgentAction(data));
  return { action: updatedAction, draftId };
}

async function saveCampaignActionAsInrSendDraft(args: {
  actionId: string;
  userId: string;
}) {
  const { data: currentRow, error: readError } = await supabaseAdmin
    .from("inr_agent_actions")
    .select(ACTION_SELECT)
    .eq("id", args.actionId)
    .eq("user_id", args.userId)
    .single();

  if (readError || !currentRow) {
    if (isMissingTableError(readError)) {
      return {
        response: NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        ),
      };
    }
    return {
      response: NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      ),
    };
  }

  const action = rowToInrAgentAction(currentRow as any);
  const isCampaignAction =
    (action.automationKey === "grow" || action.automationKey === "loyalty") &&
    (action.targetTool === "propulser" ||
      action.targetTool === "fideliser" ||
      action.targetTool === "mails");

  if (!isCampaignAction) {
    return {
      response: NextResponse.json(
        {
          error:
            "Seules les campagnes Propulser/Fidéliser peuvent être enregistrées en brouillon iNrSend.",
        },
        { status: 400 },
      ),
    };
  }

  const { payload, draftPayload, legacyPayload } =
    buildDraftPayloadFromAgentAction({
      action,
      userId: args.userId,
    });

  let { data: draft, error: draftError } = await supabaseAdmin
    .from("send_items")
    .insert(draftPayload as any)
    .select("id")
    .single();

  if (draftError && isMissingDraftMetadataColumn(draftError)) {
    const legacyInsert = await supabaseAdmin
      .from("send_items")
      .insert(legacyPayload)
      .select("id")
      .single();
    draft = legacyInsert.data;
    draftError = legacyInsert.error;
  }

  if (draftError) {
    return {
      response: NextResponse.json(
        {
          error:
            draftError.message ||
            "Impossible d’enregistrer la campagne en brouillon iNrSend.",
        },
        { status: 500 },
      ),
    };
  }

  const now = new Date().toISOString();
  const draftId =
    cleanText((draft as Record<string, unknown> | null)?.id, 120) || null;
  const { data, error } = await supabaseAdmin
    .from("inr_agent_actions")
    .update({
      status: "cancelled",
      completed_at: now,
      last_error: null,
      summary: `${action.summary} Campagne conservée en brouillon dans iNrSend.`,
      payload: {
        ...payload,
        movedToInrSendDraft: {
          ok: true,
          draftId,
          movedAt: now,
          reason: "user_saved_from_inr_agent",
        },
      },
      updated_at: now,
    })
    .eq("id", args.actionId)
    .eq("user_id", args.userId)
    .select(ACTION_SELECT)
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      return {
        response: NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        ),
      };
    }
    return {
      response: NextResponse.json(
        {
          error:
            error.message ||
            "Impossible de fermer l’action iNr’Agent après enregistrement du brouillon.",
        },
        { status: 500 },
      ),
    };
  }

  const updatedAction = await refreshActionImageUrls(rowToInrAgentAction(data));
  return { action: updatedAction, draftId };
}

export async function GET() {
  const { errorResponse, authUserId, activeUserId } = await requireUser();
  if (errorResponse) return errorResponse;
  const planningFrom = agentPublicationHistoryWindow().from;
  const readPlanningPage = (offset: number) => supabaseAdmin
    .from("inr_agent_actions")
    .select(ACTION_SELECT)
    .eq("user_id", activeUserId)
    .gte("scheduled_for", planningFrom)
    .order("scheduled_for", { ascending: true })
    .range(offset, offset + 499);
  const [edition, { data, error }, firstPlanningPage] = await Promise.all([
    getDashboardEditionForAuthUser(authUserId),
    supabaseAdmin
      .from("inr_agent_actions")
      .select(ACTION_SELECT)
      .eq("user_id", activeUserId)
      .order("created_at", { ascending: false })
      .limit(120),
    readPlanningPage(0),
  ]);
  const standardMode = edition === "standard";

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json({
        actions: [],
        stats: summarizeInrAgentActions([]),
        tableMissing: true,
      });
    }
    console.warn("[inr-agent-actions] read failed", error);
    return NextResponse.json(
      { error: "Lecture des actions iNr'Agent impossible" },
      { status: 500 },
    );
  }

  // Keep every dated planning action, even when more than 120 newer drafts exist.
  const planningRows: NonNullable<typeof data> = [];
  for (let offset = 0; ; offset += 500) {
    const page = offset === 0 ? firstPlanningPage : await readPlanningPage(offset);
    if (page.error) {
      console.warn("[inr-agent-actions] planning read failed", page.error);
      return NextResponse.json({ error: "Lecture du planning iNr'Agent impossible" }, { status: 500 });
    }
    const batch = page.data || [];
    planningRows.push(...batch);
    if (batch.length < 500) break;
  }

  const mergedRows = Array.from(new Map(
    [...planningRows, ...(data || [])].map((row) => [row.id, row]),
  ).values()).sort((left, right) =>
    Date.parse(String(right.created_at || "")) - Date.parse(String(left.created_at || "")),
  );

  const visibleRows = Array.isArray(mergedRows)
    ? standardMode
      ? filterStandardAgentItems(mergedRows)
      : mergedRows
    : [];
  const rawActions = visibleRows.length
    ? visibleRows.map((row) => rowToInrAgentAction(row))
    : [];
  const actions = await Promise.all(rawActions.map(refreshActionImageUrls));
  return NextResponse.json({
    actions,
    stats: summarizeInrAgentActions(actions),
    tableMissing: false,
  });
}

export async function PATCH(request: Request) {
  const { errorResponse, authUserId, activeUserId } = await requireUser();
  if (errorResponse) return errorResponse;
  const edition = await getDashboardEditionForAuthUser(authUserId);
  const standardMode = edition === "standard";

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }

  const requestBody = body as {
    actionId?: unknown;
    status?: unknown;
    editType?: unknown;
    subject?: unknown;
    bodyText?: unknown;
    bodyHtml?: unknown;
    recipients?: unknown;
    accountId?: unknown;
    attachments?: unknown;
    channel?: unknown;
    placement?: unknown;
    includeStory?: unknown;
    soundtrackId?: unknown;
    soundtrackStartMs?: unknown;
    fullScreen?: unknown;
    mode?: unknown;
    dailymotionForKids?: unknown;
    boardId?: unknown;
    boardName?: unknown;
    title?: unknown;
    content?: unknown;
    cta?: unknown;
    ctaMode?: unknown;
    ctaUrl?: unknown;
    ctaPhone?: unknown;
    ctaAction?: unknown;
    hashtags?: unknown;
    media?: unknown;
    removeMedia?: unknown;
    mediaOperation?: unknown;
    mediaIndex?: unknown;
    removalTarget?: unknown;
    applyToAllChannels?: unknown;
    scheduledFor?: unknown;
    channels?: unknown;
    expectedUpdatedAt?: unknown;
    allowIncompleteReview?: unknown;
    tiktokPublicationSettings?: unknown;
    confirmPending?: boolean;
  } | null;
  const actionId =
    typeof requestBody?.actionId === "string" ? requestBody.actionId : "";
  const status = sanitizeInrAgentActionStatus(requestBody?.status);
  const editType = cleanText(requestBody?.editType, 80);

  if (standardMode && actionId) {
    const { data: descriptorRow, error: descriptorError } = await supabaseAdmin
      .from("inr_agent_actions")
      .select("automation_key, action_type, target_tool")
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .maybeSingle();
    if (descriptorError) {
      return NextResponse.json(
        { error: "Vérification de l’action iNr’Agent impossible." },
        { status: 500 },
      );
    }
    if (!descriptorRow) {
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );
    }
    if (!isStandardAgentActionDescriptor(descriptorRow)) {
      return premiumRequiredApiResponse();
    }
  }

  if (editType === "restore_failed_editorial_publication") {
    if (edition === "basic") return premiumRequiredApiResponse();
    if (!isInrAgentActionId(actionId)) return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    try {
      const result = await restoreEditorialPreparation({ accountId: activeUserId, actionId,
        expectedUpdatedAt: requestBody?.expectedUpdatedAt, select: ACTION_SELECT,
        allowIncompleteReview: requestBody?.allowIncompleteReview === true });
      if (result.incomplete) return NextResponse.json({
        code: "INR_AGENT_EDITORIAL_INCOMPLETE", channels: result.incomplete,
      }, { status: 409 });
      return NextResponse.json({ action: await refreshActionImageUrls(result.action), saved: true });
    } catch (error) {
      if (error instanceof PublicationRefusalRestoreError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
      return NextResponse.json({ error: "Remise en attente indisponible." }, { status: 503 });
    }
  }

  if (editType === "restore_refused_publication" || editType === "restore_validated_publication") {
    if (!isInrAgentActionId(actionId)) return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    try {
      const action = await restoreInrAgentPublicationReview({ accountId: activeUserId, actionId,
        expectedUpdatedAt: requestBody?.expectedUpdatedAt, select: ACTION_SELECT,
        decision: editType === "restore_refused_publication" ? "refused" : "validated" });
      return NextResponse.json({ action: await refreshActionImageUrls(action), saved: true });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Remise en attente impossible.",
        code: error instanceof PublicationRefusalRestoreError ? error.code : "INR_AGENT_PUBLICATION_REVIEW_UNAVAILABLE" },
        { status: error instanceof PublicationRefusalRestoreError ? error.status : 500 });
    }
  }

  if (editType === "publish_channel_selection") {
    if (!isInrAgentActionId(actionId)) return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    return saveAgentPublicationChannels({ userId: activeUserId, actorAuthUserId: authUserId, actionId, channels: requestBody?.channels, expectedUpdatedAt: requestBody?.expectedUpdatedAt, tiktokPublicationSettings: requestBody?.tiktokPublicationSettings, confirmPending: requestBody?.confirmPending === true });
  }

  if (editType === "save_campaign_draft" || editType === "save_publish_draft") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const result =
      editType === "save_publish_draft"
        ? await savePublishActionAsBoosterDraft({
            actorAuthUserId: authUserId,
            actionId,
            userId: activeUserId,
          })
        : await saveCampaignActionAsInrSendDraft({
            actionId,
            userId: activeUserId,
          });

    if ("response" in result) return result.response;
    return NextResponse.json({
      action: result.action,
      draftId: result.draftId,
      savedAsDraft: true,
    });
  }

  if (editType === "reschedule_editorial") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const requestedScheduledFor = cleanText(requestBody?.scheduledFor, 80);
    const scheduledTimestamp = Date.parse(requestedScheduledFor);
    if (
      !requestedScheduledFor ||
      !Number.isFinite(scheduledTimestamp) ||
      scheduledTimestamp <= Date.now() + 30_000
    ) {
      return NextResponse.json(
        { error: "Choisissez une date et une heure dans le futur." },
        { status: 400 },
      );
    }

    const { data: currentRow, error: readError } = await supabaseAdmin
      .from("inr_agent_actions")
      .select(ACTION_SELECT)
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .single();

    if (readError || !currentRow) {
      if (isMissingTableError(readError)) {
        return NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        );
      }
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );
    }

    const currentAction = rowToInrAgentAction(currentRow as any);
    const currentPayload = currentAction.payload || {};
    const currentEditorialPlan = asRecord(currentPayload.editorialPlan);
    if (!isPublishAction(currentAction) || (!currentEditorialPlan && !inrAgentPublicationNeedsRevisionReview(currentPayload))) {
      return NextResponse.json(
        {
          error:
            "Cette programmation n’appartient pas à un contenu éditorial iNr’Agent.",
        },
        { status: 400 },
      );
    }
    if (
      ![
        "prepared",
        "pending_validation",
        "pending",
        "draft",
        "refused",
        "failed",
      ].includes(currentAction.status)
    ) {
      return NextResponse.json(
        { error: "Cette programmation ne peut plus être modifiée." },
        { status: 409 },
      );
    }

    const scheduledFor = new Date(scheduledTimestamp).toISOString();
    try {
      const saved = await rescheduleAgentPublication({ accountId: activeUserId, actionId,
        expectedUpdatedAt: requestBody?.expectedUpdatedAt, scheduledFor });
      return NextResponse.json({ action: await refreshActionImageUrls(rowToInrAgentAction(saved)), saved: true });
    } catch (error) {
      if (error instanceof InrAgentScheduleMutationError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
      console.warn("[inr-agent-actions] editorial reschedule failed", error);
      return NextResponse.json({ error: "Modification de la programmation impossible." }, { status: 500 });
    }
  }

  if (editType === "remove_publish_channel") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const channel = cleanPublishChannel(requestBody?.channel);
    if (!channel) {
      return NextResponse.json(
        { error: "Canal de publication invalide." },
        { status: 400 },
      );
    }

    const { data: currentRow, error: readError } = await supabaseAdmin
      .from("inr_agent_actions")
      .select(ACTION_SELECT)
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .single();

    if (readError || !currentRow) {
      if (isMissingTableError(readError)) {
        return NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        );
      }
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );
    }

    const currentAction = rowToInrAgentAction(currentRow as any);
    if (!isPublishAction(currentAction)) {
      return NextResponse.json(
        {
          error:
            "Cette modification est réservée aux publications Booster préparées par iNr’Agent.",
        },
        { status: 400 },
      );
    }

    const currentPayload = currentAction.payload || {};
    const currentPublishPayload = asRecord(currentPayload.publishPayload) || {};
    const arrayValue = (value: unknown) => (Array.isArray(value) ? value : []);
    const currentChannels = normalizePublishChannels([
      ...currentAction.targetChannels,
      ...arrayValue(currentPayload.selectedChannels),
      ...arrayValue(currentPayload.targetChannels),
      ...arrayValue(currentPayload.channels),
      ...arrayValue(currentPayload.boosterChannels),
      ...arrayValue(currentPublishPayload.channels),
      ...arrayValue(currentPublishPayload.selectedChannels),
    ]);

    if (!currentChannels.includes(channel)) {
      return NextResponse.json(
        { error: "Ce canal ne fait plus partie de cette publication." },
        { status: 409 },
      );
    }
    if (currentChannels.length <= 1) {
      const refusedAt = new Date().toISOString();
      const { data, error } = await supabaseAdmin
        .from("inr_agent_actions")
        .update({
          status: "refused",
          refused_at: refusedAt,
          updated_at: refusedAt,
          last_error: null,
        })
        .eq("id", actionId)
        .eq("user_id", activeUserId)
        .select(ACTION_SELECT)
        .single();

      if (error) {
        if (isMissingTableError(error)) {
          return NextResponse.json(
            {
              error: "La table inr_agent_actions doit être créée dans Supabase.",
              tableMissing: true,
            },
            { status: 500 },
          );
        }
        console.warn(
          "[inr-agent-actions] last publish channel refusal failed",
          error,
        );
        return NextResponse.json(
          { error: "Refus de la publication impossible." },
          { status: 500 },
        );
      }

      const action = await refreshActionImageUrls(rowToInrAgentAction(data));
      return NextResponse.json({
        action,
        removedChannel: channel,
        remainingChannels: [],
        publicationRefused: true,
        saved: true,
      });
    }

    const remainingChannels = currentChannels.filter(
      (candidate) => candidate !== channel,
    );
    const rawTargetSource = currentAction.targetChannels.length
      ? currentAction.targetChannels
      : arrayValue(currentPayload.targetChannels).length
        ? arrayValue(currentPayload.targetChannels)
        : arrayValue(currentPayload.selectedChannels);
    const remainingTargetChannels = rawTargetSource
      .filter((candidate) => cleanPublishChannel(candidate) !== channel)
      .map((candidate) => cleanText(candidate, 80))
      .filter(Boolean);

    const channelMapFields = [
      "postByChannel",
      "imagesByChannel",
      "videoByChannel",
      "mediaModeByChannel",
      "mediaReadinessByChannel",
      "mediaAdaptationByChannel",
      "videoSettingsByChannel",
      "videoFormatByChannel",
      "videoAdaptationModeByChannel",
      "imageSettingsByChannel",
    ] as const;
    const channelListFields = [
      "selectedChannels",
      "targetChannels",
      "channels",
      "boosterChannels",
      "uiChannels",
    ] as const;
    const withoutChannel = (source: Record<string, unknown>) => {
      const next = { ...source };
      if (channel === "snapchat") delete next.snapchatMode;
      if (channel === "dailymotion") delete next.dailymotionForKids;
      for (const field of channelMapFields) {
        const record = asRecord(next[field]);
        if (record) next[field] = removePublishChannelValue(record, channel);
      }
      for (const field of channelListFields) {
        if (!Array.isArray(next[field])) continue;
        next[field] = (next[field] as unknown[]).filter(
          (candidate) => cleanPublishChannel(candidate) !== channel,
        );
      }
      return next;
    };

    const editedAt = new Date().toISOString();
    const nextPublishPayload = withoutChannel(currentPublishPayload);
    const nextPayload = withoutChannel(currentPayload);
    if (Object.keys(currentPublishPayload).length) {
      nextPayload.publishPayload = nextPublishPayload;
    }
    nextPayload.lastManualEdit = {
      channel,
      editedAt,
      editType: "remove_publish_channel",
    };
    const nextPostByChannel =
      asRecord(nextPayload.postByChannel) ||
      asRecord(nextPublishPayload.postByChannel) ||
      {};
    const nextPreviewText = buildPublishPreviewTextFromPosts(
      nextPostByChannel,
      cleanText(
        currentAction.previewText || currentAction.summary || currentAction.title,
        1200,
      ),
    );

    const { data, error } = await supabaseAdmin
      .from("inr_agent_actions")
      .update({
        target_channels: remainingTargetChannels.length
          ? remainingTargetChannels
          : remainingChannels,
        payload: nextPayload,
        preview_text: nextPreviewText,
        updated_at: editedAt,
        ...(currentAction.status === "failed" ? {} : { last_error: null }),
      })
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .select(ACTION_SELECT)
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        return NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        );
      }
      console.warn("[inr-agent-actions] publish channel removal failed", error);
      return NextResponse.json(
        { error: "Suppression du canal impossible." },
        { status: 500 },
      );
    }

    const action = await refreshActionImageUrls(rowToInrAgentAction(data));
    return NextResponse.json({
      action,
      removedChannel: channel,
      remainingChannels,
      saved: true,
    });
  }

  if (editType === "publish_snapchat_mode" || editType === "publish_dailymotion_audience") {
    const isAudience = editType === "publish_dailymotion_audience";
    const channel = isAudience ? "dailymotion" : "snapchat";
    const mode = requestBody?.mode;
    const dailymotionForKids = requestBody?.dailymotionForKids;
    if (isAudience && (!actionId || requestBody?.channel !== channel || typeof dailymotionForKids !== "boolean")) {
      return NextResponse.json({ error: "Indiquez si la vidéo est destinée aux enfants.", code: "dailymotion_audience_required" }, { status: 400 });
    }
    if (!isAudience && (!actionId || requestBody?.channel !== channel || (mode !== "story" && mode !== "spotlight"))) {
      return NextResponse.json({ error: "Format Snapchat invalide." }, { status: 400 });
    }
    if (!await (await import("@/lib/premiumSocialAccess")).hasPremiumSocialAccess(activeUserId, [channel], authUserId)) {
      return NextResponse.json({ error: "Ce canal nécessite un abonnement Premium actif.", code: "premium_required" }, { status: 403 });
    }
    const { data: currentRow, error: readError } = await supabaseAdmin.from("inr_agent_actions").select(ACTION_SELECT).eq("id", actionId).eq("user_id", activeUserId).single();
    if (readError || !currentRow) return NextResponse.json({ error: "Action iNr’Agent introuvable." }, { status: 404 });
    const currentAction = rowToInrAgentAction(currentRow);
    if (currentAction.automationKey !== "publish" || currentAction.actionType !== "publication" || currentAction.targetTool !== "booster" || ["done", "completed", "executing", "processing"].includes(currentAction.status)) return NextResponse.json({ error: "Cette publication ne peut plus être modifiée." }, { status: 409 });
    const currentPayload = currentAction.payload || {};
    const currentChannels = normalizePublishChannels([...currentAction.targetChannels, ...(Array.isArray(currentPayload.selectedChannels) ? currentPayload.selectedChannels : []), ...(Array.isArray(asRecord(currentPayload.publishPayload)?.channels) ? asRecord(currentPayload.publishPayload)!.channels as string[] : [])]);
    if (!currentChannels.includes(channel)) return NextResponse.json({ error: "Ce canal ne fait plus partie de cette publication." }, { status: 409 });
    const nested = asRecord(currentPayload.publishPayload);
    const mediaModes = asRecord(currentPayload.mediaModeByChannel) || asRecord(nested?.mediaModeByChannel);
    const video = asRecord(currentPayload.videoByChannel)?.snapchat || asRecord(nested?.videoByChannel)?.snapchat ||
      currentPayload.video || currentPayload.videoAsset || nested?.video || (asRecord(currentPayload.media)?.kind === "video" && currentPayload.media);
    if (!isAudience && mode === "spotlight" && (mediaModes?.snapchat ? mediaModes.snapchat !== "video" : !video)) {
      return NextResponse.json({ error: "Choisissez une vidéo pour publier dans Spotlight.", code: "snapchat_spotlight_video_required" }, { status: 409 });
    }
    const editedAt = new Date().toISOString();
    const patch = isAudience ? { dailymotionForKids } : { snapchatMode: mode };
    const nextPayload = {
      ...currentPayload, ...patch,
      ...(nested ? { publishPayload: { ...nested, ...patch } } : {}),
      lastManualEdit: { channel, ...patch, editedAt, editType },
    };
    // An execution claim or another editor must win over this stale snapshot.
    let updateQuery = supabaseAdmin.from("inr_agent_actions")
      .update({ payload: nextPayload, updated_at: editedAt, ...(currentAction.status === "failed" ? {} : { last_error: null }) })
      .eq("id", actionId).eq("user_id", activeUserId).eq("status", currentRow.status);
    updateQuery = currentRow.updated_at != null
      ? updateQuery.eq("updated_at", currentRow.updated_at)
      : updateQuery.eq("payload", JSON.stringify(currentRow.payload ?? {}));
    const { data, error } = await updateQuery.select(ACTION_SELECT).maybeSingle();
    if (error) return NextResponse.json({ error: "Impossible de mettre à jour le réglage de publication." }, { status: 500 });
    if (!data) return NextResponse.json({ error: "Cette publication a changé. Rechargez-la avant de modifier son format.", code: "INR_AGENT_PUBLICATION_CHANGED" }, { status: 409 });
    return NextResponse.json({ action: await refreshActionImageUrls(rowToInrAgentAction(data)), saved: true });
  }

  if (editType === "publish_threads_mode") {
    if (!actionId || requestBody?.channel !== "threads" || !["classic", "ghost"].includes(String(requestBody?.mode))) return NextResponse.json({ error: "Format Threads invalide." }, { status: 400 });
    if (!(await isMetaChannelPilotEnabledForActorAndAccount(supabaseAdmin, activeUserId))) return metaChannelPilotDeniedResponse();
    const { data: currentRow, error: readError } = await supabaseAdmin.from("inr_agent_actions").select(ACTION_SELECT).eq("id", actionId).eq("user_id", activeUserId).single();
    if (readError || !currentRow) return NextResponse.json({ error: "Action iNr’Agent introuvable." }, { status: 404 });
    const currentAction = rowToInrAgentAction(currentRow);
    if (currentAction.automationKey !== "publish" || currentAction.actionType !== "publication" || currentAction.targetTool !== "booster" || ["done", "completed", "executing", "processing"].includes(currentAction.status)) return NextResponse.json({ error: "Cette publication ne peut plus être modifiée." }, { status: 409 });
    const currentPayload = currentAction.payload || {};
    const currentChannels = normalizePublishChannels([...currentAction.targetChannels, ...(Array.isArray(currentPayload.selectedChannels) ? currentPayload.selectedChannels : []), ...(Array.isArray(asRecord(currentPayload.publishPayload)?.channels) ? asRecord(currentPayload.publishPayload)!.channels as string[] : [])]);
    if (!currentChannels.includes("threads")) return NextResponse.json({ error: "Threads ne fait plus partie de cette publication." }, { status: 409 });
    const { data: config, error: configError } = await supabaseAdmin.from("pro_tools_configs").select("settings").eq("user_id", activeUserId).maybeSingle();
    if (configError) return NextResponse.json({ error: "Impossible de vérifier les formats Threads autorisés." }, { status: 503 });
    const mode = normalizeThreadsPublicationMode(requestBody?.mode);
    const preferences = normalizeThreadsPublicationPreferences(asRecord(asRecord(config?.settings)?.threads)?.publicationPreferences);
    if (!isThreadsPublicationModeEnabled(mode, preferences)) return NextResponse.json({ error: "Le format Ghost est désactivé dans la configuration Threads.", code: "INR_AGENT_THREADS_MODE_DISABLED" }, { status: 409 });
    const editedAt = new Date().toISOString();
    const nextPayload = applyInrAgentThreadsPublicationSettings(currentPayload, mode);
    nextPayload.lastManualEdit = { channel: "threads", mode, editedAt, editType };
    // An execution claim or another editor must win over this stale snapshot.
    let updateQuery = supabaseAdmin.from("inr_agent_actions")
      .update({ payload: nextPayload, updated_at: editedAt, ...(currentAction.status === "failed" ? {} : { last_error: null }) })
      .eq("id", actionId).eq("user_id", activeUserId).eq("status", currentRow.status);
    updateQuery = currentRow.updated_at != null
      ? updateQuery.eq("updated_at", currentRow.updated_at)
      : updateQuery.eq("payload", JSON.stringify(currentRow.payload ?? {}));
    const { data, error } = await updateQuery.select(ACTION_SELECT).maybeSingle();
    if (error) return NextResponse.json({ error: "Impossible de mettre à jour le format Threads." }, { status: 500 });
    if (!data) return NextResponse.json({ error: "Cette publication a changé. Rechargez-la avant de modifier son format.", code: "INR_AGENT_PUBLICATION_CHANGED" }, { status: 409 });
    return NextResponse.json({ action: await refreshActionImageUrls(rowToInrAgentAction(data)), saved: true });
  }

  if (editType === "publish_channel_soundtrack") {
    const channel = requestBody?.channel;
    if (!isInrAgentActionId(actionId) || !isInrAgentMetaChannel(channel)
      || !requestBody || !Object.hasOwn(requestBody, "soundtrackId") || requestBody.soundtrackId === undefined) {
      return NextResponse.json({ error: "Choix de musique invalide.", code: "booster_soundtrack_invalid" }, { status: 400 });
    }
    let soundtrackId: string | null;
    try {
      soundtrackId = normalizeBoosterSoundtrackId(requestBody.soundtrackId);
      if (requestBody.soundtrackStartMs !== undefined && !validSoundtrackStartMs(requestBody.soundtrackStartMs)) throw new Error("booster_soundtrack_invalid");
      await assertBoosterSoundtrackAccess(activeUserId, authUserId, soundtrackId);
    } catch {
      return NextResponse.json({ error: "Cette musique n’est pas disponible.", code: "booster_soundtrack_invalid" }, { status: 400 });
    }
    const { data: currentRow, error: readError } = await supabaseAdmin.from("inr_agent_actions")
      .select(ACTION_SELECT).eq("id", actionId).eq("user_id", activeUserId).single();
    if (readError || !currentRow) {
      return NextResponse.json({ error: "Action iNr’Agent introuvable." }, { status: 404 });
    }
    const currentAction = rowToInrAgentAction(currentRow);
    if (!isPublishAction(currentAction)) {
      return NextResponse.json({ error: "Cette modification est réservée aux publications Booster." }, { status: 400 });
    }
    const currentPayload = currentAction.payload || {};
    const actionChannels = selectedInrAgentPublicationChannels(currentPayload,
      preparedInrAgentPublicationChannels(currentPayload, currentAction.targetChannels));
    if (!actionChannels.includes(channel)) {
      return NextResponse.json({ error: "Ce canal ne fait plus partie de cette publication." }, { status: 409 });
    }
    if (isInrAgentPublicationSoundtrackLocked(currentPayload, channel)) {
      return NextResponse.json({ error: "La diffusion a commencé. Sa musique est conservée pour la reprise.", code: "INR_AGENT_SOUNDTRACK_LOCKED" }, { status: 409 });
    }
    if (requestBody.expectedUpdatedAt !== undefined && requestBody.expectedUpdatedAt !== currentAction.updatedAt) {
      return NextResponse.json({ error: "Cette publication a changé. Actualisez avant de modifier sa musique.", code: "INR_AGENT_PUBLICATION_CHANGED" }, { status: 409 });
    }
    const nextPayload = {
      ...applyInrAgentPublicationSoundtrack(currentPayload, channel, soundtrackId, requestBody.soundtrackStartMs),
      lastManualEdit: { channel, editType: "publish_channel_soundtrack", editedAt: new Date().toISOString() },
    };
    try {
      // No media generation or checkpoint deletion: the render key includes
      // the soundtrack SHA; approved snapshots must first return to review.
      const saved = await saveInrAgentPublicationRevision({ accountId: activeUserId, action: currentAction, payload: nextPayload });
      return NextResponse.json({ action: await refreshActionImageUrls(saved), saved: true });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Modification de la musique impossible." },
        { status: error && typeof error === "object" && "status" in error && error.status === 409 ? 409 : 500 });
    }
  }

  if (editType === "publish_channel_placement" || editType === "publish_photo_format") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const channel = cleanPublishChannel(requestBody?.channel);
    const isTiktokPhotoFormat = editType === "publish_photo_format" && channel === "tiktok";
    if (!channel || (!(editType === "publish_channel_placement" && isInrAgentMetaChannel(channel)) && !isTiktokPhotoFormat)) {
      return NextResponse.json(
        {
          error:
            "Le choix de format ne correspond pas au canal sélectionné.",
        },
        { status: 400 },
      );
    }
    const placement = normalizeInrAgentPublicationPlacement(
      requestBody?.placement,
    );
    const includeStory =
      !isTiktokPhotoFormat && placement !== "story" && requestBody?.includeStory === true;
    const requestedPlacements: Array<"classic" | "reel" | "story"> = [
      placement,
      ...(includeStory ? (["story"] as const) : []),
    ];

    const { data: currentRow, error: readError } = await supabaseAdmin
      .from("inr_agent_actions")
      .select(ACTION_SELECT)
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .single();

    if (readError || !currentRow) {
      if (isMissingTableError(readError)) {
        return NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        );
      }
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );
    }

    const currentAction = rowToInrAgentAction(currentRow as any);
    if (!isPublishAction(currentAction)) {
      return NextResponse.json(
        {
          error:
            "Cette modification est réservée aux publications Booster préparées par iNr’Agent.",
        },
        { status: 400 },
      );
    }

    const currentPayload = currentAction.payload || {};
    if (isTiktokPhotoFormat && readInrAgentMediaFormatVariants(currentPayload)?.kind !== "image") return NextResponse.json({ error: "Régénérez les médias de cette publication pour activer les formats photo partagés." }, { status: 409 });
    const currentPublishPayload = asRecord(currentPayload.publishPayload) || {};
    const currentChannels = normalizePublishChannels([
      ...currentAction.targetChannels,
      ...(Array.isArray(currentPayload.selectedChannels)
        ? currentPayload.selectedChannels
        : []),
      ...(Array.isArray(currentPayload.channels)
        ? currentPayload.channels
        : []),
      ...(Array.isArray(currentPublishPayload.channels)
        ? currentPublishPayload.channels
        : []),
    ]);
    if (!currentChannels.includes(channel)) {
      return NextResponse.json(
        { error: "Ce canal ne fait plus partie de cette publication." },
        { status: 409 },
      );
    }

    if (isInrAgentMetaChannel(channel) && requestedPlacements.some((value) => value !== "classic")) {
      const { data: configRow, error: configError } = await supabaseAdmin
        .from("pro_tools_configs")
        .select("settings")
        .eq("user_id", activeUserId)
        .maybeSingle();
      if (configError) {
        return NextResponse.json(
          {
            error:
              "Impossible de vérifier les formats autorisés pour ce compte.",
          },
          { status: 503 },
        );
      }
      const rootSettings = asRecord(configRow?.settings) || {};
      const platformSettings = asRecord(rootSettings[channel]) || {};
      const instagramPreferences =
        channel === "instagram"
          ? normalizeInstagramPublicationPreferences(
              platformSettings.publicationPreferences,
            )
          : null;
      const facebookPreferences =
        channel === "facebook"
          ? normalizeFacebookPublicationPreferences(
              platformSettings.publicationPreferences,
            )
          : null;
      const disabledPlacement = requestedPlacements.find((value) =>
        channel === "instagram"
          ? !isInstagramPublicationPlacementEnabled(
              value,
              instagramPreferences!,
            )
          : !isFacebookPublicationPlacementEnabled(
              value,
              facebookPreferences!,
            ),
      );
      if (disabledPlacement) {
        return NextResponse.json(
          {
            error: `Le format ${disabledPlacement === "reel" ? "Reel" : "Story"} est désactivé dans la configuration ${channel === "instagram" ? "Instagram" : "Facebook"}.`,
            code: "INR_AGENT_PUBLICATION_PLACEMENT_DISABLED",
          },
          { status: 409 },
        );
      }

      const imagesByChannel =
        asRecord(currentPayload.imagesByChannel) ||
        asRecord(currentPublishPayload.imagesByChannel) ||
        {};
      const channelImages = readPublishChannelValue(imagesByChannel, channel);
      const postByChannel =
        asRecord(currentPayload.postByChannel) ||
        asRecord(currentPublishPayload.postByChannel) ||
        {};
      const post = readPublishPost(postByChannel, channel);
      const media = cleanPublishMedia(
        post.media ||
          post.mediaAsset ||
          post.image ||
          post.imageAsset ||
          post.video ||
          post.videoAsset ||
          currentPayload.media ||
          currentPayload.mediaAsset ||
          currentPayload.image ||
          currentPayload.imageAsset ||
          currentPayload.video ||
          currentPayload.videoAsset,
      );
      const hasMedia =
        (Array.isArray(channelImages) && channelImages.length > 0) ||
        Boolean(media);
      if (!hasMedia) {
        return NextResponse.json(
          {
            error:
              "Ajoutez une image ou une vidéo avant de choisir Reel ou Story.",
            code: "INR_AGENT_PUBLICATION_MEDIA_REQUIRED",
          },
          { status: 409 },
        );
      }
    }

    const editedAt = new Date().toISOString();
    let nextPayload = isInrAgentMetaChannel(channel) ? applyInrAgentPublicationPlacement(
      currentPayload, channel, placement, includeStory,
    ) : { ...currentPayload, tiktokPhotoFullScreen: requestBody?.fullScreen === true };
    if (!["prepared", "pending_validation", "pending", "draft", "failed"].includes(currentAction.status)) {
      return NextResponse.json({ error: "Cette publication ne peut plus changer de média." }, { status: 409 });
    }
    let createdMediaFormats: string[] = [];
    try {
      const formatted = await ensureInrAgentMediaFormats({
        supabase: supabaseAdmin, accountId: activeUserId, actorAuthUserId: authUserId || activeUserId,
        actionId, payload: nextPayload, channels: currentChannels, fallbackAssets: currentAction.imageAssets,
        rebindChannels: [channel],
      });
      nextPayload = formatted.payload;
      createdMediaFormats = formatted.createdFormats;
    } catch (generationError) {
      return NextResponse.json({ error: generationError instanceof Error ? generationError.message : "Création du nouveau format impossible." }, { status: 503 });
    }
    nextPayload.lastManualEdit = {
      channel,
      placement,
      includeStory,
      editedAt,
      editType,
      ...(isTiktokPhotoFormat ? { fullScreen: requestBody?.fullScreen === true } : {}),
    };

    let placementUpdate = supabaseAdmin
      .from("inr_agent_actions")
      .update({
        payload: nextPayload,
        updated_at: editedAt,
        ...(currentAction.status === "failed" ? {} : { last_error: null }),
      })
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .eq("status", currentRow.status);
    placementUpdate = currentRow.updated_at ? placementUpdate.eq("updated_at", currentRow.updated_at) : placementUpdate.eq("payload", JSON.stringify(currentRow.payload ?? {}));
    const { data, error } = await placementUpdate.select(ACTION_SELECT).maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        return NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        );
      }
      console.warn("[inr-agent-actions] publish placement update failed", error);
      return NextResponse.json(
        { error: "Modification du format de publication impossible." },
        { status: 500 },
      );
    }

    if (!data) return NextResponse.json({ error: "La publication a changé pendant la création. Rechargez-la : les médias créés restent disponibles pour la reprise.", code: "INR_AGENT_PUBLICATION_CHANGED" }, { status: 409 });

    const action = await refreshActionImageUrls(rowToInrAgentAction(data));
    return NextResponse.json({ action, saved: true, createdMediaFormats });
  }

  if (editType === "publish_pinterest_board") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }
    const selection = normalizeInrAgentPinterestBoardSelection({
      boardId: requestBody?.boardId,
      boardName: requestBody?.boardName,
    });
    if (!selection) {
      return NextResponse.json(
        { error: "Choisissez un tableau Pinterest." },
        { status: 400 },
      );
    }

    const { data: currentRow, error: readError } = await supabaseAdmin
      .from("inr_agent_actions")
      .select(ACTION_SELECT)
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .single();
    if (readError || !currentRow) {
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );
    }

    const currentAction = rowToInrAgentAction(currentRow as any);
    const currentPayload = currentAction.payload || {};
    const currentPublishPayload = asRecord(currentPayload.publishPayload) || {};
    const currentChannels = normalizePublishChannels([
      ...currentAction.targetChannels,
      ...(Array.isArray(currentPayload.selectedChannels)
        ? currentPayload.selectedChannels
        : []),
      ...(Array.isArray(currentPayload.channels) ? currentPayload.channels : []),
      ...(Array.isArray(currentPublishPayload.channels)
        ? currentPublishPayload.channels
        : []),
    ]);
    if (!isPublishAction(currentAction) || !currentChannels.includes("pinterest")) {
      return NextResponse.json(
        { error: "Pinterest ne fait pas partie de cette publication." },
        { status: 409 },
      );
    }

    const editedAt = new Date().toISOString();
    const nextPayload = applyInrAgentPinterestBoardSelection(
      currentPayload,
      selection,
    );
    nextPayload.lastManualEdit = {
      channel: "pinterest",
      boardId: selection.boardId,
      editedAt,
      editType: "publish_pinterest_board",
    };

    const { data, error } = await supabaseAdmin
      .from("inr_agent_actions")
      .update({ payload: nextPayload, updated_at: editedAt, ...(currentAction.status === "failed" ? {} : { last_error: null }) })
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .select(ACTION_SELECT)
      .single();
    if (error) {
      console.warn("[inr-agent-actions] Pinterest board update failed", error);
      return NextResponse.json(
        { error: "Modification du tableau Pinterest impossible." },
        { status: 500 },
      );
    }
    const action = await refreshActionImageUrls(rowToInrAgentAction(data));
    return NextResponse.json({
      action,
      pinterestPublicationSettings:
        readInrAgentPinterestBoardSelection(nextPayload),
      saved: true,
    });
  }

  if (editType === "publish_channel_text") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const channel = cleanPublishChannel(requestBody?.channel);
    if (!channel) {
      return NextResponse.json(
        { error: "Canal de publication invalide." },
        { status: 400 },
      );
    }

    const title = cleanText(requestBody?.title, channel === "dailymotion" ? 255 : 180);
    const content = cleanText(requestBody?.content, 6000);
    const cta = cleanText(requestBody?.cta, 180);
    const rawCtaMode = cleanText(requestBody?.ctaMode, 24);
    const ctaMode = ["none", "website", "call", "message", "custom"].includes(
      rawCtaMode,
    )
      ? rawCtaMode
      : "none";
    const ctaUrl = cleanText(requestBody?.ctaUrl, 320);
    const ctaPhone = cleanText(requestBody?.ctaPhone, 60);
    const hashtags = cleanPublishHashtags(requestBody?.hashtags);

    if (!content && ((channel !== "snapchat" && channel !== "dailymotion") || requestBody?.applyToAllChannels === true)) {
      return NextResponse.json(
        { error: "Le contenu de la publication est obligatoire." },
        { status: 400 },
      );
    }

    const { data: currentRow, error: readError } = await supabaseAdmin
      .from("inr_agent_actions")
      .select(ACTION_SELECT)
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .single();

    if (readError || !currentRow) {
      if (isMissingTableError(readError)) {
        return NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        );
      }
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );
    }

    const currentAction = rowToInrAgentAction(currentRow as any);
    if (!isPublishAction(currentAction)) {
      return NextResponse.json(
        {
          error:
            "Cette modification est réservée aux publications Booster préparées par iNr’Agent.",
        },
        { status: 400 },
      );
    }

    if (requestBody?.expectedUpdatedAt !== undefined && (typeof requestBody.expectedUpdatedAt !== "string" || !requestBody.expectedUpdatedAt || requestBody.expectedUpdatedAt !== currentAction.updatedAt)) {
      return NextResponse.json(
        { error: "La publication a changé. Actualisez avant de modifier son texte.", code: "INR_AGENT_PUBLICATION_CHANGED" },
        { status: 409 },
      );
    }

    const currentPayload = currentAction.payload || {};
    const currentPublishPayload = asRecord(currentPayload.publishPayload) || {};
    const currentPostByChannel =
      asRecord(currentPayload.postByChannel) ||
      asRecord(currentPublishPayload.postByChannel) ||
      {};
    const arrayValue = (value: unknown) =>
      Array.isArray(value) ? value : [];
    const actionChannels = normalizePublishChannels([
      ...currentAction.targetChannels,
      ...arrayValue(currentPayload.selectedChannels),
      ...arrayValue(currentPayload.targetChannels),
      ...arrayValue(currentPayload.channels),
      ...arrayValue(currentPayload.boosterChannels),
      ...arrayValue(currentPublishPayload.channels),
      ...arrayValue(currentPublishPayload.selectedChannels),
    ]);
    if (actionChannels.length && !actionChannels.includes(channel)) {
      return NextResponse.json(
        { error: "Ce canal ne fait plus partie de cette publication." },
        { status: 409 },
      );
    }

    const applyToAllChannels = requestBody?.applyToAllChannels === true;
    const targetChannels = applyToAllChannels
      ? [channel, ...actionChannels.filter((item) => item !== channel)]
      : [channel];
    if (targetChannels.some(requiresPremiumSocialAccess) &&
        !await (await import("@/lib/premiumSocialAccess")).hasPremiumSocialAccess(activeUserId, targetChannels, authUserId)) {
      return NextResponse.json({ error: "Snapchat et Dailymotion nécessitent un abonnement Premium actif.", code: "premium_required" }, { status: 403 });
    }
    if (targetChannels.includes("dailymotion") && !title) {
      return NextResponse.json({ error: "Indiquez un titre pour Dailymotion.", code: "dailymotion_title_invalid" }, { status: 400 });
    }
    if (targetChannels.includes("x")) {
      const xUrlValidation = validateXUrlFreeText(
        [title, content, cta, ctaUrl, hashtags.join(" ")].join("\n"),
      );
      if (!xUrlValidation.valid) {
        return NextResponse.json(
          {
            error: xUrlValidation.error,
            code: xUrlValidation.code,
          },
          { status: 400 },
        );
      }
    }

    const editedAt = new Date().toISOString();
    const nextPostByChannel = { ...currentPostByChannel };
    for (const targetChannel of targetChannels) {
      const currentPost = readPublishPost(
        currentPostByChannel,
        targetChannel,
      );
      nextPostByChannel[targetChannel] = {
        ...currentPost,
        title,
        subject: title,
        content,
        text: content,
        body: content,
        cta,
        callToAction: cta,
        ctaMode,
        ctaUrl,
        ctaPhone,
        ctaAction: getBoosterLinkCtaChoice(requestBody?.ctaAction) ? String(requestBody?.ctaAction) : "",
        hashtags,
        editedByUser: true,
        editedAt,
      };
    }
    const nextPayload = {
      ...currentPayload,
      postByChannel: nextPostByChannel,
      ...(Object.keys(currentPublishPayload).length
        ? {
            publishPayload: {
              ...currentPublishPayload,
              postByChannel: nextPostByChannel,
            },
          }
        : {}),
      lastManualEdit: {
        channel,
        appliedToChannels: targetChannels,
        scope: applyToAllChannels ? "publication" : "channel",
        editedAt,
        editType: "publish_channel_text",
      },
    };
    const nextPreviewText = buildPublishPreviewTextFromPosts(
      nextPostByChannel,
      cleanText(
        currentAction.previewText ||
          currentAction.summary ||
          currentAction.title,
        1200,
      ),
    );

    let savedAction;
    try {
      savedAction = await saveInrAgentPublicationRevision({
        accountId: activeUserId, action: currentAction,
        payload: nextPayload, previewText: nextPreviewText,
      });
    } catch (error) {
      console.warn("[inr-agent-actions] publish text update failed", error);
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Modification de la publication impossible." },
        { status: error && typeof error === "object" && "status" in error && error.status === 409 ? 409 : 500 },
      );
    }

    const action = await refreshActionImageUrls(savedAction);
    return NextResponse.json({ action, saved: true });
  }

  if (editType === "publish_channel_media") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const channel = cleanPublishChannel(requestBody?.channel);
    if (!channel) {
      return NextResponse.json(
        { error: "Canal de publication invalide." },
        { status: 400 },
      );
    }

    const removeMedia = requestBody?.removeMedia === true;
    const media = removeMedia ? null : cleanPublishMedia(requestBody?.media);
    if (!removeMedia && !media) {
      return NextResponse.json({ error: "Média invalide." }, { status: 400 });
    }
    const requestedOperation = cleanText(requestBody?.mediaOperation, 20);
    const mediaOperation: "append" | "replace" | "remove" = removeMedia
      ? "remove"
      : requestedOperation === "append"
        ? "append"
        : "replace";
    const requestedMediaIndex = Number(requestBody?.mediaIndex);
    const mediaIndex = Number.isFinite(requestedMediaIndex) ? Math.max(0, Math.floor(requestedMediaIndex)) : 0;

    const { data: currentRow, error: readError } = await supabaseAdmin
      .from("inr_agent_actions")
      .select(ACTION_SELECT)
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .single();

    if (readError || !currentRow) {
      if (isMissingTableError(readError)) {
        return NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        );
      }
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );
    }

    const currentAction = rowToInrAgentAction(currentRow as any);
    if (!isPublishAction(currentAction)) {
      return NextResponse.json(
        {
          error:
            "Cette modification est réservée aux publications Booster préparées par iNr’Agent.",
        },
        { status: 400 },
      );
    }

    if (requestBody?.expectedUpdatedAt !== undefined && (typeof requestBody.expectedUpdatedAt !== "string" || !requestBody.expectedUpdatedAt || requestBody.expectedUpdatedAt !== currentAction.updatedAt)) {
      return NextResponse.json(
        { error: "La publication a changé. Actualisez avant de modifier son média.", code: "INR_AGENT_PUBLICATION_CHANGED" },
        { status: 409 },
      );
    }

    const currentPayload = currentAction.payload || {};
    const currentPublishPayload = asRecord(currentPayload.publishPayload) || {};
    const currentPostByChannel =
      asRecord(currentPayload.postByChannel) ||
      asRecord(currentPublishPayload.postByChannel) ||
      {};
    const currentImagesByChannel =
      asRecord(currentPayload.imagesByChannel) ||
      asRecord(currentPublishPayload.imagesByChannel) ||
      {};
    const currentMediaModeByChannel =
      asRecord(currentPayload.mediaModeByChannel) ||
      asRecord(currentPublishPayload.mediaModeByChannel) ||
      {};
    const currentVideoByChannel =
      asRecord(currentPayload.videoByChannel) ||
      asRecord(currentPublishPayload.videoByChannel) ||
      {};
    const currentVideoSettingsByChannel =
      asRecord(currentPayload.videoSettingsByChannel) ||
      asRecord(currentPublishPayload.videoSettingsByChannel) ||
      {};
    const currentVideoFormatByChannel =
      asRecord(currentPayload.videoFormatByChannel) ||
      asRecord(currentPublishPayload.videoFormatByChannel) ||
      {};
    const currentVideoAdaptationModeByChannel =
      asRecord(currentPayload.videoAdaptationModeByChannel) ||
      asRecord(currentPublishPayload.videoAdaptationModeByChannel) ||
      {};
    const editedAt = new Date().toISOString();
    const arrayValue = (value: unknown) =>
      Array.isArray(value) ? value : [];
    const actionChannels = normalizePublishChannels([
      ...currentAction.targetChannels,
      ...arrayValue(currentPayload.selectedChannels),
      ...arrayValue(currentPayload.targetChannels),
      ...arrayValue(currentPayload.channels),
      ...arrayValue(currentPayload.boosterChannels),
      ...arrayValue(currentPublishPayload.channels),
      ...arrayValue(currentPublishPayload.selectedChannels),
    ]);
    const applyToAllChannels = requestBody?.applyToAllChannels === true;
    const targetChannels = applyToAllChannels
      ? [channel, ...actionChannels.filter((item) => item !== channel)]
      : [channel];

    const removingEverywhere = applyToAllChannels && mediaOperation === "remove";
    if (removingEverywhere && (requestedOperation !== "remove" || !actionChannels.includes(channel)
      || !Number.isSafeInteger(requestBody?.mediaIndex) || requestedMediaIndex < 0)) {
      return NextResponse.json({ error: "Vérifiez le média de cette publication avant de le retirer.", code: "media_slot_missing" }, { status: 409 });
    }

    const fallbackPayloadMedia = cleanPublishMedia(
      currentPayload.media ||
        currentPayload.mediaAsset ||
        currentPayload.image ||
        currentPayload.imageAsset ||
        currentPublishPayload.media ||
        currentPublishPayload.mediaAsset ||
        currentPublishPayload.image ||
        currentPublishPayload.imageAsset,
    );
    const fallbackImages = [
      ...arrayValue(currentPayload.images ?? currentPublishPayload.images),
      ...arrayValue(currentPayload.mediaAssets ?? currentPublishPayload.mediaAssets),
      ...currentAction.imageAssets,
    ]
      .map((item) => cleanPublishMedia(item))
      .filter((item): item is NonNullable<ReturnType<typeof cleanPublishMedia>> => item?.kind === "image");
    const sharedImages = [...new Map(fallbackImages.map(item => [item.id || item.storagePath || item.url, item])).values()];

    const readCurrentChannelImages = (targetChannel: PublishChannelKey) => {
      const currentMode = readPublishChannelValue(currentMediaModeByChannel, targetChannel);
      if (currentMode === "video" || currentMode === "none") return [];
      const raw = readPublishChannelValue(
        currentImagesByChannel,
        targetChannel,
      );
      const images = Array.isArray(raw)
        ? raw
            .map((item) => cleanPublishMedia(item))
            .filter(
              (item): item is NonNullable<ReturnType<typeof cleanPublishMedia>> =>
                Boolean(item && item.kind === "image"),
            )
        : [];
      if (Array.isArray(raw)) return images.slice(0, getPublicationMaxImageCountForChannel(targetChannel));
      if (sharedImages.length) return sharedImages.slice(0, getPublicationMaxImageCountForChannel(targetChannel));

      const post = readPublishPost(currentPostByChannel, targetChannel);
      const postMedia = cleanPublishMedia(
        post.media ||
          post.mediaAsset ||
          post.image ||
          post.imageAsset ||
          post.imageUrl,
      );
      if (postMedia?.kind === "image") return [postMedia];
      if (fallbackPayloadMedia?.kind === "image") return [fallbackPayloadMedia];
      return [];
    };

    const blockedChannels = new Map<PublishChannelKey, PublicationMediaSkipCode>();
    const protectedChannels = targetChannels.filter(requiresPremiumSocialAccess);
    if (protectedChannels.length) {
      const { hasPremiumSocialAccess } = await import("@/lib/premiumSocialAccess");
      await Promise.all(protectedChannels.map(async target => {
        if (!await hasPremiumSocialAccess(activeUserId, [target], authUserId)) blockedChannels.set(target, "premium_required");
      }));
    }
    const readChannel = (target: PublishChannelKey) => {
      const images = readCurrentChannelImages(target);
      const post = readPublishPost(currentPostByChannel, target);
      const video = cleanPublishMedia(readPublishChannelValue(currentVideoByChannel, target) || post.video || post.videoAsset || currentPayload.video || currentPayload.videoAsset || currentPublishPayload.video || currentPublishPayload.videoAsset || (fallbackPayloadMedia?.kind === "video" ? fallbackPayloadMedia : null));
      const mode = String(readPublishChannelValue(currentMediaModeByChannel, target) || post.mediaMode || (images.length ? "images" : video ? "video" : "none"));
      return { images, mode, video,
        requiresVideo: (target === "facebook" || target === "instagram") && readInrAgentPublicationPlacement(currentPayload, target) === "reel" };
    };
    const removalSource = removingEverywhere
      ? publicationRemovalSource(channel, readChannel(channel), mediaIndex, asRecord(requestBody?.removalTarget))
      : undefined;
    const mediaApplication = planPublicationMediaApplication({
      channels: targetChannels, media, mediaKind: media?.kind === "image" || media?.kind === "video" ? media.kind : "none", operation: mediaOperation, index: mediaIndex, blockedChannels,
      readChannel, removalSource,
    });
    if (!mediaApplication.appliedChannels.length) {
      if (mediaApplication.unchangedChannels.length) {
        return NextResponse.json({ action: await refreshActionImageUrls(currentAction), saved: false, mediaApplication });
      }
      const code = mediaApplication.skippedChannels[0]?.code || "media_slot_missing";
      const messages: Record<PublicationMediaSkipCode, string> = {
        premium_required: "Ce canal nécessite un abonnement Premium actif.",
        video_required: "Une vidéo est obligatoire pour ce canal.",
        image_limit: "Le nombre maximal d’images est atteint pour ce canal.",
        media_type_conflict: "Ce canal contient une vidéo. Choisissez explicitement de remplacer le média pour utiliser une image.",
        media_slot_missing: removingEverywhere
          ? "Le média a changé. Actualisez la publication avant de le retirer."
          : "Cette position d’image n’existe pas sur ce canal. Aucune autre image n’a été remplacée.",
      };
      return NextResponse.json({ error: messages[code], code, mediaApplication }, { status: code === "premium_required" ? 403 : 409 });
    }
    const appliedChannels = mediaApplication.appliedChannels;

    const nextPostByChannel = { ...currentPostByChannel };
    const nextImagesByChannel = { ...currentImagesByChannel };
    for (const other of actionChannels) {
      if (appliedChannels.includes(other) || readPublishChannelValue(nextImagesByChannel, other) !== undefined) continue;
      const images = readCurrentChannelImages(other);
      if (images.length) nextImagesByChannel[other] = images;
    }
    const nextMediaModeByChannel = { ...currentMediaModeByChannel };
    const nextVideoByChannel = { ...currentVideoByChannel };
    // Keep an untouched destination's legacy shared video before changing global mirrors.
    for (const other of actionChannels) {
      if (appliedChannels.includes(other) || readPublishChannelValue(nextVideoByChannel, other) !== undefined) continue;
      const post = readPublishPost(currentPostByChannel, other);
      const video = cleanPublishMedia(post.video || post.videoAsset || currentPayload.video || currentPayload.videoAsset || currentPublishPayload.video || currentPublishPayload.videoAsset || (fallbackPayloadMedia?.kind === "video" ? fallbackPayloadMedia : null));
      const mode = readPublishChannelValue(currentMediaModeByChannel, other) || post.mediaMode;
      if (video?.kind === "video" && (!mode || mode === "video")) {
        nextVideoByChannel[other] = video;
        nextMediaModeByChannel[other] = "video";
      }
    }
    const nextVideoSettingsByChannel = { ...currentVideoSettingsByChannel };
    const nextVideoFormatByChannel = { ...currentVideoFormatByChannel };
    const nextVideoAdaptationModeByChannel = {
      ...currentVideoAdaptationModeByChannel,
    };
    const effectiveMediaByChannel = new Map<
      PublishChannelKey,
      ReturnType<typeof cleanPublishMedia>
    >();

    const buildNextPost = (
      rawPost: unknown,
      effectiveMedia: ReturnType<typeof cleanPublishMedia>,
      mediaMode: "images" | "video" | "none",
    ) => {
      const currentPostRecord = asRecord(rawPost) || {};
      if (effectiveMedia && mediaMode === "images") {
        return {
          ...currentPostRecord,
          media: effectiveMedia,
          mediaAsset: effectiveMedia,
          image: effectiveMedia,
          imageAsset: effectiveMedia,
          imageUrl: effectiveMedia.url,
          video: null,
          videoAsset: null,
          videoKey: null,
          mediaType: "image",
          mediaMode: "images",
          editedByUser: true,
          editedAt,
        };
      }
      if (effectiveMedia && mediaMode === "video") {
        return {
          ...currentPostRecord,
          media: effectiveMedia,
          mediaAsset: effectiveMedia,
          image: null,
          imageAsset: null,
          imageUrl: "",
          video: effectiveMedia,
          videoAsset: effectiveMedia,
          mediaType: "video",
          mediaMode: "video",
          editedByUser: true,
          editedAt,
        };
      }
      return {
        ...currentPostRecord,
        media: null,
        mediaAsset: null,
        image: null,
        imageAsset: null,
        imageUrl: "",
        visual: null,
        cover: null,
        video: null,
        videoAsset: null,
        file: null,
        attachment: null,
        attachments: [],
        mediaType: "none",
        mediaMode: "none",
        editedByUser: true,
        editedAt,
      };
    };

    for (const targetChannel of appliedChannels) {
      const currentImages = readCurrentChannelImages(targetChannel);
      const rawMode = String(
        readPublishChannelValue(currentMediaModeByChannel, targetChannel) ||
          readPublishPost(currentPostByChannel, targetChannel).mediaMode ||
          "",
      )
        .trim()
        .toLowerCase();
      let nextImages = currentImages;
      let nextMode: "images" | "video" | "none" =
        rawMode === "video"
          ? "video"
          : currentImages.length || rawMode === "images"
            ? "images"
            : "none";
      let effectiveMedia: ReturnType<typeof cleanPublishMedia> = null;

      if (media?.kind === "image") {
        const sourceImages = nextMode === "images" ? currentImages : [];
        if (mediaOperation === "append") {
          nextImages = [...sourceImages, media];
        } else {
          const replaceIndex = mediaIndex;
          nextImages = sourceImages.length ? [...sourceImages] : [];
          if (nextImages.length) nextImages[replaceIndex] = media;
          else nextImages.push(media);
        }
        nextMode = "images";
        effectiveMedia = nextImages[0] || null;
        nextVideoByChannel[targetChannel] = null;
        delete nextVideoSettingsByChannel[targetChannel];
        delete nextVideoFormatByChannel[targetChannel];
        delete nextVideoAdaptationModeByChannel[targetChannel];
      } else if (media?.kind === "video") {
        nextImages = [];
        nextMode = "video";
        effectiveMedia = media;
        nextVideoByChannel[targetChannel] = media;
        const mediaSettingsByChannel = asRecord(media.videoSettingsByChannel);
        const selectedSettings =
          asRecord(mediaSettingsByChannel?.[targetChannel]) ||
          asRecord(media.videoSettings);
        if (selectedSettings) {
          nextVideoSettingsByChannel[targetChannel] = selectedSettings;
          const format = cleanText(selectedSettings.format, 40);
          const adaptationMode = cleanText(
            selectedSettings.adaptationMode ||
              selectedSettings.adaptation_mode,
            40,
          );
          if (format) nextVideoFormatByChannel[targetChannel] = format;
          if (adaptationMode) {
            nextVideoAdaptationModeByChannel[targetChannel] = adaptationMode;
          }
        }
      } else if (mediaOperation === "remove") {
        if (removalSource && !removalSource.video) {
          nextImages = currentImages.filter(image => !isSamePublicationMedia(image, removalSource.media));
          nextMode = nextImages.length ? "images" : "none";
          effectiveMedia = nextImages[0] || null;
        } else if (!removalSource && nextMode === "images" && currentImages.length) {
          const removeIndex = mediaIndex;
          nextImages = currentImages.filter((_, index) => index !== removeIndex);
          nextMode = nextImages.length ? "images" : "none";
          effectiveMedia = nextImages[0] || null;
        } else {
          nextImages = [];
          nextMode = "none";
          effectiveMedia = null;
        }
        nextVideoByChannel[targetChannel] = null;
        delete nextVideoSettingsByChannel[targetChannel];
        delete nextVideoFormatByChannel[targetChannel];
        delete nextVideoAdaptationModeByChannel[targetChannel];
      }

      const storedGallery = readPublishChannelValue(currentImagesByChannel, targetChannel);
      nextImagesByChannel[targetChannel] = removalSource?.media && !removalSource.video && Array.isArray(storedGallery)
        ? withoutPublicationMedia(storedGallery, removalSource.media)
        : nextImages;
      nextMediaModeByChannel[targetChannel] = nextMode;
      effectiveMediaByChannel.set(targetChannel, effectiveMedia);
      const currentPost = readPublishPost(currentPostByChannel, targetChannel);
      nextPostByChannel[targetChannel] = buildNextPost(
        currentPost,
        effectiveMedia,
        nextMode,
      );
    }

    const currentReadiness =
      asRecord(currentPayload.mediaReadinessByChannel) || {};
    const nextReadiness = { ...currentReadiness };
    const currentAdaptation =
      asRecord(currentPayload.mediaAdaptationByChannel) || {};
    const nextAdaptation = { ...currentAdaptation };
    for (const targetChannel of appliedChannels) {
      const effectiveMedia = effectiveMediaByChannel.get(targetChannel) || null;
      nextReadiness[targetChannel] = buildPublishMediaReadiness(
        targetChannel,
        effectiveMedia,
      );
      nextAdaptation[targetChannel] = buildPublishMediaAdaptation(
        targetChannel,
        effectiveMedia,
      );
    }

    const primaryChannel = appliedChannels.includes(channel) ? channel : appliedChannels[0];
    const primaryMode = String(
      nextMediaModeByChannel[primaryChannel] || "none",
    );
    const primaryImages = Array.isArray(nextImagesByChannel[primaryChannel])
      ? (nextImagesByChannel[primaryChannel] as unknown[])
          .map((item) => cleanPublishMedia(item))
          .filter(
            (item): item is NonNullable<ReturnType<typeof cleanPublishMedia>> =>
              Boolean(item && item.kind === "image"),
          )
      : [];
    const primaryMedia =
      primaryMode === "images"
        ? primaryImages[0] || null
        : effectiveMediaByChannel.get(primaryChannel) || null;
    const actionImageAssets =
      primaryMode === "images"
        ? primaryImages
        : primaryMode === "video" && primaryMedia
          ? [primaryMedia]
          : [];

    const manualFormatPatch = { mediaFormatVariants: null,
      ...(appliedChannels.includes("dailymotion") ? { dailymotionForKids: undefined } : {}),
      mediaFormatVariantsByChannel: Object.fromEntries(Object.entries(
        asRecord(currentPayload.mediaFormatVariantsByChannel) || asRecord(currentPublishPayload.mediaFormatVariantsByChannel) || {},
      ).filter(([key]) => !appliedChannels.includes(cleanPublishChannel(key) || key as PublishChannelKey))),
      imagesByPlacement: Object.fromEntries(Object.entries(
      asRecord(currentPayload.imagesByPlacement) || asRecord(currentPublishPayload.imagesByPlacement) || {},
    ).filter(([key]) => !appliedChannels.includes(cleanPublishChannel(key) || key as PublishChannelKey))) };
    const nextPublishPayload = {
      ...currentPublishPayload,
      ...publicationGalleryRemovalPatch(currentPublishPayload, removalSource?.media),
      ...manualFormatPatch,
      postByChannel: nextPostByChannel,
      imagesByChannel: nextImagesByChannel,
      videoByChannel: nextVideoByChannel,
      mediaModeByChannel: nextMediaModeByChannel,
      videoSettingsByChannel: nextVideoSettingsByChannel,
      videoFormatByChannel: nextVideoFormatByChannel,
      videoAdaptationModeByChannel: nextVideoAdaptationModeByChannel,
      media: primaryMedia,
      mediaAsset: primaryMedia,
      image: primaryMode === "images" ? primaryMedia : null,
      imageAsset: primaryMode === "images" ? primaryMedia : null,
      video: primaryMode === "video" ? primaryMedia : null,
      videoAsset: primaryMode === "video" ? primaryMedia : null,
      videoKey: primaryMode === "video" ? currentPublishPayload.videoKey : null,
      mediaType: primaryMode === "images" ? "image" : primaryMode,
    };

    const nextPayload = {
      ...currentPayload,
      ...publicationGalleryRemovalPatch(currentPayload, removalSource?.media),
      ...manualFormatPatch,
      media: primaryMedia,
      mediaAsset: primaryMedia,
      mediaType: primaryMode === "images" ? "image" : primaryMode,
      image: primaryMode === "images" ? primaryMedia : null,
      imageAsset: primaryMode === "images" ? primaryMedia : null,
      video: primaryMode === "video" ? primaryMedia : null,
      videoAsset: primaryMode === "video" ? primaryMedia : null,
      videoKey: primaryMode === "video" ? currentPayload.videoKey : null,
      postByChannel: nextPostByChannel,
      imagesByChannel: nextImagesByChannel,
      videoByChannel: nextVideoByChannel,
      mediaModeByChannel: nextMediaModeByChannel,
      videoSettingsByChannel: nextVideoSettingsByChannel,
      videoFormatByChannel: nextVideoFormatByChannel,
      videoAdaptationModeByChannel: nextVideoAdaptationModeByChannel,
      image_assets: actionImageAssets,
      mediaReadinessByChannel: nextReadiness,
      mediaAdaptationByChannel: nextAdaptation,
      ...(Object.keys(currentPublishPayload).length
        ? { publishPayload: nextPublishPayload }
        : {}),
      lastManualEdit: {
        channel,
        appliedToChannels: appliedChannels,
        mediaApplication,
        scope: applyToAllChannels ? "publication" : "channel",
        editedAt,
        editType: "publish_channel_media",
        mediaOperation,
        mediaIndex,
      },
    };

    let savedAction;
    try {
      savedAction = await saveInrAgentPublicationRevision({
        accountId: activeUserId, action: currentAction,
        payload: nextPayload, imageAssets: actionImageAssets,
      });
    } catch (error) {
      console.warn("[inr-agent-actions] publish media update failed", error);
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Modification du média impossible." },
        { status: error && typeof error === "object" && "status" in error && error.status === 409 ? 409 : 500 },
      );
    }

    const action = await refreshActionImageUrls(savedAction);
    return NextResponse.json({ action, saved: true, mediaApplication });
  }

  if (editType === "campaign_recipients") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const recipients = normalizeCampaignRecipientInputs(
      requestBody?.recipients,
    );
    if (!recipients.length) {
      return NextResponse.json(
        { error: "Sélectionne au moins un destinataire valide." },
        { status: 400 },
      );
    }

    const { action, response } = await readCampaignAction(actionId, activeUserId);
    if (response) return response;
    if (!action)
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );

    const payload = action.payload || {};
    const subject =
      cleanText(
        payload.campaignSubject || payload.subject || action.title,
        220,
      ) || "(sans objet)";
    const bodyText = cleanText(
      payload.campaignBody ||
        payload.bodyText ||
        payload.text ||
        action.previewText,
      6000,
    );
    const result = await updateCampaignAction({
      actionId,
      userId: activeUserId,
      patch: {
        recipients,
        payload: {
          ...payload,
          recipients,
          recipientCount: recipients.length,
          recipientScope: "manual_selection",
        },
        preview_text: buildCampaignPreviewText(subject, bodyText, recipients),
      },
    });
    if ("response" in result) return result.response;
    return NextResponse.json({ action: result.action, saved: true });
  }

  if (editType === "campaign_mail_account") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const accountId = cleanText(requestBody?.accountId, 140);
    if (!accountId) {
      return NextResponse.json(
        { error: "Boîte d’envoi invalide." },
        { status: 400 },
      );
    }

    const { action, response } = await readCampaignAction(actionId, activeUserId);
    if (response) return response;
    if (!action)
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );

    const mailAccount = await fetchConnectedMailAccount(activeUserId, accountId);
    if (!mailAccount?.id) {
      return NextResponse.json(
        {
          error:
            "La boîte d’envoi sélectionnée est introuvable ou non connectée.",
        },
        { status: 404 },
      );
    }

    const payload = action.payload || {};
    const result = await updateCampaignAction({
      actionId,
      userId: activeUserId,
      patch: {
        payload: {
          ...payload,
          accountId: mailAccount.id,
          mailAccountId: mailAccount.id,
          mailProvider: mailAccount.provider,
          mailAccount,
        },
      },
    });
    if ("response" in result) return result.response;
    return NextResponse.json({ action: result.action, saved: true });
  }

  if (editType === "campaign_attachments") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const attachments = cleanDraftAttachments(requestBody?.attachments);
    const { action, response } = await readCampaignAction(actionId, activeUserId);
    if (response) return response;
    if (!action)
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );

    const payload = action.payload || {};
    const result = await updateCampaignAction({
      actionId,
      userId: activeUserId,
      patch: {
        payload: {
          ...payload,
          attachments,
        },
      },
    });
    if ("response" in result) return result.response;
    return NextResponse.json({ action: result.action, saved: true });
  }

  if (editType === "campaign_text") {
    if (!actionId) {
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    }

    const subject = normalizeMailSubject(cleanText(requestBody?.subject, 220));
    const bodyText = cleanText(requestBody?.bodyText, 6000);

    if (!subject || !bodyText) {
      return NextResponse.json(
        { error: "L’objet et le corps du mail sont obligatoires." },
        { status: 400 },
      );
    }

    const { data: currentRow, error: readError } = await supabaseAdmin
      .from("inr_agent_actions")
      .select(ACTION_SELECT)
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .single();

    if (readError || !currentRow) {
      if (isMissingTableError(readError)) {
        return NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        );
      }
      return NextResponse.json(
        { error: "Action iNr’Agent introuvable." },
        { status: 404 },
      );
    }

    const currentAction = rowToInrAgentAction(currentRow as any);
    const currentPayload = currentAction.payload || {};
    const bodyHtml = normalizeRichMailHtmlForSend(bodyText, typeof requestBody?.bodyHtml === "string" ? requestBody.bodyHtml : "");
    const nextPayload = {
      ...currentPayload,
      subject,
      campaignSubject: subject,
      bodyText,
      campaignBody: bodyText,
      bodyHtml,
      ...(currentPayload.campaign && typeof currentPayload.campaign === "object" ? {
        campaign: { ...currentPayload.campaign, subject, text: bodyText, html: bodyHtml },
      } : {}),
    };
    const nextPreviewText = [
      `Objet : ${subject}`,
      bodyText,
      `Destinataires proposés : ${Array.isArray(currentAction.recipients) ? currentAction.recipients.length : 0} contact${Array.isArray(currentAction.recipients) && currentAction.recipients.length > 1 ? "s" : ""} CRM`,
    ].join("\n\n");

    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from("inr_agent_actions")
      .update({
        payload: nextPayload,
        preview_text: nextPreviewText,
        updated_at: now,
      })
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .select(ACTION_SELECT)
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        return NextResponse.json(
          {
            error: "La table inr_agent_actions doit être créée dans Supabase.",
            tableMissing: true,
          },
          { status: 500 },
        );
      }
      console.warn("[inr-agent-actions] campaign text update failed", error);
      return NextResponse.json(
        { error: "Modification du mail impossible." },
        { status: 500 },
      );
    }

    const action = await refreshActionImageUrls(rowToInrAgentAction(data));
    return NextResponse.json({ action, saved: true });
  }

  if (
    !actionId ||
    !status ||
    ![
      "validated",
      "refused",
      "scheduled",
      "pending",
      "pending_validation",
      "cancelled",
    ].includes(status)
  ) {
    return NextResponse.json(
      { error: "Action ou statut invalide" },
      { status: 400 },
    );
  }

  if (status === "refused" && requestBody?.expectedUpdatedAt !== undefined) {
    if (!isInrAgentActionId(actionId)) return NextResponse.json({ error: "Action invalide" }, { status: 400 });
    try {
      const action = await refuseUnvalidatedInrAgentPublication({ accountId: activeUserId, actionId, expectedUpdatedAt: requestBody.expectedUpdatedAt, select: ACTION_SELECT });
      return NextResponse.json({ action: await refreshActionImageUrls(action), saved: true });
    } catch (error) {
      if (error instanceof UnvalidatedPublicationRefusalError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
      return NextResponse.json({ error: "Le refus de la publication n’est pas confirmé." }, { status: 503 });
    }
  }

  if (["validated", "scheduled", "pending", "pending_validation"].includes(status)) {
    const { data: statusActionRow, error: statusActionError } = await supabaseAdmin
      .from("inr_agent_actions")
      .select(ACTION_SELECT)
      .eq("id", actionId)
      .eq("user_id", activeUserId)
      .maybeSingle();
    if (statusActionError) {
      return NextResponse.json(
        { error: "Vérification de l’action iNr’Agent impossible." },
        { status: 500 },
      );
    }
    if (statusActionRow) {
      const statusAction = rowToInrAgentAction(statusActionRow as any);
      if (
        isPublishAction(statusAction) &&
        statusAction.scheduledFor &&
        asRecord(statusAction.payload?.editorialPlan)
      ) {
        return NextResponse.json(
          {
            error:
              "Cette actu éditoriale doit être confirmée avec sa date et ses canaux existants.",
            code: "INR_AGENT_EDITORIAL_SCHEDULE_REQUIRED",
          },
          { status: 409 },
        );
      }
    }
  }

  const now = new Date().toISOString();
  const updatePayload: Record<string, unknown> = {
    status,
    updated_at: now,
  };

  if (status === "validated") {
    updatePayload.validated_at = now;
    updatePayload.refused_at = null;
  }

  if (status === "refused") {
    updatePayload.refused_at = now;
  }

  if (status === "completed") {
    updatePayload.completed_at = now;
  }

  const { data, error } = await supabaseAdmin
    .from("inr_agent_actions")
    .update(updatePayload)
    .eq("id", actionId)
    .eq("user_id", activeUserId)
    .select(ACTION_SELECT)
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json(
        {
          error: "La table inr_agent_actions doit être créée dans Supabase.",
          tableMissing: true,
        },
        { status: 500 },
      );
    }
    console.warn("[inr-agent-actions] update failed", error);
    return NextResponse.json(
      { error: "Mise à jour de l'action iNr'Agent impossible" },
      { status: 500 },
    );
  }

  const action = await refreshActionImageUrls(rowToInrAgentAction(data));
  return NextResponse.json({ action, saved: true });
}
