import { siteFranceContours } from "./siteFranceContours.generated";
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
  tr: ["Hizmet bölgemiz", "Bölgeleri keşfedin", "Google Haritalar’da aç"],
  zh: ["我们的服务区域", "探索服务区域", "在 Google 地图中打开"],
} as const;

/** Fixed provider searches from explicit public areas only: no address inference or synthetic map pins.
 * Closed native details keep lazy frames out of the viewport until the visitor chooses a territory. */
export function renderSiteAreaMap(project: SiteGeneratedProject, heading: "h2" | "h3" = "h2"): string {
  const areas = project.serviceAreas;
  if (!areas?.length) return "";
  if (project.designSystem) return illustratedTerritory(project, areas, heading);
  const labels = words[project.language];
  return '<section class="inrcy-site-area-map" aria-labelledby="inrcy-area-map-title"><header class="inrcy-area-map-heading"><p class="inrcy-site-kicker">' + e(labels[1]) + '</p><h2 id="inrcy-area-map-title">' + e(labels[0]) + '</h2></header><div class="inrcy-area-map-list">'
    + areas.map((area, index) => {
      const place = /^(?:france\s+enti[èe]re|toute\s+la\s+france)$/iu.test(area.normalize("NFC")) ? "France" : area;
      const url = "https://www.google.com/maps?q=" + encodeURIComponent(place);
      return '<details name="inrcy-site-area"><summary><span aria-hidden="true">' + String(index + 1).padStart(2, "0") + '</span>' + e(area) + '<span aria-hidden="true">↗</span></summary><div class="inrcy-area-map-panel"><iframe src="' + e(url + "&output=embed") + '" title="' + e(area + " — Google Maps") + '" loading="lazy" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups" width="1200" height="480"></iframe><a href="' + e(url) + '" target="_blank" rel="noopener noreferrer">' + e(labels[2]) + ' ↗</a></div></details>';
    }).join("") + '</div></section>';
}


const schematic = { fr:"Illustration schématique", en:"Schematic illustration", de:"Schematische Darstellung", es:"Ilustración esquemática", it:"Illustrazione schematica", nl:"Schematische illustratie", pt:"Ilustração esquemática", th:"ภาพประกอบแบบสังเขป", tr: "Şematik gösterim", zh:"示意图" };
const normalize = (label: string) => label.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’']/gu," ").replace(/[-–—]/gu," ").replace(/\s+/gu," ").trim();

function frenchContour(label: string) {
  const clean = normalize(label);
  const scope = /^(region|departement)(?:\s+|$)/u.exec(clean);
  const name = (scope ? clean.slice(scope[0].length).replace(/^(?:de la |de l |du |des |de |d )/u,"") : clean).trim();
  const qualified = /^(.+?)\s*\((\d{2,3}|2[ab])\)$/u.exec(name);
  const code = qualified?.[2] ?? (scope && /^(?:\d{2,3}|2[ab])$/u.test(name) ? name : "");
  const place = qualified?.[1] ?? (code ? "" : name);
  return siteFranceContours.find(([kind,officialCode,officialName,ambiguous]) => {
    if (scope && kind !== (scope[1] === "region" ? "region" : "department")) return false;
    if (code && officialCode.toLowerCase() !== code) return false;
    if (!scope && !code && ambiguous) return false;
    const expected = normalize(officialName);
    return Boolean(place || code) && (!place || expected === place || Boolean(scope) && expected.replace(/^(?:la |le |les )/u, "") === place);
  });
}

function contourPlate(entries: NonNullable<ReturnType<typeof frenchContour>>[]) {
  const columns = Math.min(2,entries.length), width = columns * 310, height = Math.ceil(entries.length / columns) * 234;
  const tiles = entries.map((contour, index) => {
    const [kind, code, name, , path] = contour;
    const x=(index%columns)*310, y=Math.floor(index/columns)*234;
    return '<g transform="translate('+x+' '+y+')" data-territory-kind="'+kind+'" data-territory-code="'+code+'"><g transform="translate(57 3) scale(.77)" fill-rule="evenodd">'
      +'<path d="'+path+'" fill="var(--site-accent)" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="'+path+'" fill="url(#inrcy-territory-lines)"/></g>'
      +'<text x="155" y="221" text-anchor="middle" fill="currentColor" font-family="sans-serif" font-size="16">'+e(name)+'</text></g>';
  }).join("");
  return '<svg aria-hidden="true" focusable="false" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'" xmlns="http://www.w3.org/2000/svg"><defs><pattern id="inrcy-territory-lines" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)"><path d="M0 0H12" fill="none" stroke="var(--site-button-text)" stroke-width="1.4" opacity=".48"/></pattern></defs><rect width="100%" height="100%" fill="var(--site-surface)"/>'+tiles+'</svg>';
}

