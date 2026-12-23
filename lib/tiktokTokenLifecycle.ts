type TikTokTokenFields = {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  refresh_expires_in?: unknown;
  refresh_token_expires_in?: unknown;
};

function seconds(value: unknown, now: number): number | null {
  const ttl = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof ttl === "number" && Number.isSafeInteger(ttl) && ttl > 0
    && now + ttl * 1000 <= 8_640_000_000_000_000 ? ttl : null;
}

/** Both APIs report lifetimes in seconds. Use the earlier deadline if a
 * transition response supplies conflicting aliases. Never invent a lifetime. */
export function readTikTokTokens(token: TikTokTokenFields, now = Date.now()) {
  const expiresIn = seconds(token.expires_in, now);
  const social = seconds(token.refresh_expires_in, now);
  const business = seconds(token.refresh_token_expires_in, now);
  const refreshExpiresIn = social && business ? Math.min(social, business) : social ?? business;
  return {
    accessToken: typeof token.access_token === "string" ? token.access_token.trim() : "",
    refreshToken: typeof token.refresh_token === "string" ? token.refresh_token.trim() : "",
    expiresAt: expiresIn ? new Date(now + expiresIn * 1000).toISOString() : null,
    refreshExpiresIn,
    refreshExpiresAt: refreshExpiresIn ? new Date(now + refreshExpiresIn * 1000).toISOString() : null,
  };
}

/** A transient database failure can follow a successful provider rotation.
 * Retry only the same conditional write, never the OAuth request. A lost
 * lease or a newer connection always stops the write. */
export async function persistTikTokRotation(
  guard: { assertOwned(): Promise<void> },
  save: () => Promise<void>,
) {
  await guard.assertOwned();
  try {
    await save();
  } catch (error) {
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== "storage_unavailable") throw error;
    await guard.assertOwned();
    await save();
  }
}
