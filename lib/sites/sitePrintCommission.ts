import type { SiteGeneratedProject } from "./generationContracts";
import { resolveSiteDesignSystem, type SiteDesignSystemId } from "./siteDesignSystems";
import { siteEditorialPhotoSlots } from "./siteEditorialMedia";
import { siteCreationProgram, siteProgramPhotoSlots } from "./siteCreationPrograms";

// These describe how to make a mark, never which trade, tools or location to draw.
const techniques: Record<SiteDesignSystemId,string> = {
  "luxe-4":"Lithographie au trait gravé fin, réserves de lumière et modelé délicat.",
  "luxe-6":"Planche de gouache aux formes géométriques, contours gravés, détails de matière.",
  "luxe-8":"Linogravure éditoriale, grands aplats lithographiés et réserves nettes.",
  "dynamique-4":"Sérigraphie en aplats francs, silhouette découpée et trame imprimée.",
  "dynamique-6":"Collage au pochoir, geste tracé à l’encre, diagonales et superpositions.",
  "dynamique-8":"Papier découpé en grandes masses et contreformes, relief par superposition.",
  "authentique-4":"Monotype au crayon de couleur, traces de main et contours vivants.",
  "authentique-6":"Carnet à l’encre, hachures de linogravure et lavis parcimonieux.",
  "authentique-8":"Gouache mate au grain de papier apparent, formes modelées à la brosse.",
};
const coverCrops: Record<SiteDesignSystemId,string> = {
  "luxe-4":"Placer le sujet au centre, compatible avec un recadrage en portrait et une ouverture en arche.",
  "luxe-6":"Composer en frise horizontale, détails importants au milieu de la hauteur.",
  "luxe-8":"Un sujet central lisible dans une couverture presque carrée.",
  "dynamique-4":"Composer une affiche très horizontale, sujet au centre-gauche, angle inférieur droit libre.",
  "dynamique-6":"Donner une diagonale au mouvement ; garder les deux coins opposés libres pour la découpe.",
  "dynamique-8":"Un sujet central lisible dans une large découpe arrondie, dégager les angles.",
  "authentique-4":"Composer une scène horizontale avec un point focal clair au centre.",
  "authentique-6":"Garder la scène lisible aussi en recadrage vertical ; geste au milieu du cadre.",
  "authentique-8":"Scène large en profondeur avec un centre d’intérêt et des marges recadrables.",
};

/** Reuse the purchased slots. One cover and at most one service detail receive a drawing. */
export function sitePrintCommission(project: SiteGeneratedProject, index: number, target: number) {
  const system = resolveSiteDesignSystem(project);
  if (!system || !Number.isInteger(index) || index < 0 || index >= target) return null;
  const home = index === 0;
  const page = project.pages.find(item => item.id === (home ? "home" : "services"));
  if (!page) return null;
  let section = page.sections.find(entry => entry.type === "hero") ?? page.sections[0];
  if (!home) {
    const slots = siteEditorialPhotoSlots(project);
    if (slots) {
      const detail = slots.findIndex(slot => {
        const entry = page.sections[slot.sectionIndex];
        return slot.pageId === page.id && slot.sectionIndex > 0 && entry && !entry.presentation?.imageIds && !["cta","contact"].includes(entry.type);
      });
      if (index !== detail) return null;
      section = page.sections[slots[detail].sectionIndex];
    } else {
      const program = siteCreationProgram(project.pages.length,2);
      if (!program) return null;
      const detail = siteProgramPhotoSlots(program,target).findIndex(slot => slot.page.id === page.id && slot.role === "body");
      if (index !== detail) return null;
      const choices = page.sections.filter(entry=>!["cta","contact"].includes(entry.type));
      section = choices[2 % Math.max(choices.length,1)];
    }
  }
  if (!section || section.presentation?.imageIds) return null;
  const crop = home && section.presentation?.heroLayout
    ? "Respecter le cadrage d’ouverture choisi : "+section.presentation.heroLayout+". Garder le sujet lisible sur mobile."
    : home ? coverCrops[system.id] : "Isoler un détail précis du sujet décrit. Garder son point distinctif dans la zone centrale pour les recadrages.";
  return { system, role:home ? "cover" : "detail", technique:techniques[system.id], crop, page:page.title, section:section.title,
    subject:[section.items[0],section.body].filter(Boolean).join(" ").slice(0,320) };
}
