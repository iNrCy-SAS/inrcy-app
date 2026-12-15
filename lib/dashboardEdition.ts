import { hasFullProductReviewerAccess } from "./reviewerAccess.ts";

export type DashboardEdition = "basic" | "standard" | "premium" | "founder";

const BASIC_PLAN_VALUES = new Set(["basic", "basique", "inrcy basic", "inrcy basique", "inrcy-basic", "inrcy_basic"]);

const STANDARD_PLAN_VALUES = new Set([
  "trial",
  "standard",
  "inrcy standard",
  "inrcy-standard",
  "inrcy_standard",
]);

const FOUNDER_PLAN_VALUES = new Set([
  "founder",
  "inrcy founder",
  "inrcy-founder",
  "inrcy_founder",
]);

const PREMIUM_PLAN_VALUES = new Set([
  "premium",
  "inrcy premium",
  "inrcy-premium",
  "inrcy_premium",
]);

const LEGACY_PLAN_VALUES = new Set(["starter", "accel", "speed"]);

const STANDARD_BLOCKED_DASHBOARD_PREFIXES = [
  "/dashboard/ads",
  "/dashboard/agenda",
  "/dashboard/crm",
  "/dashboard/devis",
  "/dashboard/factures",
  "/dashboard/fideliser",
  "/dashboard/interventions",
  "/dashboard/propulser",
] as const;

const STANDARD_BLOCKED_DASHBOARD_PANELS = new Set([
  "agenda",
  "documents",
  "mails",
]);

const ACCOUNTING_DASHBOARD_PREFIXES = [
  "/dashboard/devis",
  "/dashboard/factures",
] as const;

const ACCOUNTING_DASHBOARD_PANELS = new Set(["documents"]);

const ACCOUNTING_API_PREFIXES = [
  "/api/devis",
  "/api/documents",
  "/api/factures",
] as const;

const STANDARD_BLOCKED_API_PREFIXES = [
  "/api/ads",
  "/api/calendar",
  "/api/crm",
  "/api/documents",
  "/api/devis",
  "/api/factures",
  "/api/fideliser",
  "/api/inbox",
  "/api/inrstats/mails",
  "/api/mails",
  "/api/propulser",
  "/api/templates",
] as const;

// Toutes les fonctions iNrAgent appartiennent au socle Standard. Les campagnes
// Propulser / Fidéliser restent le seul sous-parcours Premium et conservent en
// plus leurs contrôles serveur par descripteur d'action.
const STANDARD_BLOCKED_AGENT_API_PREFIXES = [
  "/api/agent/actions/prepare-campaign",
] as const;

function isStandardAgentApiPathAllowed(pathname: string): boolean {
  return !STANDARD_BLOCKED_AGENT_API_PREFIXES.some(
    (candidate) => pathMatches(pathname, candidate),
  );
}

/** New Basic and Standard offers. Existing X grants are checked separately. */
export const STANDARD_PUBLICATION_CHANNEL_KEYS = [
  "site_web",
  "gmb",
  "inr_search",
  "facebook",
  "instagram",
  "threads",
  "linkedin",
  "tiktok",
  "youtube_shorts",
  "pinterest",
] as const;

export const STANDARD_BONUS_CHANNEL_KEYS = ["inrbadge", "inr_directory"] as const;

