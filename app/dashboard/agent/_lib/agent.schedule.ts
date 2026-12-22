import { publicationScheduleIso, publicationScheduleParts } from "@/lib/publicationScheduleTime";
import { filterInrAgentPublicationChannels, preparedInrAgentPublicationChannels, selectedInrAgentPublicationChannels, withInrAgentPublicationChannelSelection } from "@/lib/inrAgentPublicationChannelSelection";
import { readInrAgentThreadsPublicationSettings, projectInrAgentThreadsPublishPayload } from "@/lib/inrAgentThreadsPublication";
import { getPublicationMaxImageCountForChannel } from "@/lib/mediaRules";
import {
  isSamePublicationClip, isSamePublicationMedia, planPublicationMediaApplication,
  publicationGalleryRemovalPatch, publicationRemovalSource,
} from "@/lib/publicationMediaApplication";
import { compactInrAgentScheduledPayload } from "@/lib/inrAgentScheduledPayload";
import { normalizeRichMailHtmlForSend } from "@/lib/mailRichText";
import { isManualBoosterPublicationSchedule } from "@/lib/standardAgentPolicy";
import {
  inrAgentMonthlyDateCount,
  inrAgentMonthlyScheduleTimesForDate,
  normalizeInrAgentMonthDays,
  normalizeInrAgentMonthScheduleSlots,
} from "@/lib/inrAgentMonthSchedule";
import {
  applyInrAgentPublicationPlacement,
  readInrAgentPublicationPlacement,
  type InrAgentMetaChannel,
  type InrAgentPublicationPlacement,
} from "@/lib/inrAgentPublicationPlacement";
import {
  applyInrAgentPinterestBoardSelection,
  type InrAgentPinterestBoardSelection,
} from "@/lib/inrAgentPinterestBoard";
import type {
  ChannelKey as BoosterChannelKey,
  BoosterCtaMode,
} from "../../booster/publier/publishModal.shared";
import { apiChannelToUi, channelOptions } from "./agent.config";
import type {
  AgentImageAsset,
  AgentPreparedAction,
  AgentScheduledAction,
  AutomationConfig,
  AutomationKey,
  ChannelKey,
  PublishMediaMutation,
} from "./agent.types";
import { asRecord, firstSafeString, jsonClone, safeString } from "./agent.utils";
import {
  boosterChannelKeyFromAgentChannel,
  boosterDisplayKeyFromAgentChannel,
  canonicalizeRecordForBoosterChannels,
  channelPayloadLookupKeys,
  firstRecordValueForUiChannels,
  normalizeConfigScheduleSlots,
  normalizeUiChannelKey,
  normalizeUiChannels,
  recordValueForUiChannel,
} from "./agent.settings";
import { getPublishMediaRecords, imageAssetUrl, mediaKindFromHints, publishMediaItemFromRecord } from "./agent.publish-preview";
import { formatReportDateLabel } from "./agent.reports";

export function scheduleDateParts(
  value: string | null | undefined,
  fallbackDate = "—",
  fallbackTime = "—",
  locale = "fr-FR",
  timezone = "Europe/Paris",
) {
  const formatted = formatReportDateLabel(value, locale, timezone);
  return {
    date: formatted.date === "—" ? fallbackDate : formatted.date,
    time: formatted.time || fallbackTime,
  };
}

export function scheduledActionStatusLabel(status: AgentScheduledAction["status"]) {
  if (status === "running") return "En cours";
  if (status === "done") return "Exécuté";
  if (status === "failed") return "Échec";
  if (status === "cancelled") return "Annulé";
  return "Programmé";
}

export function scheduledActionSortDate(action: AgentScheduledAction) {
  return (
    action.executedAt ||
    action.updatedAt ||
    action.scheduledAt ||
    action.createdAt ||
    ""
  );
}

export function scheduleTypeLabelFromAutomation(
  key: AutomationKey | null | undefined,
) {
  if (key === "publish") return "Publication";
  if (key === "grow") return "Propulsion";
  if (key === "loyalty") return "Fidélisation";
  if (key === "stats") return "Statistiques";
  return "Action";
}

export function scheduleChannelLabelFromAutomation(
  key: AutomationKey | null | undefined,
  channel?: string | null,
) {
  if (key === "publish")
    return channel
      ? channelOptions[channel as ChannelKey]?.name || channel
      : "Publication";
  if (key === "stats") return "Bilan";
  return "Mails";
}

export function scheduledActionTypeLabel(action: AgentScheduledAction) {
  const targetTool = String(action.targetTool || "").toLowerCase();
  const actionType = String(action.actionType || "").toLowerCase();
  const kind = String(
    (action.payload as Record<string, unknown> | undefined)?.kind || "",
  ).toLowerCase();
  const workflow = String(
    (action.payload as Record<string, unknown> | undefined)
      ?.workflowFinalizerKind || "",
  ).toLowerCase();

  if (
    targetTool === "booster" ||
    actionType === "publication" ||
    kind === "manual_publish_schedule"
  )
    return "Publication";
  if (
    targetTool === "propulser" ||
    workflow === "propulser" ||
    action.automationKey === "grow"
  )
    return "Propulsion";
  if (
    targetTool === "fideliser" ||
    workflow === "fideliser" ||
    action.automationKey === "loyalty"
  )
    return "Fidélisation";
  if (
    targetTool === "mails" ||
    actionType === "mailing" ||
    kind === "mail_campaign"
  )
    return "Mail";
  if (action.automationKey)
    return scheduleTypeLabelFromAutomation(action.automationKey);
  return "Action";
}

export function scheduledActionPayloadRecord(action: AgentScheduledAction) {
  return asRecord(action.payload) || {};
}

export function isScheduledSimpleMailAction(action: AgentScheduledAction) {
  const payload = scheduledActionPayloadRecord(action);
  const kind = String(payload.kind || "").toLowerCase();
  const workflow = String(payload.workflowFinalizerKind || "").toLowerCase();
  const targetTool = String(action.targetTool || "").toLowerCase();
  const actionType = String(action.actionType || "").toLowerCase();

  return (
    (targetTool === "mails" || actionType === "mailing" || kind === "mail_campaign") &&
    targetTool !== "propulser" &&
    targetTool !== "fideliser" &&
    workflow !== "propulser" &&
    workflow !== "fideliser"
  );
}

export function isScheduledStatsAction(action: AgentScheduledAction) {
  const targetTool = String(action.targetTool || "").toLowerCase();
  const actionType = String(action.actionType || "").toLowerCase();
  return (
    action.automationKey === "stats" ||
    targetTool === "stats" ||
    actionType === "stats" ||
    actionType === "statistics"
  );
}

