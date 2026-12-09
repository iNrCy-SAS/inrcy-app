"use client";

import type { CSSProperties } from "react";
import { useTranslations } from "next-intl";
import type { SiteGeneratedProject, SiteGeneratedPageId } from "@/lib/sites/generationContracts";
import { generatedAccentText } from "./siteGeneratedProject";
import css from "./SiteGenerationExperience.module.css";

type Props = { project: SiteGeneratedProject; pageId: SiteGeneratedPageId; sectionIndex: number; onPageChange: (id: SiteGeneratedPageId) => void; mode: "preview" | "text" | "seo"; device: "desktop" | "mobile"; domain?: string | null };
export default function SiteGeneratedPreview({ project, pageId, sectionIndex, onPageChange, mode, device, domain }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const page = project.pages.find(item => item.id === pageId) || project.pages[0];
  const section = page.sections[sectionIndex] || page.sections[0];
  const palette = { "--web-background": project.palette.background, "--web-surface": project.palette.surface, "--web-text": project.palette.text, "--web-accent": project.palette.accent, "--web-on-accent": generatedAccentText(project.palette.accent) } as CSSProperties;
  const action = () => onPageChange(section.cta?.action === "services" ? "services" : "contact");
  const image = project.visuals?.hero;
  const designTones = { editorial: "premium", organic: "warm", bold: "fun", precise: "direct", studio: "serious" } as const;
  const visualTone = project.design ? designTones[project.design] : project.tone;
  if (mode === "seo") {
    const meta = project.seo?.pages.find(item => item.id === page.id);
    const title = meta?.title || page.title;
    const description = meta?.description || Array.from(project.tagline || page.sections[0].body).slice(0, 160).join("");
    return <section className={css.seoPanel} aria-label={t("seoOpen")}><h3>{t("seoReady")}</h3><div className={css.seoSnippet}><small>{domain || project.title}</small><strong>{title}</strong><p>{description}</p></div><div className={css.seoFacts}><span>{t("seoTitles")}</span><span>{t("seoCanonical")}</span><span>Sitemap</span><span>{t("seoStructured")}</span></div><p>{t("seoNoindex")}</p></section>;
  }
  if (mode === "text") return <section className={css.copyPanel} aria-label={t("generationTexts")}><h3>{section.title}</h3><label htmlFor="generated-section-copy">{t("generationBody")}</label><textarea id="generated-section-copy" readOnly value={[section.body, ...section.items.map(item => "• " + item), section.cta?.label].filter(Boolean).join("\n\n")} /><small>{t("generationUnpublished")}</small></section>;
  return <section className={css.previewFrame} data-device={device} data-tone={visualTone} aria-label={t("generationPreview")} style={palette}>
    <div className={css.browserChrome}><span aria-hidden="true"><i /><i /><i /></span><small>{domain ? domain + " · " + t("generationPreview") : project.title}</small><b aria-hidden="true">↗</b></div>
    <div className={css.webPage}>
      <header className={css.webHeader}><strong><span aria-hidden="true">{Array.from(project.title)[0]}</span>{project.title}</strong><nav aria-label={t("generationPage")}>{project.pages.map(item => <button key={item.id} type="button" aria-current={page.id === item.id ? "page" : undefined} onClick={() => onPageChange(item.id)}>{t(`creationOption_${item.id}`)}</button>)}</nav></header>
      <article className={css.webSection} data-kind={section.type}>
        <div className={css.webContent}><span className={css.webEyebrow}>{project.title}</span><h2>{section.title}</h2><p>{section.body}</p>
          {section.items.length ? <ul className={css.webItems}>{section.items.map((item, index) => <li key={index}><span aria-hidden="true">✦</span>{item}</li>)}</ul> : null}
          {section.type === "contact" ? <div className={css.webContact}><span>{project.contact.email}</span><span>{project.contact.phone}</span>{!project.contact.email && !project.contact.phone ? <small>{t("generationNoContact")}</small> : null}</div> : null}
          {section.cta ? <button className={css.webCta} type="button" onClick={action}>{section.cta.label}<span aria-hidden="true">↗</span></button> : null}
        </div>
        <div className={css.webVisual} data-photo={Boolean(image)} aria-hidden={image ? undefined : true}>{image ? (
          // Stable account-owned image URL validated by the Sites parser; this is a scaled website preview.
          <img className={css.webPhotograph} src={image.url} alt={image.alt} width={image.width} height={image.height} decoding="async" />
        ) : <><div className={css.visualArch} /><div className={css.visualPlane}><span /><i /><i /><i /></div><div className={css.visualFloating}><i /><span /><span /></div><div className={css.visualSpark}>✦</div></>}</div>
      </article>
      <footer className={css.webFooter}><span>{project.title}</span><span>{t(`creationOption_${page.id}`)}</span></footer>
    </div>
  </section>;
}
