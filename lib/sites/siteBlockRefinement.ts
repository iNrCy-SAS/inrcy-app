import "server-only";
import { BLOCK_ALIGNMENT, BLOCK_COLORS, BLOCK_STYLE_KEYS, readBlockAppearance } from "./siteBlockAppearance";
import { assertAiJsonMatchesSchema } from "@/lib/aiJsonSchemaValidation";
import { SiteApiError } from "./access";
import { SITE_ART_V2_CHOICES, SITE_ART_V2_DENSITY, SITE_ART_V2_LAYOUTS } from "./siteArtDirection";
import { SITE_LONG_FORM_SECTION_LIMITS } from "./siteProjectLimits";
import type { SiteBlockTarget, SiteBlockPresentation, SiteGeneratedProject, SiteGeneratedSection } from "./generationContracts";

type FieldValue = string | string[] | number[];
const enumeration = (values: readonly string[]) => ({ type: "string", enum: [...values] });
const textField = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });
const invalid = (): never => { throw new SiteApiError("SITE_AI_INVALID_RESPONSE", 502); };

/** A selected block is bound to the exact source version in the durable journal.
 * The provider never receives another editable block, a project-level property or an asset URL. */
export function siteBlockRefinement(project: SiteGeneratedProject, target: SiteBlockTarget) {
  const page = project.pages.find(item => item.id === target.pageId), section = page?.sections[target.sectionIndex];
  const art = project.artDirection, modern = art?.version === 2;
  if (!page || !section || (!modern && target.part !== "text")) throw new SiteApiError("SITE_INVALID_REQUEST");
  const plan = modern ? art.sections.find(item => item.pageId === page.id) : null;
  const hero = section.type === "hero", presentation = section.presentation;
  const photos = [...(project.visuals?.hero ? [project.visuals.hero] : []), ...(project.visuals?.gallery ?? [])];
  const fields: Record<string, Record<string, unknown>> = {};
  if (target.part === "auto" || target.part === "text") {
    const limits = project.editorialVolume === "long-form-v1" ? SITE_LONG_FORM_SECTION_LIMITS : { body: 1200, item: 180 };
    Object.assign(fields, { title: textField(120), body: textField(limits.body), items: { type: "array", items: textField(limits.item), maxItems: 6 } });
    if (hero && modern) fields.heroHeading = textField(120);
    if (section.cta) fields.ctaLabel = textField(60);
  }
  if (target.part === "auto" || target.part === "design") {
    fields.background = { type: "string", pattern: "^#[a-fA-F0-9]{6}$" };
    if (hero) fields.heroLayout = enumeration(SITE_ART_V2_CHOICES.hero);
    // FAQ and contact keep their structural semantics in the renderer.
    else if (page.id !== "faq" && section.type !== "contact") fields.layout = enumeration(SITE_ART_V2_LAYOUTS.filter(layout => layout !== "contact"));
    if (!hero) fields.density = enumeration(SITE_ART_V2_DENSITY);
  }
  if (photos.length && (target.part === "auto" || target.part === "images")) {
    fields.photos = { type: "array", items: { type: "integer", enum: photos.map((_, index) => index + 1) }, maxItems: hero ? 1 : Math.min(6, photos.length) };
  }
  if (!Object.keys(fields).length) throw new SiteApiError("SITE_REFINEMENT_MODE_REQUIRED", 422);
  const patchSchema = (fields: Record<string, Record<string, unknown>>) => ({ type: "object", additionalProperties: false, required: ["changes"], properties: { changes: {
    type: "array", minItems: 0, maxItems: Object.keys(fields).length, items: { anyOf: Object.entries(fields).map(([field, value]) => ({
      type: "object", additionalProperties: false, required: ["field", "value"], properties: { field: enumeration([field]), value },
    })) },
  } } });
  // Keep the historical schema for exact checkpoint reconstruction.
  const schema = patchSchema(fields);
  let visual: {schema:ReturnType<typeof patchSchema>; current:ReturnType<typeof readBlockAppearance>} | undefined;
  if (modern && (target.part === "design" || target.part === "auto")) {
    const extended = {...fields};
    for (const key of BLOCK_COLORS) extended[key] = fields.background;
    for (const key of BLOCK_ALIGNMENT) extended[key] = enumeration(["left","center","right"]);
    extended.headingSize = enumeration(["small","medium","large"]);
    if (photos.length && presentation?.imageIds?.length !== 0) extended.mediaSide = enumeration(["left","right"]);
    visual = {schema:patchSchema(extended), current:readBlockAppearance(presentation ?? {})};
  }
  const { title, body, items, cta } = section;
  const context = { page: page.title, ...(hero && modern ? { heroHeading: presentation?.heroHeading ?? page.title } : {}), section: { type: section.type, title, body, items, ctaLabel: cta?.label ?? null },
    layout: hero ? presentation?.heroLayout ?? art?.hero : presentation?.layout ?? plan?.layouts[target.sectionIndex],
    density: presentation?.density ?? plan?.density[target.sectionIndex], background: presentation?.background ?? null,
    photos: fields.photos ? photos.map((photo, index) => ({ number: index + 1, alt: photo.alt, source: photo.source, width: photo.width, height: photo.height })) : [],
    selectedPhotos: presentation?.imageIds?.flatMap(id => { const index = photos.findIndex(photo => photo.id === id); return index < 0 ? [] : [index + 1]; }) };
  function apply(value: unknown, validateFragments: (strings: string[]) => void): SiteGeneratedSection {
    try { assertAiJsonMatchesSchema(value, visual?.schema ?? schema); } catch { return invalid(); }
    const changes = (value as { changes: { field: string; value: FieldValue }[] }).changes;
    if (new Set(changes.map(change => change.field)).size !== changes.length) return invalid();
    const next = { ...section! }, style: SiteBlockPresentation = { ...presentation };
    for (const change of changes) {
      if (BLOCK_STYLE_KEYS.some(key=>key===change.field)) {
        const local=readBlockAppearance({[change.field]:change.value});
        if (!local) return invalid();
        Object.assign(style,local);
        continue;
      }
      switch (change.field) {
        case "title": case "body":
          validateFragments([change.value as string]); next[change.field] = change.value as string; break;
        case "items":
          validateFragments(change.value as string[]); next.items = [...change.value as string[]]; break;
        case "ctaLabel":
          validateFragments([change.value as string]); next.cta = { ...section!.cta!, label: change.value as string }; break;
        case "photos": {
          const selection = change.value as number[];
          if (new Set(selection).size !== selection.length) return invalid();
          style.imageIds = selection.map(number => photos[number - 1].id); break;
        }
        case "heroHeading": validateFragments([change.value as string]); style.heroHeading = change.value as string; break;
        case "background": style.background = change.value as string; break;
        case "density": style.density = change.value as SiteBlockPresentation["density"]; break;
        case "layout": style.layout = change.value as SiteBlockPresentation["layout"]; break;
        case "heroLayout": style.heroLayout = change.value as SiteBlockPresentation["heroLayout"]; break;
        default: return invalid();
      }
    }
    if (Object.keys(style).length) next.presentation = style;
    return next;
  }
  return { schema, context, visual, apply };
}
