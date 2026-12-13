"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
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

function ShareButton({ label, disabled, shareId, delta, onStep }: {
  label: string;
  disabled: boolean;
  shareId: string;
  delta: -1 | 1;
  onStep: () => void;
}) {
  const [pressed, setPressed] = useState(false);
  const repeated = useRef(false);
  const repeat = useEffectEvent(() => {
    repeated.current = true;
    onStep();
  });

  useEffect(() => {
    if (!pressed) return;
    const release = () => setPressed(false);
    let timer: number;
    function tick() {
      repeat();
      timer = window.setTimeout(tick, 85);
    }
    if (!disabled) timer = window.setTimeout(tick, 420);
    window.addEventListener("blur", release);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("blur", release);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [pressed, disabled]);

  return (
    <button type="button" aria-label={label} aria-describedby={shareId} disabled={disabled}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        repeated.current = false;
        setPressed(true);
      }}
      onPointerLeave={() => setPressed(false)}
      onClick={event => {
        // A held pointer already applied its last step. Keyboard activation still clicks once.
        if (!event.detail || !repeated.current) onStep();
      }}
    >{delta < 0 ? "−" : "+"}</button>
  );
}

export default function AgentPublicationMediaMix({ value, onChange, disabled }: Props) {
  const t = useTranslations("agent");
  const percent = new Intl.NumberFormat(useLocale(), { style: "percent" });
  const selectedCount = INR_AGENT_PUBLICATION_MEDIA_CHOICES.filter(choice => value[choice] > 0).length;
  const maximum = 101 - selectedCount;

  return (
    <fieldset className={styles.formats} disabled={disabled} aria-labelledby="agent-media-mix-title" aria-describedby="agent-media-mix-hint">
      {INR_AGENT_PUBLICATION_MEDIA_CHOICES.map(choice => {
        const share = value[choice];
        const selected = share > 0;
        const adjustable = selected && selectedCount > 1 && !disabled;
        const shareId = `agent-media-share-${choice}`;
        const label = t(labelKeys[choice]);
        const formatted = percent.format(share / 100);
        const setShare = (next: number) => onChange(setInrAgentPublicationMediaPercent(value, choice, next));
        return (
          <div className={styles.format} key={choice} data-selected={selected}>
            <label className={styles.choice}>
              <input type="checkbox" checked={selected} disabled={selected && selectedCount === 1}
                aria-describedby={shareId}
                onChange={event => onChange(toggleInrAgentPublicationMediaChoice(value, choice, event.currentTarget.checked))} />
              <span>{label}</span>
            </label>
            <div className={styles.stepper}>
              <ShareButton delta={-1} label={t("publication_media_decrease", { format: label })} shareId={shareId}
                disabled={!adjustable || share <= 1} onStep={() => setShare(share - 1)} />
              <span className={styles.percent} id={shareId} role="spinbutton"
                aria-label={t("publication_media_share", { format: label })} aria-disabled={!adjustable}
                aria-valuemin={selected ? 1 : 0} aria-valuemax={selected ? maximum : 0}
                aria-valuenow={share} aria-valuetext={formatted} tabIndex={adjustable ? 0 : -1}
                onKeyDown={event => {
                  if (!adjustable || event.altKey || event.ctrlKey || event.metaKey) return;
                  const steps: Record<string, number> = {
                    ArrowUp: share + 1, ArrowRight: share + 1, ArrowDown: share - 1, ArrowLeft: share - 1,
                    PageUp: share + 10, PageDown: share - 10, Home: 1, End: maximum,
                  };
                  if (!Object.hasOwn(steps, event.key)) return;
                  event.preventDefault();
                  setShare(steps[event.key]);
                }}
              >{formatted}</span>
              <ShareButton delta={1} label={t("publication_media_increase", { format: label })} shareId={shareId}
                disabled={!adjustable || share >= maximum} onStep={() => setShare(share + 1)} />
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}
