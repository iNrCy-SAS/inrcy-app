import type { SiteArtDirection, SiteGeneratedPage } from "./generationContracts";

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
/** Missing means legacy, never inject a default into an immutable historical project's hash. */
export function parseSiteArtDirection(value: unknown, pages: Pick<SiteGeneratedPage, "id" | "sections">[]): SiteArtDirection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>, keys = ["version", ...Object.keys(SITE_ART_CHOICES), "sections"];
  if (raw.version !== 1 || Object.keys(raw).length !== keys.length || Object.keys(raw).some(key => !keys.includes(key))) return null;
  for (const [key, values] of Object.entries(SITE_ART_CHOICES)) if (!(values as readonly unknown[]).includes(raw[key])) return null;
  if (!Array.isArray(raw.sections) || raw.sections.length !== pages.length) return null;
  const sections: SiteArtDirection["sections"] = [];
  for (let index = 0; index < pages.length; index++) {
    const item = raw.sections[index];
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const section = item as Record<string, unknown>;
    if (Object.keys(section).length !== 2 || !Object.hasOwn(section, "pageId") || !Object.hasOwn(section, "layouts") || section.pageId !== pages[index].id
      || !Array.isArray(section.layouts) || section.layouts.length !== pages[index].sections.length || section.layouts.some(layout => !(SITE_ART_LAYOUTS as readonly unknown[]).includes(layout))) return null;
    sections.push({ pageId: pages[index].id, layouts: [...section.layouts] as SiteArtDirection["sections"][number]["layouts"] });
  }
  return { version: 1, concept: raw.concept, hero: raw.hero, typography: raw.typography, spacing: raw.spacing, grid: raw.grid, rhythm: raw.rhythm,
    imageFrame: raw.imageFrame, imagePosition: raw.imagePosition, detail: raw.detail, sections } as SiteArtDirection;
}