export function channelDisplayName(channel: string | null | undefined) {
  const normalized = String(channel || "").trim();
  const mapped: Record<string, ChannelKey> = {



    site_web: "siteWeb",
    siteWeb: "siteWeb",
    inr_search: "inrSearch",
    inrSearch: "inrSearch",
    gmb: "gmb",
    google_business: "gmb",
    facebook: "facebook",
    instagram: "instagram",
    threads: "threads",
    snapchat: "snapchat",
    bluesky: "bluesky",
    dailymotion: "dailymotion",
    linkedin: "linkedin",
    x: "x",
    twitter: "x",
    twitter_x: "x",
    x_twitter: "x",
    tiktok: "tiktok",
    youtube: "youtube",
    youtube_shorts: "youtube",
    mails: "mails",
    mail: "mails",
  };
  const key = mapped[normalized] || (normalized as ChannelKey);
  return channelOptions[key]?.name || normalized || "—";
}

export function scheduledActionChannelLabels(action: AgentScheduledAction) {
  const typeLabel = scheduledActionTypeLabel(action);
  if (typeLabel === "Publication") {
    const labels = Array.from(
      new Set(
        action.channels
          .map((channel) => channelDisplayName(channel))
          .filter((label) => label && label !== "—"),
      ),
    );
    return labels.length > 0 ? labels : ["Publication"];
  }
  if (typeLabel === "Statistiques") return ["Bilan"];
  return ["Mails"];
}

export function scheduledActionChannelLabel(action: AgentScheduledAction) {
  const labels = scheduledActionChannelLabels(action);
  return labels[0] || "—";
}

export function preparedActionDirtySignature(action: AgentPreparedAction) {
  return JSON.stringify({
    title: action.title,
    summary: action.summary,
    previewText: action.previewText,
    targetChannels: action.targetChannels,
    targetThemes: action.targetThemes,
    recipients: action.recipients,
    imageAssets: action.imageAssets,
    payload: action.payload,
  });
}

export function scheduledAutomationKey(action: AgentScheduledAction): AutomationKey {
  if (action.automationKey && ["publish", "grow", "loyalty", "stats"].includes(action.automationKey)) {
    return action.automationKey;
  }
  const payload = asRecord(action.payload) || {};
  const campaign = asRecord(payload.campaign) || {};
  const metadata = asRecord(campaign.metadata) || asRecord(payload.metadata) || {};
  const metadataAutomationKey = String(metadata.automationKey || "");
  if (["publish", "grow", "loyalty", "stats"].includes(metadataAutomationKey)) {
    return metadataAutomationKey as AutomationKey;
  }
  const targetTool = String(action.targetTool || "").toLowerCase();
  if (targetTool === "booster") return "publish";
  if (targetTool === "fideliser") return "loyalty";
  if (targetTool === "propulser" || targetTool === "mails") return "grow";
  return "publish";
}

