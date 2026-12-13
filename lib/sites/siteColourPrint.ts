import type { SiteDesignSystem } from "./siteDesignSystems";
import { authentiqueColourPrint } from "./siteAuthentiqueColourPrint";
import { dynamiqueColourPrint } from "./siteDynamiqueColourPrint";
import { luxeColourPrint } from "./siteLuxeColourPrint";
import { editionCoverStyles } from "./siteEditionCovers";

const canvas = `
#inrcy-site-main[data-print-edition]{
  --site-bg:var(--print-paper);--site-text:var(--print-paper-ink);--site-rule:color-mix(in srgb,var(--print-paper-ink) 32%,var(--print-paper));
  color:var(--print-paper-ink);background:var(--print-paper);border-image:linear-gradient(var(--print-paper) 0 0) fill 0//0 100vw
}
`;

export function siteColourPrintStyles(system: SiteDesignSystem, illustrated: boolean): string {
  if (!illustrated) return canvas + `
#inrcy-site-main>.inrcy-system-opening:not([data-local-surface]){background:var(--print-solid);color:var(--print-solid-ink);padding-inline:var(--site-edge)}
#inrcy-site-main>.inrcy-cover:not([data-local-surface]){--block-bg:var(--print-dark);--block-text:var(--print-dark-ink)}
`;
  const styles = {luxe:luxeColourPrint, dynamique:dynamiqueColourPrint, authentique:authentiqueColourPrint};
  return canvas + styles[system.style](system) + editionCoverStyles(system.id);
}
