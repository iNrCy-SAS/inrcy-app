import type { SiteArtDirection, SiteArtDirectionV1, SiteArtDirectionV2, SiteGeneratedPage } from "./generationContracts";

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
export const SITE_ART_V2_LAYOUTS = [...SITE_ART_LAYOUTS, "bento", "showcase", "carousel", "accordion", "contact"] as const;
export const SITE_ART_V2_DENSITY = ["brief", "balanced", "detailed"] as const;
export const SITE_ART_V2_MEDIA = ["none", "feature", "gallery"] as const;
export const SITE_ART_V2_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["version", ...Object.keys(SITE_ART_V2_CHOICES), "sections"],
  properties: { version: { type: "integer", enum: [2] },
    ...Object.fromEntries(Object.entries(SITE_ART_V2_CHOICES).map(([key, values]) => [key, { type: "string", enum: [...values] }])),
    headerBackground: { type: "string", pattern: "^#[a-fA-F0-9]{6}$", description: "Header background only, and only when its colour is explicitly requested. Never use this field to change the global palette or other surfaces." },
    sections: { type: "array", minItems: 3, maxItems: 8, items: { type: "object", additionalProperties: false,
      required: ["pageId", "layouts", "opening", "density", "media"], properties: {
        pageId: { type: "string", enum: ["home", "services", "service2", "service3", "area", "about", "approach", "faq", "contact"] },
        layouts: { type: "array", minItems: 2, maxItems: 6, items: { type: "string", enum: [...SITE_ART_V2_LAYOUTS] } },
        opening: { type: "string", enum: ["lead", "compact"] },
        density: { type: "array", minItems: 2, maxItems: 6, items: { type: "string", enum: [...SITE_ART_V2_DENSITY] } },
        media: { type: "array", minItems: 2, maxItems: 6, items: { type: "string", enum: [...SITE_ART_V2_MEDIA] } },
      } } },
  },
};
/** Provider strict mode requires every property in each object branch.
 * Storage remains optional: absent is the historical branch, present is explicit. */
export const SITE_ART_V2_PROVIDER_SCHEMA = {
  anyOf: [
    { ...SITE_ART_V2_SCHEMA, properties: Object.fromEntries(Object.entries(SITE_ART_V2_SCHEMA.properties).filter(([key]) => key !== "headerBackground")) },
    { ...SITE_ART_V2_SCHEMA, required: [...SITE_ART_V2_SCHEMA.required, "headerBackground"] },
  ],
};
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
