import { escapeRichMailHtml, richMailHtmlToText } from "./mailRichText";

type Field = HTMLInputElement | HTMLTextAreaElement;
const marker = /^(?:[•–✓☐-]|\d+\.)(?: |\u00a0)/;
const prefix = (symbol: string, index: number) => (symbol === "1." ? String(index + 1) + "." : symbol) + " ";

export function insertFieldText(
  field: Field, text: string,
  start = field.selectionStart ?? field.value.length, end = field.selectionEnd ?? start,
) {
  if (field.readOnly || field.disabled || document.activeElement !== field) return;
  if (field.maxLength >= 0 && field.value.length - (end - start) + text.length > field.maxLength) return;
  if (field.selectionStart !== start || field.selectionEnd !== end) field.setSelectionRange(start, end);
  if (document.execCommand?.("insertText", false, text)) return;
  field.setRangeText(text, start, end, "end");
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
}

function applyToField(field: Field, symbol: string, list: boolean) {
  if (field.readOnly || field.disabled) return;
  field.focus({ preventScroll: true });
  if (!list) return insertFieldText(field, symbol);
  const { value, selectionStart, selectionEnd } = field;
  const start = selectionStart ?? value.length;
  const end = selectionEnd ?? start;
  const from = value.slice(0, start).lastIndexOf("\n") + 1;
  const newline = value.indexOf("\n", Math.max(start, end - 1));
  const to = newline < 0 ? value.length : newline;
  let index = 0;
  const replacement = value.slice(from, to).split("\n").map(line =>
    !line.trim() && end !== start ? line : prefix(symbol, index++) + line.replace(marker, "")
  ).join("\n");
  insertFieldText(field, replacement, from, to);
}

const isBlock = (node: Node | undefined) => node instanceof HTMLElement && /^(p|div|li)$/.test(node.localName);

function touchesLine(row: Range, selection: Range) {
  const start = row.comparePoint(selection.startContainer, selection.startOffset);
  if (selection.collapsed) return start === 0;
  const end = row.comparePoint(selection.endContainer, selection.endOffset);
  if (start > 0 || end < 0 || !row.toString().trim()) return false;
  // A selection ending at the start of the next row includes no text on it.
  const covered = row.cloneRange();
  if (!start) covered.setStart(selection.startContainer, selection.startOffset);
  if (!end) covered.setEnd(selection.endContainer, selection.endOffset);
  return covered.toString().length > 0;
}

// Keep real DOM boundaries so a list command doesn't turn a formatted selection
// (including links) into plain text. A visual wrap is not a new list item.
function selectedLines(editor: HTMLElement, selection: Range) {
  if (selection.collapsed) {
    // At a block boundary a caret can belong to the parent rather than the text.
    const { startContainer: parent, startOffset: offset } = selection;
    const next = parent.childNodes[offset];
    const prev = parent.childNodes[offset - 1];
    if (isBlock(next)) selection.setStart(next, 0);
    else if (isBlock(prev)) selection.setStart(prev, prev.childNodes.length);
    selection.collapse(true);
  }
  const lines: Range[] = [];
  let row = document.createRange();
  row.selectNodeContents(editor);
  row.collapse(true);
  const finish = (node: Node, offset: number) => {
    row.setEnd(node, offset);
    if (touchesLine(row, selection)) lines.push(row);
    row = document.createRange();
    row.setStart(node, offset);
  };
  const visit = (parent: Node) => {
    parent.childNodes.forEach((node, i) => {
      if (!(node instanceof HTMLElement)) return;
      if (node.localName === "br") {
        finish(parent, i);
        row.setStart(parent, i + 1);
      } else if (isBlock(node)) {
        if (row.startContainer !== parent || row.startOffset !== i) finish(parent, i);
        row.setStart(node, 0);
        visit(node);
        finish(node, node.childNodes.length);
        row.setStart(parent, i + 1);
      } else visit(node);
    });
  };
  visit(editor);
  finish(editor, editor.childNodes.length);
  return lines;
}

// A numbered marker and its space can straddle inline tags, e.g. <b>1.</b> Offer.
function prefixRange(editor: HTMLElement, line: Range) {
  const range = line.cloneRange();
  range.collapse(true);
  let remaining = marker.exec(line.toString())?.[0].length ?? 0;
  if (!remaining) return range;
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  walker.currentNode = line.startContainer.childNodes[line.startOffset] ?? line.startContainer;
  for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !line.intersectsNode(node)) continue;
    if (remaining <= node.length) {
      range.setEnd(node, remaining);
      break;
    }
    remaining -= node.length;
  }
  return range;
}

function replaceSelection(editor: HTMLElement, range: Range, text: string, isPrefix = false) {
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
  // insertText would absorb the marker into the next bold run or link.
  if (isPrefix ? document.execCommand?.("insertHTML", false, "<span>" + escapeRichMailHtml(text) + "</span>")
    : document.execCommand?.("insertText", false, text)) return;
  range.deleteContents();
  const inserted = document.createTextNode(text);
  range.insertNode(inserted);
  selection.collapse(inserted, text.length);
  editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
}

export function applyEditorSymbol(editor: HTMLElement | null, saved: Range | null, symbol: string, list: boolean, onLimit?: () => void) {
  if (!editor?.isConnected) return;
  if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement) {
    return applyToField(editor, symbol, list);
  }
  if (!editor.isContentEditable) return;
  editor.focus({ preventScroll: true });
  const range = saved?.cloneRange() ?? document.createRange();
  if (!editor.contains(range.commonAncestorContainer)) {
    range.selectNodeContents(editor);
    range.collapse(false);
  }
  // Work backwards: inserting a prefix cannot invalidate a preceding line.
  const edits = list ? selectedLines(editor, range).map((line, i) => ({
    target: prefixRange(editor, line), text: prefix(symbol, i),
  })).reverse() : [{ target: range, text: symbol }];
  const limit = Number(editor.dataset.editorLimit);
  if (Number.isFinite(limit)) {
    // Publications count their stored formatting, mail counts the displayed text.
    // Check every intermediate size before the first native edit can fire input.
    let length = Number(editor.dataset.editorLength ?? richMailHtmlToText(editor.innerHTML).length);
    for (const { target, text } of edits) {
      length += text.length - target.toString().length;
      if (length > limit) return onLimit?.();
    }
  }
  for (const { target, text } of edits) {
    if (!editor.contains(target.commonAncestorContainer)) break;
    replaceSelection(editor, target, text, list);
  }
}
