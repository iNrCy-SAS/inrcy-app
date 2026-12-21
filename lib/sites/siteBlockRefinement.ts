import "server-only";
import { BLOCK_ALIGNMENT, BLOCK_COLORS, BLOCK_STYLE_KEYS, readBlockAppearance } from "./siteBlockAppearance";
import { assertAiJsonMatchesSchema } from "@/lib/aiJsonSchemaValidation";
import { SiteApiError } from "./access";
import { SITE_ART_V2_CHOICES, SITE_ART_V2_DENSITY, SITE_ART_V2_LAYOUTS } from "./siteArtDirection";
import { SITE_LONG_FORM_SECTION_LIMITS } from "./siteProjectLimits";
import { editSiteSection } from "./siteSectionEdit";
import { resolveStaticSiteComposition, resolveStaticSiteOffers } from "./siteStaticPresentation";
import type { SiteBlockTarget, SiteBlockPresentation, SiteGeneratedProject, SiteGeneratedSection } from "./generationContracts";

type FieldValue = string | string[] | number[];
const enumeration = (values: readonly string[]) => ({ type: "string", enum: [...values] });
const textField = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });
const invalid = (): never => { throw new SiteApiError("SITE_AI_INVALID_RESPONSE", 502); };

// A photo can be assigned by the layout even when there is no local imageIds
// override. Match the preview, including the second plate of a paired cover.
function blockPhotos(project: SiteGeneratedProject, target: SiteBlockTarget) {
  const composition = resolveStaticSiteComposition(project, target.pageId);
  if (composition.heroIndex === target.sectionIndex) {
    return [composition.heroImage, composition.companion].flatMap(photo => photo ? [photo.id] : []);
  }
  const item = composition.sections.find(item => item.index === target.sectionIndex);
  const photos = item?.images.map(photo => photo.id) ?? [];
  if (item?.section.type === "services" && target.pageId === "home") {
    const offers = resolveStaticSiteOffers(project, composition);
    if (item === offers.offerSection && offers.shown.size) return [...new Set([...offers.shown, ...photos])];
  }
  return photos;
}

/** Compare the selected block after normalisation. A title inherited from
 * the page and a photo already chosen by the layout are not new content. */
export function siteBlockChanged(source: SiteGeneratedProject, result: SiteGeneratedProject, target: SiteBlockTarget) {
  function snapshot(project: SiteGeneratedProject) {
    const page = project.pages.find(item => item.id === target.pageId), section = page?.sections[target.sectionIndex];
    if (!page || !section) return invalid();
    const style = { ...section.presentation };
    const text = (value: string) => value.normalize("NFC").trim().replace(/[\t\p{Zs}]+/gu, " ");
    for (const key of [...BLOCK_COLORS, "background"] as const) {
      if (style[key]) style[key] = style[key].toLowerCase();
    }
    if (project.artDirection?.version === 2) {
      if (section.type === "hero") style.heroHeading = text(style.heroHeading ?? page.title);
      style.imageIds = blockPhotos(project, target);
      if (!style.imageIds.length) delete style.mediaSide;
    }
    // Both sides are parsed projects, but adding an inherited field above
    // can put it in a different property order than an explicit override.
    return [text(section.title), text(section.body), section.items.map(text), section.cta && text(section.cta.label),
      Object.entries(style).sort(([a],[b]) => a.localeCompare(b))];
  }
  return JSON.stringify(snapshot(source)) !== JSON.stringify(snapshot(result));
}

