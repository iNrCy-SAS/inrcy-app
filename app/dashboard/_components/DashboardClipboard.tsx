"use client";

import { useEffect } from "react";
import { editorClipboardText } from "@/lib/editorClipboard";
import { insertFieldText } from "@/lib/editorLists";

// Listen after field-specific handlers, including in portals. Leave plain-text
// pastes, form controls and clipboard files to the browser.
export default function DashboardClipboard() {
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const field = event.target;
      const data = event.clipboardData;
      if (!data || event.defaultPrevented || !event.cancelable || data.files.length ||
          !(field instanceof HTMLTextAreaElement) || field !== document.activeElement ||
          field.readOnly || field.disabled || field.hasAttribute("data-native-paste") ||
          !data.types.includes("text/html")) return;
      const plain = data.getData("text/plain").replace(/\r\n?/g, "\n");
      const text = editorClipboardText(data);
      if (!text || text === plain) return;
      // Some producers provide a more faithful plain version (e.g. code or CSV).
      // Only replace it when structure or a named link would otherwise be lost.
      if (plain && !/<(?:p|li|ul|ol|h[1-6]|a|blockquote)\b/i.test(data.getData("text/html"))) return;
      if (plain && text.replace(/\s+/g, "") === plain.replace(/\s+/g, "") &&
          text.split("\n").length <= plain.split("\n").length) return;
      if (field.maxLength >= 0 && field.value.length - (field.selectionEnd - field.selectionStart) + text.length > field.maxLength) return;
      event.preventDefault();
      insertFieldText(field, text);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);
  return null;
}
