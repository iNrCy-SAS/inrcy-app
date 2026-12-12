"use client";

import { useTranslations } from "next-intl";
import css from "./SiteEditFeedback.module.css";

export default function SiteEditFeedback({ status, location }: {
  status: "working" | "verified";
  location: "wordpress" | "preview";
}) {
  const t = useTranslations("dashboard.siteWorkspace");
  return <p className={css.feedback} data-site-edit-status={status} role="status" aria-live="polite" aria-atomic="true">
    <span className={css.mark} aria-hidden="true">{status === "verified" ? "✓" : "…"}</span>
    <span><strong>{t(status === "verified" ? "siteEditVerified" : "quickApplying")}</strong>
      {status === "verified" && <small>{t(location === "wordpress" ? "siteEditOnWordPress" : "siteEditInPreview")}</small>}
    </span>
  </p>;
}