export function scheduledActionToPreparedAction(
  scheduledAction: AgentScheduledAction,
  snapchatAccess = false,
): AgentPreparedAction | null {
  const payload = asRecord(scheduledAction.payload) || {};
  const kind = String(payload.kind || "").toLowerCase();
  const automationKey = scheduledAutomationKey(scheduledAction);
  const now = new Date().toISOString();
  const typeLabel = scheduledActionTypeLabel(scheduledAction);

  if (
    typeLabel === "Publication" ||
    kind === "manual_publish_schedule" ||
    String(scheduledAction.targetTool || "").toLowerCase() === "booster"
  ) {
    const publishPayload = asRecord(payload.publishPayload) || payload;
    const availableChannels = normalizeUiChannels(
      preparedInrAgentPublicationChannels(payload, scheduledAction.channels),
      publishPayload.channels,
      payload.selectedChannels,
      payload.channels,
      scheduledAction.channels,
    );
    // After splitting dates the payload can retain prepared copies for sibling jobs.
    // Reopening a manual job restores only its own destinations as selected.
    const rowChannels = normalizeUiChannels(scheduledAction.channels);
    const narrowedManualGroup = isManualBoosterPublicationSchedule(scheduledAction) &&
      rowChannels.length > 0 && availableChannels.some(channel => !rowChannels.includes(channel));
    const finalChannels = narrowedManualGroup ? rowChannels : availableChannels;
    const boosterChannels = finalChannels.map(boosterChannelKeyFromAgentChannel);
    const preparedChannels = availableChannels.map(boosterChannelKeyFromAgentChannel);
    const retained = asRecord(payload.retainedPublicationPayload) || {};
    const postByChannel = {
      ...(asRecord(retained.postByChannel) || {}),
      ...(asRecord(payload.postByChannel) || {}),
      ...(asRecord(publishPayload.postByChannel) || {}),
    };
    const canonicalPostByChannel = canonicalizeRecordForBoosterChannels(
      postByChannel,
      preparedChannels,
    );
    const images = Array.isArray(publishPayload.images)
      ? publishPayload.images.filter(Boolean)
      : Array.isArray(payload.images)
        ? payload.images.filter(Boolean)
        : [];
    const imagesByChannel = {
      ...(asRecord(retained.imagesByChannel) || {}),
      ...(asRecord(payload.imagesByChannel) || {}),
      ...(asRecord(publishPayload.imagesByChannel) || {}),
    };
    const retainedRecords = Object.fromEntries(["videoByChannel", "mediaModeByChannel", "imageSettingsByChannel", "videoSettingsByChannel", "videoFormatByChannel", "videoAdaptationModeByChannel"].map(key => [key, {
      ...(asRecord(retained[key]) || {}), ...(asRecord(payload[key]) || {}), ...(asRecord(publishPayload[key]) || {}),
    }]));
    const firstChannelImagesRaw = firstRecordValueForUiChannels(
      imagesByChannel,
      finalChannels,
    );
    const firstChannelImages = Array.isArray(firstChannelImagesRaw)
      ? firstChannelImagesRaw.filter(Boolean)
      : [];
    const video = asRecord(publishPayload.video) || asRecord(payload.video) || null;
    const firstChannelPost = asRecord(
      firstRecordValueForUiChannels(postByChannel, finalChannels),
    );
    const mediaAsset =
      video ||
      (asRecord(firstChannelImages[0]) as Record<string, unknown> | null) ||
      (asRecord(images[0]) as Record<string, unknown> | null) ||
      asRecord(firstChannelPost?.media) ||
      asRecord(firstChannelPost?.mediaAsset) ||
      asRecord(firstChannelPost?.image) ||
      asRecord(firstChannelPost?.imageAsset) ||
      null;
    const mediaHint = String(
      mediaAsset?.type || mediaAsset?.mimeType || mediaAsset?.kind || "",
    ).toLowerCase();
    const isVideo = Boolean(mediaAsset && mediaHint.includes("video"));
    const firstPost = finalChannels
      .map((channel) => recordValueForUiChannel(postByChannel, channel))
      .map((value) => {
        const record = asRecord(value);
        return record
          ? firstSafeString(record.content, record.text, record.caption, record.body, record.message)
          : safeString(value);
      })
      .find(Boolean);
    const actionPayload: Record<string, unknown> = {
      ...retained,
      ...payload,
      ...publishPayload,
      ...retainedRecords,
      ...(narrowedManualGroup ? { publicationChannelSelection: withInrAgentPublicationChannelSelection(
        payload, preparedChannels, selectedInrAgentPublicationChannels(payload, boosterChannels, snapchatAccess).filter(channel =>
          boosterChannels.some(active => channel === active)),
      ).publicationChannelSelection } : {}),
      imagesByChannel,
      publishPayload: {
        ...publishPayload,
        channels: boosterChannels,
        postByChannel: canonicalPostByChannel,
      },
      postByChannel: canonicalPostByChannel,
      selectedChannels: finalChannels,
      channels: finalChannels,
      boosterChannels,
      mediaAsset,
      media: mediaAsset,
      imageAsset: mediaAsset && !isVideo ? mediaAsset : images[0] || null,
      image: mediaAsset && !isVideo ? mediaAsset : images[0] || null,
      images,
      videoAsset: video || (isVideo ? mediaAsset : null),
      video: video || (isVideo ? mediaAsset : null),
      sourceScheduledActionId: scheduledAction.id,
      scheduledEditMode: true,
    };

    return {
      id: `scheduled-${scheduledAction.id}`,
      automationKey: "publish",
      actionType: "publication",
      targetTool: "booster",
      title: scheduledAction.title || "Publication programmée",
      summary:
        firstPost ||
        scheduledAction.summary ||
        "Publication programmée avec iNr’Agent.",
      previewText: firstPost || scheduledAction.summary || "",
      targetChannels: finalChannels,
      targetThemes: [],
      recipients: [],
      imageAssets: video
        ? [video]
        : firstChannelImages.length
          ? firstChannelImages
          : mediaAsset
            ? [mediaAsset]
            : images,
      payload: actionPayload,
      validationRequired: true,
      executionPolicy: "manual_validation",
      status: "pending_validation",
      scheduledFor: scheduledAction.scheduledAt,
      preparedAt: scheduledAction.createdAt || now,
      completedAt: null,
      createdAt: scheduledAction.createdAt || now,
      updatedAt: scheduledAction.updatedAt || now,
    };
  }

  if (
    typeLabel === "Propulsion" ||
    typeLabel === "Fidélisation" ||
    typeLabel === "Mail" ||
    kind === "mail_campaign"
  ) {
    const campaign = asRecord(payload.campaign) || {};
    const metadata = asRecord(campaign.metadata) || asRecord(payload.metadata) || {};
    const recipients = Array.isArray(campaign.recipients)
      ? campaign.recipients
      : Array.isArray(payload.recipients)
        ? payload.recipients
        : [];
    const attachments = Array.isArray(campaign.attachments)
      ? campaign.attachments
      : Array.isArray(payload.attachments)
        ? payload.attachments
        : [];
    const subject = firstSafeString(
      campaign.subject,
      payload.campaignSubject,
      payload.subject,
      scheduledAction.title,
    );
    const text = firstSafeString(
      campaign.text,
      payload.campaignBody,
      payload.bodyText,
      payload.text,
      campaign.html,
      scheduledAction.summary,
    );
    const targetTool =
      scheduledAction.targetTool === "fideliser"
        ? "fideliser"
        : scheduledAction.targetTool === "mails"
          ? "mails"
          : "propulser";
    const finalAutomationKey =
      automationKey === "loyalty" || targetTool === "fideliser" ? "loyalty" : "grow";
    const actionPayload: Record<string, unknown> = {
      ...payload,
      campaign: {
        ...campaign,
        subject,
        text,
        recipients,
        attachments,
        metadata,
      },
      accountId: firstSafeString(campaign.accountId, payload.accountId),
      campaignSubject: subject,
      subject,
      campaignBody: text,
      bodyText: text,
      bodyHtml: firstSafeString(campaign.html, payload.bodyHtml, payload.html),
      recipients,
      recipientCount: recipients.length,
      folder: firstSafeString(campaign.folder, payload.folder),
      trackKind: firstSafeString(campaign.trackKind, metadata.trackKind, payload.trackKind),
      trackType: firstSafeString(campaign.trackType, metadata.trackType, payload.trackType),
      templateKey: firstSafeString(campaign.templateKey, metadata.templateKey, payload.templateKey),
      attachments,
      signatureAutomatic: metadata.signatureAutomatic !== false,
      sourceScheduledActionId: scheduledAction.id,
      scheduledEditMode: true,
    };

    return {
      id: `scheduled-${scheduledAction.id}`,
      automationKey: finalAutomationKey,
      actionType: "campaign",
      targetTool,
      title: subject || scheduledAction.title || "Campagne programmée",
      summary: text || scheduledAction.summary || "Campagne programmée avec iNr’Agent.",
      previewText: text || scheduledAction.summary || "",
      targetChannels: ["mails"],
      targetThemes: firstSafeString(actionPayload.trackType) ? [firstSafeString(actionPayload.trackType)] : [],
      recipients,
      imageAssets: [],
      payload: actionPayload,
      validationRequired: true,
      executionPolicy: "manual_validation",
      status: "pending_validation",
      scheduledFor: scheduledAction.scheduledAt,
      preparedAt: scheduledAction.createdAt || now,
      completedAt: null,
      createdAt: scheduledAction.createdAt || now,
    };
  }

  return null;
}

export function updateScheduledEditPublishText(
  action: AgentPreparedAction,
  channel: ChannelKey,
  draft: {
    title: string;
    body: string;
    cta: string;
    ctaMode: BoosterCtaMode;
    ctaUrl: string;
    ctaPhone: string;
    ctaAction?: string;
    hashtags: string;
  },
  applyToChannels: ChannelKey[] = [],
): AgentPreparedAction {
  const targetChannels = Array.from(new Set(applyToChannels));
  if (targetChannels.length) {
    const orderedChannels = [
      ...targetChannels.filter((targetChannel) => targetChannel !== channel),
      ...(targetChannels.includes(channel) ? [channel] : []),
    ];
    return orderedChannels.reduce(
      (nextAction, targetChannel) =>
        updateScheduledEditPublishText(nextAction, targetChannel, draft),
      action,
    );
  }

  const displayKey = boosterDisplayKeyFromAgentChannel(channel);
  const payload = jsonClone(action.payload || {});
  const postByChannel = {
    ...(asRecord(payload.postByChannel) || {}),
  };
  const nextPost = {
    ...(asRecord(postByChannel[displayKey]) || {}),
    title: draft.title,
    content: draft.body,
    text: draft.body,
    cta: draft.cta,
    ctaMode: draft.ctaMode,
    ctaUrl: draft.ctaUrl,
    ctaPhone: draft.ctaPhone,
    ctaAction: draft.ctaAction || "",
    hashtags: draft.hashtags.split(/[\s,;]+/).filter(Boolean),
  };
  postByChannel[displayKey] = nextPost;
  const nextPayload = { ...payload, postByChannel };
  const firstPreview = firstSafeString(draft.body, action.previewText, action.summary);
  return {
    ...action,
    summary: channel === apiChannelToUi[action.targetChannels[0] || ""] ? firstPreview : action.summary,
    previewText: firstPreview,
    payload: nextPayload,
  };
}

