"use client";

import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import css from "./WordPressManagement.module.css";

export type PageCopy = { title: string; content: string; excerpt: string };
export const emptyPage = { title: "", content: "", excerpt: "", instruction: "" };

type Props = {
  value: typeof emptyPage;
  onChange: (value: typeof emptyPage) => void;
  onGenerate: () => Promise<PageCopy | undefined>;
  onSave: () => void;
  canGenerate: boolean;
  recover: boolean;
  price: ReactNode;
  busy: boolean;
  generating: boolean;
  saving: boolean;
  credits: ReactNode;
};

function Outline({ title, content }: PageCopy) {
  return <article className={css.pagePaper}>
    <h1>{title}</h1>
    {content.trim().split(/\r?\n/).map((line, index) => {
      const match = /^##\s+(.+)$/u.exec(line.trim());
      return match ? <h2 key={index}>{match[1]}</h2> : line.trim() ? <div key={index}>{line}</div> : <br key={index}/>;
    })}
  </article>;
}

export default function WordPressNewPage({ value, onChange, onGenerate, onSave, canGenerate, recover, price, busy, generating, saving, credits }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const [preview, setPreview] = useState(false);
  const [previous, setPrevious] = useState<PageCopy | null>(null);
  const copy = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const toggleHeading = () => {
    const field = body.current;
    if (!field) return;
    const text = field.value;
    const start = text.slice(0, field.selectionStart).lastIndexOf("\n") + 1;
    const newline = text.indexOf("\n", start);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(start, end);
    const replacement = line.startsWith("## ") ? line.slice(3) : "## " + line;
    const content = text.slice(0, start) + replacement + text.slice(end);
    if (content.length > field.maxLength) return;
    onChange({ ...value, content });
    field.focus({ preventScroll: true });
    requestAnimationFrame(() => field.setSelectionRange(start + replacement.length, start + replacement.length));
  };
  const invalid = (s: string) => /[<>\[\]]/u.test(s);
  const titleReady = !!value.title.trim() && !invalid(value.title);
  const invalidText = invalid(value.title) || invalid(value.content) || invalid(value.excerpt);
  const generate = async () => {
    const next = await onGenerate();
    if (!next) return;
    setPrevious({ title: value.title, excerpt: value.excerpt, content: value.content });
    onChange({ ...next, instruction: value.instruction });
    setPreview(false);
    copy.current?.scrollIntoView({ block: "nearest" });
    copy.current?.focus({ preventScroll: true });
  };

  return <>
    <div className={css.pageComposer}>
      <div className={css.pageBrief}>
        <label>{t("workspaceField_title")}
          <input required value={value.title} maxLength={180} disabled={busy}
            onChange={event => onChange({ ...value, title: event.target.value })}/>
        </label>
        <div className={css.pageAssistant}>
          <label>{t("wpPageBrief")}
            <textarea rows={5} value={value.instruction} maxLength={2000} disabled={busy}
              placeholder={t("wpPagePrompt")} onChange={event => onChange({ ...value, instruction: event.target.value })}/>
          </label>
          <button type="button" className={css.aiTrigger} disabled={!titleReady || busy || (!recover && !canGenerate)} onClick={() => void generate()}>
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 3c0 6-2 9-8 9 6 0 8 3 8 9 0-6 2-9 8-9-6 0-8-3-8-9z M19 2v6 M16 5h6"/>
            </svg>
            {t(recover ? (generating ? "workspaceLoading" : "connectionRetry") : (generating ? "workspaceGenerating" : "wpPageGenerate"))}{!recover && price}
          </button>
          {credits}
        </div>
      </div>
      <div className={css.pageCopy} ref={copy} tabIndex={-1}>
        <div className={css.pageTools}>
          <div className={css.kindTabs}>
            <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>{t("wpEdit")}</button>
            <button type="button" aria-pressed={preview} disabled={!value.content.trim()} onClick={() => setPreview(true)}>{t("wpPagePreview")}</button>
          </div>
          {!preview && <button type="button" disabled={busy} onClick={toggleHeading}>{t("wpPageHeading")}</button>}
          {previous && <button type="button" disabled={busy} onClick={() => {
            onChange({ ...previous, instruction: value.instruction });
            setPrevious(null);
            setPreview(false);
          }}>{t("wpPageUndo")}</button>}
        </div>
        {preview ? <Outline {...value}/> : <>
          <label>{t("workspaceField_excerpt")}
            <textarea rows={2} maxLength={500} disabled={busy} value={value.excerpt}
              onChange={event => onChange({ ...value, excerpt: event.target.value })}/>
          </label>
          <label className={css.pageBody}>{t("workspaceField_content")}
            <textarea ref={body} rows={8} required maxLength={20000} disabled={busy} value={value.content} placeholder={t("wpPageFormat")}
              onChange={event => onChange({ ...value, content: event.target.value })}/>
          </label>
        </>}
        {invalidText && <p role="alert">{t("wpPageTextOnly")}</p>}
      </div>
    </div>
    <footer className={css.actions}>
      <p>{t("wpPageHint")}</p>
      <button type="button" disabled={busy || invalidText || !titleReady || !value.content.trim()} className={css.ctaButton}
        onClick={onSave}>{t(saving ? "workspaceApplying" : "wpPageSave")}</button>
    </footer>
  </>;
}
