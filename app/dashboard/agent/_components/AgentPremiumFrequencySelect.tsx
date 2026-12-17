"use client";

import { useId, type KeyboardEvent } from "react";
import DashboardPremiumCrown from "../../_components/DashboardPremiumCrown";
import AgentSettingsPopover from "./AgentSettingsPopover";
import styles from "./AgentPremiumFrequencySelect.module.css";

type Option = { value: string; label: string; disabled: boolean; badge?: "option" };

function navigateOptions(event: KeyboardEvent<HTMLDivElement>) {
  const { key } = event;
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;

  const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
  if (!options.length) return;
  event.preventDefault();

  const focused = options.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLButtonElement);
  if (key === "Home") options[0].focus();
  else if (key === "End") options.at(-1)?.focus();
  else if (focused < 0) options[key === "ArrowDown" ? 0 : options.length - 1].focus();
  else options[(focused + (key === "ArrowDown" ? 1 : -1) + options.length) % options.length].focus();
}

export default function AgentPremiumFrequencySelect({ label, value, options, onChange, preserveLockedValue = false, action }: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  preserveLockedValue?: boolean;
  action?: { label: string; replacesLockedValue?: string; onOpen: () => void };
}) {
  const id = useId();
  const selected = options.find(option => (!option.disabled || preserveLockedValue) && option.value === value)
    ?? options.find(option => !option.disabled);

  return (
    <div className={styles.field}>
      <span id={`${id}-label`}>{label}</span>
      <AgentSettingsPopover
        label={label}
        labelledBy={`${id}-label ${id}-value`}
        triggerClassName={styles.trigger}
        panelClassName={styles.panel}
        triggerContent={<span id={`${id}-value`}>{selected?.label}</span>}
      >
        {(close) => (
          <div className={styles.options} onKeyDown={navigateOptions}>
            <div aria-labelledby={`${id}-label`} role="listbox">
              {options.map(option => option.disabled && option.value === action?.replacesLockedValue ? null : (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={option === selected}
                  tabIndex={-1}
                  disabled={option.disabled}
                  data-popover-initial-focus={option === selected && !option.disabled ? "" : undefined}
                  className={styles.option}
                  onClick={() => {
                    if (option.value !== value) onChange(option.value);
                    close();
                  }}
                >
                  <span>{option.label}</span>
                  {option.disabled && option.badge !== "option" ? <DashboardPremiumCrown className={styles.crown} /> : null}
                </button>
              ))}
            </div>
            {action && (
              <button
                type="button"
                aria-haspopup="dialog"
                className={`${styles.option} ${styles.action}`}
                onClick={() => { close(); action.onOpen(); }}
              >
                <span>{action.label}</span>
                <span className={styles.addon} aria-hidden="true">{action.replacesLockedValue ? "+" : "›"}</span>
              </button>
            )}
          </div>
        )}
      </AgentSettingsPopover>
    </div>
  );
}
