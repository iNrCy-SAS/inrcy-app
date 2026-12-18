export type BoosterContentLinkSelection = { start: number; end: number };

/** Social publications keep the URL visible instead of storing an HTML anchor. */
export function getBoosterContentLinkUrl(input: unknown): string {
  const value = String(input ?? "").trim();
  if (!/^https?:\/\//i.test(value) || /[\u0000-\u0020\u007f<>]/.test(value)) return "";
  try {
    const url = new URL(value);
    return url.hostname && (url.protocol === "http:" || url.protocol === "https:") ? value : "";
  } catch {
    return "";
  }
}

export function buildBoosterContentLinkInsertion(
  content: string,
  selection: BoosterContentLinkSelection,
  input: string,
) {
  const url = getBoosterContentLinkUrl(input);
  if (!url) return null;
  const start = Math.max(0, Math.min(content.length, selection.start));
  const end = Math.max(start, Math.min(content.length, selection.end));
  const selected = content.slice(start, end);
  const replaceSelection = !!selected && selected === selected.trim() && !!getBoosterContentLinkUrl(selected);
  // Keep a selected label such as “Visit my website”, then append its URL.
  const insertAt = replaceSelection ? start : end;
  const before = content.slice(0, insertAt);
  const after = content.slice(end);
  const prefix = before && !/\s$/.test(before) ? " " : "";
  const suffix = after && !/^[\s.,!?;:)\]}]/.test(after) ? " " : "";
  const replacement = prefix + url + suffix;
  return {
    content: before + replacement + after,
    cursor: insertAt + replacement.length,
    replacement,
    replaceSelection,
  };
}
