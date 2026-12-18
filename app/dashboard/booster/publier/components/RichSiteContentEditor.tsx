import { useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from "react";
import { useTranslations } from "next-intl";
import EditorFontControls from "@/app/dashboard/_components/EditorFontControls";
import styles from "@/app/dashboard/_components/EditorLinkDialog.module.css";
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
  editorRef: MutableRefObject<HTMLDivElement | null>;
  style: CSSProperties;
  className?: string;
  ariaLabel?: string;
  multiline?: boolean;
  readOnly?: boolean;
  allowTypography?: boolean;
};

export default function RichSiteContentEditor({
  value,
  onChange,
  minHeight,
  editorRef,
  style,
  className,
  ariaLabel,
  multiline = true,
  readOnly = false,
  allowTypography = false,
}: RichSiteContentEditorProps) {
  const t = useTranslations("mails");
  const [showFonts, setShowFonts] = useState(false);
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
    lastSyncedValueRef.current = nextValue;
    onChange(nextValue);
  };

  const editor = (
    <div
      ref={localRef}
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
        if (event.cancelable) event.preventDefault();
        const pastedText = event.clipboardData.getData("text/plain");
        const text = multiline ? pastedText : pastedText.replace(/[\r\n]+/g, " ");
        document.execCommand("insertText", false, text);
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

  return (
    <>
      {allowTypography && !readOnly && (
        <div className={styles.linkEditorSiteTools}>
          <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => setShowFonts(open => !open)}
            aria-label={t("editor_font_button")} title={t("editor_font_button")} aria-expanded={showFonts}>Aa</button>
          {showFonts && <EditorFontControls editorRef={localRef} onChange={sync} />}
        </div>
      )}
      {editor}
    </>
  );
}
