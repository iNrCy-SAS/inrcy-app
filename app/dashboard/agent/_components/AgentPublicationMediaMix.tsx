"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  INR_AGENT_PUBLICATION_MEDIA_CHOICES,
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
  librarySingle: "publication_media_library_single",
  libraryVideo: "publication_media_library_video",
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
      <div className={styles.row}>
        {INR_AGENT_PUBLICATION_MEDIA_CHOICES.map(choice => {
          const share = value[choice] ?? 0;
          const selected = share > 0;
          const shareId = `agent-media-share-${choice}`;
          return (
            <div className={styles.format} key={choice} data-selected={selected}
              onFocus={event => {
                // Some browsers leave a partially visible checkbox and its share clipped after Tab.
                if (event.target.matches(":focus-visible")) event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
              }}>
              <label className={styles.choice}>
                <input type="checkbox" checked={selected} disabled={selected && selectedCount === 1}
                  aria-describedby={shareId}
                  onChange={event => onChange(toggleInrAgentPublicationMediaChoice(value, choice, event.currentTarget.checked))} />
                <span>{t(labelKeys[choice])}</span>
              </label>
              <span className={styles.percent} id={shareId}>{percent.format(share / 100)}</span>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
