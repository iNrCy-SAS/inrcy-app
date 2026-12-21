/** Public iNrStudio quote for Site Web. Server admission rederives the charge
 * from the frozen journal or the authenticated WordPress action. */
export const SITE_EDIT_CREDITS = 10;
export const SITE_SEO_CREDITS = 30;
export const SITE_PAGE_CREDITS = 200;
export const SITE_GENERATION_PRICES = {4:800, 6:1200, 8:1500} as const;

export function siteGenerationCredits(pageCount: number): number {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 8) throw new RangeError("SITE_INVALID_REQUEST");
  return SITE_GENERATION_PRICES[pageCount <= 4 ? 4 : pageCount <= 6 ? 6 : 8];
}

export function siteExtensionCredits(sourcePages: number, targetPages: number): number {
  const difference = siteGenerationCredits(targetPages) - siteGenerationCredits(sourcePages);
  if (difference < 0) throw new RangeError("SITE_INVALID_REQUEST");
  return difference;
}
