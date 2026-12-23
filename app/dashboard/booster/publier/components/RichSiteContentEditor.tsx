import { useEffect, useRef, type CSSProperties, type MutableRefObject } from "react";
import styles from "@/app/dashboard/_components/EditorLinkDialog.module.css";
import { editorClipboardHtml, insertEditorHtml } from "@/lib/editorClipboard";
import {
  readSanitizedElementHtml,
  syncSanitizedElementHtml,
} from "@/lib/sanitizeHtml";
import {
  editableHtmlToSiteText,
  siteTextToEditableHtml,
} from "@/lib/boosterFormatting";

type RichSiteContentEditorProps = {
  value: string;
  onChange: (value: string) => void;
  minHeight: number;
  maxLength?: number;
  editorRef: MutableRefObject<HTMLDivElement | null>;
  style: CSSProperties;
  className?: string;
  ariaLabel?: string;
  multiline?: boolean;
  readOnly?: boolean;
  allowTypography?: boolean;
  pasteAsPlainText?: boolean;
};

export function syncSiteText(editor: HTMLDivElement | null, onChange: (value: string) => void) {
  if (editor) onChange(editableHtmlToSiteText(readSanitizedElementHtml(editor)));
}

export default function RichSiteContentEditor({
  value,
  onChange,
  minHeight,
  maxLength,
  editorRef,
  style,
  className,
  ariaLabel,
  multiline = true,
  readOnly = false,
  allowTypography = false,
  pasteAsPlainText = false,
}: RichSiteContentEditorProps) {
  const localRef = useRef<HTMLDivElement | null>(null);
  const lastSyncedValueRef = useRef<string>("");

  useEffect(() => {
    const node = localRef.current;
    if (!node) return;
    editorRef.current = node;
    return () => {
      if (editorRef.current === node) editorRef.current = null;
    };
  }, [editorRef]);

  useEffect(() => {
    const node = localRef.current;
    if (!node) return;

    const currentValue = editableHtmlToSiteText(readSanitizedElementHtml(node));
    if (document.activeElement === node && currentValue === value) {
      lastSyncedValueRef.current = value;
      return;
    }

    if (lastSyncedValueRef.current === value && currentValue === value) return;

    syncSanitizedElementHtml(node, siteTextToEditableHtml(value));
    lastSyncedValueRef.current = value;
  }, [value]);

  const sync = () => {
    const node = localRef.current;
    if (!node) return;
    const nextValue = editableHtmlToSiteText(readSanitizedElementHtml(node));
    if (maxLength !== undefined && nextValue.length > maxLength) {
      syncSanitizedElementHtml(node, siteTextToEditableHtml(lastSyncedValueRef.current));
      return;
    }
    lastSyncedValueRef.current = nextValue;
    onChange(nextValue);
  };

  return (
    <div
      ref={localRef}
      data-editor-limit={maxLength}
      data-editor-length={maxLength !== undefined ? value.length : undefined}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      role="textbox"
      aria-label={ariaLabel}
      aria-multiline={multiline}
      aria-readonly={readOnly}
      className={allowTypography ? [className, styles.linkEditor].filter(Boolean).join(" ") : className}
      onInput={sync}
      onBlur={sync}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (!multiline && event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
      }}
      onPaste={(event) => {
        if (!event.cancelable) return;
        event.preventDefault();
        if (readOnly) return;
        const mode = pasteAsPlainText ? "text" : allowTypography ? "site" : "inline";
        const html = editorClipboardHtml(event.clipboardData, mode, multiline);
        if (!html) return;
        insertEditorHtml(event.currentTarget, html);
        sync();
      }}
      style={{
        ...style,
        minHeight,
        height: "auto",
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        outline: "none",
      }}
    />
  );
}
