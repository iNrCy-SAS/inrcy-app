import "server-only";
import { createHash } from "node:crypto";
import type { SiteGeneratedProject } from "./generationContracts";
import { renderStaticSiteBody, staticSiteBaseUrl, staticSiteEscape, staticSitePages, staticSiteProject } from "./siteStaticRenderer";
import { staticSitePageHead } from "./siteStaticSeo";
import { blockAppearanceStyles } from "./siteBlockAppearance";
import { generatedAccentText } from "./generatedProject";
import { siteStyleAssets } from "./siteStyleAssets";
import { SITE_NEWS_RESIZE_SCRIPT } from "./siteStaticNewsResizeScript";
import { SITE_PROJECT_MAX_BYTES } from "./siteProjectLimits";
import { siteSocialLinks, type SiteSocialLink } from "./siteSocialLinks";

export type StaticSiteFile = { path: string; content: string };
export type StaticSiteBundle = { files: StaticSiteFile[]; manifestHash: string; pages: { key: string; path: string; url: string }[] };
const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu;
/**
 * Caller authenticates the account and validates ownership of media/domain before publication.
 * No network or filesystem I/O. version = expected remote version + 1; indexable is server-issued.
 * projectHash = SHA256(JSON.stringify(parseGeneratedSite(project))), preserving page/section order.
 * manifestHash hashes the exact UTF-8 inrcy-manifest.json bytes; that manifest hashes all OTHER files.
 * assetsBaseUrl is server-issued from the host configuration; the host checks its exact origin/scope.
 * The host retains /direct/assets/{siteId}/{publicationId}/site.css after switching current releases.
 * A deployer must verify the hashes, publish atomically, and set its own HTTP/security headers.
 */
export function buildStaticSiteBundle(input: { project: SiteGeneratedProject; baseUrl: string; indexable: boolean; demo?: boolean; siteId: string; publicationId: string; version: number; assetsBaseUrl?: string; newsWidget?: { url: string }; contactAction?: string; socialLinks?: SiteSocialLink[] }): StaticSiteBundle {
  if (!input || !uuid.test(input.siteId) || !uuid.test(input.publicationId) || typeof input.indexable !== "boolean"
    || !Number.isSafeInteger(input.version) || input.version < 1 || input.version >= 2147483647) throw new Error("SITE_STATIC_INVALID_PUBLICATION");
  const project = staticSiteProject(input.project), baseUrl = staticSiteBaseUrl(input.baseUrl);
  const serialized = JSON.stringify(project);
  if (Buffer.byteLength(serialized, "utf8") > SITE_PROJECT_MAX_BYTES) throw new Error("SITE_STATIC_INVALID_PROJECT");
  const projectHash = sha(serialized), pages = staticSitePages(project, baseUrl), e = staticSiteEscape;
  const urls = Object.fromEntries(pages.map(page => [page.key, page.url]));
  const identity = { siteId: input.siteId.toLowerCase(), publicationId: input.publicationId.toLowerCase(), version: input.version, projectHash };
  const assetPath = `/direct/assets/${identity.siteId}/${identity.publicationId}/`;
  const assetsBaseUrl = staticSiteBaseUrl(input.assetsBaseUrl ?? new URL(baseUrl).origin + assetPath);
  if (new URL(assetsBaseUrl).pathname !== assetPath) throw new Error("SITE_STATIC_INVALID_URL");
  // The host receipt attests the activation phase. A demo keeps a stricter page-level robots policy.
  const discoverable = input.indexable && !input.demo;
  if (input.demo && (input.newsWidget || input.contactAction || input.socialLinks?.length)) throw new Error("SITE_STATIC_INVALID_PUBLICATION");
  const socials = siteSocialLinks(input.socialLinks);
  const files: StaticSiteFile[] = pages.map(page => {
    const body = renderStaticSiteBody({ project, pageId: page.key, urls, newsWidget: input.newsWidget, contactAction: input.contactAction, socialLinks: socials });
    const head = staticSitePageHead({ project, page, baseUrl, body, socials, indexable: discoverable });
    // Keep page-specific edits out of the shared stylesheet (the host caps each file at 256 KiB).
    const localStyle = project.artDirection?.version === 2 ? blockAppearanceStyles(project, generatedAccentText, page.key) : "";
    const tags = { "inrcy-site-id": identity.siteId, "inrcy-publication-id": identity.publicationId, "inrcy-publication-version": String(identity.version), "inrcy-project-hash": projectHash };
    const content = `<!doctype html>\n<html lang="${project.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head.listing}<link rel="stylesheet" href="${e(assetsBaseUrl + "site.css")}">`
      + Object.entries(tags).map(([name, value]) => `<meta name="${name}" content="${e(value)}">`).join("")
      + (localStyle ? `<style>${localStyle}</style>` : "")
      + head.sharing
      + (page.key === "home" && input.newsWidget && project.artDirection?.version === 2 ? `<script>${SITE_NEWS_RESIZE_SCRIPT}</script>` : "")
      + `</head><body>${body}</body></html>\n`;
    return { path: page.path, content };
  });
  files.push(...siteStyleAssets(project));
  // Keep the staging pages crawlable so their noindex can be read; never advertise them in sitemap.
  files.push({ path: "robots.txt", content: `User-agent: *\nAllow: /\n${discoverable ? `Sitemap: ${baseUrl}sitemap.xml\n` : ""}` });
  files.push({ path: "sitemap.xml", content: '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    + (discoverable ? pages.map(page => `<url><loc>${e(page.url)}</loc></url>`).join("") : "") + "</urlset>\n" });
  const manifest = { format: "inrcy-static-site", formatVersion: 1, rendererVersion: 1, ...identity, baseUrl, assetsBaseUrl, indexable: input.indexable, pages,
    files: files.map(file => ({ path: file.path, sha256: sha(file.content), bytes: Buffer.byteLength(file.content, "utf8") })) };
  const manifestContent = JSON.stringify(manifest) + "\n";
  files.push({ path: "inrcy-manifest.json", content: manifestContent });
  return { files, manifestHash: sha(manifestContent), pages };
}
