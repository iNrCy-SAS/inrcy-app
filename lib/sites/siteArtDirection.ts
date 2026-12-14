import type { SiteArtDirection, SiteArtDirectionV1, SiteArtDirectionV2, SiteGeneratedPage } from "./generationContracts";

/** These generated regions are outside the writable fields of an editorial block. */
export function siteBlockNamesSharedRegion(instruction: string): boolean {
  const active = instruction.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ı","i")
    .replace(/\b(?:ust ?bilgi|alt ?bilgi|ust menu|haberler bileseni)(?:yi|ye|ni|ne)?\s+(?:degistirmeden|degistirme|koru|dokunmadan|dokunma)\b/gu,"")
    .replace(/«[^»]*»|“[^”]*”|"[^"]*"/gu, "")
    .replace(/\b(?:sans (?:changer|modifier|toucher a)|(?:ne (?:change|modifie) pas)|garde|conserve|preserve|keep|without (?:changing|editing)|leave|without touching)\s+(?:(?:au|le|la|les|the|my|mon|ce|cette)\s+)*(?:pied[- ]de[- ]page|footer|widget|header|en[- ]?tete)(?:\s+intact)?/gu, "");
  return /\b(?:(?:ust ?bilgi|alt ?bilgi|ust menu|haberler bileseni)(?:yi|ye|ni|ne|nin)?|headers?|en[- ]?tete|kopftzeile|kopfzeile|cabecera|cabecalho|intestazione|koptekst|footer|pied[- ]de[- ]page|widgets?|module (?:d.)?actualites|fusszeile|pie de pagina|pie di pagina|voettekst|rodape)\b|页眉|页脚|小组件|ส่วนท้าย|ส่วนหัว|วิดเจ็ต/u.test(active);
}

export function siteSurfaceTint(background: string, accent: string): string {
  return "#" + [1, 3, 5].map(index => Math.round(Number.parseInt(background.slice(index, index + 2), 16) * .9 + Number.parseInt(accent.slice(index, index + 2), 16) * .1).toString(16).padStart(2, "0")).join("");
}

/** A finite art vocabulary: no CSS, HTML, external fonts, URLs, scripts, or model-built attributes. */
export const SITE_ART_CHOICES = {
  concept: ["editorial", "immersive", "graphic"],
  hero: ["split", "fullbleed", "editorial"],
  typography: ["serif-sans", "modern-sans", "architectural"],
  spacing: ["airy", "balanced", "compact"],
  grid: ["asymmetric", "even", "stacked"],
  rhythm: ["alternating", "progressive", "consistent"],
  imageFrame: ["soft", "arch", "square"],
  imagePosition: ["center", "top", "bottom"],
  detail: ["line", "outline", "minimal"],
} as const;
export const SITE_ART_LAYOUTS = ["split", "cards", "statement", "steps", "inset"] as const;
export const SITE_ART_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["version", ...Object.keys(SITE_ART_CHOICES), "sections"],
  properties: { version: { type: "integer", enum: [1] },
    ...Object.fromEntries(Object.entries(SITE_ART_CHOICES).map(([key, values]) => [key, { type: "string", enum: [...values] }])),
    sections: { type: "array", minItems: 3, maxItems: 6, items: { type: "object", additionalProperties: false, required: ["pageId", "layouts"], properties: {
      pageId: { type: "string", enum: ["home", "services", "about", "approach", "faq", "contact"] },
      layouts: { type: "array", minItems: 3, maxItems: 6, items: { type: "string", enum: [...SITE_ART_LAYOUTS] } },
    } } },
  },
};
export const SITE_ART_V2_CHOICES = {
  ...SITE_ART_CHOICES,
  hero: [...SITE_ART_CHOICES.hero, "panorama", "stacked"],
  header: ["minimal", "framed", "split"],
  signature: ["quiet", "contrast", "expressive"],
} as const;
export const SITE_ART_V2_LAYOUTS = [...SITE_ART_LAYOUTS, "bento", "showcase", "carousel", "diptych", "index", "accordion", "contact"] as const;
export const SITE_ART_V2_DENSITY = ["brief", "balanced", "detailed"] as const;
export const SITE_ART_V2_MEDIA = ["none", "feature", "gallery"] as const;
const artV2Schema = (layouts: readonly string[]) => ({
  type: "object", additionalProperties: false,
  required: ["version", ...Object.keys(SITE_ART_V2_CHOICES), "sections"],
  properties: { version: { type: "integer", enum: [2] },
    ...Object.fromEntries(Object.entries(SITE_ART_V2_CHOICES).map(([key, values]) => [key, { type: "string", enum: [...values] }])),
    headerBackground: { type: "string", pattern: "^#[a-fA-F0-9]{6}$", description: "Header background only, and only when its colour is explicitly requested. Never use this field to change the global palette or other surfaces." },
    sections: { type: "array", minItems: 3, maxItems: 8, items: { type: "object", additionalProperties: false,
      required: ["pageId", "layouts", "opening", "density", "media"], properties: {
        pageId: { type: "string", enum: ["home", "services", "service2", "service3", "area", "about", "approach", "faq", "contact"] },
        layouts: { type: "array", minItems: 2, maxItems: 6, items: { type: "string", enum: [...layouts] } },
        opening: { type: "string", enum: ["lead", "compact"] },
        density: { type: "array", minItems: 2, maxItems: 6, items: { type: "string", enum: [...SITE_ART_V2_DENSITY] } },
        media: { type: "array", minItems: 2, maxItems: 6, items: { type: "string", enum: [...SITE_ART_V2_MEDIA] } },
      } } },
  },
});
export const SITE_ART_V2_SCHEMA = artV2Schema(SITE_ART_V2_LAYOUTS);
/** Provider strict mode requires every property in each object branch.
 * Storage remains optional: absent is the historical branch, present is explicit. */