export function updateScheduledEditPublishPlacement(
  action: AgentPreparedAction,
  channel: InrAgentMetaChannel,
  placement: InrAgentPublicationPlacement,
  includeStory = false,
): AgentPreparedAction {
  const payload = jsonClone(action.payload || {});
  const nextPayload = applyInrAgentPublicationPlacement(
    payload,
    channel,
    placement,
    includeStory,
  );
  nextPayload.lastManualEdit = {
    channel,
    placement,
    includeStory,
    editedAt: new Date().toISOString(),
    editType: "publish_channel_placement",
  };
  return {
    ...action,
    payload: nextPayload,
  };
}

export function updateScheduledEditPinterestBoard(
  action: AgentPreparedAction,
  selection: InrAgentPinterestBoardSelection,
): AgentPreparedAction {
  const payload = jsonClone(action.payload || {});
  const nextPayload = applyInrAgentPinterestBoardSelection(
    payload,
    selection,
  );
  nextPayload.lastManualEdit = {
    channel: "pinterest",
    boardId: selection.boardId,
    editedAt: new Date().toISOString(),
    editType: "publish_pinterest_board",
  };
  return {
    ...action,
    payload: nextPayload,
  };
}

export function removeScheduledEditPublishChannel(
  action: AgentPreparedAction,
  channel: ChannelKey,
): AgentPreparedAction {
  const payload = jsonClone(action.payload || {});
  const publishPayload = asRecord(payload.publishPayload) || {};
  const currentChannels = normalizeUiChannels(
    action.targetChannels,
    payload.selectedChannels,
    payload.targetChannels,
    payload.channels,
    payload.boosterChannels,
    publishPayload.channels,
    publishPayload.selectedChannels,
  );
  const remainingChannels = currentChannels.filter(
    (candidate) => candidate !== channel,
  );
  if (
    !currentChannels.includes(channel) ||
    remainingChannels.length === 0
  ) {
    return action;
  }

  const channelKeys = new Set(channelPayloadLookupKeys(channel));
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
    if (channel === "dailymotion") delete next.dailymotionForKids;
    if (channel === "snapchat") delete next.snapchatMode;
    for (const field of channelMapFields) {
      const record = asRecord(next[field]);
      if (!record) continue;
      const filteredRecord = { ...record };
      for (const key of channelKeys) delete filteredRecord[key];
      next[field] = filteredRecord;
    }
    for (const field of channelListFields) {
      if (!Array.isArray(next[field])) continue;
      next[field] = (next[field] as unknown[]).filter(
        (candidate) => normalizeUiChannelKey(candidate) !== channel,
      );
    }
    return next;
  };

  const boosterChannels = remainingChannels.map(
    boosterChannelKeyFromAgentChannel,
  );
  const nextPublishPayload = withoutChannel(publishPayload);
  nextPublishPayload.channels = boosterChannels;
  nextPublishPayload.selectedChannels = boosterChannels;
  const nextPayload = withoutChannel(payload);
  nextPayload.selectedChannels = remainingChannels;
  nextPayload.targetChannels = remainingChannels;
  nextPayload.channels = remainingChannels;
  nextPayload.boosterChannels = boosterChannels;
  if (Object.keys(publishPayload).length) {
    nextPayload.publishPayload = nextPublishPayload;
  }

  const nextPostByChannel =
    asRecord(nextPayload.postByChannel) ||
    asRecord(nextPublishPayload.postByChannel) ||
    {};
  const nextPost = asRecord(
    firstRecordValueForUiChannels(nextPostByChannel, remainingChannels),
  );
  const nextPreview = firstSafeString(
    nextPost?.content,
    nextPost?.text,
    nextPost?.caption,
    nextPost?.body,
    nextPost?.message,
    action.previewText,
    action.summary,
  );

  return {
    ...action,
    targetChannels: remainingChannels,
    summary: nextPreview || action.summary,
    previewText: nextPreview || action.previewText,
    payload: nextPayload,
  };
}

function scheduledChannelMedia(action: AgentPreparedAction, target: ChannelKey) {
  const records = getPublishMediaRecords(action, target);
  const video = records[0] && publishMediaItemFromRecord(records[0])?.kind === "video" ? records[0] : null;
  return { images: video ? [] : records, video, mode: video ? "video" : records.length ? "images" : "none",
    requiresVideo: (target === "facebook" || target === "instagram") && readInrAgentPublicationPlacement(action.payload, target) === "reel" };
}

function scheduledRemovalSource(action: AgentPreparedAction, channel: ChannelKey, index: number, target?: Record<string, unknown> | null) {
  const current = scheduledChannelMedia(action, channel);
  // Match the visible index, which excludes unreadable legacy records.
  return publicationRemovalSource(channel, {
    ...current, images: current.images.filter(item => publishMediaItemFromRecord(item)),
  }, index, target);
}

export function planScheduledEditPublishMedia(
  action: AgentPreparedAction,
  channel: ChannelKey,
  media: Record<string, unknown> | null,
  requestedIndex = 0,
  mutation: PublishMediaMutation = media ? "replace" : "remove",
  applyToChannels: ChannelKey[] = [],
  removalTarget?: Record<string, unknown> | null,
) {
  const kind = media ? publishMediaItemFromRecord(media)?.kind : "none";
  const removingEverywhere = mutation === "remove" && applyToChannels.length > 0;
  const channels = applyToChannels.length ? applyToChannels : [channel];
  // A date group can retain copies belonging to a different scheduled action.
  const ownChannels = normalizeUiChannels(action.targetChannels);
  return planPublicationMediaApplication({
    channels: removingEverywhere ? channels.filter(target => ownChannels.includes(target)) : channels, media,
    mediaKind: kind === "image" || kind === "video" ? kind : "none",
    operation: mutation, index: requestedIndex,
    removalSource: removingEverywhere ? scheduledRemovalSource(action, channel, requestedIndex, removalTarget) : undefined,
    readChannel: target => scheduledChannelMedia(action, target),
  });
}

