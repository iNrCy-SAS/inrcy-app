"use client";

import { useTranslations } from "next-intl";
import SiteWorkspaceLoading from "./SiteWorkspaceLoading";
import css from "./sites.module.css";

export default function Loading() {
  const t = useTranslations("dashboard.siteWorkspace");
  return <main className={css.routeLoading}>
    <SiteWorkspaceLoading label={t("title")} detail={t("workspaceLoading")} />
  </main>;
}
