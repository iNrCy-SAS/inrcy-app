import { createHmac, timingSafeEqual } from "node:crypto";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
export const STATIC_NEWS_ORIGIN = "https://app.inrcy.com";

function signature(siteId: string, accountId: string, secret: string): string {
  if (!uuid.test(siteId) || !uuid.test(accountId) || !secret) throw new Error("SITE_NEWS_CONFIGURATION_REQUIRED");
  return createHmac("sha256", secret).update(`inrcy:site-news:v2:${siteId.toLowerCase()}:${accountId.toLowerCase()}`).digest("base64url");
}
/** Read-only public feed capability. The live site/account binding is checked on
 * every request. No timestamp: an immutable publication keeps the same bytes. */
export function staticNewsToken(siteId: string, accountId: string, secret: string): string {
  return `s2.${signature(siteId, accountId, secret)}`;
}
export function verifyStaticNewsToken(token: string, siteId: string, accountId: string, secret: string): boolean {
  if (!/^s2\.[A-Za-z0-9_-]{43}$/u.test(token) || !uuid.test(siteId) || !uuid.test(accountId) || !secret) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(staticNewsToken(siteId, accountId, secret)));
}
export function staticNewsWidgetUrl(input: { siteId: string; accountId: string; accent?: string; language?: string }, secret: string): string {
  const url = new URL("/embed/actus", STATIC_NEWS_ORIGIN);
  url.searchParams.set("site", input.siteId.toLowerCase());
  url.searchParams.set("token", staticNewsToken(input.siteId, input.accountId, secret));
  for (const [key, value] of Object.entries({ source: "site_web", layout: "carousel", design: "elegant", theme: "custom", accent: /^#[a-f0-9]{6}$/iu.test(input.accent ?? "") ? input.accent! : "#264C44", limit: "3", frameId: "inrcy-site-news" })) url.searchParams.set(key, value);
  if (input.language !== undefined) {
    if (!["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh", "tr"].includes(input.language)) throw new Error("SITE_NEWS_CONFIGURATION_REQUIRED");
    url.searchParams.set("lang", input.language);
  }
  return url.href;
}
