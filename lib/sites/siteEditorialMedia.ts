import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";

type PhotoSlot = { pageId: SiteGeneratedPageId; sectionIndex: number };

// Each size appends to the previous allocation. An upgrade keeps the pictures
// already chosen for the studio, its first offer and its contact page in place.
const small: PhotoSlot[] = [0, 1, 2, 3, 4, 5].flatMap(sectionIndex => {
    const pages: SiteGeneratedPageId[] = ["home"];
    if (sectionIndex < 4) pages.push("services");
    if (sectionIndex < 2) pages.push("about");
    if (sectionIndex === 0 || sectionIndex === 2) pages.push("contact");
    return pages.map(pageId => ({ pageId, sectionIndex }));
});
const medium: PhotoSlot[] = [...small, ...[0, 1, 2, 3].flatMap(sectionIndex =>
  (["service2", "service3"] as const).map(pageId => ({ pageId, sectionIndex })))];
const large: PhotoSlot[] = [...medium,
  { pageId: "area", sectionIndex: 1 }, { pageId: "faq", sectionIndex: 0 },
  { pageId: "services", sectionIndex: 4 }, { pageId: "service2", sectionIndex: 4 },
  { pageId: "service3", sectionIndex: 4 }, { pageId: "about", sectionIndex: 2 },
  { pageId: "area", sectionIndex: 2 }, { pageId: "faq", sectionIndex: 2 },
];

/** The photo brief and the renderer must refer to the very same block.
 * The illustrated territory and the contact form have separate, dedicated slots. */
export function siteEditorialPhotoSlots(project: SiteGeneratedProject): readonly PhotoSlot[] | null {
  if (!project.designSystem || project.editorialVolume !== "long-form-v1") return null;
  return ({ 4: small, 6: medium, 8: large } as Record<number, readonly PhotoSlot[]>)[project.pages.length] ?? null;
}
