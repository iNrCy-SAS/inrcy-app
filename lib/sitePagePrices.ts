export type SitePageTier = 4 | 6 | 8;

export const SITE_PAGE_PRICE_PRODUCT = "inrcy_site_pages_premium_v1";
export const sitePageOptions = {
  6: { cents: 2000, lookup: "inrcy_site_6_monthly_eur_v1" },
  8: { cents: 3000, lookup: "inrcy_site_8_monthly_eur_v1" },
} as const;

export function sitePagePriceTier(price: unknown): 6 | 8 | null {
  if (!price || typeof price !== "object") return null;
  const p = price as { product?: unknown; lookup_key?: unknown; unit_amount?: unknown; currency?: unknown; tax_behavior?: unknown; recurring?: { interval?: unknown; interval_count?: unknown } };
  if (p.product !== SITE_PAGE_PRICE_PRODUCT || p.currency !== "eur" || p.tax_behavior !== "exclusive" ||
      p.recurring?.interval !== "month" || p.recurring.interval_count !== 1) return null;
  for (const tier of [6, 8] as const) {
    // Stripe can transfer a lookup key while existing subscriptions keep the previous Price.
    if ((p.lookup_key == null || p.lookup_key === sitePageOptions[tier].lookup) && p.unit_amount === sitePageOptions[tier].cents) return tier;
  }
  return null;
}

export function isSitePageItem(item: unknown) {
  return Boolean(item && typeof item === "object" && sitePagePriceTier((item as {price?:unknown}).price));
}
