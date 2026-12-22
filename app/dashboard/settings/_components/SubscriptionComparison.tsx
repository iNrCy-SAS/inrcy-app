"use client";

import { useTranslations } from "next-intl";
import { getAiMediaMonthlyCredits, type AiMediaEdition } from "@/lib/aiMediaPlanLimits";
import { STANDARD_BONUS_CHANNEL_KEYS, STANDARD_PUBLICATION_CHANNEL_KEYS } from "@/lib/dashboardEdition";
import compactStyles from "./subscriptionWorkspace.module.css";
import offerStyles from "./settingsContentLayout.module.css";

export function SubscriptionPlanFeatures({ edition, monthlyCredits, unlimited = false }: { edition: AiMediaEdition; monthlyCredits?: number | null; unlimited?: boolean }) {
  const t = useTranslations("settings");
  const mediaT = useTranslations("media");
  const styles = offerStyles;
  const credits = monthlyCredits === undefined ? getAiMediaMonthlyCredits(edition) : monthlyCredits;
  const standard = getAiMediaMonthlyCredits("standard");
  const basicRows = [
    ["Booster", t("subscription_publication_channels", { count: STANDARD_PUBLICATION_CHANNEL_KEYS.length })],
    ["iNr’Assistant", t("subscription_basic_assistant")],
    ["iNrAgent IA", t("subscription_basic_no_agents")],
    ["iNr’ADN · IA", t("subscription_business_profile")],
    ["iNr’Badge · iNr’Stats", `${t("subscription_reputation")} · ${t("subscription_statistics")}`],
    ["iNr’Send", t("subscription_history")],
  ];
  const standardRows = [
    ["Booster", t("subscription_publication_channels", { count: STANDARD_PUBLICATION_CHANNEL_KEYS.length })],
    ["iNr’Assistant", t("subscription_standard_assistant")],
    ["iNrAgent IA", t("subscription_ai_agents_included", { count: 3 })],
    ["iNr’ADN · IA", t("subscription_business_profile")],
    ["iNr’Badge · iNr’Stats", `${t("subscription_reputation")} · ${t("subscription_statistics")}`],
    ["iNr’Send", t("subscription_history")],
  ];
  const premiumRows = [
    ["iNr’Assistant", t("subscription_premium_assistant")],
    ["iNrAgent IA", t("subscription_ai_agents_included", { count: 4 })],
    ["ADS", t("subscription_multichannel_ads")],
    ["iNr’CRM", t("subscription_customer_management")],
    ["iNr’Calendar", t("subscription_appointments")],
    ["Propulser · Fidéliser", `${t("subscription_email_campaigns")} · ${t("subscription_growth")}`],
  ];
  const rows = edition === "basic" ? basicRows : edition === "standard" ? standardRows : premiumRows;
  const baseCount = STANDARD_PUBLICATION_CHANNEL_KEYS.length + STANDARD_BONUS_CHANNEL_KEYS.length;
  const toolsLabel = t(edition === "basic" ? "subscription_basic_tools" : edition === "standard" ? "subscription_standard_tools" : "subscription_premium_tools");
  const toolsTable = <table className={styles.planTools} aria-label={toolsLabel}><tbody>
    <tr className={styles.studioRow}>
      <th scope="row"><span className={styles.studioName}>iNr’Studio</span><small>{t("subscription_creation")}</small></th>
      <td><div className={styles.studioMetrics}>
        <div><strong>{unlimited ? mediaT("ai_generator_unlimited") : credits ?? "—"}</strong><span>{t("subscription_media_month_label")}</span>
          {edition === "premium" && monthlyCredits === undefined && !unlimited ? <small>{t("subscription_studio_credit_gain", { count: (credits ?? 0) - standard })}</small> : null}
          <small>{t(edition === "basic" ? "subscription_basic_credit_hint" : "subscription_media_shared_hint")}</small>
        </div>
      </div></td>
    </tr>
    <tr>
      <th scope="row"><span className={styles.toolName}>{t("subscription_channels_total", { count: baseCount + (edition === "premium" ? 2 : 0) })}</span></th>
      <td>{edition === "premium" ? t("subscription_channels_premium", { count: baseCount }) : t("subscription_channels_base", { count: STANDARD_PUBLICATION_CHANNEL_KEYS.length })}</td>
    </tr>
    <tr>
      <th scope="row"><span className={styles.toolName}>{t("subscription_music")}</span></th>
      <td>{t(edition === "premium" ? "subscription_music_premium" : "subscription_music_browse")}</td>
    </tr>
    {rows.map(([name, benefit]) => <tr key={`${name}-${benefit}`}><th scope="row"><span className={styles.toolName}>{edition === "premium" && name !== "iNrAgent IA" && name !== "iNr’Assistant" ? <span className={styles.toolPlus} aria-hidden="true">+</span> : null}{name}</span></th><td>{benefit}</td></tr>)}
    </tbody></table>;
  return toolsTable;
}

export function SubscriptionQuotaSummary({ edition }: { edition: AiMediaEdition }) {
  const t = useTranslations("settings");
  const styles = compactStyles;
  const credits = getAiMediaMonthlyCredits(edition);
  const standard = getAiMediaMonthlyCredits("standard");
  return <div className={styles.quotaSummary}>
    <div className={styles.quotaStat}>
      <div><strong>{credits}</strong>{edition === "premium" ? <span className={styles.quotaGain}>+{credits - standard}</span> : null}</div>
      <span>{t("subscription_media_month_label")}</span>
      <small>{t(edition === "basic" ? "subscription_basic_credit_hint" : "subscription_media_shared_hint")}</small>
      <span>{t(edition === "premium" ? "subscription_music_premium" : "subscription_music_browse")}</span>
    </div>
  </div>;
}