const strictArtSchema = (art: typeof SITE_ART_V2_SCHEMA) => ({
  anyOf: [
    { ...art, properties: Object.fromEntries(Object.entries(art.properties).filter(([key]) => key !== "headerBackground")) },
    { ...art, required: [...art.required, "headerBackground"] },
  ],
});
export const SITE_ART_V2_PROVIDER_SCHEMA = strictArtSchema(SITE_ART_V2_SCHEMA);
/** Retained only to reproduce previously journaled provider request signatures. */
export const SITE_ART_V2_PRE_BLOCK_SCHEMA = strictArtSchema(artV2Schema([...SITE_ART_LAYOUTS, "bento", "showcase", "carousel", "accordion", "contact"]));
/** Missing means legacy, never inject a default into an immutable historical project's hash. */
function parseSiteArtDirectionV1(value: unknown, pages: Pick<SiteGeneratedPage, "id" | "sections">[]): SiteArtDirectionV1 | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>, keys = ["version", ...Object.keys(SITE_ART_CHOICES), "sections"];
  if (raw.version !== 1 || Object.keys(raw).length !== keys.length || Object.keys(raw).some(key => !keys.includes(key))) return null;
  for (const [key, values] of Object.entries(SITE_ART_CHOICES)) if (!(values as readonly unknown[]).includes(raw[key])) return null;
  if (!Array.isArray(raw.sections) || raw.sections.length !== pages.length) return null;
  const sections: SiteArtDirectionV1["sections"] = [];
  for (let index = 0; index < pages.length; index++) {
    const item = raw.sections[index];
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const section = item as Record<string, unknown>;
    if (Object.keys(section).length !== 2 || !Object.hasOwn(section, "pageId") || !Object.hasOwn(section, "layouts") || section.pageId !== pages[index].id
      || !Array.isArray(section.layouts) || section.layouts.length !== pages[index].sections.length || section.layouts.some(layout => !(SITE_ART_LAYOUTS as readonly unknown[]).includes(layout))) return null;
    sections.push({ pageId: pages[index].id, layouts: [...section.layouts] as SiteArtDirectionV1["sections"][number]["layouts"] });
  }
  return { version: 1, concept: raw.concept, hero: raw.hero, typography: raw.typography, spacing: raw.spacing, grid: raw.grid, rhythm: raw.rhythm,
    imageFrame: raw.imageFrame, imagePosition: raw.imagePosition, detail: raw.detail, sections } as SiteArtDirectionV1;
}
export function parseSiteArtDirection(value: unknown, pages: Pick<SiteGeneratedPage, "id" | "sections">[]): SiteArtDirection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 2) return parseSiteArtDirectionV1(value, pages);
  const keys = ["version", ...Object.keys(SITE_ART_V2_CHOICES), "sections"], hasHeaderBackground = Object.hasOwn(raw, "headerBackground");
  if (Object.keys(raw).length !== keys.length + Number(hasHeaderBackground)
    || Object.keys(raw).some(key => !keys.includes(key) && key !== "headerBackground")
    || hasHeaderBackground && (typeof raw.headerBackground !== "string" || !/^#[a-f0-9]{6}$/iu.test(raw.headerBackground))) return null;
  for (const [key, values] of Object.entries(SITE_ART_V2_CHOICES)) if (!(values as readonly unknown[]).includes(raw[key])) return null;
  if (pages.length < 3 || pages.length > 8 || !Array.isArray(raw.sections) || raw.sections.length !== pages.length) return null;
  const sections: SiteArtDirectionV2["sections"] = [];
  for (let index = 0; index < pages.length; index++) {
    const item = raw.sections[index];
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const section = item as Record<string, unknown>, count = pages[index].sections.length;
    if (count < 2 || count > 6 || Object.keys(section).length !== 5
      || !["pageId", "layouts", "opening", "density", "media"].every(key => Object.hasOwn(section, key))
      || section.pageId !== pages[index].id || !["lead", "compact"].includes(String(section.opening))) return null;
    for (const [key, choices] of [["layouts", SITE_ART_V2_LAYOUTS], ["density", SITE_ART_V2_DENSITY], ["media", SITE_ART_V2_MEDIA]] as const) {
      const entries = section[key];
      if (!Array.isArray(entries) || entries.length !== count || entries.some(entry => !(choices as readonly unknown[]).includes(entry))) return null;
    }
    sections.push({ pageId: pages[index].id, layouts: [...section.layouts as SiteArtDirectionV2["sections"][number]["layouts"]],
      opening: section.opening as "lead" | "compact", density: [...section.density as SiteArtDirectionV2["sections"][number]["density"]],
      media: [...section.media as SiteArtDirectionV2["sections"][number]["media"]] });
  }
  return { version: 2, concept: raw.concept, hero: raw.hero, typography: raw.typography, spacing: raw.spacing, grid: raw.grid, rhythm: raw.rhythm,
    imageFrame: raw.imageFrame, imagePosition: raw.imagePosition, detail: raw.detail, header: raw.header,
    ...(hasHeaderBackground ? { headerBackground: raw.headerBackground as string } : {}), signature: raw.signature, sections } as SiteArtDirectionV2;
}
