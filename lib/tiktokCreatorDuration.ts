/** TikTok creator_info reports max_video_post_duration_sec as an int32 in seconds. */
export function normalizeTiktokCreatorDurationLimit(value: unknown): number | null {
  // Some stored responses encode the same integer as decimal text.
  const seconds = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof seconds === "number" && Number.isInteger(seconds) && seconds > 0 && seconds <= 2_147_483_647
    ? seconds
    : null;
}