// An engraved silhouette for nationwide France, a landscape for other areas.
// The accompanying text is the authoritative coverage. No guessed boundaries, positions or distances.
function illustratedTerritory(project: SiteGeneratedProject, areas: string[], heading: "h2" | "h3"): string {
  const isFrance = areas.some(area => /^(?:france|france entiere|toute la france|france metropolitaine)$/u.test(area.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase()));
  const silhouette = "M322 60 345 54 361 68 386 73 403 87 425 91 442 103 467 109 458 133 449 145 448 163 433 182 437 194 427 208 441 223 431 234 443 246 431 259 411 261 390 276 366 271 341 264 322 270 308 285 290 280 266 282 241 274 211 266 204 253 213 233 218 198 217 172 208 157 204 143 187 134 184 125 163 117 153 113 158 105 145 103 159 95 184 95 195 104 213 101 231 106 232 92 227 74 239 77 245 92 262 93 278 89 275 83 295 76 307 75 318 67Z M450 260 454 254 454 270 462 276 458 292 451 301 445 292 446 281 442 274 449 269Z";
  const landscape = "M0 228Q60 185 104 197T211 166Q273 135 337 158T449 139Q507 102 640 122V340H0Z";
  const bands = Array.from({length:11}, (_, i) => '<path transform="translate(0 '+(i*15)+')" d="M-20 66C92 6 135 117 215 78S302 22 367 57 446 132 518 81 594 52 677 58"/>').join("");
  const subject = isFrance ? silhouette : landscape;
  const sun = isFrance ? "" : '<circle cx="427" cy="99" r="37" fill="var(--site-accent)" opacity=".72"/>';
  const drawing = '<svg aria-hidden="true" focusable="false" width="640" height="340" viewBox="0 0 640 340" xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="inrcy-territory-ink"><path d="'+subject+'"/></clipPath></defs>'
    +'<rect width="640" height="340" fill="var(--site-surface)"/><g fill="none" stroke="currentColor" opacity=".12">'+bands+'</g>'+sun
    +'<path d="'+subject+'" fill="var(--site-accent)"/><g clip-path="url(#inrcy-territory-ink)" fill="none" stroke="var(--site-button-text)" stroke-width="1.6" opacity=".52">'+bands+'</g>'
    +'<path d="'+subject+'" fill="none" stroke="currentColor" opacity=".65" stroke-width="1.4" stroke-linejoin="round"/></svg>';

  const mapped = areas.flatMap(label => {
    const contour = frenchContour(label);
    return contour ? [contour] : [];
  });
  const illustration = '<figure style="margin:0">'+drawing+'<figcaption><small>'+e(schematic[project.language])+'</small></figcaption></figure>';
  const plate = mapped.length ? contourPlate(mapped) : "";
  const credit = mapped.length ? '<small><a href="https://github.com/gregoiredavid/france-geojson" target="_blank" rel="noopener noreferrer">IGN ADMIN EXPRESS COG 2018 · Grégoire David</a> · <a href="https://www.etalab.gouv.fr/licence-ouverte-open-licence/" target="_blank" rel="noopener noreferrer">Licence Ouverte</a></small>' : "";
  return '<section class="inrcy-territory" aria-labelledby="inrcy-area-map-title"><div class="inrcy-territory-art">'+plate+(mapped.length<areas.length?illustration:"")+'</div><div><'+heading+' id="inrcy-area-map-title">'+e(words[project.language][0])+'</'+heading+'><ul>'+areas.map(area=>'<li>'+e(area)+'</li>').join("")+'</ul>'+credit+'</div></section>';
}
