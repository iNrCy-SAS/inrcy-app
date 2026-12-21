import "server-only";
import { changeBlock, type BlockMap, type BlockProof } from "./wordpressBlocks";
import { wordPressBlockMap } from "./wordpressBlockMap";
import { gutenbergTextOnlyChange, gutenbergTextRanges, hasProtectedGutenbergBlock, type GutenbergTextRange } from "./wordpressGutenbergText";
import { readElementorProjection, serializeElementorItems, elementorChanges, type ElementorProjection } from "./wordpressElementor";
import { readDesignState, type WordPressDesignState } from "./wordpressDesign";
import { createHash } from "node:crypto";
import { WordPressConnectorError, withWordPressRestSession, type WordPressContentSummary, type WordPressCredentials, type WordPressInventoryCollection, type WordPressReadOptions, type WordPressRestSession } from "@/lib/sites/wordpress";
import { alignWordPressBlock, blockAlignmentFormat, renderedWordPressAlignmentMatches, type AlignmentRequest, type WordPressAlignment } from "./wordpressBlockAlignment";

export type WordPressContentKind = "pages" | "posts";
export type WordPressContentRef = { kind: WordPressContentKind; id: number };
export type WordPressContentField = "title" | "excerpt" | "content";
export type WordPressContentPatch = Partial<Record<WordPressContentField, string>>;
export type WordPressTextField = { raw: string | null; rendered: string; rawTruncated: boolean; renderedTruncated: boolean; editableRanges?: GutenbergTextRange[]; blockMap?: BlockMap };
export type RankMathFields = {revision:string; title:string; description:string; canUndo:boolean};
export function rankMathProjection(value:unknown):RankMathFields|undefined {
  const item=row(value);
  if (typeof item.revision!=="string" || !/^[a-f0-9]{64}$/u.test(item.revision) || typeof item.canUndo!=="boolean"
    || typeof item.title!=="string" || typeof item.description!=="string" || item.title.length>2000 || item.description.length>4000) return;
  return {revision:item.revision,title:item.title,description:item.description,canUndo:item.canUndo};
}
export type WordPressContentDocument = WordPressContentRef & {
  siteUrl: string;
  title: WordPressTextField;
  excerpt: WordPressTextField;
  content: WordPressTextField;
  slug: string;
  status: string;
  url: string | null;
  modifiedAt: string | null;
  siteCompanion?: string;
  revision: string;
  editor: { kind: "gutenberg" | "classic" | "elementor" | "unknown"; confidence: "confirmed" | "inferred" | "unknown"; evidence: string[] };
  elementor?: ElementorProjection;
  design?: WordPressDesignState;
  rankMath?: RankMathFields;
  nativeSeo?: RankMathFields & {titleSupported: boolean};
  seoAccess?: "update" | "permissions" | "ambiguous" | "storage" | "unsupported";
  editableFields: WordPressContentField[];
  permissions: { editContext: true; publish: boolean | null };
  metadata: {
    readable: boolean;
    keys: string[];
    writable: false;
    elementorDataAccessible: boolean;
    elementorDataRevision: string | null;
    seo: { source: "yoast-head" | "yoast-meta" | "rank-math-meta" | "inrcy-native" | "unavailable"; title: string | null; description: string | null; canonicalUrl: string | null; robotsIndex: "index" | "noindex" | null };
  };
  redacted: boolean;
};
export type WordPressContentErrorCode =
  | "WP_CONTENT_INVALID_INPUT" | "WP_CONTENT_NOT_FOUND" | "WP_CONTENT_INVALID_RESPONSE"
  | "WP_CONTENT_REVISION_CONFLICT" | "WP_CONTENT_FIELD_UNAVAILABLE" | "WP_CONTENT_EDITOR_UNSUPPORTED"
  | "WP_CONTENT_WRITE_GUARD_REJECTED"
  | "WP_CONTENT_MARKUP_CHANGE_REFUSED" | "WP_CONTENT_PUBLICATION_CONFIRMATION_REQUIRED"
  | "WP_CONTENT_WRITE_REJECTED" | "WP_CONTENT_WRITE_OUTCOME_UNKNOWN" | "WP_CONTENT_VERIFICATION_FAILED";
export class WordPressContentError extends Error {
  constructor(readonly code: WordPressContentErrorCode, readonly outcome: "not-sent" | "unknown" | "applied-unverified" = "not-sent", readonly remoteId: number | null = null) {
    super(code);
    this.name = "WordPressContentError";
  }
}
export type WordPressContentWriteResult = {
  before: WordPressContentDocument | null;
  document: WordPressContentDocument;
  changedFields: WordPressContentField[];
  concurrency: "checked-not-atomic";
  verified: true;
};
export type WordPressContentUpdate = WordPressContentRef & { expectedRevision: string; patch: WordPressContentPatch; allowPublishedUpdate?: boolean };
export type WordPressTestDraftInput = { kind: WordPressContentKind; title: string; content?: string; excerpt?: string };
export type AlignmentProof = { operation: WordPressAlignment; reverse: boolean };
export function wordPressAlignmentVerified(document: WordPressContentDocument, proof: AlignmentProof): boolean {
  return document.editor.kind === "gutenberg" && !document.content.renderedTruncated && !document.content.rawTruncated && document.content.raw !== null
    && renderedWordPressAlignmentMatches(document.content.raw, document.content.rendered, proof.operation);
}
export type WordPressContentWriteOptions = { signal?: AbortSignal; beforeWrite?: () => void | Promise<void>; alignment?: AlignmentProof; blockProof?: BlockProof };

