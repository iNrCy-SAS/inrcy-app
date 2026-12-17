import "server-only";
import type { WordPressContentDocument } from "@/lib/sites/wordpressContent";
import { loadWordPressPublicPage } from "@/lib/sites/wordpressPreview";
import { auditWordPressSeo } from "@/lib/sites/wordpressSeo";

/** The list and the detail audit use the exact same evidence and scoring rules.
 * Drafts and failed public reads are audited on WordPress content alone. */
export async function inspectWordPressSeo(document: WordPressContentDocument, signal: AbortSignal) {
  const page = document.status === "publish" && document.url
    ? await loadWordPressPublicPage(document, { signal, auditOnly: true }).catch(() => null) : null;
  signal.throwIfAborted();
  return auditWordPressSeo(document, page?.metadata);
}
