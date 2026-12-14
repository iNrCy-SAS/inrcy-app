/** Keep the manual actions and the assistant in sync with confirmed provider receipts. */
export function premiumSocialHistory(
  channel: string | undefined,
  draft: boolean,
  result: Record<string, unknown> | null | undefined,
) {
  if (draft || (channel !== "snapchat" && channel !== "bluesky" && channel !== "dailymotion")) return null;
  const id = typeof result?.external_id === "string" ? result.external_id.trim() : "";
  const canRetry = result?.ok === false && !id && !result.deleted && !result.pending && !result.outcome_unknown && result.code !== "provider_status_unknown";
  const confirmed = result?.ok === true && !result.deleted && !result.pending && !result.outcome_unknown && result.code !== "provider_status_unknown";
  const daily = confirmed && channel === "dailymotion"
    ? /^dailymotion:([A-Za-z0-9]{1,64}):([A-Za-z0-9]{1,64})$/.exec(id)
    : null;
  const sky = confirmed && channel === "bluesky"
    ? /^at:\/\/(did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]+))\/app\.bsky\.feed\.post\/([2-7a-j][2-7a-z]{12})$/.exec(id)
    : null;
  // A Story receipt is only a request ID. It cannot be used to delete a Story.
  const spotlight = confirmed && channel === "snapchat" && result.snapchat_mode === "spotlight"
    && /^snapchat:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}:spotlight:[A-Za-z0-9_-]{1,300}$/i.test(id);
  return {
    canRetry,
    canDelete: Boolean(sky || spotlight || daily),
    href: daily ? "https://www.dailymotion.com/video/" + daily[2] : sky ? `https://bsky.app/profile/${sky[1]}/post/${sky[2]}` : "",
  };
}