const LIMITS: Record<WordPressContentField, number> = { title: 4 * 1024, excerpt: 32 * 1024, content: 256 * 1024 };
const FIELDS: WordPressContentField[] = ["title", "excerpt", "content"];
const READABLE_META_KEYS = new Set(["_elementor_data", "_elementor_edit_mode", "_elementor_version", "_yoast_wpseo_title", "_yoast_wpseo_metadesc", "_yoast_wpseo_canonical", "_yoast_wpseo_meta-robots-noindex", "rank_math_title", "rank_math_description", "rank_math_canonical_url", "rank_math_robots"]);
const TEST_PREFIX = "[iNrCy TEST] ";
type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function stable(value: unknown, depth = 0): unknown {
  if (depth >= 32 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(item => stable(item, depth + 1));
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable((value as Row)[key], depth + 1)]));
}

function validateRef(ref: WordPressContentRef) {
  if (!ref || !["pages", "posts"].includes(ref.kind) || !Number.isSafeInteger(ref.id) || ref.id < 1) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
}

function bounded(value: string, limit: number): { text: string; truncated: boolean } {
  const buffer = Buffer.from(value, "utf8");
  if (buffer.byteLength <= limit) return { text: value, truncated: false };
  return { text: buffer.subarray(0, limit).toString("utf8").replace(/\uFFFD$/u, ""), truncated: true };
}

function field(value: unknown, limit: number, session: WordPressRestSession): WordPressTextField {
  const source = row(value);
  const raw = typeof source.raw === "string" ? bounded(session.redact(source.raw), limit) : null;
  const rendered = bounded(typeof source.rendered === "string" ? session.redact(source.rendered) : "", limit);
  return { raw: raw?.text ?? null, rendered: rendered.text, rawTruncated: raw?.truncated ?? false, renderedTruncated: rendered.truncated };
}

function text(value: unknown, session: WordPressRestSession, limit = 1000): string | null {
  return typeof value === "string" ? session.redact(value).replace(/<[^>]*>/gu, "").replace(/[\p{C}]/gu, " ").trim().slice(0, limit) : null;
}

function safeUrl(value: unknown, session: WordPressRestSession): string | null {
  if (typeof value !== "string" || value.length > 2048 || session.containsSecret(value) || /[\\\u0000-\u0020\u007f]/u.test(value)) return null;
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}

