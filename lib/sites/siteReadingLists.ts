import { staticSiteEscape as escape } from "./siteStaticRendererV1";

/** Give an authored example its own line. The source supplies the quotation marks and the words inside. */
export function renderSiteQuotedLead(value: string, prose: (text: string) => string): string {
  const source = value.trim();
  const closingMark = ({ "«": "»", "“": "”", "„": "“", "「": "」" } as Record<string, string>)[source.charAt(0)];
  const end = closingMark ? source.indexOf(closingMark, 1) : -1;
  if (end < 6 || end > 195) return prose(value);
  const example = source.slice(0, end + 1), following = source.slice(end + 1).trim();
  if (example.includes("\n") || !following) return prose(value);
  return `<p class="inrcy-quoted-example">${escape(example)}</p>` + prose(following);
}

/** Only explicit label separators in every item establish a term/description relationship. */
export function renderSiteReadingList(items: readonly string[], prose: (text: string) => string): string {
  if (items.length < 2) return "";
  const terms = items.map(text => /^([^\n:：!?！？]{2,64}?)(?:\s*:\s+|\s*：\s*|\s+[—–]\s+)(\S[\s\S]*)$/u.exec(text));
  if (terms.every(term => term !== null)) {
    return '<dl class="inrcy-reading-list" data-list-kind="glossary">' + terms.map(term =>
      '<div><dt>' + escape(term[1].trim()) + '</dt><dd>' + prose(term[2]) + '</dd></div>').join("") + '</dl>';
  }
  const compact = items.length <= 5 && items.every(text => !text.includes("\n") && Array.from(text).length <= 45);
  return '<ul class="inrcy-reading-list" data-list-kind="points"' + (compact ? ' data-compact' : '') + ' role="list">' + items.map(text =>
    '<li>' + (text.includes("\n") ? prose(text) : '<span>' + escape(text) + '</span>') + '</li>').join("") + '</ul>';
}

/** Native items hold new writing. Keep explicit bullet lists from pasted or historical body copy readable, too. */
export function renderSiteReadingBody(value: string, prose: (text: string) => string): string {
  const lines = value.split(/\r?\n/u);
  const bullet = /^[\t ]*(?:[-*•])[\t ]+(\S.*)$/u;
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!bullet.test(lines[i]) || !bullet.test(lines[i + 1] ?? "")) continue;
    const intro = lines.slice(start, i).join("\n").trim();
    if (intro) parts.push(prose(intro));
    const entries: string[] = [];
    while (i < lines.length) {
      const item = bullet.exec(lines[i]);
      if (!item) break;
      entries.push(item[1]);
      i++;
    }
    parts.push(renderSiteReadingList(entries, prose));
    start = i;
  }
  if (!parts.length) return prose(value);
  const end = lines.slice(start).join("\n").trim();
  if (end) parts.push(prose(end));
  return parts.join("");
}