// Only an explicit request to insert a block changes the page structure.
// In particular, adding a paragraph, a colour or a photo *to* a block is
// still handled by the existing field-level editor.
export function requestsSiteBlockInsertion(instruction:string):boolean {
  const command = instruction.normalize("NFC").trim().toLowerCase().replace(/\s+/gu," ");
  if (/^(?:请)?(?:添加|插入|新增|创建)(?:一?个)?(?:新的?)?(?:区块|模块|版块|块)/u.test(command)
    || /^(?:ช่วย)?(?:เพิ่ม|แทรก|สร้าง)(?:บล็อก|ส่วน)(?:ใหม่)?/u.test(command)) return true;
  const normalized = command.normalize("NFD").replace(/\p{M}/gu,"").replaceAll("ı","i")
    .replace(/^(?:peux[- ]tu|pourrais[- ]tu|pouvez[- ]vous|merci de|please|could you|can you|bitte|por favor|per favore|lutfen)[ ,]+/u,"");
  return /^(?:(?:ajoute[rz]?|insere[rz]?|cree[rz]?|redige[rz]?)(?:[- ]moi)?|add|append|insert|create|write|anade|agrega|inserta|crea|aggiungi|inserisci|adicione|adiciona|insira|crie|fuge|erstelle|voeg|maak) (?:un |une |una |a |an |um |uma |ein |einen |een )?(?:nouveau |nouvelle |autre |new |another |nuev[oa] |nuov[oa] |nov[oa] |neue[nr]? |nieuw[e]? )?(?:bloc[k]?|section|bloque|seccion|blocco|sezione|bloco|secc?ao|abschnitt|blok|sectie)\b/u.test(normalized)
    || /^(?:yeni )?(?:bir )?(?:blok|bolum) (?:ekle|olustur)\b/u.test(normalized);
}

export function siteBlockInsertion(project:SiteGeneratedProject,target:SiteBlockTarget,instruction:string) {
  if (!requestsSiteBlockInsertion(instruction)) return null;
  const page = project.pages.find(item=>item.id===target.pageId);
  const anchor = page?.sections[target.sectionIndex];
  if (!page || !anchor || (project.artDirection?.version!==2 && target.part!=="text")) throw new SiteApiError("SITE_INVALID_REQUEST");
  if (page.sections.length>=6 || (target.part!=="auto" && target.part!=="text")) throw new SiteApiError("SITE_REFINEMENT_MODE_REQUIRED",422);
  // Match the balanced layout assigned by editSiteSection.
  const maxBody=project.artDirection?.version===2 && project.editorialVolume!=="long-form-v1" ? 650 : 1200;
  const schema = {type:"object",additionalProperties:false,required:["title","body"],properties:{title:textField(120),body:textField(maxBody)}};
  const context = {operation:"insert-after-v1", target, page:page.title, language:project.language,
    after:{title:anchor.title,body:anchor.body}, nextTitle:page.sections[target.sectionIndex+1]?.title??null};
  function apply(value:unknown,validateFragments:(strings:string[])=>void):SiteGeneratedProject {
    try { assertAiJsonMatchesSchema(value,schema); } catch { return invalid(); }
    const {title,body}=value as {title:string;body:string};
    validateFragments([title,body]);
    const normalize=(text:string)=>text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
    const paragraph=normalize(body);
    if (!paragraph || body.length>maxBody || project.pages.some(other=>other.sections.some(item=>normalize(item.body)===paragraph))) return invalid();
    return editSiteSection(project,target,{title,body})??invalid();
  }
  return {context,schema,apply};
}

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
  const photoNumbers = (ids: string[]) => ids.flatMap(id => {
    const index = photos.findIndex(photo => photo.id === id);
    return index < 0 ? [] : [index + 1];
  });
  const context = { page: page.title, ...(hero && modern ? { heroHeading: presentation?.heroHeading ?? page.title } : {}), section: { type: section.type, title, body, items, ctaLabel: cta?.label ?? null },
    layout: hero ? presentation?.heroLayout ?? art?.hero : presentation?.layout ?? plan?.layouts[target.sectionIndex],
    density: presentation?.density ?? plan?.density[target.sectionIndex], background: presentation?.background ?? null,
    photos: fields.photos ? photos.map((photo, index) => ({ number: index + 1, alt: photo.alt, source: photo.source, width: photo.width, height: photo.height })) : [],
    selectedPhotos: presentation?.imageIds && photoNumbers(presentation.imageIds) };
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
  const automaticPhotos = modern && fields.photos && !presentation?.imageIds
    ? photoNumbers(blockPhotos(project, target)) : undefined;
  return { schema, context, visual, automaticPhotos, apply };
}