export function updateScheduledEditPublishMedia(
  action: AgentPreparedAction,
  channel: ChannelKey,
  media: Record<string, unknown> | null,
  requestedIndex = 0,
  mutation: PublishMediaMutation = media ? "replace" : "remove",
  applyToChannels: ChannelKey[] = [],
  removalTarget?: Record<string, unknown> | null,
): AgentPreparedAction {
  const targetChannels = Array.from(new Set(applyToChannels));
  const application = planScheduledEditPublishMedia(action, channel, media, requestedIndex, mutation, targetChannels, removalTarget);
  if (!application.appliedChannels.length) return action;
  requestedIndex = Number.isFinite(requestedIndex) ? Math.max(0, Math.floor(requestedIndex)) : 0;
  if (targetChannels.length) {
    const orderedChannels = [
      ...application.appliedChannels.filter((targetChannel) => targetChannel !== channel),
      ...(application.appliedChannels.includes(channel) ? [channel] : []),
    ];
    if (mutation === "remove") {
      const source = scheduledRemovalSource(action, channel, requestedIndex, removalTarget);
      let next = action;
      for (const target of orderedChannels) {
        const records = getPublishMediaRecords(next, target);
        // Remove matching copies from the end so each remaining position stays valid.
        for (let index = records.length - 1; index >= 0; index--) {
          if (source.video ? isSamePublicationClip(records[index], source.media) : isSamePublicationMedia(records[index], source.media)) {
            next = updateScheduledEditPublishMedia(next, target, null, index, "remove");
          }
        }
      }
      const nested = asRecord(next.payload.publishPayload) || {};
      return { ...next, payload: {
        ...next.payload, ...publicationGalleryRemovalPatch(next.payload, source.media),
        publishPayload: { ...nested, ...publicationGalleryRemovalPatch(nested, source.media) },
      } };
    }
    return orderedChannels.reduce(
      (nextAction, targetChannel) =>
        updateScheduledEditPublishMedia(
          nextAction,
          targetChannel,
          media,
          requestedIndex,
          mutation,
        ),
      action,
    );
  }

  const displayKey = boosterDisplayKeyFromAgentChannel(channel);
  const payload = jsonClone(action.payload || {});
  const currentPublishPayload = asRecord(payload.publishPayload) || {};
  const postByChannel = {
    ...(asRecord(payload.postByChannel) ||
      asRecord(currentPublishPayload.postByChannel) ||
      {}),
  };
  const imagesByChannel = {
    ...(asRecord(payload.imagesByChannel) ||
      asRecord(currentPublishPayload.imagesByChannel) ||
      {}),
  };
  const videoByChannel = {
    ...(asRecord(payload.videoByChannel) ||
      asRecord(currentPublishPayload.videoByChannel) ||
      {}),
  };
  const mediaModeByChannel = {
    ...(asRecord(payload.mediaModeByChannel) ||
      asRecord(currentPublishPayload.mediaModeByChannel) ||
      {}),
  };
  const videoSettingsByChannel = {
    ...(asRecord(payload.videoSettingsByChannel) ||
      asRecord(currentPublishPayload.videoSettingsByChannel) ||
      {}),
  };
  const videoFormatByChannel = {
    ...(asRecord(payload.videoFormatByChannel) ||
      asRecord(currentPublishPayload.videoFormatByChannel) ||
      {}),
  };
  const videoAdaptationModeByChannel = {
    ...(asRecord(payload.videoAdaptationModeByChannel) ||
      asRecord(currentPublishPayload.videoAdaptationModeByChannel) ||
      {}),
  };
  const currentPost = asRecord(postByChannel[displayKey]) || {};
  if (displayKey === "dailymotion") {
    delete payload.dailymotionForKids;
    delete currentPublishPayload.dailymotionForKids;
  }
  const maxImages = getPublicationMaxImageCountForChannel(displayKey);
  // Freeze legacy shared galleries on their original channels before editing a single copy.
  for (const other of normalizeUiChannels([channel], action.targetChannels, currentPublishPayload.channels)) {
    const records = getPublishMediaRecords(action, other);
    if (records.length && publishMediaItemFromRecord(records[0])?.kind === "image") {
      if (recordValueForUiChannel(imagesByChannel, other) === undefined) imagesByChannel[boosterDisplayKeyFromAgentChannel(other)] = records;
    } else if (records.length && publishMediaItemFromRecord(records[0])?.kind === "video") {
      const otherDisplay = boosterDisplayKeyFromAgentChannel(other);
      if (recordValueForUiChannel(videoByChannel, other) === undefined) videoByChannel[otherDisplay] = records[0];
      if (!recordValueForUiChannel(mediaModeByChannel, other)) mediaModeByChannel[otherDisplay] = "video";
    }
  }
  const channelGallery = recordValueForUiChannel(imagesByChannel, channel);
  const currentImages = Array.isArray(channelGallery)
    ? channelGallery.slice(0, maxImages)
    : [];
  const currentMode = String(recordValueForUiChannel(mediaModeByChannel, channel) || (currentImages.length ? "images" : "")).toLowerCase();
  const mediaAsset = media ? (media as AgentImageAsset) : null;
  const mediaUrl = imageAssetUrl(mediaAsset);
  const mediaType = firstSafeString(
    media?.type,
    media?.mimeType,
    media?.mime_type,
    media?.kind,
  );
  const mediaKind = media && mediaUrl
    ? mediaKindFromHints(mediaType, mediaUrl)
    : "none";
  let nextImages = currentImages;
  let nextVideo =
    asRecord(payload.video) || asRecord(currentPublishPayload.video) || null;

  if (mediaKind === "image" && media) {
    if (!maxImages) return action;
    const channelImages = currentMode === "video" || currentMode === "none" ? [] : currentImages;
    if (mutation === "append") {
      if (channelImages.length >= maxImages) return action;
      nextImages = [...channelImages, media];
    } else {
      const replaceIndex = Math.max(0, Math.floor(requestedIndex));
      nextImages = channelImages.length ? [...channelImages] : [];
      if (nextImages.length) nextImages[replaceIndex] = media;
      else nextImages.push(media);
    }
    imagesByChannel[displayKey] = nextImages;
    videoByChannel[displayKey] = null;
    nextVideo = null;
    mediaModeByChannel[displayKey] = "images";
    delete videoSettingsByChannel[displayKey];
    delete videoFormatByChannel[displayKey];
    delete videoAdaptationModeByChannel[displayKey];
    const firstImage = asRecord(nextImages[0]);
    postByChannel[displayKey] = {
      ...currentPost,
      media: firstImage,
      mediaAsset: firstImage,
      imageAsset: firstImage,
      image: firstImage,
      imageUrl: firstImage ? imageAssetUrl(firstImage as AgentImageAsset) : "",
      videoAsset: null,
      video: null,
      videoKey: null,
      mediaType: "image",
      mediaMode: "images",
    };
  } else if (mediaKind === "video" && media) {
    const originalVideo = asRecord(media.originalVideo);
    const mediaSettingsByChannel = asRecord(media.videoSettingsByChannel);
    const selectedVideoSettings =
      asRecord(mediaSettingsByChannel?.[displayKey]) ||
      asRecord(media.videoSettings);
    const transformedVariants = Array.isArray(media.transformedVariants)
      ? media.transformedVariants
      : Array.isArray(originalVideo?.transformedVariants)
        ? originalVideo.transformedVariants
        : [];

    // L'aperçu peut pointer vers la variante transformée du canal. On garde
    // toutefois la vidéo source comme racine du payload et les variantes dans
    // transformedVariants, afin de ne pas remplacer l'original pour les autres
    // canaux lors d'une simple modification de format.
    nextVideo = originalVideo
      ? {
          ...originalVideo,
          transformedVariants,
          videoSettingsByChannel:
            mediaSettingsByChannel ||
            asRecord(originalVideo.videoSettingsByChannel) ||
            {},
        }
      : media;

    if (selectedVideoSettings) {
      videoSettingsByChannel[displayKey] = selectedVideoSettings;
      const format = firstSafeString(selectedVideoSettings.format);
      const adaptationMode = firstSafeString(
        selectedVideoSettings.adaptationMode,
        selectedVideoSettings.adaptation_mode,
      );
      if (format) videoFormatByChannel[displayKey] = format;
      if (adaptationMode) {
        videoAdaptationModeByChannel[displayKey] = adaptationMode;
      }
    }
    imagesByChannel[displayKey] = [];
    videoByChannel[displayKey] = nextVideo;
    mediaModeByChannel[displayKey] = "video";
    postByChannel[displayKey] = {
      ...currentPost,
      media,
      mediaAsset: media,
      imageAsset: null,
      image: null,
      imageUrl: "",
      videoAsset: media,
      video: media,
      mediaType: "video",
      mediaMode: "video",
    };
  } else if (!media) {
    nextVideo = null;
    if (currentMode === "images" && currentImages.length) {
      const removeIndex = Math.max(0, Math.floor(requestedIndex));
      nextImages = currentImages.filter((_, index) => index !== removeIndex);
      imagesByChannel[displayKey] = nextImages;
      videoByChannel[displayKey] = null;
      mediaModeByChannel[displayKey] = nextImages.length ? "images" : "none";
      delete videoSettingsByChannel[displayKey];
      delete videoFormatByChannel[displayKey];
      delete videoAdaptationModeByChannel[displayKey];
      const fallbackImage = asRecord(nextImages[0]);
      postByChannel[displayKey] = {
        ...currentPost,
        media: fallbackImage,
        mediaAsset: fallbackImage,
        imageAsset: fallbackImage,
        image: fallbackImage,
        imageUrl: fallbackImage ? imageAssetUrl(fallbackImage as AgentImageAsset) : "",
        videoAsset: null,
        video: null,
        videoKey: null,
        mediaType: nextImages.length ? "image" : "none",
        mediaMode: nextImages.length ? "images" : "none",
      };
    } else {
      imagesByChannel[displayKey] = [];
      videoByChannel[displayKey] = null;
      mediaModeByChannel[displayKey] = "none";
      delete videoSettingsByChannel[displayKey];
      delete videoFormatByChannel[displayKey];
      delete videoAdaptationModeByChannel[displayKey];
      postByChannel[displayKey] = {
        ...currentPost,
        media: null,
        mediaAsset: null,
        imageAsset: null,
        image: null,
        imageUrl: "",
        videoAsset: null,
        video: null,
        videoKey: null,
        mediaType: "none",
        mediaMode: "none",
      };
    }
  }

  const nextPublishPayload = {
    ...currentPublishPayload,
    postByChannel,
    imagesByChannel,
    videoByChannel,
    mediaModeByChannel,
    videoSettingsByChannel,
    videoFormatByChannel,
    videoAdaptationModeByChannel,
    video: nextVideo,
    videoAsset: nextVideo,
    mediaType: mediaModeByChannel[displayKey] === "images" ? "image" : mediaModeByChannel[displayKey],
  };
  const selectedChannelAssets =
    mediaModeByChannel[displayKey] === "video" && nextVideo
      ? [nextVideo]
      : Array.isArray(imagesByChannel[displayKey])
        ? (imagesByChannel[displayKey] as unknown[])
        : [];
  const primaryAsset = asRecord(selectedChannelAssets[0]);
  const manualFormatPatch = {
    mediaFormatVariants: null,
    mediaFormatVariantsByChannel: Object.fromEntries(Object.entries(asRecord(payload.mediaFormatVariantsByChannel) || asRecord(currentPublishPayload.mediaFormatVariantsByChannel) || {})
      .filter(([key]) => !channelPayloadLookupKeys(channel).includes(key))),
    imagesByPlacement: Object.fromEntries(Object.entries(asRecord(payload.imagesByPlacement) || asRecord(currentPublishPayload.imagesByPlacement) || {})
      .filter(([key]) => !channelPayloadLookupKeys(channel).includes(key))),
  };
  Object.assign(nextPublishPayload, manualFormatPatch, {
    media: primaryAsset, mediaAsset: primaryAsset,
    image: mediaModeByChannel[displayKey] === "images" ? primaryAsset : null,
    imageAsset: mediaModeByChannel[displayKey] === "images" ? primaryAsset : null,
    videoKey: nextVideo ? currentPublishPayload.videoKey : null,
  });

  return {
    ...action,
    imageAssets: selectedChannelAssets,
    payload: {
      ...payload,
      ...manualFormatPatch,
      scheduledMediaRevisionRequested: true,
      publishPayload: nextPublishPayload,
      postByChannel,
      imagesByChannel,
      videoByChannel,
      mediaModeByChannel,
      videoSettingsByChannel,
      videoFormatByChannel,
      videoAdaptationModeByChannel,
      media: primaryAsset,
      mediaAsset: primaryAsset,
      imageAsset:
        mediaModeByChannel[displayKey] === "images" ? primaryAsset : null,
      image: mediaModeByChannel[displayKey] === "images" ? primaryAsset : null,
      videoAsset: nextVideo,
      video: nextVideo,
      videoKey: nextVideo ? payload.videoKey : null,
      mediaType: mediaModeByChannel[displayKey] === "images" ? "image" : mediaModeByChannel[displayKey],
    },
  };
}

