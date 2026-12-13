"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  INR_AGENT_PUBLICATION_MEDIA_CHOICES,
  setInrAgentPublicationMediaPercent,
  toggleInrAgentPublicationMediaChoice,
  type InrAgentPublicationMediaChoice,
  type InrAgentPublicationMediaMix,
} from "@/lib/inrAgentPublicationMediaMix";
import styles from "./AgentPublicationMediaMix.module.css";

const labelKeys = {
  singleImage: "publication_media_single_image",
  carousel3: "publication_media_carousel",
  carousel5: "publication_media_five_images",
  video8s: "publication_media_video",
  imageBank: "preferred_media_bank",
} as const satisfies Record<InrAgentPublicationMediaChoice, string>;

type Props = {
  value: InrAgentPublicationMediaMix;
  onChange: (value: InrAgentPublicationMediaMix) => void;
  disabled: boolean;
};

export default function AgentPublicationMediaMix({ value, onChange, disabled }: Props) {
  const t = useTranslations("agent");
  const percent = new Intl.NumberFormat(useLocale(), { style: "percent" });
  const selectedCount = INR_AGENT_PUBLICATION_MEDIA_CHOICES.filter(choice => value[choice] > 0).length;

  return (
    <fieldset className={styles.formats} disabled={disabled} aria-labelledby="agent-media-mix-title" aria-describedby="agent-media-mix-hint">
      {INR_AGENT_PUBLICATION_MEDIA_CHOICES.map(choice => {
        const selected = value[choice] > 0;
        const label = t(labelKeys[choice]);
        const formatted = percent.format(value[choice] / 100);
        return (
          <div className={styles.row} key={choice} data-selected={selected}>
            <label className={styles.choice}>
              <input type="checkbox" checked={selected} disabled={selected && selectedCount === 1}
                aria-describedby={`agent-media-share-${choice}`}
                onChange={event => onChange(toggleInrAgentPublicationMediaChoice(value, choice, event.currentTarget.checked))} />
              <span>{label}</span>
            </label>
            {selected && selectedCount > 1 && (
              <input className={styles.slider} type="range" min={1} max={101 - selectedCount} step={1}
                value={value[choice]} aria-label={t("publication_media_share", { format: label })} aria-valuetext={formatted}
                onChange={event => onChange(setInrAgentPublicationMediaPercent(value, choice, event.currentTarget.valueAsNumber))} />
            )}
            <span className={styles.percent} id={`agent-media-share-${choice}`}>{formatted}</span>
          </div>
        );
      })}
    </fieldset>
  );
}
