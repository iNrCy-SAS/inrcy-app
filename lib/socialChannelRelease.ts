/** Availability is independent of the customer's entitlement. Never expose a
 * pending integration through an old cache, a direct URL or a paid account.
 * Rebuild the app after changing this public flag. No credentials belong here. */
export function isChannelReleased(channel: unknown, snapchatAccess: unknown = false): boolean {
  const key = typeof channel === "string" ? channel.trim().toLowerCase() : "";
  if (key === "snapchat") return snapchatAccess === true || process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED === "true";
  if (key === "dailymotion") return process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED === "true";
  return true;
}