export function updateScheduledEditCampaign(
  action: AgentPreparedAction,
  patch: Record<string, unknown>,
): AgentPreparedAction {
  const payload = jsonClone(action.payload || {});
  const campaign = {
    ...(asRecord(payload.campaign) || {}),
  };
  const editType = String(patch.editType || "");

  if (editType === "campaign_text") {
    const subject = firstSafeString(patch.subject);
    const bodyText = firstSafeString(patch.bodyText);
    const bodyHtml = normalizeRichMailHtmlForSend(bodyText, firstSafeString(patch.bodyHtml));
    campaign.subject = subject;
    campaign.text = bodyText;
    campaign.html = bodyHtml;
    payload.campaignSubject = subject;
    payload.subject = subject;
    payload.campaignBody = bodyText;
    payload.bodyText = bodyText;
    payload.bodyHtml = bodyHtml;
  }

  if (editType === "campaign_recipients" && Array.isArray(patch.recipients)) {
    campaign.recipients = patch.recipients;
    payload.recipients = patch.recipients;
    payload.recipientCount = patch.recipients.length;
  }

  if (editType === "campaign_mail_account") {
    const accountId = firstSafeString(patch.accountId);
    campaign.accountId = accountId;
    payload.accountId = accountId;
  }

  if (editType === "campaign_attachments" && Array.isArray(patch.attachments)) {
    campaign.attachments = patch.attachments;
    payload.attachments = patch.attachments;
  }

  payload.campaign = campaign;
  return {
    ...action,
    title: firstSafeString(payload.campaignSubject, payload.subject, action.title),
    summary: firstSafeString(payload.campaignBody, payload.bodyText, action.summary),
    previewText: firstSafeString(payload.campaignBody, payload.bodyText, action.previewText),
    recipients: Array.isArray(payload.recipients) ? payload.recipients : action.recipients,
    payload,
  };
}

