import { editorialPlanImageCount, editorialPlanRequiresVideo } from "@/lib/inrAgentEditorialManualReview";
import { readInrAgentPublicationSelection } from "@/lib/inrAgentPublicationPlacement";
import { readInrAgentThreadsPublicationSettings } from "@/lib/inrAgentThreadsPublication";
import { getPublicationMaxImageCountForChannel } from "@/lib/mediaRules";
import { canAccountUseStorageReference } from "@/lib/storageDeliveryPolicy";
import {
  asRecord, cleanPublishChannel, cleanPublishMedia, readPublishChannelValue, readPublishPost,
} from "@/app/api/agent/actions/actionPublishDraft.foundations";

type Row = Record<string, unknown>;

/** Recheck the saved files for each channel before approval. A preview, a readiness flag
 * or the summary of the planned slot must never substitute for the actual draft. */
export function editorialChannelIssue(payload: Row, key: string, accountId: string) {
  const channel = cleanPublishChannel(key);
  const plan = asRecord(payload.editorialPlan);
  if (!channel || !plan) return "invalid";
  const field = (name: string) => readPublishChannelValue(asRecord(payload[name]) || {}, channel);
  const mode = field("mediaModeByChannel");
  const images = field("imagesByChannel");
  const video = field("videoByChannel");
  const usable = (value: unknown, kind: "video" | "image") => {
    const media = cleanPublishMedia(value);
    return media?.kind === kind && canAccountUseStorageReference(media.bucket, media.storagePath, accountId);
  };
  if ((mode === "video" && video != null && !usable(video, "video"))
    || (mode === "images" && images != null && (!Array.isArray(images) || !images.every(item => usable(item, "image"))))) {
    return "invalid";
  }
  const post: Row = readPublishPost(asRecord(payload.postByChannel) || {}, channel);
  const story = (channel === "instagram" || channel === "facebook")
    && readInrAgentPublicationSelection(payload, channel).primaryPlacement === "story";
  const hasText = [post.content, post.text, post.body, post.caption].some(value => typeof value === "string" && value.trim());
  if (!hasText && !story && channel !== "snapchat" && channel !== "dailymotion") return "text";
  if (channel === "dailymotion" && !String(post.title || post.subject || "").trim()) return "text";
  if (channel === "threads" && readInrAgentThreadsPublicationSettings(payload).mode === "ghost") return null;
  if (mode === "video") return video == null ? "media" : null;
  if (editorialPlanRequiresVideo(plan) || mode !== "images") return "media";
  const max = getPublicationMaxImageCountForChannel(channel);
  const count = Math.min(max, editorialPlanImageCount(plan));
  return count > 0 && Array.isArray(images) && images.length >= count && images.length <= max ? null : "media";
}

export function incompleteEditorialChannels(payload: Row, channels: readonly string[], accountId: string): string[] {
  return channels.filter(channel => editorialChannelIssue(payload, channel, accountId) !== null);
}
