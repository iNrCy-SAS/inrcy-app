import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { staticSiteUuid } from "./siteStaticContracts";

const pattern = /^c1\.[A-Za-z0-9_-]{43}$/u;
function signingSecret() {
  const secret = process.env.INRCY_WIDGETS_SIGNING_SECRET;
  if (!secret) throw Error("SITE_CONTACT_CONFIGURATION_REQUIRED");
  return secret;
}
function signature(siteId: string, accountId: string) {
  return (
    "c1." +
    createHmac("sha256", signingSecret())
      .update("inrcy:site-contact:v1:" + siteId.toLowerCase() + ":" + accountId.toLowerCase())
      .digest("base64url")
  );
}
export function createSiteContactAction(siteId: string, accountId: string): string {
  if (!staticSiteUuid(siteId) || !staticSiteUuid(accountId)) throw Error("SITE_CONTACT_INVALID_BINDING");
  return (
    "https://app.inrcy.com/api/sites/contact/" + siteId.toLowerCase() + "/" + signature(siteId, accountId)
  );
}
export function verifySiteContactToken(siteId: string, accountId: string, token: string): boolean {
  return (
    staticSiteUuid(siteId) &&
    staticSiteUuid(accountId) &&
    pattern.test(token) &&
    timingSafeEqual(Buffer.from(token), Buffer.from(signature(siteId, accountId)))
  );
}