export function filterRecordForScheduledChannels(
  input: unknown,
  channels: BoosterChannelKey[],
): Record<string, unknown> {
  return canonicalizeRecordForBoosterChannels(input, channels);
}

export function agentChannelsToBoosterChannels(channels: unknown): BoosterChannelKey[] {
  if (!Array.isArray(channels)) return [];
  return Array.from(
    new Set(
      channels
        .map((channel) => {
          const raw = String(channel || "").trim();
          const uiChannel = apiChannelToUi[raw] || apiChannelToUi[raw.toLowerCase()] || raw;
          return boosterChannelKeyFromAgentChannel(uiChannel as ChannelKey);
        })
        .filter(Boolean) as BoosterChannelKey[],
    ),
  );
}

export function scheduledEditUpdateFromAction(
  action: AgentPreparedAction,
  options: {
    scheduledAt?: string | null;
    channels?: BoosterChannelKey[];
    snapchatAccess?: boolean;
  } = {},
): Record<string, unknown> {
  const payload = jsonClone(action.payload || {});
  const previewOriginal = Object.hasOwn(payload, "scheduledMediaPreviewOriginal") ? asRecord(payload.scheduledMediaPreviewOriginal) : null;
  if (previewOriginal) {
    delete payload.scheduledMediaPreviewOriginal;
    if (payload.scheduledMediaRevisionRequested !== true) {
      const originalRoot = asRecord(previewOriginal.root) || {};
      const originalPublish = asRecord(previewOriginal.publish) || {};
      const publish = asRecord(payload.publishPayload) || {};
      // Preview URLs must never become a media revision when saving text or a date.
      for (const key of ["images", "video", "imagesByChannel", "videoByChannel", "media", "mediaAsset", "image", "imageAsset", "videoAsset"]) {
        if (Object.hasOwn(originalRoot, key)) payload[key] = originalRoot[key]; else delete payload[key];
        if (Object.hasOwn(originalPublish, key)) publish[key] = originalPublish[key]; else delete publish[key];
      }
      payload.publishPayload = publish;
    }
  }
  const scheduledAt = options.scheduledAt || action.scheduledFor || null;

  if (
    action.automationKey === "publish" ||
    action.targetTool === "booster" ||
    action.actionType === "publication"
  ) {
    const publishPayload = asRecord(payload.publishPayload) || {};
    const manualBoosterSchedule = isManualBoosterPublicationSchedule({
      source: "manual", automationKey: action.automationKey, actionType: action.actionType, targetTool: action.targetTool, payload,
    });
    const channels = filterInrAgentPublicationChannels(payload, options.channels?.length
      ? options.channels
      : agentChannelsToBoosterChannels(
          payload.boosterChannels || payload.selectedChannels || payload.channels || action.targetChannels,
        ), options.snapchatAccess);
    const uiChannels = channels
      .map((channel) => normalizeUiChannelKey(channel))
      .filter((channel): channel is ChannelKey => Boolean(channel));
    const rawPostByChannel =
      asRecord(payload.postByChannel) || asRecord(publishPayload.postByChannel) || {};
    const canonicalPostByChannel = canonicalizeRecordForBoosterChannels(
      rawPostByChannel,
      channels,
    );
    const firstPost =
      channels
        .map((channel) => asRecord(canonicalPostByChannel[channel]))
        .find((post) => post && (post.title || post.content || post.text)) ||
      asRecord(publishPayload.post) ||
      {};
    const images = Array.isArray(payload.images)
      ? payload.images
      : Array.isArray(publishPayload.images)
        ? publishPayload.images
        : [];
    const video = asRecord(payload.video) || asRecord(publishPayload.video) || null;
    const nextPublishPayload: Record<string, unknown> = {
      ...publishPayload,
      ...(Object.hasOwn(payload, "soundtrackId") ? { soundtrackId: payload.soundtrackId } : {}),
      ...(Object.hasOwn(payload, "soundtrackByChannel") || Object.hasOwn(publishPayload, "soundtrackByChannel") ? {
        soundtrackByChannel: { ...(asRecord(publishPayload.soundtrackByChannel) || {}), ...(asRecord(payload.soundtrackByChannel) || {}) },
      } : {}),
      ...(Object.hasOwn(payload, "soundtrackStartMsByChannel") || Object.hasOwn(publishPayload, "soundtrackStartMsByChannel") ? {
        soundtrackStartMsByChannel: { ...(asRecord(publishPayload.soundtrackStartMsByChannel) || {}), ...(asRecord(payload.soundtrackStartMsByChannel) || {}) },
      } : {}),
      channels,
      post: firstPost,
      postByChannel: canonicalPostByChannel,
      idea: firstSafeString(payload.idea, publishPayload.idea, action.summary),
      mediaType: firstSafeString(
        payload.mediaType,
        publishPayload.mediaType,
        video ? "video" : "images",
      ),
      mediaModeByChannel: filterRecordForScheduledChannels(
        payload.mediaModeByChannel || publishPayload.mediaModeByChannel,
        channels,
      ),
      videoSettingsByChannel: filterRecordForScheduledChannels(
        payload.videoSettingsByChannel || publishPayload.videoSettingsByChannel,
        channels,
      ),
      videoFormatByChannel: filterRecordForScheduledChannels(
        payload.videoFormatByChannel || publishPayload.videoFormatByChannel,
        channels,
      ),
      videoAdaptationModeByChannel: filterRecordForScheduledChannels(
        payload.videoAdaptationModeByChannel ||
          publishPayload.videoAdaptationModeByChannel,
        channels,
      ),
      imageSettingsByChannel: filterRecordForScheduledChannels(
        payload.imageSettingsByChannel || publishPayload.imageSettingsByChannel,
        channels,
      ),
      imagesByChannel: filterRecordForScheduledChannels(
        payload.imagesByChannel || publishPayload.imagesByChannel,
        channels,
      ),
      videoByChannel: filterRecordForScheduledChannels(
        payload.videoByChannel || publishPayload.videoByChannel,
        channels,
      ),
      images,
      video,
      workflowTool: "booster",
      workflowAction: "publier",
      source: manualBoosterSchedule ? "booster_scheduled" : "inr_agent",
      ...(manualBoosterSchedule ? {} : { inrAgentActionId: firstSafeString(
        payload.sourceActionId,
        payload.inrAgentActionId,
        action.id,
      ) }),
    };
    // Persist the same first pictures that the channel preview displays. Legacy
    // scheduled actions can still hold an entire gallery under each network.
    const galleries = asRecord(nextPublishPayload.imagesByChannel);
    for (const channel of ["snapchat", "bluesky"] as const) {
      if (!channels.includes(channel)) continue;
      const selected = galleries?.[channel];
      const maximum = getPublicationMaxImageCountForChannel(channel);
      if (galleries && Array.isArray(selected) && selected.length > maximum) {
        galleries[channel] = selected.slice(0, maximum);
        const root = asRecord(payload.imagesByChannel);
        if (root) root[channel] = galleries[channel];
      }
    }
    const dailymotionForKids = payload.dailymotionForKids ?? publishPayload.dailymotionForKids;
    if (channels.includes("dailymotion") && typeof dailymotionForKids === "boolean") {
      nextPublishPayload.dailymotionForKids = dailymotionForKids;
      payload.dailymotionForKids = dailymotionForKids;
    } else {
      delete payload.dailymotionForKids;
      delete nextPublishPayload.dailymotionForKids;
    }
    if (channels.includes("snapchat")) {
      nextPublishPayload.snapchatMode = (payload.snapchatMode ?? publishPayload.snapchatMode) === "spotlight" ? "spotlight" : "story";
      payload.snapchatMode = nextPublishPayload.snapchatMode;
    } else {
      delete payload.snapchatMode;
      delete nextPublishPayload.snapchatMode;
    }
    if (!channels.includes("instagram")) {
      delete nextPublishPayload.instagramPublicationSettings;
      delete nextPublishPayload.instagramPublicationPlacement;
    }
    if (!channels.includes("facebook")) {
      delete nextPublishPayload.facebookPublicationSettings;
      delete nextPublishPayload.facebookPublicationPlacement;
    }
    if (!channels.includes("pinterest")) {
      delete nextPublishPayload.pinterestPublicationSettings;
    }

    return {
      title: action.title || "Publication programmée",
      summary: action.summary || action.previewText || "Publication programmée avec iNr’Agent.",
      scheduledAt,
      automationKey: "publish",
      actionType: "publication",
      targetTool: "booster",
      channels,
      payload: compactInrAgentScheduledPayload({
        ...payload,
        kind: "manual_publish_schedule",
        publishPayload: projectInrAgentThreadsPublishPayload({ ...nextPublishPayload, ...(channels.includes("threads") ? { threadsPublicationSettings: readInrAgentThreadsPublicationSettings(payload) } : {}) }),
        channels,
        selectedChannels: channels,
        uiChannels,
        scheduleGrouping: {
          mode: channels.length > 1 ? "multichannel_single_action" : "single_channel",
          channelCount: channels.length,
          updatedFrom: "scheduled_edit",
        },
      }),
    };
  }

  const campaign = { ...(asRecord(payload.campaign) || {}) };
  const recipients = Array.isArray(campaign.recipients)
    ? campaign.recipients
    : Array.isArray(payload.recipients)
      ? payload.recipients
      : action.recipients;
  const attachments = Array.isArray(campaign.attachments)
    ? campaign.attachments
    : Array.isArray(payload.attachments)
      ? payload.attachments
      : [];
  const subject = firstSafeString(campaign.subject, payload.campaignSubject, payload.subject, action.title);
  const body = firstSafeString(campaign.text, payload.campaignBody, payload.bodyText, action.summary);
  const targetTool =
    action.targetTool === "fideliser"
      ? "fideliser"
      : action.targetTool === "mails"
        ? "mails"
        : "propulser";
  const automationKey =
    action.automationKey === "loyalty" || targetTool === "fideliser"
      ? "loyalty"
      : "grow";

  const nextCampaign = {
    ...campaign,
    accountId: firstSafeString(campaign.accountId, payload.accountId),
    type: "mail",
    subject,
    text: body,
    html: firstSafeString(campaign.html, payload.bodyHtml, payload.html),
    recipients,
    folder: firstSafeString(campaign.folder, payload.folder),
    trackKind: firstSafeString(campaign.trackKind, payload.trackKind),
    trackType: firstSafeString(campaign.trackType, payload.trackType),
    templateKey: firstSafeString(campaign.templateKey, payload.templateKey),
    attachments,
    metadata: {
      ...(asRecord(campaign.metadata) || {}),
      source: "inr_agent",
      label: "iNr’Agent",
      automationKey,
      targetTool,
      actionType: action.actionType,
      signatureAutomatic: payload.signatureAutomatic !== false,
      updatedFrom: "scheduled_edit",
    },
  };

  return {
    title: subject || action.title || "Campagne programmée",
    summary: body || action.summary || "Campagne programmée avec iNr’Agent.",
    scheduledAt,
    automationKey,
    actionType: "campaign",
    targetTool,
    channels: ["mails"],
    payload: {
      ...payload,
      kind: "mail_campaign",
      campaign: nextCampaign,
      subject,
      campaignSubject: subject,
      bodyText: body,
      campaignBody: body,
      bodyHtml: nextCampaign.html,
      recipients,
      recipientCount: recipients.length,
      attachments,
      accountId: nextCampaign.accountId,
      folder: nextCampaign.folder,
      trackKind: nextCampaign.trackKind,
      trackType: nextCampaign.trackType,
      templateKey: nextCampaign.templateKey,
    },
  };
}

