"use client";

import { useId } from "react";
import AgentSettingsPopover from "./AgentSettingsPopover";
import styles from "./AgentSchedulePopover.module.css";

type ScheduleSlot = { day: string; time: string };

export default function AgentSchedulePopover(props: {
  label: string;
  dayLabel: string;
  timeLabel: string;
  slots: ScheduleSlot[];
  dayOptions: Array<{ value: string; label: string }>;
  timeOptions: readonly string[];
  fixedDays?: boolean;
  disabled?: boolean;
  onChange: (index: number, patch: { day?: string; time?: string }) => void;
}) {
  const id = useId();
  const groups = Array.from(new Set(props.slots.map(slot => slot.day))).map(day => ({
    day, slots: props.slots.flatMap((slot, index) => slot.day === day ? [{ ...slot, index }] : []),
  }));
  const multiple = groups.some(group => group.slots.length > 1);
  return <AgentSettingsPopover label={props.label} disabled={props.disabled}
    preferredWidth={multiple ? 560 : undefined}
    triggerClassName={styles.trigger} panelClassName={styles.popover}
    triggerContent={open => <>
      <span>{props.label}</span>
      <span className={styles.toggle} aria-hidden="true">{open ? "−" : "+"}</span>
    </>}>
    <div className={`${styles.heading} ${multiple ? styles.multipleHeading : ""}`} aria-hidden="true"><span>{props.dayLabel}</span><span>{props.timeLabel}</span></div>
    <div className={styles.rows}>
      {groups.map((group, groupIndex) => <div className={`${styles.row} ${multiple ? styles.multipleRow : ""}`} key={groupIndex}>
        <label className={styles.field} htmlFor={`${id}-day-${groupIndex}`}>
          <span className={styles.srOnly}>{props.dayLabel} {groupIndex + 1}</span>
          {props.fixedDays ? <output id={`${id}-day-${groupIndex}`} className={styles.fixedDay}>{props.dayOptions.find(option => option.value === group.day)?.label || group.day}</output>
            : <select id={`${id}-day-${groupIndex}`} value={group.day} disabled={props.disabled} onChange={event => props.onChange(group.slots[0].index, { day: event.target.value })}>
              {props.dayOptions.map(option => <option key={option.value} value={option.value}
                disabled={option.value !== group.day && groups.some(candidate => candidate.day === option.value)}>
                {option.label}
              </option>)}
            </select>}
        </label>
        <div className={styles.times} style={{ gridTemplateColumns: `repeat(${group.slots.length}, minmax(0, 1fr))` }}>
          {group.slots.map((slot, timeIndex) => <label className={styles.field} key={slot.index} htmlFor={`${id}-time-${slot.index}`}>
            {multiple ? <span className={styles.timeNumber} aria-hidden="true">{props.timeLabel} {timeIndex + 1}</span> : null}
            <span className={styles.srOnly}>{props.timeLabel} {slot.index + 1}</span>
            <select id={`${id}-time-${slot.index}`} value={slot.time} disabled={props.disabled} onChange={event => props.onChange(slot.index, { time: event.target.value })}>
              {props.timeOptions.map(time => <option key={time} value={time}
                disabled={time !== slot.time && group.slots.some(candidate => candidate.index !== slot.index && candidate.time === time)}>{time}</option>)}
            </select>
          </label>)}
        </div>
      </div>)}
    </div>
  </AgentSettingsPopover>;
}
