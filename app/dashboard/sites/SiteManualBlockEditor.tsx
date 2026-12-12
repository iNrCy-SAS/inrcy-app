"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { SiteGeneratedCtaAction, SiteGeneratedSection } from "@/lib/sites/generationContracts";
import { SITE_LONG_FORM_SECTION_LIMITS } from "@/lib/sites/siteProjectLimits";
import css from "./SiteFullPreview.module.css";

type Props = {
  section: SiteGeneratedSection;
  heading: string;
  longForm: boolean;
  busy: boolean;
  onSave: (fields: Pick<SiteGeneratedSection, "title" | "body" | "items" | "cta">) => Promise<boolean>;
};

const destinations = {
  contact: "creationOption_contact",
  services: "creationOption_services",
  quote: "creationOption_request_quote",
  booking: "creationOption_book",
} as const;

export default function SiteManualBlockEditor({ section, heading, longForm, busy, onSave }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const [title, setTitle] = useState(heading);
  const [body, setBody] = useState(section.body);
  const [items, setItems] = useState(section.items.join("\n"));
  const [label, setLabel] = useState(section.cta?.label ?? "");
  const [action, setAction] = useState<SiteGeneratedCtaAction>(section.cta?.action ?? "contact");
  const [status, setStatus] = useState<"working" | "error" | null>(null);
  const lines = items.split("\n").map(line => line.trim()).filter(Boolean);
  const valid = title.trim().length > 0 && lines.length <= 6 && lines.every(line => line.length <= (longForm ? SITE_LONG_FORM_SECTION_LIMITS.item : 180));
  const changed = title !== heading || body !== section.body || items !== section.items.join("\n") || label !== (section.cta?.label ?? "") || Boolean(label.trim() && action !== section.cta?.action);
  return <fieldset className={css.manualFields} disabled={busy || status === "working"} onChange={() => setStatus(null)}>
    <label>{t("workspaceField_title")}<input value={title} required maxLength={120} onChange={event => setTitle(event.target.value)} /></label>
    <label>{t("workspaceField_content")}<textarea aria-label={t("workspaceField_content")} rows={4} value={body} maxLength={longForm ? SITE_LONG_FORM_SECTION_LIMITS.body : 1200} onChange={event => setBody(event.target.value)} /></label>
    <details><summary>{t("siteManualItems")}</summary><textarea aria-label={t("siteManualItems")} rows={3} value={items} onChange={event => setItems(event.target.value)} aria-invalid={!valid && Boolean(title.trim())} /></details>
    <details><summary>{t("siteManualActionLabel")}</summary>
      <label>{t("siteManualActionLabel")}<input maxLength={60} value={label} onChange={event => setLabel(event.target.value)} /></label>
      <label>{t("siteManualActionLink")}<select value={action} onChange={event => setAction(event.target.value as SiteGeneratedCtaAction)}>{(Object.keys(destinations) as SiteGeneratedCtaAction[]).map(key => <option key={key} value={key}>{t(destinations[key])}</option>)}</select></label>
    </details>
    {status === "error" && <p role="alert">{t("workspaceErrorContent")}</p>}
    <button type="button" className={css.primary} disabled={!changed || !valid} onClick={async () => {
      setStatus("working");
      try {
        const saved = await onSave({title:title.trim(), body, items:lines, cta:label.trim() ? {label:label.trim(),action} : null});
        setStatus(saved ? null : "error");
      } catch {
        setStatus("error");
      }
    }}>{t("save")}</button>
  </fieldset>;
}
