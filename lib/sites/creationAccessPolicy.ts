export type SiteCreationAccessReason = "prestige" | "founder_paid_option" | "internal_admin" | "prestige_required" | "inactive_subscription" | "membership_required";
export type SiteCreationSubscription = { plan?: unknown; status?: unknown; start_date?: unknown; end_date?: unknown };
export type SiteCreationPaidOption = { active: boolean; approved: boolean; billed: boolean; validFrom: string | null; validUntil: string | null; version: number };
export type SiteCreationAccessDecision = { allowed: boolean; reason: SiteCreationAccessReason; requiredPlan: "prestige" };
const normalized = (v: unknown) => typeof v === "string" ? v.trim().toLowerCase() : "";
const plans = (name: string) => new Set([name, `inrcy ${name}`, `inrcy-${name}`, `inrcy_${name}`]);
const PRESTIGE = plans("prestige");
export const SITE_CREATION_OFFER = { plan: "prestige", monthlyAmountHtCents: 12800, currency: "EUR", billingCycle: "monthly" } as const;
function parsedDate(v: unknown, endOfDate = false): number | null {
  if (typeof v !== "string" || !v) return null;
  const parsed = Date.parse(endOfDate && /^\d{4}-\d{2}-\d{2}$/u.test(v) ? `${v}T23:59:59.999Z` : v);
  return Number.isFinite(parsed) ? parsed : null;
}
/** Creation is a paid right: no edition override, reviewer claim, trial or user metadata grants it. */
export function evaluateSiteCreationAccess(input: { actorIsMember: boolean; actorIsAdmin: boolean; accountIsAdmin: boolean; subscription: SiteCreationSubscription | null; paidOption: SiteCreationPaidOption | null; now?: number }): SiteCreationAccessDecision {
  const no = (reason: SiteCreationAccessReason): SiteCreationAccessDecision => ({ allowed: false, reason, requiredPlan: "prestige" });
  const yes = (reason: SiteCreationAccessReason): SiteCreationAccessDecision => ({ allowed: true, reason, requiredPlan: "prestige" });
  if (!input.actorIsMember) return no("membership_required");
  if (input.actorIsAdmin && input.accountIsAdmin) return yes("internal_admin");
  const now = input.now ?? Date.now(), sub = input.subscription;
  const start = parsedDate(sub?.start_date), end = parsedDate(sub?.end_date, true);
  if (sub?.start_date && start === null || sub?.end_date && end === null) return no("inactive_subscription");
  if (normalized(sub?.status) !== "active" || start !== null && start > now || end !== null && end < now) return no("inactive_subscription");
  const plan = normalized(sub?.plan);
  if (PRESTIGE.has(plan)) return yes("prestige");
  // Historical Founder receipts never grant website creation: Prestige is required for every professional account.
  return no("prestige_required");
}

export function parseSiteCreationPaidOption(value: unknown): SiteCreationPaidOption | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.active !== "boolean" || typeof v.approved !== "boolean" || typeof v.billed !== "boolean" || !Number.isSafeInteger(v.version) || Number(v.version) < 1) return null;
  return { active: v.active, approved: v.approved, billed: v.billed, validFrom: typeof v.validFrom === "string" && parsedDate(v.validFrom) !== null ? v.validFrom : null, validUntil: typeof v.validUntil === "string" && parsedDate(v.validUntil) !== null ? v.validUntil : null, version: Number(v.version) };
}
