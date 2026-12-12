import type { SiteGeneratedProject } from "./generationContracts";
import { staticSiteStylesFor } from "./siteStaticStyles";
import { resolveSiteDesignSystem } from "./siteDesignSystems";
import { SITE_FONT_FILES } from "./siteAssetNames";
import sansLatin from "./siteTypography/dmsans-latin";
import sansLatinExt from "./siteTypography/dmsans-latin-ext";
import editorialLatin from "./siteTypography/cormorantgaramond-latin";
import editorialLatinExt from "./siteTypography/cormorantgaramond-latin-ext";
import fontNotice from "./siteTypography/notice";

const pageReset = "html{color-scheme:light}body{margin:0}\n";
const fontStyles: Record<(typeof SITE_FONT_FILES)[number], string> = {
  "type-sans.css": [fontNotice, sansLatinExt, sansLatin].join("\n"),
  "type-editorial.css": [fontNotice, editorialLatinExt, editorialLatin].join("\n"),
};
const fontImports = SITE_FONT_FILES.map(name => `@import url("./${name}");`).join("\n");

/** Separate, immutable stylesheets. Font data stays local on the site's own host. */
export function siteStyleAssets(project: SiteGeneratedProject) {
  if (!resolveSiteDesignSystem(project)) {
    return [{ path: "assets/site.css", content: pageReset + staticSiteStylesFor(project) }];
  }
  return [
    { path: "assets/site.css", content: fontImports + "\n" + pageReset + staticSiteStylesFor(project, false) },
    ...SITE_FONT_FILES.map(name => ({ path: `assets/${name}`, content: fontStyles[name] })),
  ];
}
