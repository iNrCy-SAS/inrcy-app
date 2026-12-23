import { escapeRichMailHtml, MAIL_FONT_SIZES, richMailFontStyle, safeRichMailHref } from "./mailRichText";

type Clipboard = Pick<DataTransfer, "getData">;
type Mode = "mail" | "site" | "inline" | "text";
const paragraph = /^(p|h[1-6]|blockquote|pre|ul|ol|table|hr)$/;
const line = /^(div|section|article|header|footer|li|tr|address|dt|dd)$/;
const ignored = /^(script|style|iframe|object|embed|noscript|template|title|textarea|select|button|input)$/;

function textMarkup(text: string) {
  return escapeRichMailHtml(text.replace(/\r\n?/g, "\n"))
    .replace(/\n/g, "<br>")
    .replace(/ {2,}/g, run => "&nbsp;".repeat(run.length - 1) + " ");
}

// Keep paragraph spacing independent of the source stylesheet and of mail clients'
// default margins. A list item can itself contain a paragraph and a nested list.
function renderChildren(parent: ParentNode, mode: Mode, depth = 0, preserveSpace = false): string {
  const list = parent instanceof HTMLElement && /^(ul|ol)$/.test(parent.localName);
  const ordered = parent instanceof HTMLOListElement;
  const reversed = ordered && parent.reversed;
  let number = ordered && parent.hasAttribute("start") ? parent.start
    : reversed ? parent.querySelectorAll(":scope > li").length : 1;
  let result = "";
  let gap = 0;
  let spaces = "";
  for (const child of parent.childNodes) {
    let markup = "";
    let before = 0;
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent || "";
      if (!preserveSpace && /^[ \r\n\t]+$/.test(text)) {
        // Defer whitespace between nodes: ignore source indentation between blocks
        // but retain real spaces and blank lines between inline runs.
        spaces += textMarkup(text);
        continue;
      }
      markup = textMarkup(preserveSpace ? text : text.replace(/^[ \t]*\n[ \t]*|[ \t]*\n[ \t]*$/g, ""));
    } else if (child instanceof HTMLElement) {
      const tag = child.localName;
      if (ignored.test(tag) || child.hidden || child.style.display === "none") continue;
      before = paragraph.test(tag) ? 2 : line.test(tag) ? 1 : 0;
      if (tag === "br") markup = "<br>";
      else if (tag === "hr") markup = "────────";
      else {
        const content = renderChildren(child, mode, depth + (list ? 1 : 0),
          preserveSpace || tag === "pre" || child.style.whiteSpace.startsWith("pre"));
        if (tag === "li") {
          if (child.hasAttribute("value")) number = (child as HTMLLIElement).value;
          const marker = ordered ? number + "." : "•";
          number += reversed ? -1 : 1;
          markup = "\u00a0\u00a0".repeat(depth) + marker + " " + content;
        } else {
          if (depth && (tag === "ul" || tag === "ol")) before = 1;
          markup = inlineMarkup(child, content, mode);
          if (/^(td|th)$/.test(tag) && child.previousElementSibling) markup = "\t" + markup;
        }
      }
    }
    if (!markup) continue;
    const emptyLine = before && markup === "<br>";
    const separation = emptyLine ? 1 : Math.max(before, gap);
    if (separation && result) {
      const breaks = result.endsWith("<br><br>") ? 2 : result.endsWith("<br>") ? 1 : 0;
      result += "<br>".repeat(Math.max(0, separation - breaks));
    } else if (!before && !gap) {
      if (result || !spaces.includes("<br>")) result += spaces;
    }
    result += markup;
    gap = before;
    spaces = "";
  }
  return result + (gap || spaces.includes("<br>") ? "" : spaces);
}

// Only rebuild supported formatting. Never copy attributes or source nodes into the editor.
function inlineMarkup(element: HTMLElement, content: string, mode: Mode): string {
  const tag = element.localName;
  const css = element.style;
  let html = content;
  if (!html) return "";
  if (mode !== "text") {
    if (/^(strong|b|h[1-6])$/.test(tag) || css.fontWeight === "bold" || Number(css.fontWeight) >= 600) html = "<strong>" + html + "</strong>";
    if (/^(em|i)$/.test(tag) || css.fontStyle === "italic") html = "<em>" + html + "</em>";
    if (tag === "u" || css.textDecorationLine.includes("underline")) html = "<u>" + html + "</u>";
    if (mode !== "inline") {
      const size = tag === "font" ? MAIL_FONT_SIZES[Number(element.getAttribute("size")) - 2] : "";
      const style = richMailFontStyle(css.fontFamily.split(",")[0] || element.getAttribute("face") || "", css.fontSize || size || "");
      if (style) html = '<span style="' + style + '">' + html + "</span>";
    }
  }
  if (tag === "a") {
    const href = safeRichMailHref(element.getAttribute("href") ?? "");
    if (!href) return html;
    if (mode === "mail") return '<a href="' + escapeRichMailHtml(href) + '" target="_blank" rel="noopener noreferrer">' + html + "</a>";
    const address = href.replace(/^mailto:/i, "");
    if (address !== element.textContent?.trim()) html += " (" + escapeRichMailHtml(address) + ")";
  }
  return html;
}

export function editorClipboardHtml(data: Clipboard, mode: Mode, multiline = true): string {
  const plain = data.getData("text/plain");
  const source = data.getData("text/html");
  let markup = "";
  if (source) {
    const template = document.createElement("template");
    template.innerHTML = source;
    for (const image of template.content.querySelectorAll<HTMLImageElement>("img[alt]")) {
      if (image.alt && plain.includes(image.alt)) image.replaceWith(document.createTextNode(image.alt));
    }
    if (!plain || template.content.querySelector("p,h1,h2,h3,h4,h5,h6,li,ol,ul,blockquote,table,a[href],strong,b,em,i,u,font,[style]")) {
      markup = renderChildren(template.content, mode);
      // Some apps only provide a rich fragment for part of the selection.
      // In that case don't drop the rest of the user's text.
      const visible = (template.content.textContent || "").replace(/\s/g, "");
      const original = plain.replace(/\s/g, "");
      if (visible && original.length > visible.length && original.includes(visible) &&
          !template.content.querySelector("li,a[href]")) markup = "";
    }
  }
  if (!markup.replace(/<[^>]+>/g, "").trim()) markup = textMarkup(plain);
  return multiline ? markup : markup.replace(/(?:<br>)+/g, " ");
}

export function editorClipboardText(data: Clipboard) {
  const template = document.createElement("template");
  template.innerHTML = editorClipboardHtml(data, "text").replaceAll("<br>", "\n");
  return template.content.textContent || "";
}

export function insertEditorHtml(editor: HTMLElement, markup: string) {
  const selection = window.getSelection();
  if (!markup || !selection?.rangeCount || !editor.isContentEditable) return;
  const range = selection.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer)) return;
  if (document.execCommand?.("insertHTML", false, markup)) return;
  const fragment = range.createContextualFragment(markup);
  const last = fragment.lastChild;
  if (!last) return;
  range.deleteContents();
  range.insertNode(fragment);
  range.setStartAfter(last);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}
