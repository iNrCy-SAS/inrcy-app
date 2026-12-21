import type { SiteGeneratedImage } from "./generationContracts";
import type { SiteDesignSystem } from "./siteDesignSystems";
import { staticSiteEscape as escape } from "./siteStaticRendererV1";

/** Navigation uses native fragment links and works in previews and on the static host. */
export function siteGalleryControls(images: SiteGeneratedImage[], target: (index: number) => string, label: string, system: SiteDesignSystem | null): string {
  const filmstrip = system?.pages === 6;
  const links = images.map((image, index) => {
    const name = label + " " + (index + 1);
    const contents = filmstrip ? `<img src="${escape(image.url)}" alt="${escape(image.alt)}" aria-hidden="true" width="68" height="48" loading="lazy" decoding="async">` : String(index + 1).padStart(2, "0");
    const accessibleName = system ? name + " — " + image.alt : name;
    return `<a href="#${target(index)}" data-inrcy-unguarded-navigation="true" aria-label="${escape(accessibleName)}">${contents}</a>`;
  });
  return `<nav class="inrcy-photo-controls" aria-label="${escape(label)}"${filmstrip ? ' data-filmstrip' : ''}>${links.join("")}</nav>`;
}
