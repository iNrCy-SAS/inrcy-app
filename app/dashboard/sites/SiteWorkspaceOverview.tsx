import type { Ref } from "react";
import { useTranslations } from "next-intl";
import { SITE_PATHS, type SitePath } from "./sitePreparation";
import css from "./SiteWorkspaceOverview.module.css";

function PathArtwork({ path }: { path: SitePath }) {
  return <span className={css.artwork} aria-hidden="true">
    {path === "connect" ? <span className={css.connection}>
      <span className={css.browser}><span className={css.terrace} /></span>
      <span className={css.wordpress} />
    </span> : path === "import" ? <span className={css.archive}>
      <span className={css.fileHtml}>HTML</span><span className={css.fileZip}>ZIP</span>
      <span className={css.folder} />
    </span> : <span className={css.creation}>
      <span className={css.browser}><span className={css.sample} /></span>
      <span className={css.dna} />
    </span>}
  </span>;
}

export default function SiteWorkspaceOverview({ headingRef, busy, onSelect }: {
  headingRef: Ref<HTMLHeadingElement>; busy: boolean; onSelect: (path: SitePath) => void;
}) {
  const t = useTranslations("dashboard.siteWorkspace");
  const content = {
    connect: [t("overviewConnectTitle"), t("overviewConnectDescription"), t("overviewConnectAction")],
    import: [t("overviewImportTitle"), t("overviewImportDescription"), t("overviewImportAction")],
    create: [t("overviewCreateTitle"), t("overviewCreateDescription"), t("overviewCreateAction")],
  } satisfies Record<SitePath, [string, string, string]>;
  return <section className={css.overview} aria-labelledby="site-overview-title" data-site-overview>
    <div className={css.frame}>
      <h2 id="site-overview-title" ref={headingRef} tabIndex={-1}>{t("overviewNavigation")}</h2>
      <div className={css.cards}>{SITE_PATHS.map(path => {
        const [title, description, action] = content[path];
        return <button key={path} type="button" className={css.card} data-site-choice={path} disabled={busy}
          aria-labelledby={`site-choice-title-${path}`} aria-describedby={`site-choice-description-${path}`} onClick={() => onSelect(path)}>
          <PathArtwork path={path} />
          <span className={css.body}>
            <strong id={`site-choice-title-${path}`}>{title}</strong>
            <span id={`site-choice-description-${path}`}>{description}{path === "create" && <small>{t("creationPrestigePrice")}</small>}</span>
          </span>
          <span className={css.action}>{action}<span aria-hidden="true">→</span></span>
        </button>;
      })}</div>
    </div>
  </section>;
}
