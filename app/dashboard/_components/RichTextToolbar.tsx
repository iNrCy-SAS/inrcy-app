"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type RefObject, type TouchEvent } from "react";
import { useTranslations } from "next-intl";
import EditorFontControls from "./EditorFontControls";
import EditorSymbolsButton from "./EditorSymbolsButton";
import { applyEditorSymbol } from "@/lib/editorLists";
import styles from "./EditorLinkDialog.module.css";

export type ToolbarCommand = "bold" | "italic" | "underline";

export const toolbarButtonStyle: CSSProperties = {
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

type Props = {
  label?: string;
  className?: string;
  style?: CSSProperties;
  buttonStyle?: CSSProperties;
  formatDisabled?: boolean;
  formatHint?: string;
  onRememberSelection?: () => void;
  onFormat: (kind: ToolbarCommand) => void;
  onFormatTouch?: (event: TouchEvent<HTMLButtonElement>, kind: ToolbarCommand) => void;
  fonts?: { editorRef: RefObject<HTMLDivElement | null>; onChange: () => void };
  link?: ReactNode;
  symbols: { editorRef: RefObject<HTMLElement | null>; disabled?: boolean; onLimit?: () => void };
  emoji?: ReactNode;
};

/** URL dialogs differ between HTML mail and native publications, but use the same control. */
export function EditorLinkButton({ style, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-haspopup="dialog" {...props}
      style={{ ...style, display: "inline-flex", alignItems: "center", justifyContent: "center", paddingInline: 0 }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="m10 13 4-4M8 16l-1 1a3.54 3.54 0 0 1-5-5l4-4a3.54 3.54 0 0 1 5 0M16 8l1-1a3.54 3.54 0 0 1 5 5l-4 4a3.54 3.54 0 0 1-5 0" transform="translate(0 1)" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export default function RichTextToolbar({
  label, className, style, buttonStyle = className ? undefined : toolbarButtonStyle,
  formatDisabled, formatHint, onRememberSelection,
  onFormat, onFormatTouch, fonts, link, symbols: { editorRef, disabled: symbolsDisabled, onLimit }, emoji,
}: Props) {
  const t = useTranslations("mails");
  const [showFonts, setShowFonts] = useState(false);
  const selectionRef = useRef<Range | null>(null);
  const symbolRange = useRef<Range | null>(null);

  // Capture before the toolbar takes focus, including keyboard navigation and touch.
  useEffect(() => {
    if (!editorRef || showFonts) return;
    const remember = () => {
      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (range && editorRef.current?.contains(range.commonAncestorContainer)) selectionRef.current = range.cloneRange();
    };
    remember();
    document.addEventListener("selectionchange", remember);
    return () => document.removeEventListener("selectionchange", remember);
  }, [editorRef, showFonts]);

  return <>
    <div role="toolbar" aria-label={label || t("mise_en_forme_du_message_87b921eb")} className={className}
      style={className ? style : { display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, ...style }}>
      {([
        ["bold", t("gras_bd63d1e9"), <strong key="bold">B</strong>],
        ["italic", t("italique_023eb97e"), <em key="italic">I</em>],
        ["underline", t("souligne_591b8563"), <span key="underline" style={{ textDecoration: "underline" }}>U</span>],
      ] as const).map(([kind, title, icon]) => (
        <button key={kind} type="button" title={formatHint || title} aria-label={title} style={buttonStyle}
          disabled={formatDisabled} onPointerDown={onRememberSelection}
          onMouseDown={event => event.preventDefault()} onTouchStart={onFormatTouch && (event => onFormatTouch(event, kind))}
          onClick={() => onFormat(kind)}>
          {icon}
        </button>
      ))}
      {fonts && (
        <button type="button" title={t("editor_font_button")} aria-label={t("editor_font_button")} aria-expanded={showFonts}
          disabled={formatDisabled} onPointerDown={onRememberSelection} onMouseDown={event => event.preventDefault()}
          onClick={() => setShowFonts(open => !open)} style={buttonStyle}>Aa</button>
      )}
      {link}
      <EditorSymbolsButton buttonStyle={buttonStyle} disabled={symbolsDisabled}
        onBeforeOpen={() => {
          onRememberSelection?.();
          const current = window.getSelection();
          const range = current?.rangeCount ? current.getRangeAt(0) : null;
          symbolRange.current = (range && editorRef.current?.contains(range.commonAncestorContainer) ? range : selectionRef.current)?.cloneRange() ?? null;
          setShowFonts(false);
        }}
        onPick={(symbol, asList) => applyEditorSymbol(editorRef.current, symbolRange.current, symbol, asList, onLimit)}
      />
      {emoji}
    </div>
    {fonts && showFonts && !formatDisabled && (
      <div className={styles.linkEditorFontPanel} data-font-panel>
        <EditorFontControls {...fonts} savedSelection={selectionRef} />
      </div>
    )}
  </>;
}
