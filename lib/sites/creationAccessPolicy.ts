import { hasPremiumDashboardAccess, resolveDashboardEdition } from "../dashboardEdition";
export type SiteCreationAccessReason = "premium" | "internal_admin" | "premium_required" | "inactive_subscription" | "membership_required" | "deployment_pending";
export type SiteCreationSubscription = { plan?: unknown; app_edition?: unknown; status?: unknown; start_date?: unknown; end_date?: unknown };
export type SiteCreationPaidOption = { active: boolean; approved: boolean; billed: boolean; validFrom: string | null; validUntil: string | null; version: number };
export type SiteCreationAccessDecision = { allowed: boolean; reason: SiteCreationAccessReason; requiredPlan: "premium" };
const normalized = (v: unknown) => typeof v === "string" ? v.trim().toLowerCase() : "";
export const SITE_CREATION_OFFER = { plan: "premium", includedPages: 4, monthlyAmountHtCents: 0, currency: "EUR", billingCycle: "monthly" } as const;
function parsedDate(v: unknown, endOfDate = false): number | null {
  if (typeof v !== "string" || !v) return null;
  const parsed = Date.parse(endOfDate && /^\d{4}-\d{2}-\d{2}$/u.test(v) ? `${v}T23:59:59.999Z` : v);
  return Number.isFinite(parsed) ? parsed : null;
}
/** Creation is a paid right: no edition override, reviewer claim, trial or user metadata grants it. */
export function evaluateSiteCreationAccess(input: { actorIsMember: boolean; actorIsAdmin: boolean; accountIsAdmin: boolean; subscription: SiteCreationSubscription | null; paidOption: SiteCreationPaidOption | null; now?: number }): SiteCreationAccessDecision {
  const no = (reason: SiteCreationAccessReason): SiteCreationAccessDecision => ({ allowed: false, reason, requiredPlan: "premium" });
  const yes = (reason: SiteCreationAccessReason): SiteCreationAccessDecision => ({ allowed: true, reason, requiredPlan: "premium" });
  if (!input.actorIsMember) return no("membership_required");
  if (input.actorIsAdmin && input.accountIsAdmin) return yes("internal_admin");
  const now = input.now ?? Date.now(), sub = input.subscription;
  const start = parsedDate(sub?.start_date), end = parsedDate(sub?.end_date, true);
  if (sub?.start_date && start === null || sub?.end_date && end === null) return no("inactive_subscription");
  if (normalized(sub?.status) !== "active" || start !== null && start > now || end !== null && end < now) return no("inactive_subscription");
  const edition = resolveDashboardEdition({plan:sub?.plan, edition:sub?.app_edition, production:true});
  return hasPremiumDashboardAccess(edition) ? yes("premium") : no("premium_required");
}

export function parseSiteCreationPaidOption(value: unknown): SiteCreationPaidOption | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.active !== "boolean" || typeof v.approved !== "boolean" || typeof v.billed !== "boolean" || !Number.isSafeInteger(v.version) || Number(v.version) < 1) return null;
  return { active: v.active, approved: v.approved, billed: v.billed, validFrom: typeof v.validFrom === "string" && parsedDate(v.validFrom) !== null ? v.validFrom : null, validUntil: typeof v.validUntil === "string" && parsedDate(v.validUntil) !== null ? v.validUntil : null, version: Number(v.version) };
}
