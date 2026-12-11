import "server-only";
import { staticNewsWidgetUrl } from "./siteStaticNewsToken";

/** Server publication and authenticated preview paths supply the owned scope. */
export function createStaticNewsWidget(input: { siteId: string; accountId: string; accent?: string; language?: string }): { url: string } {
  const secret = process.env.INRCY_WIDGETS_SIGNING_SECRET;
  if (!secret) throw new Error("SITE_NEWS_CONFIGURATION_REQUIRED");
  return { url: staticNewsWidgetUrl(input, secret) };
}
