"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import EditorLinkDialog from "./EditorLinkDialog";

type Props = { value: string; onChange: (value: string) => void; disabled?: boolean };

export default function AdDestinationLinkControl({ value, onChange, disabled }: Props) {
  const t = useTranslations("booster");
  const [open, setOpen] = useState(false);
  return <div data-ad-destination-link-control style={{ display: "grid", gap: 7, justifyItems: "start" }}>
    <button type="button" disabled={disabled} onClick={() => setOpen(true)}
      style={{ display: "inline-flex", alignItems: "center", gap: 7, minHeight: 36, padding: "7px 12px", borderRadius: 10, border: "1px solid rgba(125,211,252,.38)", background: "rgba(67,140,200,.14)", color: "#eaf6ff", font: "inherit", fontSize: 13, cursor: disabled ? "default" : "pointer" }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m10 13 4-4M8 16l-1 1a3.54 3.54 0 0 1-5-5l4-4a3.54 3.54 0 0 1 5 0M16 8l1-1a3.54 3.54 0 0 1 5 5l-4 4a3.54 3.54 0 0 1-5 0" transform="translate(0 1)" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
      {t("editor_ads_destination_link")}
    </button>
    <small style={{ color: "#b9c9df", fontSize: 12, lineHeight: 1.45 }}>{t("editor_ads_destination_hint")}</small>
    {open && <EditorLinkDialog initialUrl={value} httpsOnly hint={t("editor_ads_destination_hint")} invalidUrl={t("editor_ads_destination_invalid")}
      onCancel={() => setOpen(false)} onSave={url => { onChange(url); setOpen(false); }} />}
  </div>;
}
