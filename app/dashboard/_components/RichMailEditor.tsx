"use client";

import { useTranslations } from "next-intl";


import React, { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  MAIL_FONT_SIZES, escapeRichMailHtml, highlightTemplatePlaceholdersInHtml,
  normalizeRichMailHtmlForSend, richMailFontStyle, richMailHtmlToText, safeRichMailHref, sanitizeRichMailHtml,
  stripTemplatePlaceholderHighlights, textToRichMailHtml,
} from "@/lib/mailRichText";
import EditorLinkDialog from "./EditorLinkDialog";
import EditorFontControls from "./EditorFontControls";
import styles from "./EditorLinkDialog.module.css";
import EmojiPickerButton from "./EmojiPickerButton";

type ToolbarCommand = "bold" | "italic" | "underline";
type LinkEdit = { range: Range; anchor: HTMLAnchorElement | null; label: string; url: string };

type RichMailEditorProps = {
  text: string;
  html: string;
  onChange: (next: { text: string; html: string }) => void;
  placeholder?: string;
  maxLength?: number;
  minHeight?: string | number;
  className?: string;
  editorStyle?: CSSProperties;
  toolbarTitle?: React.ReactNode;
  hideToolbarLabel?: boolean;
  compactToolbar?: boolean;
  highlightTemplatePlaceholders?: boolean;
  mobileFullscreen?: boolean;
  allowFullscreen?: boolean;
  fullscreenHeader?: React.ReactNode;
};

