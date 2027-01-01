import type { useTranslations } from "next-intl";
import type { PublicationTextIssue } from "@/lib/boosterPublicationTextLimits";

type Translate = ReturnType<typeof useTranslations<"booster">>;
const labels = { instagram: "Instagram", tiktok: "TikTok", x: "X", pinterest: "Pinterest" };

/** Only display recognised channels and numerical measurements. A rejected
 * schedule may also contain provider diagnostics or private editor data. */
export function publicationTextMessage(input: unknown, translate: Translate): string {
  if (!input || typeof input !== "object") return "";
  const { channel, field, length, limit } = input as PublicationTextIssue;
  if (!Number.isSafeInteger(length) || !Number.isSafeInteger(limit) || length <= limit || limit < 1) return "";
  const values = { channel: labels[channel], count: length, limit };
  if (channel === "x" && field === "post") return translate("publication_length_post", values);
  if ((channel === "instagram" || channel === "tiktok") && field === "caption") return translate("publication_length_caption", values);
  if ((channel === "pinterest" || channel === "tiktok") && field === "title") return translate("publication_length_title", values);
  if (channel === "pinterest" && field === "description") return translate("publication_length_description", values);
  return "";
}

export function publicationScheduleTextMessage(error: unknown, translate: Translate): string {
  const payload = (error as { payload?: { code?: string; issues?: unknown[] } } | null)?.payload;
  if (payload?.code !== "INR_AGENT_SCHEDULE_TEXT_TOO_LONG" || !Array.isArray(payload.issues)) return "";
  return payload.issues.slice(0, 6).map(issue => publicationTextMessage(issue, translate)).filter(Boolean).join(" · ");
}