function normalizePlan(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function pathMatches(pathname: string, candidate: string): boolean {
  const normalizedCandidate = candidate.endsWith("/")
    ? candidate.slice(0, -1)
    : candidate;
  return pathname === normalizedCandidate || pathname.startsWith(`${normalizedCandidate}/`);
}

/**
 * Le plan commercial est la source des droits. Les anciens libelles restent
 * toleres uniquement pendant la migration des abonnements historiques.
 */
export function resolveDashboardEditionFromPlan(plan: unknown): DashboardEdition {
  const normalizedPlan = normalizePlan(plan);
  if (BASIC_PLAN_VALUES.has(normalizedPlan)) return "basic";
  if (STANDARD_PLAN_VALUES.has(normalizedPlan)) return "standard";
  if (FOUNDER_PLAN_VALUES.has(normalizedPlan)) return "founder";
  if (PREMIUM_PLAN_VALUES.has(normalizedPlan) || LEGACY_PLAN_VALUES.has(normalizedPlan)) return "premium";
  return "standard";
}

export function resolveDashboardEditionFromEdition(edition: unknown): DashboardEdition {
  const normalizedEdition = normalizePlan(edition);
  if (BASIC_PLAN_VALUES.has(normalizedEdition)) return "basic";
  if (normalizedEdition === "founder") return "founder";
  if (normalizedEdition === "premium") return "premium";
  return "standard";
}

export function isStandardDashboardEdition(edition: DashboardEdition): boolean {
  return edition === "basic" || edition === "standard";
}

/** Basic keeps manual tools and support, but no agent may execute work for it. */
export function hasAgentAutomationAccess(edition: DashboardEdition): boolean {
  return edition !== "basic";
}

/**
 * Founder est l'edition historique la plus complete. Elle doit toujours
 * beneficier des fonctionnalites commerciales Premium, y compris celles
 * ajoutees plus tard, sans pour autant accorder un role administrateur.
 */
export function hasPremiumDashboardAccess(edition: DashboardEdition): boolean {
  return edition === "premium" || edition === "founder";
}

/** An explicit grant belongs to the establishment, independently of its plan. */
export function hasAccountingDashboardAccess(_edition: DashboardEdition, accountingAccess = false): boolean {
  return accountingAccess === true;
}

export function isAccountingDashboardRoute(pathname: string, searchParams?: URLSearchParams): boolean {
  return ACCOUNTING_DASHBOARD_PREFIXES.some((candidate) => pathMatches(pathname, candidate)) ||
    (pathname === "/dashboard" && (
      ACCOUNTING_DASHBOARD_PANELS.has(normalizePlan(searchParams?.get("panel"))) ||
      normalizePlan(searchParams?.get("action")) === "cash"
    ));
}

export function isAccountingApiRoute(pathname: string, searchParams?: URLSearchParams): boolean {
  return ACCOUNTING_API_PREFIXES.some((candidate) => pathMatches(pathname, candidate)) ||
    (pathname === "/api/inrsend/history" && ["factures", "devis"].includes(normalizePlan(searchParams?.get("folder"))));
}

/** Effective product access for the approved reviewer; the paid plan remains independent. */
export function resolveDashboardEditionForRole(edition: DashboardEdition, role: unknown, accountId?: unknown): DashboardEdition {
  return hasFullProductReviewerAccess(role, accountId) ? "founder" : edition;
}


export function resolveDashboardEdition({
  edition,
  plan,
  developmentOverride,
  production = process.env.NODE_ENV === "production",
}: {
  edition?: unknown;
  plan?: unknown;
  developmentOverride?: unknown;
  production?: boolean;
}): DashboardEdition {
  if (!production) {
    const override = normalizePlan(developmentOverride);
    if (override === "basic" || override === "standard" || override === "premium" || override === "founder") return override;
  }

  // Le plan commercial pilote les droits. Avant la normalisation des anciens
  // forfaits, app_edition conserve leur droit historique comme fallback.
  const normalizedPlan = normalizePlan(plan);
  if (BASIC_PLAN_VALUES.has(normalizedPlan) || STANDARD_PLAN_VALUES.has(normalizedPlan) || FOUNDER_PLAN_VALUES.has(normalizedPlan) ||
      PREMIUM_PLAN_VALUES.has(normalizedPlan)) {
    return resolveDashboardEditionFromPlan(plan);
  }
  if (normalizePlan(edition)) return resolveDashboardEditionFromEdition(edition);
  return resolveDashboardEditionFromPlan(plan);
}

export function isStandardDashboardRouteAllowed(
  pathname: string,
  searchParams?: URLSearchParams,
): boolean {
  if (pathname === "/dashboard/crm") return true;

  if (STANDARD_BLOCKED_DASHBOARD_PREFIXES.some((candidate) => pathMatches(pathname, candidate))) {
    return false;
  }

  if (pathname !== "/dashboard") return true;

  const panel = normalizePlan(searchParams?.get("panel"));
  if (STANDARD_BLOCKED_DASHBOARD_PANELS.has(panel)) return false;

  return normalizePlan(searchParams?.get("action")) !== "cash";
}

export function isDashboardDestinationAllowedForEdition(
  destination: string,
  edition: DashboardEdition,
  accountingAccess = false,
): boolean {
  const href = String(destination || "").trim();
  if (!href) return false;

  try {
    const url = new URL(href, "https://app.inrcy.local");
    if (!url.pathname.startsWith("/dashboard")) return true;
    return isDashboardRouteAllowedForEdition(url.pathname, url.searchParams, edition, accountingAccess);
  } catch {
    return false;
  }
}

export function isDashboardRouteAllowedForEdition(
  pathname: string,
  searchParams: URLSearchParams | undefined,
  edition: DashboardEdition,
  accountingAccess = false,
): boolean {
  if (edition === "basic" && pathMatches(pathname, "/dashboard/agent")
    && pathname !== "/dashboard/agent" && pathname !== "/dashboard/agent/publications") return false;
  if (isAccountingDashboardRoute(pathname, searchParams)) return hasAccountingDashboardAccess(edition, accountingAccess);
  return !isStandardDashboardEdition(edition) || isStandardDashboardRouteAllowed(pathname, searchParams);
}

export function isPotentialStandardRestrictedApiPath(pathname: string): boolean {
  return (
    pathname === "/api/billing/checkout" ||
    pathMatches(pathname, "/api/agent") ||
    pathname === "/api/inrsend" ||
    pathname.startsWith("/api/inrsend/") ||
    STANDARD_BLOCKED_API_PREFIXES.some((candidate) => pathMatches(pathname, candidate))
  );
}

export function isPotentialEditionRestrictedApiPath(pathname: string): boolean {
  return (
    isPotentialStandardRestrictedApiPath(pathname) ||
    ACCOUNTING_API_PREFIXES.some((candidate) => pathMatches(pathname, candidate))
  );
}

export function isStandardApiRouteAllowed(
  pathname: string,
  searchParams?: URLSearchParams,
): boolean {
  if (pathname === "/api/crm/contacts") return true;
  if (pathname === "/api/billing/checkout") return true;

  if (pathMatches(pathname, "/api/agent")) {
    return isStandardAgentApiPathAllowed(pathname);
  }

  if (STANDARD_BLOCKED_API_PREFIXES.some((candidate) => pathMatches(pathname, candidate))) {
    return false;
  }

  if (pathname === "/api/inrsend" || pathname.startsWith("/api/inrsend/")) {
    if (pathname === "/api/inrsend/history") {
      const folder = normalizePlan(searchParams?.get("folder"));
      const boxView = normalizePlan(searchParams?.get("boxView"));
      return (
        folder === "publications" &&
        (!boxView || boxView === "sent" || boxView === "drafts")
      );
    }

    if (pathMatches(pathname, "/api/inrsend/history/files")) return true;
    if (pathMatches(pathname, "/api/inrsend/publications")) return true;
    return false;
  }

  return true;
}

export function isApiRouteAllowedForEdition(
  pathname: string,
  searchParams: URLSearchParams | undefined,
  edition: DashboardEdition,
  accountingAccess = false,
): boolean {
  if (edition === "basic" && pathMatches(pathname, "/api/agent")
    && !/^\/api\/agent\/scheduled-actions(?:\/[^/]+(?:\/execute)?)?$/.test(pathname)) return false;
  if (isAccountingApiRoute(pathname, searchParams)) return hasAccountingDashboardAccess(edition, accountingAccess);
  return !isStandardDashboardEdition(edition) || isStandardApiRouteAllowed(pathname, searchParams);
}
