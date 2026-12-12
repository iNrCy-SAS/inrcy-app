import type { SiteGeneratedProject } from "./generationContracts";
import { staticSiteEscape as e } from "./siteStaticRendererV1";

const words = {
  fr: ["Notre zone d’intervention", "Explorer les zones", "Ouvrir dans Google Maps"],
  en: ["Where we work", "Explore our areas", "Open in Google Maps"],
  de: ["Unser Einsatzgebiet", "Gebiete erkunden", "In Google Maps öffnen"],
  es: ["Dónde trabajamos", "Explorar las zonas", "Abrir en Google Maps"],
  it: ["Dove operiamo", "Esplora le zone", "Apri in Google Maps"],
  nl: ["Ons werkgebied", "Ontdek de gebieden", "Openen in Google Maps"],
  pt: ["Onde trabalhamos", "Explorar as zonas", "Abrir no Google Maps"],
  th: ["พื้นที่ให้บริการของเรา", "สำรวจพื้นที่", "เปิดใน Google Maps"],
  zh: ["我们的服务区域", "探索服务区域", "在 Google 地图中打开"],
} as const;

/** Fixed provider searches from explicit public areas only: no address inference or synthetic map pins.
 * Closed native details keep lazy frames out of the viewport until the visitor chooses a territory. */
export function renderSiteAreaMap(project: SiteGeneratedProject): string {
  const areas = project.serviceAreas;
  if (!areas?.length) return "";
  const labels = words[project.language];
  return '<section class="inrcy-site-area-map" aria-labelledby="inrcy-area-map-title"><header class="inrcy-area-map-heading"><p class="inrcy-site-kicker">' + e(labels[1]) + '</p><h2 id="inrcy-area-map-title">' + e(labels[0]) + '</h2></header><div class="inrcy-area-map-list">'
    + areas.map((area, index) => {
      const place = /^(?:france\s+enti[èe]re|toute\s+la\s+france)$/iu.test(area.normalize("NFC")) ? "France" : area;
      const url = "https://www.google.com/maps?q=" + encodeURIComponent(place);
      return '<details name="inrcy-site-area"><summary><span aria-hidden="true">' + String(index + 1).padStart(2, "0") + '</span>' + e(area) + '<span aria-hidden="true">↗</span></summary><div class="inrcy-area-map-panel"><iframe src="' + e(url + "&output=embed") + '" title="' + e(area + " — Google Maps") + '" loading="lazy" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups" width="1200" height="480"></iframe><a href="' + e(url) + '" target="_blank" rel="noopener noreferrer">' + e(labels[2]) + ' ↗</a></div></details>';
    }).join("") + '</div></section>';
}