export default function RichMailEditor({
  text,
  html,
  onChange,
  placeholder: suppliedPlaceholder,
  maxLength,
  minHeight = "clamp(180px, 30vh, 260px)",
  className,
  editorStyle,
  toolbarTitle,
  hideToolbarLabel = false,
  compactToolbar = false,
  highlightTemplatePlaceholders = true,
  mobileFullscreen = false,
  allowFullscreen = false,
  fullscreenHeader,
}: RichMailEditorProps) {
  const i18nT = useTranslations("mails");
  const placeholder = suppliedPlaceholder ?? i18nT("votre_message_ffe7b099");
  const editorRef = useRef<HTMLDivElement | null>(null);
  const pendingEditRef = useRef<{
    node: HTMLDivElement;
    text: string;
    html: string;
    highlightTemplatePlaceholders: boolean;
  } | null>(null);
  const composingRef = useRef(false);
  const acceptedRef = useRef({ text: "", html: "" });
  const caretRef = useRef<{ path: number[]; offset: number } | null>(null);
  const lastTouchYRef = useRef<number | null>(null);
  const savedSelectionRef = useRef<Range | null>(null);
  const skipNextToolbarClickRef = useRef(false);
  const [isEmpty, setIsEmpty] = useState(() => !String(text || "").trim());
  const [isExpanded, setIsExpanded] = useState(false);
  const [linkEdit, setLinkEdit] = useState<LinkEdit | null>(null);
  const [showFonts, setShowFonts] = useState(false);
  const [limitExceeded, setLimitExceeded] = useState(false);

  const saveSelection = () => {
    const node = editorRef.current;
    if (!node || typeof window === "undefined") return;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount <= 0) return;
    const range = selection.getRangeAt(0);
    if (!node.contains(range.commonAncestorContainer)) return;
    savedSelectionRef.current = range.cloneRange();
    if (maxLength !== undefined && !composingRef.current) {
      // Unlike a live Range, this position survives a rejected edit replacing DOM nodes.
      const path: number[] = [];
      let child = range.endContainer;
      while (child !== node && child.parentNode) {
        path.unshift(Array.prototype.indexOf.call(child.parentNode.childNodes, child));
        child = child.parentNode;
      }
      caretRef.current = { path, offset: range.endOffset };
    }
  };

  const restoreSelection = () => {
    const node = editorRef.current;
    const range = savedSelectionRef.current;
    if (!node || !range || typeof window === "undefined") return;
    try {
      if (!node.contains(range.commonAncestorContainer)) return;
      const selection = window.getSelection();
      if (!selection) return;
      selection.removeAllRanges();
      selection.addRange(range);
    } catch {
      savedSelectionRef.current = null;
    }
  };

  useLayoutEffect(() => {
    const node = editorRef.current;
    if (!node) return;
    // The browser serializes e.g. <br/> as <br>. Replacing innerHTML when
    // React echoes our own sanitized edit would reset the caret and undo stack.
    // A portal remount or an external template/draft still needs a fresh sync.
    const pending = pendingEditRef.current;
    pendingEditRef.current = null;
    if (pending?.node === node && pending.text === text && pending.html === html &&
        pending.highlightTemplatePlaceholders === highlightTemplatePlaceholders) return;

    composingRef.current = false;
    savedSelectionRef.current = null;
    setLinkEdit(null);
    const normalizedHtml = normalizeRichMailHtmlForSend(text, html || textToRichMailHtml(text));
    const nextHtml = highlightTemplatePlaceholders ? highlightTemplatePlaceholdersInHtml(normalizedHtml) : stripTemplatePlaceholderHighlights(normalizedHtml);
    if (node.innerHTML !== nextHtml) node.innerHTML = nextHtml;
    acceptedRef.current = { text, html: nextHtml };
    caretRef.current = null;
    setLimitExceeded(false);
    setIsEmpty(!String(text || "").trim());
  }, [highlightTemplatePlaceholders, html, isExpanded, text]);

  const emitChange = (syncDisplay = false) => {
    const node = editorRef.current;
    if (!node) return;
    const rawHtml = stripTemplatePlaceholderHighlights(node.innerHTML);
    const cleanHtml = sanitizeRichMailHtml(rawHtml);
    const displayHtml = highlightTemplatePlaceholders ? highlightTemplatePlaceholdersInHtml(cleanHtml) : cleanHtml;
    const cleanText = richMailHtmlToText(cleanHtml || node.innerText || "");
    if (maxLength !== undefined) {
      if (cleanText.length > maxLength) {
        node.innerHTML = acceptedRef.current.html;
        const caret = caretRef.current;
        const target = caret?.path.reduce<Node | undefined>((part, index) => part?.childNodes[index], node);
        const range = document.createRange();
        if (target && caret) {
          const length = target instanceof Text ? target.length : target.childNodes.length;
          range.setEnd(target, Math.min(caret.offset, length));
        } else range.selectNodeContents(node);
        range.collapse(false);
        savedSelectionRef.current = range;
        restoreSelection();
        setLimitExceeded(true);
        return;
      }
      // A toolbar command or paste may emit twice, including after a rejection.
      if (cleanText !== acceptedRef.current.text) setLimitExceeded(false);
      acceptedRef.current = { text: cleanText, html: displayHtml };
    }
    if (syncDisplay && node.innerHTML !== displayHtml) {
      node.innerHTML = displayHtml;
    }
    const next = { text: cleanText, html: displayHtml || textToRichMailHtml(cleanText) };
    pendingEditRef.current = { node, ...next, highlightTemplatePlaceholders };
    setIsEmpty(!cleanText.trim());
    onChange(next);
  };

  const openLink = () => {
    const node = editorRef.current;
    if (!node) return;
    saveSelection();
    let range = savedSelectionRef.current?.cloneRange();
    if (!range || !node.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(node);
      range.collapse(false);
    }
    const anchor = selectedLink(node, range);
    const label = anchor?.textContent ?? range.toString();
    setLinkEdit({ range, anchor, label, url: anchor?.getAttribute("href") ?? safeRichMailHref(label) });
  };

  const finishLink = (action: "cancel" | "remove" | "save", url = "", label = "") => {
    setLinkEdit(null);
    const node = editorRef.current;
    if (!node || !linkEdit || !node.contains(linkEdit.range.commonAncestorContainer)) return;
    const { range, anchor } = linkEdit;
    if (anchor && !node.contains(anchor)) return;
    if (anchor && action !== "cancel") range.selectNode(anchor);
    savedSelectionRef.current = range;
    focusEditableWithoutScroll(node);
    restoreSelection();
    if (action === "cancel") return;

    // Keep browser undo and the existing inline formatting when only the URL changes.
    if (action === "remove" && anchor) {
      document.execCommand("unlink", false);
      if (node.contains(anchor)) anchor.replaceWith(...anchor.childNodes);
      emitChange();
      saveSelection();
      return;
    }
    let content = escapeRichMailHtml(label);
    if (anchor && label !== linkEdit.label) {
      // For mixed styles, inherit the formatting of the first text run.
      const firstText = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT).nextNode();
      let formatted: Node = document.createTextNode(label);
      for (let parent = firstText?.parentElement; parent && parent !== anchor; parent = parent.parentElement) {
        if (parent.hasAttribute("data-inrcy-placeholder") || !/^(strong|b|em|i|u|span|font)$/.test(parent.localName)) continue;
        const copy = parent.cloneNode(false);
        copy.appendChild(formatted);
        formatted = copy;
      }
      const wrapper = document.createElement("div");
      wrapper.append(formatted);
      content = sanitizeRichMailHtml(wrapper.innerHTML);
    } else if (label === linkEdit.label && !range.collapsed) {
      const fragment = range.cloneContents();
      for (const link of fragment.querySelectorAll("a")) link.replaceWith(...link.childNodes);
      const wrapper = document.createElement("div");
      wrapper.append(fragment);
      if (wrapper.childElementCount) content = sanitizeRichMailHtml(wrapper.innerHTML);
    }
    insertMailHtml(node, linkMarkup(url, content));
    emitChange();
    saveSelection();
  };

  const applyCommand = (command: ToolbarCommand) => {
    const node = editorRef.current;
    if (!node) return;
    focusEditableWithoutScroll(node);
    restoreSelection();
    try {
      document.execCommand(command, false);
    } catch {
      // Les navigateurs anciens peuvent ignorer la commande.
    }
    emitChange();
    saveSelection();
  };

  const insertEmoji = (emoji: string) => {
    const node = editorRef.current;
    if (!node) return;
    focusEditableWithoutScroll(node);
    restoreSelection();
    try {
      document.execCommand("insertText", false, emoji);
    } catch {
      // Les navigateurs anciens peuvent ignorer la commande.
    }
    emitChange();
    saveSelection();
  };

  const keepEditorSelection = (event: React.MouseEvent<HTMLButtonElement>) => {
    saveSelection();
    if (event.cancelable) event.preventDefault();
  };

  const applyToolbarCommandFromTouch = (
    event: React.TouchEvent<HTMLButtonElement>,
    command: ToolbarCommand,
  ) => {
    saveSelection();
    if (event.cancelable) event.preventDefault();
    skipNextToolbarClickRef.current = true;
    applyCommand(command);
    window.setTimeout(() => {
      skipNextToolbarClickRef.current = false;
    }, 500);
  };

  const applyToolbarCommandFromClick = (command: ToolbarCommand) => {
    if (skipNextToolbarClickRef.current) {
      skipNextToolbarClickRef.current = false;
      return;
    }
    applyCommand(command);
  };

  const passScrollToParent = (deltaY: number) => {
    const node = editorRef.current;
    const scrollParent = findScrollableParent(node);
    if (!scrollParent) return false;
    scrollParent.scrollTop += deltaY;
    return true;
  };

  const shouldPassScrollToParent = (deltaY: number) => {
    const node = editorRef.current;
    if (!node) return false;
    const hasInternalScroll = node.scrollHeight > node.clientHeight + 1;
    if (!hasInternalScroll) return true;

    const isScrollingUp = deltaY < 0;
    const isScrollingDown = deltaY > 0;
    const atTop = node.scrollTop <= 0;
    const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;

    return (isScrollingUp && atTop) || (isScrollingDown && atBottom);
  };

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    const deltaY = event.deltaY;
    if (!deltaY || !shouldPassScrollToParent(deltaY)) return;
    if (!passScrollToParent(deltaY)) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  };

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    lastTouchYRef.current = event.touches[0]?.clientY ?? null;
  };

  const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    const previousY = lastTouchYRef.current;
    const currentY = event.touches[0]?.clientY ?? null;
    if (previousY === null || currentY === null) return;

    const deltaY = previousY - currentY;
    lastTouchYRef.current = currentY;
    if (!deltaY || !shouldPassScrollToParent(deltaY)) return;
    if (!passScrollToParent(deltaY)) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  };

  const handleTouchEnd = () => {
    lastTouchYRef.current = null;
  };

  useEffect(() => {
    if (!isExpanded || typeof document === "undefined") return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (editorRef.current) focusEditableWithoutScroll(editorRef.current);
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isExpanded]);

  useEffect(() => {
    if (!mobileFullscreen && !allowFullscreen && isExpanded) setIsExpanded(false);
  }, [allowFullscreen, mobileFullscreen, isExpanded]);

  const fillAvailable = isExpanded || minHeight === 0 || minHeight === "0" || minHeight === "0px";
  const buttonStyle = compactToolbar ? compactToolbarButtonStyle : toolbarButtonStyle;
  const toolbar = (
    <div style={{ display: "flex", gap: compactToolbar ? 5 : 6, alignItems: "center", flex: "0 0 auto" }}>
      <button type="button" onMouseDown={keepEditorSelection} onTouchStart={(event) => applyToolbarCommandFromTouch(event, "bold")} onClick={() => applyToolbarCommandFromClick("bold")} aria-label={i18nT("gras_bd63d1e9")} title={i18nT("gras_bd63d1e9")} style={buttonStyle}>
        <strong>B</strong>
      </button>
      <button type="button" onMouseDown={keepEditorSelection} onTouchStart={(event) => applyToolbarCommandFromTouch(event, "italic")} onClick={() => applyToolbarCommandFromClick("italic")} aria-label={i18nT("italique_023eb97e")} title={i18nT("italique_023eb97e")} style={buttonStyle}>
        <em>I</em>
      </button>
      <button type="button" onMouseDown={keepEditorSelection} onTouchStart={(event) => applyToolbarCommandFromTouch(event, "underline")} onClick={() => applyToolbarCommandFromClick("underline")} aria-label={i18nT("souligne_591b8563")} title={i18nT("souligne_591b8563")} style={buttonStyle}>
        <span style={{ textDecoration: "underline" }}>U</span>
      </button>
      <button type="button" onMouseDown={keepEditorSelection} onTouchStart={saveSelection}
        onClick={() => setShowFonts(open => !open)}
        aria-label={i18nT("editor_font_button")} title={i18nT("editor_font_button")} aria-expanded={showFonts} style={buttonStyle}>
        Aa
      </button>
      <button type="button" onMouseDown={keepEditorSelection} onTouchStart={saveSelection}
        onClick={openLink} aria-label={i18nT("editor_link_button")} title={i18nT("editor_link_button")}
        aria-haspopup="dialog" aria-expanded={!!linkEdit} aria-keyshortcuts="Control+k Meta+k" style={buttonStyle}>
        🔗
      </button>
      <EmojiPickerButton onBeforeOpen={saveSelection} onSelect={insertEmoji} buttonStyle={buttonStyle} />
    </div>
  );

  const showExpandControl = mobileFullscreen || allowFullscreen;

  const editor = (
    <div
      className={styles.linkEditorShell}
      role={isExpanded ? "dialog" : undefined}
      aria-modal={isExpanded ? true : undefined}
      aria-label={isExpanded ? i18nT("editor_fullscreen_label") : undefined}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: compactToolbar ? 6 : 8,
        flex: "1 1 auto",
        minHeight: 0,
        overflow: "hidden",
        ...(isExpanded
          ? {
              position: "fixed" as const,
              inset: 0,
              bottom: mobileFullscreen
                ? "var(--inrcy-mobile-bottom-nav-total-height, calc(50px + var(--inrcy-safe-area-bottom)))"
                : 0,
              zIndex: 100000,
              padding: mobileFullscreen
                ? "max(14px, var(--inrcy-safe-area-top)) 14px 14px"
                : "clamp(18px, 2vw, 28px)",
              background: "linear-gradient(180deg, #10182b 0%, #12172a 55%, #0b1020 100%)",
              boxSizing: "border-box" as const,
            }
          : {}),
      }}
    >
      <div className={styles.linkEditorToolbar}
        style={{
          display: showExpandControl ? "grid" : "flex",
          gridTemplateColumns: showExpandControl ? "minmax(0,1fr) auto minmax(max-content,1fr)" : undefined,
          alignItems: "center",
          justifyContent: showExpandControl ? undefined : "space-between",
          gap: 8,
          flexWrap: "nowrap",
          minWidth: 0,
          flex: "0 0 auto",
        }}
      >
        {toolbarTitle ? (
          <div style={{ minWidth: 0, overflowWrap: "anywhere", justifySelf: showExpandControl ? "start" : undefined }}>{toolbarTitle}</div>
        ) : hideToolbarLabel ? (
          <span aria-hidden="true" style={{ minWidth: 0 }} />
        ) : (
          <span style={{ fontSize: 12, color: "rgba(255,255,255,0.62)", minWidth: 0 }}>{i18nT("mise_en_forme_du_message_87b921eb")}</span>
        )}
        {showExpandControl ? (
          <button
            type="button"
            onClick={() => setIsExpanded((value) => !value)}
            aria-label={isExpanded ? i18nT("editor_shrink_label") : i18nT("editor_expand_label")}
            title={isExpanded ? i18nT("editor_shrink") : i18nT("editor_expand")}
            style={expandButtonStyle}
          >
            {isExpanded ? <CollapseIcon /> : <ExpandIcon />}
          </button>
        ) : null}
        <div style={{ justifySelf: showExpandControl ? "end" : undefined }}>{toolbar}</div>
      </div>

      {showFonts && <EditorFontControls editorRef={editorRef} onChange={emitChange} />}
      {limitExceeded && maxLength !== undefined && (
        <div role="alert" style={{ fontSize: 13, color: "#fca5a5" }}>{i18nT("editor_text_limit", { limit: maxLength })}</div>
      )}

      {isExpanded && fullscreenHeader ? (
        <div data-campaign-fullscreen-header style={{ flex: "0 0 auto", minWidth: 0 }}>
          {fullscreenHeader}
        </div>
      ) : null}

      <div
        style={{
          position: "relative",
          flex: fillAvailable ? "1 1 0" : "0 0 auto",
          minHeight: fillAvailable ? 0 : minHeight,
          display: "flex",
          overflow: "hidden",
        }}
      >
        {isEmpty ? (
          <span
            style={{
              position: "absolute",
              top: 12,
              left: 12,
              color: "rgba(255,255,255,0.42)",
              fontSize: 16,
              pointerEvents: "none",
              zIndex: 1,
            }}
          >
            {placeholder}
          </span>
        ) : null}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          className={[className, styles.linkEditor].filter(Boolean).join(" ")}
          onBeforeInput={maxLength !== undefined ? saveSelection : undefined}
          onCompositionStart={() => { saveSelection(); composingRef.current = true; }}
          onCompositionEnd={() => {
            composingRef.current = false;
            emitChange();
            saveSelection();
          }}
          onInput={(event) => {
            if (composingRef.current || (event.nativeEvent as InputEvent).isComposing) return;
            emitChange();
            saveSelection();
          }}
          onBlur={event => {
            composingRef.current = false;
            // Replacing innerHTML while the dialog takes focus would collapse its saved Range.
            if (linkEdit) return;
            saveSelection();
            emitChange(!(event.relatedTarget instanceof HTMLButtonElement || event.relatedTarget instanceof HTMLSelectElement));
          }}
          onSelect={saveSelection}
          onKeyDown={event => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
              event.preventDefault();
              event.stopPropagation();
              openLink();
            }
          }}
          onKeyUp={saveSelection}
          onMouseUp={saveSelection}
          onPaste={(event) => {
            event.preventDefault();
            saveSelection();
            const plain = event.clipboardData.getData("text/plain");
            const html = cleanClipboardHtml(event.clipboardData.getData("text/html"), !!plain);
            if (html) insertMailHtml(event.currentTarget, html);
            else if (plain) document.execCommand("insertText", false, plain);
            else return;
            emitChange();
            saveSelection();
          }}
          onWheel={handleWheel}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          style={{
            ...editorStyle,
            ...(isExpanded ? {
              minHeight: 0,
              height: "100%",
              maxHeight: "100%",
              borderRadius: 16,
              border: "1px solid rgba(125, 211, 252, 0.24)",
              background: "linear-gradient(145deg, rgba(20, 42, 68, 0.95), rgba(32, 26, 56, 0.95))",
              color: "rgba(255, 255, 255, 0.96)",
              padding: 14,
            } : {}),
            width: "100%",
            flex: "1 1 auto",
            minHeight: fillAvailable ? 0 : "100%",
            height: "100%",
            maxHeight: "100%",
            overflowY: "auto",
            overflowX: "hidden",
            WebkitOverflowScrolling: "touch",
            overscrollBehavior: "auto",
            scrollbarGutter: "stable",
            scrollPaddingTop: 12,
            scrollPaddingBottom: 24,
            fontSize: 16,
            lineHeight: 1.55,
            boxSizing: "border-box",
            display: "block",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            outline: "none",
          }}
        />
      </div>
      {linkEdit && (
        <EditorLinkDialog
          initialUrl={linkEdit.url}
          initialLabel={linkEdit.label}
          onSave={(url, label) => finishLink("save", url, label)}
          onCancel={() => finishLink("cancel")}
          onRemove={linkEdit.anchor ? () => finishLink("remove") : undefined}
        />
      )}
    </div>
  );

  return isExpanded && typeof document !== "undefined"
    ? createPortal(editor, document.body)
    : editor;
}