export function computeNextOccurrence(config: AutomationConfig, timezone = "Europe/Paris", now = new Date()): string | null {
  if (!config.enabled) return null;

  const weekdayMap: Record<string, number> = {
    Dimanche: 0,
    Lundi: 1,
    Mardi: 2,
    Mercredi: 3,
    Jeudi: 4,
    Vendredi: 5,
    Samedi: 6,
  };
  const monthlyDateCount = inrAgentMonthlyDateCount(config.frequency);
  const monthDays = normalizeInrAgentMonthDays(
    config.monthDays,
    config.frequency,
  );
  const monthlyScheduleSlots = normalizeInrAgentMonthScheduleSlots(
    config.monthlyScheduleSlots?.length
      ? config.monthlyScheduleSlots
      : monthDays,
    config.frequency,
    config.time,
    config.publicationsPerDay,
  );
  const normalizedSlots = normalizeConfigScheduleSlots(config);
  const localNow = publicationScheduleParts(now, timezone);

  for (let offset = 0; offset <= 120; offset += 1) {
    const date = new Date(Date.UTC(localNow.year, localNow.month - 1, localNow.day + offset, 12));
    const localDate = date.toISOString().slice(0, 10);
    const monthlyTimes = monthlyDateCount > 0
      ? inrAgentMonthlyScheduleTimesForDate(
          { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() },
          monthlyScheduleSlots,
        )
      : [];
    const daySlots = monthlyDateCount > 0
      ? monthlyTimes.map(time => ({ day: config.day, time }))
      : normalizedSlots;
    const candidates = daySlots
      .map((slot) => {
        const targetDay = weekdayMap[slot.day] ?? 1;
        const iso = publicationScheduleIso(localDate, slot.time, timezone);
        if (!iso) return null;
        const candidate = new Date(iso);
        if (candidate.getTime() <= now.getTime()) return null;
        const matches =
          monthlyDateCount > 0 || (config.frequency === "Chaque trimestre"
            ? [0, 3, 6, 9].includes(date.getUTCMonth()) && date.getUTCDay() === targetDay && date.getUTCDate() <= 7
            : date.getUTCDay() === targetDay);
        return matches ? candidate : null;
      })
      .filter((candidate): candidate is Date => Boolean(candidate))
      .sort((a, b) => a.getTime() - b.getTime());

    if (candidates[0]) return candidates[0].toISOString();
  }

  return null;
}
