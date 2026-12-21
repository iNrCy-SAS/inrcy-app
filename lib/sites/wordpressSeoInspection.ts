import "server-only";
import type { WordPressContentDocument } from "@/lib/sites/wordpressContent";
import { loadWordPressPublicPage } from "@/lib/sites/wordpressPreview";
import { auditWordPressSeo } from "@/lib/sites/wordpressSeo";

// An editor preview already contains all the public evidence. Reuse it even
// if the list's score batch was cancelled during navigation.
export function wordPressPreviewQuality(document: WordPressContentDocument, preview: Awaited<ReturnType<typeof loadWordPressPublicPage>>) {
  if (preview.revision !== document.revision || preview.metadata?.status !== 200) return undefined;
  try { return auditWordPressSeo(document, preview.metadata).quality; }
  catch { return undefined; } // A missing grade must never block editing.
}

/** The list and the detail audit use the exact same evidence and scoring rules.
 * Drafts and failed public reads are audited on WordPress content alone. */
export async function readWordPressSeoPage(document: WordPressContentDocument, signal: AbortSignal) {
  const page = document.status === "publish" && document.url
    ? await loadWordPressPublicPage(document, { signal, auditOnly: true }).catch(() => null) : null;
  signal.throwIfAborted();
  return page?.metadata;
}

export async function inspectWordPressSeo(document: WordPressContentDocument, signal: AbortSignal) {
  return auditWordPressSeo(document, await readWordPressSeoPage(document, signal));
}