function selectedLink(editor: HTMLElement, range: Range) {
  const common = range.commonAncestorContainer;
  const element = common instanceof Element ? common : common.parentElement;
  const parent = element?.closest("a");
  if (parent && editor.contains(parent)) return parent;
  if (!range.collapsed) {
    // Selecting the whole link can leave both boundaries outside the anchor.
    const text = range.toString();
    for (const link of editor.querySelectorAll("a")) {
      if (range.intersectsNode(link) && text === link.textContent) return link;
    }
  }
  return null;
}

function linkMarkup(href: string, content: string) {
  return `<a href="${escapeRichMailHtml(href)}" target="_blank" rel="noopener noreferrer">${content}</a>`;
}

function insertMailHtml(editor: HTMLElement, markup: string) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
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

function cleanClipboardHtml(html: string, hasPlainText: boolean) {
  if (!html) return "";
  // Parse in an inert template. Never insert clipboard nodes or their original attributes.
  const template = document.createElement("template");
  template.innerHTML = html;
  if (hasPlainText && !template.content.querySelector("a[href],strong,b,em,i,u,font,span[style]")) return "";
  const render = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return escapeRichMailHtml(node.textContent ?? "");
    if (!(node instanceof HTMLElement)) return "";
    const tag = node.localName;
    if (/^(script|style|iframe|object|embed|noscript|template|title|textarea|select)$/.test(tag)) return "";
    if (tag === "br") return "<br>";
    const content = Array.from(node.childNodes, render).join("");
    if (tag === "a") {
      const href = safeRichMailHref(node.getAttribute("href") ?? "");
      return href ? linkMarkup(href, content) : content;
    }
    if (tag === "span" || tag === "font") {
      const size = MAIL_FONT_SIZES[Number(node.getAttribute("size")) - 2];
      const style = richMailFontStyle(node.style.fontFamily || node.getAttribute("face") || "", node.style.fontSize || size || "");
      return style ? `<span style="${style}">${content}</span>` : content;
    }
    if (/^(strong|b|em|i|u|div|p)$/.test(tag)) return `<${tag}>${content}</${tag}>`;
    if (/^(h[1-6]|li|tr|blockquote)$/.test(tag)) return `<div>${content}</div>`;
    return content;
  };
  const clean = Array.from(template.content.childNodes, render).join("").trim();
  return richMailHtmlToText(clean).trim() ? clean : "";
}

