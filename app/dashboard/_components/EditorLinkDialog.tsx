"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { safeRichMailHref } from "@/lib/mailRichText";
import styles from "./EditorLinkDialog.module.css";

type Props = {
  initialUrl: string;
  /** Omit the label for plain-text posts, which only support a visible web URL. */
  initialLabel?: string;
  hint?: string;
  invalidUrl?: string;
  httpsOnly?: boolean;
  onCancel: () => void;
  onSave: (url: string, label: string) => void;
  onRemove?: () => void;
};

export default function EditorLinkDialog({ initialUrl, initialLabel, hint, invalidUrl, httpsOnly, onCancel, onSave, onRemove }: Props) {
  const t = useTranslations("mails");
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(initialUrl);
  const [label, setLabel] = useState(initialLabel ?? "");
  const [invalid, setInvalid] = useState(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    urlRef.current?.select();
    return () => dialog.close();
  }, []);

  // Release the native focus trap before the editor restores its selection.
  const finish = (action: () => void) => {
    dialogRef.current?.close();
    action();
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <dialog
      ref={dialogRef}
      className={styles.linkDialog}
      aria-modal="true"
      aria-labelledby={id}
      aria-describedby={hint ? id + "-hint" : undefined}
      onKeyDown={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); finish(onCancel); }}
      onClick={event => {
        event.stopPropagation();
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) finish(onCancel);
      }}
    >
      <form noValidate onSubmit={event => {
        event.preventDefault();
        event.stopPropagation();
        const href = safeRichMailHref(url);
        if (!href || (httpsOnly && !/^https:/i.test(href)) || (initialLabel === undefined && /^mailto:/i.test(href))) {
          setInvalid(true);
          urlRef.current?.focus();
          return;
        }
        finish(() => onSave(href, label.trim() ? label : href));
      }}>
        <h2 id={id}>{onRemove ? t("editor_link_edit") : t("editor_link_add")}</h2>
        {hint && <p id={id + "-hint"}>{hint}</p>}
        <label>
          {t("editor_link_url")}
          <input ref={urlRef} type="text" inputMode="url" autoCapitalize="none" spellCheck={false} required
            placeholder="https://" value={url} aria-invalid={invalid} aria-describedby={invalid ? id + "-error" : undefined}
            onChange={event => { setUrl(event.target.value); setInvalid(false); }} />
        </label>
        {invalid && <p id={id + "-error"} role="alert">{invalidUrl ?? t("editor_link_invalid")}</p>}
        {initialLabel !== undefined && (
          <label>
            {t("editor_link_label")}
            <input type="text" value={label} placeholder={url} onChange={event => setLabel(event.target.value)} />
          </label>
        )}
        <div className={styles.linkDialogActions}>
          {onRemove && <button type="button" className={styles.linkDialogRemove} onClick={() => finish(onRemove)}>{t("editor_link_remove")}</button>}
          <button type="button" onClick={() => finish(onCancel)}>{t("editor_link_cancel")}</button>
          <button type="submit">{t("editor_link_save")}</button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
