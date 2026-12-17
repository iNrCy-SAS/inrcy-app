import "server-only";
import { requestPublicHttpsText, validatePublicHttpsUrl } from "./remoteHttp";
import { WordPressContentError, type WordPressContentDocument } from "./wordpressContent";
import { sanitizeWordPressPreview } from "./wordpressPreviewDocument";
export type { WordPressPublicSeoSnapshot } from "./wordpressPreviewDocument";

/** Fetch only the authenticated document's bound public URL, never a URL supplied
 * by the browser. The DNS-pinned transport sends no cookies or credentials and
 * follows no redirects. Draft/private content cannot leak into public preview. */
export async function loadWordPressPublicPage(document: WordPressContentDocument, options: { signal?: AbortSignal; auditOnly?: boolean } = {}) {
  if (document.status !== "publish" || !document.url) throw new WordPressContentError("WP_CONTENT_FIELD_UNAVAILABLE");
  const base = validatePublicHttpsUrl(document.siteUrl), target = validatePublicHttpsUrl(document.url);
  const basePath = base.pathname.replace(/\/+$/u, "");
  if (target.origin !== base.origin || target.pathname !== basePath && !target.pathname.startsWith(basePath + "/")
    || [...target.searchParams].some(([key, value]) => !["p", "page_id"].includes(key) || value !== String(document.id))) throw new WordPressContentError("WP_CONTENT_INVALID_RESPONSE");
  const page = await requestPublicHttpsText(target.href, { signal: options.signal, timeoutMs: 12000, maxBytes: 2 * 1024 * 1024 });
  const robotsHeaders = page.robotsHeaders ? { xRobotsTagLines: page.robotsHeaders.lines, xRobotsTagTruncated: page.robotsHeaders.truncated } : {};
  if (page.status !== 200) {
    if (!options.auditOnly) throw new WordPressContentError("WP_CONTENT_FIELD_UNAVAILABLE");
    return { ...sanitizeWordPressPreview("", target.href, { status: page.status, xRobotsTag: page.headers.get("x-robots-tag"), ...robotsHeaders }), sourceUrl: target.href, checkedAt: new Date().toISOString(), revision: document.revision, scriptsDisabled: true as const };
  }
  const rawHtml = !document.content.rawTruncated && !document.elementor ? document.content.raw ?? undefined : undefined;
  const rendered = sanitizeWordPressPreview(page.text, target.href, {
    status: page.status, xRobotsTag: page.headers.get("x-robots-tag"), ...robotsHeaders, rawHtml,
    editableHtml: document.content.renderedTruncated ? rawHtml : document.content.rendered || rawHtml,
    elementor: document.elementor && {id:document.id,items:document.elementor.items}, title: document.title.rendered,
  });
  return { ...rendered, sourceUrl: target.href, checkedAt: new Date().toISOString(), revision: document.revision, scriptsDisabled: true as const };
}