function editorOf(source: Row, content: WordPressTextField): WordPressContentDocument["editor"] {
  const meta = row(source.meta);
  if (meta._elementor_edit_mode === "builder" || typeof meta._elementor_data === "string" && !!meta._elementor_data.trim()
    || Array.isArray(meta._elementor_data) && meta._elementor_data.length > 0) return { kind: "elementor", confidence: "confirmed", evidence: ["elementor-post-meta"] };
  if (/\bdata-elementor-(?:id|type)\s*=/iu.test(content.rendered) || /\bclass\s*=\s*["'][^"']*\belementor(?:-|\s)/iu.test(content.rendered)) return { kind: "elementor", confidence: "inferred", evidence: ["elementor-rendered-markup"] };
  if (content.raw === null || content.rawTruncated) return { kind: "unknown", confidence: "unknown", evidence: ["raw-content-unavailable"] };
  if (/<!--\s*wp:[a-z0-9_/-]+(?:\s|\/|-->)/iu.test(content.raw)) return { kind: "gutenberg", confidence: "confirmed", evidence: ["wordpress-block-delimiters"] };
  if (/\[(?:\/?(?:vc_|et_pb_|fusion_|elementor)[^\]]*)\]/iu.test(content.raw)) return { kind: "unknown", confidence: "unknown", evidence: ["unsupported-builder-shortcode"] };
  return { kind: "classic", confidence: "inferred", evidence: ["raw-content-without-block-delimiters"] };
}

function seoMetadata(source: Row, session: WordPressRestSession): WordPressContentDocument["metadata"]["seo"] {
  const head = row(source.yoast_head_json);
  if (source.yoast_head_json && typeof source.yoast_head_json === "object" && !Array.isArray(source.yoast_head_json)) {
    const index = row(head.robots).index;
    return { source: "yoast-head", title: text(head.title, session), description: text(head.description, session), canonicalUrl: safeUrl(head.canonical, session), robotsIndex: index === "index" || index === "noindex" ? index : null };
  }
  const meta = row(source.meta);
  const plugin = Object.hasOwn(meta, "_yoast_wpseo_title") || Object.hasOwn(meta, "_yoast_wpseo_metadesc") ? "yoast-meta"
    : Object.hasOwn(meta, "rank_math_title") || Object.hasOwn(meta, "rank_math_description") ? "rank-math-meta" : "unavailable";
  const title = text(meta[plugin === "yoast-meta" ? "_yoast_wpseo_title" : "rank_math_title"], session);
  const description = text(meta[plugin === "yoast-meta" ? "_yoast_wpseo_metadesc" : "rank_math_description"], session);
  // Plugin replacement variables are templates, not proof of the final HTML head.
  return { source: plugin, title: title && /%[^%]+%/u.test(title) ? null : title, description: description && /%[^%]+%/u.test(description) ? null : description, canonicalUrl: null, robotsIndex: null };
}

function documentOf(source: Row, ref: WordPressContentRef, session: WordPressRestSession): WordPressContentDocument {
  if (source.id !== ref.id || source.type !== undefined && source.type !== (ref.kind === "pages" ? "page" : "post") || typeof source.status !== "string") throw new WordPressContentError("WP_CONTENT_INVALID_RESPONSE");
  const title = field(source.title, LIMITS.title, session);
  const excerpt = field(source.excerpt, LIMITS.excerpt, session);
  const content = field(source.content, LIMITS.content, session);
  const bridge = source.inrcy_elementor != null;
  const elementor = bridge && !session.containsSecret(JSON.stringify(source.inrcy_elementor)) ? readElementorProjection(source.inrcy_elementor) : undefined;
  const design = readDesignState(source.inrcy_design);
  const rankMath = source.inrcy_rank_math && !session.containsSecret(JSON.stringify(source.inrcy_rank_math))
    ? rankMathProjection(source.inrcy_rank_math) : undefined;
  const metadata = seoMetadata(source, session);
  const nativeFields = !rankMath && metadata.source === "unavailable" && source.status === "publish"
    && (source.inrcy_rank_math == null || row(source.inrcy_rank_math).unavailable === "inactive")
    && source.inrcy_native_seo && !session.containsSecret(JSON.stringify(source.inrcy_native_seo))
    ? rankMathProjection(source.inrcy_native_seo) : undefined;
  const nativeSeo = nativeFields ? {...nativeFields, titleSupported:row(source.inrcy_native_seo).titleSupported === true} : undefined;
  const seo = rankMath ?? nativeSeo;
  const reason = row(source.inrcy_rank_math).unavailable;
  const seoAccess = reason === "permissions" || reason === "ambiguous" || reason === "storage" || reason === "unsupported"
    ? reason : !Object.hasOwn(source,"inrcy_native_seo") && source.inrcy_rank_math === null && (bridge || design) ? "update" : undefined;
  const editor = bridge ? {kind:"elementor" as const,confidence:"confirmed" as const,evidence:["inrcy-elementor"]} : editorOf(source, content);
  if (bridge) {
    content.raw = elementor ? serializeElementorItems(elementor.items) : null;
    content.rawTruncated = false;
  }
  const meta = row(source.meta);
  const rawSource = JSON.stringify([source.title, source.excerpt, source.content, source.meta, source.yoast_head_json, source.inrcy_elementor]);
  const redacted = session.containsSecret(rawSource);
  const editableFields = FIELDS.filter(key => {
    if (key === "content" && bridge) return !!elementor?.items.length && !redacted && source.status !== "trash";
    const sourceField = row(source[key]);
    const parsed = { title, excerpt, content }[key];
    if (parsed.raw === null || parsed.rawTruncated || typeof sourceField.raw !== "string" || session.containsSecret(sourceField.raw)
      || source.status === "trash" || key === "content" && !["gutenberg", "classic"].includes(editor.kind)) return false;
    const gutenberg = key === "content" && editor.kind === "gutenberg";
    if (!gutenberg || !hasProtectedGutenbergBlock(sourceField.raw)) {
      try { assertStaticMarkup(sourceField.raw); return true; }
      catch { if (!gutenberg) return false; }
    }
    // Some Gutenberg pages combine ordinary editorial blocks with custom HTML,
    // decorative SVG, a form or a shortcode. Never expose their internals as
    // editable text. Avoid resubmitting markup that WP KSES would strip.
    if (parsed.raw !== sourceField.raw || redacted
      || (ref.kind === "pages" ? session.capabilities.editPages : session.capabilities.editPosts) !== true
      || source.status !== "draft" && (ref.kind === "pages" ? session.capabilities.publishPages : session.capabilities.publishPosts) !== true
      || session.capabilities.unfilteredHtml !== true && requiresUnfilteredHtml(sourceField.raw)) return false;
    content.editableRanges = gutenbergTextRanges(sourceField.raw);
    const map = wordPressBlockMap(sourceField.raw, content.editableRanges);
    if (!content.editableRanges.length && !map.media.length) return false;
    content.blockMap = map;
    return true;
  });
  if (editableFields.includes("content") && content.raw !== null && (editor.kind === "gutenberg" || editor.kind === "classic")) {
    content.blockMap ??= wordPressBlockMap(content.raw, content.editableRanges);
  }
  const date = typeof source.modified_gmt === "string" ? source.modified_gmt : "";
  const timestamp = Date.parse(/(?:Z|[+-]\d\d:\d\d)$/u.test(date) ? date : `${date}Z`);
  const elementorDataAccessible = Object.hasOwn(meta, "_elementor_data") && (typeof meta._elementor_data === "string" || Array.isArray(meta._elementor_data));
  return {
    kind: ref.kind, id: ref.id, siteUrl: session.siteUrl, title, excerpt, content,
    slug: text(source.slug, session, 200) ?? "", status: text(source.status, session, 32) ?? "", url: safeUrl(source.link, session),
    modifiedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
    revision: hash(stable([ref.kind, ref.id, source.status, source.slug, source.modified_gmt, ...FIELDS.map(key => { const part = row(source[key]); return typeof part.raw === "string" ? { raw: part.raw } : part; }), source.meta, ...(bridge ? [elementor ?? null] : [])])),
    ...(elementor ? {elementor} : {}), ...(design ? {design} : {}), ...(rankMath ? {rankMath} : {}),
    ...(nativeSeo ? {nativeSeo} : {}),
    ...(typeof source.inrcy_site==="string" && /^1\.[1-9]\d?\.\d{1,3}$/u.test(source.inrcy_site) ? {siteCompanion:source.inrcy_site}:{}),
    ...(!seo && seoAccess ? {seoAccess} : {}),
    editor, editableFields, permissions: { editContext: true, publish: ref.kind === "pages" ? session.capabilities.publishPages : session.capabilities.publishPosts },
    metadata: { readable: !!source.meta && typeof source.meta === "object" && !Array.isArray(source.meta),
      keys: Object.keys(meta).filter(key => READABLE_META_KEYS.has(key)).sort(), writable: false,
      elementorDataAccessible, elementorDataRevision: elementorDataAccessible ? hash(stable(meta._elementor_data)) : null,
      seo: seo ? { ...metadata, source:rankMath ? "rank-math-meta" : "inrcy-native", title:seo.title||null, description:seo.description||null } : metadata }, redacted,
  };
}

async function readInSession(session: WordPressRestSession, ref: WordPressContentRef): Promise<WordPressContentDocument> {
  validateRef(ref);
  const response = await session.get(`wp/v2/${ref.kind}/${ref.id}`, { context: "edit", _fields: "id,type,title,excerpt,content,status,slug,link,modified_gmt,meta,yoast_head_json,inrcy_elementor,inrcy_design,inrcy_rank_math,inrcy_native_seo,inrcy_site" });
  if (response.status === 401) throw new WordPressConnectorError("WP_AUTH_FAILED");
  if (response.status === 403) throw new WordPressConnectorError("WP_PERMISSION_DENIED");
  if (response.status === 404) throw new WordPressContentError("WP_CONTENT_NOT_FOUND");
  if (response.status !== 200) throw new WordPressContentError("WP_CONTENT_INVALID_RESPONSE");
  return documentOf(row(response.data), ref, session);
}

// List audits share one freshly authenticated session for a bounded set of reads.
export { readInSession as readWordPressContentInSession };

/** Raw/rendered are untrusted content, never safe to inject into a live DOM. */
export async function readWordPressContent(credentials: WordPressCredentials, ref: WordPressContentRef, options: WordPressReadOptions = {}): Promise<WordPressContentDocument> {
  validateRef(ref);
  return withWordPressRestSession(credentials, options, session => readInSession(session, ref));
}

/** A separate operation from editing. Never pass user fields to this POST. */
export async function publishWordPressPage(credentials: WordPressCredentials, input: { id: number; expectedRevision: string; confirmPublish: true }, options: WordPressContentWriteOptions = {}) {
  const ref = { kind: "pages" as const, id: input.id };
  validateRef(ref);
  if (input.confirmPublish !== true) throw new WordPressContentError("WP_CONTENT_PUBLICATION_CONFIRMATION_REQUIRED");
  if (!/^[a-f0-9]{64}$/u.test(input.expectedRevision)) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  return withWordPressRestSession(credentials, options, async session => {
    if (session.capabilities.editPages !== true || session.capabilities.publishPages !== true) throw new WordPressConnectorError("WP_PERMISSION_DENIED");
    const before = await readInSession(session, ref);
    if (before.status !== "draft" || before.revision !== input.expectedRevision) throw new WordPressContentError("WP_CONTENT_REVISION_CONFLICT");
    if (before.redacted || !before.title.raw?.trim() || !before.content.raw?.trim() || FIELDS.some(k => before[k].rawTruncated || before[k].raw === null)) {
      throw new WordPressContentError("WP_CONTENT_FIELD_UNAVAILABLE");
    }
    return writeAndVerify(session, `wp/v2/pages/${ref.id}`, { status: "publish" }, ref, before, {}, options, "publish");
  });
}

/** Native WordPress trash is reversible in wp-admin and refuses force deletion,
 * including when the remote installation has disabled its trash. The revision
 * check cannot be made atomic with third-party WordPress writers. */
export async function trashWordPressContent(credentials: WordPressCredentials, input: WordPressContentRef & { expectedRevision: string }, options: WordPressContentWriteOptions = {}) {
  validateRef(input);
  if (!/^[a-f0-9]{64}$/u.test(input.expectedRevision)) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  return withWordPressRestSession(credentials, options, async session => {
    const before = await readInSession(session, input);
    if (before.status === "trash" || before.revision !== input.expectedRevision) throw new WordPressContentError("WP_CONTENT_REVISION_CONFLICT");
    if ((input.kind === "pages" ? session.capabilities.deletePages : session.capabilities.deletePosts) !== true) throw new WordPressConnectorError("WP_PERMISSION_DENIED");
    if (options.beforeWrite) {
      try { await options.beforeWrite(); }
      catch { throw new WordPressContentError("WP_CONTENT_WRITE_GUARD_REJECTED"); }
    }
    options.signal?.throwIfAborted();
    let response;
    try { response = await session.trash(`wp/v2/${input.kind}/${input.id}`); }
    catch { throw new WordPressContentError("WP_CONTENT_WRITE_OUTCOME_UNKNOWN", "unknown", input.id); }
    if (response.status === 401) throw new WordPressConnectorError("WP_AUTH_FAILED");
    if (response.status === 403) throw new WordPressConnectorError("WP_PERMISSION_DENIED");
    // WP 501/rest_trash_not_supported must never trigger a forced fallback.
    if (response.status < 200 || response.status >= 300) throw new WordPressContentError("WP_CONTENT_WRITE_REJECTED");
    const value = row(response.data);
    if (value.id !== input.id || value.status !== "trash" || value.deleted === true) throw new WordPressContentError("WP_CONTENT_VERIFICATION_FAILED", "applied-unverified", input.id);
    let document: WordPressContentDocument;
    try { document = await readInSession(session, input); }
    catch { throw new WordPressContentError("WP_CONTENT_VERIFICATION_FAILED", "applied-unverified", input.id); }
    if (document.status !== "trash") throw new WordPressContentError("WP_CONTENT_VERIFICATION_FAILED", "applied-unverified", input.id);
    return { id: input.id, kind: input.kind, status: "trash" as const, previousStatus: before.status, verified: true as const, concurrency: "checked-not-atomic" as const };
  });
}

async function alignmentFormat(session: WordPressRestSession, block: AlignmentRequest["block"]) {
  const result = await session.get("wp/v2/block-types/core/" + block, { context: "view", _fields: "name,attributes,supports" });
  return result.status === 200 ? blockAlignmentFormat(result.data, block) : null;
}
export async function readWordPressAlignmentFormat(credentials: WordPressCredentials, block: AlignmentRequest["block"], signal?: AbortSignal) {
  return withWordPressRestSession(credentials, { signal }, session => alignmentFormat(session, block));
}

function markupTokens(value: string): string[] {
  const tokens: string[] = [];
  // Plugin shortcode names have no safe alphabetic allowlist. Protect every
  // bracket expression, including multiline/nested syntax and escape brackets.
  const starts = /<!--[\s\S]*?-->|<\/?[a-z][a-z0-9:-]*(?:[^>"']|"[^"]*"|'[^']*')*>|\[|https?:\/\/[^\s<>]+/giu;
  let match: RegExpExecArray | null;
  while ((match = starts.exec(value)) !== null) {
    if (match[0] !== "[") { tokens.push(match[0]); continue; }
    let depth = 1, end = match.index + 1;
    for (; end < value.length && depth > 0; end++) {
      if (value[end] === "[") depth++;
      else if (value[end] === "]") depth--;
    }
    if (depth !== 0) throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
    // An adjacent extra closing bracket is meaningful to WordPress escaping.
    while (value[end] === "]") end++;
    tokens.push(value.slice(match.index, end));
    starts.lastIndex = end;
  }
  return tokens;
}

function requiresUnfilteredHtml(value: string) {
  return /<\s*(?:script|style|iframe|object|embed|svg|math|form|input|button|textarea|select|link|base|meta)\b/iu.test(value)
    || /\s(?:on[a-z]+|srcdoc)\s*=/iu.test(value) || /(?:href|src)\s*=\s*["']?\s*(?:javascript|vbscript|data)\s*:/iu.test(value);
}

function assertStaticMarkup(value: string) {
  if (requiresUnfilteredHtml(value) || /<!--\s*wp:(?:html|shortcode|embed|block|template-part|query)\b/iu.test(value)) throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
  for (const match of value.matchAll(/\b(?:href|src|xlink:href|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/giu)) {
    const raw = match[1] ?? match[2] ?? match[3] ?? "";
    const decoded = raw.replace(/&#(x[0-9a-f]{1,6}|\d{1,7});?/giu, (_whole, number: string) => {
      const code = number.toLowerCase().startsWith("x") ? Number.parseInt(number.slice(1), 16) : Number(number);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }).replace(/&colon;/giu, ":").replace(/&(?:tab|newline);/giu, "").replace(/[\s\p{C}]/gu, "");
    if (/^(?:javascript|vbscript|data):/iu.test(decoded)) throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
  }
}

/** Existing HTML tags/attributes, all comments, bracket expressions and literal HTTP(S) URLs stay byte-identical.
 * This supports text corrections while preserving Gutenberg serialization.
 * A server-produced alignment proof permits only the byte-exact result of one native operation. */
export function validateWordPressContentPatch(document: WordPressContentDocument, input: WordPressContentPatch, alignment?: AlignmentProof, blockProof?: BlockProof): WordPressContentPatch {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  const keys = Object.keys(input);
  if (!keys.length || keys.some(key => !FIELDS.includes(key as WordPressContentField))) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  if (blockProof && (alignment || !["classic","gutenberg"].includes(document.editor.kind) || keys.length !== 1 || keys[0] !== "content"))
    throw new WordPressContentError("WP_CONTENT_EDITOR_UNSUPPORTED");
  if (alignment && (document.editor.kind !== "gutenberg" || keys.length !== 1 || keys[0] !== "content")) throw new WordPressContentError("WP_CONTENT_EDITOR_UNSUPPORTED");
  const patch: WordPressContentPatch = {};
  for (const key of keys as WordPressContentField[]) {
    const value = input[key];
    if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > LIMITS[key] || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
    if (key === "content" && document.editor.kind === "elementor" && document.elementor) {
      if (!document.editableFields.includes(key) || keys.length !== 1 || document.content.raw !== serializeElementorItems(document.elementor.items)
        || !elementorChanges(document.elementor.items, value)) throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
      patch.content = value;
      continue;
    }
    if (key === "content" && value.includes("data-inrcy-elementor=")) throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
    if (key === "content" && !["classic", "gutenberg"].includes(document.editor.kind)) throw new WordPressContentError("WP_CONTENT_EDITOR_UNSUPPORTED");
    if (!document.editableFields.includes(key) || document[key].raw === null) throw new WordPressContentError("WP_CONTENT_FIELD_UNAVAILABLE");
    if (key === "content" && blockProof) {
      // Only a server-stored inverse may reconstruct the pre-edit source on restore.
      const current = document.content.raw!;
      const base = blockProof.reverse ? value : current;
      let expected: string;
      try { expected = changeBlock(base, wordPressBlockMap(base), document.editor.kind === "gutenberg", blockProof.operation); }
      catch { throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED"); }
      if (expected !== (blockProof.reverse ? current : value)) throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
      if (blockProof.operation.kind === "remove" && document.content.editableRanges
        && !gutenbergTextRanges(value).length && !wordPressBlockMap(value).media.length)
        throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
      patch.content = value;
      continue;
    }
    if (key === "content" && document.content.editableRanges) {
      if (document.editor.kind !== "gutenberg" || alignment || !gutenbergTextOnlyChange(document.content.raw!, value))
        throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
      patch.content = value;
      continue;
    }
    assertStaticMarkup(value);
    if (alignment) {
      const current = document[key].raw!;
      let derived: string;
      try { derived = alignWordPressBlock(alignment.reverse ? value : current, alignment.operation); }
      catch { throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED"); }
      if (derived !== (alignment.reverse ? current : value)) throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
      patch[key] = value;
      continue;
    }
    const before = markupTokens(document[key].raw!);
    const after = markupTokens(value);
    if (before.length !== after.length || before.some((token, index) => token !== after[index])) throw new WordPressContentError("WP_CONTENT_MARKUP_CHANGE_REFUSED");
    patch[key] = value;
  }
  return patch;
}

async function writeAndVerify(session: WordPressRestSession, path: string, json: Record<string, unknown>, ref: WordPressContentRef, before: WordPressContentDocument | null, patch: WordPressContentPatch, options: WordPressContentWriteOptions, action: "save" | "publish" = "save"): Promise<WordPressContentWriteResult> {
  if (Buffer.byteLength(JSON.stringify(json), "utf8") > 512 * 1024) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  // The trusted application guard runs after every remote preflight read.
  // Its failures happen before POST and must never acquire an unknown outcome.
  if (options.beforeWrite) {
    try { await options.beforeWrite(); }
    catch { throw new WordPressContentError("WP_CONTENT_WRITE_GUARD_REJECTED", "not-sent", ref.id || null); }
  }
  options.signal?.throwIfAborted();
  const widgetWrite = !!before?.elementor && patch.content !== undefined;
  let response;
  try { response = await session.post(path, json, widgetWrite ? undefined : { context: "edit", _fields: "id" }); }
  catch { throw new WordPressContentError("WP_CONTENT_WRITE_OUTCOME_UNKNOWN", "unknown", ref.id || null); }
  if (response.status < 200 || response.status >= 300) {
    if (response.status === 401) throw new WordPressConnectorError("WP_AUTH_FAILED");
    if (response.status === 403) throw new WordPressConnectorError("WP_PERMISSION_DENIED");
    if (widgetWrite && response.status === 409) throw new WordPressContentError("WP_CONTENT_REVISION_CONFLICT");
    // A REST/plugin error can happen after wp_update_post has persisted data.
    // Only local preflight errors are called not-sent. Never retry this POST.
    throw new WordPressContentError(response.status >= 500 ? "WP_CONTENT_WRITE_OUTCOME_UNKNOWN" : "WP_CONTENT_WRITE_REJECTED", "unknown", ref.id || null);
  }
  const id = row(response.data).id;
  if (widgetWrite && row(response.data).ok !== true || !Number.isSafeInteger(id) || Number(id) <= 0 || before && id !== ref.id) throw new WordPressContentError("WP_CONTENT_WRITE_OUTCOME_UNKNOWN", "unknown", ref.id || null);
  const target: WordPressContentRef = { kind: ref.kind, id: Number(id) };
  let document: WordPressContentDocument;
  try { document = await readInSession(session, target); }
  catch { throw new WordPressContentError("WP_CONTENT_VERIFICATION_FAILED", "applied-unverified", target.id); }
  const expectedStatus = action === "publish" ? "publish" : before?.status ?? "draft";
  // WordPress may allocate a slug for the first time on publication.
  if (document.status !== expectedStatus || before && document.slug !== before.slug && !(action === "publish" && !before.slug)
    || FIELDS.some(key => { if (patch[key] === undefined && before?.[key].rawTruncated) return false; const expected = patch[key] ?? before?.[key].raw; return expected !== undefined && expected !== null && (document[key].rawTruncated || document[key].raw !== expected); })
    || options.alignment && !wordPressAlignmentVerified(document, options.alignment)
    || widgetWrite && (!document.elementor || document.elementor.revision === before?.elementor?.revision)
    || !widgetWrite && before?.metadata.elementorDataAccessible && before.metadata.elementorDataRevision !== document.metadata.elementorDataRevision) {
    throw new WordPressContentError("WP_CONTENT_VERIFICATION_FAILED", "applied-unverified", target.id);
  }
  return { before, document, changedFields: Object.keys(patch) as WordPressContentField[], concurrency: "checked-not-atomic", verified: true };
}

/** This comparison is deliberately NOT advertised as an atomic remote CAS.
 * Another WP writer can race between the fresh GET and POST. No automatic retry. */
export async function updateWordPressContent(credentials: WordPressCredentials, input: WordPressContentUpdate, options: WordPressContentWriteOptions = {}): Promise<WordPressContentWriteResult> {
  validateRef(input);
  if (typeof input.expectedRevision !== "string" || !/^[a-f0-9]{64}$/u.test(input.expectedRevision) || input.allowPublishedUpdate !== undefined && typeof input.allowPublishedUpdate !== "boolean") throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  return withWordPressRestSession(credentials, options, async session => {
    const before = await readInSession(session, input);
    if (before.revision !== input.expectedRevision) throw new WordPressContentError("WP_CONTENT_REVISION_CONFLICT");
    if (before.status !== "draft" && input.allowPublishedUpdate !== true) throw new WordPressContentError("WP_CONTENT_PUBLICATION_CONFIRMATION_REQUIRED");
    if (!["draft", "pending", "publish", "private", "future"].includes(before.status)) throw new WordPressContentError("WP_CONTENT_FIELD_UNAVAILABLE");
    const patch = validateWordPressContentPatch(before, input.patch, options.alignment, options.blockProof);
    if (options.alignment && !options.alignment.reverse &&
      await alignmentFormat(session, options.alignment.operation.block) !== options.alignment.operation.format) throw new WordPressContentError("WP_CONTENT_EDITOR_UNSUPPORTED");
    if (Object.values(patch).some(value => session.containsSecret(value))) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
    if (Object.entries(patch).every(([key, value]) => before[key as WordPressContentField].raw === value)) return { before, document: before, changedFields: [], concurrency: "checked-not-atomic", verified: true };
    if (before.elementor && patch.content !== undefined) {
      const changes = elementorChanges(before.elementor.items, patch.content);
      if (!changes?.length || changes.some(item => session.containsSecret(item.text))) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
      return writeAndVerify(session, `inrcy-elementor/v1/${input.kind}/${input.id}`, {revision:before.elementor.revision,changes}, input, before, patch, options);
    }
    return writeAndVerify(session, `wp/v2/${input.kind}/${input.id}`, patch, input, before, patch, options);
  });
}

export type WordPressPageDraft = { title: string; excerpt: string; content: string };

/** The browser and the model supply plain copy only. Emit native, editable
 * Gutenberg blocks, with no arbitrary markup, shortcodes or extra H1. */
export function wordPressPagePatch(draft: WordPressPageDraft): WordPressPageDraft {
  if (!draft || Object.keys(draft).some(key => !FIELDS.includes(key as WordPressContentField))
    || FIELDS.some(key => typeof draft[key] !== "string" || /[<>\[\]\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cs}]/u.test(draft[key]))
    || !draft.title.trim() || draft.title.length > 180 || /[\r\n]/u.test(draft.title) || draft.excerpt.length > 500
    || !draft.content.trim() || draft.content.length > 20000) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  const blocks: string[] = [], lines: string[] = [];
  function flush() {
    if (lines.length) blocks.push("<!-- wp:paragraph -->\n<p>" + lines.join("<br>") + "</p>\n<!-- /wp:paragraph -->");
    lines.length = 0;
  }
  for (const raw of draft.content.split(/\r\n?|\n/u)) {
    const line = raw.trim().replaceAll("&", "&amp;");
    const heading = /^##\s+(.+)$/u.exec(line);
    if (!line || heading) flush();
    if (heading) blocks.push('<!-- wp:heading -->\n<h2 class="wp-block-heading">' + heading[1] + "</h2>\n<!-- /wp:heading -->");
    else if (line) lines.push(line);
  }
  flush();
  const content = blocks.join("\n\n");
  if (Buffer.byteLength(content) > LIMITS.content) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  return { title: draft.title.trim().replaceAll("&", "&amp;"), excerpt: draft.excerpt.trim().replaceAll("&", "&amp;"), content };
}

export async function createWordPressPageDraft(credentials: WordPressCredentials, draft: WordPressPageDraft, options: WordPressContentWriteOptions) {
  const patch = wordPressPagePatch(draft);
  return withWordPressRestSession(credentials, options, async session => {
    if (session.capabilities.editPages !== true) throw new WordPressConnectorError("WP_PERMISSION_DENIED");
    if (Object.values(patch).some(value => session.containsSecret(value))) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
    return writeAndVerify(session, "wp/v2/pages", { ...patch, status: "draft" }, { kind: "pages", id: 0 }, null, patch, options);
  });
}

/** Dedicated, visibly named TEST draft only. No status/meta/slug can be passed. */
export async function createWordPressTestDraft(credentials: WordPressCredentials, input: WordPressTestDraftInput, options: WordPressContentWriteOptions = {}): Promise<WordPressContentWriteResult> {
  if (!input || !["pages", "posts"].includes(input.kind) || typeof input.title !== "string" || !input.title.trim() || /[<>]/u.test(input.title)
    || Object.keys(input).some(key => !["kind", "title", "content", "excerpt"].includes(key))) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  const patch: WordPressContentPatch = { title: TEST_PREFIX + input.title.trim().replace(/^\[iNrCy TEST\]\s*/u, ""), ...(input.content === undefined ? {} : { content: input.content }), ...(input.excerpt === undefined ? {} : { excerpt: input.excerpt }) };
  for (const key of Object.keys(patch) as WordPressContentField[]) {
    const value = patch[key];
    if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > LIMITS[key] || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
    assertStaticMarkup(value);
  }
  return withWordPressRestSession(credentials, options, async session => {
    if (Object.values(patch).some(value => session.containsSecret(value))) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
    return writeAndVerify(session, `wp/v2/${input.kind}`, { ...patch, status: "draft" }, { kind: input.kind, id: 0 }, null, patch, options);
  });
}

/** One explicitly requested collection; search/pagination never fetch other types. */
export async function listWordPressContent(credentials: WordPressCredentials, input: { kind: WordPressContentKind; page?: number; perPage?: number; search?: string }, options: WordPressReadOptions = {}): Promise<WordPressInventoryCollection<WordPressContentSummary>> {
  const page = input?.page ?? 1;
  const perPage = input?.perPage ?? 10;
  if (!input || !["pages", "posts"].includes(input.kind) || !Number.isInteger(page) || page < 1 || page > 100
    || !Number.isInteger(perPage) || perPage < 1 || perPage > 10 || input.search !== undefined && (typeof input.search !== "string" || input.search.length > 100 || /[\p{C}]/u.test(input.search))) throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  return withWordPressRestSession(credentials, options, async session => {
    const response = await session.get(`wp/v2/${input.kind}`, { context: "edit", page: String(page), per_page: String(perPage), status: "any", _fields: "id,type,title,slug,status,link,modified_gmt", ...(input.search?.trim() ? { search: input.search.trim() } : {}) });
    if (response.status === 401) throw new WordPressConnectorError("WP_AUTH_FAILED");
    if (response.status === 403) throw new WordPressConnectorError("WP_PERMISSION_DENIED");
    if (response.status !== 200 || !Array.isArray(response.data)) throw new WordPressContentError("WP_CONTENT_INVALID_RESPONSE");
    const items = response.data.slice(0, perPage).map(value => {
      const source = row(value);
      if (!Number.isSafeInteger(source.id) || Number(source.id) < 1) throw new WordPressContentError("WP_CONTENT_INVALID_RESPONSE");
      const date = typeof source.modified_gmt === "string" ? source.modified_gmt : "";
      const timestamp = Date.parse(/(?:Z|[+-]\d\d:\d\d)$/u.test(date) ? date : `${date}Z`);
      return { id: Number(source.id), title: text(row(source.title).rendered, session, 300) ?? "", slug: text(source.slug, session, 200) ?? "", status: text(source.status, session, 32) ?? "", url: safeUrl(source.link, session), modifiedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null };
    });
    const total = response.headers.has("x-wp-total") ? Number(response.headers.get("x-wp-total")) : null;
    const totalPages = response.headers.has("x-wp-totalpages") ? Number(response.headers.get("x-wp-totalpages")) : null;
    const validTotal = total !== null && Number.isSafeInteger(total) && total >= 0 && (!items.length || total >= (page - 1) * perPage + items.length) ? total : null;
    const validPages = totalPages !== null && Number.isSafeInteger(totalPages) && totalPages >= 0 && (!items.length || totalPages >= page) ? totalPages : null;
    const more = validPages === null ? items.length >= perPage : page < validPages;
    return { access: "available", items, page, perPage, total: validTotal, totalPages: validPages, nextPage: more && page < 100 ? page + 1 : null, limited: more || response.data.length > perPage };
  });
}
