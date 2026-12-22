import css from "./SiteWorkspaceLoading.module.css";

type Props = { label: string; detail?: string; compact?: boolean; className?: string };

/** A status for the current operation, without estimating progress or duration. */
export default function SiteWorkspaceLoading({label, detail, compact, className}: Props) {
  return <div className={[css.surface, className].filter(Boolean).join(" ")} data-site-workspace-loading
    data-compact={compact || undefined} role="status" aria-live="polite" aria-atomic="true">
    <div className={css.content}>
      <div className={css.art} aria-hidden="true">
        <div className={css.window}>
          <div className={css.chrome}><i/><i/><i/></div>
          <div className={css.layout}>
            <div className={css.lines}><i/><i/><i/><i/></div>
            <div className={css.picture}/>
          </div>
        </div>
        <svg className={css.spark} viewBox="0 0 42 46" fill="currentColor">
          <path d="M22 2C24 17 26 19 40 22C26 25 24 27 22 42C19 27 17 25 3 22C17 19 19 17 22 2Z"/>
          <path d="M6 0Q7 6 12 6Q7 7 6 13Q5 7 0 6Q5 6 6 0Z"/>
        </svg>
      </div>
      <div className={css.text}>
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
        <div className={css.trail} aria-hidden="true"/>
      </div>
    </div>
  </div>;
}
