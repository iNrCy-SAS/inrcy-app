"use client";

import { useTranslations } from "next-intl";
import styles from "../dashboard.module.css";

export type CampaignInstructionField = { value: string; onChange: (value: string) => void };

export default function CampaignInstruction({ value, onChange }: CampaignInstructionField) {
  const t = useTranslations("growth");
  return (
    <label className={styles.campaignInstruction}>
      <span>{t("campaign_instruction")}</span>
      <textarea
        aria-label={t("campaign_instruction")}
        placeholder={t("campaign_instruction_hint")}
        title={value.trim() ? t("campaign_instruction_hint") : t("campaign_free_required")}
        value={value}
        maxLength={2000}
        rows={2}
        onChange={event => onChange(event.target.value)}
      />
    </label>
  );
}
