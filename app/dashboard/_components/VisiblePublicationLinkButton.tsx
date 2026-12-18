"use client";

import { useRef, useState, type CSSProperties, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { buildBoosterContentLinkInsertion, getBoosterContentLinkUrl } from "@/lib/boosterContentLinks";
import { editableHtmlToSiteText } from "@/lib/boosterFormatting";
import { readSanitizedElementHtml } from "@/lib/sanitizeHtml";
import EditorLinkDialog from "./EditorLinkDialog";

type Props = {
  value: string;
  onChange: (value: string) => void;
  inputRef?: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  editorRef?: RefObject<HTMLDivElement | null>;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  hint?: string;
};

/** Native social and ad copy keeps an explicit URL instead of an HTML-only anchor. */
export default function VisiblePublicationLinkButton({ value, onChange, inputRef, editorRef, disabled, className, style, hint }: Props) {
  const t = useTranslations("booster");
  const rangeRef = useRef<Range | null>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);
  const [dialog, setDialog] = useState<{ initialUrl: string } | null>(null);

  const rememberSelection = () => {
    const editor = editorRef?.current;
    if (editor) {
      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (range && editor.contains(range.commonAncestorContainer)) rangeRef.current = range.cloneRange();
    } else {
      const input = inputRef?.current;
      if (input) selectionRef.current = { start: input.selectionStart ?? value.length, end: input.selectionEnd ?? value.length };
    }
  };

  const restoreFocus = () => {
    const editor = editorRef?.current;
    if (editor) {
      editor.focus({ preventScroll: true });
      const range = rangeRef.current;
      if (range && editor.contains(range.commonAncestorContainer)) {
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    } else {
      const input = inputRef?.current;
      const range = selectionRef.current;
      input?.focus({ preventScroll: true });
      if (input && range) input.setSelectionRange(range.start, range.end);
    }
  };

  const open = () => {
    if (disabled) return;
    rememberSelection();
    const range = selectionRef.current;
    const selected = editorRef?.current ? rangeRef.current?.toString() || "" : range ? value.slice(range.start, range.end) : "";
    setDialog({ initialUrl: getBoosterContentLinkUrl(selected) });
  };

  const insert = (url: string) => {
    if (disabled) return;
    const editor = editorRef?.current;
    if (editor) {
      const saved = rangeRef.current;
      const target = saved && editor.contains(saved.commonAncestorContainer) ? saved.cloneRange() : document.createRange();
      if (!saved || !editor.contains(saved.commonAncestorContainer)) { target.selectNodeContents(editor); target.collapse(false); }
      const before = document.createRange();
      before.selectNodeContents(editor);
      before.setEnd(target.startContainer, target.startOffset);
      const after = document.createRange();
      after.selectNodeContents(editor);
      after.setStart(target.endContainer, target.endOffset);
      const selectedText = target.toString(), beforeText = before.toString();
      const insertion = buildBoosterContentLinkInsertion(beforeText + selectedText + after.toString(), { start: beforeText.length, end: beforeText.length + selectedText.length }, url);
      if (!insertion) return;
      if (!insertion.replaceSelection) target.collapse(false);
      editor.focus({ preventScroll: true });
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(target);
      document.execCommand("insertText", false, insertion.replacement);
      onChange(editableHtmlToSiteText(readSanitizedElementHtml(editor)));
      rememberSelection();
    } else {
      const input = inputRef?.current;
      const insertion = buildBoosterContentLinkInsertion(value, selectionRef.current || { start: input?.selectionStart ?? value.length, end: input?.selectionEnd ?? value.length }, url);
      if (!insertion) return;
      onChange(insertion.content);
      selectionRef.current = { start: insertion.cursor, end: insertion.cursor };
    }
    setDialog(null);
    window.requestAnimationFrame(restoreFocus);
  };

  return <>
    <button type="button" title={t("editor_link_insert")} aria-label={t("editor_link_insert")}
      className={className} style={style} disabled={disabled}
      onPointerDown={rememberSelection}
      onMouseDown={event => { if (event.cancelable) event.preventDefault(); }}
      onClick={open}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m10 13 4-4M8 16l-1 1a3.54 3.54 0 0 1-5-5l4-4a3.54 3.54 0 0 1 5 0M16 8l1-1a3.54 3.54 0 0 1 5 5l-4 4a3.54 3.54 0 0 1-5 0" transform="translate(0 1)" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
    {dialog ? <EditorLinkDialog initialUrl={dialog.initialUrl} hint={hint ?? t("editor_link_plain_hint")} invalidUrl={t("editor_link_invalid")}
      onSave={insert} onCancel={() => { setDialog(null); window.requestAnimationFrame(restoreFocus); }} /> : null}
  </>;
}