function focusEditableWithoutScroll(node: HTMLElement) {
  try {
    node.focus({ preventScroll: true });
  } catch {
    node.focus();
  }
}

function findScrollableParent(node: HTMLElement | null): HTMLElement | null {
  let parent = node?.parentElement ?? null;

  while (parent) {
    const style = window.getComputedStyle(parent);
    const canScrollY = /(auto|scroll|overlay)/.test(style.overflowY);
    if (canScrollY && parent.scrollHeight > parent.clientHeight + 1) {
      return parent;
    }
    parent = parent.parentElement;
  }

  const scrollingElement = document.scrollingElement;
  return scrollingElement instanceof HTMLElement ? scrollingElement : null;
}

function ExpandIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CollapseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M8 8H3V3M16 8h5V3M8 16H3v5M16 16h5v5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const expandButtonStyle: CSSProperties = {
  width: 30,
  height: 30,
  borderRadius: 9,
  border: "1px solid rgba(56,189,248,0.36)",
  background: "linear-gradient(135deg, rgba(56,189,248,0.25), rgba(167,139,250,0.18))",
  color: "#ffffff",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  boxShadow: "0 6px 14px rgba(0,0,0,0.14)",
};

const toolbarButtonStyle: CSSProperties = {
  minWidth: 32,
  height: 30,
  borderRadius: 10,
  border: "1px solid rgba(56,189,248,0.36)",
  background: "linear-gradient(135deg, rgba(56,189,248,0.25), rgba(167,139,250,0.18))",
  color: "#ffffff",
  fontSize: 14,
  fontWeight: 900,
  cursor: "pointer",
  boxShadow: "0 8px 18px rgba(0,0,0,0.16)",
};

const compactToolbarButtonStyle: CSSProperties = {
  ...toolbarButtonStyle,
  minWidth: 28,
  height: 28,
  borderRadius: 9,
  fontSize: 13,
  boxShadow: "0 6px 14px rgba(0,0,0,0.14)",
};
