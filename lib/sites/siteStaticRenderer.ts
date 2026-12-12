import { renderStaticSiteBody as renderV1 } from "./siteStaticRendererV1";
import { renderStaticSiteBodyV2 } from "./siteStaticRendererV2";
import type { StaticSiteNewsWidget } from "./siteStaticPresentation";
export type { StaticSitePage, StaticSiteUrls } from "./siteStaticRendererV1";
export type { StaticSiteNewsWidget } from "./siteStaticPresentation";
export { staticSiteEscape, staticSiteProject, staticSiteBaseUrl, staticSitePages, staticSitePreviewUrls, staticSiteMetadata } from "./siteStaticRendererV1";

/** Historical projects always retain the exact parent renderer. V2 requires an explicit composition. */
export function renderStaticSiteBody(input: Parameters<typeof renderV1>[0] & { newsWidget?: StaticSiteNewsWidget | null; contactAction?: string }): string {
  return input.project.artDirection?.version === 2 ? renderStaticSiteBodyV2(input) : renderV1(input);
}
