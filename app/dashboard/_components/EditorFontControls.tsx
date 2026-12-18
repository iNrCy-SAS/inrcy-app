"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { MAIL_FONT_FAMILIES, MAIL_FONT_SIZES } from "@/lib/mailRichText";
import styles from "./EditorLinkDialog.module.css";

type Props = {
  editorRef: RefObject<HTMLDivElement | null>;
  onChange: () => void;
};

function legacySize(value: string) {
  return String(MAIL_FONT_SIZES.indexOf(value || "16px") + 2);
}

/** Shared by the HTML message and website editors. Native commands retain browser undo. */
export default function EditorFontControls({ editorRef, onChange }: Props) {
  const t = useTranslations("mails");
  const selected = useRef<Range | null>(null);
  const [fontName, setFontName] = useState("");
  const [fontSize, setFontSize] = useState("");

  useEffect(() => {
    function rememberSelection() {
      const selection = window.getSelection();
      const node = editorRef.current;
      if (!node || !selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!node.contains(range.commonAncestorContainer)) return;
      selected.current = range.cloneRange();
      if (!node.textContent) return;
      const start = range.startContainer;
      const element = start instanceof Element ? start : start.parentElement;
      if (!element) return;
      const style = window.getComputedStyle(element);
      const face = style.fontFamily.split(",")[0].replace(/["']/g, "").trim();
      setFontName(MAIL_FONT_FAMILIES.includes(face) ? face : "");
      setFontSize(MAIL_FONT_SIZES.includes(style.fontSize) ? style.fontSize : "");
    }
    rememberSelection();
    document.addEventListener("selectionchange", rememberSelection);
    return () => document.removeEventListener("selectionchange", rememberSelection);
  }, [editorRef]);

  const apply = (command: "fontName" | "fontSize", value: string) => {
    const node = editorRef.current;
    if (!node || !node.isContentEditable) return;
    const selection = window.getSelection();
    if (!selection) return;
    const range = selected.current?.cloneRange() ?? document.createRange();
    const wholeMessage = range.collapsed || !node.contains(range.commonAncestorContainer);
    if (wholeMessage) range.selectNodeContents(node);
    node.focus({ preventScroll: true });
    selection.removeAllRanges();
    selection.addRange(range);
    // On an empty field moving focus to a select clears the browser's pending typing style.
    if (!node.textContent) {
      if (command === "fontSize" && fontName) document.execCommand("fontName", false, fontName);
      if (command === "fontName" && fontSize) document.execCommand("fontSize", false, legacySize(fontSize));
    }
    document.execCommand(command, false, command === "fontName" ? value || "Arial" : legacySize(value));
    // A subsequent keystroke must not replace a message we selected on the user's behalf.
    if (wholeMessage && node.textContent && !selection.isCollapsed) selection.collapseToEnd();
    if (command === "fontName") setFontName(value);
    else setFontSize(value);
    if (selection.rangeCount) selected.current = selection.getRangeAt(0).cloneRange();
    onChange();
  };

  return (
    <div className={styles.linkEditorFonts}>
      <label>
        {t("editor_font_family")}
        <select aria-label={t("editor_font_family")} value={fontName} onChange={event => apply("fontName", event.target.value)}>
          <option value="">{t("editor_font_default")}</option>
          {MAIL_FONT_FAMILIES.map(name => <option key={name} value={name} style={{ fontFamily: name }}>{name}</option>)}
        </select>
      </label>
      <label>
        {t("editor_font_size")}
        <select aria-label={t("editor_font_size")} value={fontSize} onChange={event => apply("fontSize", event.target.value)}>
          <option value="">{t("editor_font_default")}</option>
          {MAIL_FONT_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
        </select>
      </label>
    </div>
  );
}
